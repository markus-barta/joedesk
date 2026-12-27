// JOED-145: History's shown window (presets, pan, zoom, resize, follow), the
// overview strip's mapping and targets, the wheel/pinch/scroll rules, the
// time axis, the comparison line, the no-data bands, and the server's
// gap-preserving compaction with what the page reads from it.
// Model and chart inspection, no browser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import dstWeeks from '../fixtures/results/dst-weeks.json' with { type: 'json' };
import { immutableJson } from '../server/account-store.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { scenario } from '../scripts/browser/board.mjs';
import { drag, historyControlChecks, historySummaryControls, press, scrollHistoryPage } from '../scripts/browser/history-controls.mjs';
import { navigate, screenshot, setPointer, waitFor } from '../scripts/browser/shots.mjs';

const hm = await import('../public/joe/history-model.js');
const { wheelIntent, createWheelLatch, wheelPixels, wheelZoomFactor, overviewTargets } = await import('../public/joe/chart.js');
const { HS, historyChart, wallTicks, historyPointDetails } = await import('../public/joe/history.js');
const { axisLabels, chartScope, compareLine, overviewSvg, bookkeepingHtml, eventsHtml } = await builders('history.js',
  ['axisLabels', 'chartScope', 'compareLine', 'overviewSvg', 'bookkeepingHtml', 'eventsHtml']);
const { compactPoints, compactHistory, boundHistory, measureHistory, HISTORY_WARNING } = await import('../server/history.mjs');
const { emptyContinuity, continuityClaims } = await import('../public/joe/history-continuity.js');
const { CONTRACTS, validateContract } = await import('../contracts/index.mjs');
const { timeHM } = await import('../public/joe/format.js');
const { historyChangeText } = await import('../scripts/browser/history-compare.mjs');

const MIN = 60e3, HOUR = 3600e3, DAY = 864e5, GAP = 20 * MIN;
const K0 = Date.parse('2026-10-07T00:00:00.000Z'), K1 = K0 + 7.75 * DAY, RANGE = [K0, K1];
const repeatedViennaTimes = ['rt-fixture-009', 'rt-fixture-012'].map(id =>
  Date.parse(dstWeeks.trades.find(trade => trade.id === id).closedAt));
const span = ([a, b]) => b - a;
const inside = ([a, b], [k0, k1] = RANGE) => a >= k0 && b <= k1 && a <= b;

test('JOED-145 view: a window is placed inside the range, exactly on an edge when pushed past it', () => {
  assert.deepEqual(hm.placeWindow(RANGE, DAY, K0 + 3 * DAY, 0.5), [K0 + 2.5 * DAY, K0 + 3.5 * DAY]);
  assert.deepEqual(hm.placeWindow(RANGE, DAY, K0 - 5 * DAY, 0), [K0, K0 + DAY], 'clamped at the start');
  assert.deepEqual(hm.placeWindow(RANGE, DAY, K1 + 5 * DAY, 1), [K1 - DAY, K1], 'clamped at the end, ending exactly at the newest time');
  assert.deepEqual(hm.placeWindow(RANGE, 40 * DAY, K0, 0), RANGE, 'never wider than the range');
  assert.equal(span(hm.placeWindow(RANGE, MIN, K0 + DAY)), hm.MIN_VIEW_MS, 'never narrower than five minutes');
  const tiny = [K0, K0 + 2 * MIN];
  assert.deepEqual(hm.placeWindow(tiny, MIN, K0, 0), tiny, 'a range shorter than five minutes is the smallest window');
});

test('JOED-145 view: panning keeps the width and stops on an edge without jitter', () => {
  const day = hm.presetWindow(RANGE, '1d');
  const earlier = hm.panWindow(RANGE, day, -6 * HOUR);
  assert.deepEqual(earlier, [day[0] - 6 * HOUR, day[1] - 6 * HOUR]);
  let w = hm.panWindow(RANGE, day, -30 * DAY);
  assert.deepEqual(w, [K0, K0 + DAY], 'a long pan rests on the start');
  for (let i = 0; i < 20; i++) { const next = hm.panWindow(RANGE, w, -HOUR); assert.deepEqual(next, w, 'further pans past the edge change nothing'); w = next; }
  w = hm.panWindow(RANGE, w, 30 * DAY);
  assert.deepEqual(w, [K1 - DAY, K1], 'and on the end');
  for (let i = 0; i < 20; i++) assert.deepEqual(hm.panWindow(RANGE, w, 7 * MIN), [K1 - DAY, K1]);
  assert.deepEqual(hm.panWindow(RANGE, earlier, 0), earlier);
});

test('JOED-145 view: zoom keeps the time under the pointer and stops at five minutes and at the whole range', () => {
  const week = hm.presetWindow(RANGE, '1w'), at = week[0] + 0.3 * span(week);
  const z = hm.zoomWindow(RANGE, week, 0.5, at);
  assert.ok(Math.abs((at - z[0]) / span(z) - 0.3) < 1e-9, 'the anchor keeps its place on screen');
  assert.equal(span(z), span(week) / 2);
  let w = z;
  for (let i = 0; i < 60; i++) w = hm.zoomWindow(RANGE, w, 0.5, at);
  assert.equal(span(w), hm.MIN_VIEW_MS, 'zooming in stops at five minutes of data');
  assert.ok(Math.abs((at - w[0]) / span(w) - 0.3) < 1e-6);
  assert.deepEqual(hm.zoomWindow(RANGE, w, 0.5, at), w, 'more zooming in changes nothing');
  for (let i = 0; i < 60; i++) w = hm.zoomWindow(RANGE, w, 2, at);
  assert.deepEqual(w, RANGE, 'zooming out stops at everything kept, exactly');
  const edge = hm.zoomWindow(RANGE, [K0, K0 + DAY], 3, K0 + DAY / 2);
  assert.ok(inside(edge) && edge[0] === K0 && span(edge) === 3 * DAY, 'zooming out at an edge shifts inward, never outside');
  assert.ok(inside(hm.zoomWindow(RANGE, [K1 - HOUR, K1], 0.25, K1)) && hm.zoomWindow(RANGE, [K1 - HOUR, K1], 0.25, K1)[1] === K1, 'zooming at the newest time keeps the end there');
});

test('JOED-145 view: an edge handle moves only its edge and keeps five minutes', () => {
  const w = [K0 + DAY, K0 + 2 * DAY];
  assert.deepEqual(hm.resizeWindow(RANGE, w, 'from', K0 + 1.5 * DAY), [K0 + 1.5 * DAY, K0 + 2 * DAY]);
  assert.deepEqual(hm.resizeWindow(RANGE, w, 'from', K0 + 3 * DAY), [K0 + 2 * DAY - hm.MIN_VIEW_MS, K0 + 2 * DAY], 'the start never passes the end');
  assert.deepEqual(hm.resizeWindow(RANGE, w, 'from', K0 - DAY), [K0, K0 + 2 * DAY]);
  assert.deepEqual(hm.resizeWindow(RANGE, w, 'to', K1 + DAY), [K0 + DAY, K1]);
  assert.deepEqual(hm.resizeWindow(RANGE, w, 'to', K0), [K0 + DAY, K0 + DAY + hm.MIN_VIEW_MS], 'the end never passes the start');
});

test('JOED-145 view: Follow keeps the width and the newest time; only a window at the end follows', () => {
  const past = [K0 + DAY, K0 + 2 * DAY];
  assert.deepEqual(hm.followWindow(RANGE, past), [K1 - DAY, K1]);
  assert.equal(hm.atLiveEdge(RANGE, [K1 - DAY, K1]), true);
  assert.equal(hm.atLiveEdge(RANGE, [K1 - DAY - 60e3, K1 - 60e3]), true, 'within about two pixels of the end');
  assert.equal(hm.atLiveEdge(RANGE, [K1 - DAY - 10 * MIN, K1 - 10 * MIN]), false);
  assert.equal(hm.atLiveEdge(RANGE, past), false);
  // The range grows with new history: a following view moves, a parked one stays.
  const later = [K0, K1 + HOUR];
  assert.deepEqual(hm.resolveView(later, { view: [K1 - DAY, K1], follow: true }), [K1 + HOUR - DAY, K1 + HOUR]);
  assert.deepEqual(hm.resolveView(later, { view: past, follow: false }), past);
});

test('JOED-145 view: a move keeps Follow only if it ends exactly at the newest time; a pixel back leaves it, small moves add up', () => {
  const day = hm.presetWindow(RANGE, '1d'), perPx = DAY / 800;
  assert.equal(hm.endsAtNewest(RANGE, day), true);
  const back = hm.panWindow(RANGE, day, -perPx);
  assert.equal(hm.endsAtNewest(RANGE, back), false, 'one pixel into the past leaves Follow');
  assert.equal(hm.atLiveEdge(RANGE, back), true, 'though it is within the two pixels the drawing treats as the end');
  let w = day;
  for (let i = 0; i < 10; i++) w = hm.panWindow(RANGE, w, -0.25 * perPx);
  assert.ok(Math.abs(w[1] - (K1 - 2.5 * perPx)) < 1e-3 && span(w) === DAY, 'ten quarter-pixel moves add up to two and a half pixels');
  assert.equal(hm.endsAtNewest(RANGE, hm.panWindow(RANGE, w, 10 * perPx)), true, 'a move past the end rests exactly on it and follows again');
  assert.equal(hm.endsAtNewest(RANGE, hm.zoomWindow(RANGE, day, 0.5, K1)), true, 'zooming at the newest time keeps following');
});

test('JOED-145 view: presets end at the newest time; Month longer than the kept history shows all of it', () => {
  assert.deepEqual(hm.presetWindow(RANGE, 'all'), RANGE);
  assert.deepEqual(hm.presetWindow(RANGE, '1d'), [K1 - DAY, K1]);
  assert.deepEqual(hm.presetWindow(RANGE, '1w'), [K1 - 7 * DAY, K1]);
  assert.deepEqual(hm.presetWindow(RANGE, '1m'), RANGE);
  assert.equal(hm.presetSpan(RANGE, '1m'), span(RANGE));
  assert.equal(hm.windowPreset(RANGE, [K1 - 7 * DAY, K1]), '1w');
  assert.equal(hm.windowPreset(RANGE, [K0 + DAY, K0 + 8 * DAY - 0.25 * DAY]), null, 'a width between presets presses none');
  assert.equal(hm.windowPreset(RANGE, [K0 + DAY, K0 + 2 * DAY]), '1d', 'the width decides; Follow says where it is');
  assert.equal(hm.windowPreset(RANGE, RANGE), 'all', 'everything kept is Fit all');
  assert.equal(hm.windowPreset(RANGE, RANGE, '1m'), '1m', 'unless Month was chosen and shows the same');
  assert.equal(hm.windowPreset(RANGE, [K0 + 3 * HOUR, K0 + 6 * HOUR], '1w'), null);
  const short = [K1 - 3 * HOUR, K1];
  assert.deepEqual(hm.presetWindow(short, '1d'), short, 'a Day longer than three hours of history shows all three');
});

