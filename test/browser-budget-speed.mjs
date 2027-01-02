import assert from 'node:assert/strict';
import test from 'node:test';
import { createContext, runInContext, runInNewContext } from 'node:vm';
import { NOW, at } from '../scripts/browser/board.mjs';
import { CI_GUARD, TIMING_GUARDS, budgetTable, decideTaskGuard, runBudget } from '../scripts/browser/budget.mjs';
import { loadBudget, observeBudgetTasks, attributeBudgetTasks } from '../scripts/browser/budget-tasks.mjs';
import { resultsBudgetTable, runResultsBudget } from '../scripts/browser/results-budget.mjs';
import { assessBudgetCheck, budgetAttemptLine, waitForQuietHost } from '../scripts/browser/machine-load.mjs';
import * as guards from '../scripts/browser/ratio-guard.mjs';
import { VIEWPORTS } from '../scripts/browser/shots.mjs';

test('budget loads reject navigation errors and start the observer only on the completed target document', async t => {
  const url = 'http://board/joe/';
  const context = {
    location: { href: 'about:blank' },
    document: { readyState: 'complete', documentElement: { dataset: { ready: '1' } }, fonts: {} },
    requestAnimationFrame(fn) { fn(); }, setTimeout(fn) { fn(); }, clearTimeout() {},
  };
  let failure = 'net::ERR_CONNECTION_REFUSED', polls = 0, observers = 0;
  const page = {
    async s(method, params) {
      if (method !== 'Page.navigate') return;
      assert.equal(params.url, url + '#history');
      if (failure) return { errorText: failure };
      context.location.href = 'http://previous/joe/#history';
    },
    async evaluate(source) {
      if (source.includes('MutationObserver')) {
        observers++;
        assert.equal(context.location.href, url + '#results?view=curve');
        assert.equal(context.document.readyState, 'complete');
      }
      return runInNewContext(source, context);
    },
  };
  t.mock.method(globalThis, 'setTimeout', (fn, delay) => {
    assert.equal(delay, 100);
    assert.ok(++polls <= 2);
    context.location.href = url + '#results?view=curve';
    context.document.readyState = polls === 1 ? 'loading' : 'complete';
    fn();
  });
  await assert.rejects(loadBudget(page, url, 'history'), /Page.navigate.*ERR_CONNECTION_REFUSED/);
  assert.equal(polls, 0);
  assert.equal(observers, 0);
  failure = null;
  await loadBudget(page, url, 'history');
  assert.equal(polls, 2);
  assert.equal(observers, 1);
});

test('budget loads reuse only a ready blank, wait for the board and fonts, then settle once', async () => {
  for (const state of ['loading', 'ready', 'timeout', 'font timeout', 'observe error']) {
    const blank = state !== 'ready';
    const events = [], location = { href: blank ? 'about:blank' : 'http://old/' };
    const root = { dataset: { ready: state === 'ready' ? '1' : '0' } };
    let expire, cleared = 0;
    const context = {
      location, document: { readyState: 'complete', documentElement: root, fonts: { get ready() {
        events.push('fonts');
        if (state === 'font timeout') { queueMicrotask(expire); return new Promise(() => {}); }
      } } },
      MutationObserver: class {
        constructor(callback) { this.callback = callback; }
        observe(node, options) {
          assert.equal(node, root);
          assert.deepEqual([...options.attributeFilter], ['data-ready']);
          if (state === 'observe error') throw new Error('observe failed');
          if (state !== 'timeout') queueMicrotask(() => { events.push('ready'); root.dataset.ready = '1'; this.callback(); });
        }
        disconnect() { events.push('disconnect'); }
      },
      setTimeout(fn, ms) {
        if (ms === 30) { events.push(ms); fn(); }
        else {
          assert.ok(ms > 0 && ms <= 15000);
          expire = fn;
          if (state === 'timeout') fn();
          return 42;
        }
      },
      clearTimeout(id) { assert.equal(id, 42); cleared++; }, requestAnimationFrame(fn) { events.push('frame'); fn(); },
      rows() { events.push('rows'); return 254; },
    };
    const page = {
      async s(method, params) {
        if (method === 'Page.navigate') events.push(location.href = params.url);
        else assert.equal(method, 'Input.dispatchMouseEvent');
      },
      async evaluate(source) { return runInNewContext(source, context); },
    };
    const loaded = loadBudget(page, 'http://board/', 'desk', 'rows() === 254');
    if (state === 'timeout' || state === 'observe error') {
      await assert.rejects(loaded, state === 'timeout' ? /timed out waiting for the board/ : /observe failed/);
      assert.equal(cleared, 1);
      assert.deepEqual(events, ['http://board/#desk', 'disconnect']);
      continue;
    }
    if (state === 'font timeout') {
      await assert.rejects(loaded, /timed out waiting for board fonts/);
      assert.equal(cleared, 1);
      assert.deepEqual(events, ['http://board/#desk', 'ready', 'disconnect', 'fonts']);
      continue;
    }
    await loaded;
    assert.equal(cleared, 1);
    assert.deepEqual(events, [...(blank ? [] : ['about:blank']), 'http://board/#desk',
      ...(blank ? ['ready', 'disconnect'] : []), 'fonts', 'rows', 'frame', 'frame', 30]);
  }
});

