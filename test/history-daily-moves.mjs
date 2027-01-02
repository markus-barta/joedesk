import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits as units, unitsDecimal } from '../contracts/decimal.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { emptyContinuity } from '../public/joe/history-continuity.js';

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

const observedLabel = 'Changes between observations on Vienna dates in the shown window, including gaps';
const dailyLabel = 'Daily moves from the last observed value on each Vienna day in the shown window';

// Keep the same document across updates, including when a hidden row is reused.
async function curveSummary(t) {
  const { HS, renderWindowSummaries } = await builders('history.js', ['renderWindowSummaries']);
  const doc = htmlDocument('<section><div id="histDrawdown"></div><p class="hist-help"></p></section>');
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'document'), desks = HS.desks;
  t.after(() => {
    HS.desks = desks;
    if (prior) Object.defineProperty(globalThis, 'document', prior); else delete globalThis.document;
  });
  globalThis.document = doc;
  return (columns, ids = ['j'], bounds = [at(0), at(10)], endAt = bounds?.[1]) => {
    HS.desks = ids;
    renderWindowSummaries({ state: 'fresh', value: { columns } }, bounds, endAt);
    const row = doc.getElementById('histDailyMoves');
    return row && {
      label: row.getAttribute('aria-label'),
      text: row.innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
      times: row.querySelectorAll('time').map(el => el.getAttribute('datetime')),
      hidden: row.style.visibility === 'hidden',
    };
  };
}

test('Curve observed dates keep the full change over two missing values and clear the reused group', async t => {
  const show = await curveSummary(t), cols = toColumns(series(100, null, null, 110));
  const expected = {
    label: observedLabel, hidden: false,
    text: 'Change between observations · J 1 up · 0 down 10 Oct to 13 Oct +€ 10,00 (+10,00 %)',
    times: ['2026-10-10T12:00:00.000Z', '2026-10-13T12:00:00.000Z'],
  };
  assert.deepEqual(show(cols), expected);
  assert.deepEqual(show(cols, []), { label: null, text: '', times: [], hidden: true });
  assert.deepEqual(show(cols), expected);
  assert.equal(show(toColumns([])), null);
  assert.deepEqual(show(cols), expected);
  assert.equal(show(cols, ['j'], null), null);
});

test('Curve observed dates include a non-extreme gap in the average and restore daily or continuous labels', async t => {
  const show = await curveSummary(t), rows = series(100, 150, null, null, 155, 125), cols = toColumns(rows);
  const mixed = {
    label: observedLabel, hidden: false,
    text: 'Changes between observations · J 2 up · 1 down Average change +€ 8,33 ' +
      'Best change · 10 Oct to 11 Oct +€ 50,00 (+50,00 %) Worst change · 14 Oct to 15 Oct −€ 30,00 (−19,35 %)',
    times: [rows[0].t, rows[1].t, rows[4].t, rows[5].t],
  };
  assert.deepEqual(show(cols), mixed);
  const adjacent = show(cols, ['j'], [at(4), at(5)]);
  assert.equal(adjacent.label, dailyLabel);
  assert.equal(adjacent.text, 'Daily moves · J 0 up · 1 down Average daily move −€ 30,00 ' +
    'Best day · 15 Oct −€ 30,00 (−19,35 %) Worst day · 15 Oct −€ 30,00 (−19,35 %)');
  assert.deepEqual(show(cols), mixed);
  const claims = { ...emptyContinuity(7), intervals: [[rows[0].t, rows[1].t], [rows[4].t, rows[5].t]] };
  const solid = show(toColumns(rows, claims));
  assert.equal(solid.label, dailyLabel);
  assert.equal(solid.text, 'Days without gaps · J 1 up · 1 down Average daily move +€ 10,00 ' +
    'Best day +€ 50,00 on 11 Oct Worst day −€ 30,00 on 15 Oct Current streak · 1 day down');
  assert.deepEqual(show(cols), mixed);
});

test('Curve observed dates follow the shared desk readings and never replace a withheld total', async t => {
  const show = await curveSummary(t), pair = ['j', 'joe'];
  const rows = [point(0, 100, 50, 50), point(1, 120, 60, 50), point(2, 120, 70, 50)];
  rows[1].totals = {};
  const cols = toColumns(rows);
  const total = {
    label: observedLabel, hidden: false, times: [rows[0].t, rows[2].t],
    text: 'Change between observations · Total 1 up · 0 down 10 Oct to 12 Oct +€ 40,00 (+20,00 %)',
  };
  assert.deepEqual(show(cols, DESK_IDS), total);
  const both = show(cols, pair);
  assert.equal(both.label, dailyLabel);
  assert.equal(both.text, 'Daily moves · J + Joe 2 up · 0 down Average daily move +€ 20,00 ' +
    'Best day · 11 Oct +€ 30,00 (+20,00 %) Worst day · 12 Oct +€ 10,00 (+5,56 %)');
  assert.deepEqual(show(cols, DESK_IDS), total);
  const split = toColumns([rows[0], point(1, 120, null), point(1.1, null, 60), rows[2], point(2.1, 900, null)]);
  assert.deepEqual(show(split, pair), {
    label: observedLabel, hidden: false, times: [rows[0].t, rows[2].t],
    text: 'Change between observations · J + Joe 1 up · 0 down 10 Oct to 12 Oct +€ 40,00 (+26,67 %)',
  });
  assert.deepEqual(show(cols, pair), both);
});

