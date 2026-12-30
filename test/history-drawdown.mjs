import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits as units } from '../contracts/decimal.mjs';
import { panelState } from '../contracts/panel-state.mjs';
import { builders } from './fixtures/preview-dom.mjs';
import { emptyContinuity } from '../public/joe/history-continuity.js';

// Package CI discovers these Account chart tests through test/desk-session.mjs.
import './account-window.mjs';
import './account-from-high.mjs';
import './account-max-drawdown.mjs';

const { DESK_IDS, GAP_MS, observedInterval, toColumns, transferables, windowDrawdown } = await import('../public/joe/history-model.js');
const start = Date.parse('2026-10-14T16:00:00Z');
const at = minute => start + minute * 60000;
const money = amount => amount === null ? null : { amount: String(amount), currency: 'EUR' };
const desk = equity => ({ money: { equity: money(equity) } });
function point(minute, j, joe = 20, joel = 30) {
  const total = [j, joe, joel].includes(null) ? null : Number(j) + joe + joel;
  return { t: new Date(at(minute)).toISOString(), desks: { j: desk(j), joe: desk(joe), joel: desk(joel) }, totals: { equity: money(total) } };
}
const series = (...values) => values.map((value, i) => point(i, value));
const measure = (cols, ids = ['j'], bounds = [at(0), at(cols.n - 1)], now = bounds[1]) =>
  windowDrawdown(cols, ids, bounds, now);
const read = (rows, ...args) => measure(toColumns(rows), ...args);

test('the largest euro drawdown, its own peak and first recovery stay inside the visible window', () => {
  const cols = toColumns(series(1000, 100, 60, 200, 200, 180, 150, 150, 200, 210, 190, 0));
  const result = measure(cols, ['j'], [at(0) + 0.5, at(11) - 0.5], at(11));
  assert.deepEqual(result, { state: 'drop', dropUnits: units('-50'), peakUnits: units('200'), peakAt: at(4),
    troughAt: at(6), recoveredAt: at(8), recovery: 'recovered', belowAgain: true, lastAt: at(10), reset: false, gaps: false });
  const before = measure(cols, ['j'], [at(1), at(11)], at(7));
  assert.equal(before.recovery, 'below', 'a future recovery is invisible');
  assert.equal(before.lastAt, at(7));
  assert.equal(measure(cols, ['j'], [at(6), at(9)], at(11)).state, 'no-drop');
  assert.equal(read(series(100, 90, 110, 100)).troughAt, at(1), 'equal drops retain the first trough');
});

test('one desk, two desks and All use only the selected exact observations, including after worker transfer', () => {
  const middlePoint = () => point(1, 100, 80, 60);
  const rows = [point(0, 110, 90, 10), middlePoint(), point(2, 102, 98, 15)];
  const cols = toColumns(rows);
  const received = structuredClone(cols, { transfer: transferables(cols) });
  const pair = measure(received, ['j', 'joe']), family = measure(received, DESK_IDS);
  assert.equal(measure(received, ['j']).dropUnits, units('-10'));
  assert.equal(pair.dropUnits, units('-20'));
  assert.equal(pair.recoveredAt, at(2));
  assert.equal(family.dropUnits, units('-25'));
  assert.equal(family.peakAt, at(1));
  assert.equal(family.recovery, 'below');
  for (const change of [
    p => { p.totals.equity = null; },
    p => { p.totals.reasons = { equity: 'retained_values' }; },
    p => { p.desks.joel.money.reasons = { equity: 'retained_values' }; },
  ]) {
    const middle = middlePoint();
    change(middle);
    const adjusted = toColumns([rows[0], middle, rows[2]]);
    assert.equal(measure(adjusted, DESK_IDS).state, 'sparse');
    assert.equal(measure(adjusted, ['j', 'joe']).recoveredAt, at(2));
  }
});

