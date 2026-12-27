import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { NOW } from '../scripts/browser/board.mjs';
import { createResultsFixtures, designResults, largeResults, loadResultsView, openResultsBoard } from '../scripts/browser/results.mjs';
import { TOUCH, VIEWPORTS } from '../scripts/browser/shots.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { createP4Views, parseResultsGateArgs, selectP4Views, summarizeP4Views } from '../scripts/results-gate-plan.mjs';
import { planZoneRuns, runResultsGate } from '../scripts/run-results-gate.mjs';

const runner = readFileSync(new URL('../scripts/browser-p4.mjs', import.meta.url), 'utf8');

test('P4 rejects duplicate or malformed mode arguments before fixture discovery', () => {
  const source = runner.slice(runner.indexOf('const args = process.argv'), runner.indexOf('const realFixtures ='));
  const subset = (...args) => runInNewContext(`${source}\nzoneSubset`, { process: { argv: ['node', 'browser-p4', ...args] } });
  assert.equal(subset(), false);
  assert.equal(subset('--zone-subset'), true);
  for (const args of [['--zone-subset', '--zone-subset'], ['--unknown'], ['']]) assert.throws(() => subset(...args), /Usage/);
});

test('P4 tears down failed startup and drains every board before joining, even when closes fail', async () => {
  const source = runner.slice(runner.indexOf('async function closeP4('), runner.indexOf('const failures = new Set()'));
  const close = runInNewContext(`${source}\ncloseP4`, { AggregateError });
  const events = [], last = Promise.withResolvers();
  const startup = new Error('page failed'), chrome = new Error('browser failed'), store = new Error('board failed');
  await assert.rejects(close({ close() { events.push('startup'); } }, [], undefined, new Set([startup])), error => error === startup);
  const browser = { close() { events.push('chrome'); throw chrome; } };
  const boards = [
    { close() { events.push('first'); throw store; } },
    { async close() { events.push('last'); await last.promise; events.push('drained'); } },
  ];
  const workers = { join() { events.push('join'); throw startup; } };
  const closing = close(browser, boards, workers, new Set([startup]));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['startup', 'chrome', 'first', 'last']);
  last.resolve();
  await assert.rejects(closing, error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [startup, chrome, store]);
    return true;
  });
  assert.deepEqual(events.slice(-2), ['drained', 'join']);
});

test('one validation covers all zone modes, with fresh validation on every new plan', () => {
  const zones = parseResultsGateArgs(['--full', 'Europe/Vienna', '--subset', 'UTC', 'America/New_York']);
  const views = createP4Views(['real-1']);
  let reads = 0;
  const tracked = views.map(v => ({ ...v, get coverage() { reads++; return v.coverage; } }));
  const options = { only: ['design', 'fixtures', 'budget'], deferBudget: true };
  selectP4Views(options, tracked);
  const oneValidation = reads;
  assert.ok(oneValidation >= views.length);
  reads = 0;
  const { plan, subset } = planZoneRuns(zones, tracked, options);
  assert.equal(reads, oneValidation);
  assert.deepEqual(subset, summarizeP4Views(selectP4Views({ zoneSubset: true }, views), views));
  for (const run of plan) {
    const selected = selectP4Views({ ...options, zoneSubset: run.mode === 'subset' }, views);
    assert.deepEqual(run.summary, summarizeP4Views(selected, views));
    assert.deepEqual(run.listing.split('\n').map(line => line.split('`')[1]), selected.map(v => v.name));
  }
  tracked.at(-1).checks = -1;
  assert.throws(() => planZoneRuns(zones, tracked, options), /Invalid check count/);
});

test('a thrown spawn error marks the failing zone and leaves later zones unstarted', async t => {
  const qaRoot = scratch('joed-p4-launch-', undefined, { removeOnDiscard: true });
  t.after(() => discard(qaRoot, 'Results gate launch test'));
  const errors = [], launched = [];
  t.mock.method(console, 'error', line => errors.push(line));
  const status = runResultsGate(['UTC', 'Europe/Vienna', 'America/New_York'], {
    qaRoot, env: {}, spawn(command, args, options) {
      launched.push(options.env.TZ);
      if (launched.length === 2) throw new Error('spawn failed');
      return { status: 0 };
    },
  });
  assert.equal(status, 1);
  assert.deepEqual(launched, ['UTC', 'Europe/Vienna']);
  assert.match(errors.join('\n'), /Europe\/Vienna.*spawn failed/);
  const index = readFileSync(join(qaRoot, 'index.md'), 'utf8');
  assert.match(index, /UTC .*\| passed \|/);
  assert.match(index, /Europe\/Vienna .*\| failed \|/);
  assert.match(index, /America\/New_York .*\| not run \|/);
});

