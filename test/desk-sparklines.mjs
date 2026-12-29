// Display-only checks on the same typed columns the History worker supplies.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { emptyContinuity } from '../public/joe/history-continuity.js';
import './history-continuity-keys.mjs';
const { GAP_MS, intraday, toColumns } = await import('../public/joe/history-model.js');
const { barsHtml, drawHeroChart } = await builders('desk.js', ['barsHtml', 'drawHeroChart']);
const { historyChangeText } = await import('../scripts/browser/history-compare.mjs');

const open = Date.parse('2026-10-14T13:30:00Z');
const iso = ms => new Date(open + ms).toISOString();
const point = (ms, amount) => ({ t: iso(ms), totals: { dayPnl: amount === null ? null : { amount: String(amount), currency: 'EUR' } } });
const session = (points, sidecar, now = Infinity) =>
  intraday(toColumns(points, sidecar, 7), 'dayPnl', iso(0), iso(390 * 60000), now);

test('the session sparkline keeps elapsed time, zero and isolated observations without joining missing results', () => {
  const points = [point(-1, 100), point(0, null), point(30000, 0), point(90000, -2),
    point(95000, null), point(99000, null), point(102000, 4), point(103000, null), point(104000, 99)];
  const line = session(points, null, open + 103000);
  assert.deepEqual(line.map(p => p.v), [0, -2, null, 4]);
  assert.deepEqual(line.filter(p => p.v !== null).map(p => p.x - open), [30000, 90000, 102000]);
  assert.deepEqual(session([point(0, null), point(5000, null)]), []);
  assert.deepEqual(session([point(-1, 0), point(390 * 60000 + 1, 5)]), []);
  assert.deepEqual(session([point(1, null), point(2, 0), point(3, null)]), [{ x: open + 2, v: 0 }]);
});

test('session and clock cutoffs include their exact endpoint but never the following millisecond', () => {
  const end = 390 * 60000;
  const points = [point(end - 1, 0), point(end, 1), point(end + 1, 2)];
  assert.deepEqual(session(points, null, open + end - 1), [{ x: open + end - 1, v: 0 }]);
  for (const now of [open + end, open + end + 1, Infinity]) {
    assert.deepEqual(session(points, null, now), [{ x: open + end - 1, v: 0 }, { x: open + end, v: 1 }]);
  }
});

test('only an exact, same-sequence continuity claim bridges a long interval on the session sparkline', () => {
  const points = [point(0, 0), point(GAP_MS, 1), point(2 * GAP_MS + 1, -3)];
  const proof = { ...emptyContinuity(7), intervals: [[points[1].t, points[2].t]] };
  for (const sidecar of [null, { ...proof, historySeq: 6 }, { ...proof, intervals: [[points[0].t, points[2].t]] },
    { ...proof, intervals: [...proof.intervals, null] }, { ...proof, intervals: [proof.intervals[0].toReversed()] }]) {
    assert.deepEqual(session(points, sidecar).map(p => p.v), [0, 1, null, -3]);
  }
  assert.deepEqual(session(points, proof).map(p => p.v), [0, 1, -3]);
  assert.deepEqual(session([points[0], point(GAP_MS, null), points[2]], proof).map(p => p.v), [0, null, -3]);
});

test('History comparison uses elapsed instants through the Vienna spring jump and rejects incomplete rows', () => {
  const startUnits = 900719925474099300000000n;
  const desks = [{ id: 'joe', startUnits, endUnits: startUnits - 500000n },
    { id: 'j', startUnits, endUnits: startUnits + 499999n }];
  const interval = { ok: true, startAt: '2026-03-29T00:59:30.000Z', endAt: '2026-03-29T01:00:30.000Z', desks };
  assert.equal(historyChangeText(interval), 'Change from Sun 29\u00a0Mar, 01:59 to Sun 29\u00a0Mar, 03:00: Joe −€\u00a00,01 · J €\u00a00,00');
  assert.match(historyChangeText({ ...interval, after: 'gap' }), /^Change in the last 1\u00a0min with continuous data/);
  assert.throws(() => historyChangeText({ ...interval, startAt: '2026-02-29T00:00:00.000Z' }), /interval/);
  for (const rows of [[desks[0], , desks[1]], [desks[0], { ...desks[1], endUnits: 1 }]]) {
    assert.throws(() => historyChangeText({ ...interval, desks: rows }), /index 1/);
  }
  assert.throws(() => historyChangeText({ ...interval, desks: [...desks, desks[0]] }), /distinct desks/);
});

test('calendar slots skip closed dates but preserve an unknown result and an observed zero', () => {
  const bars = [
    { day: '2026-07-02', units: 0n },
    { day: '2026-07-06', units: null, reason: 'unavailable' },
    { day: '2026-07-07', units: -100000000n },
  ];
  const render = j => htmlDocument(barsHtml({}, { label: { phase: 'last' }, view: { ix: {} }, bars: { j } }, 'j').html);
  const doc = render(bars), links = doc.querySelectorAll('.bars a.b');
  assert.equal(doc.querySelector('.bars').getAttribute('style'), '--days:6');
  assert.deepEqual(links.map(a => a.getAttribute('style')), ['grid-column:1', 'grid-column:5', 'grid-column:6']);
  assert.equal(links[0].querySelector('.bl.out').textContent, '0');
  assert.ok(links[1].querySelector('i.nx'));
  assert.equal(links[1].querySelector('.bl'), null);
  assert.match(links[1].getAttribute('aria-label'), /unavailable/);
  assert.equal(render(bars.slice(-1)).querySelector('.bars').getAttribute('style'), '--days:1');
});

test('losing session totals removes the chart and its previous hover reading together', t => {
  for (const key of ['document', 'matchMedia']) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (saved) Object.defineProperty(globalThis, key, saved);
      else delete globalThis[key];
    });
  }
  globalThis.document = htmlDocument('<div id="heroChart"><div class="ctip"></div></div><div id="sessAxis"></div>');
  globalThis.matchMedia = () => ({ matches: true });
  const el = document.getElementById('heroChart'), tip = el.querySelector('.ctip');
  Object.assign(el, { clientWidth: 450, clientHeight: 80 });
  const ctx = { now: iso(1000), states: {} }, history = { columns: toColumns([point(0, 10)]) };
  assert.equal(drawHeroChart(ctx, history), true);
  el.onpointermove({ clientX: 2, target: { closest: () => null } });
  assert.equal(tip.classList.contains('on'), true);
  assert.equal(drawHeroChart(ctx, { columns: {} }), false);
  assert.equal(el.hidden, true);
  assert.equal(tip.classList.contains('on'), false);
  assert.equal(el.onpointermove, null);
  assert.equal(el.onpointerleave, null);
  assert.equal(document.getElementById('sessAxis').textContent, '');
  assert.equal(drawHeroChart(ctx, history), true);
  assert.equal(tip.classList.contains('on'), false);
});