test('an accounting reset excludes older runs, even through nulls and when panned before the reset', () => {
  for (const basis of [{ historyBasis: 'j.paper.v2' }, { accounting: { periodStart: '2026-10-14T16:03:00.000Z', method: 'execution-fifo-net-current-fx' } }]) {
    const rows = series(1000, 100, null, 50, 45, 50);
    for (const row of rows.slice(3)) Object.assign(row.desks.j, basis);
    const cols = toColumns(rows);
    const result = measure(cols, DESK_IDS);
    assert.equal(result.reset, true);
    assert.equal(result.peakAt, at(3));
    assert.equal(result.dropUnits, units('-5'));
    assert.equal(result.recoveredAt, at(5));
    const earlier = measure(cols, ['j'], [at(0), at(1)], at(5));
    assert.equal(earlier.state, 'sparse');
    assert.equal(earlier.reset, true);
    assert.equal(measure(cols, ['joe']).reset, false);
    assert.equal(measure(cols, ['j'], [at(0), at(1)], at(1)).dropUnits, units('-900'));
  }
  const unknown = series(100, 95, null, 10, 9);
  for (const row of unknown) if (row.desks.j.money.equity) row.desks.j.historyBasis = 'j.paper.v2';
  const result = read(unknown);
  assert.equal(result.reset, false, 'unidentified nulls are missing data');
  assert.equal(result.gaps, true);
  assert.equal(result.dropUnits, units('-5'));
  assert.equal(result.recovery, 'unknown');
});

test('missing values split both the running peak and the recovery search', () => {
  const earlier = read(series(200, 160, null, 250, 225));
  assert.equal(earlier.dropUnits, units('-40'));
  assert.equal(earlier.recovery, 'unknown');
  assert.equal(earlier.recoveredAt, null);
  assert.equal(earlier.lastAt, null);
  const later = read(series(200, 190, null, 50, 25, 30));
  assert.equal(later.dropUnits, units('-25'));
  assert.equal(later.recovery, 'below');
  assert.equal(later.gaps, true);
  assert.equal(read(series(100, 80, 101, null, 40)).recoveredAt, at(2));
  assert.equal(read(series(100, 80, null)).recovery, 'unknown');
  assert.equal(read(series(100, 80), ['j'], [at(0), at(1) + GAP_MS + 1]).recovery, 'unknown');
});

test('a long interval requires the exact, sequence-matched continuity claim', () => {
  const rows = [point(0, 300), point(20, 280), point(50, 200), point(51, 260)];
  const sidecar = { ...emptyContinuity(7), intervals: [[rows[1].t, rows[2].t]] };
  const unknown = toColumns(rows, null, 7), proven = toColumns(rows, sidecar, 7);
  const pan = (cols, left = 0, right = 51) => measure(cols, ['j'], [at(left), at(right)], at(51));
  const wrongPair = { ...sidecar, intervals: [[rows[0].t, rows[2].t]] };
  for (const r of [pan(unknown), pan(toColumns(rows, sidecar, 6)), pan(toColumns(rows, wrongPair, 7))]) {
    assert.equal(r.dropUnits, units('-20'));
    assert.equal(r.recovery, 'unknown');
    assert.equal(r.gaps, true);
  }
  const result = pan(proven);
  assert.equal(result.dropUnits, units('-100'));
  assert.equal(result.gaps, false);
  assert.equal(pan(unknown, 0, 21).recovery, 'unknown', 'the right edge is inside a known outage');
  assert.equal(pan(proven, 0, 45).recovery, 'below', 'a proven interval does not use a later value');
  assert.equal(pan(unknown, 30, 51).gaps, true, 'the left edge is inside a known outage');
  assert.equal(pan(proven, 30, 51).state, 'no-drop', 'the high before the left edge stays excluded');
});

test('a panned edge inside an explicit desk outage cannot confirm an ongoing loss', () => {
  const rows = [point(0, 100), point(1, 90), point(2, null), point(3, 110), point(4, 115)];
  delete rows[2].desks.j;
  const cols = toColumns(rows);
  const pan = (left, right, ids = ['j'], now = at(4)) => measure(cols, ids, [left, right], now);
  assert.equal(pan(at(0), at(1)).recovery, 'below');
  const inside = pan(at(0), at(1) + 1);
  assert.deepEqual([inside.gaps, inside.recovery, inside.lastAt], [true, 'unknown', null]);
  assert.equal(pan(at(0), at(1) + 1, ['j'], at(1) + 1).recovery, 'below', 'a future missing row is invisible');
  assert.equal(pan(at(2) + 1, at(4)).gaps, true);
  assert.equal(pan(at(3), at(4)).gaps, false);
  assert.equal(pan(at(0), at(1) + 1, ['joe']).gaps, false);
  assert.equal(pan(at(0), at(1) + 1, DESK_IDS).recovery, 'unknown');
});

test('a window wholly inside a months-long reporting gap stays sparse even with a continuity claim', () => {
  const rows = [point(0, 100), point(180 * 1440, 50)];
  const sidecar = { ...emptyContinuity(7), intervals: [[rows[0].t, rows[1].t]] };
  const pan = seq => windowDrawdown(toColumns(rows, sidecar, seq), ['j'], [at(1), at(100)], at(180 * 1440));
  assert.deepEqual(pan(8), { state: 'sparse', reset: false, gaps: true });
  assert.deepEqual(pan(7), { state: 'sparse', reset: false, gaps: false });
});

