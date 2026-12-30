import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits as units, unitsDecimal } from '../contracts/decimal.mjs';
import { emptyContinuity } from '../public/joe/history-continuity.js';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

// Package CI discovers the Curve comparison checks here through results-daily-cadence.mjs.
import './history-compare-coordinates.mjs';

const { DESK_IDS, dailyEquityCloses, toColumns, visibleDayBreadth, visibleDaySummary, windowDailyMoves } = await import('../public/joe/history-model.js');
const start = Date.parse('2026-10-10T12:00:00Z');
const at = day => start + day * 864e5;
const money = amount => amount === null ? null : { amount: String(amount), currency: 'EUR' };
function point(day, j, joe = 20, joel = 30) {
  const values = [j, joe, joel];
  const total = values.includes(null) ? null : unitsDecimal(values.reduce((sum, v) => sum + units(String(v)), 0n));
  const desks = Object.fromEntries(DESK_IDS.map((id, i) => [id, { money: { equity: money(values[i]) } }]));
  return { t: new Date(at(day)).toISOString(), desks, totals: { equity: money(total) } };
}
const series = (...values) => values.map((value, i) => point(i, value));
const claims = rows => ({ ...emptyContinuity(7), intervals: rows.slice(1).map((row, i) => [rows[i].t, row.t]) });
const columns = rows => toColumns(rows, claims(rows), 7);
const breadth = (cols, ids = ['j'], bounds = [at(0), at(10)], now = bounds[1]) =>
  visibleDayBreadth(cols, ids, bounds, now);
const read = (rows, ...args) => breadth(columns(rows), ...args);

test('only visible daily steps count and the latest run can be shorter than an earlier one', () => {
  const cols = columns(series(10, 11, 12, 13, 14, 14, 12, 10, 11));
  const want = { up: 3, down: 2, flat: 1, days: 6, streak: { direction: 'down', count: 2 } };
  assert.deepEqual(breadth(cols, ['j'], [at(0) + 0.5, at(8) - 0.5]), want);
  assert.deepEqual(breadth(cols, ['j'], [at(1), at(8)], at(7)), want);
  assert.deepEqual(breadth(cols, ['j'], [at(2), at(4)]),
    { up: 2, down: 0, flat: 0, days: 2, streak: { direction: 'up', count: 2 } });
  assert.deepEqual(breadth(cols).streak, { direction: 'up', count: 1 });
});

test('exact sub-cent steps keep their sign and a flat day ends either run', () => {
  const a = '10000000000.00000001', b = '10000000000.00000002';
  assert.deepEqual(read(series(a, b, a, a)),
    { up: 1, down: 1, flat: 1, days: 3, streak: null });
  assert.deepEqual(read(series(1, 2, 2, 3)).streak, { direction: 'up', count: 1 });
  assert.deepEqual(read(series(2, 2, 2)), { up: 0, down: 0, flat: 2, days: 2, streak: null });
});

test('selected desks move together at shared instants and a withheld total stays unavailable', () => {
  const rows = [point(0, 100, 50, 20), point(1, 110, 30, 30), point(2, 120, 10, 40)];
  assert.deepEqual(read(rows).streak, { direction: 'up', count: 2 });
  const pair = { up: 0, down: 2, flat: 0, days: 2, streak: { direction: 'down', count: 2 } };
  assert.deepEqual(read(rows, ['joe', 'j']), pair);
  assert.equal(read(rows, DESK_IDS).flat, 2);
  rows[1].totals.equity = null;
  assert.equal(read(rows, DESK_IDS), null);
  assert.deepEqual(read(rows, ['j', 'joe']), pair);
  rows[1].desks.joe.money.reasons = { equity: 'retained_values' };
  assert.equal(read(rows, ['j', 'joe']), null);
  assert.equal(read(rows).up, 2);
});

test('the streak ends at the last shared reading on the newest visible Vienna day', () => {
  const rows = [point(0, 100, 50), point(1, 110, 30), point(2, 120, 10), point(2.1, 500, null)];
  const pair = ['j', 'joe'];
  const down = { up: 0, down: 2, flat: 0, days: 2, streak: { direction: 'down', count: 2 } };
  assert.deepEqual(read(rows, pair), down);
  assert.deepEqual(read(rows, ['joe']), down);
  assert.deepEqual(read(rows, ['j']).streak, { direction: 'up', count: 2 });

  // Still the same UTC date, but midnight in Vienna starts a day without a shared reading.
  rows.push({ ...point(3, 600, null), t: '2026-10-12T22:00:00.000Z' });
  assert.deepEqual(read(rows, pair), { ...down, streak: null });
  assert.deepEqual(read(rows, pair, [at(0), at(2.1)]), down);
});

