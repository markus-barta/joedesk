import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { NOW, at, valid } from '../scripts/browser/board.mjs';
import { workerPlan } from '../scripts/browser/group-workers.mjs';
import { createResultsView, largeResults, openResultsBoard, refreshResults, toggleReport, withTradeSummaries } from '../scripts/browser/results.mjs';
import { runResultsBudget, serveResults } from '../scripts/browser/results-budget.mjs';
import { controlCentre, createSettingsSweep } from '../scripts/browser/settings-run.mjs';
import { functionalWaits, MOUSE, VIEWPORTS } from '../scripts/browser/shots.mjs';
import { realResultsFixtureNames } from '../scripts/results-fixtures.mjs';
import { createP4Views, p4WorkerBatches, selectP4Views } from '../scripts/results-gate-plan.mjs';

test('P4 lowers the full three-browser peak on each measured main run', () => {
  // First functional group tables in ms, ordered by the old children and parent.
  const previous = [
    ['design', 'fixtures', 'cards', 'missing-days'],
    ['states', 'r1', 'ingress', 'period-hint'],
    ['partial-days', 'trade-amount', 'phone-calendar', 'vienna'],
  ];
  const groups = previous.flat();
  const profiles = [
    [550, 34844, 13659, 2511, 5618, 13802, 12965, 8885, 16078, 42159, 8106, 4621, 4347],
    [549, 35888, 13570, 2462, 5356, 13923, 13659, 9163, 16096, 42459, 7755, 4771, 4153],
    [546, 42755, 16757, 3215, 7428, 17822, 17268, 12269, 20388, 51704, 9775, 5807, 5071],
    [545, 40015, 15463, 2818, 7154, 17432, 15762, 10490, 18856, 47927, 9479, 5567, 5123],
    [544, 44546, 18471, 3541, 7884, 18133, 17446, 12500, 21784, 54834, 9549, 5811, 5870],
  ];
  const full = createP4Views(realResultsFixtureNames());
  for (const deferBudget of [false, true]) {
    const views = selectP4Views({ deferBudget }, full);
    const selected = new Set(views.map(v => v.group));
    const children = workerPlan(p4WorkerBatches({ cpus: 6, zoneSubset: false, focused: false }, selected), 6);
    const delegated = children.flat();
    assert.equal(children.length, 2);
    assert.deepEqual(children[0], previous[0]);

    // Host checks run in every browser. Each other view needs exactly one owner.
    assert.ok(selected.has('host-timezone'));
    const parent = [...selected].filter(name => name !== 'host-timezone' && !delegated.includes(name));
    assert.deepEqual(parent, ['vienna', 'r1', 'trade-amount', 'phone-calendar', 'ingress', 'period-hint',
      ...(deferBudget ? [] : ['budget'])]);
    const scheduled = [...children, parent].flatMap(batch => views.filter(v => batch.includes(v.group)));
    const expected = full.filter(v => v.group !== 'host-timezone' && !(deferBudget && v.group === 'budget'));
    assert.deepEqual(scheduled.map(v => v.name).sort(), expected.map(v => v.name).sort());

    // The isolated budget starts after the join.
    const current = [...children, parent.filter(name => name !== 'budget')];
    assert.deepEqual(current.flat().sort(), groups.toSorted());
    for (const [run, ...times] of profiles) {
      const ms = Object.fromEntries(groups.map((name, i) => [name, times[i]]));
      const peak = plan => Math.max(...plan.map(batch => batch.reduce((sum, name) => sum + ms[name], 0)));
      const before = peak(previous), after = peak(current);
      assert.ok(after < before, `#${run} deferBudget=${deferBudget}: ${after} ms vs ${before} ms`);
    }
  }
});

test('only same-board loads need a blank, and a ready previous board cannot satisfy the wait', async t => {
  const url = 'http://fixture/joe/', events = [];
  let now = 0, target;
  const polls = [];
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (fn, delay) => {
    assert.ok(polls.length < 3, 'no extra poll after the target is ready');
    polls.push(delay);
    now += delay;
    fn();
  });
  const context = {
    location: new URL('http://previous/joe/#results'),
    document: {
      readyState: 'complete', documentElement: { dataset: { ready: '1' } }, body: { dataset: { screen: 'results' } },
      getElementById(id) { assert.equal(id, 'resultsSummary'); return { hidden: false }; },
      fonts: { get ready() { events.push('fonts'); return Promise.resolve(); } },
    },
  };
  const page = {
    async s(method, params) {
      if (method === 'Input.dispatchMouseEvent') {
        assert.deepEqual(params, { type: 'mouseMoved', x: 0, y: 0 });
        events.push('mouse');
        return;
      }
      assert.equal(method, 'Page.navigate');
      events.push(params.url);
      target = params.url;
      if (params.url === 'about:blank') context.location = new URL(params.url);
    },
    async evaluate(source) {
      const result = await runInNewContext(source, context);
      if (source.includes('dataset.ready') && !result) {
        events.push('pending');
        if (context.location.origin !== new URL(url).origin) {
          context.location = new URL(target.endsWith('#desk') ? target : url + '#results?period=week&desk=all');
        } else context.document.body.dataset.screen = 'desk';
      }
      return result;
    },
  };
  functionalWaits(page);
  await openResultsBoard(page, url, 'results');
  assert.deepEqual(events.splice(0), ['mouse', url + '#results', 'pending', 'fonts']);
  await openResultsBoard(page, url, 'desk');
  assert.deepEqual(events, ['mouse', 'about:blank', url + '#desk', 'pending', 'pending', 'fonts']);
  assert.equal(polls.length, 3);
  assert.ok(polls.every(delay => delay > 0 && delay <= 16), 'each pending document retries within one frame');
});