test('Curve: This year follows Vienna midnight, available history and the chart zoom floor', () => {
  const start = Date.parse('2026-12-31T23:00:00Z');
  const range = [start - 3 * DAY, start + 2 * HOUR];
  const year = hm.resolveView(range, { preset: 'ytd' });
  assert.deepEqual(year, [start, range[1]], 'the new year has begun in Vienna');
  assert.equal(hm.windowPreset(range, year, 'ytd'), 'ytd');
  assert.equal(hm.windowPreset(range, hm.panWindow(range, year, -HOUR), 'ytd'), null);
  assert.deepEqual(hm.presetWindow(RANGE, 'ytd'), RANGE, 'only retained observations');
  assert.equal(hm.windowPreset(RANGE, RANGE, 'ytd'), 'ytd');
  const midnight = [range[0], start + MIN];
  assert.equal(span(hm.resolveView(midnight, { preset: 'ytd' })), hm.MIN_VIEW_MS);
  assert.equal(hm.windowPreset(midnight, hm.presetWindow(midnight, 'ytd'), 'ytd'), 'ytd');
});

test('JOED-145 view: a manual view is kept inside the range with its own width', () => {
  assert.deepEqual(hm.resolveView(RANGE, { preset: '1w', view: null }), [K1 - 7 * DAY, K1]);
  const narrow = [K0 + 30e3, K0 + 114e3];
  assert.deepEqual(hm.resolveView(RANGE, { view: narrow, follow: false }), [K0, K0 + hm.MIN_VIEW_MS], 'a view under five minutes widens to five, inside the range');
  assert.deepEqual(hm.resolveView(RANGE, { view: [K0 - DAY, K0 + DAY], follow: false }), [K0, K0 + 2 * DAY], 'moved inside, same width');
  assert.deepEqual(hm.resolveView(RANGE, { view: [K0 - 40 * DAY, K1 + DAY], follow: false }), RANGE);
  assert.deepEqual(hm.keepInside(RANGE, [K1, K1 + DAY]), [K1 - DAY, K1]);
});

test('JOED-145 view: every resolve holds the five-minute floor, also after newer history arrives; a view of no width is repaired', () => {
  const young = [K0, K0 + 2 * MIN];
  assert.deepEqual(hm.resolveView(young, { view: young, follow: false }), young, 'with two minutes kept, those two minutes are the smallest window');
  const later = [K0, K0 + DAY];
  assert.deepEqual(hm.resolveView(later, { view: young, follow: false }), [K0, K0 + 5 * MIN], 'once more is kept, the parked view widens to five minutes');
  assert.deepEqual(hm.resolveView(later, { view: young, follow: true }), [K0 + DAY - 5 * MIN, K0 + DAY], 'a following one too, at the newest time');
  const mid = K0 + 6 * HOUR;
  for (const view of [[mid, mid], [mid + 30e3, mid - 30e3], [mid - 30e3, mid + 30e3]]) {
    assert.deepEqual(hm.resolveView(later, { view, follow: false }), [mid - 2.5 * MIN, mid + 2.5 * MIN], `${view.map(x => (x - mid) / 1000)} s around its time widens to five minutes there`);
  }
  assert.deepEqual(hm.resolveView(later, { view: [K0 + DAY - MIN, K0 + DAY - MIN], follow: false }), [K0 + DAY - 5 * MIN, K0 + DAY], 'near the end it widens inside the range');
  for (let i = 0; i < 5; i++) assert.ok(span(hm.resolveView([K0, K0 + DAY + i * MIN], { view: [mid, mid], follow: false })) === 5 * MIN, 'and stays repaired as the range grows');
});

test('JOED-145 view: a glide eases from one window to the next and lands exactly', () => {
  const from = [K0, K1], to = [K1 - DAY, K1];
  assert.deepEqual(hm.lerpWindow(from, to, 0), from);
  assert.deepEqual(hm.lerpWindow(from, to, 1), to);
  assert.deepEqual(hm.lerpWindow(from, to, 1.2), to);
  assert.equal(hm.easeOut(0), 0);
  assert.equal(hm.easeOut(1), 1);
  let last = -1;
  for (let t = 0; t <= 1; t += 0.05) { const e = hm.easeOut(t); assert.ok(e >= last); last = e; }
  assert.ok(hm.easeOut(0.5) > 0.5, 'fast first, settling at the end');
});

test('JOED-145 overview: the strip maps the whole range onto its width and back', () => {
  const width = 800;
  assert.equal(hm.toStrip(RANGE, width, K0), 0);
  assert.equal(hm.toStrip(RANGE, width, K1), width);
  assert.equal(hm.toStrip(RANGE, width, K0 + span(RANGE) / 4), 200);
  assert.equal(hm.toStrip(RANGE, width, K0 - DAY), 0, 'outside the range sits on its edge');
  assert.equal(hm.toStrip(RANGE, width, K1 + DAY), width);
  for (const px of [0, 1, 123.5, 400, 799, 800]) assert.ok(Math.abs(hm.toStrip(RANGE, width, hm.fromStrip(RANGE, width, px)) - px) < 1e-6);
  assert.equal(hm.fromStrip(RANGE, width, -40), K0);
  assert.equal(hm.fromStrip(RANGE, width, 900), K1);
  assert.equal(hm.toStrip([K0, K0], width, K0), 0, 'an empty range has no positions');
  assert.equal(hm.fromStrip(RANGE, 0, 10), K0);
});

test('JOED-145 overview: the window stays a 44 px drag target and the edge handles keep their boxes beside it', () => {
  const t = overviewTargets({ width: 800, left: 200, right: 600, hit: 16 });
  assert.deepEqual(t.win, { x: 200, w: 400, hit: { x: 200, w: 400 } });
  assert.deepEqual([t.from.x, t.from.w, t.from.gx], [192, 16, 200]);
  assert.deepEqual([t.to.x, t.to.w, t.to.gx], [592, 16, 600]);
  // A window narrower than a finger (Day on a phone): its target is 44 px
  // around its middle and the handles sit outside that target.
  const narrow = overviewTargets({ width: 190, left: 100, right: 104, hit: 44 });
  assert.deepEqual(narrow.win.hit, { x: 80, w: 44 });
  assert.deepEqual([narrow.from.x, narrow.from.w, narrow.to.x, narrow.to.w], [36, 44, 124, 44]);
  // At the newest time the end handle uses the room beside the track.
  const live = overviewTargets({ width: 260, left: 241.4, right: 260, hit: 44, lo: -64, hi: 284 });
  assert.deepEqual(live.win.hit, { x: 216, w: 44 });
  assert.deepEqual([live.from.x, live.from.w, live.to.x, live.to.w], [172, 44, 260, 24]);
  for (const [left, right] of [[0, 0.4], [0, 190], [189.7, 190], [0, 30], [170, 190], [100, 104], [60, 130], [95, 95]]) {
    for (const room of [{}, { lo: -64, hi: 214 }]) {
      const p = overviewTargets({ width: 190, left, right, hit: 44, ...room }), lo = room.lo ?? 0, hi = room.hi ?? 190;
      const { x, w } = p.win.hit, c = x + w / 2, mid = (left + right) / 2, at = `${left}–${right} in ${lo}…${hi}`;
      assert.ok(w >= 44 && x >= 0 && x + w <= 190 && x <= Math.max(left, mid - 22) + 1e-9 && x + w >= Math.min(right, mid + 22) - 1e-9, `a 44 px target over the window for ${at}`);
      assert.ok(p.from.x + p.from.w <= c - 22 + 1e-9 && p.to.x >= c + 22 - 1e-9, `no handle covers the target's middle 44 px for ${at}`);
      assert.ok(p.from.x >= lo && p.to.x + p.to.w <= hi + 1e-9 && p.from.w <= 44 && p.to.w <= 44, `handles inside the room for ${at}`);
      assert.ok(p.from.gx >= p.from.x && p.from.gx <= p.from.x + p.from.w && p.to.gx >= p.to.x && p.to.gx <= p.to.x + p.to.w, `each grip in its own box for ${at}`);
      if (room.lo !== undefined) assert.ok(p.from.w >= 24 && p.to.w >= 24, `with room beside the track both handles stay reachable for ${at}`);
    }
  }
  const wide = overviewTargets({ width: 190, left: 0, right: 190, hit: 44 });
  assert.deepEqual([wide.from.x, wide.to.x], [0, 146], 'a full window keeps its handles at the strip ends');
  assert.deepEqual(overviewTargets({ width: 30, left: 10, right: 12, hit: 16 }).win.hit, { x: 0, w: 30 }, 'a strip narrower than a finger is all target');
});