// Run the production loops with small fixtures and the real serialized page
// code. Each viewport must still get its own measured document.
async function exercise(runner, page, overrides) {
  const views = [], checks = [];
  const execute = runInNewContext(`(${runner})`, {
    ...guards, CI_GUARD, TIMING_GUARDS, decideTaskGuard, assessBudgetCheck, budgetAttemptLine, waitForQuietHost,
    observeBudgetTasks, attributeBudgetTasks, VIEWPORTS, NOW, at, TextEncoder, console: { log() {} },
    max: guards.worstTiming, captureReferenceProbe: async () => ({ probeMs: null }),
    configure: async (_, viewport, theme) => views.push([viewport.name, theme]),
    waitFor: async (_, expression) => assert.ok(await page.evaluate(expression), expression),
    ...overrides,
  });
  const traces = await execute({ page, limits: CI_GUARD, probe: async () => {}, sampleLoad: () => ({}),
    check: (_, name, ok) => { assert.ok(ok, name); checks.push(name); }, ...overrides });
  const sweep = ['1440', '1024', '390'].map(width => [width, 'light']);
  assert.deepEqual(views, runner === runBudget ? [...sweep, ...sweep] : sweep);
  assert.equal(checks.length, runner === runBudget ? 27 : 9);
  return traces;
}

const resultsClicks = ['#periodSeg [data-period="all"]', '#deskSeg [data-desk="j"]', '#periodSeg [data-period="ytd"]',
  '#deskSeg [data-desk="all"]', '#periodSeg [data-period="month"]', '#prevPer', '#periodSeg [data-period="day"]',
  '#cal [data-day]:not(.fut)', '#periodSeg [data-period="week"]', '#deskSeg [data-desk="joel"]', '#deskSeg [data-desk="all"]'];
const resultsReasons = ['period', 'desk', 'period', 'desk', 'period', 'step', 'period', 'day', 'period', 'desk', 'desk']
  .map(action => 'results-' + action);
const rendersFor = reasons => reasons.map((reason, i) => [{ reason, ms: i + 1 }]);
const resultsRenders = rendersFor(resultsReasons);
const measurementCalls = ['Page.addScriptToEvaluateOnNewDocument', 'Page.removeScriptToEvaluateOnNewDocument', 'switches'];

