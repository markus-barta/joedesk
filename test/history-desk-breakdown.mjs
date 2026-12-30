import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits as units } from '../contracts/decimal.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { emptyContinuity } from '../public/joe/history-continuity.js';

// Package CI imports this via desk-session → desk-trade-comparison → results-desk-breakdown.
import './history-results-worker-transfers.mjs';

const { DESK_IDS, toColumns, transferables, sharedWindowCompare, windowDeskBreakdown, dailyEquityCloses, basisNotice } = await import('../public/joe/history-model.js');
const start = Date.parse('2026-10-14T16:00:00Z');
const at = minute => start + minute * 60000;
const desk = amount => ({ money: { equity: amount === null ? null : { amount: String(amount), currency: 'EUR' } } });
function point(minute, j, joe, joel = null) {
  return { t: new Date(at(minute)).toISOString(), desks: { j: desk(j), joe: desk(joe), joel: desk(joel) }, totals: { equity: null } };
}
const read = (rows, ids = DESK_IDS, bounds = [at(0), at(60)], now = bounds[1]) =>
  windowDeskBreakdown(toColumns(rows), ids, bounds, now);
const change = (id, base, delta) => ({ id, baseUnits: units(base), changeUnits: units(delta) });

test('a breakdown needs a window and two selected desks with comparable observations', () => {
  const rows = [point(0, 100, 50), point(1, 120, 45)];
  assert.equal(windowDeskBreakdown(toColumns(rows), DESK_IDS, null, at(1)), null);
  assert.equal(windowDeskBreakdown(null, DESK_IDS, [at(0), at(1)], at(1)), null);
  for (const ids of [[], ['j'], ['j', 'joel']]) assert.equal(read(rows, ids), null);
  for (const sparse of [[], rows.slice(0, 1), [point(0, 100, null), point(1, null, 50)], [...rows, point(2, 130, null)]])
    assert.equal(read(sparse), null);
  const desks = [change('j', '100', '20'), change('joe', '50', '-5')];
  assert.deepEqual(read(rows), { desks, skipped: ['joel'] });
  assert.deepEqual(read(rows, ['joe', 'j']), { desks, skipped: [] });
});

test('rank exact euro changes before rounding, keeping desk order on ties even after worker transfer', () => {
  const rows = [point(0, '10000000000.00000001', 10, 5000), point(1, '10000000000.00000002', '10.00000001', '5000.00000002')];
  const cols = toColumns(rows), received = structuredClone(cols, { transfer: transferables(cols) });
  const ids = Object.freeze(['joel', 'joe', 'j']);
  assert.deepEqual(windowDeskBreakdown(received, ids, [at(0), at(1)], at(1)), {
    desks: [change('joel', '5000', '0.00000002'), change('j', '10000000000.00000001', '0.00000001'), change('joe', '10', '0.00000001')],
    skipped: [],
  });
  assert.deepEqual(read([point(0, 100, 50, 20), point(1, 90, 50, 15)], ids).desks,
    [change('joe', '50', '0'), change('joel', '20', '-5'), change('j', '100', '-10')]);
});

test('only observed rows between the visible edges and through the board clock can set either end', () => {
  const rows = [point(0, 900, 1), point(1, 100, 20), point(2, 92, 26), point(3, 500, 300)];
  const expected = { desks: [change('joe', '20', '6'), change('j', '100', '-8')], skipped: ['joel'] };
  assert.deepEqual(read(rows, DESK_IDS, [at(0) + 0.5, at(3) - 0.5], at(3)), expected);
  assert.deepEqual(read(rows, DESK_IDS, [at(1), at(3)], at(2)), expected);
  assert.equal(read(rows, DESK_IDS, [at(1) + 1, at(3) - 1]), null);
});

test('the latest common stretch restarts after missing or retained equity and never borrows an older pair', () => {
  for (const missing of [null, 1000]) {
    const rows = [point(0, 900, 20, 30), point(1, missing, 21, 31), point(2, 100, 22, 32), point(3, 110, 23, 31)];
    if (missing !== null) rows[1].desks.j.money.reasons = { equity: 'retained_values' };
    assert.deepEqual(read(rows).desks, [change('j', '100', '10'), change('joe', '22', '1'), change('joel', '32', '-1')]);
    assert.deepEqual(read(rows.slice(0, 3)), {
      desks: [change('joe', '20', '2'), change('joel', '30', '2')], skipped: ['j'],
    });
    assert.equal(read(rows.slice(0, 3), ['j', 'joe']), null);
  }
});

