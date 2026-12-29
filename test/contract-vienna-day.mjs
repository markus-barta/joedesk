import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { acceptSnapshot } from '../contracts/accept.mjs';
import { validateContract } from '../contracts/index.mjs';
import { validInstant } from '../contracts/schema-validator.mjs';
import { missingResultsDays, viennaDay } from '../contracts/vienna-date.mjs';
import samples from '../fixtures/valid.json' with { type: 'json' };

// Keep an independent copy of the original contract's parts calculation.
const dayOptions = {
  timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit',
};
const formatter = new Intl.DateTimeFormat('en-CA', dayOptions);
function referenceDay(instant) {
  if (!validInstant(instant)) throw new TypeError('Explicit UTC instant required');
  const parts = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

test('contract Vienna days match parts across midnight, offset changes and calendar boundaries', () => {
  for (const boundary of [
    '1800-01-01T22:54:39.000Z', '1893-03-31T23:00:00.000Z', // local mean time and standard time
    '1900-02-28T23:00:00.000Z', '1999-12-31T23:00:00.000Z', '2000-02-28T23:00:00.000Z',
    '2000-02-29T23:00:00.000Z', '2100-02-28T23:00:00.000Z',
    '2026-03-28T23:00:00.000Z', '2026-03-29T01:00:00.000Z', '2026-03-29T22:00:00.000Z',
    '2026-10-24T22:00:00.000Z', '2026-10-25T01:00:00.000Z', '2026-10-25T23:00:00.000Z',
  ]) {
    for (const ms of [-1, 0, 1]) {
      const instant = new Date(Date.parse(boundary) + ms).toISOString();
      assert.equal(viennaDay(instant), referenceDay(instant), instant);
    }
  }
});

test('contract Vienna days preserve the year text from parts, including year zero and overflow', () => {
  for (const instant of [
    '0000-01-01T00:00:00.000Z', '0000-02-29T12:00:00.000Z', '0000-12-31T23:59:59.999Z',
    '0001-01-01T00:00:00.000Z', '0009-06-30T12:00:00.000Z', '0099-12-31T22:54:38.999Z',
    '0100-01-01T00:00:00.000Z', '0999-12-31T12:00:00.000Z', '0999-12-31T23:59:59.999Z',
    '9999-12-31T22:59:59.999Z', '9999-12-31T23:00:00.000Z', '9999-12-31T23:59:59.999Z',
  ]) assert.equal(viennaDay(instant), referenceDay(instant), instant);
});

test('contract Vienna days reject malformed instants before formatting', () => {
  for (const value of [
    null, undefined, 0, new Date(0), {}, [], '', '2026-10-25', '2026-10-25T01:30:00Z',
    '2026-10-25T01:30:00.000+00:00', '2026-10-25T01:30:00.000', '2026-10-25T01:30:00.000z',
    '2026-02-29T12:00:00.000Z', '2026-04-31T12:00:00.000Z', '2026-01-01T24:00:00.000Z',
    '2026-01-01T00:00:60.000Z', '+010000-01-01T00:00:00.000Z',
  ]) {
    const error = { name: 'TypeError', message: 'Explicit UTC instant required' };
    assert.throws(() => referenceDay(value), error);
    assert.throws(() => viennaDay(value), error);
  }
});

test('contract Vienna days fall back for different field order, separators and short years', async t => {
  const instant = '2026-03-08T12:00:00.000Z';
  const expected = referenceDay(instant);
  const layouts = {
    // A year-day-month formatter can pass a digit and separator check.
    reordered(key) {
      const [year, month, day] = key.split('-');
      return `${year}-${day}-${month}`;
    },
    // Also vary individual results on an otherwise compatible formatter.
    slashes: key => key === expected ? key.replaceAll('-', '/') : key,
    shortYear: key => key === expected ? key.slice(2) : key,
  };
  const { DateTimeFormat } = Intl;
  for (const [name, render] of Object.entries(layouts)) {
    let used = false;
    const mock = t.mock.method(Intl, 'DateTimeFormat', function (locale, options) {
      // Other Results modules can construct their offset formatter during the import below.
      if (locale !== 'en-CA' || !isDeepStrictEqual(options, dayOptions)) return new DateTimeFormat(locale, options);
      used = true;
      return {
        format: date => render(referenceDay(new Date(date).toISOString())),
        formatToParts: date => formatter.formatToParts(date),
      };
    });
    try {
      const isolated = await import(`../contracts/vienna-date.mjs?${name}`);
      assert.equal(isolated.viennaDay(instant), expected, name);
      assert.ok(used, name);
    } finally {
      mock.mock.restore();
    }
  }
});

const eur = amount => ({ amount: String(amount), currency: 'EUR' });
function results(instants, days) {
  const { receivedAt, ...base } = samples.results;
  return { ...base, days, trades: instants.map((closedAt, i) => ({
    ...base.trades[0], id: `rt-vienna-${i}`, desk: 'j', openedAt: closedAt, closedAt,
    grossEur: eur(2), feesEur: eur(1), netEur: eur(1),
  })) };
}

const before = '2026-10-24T21:59:59.999Z', midnight = '2026-10-24T22:00:00.000Z';
const first = '2026-10-25T00:30:00.000Z', second = '2026-10-25T01:30:00.000Z';
const next = '2026-10-25T23:00:00.000Z', receipt = '2026-10-26T23:00:00.000Z';

test('missing Results days sort and deduplicate shuffled closes, excluding partial, open and future days', () => {
  const instants = [second, receipt, next, before, first, '2026-10-28T12:00:00.000Z', second, midnight];
  const partial = { date: referenceDay(next), coverage: 'partial', partialReasons: ['history_gap'], desks: {} };
  const payload = results(instants, [partial]);
  const expected = [...new Set(instants.map(referenceDay))].sort()
    .filter(day => day < referenceDay(receipt) && day !== partial.date);
  assert.deepEqual(expected, ['2026-10-24', '2026-10-25']);
  assert.deepEqual(missingResultsDays(payload, receipt), expected);
  assert.deepEqual(acceptSnapshot('results', payload, null, receipt), {
    status: 200, reason: null, errors: [], generatedAdvancedAt: receipt,
    value: { ...payload, receivedAt: receipt, missingDays: expected },
  });
});

test('Results ingress and served diagnostics reconcile both repeated hours and the receipt midnight', () => {
  const instants = [second, before, midnight, first, '2026-10-25T22:59:59.999Z'];
  const date = referenceDay(first);
  const count = instants.filter(instant => referenceDay(instant) === date).length;
  const full = n => ({ date, desks: { j: { equityClose: null, trades: n, realisedNet: eur(n), fees: eur(n) } } });
  const prior = { date: referenceDay(before), desks: {} };
  const open = { date: referenceDay(next), desks: {}, coverage: 'partial' };
  function check(days, receivedAt, expected) {
    const payload = results(instants, days);
    assert.deepEqual(validateContract('results', payload, { stage: 'ingress', receivedAt }), expected);
    assert.deepEqual(validateContract('results', { ...payload, receivedAt }), expected);
  }
  check([full(count), { ...prior, coverage: 'partial', partialReasons: ['history_gap'] }, open], next,
    { ok: true, status: 200, reason: null, errors: [] });
  check([full(count - 1), prior, open], receipt, {
    ok: false, status: 422, reason: 'contract_invalid', errors: [
      { path: '$.days[0].desks.j.trades', rule: 'dayTradeCount' },
      { path: '$.days[0].desks.j.realisedNet', rule: 'dayNetSum' },
      { path: '$.days[0].desks.j.fees', rule: 'dayFeeSum' },
      { path: '$.days[1].desks.j', rule: 'dayDeskRequired' },
      { path: '$.days[2].partialReasons', rule: 'partialReasonsRequired' },
    ],
  });
});