test('History reads each summary once after the click observer or the scheduled key draw', async () => {
  const events = [], frames = [];
  let summary;
  class Input {
    constructor(type, options) { this.type = type; Object.assign(this, options); }
  }
  const document = {
    querySelector: selector => selector === '#missing' ? null : {
      dispatchEvent(event) {
        events.push([selector, event.type, event.bubbles]);
        const paint = () => { summary = { innerText: event.shiftKey ? ' J  +  Joe ' : event.key }; };
        if (event.type === 'click') queueMicrotask(paint);
        else frames.push(paint);
      },
    },
    getElementById(id) { assert.equal(id, 'histDailyMoves'); return summary; },
  };
  const page = { evaluate: source => runInNewContext(source, {
    document, MouseEvent: Input, KeyboardEvent: Input,
    requestAnimationFrame(done) { events.push('frame'); frames.shift()(); done(); },
  }) };
  const { click, key } = historySummaryControls(page, 'histDailyMoves');
  assert.equal(await click('[data-hdesk="joe"]', true), 'J + Joe');
  assert.equal(await key('#histWin', 'End'), 'End');
  await assert.rejects(click('#missing'), /Missing History control: #missing/);
  assert.deepEqual(events, [['[data-hdesk="joe"]', 'click', true], ['#histWin', 'keydown', true], 'frame']);
});

test('History releases unacknowledged input and preserves both failures', async () => {
  for (const [run, down, up] of [
    [page => press(page, 'ArrowLeft'), 'keyDown', 'keyUp'],
    [page => drag(page, { x: 1, y: 1 }, { x: 2, y: 2 }), 'mousePressed', 'mouseReleased'],
    [page => scrollHistoryPage(page, {}, {}), 'touchStart', 'touchCancel'],
  ]) {
    const sent = [], lost = Error('lost acknowledgement'), release = Error('release');
    const page = { evaluate() {}, s(_, { type }) {
      if (type === 'mouseMoved') return;
      sent.push(type);
      throw type === down ? lost : release;
    } };
    await assert.rejects(run(page), error => {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(error.errors, [lost, release]);
      return true;
    });
    assert.deepEqual(sent, [down, up]);
  }
});

test('History releases an interrupted drag at its last successful move and reports a failed release too', async () => {
  const move = Error('move'), release = Error('release'), inputs = [];
  const page = { s(method, event) {
    assert.equal(method, 'Input.dispatchMouseEvent');
    inputs.push([event.type, event.x]);
    if (event.type === 'mouseMoved' && event.x === 30) throw move;
    if (event.type === 'mouseReleased') throw release;
  } };
  await assert.rejects(drag(page, { x: 10, y: 1 }, { x: 40, y: 1 }, { steps: 3 }), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [move, release]);
    return true;
  });
  assert.deepEqual(inputs, [['mouseMoved', 10], ['mousePressed', 10], ['mouseMoved', 20], ['mouseMoved', 30], ['mouseReleased', 20]]);
});

test('History restores an existing page clock on refresh failure and clears swipe state even if removal fails', async () => {
  const refresh = Error('refresh'), move = Error('move'), remove = Error('remove');
  const context = {
    performance: { now: () => 42 }, window: { __joedesk: { refresh() { throw refresh; } } },
    document: { addEventListener() {}, removeEventListener() { throw remove; } },
  };
  const saved = Object.getOwnPropertyDescriptor(context.performance, 'now');
  const page = { evaluate: source => runInNewContext(source, context),
    s(_, event) { if (event.type === 'touchMove') throw move; } };
  await assert.rejects(historyControlChecks({ page, viewport: { mobile: false } }), error => error === refresh);
  assert.deepEqual(Object.getOwnPropertyDescriptor(context.performance, 'now'), saved);
  assert.equal(Object.hasOwn(context.window, '__restoreHistoryClock'), false);
  await assert.rejects(scrollHistoryPage(page, { x: 0, y: 100 }, { x: 0, y: 0 }), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [move, remove]);
    return true;
  });
  assert.equal(Object.hasOwn(context.window, '__historySwipe'), false);
});

test('History page setup surfaces bad navigation and wait failures and resets an unacknowledged touch override', async () => {
  await assert.rejects(navigate({ s: () => ({ isDownload: true }) }, 'about:blank'), /download/);
  const syntax = Error('evaluate: SyntaxError: invalid selector'), lost = Error('lost context');
  await assert.rejects(waitFor({ evaluate() { throw syntax; } }, 'bad', 0), error => error === syntax);
  await assert.rejects(waitFor({ evaluate() { throw lost; } }, 'loading', 0), error => error.cause === lost);
  const changes = [];
  const page = { s(method, params) {
    if (method === 'Emulation.setTouchEmulationEnabled') {
      changes.push(params.enabled);
      if (params.enabled) throw lost;
    }
  } };
  await assert.rejects(setPointer(page, true), error => error === lost);
  await setPointer(page, false);
  await setPointer(page, false);
  assert.deepEqual(changes, [true, false]);
});

test('History captures reject noncanonical screenshot bytes and restore the viewport', async () => {
  const viewport = { width: 390, height: 844, mobile: true };
  for (const data of ['-___', 'AB==', 'AAH=']) {
    const heights = [];
    const page = { evaluate: source => source.includes('scrollHeight') ? 1200 : undefined,
      s(method, params) {
        if (method === 'Page.captureScreenshot') return { data };
        heights.push(params.height);
      } };
    await assert.rejects(screenshot(page, viewport), /Invalid screenshot encoding/);
    assert.deepEqual(heights, [1200, 844]);
  }
});

test('JOED-145 input: a wheel zooms with ⌘ or Ctrl (pinch), pans sideways, and a plain vertical wheel is the page’s', () => {
  assert.equal(wheelIntent({ deltaY: -3, ctrlKey: true }), 'zoom', 'Chrome and Firefox send a pinch as a Ctrl wheel');
  assert.equal(wheelIntent({ deltaY: 100, metaKey: true }), 'zoom', '⌘ with a mouse wheel');
  assert.equal(wheelIntent({ deltaX: 40, deltaY: 6 }), 'pan', 'a two-finger sideways swipe');
  assert.equal(wheelIntent({ deltaX: -40, deltaY: -39 }), 'pan');
  assert.equal(wheelIntent({ deltaY: 100, shiftKey: true }), 'pan', 'Shift with a vertical wheel');
  assert.equal(wheelIntent({ deltaY: 100 }), 'page', 'a plain vertical wheel scrolls the page');
  assert.equal(wheelIntent({ deltaX: 2, deltaY: 30 }), 'page', 'a vertical scroll with some drift');
  assert.equal(wheelIntent({}), 'page');
});

test('JOED-145 input: diagonal noise keeps a gesture’s meaning until the wheel rests; a plain wheel more vertical than sideways is always the page’s', () => {
  let latch = createWheelLatch(200);
  assert.equal(latch({ deltaX: 30, deltaY: 2 }, 0), 'pan');
  assert.equal(latch({ deltaX: 6, deltaY: 6 }, 8), 'pan', 'a sideways swipe wobbling diagonally keeps panning');
  assert.equal(latch({ deltaX: 1, deltaY: 12 }, 16), 'page', 'a wheel more vertical than sideways is the page’s at once, even mid-pan');
  assert.equal(latch({ deltaY: 100 }, 24), 'page', 'a plain vertical wheel right after a sideways pan scrolls the page');
  assert.equal(latch({ deltaX: 5, deltaY: 4 }, 30), 'page', 'and diagonal noise after it stays with the page');
  assert.equal(latch({ deltaY: 4, ctrlKey: true }, 32), 'zoom', 'a pinch takes over at once');
  assert.equal(latch({ deltaY: 8 }, 48), 'page', 'and stops the moment the modifier is gone');
  assert.equal(latch({ deltaX: 50, deltaY: 1 }, 64), 'page', 'a page scroll drifting sideways never starts panning');
  assert.equal(latch({ deltaX: 50, deltaY: 1 }, 300), 'pan', 'after a rest a new gesture decides again');
  for (const before of [{ deltaX: 40 }, { deltaX: -40, deltaY: -40 }, { deltaY: 10, shiftKey: true }, { deltaY: -3, ctrlKey: true }]) {
    latch = createWheelLatch(200);
    latch(before, 0);
    for (const e of [{ deltaY: 1 }, { deltaX: 3, deltaY: 4 }, { deltaX: -9, deltaY: -40 }]) assert.equal(latch(e, 10), 'page', `${JSON.stringify(e)} 10 ms after ${JSON.stringify(before)}`);
  }
  latch = createWheelLatch(200);
  assert.equal(latch({ deltaY: 100 }, 1000), 'page');
  assert.equal(latch({ deltaY: 100 }, 1100), 'page');
  assert.equal(latch({ deltaY: -100, metaKey: true }, 1150), 'zoom');
});

test('JOED-145 input: wheel distances in pixels; zoom factors follow the fingers and are symmetric', () => {
  assert.equal(wheelPixels(3, 0), 3);
  assert.equal(wheelPixels(3, 1), 48, 'lines');
  assert.equal(wheelPixels(1, 2), 600, 'pages');
  assert.ok(wheelZoomFactor(-10) < 1 && wheelZoomFactor(10) > 1, 'spreading the fingers (negative delta) narrows the window');
  assert.ok(Math.abs(wheelZoomFactor(-10) * wheelZoomFactor(10) - 1) < 1e-12, 'in and out by the same delta return');
  assert.ok(Math.abs(wheelZoomFactor(-5) - Math.exp(-0.05)) < 1e-12, 'Chrome pinch deltas map to the finger scale');
  assert.equal(wheelZoomFactor(100), wheelZoomFactor(35), 'one mouse notch is capped at about 40 %');
  assert.ok(Math.abs(wheelZoomFactor(100) - Math.exp(0.35)) < 1e-12);
  assert.equal(wheelZoomFactor(0), 1);
});

test('JOED-145 axis: on the Vienna spring-forward day every tick is its own instant, in order, one step of real time apart', () => {
  // Sun 28 Mar 2027: at 02:00 the clocks jump to 03:00.
  const from = Date.parse('2027-03-27T22:00:00.000Z'), to = Date.parse('2027-03-28T03:00:00.000Z');
  for (const step of [5, 10, 15, 30]) {
    const ticks = wallTicks(from, to, step), at = ticks.map(t => t.at), labels = ticks.map(t => timeHM(new Date(t.at).toISOString()));
    assert.equal(at.length, 5 * 60 / step + 1, `${step} min: every step from 23:00 to 05:00`);
    assert.ok(at.every((x, i) => !i || x - at[i - 1] === step * MIN), `${step} min: each tick one step after the one before`);
    assert.equal(new Set(labels).size, labels.length, `${step} min: no label twice`);
    assert.ok(!labels.some(l => l.startsWith('02:')), `${step} min: no tick in the hour that does not exist`);
    assert.deepEqual(ticks.filter(t => t.midnight).map(t => t.at), [Date.parse('2027-03-27T23:00:00.000Z')], 'one midnight');
  }
  assert.deepEqual(wallTicks(from, to, 60).map(t => timeHM(new Date(t.at).toISOString())), ['23:00', '00:00', '01:00', '03:00', '04:00', '05:00'], 'hour steps stay on the clock');
  // Sun 25 Oct 2026: 02:00 to 03:00 comes twice; both are real time.
  const fall = wallTicks(Date.parse('2026-10-24T23:00:00.000Z'), Date.parse('2026-10-25T02:00:00.000Z'), 15).map(t => t.at);
  assert.ok(fall.length === 13 && fall.every((x, i) => !i || x - fall[i - 1] === 15 * MIN), 'autumn: both 02:00 hours, in order');
  const week = wallTicks(Date.parse('2027-03-24T00:00:00.000Z'), Date.parse('2027-03-31T00:00:00.000Z'), 180).map(t => t.at);
  assert.ok(week.every((x, i) => !i || x > week[i - 1]), 'a week across the change stays in order, nothing repeated');
});

