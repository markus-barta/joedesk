import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { isImmutableJson, openAccountStore } from '../server/account-store.mjs';
import { ACCOUNT_HISTORY_CAP, ACCOUNT_HISTORY_FORMAT, ACCOUNT_HISTORY_POINTS, appendAccountHistory,
  emptyAccountHistory, validateAccountHistory, ACCOUNT_CLOSES_CAP, ACCOUNT_CLOSES_FORMAT, ACCOUNT_CLOSES_DAYS,
  appendAccountClose, emptyAccountCloses, validateAccountCloses } from '../server/account-history.mjs';

const at = seconds => new Date(Date.UTC(2026, 9, 14, 17, 42, 22) + seconds * 1000).toISOString();
const account = observedAt => ({ observedAt, equity: { amount: '123.45', currency: 'EUR' },
  cash: { amount: '8.01', currency: 'EUR' } });
const states = { paperAccount: { state: 'fresh' }, paperCash: { state: 'fresh' } };
const short = { format: ACCOUNT_HISTORY_FORMAT, cap: ACCOUNT_HISTORY_CAP, empty: emptyAccountHistory,
  validate: validateAccountHistory, clock: () => at(90) };
const daily = { format: ACCOUNT_CLOSES_FORMAT, cap: ACCOUNT_CLOSES_CAP, empty: emptyAccountCloses,
  validate: validateAccountCloses, clock: short.clock };
const read = file => readFileSync(file, 'utf8');
const encode = value => JSON.stringify({ format: short.format, value });

