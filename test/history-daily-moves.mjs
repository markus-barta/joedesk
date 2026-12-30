import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits as units, unitsDecimal } from '../contracts/decimal.mjs';
import { builders } from './fixtures/preview-dom.mjs';

// Package CI discovers these Account daily summary tests through test/desk-session.mjs.
import './account-daily-cadence.mjs';
import './account-daily-change.mjs';
import './account-day-averages.mjs';

const { DESK_IDS, toColumns, transferables, windowDailyMoves } = await import('../public/joe/history-model.js');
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
const read = (rows, ids = ['j'], bounds = [at(0), at(10)], now = bounds[1]) =>
  windowDailyMoves(toColumns(rows), ids, bounds, now);

test('the last exact value on each visible date sets the next baseline, including a partial final day', () => {
  const rows = [point(0, 900), point(1, 200), point(1.1, 100), point(1.2, null), point(2, 80),
    point(2.1, 125), point(3, 125), point(4, 110), point(5, 120), point(5.1, 1000)];
  const cols = toColumns(rows);
  const pan = (left, right, now = at(6)) => windowDailyMoves(cols, ['j'], [left, right], now);
  const result = pan(at(0) + 0.5, at(5.1) - 0.5);
  assert.deepEqual(result, {
    best: { at: at(2.1), changeUnits: units('25'), baseUnits: units('100') },
    worst: { at: at(4), changeUnits: units('-15'), baseUnits: units('125') },
    up: 2, down: 1, flat: 1, averageUnits: units('5'),
  });
  assert.deepEqual(pan(at(1.1), at(6), at(5)), result, 'future points stay outside the board clock');
  assert.equal(pan(at(1.1), at(2)).best.changeUnits, units('-20'));
  assert.equal(pan(at(1.1) + 1, at(2.1)), null, 'no baseline from before the left edge');
});

test('one visible date, no selection and missing values have no summary, even with estimated chart edges', () => {
  assert.equal(windowDailyMoves(null, ['j'], [at(0), at(1)], at(1)), null);
  assert.equal(read(series(1, 2), []), null);
  for (const rows of [[], series(1), series(null, null), series(null, 2, null), [point(0, 1), point(0.1, 2)]])
    assert.equal(read(rows), null);
  const move = { at: at(3), changeUnits: units('10'), baseUnits: units('100') };
  assert.deepEqual(read(series(100, null, null, 110)), {
    best: move, worst: move, up: 1, down: 0, flat: 0, averageUnits: units('10'),
  });
});

test('Vienna midnight separates dates even on a 23-hour or 25-hour day, the repeated hour does not', () => {
  for (const times of [
    ['2026-03-28T22:59Z', '2026-03-28T23:00Z', '2026-03-29T21:59Z', '2026-03-29T22:00Z'],
    ['2026-10-24T21:59Z', '2026-10-25T00:30Z', '2026-10-25T01:30Z', '2026-10-25T23:00Z'],
  ]) {
    const rows = series(100, 800, 90, 110);
    rows.forEach((row, i) => { row.t = new Date(times[i]).toISOString(); });
    const first = Date.parse(times[0]), last = Date.parse(times[3]);
    const result = read(rows, ['j'], [first, last]);
    assert.equal(result.worst.at, Date.parse(times[2]));
    assert.equal(result.worst.changeUnits, units('-10'));
    assert.equal(result.best.at, last);
    assert.equal(result.best.changeUnits, units('20'));
    assert.equal(result.averageUnits, units('5'));
  }
});