test('a reporting gap breaks the run but keeps valid steps on both sides', () => {
  const rows = series(1, 2, 3, 4, 5), evidence = claims(rows);
  const measure = seq => visibleDayBreadth(toColumns(rows, evidence, seq), ['j'], [at(0), at(4)], at(4));
  assert.equal(measure(8), null);
  assert.deepEqual(measure(7).streak, { direction: 'up', count: 4 });
  evidence.intervals.splice(2, 1);
  const want = { up: 3, down: 0, flat: 0, days: 3, streak: { direction: 'up', count: 1 } };
  assert.deepEqual(measure(7), want);
  assert.deepEqual(read(series(1, 2, 3, null, 4, 5)), want);
  assert.deepEqual(read([...rows.slice(0, 3), point(4, 4), point(5, 5)]), want, 'missing Vienna date');
  assert.deepEqual(read([...rows.slice(0, 3), point(2.1, null), ...rows.slice(3)]), want);
  assert.equal(read(series(1, 2, 3, null)).streak, null);
  assert.equal(read([...rows.slice(0, 3), point(4, 4)]).streak, null);
});

test('three missing weeks break the streak even when the exact interval has a continuity claim', () => {
  const rows = [...series(1, 2, 3), point(24, 1000), point(25, 1001), point(26, 1002)];
  const cols = columns(rows), bounds = [at(0), at(26)], ids = ['j'];
  assert.equal(cols.continuous[3], 1);
  const move = { at: at(1), baseUnits: units('1'), changeUnits: units('1') };
  assert.deepEqual(visibleDaySummary(cols, ids, bounds, at(26)), {
    moves: { best: move, worst: move, up: 4, down: 0, flat: 0, averageUnits: units('1') },
    breadth: { up: 4, down: 0, flat: 0, days: 4, streak: { direction: 'up', count: 2 } },
  });
  const observed = windowDailyMoves(cols, ids, bounds, at(26));
  assert.deepEqual(observed.best, { at: at(24), baseUnits: units('3'), changeUnits: units('997') });
  assert.equal(observed.up, 5);
  assert.equal(visibleDaySummary(cols, ids, [at(3), at(23)], at(26)), null);
  assert.equal(windowDailyMoves(cols, ids, [at(3), at(23)], at(26)), null);
});

test('a missing desk preserves sibling closes and an empty Vienna day supplies no close or step', () => {
  const rows = series(1, 2, 3, 900, 5, 800, 7, 8);
  // Even a numeric family total cannot stand in for the absent desks.
  delete rows[3].desks.j;
  rows[5].desks = {};
  const cols = columns(rows), days = dailyEquityCloses(cols);
  assert.deepEqual(days.map(d => d.date), ['2026-10-10', '2026-10-11', '2026-10-12', '2026-10-13',
    '2026-10-14', '2026-10-16', '2026-10-17']);
  assert.deepEqual(Object.keys(days[3].desks), ['joe', 'joel']);
  assert.equal(days[3].desks.joe.observedAt, rows[3].t);
  const want = { up: 3, down: 0, flat: 0, days: 3, streak: { direction: 'up', count: 1 } };
  for (const ids of [['j'], ['j', 'joe'], DESK_IDS]) {
    assert.deepEqual(breadth(cols, ids), want);
    assert.equal(breadth(cols, ids, [at(0), at(5)]).streak, null);
    assert.equal(windowDailyMoves(cols, ids, [at(5), at(6)], at(7)), null);
  }
  assert.deepEqual(breadth(cols, ['joe']), { up: 0, down: 0, flat: 5, days: 5, streak: null });
});

