import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits as units, unitsDecimal } from '../contracts/decimal.mjs';
import { emptyContinuity } from '../public/joe/history-continuity.js';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { DESK_IDS, toColumns, visibleDayBreadth } = await import('../public/joe/history-model.js');
const at = day => Date.parse('2026-10-10T12:00:00Z') + day * 864e5;
const money = amount => amount === null ? null : { amount: String(amount), currency: 'EUR' };
function point(day, j, joe = 20, joel = 30) {
  const values = [j, joe, joel];
  const total = values.includes(null) ? null : unitsDecimal(values.reduce((sum, v) => sum + units(String(v)), 0n));
  const desks = Object.fromEntries(DESK_IDS.map((id, i) => [id, { money: { equity: money(values[i]) } }]));
  return { t: new Date(at(day)).toISOString(), desks, totals: { equity: money(total) } };
}
const series = (...values) => values.map((value, i) => point(i, value));
const claims = rows => ({ ...emptyContinuity(7), intervals: rows.slice(1).map((row, i) => [rows[i].t, row.t]) });
const read = (rows, ids = ['j'], bounds = [at(0), at(10)], now = bounds[1]) =>
  visibleDayBreadth(toColumns(rows, claims(rows), 7), ids, bounds, now);

test('only visible daily steps count and the latest run can be shorter than an earlier one', () => {
  const rows = series(10, 11, 12, 13, 14, 14, 12, 10, 11);
  const want = { up: 3, down: 2, flat: 1, days: 6, streak: { direction: 'down', count: 2 } };
  assert.deepEqual(read(rows, ['j'], [at(0) + 0.5, at(8) - 0.5]), want);
  assert.deepEqual(read(rows, ['j'], [at(1), at(8)], at(7)), want);
  assert.deepEqual(read(rows, ['j'], [at(2), at(4)]),
    { up: 2, down: 0, flat: 0, days: 2, streak: { direction: 'up', count: 2 } });
  assert.deepEqual(read(rows).streak, { direction: 'up', count: 1 });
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
  const prior = globalThis.document;
  globalThis.document = doc;
  t.after(() => { if (prior) globalThis.document = prior; else delete globalThis.document; });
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
