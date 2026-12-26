import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits as units } from '../contracts/decimal.mjs';
import { body, close, iso, MIN, point, SNAP, words } from './fixtures/account-fixtures.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { acceptAccountHistory, dailyAverages, dailySummary, emptySeries, withLive } = await import('../public/joe/account-model.js');
const { windowHtml } = await builders('account.js', ['windowHtml']);
const full = [-Infinity, Infinity];
const october = (...amounts) => acceptAccountHistory(body([], amounts.flatMap((amount, i) => {
  const day = '2026-10-' + (10 + i);
  return amount === null ? [] : [close(day, day + 'T20:00:00.000Z', amount)];
}))).daily;
const line = (s, shown = full, narrow = false) => htmlDocument(windowHtml(s, shown, s, narrow)).querySelector('#acctDaily #acctAverages');

test('a zero balance, a rounded zero average and no daily comparisons stay distinct', () => {
  const s = october('0', '0', '0.00000001', null, '0', '0', '0');
  const up = [-Infinity, s.t[2]], empty = [s.t[2] + 1, s.t[3] - 1], flat = [s.t[3], Infinity];
  assert.deepEqual(dailyAverages(s, up), { upAvg: 0n, downAvg: null, upCount: 1, downCount: 0 });
  assert.deepEqual(dailyAverages(s, flat), { upAvg: null, downAvg: null, upCount: 0, downCount: 0 });
  assert.equal(dailyAverages(s, empty), null);
  assert.equal(dailyAverages(s, [s.t[2], s.t[3]]), null, 'a missing day cannot manufacture a loss');
  for (const narrow of [false, true]) {
    const item = line(s, up, narrow);
    assert.equal(words(item.textContent), 'Average up day <€ 0,01');
    assert.ok(item.querySelector('.acct-fig.gain'));
    assert.equal(item.querySelector('.loss'), null);
    assert.equal(line(s, flat, narrow), null);
    assert.equal(line(s, empty, narrow), null);
  }
});

test('only visible pairs count and each direction has its own divisor, excluding flat days', () => {
  const s = october('900', '100', '150', '120', '120', '200', '1');
  const want = { upAvg: units('65'), downAvg: units('-30'), upCount: 2, downCount: 1 };
  assert.deepEqual(dailyAverages(s, [s.t[1], s.t[5]]), want);
  assert.deepEqual(dailyAverages(s, [s.t[0] + 1, s.t[6] - 1]), want);
  assert.deepEqual(dailyAverages(s, [s.t[2], s.t[3]]), { upAvg: null, downAvg: units('-30'), upCount: 0, downCount: 1 });
  assert.equal(dailyAverages(s, [s.t[2] + 1, s.t[3]]), null);
});

test('round the exact mean directly to cents, with half cents away from zero', () => {
  const s = october('100', '110.01', '120.01', '115', '110');
  assert.deepEqual(dailyAverages(s, full), { upAvg: units('10.01'), downAvg: units('-5.01'), upCount: 2, downCount: 2 });
  const tiny = october('0', '0.005', '0.01', '0.01499999', '0.01', '0.005', '0');
  assert.deepEqual(dailyAverages(tiny, full), { upAvg: 0n, downAvg: 0n, upCount: 3, downCount: 3 });
  assert.equal(words(line(tiny).textContent), 'Average up day <€ 0,01 · Average down day <€ 0,01');
});

test('exact changes survive identical drawing values on large balances', () => {
  const a = '123456789012345678901.00000001', b = '123456789012345678901.12500001';
  const s = october(a, b, a);
  assert.ok(s.v.every(v => v === s.v[0]));
  assert.deepEqual(dailyAverages(s, full), { upAvg: units('0.13'), downAvg: units('-0.13'), upCount: 1, downCount: 1 });
});

test('a missing or unavailable day breaks comparisons on both sides', () => {
  const gap = october('1', '3', null, '100', '96');
  const s = october('1', '3', '500', '100', '96');
  const want = { upAvg: units('2'), downAvg: units('-4'), upCount: 1, downCount: 1 };
  assert.deepEqual(dailyAverages(gap, full), want);
  s.v[2] = NaN;
  assert.deepEqual(dailyAverages(s, full), want);
  s.v[2] = 500;
  s.u[2] = null;
  assert.deepEqual(dailyAverages(s, full), want);
});