// Each measurement gets a fresh document and its own list of timings per click.
function measureSwitches(samples = [], { waitForQuiet = assert.fail, cleanup } = {}) {
  const events = [], calls = [], timings = [], window = { __joedesk: { timings, worker: () => true } };
  let batches = 0, context;
  const page = {
    async s(method, params) {
      calls.push(method);
      if (method === 'Page.addScriptToEvaluateOnNewDocument') {
        const renders = samples[batches] ?? resultsRenders;
        let index = 0, afterPaint;
        context = createContext({
          window, PerformanceObserver: class {
            constructor(callback) { this.callback = callback; }
            observe() { this.callback({ getEntries: () => [{ startTime: 1, duration: 50 }] }); }
            takeRecords() { return [{ startTime: 40, duration: 60 }]; }
          },
          document: { querySelector(selector) {
            const current = index;
            return { click() {
              assert.equal(current, index, 're-query the rebuilt control');
              events.push(selector);
              afterPaint = renders[index++];
            } };
          } },
          requestAnimationFrame(fn) { events.push('frame'); fn(); },
          setTimeout(fn, ms) { events.push(ms); timings.push(...afterPaint); fn(); },
        });
        runInContext(params.source, context);
      } else assert.equal(params.identifier, 'observer');
      return { identifier: 'observer' };
    },
    async evaluate(source) {
      if (source.includes('.click()')) { calls.push('switches'); batches++; }
      return runInContext(source, context);
    },
  };
  const pending = exercise(runResultsBudget, page, {
    scenario: () => ({}), largeResults: () => ({ trades: [], days: [] }),
    newBoard: async () => ({ setNow() {}, push: async () => ({ status: 200 }) }),
    serve: () => () => { calls.push('unserve'); cleanup?.(); },
    waitForQuiet() { calls.push('wait'); return waitForQuiet(); },
    sampleLoad: () => ({ loadavg: [51] }),
    load: async (_, url, screen, ready, timeout) => {
      assert.equal(screen, 'results');
      assert.match(ready, /results-worker[\s\S]*#tiles \.tile \.tval \.num/);
      assert.equal(timeout, 30000);
      timings.splice(0, timings.length, { reason: 'results-worker', at: 100 }, { reason: 'results-period', ms: 99 });
    },
  });
  return { pending, events, calls };
}

test('Results budget batches all 11 switches per document with independent paints and the worker arrival boundary', async () => {
  const sweep = measureSwitches();
  const rows = await sweep.pending;
  assert.equal(rows.length, 3);
  assert.deepEqual(sweep.calls, [...VIEWPORTS.flatMap(() => measurementCalls), 'unserve']);
  assert.deepEqual(sweep.events, VIEWPORTS.flatMap(() => resultsClicks.flatMap(selector => [selector, 'frame', 'frame', 30])));
  for (const row of rows) assert.deepEqual([row.switches, row.switchWorst, ...row.longTasks], [11, 11, 60]);
});

test('Results budget measures background Results renders without treating them as control actions', async () => {
  const noisy = resultsRenders.with(1, [
    { reason: 'history', ms: 99 }, { reason: 'results-refresh', ms: 24 },
    ...resultsRenders[1], { reason: 'results-worker', at: 200, ms: 99 },
  ]);
  const [row] = await measureSwitches([noisy]).pending;
  assert.deepEqual([row.switches, row.switchWorst, ...row.longTasks], [12, 24, 60]);
});

const swappedActions = (i, j) => rendersFor(resultsReasons.with(i, resultsReasons[j]).with(j, resultsReasons[i]));
const oneClickEarly = i => resultsRenders.with(i - 1, [...resultsRenders[i - 1], ...resultsRenders[i]]).with(i, []);
const allWrong = resultsReasons.map(reason => reason === 'results-period' ? 'results-desk' : 'results-period');
for (const [fault, renders, index, error = 'Wrong'] of [
  ['a period render on every click', rendersFor(Array(11).fill('results-period')), 1],
  ['a desk render on every click', rendersFor(Array(11).fill('results-desk')), 0],
  ['the wrong action on every click', rendersFor(allWrong), 0],
  ['swapped period and desk', swappedActions(0, 1), 0],
  ['swapped step and day', swappedActions(5, 7), 5],
  ['a startup period followed by unrelated work', resultsRenders.with(0, [{ reason: 'results-refresh', ms: 1 }]), 0, 'Missing'],
  ['an early day render', oneClickEarly(7), 6],
  ['two desk renders followed by a no-op', oneClickEarly(10), 10, 'Missing'],
  ['a replay of the preceding desk timing', resultsRenders.with(10, resultsRenders[9]), 10, 'Missing'],
]) {
  test('Results budget rejects ' + fault + ' at every width before any timing retry', async () => {
    for (const [i, viewport] of VIEWPORTS.entries()) {
      const samples = [...Array(i).fill(resultsRenders), renders];
      const sweep = measureSwitches(samples);
      const message = `${error} Results render for ${resultsClicks[index]} (expected ${resultsReasons[index]})`;
      await assert.rejects(sweep.pending, { message }, viewport.name);
      assert.deepEqual(sweep.calls, [...samples.flatMap(() => measurementCalls), 'unserve']);
    }
  });
}

test('Results budget keeps an action mismatch fatal under load and preserves cleanup errors', async () => {
  const slow = resultsRenders.with(0, [{ reason: 'results-period', ms: 150 }]);
  const wrong = slow.with(7, [{ reason: 'results-step', ms: 1 }]);
  const message = 'Wrong Results render for #cal [data-day]:not(.fut) (expected results-day)';
  const first = measureSwitches([wrong]);
  await assert.rejects(first.pending, { message });
  assert.deepEqual(first.calls, [...measurementCalls, 'unserve']);

  const cleanup = new Error('interceptor failed');
  const retry = measureSwitches([slow, wrong], {
    waitForQuiet: () => ({ quiet: false, threshold: 3, endLoad1: 51 }),
    cleanup() { throw cleanup; },
  });
  await assert.rejects(retry.pending, error => {
    assert.equal(error.name, 'AggregateError');
    assert.equal(error.errors.length, 2);
    assert.equal(error.errors[0].message, message);
    assert.equal(error.errors[1], cleanup);
    return true;
  });
  assert.deepEqual(retry.calls, [...measurementCalls, 'wait', ...measurementCalls, 'unserve']);
});

test('Results rejects missing worker and damaged task timings and removes both hooks on failure', async () => {
  for (const [failure, message] of [
    ['load', /load failed/], ['worker', /Results worker arrival time/], ['task', /Invalid Results long-task timing/],
  ]) {
    const calls = [], window = { __joedesk: { timings: [], worker: () => true } };
    const page = {
      s(method, params) {
        calls.push(method);
        if (method === 'Page.addScriptToEvaluateOnNewDocument') {
          runInNewContext(params.source, { window, PerformanceObserver: class {
            observe() {}
            takeRecords() { return [{ startTime: 100, duration: null }]; }
          } });
        }
        if (method === 'Page.removeScriptToEvaluateOnNewDocument') assert.equal(params.identifier, 'observer');
        return { identifier: 'observer' };
      },
      evaluate(source) {
        if (failure === 'task' && source.includes('.click()')) return 100;
        return runInNewContext(source, { window });
      },
    };
    await assert.rejects(exercise(runResultsBudget, page, {
      scenario: () => ({}), largeResults: () => ({ trades: [], days: [] }),
      newBoard: () => ({ setNow() {}, push: () => ({ status: 200 }) }),
      serve: () => () => calls.push('unserve'),
      load() { if (failure === 'load') throw new Error('load failed'); },
      waitForQuiet: assert.fail,
    }), message);
    assert.deepEqual(calls, ['Page.addScriptToEvaluateOnNewDocument', 'Page.removeScriptToEvaluateOnNewDocument', 'unserve']);
  }
});

test('Results and Board retain the worst task and exact breach count on large traces', () => {
  const longTasks = Array(200_000).fill(50);
  longTasks.push(CI_GUARD.taskMs, 175);
  const table = resultsBudgetTable([{ viewport: '390', phase: 'results', switchWorst: 4, switches: 11, longTasks }], CI_GUARD);
  assert.match(table, /4\.0 \| 11 \| 175\.0 \| 200002 \| 2 \|/);
  const row = { viewport: '390', phase: 'live', kind: 'board-live', limitMs: CI_GUARD, longTasks,
    inconclusiveChecks: [{ name: 'Board', failed: ['taskBudget'] }] };
  assert.match(budgetTable([row], CI_GUARD), /175\.0 \| 200002 \| 2 \|/);
  let summary;
  guards.reportCalibration(guards.PROBE_CALIBRATION, [row], text => { summary = text; });
  assert.match(summary, /task worst 175\.0 ms \(applied limit 125\.0 ms\)/);
});

test('Board keeps both load and teardown errors and refuses damaged cold arrival times before retrying', async () => {
  const loadError = new Error('load failed'), cleanupError = new Error('remove failed');
  for (const failure of ['both', 'remove', undefined, null, NaN, -1, Infinity]) {
    const calls = [];
    const page = {
      s(method, params) {
        calls.push(method);
        if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'cold' };
        assert.equal(params.identifier, 'cold');
        if (typeof failure === 'string') throw cleanupError;
      },
      evaluate: () => ({ timings: [{ reason: 'history-worker', at: failure, ms: 1 }] }),
    };
    const run = exercise(runBudget, page, {
      largeScenario: () => ({ history: { receivedAt: NOW } }), newBoard: () => ({ setNow() {} }),
      load() { if (failure === 'both') throw loadError; }, waitForQuiet: assert.fail, settle() {},
    });
    await assert.rejects(run, error => {
      if (failure === 'both') assert.deepEqual([...error.errors], [loadError, cleanupError]);
      else if (failure === 'remove') assert.equal(error, cleanupError);
      else assert.match(error.message, /History worker arrival time/);
      return true;
    });
    assert.deepEqual(calls, ['Page.addScriptToEvaluateOnNewDocument', 'Page.removeScriptToEvaluateOnNewDocument']);
  }
});

