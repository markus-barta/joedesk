import './server-history-hardening.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { readFileSync, writeFileSync, statSync, readdirSync, renameSync } from 'node:fs';
import { basename, join } from 'node:path';
import { boardStoreFactory } from './board-http-fixture.mjs';
import samples from '../fixtures/valid.json' with { type: 'json' };
import { createReadModel } from '../server/read-model.mjs';
import { immutableJson } from '../server/account-store.mjs';
import { atomicWrite, readJson } from '../server/storage.mjs';
import { CONTRACTS, validateContract } from '../contracts/index.mjs';
import { panelStates } from '../contracts/panel-state.mjs';
import { acceptSnapshot, MAX_CLOCK_AHEAD_MS } from '../contracts/accept.mjs';
import './fixtures/preview-dom.mjs';
import { historyPoint, compactPoints, compactHistory, boundHistory, historyEnvelope, historyRead, measureHistory,
  HISTORY_CAP, HISTORY_WARNING } from '../server/history.mjs';
import { emptyContinuity, validContinuity } from '../public/joe/history-continuity.js';
import { openHistoryContinuity } from '../server/history-continuity.mjs';
import { accountObservation, validAccountObservation, appendAccountHistory, emptyAccountHistory, compactAccountPoints,
  validateAccountHistory, ACCOUNT_HISTORY_FORMAT, ACCOUNT_HISTORY_CAP, appendAccountClose, emptyAccountCloses,
  validateAccountCloses, accountClosesEnvelope, ACCOUNT_CLOSES_CAP, ACCOUNT_CLOSES_DAYS } from '../server/account-history.mjs';
import { GAP_MS, viennaDay } from '../time.mjs';

const { basisKey, toColumns, observedInterval, continuitySeries, coverageUnknownAt } = await import('../public/joe/history-model.js');

const T0 = '2026-10-24T21:59:59.000Z';
const startMs = Date.parse(T0);
const eur = amount => ({ amount, currency: 'EUR' });
const at = seconds => new Date(startMs + seconds * 1000).toISOString();
function snapshot(seq = 101, t = T0) {
  const value = structuredClone(samples.data); delete value.receivedAt;
  value.seq = seq; value.generatedAt = value.safety.gateway.checkedAt = t;
  value.brokerAccount.observedAt = t; value.brokerAccount.cash = eur('100.00000001');
  return value;
}
function deskPoint(value = snapshot(), previous = {}) {
  const received = { ...value, receivedAt: value.generatedAt };
  return historyPoint(received, panelStates({ data: { value: received } }, received.receivedAt, previous));
}
function point(value = snapshot(), previous = {}) {
  const received = { ...value, receivedAt: value.generatedAt };
  return appendAccountHistory(emptyAccountHistory(), received,
    panelStates({ data: { value: received } }, received.receivedAt, previous), received.receivedAt).points[0];
}
// Keep fault cases on separate inodes with a single suite cleanup.
const emptyStore = boardStoreFactory('joed-150-account-');
function setup(options = {}) {
  const dataDir = emptyStore();
  const model = createReadModel({ clock: () => T0, ...options, dataDir });
  return { dataDir, model };
}
const accountAt = (t, equity = eur('1'), cash = eur('0')) => ({ observedAt: t, equity, cash,
  ...(equity === null || cash === null ? { reasons: { ...(equity === null ? { equity: 'source_unavailable' } : {}),
    ...(cash === null ? { cash: 'source_unavailable' } : {}) } } : {}) });

test('account series preserves exact EUR lexemes, including zero/negative cash and large amounts', () => {
  for (const amount of ['0', '-0.00000001', '9007199254740993.12345678']) {
    const value = snapshot(); value.brokerAccount.equity = value.brokerAccount.cash = eur(amount);
    const { account } = point(value);
    assert.deepEqual(account, { observedAt: T0, equity: eur(amount), cash: eur(amount) });
    assert.equal(validAccountObservation(account), true);
  }
});

test('account gaps keep independent reasons, never retained values or desk sums', () => {
  const value = snapshot();
  value.brokerAccount.equity = null; value.brokerAccount.reason = 'source_unavailable';
  const p = point(value, { paperAccount: { value: eur('999'), valueReceivedAt: at(-20) } });
  assert.equal(p.account.equity, null); assert.deepEqual(p.account.cash, eur('100.00000001'));
  assert.deepEqual(p.account.reasons, { equity: 'source_unavailable' });
  value.brokerAccount.equity = eur('999'); value.brokerAccount.reason = 'retained_values';
  value.brokerAccount.cash = null; value.brokerAccount.reasons = { cash: 'upstream_lost' };
  const { account } = point(value);
  assert.deepEqual(account.reasons, { equity: 'retained_values', cash: 'upstream_lost' });
  assert.equal(account.equity, null);
  delete value.brokerAccount;
  assert.deepEqual(point(value).account, { observedAt: null, equity: null, cash: null,
    reasons: { equity: 'source_unavailable', cash: 'source_unavailable' } });
});

test('older feed without cash is not recorded as zero; a stale/session-blocked selector cannot record money', () => {
  const value = snapshot(); delete value.brokerAccount.cash;
  const { account } = point(value);
  assert.equal(account.cash, null);
  assert.equal(account.reasons.cash, 'source_unavailable');
  const received = { ...snapshot(), receivedAt: T0 };
  const states = panelStates({ data: { value: received } }, at(60));
  assert.deepEqual(accountObservation(received, states).reasons, { equity: 'snapshot_stale', cash: 'snapshot_stale' });
  received.safety.gateway = { apiSessionReady: false, checkedAt: T0, reason: 'gateway_down' };
  assert.deepEqual(point(received).account.reasons, { equity: 'gateway_down', cash: 'gateway_down' });
});

test('future account timestamps are unavailable rather than poisoning daily close ordering', () => {
  const value = snapshot(); value.brokerAccount.observedAt = at(1);
  assert.deepEqual(point(value).account.reasons, { equity: 'clock_ahead', cash: 'clock_ahead' });
});

test('account recording accepts a producer 4.9 seconds ahead without a write alarm', () => {
  const { model } = setup();
  const value = snapshot(101, at(4.9));
  assert.equal(acceptSnapshot('data', value, null, T0).status, 200);
  assert.equal(model.accept(value).status, 200);
  const history = model.accountHistory();
  assert.equal(history.reason, null);
  assert.deepEqual(history.points.map(p => p.t), [value.generatedAt]);
  assert.equal(history.dailyCloses.reason, null);
  assert.equal(history.dailyCloses.days[0].t, value.brokerAccount.observedAt);
  assert.equal(history.dailyCloses.days[0].day, viennaDay(value.brokerAccount.observedAt));
});

test('account validation and ingress share the inclusive clock-skew boundary', () => {
  const { model } = setup();
  const history = { ...emptyAccountHistory(), generatedAt: T0, receivedAt: T0,
    points: [{ t: at(4.9), account: accountAt(at(4.9)) }] };
  assert.equal(validateAccountHistory(history), history);
  history.points[0] = { t: at(MAX_CLOCK_AHEAD_MS / 1000), account: accountAt(at(MAX_CLOCK_AHEAD_MS / 1000)) };
  assert.equal(validateAccountHistory(history), history);
  assert.equal(acceptSnapshot('data', snapshot(101, history.points[0].t), null, T0).status, 200);
  history.points[0] = { t: at(5.1), account: accountAt(at(5.1)) };
  assert.throws(() => validateAccountHistory(history), /contract_invalid/);
  const ahead = snapshot(101, at(5.1));
  assert.equal(acceptSnapshot('data', ahead, null, T0).reason, 'clock_ahead');
  assert.equal(model.accept(ahead).reason, 'clock_ahead');
  assert.equal(model.feeds().history.value, null);
  assert.deepEqual(model.accountHistory().points, []);
  assert.deepEqual(model.accountHistory().dailyCloses.days, []);
});

test('skewed desk and account timestamps stay aligned on disk and after restart', () => {
  let now = T0;
  const { dataDir, model } = setup({ clock: () => now });
  for (const [seq, received, generated] of [[101, T0, at(4.9)], [102, at(10), at(12)]]) {
    now = received;
    assert.equal(model.accept(snapshot(seq, generated)).status, 200);
  }
  const desk = JSON.parse(readFileSync(join(dataDir, 'history-state.json'))).value;
  const account = JSON.parse(readFileSync(join(dataDir, 'account-history-state.json'))).value;
  assert.deepEqual(account.points.map(p => p.t), desk.points.map(p => p.t));
  assert.deepEqual(account.points.map(p => p.t), [at(4.9), at(12)]);
  assert.equal(account.generatedAt, desk.generatedAt);
  assert.equal(account.receivedAt, desk.receivedAt);
  assert.equal(account.generatedAt, now);
  const restarted = createReadModel({ dataDir, clock: () => now });
  assert.deepEqual(restarted.accountHistory(), model.accountHistory());
  assert.equal(restarted.accountHistory().reason, null);
  assert.deepEqual(restarted.feeds().history.value, desk);
});

