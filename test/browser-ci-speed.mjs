import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parallelWidths, runSignedOutWidths, widthPlan } from '../scripts/browser/signed-out-widths.mjs';
import { functionalWaits, waitFor } from '../scripts/browser/shots.mjs';
import { planSignedOutMatrix, shardSignedOutPlan, signedOutCaseTags } from '../scripts/signed-out-plan.mjs';
import { nativeAuthShapes, reasons, screens, widths } from './fixtures/signed-out-cases.mjs';

const endpoints = ['state.json', 'history.json', 'history-continuity.json', 'results.json',
  'fleet-config.json', 'fleet-config/actions.json', 'board-settings.json', 'account-history.json'];
const matrix = mode => planSignedOutMatrix({ mode, widths, shapes: nativeAuthShapes, reasons, screens, endpoints });
const subset = matrix('subset');
const tagsFor = width => signedOutCaseTags(widthPlan(subset, width));

test('only the two-width PR plan can fan out, with two CPUs per browser and no nested workers', () => {
  const full = matrix('full');
  assert.equal(parallelWidths(subset, 3), false);
  assert.equal(parallelWidths(subset, 4), true);
  assert.equal(parallelWidths(full, 32), false);
  assert.equal(parallelWidths(shardSignedOutPlan(full, 1, 4), 32), false);
  assert.throws(() => widthPlan(full, 390), /Invalid/);
  assert.throws(() => widthPlan(subset, 1024), /Invalid/);
  for (const view of subset.views) {
    const plan = widthPlan(subset, view.width);
    assert.equal(parallelWidths(plan, 32), false);
    assert.deepEqual(plan.views, [view]);
    assert.deepEqual([plan.matrixCases, plan.opaqueCases, plan.invariantCases, plan.caseCount], [260, 40, 40, 340]);
    for (const screen of screens) assert.deepEqual(view.invariant.filter(sample => sample.screen === screen)
      .map(sample => sample.shape), nativeAuthShapes);
  }
  assert.deepEqual(widths.flatMap(tagsFor), signedOutCaseTags(subset));
});

test('both widths start together, finish in either order and report every case exactly once', async () => {
  const started = [], phone = Promise.withResolvers();
  const result = runSignedOutWidths(subset, width => {
    started.push(width);
    return width === 390 ? phone.promise : tagsFor(width);
  });
  assert.deepEqual(started, [390, 1440]);
  phone.resolve(tagsFor(390));
  assert.equal(await result, 680);
  for (const mutate of [tags => tags.slice(1), tags => tags.toReversed(), tags => tags.with(1, tags[0]), () => tagsFor(1440)]) {
    await assert.rejects(runSignedOutWidths(subset, width => width === 390 ? mutate(tagsFor(width)) : tagsFor(width)),
      /incomplete or reordered/);
  }
});

test('a failed width still waits for the other browser to close before reporting failure', async () => {
  const events = [];
  await assert.rejects(runSignedOutWidths(subset, async width => {
    if (width === 390) throw new Error('phone failed');
    await new Promise(resolve => setImmediate(resolve));
    events.push('desktop closed');
    return tagsFor(width);
  }), /phone failed/);
  assert.deepEqual(events, ['desktop closed']);
});

test('functional readiness polls promptly after navigation, then backs off and keeps the original deadline', async t => {
  let now = 0, readyAt = 155;
  const delays = [];
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => { delays.push(ms); now += ms; callback(); });
  const page = { evaluate: () => now >= readyAt };
  functionalWaits(page);
  await waitFor(page, 'ready');
  assert.ok(now >= readyAt && now - readyAt < 16);
  readyAt = Infinity;
  await assert.rejects(waitFor(page, 'still loading', 1000), /timed out waiting/);
  assert.ok(now >= 1155 && now <= 1270);
  assert.equal(delays.at(-1), 100);
  functionalWaits(page, false);
  delays.length = 0;
  readyAt = now + 155;
  await waitFor(page, 'ready');
  assert.deepEqual(delays, [100, 100], 'budget and preview cadence');
});
