import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { acceptSnapshot } from '../contracts/accept.mjs';
import { attributeBudgetTasks, observeBudgetTasks } from '../scripts/browser/budget-tasks.mjs';
import { WIDE_FONT } from '../scripts/browser/gate.mjs';
import { readHistoryPreset, readHistorySpacing, readHistorySwitches, scrollHistoryPage } from '../scripts/browser/history-controls.mjs';
import { phaseBFonts } from '../scripts/browser/phase-b.mjs';
import { focusTermTips } from '../scripts/browser/term-focus.mjs';
import './fixtures/preview-dom.mjs';

const { sessionViews } = await import('../scripts/browser/desk-sessions.mjs');
const { historyChangeText } = await import('../scripts/browser/history-compare.mjs');

const overLimitTask = { startTime: 120, duration: 231, name: 'self', attribution: [
  { name: 'unknown', containerType: 'window', containerId: '', containerName: '', containerSrc: '' },
] };
const shortTask = { ...overLimitTask, duration: 61 };

function budgetDocument({ types = ['longtask'], fail } = {}) {
  const window = {}, observers = {};
  class Observer {
    static supportedEntryTypes = types;
    queued = [];
    constructor(callback) {
      if (fail === 'constructor') throw new Error('injected constructor detail');
      this.callback = callback;
    }
    observe({ type, buffered }) {
      if (fail === 'observe') throw new Error('injected observe detail');
      if (!types?.includes(type)) return; // Unsupported types can be silently ignored.
      this.buffered = buffered;
      observers[type] = this;
    }
    deliver(entries, options) { this.callback({ getEntries: () => entries }, this, options); }
    takeRecords() { return this.queued.splice(0); }
  }
  runInNewContext(`(${observeBudgetTasks})()`, { window, PerformanceObserver: fail === 'missing' ? undefined : Observer });
  return { tasks: observers.longtask, frames: observers['long-animation-frame'], snapshot: () => window.__budgetTasks.snapshot() };
}

function passesTaskBudget({ snapshot }) {
  const details = attributeBudgetTasks(snapshot(), [], [{ name: 'cold history', start: 100, end: Infinity }]);
  return details.filter(t => t.phases.length).every(t => t.duration < 125);
}

function assertTaskFailure(page, message) {
  assert.throws(() => passesTaskBudget(page), { message });
  page.tasks?.deliver([shortTask], { droppedEntriesCount: 0 });
  assert.throws(page.snapshot, { message });
}

test('Board task snapshots require explicit longtask support and successful registration', () => {
  assertTaskFailure(budgetDocument({ fail: 'missing' }), 'Budget longtask observation unsupported');
  for (const types of [['long-animation-frame'], null, 'longtask']) {
    assertTaskFailure(budgetDocument({ types }), 'Budget longtask observation unsupported');
  }
  for (const fail of ['constructor', 'observe']) {
    assertTaskFailure(budgetDocument({ fail }), 'Budget longtask registration failed');
  }
});

test('Board task loss invalidates empty and mixed batches until a fresh document', () => {
  const empty = budgetDocument();
  empty.tasks.deliver([], { droppedEntriesCount: 1 });
  assertTaskFailure(empty, 'Budget longtask entries dropped');

  const mixed = budgetDocument();
  mixed.tasks.deliver([shortTask]);
  assert.equal(passesTaskBudget(mixed), true);
  mixed.tasks.deliver([shortTask], { droppedEntriesCount: 1 });
  mixed.tasks.deliver([shortTask]);
  assertTaskFailure(mixed, 'Budget longtask entries dropped');
  assert.equal(passesTaskBudget(budgetDocument()), true);
});

test('Board task snapshots reject malformed supplied drop counts without coercion', () => {
  for (const droppedEntriesCount of [undefined, null, false, '0', '1', -1, 0.5, NaN, Infinity, 0n, { valueOf: () => 0 }]) {
    const page = budgetDocument();
    page.tasks.deliver([], { droppedEntriesCount });
    assertTaskFailure(page, 'Invalid budget longtask droppedEntriesCount');
  }
});

