import assert from 'node:assert/strict';
import { test } from 'node:test';
import { continuityClaims, emptyContinuity, validContinuity } from '../public/joe/history-continuity.js';
import './fixtures/preview-dom.mjs'; // Resolve browser module paths for the History model.

const { observedInterval, toColumns } = await import('../public/joe/history-model.js');
const first = '0000-01-01T00:00:00.000Z', last = '9999-12-31T23:59:59.999Z';
const evidence = (intervals, seq = 7) => ({ ...emptyContinuity(seq), intervals });

function checkEvidence(value, valid, label) {
  const expected = valid ? value.intervals.map(([a, b]) => `${a}/${b}`) : [];
  assert.equal(validContinuity(value), valid, label);
  const claims = continuityClaims(value);
  assert.ok(claims instanceof Set);
  assert.deepEqual([...claims], expected, label);
}

// Keep the original Date round trip as an independent oracle for both endpoints.
function checkInstant(t) {
  const canonical = typeof t === 'string' && t.length === 24 &&
    Number.isFinite(Date.parse(t)) && new Date(t).toISOString() === t;
  const label = typeof t === 'string' ? JSON.stringify(t) : typeof t;
  checkEvidence(evidence([[t, last]]), canonical && t < last, `start ${label}`);
  checkEvidence(evidence([[first, t]]), canonical && first < t, `end ${label}`);
}

test('continuity agrees with Date at calendar, century and four-digit year boundaries', () => {
  checkInstant(first);
  checkInstant(last);
  const pad = n => String(n).padStart(2, '0');
  for (const year of ['0000', '0001', '0004', '0099', '0100', '0400', '1582', '1600', '1900', '2000', '2024', '2100', '9999']) {
    for (let month = 0; month <= 13; month++) {
      for (const day of [0, 1, 28, 29, 30, 31, 32]) {
        checkInstant(`${year}-${pad(month)}-${pad(day)}T23:59:59.999Z`);
      }
    }
  }
});

test('continuity requires exact UTC separators, ASCII digits, clock fields and milliseconds', () => {
  const stamp = '2000-02-29T23:59:59.123Z';
  for (let i = 0; i < stamp.length; i++) {
    for (const c of '0123456789/:,tz \n０١') checkInstant(stamp.slice(0, i) + c + stamp.slice(i + 1));
  }
  for (const t of [
    null, undefined, true, Date.parse(stamp), new Date(stamp), Object(stamp), [stamp], { toString: () => stamp },
    '', ' ' + stamp, stamp + ' ', stamp + '\n', '+010000-01-01T00:00:00.000Z', '-000001-01-01T00:00:00.000Z',
    '2000-02-29T24:00:00.000Z', '2000-02-29T00:60:00.000Z', '2000-02-29T23:59:60.000Z',
    '2000-02-29T23:59:59Z', '2000-02-29T23:59:59.12Z', '2000-02-29T23:59:59.1230Z',
    '2000-02-29T23:59:59.123+00:00', '2000-02-29T23:59:59+0000',
  ]) checkInstant(t);
});

test('continuity preserves exact ordered claims, touching boundaries, shape and sequence binding', () => {
  const a = first, b = '0099-12-31T23:59:59.999Z', c = '0100-01-01T00:00:00.000Z', d = last;
  const value = evidence([[a, b], [b, c], [c, d]]);
  checkEvidence(value, true);
  checkEvidence(evidence([[a, b], [c, d]], Number.MAX_SAFE_INTEGER), true);
  for (const seq of [null, 8, '7']) assert.deepEqual(continuityClaims(value, seq), new Set());
  checkEvidence(emptyContinuity(), true);
  checkEvidence(emptyContinuity(7), true);
  for (const seq of [null, 0, -1, 1.5, '7', Number.MAX_SAFE_INTEGER + 1]) checkEvidence(evidence([[a, b]], seq), false);
  const inherited = Object.assign(Object.create({ schema: value.schema }), { intervals: [], historySeq: 7, extra: true });
  for (const bad of [null, [], inherited, { ...value, extra: true }, { ...value, schema: 'unknown' }]) checkEvidence(bad, false);
  for (const intervals of [
    null, {}, [null], [[a]], [[a, b, c]], [[, b]], [[a, ,]], [[a, b], , [c, d]],
    [[b, b]], [[c, b]], [[c, d], [a, b]], [[a, c], [b, d]], [[a, b], [a, b]],
  ]) checkEvidence(evidence(intervals), false);
});

test('continuity rechecks the full 10,000 pairs after mutation and rejects any extra pair', () => {
  const at = i => new Date(Date.UTC(2020, 0, 1) + i * 45 * 60_000).toISOString();
  const intervals = Array.from({ length: 10_000 }, (_, i) => [at(i), at(i + 1)]);
  const value = evidence(intervals);
  checkEvidence(value, true);
  intervals.push([at(10_000), at(10_001)]);
  checkEvidence(value, false);
  intervals.pop();
  intervals.at(-1)[1] = '2021-02-29T00:00:00.000Z';
  checkEvidence(value, false);
  intervals.at(-1)[1] = '2021-03-01T00:00:00.000Z';
  checkEvidence(value, true);
  intervals.at(-1)[0] = '2021-02-29T00:00:00.000Z';
  checkEvidence(value, false);
});

test('a late invalid endpoint removes even an earlier claim that bridged a History gap', () => {
  const a = '2024-01-01T00:00:00.000Z', b = '2024-02-01T00:00:00.000Z';
  const rows = [a, b].map(t => ({ t, desks: {}, totals: {} }));
  const value = evidence([[a, b], [b, '2024-02-29T00:00:00.000Z']]);
  const bridged = (sidecar, seq = 7) => observedInterval(toColumns(rows, sidecar, seq), 1);
  assert.equal(bridged(null), false);
  assert.equal(bridged(value, 8), false);
  assert.equal(bridged(value), true);
  value.intervals[1][1] = '2024-02-30T00:00:00.000Z';
  checkEvidence(value, false);
  assert.equal(bridged(value), false);
});
