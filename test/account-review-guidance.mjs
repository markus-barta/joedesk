import assert from 'node:assert/strict';
import { test } from 'node:test';
import './fixtures/preview-dom.mjs';
import { boardSettingsDiagnostics, validateBoardSettings } from '../public/joe/board-settings-validation.js';

const { reviewAccountStart } = await import('../public/joe/settings-model.js');
const saved = Object.freeze({ accountStart: Object.freeze({ amountEur: 25, date: '2025-01-01' }), reason: null });
const validDate = '2026-10-12';
const zero = 'Zero does not clear the starting balance. Enter a positive EUR amount or check “Leave account start unset”, then choose “Review changes”.';
const large = 'This amount is too large to keep the cents exact. Enter a smaller positive EUR amount.';
const incomplete = 'Enter a complete calendar date.';
const yearRange = 'Enter a calendar date with a year from 0001 to 9999.';
const invalidDate = 'Enter a real calendar date as YYYY-MM-DD.';

function checkBoard(accountStart, expected) {
  const value = Object.freeze({ accountStart: Object.freeze(accountStart) });
  assert.deepEqual(boardSettingsDiagnostics(value), expected);
  assert.equal(validateBoardSettings(value), expected[0]?.reason ?? null);
}

function checkRefusal(amount, date, errors, diagnostics) {
  const draft = Object.freeze({ amount, date, clear: false });
  assert.deepEqual(reviewAccountStart(draft, saved), { error: diagnostics[0].reason, errors, diagnostics });
}

test('zero directs readers to a reviewed clear and preserves signed zero in the amount diagnostic', () => {
  for (const [amount, amountEur] of [
    ['0', 0], ['0,00', 0], ['000.0', 0], [' 0.00 ', 0], ['-0', -0], ['-0.00', -0], ['-00,0', -0],
  ]) {
    const issues = [{ path: 'accountStart.amountEur', reason: zero, value: amountEur }];
    checkBoard({ amountEur, date: validDate }, issues);
    checkRefusal(amount, validDate, { amount: zero }, issues);
  }
  const negative = 'Enter a positive EUR amount greater than zero.';
  const issues = [{ path: 'accountStart.amountEur', reason: negative, value: -2 }];
  checkBoard({ amountEur: -2, date: validDate }, issues);
  checkRefusal('-2', validDate, { amount: negative }, issues);
  checkBoard({ amountEur: '0', date: validDate }, [
    { path: 'accountStart.amountEur', reason: 'Enter a positive EUR amount as a number.' },
  ]);
});

test('empty dates and unsupported years have separate guidance without exposing the input', () => {
  for (const [date, reason] of [
    ['', incomplete], ['0000-01-01', yearRange], ['00000-01-01', yearRange],
    ['10000-01-01', yearRange], ['010000-12-31', yearRange], ['123456-03-01', yearRange],
    ['00001-01-01', invalidDate], ['02026-10-12', invalidDate], ['09999-12-31', invalidDate],
    ['2026-1-02', invalidDate], ['10000-01', invalidDate], ['private-test-value', invalidDate], [null, invalidDate],
  ]) {
    const issues = [{ path: 'accountStart.date', reason }];
    checkBoard({ amountEur: 100, date }, issues);
    checkRefusal('100.00', date, { date: reason }, issues);
  }
  checkBoard({ amountEur: 100 }, [{ path: 'accountStart.date', reason: invalidDate }]);
  for (const date of ['1900-02-29', '2025-02-29', '2024-02-30', '2026-04-31']) {
    const issues = [{ path: 'accountStart.date', reason: invalidDate, value: date }];
    checkBoard({ amountEur: 100, date }, issues);
    checkRefusal('100.00', date, { date: invalidDate }, issues);
  }
});

test('unsafe cents and simultaneous errors keep the amount first and each reason on its own field', () => {
  for (const [amount, amountEur, date, reason, dateReason] of [
    ['0', 0, '', zero, incomplete], ['-0,00', -0, '10000-01-01', zero, yearRange],
    ['100000000000000.00', 1e14, validDate, large], ['1000000000000000000000', 1e21, '', large, incomplete],
  ]) {
    const issues = [{ path: 'accountStart.amountEur', reason, value: amountEur }];
    const errors = { amount: reason };
    if (dateReason) {
      issues.push({ path: 'accountStart.date', reason: dateReason });
      errors.date = dateReason;
    }
    checkBoard({ amountEur, date }, issues);
    checkRefusal(amount, date, errors, issues);
  }
});

test('syntax and decimal loss remain separate client review errors', () => {
  const syntax = 'Enter a positive EUR amount with at most two decimal places. Use a decimal point or comma, without grouping.';
  for (const amount of ['', '0.000', '1,234.56', 'private-test-value']) {
    checkRefusal(amount, validDate, { amount: syntax }, [{ path: 'accountStart.amountEur', reason: syntax }]);
  }
  const lossy = 'Enter a smaller EUR amount so the exact cents can be saved.';
  const amount = '70368744177664.01';
  checkBoard({ amountEur: Number(amount), date: validDate }, []);
  checkRefusal(amount, validDate, { amount: lossy }, [{ path: 'accountStart.amountEur', reason: lossy }]);
  const exact = reviewAccountStart({ amount: '70368744177664,02', date: validDate }, saved);
  assert.deepEqual(exact.value, { accountStart: { amountEur: 70368744177664.02, date: validDate } });
});

test('end years, leap dates and both decimal separators keep their exact reviewed values', () => {
  for (const date of ['0001-01-01', '2000-02-29', '2024-02-29', '9999-12-31']) {
    const accountStart = { amountEur: 12.34, date };
    checkBoard(accountStart, []);
    for (const amount of ['12,34', '12.34']) {
      const review = reviewAccountStart({ amount, date, clear: false }, saved);
      assert.deepEqual(review.value, { accountStart });
      assert.deepEqual(review.changedFields, ['accountStart.amountEur', 'accountStart.date']);
    }
  }
});

test('a corrected draft keeps its amount and date until the reader explicitly selects unset', () => {
  const draft = { amount: '0,00', date: '', clear: false };
  assert.equal(reviewAccountStart(draft, saved).value, undefined);
  draft.amount = '100,00';
  draft.date = validDate;
  const corrected = reviewAccountStart(draft, saved);
  assert.deepEqual(corrected.value, { accountStart: { amountEur: 100, date: validDate } });
  assert.match(reviewAccountStart(draft, { ...corrected.value, reason: null }).error, /matches the saved/);
  checkBoard(null, []);
  const clear = reviewAccountStart({ ...draft, clear: true }, saved);
  assert.deepEqual(clear.value, { accountStart: null });
  assert.deepEqual(clear.changedFields, ['accountStart']);
  assert.equal(clear.base, corrected.base);
});
