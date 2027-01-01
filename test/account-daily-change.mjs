import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits as units } from '../contracts/decimal.mjs';
import { body, close, iso, MIN, point, SNAP, words } from './fixtures/account-fixtures.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
// Package discovery for the offline Account companion. Chrome runs separately.
import './account-daily-gaps.mjs';

const { acceptAccountHistory, dailyChanges, emptySeries, withLive } = await import('../public/joe/account-model.js');
const { windowHtml } = await builders('account.js', ['windowHtml']);
const full = [-Infinity, Infinity];
const daily = (...rows) => acceptAccountHistory(body([], rows.map(([day, amount]) => close(day, day + 'T20:00:00.000Z', amount)))).daily;
const october = (...amounts) => daily(...amounts.map((amount, i) => ['2026-10-' + (10 + i), amount]));
const result = (series, i, amount, pct) => ({ t: series.t[i], change: units(amount), pct });
const summary = (series, shown = full) => htmlDocument(windowHtml(series, shown, series)).querySelector('#acctDaily');

test('open edges keep consecutive changes on either side of a long gap without bridging it', () => {
  const s = daily(['2000-02-28', '20'], ['2000-02-29', '10'], ['2026-10-13', '500'], ['2026-10-14', '505']);
  const loss = result(s, 1, '-10', -5000n), gain = result(s, 3, '5', 100n);
  assert.deepEqual(dailyChanges(s, full), { best: gain, worst: loss, up: 1, down: 1, flat: 0 });
  assert.deepEqual(dailyChanges(s, [-Infinity, s.t[3] - 1]), { best: loss, worst: loss, up: 0, down: 1, flat: 0 });
  assert.deepEqual(dailyChanges(s, [s.t[0] + 1, Infinity]), { best: gain, worst: gain, up: 1, down: 0, flat: 0 });
  assert.equal(dailyChanges(s, [s.t[1], s.t[2]]), null);
  assert.equal(summary(s, [s.t[1], s.t[2]]), null);
});

test('only pairs entirely inside the window count, with both edges inclusive', () => {
  const s = october('900', '100', '150', '120', '120', '200', '1');
  const want = { best: result(s, 5, '80', 6667n), worst: result(s, 3, '-30', -2000n), up: 2, down: 1, flat: 1 };
  assert.deepEqual(dailyChanges(s, [s.t[1], s.t[5]]), want);
  assert.deepEqual(dailyChanges(s, [s.t[0] + 1, s.t[6] - 1]), want);
  assert.deepEqual(dailyChanges(s, [s.t[2] + 1, s.t[5] - 1]),
    { best: result(s, 4, '0', 0n), worst: result(s, 4, '0', 0n), up: 0, down: 0, flat: 1 });
  assert.equal(summary(s, [s.t[3], s.t[4] - 1]), null);
});

test('rank both extremes by euros and take each percentage from its own preceding close', () => {
  const s = october('10', '20', '35', '28', '22');
  assert.deepEqual(dailyChanges(s, full),
    { best: result(s, 2, '15', 7500n), worst: result(s, 3, '-7', -2000n), up: 2, down: 2, flat: 0 });
  const loss = october('320', '319.92', '319.90');
  assert.deepEqual(dailyChanges(loss, full),
    { best: result(loss, 2, '-0.02', -1n), worst: result(loss, 1, '-0.08', -3n), up: 0, down: 2, flat: 0 });
  const gain = october('320', '320.08', '320.10');
  assert.deepEqual(dailyChanges(gain, full),
    { best: result(gain, 1, '0.08', 3n), worst: result(gain, 2, '0.02', 1n), up: 2, down: 0, flat: 0 });
});

test('a lone comparison appears once, equal moves on different days keep two dates', () => {
  const s = october('100', '110', '120');
  const first = result(s, 1, '10', 1000n);
  assert.deepEqual(dailyChanges(s, [s.t[0], s.t[1]]), { best: first, worst: first, up: 1, down: 0, flat: 0 });
  assert.equal(summary(s, [s.t[0], s.t[1]]).querySelectorAll('p').length, 1);
  assert.deepEqual(dailyChanges(s, full), { best: first, worst: result(s, 2, '10', 909n), up: 2, down: 0, flat: 0 });
  const flat = october('100', '100', '100');
  assert.deepEqual(dailyChanges(flat, full),
    { best: result(flat, 1, '0', 0n), worst: result(flat, 2, '0', 0n), up: 0, down: 0, flat: 2 });
  const text = words(summary(flat).textContent);
  assert.match(text, /0 up · 0 down · 2 flat/);
  assert.doesNotMatch(text, /[+−]/);
});