test('a negative cold render fails even alongside a genuine timing breach, without requesting a retry', async () => {
  const page = {
    s: () => ({ identifier: 'cold' }),
    evaluate: () => ({ worker: true, lines: 3, tasks: { tasks: [], frames: [] },
      timings: [{ reason: 'history-worker', at: 0, ms: 1 }, { reason: 'history', ms: -1 }, { reason: 'history-range', ms: 126 }] }),
  };
  const done = new Error('cold check observed');
  await assert.rejects(exercise(runBudget, page, {
    largeScenario: () => ({ history: { receivedAt: NOW, points: [] } }), newBoard: () => ({ setNow() {} }),
    load() {}, settle() {}, waitForQuiet: assert.fail,
    check(_, name, ok, detail) {
      if (ok) return;
      assert.deepEqual([...detail.failed], ['finite', 'renderBudget']);
      assert.equal(detail.inconclusive, false);
      assert.equal(detail.attempts, 1);
      throw done;
    },
  }), done);
});

test('Board builds nine inputs once and observes five Desk and three History updates per fresh live board', async () => {
  const built = [], boards = [], refreshes = [], marks = [], timings = [], historyFeeds = [];
  let screen, mark, context, settles = 0, pending = 0, verified = 0;
  const hooks = {
    timings, worker: () => true, accountWorker: () => true,
    async refresh(kind) {
      // Desk's account read wins the race against the full feed. On Curve,
      // a slower sibling feed would take the pending frame's render reason.
      if (screen === 'history' && kind) {
        historyFeeds.push(kind);
        if (kind !== 'history') {
          pending++;
          await new Promise(resolve => setImmediate(resolve));
          pending--;
          return;
        }
        assert.equal(pending, 0, 'History must have its own render frame');
      }
      refreshes.push(screen);
      pending++;
      await new Promise(resolve => setImmediate(resolve));
      pending--;
      timings.push({ reason: 'history-worker', at: performance.now(), ms: 1 }, { reason: screen, ms: 1 });
    },
    async refreshAccount() { timings.push({ reason: 'account-worker', at: performance.now(), ms: 1 }); },
  };
  const page = {
    async s() { return { identifier: 'observer' }; },
    async evaluate(source) {
      if (source.includes('.refresh()')) assert.match(source, /timings\.filter[\s\S]*\.refresh\(\)/);
      return runInContext(source, context);
    },
  };
  await exercise(runBudget, page, {
    ACTOR: 'fixture', largeScenario: (_, count = 9000) => ({ history: { points: Array(count), receivedAt: NOW }, snapshot: { seq: 1001 } }),
    accountScenario: () => ({ short: { points: [] }, daily: { days: [] } }),
    wideSnapshot(_, when, seq, shift) { built.push([when, seq, shift]); return { seq, shift }; },
    newBoard: async ({ accountHistory }) => {
      const pushed = [];
      if (accountHistory) boards.push(pushed);
      return { setNow() {}, async push({ seq, shift }) {
        assert.equal(pending, 0, 'a previous read must not absorb the next push');
        pushed.push(seq);
        mark = `$${20 + shift},00`;
        return { status: 200 };
      } };
    },
    load: async (_, url, panel, ready) => {
      // CDP evaluations share one global until the next document loads.
      context = createContext({
        window: { __joedesk: hooks, __budgetTasks: { snapshot: () => ({ tasks: [], frames: [] }) } },
        performance, document: {
          querySelectorAll: () => Array(3),
          querySelector(selector) {
            if (selector.includes('.c-px')) { marks.push(mark); return { textContent: mark }; }
            return { click() {} };
          },
        },
      });
      screen = panel;
      timings.length = 0;
      if (screen === 'history') await hooks.refresh();
      else {
        assert.match(ready, /#positions .*length === 254/);
        const startup = runInContext(`(rows, ...reasons) => {
          const document = { querySelectorAll: () => Array(rows) };
          const window = { __joedesk: { timings: reasons.map(reason => ({ reason })) } };
          return ${ready};
        }`, context);
        assert.equal(startup(254, 'history-worker'), false);
        assert.equal(startup(254, 'account-worker'), false);
        assert.equal(startup(253, 'history-worker', 'account-worker'), false);
        assert.equal(startup(254, 'history-worker', 'account-worker'), true);
      }
    },
    go: async (_, panel) => {
      assert.equal(pending, 0, 'no late Desk arrival during History setup');
      screen = panel;
    },
    waitFor: async (_, expression, timeout) => {
      assert.ok(await page.evaluate(expression), expression);
      if (screen !== 'history' || !expression.includes('.filter(')) return;
      assert.equal(timeout, 30000);
      // Neither a worker arrival by itself nor a bare render can advance a
      // push. All previous pushes' complete pairs are still in the trace.
      for (const reason of ['history-worker', 'history']) {
        const index = timings.findLastIndex(t => t.reason === reason);
        const [last] = timings.splice(index, 1);
        assert.equal(await page.evaluate(expression), false, reason);
        timings.splice(index, 0, last);
      }
      verified++;
    },
    settle: async () => { settles++; },
    fetch: async () => ({ json: async () => ({ points: Array(7209) }) }),
  });
  const seq = Array.from({ length: 9 }, (_, i) => 1002 + i);
  assert.deepEqual(built, seq.map((n, i) => [at(NOW, 30 * (i + 1)), n, 30 * (i + 1)]));
  assert.deepEqual(boards, [seq, seq, seq]);
  assert.deepEqual(marks, VIEWPORTS.flatMap(() => ['$80,00', '$110,00', '$140,00', '$170,00', '$200,00']));
  assert.deepEqual(refreshes.slice(3), VIEWPORTS.flatMap(() => [...Array(5).fill('desk'), ...Array(3).fill('history')]));
  assert.deepEqual(historyFeeds, Array(3 * VIEWPORTS.length).fill(['fleet', 'state', 'results', 'actions', 'history']).flat());
  assert.equal(verified, 3 * VIEWPORTS.length);
  assert.equal(settles, 3 * (1 + 5 + 1 + 3));
});