test('a bookkeeping change limits every ranked desk to the same times as the chart comparison, even when panned', () => {
  const rows = [point(0, 1000, 50, 50), point(1, 800, 40, 30), point(2, 90, 60, 10), point(3, 95, 55, 30)];
  for (const row of rows.slice(2)) row.desks.j.historyBasis = 'j.paper.v2';
  const shared = sharedWindowCompare(toColumns(rows), DESK_IDS, [at(0), at(3)], at(3));
  assert.equal(shared.after, 'incompatible-basis');
  const ranked = read(rows);
  assert.deepEqual(ranked.desks.map(d => d.id), ['joel', 'j', 'joe']);
  for (const { id, startUnits, endUnits } of shared.desks) {
    const d = ranked.desks.find(d => d.id === id);
    assert.deepEqual([d.baseUnits, d.changeUnits], [startUnits, endUnits - startUnits]);
  }
  assert.deepEqual(read(rows, DESK_IDS, [at(0), at(1)], at(3)), {
    desks: [change('joe', '50', '-10'), change('joel', '50', '-20')], skipped: ['j'],
  });
  assert.equal(read(rows, ['j', 'joe'], [at(0), at(1)], at(3)), null);
  assert.equal(read(rows, ['j', 'joe'], [at(0), at(1)], at(1)).desks[1].changeUnits, units('-200'));
});

test('a gap needs two later observations or an exact sequence-matched continuity claim', () => {
  const rows = [point(0, 100, 50), point(20, 80, 60), point(50, 90, 40), point(51, 95, 35)];
  const sidecar = { ...emptyContinuity(7), intervals: [[rows[1].t, rows[2].t]] };
  const measure = seq => windowDeskBreakdown(toColumns(rows, sidecar, seq), DESK_IDS, [at(0), at(51)], at(51));
  assert.equal(read(rows.slice(0, 3)), null);
  assert.deepEqual(measure(6).desks, [change('j', '90', '5'), change('joe', '40', '-5')]);
  assert.deepEqual(measure(7).desks, [change('j', '100', '-5'), change('joe', '50', '-15')]);
});

test('comparison and ranking end on the same exact stretch when a desk stops reporting', () => {
  const rows = [point(0, 100, 50, 20), point(1, 120, 45, 99), point(2, 110, 48, 25)];
  rows[1].desks.joel.money.reasons = { equity: 'retained_values' };
  const cols = toColumns(rows), bounds = [at(0), at(2)];
  const want = { desks: [change('j', '100', '10'), change('joe', '50', '-2')], skipped: ['joel'] };
  const check = () => {
    assert.deepEqual(windowDeskBreakdown(cols, DESK_IDS, bounds, at(2)), want);
    assert.deepEqual(sharedWindowCompare(cols, DESK_IDS, bounds, at(2)), { ok: false, reason: 'incomplete-coverage' });
  };
  check();
  cols.desks.joel.equityUnits[1] = units('99');
  cols.desks.joel.equity[1] = Infinity;
  check();
  cols.desks.joel.equity[1] = 99;
  cols.desks.joel.equityUnits[1] = undefined;
  check();
  delete cols.desks.joel;
  check();
  assert.deepEqual(Object.keys(dailyEquityCloses(cols)[0].desks), ['j', 'joe']);
});

test('malformed last amounts never erase a desk close or change the shared baseline of its siblings', () => {
  for (const bad of ['NaN', 'Infinity', '-Infinity', '', '1e9', null]) {
    const rows = [point(0, 10, 20, 30), point(1, 12, 19, 40)];
    rows[1].desks.joel.money.equity.amount = bad;
    const cols = toColumns(rows);
    assert.ok(Number.isNaN(cols.desks.joel.equity[1]));
    assert.equal(cols.desks.joel.equityUnits[1], null);
    assert.equal(dailyEquityCloses(cols)[0].desks.joel.observedAt, rows[0].t);
    assert.deepEqual(windowDeskBreakdown(cols, DESK_IDS, [at(0), at(1)], at(1)),
      { desks: [change('j', '10', '2'), change('joe', '20', '-1')], skipped: ['joel'] });
  }
});