test('desk fields match the pre-account golden including null reasons and composite basis identity', () => {
  const value = snapshot();
  value.desks[0].accounting = { periodStart: at(-100), method: 'execution-fifo-net-current-fx', detail: 'Synthetic accounting' };
  const p = deskPoint(value), desk = p;
  const money = (equity, pnl) => ({ equity: eur(equity), dayPnl: eur(pnl), openPnl: eur('0'), totalPnl: eur(pnl) });
  const golden = { t: T0, desks: {
    j: { money: money('4999', '-1'), accounting: value.desks[0].accounting, historyBasis: 'j.paper.v2' },
    joe: { money: money('5000', '0'), historyBasis: 'joe.paper.v2' },
    joel: { money: money('5000', '0'), historyBasis: 'joel.paper.v2' },
  }, totals: money('14999', '-1') };
  assert.equal(JSON.stringify(desk), JSON.stringify(golden), 'unchanged desk bytes and field order');
  assert.equal(basisKey(p.desks.j), JSON.stringify(['j.paper.v2', at(-100), 'execution-fifo-net-current-fx']));
  const received = { ...value, receivedAt: T0 }, states = panelStates({ data: { value: received } }, T0);
  states['desks.j.equity'] = { value: eur('4999'), state: 'broken', retained: true, reason: 'upstream_lost' };
  const gap = historyPoint(received, states);
  golden.desks.j.money.equity = golden.totals.equity = null;
  golden.desks.j.money.reasons = { equity: 'upstream_lost' };
  golden.totals.reasons = { equity: 'family_projection_unavailable' };
  assert.deepEqual(gap, golden);
});

function compactFixture() {
  const base = immutableJson(structuredClone(samples.history.points[0]));
  const { desks } = base;
  const accounting = Object.freeze({ periodStart: at(120), method: 'execution-fifo-net-current-fx', detail: 'Synthetic' });
  return Array.from({ length: 512 }, (_, i) => {
    const p = { ...base, t: at(i), desks: { ...desks, j: { ...desks.j, money: { ...desks.j.money } } } };
    if (i === 31 || i === 32) p.desks.j.money.equity = eur(i === 31 ? '-100' : '90000');
    if (i >= 47 && i <= 49) p.desks.j.money.equity = null;
    if (i >= 80) p.desks.j.historyBasis = 'synthetic.new-basis';
    if (i >= 120) p.desks.j.accounting = accounting;
    return p;
  });
}

test('desk compaction keeps exact rows including the first extremum after Vienna midnight', () => {
  const raw = compactFixture();
  assert.notEqual(viennaDay(raw[0].t), viennaDay(raw[1].t));
  assert.deepEqual(compactPoints(raw), [0, 1, 31, 32, 46, 47, 49, 50, 79, 80, 119, 120, 511].map(i => raw[i]));
});

test('a missing desk or field cannot inherit a fresh selection or supply a household sum', () => {
  const value = { ...snapshot(), receivedAt: T0 };
  const selected = panelStates({ data: { value } }, T0);
  value.desks = value.desks.filter(d => d.id !== 'j');
  delete value.desks[0].money.dayPnl;
  value.desks[0].money.reasons = { dayPnl: 'intent_unmatched' };
  const p = historyPoint(value, selected);
  for (const field of ['equity', 'dayPnl', 'openPnl', 'totalPnl']) {
    assert.equal(p.desks.j.money[field], null);
    assert.equal(p.desks.j.money.reasons[field], 'source_unavailable');
    assert.equal(p.totals[field], null);
    assert.equal(p.totals.reasons[field], 'family_projection_unavailable');
  }
  assert.equal(p.desks.joe.money.dayPnl, null);
  assert.deepEqual(p.desks.joe.money.reasons, { dayPnl: 'desk_unmapped' });
  assert.deepEqual(p.desks.joe.money.equity, eur('5000'));
  assert.deepEqual(p.desks.joel.money, value.desks[1].money);
});

test('desk membership, reason changes and extrema on both sides of a basis cut survive thinning', () => {
  const edges = [2, 3, 5, 6, 9, 10, 13, 14, 26, 27, 40, 41, 43, 44];
  const extrema = { 17: '100', 21: '300', 31: '-2', 36: '2' };
  const rows = Array.from({ length: 48 }, (_, i) => {
    const desks = { joe: { money: { equity: eur('0') } } };
    if (i >= 3 && i < 44) {
      if (i < 6 || i >= 41) desks.j = { money: {} };
      else if (i < 14) {
        const reason = i < 10 ? 'desk_unmapped' : 'upstream_lost';
        desks.j = { money: { equity: null, reasons: { equity: reason } } };
      } else {
        const equity = eur(extrema[i] ?? (i < 27 ? '200' : '0'));
        desks.j = { historyBasis: i < 27 ? 'old' : 'new', money: { equity } };
      }
    }
    return { t: at(3600 + i * 60), desks, totals: {} };
  });
  const now = at(180 * 86400);
  const kept = compactHistory(rows, { now });
  for (const i of [...edges, ...Object.keys(extrema)]) {
    assert.ok(kept.points.includes(rows[i]), `kept original observation ${i}`);
  }
  const continuity = { ...emptyContinuity(7), intervals: kept.intervals };
  assert.deepEqual(compactHistory(kept.points, { now, continuity }), kept);
  const view = compactHistory(kept.points, { now, continuity, dailyView: true });
  for (const i of edges) assert.ok(view.points.includes(rows[i]));
});

test('repeated compaction over six months keeps exact outage edges, closes and extrema', () => {
  // Two gaps per date, including one just over the reporting limit. A third
  // interval exactly at the limit is continuous. Skip one entire Vienna date.
  const offsets = [0, 60, 120, 1320, 1380, 2580.001, 2640, 2700, 4500, 4560, 4620];
  const desks = [], accounts = [], gaps = [], mandatory = new Set();
  for (let d = 0; d < 183; d++) {
    if (d === 63) continue;
    for (const [i, offset] of offsets.entries()) {
      const t = at(d * 86400 + 12 * 3600 + offset);
      const equity = eur(i === 1 ? '-0.00000001' : i === 9 ? '9007199254740993.00000001' : '1');
      const previous = desks.at(-1)?.t;
      if (previous && Date.parse(t) - Date.parse(previous) > GAP_MS) gaps.push([previous, t]);
      if ([0, 1, 4, 5, 7, 8, 9, 10].includes(i)) mandatory.add(t);
      desks.push({ t, desks: { j: { money: { equity } } }, totals: {} });
      accounts.push({ t, account: accountAt(t, equity) });
    }
  }
  let points = desks, account = accounts;
  const continuity = emptyContinuity(1);
  for (const age of [182, 200, 400]) {
    const now = at((age + 1) * 86400);
    const kept = compactHistory(points, { now, continuity });
    points = kept.points;
    continuity.intervals = kept.intervals;
    assert.ok(validContinuity(continuity));
    assert.deepEqual(compactHistory(points, { now, continuity }), kept);
    account = compactAccountPoints(account, now);
    assert.deepEqual(compactAccountPoints(account, now), account);
    for (const series of [points, account]) {
      assert.ok(series.length < desks.length);
      const times = new Set(series.map(p => p.t));
      for (const t of mandatory) assert.ok(times.has(t), `missing ${t} after ${age} days`);
    }
    const claims = new Set(kept.intervals.map(pair => pair.join('/')));
    const actual = [];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1].t, b = points[i].t;
      if (Date.parse(b) - Date.parse(a) > GAP_MS && !claims.has(`${a}/${b}`)) actual.push([a, b]);
    }
    assert.deepEqual(actual, gaps);
  }
});

test('decades-old runs keep separate proofs on either side of a 20-minute gap plus one millisecond', () => {
  // The repeated Vienna hour must not change the elapsed-time test.
  const start = Date.parse('2026-10-25T00:00:00.000Z');
  const times = Array.from({ length: 6 }, (_, i) => new Date(start + i * GAP_MS + (i >= 3 ? 1 : 0)).toISOString());
  const rows = times.map(t => ({ t, desks: { j: { money: { equity: eur('1') } } }, totals: {} }));
  const now = '2056-10-25T00:00:00.000Z';
  const kept = compactHistory(rows, { now });
  assert.deepEqual(kept.points, [rows[0], rows[2], rows[3], rows[5]]);
  assert.deepEqual(kept.intervals, [[times[0], times[2]], [times[3], times[5]]]);
  const continuity = { ...emptyContinuity(17), intervals: kept.intervals };
  assert.deepEqual(compactHistory(kept.points, { now, continuity }), kept);
  const cols = toColumns(kept.points, continuity, 17);
  assert.deepEqual([1, 2, 3].map(i => observedInterval(cols, i)), [true, false, true]);
  const gaps = continuitySeries(cols, 'j', 'all', cols.t.at(-1)).gaps;
  assert.deepEqual(gaps.map(g => [g[0].x, g.at(-1).x]), [[Date.parse(times[2]), Date.parse(times[3])]]);
  const stale = toColumns(kept.points, continuity, 18);
  assert.deepEqual([1, 2, 3].map(i => observedInterval(stale, i)), [false, false, false]);
});