test('a retired desk stops shared steps without shortening a year of exact sibling history', () => {
  const rows = Array.from({ length: 366 }, (_, i) => point(i, i, 0, i < 90 ? 0 : null));
  for (const row of rows.slice(90)) delete row.desks.joel;
  const cols = toColumns(rows, claims(rows)), before = structuredClone(cols);
  const bounds = Object.freeze([at(0), at(365)]), pair = Object.freeze(['joe', 'j']);
  const summary = ids => visibleDaySummary(cols, ids, bounds, bounds[1]);
  const family = summary(DESK_IDS);
  assert.deepEqual(family.breadth, { up: 89, down: 0, flat: 0, days: 89, streak: null });
  assert.equal(family.moves.best.at, at(1));
  assert.equal(windowDailyMoves(cols, DESK_IDS, [at(90), at(365)], at(365)), null);
  const siblings = summary(pair);
  assert.deepEqual(siblings.breadth, { up: 365, down: 0, flat: 0, days: 365, streak: { direction: 'up', count: 365 } });
  assert.equal(siblings.moves.averageUnits, units('1'));
  assert.deepEqual(summary(['joe']).breadth, { up: 0, down: 0, flat: 365, days: 365, streak: null });
  assert.deepEqual(summary(DESK_IDS), family);
  assert.deepEqual(cols, before);
});

test('a fractional board clock excludes a later basis even when the visible range extends past it', () => {
  const rows = series(10, 11, 12, 1);
  rows[3].desks.j.historyBasis = 'j.new';
  const want = { up: 2, down: 0, flat: 0, days: 2, streak: { direction: 'up', count: 2 } };
  assert.deepEqual(read(rows, ['j'], [at(0), at(3)], at(3) - 0.5), want);
  assert.equal(read(rows, ['j'], [at(0), at(2)], at(3)), null);
  assert.equal(read(rows, ['j'], [NaN, at(2)]), null);
});

test('a new accounting period cuts the same named basis, and a retained tail cannot reset it again', () => {
  const rows = series(900, 600, null, 10, 11, 12, 999);
  delete rows[2].desks.j;
  for (const i of [0, 1, 3, 4, 5]) {
    rows[i].desks.j.historyBasis = 'j.paper';
    rows[i].desks.j.accounting = { periodStart: rows[i < 2 ? 0 : 3].t, method: 'execution-fifo-net-current-fx' };
  }
  rows[6].desks.j.money.reasons = { equity: 'retained_values' };
  const want = { up: 2, down: 0, flat: 0, days: 2, streak: null };
  assert.deepEqual(read(rows), want);
  assert.deepEqual(read(rows, ['j', 'joe']), want);
  assert.equal(read(rows, ['joe']).flat, 6);
  assert.equal(read(rows, ['j'], [at(0), at(4)], at(6)), null);
});

test('fewer than two steps on the current basis, no selection or no window have no summary', () => {
  const rows = series(1, 2, 3, 4);
  for (const sparse of [[], series(1), series(1, 2), series(1, null, 2, 3), [point(0, 1), point(0.1, 2), point(1, 3)]])
    assert.equal(read(sparse), null);
  assert.equal(read(rows, []), null);
  assert.equal(visibleDayBreadth(null, ['j'], [at(0), at(3)], at(3)), null);
  assert.equal(visibleDayBreadth(toColumns(rows), ['j'], null, at(3)), null);
  rows[3].desks.j.historyBasis = 'j.paper.v2';
  assert.equal(read(rows, ['j', 'joe'], [at(0), at(2)], at(3)), null);
  assert.equal(read(rows, ['joe']).flat, 3);
});

test('the daily row shows counts once and updates the streak with the selection and window', async t => {
  const { HS, renderWindowSummaries } = await builders('history.js', ['renderWindowSummaries']);
  const doc = htmlDocument('<section><div id="histDrawdown"></div><p class="hist-help"></p></section>');
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'document'), desks = HS.desks;
  t.after(() => {
    HS.desks = desks;
    if (prior) Object.defineProperty(globalThis, 'document', prior); else delete globalThis.document;
  });
  globalThis.document = doc;
  const rows = series(1, 2, 3, 3, 2, 1);
  const cell = { state: 'fresh', value: { columns: toColumns(rows, claims(rows)) } };
  const show = (end, ids = ['j']) => {
    HS.desks = ids;
    renderWindowSummaries(cell, [at(0), at(end)], at(5));
    return doc.getElementById('histDailyMoves').innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  };
  const text = show(5, ['j', 'joe']);
  assert.match(text, /^Days without gaps · J \+ Joe 2 up · 2 down · 1 flat .*Current streak · 2 down in a row/);
  assert.equal(text.match(/2 up · 2 down/g).length, 1);
  assert.match(show(4), /Current streak · 1 day down/);
  assert.match(show(3), /Current streak · None/);
  assert.match(show(2, DESK_IDS), /Total 2 up · 0 down Average .*Current streak · 2 up in a row/);
  assert.doesNotMatch(show(1), /Current streak|Days without gaps/);
  assert.equal(show(5, []), '');
});