test('selection uses one shared row and honours withheld totals and retained desk values after worker transfer', () => {
  const lastPoint = () => point(1.1, 120, 45, 80);
  const rows = [point(0, 100, 50, 25), point(1, 110, 30, 50), lastPoint()];
  const cols = toColumns(rows), received = structuredClone(cols, { transfer: transferables(cols) });
  const move = ids => windowDailyMoves(received, ids, [at(0), at(2)], at(2)).best;
  assert.equal(move(['j']).changeUnits, units('20'));
  assert.equal(move(['j', 'joe']).changeUnits, units('15'));
  assert.equal(move(DESK_IDS).changeUnits, units('70'));
  for (const change of [
    p => { p.totals.equity = null; },
    p => { p.totals.reasons = { equity: 'retained_values' }; },
    p => { p.desks.joel.money.reasons = { equity: 'retained_values' }; },
  ]) {
    const last = lastPoint();
    change(last);
    const adjusted = toColumns([rows[0], rows[1], last]);
    assert.equal(windowDailyMoves(adjusted, DESK_IDS, [at(0), at(10)], at(10)).best.changeUnits, units('15'));
    assert.equal(windowDailyMoves(adjusted, ['j', 'joe'], [at(0), at(10)], at(10)).best.at, at(1.1));
    assert.equal(read([rows[0], last], DESK_IDS), null);
  }
  const split = [point(0, 20, 10), point(1, 30, null), point(1.1, null, 40)];
  assert.equal(read(split, ['j', 'joe']), null, 'never add different observation times');
});

test('panning cannot resurrect an older bookkeeping basis, including a reset on just one selected desk', () => {
  const rows = series(1000, 100, null, 20, 18);
  for (const row of rows.slice(3)) row.desks.j.historyBasis = 'j.paper.v2';
  const cols = toColumns(rows);
  assert.equal(windowDailyMoves(cols, DESK_IDS, [at(0), at(10)], at(10)).worst.changeUnits, units('-2'));
  assert.equal(windowDailyMoves(cols, ['j', 'joe'], [at(0), at(1)], at(4)), null);
  assert.equal(windowDailyMoves(cols, ['j'], [at(0), at(1)], at(1)).worst.changeUnits, units('-900'));
  assert.equal(windowDailyMoves(cols, ['joe'], [at(0), at(10)], at(10)).flat, 4);
});

test('rank euro moves before rounding, keep the earliest ties and include flats in the mean', () => {
  const rising = read(series(10, 20, 35, 50));
  assert.equal(rising.best.at, at(2), 'a larger euro rise beats a larger percentage');
  assert.equal(rising.worst.at, at(1));
  assert.equal(rising.up, 3);
  const falling = read(series(100, 80, 60, 59));
  assert.equal(falling.worst.at, at(1));
  assert.equal(falling.best.at, at(3));
  assert.equal(falling.down, 3);
  const flat = read(series(100, 100, 100));
  assert.deepEqual([flat.up, flat.down, flat.flat, flat.best.at, flat.worst.at], [0, 0, 2, at(1), at(1)]);
  assert.equal(read(series(1, 1, '1.01')).averageUnits, units('0.01'));
  assert.equal(read(series(1, 1, '0.99')).averageUnits, units('-0.01'));
  assert.equal(read(series(1, 1, 1, '1.01499999')).averageUnits, 0n, 'no intermediate rounding to a half cent');
  const exact = read(series('10000000000.00000001', '10000000000.00000003', '10000000000.00000002'));
  assert.deepEqual([exact.best.changeUnits, exact.worst.changeUnits, exact.flat], [2n, -1n, 0]);
});

test('daily figures match History signs, dates, percentages and unavailable or very small amounts', async t => {
  const { HS, dailyMovesHtml } = await builders('history.js', ['dailyMovesHtml']);
  const desks = HS.desks;
  t.after(() => { HS.desks = desks; });
  HS.desks = ['j'];
  const render = (...values) => dailyMovesHtml(read(series(...values))).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.equal(render(10), '');
  const text = render(10000, 11500, 11000);
  assert.match(text, /Daily moves · J 1 up · 1 down Average daily move \+€ 500,00/);
  assert.match(text, /Best day · 11 Oct \+€ 1\.500,00 \(\+15,00 %\) Worst day · 12 Oct −€ 500,00 \(−4,35 %\)/);
  assert.doesNotMatch(text, /flat/);
  assert.match(render(100, 100), /0 up · 0 down · 1 flat Average daily move € 0,00 Best day · 11 Oct € 0,00 \(0,00 %\)/);
  assert.match(render(100, '100.00000001', 100), /Up &lt; € 0,01 \(&lt; 0,01 %\).*Down &lt; € 0,01/);
  for (const base of [0, -1]) {
    const unavailable = render(base, 1);
    assert.match(unavailable, /% unavailable/);
    assert.doesNotMatch(unavailable, /NaN|Infinity|undefined/);
  }
});