test('compaction cannot hide duplicate or out-of-order input before store validation', () => {
  for (const times of [[1, 2, 2, 4], [1, 3, 2, 4]]) {
    const rows = times.map(i => ({ t: at(i), desks: {}, totals: {} }));
    assert.throws(() => compactHistory(rows), /history_write_failed/);
    assert.throws(() => compactAccountPoints(rows.map(({ t }) => ({ t, account: accountAt(t) }))), /contract_invalid/);
  }
});

test('bounded store reads handle short reads and treat concurrent growth as an I/O failure', t => {
  const dataDir = emptyStore(), file = join(dataDir, 'account-history.json');
  const value = { seq: 1 }, original = JSON.stringify(value);
  writeFileSync(file, original);
  const read = fs.readSync;
  let grow = false;
  t.mock.method(fs, 'readSync', (fd, buffer, offset, length, position) => {
    assert.equal(buffer.length, original.length);
    if (grow && !offset) fs.appendFileSync(file, ' ');
    return read(fd, buffer, offset, Math.min(2, length), position);
  });
  assert.deepEqual(readJson(file, original.length), value);
  grow = true;
  assert.throws(() => readJson(file, original.length), { message: 'storage_changed', code: 'EIO' });
  assert.throws(() => readJson(file, original.length), /storage_size_limit/);
});

test('failed staging and rename leave the committed file intact and retryable', t => {
  const dataDir = emptyStore(), file = join(dataDir, 'account-history.json');
  atomicWrite(file, { seq: 1 }, 100);
  for (const method of ['writeFileSync', 'fsyncSync', 'renameSync']) {
    const fail = t.mock.method(fs, method, () => { throw new Error('injected failure'); });
    assert.throws(() => atomicWrite(file, { seq: 2 }, 100), { message: 'injected failure' });
    fail.mock.restore();
    assert.deepEqual(readJson(file, 100), { seq: 1 });
    assert.deepEqual(readdirSync(dataDir), [basename(file)]);
  }
  const sync = fs.fsyncSync;
  t.mock.method(fs, 'fsyncSync', fd => {
    if (fs.fstatSync(fd).isDirectory()) throw new Error('directory sync');
    sync(fd);
  });
  assert.throws(() => atomicWrite(file, { seq: 2 }, 100), { message: 'directory sync', committed: true });
  assert.deepEqual(readJson(file, 100), { seq: 2 });
  assert.deepEqual(readdirSync(dataDir), [basename(file)]);
});

test('an interrupted store uses a fresh inode and cannot publish or remove a swapped staging file', t => {
  const dataDir = emptyStore(), file = join(dataDir, 'account-history.json'), tmp = file + '.next';
  writeFileSync(tmp, 'incomplete');
  const stale = fs.openSync(tmp, 'r');
  try {
    atomicWrite(file, { seq: 1 }, 100);
    assert.equal(readFileSync(stale, 'utf8'), 'incomplete');
  } finally { fs.closeSync(stale); }
  const sync = fs.fsyncSync;
  t.mock.method(fs, 'fsyncSync', fd => {
    sync(fd);
    fs.unlinkSync(tmp);
    writeFileSync(tmp, 'unrelated');
  });
  assert.throws(() => atomicWrite(file, { seq: 2 }, 100), { code: 'EIO' });
  assert.deepEqual(readJson(file, 100), { seq: 1 });
  assert.equal(readFileSync(tmp, 'utf8'), 'unrelated');
});

test('a failed continuity read never quarantines or overwrites healthy gap evidence', t => {
  const dataDir = emptyStore(), file = join(dataDir, 'history-continuity.json');
  const claims = { ...emptyContinuity(7), intervals: [[T0, at(3600)]] };
  writeFileSync(file, JSON.stringify(claims));
  const open = fs.openSync;
  let failures = 1;
  t.mock.method(fs, 'openSync', function(target, ...args) {
    if (target === file && failures > 0) {
      failures--;
      throw Object.assign(new Error('synthetic read failure'), { code: 'EIO' });
    }
    return open.call(this, target, ...args);
  });
  assert.deepEqual(openHistoryContinuity(file), { value: claims, writable: true });
  failures = 2;
  assert.deepEqual(openHistoryContinuity(file), { value: emptyContinuity(), writable: false });
  assert.equal(readFileSync(file, 'utf8'), JSON.stringify(claims));
  assert.deepEqual(openHistoryContinuity(file), { value: claims, writable: true });
  assert.ok(!readdirSync(dataDir).some(name => name.includes('.damaged-')));
});

test('a v2 view of a multi-month store keeps exact gaps when possible and all dates when sparse', () => {
  for (const minutes of [15, 30]) {
    const time = i => at((i * minutes + 360) * 60);
    const points = Array.from({ length: 10004 }, (_, i) =>
      ({ t: time(i), desks: { j: { money: { equity: eur('1') } } }, totals: {} }))
      .filter((_, i) => i !== 5 && i !== 8);
    const now = points.at(-1).t;
    const stored = { schema: CONTRACTS.contracts.history, seq: 3, generatedAt: now, receivedAt: now, points };
    measureHistory(stored);
    const { value, continuity } = historyRead(stored, emptyContinuity(3));
    assert.equal(value.reason, undefined);
    assert.equal(validateContract('history', value).ok, true);
    assert.equal(continuity.historySeq, value.seq);
    assert.ok(validContinuity(continuity));
    const closes = rows => new Map(rows.map(p => [viennaDay(p.t), p.t]));
    assert.deepEqual(closes(value.points), closes(points));
    assert.equal(stored.points.length, 10002);
    if (minutes === 15) {
      for (const [a, b] of [[4, 6], [7, 9]]) {
        const index = value.points.findIndex(p => p.t === time(a));
        assert.ok(index >= 0);
        assert.equal(value.points[index + 1].t, time(b));
        assert.ok(!continuity.intervals.some(([from, to]) => from <= time(a) && to >= time(b)));
      }
    } else assert.deepEqual(continuity.intervals, [], 'no proof can cross any 30-minute interval');
  }
});

test('account compaction keeps reason changes and independent broker closes across midnight', () => {
  const rows = Array.from({ length: 24 }, (_, i) => {
    const t = at(i + 1);
    const account = accountAt(t, eur('1'), i >= 10 && i < 20 ? null : eur('0'));
    if (i >= 14 && i < 20) account.reasons.cash = 'upstream_lost';
    return { t, account };
  });
  // Delayed reports for yesterday arrive out of broker order, with a
  // conflicting repeat of the latest equity. First exact observation wins.
  rows[3].account = accountAt(at(0.8));
  rows[4].account = accountAt(at(0.6));
  rows[12].account = accountAt(at(0.9), eur('1'), null);
  rows[16].account.observedAt = at(0.9);
  rows[16].account.equity = eur('2');
  const now = at(300 * 86400);
  const kept = compactAccountPoints(rows, now);
  for (const i of [3, 9, 10, 12, 13, 14, 19, 20, 23]) assert.ok(kept.includes(rows[i]), String(i));
  const closes = points => points.reduce((days, { account }) =>
    appendAccountClose(days, account.observedAt, account), emptyAccountCloses());
  assert.deepEqual(closes(kept), closes(rows));
  assert.equal(closes(kept).days[0].equity.amount, '1');
  assert.deepEqual(compactAccountPoints(kept, now), kept);
});

function accountRun(start, length, stepMs) {
  const first = Date.parse(start);
  return Array.from({ length }, (_, i) => {
    const t = new Date(first + i * stepMs).toISOString();
    return { t, account: accountAt(t) };
  });
}

function assertAccountIndices(rows, expected) {
  const now = '2027-02-01T00:00:00.000Z'; // Outside the density window.
  const kept = compactAccountPoints(rows, now);
  for (const result of [kept, compactAccountPoints(kept, now)]) {
    assert.deepEqual(result.map(p => rows.indexOf(p)), expected);
  }
}