test('Results navigation reports both setup errors and never navigates a partially configured tab', async () => {
  const pointer = Error('cannot move'), origin = Error('lost document');
  await assert.rejects(openResultsBoard({
    s(method) { assert.equal(method, 'Input.dispatchMouseEvent'); throw pointer; },
    async evaluate() { throw origin; },
  }, 'http://fixture/joe/', 'results'), { errors: [pointer, origin] });
});

test('report refresh waits for the clock and record, painting late content without repeating either read', async () => {
  for (const late of [false, true]) {
    const events = [], clock = Promise.withResolvers();
    let ready = !late;
    const context = {
      window: { __joedesk: { refresh(kind) { events.push(kind); if (kind === 'state') return clock.promise; } } },
      ready() { events.push('ready'); const result = ready; ready = true; return result; },
      requestAnimationFrame(fn) { events.push('frame'); fn(); },
      setTimeout(fn, delay) { events.push(delay); fn(); },
    };
    const page = { evaluate(script) { events.push('evaluate'); return runInNewContext(script, context); } };
    functionalWaits(page);
    const done = refreshResults(page, 'ready()');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events, ['evaluate', 'state', 'results']);
    clock.resolve();
    await done;
    assert.deepEqual(events, ['evaluate', 'state', 'results', 'ready',
      ...(late ? ['evaluate', 'ready', 'evaluate'] : []), 'frame', 'frame', 0]);
  }
});

test('a report disclosure clears its timer and listener on success, missing events and failed clicks', async () => {
  for (const mode of ['opened', 'timeout', 'failed', 'missing']) {
    let listener, timer;
    const panel = {
      querySelector() { return { click() {
        if (mode === 'failed') throw Error('click failed');
        if (mode === 'timeout') timer();
        else listener();
      } }; },
      addEventListener(type, fn) { assert.equal(type, 'toggle'); listener = fn; },
      removeEventListener(type, fn) { assert.equal(fn, listener); listener = null; },
    };
    const done = runInNewContext(`(${toggleReport})('#fees')`, {
      document: { querySelector: () => mode === 'missing' ? null : panel },
      setTimeout(fn, delay) { assert.equal(delay, 15000); timer = fn; return 42; },
      clearTimeout(id) { assert.equal(id, 42); timer = null; },
    });
    if (mode === 'opened') await done;
    else await assert.rejects(done, mode === 'failed' ? /click failed/ : mode === 'missing' ? /Missing.*#fees/ : /Timed out.*#fees/);
    assert.ok(!listener && !timer);
  }
});

test('budget session totals match independent Vienna-date accounting including empty desks and repeated templates', () => {
  const desks = Object.fromEntries(valid.data.desks.map(desk => [desk.id, desk]));
  const record = largeResults(NOW, 380, { points: [{ t: at(NOW, -86400), desks }] });
  const expected = structuredClone(record.days);
  withTradeSummaries(record);
  assert.deepEqual(record.days, expected);
  assert.ok(expected.some(day => Object.values(day.desks).some(desk => !desk.trades)));
});

test('Results budget retains load, observer removal and interceptor cleanup failures in order', async () => {
  const failures = ['load', 'observer', 'interceptor'].map(message => Error(message));
  const run = runInNewContext(`(${runResultsBudget})`, {
    validateCalibration() {}, PROBE_CALIBRATION: {}, CI_GUARD: {}, NOW, at,
    scenario: () => ({}), largeResults: () => ({ trades: [], days: [] }), TextEncoder,
    VIEWPORTS: [VIEWPORTS[0]], configure() {}, captureReferenceProbe() {}, waitFor() {},
    attemptGuard: () => ({ limitMs: {} }), load() { throw failures[0]; },
  });
  const page = { s(method, params) {
    if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'observer' };
    assert.equal(method, 'Page.removeScriptToEvaluateOnNewDocument');
    assert.equal(params.identifier, 'observer');
    throw failures[1];
  } };
  await assert.rejects(run({
    page, limits: {}, probe: assert.fail, sampleLoad() {}, waitForQuiet: assert.fail,
    newBoard: () => ({ setNow() {}, push: () => ({ status: 200 }) }),
    serve: () => async () => { throw failures[2]; },
  }), error => {
    assert.equal(error.name, 'AggregateError');
    assert.deepEqual([...error.errors], failures);
    return true;
  });
});

