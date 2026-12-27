import assert from 'node:assert/strict';
import test from 'node:test';
import { createContext, runInContext, runInNewContext } from 'node:vm';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deskScopeText, phoneAccountInView, setDeskDisclosures } from '../scripts/browser/desk-disclosures.mjs';
import { readPreviewFiles, runPreviewCaptures } from '../scripts/browser/preview-pair.mjs';
import { runResultsBudget, serveResults } from '../scripts/browser/results-budget.mjs';
import { decideTaskGuard } from '../scripts/browser/budget.mjs';
import { assessBudgetCheck, budgetAttemptLine } from '../scripts/browser/machine-load.mjs';
import * as guards from '../scripts/browser/ratio-guard.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { functionalWaits } from '../scripts/browser/shots.mjs';
import './fixtures/preview-dom.mjs';

const { historyChangeText } = await import('../scripts/browser/history-compare.mjs');
const { brokenJourneyTotalsOk, keptOnlyInAccount, percentText, refreshEstimate } = await import('../scripts/browser/desk-checks.mjs');

test('only changed Desk disclosures paint and both capture modes retain their delay', async () => {
  for (const functional of [true, false]) {
    const events = [], expanded = [true, false, false];
    const document = { querySelectorAll: () => expanded.map((open, i) => ({
      getAttribute: () => String(open),
      click() { expanded[i] = !open; events.push(i); },
    })) };
    const context = createContext({
      document, requestAnimationFrame(fn) { events.push('frame'); fn(); },
      setTimeout(fn, delay) { events.push(delay); fn(); },
    });
    const page = { async evaluate(source) {
      events.push('evaluate');
      return runInContext(source, context);
    } };
    functionalWaits(page, functional);
    await setDeskDisclosures(page, true);
    assert.deepEqual(events.splice(0), ['evaluate', 1, 2, 'frame', 'frame', functional ? 0 : 30]);
    await setDeskDisclosures(page, true);
    assert.deepEqual(events.splice(0), ['evaluate']);
    await setDeskDisclosures(page, false);
    assert.deepEqual(events.splice(0), ['evaluate', 0, 1, 2, 'frame', 'frame', functional ? 0 : 30]);
    await assert.rejects(setDeskDisclosures(page, 'false'), /boolean/);
    expanded[0] = undefined;
    await assert.rejects(setDeskDisclosures(page, true), /aria-expanded/);
    assert.deepEqual(events, ['evaluate', 'evaluate']);
  }
});

test('a disabled Desk disclosure fails before an earlier button is clicked', async () => {
  const button = { getAttribute: () => 'false', click: assert.fail };
  const document = { querySelectorAll: () => [button, { ...button, disabled: true, id: 'joel' }] };
  await assert.rejects(setDeskDisclosures({ evaluate: script => runInNewContext(script, { document }) }, true), /Cannot click.*joel/);
});

test('missing Desk estimate state or retained figure fails the icon check without aborting later reads', async () => {
  const nodes = new Map([['#desk-j .compact-state[aria-label^="Broken"]', {}]]);
  const page = { evaluate: script => runInNewContext(script, {
    window: { __joedesk: { refresh() {} } },
    document: { querySelector: key => nodes.get(key), querySelectorAll: () => [], createRange() {} },
    __audit: { rects: () => [] }, requestAnimationFrame: done => done(), setTimeout: done => done(),
  }) };
  assert.throws(() => refreshEstimate(page, [], 'invalid'), /estimate phase/);
  assert.equal((await refreshEstimate(page, [], 'stale')).icon, false);
  nodes.set('#desk-j .dnums > div', { dataset: { state: 'broken' } });
  assert.equal((await refreshEstimate(page, [], 'kept')).icon, false);
  for (const textContent of [' ', ' — ', '+€10']) {
    nodes.set('#desk-j .compact-figure .bn', { textContent });
    assert.equal((await refreshEstimate(page, [], 'kept')).icon, textContent === '+€10');
  }
});

