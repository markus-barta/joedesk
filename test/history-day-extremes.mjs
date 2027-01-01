import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits as units, unitsDecimal } from '../contracts/decimal.mjs';
import { emptyContinuity } from '../public/joe/history-continuity.js';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

// Package CI discovers these Curve tests through desk-session.mjs.
import './curve-controls-placement.mjs';
import './curve-legend.mjs';
import './curve-window-caption.mjs';

const { DESK_IDS, GAP_MS, toColumns, visibleDayExtremes, windowDailyMoves } = await import('../public/joe/history-model.js');
const firstDay = Date.parse('2026-10-10T12:00:00Z');
const at = day => firstDay + day * 864e5;
const money = amount => amount === null ? null : { amount: String(amount), currency: 'EUR' };
function point(day, j, joe = 20, joel = 30) {
  const values = [j, joe, joel];
  const total = values.includes(null) ? null : unitsDecimal(values.reduce((sum, v) => sum + units(String(v)), 0n));
  const desks = Object.fromEntries(DESK_IDS.map((id, i) => [id, { money: { equity: money(values[i]) } }]));
  return { t: new Date(at(day)).toISOString(), desks, totals: { equity: money(total) } };
}
const series = (...values) => values.map((value, i) => point(i, value));
// Each long interval in a thinned series needs its own exact claim.
const claims = rows => ({ ...emptyContinuity(7), intervals: rows.slice(1).map((row, i) => [rows[i].t, row.t]) });
const read = (rows, ids = ['j'], bounds = [at(0), at(10)], now = bounds[1]) =>
  visibleDayExtremes(toColumns(rows, claims(rows), 7), ids, bounds, now);

test('two daily changes need three visible closes, a selection and the current bookkeeping basis', () => {
  const rows = series(500, 100, 120, 110, 900);
  assert.equal(visibleDayExtremes(null, ['j'], [at(0), at(4)], at(4)), null);
  assert.equal(visibleDayExtremes(toColumns(rows), ['j'], null, at(4)), null);
  assert.equal(read(rows, []), null);
  for (const sparse of [[], series(1), series(1, 2), series(1, null, 2), [point(0, 1), point(0.1, 2), point(1, 3)]])
    assert.equal(read(sparse), null);
  const result = read(rows, ['j'], [at(0) + 0.5, at(4) - 0.5], at(4));
  assert.deepEqual(result.best, { at: at(2), changeUnits: units('20'), baseUnits: units('100') });
  assert.deepEqual(result.worst, { at: at(3), changeUnits: units('-10'), baseUnits: units('120') });
  assert.deepEqual(read(rows, ['j'], [at(1), at(4)], at(3)), result);
  for (const row of rows.slice(3)) row.desks.j.historyBasis = 'j.paper.v2';
  assert.equal(read(rows, ['j', 'joe'], [at(0), at(2)], at(4)), null);
  assert.equal(read(rows, DESK_IDS), null);
  assert.equal(read(rows, ['joe']).flat, 4);
});

test('rank combined euros at shared instants and never reconstruct a withheld total', () => {
  const rows = [point(0, 100, 50, 20), point(1, 80, 90, 10), point(2, 110, 30, 60)];
  assert.equal(read(rows).best.at, at(2));
  const pair = read(rows, ['joe', 'j']);
  assert.deepEqual(pair.best, { at: at(1), baseUnits: units('150'), changeUnits: units('20') });
  assert.equal(pair.worst.changeUnits, units('-30'));
  assert.equal(read(rows, DESK_IDS).best.changeUnits, units('20'));
  rows[1].totals.equity = null;
  assert.equal(read(rows, DESK_IDS), null);
  assert.deepEqual(read(rows, ['j', 'joe']), pair);
});

test('only consecutive dates with uninterrupted exact values qualify, on either side of a gap', () => {
  const rows = series(100, 110, 1000, 980), evidence = claims(rows);
  const measure = (sidecar, seq = 7) => visibleDayExtremes(toColumns(rows, sidecar, seq), ['j'], [at(0), at(3)], at(3));
  assert.equal(measure(null), null);
  assert.equal(measure(evidence, 8), null);
  assert.equal(measure(evidence).best.changeUnits, units('890'));
  evidence.intervals.splice(1, 1);
  const result = measure(evidence);
  assert.deepEqual([result.best.at, result.worst.at, result.averageUnits], [at(1), at(3), units('-5')]);
  assert.equal(read([point(0, 100), point(1, 110), point(3, 1000)]), null, 'even a proven span cannot replace a missing date');
  for (const missing of [null, 999]) {
    const row = point(1.2, missing);
    if (missing !== null) row.desks.j.money.reasons = { equity: 'retained_values' };
    const interrupted = [rows[0], rows[1], row, rows[2], rows[3]];
    assert.deepEqual(read(interrupted), result);
    assert.equal(read(interrupted, ['joe']).flat, 3);
  }
});

test('a full day at the reporting limit counts, one longer intraday interval breaks it', () => {
  const start = Date.parse('2026-10-10T21:50Z'); // 23:50 in Vienna
  const rows = Array.from({ length: 74 }, (_, i) => ({
    ...point(0, i === 73 ? 100 : 100 + i), t: new Date(start + i * GAP_MS).toISOString(),
  }));
  const end = Date.parse(rows.at(-1).t);
  const measure = () => visibleDayExtremes(toColumns(rows), ['j'], [start, end], end);
  const result = measure();
  assert.deepEqual([result.best.changeUnits, result.worst.changeUnits], [units('72'), units('-72')]);
  rows[36].t = new Date(start + 36 * GAP_MS + 1).toISOString();
  assert.equal(measure(), null);
});