function storeFile(t, bytes) {
  const dir = mkdtempSync(join(tmpdir(), 'joed-account-reopen-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'state.json');
  if (bytes !== undefined) writeFileSync(file, bytes);
  return file;
}

function series(...seconds) {
  const end = at(seconds.at(-1) ?? 0);
  return { ...emptyAccountHistory(), generatedAt: end, receivedAt: end,
    points: seconds.map(s => ({ t: at(s), account: account(at(s)) })) };
}

function append(store, seconds) {
  const now = at(seconds);
  store.append(previous => appendAccountHistory(previous, { generatedAt: now, brokerAccount: account(now) }, states, now));
}

// TestContext restores this spy even on failure. Only individual row encodings
// count here, never the outer envelope serialized by the atomic writer.
function rowEncodings(t) {
  const { mock } = t.mock.method(JSON, 'stringify');
  return (...expected) => {
    const rows = mock.calls.map(call => call.arguments[0]).filter(value => value?.t);
    mock.resetCalls();
    assert.equal(rows.length, expected.length);
    expected.forEach((row, i) => assert.equal(rows[i], row));
  };
}

for (const times of [[], [0], [0, 5, 10]]) {
  test(`short series of length ${times.length} validates on open and reuses its rows on both appends`, t => {
    const original = series(...times);
    if (times.length > 1) {
      original.points[1].account.cash = null;
      original.points[1].account.reasons = { cash: 'source_unavailable' };
    }
    function expectedBytes(...added) {
      const next = series(...added);
      return encode({ ...next, points: [...original.points, ...next.points] });
    }
    const bytes = encode(original), file = storeFile(t, bytes), expectRows = rowEncodings(t);
    const ownership = [], owned = times.map(() => true);
    const store = openAccountStore({ ...short, file, validate(value) {
      ownership.push(value.points.map(isImmutableJson));
      return validateAccountHistory(value);
    } });
    const opened = store.view();
    assert.deepEqual(opened, { ...original, reason: null });
    expectRows(...opened.points);
    assert.deepEqual(ownership, [owned]);
    assert.equal(read(file), bytes);
    for (const point of opened.points) {
      assert.ok(isImmutableJson(point) && isImmutableJson(point.account.equity));
      assert.throws(() => { point.account.equity.amount = '0'; }, TypeError);
    }
    append(store, 30);
    const first = store.view().points.at(-1);
    expectRows(first, first);
    assert.equal(read(file), expectedBytes(30));
    append(store, 60);
    const final = store.view(), second = final.points.at(-1);
    // The first new point was mutable during both of its initial checks.
    expectRows(first, second, second);
    assert.deepEqual(ownership, [owned, [...owned, false], [...owned, true, false]]);
    assert.equal(final.reason, null);
    opened.points.forEach((row, i) => assert.equal(final.points[i], row));
    assert.equal(final.points.at(-2), first);
    assert.equal(read(file), expectedBytes(30, 60));
  });
}

test('independent readers validate their own rows again on a file revision change', t => {
  const file = storeFile(t, encode(series(0))), expectRows = rowEncodings(t);
  const a = openAccountStore({ ...short, file }), b = openAccountStore({ ...short, file });
  const left = a.view().points[0], right = b.view().points[0];
  assert.notEqual(left, right);
  assert.notEqual(left.account.equity, right.account.equity);
  expectRows(left, right);
  append(a, 30);
  const written = a.view().points[1];
  expectRows(written, written);
  append(b, 60);
  const [reloaded, added, last] = b.view().points;
  expectRows(reloaded, added, last, last);
  assert.notEqual(reloaded, right);
  assert.notEqual(reloaded, left);
  assert.notEqual(added, written);
  assert.equal(read(file), encode(series(0, 30, 60)));
  assert.deepEqual(a.view(), { ...series(0, 30), reason: null });
});

test('the initial validator still supplies the stored value', t => {
  const file = storeFile(t, encode(series(0, 10)));
  let result;
  const store = openAccountStore({ ...short, file, validate(value) {
    validateAccountHistory(value);
    result = { ...value, points: value.points.slice(1) };
    return result;
  } });
  assert.equal(store.view().points, result.points);
  assert.ok(isImmutableJson(result));
  assert.deepEqual(store.view(), { ...series(10), reason: null });
});

test('a fresh store rechecks caller input even when only the point itself is frozen', t => {
  const file = storeFile(t), store = openAccountStore({ ...short, file });
  assert.equal(store.view().reason, 'feed_not_received');
  const input = series(0), point = Object.freeze(input.points[0]);
  validateAccountHistory(input);
  assert.equal(isImmutableJson(point), false);
  point.account.cash.amount = '01';
  store.append(() => input);
  assert.equal(store.view().reason, 'history_write_failed');
  assert.deepEqual(readdirSync(dirname(file)), []);
  assert.equal(isImmutableJson(point), false);
  append(store, 30);
  assert.equal(read(file), encode(series(30)));
});

test('oversized arrays, bad later fields, dates and ordering still fail validation on open', t => {
  for (const damage of [
    v => { v.points = Array(ACCOUNT_HISTORY_POINTS + 1).fill({}); },
    v => { v.points[1].account.equity.currency = 'USD'; },
    v => { v.points[1].extra = true; },
    v => { v.points[1].account.observedAt = at(11); },
    v => { v.points[1].t = '2026-02-30T12:00:00.000Z'; },
    v => { v.schema = 'inspr.joe.account-series.v2'; },
    v => { v.receivedAt = at(9); },
    v => { v.points.reverse(); },
    v => { v.points[1] = v.points[0]; },
  ]) {
    const value = series(0, 10);
    damage(value);
    const bytes = encode(value), file = storeFile(t, bytes);
    let firstOwned;
    const store = openAccountStore({ ...short, file, validate(parsed) {
      firstOwned = isImmutableJson(parsed.points[0]);
      return validateAccountHistory(parsed);
    } });
    assert.notEqual(firstOwned, undefined);
    if (value.points.length > ACCOUNT_HISTORY_POINTS || value.schema !== emptyAccountHistory().schema)
      assert.equal(firstOwned, false);
    assert.deepEqual(store.view(), { ...emptyAccountHistory(), reason: 'contract_invalid' });
    assert.equal(read(file), bytes);
    assert.deepEqual(readdirSync(dirname(file)), ['state.json']);
  }
});

test('a deeply damaged late field is rejected, preserved byte for byte and journaled on recovery', t => {
  const value = series(0, 10);
  value.points[1].account.cash.amount = 'damaged';
  const bytes = encode(value).replace('"damaged"', '{"x":'.repeat(20000) + '0' + '}'.repeat(20000));
  const file = storeFile(t, bytes);
  let firstOwned;
  const store = openAccountStore({ ...short, file, validate(parsed) {
    firstOwned = isImmutableJson(parsed.points[0]);
    return validateAccountHistory(parsed);
  } });
  assert.equal(firstOwned, false);
  assert.deepEqual(store.view(), { ...emptyAccountHistory(), reason: 'contract_invalid' });
  assert.equal(read(file), bytes);
  append(store, 30);
  const discontinuity = { at: short.clock(), reason: 'contract_invalid', preservedAs: 'state.json.damaged-' + short.clock() };
  assert.equal(read(join(dirname(file), discontinuity.preservedAs)), bytes);
  assert.equal(read(file + '.discontinuity.json'), JSON.stringify(discontinuity));
  assert.equal(read(file), JSON.stringify({ format: short.format, value: series(30), discontinuity }));
  assert.deepEqual(openAccountStore({ ...short, file }).view(), { ...series(30), reason: 'contract_invalid', discontinuity });
});

test('future formats and unknown envelope metadata remain read-only', t => {
  for (const [header, reason, expected] of [
    [{ format: 'joedesk.account-history.v2' }, 'store_version_unsupported', emptyAccountHistory()],
    [{ extra: true }, 'contract_invalid', series(0)],
  ]) {
    const bytes = JSON.stringify({ format: short.format, value: series(0), ...header });
    const file = storeFile(t, bytes), store = openAccountStore({ ...short, file });
    append(store, 30);
    assert.deepEqual(store.view(), { ...expected, reason });
    assert.equal(read(file), bytes);
    assert.deepEqual(readdirSync(dirname(file)), ['state.json']);
  }
});

function closes(count) {
  return { ...emptyAccountCloses(), days: Array.from({ length: count }, (_, i) => {
    const t = at((i - count) * 86400), { equity, cash } = account(t);
    return { day: t.slice(0, 10), t, equity, cash, equityAt: t, cashAt: t };
  }) };
}

test('daily closes keep their original first-append validation and encoding', t => {
  const value = closes(1), now = at(30);
  const expected = appendAccountClose(value, now, account(now));
  const file = storeFile(t, JSON.stringify({ format: daily.format, value })), expectRows = rowEncodings(t);
  const store = openAccountStore({ ...daily, file });
  const old = store.view().days[0];
  expectRows(old);
  store.append(previous => appendAccountClose(previous, now, account(now)));
  const [same, added] = store.view().days;
  assert.equal(same, old);
  expectRows(old, added, added);
  assert.equal(read(file), JSON.stringify({ format: daily.format, value: expected }));
});

test('a full daily store still refuses a new day without writing', t => {
  const bytes = JSON.stringify({ format: daily.format, value: closes(ACCOUNT_CLOSES_DAYS) });
  const file = storeFile(t, bytes), store = openAccountStore({ ...daily, file });
  const before = store.view();
  assert.equal(before.reason, null);
  store.append(previous => appendAccountClose(previous, at(30), account(at(30))));
  assert.equal(store.view().reason, 'history_write_failed');
  assert.equal(store.view().days, before.days);
  assert.equal(read(file), bytes);
  assert.deepEqual(readdirSync(dirname(file)), ['state.json']);
});