test('Desk restores scroll and closes the scope tip even when measurement fails', async () => {
  const events = [];
  const button = { click() { events.push('toggle'); } };
  const document = {
    querySelector(selector) {
      if (selector === '#desksEyebrow .scope-info') return button;
      throw new Error('tip failure');
    },
    getElementById: () => ({
      scrollIntoView() { events.push('center'); },
      getBoundingClientRect() { throw new Error('layout failure'); },
    }),
  };
  const page = { evaluate: source => runInNewContext(source, {
    document, scrollY: 123, window: { scrollTo: ({ top }) => events.push(top) },
  }) };
  await assert.rejects(deskScopeText(page), /tip failure/);
  await assert.rejects(phoneAccountInView(page), /layout failure/);
  assert.deepEqual(events, ['toggle', 'toggle', 'center', 123]);
});

test('History rejects malformed successful comparisons before they can become expected copy', () => {
  const desk = { id: 'j', startUnits: 0n, endUnits: 500000n };
  const other = { ...desk, id: 'joe' };
  const result = { ok: true, startAt: '2026-10-14T13:00:00.000Z', endAt: '2026-10-14T13:01:00.000Z', desks: [desk, other] };
  assert.match(historyChangeText(result), /J \+€\s0,01 · Joe \+€\s0,01$/);
  for (const change of [{ ok: 'true' }, { startAt: 'bad' }, { endAt: result.startAt }, { startAt: result.endAt, endAt: result.startAt },
    { after: 'other' }, { after: 'gap', endAt: '2026-10-14T13:01:00' }]) {
    assert.throws(() => historyChangeText({ ...result, ...change }), /interval or break reason/);
  }
  for (const desks of [[], [desk], [desk, , other], [desk, desk], [desk, { ...other, id: 'constructor' }],
    [desk, { ...other, startUnits: 0, endUnits: 500000 }], [desk, { ...other, endUnits: null }]]) {
    assert.throws(() => historyChangeText({ ...result, desks }), /distinct desks|Invalid desk/);
  }
  assert.equal(historyChangeText({ ok: false }), null);
});

test('Desk percentages round signed ties exactly without a negative zero', () => {
  for (const [result, expected] of [[-1n, '−0,01'], [0n, '0,00'], [1n, '+0,01']]) {
    assert.equal(percentText(result, 20000n), expected + '\u00a0%');
  }
  assert.equal(percentText(-1n, 20001n), '0,00\u00a0%');
  assert.throws(() => percentText(1n, 0n), TypeError);
});

test('missing Desk cells and malformed amounts fail the check without stopping the journey', () => {
  const cells = {
    'hero.day': { state: 'broken', cap: 'Not exact · waiting on the start-of-day value' },
    'hero.open': { state: 'broken', cap: 'Waiting on prices' },
    'hero.since': { state: 'broken', cap: 'Unavailable · desk total incomplete' },
    'hero.equity': { state: 'fresh' },
  };
  const ui = { cells, say: 'No desk has an exact result for today.', account: { state: 'fresh', line: null } };
  assert.ok(brokenJourneyTotalsOk(ui));
  for (const key of Object.keys(cells)) assert.equal(brokenJourneyTotalsOk({ ...ui, cells: { ...cells, [key]: null } }), false);
  for (const bad of [null, {}, { ...ui, account: null }]) assert.equal(brokenJourneyTotalsOk(bad), false);
  const desk = { keptTerm: 'keptscope', keptCap: 'Included in paper account (€ 31.482,75)',
    keptState: 'Worth € 12.248,00 and $ 441,20 now.', kpis: [{}, { value: '€ 14.997,18' }], account: { value: '€ 31.482,75' } };
  assert.ok(keptOnlyInAccount(desk));
  for (const change of [{ keptCap: [desk.keptCap] }, { keptState: [desk.keptState] }, { kpis: new Array(2) }, { kpis: { ...desk.kpis } },
    { kpis: [{}, { value: 14997.18 }] }, { account: { value: 31482.75 } }]) {
    assert.equal(keptOnlyInAccount({ ...desk, ...change }), false);
  }
});

test('preview plans are checked before launch and cannot change while a browser is running', async () => {
  for (const cpus of [2, 4, 6]) {
    const started = [], first = () => started.push(1);
    for (const invalid of [[first, , first], [first, null]]) {
      await assert.rejects(runPreviewCaptures(invalid, { cpus }), /capture at index 1/);
    }
    await assert.rejects(runPreviewCaptures([first], { cpus, write: null }), /writer/);
    await runPreviewCaptures([], { cpus });
    assert.deepEqual(started, []);
    const plan = [first, () => started.push(2), () => started.push(3), () => started.push(4)];
    const pending = runPreviewCaptures(plan, { cpus, write() {} });
    plan.length = 0;
    await pending;
    assert.deepEqual(started, [1, 2, 3, 4]);
  }
});