test('focused modes count the full inventory once per plan and keep their listings separate', () => {
  const views = createP4Views(['real-1']);
  const zones = parseResultsGateArgs(['--full', 'Europe/Vienna', '--subset', 'UTC', 'America/New_York']);
  const options = { only: ['vienna', 'fixtures', 'budget'], deferBudget: true };
  // This view is outside both the focus and the static subset.
  let reads = 0;
  const tracked = views.map(v => v.name === 'cards/normal/390/light' ?
    { ...v, get checks() { reads++; return v.checks; } } : v);
  selectP4Views(options, tracked);
  const validation = reads;
  reads = 0;
  const { plan, subset } = planZoneRuns(zones, tracked, options);
  assert.equal(reads, validation + 1);
  assert.equal(plan[1].summary, plan[2].summary);
  assert.deepEqual(plan[0].summary.groups, subset.groups);
  assert.match(plan[0].listing, /fixtures\/real-1/);
  assert.doesNotMatch(plan[1].listing, /fixtures\/real-1/);
  assert.throws(() => planZoneRuns([{ timeZone: 'UTC', mode: 'typo' }], views), /Unknown Results gate mode/);
});

test('a focused gate forwards the same flags it planned and leaves the caller environment intact', t => {
  const qaRoot = scratch('joed-p4-focus-', undefined, { removeOnDiscard: true });
  t.after(() => discard(qaRoot, 'focused Results test'));
  const env = Object.freeze({ TZ: 'Asia/Tokyo', JOED_QA_DIR: qaRoot, JOED_P4_ONLY: 'vienna,budget', JOED_DEFER_BUDGET: '1' });
  const launched = [];
  assert.equal(runResultsGate(['--full', 'Europe/Vienna', '--subset', 'UTC'], {
    env, spawn(command, args, options) {
      launched.push(options.env);
      return { status: 0 };
    },
  }), 0);
  assert.deepEqual(launched, ['Europe/Vienna', 'UTC'].map(TZ => ({ ...env, TZ, JOED_QA_DIR: join(qaRoot, TZ.replaceAll('/', '-')) })));
  const index = readFileSync(join(qaRoot, 'index.md'), 'utf8');
  assert.match(index, /Focused by JOED_P4_ONLY/);
  assert.match(index, /Europe\/Vienna \| full \| 3 \| 24 \|/);
  assert.match(index, /UTC \| subset \| 2 \| 14 \|/);
  assert.ok(!index.includes('`budget/render`'));
});

test('P4 removes the Worker override after setup, navigation or render failure and preserves both errors', async () => {
  const url = 'http://127.0.0.1/joe/', phone = VIEWPORTS.find(v => v.mobile);
  const setup = new Error('configure'), navigation = new Error('navigation'), render = new Error('render'), cleanup = new Error('cleanup');
  for (const failure of [setup, navigation, render, null]) for (const removalFails of [false, true]) {
    const events = [];
    const page = {
      async s(method, params) {
        if (method === 'Page.addScriptToEvaluateOnNewDocument') {
          assert.equal(params.source, 'globalThis.Worker = undefined;');
          events.push('install');
          return { identifier: 'fallback' };
        }
        if (method === 'Emulation.setDeviceMetricsOverride') {
          events.push('configure');
          if (failure === setup) throw setup;
        }
        if (method === 'Page.navigate') {
          events.push(params.url);
          if (params.url === url + '#results' && failure === navigation) throw navigation;
        }
        if (method === 'Page.removeScriptToEvaluateOnNewDocument') {
          assert.deepEqual(params, { identifier: 'fallback' });
          events.push('remove');
          if (removalFails) throw cleanup;
        }
      },
      async evaluate(source) {
        if (source.includes('matchMedia')) return TOUCH;
        if (source.includes('document.fonts.ready')) {
          events.push('paint');
          if (failure === render) throw render;
        }
        return true;
      },
    };
    const opening = loadResultsView(page, url, phone, 'dark', { disableWorker: true });
    if (failure && removalFails) await assert.rejects(opening, error => {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(error.errors, [failure, cleanup]);
      return true;
    });
    else if (failure || removalFails) await assert.rejects(opening, error => error === (failure ?? cleanup));
    else await opening;
    const navigationSteps = ['about:blank', url + '#results'];
    assert.deepEqual(events, ['install', 'configure', ...(failure === setup ? [] : navigationSteps),
      ...(failure === render || !failure ? ['paint'] : []), 'remove']);
    if (!failure && !removalFails) {
      events.length = 0;
      await loadResultsView(page, url, phone, 'light');
      assert.deepEqual(events, ['configure', ...navigationSteps, 'paint']);
    }
  }
});