test('a reused Results view awaits the state render, fonts and header paint in one browser call', async () => {
  const events = [];
  let reuse = false;
  const page = {
    async s() {},
    async evaluate(source) {
      if (source.includes('matchMedia')) return MOUSE;
      if (!reuse) return true;
      events.push('evaluate');
      return runInNewContext(source, {
        window: {
          scrollTo: (x, y) => events.push([x, y]),
          __joedesk: { refresh(kind) {
            events.push(kind);
            return Promise.resolve().then(() => events.push('render'));
          } },
        },
        document: { fonts: { get ready() { return Promise.resolve().then(() => events.push('fonts')); } } },
        requestAnimationFrame(fn) { events.push('fit'); fn(); },
        setTimeout(fn, ms) { events.push(ms); fn(); },
      });
    },
  };
  const show = createResultsView(page, 'http://fixture/joe/');
  assert.equal(await show(VIEWPORTS[0], 'light'), true);
  reuse = true;
  assert.equal(await show(VIEWPORTS[1], 'dark'), false);
  assert.deepEqual(events, ['evaluate', [0, 0], 'state', 'render', 'fonts', 'fit', 0]);
});

test('the Results budget reuses encoded bytes only while the board clock stays fixed', async () => {
  let handler, now = NOW, encodes = 0;
  const responses = [], patterns = [];
  const browser = {
    on(fn) { handler = fn; },
    off(fn) { assert.equal(handler, fn); handler = null; },
    async send(method, params, session) { responses.push({ method, params, session }); },
  };
  const page = { owns: id => id !== 'other', setFetch: value => patterns.push(value) };
  const stop = await serveResults(browser, page, { clock: () => now }, {
    get trades() { encodes++; return [{ id: 'one' }]; },
  });
  const read = sessionId => handler({ method: 'Fetch.requestPaused', sessionId,
    params: { requestId: sessionId, request: { url: 'http://fixture/joe/results.json' } } });
  read('other');
  read('first');
  read('second');
  assert.equal(encodes, 1);
  now = at(now, 10);
  read('third');
  assert.equal(encodes, 2);
  assert.deepEqual(responses.map(r => r.session), ['first', 'second', 'third']);
  for (const { method, params, session } of responses) {
    const clock = session === 'third' ? now : NOW;
    assert.equal(method, 'Fetch.fulfillRequest');
    assert.equal(params.requestId, session);
    assert.equal(params.responseCode, 200);
    assert.equal(params.responseHeaders.find(h => h.name === 'X-Joe-Server-Now').value, clock);
    assert.deepEqual(JSON.parse(Buffer.from(params.body, 'base64')), { trades: [{ id: 'one' }], receivedAt: at(clock, -18) });
  }
  await stop();
  assert.deepEqual(patterns, [[{ urlPattern: '*results.json*' }], null]);
  assert.equal(handler, null);
});

test('Settings starts the resize wait while the second pointer reply is pending and awaits both', async () => {
  const events = [];
  const reply = Promise.withResolvers();
  let reads = 0;
  const page = {
    async s() {},
    async evaluate(source) {
      if (source.includes('matchMedia')) {
        events.push(++reads);
        return reads === 4 ? reply.promise : MOUSE;
      }
      if (source.includes('window.__settleSweep(820, 900)')) events.push('paint');
    },
  };
  const resize = await createSettingsSweep(page, 'light');
  await resize(810);
  const pending = resize(820).then(media => events.push(media));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, [1, 2, 3, 4, 'paint']);
  reply.resolve('changed');
  await pending;
  assert.equal(events.at(-1), 'changed');
});

test('Settings scrolls and re-queries the current control after two frames in one browser call', async () => {
  const events = [];
  let moved = false;
  const page = {
    evaluate(source) {
      events.push('evaluate');
      return runInNewContext(source, {
        innerHeight: 900,
        document: { querySelector(selector) {
          events.push(selector);
          const top = moved ? 430 : 1100;
          return {
            getBoundingClientRect: () => ({ top, bottom: top + 40, height: 40, left: 20, width: 60 }),
            scrollIntoView: ({ block }) => events.push(block),
          };
        } },
        requestAnimationFrame(fn) { events.push('frame'); fn(); },
        setTimeout(fn, ms) { events.push(ms); moved = true; fn(); },
      });
    },
  };
  assert.deepEqual({ ...await controlCentre(page, '#action') }, { x: 50, y: 450 });
  assert.deepEqual(events, ['evaluate', '#action', 'center', 'frame', 'frame', 0, '#action']);
});