test('Board task snapshots surface callback and drain errors even after partial collection', () => {
  const broken = { ...overLimitTask, attribution: null };
  const delivery = budgetDocument();
  delivery.tasks.deliver([broken]);
  assertTaskFailure(delivery, 'Budget longtask callback failed');

  const list = budgetDocument();
  list.tasks.callback({ getEntries() { throw new Error('injected list detail'); } });
  assertTaskFailure(list, 'Budget longtask callback failed');

  const metadata = budgetDocument();
  metadata.tasks.deliver([], { get droppedEntriesCount() { throw new Error('injected count detail'); } });
  assertTaskFailure(metadata, 'Budget longtask callback failed');

  const drain = budgetDocument();
  drain.tasks.takeRecords = function () {
    delete this.takeRecords; // A second drain would succeed.
    throw new Error('injected drain detail');
  };
  assertTaskFailure(drain, 'Budget longtask drain failed');

  const queued = budgetDocument();
  queued.tasks.queued.push(shortTask, broken);
  assertTaskFailure(queued, 'Budget longtask drain failed');
});

test('Board task budget accepts a quiet observer and rejects a measured 231 ms task', () => {
  for (const types of [['longtask'], ['longtask', 'long-animation-frame']]) {
    const page = budgetDocument({ types });
    assert.equal(passesTaskBudget(page), true);
    page.tasks.deliver([], {});
    page.tasks.deliver([], { droppedEntriesCount: 0 });
    assert.deepEqual(structuredClone(page.snapshot()), { tasks: [], frames: [], hasFrames: types.includes('long-animation-frame') });
    assert.equal(passesTaskBudget(page), true);
    page.tasks.deliver([overLimitTask]);
    assert.equal(passesTaskBudget(page), false);
  }
});

test('Board task snapshots retain delivered and queued evidence once with or without frames', () => {
  const later = { ...shortTask, startTime: 210, duration: 55 };
  const frame = { startTime: 120, duration: 70, blockingDuration: 11, renderStart: 185, styleAndLayoutStart: 186, scripts: [] };
  for (const hasFrames of [false, true]) {
    const page = budgetDocument({ types: hasFrames ? ['longtask', 'long-animation-frame'] : ['longtask'] });
    assert.equal(page.tasks.buffered, true);
    assert.equal(page.frames?.buffered, hasFrames ? true : undefined);
    page.tasks.deliver([shortTask], { droppedEntriesCount: 0 });
    const first = page.snapshot();
    page.frames?.deliver([frame]);
    page.tasks.queued.push(later);
    const expected = { tasks: [shortTask, later], frames: hasFrames ? [frame] : [], hasFrames };
    assert.deepEqual(structuredClone(page.snapshot()), expected);
    assert.deepEqual(structuredClone(page.snapshot()), expected);
    assert.deepEqual(structuredClone(first), { tasks: [shortTask], frames: [], hasFrames });
    assert.equal(passesTaskBudget(page), true);
  }
});

test('Board task snapshots drain a batch larger than the function argument limit', () => {
  const page = budgetDocument();
  page.tasks.queued = Array(150_000).fill({ ...shortTask, attribution: [] });
  page.tasks.queued.push(overLimitTask);
  assert.equal(page.snapshot().tasks.length, 150_001);
  assert.equal(page.snapshot().tasks.at(-1).duration, 231);
});

test('History rejects missing desks and IDs that would coerce to a valid label', () => {
  const desk = { id: 'j', startUnits: 1n, endUnits: 2n };
  const interval = { ok: true, startAt: '2026-10-14T13:00:00.000Z', endAt: '2026-10-14T13:01:00.000Z' };
  assert.throws(() => historyChangeText(null), /comparison interval/);
  for (const other of [null, undefined, { ...desk, id: ['j'] }, { ...desk, id: ['joe'] }]) {
    assert.throws(() => historyChangeText({ ...interval, desks: [desk, other] }), /Invalid desk.*index 1/);
  }
});

function historyPage(events) {
  const el = { dataset: { range: '1w', x1: 2000, k1: 2000 }, getAttribute: name => name === 'aria-pressed' ? 'true' : '',
    click: () => events.push('click'), matches: () => false, querySelector: () => el, querySelectorAll: () => [], getBoundingClientRect: () => ({}) };
  const context = {
    window: {}, scrollY: 10, innerWidth: 390,
    document: { documentElement: {}, getElementById: () => el, querySelector: () => el, querySelectorAll: () => [el] },
    requestAnimationFrame(fn) { events.push('frame'); fn(); },
    setTimeout(fn, delay) { assert.equal(delay, 0); events.push('paint'); el.dataset.x1 = 2000; fn(); },
  };
  const page = { evaluate(source) { events.push('evaluate'); return runInNewContext(source, context); } };
  return { page, context, el };
}