test('account compaction keeps both Vienna midnights enclosing short, long and New Year days', () => {
  // Start two quarter-hours before midnight. The next local midnight is
  // 92, 100 or 96 samples later, independently of the recorder's day lookup.
  for (const [start, next] of [
    ['2026-03-28T22:30:00.000Z', 94],
    ['2026-10-24T21:30:00.000Z', 102],
    ['2026-12-31T22:30:00.000Z', 98],
  ]) {
    assertAccountIndices(accountRun(start, 108, 900000), [0, 1, 2, next - 1, next, 107]);
  }
});

test('account compaction separates delayed field closes from generation days and rechecks mutable rows', () => {
  const rows = accountRun('2026-12-31T22:59:50.000Z', 96, 1000);
  for (let i = 16; i < 24; i++) rows[i].account = accountAt(rows[i].t, null);
  for (let i = 40; i < 48; i++) {
    rows[i].account = accountAt(rows[i].t, eur('1'), null);
    if (i >= 44) rows[i].account.reasons.cash = 'upstream_lost';
  }
  // Yesterday's last cash and equity arrive inside opposite field gaps.
  rows[18].account.observedAt = rows[21].account.observedAt = '2026-12-31T22:59:59.800Z';
  rows[19].account.observedAt = '2026-12-31T22:59:59.200Z';
  rows[42].account.observedAt = '2026-12-31T22:59:59.900Z';
  rows[29].account.equity = eur('9007199254740993.00000001');
  rows[30].account.equity = eur('9007199254740993.00000002');
  rows[52].account.cash = rows[53].account.cash = eur('-0.00000001');
  const expected = cash => [0, 9, 10, 15, 16, cash, 23, 24, 30, 39, 40, 42, 43, 44, 47, 48, 52, 95];
  const owned = immutableJson(structuredClone(rows));
  assertAccountIndices(owned, expected(18));
  Object.freeze(rows[18]); // Its observation is still mutable.
  assertAccountIndices(rows, expected(18));
  rows[18].account.observedAt = rows[18].t;
  assertAccountIndices(rows, expected(21));
  assertAccountIndices(owned, expected(18));
});

test('account compaction preserves interior date and ordering errors in input order', () => {
  const rows = accountRun('2026-03-01T00:00:00.000Z', 65, 1000);
  const dateError = { name: 'TypeError', message: 'Explicit UTC instant required' };
  const orderError = { name: 'Error', message: 'contract_invalid' };
  compactAccountPoints(rows);
  for (const bad of ['2026-02-29T00:00:08.000Z', '2026-02-28T24:00:08.000Z',
    '2026-03-01T01:00:08.000+01:00', '2026-03-01T00:00:08Z', 'invalid']) {
    rows[8].t = bad;
    assert.throws(() => compactAccountPoints(rows), dateError);
  }
  rows[8].t = rows[8].account.observedAt;
  rows[8].account.observedAt = '2025-10-26T02:30:00.000';
  assert.throws(() => compactAccountPoints(rows), dateError);
  rows[8].account.observedAt = rows[8].t;
  rows[32].t = '2026-02-29T00:00:32.000Z';
  assert.throws(() => compactAccountPoints(rows), dateError);
  for (const earlier of [7, 6]) {
    rows[8].t = rows[earlier].t;
    assert.throws(() => compactAccountPoints(rows), orderError);
  }
});

test('account compaction bounds Vienna conversions on dense runs and preserves the model cache', t => {
  const format = t.mock.getter(Intl.DateTimeFormat.prototype, 'format');
  const parts = t.mock.method(Intl.DateTimeFormat.prototype, 'formatToParts');
  const conversions = rows => {
    format.mock.resetCalls();
    parts.mock.resetCalls();
    compactAccountPoints(rows);
    // Count each day once, even when format() falls back to parts for a five-digit year.
    return format.mock.callCount() || parts.mock.callCount();
  };
  const dense = accountRun('2026-10-25T00:30:00.000Z', 257, 30000);
  const owned = immutableJson(structuredClone(dense));
  for (const rows of [dense, dense, owned]) {
    const count = conversions(rows);
    assert.ok(count > 0 && count <= rows.length / 8, `${count} conversions for ${rows.length} rows`);
  }
  assert.equal(conversions(owned), 0);
  const sparse = accountRun('2026-01-01T00:00:00.000Z', 65, 2 * 86400000);
  assert.equal(conversions(sparse), sparse.length);
  assertAccountIndices(sparse, [...sparse.keys()]);
  for (const start of ['1893-04-01T00:00:00.000Z', '9999-12-31T22:30:00.000Z']) {
    const rows = accountRun(start, 65, 30000);
    assert.equal(conversions(rows), rows.length);
  }
});

test('desk compaction timing and size count only the original v2 desk envelope', () => {
  const p = deskPoint();
  // As in the read model, successive envelopes can share immutable rows.
  // Each size check still has its own mutable header and points array.
  const rows = immutableJson(Array.from({ length: 10001 }, (_, i) => ({ ...p, t: at(i) })));
  const make = count => ({ schema: CONTRACTS.contracts.history, seq: 1, generatedAt: at(10000), receivedAt: at(10000), sizeBytes: 0,
    points: rows.slice(0, count) });
  // Independently measure the original v2 envelope to locate its size trigger.
  // Only the fixed-width ISO timestamp varies. Count one comma per point
  // after the first and reserve the warning's digit count for sizeBytes.
  const empty = make(0);
  empty.sizeBytes = HISTORY_WARNING;
  const overhead = Buffer.byteLength(JSON.stringify({ format: 'joedesk.history-store.v2', value: empty }));
  const row = Buffer.byteLength(JSON.stringify(p));
  const trigger = Math.ceil((HISTORY_WARNING - overhead + 1) / (row + 1));
  assert.ok(trigger <= rows.length);
  const originalBytes = value => {
    // Both neighbours have the warning's digit count. Check that prediction
    // against the complete serialized envelope, including its own byte count.
    value.sizeBytes = overhead + value.points.length * (row + 1) - 1;
    const bytes = Buffer.byteLength(JSON.stringify({ format: 'joedesk.history-store.v2', value }));
    assert.equal(bytes, value.sizeBytes);
    return bytes;
  };
  const before = make(trigger - 1), after = make(trigger);
  const expectedBytes = originalBytes(before);
  assert.ok(expectedBytes < HISTORY_WARNING);
  assert.ok(originalBytes({ ...after }) >= HISTORY_WARNING);
  boundHistory(before); boundHistory(after);
  assert.equal(before.points.length, trigger - 1);
  assert.equal(before.compactedThrough, undefined);
  assert.equal(before.sizeBytes, expectedBytes);
  assert.deepEqual(after.points, compactPoints(make(trigger).points));
  assert.equal(validateContract('history', after).ok, true);
  assert.equal(after.compactedThrough, at(trigger - 1));
  const abovePointCap = make(10001); boundHistory(abovePointCap);
  assert.ok(abovePointCap.points.length < 10001);
});

test('account compaction is bounded independently and preserves account extrema and gap edges', () => {
  const points = Array.from({ length: 10001 }, (_, i) => {
    const t = at(i);
    return { t, account: accountAt(t) };
  });
  points[31].account.equity = eur('-100'); points[32].account.equity = eur('90000');
  points[47].account = accountAt(at(47), null);
  const selected = compactAccountPoints(points);
  for (const i of [0, 31, 32, 46, 47, 48, 10000]) assert.ok(selected.includes(points[i]));
  const previous = { ...emptyAccountHistory(), generatedAt: at(10000), receivedAt: at(10000), points: points.slice(0, -1) };
  const value = snapshot(102, at(10000));
  const next = appendAccountHistory(previous, value, panelStates({ data: { value } }, value.generatedAt), value.generatedAt);
  assert.ok(next.points.length < 10001);
  assert.equal(validateAccountHistory(next), next);
  assert.ok(Buffer.byteLength(JSON.stringify({ format: ACCOUNT_HISTORY_FORMAT, value: next })) < ACCOUNT_HISTORY_CAP);
  assert.deepEqual(next.points[0], points[0]);
});

const ACCOUNT_FLOOR_MS = 15 * 60 * 1000;
test('the 14-day account density window includes its first millisecond across Vienna fallback', () => {
  const edge = Date.parse('2026-10-25T01:00:00.000Z');
  const points = [-2, -1, 0, 1, ACCOUNT_FLOOR_MS, ACCOUNT_FLOOR_MS + 1].map(offset => {
    const t = new Date(edge + offset).toISOString();
    return { t, account: accountAt(t) };
  });
  const kept = ms => compactAccountPoints(points, new Date(edge + 14 * 86400000 + ms).toISOString());
  assert.deepEqual(kept(0), [points[0], points[2], points[4], points[5]]);
  assert.deepEqual(kept(1), [points[0], points[3], points[5]]);
});

