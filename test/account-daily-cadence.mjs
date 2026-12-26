import assert from 'node:assert/strict';
import { test } from 'node:test';
import { body, close, iso, MIN, point, SNAP } from './fixtures/account-fixtures.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { acceptAccountHistory, dailyCadence, emptySeries, withLive } = await import('../public/joe/account-model.js');
const { windowHtml } = await builders('account.js', ['windowHtml']);
const full = [-Infinity, Infinity];
const october = (...amounts) => acceptAccountHistory(body([], amounts.flatMap((amount, i) => {
  const day = '2026-10-' + (10 + i);
  return amount === null ? [] : [close(day, day + 'T20:00:00.000Z', amount)];
}))).daily;

test('only visible pairs count and the current run ends at the right edge, even after a longer run', () => {
  const s = october('1', '2', '3', '4', '5', '5', '4', '3', '4');
  const want = { up: 3, down: 2, flat: 1, days: 6, streak: { direction: 'down', count: 2 } };
  assert.deepEqual(dailyCadence(s, [s.t[1], s.t[7]]), want);
  assert.deepEqual(dailyCadence(s, [s.t[0] + 1, s.t[8] - 1]), want);
  assert.deepEqual(dailyCadence(s, [s.t[2], s.t[4]]),
    { up: 2, down: 0, flat: 0, days: 2, streak: { direction: 'up', count: 2 } });
  assert.deepEqual(dailyCadence(s, full).streak, { direction: 'up', count: 1 });
});

test('sub-cent moves and flat runs use exact units even when all drawing values match', () => {
  const a = '123456789012345678901.00000001', b = '123456789012345678901.00000002';
  const s = october(a, b, a, a, a);
  assert.ok(s.v.every(v => v === s.v[0]));
  assert.deepEqual(dailyCadence(s, full),
    { up: 1, down: 1, flat: 2, days: 4, streak: { direction: 'flat', count: 2 } });
});

test('a calendar gap or unavailable close breaks a streak without losing earlier comparisons', () => {
  const gap = october('1', '2', '3', null, '5', '6');
  const invalid = october('1', '2', '3', '4', '5', '6');
  const want = { up: 3, down: 0, flat: 0, days: 3, streak: { direction: 'up', count: 1 } };
  assert.deepEqual(dailyCadence(gap, full), want);
  assert.deepEqual(dailyCadence(gap, [gap.t[0], gap.t[3]]).streak, { direction: 'up', count: 2 });
  invalid.v[3] = NaN;
  assert.deepEqual(dailyCadence(invalid, full), want);
  invalid.v[3] = 4;
  invalid.u[3] = null;
  assert.deepEqual(dailyCadence(invalid, full), want);
});

test('a missing exact amount splits two rising pairs and neither window edge can supply a hidden pair', () => {
  const s = october('1', '2', '3', '4', '5');
  delete s.u[2];
  const want = { up: 2, down: 0, flat: 0, days: 2, streak: { direction: 'up', count: 1 } };
  assert.deepEqual(dailyCadence(s, full), want);
  for (const shown of [[], [s.t[0]], [NaN, Infinity], [s.t[4], s.t[0]], [s.t[0] + 1, s.t[4]], [s.t[0], s.t[4] - 1]]) {
    assert.equal(dailyCadence(s, shown), null);
  }
  assert.deepEqual(dailyCadence(s, [s.t[0], s.t[4]]), want);
});

test('a 25-hour Vienna day continues the run and replacing today can change its direction', () => {
  const s = acceptAccountHistory(body([], [
    close('2026-10-24', '2026-10-23T22:30:00.000Z', '3'),
    close('2026-10-25', '2026-10-24T22:30:00.000Z', '2'),
    close('2026-10-26', '2026-10-25T23:30:00.000Z', '1'),
  ])).daily;
  const t = s.t[2] + MIN;
  const live = withLive(s, { t, observedAt: iso(t), amount: '3' });
  assert.deepEqual(dailyCadence(live, full),
    { up: 1, down: 1, flat: 0, days: 2, streak: { direction: 'up', count: 1 } });
  assert.deepEqual(dailyCadence(s, full).streak, { direction: 'down', count: 2 });
});

test('snapshots and windows with fewer than two valid changes have no cadence', () => {
  const { short } = acceptAccountHistory(body([point(SNAP - 2 * MIN, '1'), point(SNAP - MIN, '2'), point(SNAP, '3')], []));
  for (const series of [short, emptySeries('daily'), october('1'), october('1', '2'), october('1', null, '2', '3')])
    assert.equal(dailyCadence(series, full), null);
  const daily = october('1', '2', '3');
  const doc = htmlDocument(windowHtml(short, full, daily));
  assert.ok(doc.querySelector('#acctDaily'));
  assert.equal(doc.querySelector('#acctCadence'), null);
});

test('desktop and phone show the cadence with daily moves and omit single-day streaks', () => {
  const s = october('1', '2', '3', '2', '1', '1', '1');
  for (const narrow of [false, true]) {
    const text = i => htmlDocument(windowHtml(s, [s.t[0], s.t[i]], s, narrow)).querySelector('#acctDaily #acctCadence')?.textContent;
    assert.equal(text(2), 'Up 2 of 2 days · 2 up in a row');
    assert.equal(text(3), 'Up 2 of 3 days');
    assert.equal(text(4), 'Up 2 of 4 days · 2 down in a row');
    assert.equal(text(6), 'Up 2 of 6 days · 2 flat in a row');
    assert.equal(text(1), undefined);
    assert.equal(text(0), undefined);
  }
});