test('Results overlaps pointer reset and origin lookup but waits for both before navigating', async () => {
  for (const sameBoard of [false, true]) {
    const pointer = Promise.withResolvers(), origin = Promise.withResolvers(), calls = [];
    const page = {
      s(method, params) {
        if (method === 'Input.dispatchMouseEvent') { calls.push('pointer'); return pointer.promise; }
        assert.equal(method, 'Page.navigate');
        calls.push(params.url);
        return { errorText: 'net::ERR_FAILED' };
      },
      evaluate(source) {
        assert.match(source, /location.origin/);
        calls.push('origin');
        return origin.promise;
      },
    };
    const opening = openResultsBoard(page, 'http://fixture/joe/', 'results');
    const [first, last] = sameBoard ? [pointer, origin] : [origin, pointer];
    first.resolve(sameBoard);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ['pointer', 'origin']);
    last.resolve(sameBoard);
    await assert.rejects(opening, /Page.navigate failed: net::ERR_FAILED/);
    assert.deepEqual(calls, ['pointer', 'origin', sameBoard ? 'about:blank' : 'http://fixture/joe/#results']);
  }
});

test('a failed Results setup drains the other command before teardown without navigating', async () => {
  for (const failPointer of [false, true]) {
    const pending = Promise.withResolvers(), events = [];
    const reply = fail => {
      if (fail) throw new Error('setup failed');
      return pending.promise.then(() => events.push('drained'));
    };
    const page = {
      s(method) { assert.equal(method, 'Input.dispatchMouseEvent'); return reply(failPointer); },
      evaluate() { return reply(!failPointer); },
    };
    const opening = assert.rejects(openResultsBoard(page, 'http://fixture/joe/', 'results'), /setup failed/)
      .then(() => events.push('rejected'));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events, []);
    pending.resolve();
    await opening;
    assert.deepEqual(events, ['drained', 'rejected']);
  }
});

test('invalid history and out-of-range trade counts fail before constructing the budget record', () => {
  for (const history of [null, {}, { points: [] }, { points: 'invalid' }]) {
    assert.throws(() => designResults(NOW, { history }), /require history points/);
  }
  for (const count of [-1, 0.1, '1', null, NaN, Infinity, 100001]) {
    assert.throws(() => largeResults(NOW, count, null), /Invalid Results fixture trade count/);
  }
});

// Both checks consume the same unedited week and independent reference record.
// Keep the full history and all four repetitions of every trade template.
describe('Results fixtures', () => {
  let fixtures, next, base;
  before(() => {
    fixtures = createResultsFixtures();
    const first = fixtures.board();
    first.snapshot.desks[0].money.equity.amount = '1';
    first.history.points[0].desks.j.money.equity.amount = '2';
    next = fixtures.board();
    base = designResults(NOW, { history: next.history });
  });

  test('default boards and records are independent even when an edited board comes first', () => {
    assert.equal(next.snapshot.desks[0].money, next.history.points.at(-1).desks.j.money);
    assert.notEqual(next.snapshot.desks[0].money.equity.amount, '1');
    assert.notEqual(next.history.points[0].desks.j.money.equity.amount, '2');
    fixtures.record().trades[0].fx.rate = '0';
    assert.deepEqual(fixtures.record(), base);
  });

  test('budget trades reuse session starts while retaining independent amounts, prices and FX', t => {
    const { history } = next;
    const clone = t.mock.method(globalThis, 'structuredClone');
    const count = 4 * base.trades.length;
    const record = largeResults(NOW, count, history);
    assert.ok(clone.mock.callCount() < base.trades.length);
    assert.equal(record.trades.length, count);
    for (const [i, trade] of record.trades.entries()) {
      const original = base.trades[i % base.trades.length];
      const day = record.days[Math.floor(i * record.days.length / count)];
      assert.equal(trade.closedAt.slice(0, 10), day.date);
      assert.equal(Date.parse(trade.closedAt) - Date.parse(trade.openedAt), 600000);
      assert.deepEqual(trade, { ...original, id: `rt-big-${i}`, openedAt: trade.openedAt,
        closedAt: trade.closedAt, fx: { ...original.fx, observedAt: trade.closedAt } });
      if (i < base.trades.length) continue;
      for (const [key, value] of Object.entries(trade)) {
        if (value && typeof value === 'object') assert.notEqual(value, record.trades[i - base.trades.length][key]);
      }
    }
  });
});