test('JOED-145 axis: a Day view names both dates, the day it starts in at its left edge and the next at the midnight line', () => {
  // Wed 28 Oct 08:54 to Thu 29 Oct 08:54, Vienna time.
  const x0 = Date.parse('2026-10-28T07:54:00.000Z'), x1 = x0 + DAY, midnight = Date.parse('2026-10-28T23:00:00.000Z');
  for (const pw of [280, 520, 800, 1300]) {
    const labels = axisLabels(x0, x1, pw), px = l => (l.x - x0) / DAY * pw;
    assert.deepEqual([labels[0].text, labels[0].x], ['Wed 28', x0], `${pw} px: the first label is the day the window starts in`);
    assert.ok(labels.some(l => l.text === 'Thu 29' && l.x === midnight), `${pw} px: the midnight line carries its date`);
    assert.ok(labels.every((l, i) => !i || px(l) - px(labels[i - 1]) >= 56 - 1e-9), `${pw} px: labels stay 56 px apart`);
  }
  const atMidnight = axisLabels(midnight, midnight + 6 * HOUR, 800);
  assert.deepEqual([atMidnight[0].text, atMidnight[0].x], ['Thu 29', midnight], 'a window starting at midnight has that date once');
  assert.equal(atMidnight.filter(l => l.text === 'Thu 29').length, 1);
});

test('JOED-154 address: #history?range=…&desk=…&mode=… names the preset, desks and measure; what is missing or unreadable is left out', () => {
  assert.deepEqual(hm.parseHistoryRoute('range=day&desk=j,joel&mode=money'), { preset: '1d', desks: ['j', 'joel'], measure: 'money' });
  assert.deepEqual(hm.parseHistoryRoute(new URLSearchParams('?range=fit&desk=all&mode=change')), { preset: 'all', desks: ['j', 'joe', 'joel'], measure: 'change' });
  assert.deepEqual(hm.parseHistoryRoute('?desk=joel%2Cj'), { desks: ['j', 'joel'] }, 'desks come back in board order, an escaped comma too');
  assert.deepEqual(hm.parseHistoryRoute('desk=none'), { desks: [] });
  assert.deepEqual(hm.parseHistoryRoute('range=year&desk=j,bob&mode=live&x=1'), {}, 'unknown values are ignored, never guessed');
  assert.deepEqual(hm.parseHistoryRoute('desk=j,,joe'), {});
  assert.deepEqual(hm.parseHistoryRoute(''), {});
  assert.deepEqual(hm.parseHistoryRoute(null), {});
  for (const [state, query] of [
    [{ preset: '1w', desks: hm.DESK_IDS, measure: 'change' }, 'range=week&desk=all&mode=change'],
    [{ preset: '1m', desks: ['joel', 'j'], measure: 'money' }, 'range=month&desk=j,joel&mode=money'],
    [{ preset: 'ytd', desks: ['j'], measure: 'change' }, 'range=ytd&desk=j&mode=change'],
    [{ preset: 'all', desks: [], measure: 'change' }, 'range=fit&desk=none&mode=change'],
    [{ preset: '1d', desks: ['joe'], measure: 'money' }, 'range=day&desk=joe&mode=money'],
  ]) {
    assert.equal(hm.historyRouteQuery(state), query);
    const back = hm.parseHistoryRoute(query);
    assert.deepEqual([back.preset, back.desks, back.measure], [state.preset, hm.DESK_IDS.filter(id => state.desks.includes(id)), state.measure], `${query} reads back`);
  }
  assert.equal(hm.historyRouteQuery(), 'range=week&desk=all&mode=change', 'the defaults: Week, every desk, Change');
});

test('JOED-154 Max in Change: the largest fall and rise from a value to a later one bound every window’s changes', () => {
  assert.deepEqual(hm.changeExtremes([]), [0, 0]);
  assert.deepEqual(hm.changeExtremes([5000]), [0, 0]);
  assert.deepEqual(hm.changeExtremes([4900, 5100, 4950]), [-150, 200]);
  assert.deepEqual(hm.changeExtremes([5100, 5000, 4900]), [-200, 0], 'only falling: no rise');
  assert.deepEqual(hm.changeExtremes([1, NaN, 3, null, 0]), [-3, 2], 'gaps are skipped');
  // Against every window of a random walk: each change from the window's first value lies inside.
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const walk = [5000];
  for (let i = 1; i < 300; i++) walk.push(walk[i - 1] + (rand() - 0.5) * 20);
  const [lo, hi] = hm.changeExtremes(walk);
  let seenLo = 0, seenHi = 0;
  for (let a = 0; a < walk.length; a += 7) for (let b = a; b < walk.length; b++) { const d = walk[b] - walk[a]; seenLo = Math.min(seenLo, d); seenHi = Math.max(seenHi, d); }
  assert.ok(seenLo >= lo - 1e-9 && seenHi <= hi + 1e-9, `${seenLo}…${seenHi} inside ${lo}…${hi}`);
  for (let a = 0; a < walk.length; a++) for (let b = a; b < walk.length; b++) assert.ok(walk[b] - walk[a] >= lo - 1e-9 && walk[b] - walk[a] <= hi + 1e-9);
});

test('JOED-154 axis: time labels keep 56 px apart and inside the plot at every width, also across both clock changes', () => {
  const spans = [5 * MIN, 30 * MIN, 3 * HOUR, DAY, 36 * HOUR, 3 * DAY, 7 * DAY, 14 * DAY];
  const starts = ['2026-10-28T07:54:00.000Z', '2026-10-24T21:13:00.000Z', '2027-03-27T20:41:00.000Z', '2027-03-21T23:00:00.000Z'].map(Date.parse);
  for (const pw of [190, 242, 260, 280, 312, 520, 760, 1100, 1300]) for (const x0 of starts) for (const length of spans) {
    const labels = axisLabels(x0, x0 + length, pw), px = l => (l.x - x0) / length * pw, at = `${new Date(x0).toISOString()} + ${length / MIN} min on ${pw} px`;
    assert.ok(labels.length >= 1, `${at}: at least one label`);
    labels.forEach((l, i) => {
      assert.ok(px(l) >= 0 && px(l) < pw - 40, `${at}: ${l.text} inside the plot`);
      if (i) assert.ok(px(l) - px(labels[i - 1]) >= 56 - 1e-9, `${at}: ${labels[i - 1].text} and ${l.text} are ${(px(l) - px(labels[i - 1])).toFixed(1)} px apart`);
    });
  }
});

test('History fallback-hour axis labels do not overprint at phone or desktop widths', () => {
  const x0 = Date.parse('2026-10-24T23:00:00.000Z'), x1 = x0 + 6 * HOUR, charPx = 6.3;
  for (const pw of [300, 700]) {
    const labels = axisLabels(x0, x1, pw), px = l => (l.x - x0) / (x1 - x0) * pw;
    assert.ok(labels.some(l => / CE(?:S)?T$/.test(l.text)), `${pw} px: the repeated hour names its offset`);
    labels.forEach((l, i) => {
      const end = px(l) + l.text.length * charPx;
      assert.ok(end <= pw + 1e-9, `${pw} px: ${l.text} ends inside the plot`);
      if (i + 1 < labels.length) assert.ok(end <= px(labels[i + 1]) + 1e-9,
        `${pw} px: ${l.text} ends at ${end.toFixed(1)}, after ${labels[i + 1].text} starts at ${px(labels[i + 1]).toFixed(1)}`);
    });
  }
});

test('History fallback-hour axis labels stay inside the right edge', () => {
  for (const [pw, start] of [[300, '2026-10-24T22:25:00.000Z'], [700, '2026-10-24T21:15:00.000Z']]) {
    const x0 = Date.parse(start), x1 = x0 + 3 * HOUR, px = l => (l.x - x0) / (x1 - x0) * pw;
    for (const l of axisLabels(x0, x1, pw)) assert.ok(px(l) + l.text.length * 6.3 <= pw + 1e-9,
      `${pw} px: ${l.text} ends at ${(px(l) + l.text.length * 6.3).toFixed(1)}`);
  }
});

test('JOED-154 tooltip: in Change each value is the signed change since the window’s start, which a second line names; Money keeps its words', () => {
  const since = Date.parse('2026-10-29T07:00:00.000Z'), x = since + HOUR, NB = '\u00a0';
  const change = historyPointDetails([{ v: 12.5 }, { v: -3, estimated: true }, null], x, hm.DESK_IDS, false, since);
  assert.equal(change.text, `Thu 29${NB}Oct, 09:00 Vienna time\nChange since Thu 29${NB}Oct, 08:00\nJ +€${NB}12,50 observed\nJoe −€${NB}3,00 estimated\nJoel no value here`);
  assert.equal(change.html.split('<br>').length, 5, 'the same lines on screen');
  const money = historyPointDetails([{ v: 5012.5 }, { v: 4997, estimated: true }, null], x, hm.DESK_IDS, true);
  assert.equal(money.text, `Thu 29${NB}Oct, 09:00 Vienna time\nJ €${NB}5.012,50 observed\nJoe €${NB}4.997,00 estimated\nJoel no value here\nThinned or not reported: coverage unknown`);
  assert.doesNotMatch(historyPointDetails([{ v: 0.001 }], x, ['j'], false, since).text, /[+−]€/, 'a change under half a cent has no sign');
  // A start inside a gap is an estimate: the change from it is said to be.
  const fromGap = historyPointDetails([{ v: 4 }, { v: 1 }, { v: 2, estimated: true }], x, hm.DESK_IDS, false, since, [true, false, true]).text.split('\n');
  assert.deepEqual(fromGap.slice(2), [`J +€${NB}4,00 observed, from an estimated start`, `Joe +€${NB}1,00 observed`, `Joel +€${NB}2,00 estimated, from an estimated start`]);
  assert.doesNotMatch(historyPointDetails([{ v: 4 }], x, ['j'], false, null, [true]).text, /estimated start/, 'Money has no start to name');
});

