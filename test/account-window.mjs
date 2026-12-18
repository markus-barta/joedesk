import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits as units } from '../contracts/decimal.mjs';
import { MIN, SNAP, body, close, iso, point } from './fixtures/account-fixtures.mjs';

const { acceptAccountHistory, emptySeries, rangeChange, windowSummary, withLive } = await import('../public/joe/account-model.js');
const time = i => SNAP + i * MIN;
const snapshots = (...amounts) => acceptAccountHistory(body(amounts.map((amount, i) => point(time(i), amount)), [])).short;
const all = series => windowSummary(series, [-Infinity, Infinity]);
const observed = (i, amount) => ({ t: time(i), u: units(amount) });

test('only observations inside both edges count, even when the change line uses an earlier value', () => {
  const series = snapshots('900', '100', '150', '120', '200', '195', '1');
  const inside = [time(0) + 1, time(6) - 1];
  assert.equal(rangeChange(series, inside).startUnits, units('900'));
  const want = { count: 5, high: observed(4, '200'), low: observed(1, '100'),
    drawdown: { change: units('-30'), pct: -2000n } };
  assert.deepEqual(windowSummary(series, inside), want);
  assert.deepEqual(windowSummary(series, [time(1), time(5)]), want);
  assert.deepEqual(windowSummary(series, [time(3), time(5)]).drawdown, { change: units('-5'), pct: -250n });
});

test('the largest euro decline determines both figures even if a smaller drop had a higher percentage', () => {
  const summary = all(snapshots('100', '50', '300', '280', '244.99', '400', '380'));
  assert.deepEqual(summary.drawdown, { change: units('-55.01'), pct: -1834n });
  assert.deepEqual(summary.high, observed(5, '400'));
  assert.deepEqual(summary.low, observed(1, '50'));
});

test('gaps cannot supply zeroes or peaks, and real observations on either side still count', () => {
  const series = snapshots(null, '80', null, '900', '2', '60', null);
  series.v[3] = Infinity;
  series.v[4] = -Infinity;
  assert.deepEqual(all(series), { count: 2, high: observed(1, '80'), low: observed(5, '60'),
    drawdown: { change: units('-20'), pct: -2500n } });
  const empty = { count: 0, high: null, low: null, drawdown: null };
  assert.deepEqual(windowSummary(series, [time(2), time(4)]), empty);
  assert.deepEqual(all(emptySeries('daily')), empty);
  assert.deepEqual(windowSummary(series, [time(0), time(2)]),
    { count: 1, high: observed(1, '80'), low: observed(1, '80'), drawdown: null });
});

test('rising and flat paths have no drawdown, and a nonpositive peak cannot supply a percentage', () => {
  for (const series of [snapshots('0', '0'), snapshots('-1', '0', null, '1')]) {
    assert.deepEqual(all(series).drawdown, { change: 0n, pct: 0n });
  }
  for (const start of ['0', '-1']) {
    assert.deepEqual(all(snapshots(start, '-3')).drawdown, { change: units('-3') - units(start), pct: null });
  }
});

test('exact units break ties in chart coordinates and keep the first occurrence of equal amounts', () => {
  const a = '123456789012345678901.00000001', b = '123456789012345678901.00000002';
  const series = snapshots(a, b, b, a);
  assert.equal(series.v[0], series.v[1]);
  assert.deepEqual(all(series), { count: 4, high: observed(1, b), low: observed(0, a),
    drawdown: { change: -1n, pct: 0n } });
});

test('a live sample appends to snapshots and replaces the same Vienna day in daily history', () => {
  const day = '2026-10-14', prev = '2026-10-12';
  const { short, daily } = acceptAccountHistory(body([point(SNAP - MIN, '125')], [
    close(prev, prev + 'T20:00:00.000Z', '100'), close(day, iso(SNAP - MIN), '125'),
  ]));
  const live = { t: SNAP, observedAt: iso(SNAP - 1000), amount: '75' };
  const joined = withLive(short, live);
  assert.deepEqual(all(joined).drawdown, { change: units('-50'), pct: -4000n });
  assert.equal(windowSummary(joined, [SNAP - MIN, SNAP - 1]).drawdown, null);
  const updated = all(withLive(daily, live));
  assert.deepEqual(updated.low, { t: SNAP - 1000, u: units('75') });
  assert.equal(updated.high.u, units('100'));
  assert.deepEqual(updated.drawdown, { change: units('-25'), pct: -2500n });
  assert.equal(all(daily).high.u, units('125'));
});