test('History reads the preset with its click and retries only a delayed draw', async () => {
  const events = [], { page, el } = historyPage(events);
  for (const late of [false, true]) {
    if (late) el.dataset.x1 = 0;
    const state = await readHistoryPreset(page, '1w', assert.fail);
    assert.equal(state.x1, 2000);
    assert.deepEqual(events.splice(0), ['evaluate', 'click', ...(late ? ['evaluate', 'frame', 'paint'] : [])]);
  }
});

test('History samples the current SVG and strip for every preset, including a short middle gap', () => {
  const clicks = [];
  const label = (x, y) => ({ getAttribute: key => ({ x, y })[key] });
  const document = {
    querySelector(selector) {
      if (selector !== '#histChart > svg') return { click() { clicks.push(selector.match(/data-range="(\w+)"/)[1]); } };
      const height = 100 + clicks.length;
      return { viewBox: { baseVal: { height } }, querySelectorAll: query => query.includes('"end"')
        ? [label(1, 90), label(1, 30), label(65, 50)]
        : [label(100, height - 6), label(40, height - 6), label(60, height - 9)] };
    },
    querySelectorAll: () => [label(0), label(clicks.at(-1) === '1m' ? 55 : 56)],
  };
  const result = structuredClone(runInNewContext(`(${readHistorySpacing})()`, { document }));
  assert.deepEqual(clicks, ['1d', '1w', '1m', 'ytd', 'all']);
  assert.deepEqual(result, clicks.map(range => ({ range, counts: [2, 2, 2], y: [60], x: [60], strip: [range === '1m' ? 55 : 56] })));
});

test('History waits for early and late scrollend, and removes the listener and deadline on failures', async () => {
  for (const mode of ['early', 'late', 'timeout', 'input failure']) {
    const events = [], { page, context } = historyPage(events);
    let listener, timer;
    context.document.addEventListener = (name, fn, options) => {
      assert.equal(name, 'scrollend');
      assert.equal(options.once, true);
      listener = fn;
    };
    context.document.removeEventListener = (name, fn) => {
      assert.equal(name, 'scrollend');
      assert.equal(fn, listener);
      listener = null;
    };
    page.s = async (_, { type }) => {
      assert.ok(listener);
      if (mode === 'input failure') throw Error(mode);
      if (type === 'touchEnd' && mode === 'early') listener();
    };
    const paint = context.setTimeout;
    context.setTimeout = (fn, delay) => {
      if (!delay) return paint(fn, delay);
      assert.equal(delay, 15000);
      if (mode === 'late') setImmediate(listener);
      if (mode === 'timeout') fn();
      timer = 1;
      return timer;
    };
    context.clearTimeout = id => { assert.equal(id, timer); timer = null; };
    const done = scrollHistoryPage(page, { x: 0, y: 200 }, { x: 4, y: 20 });
    if (mode === 'timeout') await assert.rejects(done, /scrollend.*scrollY=10/);
    else if (mode === 'input failure') await assert.rejects(done, /input failure/);
    else {
      assert.equal((await done).scrollY, 10);
      assert.deepEqual(events, ['evaluate', 'evaluate', 'frame', 'frame', 'paint', 'evaluate']);
    }
    assert.ok(!listener && !timer);
    assert.deepEqual(context.window, {});
  }
});

test('a failed History swipe cancels the active contact and removes the scroll listener', async () => {
  const { page, context } = historyPage([]);
  const inputs = [], listeners = new Set();
  context.document.addEventListener = (_, fn) => listeners.add(fn);
  context.document.removeEventListener = (_, fn) => assert.ok(listeners.delete(fn));
  page.s = async (_, { type, touchPoints }) => {
    inputs.push(type);
    if (type === 'touchMove') throw Error('move failed');
    if (type === 'touchCancel') assert.deepEqual(touchPoints, []);
  };
  await assert.rejects(scrollHistoryPage(page, { x: 0, y: 200 }, { x: 4, y: 20 }), /move failed/);
  assert.deepEqual(inputs, ['touchStart', 'touchMove', 'touchCancel']);
  assert.equal(listeners.size, 0);
  assert.deepEqual(context.window, {});
});