test('Curve explains only known estimates and keeps the Vienna offset and the Change baseline separate', () => {
  const [since, x] = repeatedViennaTimes;
  const details = historyPointDetails([
    { v: -1.25, estimated: true, assumption: 'assumed-baseline' },
    { v: 2, estimated: true, assumption: 'unknown' },
    { v: 0, assumption: 'last-value-carry' },
  ], x, hm.DESK_IDS, true, since, [true, false, true]);
  assert.deepEqual(details.text.replaceAll('\u00a0', ' ').split('\n'), [
    'Sun 25 Oct, 02:30 CET Vienna time', 'Change since Sun 25 Oct, 02:30 CEST',
    'J −€ 1,25 estimated (assumed start to first reading), from an estimated start',
    'Joe +€ 2,00 estimated', 'Joel € 0,00 observed, from an estimated start',
    'Thinned or not reported: coverage unknown',
  ]);
  assert.equal(htmlDocument(details.html).textContent, details.text.replaceAll('\n', ''));
});

function historyInspection(t) {
  const saved = { ...HS };
  t.after(() => { Object.assign(HS, saved); });
  for (const key of ['document', 'matchMedia']) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => { if (prior) Object.defineProperty(globalThis, key, prior); else delete globalThis[key]; });
  }
  globalThis.document = htmlDocument('<div id="histChart"><div class="ctip"></div></div><div id="histLive"></div>');
  globalThis.matchMedia = () => ({ matches: true });
  const chart = document.querySelector('#histChart'), tip = chart.querySelector('.ctip'), live = document.querySelector('#histLive');
  Object.assign(chart, { clientWidth: 678, clientHeight: 250 });
  const crosshair = () => Number(chart.querySelector('.xh').getAttribute('x1'));
  return { crosshair, tip, key(key) {
    chart.onkeydown({ key, target: chart, preventDefault() {} });
    return live.textContent;
  } };
}

const zoomFixtures = new Map();
function zoomedHistory(t, stepMinutes, measure, startMinute) {
  if (!zoomFixtures.has(stepMinutes)) {
    const { history } = scenario('2026-10-14T17:42:22.000Z', { historyFrom: '2026-10-14T17:20:00.000Z', stepMinutes });
    zoomFixtures.set(stepMinutes, immutableJson(history));
  }
  const history = zoomFixtures.get(stepMinutes), inspection = historyInspection(t);
  const at = minute => Date.parse('2026-10-14T17:00:00.000Z') + minute * MIN;
  Object.assign(HS, { desks: hm.DESK_IDS.slice(), view: [at(startMinute), at(39)], follow: false, measure });
  const scale = historyChart({ now: history.generatedAt, states: { history: { value: { columns: hm.toColumns(history.points) } } } });
  return { ...inspection, at, scale };
}

test('History zoom inspection snaps only to observations inside the shown window', t => {
  // The rows nearest the edges of 19:29–19:39 are 19:28 and 19:40, both off screen.
  const { at, scale, crosshair, tip, key } = zoomedHistory(t, 4, 'change', 29);
  for (const [command, edge, row, cents] of [['Home', 29, 32, '10'], ['End', 39, 36, '25']]) {
    const text = key(command);
    assert.ok(text.includes(`19:${row} Vienna time`), text);
    assert.ok(text.includes(`J +€\u00a00,${cents} observed`), text);
    assert.equal(crosshair(), scale.X(at(row)));
    const html = tip.innerHTML;
    assert.ok(scale.inspectAt(scale.X(at(edge))));
    assert.equal(tip.innerHTML, html, 'pointer and keyboard inspect the same observation');
    assert.equal(crosshair(), scale.X(at(row)));
  }
});

test('History zoom inspection between two off-screen observations labels the drawn value as estimated', t => {
  // The 19:30 and 19:40 observations are continuous, but neither is visible.
  const { at, scale, crosshair, tip, key } = zoomedHistory(t, 10, 'money', 33);
  assert.match(key('Home'), /19:33 Vienna time\nJ €.4\.987,67 estimated/);
  assert.equal(crosshair(), scale.X(at(33)));
  assert.match(key('End'), /19:39 Vienna time\nJ €.4\.987,46 estimated/);
  assert.equal(crosshair(), scale.X(at(39)));
  assert.ok(scale.inspectAt(scale.X(at(36))));
  assert.match(tip.textContent, /19:36 Vienna time/);
  assert.match(tip.textContent, /J €.4\.987,56 estimated/);
  assert.equal(crosshair(), scale.X(at(36)));
  assert.doesNotMatch(tip.textContent, /observed|coverage unknown/);
  for (const [minute, offset] of [[33, -3], [39, 3]]) {
    assert.ok(scale.inspectAt(scale.X(at(minute)) + offset));
    assert.equal(crosshair(), scale.X(at(minute)), 'the pointer tolerance stops at the plot edge');
  }
});

test('History tooltip distinguishes the repeated Vienna 02:30 instants from the DST fixture', () => {
  const details = repeatedViennaTimes.map(x => historyPointDetails([{ v: 5000 }], x, ['j']).text);
  assert.match(details[0], /02:30 CEST Vienna time/, 'the first 02:30 is still summer time');
  assert.match(details[1], /02:30 CET Vienna time/, 'the second 02:30 is one real hour later, in standard time');
  assert.notEqual(details[0].split('\n')[0], details[1].split('\n')[0], 'the reader can tell the two observations apart');
});

test('only a preset longer than the available record calls out the full span', () => {
  const cols = hm.toColumns([{ t: new Date(K0).toISOString() }]);
  const end = K0 + 3 * DAY, full = [K0, end];
  assert.match(chartScope(cols, full, end, '1w'), /^Change over all 3.days · Paper desks in EUR · Excludes kept holdings$/);
  assert.doesNotMatch(chartScope(cols, full, end, 'all'), /over all/);
  assert.doesNotMatch(chartScope(cols, [end - DAY, end], end, '1d'), /over all/);
  assert.doesNotMatch(chartScope(hm.toColumns([]), full, end, '1w'), /over all/);
  assert.doesNotMatch(chartScope(), /over all/);
});

test('Desk changes distinguishes waiting for a first update from no changes since then', () => {
  const message = baseline => htmlDocument(eventsHtml({ events: { recent: () => [], baseline: () => baseline } })).textContent;
  assert.equal(message(false), 'Waiting for the first snapshot.');
  assert.equal(message(true), 'Baseline recorded. No desk changes yet.');
});

test('History comparison distinguishes repeated Vienna endpoints', () => {
  const [start, end] = repeatedViennaTimes;
  const rows = [];
  for (let at = start; at <= end; at += 10 * MIN) rows.push({
    t: new Date(at).toISOString(), totals: {}, desks: Object.fromEntries(hm.DESK_IDS.map(id => [id, {
      money: { equity: { amount: String(5000 + (at - start) / MIN), currency: 'EUR' } }, historyBasis: `${id}.v1`,
    }])),
  });
  const cols = hm.toColumns(rows), result = hm.sharedWindowCompare(cols, hm.DESK_IDS, [start, end], end);
  const line = compareLine(cols, [start, end], end, 'change').text;
  assert.ok(line.includes(`from Sun 25\u00a0Oct, 02:30 CEST to Sun 25\u00a0Oct, 02:30 CET`), line);
  assert.equal(historyChangeText(result), line, 'the browser oracle uses the same unambiguous endpoints');
});

test('JOED-145 compare: over part of the window the line names the stretch it uses; over all of it, both ends (JOED-154: in euros, per measure)', () => {
  const at = (ms, j, joe, joel, basis = 'j.v2') => ({ t: new Date(ms).toISOString(), totals: {}, desks: {
    j: { money: { equity: j === null ? null : { amount: String(j), currency: 'EUR' } }, historyBasis: basis },
    joe: { money: { equity: { amount: String(joe), currency: 'EUR' } }, historyBasis: 'joe.v2' },
    joel: { money: { equity: { amount: String(joel), currency: 'EUR' } }, historyBasis: 'joel.v2' } } });
  const window = [K0, K0 + DAY], end = K0 + DAY, cut = K0 + 20 * HOUR + 38 * MIN;
  const rows = [];
  for (let m = 0; m < 20 * 60; m += 30) rows.push(at(K0 + m * MIN, 4900, 5100, 5000));
  rows.push(at(K0 + 20.5 * HOUR, null, 5100, 5000));
  for (let ms = cut; ms <= end; ms += 2 * MIN) rows.push(at(ms, ms === end ? 5010 : 5000, ms === end ? 4995 : 5000, 5000));
  const cols = hm.toColumns(rows);
  const gap = compareLine(cols, window, end, 'change');
  assert.match(gap.text, /^Change in the last 3.h.22.min with continuous data, from Wed 7.Oct, 22:38: J \+€.10,00 · Joe −€.5,00 · Joel €.0,00$/, gap.text);
  const money = compareLine(cols, window, end, 'money');
  assert.match(money.text, /^Last 3.h.22.min with continuous data, from Wed 7.Oct, 22:38: J €.5\.000,00 to €.5\.010,00 · Joe €.5\.000,00 to €.4\.995,00 · Joel €.5\.000,00 to €.5\.000,00$/, money.text);
  assert.ok(money.html.includes('<use href="#i-arrow"/>') && !money.html.includes('\u2192'), 'the markup draws an arrow icon between the ends, never a text glyph');
  assert.equal((money.html.match(/<span class="vh"> to <\/span>/g) ?? []).length, 3, 'and says "to" to a screen reader');
  const basis = compareLine(hm.toColumns(rows.map(r => (Date.parse(r.t) < cut ? { ...r, desks: { ...r.desks, j: { ...r.desks.j, historyBasis: 'j.v1' } } } : r)).filter(r => r.desks.j.money.equity)), window, end, 'change');
  assert.match(basis.text, /^Change in the last 3.h.22.min on the current bookkeeping, from Wed 7.Oct, 22:38: J \+€.10,00/, basis.text);
  const after = hm.toColumns(rows.filter(r => Date.parse(r.t) >= cut));
  assert.match(compareLine(after, window, end, 'change').text, /^Change from Wed 7.Oct, 22:38 to Thu 8.Oct, 02:00: J \+€.10,00 · Joe −€.5,00 · Joel €.0,00$/);
  assert.match(compareLine(after, window, end, 'money').text, /^From Wed 7.Oct, 22:38 to Thu 8.Oct, 02:00: J €.5\.000,00 to €.5\.010,00/);
});