function assertAccountFloor(points) {
  for (let i = 1; i < points.length; i++) {
    assert.ok(Date.parse(points[i].t) - Date.parse(points[i - 1].t) <= ACCOUNT_FLOOR_MS,
      `kept interval ${points[i - 1].t} → ${points[i].t} stays within 15 minutes`);
  }
}

test('JOED-185 (a): a flat 20-hour 30-second night keeps the 15-minute floor', () => {
  const points = Array.from({ length: 2401 }, (_, i) => {
    const t = at(i * 30);
    return { t, account: accountAt(t, eur('985100.10'), null) };
  });
  const kept = compactAccountPoints(points);
  assert.ok(kept.length < points.length);
  assertAccountFloor(kept);
  assert.ok(kept.every(p => points.includes(p)), 'only original observations, with exact values');
});

test('JOED-185 (d): three refills and recompactions preserve the floor throughout the raw 30-second record', () => {
  let points = [], rawIndex = 0;
  for (let refill = 0; refill < 3; refill++) {
    while (points.length < 10000) {
      const t = at(rawIndex++ * 30);
      points.push({ t, account: accountAt(t, eur('985100.10'), eur('4212.77')) });
    }
    const t = at(rawIndex++ * 30), value = snapshot(102 + refill, t);
    value.brokerAccount.equity = eur('985100.10'); value.brokerAccount.cash = eur('4212.77');
    const previous = { ...emptyAccountHistory(), generatedAt: points.at(-1).t, receivedAt: points.at(-1).t, points };
    const next = appendAccountHistory(previous, value, panelStates({ data: { value } }, t), t);
    points = next.points;
    assert.ok(points.length < 10000, `refill ${refill + 1} compacts`);
    assert.equal(points[0].t, T0, 'the oldest observations remain through all three refills');
    assert.equal(points.at(-1).t, t);
    assertAccountFloor(points);
  }
});

test('JOED-185 (e): 14 days at 30 seconds with independent field extrema fit below the 80% trigger', t => {
  const points = Array.from({ length: 14 * 24 * 120 + 1 }, (_, i) => {
    const time = at(i * 30), slot = i % 64;
    // Four distinct extrema, separate from bucket edges; eight-decimal money
    // strings exercise a larger envelope than the usual two-decimal values.
    return { t: time, account: accountAt(time,
      eur(slot === 1 ? '970000.12345678' : slot === 2 ? '990000.87654321' : '985100.12345678'),
      eur(slot === 3 ? '-12345.12345678' : slot === 4 ? '54321.87654321' : '4212.12345678')) };
  });
  const kept = compactAccountPoints(points), now = points.at(-1).t;
  const value = { ...emptyAccountHistory(), generatedAt: now, receivedAt: now, points: kept };
  const bytes = Buffer.byteLength(JSON.stringify({ format: ACCOUNT_HISTORY_FORMAT, value }));
  t.diagnostic(`${points.length} raw points → ${kept.length} kept; persisted envelope ${bytes} bytes; trigger ${ACCOUNT_HISTORY_CAP * 0.8}`);
  assert.ok(bytes < ACCOUNT_HISTORY_CAP * 0.8, 'persisted envelope leaves room before the next byte trigger');
  assert.equal(validateAccountHistory(value), value);
  assertAccountFloor(kept);
  // The real append path must leave the compacted points alone on the next snapshot.
  const time = at(points.length * 30), sample = snapshot(103, time);
  const next = appendAccountHistory(value, sample, panelStates({ data: { value: sample } }, time), time);
  assert.deepEqual(next.points.slice(0, -1), kept, 'the point crossing 14 days is still present');
});

test('legacy desk file remains v2 with no account extensions; account series starts independently', () => {
  const dataDir = emptyStore();
  const legacy = { ...structuredClone(samples.history), sizeBytes: 0 }; measureHistory(legacy);
  const file = join(dataDir, 'history-state.json');
  atomicWrite(file, historyEnvelope(legacy), HISTORY_CAP);
  const original = readFileSync(file, 'utf8');
  const model = createReadModel({ dataDir, clock: () => T0 });
  assert.deepEqual(model.feeds().history.value, legacy);
  assert.deepEqual(model.accountHistory().points, []);
  assert.equal(readFileSync(file, 'utf8'), original, 'load leaves old disk bytes untouched');
  assert.equal(model.accept(snapshot()).status, 200);
  const bytes = readFileSync(file), stored = JSON.parse(bytes);
  assert.equal(stored.format, 'joedesk.history-store.v2');
  assert.ok(stored.value.points.every(p => !Object.hasOwn(p, 'account')));
  assert.equal(stored.value.sizeBytes, bytes.length);
  assert.deepEqual(model.feeds().history.value, stored.value);
  const golden = { schema: legacy.schema, seq: legacy.seq + 1, generatedAt: T0, receivedAt: T0,
    points: [...legacy.points, deskPoint()], sizeBytes: 0 };
  measureHistory(golden);
  assert.equal(bytes.toString(), JSON.stringify({ format: 'joedesk.history-store.v2', value: golden }), 'stored desk file matches original shape, version and bytes');
  assert.deepEqual(model.accountHistory().points, [point()]);
  const short = JSON.parse(readFileSync(join(dataDir, 'account-history-state.json')));
  assert.equal(short.format, ACCOUNT_HISTORY_FORMAT);
  const restarted = createReadModel({ dataDir, clock: () => T0 });
  assert.deepEqual(restarted.accountHistory(), model.accountHistory());
  assert.equal(validateContract('history', restarted.feeds().history.value).ok, true);
});

test('daily store keeps the last exact field with its own timestamp and does not fill missing days', () => {
  let closes = appendAccountClose(emptyAccountCloses(), T0, accountAt(T0));
  closes = appendAccountClose(closes, at(0.5), accountAt(at(0.5), null, eur('-2.00000001')));
  assert.deepEqual(closes.days[0], { day: '2026-10-24', t: at(0.5), equity: eur('1'), cash: eur('-2.00000001'), equityAt: T0, cashAt: at(0.5) });
  assert.equal(appendAccountClose(closes, at(0.7), accountAt(at(0.7), null, null)), closes);
  closes = appendAccountClose(closes, at(1), accountAt(at(1), eur('2'), null));
  assert.deepEqual(closes.days[1], { day: '2026-10-25', t: at(1), equity: eur('2'), cash: null, equityAt: at(1), cashAt: null });
  const later = '2026-10-28T12:00:00.000Z';
  closes = appendAccountClose(closes, later, accountAt(later));
  assert.deepEqual(closes.days.map(d => d.day), ['2026-10-24', '2026-10-25', '2026-10-28']);
  assert.equal(appendAccountClose(closes, T0, accountAt(T0)), closes);
  assert.equal(appendAccountClose(closes, later, accountAt(later, eur('999'))), closes);
});

test('Vienna daily closes survive repeated DST hours, spring-forward and NY/Vienna mismatches', () => {
  for (const [times, days] of [
    [['2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z'], ['2026-10-25']],
    [['2027-03-28T00:30:00.000Z', '2027-03-28T01:30:00.000Z'], ['2027-03-28']],
    [['2026-10-24T21:59:59.000Z', '2026-10-24T22:00:00.000Z'], ['2026-10-24', '2026-10-25']],
    [['2026-12-31T22:59:59.000Z', '2026-12-31T23:00:00.000Z'], ['2026-12-31', '2027-01-01']],
  ]) {
    let value = emptyAccountCloses();
    for (const t of times) value = appendAccountClose(value, t, accountAt(t));
    assert.deepEqual(value.days.map(d => d.day), days);
    assert.equal(value.days.at(-1).t, times.at(-1));
  }
});

test('late account observations advance each field independently without regressing newer closes', () => {
  let value = appendAccountClose(emptyAccountCloses(), T0, accountAt(T0));
  value = appendAccountClose(value, at(0.8), accountAt(at(0.8), null, eur('8')));
  value = appendAccountClose(value, at(0.5), accountAt(at(0.5), eur('5'), eur('5')));
  assert.equal(value.days[0].equityAt, at(0.5)); assert.deepEqual(value.days[0].equity, eur('5'));
  assert.equal(value.days[0].cashAt, at(0.8)); assert.deepEqual(value.days[0].cash, eur('8'));
  assert.equal(value.days[0].t, at(0.8));
  value = appendAccountClose(value, at(1), accountAt(at(1)));
  value = appendAccountClose(value, at(0.9), accountAt(at(0.9), eur('9'), null));
  assert.equal(value.days[0].equityAt, at(0.9)); assert.equal(value.days[1].equityAt, at(1));
});