test('daily summaries stay exact across years of flat closes, sparse gaps and calendar cache eviction', () => {
  const start = Date.parse('2012-01-01T12:00:00Z');
  const days = Array.from({ length: 4200 }, (_, i) => {
    const at = iso(start + i * 864e5);
    return close(at.slice(0, 10), at, i < 2 ? '0' : i < 2100 ? '0.005' : i < 4199 ? '999' : '998.995');
  });
  days.splice(2100, 1);
  const s = acceptAccountHistory(body([], days)).daily, before = structuredClone(s);
  const want = {
    changes: { best: { t: s.t[2], change: units('0.005'), pct: null },
      worst: { t: s.t.at(-1), change: units('-0.005'), pct: 0n }, up: 1, down: 1, flat: 4195 },
    averages: { upAvg: units('0.01'), downAvg: units('-0.01'), upCount: 1, downCount: 1 },
    cadence: { up: 1, down: 1, flat: 4195, days: 4197, streak: { direction: 'down', count: 1 } },
  };
  assert.deepEqual(dailySummary(s, full), want);
  assert.equal(dailySummary(s, [s.t[2099], s.t[2100]]), null);
  assert.deepEqual(dailySummary(s, full), want);
  assert.deepEqual(s, before);
});

test('invalid close labels and nonfinite values cannot join either adjacent day', () => {
  const s = october('1', '2', '999', '5', '4');
  const want = { upAvg: units('1'), downAvg: units('-1'), upCount: 1, downCount: 1 };
  for (const bad of [null, undefined, 'invalid']) {
    s.day[2] = bad;
    assert.deepEqual(dailyAverages(s, full), want);
  }
  s.day[2] = '2026-10-12';
  s.v[2] = -Infinity;
  assert.deepEqual(dailyAverages(s, full), want);
  assert.equal(dailySummary(s, [NaN, Infinity]), null);
});

test('a live close replaces the same Vienna day after the autumn clock change', () => {
  const s = acceptAccountHistory(body([], [
    close('2026-10-24', '2026-10-23T22:30:00.000Z', '3'),
    close('2026-10-25', '2026-10-24T22:30:00.000Z', '2'),
    close('2026-10-26', '2026-10-25T23:30:00.000Z', '1'),
  ])).daily;
  const t = s.t[2] + MIN;
  const live = withLive(s, { t, observedAt: iso(t), amount: '5' });
  assert.deepEqual(dailyAverages(live, full), { upAvg: units('3'), downAvg: units('-1'), upCount: 1, downCount: 1 });
  assert.deepEqual(dailyAverages(s, full), { upAvg: null, downAvg: units('-1'), upCount: 0, downCount: 2 });
});

test('snapshots supply no daily steps, but a short chart can show averages from its daily closes', () => {
  const { short } = acceptAccountHistory(body([point(SNAP - MIN, '1'), point(SNAP, '2')], []));
  for (const s of [short, emptySeries('daily'), october('1'), october('1', null, '2')])
    assert.equal(dailyAverages(s, full), null);
  const doc = htmlDocument(windowHtml(short, full, october('10', '13', '11')));
  assert.equal(words(doc.querySelector('#acctDaily #acctAverages').textContent), 'Average up day +€ 3,00 · Average down day −€ 2,00');
  assert.equal(doc.querySelector('#acctCadence'), null);
});

test('desktop and phone show available averages after two steps and omit a flat-only line', () => {
  const s = october('100', '110', '114', '111', '106');
  const flat = october('1', '1', '1');
  assert.deepEqual(dailyAverages(flat, full), { upAvg: null, downAvg: null, upCount: 0, downCount: 0 });
  for (const narrow of [false, true]) {
    assert.equal(line(flat, full, narrow), null);
    assert.equal(line(s, [s.t[0], s.t[1]], narrow), null);
    assert.equal(words(line(s, [s.t[0], s.t[2]], narrow).textContent), 'Average up day +€ 7,00');
    assert.equal(words(line(s, [s.t[2], s.t[4]], narrow).textContent), 'Average down day −€ 4,00');
    const both = line(s, full, narrow);
    assert.equal(words(both.textContent), 'Average up day +€ 7,00 · Average down day −€ 4,00');
    assert.equal(words(both.querySelector('.acct-fig.gain').textContent), '+€ 7,00');
    assert.equal(words(both.querySelector('.acct-fig.loss').textContent), '−€ 4,00');
  }
});