test('a recovery weeks later needs exact continuity and cannot cross a missing desk', () => {
  const later = 28 * 1440;
  const rows = [point(0, 100), point(1, 50), point(later, 120), point(later + 1, 110)];
  const proof = { ...emptyContinuity(7), intervals: [[rows[1].t, rows[2].t]] };
  const bounds = [at(0), at(later + 1)];
  const result = (points, seq) => measure(toColumns(points, proof, seq), ['j'], bounds);
  const unknown = { state: 'drop', peakAt: at(0), peakUnits: units('100'), troughAt: at(1), dropUnits: units('-50'),
    recoveredAt: null, recovery: 'unknown', belowAgain: false, lastAt: null, reset: false, gaps: true };
  assert.deepEqual(result(rows, 8), unknown);
  assert.deepEqual(result(rows, 7), { ...unknown, recoveredAt: at(later), recovery: 'recovered', lastAt: bounds[1], gaps: false });
  delete rows[2].desks.j;
  assert.deepEqual(result(rows, 7), unknown);
});

test('a continuity flag cannot make a missing or non-increasing timestamp comparable', () => {
  const rows = series(100, 50);
  const cols = toColumns(rows, { ...emptyContinuity(7), intervals: [[rows[0].t, rows[1].t]] });
  assert.equal(cols.continuous[1], 1);
  assert.deepEqual(windowDrawdown(cols, ['j'], [-Infinity, Infinity], Infinity), read(rows));
  for (const bad of [NaN, Infinity, -Infinity, at(0), at(0) - 1]) {
    cols.t[1] = bad;
    assert.equal(observedInterval(cols, 1), false);
    assert.equal(windowDrawdown(cols, ['j'], [at(0), at(1)], at(1)).state, 'sparse');
  }
});

test('sparse and unselected windows are distinct from flat or rising observations', () => {
  assert.equal(read(series(1, 2), []).state, 'unselected');
  for (const rows of [[], series(1), series(null, null), series(1, null, 2)]) assert.equal(read(rows).state, 'sparse');
  for (const rows of [series(0, 0), series(11, 11), series(-5, 0, 5)]) assert.equal(read(rows).state, 'no-drop');
  const precise = ['10000000000.00000002', '10000000000.00000001'].map((value, i) => {
    const p = point(i, value);
    p.totals.equity = null;
    return p;
  });
  assert.equal(read(precise).dropUnits, -1n);
});

const { HS, drawdownHtml } = await builders('history.js', ['drawdownHtml']);
test('the summary distinguishes sub-minute observations, tiny dips, zero peaks and retained history', t => {
  const desks = HS.desks;
  t.after(() => { HS.desks = desks; });
  HS.desks = ['j'];
  const render = (rows, extra = {}) => drawdownHtml({ state: 'fresh', value: { columns: toColumns(rows) }, ...extra },
    [at(0), at(2)], at(2)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const tiny = render([point(0, '100.00000001'), point(0.5, '100'), point(1, '101')]);
  assert.match(tiny, /&lt; € 0,01 \(&lt; 0,01 %\).*18:00:00.*18:00:30.*Recovered .*18:01:00/);
  for (const peak of [0, -1]) {
    const text = render(series(peak, -2), { state: 'broken', retained: true });
    assert.match(text, /% unavailable.*Still below peak at.*Last good history/);
    assert.doesNotMatch(text, /NaN|Infinity|undefined/);
  }
  assert.match(render(series(100, 80, 90), { state: 'stale' }), /Still below peak at.*Stale history/);
  assert.match(drawdownHtml(null), /Waiting for the board clock/);
});

test('drawdown becomes stale at exactly one minute without changing the last observed drop', () => {
  const value = { receivedAt: new Date(at(1)).toISOString(), columns: toColumns(series(100, 80)) };
  const show = elapsed => {
    const now = at(1) + elapsed;
    const cell = panelState({ value }, value, null, new Date(now).toISOString());
    return drawdownHtml(cell, [at(0), now], now).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  };
  const fresh = show(59999);
  assert.match(fresh, /Still below peak at 14 Oct 18:01/);
  assert.doesNotMatch(fresh, /Stale history/);
  assert.equal(show(60000), fresh + ' Stale history');
});