test('JOED-154 compare: a change is exact from the stored decimals, not a difference of floats', () => {
  const at = (ms, j) => ({ t: new Date(ms).toISOString(), totals: {}, desks: Object.fromEntries(hm.DESK_IDS.map(id => [id, { money: { equity: { amount: id === 'j' ? j : '1000', currency: 'EUR' } } }])) });
  // 1000.115 − 1000.11 is 0.00499… in floating point; exactly it is half a cent, which rounds up.
  const cols = hm.toColumns([at(K0, '1000.11'), at(K0 + MIN, '1000.115')]);
  assert.ok(1000.115 - 1000.11 < 0.005, 'the float difference would read € 0,00');
  assert.match(compareLine(cols, [K0, K0 + MIN], K0 + MIN, 'change').text, /: J \+€.0,01 · Joe €.0,00 · Joel €.0,00$/);
  assert.match(compareLine(cols, [K0, K0 + MIN], K0 + MIN, 'money').text, /: J €.1\.000,11 to €.1\.000,12 · /, 'Money rounds each exact end half away from zero');
});

test('JOED-161 browser oracle: Change names both ends or the truthful partial stretch, in exact signed euros', () => {
  const NB = '\u00a0';
  const result = { ok: true, startAt: new Date(K0).toISOString(), endAt: new Date(K0 + MIN).toISOString(), after: null, desks: [
    // At half a cent the floating-point difference would round down.
    { id: 'j', start: 1000.11, end: 1000.115, startUnits: 100011000000n, endUnits: 100011500000n },
    { id: 'joe', start: 1000.115, end: 1000.11, startUnits: 100011500000n, endUnits: 100011000000n },
    { id: 'joel', start: 1000.11, end: 1000.11, startUnits: 100011000000n, endUnits: 100011000000n },
  ] };
  const figures = `J +€${NB}0,01 · Joe −€${NB}0,01 · Joel €${NB}0,00`;
  assert.equal(historyChangeText(result), `Change from Wed 7${NB}Oct, 02:00 to Wed 7${NB}Oct, 02:01: ${figures}`);
  for (const after of ['gap', 'incomplete-coverage']) {
    assert.equal(historyChangeText({ ...result, after }), `Change in the last 1${NB}min with continuous data, from Wed 7${NB}Oct, 02:00: ${figures}`);
  }
  assert.equal(historyChangeText({ ...result, after: 'incompatible-basis' }), `Change in the last 1${NB}min on the current bookkeeping, from Wed 7${NB}Oct, 02:00: ${figures}`);
  assert.equal(historyChangeText({ ok: false, reason: 'incompatible-basis' }), null, 'no figures when no shared comparable interval exists');
});

test('History comparison rejects contradictory failures and missing or inherited desk evidence', () => {
  const desk = { id: 'j', startUnits: 1n, endUnits: 2n }, other = { ...desk, id: 'joe' };
  const result = { ok: true, startAt: new Date(K0).toISOString(), endAt: new Date(K0 + MIN).toISOString(), desks: [desk, other] };
  for (const reason of ['insufficient-selection', 'insufficient-points', 'gap', 'incomplete-coverage']) {
    assert.equal(historyChangeText({ ok: false, reason }), null);
  }
  assert.throws(() => historyChangeText({ ok: false, reason: 'unknown' }), /unavailable/);
  assert.throws(() => historyChangeText({ __proto__: { reason: 'gap' }, ok: false }), /unavailable/);
  assert.throws(() => historyChangeText({ __proto__: { after: 'gap' }, ...result }), /interval/);
  assert.throws(() => historyChangeText({ ...result, ok: false }), /unavailable/);
  assert.throws(() => historyChangeText({ ...result, reason: 'gap' }), /interval/);
  const sparse = [desk, ,];
  Object.setPrototypeOf(sparse, [desk, other]);
  for (const desks of [sparse, [desk, Object.create(other)], [desk, Object.assign([], other)]]) {
    assert.throws(() => historyChangeText({ ...result, desks }), /index 1/);
  }
});

test('JOED-145 bands: hatched only where every chosen desk lacks numbers for more than five minutes', () => {
  const g = (from, to) => [{ x: from, y: 1 }, { x: (from + to) / 2, y: 1 }, { x: to, y: 1 }];
  const j = [g(K0, K0 + HOUR), g(K0 + 3 * HOUR, K0 + 5 * HOUR)];
  const joe = [g(K0 + 30 * MIN, K0 + 4 * HOUR)];
  assert.deepEqual(hm.missingBands([j, joe]), [[K0 + 30 * MIN, K0 + HOUR], [K0 + 3 * HOUR, K0 + 4 * HOUR]]);
  assert.deepEqual(hm.missingBands([j, [g(K0 + 50 * MIN, K0 + 58 * MIN)]]), [[K0 + 50 * MIN, K0 + 58 * MIN]]);
  assert.deepEqual(hm.missingBands([j, [g(K0 + 57 * MIN, K0 + 62 * MIN)]]), [], 'three minutes in common is within the observation interval');
  assert.deepEqual(hm.missingBands([j, []]), [], 'a desk with numbers there keeps the board observed');
  assert.deepEqual(hm.missingBands([j]), [[K0, K0 + HOUR], [K0 + 3 * HOUR, K0 + 5 * HOUR]]);
  assert.deepEqual(hm.missingBands([]), []);
});

const row = (ms, values) => ({ t: new Date(ms).toISOString(), totals: {},
  desks: Object.fromEntries(hm.DESK_IDS.map(id => [id, { money: values[id] === undefined ? {} : { equity: values[id] === null ? null : { amount: String(values[id]), currency: 'EUR' } } }])) });

test('Curve follows each original segment through equal amounts, exact boundaries and a first reading', t => {
  const { key, tip, crosshair } = historyInspection(t);
  const end = K0 + 40 * MIN, now = new Date(end).toISOString();
  const points = [row(K0, { j: 5000, joe: 5000 }), row(end, { j: 5000 })];
  Object.assign(HS, { desks: hm.DESK_IDS.slice(), measure: 'money', preset: 'all', follow: true, view: null });
  const draw = () => historyChart({ now, states: { history: { value: { columns: hm.toColumns(points), compactedThrough: now } } } });
  const scale = draw();
  const lines = command => key(command).replaceAll('\u00a0', ' ').split('\n').slice(1);
  const absent = 'Joel € 5.000,00 estimated (assumed start, no readings)';
  const carried = 'Joe € 5.000,00 estimated (last reading carried forward)';
  const warning = 'Thinned or not reported: coverage unknown';
  assert.deepEqual(lines('Home'), ['J € 5.000,00 observed', 'Joe € 5.000,00 observed', absent]);
  assert.equal(crosshair(), scale.X(K0));
  assert.deepEqual(lines('ArrowRight'), ['J € 5.000,00 estimated between readings', carried, absent, warning]);
  const middle = scale.X(K0 + 20 * MIN), keyboard = tip.innerHTML;
  assert.equal(crosshair(), middle);
  assert.ok(scale.inspectAt(middle));
  assert.equal(tip.innerHTML, keyboard);
  assert.deepEqual(lines('ArrowRight'), ['J € 5.000,00 observed', carried, absent]);
  assert.equal(crosshair(), scale.X(end));

  points[1] = row(end, { j: 4980, joel: 5050 });
  HS.measure = 'change';
  draw();
  assert.deepEqual(lines('ArrowLeft').slice(1), ['J −€ 10,00 estimated between readings',
    'Joe € 0,00 estimated (last reading carried forward)',
    'Joel +€ 25,00 estimated (assumed start to first reading), from an estimated start', warning]);
  assert.equal(crosshair(), middle);
  assert.deepEqual(lines('End').slice(1), ['J −€ 20,00 observed', 'Joe € 0,00 estimated (last reading carried forward)',
    'Joel +€ 50,00 observed, from an estimated start']);
});

test('Curve interpolates between continuous off-screen rows without claiming missing coverage', t => {
  const { key, tip, crosshair } = historyInspection(t);
  const points = [row(K0, { j: 5000 }), row(K0 + 40 * MIN, { j: 5040 })];
  const continuity = { ...emptyContinuity(1), intervals: [points.map(p => p.t)] };
  const now = points[1].t, columns = hm.toColumns(points, continuity);
  Object.assign(HS, { desks: ['j'], measure: 'money', follow: false, view: [K0 + 10 * MIN, K0 + 30 * MIN] });
  const scale = historyChart({ now, states: { history: { value: { columns, compactedThrough: now } } } });
  assert.match(key('Home'), /J €.5\.010,00 estimated between readings$/);
  assert.match(key('ArrowRight'), /J €.5\.030,00 estimated between readings$/);
  assert.equal(crosshair(), scale.X(K0 + 30 * MIN));
  const x = scale.X(K0 + 15 * MIN);
  assert.ok(scale.inspectAt(x));
  assert.match(tip.textContent, /J €.5\.015,00 estimated between readings$/);
  assert.equal(crosshair(), x);
});

test('empty History shows only an estimate and never compares future rows', () => {
  for (const cols of [hm.toColumns([]), hm.toColumns([row(K0 + 1, { j: 0, joe: 1 })])]) {
    const bounds = hm.keptRange(cols, K0);
    assert.deepEqual(bounds, [K0 - DAY, K0]);
    const { observed, gaps } = hm.continuitySeries(cols, 'j', 'all', K0);
    assert.deepEqual(observed, []);
    assert.deepEqual(gaps.map(group => group.map(p => p.x)), [bounds]);
    assert.ok(gaps[0].every(p => p.estimated && p.assumption === 'no-history-baseline'));
    assert.deepEqual(hm.sharedWindowCompare(cols, ['j', 'joe'], bounds, K0), { ok: false, reason: 'insufficient-points' });
  }
});