test('term focus releases a lost term at the real deadline even with both page clocks frozen', async () => {
  let elapsed = 0, blurs = 0;
  const node = {
    dataset: { term: 'a' }, isConnected: true,
    focus() { document.activeElement = node; },
    getAttribute: () => '',
    blur() { blurs++; document.activeElement = null; },
  };
  const document = {
    timeline: { currentTime: 0 }, hasFocus: () => true,
    querySelectorAll: () => elapsed ? [] : [node], getElementById: () => null,
  };
  const [result] = await runInNewContext(`(${focusTermTips})('', { a: 'A' })`, {
    document, __audit: { visible: () => true }, performance: { now: () => 0 },
    Performance: { prototype: { now: () => elapsed } },
    requestAnimationFrame(fn) { elapsed += 500; assert.ok(elapsed <= 2000); fn(); },
  });
  assert.equal(elapsed, 2000);
  assert.ok(result.failed.includes('connected') && result.failed.includes('ownTip'));
  assert.equal(blurs, 1);
  assert.equal(document.activeElement, null);
});

test('History reads each switch after its frame, including a transient shift and both All clicks', async () => {
  const clicks = [], location = { hash: '' };
  let frame = 0;
  const context = {
    location, URLSearchParams,
    MouseEvent: class { constructor(type, options) { Object.assign(this, { type }, options); } },
    document: { querySelector(selector) {
      return { dispatchEvent(event) {
        assert.equal(event.type, 'click');
        assert.equal(event.bubbles, true);
        assert.equal(clicks.length, frame);
        const [, kind, value] = selector.match(/^\.hist-tools \[data-(range|hdesk)="(\w+)"\]$/);
        clicks.push(`${event.shiftKey ? 'Shift+' : ''}${kind}:${value}`);
      } };
    } },
    requestAnimationFrame(done) {
      location.hash = `#results?view=curve&desk=observed-${++frame}`;
      done();
    },
    __audit: { rects: selectors => selectors.map(key => ({ key, top: frame === 7 ? 3 : 0 })) },
  };
  const readings = structuredClone(await runInNewContext(`(${readHistorySwitches})(['#histChart'])`, context));
  assert.deepEqual(clicks, [
    'range:1d', 'range:all', 'range:1m', 'range:ytd', 'hdesk:j', 'hdesk:joel', 'Shift+hdesk:j',
    'hdesk:all', 'hdesk:joe', 'Shift+hdesk:joe', 'hdesk:all', 'hdesk:all', 'range:1w',
  ]);
  assert.deepEqual(readings.map(r => r.desk), clicks.map((_, i) => `observed-${i + 1}`));
  assert.deepEqual(readings.map(r => r.expected).filter(Boolean), ['j', 'joel', 'j,joel', 'all', 'joe', 'none', 'all', 'all']);
  assert.deepEqual(readings.filter(r => r.boxes[0].top).map(r => r.step), ['[data-hdesk="j"]']);
  for (const hash of ['#desk?view=curve&desk=j', '#results?desk=j', '#results?view=curve&desk=j&desk=joe']) {
    context.requestAnimationFrame = done => { frame++; location.hash = hash; done(); };
    await assert.rejects(runInNewContext(`(${readHistorySwitches})([])`, context), /Invalid History route/);
  }
});

test('each Desk session starts fresh, isolates phone navigation and retains every viewport and theme', () => {
  const names = ['1440', '1024', '390', '360'].flatMap(width => [`${width}-light`, `${width}-dark`]);
  const name = v => `${v.viewport.name}-${v.theme}`;
  for (const live of [true, false]) {
    const views = sessionViews(live);
    assert.deepEqual(views.map(name), names);
    assert.deepEqual(views.filter(v => v.touch).map(name), live ? names.slice(4) : []);
    assert.deepEqual(views.filter(v => v.reload).map(name), live ? ['1440-light', ...names.slice(4)] : ['1440-light', '390-light']);
  }
});

test('Phase B submits both fonts and shares only the unchanged exact fixture', () => {
  const fixtures = JSON.parse(readFileSync(new URL('../fixtures/phase-b.json', import.meta.url)));
  for (const mixed of [false, true]) {
    const fixture = mixed ? fixtures.mixed : fixtures.exact;
    const fonts = phaseBFonts(mixed);
    assert.deepEqual(fonts.map(f => [f.font, f.reuse]), [[null, false], [WIDE_FONT, !mixed]]);
    let previous;
    for (const { data, reuse } of fonts) {
      const accepted = acceptSnapshot('data', data, reuse ? previous : null, fixture.receivedAt);
      assert.equal(accepted.status, 200);
      assert.deepEqual(accepted.value, { ...fixture, seq: fixture.seq + Number(reuse) });
      previous = accepted;
    }
  }
});
