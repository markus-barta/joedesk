import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits as units } from '../contracts/decimal.mjs';
import { builders } from './fixtures/preview-dom.mjs';
import { emptyContinuity } from '../public/joe/history-continuity.js';

const { DESK_IDS, GAP_MS, toColumns, transferables, windowDrawdown } = await import('../public/joe/history-model.js');
const at = minute => Date.parse('2026-10-14T16:00:00Z') + minute * 60000;
const money = amount => amount === null ? null : { amount: String(amount), currency: 'EUR' };
const desk = equity => ({ money: { equity: money(equity) } });
function point(minute, j, joe = 20, joel = 30) {
  const total = [j, joe, joel].includes(null) ? null : Number(j) + joe + joel;
  return { t: new Date(at(minute)).toISOString(), desks: { j: desk(j), joe: desk(joe), joel: desk(joel) }, totals: { equity: money(total) } };
}
const series = (...values) => values.map((value, i) => point(i, value));
const read = (rows, ids = ['j'], bounds = [at(0), at(rows.length - 1)], now = bounds[1]) =>
  windowDrawdown(toColumns(rows), ids, bounds, now);

test('the largest euro drawdown, its own peak and first recovery stay inside the visible window', () => {
  const rows = series(1000, 100, 60, 200, 200, 180, 150, 150, 200, 210, 190, 0);
  const result = read(rows, ['j'], [at(0) + 0.5, at(11) - 0.5], at(11));
  assert.deepEqual(result, { state: 'drop', dropUnits: units('-50'), peakUnits: units('200'), peakAt: at(4),
    troughAt: at(6), recoveredAt: at(8), recovery: 'recovered', belowAgain: true, lastAt: at(10), reset: false, gaps: false });
  const before = read(rows, ['j'], [at(1), at(11)], at(7));
  assert.equal(before.recovery, 'below', 'a future recovery is invisible');
  assert.equal(before.lastAt, at(7));
  assert.equal(read(rows, ['j'], [at(6), at(9)], at(11)).state, 'no-drop');
  assert.equal(read(series(100, 90, 110, 100)).troughAt, at(1), 'equal drops retain the first trough');
});

test('one desk, two desks and All use only the selected exact observations, including after worker transfer', () => {
  const rows = [point(0, 110, 90, 10), point(1, 100, 80, 60), point(2, 102, 98, 15)];
  const cols = toColumns(rows);
  const received = structuredClone(cols, { transfer: transferables(cols) });
  const measure = ids => windowDrawdown(received, ids, [at(0), at(2)], at(2));
  assert.equal(measure(['j']).dropUnits, units('-10'));
  assert.equal(measure(['j', 'joe']).dropUnits, units('-20'));
  assert.equal(measure(['j', 'joe']).recoveredAt, at(2));
  assert.equal(measure(DESK_IDS).dropUnits, units('-25'));
  assert.equal(measure(DESK_IDS).peakAt, at(1));
  assert.equal(measure(DESK_IDS).recovery, 'below');
  for (const change of [
    p => { p.totals.equity = null; },
    p => { p.totals.reasons = { equity: 'retained_values' }; },
    p => { p.desks.joel.money.reasons = { equity: 'retained_values' }; },
  ]) {
    const copy = structuredClone(rows);
    change(copy[1]);
    assert.equal(read(copy, DESK_IDS).state, 'sparse');
    assert.equal(read(copy, ['j', 'joe']).recoveredAt, at(2));
  }
});

test('an accounting reset excludes older runs, even through nulls and when panned before the reset', () => {
  for (const basis of [{ historyBasis: 'j.paper.v2' }, { accounting: { periodStart: '2026-10-14T16:03:00.000Z', method: 'execution-fifo-net-current-fx' } }]) {
    const rows = series(1000, 100, null, 50, 45, 50);
    for (const row of rows.slice(3)) Object.assign(row.desks.j, basis);
    const result = read(rows, DESK_IDS);
    assert.equal(result.reset, true);
    assert.equal(result.peakAt, at(3));
    assert.equal(result.dropUnits, units('-5'));
    assert.equal(result.recoveredAt, at(5));
    const earlier = read(rows, ['j'], [at(0), at(1)], at(5));
    assert.equal(earlier.state, 'sparse');
    assert.equal(earlier.reset, true);
    assert.equal(read(rows, ['joe']).reset, false);
    assert.equal(read(rows, ['j'], [at(0), at(1)], at(1)).dropUnits, units('-900'));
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
  const measure = (seq, evidence) => windowDrawdown(toColumns(rows, evidence, seq), ['j'], [at(0), at(51)], at(51));
  for (const r of [measure(7, null), measure(6, sidecar), measure(7, { ...sidecar, intervals: [[rows[0].t, rows[2].t]] })]) {
    assert.equal(r.dropUnits, units('-20'));
    assert.equal(r.recovery, 'unknown');
    assert.equal(r.gaps, true);
  }
  assert.equal(measure(7, sidecar).dropUnits, units('-100'));
  assert.equal(measure(7, sidecar).gaps, false);
  const pan = (left, right, evidence) => windowDrawdown(toColumns(rows, evidence, 7), ['j'], [at(left), at(right)], at(51));
  assert.equal(pan(0, 21).recovery, 'unknown', 'the right edge is inside a known outage');
  assert.equal(pan(0, 45, sidecar).recovery, 'below', 'a proven interval does not use a later value');
  assert.equal(pan(30, 51).gaps, true, 'the left edge is inside a known outage');
  assert.equal(pan(30, 51, sidecar).state, 'no-drop', 'the high before the left edge stays excluded');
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

test('the summary distinguishes sub-minute observations, tiny dips, zero peaks and retained history', async () => {
  const { HS, drawdownHtml } = await builders('history.js', ['drawdownHtml']);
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