test('History compares real zeroes and keeps sub-cent changes on extreme balances exact', () => {
  const end = K0 + MIN, ids = ['j', 'joe'];
  const cols = hm.toColumns([row(K0, { j: 0, joe: '9007199254740993.00000001' }),
    row(end, { j: 0, joe: '9007199254740993.00000000' })]);
  const zeroes = hm.continuitySeries(cols, 'j', 'all', end);
  assert.deepEqual(zeroes.observed, [{ x: K0, y: 0 }, { x: end, y: 0 }]);
  assert.deepEqual(zeroes.gaps, []);
  const comparison = hm.sharedWindowCompare(cols, ids, [K0, end], end);
  assert.equal(comparison.ok, true);
  const [flat, falling] = comparison.desks;
  assert.deepEqual([flat.startUnits, flat.endUnits, flat.pct], [0n, 0n, null]);
  assert.equal(falling.endUnits - falling.startUnits, -1n);
  assert.ok(falling.pct < 0);
  assert.deepEqual(hm.changeExtremes([0, NaN, -1e30, 1e30, 0]), [-1e30, 2e30]);
});

// The producer's stream: rows every 30 s, every 900 s overnight (22:00 to
// 06:00 UTC, the scheduler's slowest regime) unless `night` is off, none
// inside an outage. Through the server's own compaction (server/history.mjs)
// a pass runs whenever the store holds more than `cap` rows, as boundHistory
// does at its size warning, and marks the newest row it thinned. Money moves
// a few cents every row, as on a trading day.
function stream({ days = 2, cap = Infinity, outages = [], night = true, limit = Infinity } = {}) {
  let seed = 7, points = [], thinnedThrough = null, passes = 0;
  const continuity = emptyContinuity(1);
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const cents = { j: 500000, joe: 500000, joel: 500000 };
  const values = {};
  for (let t = K0; t < K0 + days * DAY && points.length < limit;) {
    if (!outages.some(([a, b]) => t >= a && t < b)) {
      for (const id of hm.DESK_IDS) {
        cents[id] += Math.round((rand() - 0.5) * 40);
        values[id] = cents[id] / 100;
      }
      points.push(row(t, values));
      if (points.length > cap) { const compacted = compactHistory(points, { continuity }); points = compacted.points; continuity.intervals = compacted.intervals; thinnedThrough = Date.parse(points.at(-1).t); passes++; }
    }
    const hour = (t % DAY) / HOUR;
    t += night && (hour >= 22 || hour < 6) ? 900e3 : 30e3;
  }
  return { points, continuity, thinnedThrough, passes, end: Date.parse(points.at(-1).t) };
}
const bandsOf = (cols, end) => hm.missingBands(hm.DESK_IDS.map(id => hm.continuitySeries(cols, id, 'all', end).gaps));
// Every interval longer than GAP_MS, as [from, to] times.
function gapsIn(points, continuity = null) {
  const claims = continuityClaims(continuity), gaps = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1].t, b = points[i].t;
    if (Date.parse(b) - Date.parse(a) > GAP && !claims.has(`${a}/${b}`)) gaps.push([a, b]);
  }
  return gaps;
}

test('JOED-145 thinning: the server and the page share one GAP_MS, longer than the slowest normal cadence', () => {
  assert.equal(hm.GAP_MS, GAP);
  assert.ok(hm.GAP_MS > 900e3, 'the overnight 900-second regime is continuous reporting');
});

test('JOED-145 thinning: two nearby outages keep both bands through one compaction and every later one (the Codex gate’s case)', () => {
  // Flat 30-second rows on Wed 7 Oct; none from 06:00 to 09:00 and from 10:00 to 13:00 UTC.
  const outages = [[K0 + 6 * HOUR, K0 + 9 * HOUR], [K0 + 10 * HOUR, K0 + 13 * HOUR]];
  const raw = [];
  for (let t = K0; t < K0 + DAY; t += 30e3) if (!outages.some(([a, b]) => t >= a && t < b)) raw.push(row(t, { j: 5000, joe: 5000, joel: 5000 }));
  let points = raw;
  const continuity = emptyContinuity(1);
  for (const pass of [1, 2, 3]) {
    const compacted = compactHistory(points, { continuity });
    points = compacted.points; continuity.intervals = compacted.intervals;
    assert.ok(points.length < raw.length / 10, `pass ${pass}: thinned to ${points.length} rows`);
    assert.deepEqual(bandsOf(hm.toColumns(points, continuity), Date.parse(points.at(-1).t)), outages.map(([a, b]) => [a - 30e3, b]),
      `pass ${pass}: each outage keeps its band, from the last row before it to the first after it`);
  }
});

test('JOED-145 thinning: a normally thinned 14-day store draws no band and no estimate, its 900-second nights included', () => {
  const store = stream({ days: 14, cap: 10000 });
  const cols = hm.toColumns(store.points, store.continuity);
  const times = store.points.map(p => Date.parse(p.t));
  const steps = times.slice(1).map((t, i) => t - times[i]);
  const thinned = steps.filter((_, i) => times[i + 1] <= store.thinnedThrough);
  assert.ok(store.passes >= 2 && Math.max(...thinned) > 10 * MIN, `thinned by ${store.passes} passes, up to ${Math.max(...thinned) / MIN} min between kept rows`);
  assert.ok(Math.max(...steps) > GAP, 'thinning is no longer blocked by GAP_MS');
  assert.deepEqual(gapsIn(store.points, store.continuity), [], 'every long kept interval has explicit continuity');
  assert.deepEqual(bandsOf(cols, store.end), [], 'thinning and the night cadence draw no band');
  for (const id of hm.DESK_IDS) assert.deepEqual(hm.continuitySeries(cols, id, 'all', store.end).gaps, [], `${id}: no estimate either`);
  const all = hm.keptRange(cols, store.end), result = hm.sharedWindowCompare(cols, hm.DESK_IDS, all, store.end);
  assert.deepEqual([result.ok, result.after, result.startAt], [true, null, store.points[0].t], 'the comparison runs over all 14 days');
});

test('JOED-145 thinning: rows an older version thinned further apart than GAP_MS are no data, and their coverage is unknown', () => {
  // As versions before this rule left a store: rows 40 minutes apart up to the
  // mark at 06:00 UTC, raw 30-second rows after it with a 30-minute outage.
  const points = [];
  for (let m = 0; m <= 360; m += 40) points.push(row(K0 + m * MIN, { j: 5000 + m, joe: 5000, joel: 5000 }));
  for (let s = 361 * 60; s <= 420 * 60; s += 30) points.push(row(K0 + s * 1000, { j: 6000, joe: 5000, joel: 5000 }));
  for (let s = 450 * 60; s <= 460 * 60; s += 30) points.push(row(K0 + s * 1000, { j: 6001, joe: 5000, joel: 5000 }));
  const cols = hm.toColumns(points), end = K0 + 460 * MIN, thin = K0 + 360 * MIN;
  const legacy = Array.from({ length: 9 }, (_, k) => [K0 + 40 * k * MIN, K0 + 40 * (k + 1) * MIN]);
  assert.deepEqual(bandsOf(cols, end), [...legacy, [K0 + 420 * MIN, K0 + 450 * MIN]], 'every interval longer than GAP_MS is a no-data band, thinned or not');
  for (const [a, b] of legacy) assert.equal(hm.coverageUnknownAt(cols, (a + b) / 2, thin), true, `${new Date(a).toISOString()}: thinned or not reported`);
  for (const x of [K0, K0 + 40 * MIN, K0 + 360 * MIN, K0 + 390 * MIN, K0 + 435 * MIN]) {
    assert.equal(hm.coverageUnknownAt(cols, x, thin), false, `${new Date(x).toISOString()}: a kept row, raw rows or an outage after the mark`);
  }
  assert.equal(hm.coverageUnknownAt(cols, K0 + 20 * MIN, null), false, 'without the mark nothing was thinned');
  const near = hm.DESK_IDS.map(() => ({ v: 5010, estimated: true }));
  assert.match(historyPointDetails(near, K0 + 20 * MIN, hm.DESK_IDS, true).text, /estimated\nThinned or not reported: coverage unknown$/);
  assert.doesNotMatch(historyPointDetails(near, K0 + 435 * MIN, hm.DESK_IDS, false).text, /coverage/);
});

test('JOED-145 compare: never claims continuous data across a stretch without rows (the Codex gate’s case)', () => {
  const at = (ms, j) => ({ t: new Date(ms).toISOString(), totals: {}, desks: {
    j: { money: { equity: j === null ? null : { amount: String(j), currency: 'EUR' } } },
    joe: { money: { equity: { amount: '5000', currency: 'EUR' } } }, joel: { money: { equity: { amount: '5000', currency: 'EUR' } } } } });
  // An explicit null at 00:01, complete rows at 00:02 and 00:03, then none until 04:00 and 04:01 UTC.
  const rows = [at(K0 + MIN, null), at(K0 + 2 * MIN, 5000), at(K0 + 3 * MIN, 5010), at(K0 + 4 * HOUR, 5020), at(K0 + 4 * HOUR + MIN, 5030)];
  const cols = hm.toColumns(rows), end = K0 + 4 * HOUR + MIN, window = [K0, end];
  const result = hm.sharedWindowCompare(cols, hm.DESK_IDS, window, end);
  assert.deepEqual([result.startAt, result.endAt, result.after], [rows[3].t, rows[4].t, 'gap'], 'the stretch after the gap');
  const line = compareLine(cols, window, end, 'change').text;
  assert.match(line, /^Change in the last 1.min with continuous data, from Wed 7.Oct, 06:00: J \+€.10,00 · Joe €.0,00 · Joel €.0,00$/, line);
  assert.match(compareLine(cols, window, end, 'money').text, /^Last 1.min with continuous data, from Wed 7.Oct, 06:00: J €.5\.020,00 to €.5\.030,00/);
  assert.deepEqual(bandsOf(cols, end), [[K0 + 3 * MIN, K0 + 4 * HOUR]], 'the chart hatches the same stretch');
  // The comparison is always the last stretch: one row after a gap is not one yet.
  const short = hm.toColumns(rows.slice(1, 4)), until = [K0, K0 + 4 * HOUR];
  assert.deepEqual(hm.sharedWindowCompare(short, hm.DESK_IDS, until, until[1]), { ok: false, reason: 'gap' });
  for (const measure of ['change', 'money']) assert.equal(compareLine(short, until, until[1], measure).text, 'Comparison needs two readings in a row after the gap.');
});