test('daily closes persist with mode 0600, and both series survive restart beyond 14 days', () => {
  const dataDir = emptyStore(); let now = T0;
  let model = createReadModel({ dataDir, clock: () => now });
  assert.equal(model.accept(snapshot()).accountClosesReason, null);
  const file = join(dataDir, 'account-closes-state.json');
  const stored = JSON.parse(readFileSync(file));
  const { reason, ...closes } = model.accountHistory().dailyCloses;
  assert.deepEqual(stored, accountClosesEnvelope(closes));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!readdirSync(dataDir).some(name => name.endsWith('.next')));
  model = createReadModel({ dataDir, clock: () => now });
  const original = model.accountHistory().dailyCloses.days[0];
  now = at(15 * 86400);
  assert.equal(model.accept(snapshot(102, now)).status, 200);
  assert.deepEqual(model.feeds().history.value.points.map(p => p.t), [T0, now]);
  assert.deepEqual(model.accountHistory().points.map(p => p.t), [T0, now]);
  assert.deepEqual(model.accountHistory().dailyCloses.days[0], original);
  assert.equal(model.accountHistory().dailyCloses.days.length, 2);
  assert.deepEqual(createReadModel({ dataDir, clock: () => now }).accountHistory(), model.accountHistory());
});

test('daily close uses the actual account observation day, not a new transport day', () => {
  let now = T0; const dataDir = emptyStore();
  const model = createReadModel({ dataDir, clock: () => now });
  model.accept(snapshot());
  const file = join(dataDir, 'account-closes-state.json'), original = readFileSync(file, 'utf8');
  now = at(1); const value = snapshot(102, now); value.brokerAccount.observedAt = T0;
  assert.equal(model.accept(value).status, 200);
  assert.equal(readFileSync(file, 'utf8'), original);
  assert.equal(model.accountHistory().dailyCloses.days.length, 1);
  assert.equal(model.accountHistory().points.at(-1).account.observedAt, T0);
});

for (const [name, format, cap] of [
  ['account-closes-state.json', 'joedesk.account-closes-store.v1', ACCOUNT_CLOSES_CAP],
  ['account-history-state.json', ACCOUNT_HISTORY_FORMAT, ACCOUNT_HISTORY_CAP],
]) {
  const series = model => name.startsWith('account-closes') ? model.accountHistory().dailyCloses : model.accountHistory();
  const length = view => (view.days ?? view.points).length;
  test(`${name}: transient reads preserve the file and retry before appending`, t => {
    for (const suffix of ['', '.discontinuity.json']) for (const code of ['EMFILE', 'EIO', 'EACCES']) {
      const { dataDir, model } = setup(), file = join(dataDir, name);
      model.accept(snapshot());
      const before = readFileSync(file, 'utf8');
      const open = fs.openSync;
      let fail = true;
      const mocked = t.mock.method(fs, 'openSync', function(target, ...args) {
        if (target === file + suffix && fail) throw Object.assign(new Error('synthetic read failure'), { code });
        return open.call(this, target, ...args);
      });
      try {
        const restarted = createReadModel({ dataDir, clock: () => at(1) });
        assert.equal(series(restarted).reason, 'history_write_failed');
        assert.equal(restarted.accept(snapshot(102, at(1))).status, 200);
        fail = false;
        assert.equal(readFileSync(file, 'utf8'), before);
        assert.ok(!readdirSync(dataDir).some(n => n.startsWith(name + '.')));
        assert.equal(restarted.accept(snapshot(103, at(2))).status, 200);
        assert.equal(series(restarted).reason, null);
        assert.equal(length(series(restarted)), 2);
        const stored = JSON.parse(readFileSync(file)).value;
        assert.deepEqual((stored.days ?? stored.points)[0], (JSON.parse(before).value.days ?? JSON.parse(before).value.points)[0]);
        assert.equal(series(restarted).discontinuity, undefined);
      } finally { mocked.mock.restore(); }
    }
  });

  test(`${name}: invalid recovery journals stay read-only until an operator restores them`, () => {
    const invalidName = { at: T0, reason: 'contract_invalid', preservedAs: `${name}.damaged-untrusted` };
    for (const body of ['{', JSON.stringify({ invalid: true }), JSON.stringify(invalidName)]) {
      const { dataDir, model } = setup(), file = join(dataDir, name), journal = `${file}.discontinuity.json`;
      model.accept(snapshot());
      const before = readFileSync(file, 'utf8');
      writeFileSync(journal, body);
      const restarted = createReadModel({ dataDir, clock: () => at(1) });
      assert.equal(series(restarted).reason, 'contract_invalid');
      assert.equal(restarted.accept(snapshot(102, at(1))).status, 200);
      assert.equal(readFileSync(file, 'utf8'), before);
      assert.equal(readFileSync(journal, 'utf8'), body);
    }
  });

  test(`${name}: conflicting recovery records retain the readable series and block replacement`, () => {
    const { dataDir, model } = setup(), file = join(dataDir, name), journal = `${file}.discontinuity.json`;
    model.accept(snapshot());
    const marker = at => ({ at, reason: 'contract_invalid', preservedAs: `${name}.damaged-${at}` });
    const stored = JSON.stringify({ ...JSON.parse(readFileSync(file)), discontinuity: marker(T0) });
    const other = JSON.stringify(marker(at(1)));
    writeFileSync(file, stored);
    writeFileSync(journal, other);
    const restarted = createReadModel({ dataDir, clock: () => at(2) });
    assert.equal(series(restarted).reason, 'contract_invalid');
    assert.equal(restarted.accept(snapshot(102, at(2))).status, 200);
    assert.equal(length(series(restarted)), 1);
    assert.equal(readFileSync(file, 'utf8'), stored);
    assert.equal(readFileSync(journal, 'utf8'), other);
  });

  test(`${name}: unexpected envelope metadata is never silently discarded`, () => {
    const { dataDir, model } = setup(), file = join(dataDir, name);
    model.accept(snapshot());
    const stored = JSON.stringify({ ...JSON.parse(readFileSync(file)), unknown: 'unrecognized metadata' });
    writeFileSync(file, stored);
    const restarted = createReadModel({ dataDir, clock: () => at(1) });
    assert.equal(restarted.accept(snapshot(102, at(1))).status, 200);
    assert.equal(series(restarted).reason, 'contract_invalid');
    assert.equal(length(series(restarted)), 1);
    assert.equal(readFileSync(file, 'utf8'), stored);
    assert.equal(Object.hasOwn(series(restarted), 'unknown'), false);
  });

  test(`${name}: a later corruption receives a new loss timestamp and preserved name`, () => {
    const dataDir = emptyStore(), file = join(dataDir, name);
    writeFileSync(file, '{');
    const first = createReadModel({ dataDir, clock: () => T0 });
    first.accept(snapshot());
    const old = series(first).discontinuity;
    // Simulate an operator retiring the preserved copy while retaining the journal.
    renameSync(join(dataDir, old.preservedAs), join(dataDir, 'retired-damaged-copy'));
    writeFileSync(file, '{second corruption');
    const second = createReadModel({ dataDir, clock: () => at(1) });
    second.accept(snapshot(102, at(1)));
    const marker = series(second).discontinuity;
    assert.equal(marker.at, at(1));
    assert.notEqual(marker.preservedAs, old.preservedAs);
    assert.equal(readFileSync(join(dataDir, marker.preservedAs), 'utf8'), '{second corruption');
    assert.deepEqual(series(createReadModel({ dataDir, clock: () => at(2) })).discontinuity, marker);
  });

  test(`${name}: damaged bytes survive the next write and discontinuity survives restart`, () => {
    for (const body of [null, '{', JSON.stringify({ format: 'wrong' }),
      JSON.stringify({ format, value: { invalid: true } }), ' '.repeat(cap + 1)]) {
      const dataDir = emptyStore(), file = join(dataDir, name);
      if (body !== null) writeFileSync(file, body);
      let model = createReadModel({ dataDir, clock: () => T0 });
      assert.equal(length(series(model)), 0);
      assert.equal(series(model).reason, body === null ? 'feed_not_received' : 'contract_invalid');
      if (body !== null) assert.equal(readFileSync(file, 'utf8'), body);
      assert.equal(model.accept(snapshot()).status, 200);
      assert.equal(length(series(model)), 1);
      assert.equal(series(model).reason, body === null ? null : 'contract_invalid');
      if (body !== null) {
        const marker = series(model).discontinuity;
        assert.equal(marker.at, T0); assert.equal(marker.reason, 'contract_invalid');
        assert.equal(readFileSync(join(dataDir, marker.preservedAs), 'utf8'), body);
        assert.deepEqual(JSON.parse(readFileSync(file)).discontinuity, marker);
      }
      const before = series(model);
      model = createReadModel({ dataDir, clock: () => at(1) });
      assert.deepEqual(series(model), before);
      assert.equal(model.accept(snapshot(102, at(1))).status, 200);
      assert.equal(series(model).reason, body === null ? null : 'contract_invalid');
      assert.deepEqual(series(model).discontinuity, before.discontinuity);
    }
  });

  test(`${name}: future versions are read-only and never overwritten or moved`, () => {
    for (const version of [2, 10, 100]) {
      const dataDir = emptyStore(), file = join(dataDir, name);
      const body = JSON.stringify({ format: format.replace(/v1$/, `v${version}`), value: { future: true },
        ...(version === 100 ? { padding: ' '.repeat(cap) } : {}) });
      writeFileSync(file, body);
      for (let i = 0; i < 2; i++) {
        const model = createReadModel({ dataDir, clock: () => at(i) });
        assert.equal(series(model).reason, 'store_version_unsupported');
        assert.equal(model.accept(snapshot(101 + i, at(i))).status, 200);
        assert.equal(series(model).reason, 'store_version_unsupported');
        assert.equal(readFileSync(file, 'utf8'), body);
        assert.equal(length(series(model)), 0);
        assert.equal(model.feeds().history.reason, null);
      }
      assert.ok(!readdirSync(dataDir).some(n => n.startsWith(name + '.')));
    }
  });

  test(`${name}: a complete future format header protects a truncated or non-UTF-8 payload`, () => {
    const header = Buffer.from(`{"format":"${format.replace(/v1$/, 'v20')}","value":`);
    for (const body of [header, Buffer.concat([header, Buffer.from([0xff])])]) {
      const dataDir = emptyStore(), file = join(dataDir, name);
      writeFileSync(file, body);
      const model = createReadModel({ dataDir, clock: () => T0 });
      assert.equal(series(model).reason, 'store_version_unsupported');
      assert.equal(model.accept(snapshot()).status, 200);
      assert.deepEqual(readFileSync(file), body);
      assert.ok(!readdirSync(dataDir).some(n => n.startsWith(name + '.')));
    }
  });

  test(`${name}: recovery journal survives interruption after preserving damaged bytes`, () => {
    const dataDir = emptyStore(), file = join(dataDir, name), body = '{';
    writeFileSync(file, body);
    const model = createReadModel({ dataDir, clock: () => T0, write: (target, ...args) => {
      if (target === file) throw new Error('synthetic recovery interruption');
      atomicWrite(target, ...args);
    } });
    assert.equal(model.accept(snapshot()).status, 200);
    assert.equal(series(model).reason, 'history_write_failed');
    const marker = series(model).discontinuity;
    assert.equal(readFileSync(join(dataDir, marker.preservedAs), 'utf8'), body);
    const restarted = createReadModel({ dataDir, clock: () => at(1) });
    assert.equal(series(restarted).reason, 'contract_invalid');
    assert.deepEqual(series(restarted).discontinuity, marker);
    assert.equal(restarted.accept(snapshot(102, at(1))).status, 200);
    assert.equal(series(restarted).reason, 'contract_invalid');
    assert.deepEqual(series(restarted).discontinuity, marker);
  });

  test(`${name}: failed preservation journal cannot overwrite damaged bytes`, () => {
    const dataDir = emptyStore(), file = join(dataDir, name), body = '{';
    writeFileSync(file, body);
    const model = createReadModel({ dataDir, clock: () => T0, write: (target, ...args) => {
      if (target === `${file}.discontinuity.json`) throw new Error('synthetic journal failure');
      atomicWrite(target, ...args);
    } });
    assert.equal(model.accept(snapshot()).status, 200);
    assert.equal(series(model).reason, 'history_write_failed');
    assert.equal(series(model).discontinuity, undefined);
    assert.equal(readFileSync(file, 'utf8'), body);
    assert.equal(model.feeds().history.reason, null);
  });

  test(`${name}: a recovery retry cannot overwrite a newly occupied preservation name`, () => {
    const dataDir = emptyStore(), file = join(dataDir, name);
    writeFileSync(file, '{partial');
    let now = T0;
    const model = createReadModel({ dataDir, clock: () => now, write: (target, ...args) => {
      if (target === `${file}.discontinuity.json` && now === T0) throw new Error('interrupted');
      atomicWrite(target, ...args);
    } });
    assert.equal(model.accept(snapshot()).status, 200);
    const occupied = `${file}.damaged-${T0}`;
    writeFileSync(occupied, 'prior damage');
    now = at(1);
    assert.equal(model.accept(snapshot(102, now)).status, 200);
    assert.equal(readFileSync(occupied, 'utf8'), 'prior damage');
    const marker = series(model).discontinuity;
    assert.equal(marker.at, T0);
    assert.equal(readFileSync(join(dataDir, marker.preservedAs), 'utf8'), '{partial');
    assert.deepEqual(JSON.parse(readFileSync(`${file}.discontinuity.json`)), marker);
  });
}