test('a preview with intact PNG boundaries but no room for any image data fails', async t => {
  const dir = scratch('joed-short-preview-', undefined, { removeOnDiscard: true });
  t.after(() => discard(dir, 'short preview', { strict: true }));
  writeFileSync(join(dir, 'summary.json'), '{}', { mode: 0o600 });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  for (const size of [45, 57]) {
    writeFileSync(join(dir, 'desk.png'), Buffer.concat([png.subarray(0, size - 12), png.subarray(-12)]), { mode: 0o600 });
    assert.throws(() => readPreviewFiles(dir, ['desk.png']), /short PNG/);
  }
});

test('only the board Results route gets the budget payload, including worker queries', async () => {
  let handler, reads = 0;
  const calls = [], url = 'http://board.test/joe/';
  const browser = {
    on(fn) { handler = fn; }, off(fn) { assert.equal(fn, handler); handler = null; },
    async send(method, { requestId }) { calls.push([method, requestId]); },
  };
  const page = { owns: session => session === 'worker', setFetch() {} };
  const stop = await serveResults(browser, page, { url, clock: () => '2026-10-14T17:42:22.000Z' }, {
    get trades() { reads++; return []; },
  });
  try {
    for (const [requestId, target] of ['bad url', url + 'results.json.bak', url + '?name=results.json',
      'http://other.test/joe/results.json', url + 'results.json?revision=1', url + 'results.json'].entries()) {
      handler({ method: 'Fetch.requestPaused', sessionId: 'worker', params: { requestId, request: { url: target } } });
    }
    assert.deepEqual(calls, [0, 1, 2, 3, 4, 5].map(i => [i < 4 ? 'Fetch.continueRequest' : 'Fetch.fulfillRequest', i]));
    assert.equal(reads, 1);
  } finally { await stop(); }
  assert.equal(handler, null);
});

test('Results cannot hide a missed switch behind duplicate renders or retry malformed measurements', async () => {
  // Run the real page script and guard with a tiny record and synchronous frames.
  const actions = { '#periodSeg': 'results-period', '#deskSeg': 'results-desk', '#prevPer': 'results-step', '#cal': 'results-day' };
  const run = runInNewContext(`(${runResultsBudget})`, {
    ...guards, decideTaskGuard, assessBudgetCheck, budgetAttemptLine, TextEncoder, console: { log() {} },
    NOW: '', at: () => '', scenario: () => ({}), largeResults: () => ({ trades: [], days: [] }),
    VIEWPORTS: [{ name: '390' }], configure() {}, load() {}, waitFor() {}, captureReferenceProbe: () => ({}),
    max: guards.worstTiming,
  });
  for (const fault of ['missed', 'negative', 'worker']) {
    const timings = [{ reason: 'results-worker', at: 0 }], failures = [];
    let clicks = 0, stopped = false;
    const context = createContext({
      window: { __joedesk: { timings, worker: () => fault === 'worker' ? 'false' : true }, __longTasks: () => [] },
      document: { querySelector: selector => ({ click() {
        clicks++;
        if (fault === 'missed' && clicks === 2) return;
        const reason = actions[selector.split(' ')[0]];
        if (fault === 'missed' && clicks === 1) timings.push({ reason, ms: 1 });
        timings.push({ reason, ms: fault === 'negative' && clicks === 1 ? -1 : 0 });
      } }) },
      requestAnimationFrame: done => done(), setTimeout: done => done(),
    });
    const pending = run({
      page: { s: () => ({ identifier: 'observer' }), evaluate: source => runInContext(source, context) },
      limits: guards.CI_GUARD, probe: assert.fail, sampleLoad: () => ({}), waitForQuiet: assert.fail,
      newBoard: () => ({ setNow() {}, push: () => ({ status: 200 }) }), serve: () => () => { stopped = true; },
      check(group, name, ok, detail) { if (!ok) failures.push(...detail.failed); },
    });
    if (fault === 'missed') await assert.rejects(pending, /Missing Results render for #deskSeg/);
    else {
      await pending;
      assert.deepEqual(failures, [fault === 'negative' ? 'nonNegative' : 'worker']);
    }
    assert.equal(stopped, true);
  }
});