test('a broken desk or total column invalidates both adjacent moves even with proven continuity', () => {
  const rows = series(10, 15, 999, 12, 9), bounds = [at(0), at(4)];
  for (const column of ['equity', 'equityUnits']) {
    for (const total of [false, true]) {
      const cols = toColumns(rows, claims(rows));
      const target = (total ? cols.totals : cols.desks.j)[column];
      const readDays = ids => visibleDayExtremes(cols, ids, bounds, at(4));
      for (const bad of [NaN, Infinity, -Infinity, undefined]) {
        target[2] = bad;
        const moves = readDays(DESK_IDS);
        assert.deepEqual([moves.best.at, moves.worst.at, moves.averageUnits], [at(1), at(4), units('1')]);
        assert.equal(readDays(['j']).up, total ? 2 : 1);
        assert.equal(readDays(['joe']).flat, 4);
        // The fallback still compares successive observed dates across the missing day.
        const observed = windowDailyMoves(cols, DESK_IDS, bounds, at(4));
        assert.deepEqual([observed.up, observed.down, observed.flat], [1, 2, 0]);
      }
    }
  }
});

test('unknown or repeated selections cannot double a desk or accidentally select the family', () => {
  const rows = series(100, 101, 102);
  const proven = toColumns(rows, claims(rows), 7), unproven = toColumns(rows);
  for (const ids of [['j', 'retired'], ['j', 'j'], ['j', 'joe', 'j']]) {
    assert.equal(visibleDayExtremes(proven, ids, [at(0), at(10)], at(10)), null);
    assert.equal(windowDailyMoves(unproven, ids, [at(0), at(2)], at(2)), null);
  }
});

test('the last visible Vienna observation sets the daily change across short and long clock-change days', () => {
  for (const times of [
    ['2026-03-28T22:59Z', '2026-03-28T23:00Z', '2026-03-29T21:59Z', '2026-03-29T22:00Z'],
    ['2026-10-24T21:59Z', '2026-10-25T00:30Z', '2026-10-25T01:30Z', '2026-10-25T23:00Z'],
  ]) {
    const rows = series(100, 800, 90, 110);
    rows.forEach((row, i) => { row.t = new Date(times[i]).toISOString(); });
    const result = read(rows, ['j'], [Date.parse(times[0]), Date.parse(times[3])]);
    assert.deepEqual([result.best.at, result.best.changeUnits], [Date.parse(times[3]), units('20')]);
    assert.deepEqual([result.worst.at, result.worst.changeUnits], [Date.parse(times[2]), units('-10')]);
  }
});

test('compare exact units before rounding and keep the first equal day, including flat days', () => {
  const precise = read(series('10000000000.00000001', '10000000000.00000003', '10000000000.00000002'));
  assert.deepEqual([precise.best.changeUnits, precise.worst.changeUnits], [2n, -1n]);
  const tied = read(series(1, 4, 3, 6, 5));
  assert.deepEqual([tied.best.at, tied.worst.at], [at(1), at(2)]);
  const flat = read(series(100, 100, 100));
  assert.deepEqual([flat.best.at, flat.worst.at, flat.flat], [at(1), at(1), 2]);
});

test('the daily summary shows a single pair of signed changes and dates and follows the visible window', async t => {
  const { HS, renderWindowSummaries } = await builders('history.js', ['renderWindowSummaries']);
  const doc = htmlDocument('<section><div id="histDrawdown"></div><p class="hist-help"></p></section>');
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'document'), desks = HS.desks;
  t.after(() => {
    HS.desks = desks;
    if (prior) Object.defineProperty(globalThis, 'document', prior); else delete globalThis.document;
  });
  globalThis.document = doc;
  const cell = rows => ({ state: 'fresh', value: { columns: toColumns(rows, claims(rows)) } });
  const show = (history, ids = ['j'], end = 2) => {
    HS.desks = ids;
    renderWindowSummaries(history, [at(0), at(end)], at(3));
    return doc.textContent.replace(/\s+/g, ' ').trim();
  };
  const rows = series(10000, 11500, 11000);
  const history = cell(rows);
  const text = show(history);
  assert.match(text, /Days without gaps · J/);
  assert.match(text, /Best day \+€ 1\.500,00 on 11 Oct.*Worst day −€ 500,00 on 12 Oct/);
  assert.deepEqual(doc.querySelectorAll('time').map(el => el.getAttribute('datetime')), [rows[1].t, rows[2].t]);
  assert.match(show(cell(series(100, '100.00000001', 100))), /Up < € 0,01 on 11 Oct.*Down < € 0,01 on 12 Oct/);
  assert.doesNotMatch(show(history, ['j'], 1), /Days without gaps/);
  assert.equal(show(history, []), '');
  assert.match(show(history, DESK_IDS), /Days without gaps · Total/);
  renderWindowSummaries();
  assert.equal(doc.getElementById('histDailyMoves'), null);
});