test('fractional bounds and board time clip comparisons and basis notices before the next millisecond', () => {
  const rows = [point(0, '10000000000.00000001', 0), point(1, '10000000000.00000002', 1), point(2, 0, 2)];
  rows[2].desks.j.historyBasis = 'j.new';
  const cols = toColumns(rows), ids = ['j', 'joe'], end = at(2) - 0.5;
  const comparison = sharedWindowCompare(cols, ids, [at(0), at(2)], end);
  assert.equal(comparison.endAt, rows[1].t);
  assert.ok(comparison.desks[0].pct > 0, 'an exact unit is visible even at identical drawing coordinates');
  assert.equal(comparison.desks[1].pct, null);
  assert.deepEqual(basisNotice(cols, ids, [at(0), at(2)], end), []);
  assert.deepEqual(basisNotice(cols, ids, [at(0), end], at(2)), ['j']);
  assert.equal(sharedWindowCompare(cols, ids, [at(0), end], at(2)).reason, 'incompatible-basis');
  assert.equal(sharedWindowCompare(cols, ids, [at(0), at(1) - 0.5], end).reason, 'insufficient-points');
});

const { HS, deskBreakdownHtml, renderWindowSummaries } = await builders('history.js', ['deskBreakdownHtml', 'renderWindowSummaries']);

test('the breakdown shows signed euros, percentages and tone in rank order, with unavailable desks separate', () => {
  const render = (...rows) => htmlDocument(deskBreakdownHtml(read(rows)));
  const text = doc => doc.textContent.replace(/\s+/g, ' ').trim();
  assert.equal(deskBreakdownHtml(null), '');
  const doc = render(point(0, 500, 10000, 50), point(1, 475, 11500, 50));
  assert.deepEqual(doc.querySelectorAll('.dd-label').map(text), ['Change by desk', 'Joe', 'Joel', 'J']);
  assert.deepEqual(doc.querySelectorAll('span').map(text), ['+€ 1.500,00 (+15,00 %)', '€ 0,00 (0,00 %)', '−€ 25,00 (−5,00 %)']);
  assert.equal(text(doc.querySelector('.gain')), '+€ 1.500,00 (+15,00 %)');
  assert.equal(text(doc.querySelector('.loss')), '−€ 25,00 (−5,00 %)');
  const tiny = render(point(0, 100, 50), point(1, '100.00000001', '49.99999999'));
  assert.deepEqual(tiny.querySelectorAll('span').map(text), ['Up < € 0,01 (< 0,01 %)', 'Down < € 0,01 (< 0,01 %)']);
  const skipped = tiny.querySelectorAll('div').at(-1);
  assert.equal(text(skipped.querySelector('.dd-label')), 'Joel');
  assert.match(text(skipped), /Not enough data/);
  const unavailable = text(render(point(0, 0, -1), point(1, 10, 1)));
  assert.equal(unavailable.match(/% unavailable/g).length, 2);
  assert.doesNotMatch(unavailable, /NaN|Infinity|undefined/);
});

test('the ranking follows daily moves or drawdown and clears on selection, clock and coverage changes', t => {
  const doc = htmlDocument('<section><div id="histDrawdown"></div><p class="hist-help"></p></section>');
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'document'), desks = HS.desks;
  t.after(() => {
    HS.desks = desks;
    if (prior) Object.defineProperty(globalThis, 'document', prior); else delete globalThis.document;
  });
  globalThis.document = doc;
  const rows = [point(-1440, 90, 50), point(0, 100, 50), point(1, 120, 45)];
  const cell = { state: 'fresh', value: { columns: toColumns(rows) } };
  const show = (ids, from = -1440) => {
    HS.desks = ids;
    renderWindowSummaries(cell, [at(from), at(1)], at(1));
    return doc.querySelectorAll('section > div').map(el => el.id);
  };
  const all = ['histDrawdown', 'histDailyMoves', 'histDeskBreakdown'];
  assert.deepEqual(show(['j', 'joe'], 0), ['histDrawdown', 'histDeskBreakdown']);
  const group = doc.getElementById('histDeskBreakdown');
  assert.deepEqual(show(['j', 'joe']), all);
  for (const ids of [['j'], []]) {
    show(ids);
    assert.equal(group.style.visibility, 'hidden');
    assert.equal(group.textContent, '');
  }
  assert.deepEqual(show(['j', 'joe']), all);
  assert.equal(group.style.visibility, '');
  assert.match(group.textContent, /Joe/);
  assert.deepEqual(show(['j', 'joel']), ['histDrawdown']);
  cell.state = 'broken';
  assert.deepEqual(show(['j', 'joe']), ['histDrawdown', 'histDailyMoves']);
  cell.retained = true;
  assert.deepEqual(show(['j', 'joe']), all);
  renderWindowSummaries();
  assert.equal(doc.getElementById('histDeskBreakdown'), null);
});