test('Curve observed dates keep both earliest tied intervals and count flat comparisons', async t => {
  const show = await curveSummary(t);
  const rows = [point(0, 100), point(2, 125), point(3, 100), point(5, 125), point(6, 100), point(7, 100)];
  assert.deepEqual(show(toColumns(rows)), {
    label: observedLabel, hidden: false, times: [rows[0].t, rows[1].t, rows[1].t, rows[2].t],
    text: 'Changes between observations · J 2 up · 2 down · 1 flat Average change € 0,00 ' +
      'Best change · 10 Oct to 12 Oct +€ 25,00 (+25,00 %) Worst change · 12 Oct to 13 Oct −€ 25,00 (−20,00 %)',
  });
  assert.equal(show(toColumns(series(0, null, '0.00000001'))).text,
    'Change between observations · J 1 up · 0 down 10 Oct to 12 Oct Up &lt; € 0,01 (% unavailable)');
});

test('Curve observed dates use the Vienna year for both ends even when the gap is flat', async t => {
  const show = await curveSummary(t);
  const times = ['2026-12-28T23:15:00.000Z', '2026-12-29T23:15:00.000Z', '2026-12-31T23:15:00.000Z', '2027-01-01T23:15:00.000Z'];
  const rows = series(100, 125, 125, 100).map((row, i) => ({ ...row, t: times[i] }));
  const cols = toColumns(rows), bounds = times.map(Date.parse);
  assert.equal(show(cols, ['j'], [bounds[0], bounds[3]]).text,
    'Changes between observations · J 1 up · 1 down · 1 flat Average change € 0,00 ' +
    'Best change · 29 Dec 2026 to 30 Dec 2026 +€ 25,00 (+25,00 %) Worst change · 1 Jan 2027 to 2 Jan 2027 −€ 25,00 (−20,00 %)');
  assert.equal(show(cols, ['j'], [bounds[1], bounds[2]]).text,
    'Change between observations · J 0 up · 0 down · 1 flat 30 Dec 2026 to 1 Jan 2027 € 0,00 (0,00 %)');
});

test('Curve observed dates distinguish skipped dates from adjacent 23-hour and 25-hour Vienna dates', async t => {
  const show = await curveSummary(t);
  for (const [before, midnight, after, first, last] of [
    ['2026-03-28T22:59Z', '2026-03-28T23:00Z', '2026-03-29T22:00Z', '28 Mar', '30 Mar'],
    ['2026-10-24T21:59Z', '2026-10-24T22:00Z', '2026-10-25T23:00Z', '24 Oct', '26 Oct'],
  ]) {
    const compare = start => show(toColumns(series(100, 110).map((row, i) =>
      ({ ...row, t: new Date(i ? after : start).toISOString() }))), ['j'], [Date.parse(before), Date.parse(after)]);
    const adjacent = compare(midnight);
    assert.equal(adjacent.label, dailyLabel);
    assert.equal(adjacent.text, 'Daily moves · J 1 up · 0 down Average daily move +€ 10,00 ' +
      `Best day · ${last} +€ 10,00 (+10,00 %) Worst day · ${last} +€ 10,00 (+10,00 %)`);
    const skipped = compare(before);
    assert.equal(skipped.label, observedLabel);
    assert.equal(skipped.text, `Change between observations · J 1 up · 0 down ${first} to ${last} +€ 10,00 (+10,00 %)`);
  }
});

test('Curve observed dates use only visible exact readings through the clock cutoff on the current basis', async t => {
  const show = await curveSummary(t);
  const rows = [point(0, 50), point(0.1, 100), point(0.2, null), point(2, 90), point(2.1, 200), point(3, 50)];
  rows[5].desks.j.historyBasis = 'j.paper.v2';
  const cols = toColumns(rows);
  const pan = (start, end, now) => show(cols, ['j'], [start, end], now);
  const partial = {
    label: observedLabel, hidden: false, times: [rows[1].t, rows[3].t],
    text: 'Change between observations · J 0 up · 1 down 10 Oct to 12 Oct −€ 10,00 (−10,00 %)',
  };
  assert.deepEqual(pan(at(0), at(3), at(2.1) - 0.5), partial);
  assert.deepEqual(pan(at(0.1), at(2.1) - 0.5, at(2.1)), partial);
  assert.equal(pan(at(0), at(3), at(2.1)).text,
    'Change between observations · J 1 up · 0 down 10 Oct to 12 Oct +€ 100,00 (+100,00 %)');
  assert.equal(pan(at(0.1) + 0.5, at(3), at(2.1)), null);
  assert.equal(pan(at(0), at(2.1), at(3)), null);
});
