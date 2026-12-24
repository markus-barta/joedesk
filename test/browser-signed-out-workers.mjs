import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parallelWidths, runSignedOutWidths, widthPlan } from '../scripts/browser/signed-out-widths.mjs';
import { runSignedOutShards } from '../scripts/browser/signed-out-shards.mjs';
import { planSignedOutMatrix, signedOutCaseTags } from '../scripts/signed-out-plan.mjs';
import { nativeAuthShapes, reasons, screens, widths } from './fixtures/signed-out-cases.mjs';

const endpoints = ['state.json', 'history.json', 'history-continuity.json', 'results.json',
  'fleet-config.json', 'fleet-config/actions.json', 'board-settings.json', 'account-history.json'];
const subset = planSignedOutMatrix({ mode: 'subset', shapes: nativeAuthShapes, widths, reasons, screens, endpoints });
const tagsFor = (width, part) => signedOutCaseTags(widthPlan(subset, width, part));

test('invalid shard plans and timer overflows fail before spawning or listening for cancellation', async () => {
  const plan = planSignedOutMatrix({ mode: 'full', shapes: nativeAuthShapes, widths, reasons, screens, endpoints });
  let started = 0;
  const options = { plan, count: 4, spawnShard() { started++; throw new Error('unexpected spawn'); } };
  const listeners = () => ['SIGINT', 'SIGTERM'].map(name => process.listenerCount(name));
  const before = listeners();
  for (const count of [0, 1, 2.5, '4', 17, NaN]) await assert.rejects(runSignedOutShards({ ...options, count }), /shard count/);
  await assert.rejects(runSignedOutShards({ ...options, plan: subset }), /full matrix/);
  for (const killAfterMs of [0, -1, Infinity, 2 ** 31]) await assert.rejects(runSignedOutShards({ ...options, killAfterMs }), /kill timeout/);
  assert.equal(started, 0);
  assert.deepEqual(listeners(), before);
});

test('each split preserves the full plan with one preamble and one set of cross-shape references per width', () => {
  const original = structuredClone(subset);
  for (const view of subset.views) {
    const matrix = widthPlan(subset, view.width, 'matrix');
    const comparisons = widthPlan(subset, view.width, 'comparisons');
    assert.deepEqual(matrix.views, [{ ...view, preamble: false, opaque: [], invariant: [] }]);
    assert.deepEqual(comparisons.views, [{ ...view, matrix: [] }]);
    assert.deepEqual([matrix.caseCount, comparisons.caseCount], [260, 80]);
    for (const plan of [matrix, comparisons]) assert.equal(parallelWidths(plan, 32), false);
    assert.deepEqual([...signedOutCaseTags(matrix), ...signedOutCaseTags(comparisons)], tagsFor(view.width));
  }
  assert.deepEqual(subset, original);
  assert.throws(() => widthPlan(subset, 390, 'unknown'), /Invalid/);
});

test('two CPUs per browser, three browsers at most, with comparisons serialized across widths', async () => {
  for (const cpus of [4, 5, 6, 32]) {
    const started = [], phone = Promise.withResolvers(), first = Promise.withResolvers();
    const result = runSignedOutWidths(subset, async (width, part) => {
      started.push([width, part]);
      if (width === 390) await (part === 'comparisons' ? first.promise : phone.promise);
      return tagsFor(width, part);
    }, cpus);
    await Promise.resolve();
    assert.deepEqual(started, cpus < 6 ? [[390, 'all'], [1440, 'all']] :
      [[390, 'matrix'], [1440, 'matrix'], [390, 'comparisons']]);
    first.resolve();
    await new Promise(resolve => setImmediate(resolve));
    if (cpus >= 6) assert.deepEqual(started.slice(3), [[1440, 'comparisons']]);
    phone.resolve();
    assert.equal(await result, 680);
  }
});

test('missing, duplicate, reordered and foreign comparison tags fail the merge', async () => {
  for (const corrupt of [tags => tags.slice(1), tags => tags.with(1, tags[0]), tags => tags.toReversed(),
    () => tagsFor(390, 'comparisons')]) {
    await assert.rejects(runSignedOutWidths(subset, (width, part) => {
      const tags = tagsFor(width, part);
      return width === 1440 && part === 'comparisons' ? corrupt(tags) : tags;
    }, 6), /1440px comparisons: incomplete or reordered/);
  }
});

test('a failed matrix cannot let Results start while either comparison browser is still running', async () => {
  const closed = [];
  await assert.rejects(runSignedOutWidths(subset, async (width, part) => {
    if (width === 390 && part === 'matrix') throw new Error('phone matrix failed');
    await new Promise(resolve => setImmediate(resolve));
    closed.push([width, part]);
    return tagsFor(width, part);
  }, 6), /phone matrix failed/);
  assert.deepEqual(closed, [[1440, 'matrix'], [390, 'comparisons'], [1440, 'comparisons']]);
});

test('a failed first comparison still runs the second width and fails the gate', async () => {
  const compared = [];
  await assert.rejects(runSignedOutWidths(subset, async (width, part) => {
    if (part === 'comparisons') {
      compared.push(width);
      if (width === 390) throw new Error('phone comparisons failed');
    }
    return tagsFor(width, part);
  }, 6), /phone comparisons failed/);
  assert.deepEqual(compared, widths);
});