for (const committed of [false, true]) test(`short account write failure is independent (committed=${committed})`, () => {
  let now = T0, fail = false;
  const dataDir = emptyStore();
  const model = createReadModel({ dataDir, clock: () => now, write: (file, ...args) => {
    if (fail && basename(file) === 'account-history-state.json') {
      if (committed) atomicWrite(file, ...args);
      throw Object.assign(new Error('synthetic short write failure'), { committed });
    }
    atomicWrite(file, ...args);
  } });
  model.accept(snapshot()); fail = true; now = at(1);
  assert.equal(model.accept(snapshot(102, now)).status, 200);
  assert.equal(model.accountHistory().reason, 'history_write_failed');
  assert.equal(model.accountHistory().points.length, committed ? 2 : 1);
  assert.equal(model.accountHistory().dailyCloses.days.length, 2);
  assert.equal(model.feeds().history.value.points.length, 2);
  assert.equal(model.feeds().history.reason, null);
  fail = false; now = at(2);
  model.accept(snapshot(103, now));
  assert.equal(model.accountHistory().reason, null);
});

test('daily store keeps over six years without rolling off the first close', () => {
  const start = Date.parse('2020-01-01T12:00:00.000Z');
  const days = Array.from({ length: 2196 }, (_, i) => {
    const t = new Date(start + i * 86400000).toISOString();
    return { day: viennaDay(t), t, equity: eur('9007199254740993.12345678'), cash: eur('-0.00000001'), equityAt: t, cashAt: t };
  });
  let value = validateAccountCloses({ ...emptyAccountCloses(), days });
  const next = new Date(start + days.length * 86400000).toISOString();
  value = appendAccountClose(value, next, accountAt(next));
  assert.equal(value.days.length, days.length + 1); assert.deepEqual(value.days[0], days[0]);
  assert.ok(value.days.length < ACCOUNT_CLOSES_DAYS);
  assert.ok(Date.parse(value.days.at(-1).t) - Date.parse(value.days[0].t) > 5 * 366 * 86400000);
  assert.ok(Buffer.byteLength(JSON.stringify(accountClosesEnvelope(value))) < ACCOUNT_CLOSES_CAP);
  const dataDir = emptyStore();
  atomicWrite(join(dataDir, 'account-closes-state.json'), accountClosesEnvelope(value), ACCOUNT_CLOSES_CAP);
  assert.deepEqual(createReadModel({ dataDir }).accountHistory().dailyCloses.days, value.days);
});

test('invalid daily/account shapes fail closed, including duplicate dates and unreasoned or non-EUR money', () => {
  const value = appendAccountClose(emptyAccountCloses(), T0, accountAt(T0));
  for (const mutate of [
    v => v.days.push(v.days[0]), v => { v.days[0].equity.currency = 'USD'; },
    v => { v.days[0].equity.amount = 1; }, v => { v.days[0].cashAt = at(1); },
    v => { v.days[0].day = '2026-10-25'; }, v => { v.days[0].extra = true; },
  ]) {
    const damaged = structuredClone(value); mutate(damaged);
    assert.throws(() => validateAccountCloses(damaged), /contract_invalid/);
  }
  for (const account of [{ equity: null, cash: null }, { ...accountAt(T0), equity: eur('1e3') },
    { ...accountAt(T0), equity: { amount: '1', currency: 'USD' } }]) assert.equal(validAccountObservation(account), false);
});