test('JOED-145 compaction: never across a gap, both ends of every run kept, every kept interval says what it is, pass after pass', () => {
  // A stretch of exactly GAP_MS between rows is continuous; 30 s more is a gap.
  const outages = [[2 * HOUR, 2 * HOUR + 19.5 * MIN], [3 * HOUR, 3 * HOUR + 20 * MIN], [9 * HOUR, 10 * HOUR], [DAY + 12 * HOUR, DAY + 17 * HOUR],
    [DAY + 21.5 * HOUR, DAY + 22.5 * HOUR]].map(([a, b]) => [K0 + a, K0 + b]);
  const raw = stream({ days: 3, outages, night: false }).points, gaps = gapsIn(raw);
  assert.deepEqual(gaps.map(([a, b]) => Date.parse(b) - Date.parse(a)), [20.5 * MIN, 60.5 * MIN, 300.5 * MIN, 60.5 * MIN], 'four gaps; the 20-minute stretch is not one');
  const ends = [raw[0], ...raw.filter((p, i) => gaps.some(([a, b]) => p.t === a || p.t === b)), raw.at(-1)];
  let points = raw;
  const continuity = emptyContinuity(1);
  for (const pass of [1, 2, 3]) {
    const before = new Set(points);
    const compacted = compactHistory(points, { continuity });
    points = compacted.points; continuity.intervals = compacted.intervals;
    assert.ok(points.length < raw.length / 4 && points.every(p => before.has(p)), `pass ${pass}: ${points.length} of the rows before it, unchanged`);
    assert.deepEqual(gapsIn(points, continuity), gaps, `pass ${pass}: exactly the gaps the stream had, none merged across, none made by thinning`);
    for (const p of ends) assert.ok(points.includes(p), `pass ${pass}: ${p.t} ends a run and is kept`);
    assert.ok(continuity.intervals.length > 0, `pass ${pass}: explicit continuous thinned intervals`);
    assert.equal(JSON.stringify(compactHistory(points, { continuity })), JSON.stringify({ points, intervals: continuity.intervals }), 'identical rows AND claims on the next pass');
    assert.deepEqual(bandsOf(hm.toColumns(points, continuity), Date.parse(points.at(-1).t)), gaps.map(([a, b]) => [Date.parse(a), Date.parse(b)]), `pass ${pass}: the page hatches exactly the gaps`);
  }
});

test('JOED-145 compaction: the size cap still holds, every gap kept', () => {
  // Rows with the longest bookkeeping note each desk may carry, 30 s apart
  // with two outages, until the store passes its size warning.
  const accounting = { periodStart: '2026-10-01T04:00:00.000Z', method: 'execution-fifo-net-current-fx', detail: 'é'.repeat(240) };
  const outages = [[K0 + 5 * HOUR, K0 + 6 * HOUR], [K0 + 20 * HOUR, K0 + 20 * HOUR + 25 * MIN]];
  const points = stream({ days: 2, outages, night: false, limit: 4000 }).points;
  assert.equal(points.length, 4000);
  for (const p of points) for (const id of hm.DESK_IDS) p.desks[id] = { ...p.desks[id], accounting, historyBasis: `${id}.paper.v2` };
  const value = { schema: CONTRACTS.contracts.history, seq: 1, generatedAt: points.at(-1).t, receivedAt: points.at(-1).t, points, sizeBytes: 0 };
  const original = points.slice(), gaps = gapsIn(original);
  assert.ok(measureHistory(value) >= HISTORY_WARNING && gaps.length === 2, 'the store starts over its size warning, with both outages');
  const continuity = emptyContinuity(1);
  boundHistory(value, continuity);
  assert.ok(value.sizeBytes < HISTORY_WARNING && value.points.length < original.length, `compacted to ${value.sizeBytes} bytes`);
  assert.equal(value.compactedThrough, original.at(-1).t);
  assert.equal(validateContract('history', value).ok, true, 'the contract is unchanged and still holds');
  assert.deepEqual(gapsIn(value.points, continuity), gaps, 'both gaps kept');
  const originals = new Set(original);
  assert.ok(value.points.every(p => originals.has(p)), 'kept rows are unchanged');
});


test('JOED-145 absolute-grid compaction is byte-idempotent, including the 2,880-row reproduction', () => {
  // The runs are prefixes of one immutable stream. Only timestamps vary.
  const flat = row(K0, { j: 5000, joe: 5000, joel: 5000 });
  const stream = immutableJson(Array.from({ length: 14 * 2880 }, (_, i) =>
    ({ ...flat, t: new Date(K0 + i * 30e3).toISOString() })));
  for (const days of [1, 3, 14]) {
    const points = Object.freeze(stream.slice(0, days * 2880));
    const before = JSON.stringify(points);
    // Both checks start from the same first pass. compactPoints returns
    // just the rows of compactHistory, without the continuity proof.
    const full = compactHistory(points), continuity = { ...emptyContinuity(1), intervals: full.intervals };
    assert.equal(JSON.stringify(compactPoints(full.points)), JSON.stringify(full.points), `${days} days: no sidecar needed for row idempotence`);
    assert.equal(JSON.stringify(compactHistory(full.points, { continuity })), JSON.stringify(full), `${days} days: claims stable too`);
    assert.equal(JSON.stringify(points), before, 'pure function: inputs unchanged');
    // Bucket representatives stay on the same UTC grid if retention moves the
    // first point inside a bucket; the run's new endpoint is the only addition.
    const trimmed = compactHistory(points.slice(1));
    assert.deepEqual(trimmed.points.slice(1), full.points.slice(1));
  }
});

test('multi-year Curve dates span the plot and overview without one grid line per day', () => {
  const start = Date.parse('1990-04-04T11:00:00.000Z'), end = K0;
  assert.equal(wallTicks(K0, K0 + 100 * DAY, 1440).length, 100);
  assert.deepEqual(wallTicks(K0, K1, 0), []);
  assert.deepEqual(wallTicks(NaN, K1, 60), []);
  assert.deepEqual(axisLabels(K0, K0, 800), []);
  for (const width of [240, 800]) {
    const labels = axisLabels(start, end, width);
    const px = x => (x - start) / (end - start) * width;
    assert.ok(labels.length >= 2 && labels.length <= width / 56);
    assert.ok(px(labels.at(-1).x) > width / 2);
    for (const [i, label] of labels.entries()) {
      assert.match(label.text, / (19|20)\d\d$/);
      assert.equal(timeHM(new Date(label.x).toISOString()), '00:00');
      if (i) assert.ok(px(label.x) - px(labels[i - 1].x) >= 56);
      assert.ok(px(label.x) + label.text.length * 6.4 <= width);
    }
    const model = { models: [{ id: 'j', lines: [{ x: start, v: 50 }, { x: end, v: 52 }] }] };
    const mini = htmlDocument(overviewSvg(model, [start, end], [[]], [], width, 54));
    assert.deepEqual(mini.querySelectorAll('text').map(t => t.textContent), labels.map(l => l.text));
    assert.ok(mini.querySelectorAll('line').length <= width / 56 + 1);
  }
});

test('sparse Curve keeps gaps separate and attributes keyboard readings to the drawn selection', async t => {
  const { chooseHistoryDesk } = await import('../public/joe/history.js');
  const h = zoomedHistory(t, 4, 'money', 29);
  const el = document.getElementById('histChart');
  const columns = hm.toColumns([0, 1, 2, 3].map(i => row(K0 + i * DAY, { j: 50 + i, joe: 80 + i })));
  delete columns.desks.joel;
  Object.assign(HS, { preset: 'all', follow: true, view: null });
  const ctx = { now: new Date(K0 + 3 * DAY).toISOString(), states: { history: { value: { columns } } } };
  chooseHistoryDesk('j');
  chooseHistoryDesk('future-desk');
  assert.deepEqual(HS.desks, ['j']);
  historyChart(ctx);
  const estimates = el.querySelectorAll('[data-estimate]');
  assert.equal(estimates.length, 1);
  assert.equal(estimates[0].getAttribute('d').match(/M/g).length, 3);
  assert.equal(el.querySelectorAll('linearGradient').length, 0);
  assert.equal(el.querySelectorAll('[data-gap]').length, 3);
  chooseHistoryDesk('joe');
  assert.match(h.key('End'), /J €.53,00 observed/);
  chooseHistoryDesk('joel', true);
  historyChart(ctx);
  assert.match(h.key('End'), /Joe €.83,00 observed\nJoel €.5\.000,00 estimated/);
  assert.doesNotMatch(el.innerHTML, /NaN|undefined|Infinity/);
  columns.desks.joel = { equity: columns.desks.joe.equity };
  historyChart(ctx);
  assert.match(h.key('End'), /Joe €.83,00 observed\nJoel €.5\.000,00 estimated/);
  assert.ok(columns.desks.joel.equity, 'the source columns stay intact');
  assert.equal(historyChart({ ...ctx, now: 'bad clock' }), null);
  assert.equal(el.onkeydown, null);
  assert.equal(HS.full, null);
  assert.match(el.textContent, /Waiting for the board/);
  assert.ok(historyChart({ ...ctx, states: { history: { value: { columns: {} } } } }));
});

test('a single new observation still shows the estimated baseline for an absent sibling', t => {
  const h = zoomedHistory(t, 4, 'money', 29);
  const columns = hm.toColumns([row(K0, { j: 0 })]);
  historyChart({ now: new Date(K0).toISOString(), states: { history: { value: { columns } } } });
  assert.match(h.key('End'), /J €.0,00 observed\nJoe €.5\.000,00 estimated/);
});

test('incomplete bookkeeping keeps the independent result without drawing through missing money', () => {
  const render = desks => bookkeepingHtml({ feeds: { data: { value: { desks } } }, states: {} });
  assert.match(render(undefined), /Waiting for J’s first update/);
  const realizedPnl = { amount: '1.23', currency: 'EUR' }, point = { at: new Date(K0).toISOString(), realizedPnl };
  for (const points of [undefined, [point, null, point], [{ ...point, realizedPnl: {} }], [{ ...point, at: 'bad' }],
    [{ ...point, realizedPnl: { ...realizedPnl, currency: 'USD' } }]]) {
    const html = render([null, { id: 'j', accounting: {}, backfill: { capturedSubtotal: { points, realizedPnl } } }]);
    assert.match(html, /\+€.1,23/);
    assert.match(html, /In euros · Separate scale · Excluded from euro totals/);
    assert.match(html, /data-term="bookkeeping"/);
    assert.doesNotMatch(html, /class="capt"|NaN|undefined|Infinity/);
    assert.match(html, /Record checked<\/dt><dd>Not reported/);
  }
});