test('no change for an empty window, a single day, snapshots, or a gap between days', () => {
  const { short } = acceptAccountHistory(body([point(SNAP - MIN, '10'), point(SNAP, '12')], []));
  for (const series of [emptySeries('daily'), october('10'), short, daily(['2026-09-10', '10'], ['2026-09-12', '12'])]) {
    assert.equal(dailyChanges(series, full), null);
  }
  const s = october('10', '12');
  assert.equal(dailyChanges(s, [s.t[0] + 1, s.t[1] - 1]), null);
  assert.equal(dailyChanges(s, [s.t[1], Infinity]), null);
  assert.equal(summary(s, [-Infinity, s.t[0]]), null);
});

test('cash-only days and unavailable values break comparisons on both sides, then counting resumes', () => {
  const days = ['100', '101', '1', '50', '48'].map((amount, i) => {
    const day = '2026-10-' + (10 + i);
    return close(day, day + 'T20:00:00.000Z', amount);
  });
  const invalid = acceptAccountHistory(body([], days)).daily;
  invalid.v[2] = NaN;
  Object.assign(days[2], { equity: null, equityAt: null, cash: { amount: '1', currency: 'EUR' }, cashAt: days[2].t });
  const cashOnly = acceptAccountHistory(body([], days)).daily;
  const want = { best: result(invalid, 1, '1', 100n), worst: result(invalid, 4, '-2', -400n), up: 1, down: 1, flat: 0 };
  assert.deepEqual(dailyChanges(cashOnly, full), want);
  assert.deepEqual(dailyChanges(invalid, full), want);
  invalid.v[2] = 1;
  invalid.u[2] = null;
  assert.deepEqual(dailyChanges(invalid, full), want);
});

test('nonpositive starting values still supply exact euro changes but no percentage', () => {
  const s = october('0', '-10', '50');
  assert.deepEqual(dailyChanges(s, full),
    { best: result(s, 2, '60', null), worst: result(s, 1, '-10', null), up: 1, down: 1, flat: 0 });
  const text = words(summary(s).textContent);
  assert.match(text, /\+€ 60,00 —/);
  assert.match(text, /−€ 10,00 —/);
});

test('changes below a cent survive equal chart coordinates and display with their signs', () => {
  const a = '123456789012345678901.00000001', b = '123456789012345678901.00000002';
  const s = october(a, b, a);
  assert.equal(s.v[0], s.v[1]);
  assert.deepEqual(dailyChanges(s, full),
    { best: result(s, 1, '0.00000001', 0n), worst: result(s, 2, '-0.00000001', 0n), up: 1, down: 1, flat: 0 });
  const block = summary(s);
  assert.equal(words(block.querySelector('.gain').textContent), '+€ 0,00000001');
  assert.equal(words(block.querySelector('.loss').textContent), '−€ 0,00000001');
  assert.equal(words(block.textContent).match(/<0,01 %/g).length, 2);
});

test('Vienna calendar successors include both clock changes, leap day and New Year', () => {
  for (const [a, b] of [['2024-02-29', '2024-03-01'], ['2026-12-31', '2027-01-01']]) {
    const s = daily([a, '10'], [b, '12']);
    assert.deepEqual(dailyChanges(s, full).best, result(s, 1, '2', 2000n));
  }
  // Half past midnight in Vienna, 23 and 25 hours apart respectively.
  const spring = [close('2026-03-29', '2026-03-28T23:30:00.000Z', '20'), close('2026-03-30', '2026-03-29T22:30:00.000Z', '10')];
  const autumn = [close('2026-10-25', '2026-10-24T22:30:00.000Z', '10'), close('2026-10-26', '2026-10-25T23:30:00.000Z', '20')];
  const s = acceptAccountHistory(body([], [...spring, ...autumn])).daily;
  const text = words(summary(s).textContent);
  assert.match(text, /Best day · 26 Oct 2026/);
  assert.match(text, /Worst day · 30 Mar 2026/);
});

test('the live value replaces today once, respects the headline cutoff and leaves the stored closes intact', () => {
  const s = october('100', '110', '100', '5000');
  const live = { t: s.t[2] + MIN, observedAt: iso(s.t[2] + MIN - 1000), amount: '132' };
  const joined = withLive(s, live);
  assert.deepEqual(dailyChanges(joined, full),
    { best: result(joined, 2, '22', 2000n), worst: result(joined, 1, '10', 1000n), up: 2, down: 0, flat: 0 });
  assert.equal(dailyChanges(joined, [s.t[1], s.t[2]]), null);
  assert.deepEqual(dailyChanges(s, full).best, result(s, 3, '4900', 490000n));
});