for (const committed of [false, true]) test(`daily write failure is independent and reports an honest reason (committed=${committed})`, () => {
  let now = T0, fail = false;
  const dataDir = emptyStore();
  const model = createReadModel({ dataDir, clock: () => now, write: (file, ...args) => {
    if (fail && basename(file) === 'account-closes-state.json') {
      if (committed) atomicWrite(file, ...args);
      throw Object.assign(new Error('synthetic write failure'), { committed });
    }
    atomicWrite(file, ...args);
  } });
  model.accept(snapshot()); fail = true; now = at(0.5);
  const value = snapshot(102, now); value.brokerAccount.equity = eur('2');
  assert.equal(model.accept(value).accountClosesReason, 'history_write_failed');
  assert.equal(model.feeds().history.reason, null); assert.equal(model.feeds().data.value.seq, 102);
  assert.equal(model.accountHistory().dailyCloses.days[0].equity.amount, committed ? '2' : '28000');
  assert.equal(model.accountHistory().dailyCloses.reason, 'history_write_failed');
  fail = false; now = at(0.7);
  assert.equal(model.accept(snapshot(103, now)).accountClosesReason, null);
});

test('desk-history corruption cannot prevent independent short account and daily recording', () => {
  const dataDir = emptyStore();
  writeFileSync(join(dataDir, 'history-state.json'), '{');
  const model = createReadModel({ dataDir, clock: () => T0 });
  assert.equal(model.accept(snapshot()).status, 200);
  assert.equal(model.feeds().history.reason, 'history_write_failed');
  assert.equal(model.accountHistory().reason, null);
  assert.equal(model.accountHistory().points.length, 1);
  assert.equal(model.accountHistory().dailyCloses.days.length, 1);
  assert.equal(readFileSync(join(dataDir, 'history-state.json'), 'utf8'), '{');
});

test('corrupt short account store recovers without affecting desk history or daily closes', () => {
  const { dataDir, model } = setup(); model.accept(snapshot());
  const file = join(dataDir, 'account-history-state.json');
  const stored = JSON.parse(readFileSync(file));
  stored.value.points[0].account.cash.currency = 'USD';
  writeFileSync(file, JSON.stringify(stored));
  const before = readFileSync(file, 'utf8');
  const restarted = createReadModel({ dataDir, clock: () => at(1) });
  assert.equal(restarted.accountHistory().reason, 'contract_invalid');
  assert.equal(restarted.feeds().history.reason, null);
  assert.deepEqual(restarted.accountHistory().points, []);
  assert.equal(restarted.accept(snapshot(102, at(1))).status, 200);
  assert.equal(readFileSync(join(dataDir, restarted.accountHistory().discontinuity.preservedAs), 'utf8'), before);
  assert.equal(restarted.accountHistory().dailyCloses.days.length, 2);
  assert.equal(restarted.feeds().history.value.points.length, 2);
});

test('replays, frozen generations and rejected ingress do not write history or daily closes', () => {
  let now = T0; const writes = [];
  const dataDir = emptyStore();
  const model = createReadModel({ dataDir, clock: () => now, write: (file, ...args) => { writes.push(basename(file)); atomicWrite(file, ...args); } });
  assert.equal(model.accept(snapshot()).status, 200); writes.length = 0;
  assert.equal(model.accept(snapshot()).status, 422); assert.deepEqual(writes, []);
  now = at(20); assert.equal(model.accept(snapshot(102)).status, 200);
  assert.ok(!writes.includes('history-state.json') && !writes.includes('account-closes-state.json') && !writes.includes('account-history-state.json'));
  writes.length = 0;
  const bad = snapshot(103, now); bad.mode = 'LIVE';
  assert.equal(model.accept(bad).status, 422);
  assert.ok(writes.every(file => file === 'feed-rejections.json'));
});

test('continuity stays read-only on an unclassified read failure and reopens replaced evidence', t => {
  const dataDir = emptyStore(), file = join(dataDir, 'history-continuity.json');
  const claims = { ...emptyContinuity(7), intervals: [[T0, at(3600)]] };
  writeFileSync(file, JSON.stringify(claims));
  const read = fs.readSync;
  const fault = t.mock.method(fs, 'readSync', () => { throw new Error('device unavailable'); });
  assert.deepEqual(openHistoryContinuity(file), { value: emptyContinuity(), writable: false });
  assert.equal(fault.mock.callCount(), 2);
  fault.mock.restore();
  assert.deepEqual(JSON.parse(readFileSync(file)), claims);

  writeFileSync(file, '{');
  t.mock.method(fs, 'readSync', function(fd, ...args) {
    const bytes = read.call(this, fd, ...args);
    atomicWrite(file, claims, 4096);
    return bytes;
  }, { times: 1 });
  assert.deepEqual(openHistoryContinuity(file), { value: claims, writable: true });
  assert.deepEqual(JSON.parse(readFileSync(file)), claims);
  assert.deepEqual(readdirSync(dataDir), ['history-continuity.json']);
});

test('persisted claims need a sequence, ordered canonical instants and nonoverlapping pairs', () => {
  const dataDir = emptyStore(), file = join(dataDir, 'history-continuity.json');
  const exact = { ...emptyContinuity(Number.MAX_SAFE_INTEGER),
    intervals: [['0000-01-01T00:00:00.000Z', T0], [T0, '9999-12-31T23:59:59.999Z']] };
  for (const value of [emptyContinuity(), exact]) {
    writeFileSync(file, JSON.stringify(value));
    assert.deepEqual(openHistoryContinuity(file), { value, writable: true });
  }
  for (const bad of [{ ...exact, historySeq: null }, { ...exact, historySeq: Number.MAX_SAFE_INTEGER + 1 },
    ...[[[T0, T0]], [[at(1), T0]], [[T0, at(2)], [at(1), at(3)]], [[T0, '2027-02-29T00:00:00.000Z']],
      [[T0, '2026-10-25T00:00:00Z']]].map(intervals => ({ ...exact, intervals }))]) {
    const before = new Set(readdirSync(dataDir).filter(name => name.includes('.damaged-')));
    writeFileSync(file, JSON.stringify(bad));
    assert.deepEqual(openHistoryContinuity(file), { value: emptyContinuity(), writable: true });
    const saved = readdirSync(dataDir).filter(name => !before.has(name));
    assert.equal(saved.length, 1);
    assert.match(saved[0], /^history-continuity\.json\.damaged-/);
    assert.deepEqual(JSON.parse(readFileSync(join(dataDir, saved[0]))), bad);
    assert.equal(openHistoryContinuity(file).writable, true);
    assert.equal(readdirSync(dataDir).length, before.size + 1);
  }
});

test('multi-year restart keeps the 20-minute boundary, exact claims and independent missing-desk gaps', () => {
  const dataDir = emptyStore();
  const gap = GAP_MS / 1000, now = at(1100 * 86400);
  const times = [0, gap, 2 * gap + 0.001, 4 * gap, 6 * gap, 8 * gap, 10 * gap].map(at);
  const desk = { money: { equity: eur('0') } };
  const points = times.map((time, i) => ({ t: time, desks: { joe: desk, ...(i === 3 ? {} : { j: desk }) }, totals: {} }));
  const history = { schema: CONTRACTS.contracts.history, seq: 9, generatedAt: now, receivedAt: now,
    points, compactedThrough: times.at(-1) };
  measureHistory(history);
  atomicWrite(join(dataDir, 'history-state.json'), historyEnvelope(history), HISTORY_CAP);
  const intervals = [[times[2], times[3]], [times[3], times[4]]];
  const file = join(dataDir, 'history-continuity.json');
  // The last pair skips a retained observation and cannot confer coverage.
  atomicWrite(file, { ...emptyContinuity(9), intervals: [...intervals, [times[4], times[6]]] }, 4096);
  const model = createReadModel({ dataDir, clock: () => now });
  assert.deepEqual(model.historyContinuity().intervals, intervals);
  const cols = toColumns(model.feeds().history.value.points, model.historyContinuity(), history.seq);
  assert.deepEqual(times.map((_, i) => observedInterval(cols, i)), [false, true, false, true, true, false, false]);
  const through = Date.parse(times[2]);
  assert.equal(coverageUnknownAt(cols, through - 1, through), true);
  assert.equal(coverageUnknownAt(cols, through, through), false);
  assert.equal(coverageUnknownAt(cols, through - 1, through - 1), false);
  const gaps = id => continuitySeries(cols, id, 'all', cols.t[4]).gaps.map(g => [g[0].x, g.at(-1).x]);
  assert.deepEqual(gaps('joe'), [[cols.t[1], cols.t[2]]]);
  assert.deepEqual(gaps('j'), [[cols.t[1], cols.t[2]], [cols.t[2], cols.t[4]]]);
  assert.equal(model.accept(snapshot(101, now)).historyReason, null);
  const reopened = createReadModel({ dataDir, clock: () => now });
  assert.deepEqual(reopened.historyContinuity(), { ...emptyContinuity(10), intervals });
  assert.deepEqual(reopened.feeds().history.value.points.map(p => p.t), [...times, now]);
  atomicWrite(file, { ...emptyContinuity(9), intervals }, 4096);
  assert.deepEqual(createReadModel({ dataDir }).historyContinuity(), emptyContinuity(10));
});
