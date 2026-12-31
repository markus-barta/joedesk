import assert from 'node:assert/strict';
import { test } from 'node:test';
import { htmlDocument } from './fixtures/preview-dom.mjs';
import { freshPageSession } from './fixtures/board-session.mjs';
import { MIN, DAY, SNAP, body, ctxFor, history, iso, point, words } from './fixtures/account-fixtures.mjs';

const { AS, initAccount, renderAccount, useAccountHistory, forgetAccountHistory, chooseRange, cancelInteractions } = await import('../public/joe/account.js');
const { boardSession } = await import('../public/joe/transport.js');
const { forgetChartMemory } = await import('../public/joe/chart.js');

// Exercise the bound inputs and the real draw, without polling or a frame clock.
function account(t, width = 330, data = history()) {
  t.after(freshPageSession());
  const doc = htmlDocument('<section id="acctHero"></section>');
  function replace(object, key, value) {
    const saved = Object.getOwnPropertyDescriptor(object, key);
    Object.defineProperty(object, key, { configurable: true, value });
    t.after(() => { if (saved) Object.defineProperty(object, key, saved); else delete object[key]; });
  }
  replace(globalThis, 'document', doc);
  replace(globalThis, 'fetch', undefined);
  replace(globalThis, 'matchMedia', query => ({ matches: query.includes('reduce') || width <= 480 }));
  replace(Object.getPrototypeOf(doc), 'addEventListener', function (type, fn) { (this.listeners ??= {})[type] = fn; });
  const initial = { range: '1M', view: null, follow: true, full: null, shown: null };
  t.after(() => { forgetAccountHistory(); forgetChartMemory(); Object.assign(AS, initial); });
  assert.ok(useAccountHistory(data));
  initAccount();
  const $ = id => doc.getElementById(id);
  const chart = $('acctChart'), latest = $('acctLatest'), controls = $('acctCtl');
  controls.focus = options => { assert.equal(options.preventScroll, true); doc.activeElement = controls; };
  Object.assign(chart, { clientWidth: width, clientHeight: width <= 480 ? 120 : 230 });
  let ctx = ctxFor();
  function draw(next = ctx) { ctx = next; renderAccount(ctx); }
  function key(key, shiftKey = false) {
    chart.listeners.keydown({ key, shiftKey, target: chart, preventDefault() {} });
    draw();
  }
  function click() { latest.listeners.click(); draw(); }
  draw();
  return { $, chart, latest, controls, draw, key, click };
}

const minuteEnd = (Math.floor(SNAP / MIN) + 1) * MIN;
for (const [width, end] of [[330, minuteEnd], [1150, SNAP]]) {
  test(`Latest matches Shift+End at a 960-minute zoom, then follows until the next pan (${width}px)`, t => {
    const { chart, latest, controls, draw, key, click, $ } = account(t, width);
    chooseRange('1D');
    draw();
    assert.equal(AS.shown[1] - AS.shown[0], DAY);
    key('+');
    assert.equal(latest.hidden, true);
    key('Home', true);
    const start = SNAP - 3 * DAY, span = 960 * MIN;
    assert.deepEqual(AS.shown, [start, start + span]);
    assert.equal(latest.hidden, false);
    key('End', true);
    const keyed = AS.shown;
    assert.deepEqual(keyed, [end - span, end]);
    key('Home', true);
    document.activeElement = latest;
    click();
    assert.deepEqual(AS.shown, keyed);
    assert.deepEqual(AS.view, keyed);
    assert.ok(AS.follow && latest.hidden);
    assert.equal(AS.range, '1D');
    assert.equal(chart.querySelector(':scope > svg').dataset.range, '');
    assert.equal(document.activeElement, controls);
    assert.match(words($('acctLive').textContent), /latest chart window, .* Vienna time/);
    const refresh = ms => draw(ctxFor({ now: ms + 5000, mutate: d => {
      d.generatedAt = d.receivedAt = d.brokerAccount.observedAt = d.safety.gateway.checkedAt = iso(ms);
    } }));
    refresh(SNAP + 2 * MIN);
    assert.deepEqual(AS.shown, keyed.map(x => x + 2 * MIN));
    key('ArrowLeft', true);
    const parked = AS.shown;
    assert.ok(!AS.follow && !latest.hidden);
    refresh(SNAP + 3 * MIN);
    assert.deepEqual(AS.shown, parked);
    assert.equal(document.activeElement, controls);
  });
}

test('Latest retains the daily floor, cancels a drag and cannot act across a source change or the full extent', t => {
  const { chart, latest, draw, key, click } = account(t);
  for (let i = 0; i < 7; i++) key('+');
  key('Home', true);
  assert.equal(AS.shown[1] - AS.shown[0], 3 * DAY);
  const mouse = { pointerId: 1, pointerType: 'mouse', button: 0 };
  chart.listeners.pointerdown({ ...mouse, clientX: 150 });
  chart.listeners.pointermove({ ...mouse, clientX: 110 });
  draw();
  assert.ok(chart.classList.contains('panning'));
  click();
  chart.listeners.pointermove({ ...mouse, clientX: 100 });
  draw();
  assert.equal(chart.classList.contains('panning'), false);
  assert.equal(chart.querySelector(':scope > svg').dataset.source, 'daily');
  assert.deepEqual(AS.shown, [minuteEnd - 3 * DAY, minuteEnd]);
  key('Home', true);
  assert.equal(latest.hidden, false);
  chooseRange('5D');
  assert.equal(latest.hidden, true);
  click();
  assert.deepEqual(AS.shown, AS.full);
  assert.equal(AS.view, null);
  assert.ok(latest.hidden);
});

test('Latest stays available inside a gap, preserves stale and failed-read messages and retires with missing history', t => {
  const { $, latest, draw, key, click } = account(t, 330, body([point(SNAP - 3 * DAY, '30000')], []));
  chooseRange('1D');
  assert.equal(useAccountHistory({}), false);
  draw(ctxFor({ now: SNAP + 75000 }));
  key('Home', true);
  key('ArrowRight', true);
  assert.match($('acctWindow').textContent, /0 snapshots/);
  assert.equal(latest.hidden, false);
  click();
  assert.deepEqual(AS.shown, [AS.full[1] - DAY, AS.full[1]]);
  assert.match($('acctWindow').textContent, /0 snapshots/);
  assert.match($('acctNote').textContent, /Update failed/);
  assert.match($('acctChange').textContent, /updates are late/);
  assert.doesNotMatch($('acctLive').textContent, /€|now|current/);
  key('Home', true);
  assert.ok(useAccountHistory(body([], [])));
  draw();
  assert.ok(latest.hidden);
  click();
  assert.equal(AS.shown, null);
});

test('a tiny pan releases follow, resize keeps the parked window, and sign-out freezes it', t => {
  const { latest, chart, key, draw, click } = account(t, 1150);
  chooseRange('1D');
  draw();
  key('+');
  chart.listeners.wheel({ deltaX: -1, deltaY: 0, deltaMode: 0, timeStamp: 200, preventDefault() {} });
  draw();
  assert.ok(!AS.follow && !latest.hidden);
  const parked = AS.shown;
  chart.clientWidth = 330;
  draw();
  assert.deepEqual(AS.shown, parked);
  assert.equal(latest.hidden, false);
  boardSession.observe('state', { status: 401 });
  cancelInteractions();
  assert.ok(latest.hidden);
  click();
  assert.deepEqual(AS.view, parked);
  assert.equal(AS.follow, false);
});
