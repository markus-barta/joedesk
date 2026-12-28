import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { join } from 'node:path';
import { CONTRACTS, validateContract } from '../contracts/index.mjs';
import { panelStates } from '../contracts/panel-state.mjs';
import { emptyContinuity, validContinuity } from '../public/joe/history-continuity.js';
import release from '../release.json' with { type: 'json' };
import valid from '../fixtures/valid.json' with { type: 'json' };
import { boardStoreFactory } from './board-http-fixture.mjs';
import { atomicWrite, readJson } from '../server/storage.mjs';
import { openHistoryContinuity } from '../server/history-continuity.mjs';
import { createReadModel } from '../server/read-model.mjs';
import { healthProjection } from '../server/health.mjs';
import { appendHistory, compactHistory, historyEnvelope, historyPoint, historyRead, measureHistory,
  HISTORY_CAP, HISTORY_POINTS, storedHistory, validateHistory } from '../server/history.mjs';
import { ACCOUNT_HISTORY_CAP, ACCOUNT_HISTORY_FORMAT, appendAccountClose, appendAccountHistory, compactAccountPoints,
  emptyAccountCloses, emptyAccountHistory, validateAccountHistory, validateAccountCloses } from '../server/account-history.mjs';
import { immutableJson, openAccountStore } from '../server/account-store.mjs';

const dirFor = boardStoreFactory('joed-history-safety-');
const accountName = 'account-history-state.json';
const start = Date.parse(valid.data.receivedAt);
const at = seconds => new Date(start + seconds * 1000).toISOString();
const eur = amount => ({ amount, currency: 'EUR' });
const point = t => ({ t, desks: { joe: { money: { equity: eur('1') } } }, totals: {} });
const account = observedAt => ({ observedAt, equity: eur('2'), cash: eur('-0.00000001') });
function snapshot(seconds, seq = 101 + seconds) {
  const value = structuredClone(valid.data);
  delete value.receivedAt;
  value.generatedAt = value.safety.gateway.checkedAt = value.brokerAccount.observedAt = at(seconds);
  value.seq = seq;
  return value;
}
function series(points) {
  const value = { schema: CONTRACTS.contracts.history, seq: 7, points,
    generatedAt: points.at(-1).t, receivedAt: points.at(-1).t };
  measureHistory(value);
  return value;
}
const encode = value => JSON.stringify(historyEnvelope(value));
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const accountStore = file => openAccountStore({ file, format: ACCOUNT_HISTORY_FORMAT, cap: ACCOUNT_HISTORY_CAP,
  empty: emptyAccountHistory, validate: validateAccountHistory, clock: () => at(0) });
const add = t => previous => ({ ...previous, generatedAt: t, receivedAt: t,
  points: [...previous.points, { t, account: account(t) }] });

test('stale account writers reload newer bytes and never quarantine a repaired file', t => {
  const file = join(dirFor(t), accountName);
  const a = accountStore(file), b = accountStore(file);
  a.append(add(at(0)));
  b.append(add(at(1)));
  assert.deepEqual(b.view().points.map(p => p.t), [at(0), at(1)]);
  const healthy = fs.readFileSync(file);
  fs.writeFileSync(file, '{"format":');
  const repair = accountStore(file);
  fs.writeFileSync(file, healthy);
  repair.append(add(at(2)));
  assert.deepEqual(read(file).value.points.map(p => p.t), [at(0), at(1), at(2)]);
  assert.equal(repair.view().reason, null);
  assert.equal(fs.existsSync(file + '.discontinuity.json'), false);
  a.append(previous => {
    b.append(add(at(3)));
    return add(at(4))(previous);
  });
  assert.equal(a.view().reason, 'history_write_failed');
  assert.equal(read(file).value.points.at(-1).t, at(3));
});

test('both account paths, including a journal alone, are ambiguous and cannot fork the recording', t => {
  for (const journalOnly of [false, true]) {
    const dataDir = dirFor(t), file = join(dataDir, accountName), alias = join(dataDir, 'account-history.json');
    accountStore(alias).append(add(at(0)));
    if (journalOnly) fs.writeFileSync(file + '.discontinuity.json', JSON.stringify({
      at: at(1), reason: 'contract_invalid', preservedAs: accountName + '.damaged-' + at(1) }));
    else accountStore(file).append(add(at(1)));
    const bytes = fs.readFileSync(alias);
    const model = createReadModel({ dataDir, clock: () => at(3) });
    assert.equal(model.accountHistory().reason, 'contract_invalid');
    assert.equal(model.accept(snapshot(3)).ok, true);
    assert.deepEqual(fs.readFileSync(alias), bytes);
    assert.equal(fs.existsSync(file), !journalOnly);
    if (!journalOnly) assert.equal(read(file).value.points.length, 1);
    assert.equal(model.accountHistory().dailyCloses.days.length, 1);
    assert.equal(model.feeds().history.reason, null);
  }
});

test('a late preservation collision cannot replace old damage, including across journal retries', t => {
  const dataDir = dirFor(t), file = join(dataDir, accountName);
  fs.writeFileSync(file, 'partial original');
  let now = at(0);
  const occupied = file + '.damaged-' + now;
  const model = createReadModel({ dataDir, clock: () => now, write(target, ...args) {
    atomicWrite(target, ...args);
    if (target === file + '.discontinuity.json' && now === at(0)) fs.writeFileSync(occupied, 'prior damage');
  } });
  assert.equal(model.accept(snapshot(0)).ok, true);
  assert.equal(model.accountHistory().reason, 'history_write_failed');
  assert.equal(fs.readFileSync(occupied, 'utf8'), 'prior damage');
  assert.equal(fs.readFileSync(file, 'utf8'), 'partial original');
  now = at(1);
  assert.equal(model.accept(snapshot(1)).ok, true);
  const marker = model.accountHistory().discontinuity;
  assert.equal(marker.at, at(0));
  assert.equal(fs.readFileSync(join(dataDir, marker.preservedAs), 'utf8'), 'partial original');
  assert.equal(fs.readFileSync(occupied, 'utf8'), 'prior damage');
  assert.deepEqual(read(file).discontinuity, marker);
});

test('stale models cannot roll back data, results or history already committed by a different writer', t => {
  const dataDir = dirFor(t), options = { dataDir, clock: () => at(10) };
  const old = createReadModel(options), current = createReadModel(options);
  const result = structuredClone(valid.results);
  delete result.receivedAt;
  result.generatedAt = at(2);
  assert.equal(current.accept(snapshot(2)).ok, true);
  assert.equal(current.acceptResults(result).ok, true);
  assert.deepEqual(old.accept(snapshot(1)), { ok: false, status: 503, reason: 'refresh_failed' });
  assert.equal(old.accept({ schema: 'invalid' }).status, 503);
  assert.deepEqual(old.acceptResults({ ...result, seq: result.seq + 1 }), { ok: false, status: 503, reason: 'refresh_failed' });
  const cold = createReadModel(options);
  assert.equal(cold.feeds().data.value.seq, 103);
  assert.equal(cold.feeds().data.reason, null);
  assert.equal(cold.feeds().results.value.seq, result.seq);
  assert.equal(cold.feeds().results.reason, null);
  const file = join(dataDir, 'history-state.json');
  const restored = series([point(at(0)), point(at(2))]);
  fs.writeFileSync(file, encode(restored));
  const evidence = fs.readFileSync(join(dataDir, 'history-continuity.json'));
  assert.equal(cold.accept(snapshot(3)).historyReason, 'history_write_failed');
  assert.deepEqual(read(file).value, restored);
  assert.deepEqual(fs.readFileSync(join(dataDir, 'history-continuity.json')), evidence);
});

test('a missing hot account file cannot restart an already recorded series from empty', t => {
  const file = join(dirFor(t), accountName), store = accountStore(file);
  store.append(add(at(0)));
  fs.renameSync(file, file + '.moved');
  store.append(add(at(1)));
  assert.equal(fs.existsSync(file), false);
  assert.equal(store.view().reason, 'history_write_failed');
  assert.deepEqual(store.view().points.map(p => p.t), [at(0)]);
  fs.renameSync(file + '.moved', file);
  store.append(add(at(2)));
  assert.equal(store.view().reason, null);
  assert.deepEqual(read(file).value.points.map(p => p.t), [at(0), at(2)]);
});

test('transient startup I/O failures do not reset existing sequences or mark good account bytes damaged', t => {
  const dataDir = dirFor(t);
  const model = createReadModel({ dataDir, clock: () => at(1) });
  assert.equal(model.accept(snapshot(1)).ok, true);
  const open = fs.openSync;
  const failures = new Map([['data-state.json', 'EIO'], ['history-state.json', 'ENOENT'], [accountName, 'ENOENT']]
    .map(([name, code]) => [join(dataDir, name), code]));
  t.mock.method(fs, 'openSync', function(file, ...args) {
    const code = failures.get(file);
    if (failures.delete(file)) throw Object.assign(new Error('transient'), { code });
    return open.call(this, file, ...args);
  });
  const cold = createReadModel({ dataDir, clock: () => at(2) });
  assert.equal(cold.feeds().data.value.seq, 102);
  assert.equal(cold.feeds().history.value.seq, 1);
  assert.equal(cold.accountHistory().reason, 'history_write_failed');
  assert.equal(cold.accept(snapshot(2)).ok, true);
  assert.equal(cold.accountHistory().reason, null);
  assert.deepEqual(cold.accountHistory().points.map(p => p.t), [at(1), at(2)]);
  assert.equal(cold.feeds().history.value.points.length, 2);
  assert.equal(fs.readdirSync(dataDir).some(name => name.includes('.damaged-')), false);
});

test('read snapshots are immutable across appends, including nested amounts, cells and daily closes', t => {
  const dataDir = dirFor(t), model = createReadModel({ dataDir, clock: () => at(5) });
  const incoming = snapshot(1);
  assert.equal(model.accept(incoming).ok, true);
  const prior = model.accountHistory(), history = model.feeds().history.value;
  const fleet = structuredClone(valid['fleet-config']);
  assert.ok(model.observeFleet(fleet).ok);
  fleet.rev = 'fc-999999';
  assert.equal(model.feeds()['fleet-config'].value.rev, valid['fleet-config'].rev);
  for (const amount of [prior.points[0].account.equity, prior.dailyCloses.days[0].equity,
    history.points[0].desks.j.money.equity, model.feeds().data.value.totals.equity,
    model.panels().paperAccount.value]) {
    assert.throws(() => { amount.amount = '10'; }, TypeError);
  }
  assert.throws(() => history.points.pop(), TypeError);
  assert.throws(() => prior.points.splice(0), TypeError);
  assert.equal(model.accept(snapshot(2)).ok, true);
  assert.equal(prior.points.length, 1);
  assert.equal(history.points.length, 1);
  assert.equal(prior.dailyCloses.days[0].t, at(1));
  assert.equal(model.accountHistory().dailyCloses.days[0].t, at(2));
  assert.strictEqual(model.feeds().history.value.points[0], history.points[0]);
  assert.deepEqual(createReadModel({ dataDir }).accountHistory(), model.accountHistory());
});

function reopenHistory(t, value, now = at(4)) {
  const dataDir = dirFor(t), file = join(dataDir, 'history-state.json'), bytes = encode(value);
  fs.writeFileSync(file, bytes, { mode: 0o600 });
  const model = createReadModel({ dataDir, clock: () => now });
  assert.equal(fs.readFileSync(file, 'utf8'), bytes);
  return { dataDir, file, bytes, model };
}

test('reopened History shares frozen bodies only within one store and appends independently', t => {
  const incoming = snapshot(4);
  const selected = panelStates({ data: { value: { ...incoming, receivedAt: at(4) } } }, at(4));
  const body = historyPoint(incoming, selected);
  const value = series([0, 1, 2].map(i => ({ ...structuredClone(body), t: at(i) })));
  const { model, file, bytes, dataDir } = reopenHistory(t, value);
  const other = reopenHistory(t, value);
  const { value: prior, reason } = model.feeds().history;
  assert.equal(reason, null);
  assert.equal(encode(prior), bytes);
  assert.equal(new Set(prior.points).size, 3);
  function checkFrozen(record) {
    assert.ok(Object.isFrozen(record));
    for (const child of Object.values(record)) if (child && typeof child === 'object') checkFrozen(child);
  }
  checkFrozen(prior);
  for (const key of ['desks', 'totals']) {
    assert.strictEqual(prior.points[0][key], prior.points[1][key]);
    assert.strictEqual(prior.points[1][key], prior.points[2][key]);
    assert.notStrictEqual(prior.points[0][key], other.model.feeds().history.value.points[0][key]);
  }
  assert.throws(() => { prior.points[1].desks.j.money.equity.amount = '99'; }, TypeError);
  assert.throws(() => { prior.points[2].totals.equity.amount = '99'; }, TypeError);
  const expected = appendHistory(value, incoming, selected, at(4));
  assert.equal(model.accept(incoming).historyReason, null);
  const next = model.feeds().history.value;
  assert.equal(next.seq, prior.seq + 1);
  assert.equal(next.points.length, 4);
  assert.strictEqual(next.points[2], prior.points[2]);
  assert.deepEqual(next.points[3], body);
  assert.notStrictEqual(next.points[3].desks, prior.points[2].desks);
  assert.notStrictEqual(next.points[3].totals, prior.points[2].totals);
  assert.equal(encode(prior), bytes);
  assert.equal(fs.readFileSync(other.file, 'utf8'), bytes);
  assert.equal(fs.readFileSync(file, 'utf8'), encode(expected));
  const cold = createReadModel({ dataDir }).feeds().history.value;
  assert.equal(encode(cold), encode(next));
  assert.strictEqual(cold.points[3].desks, cold.points[2].desks);
});

test('reopened History splits sparse runs on exact nested values, missing fields and key order', t => {
  const flat = point(at(0)), desk = flat.desks.joe;
  desk.historyBasis = 'joe.paper.v2';
  desk.accounting = { periodStart: at(0), method: 'execution-fifo-net-current-fx', detail: '€ one' };
  desk.money.equity.fx = { base: 'USD', quote: 'EUR', rate: '1', source: 'fixture', observedAt: at(0) };
  desk.money.dayPnl = null;
  desk.money.reasons = { dayPnl: 'sod_missing' };
  flat.totals = { equity: null, reasons: { equity: 'source_unavailable' } };
  for (const change of [
    p => { p.desks.joe.money.equity.amount = '1.0'; },
    p => { p.desks.joe.money.equity.fx.rate = '1.00000001'; },
    p => { p.desks.joe.money.reasons.dayPnl = 'position_stale'; },
    p => { delete p.desks.joe.money.dayPnl; },
    p => { p.desks.joe.historyBasis = 'joe.paper.v3'; },
    p => { p.desks.joe.accounting.detail = '€ two'; },
    p => { p.totals.reasons.equity = 'family_projection_unavailable'; },
    p => { p.totals = { reasons: p.totals.reasons, equity: null }; },
    p => { delete p.t; p.t = at(2); },
  ]) {
    const points = Array.from({ length: 5 }, (_, i) => ({ ...structuredClone(flat), t: at(i) }));
    change(points[2]);
    const { model, bytes } = reopenHistory(t, series(points));
    const { value, reason } = model.feeds().history;
    assert.equal(reason, null);
    assert.equal(encode(value), bytes);
    const [a, b, changed, c, d] = value.points;
    for (const key of ['desks', 'totals']) {
      assert.strictEqual(a[key], b[key]);
      assert.notStrictEqual(b[key], changed[key]);
      assert.notStrictEqual(changed[key], c[key]);
      assert.notStrictEqual(b[key], c[key]);
      assert.strictEqual(c[key], d[key]);
    }
  }
});

test('reopened History rejects damaged runs and wrong sizes like the original validator', t => {
  function rejected(value, message) {
    const { model, file, bytes } = reopenHistory(t, value);
    assert.throws(() => storedHistory(immutableJson(JSON.parse(bytes))), { message });
    assert.deepEqual(model.feeds().history, { value: null, reason: 'history_write_failed' });
    assert.equal(model.accept(snapshot(4)).historyReason, 'history_write_failed');
    assert.equal(fs.readFileSync(file, 'utf8'), bytes);
  }
  for (const damage of [
    p => { p.t = at(1); },
    p => { p.t = at(0); },
    p => { p.t = at(2).replace('.000Z', 'Z'); },
    p => { p.extra = null; },
    p => { delete p.totals; },
    p => { p.totals = []; },
    p => { p.totals.equity = eur('1'); },
    p => { p.desks.joe.money.equity.amount = 1; },
    p => { p.desks.joe.money.equity.currency = 'USD'; },
    p => { p.desks.joe.money.equity.extra = null; },
  ]) {
    const points = Array.from({ length: 5 }, (_, i) => point(at(i)));
    damage(points[2]);
    rejected(series(points), 'history_write_failed');
  }
  const flat = series([0, 1, 2].map(i => point(at(i))));
  rejected({ ...flat, sizeBytes: flat.sizeBytes + 1 }, 'contract_invalid');
  rejected({ ...flat, sizeBytes: -1 }, 'history_write_failed');
  rejected({ ...flat, sizeBytes: HISTORY_CAP + 1 }, 'history_size_limit');
});

test('reopened History preserves the v3 projection and continuity across a validation batch', t => {
  const points = Array.from({ length: 10000 }, (_, i) => {
    const row = point(at(i));
    row.desks.joe.money.equity.amount = String(i);
    return row;
  });
  points.push(point(at(14400)), point(at(18000)), point(at(21600)));
  const { model, bytes } = reopenHistory(t, series(points), points.at(-1).t);
  const stored = immutableJson(JSON.parse(bytes));
  assert.equal(stored.format, 'joedesk.history-store.v3');
  const expected = historyRead(storedHistory(stored));
  const { value, reason } = model.feeds().history;
  assert.equal(reason, null);
  assert.equal(historyEnvelope(value).format, 'joedesk.history-store.v2');
  assert.equal(encode(value), encode(expected.value));
  assert.deepEqual(model.historyContinuity(), expected.continuity);
  assert.strictEqual(value.points.at(-1).desks, value.points.at(-3).desks);
  assert.strictEqual(value.points.at(-1).totals, value.points.at(-3).totals);
});

test('stale sequence and orphan claims cannot attach to a newly arriving timestamp', () => {
  const value = series([point(at(0)), point(at(3600))]);
  const fresh = snapshot(7200), selected = panelStates({ data: { value: { ...fresh, receivedAt: at(7200) } } }, at(7200));
  const proof = [at(0), at(3600)];
  for (const seq of [6, 7]) {
    const claims = { ...emptyContinuity(seq), intervals: [proof, [at(3600), at(7200)]] };
    const expected = seq === 7 ? [proof] : [];
    assert.deepEqual(historyRead(value, claims).continuity.intervals, expected);
    assert.equal(appendHistory(value, fresh, selected, at(7200), claims).seq, 8);
    assert.deepEqual(claims, { ...emptyContinuity(8), intervals: expected });
  }
});

test('compaction proves exact 20-minute steps on both sides of a one-millisecond overrun', () => {
  const base = Date.parse('2026-10-14T08:00:00.000Z'), interval = 20 * 60000;
  const times = Array.from({ length: 6 }, (_, i) => new Date(base + i * interval + (i >= 3 ? 1 : 0)).toISOString());
  const rows = times.map(point);
  const compact = compactHistory(rows);
  assert.deepEqual(compact.points, [rows[0], rows[2], rows[3], rows[5]]);
  assert.deepEqual(compact.intervals, [[times[0], times[2]], [times[3], times[5]]]);
  const proof = { ...emptyContinuity(7), intervals: compact.intervals };
  assert.deepEqual(compactHistory(compact.points, { continuity: proof }), compact);
  assert.deepEqual(compactHistory(compact.points).intervals, []);
});

for (const stage of ['history', 'sidecar-sync', 'restore']) test('history proof remains consistent after failed ' + stage, t => {
  const dataDir = dirFor(t), file = join(dataDir, 'history-state.json'), sidecar = join(dataDir, 'history-continuity.json');
  const value = series([point(at(0)), point(at(3600))]);
  const claims = { ...emptyContinuity(7), intervals: [[at(0), at(3600)]] };
  fs.writeFileSync(file, encode(value));
  fs.writeFileSync(sidecar, JSON.stringify(claims));
  let fail = true;
  const model = createReadModel({ dataDir, clock: () => at(7201), write(target, body, ...args) {
    if (fail && (target === file || (target === sidecar && body.historySeq === 7 && stage === 'restore'))) throw new Error('disk');
    atomicWrite(target, body, ...args);
    if (fail && target === sidecar && stage === 'sidecar-sync' && body.historySeq === 8)
      throw Object.assign(new Error('sync'), { committed: true });
  } });
  assert.equal(model.accept(snapshot(7200)).historyReason, 'history_write_failed');
  assert.deepEqual(read(file).value, value);
  const expected = stage === 'restore' ? emptyContinuity(7) : claims;
  assert.deepEqual(model.historyContinuity(), expected);
  assert.deepEqual(createReadModel({ dataDir }).historyContinuity(), expected);
  fail = false;
  assert.equal(model.accept(snapshot(7201)).historyReason, null);
  assert.deepEqual(model.historyContinuity(), { ...expected, historySeq: 8 });
});

test('short thinned pairs cannot crowd a long proven interval out of the sidecar', () => {
  const points = [point(at(0)), point(at(3600))];
  const proof = [points[0].t, points[1].t], preserve = new Set([proof[1]]);
  for (let i = 1; i <= 20200; i++) {
    points.push(point(at(3600 + i)));
    if (!(i % 2)) preserve.add(points.at(-1).t);
  }
  const compact = compactHistory(points, { preserve, continuity: { ...emptyContinuity(7), intervals: [proof] } });
  assert.ok(validContinuity({ ...emptyContinuity(7), intervals: compact.intervals }));
  assert.deepEqual(compact.intervals, [proof]);
});

test('a byte-limited sparse page keeps the largest measured UTF-8 suffix with independent missing desks', () => {
  // Only the date and reporting desk vary. The independent contract check
  // below still walks the full projected page, including every UTF-8 field.
  const bodies = ['joel', 'joe'].map(key => ({ desks: { [key]: { accounting: {
    detail: '界'.repeat(240), periodStart: at(0), method: 'execution-fifo-net-current-fx',
  }, money: { equity: eur('1.00000001') } } }, totals: {} }));
  const points = immutableJson(Array.from({ length: 9500 }, (_, i) => ({ t: at(i * 86400), ...bodies[i % 2] })));
  const stored = immutableJson(series(points));
  assert.equal(historyEnvelope(stored).format, 'joedesk.history-store.v3');
  const { value, continuity } = historyRead(stored, emptyContinuity(stored.seq));
  assert.equal(value.reason, 'history_size_limit');
  assert.ok(validateContract('history', value).ok);
  assert.equal(value.sizeBytes, Buffer.byteLength(encode(value)));
  assert.ok(value.sizeBytes <= CONTRACTS.limits.history);
  assert.equal(value.points.at(-1), points.at(-1));
  const extra = { ...value, points: points.slice(-value.points.length - 1) };
  assert.ok(measureHistory(extra) > CONTRACTS.limits.history);
  assert.equal(extra.sizeBytes, Buffer.byteLength(encode(extra)));
  assert.equal(stored.points.length, points.length);
  assert.equal(stored.reason, undefined);
  assert.deepEqual(continuity, emptyContinuity(stored.seq));
});

test('cached rows still enforce ordering and size, and mutable imports always revalidate', t => {
  const model = createReadModel({ dataDir: dirFor(t), clock: () => at(4) });
  for (let i = 1; i <= 3; i++) assert.ok(model.accept(snapshot(i)).ok);
  const h = model.feeds().history.value, a = model.accountHistory();
  assert.equal(validateHistory(h), h);
  assert.throws(() => validateHistory({ ...h, points: [h.points[1], h.points[0]] }), /history_write_failed/);
  assert.throws(() => validateHistory({ ...h, seq: 0 }), /history_write_failed/);
  assert.throws(() => validateHistory({ ...h, sizeBytes: -1 }), /history_write_failed/);
  const changed = structuredClone(historyEnvelope(h));
  assert.equal(storedHistory(changed), changed.value);
  changed.value.points[1].desks.j.money.equity.currency = 'USD';
  assert.throws(() => storedHistory(changed), /history_write_failed/);
  const base = { ...emptyAccountHistory(), generatedAt: at(4), receivedAt: at(4), points: a.points };
  assert.equal(validateAccountHistory(base), base);
  const mutable = structuredClone(base);
  assert.equal(validateAccountHistory(mutable), mutable);
  mutable.points[1].account.equity.amount = '01';
  assert.throws(() => validateAccountHistory(mutable), /contract_invalid/);
  assert.throws(() => validateAccountHistory({ ...base, receivedAt: at(5) }), /contract_invalid/);
  assert.throws(() => validateAccountHistory({ ...base, points: a.points.toReversed() }), /contract_invalid/);
  assert.throws(() => validateAccountHistory({ ...base, generatedAt: at(-3), receivedAt: at(-3) }), /contract_invalid/);
  const days = { ...emptyAccountCloses(), days: a.dailyCloses.days };
  assert.equal(validateAccountCloses(days), days);
  assert.throws(() => validateAccountCloses({ ...days, days: [...days.days, ...days.days] }), /contract_invalid/);
});

test('sparse account baselines batch repeat compaction and insert delayed exact closes without filling gaps', () => {
  const points = Array.from({ length: 10000 }, (_, i) => {
    const t = at((i - 10000) * 86400);
    return { t, account: account(t) };
  });
  // The recorder freezes the baseline and each successful append. Reuse
  // those rows while still exercising both sides of the hourly trigger.
  let value = immutableJson({ ...emptyAccountHistory(), generatedAt: at(0), receivedAt: at(0), points });
  for (const i of [1, 2, 3, 4, 3601]) {
    const sample = { ...snapshot(i), receivedAt: at(i) };
    value = immutableJson(appendAccountHistory(value, sample, panelStates({ data: { value: sample } }, at(i)), at(i)));
    if (i === 4) assert.equal(value.points.length, 10004);
  }
  assert.ok(value.points.length < 10005);
  assert.deepEqual(value.points.slice(0, 10000), points);
  let daily = emptyAccountCloses();
  const times = [1, -3, 4, -1].map(day => at(day * 86400));
  for (const t of times) daily = appendAccountClose(daily, t, account(t));
  assert.deepEqual(daily.days.map(day => day.t), times.toSorted());
  assert.equal(appendAccountClose(daily, times[1], account(times[1])), daily);
});

test('malformed progression cannot make a partial receipt fresh or renew a gateway after restart', t => {
  const now = at(5), dataDir = dirFor(t), model = createReadModel({ dataDir, clock: () => now });
  assert.ok(model.accept(snapshot(4)).ok);
  const feeds = model.feeds(), file = join(dataDir, 'data-state.json'), saved = read(file);
  for (const progress of [{ checkedAt: at(5) }, { advancedAt: at(6) }, { initialAgeMs: 1 }, { initialAgeMs: -1 }]) {
    fs.writeFileSync(file, JSON.stringify({ ...saved, gatewayProgress: { ...saved.gatewayProgress, ...progress } }));
    const bytes = fs.readFileSync(file), cold = createReadModel({ dataDir, clock: () => at(10) });
    assert.equal(cold.hasData(), false);
    assert.equal(cold.panels().gateway.reason, 'contract_invalid');
    const health = healthProjection(cold, release, at(10));
    assert.deepEqual(health.gateway, { confirmed: false, checkAgeSeconds: null, reason: 'contract_invalid' });
    assert.equal(health.feeds.history.state, 'fresh');
    assert.equal(cold.accept(snapshot(6)).status, 503);
    assert.deepEqual(fs.readFileSync(file), bytes);
  }
  for (const generatedAdvancedAt of [null, 'invalid', at(6)]) {
    const health = healthProjection({ feeds: () => ({ ...feeds, data: { ...feeds.data, generatedAdvancedAt } }),
      panels: () => ({ gateway: { ageSeconds: 0 } }) }, release, at(10));
    assert.equal(health.feeds.data.reason, 'contract_invalid');
    assert.equal(health.gateway.confirmed, false);
  }
  const retained = healthProjection({ feeds: () => feeds, panels: () => ({ gateway: { retained: true, ageSeconds: 0 } }) }, release, now);
  assert.equal(retained.gateway.confirmed, false);
});

test('corrupt last-good cells fail closed before an outage can project them', t => {
  const dataDir = dirFor(t), file = join(dataDir, 'data-state.json');
  const model = createReadModel({ dataDir, clock: () => at(2) });
  assert.equal(model.accept(snapshot(1)).ok, true);
  const original = read(file);
  for (const [name, patch] of [
    ['paperAccount', { value: { amount: '1', currency: 'USD' } }],
    ['desks.j.equity', { value: eur('not money') }],
    ['desks.j.dayPnl', { valueObservedAt: '2026-02-31' }],
    ['today.dayPnl', { valueSource: { untrusted: true } }],
    ['positions', { value: [{}] }], ['kept', { value: 'bad' }],
    ['halt', { value: 0 }], ['gateway', { value: {} }],
    ['paperCash', { value: null, valueReceivedAt: at(1) }],
  ]) {
    const saved = structuredClone(original);
    Object.assign(saved.cells[name], patch);
    fs.writeFileSync(file, JSON.stringify(saved));
    const restarted = createReadModel({ dataDir, clock: () => at(3) });
    assert.equal(restarted.feeds().data.reason, 'contract_invalid', name);
    assert.equal(restarted.accept(snapshot(3)).status, 503);
    assert.equal(restarted.feeds().history.reason, null);
    assert.deepEqual(read(file), saved);
  }
});

test('repeated projections reuse immutable civil dates and refresh mutable bookkeeping boundaries', t => {
  const dataDir = dirFor(t), model = createReadModel({ dataDir, clock: () => at(100) });
  for (let i = 0; i < 6; i++) assert.ok(model.accept(snapshot(i)).ok);
  const points = model.feeds().history.value.points;
  const formatter = t.mock.method(Intl.DateTimeFormat.prototype, 'formatToParts');
  const first = compactHistory(points);
  assert.ok(formatter.mock.callCount() <= points.length);
  formatter.mock.resetCalls();
  assert.deepEqual(compactHistory(points), first);
  assert.equal(formatter.mock.callCount(), 0);
  formatter.mock.restore();
  const mutable = structuredClone(points);
  const before = compactHistory(mutable);
  mutable[3].desks.j.historyBasis = 'cut';
  const after = compactHistory(mutable);
  assert.ok(before.points.length < after.points.length);
  assert.deepEqual(after.points, [mutable[0], mutable[2], mutable[3], mutable[4], mutable[5]]);
});

test('invalid rejection documents do not appear as healthy data feeds', t => {
  const dataDir = dirFor(t), file = join(dataDir, 'feed-rejections.json');
  const model = createReadModel({ dataDir, clock: () => at(2) });
  assert.ok(model.accept(snapshot(1)).ok);
  for (const malformed of [0, false, [], '']) {
    fs.writeFileSync(file, JSON.stringify(malformed));
    const restarted = createReadModel({ dataDir, clock: () => at(3) });
    assert.equal(restarted.feeds().data.reason, 'contract_invalid');
    assert.equal(healthProjection(restarted, release, at(3)).gateway.confirmed, false);
    assert.equal(restarted.feeds().history.reason, null);
  }
});

test('a later success clears a rejection whose rename committed before a sync failure', t => {
  const dataDir = dirFor(t), target = join(dataDir, 'feed-rejections.json');
  let fail = true;
  const model = createReadModel({ dataDir, clock: () => at(4), write(file, ...args) {
    atomicWrite(file, ...args);
    if (fail && file === target) throw Object.assign(new Error('sync failure'), { committed: true });
  } });
  assert.equal(model.accept(snapshot(1)).ok, true);
  assert.equal(model.accept({ schema: 'invalid' }).reason, 'refresh_failed');
  assert.equal(read(target).data, 'schema_unsupported');
  fail = false;
  assert.equal(model.accept(snapshot(2)).ok, true);
  assert.deepEqual(read(target), {});
  assert.equal(createReadModel({ dataDir }).feeds().data.reason, null);
});

test('UTF-8 byte caps include the last byte and invalid limits never start a replacement', () => {
  const dir = dirFor(), file = join(dir, 'value.json'), value = { label: '€界' };
  const bytes = Buffer.byteLength(JSON.stringify(value));
  atomicWrite(file, value, bytes);
  assert.deepEqual(readJson(file, bytes), value);
  for (const limit of [0, bytes - 1, NaN, Infinity, -1, 0.5]) {
    assert.throws(() => readJson(file, limit), /storage_limit|storage_size_limit/);
    assert.throws(() => atomicWrite(file, { label: 'abcdefg' }, limit), /storage_limit|storage_size_limit/);
  }
  assert.deepEqual(readJson(file, bytes), value);
  assert.deepEqual(fs.readdirSync(dir), ['value.json']);
});

test('failed staging cleans only its own file and a concurrent repair wins over a pending write', t => {
  const dir = dirFor(), file = join(dir, 'value.json');
  atomicWrite(file, { seq: 1 }, 100);
  const write = fs.writeFileSync;
  for (const [method, fault, message] of [
    ['fstatSync', () => { throw new Error('device'); }, /device/],
    ['fchmodSync', () => { throw new Error('mode'); }, /mode/],
    ['writeFileSync', fd => write(fd, '{"seq":'), /storage_changed/],
  ]) {
    const mock = t.mock.method(fs, method, fault, { times: 1 });
    assert.throws(() => atomicWrite(file, { seq: 2 }, 100), message);
    mock.mock.restore();
    assert.deepEqual(fs.readdirSync(dir), ['value.json']);
    assert.deepEqual(readJson(file, 100), { seq: 1 });
  }
  const sync = fs.fsyncSync, repair = join(dir, 'repair.json');
  atomicWrite(repair, { seq: 3 }, 100);
  t.mock.method(fs, 'fsyncSync', fd => {
    sync(fd);
    assert.deepEqual(readJson(file, 100), { seq: 1 });
    fs.renameSync(repair, file);
  }, { times: 1 });
  assert.throws(() => atomicWrite(file, { seq: 2 }, 100), { code: 'ESTALE' });
  assert.deepEqual(readJson(file, 100), { seq: 3 });
  assert.deepEqual(fs.readdirSync(dir), ['value.json']);
  atomicWrite(file, { seq: 4 }, 100);
  assert.deepEqual(readJson(file, 100), { seq: 4 });
});

test('a concurrent truncation is an I/O failure and a stable partial body is invalid JSON', t => {
  const file = join(dirFor(), 'value.json');
  atomicWrite(file, { seq: 1 }, 100);
  const read = fs.readSync;
  t.mock.method(fs, 'readSync', (fd, buffer, offset, length, position) => {
    const n = read(fd, buffer, offset, Math.min(3, length), position);
    fs.truncateSync(file, n);
    return n;
  }, { times: 1 });
  assert.throws(() => readJson(file, 100), { code: 'EIO', message: 'storage_changed' });
  assert.throws(() => readJson(file, 100), SyntaxError);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"s');
});

test('unclassified account read failures retry without ever quarantining a healthy recording', t => {
  const dir = dirFor(), file = join(dir, accountName);
  accountStore(file).append(add(at(0)));
  const original = fs.readFileSync(file);
  const fault = t.mock.method(fs, 'readSync', () => { throw new Error('device unavailable'); });
  const store = accountStore(file);
  assert.equal(store.view().reason, 'history_write_failed');
  store.append(add(at(1)));
  fault.mock.restore();
  assert.deepEqual(fs.readdirSync(dir), [accountName]);
  assert.deepEqual(fs.readFileSync(file), original);
  store.append(add(at(2)));
  assert.equal(store.view().reason, null);
  assert.deepEqual(read(file).value.points.map(p => p.t), [at(0), at(2)]);
});

test('short reads of a truncated future account header preserve escaped JSON format names', t => {
  const dir = dirFor(), file = join(dir, accountName);
  const body = Buffer.from('{"for\\u006dat":"joedesk.account-history.v\\u0032","value":{"points":[');
  fs.writeFileSync(file, body);
  const read = fs.readSync;
  t.mock.method(fs, 'readSync', (fd, buffer, offset, length, position) =>
    read(fd, buffer, offset, Math.min(3, length), position));
  const store = accountStore(file);
  assert.equal(store.view().reason, 'store_version_unsupported');
  store.append(add(at(0)));
  assert.equal(store.view().reason, 'store_version_unsupported');
  assert.deepEqual(fs.readdirSync(dir), [accountName]);
  assert.deepEqual(fs.readFileSync(file), body);
});

test('account recovery never unlinks a repair made during the preservation flush', t => {
  const dir = dirFor(), file = join(dir, accountName), repair = join(dir, 'restored');
  accountStore(repair).append(add(at(0)));
  const healthy = fs.readFileSync(repair);
  fs.writeFileSync(file, '{"format":');
  const store = accountStore(file), sync = fs.fsyncSync, backup = file + '.damaged-' + at(0);
  t.mock.method(fs, 'fsyncSync', fd => {
    sync(fd);
    if (fs.existsSync(backup) && fs.existsSync(repair)) fs.renameSync(repair, file);
  });
  store.append(add(at(1)));
  assert.equal(store.view().reason, 'history_write_failed');
  assert.deepEqual(fs.readFileSync(file), healthy);
  assert.equal(fs.readFileSync(backup, 'utf8'), '{"format":');
  store.append(add(at(2)));
  assert.deepEqual(read(file).value.points.map(p => p.t), [at(0), at(2)]);
  assert.equal(read(file).discontinuity.preservedAs, accountName + '.damaged-' + at(0));
});

test('reentrant updates cannot replace an inner commit built from the same starting rows', () => {
  const file = join(dirFor(), accountName), store = accountStore(file);
  store.append(add(at(0)));
  store.append(previous => {
    store.append(add(at(1)));
    return add(at(2))(previous);
  });
  assert.equal(store.view().reason, 'history_write_failed');
  assert.deepEqual(read(file).value.points.map(p => p.t), [at(0), at(1)]);
  store.append(add(at(3)));
  assert.deepEqual(read(file).value.points.map(p => p.t), [at(0), at(1), at(3)]);
});

test('a replaced continuity file is reread even when the previous body was valid', t => {
  const file = join(dirFor(), 'history-continuity.json');
  const current = { ...emptyContinuity(9), intervals: [[at(0), at(6000)]] };
  atomicWrite(file, emptyContinuity(8), 1024);
  const close = fs.closeSync;
  t.mock.method(fs, 'closeSync', fd => {
    close(fd);
    atomicWrite(file, current, 1024);
  }, { times: 1 });
  assert.deepEqual(openHistoryContinuity(file), { value: current, writable: true });
  assert.deepEqual(read(file), current);
});

test('immutable flat history still checks every instant, every field and the measured size at the point cap', () => {
  const flat = point(at(0));
  const rows = immutableJson(Array.from({ length: HISTORY_POINTS }, (_, i) => ({ ...flat, t: at(i) })));
  const full = series(rows);
  assert.equal(validateHistory(full), full);
  assert.equal(full.sizeBytes, Buffer.byteLength(encode(full)));
  assert.throws(() => validateHistory({ ...full, sizeBytes: full.sizeBytes - 1 }), /history_write_failed/);
  assert.throws(() => validateHistory({ ...full, points: [...rows, point(at(HISTORY_POINTS))] }), /history_size_limit/);
  for (const patch of [{ t: '2099-02-29T00:00:00.000Z' }, { t: at(0) }, { extra: 'unexpected' },
    { desks: { joe: { money: { equity: eur('01') } } } }, { totals: { equity: eur('1') } }]) {
    const points = immutableJson([{ ...flat }, { ...flat, t: at(1), ...patch }, { ...flat, t: '2100-01-01T00:00:00.000Z' }]);
    assert.throws(() => validateHistory(series(points)), /history_write_failed/);
  }
  for (const malformed of [null, {}, { format: 'joedesk.history-store.v2', value: { points: null } }])
    assert.throws(() => storedHistory(malformed), /contract_invalid/);
});

test('sparse closes respect Vienna midnight on both DST changes and never fill intervening dates', () => {
  const times = [
    '2000-02-29T12:00:00.000Z',
    '2026-03-28T22:59:59.999Z', '2026-03-28T23:00:00.000Z',
    '2026-03-29T21:59:59.999Z', '2026-03-29T22:00:00.000Z',
    '2026-10-24T21:59:59.999Z', '2026-10-24T22:00:00.000Z',
    '2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z',
    '2026-10-25T22:59:59.999Z', '2026-10-25T23:00:00.000Z',
  ];
  const rows = immutableJson(times.map((t, i) => ({ t, account: { ...account(t), equity: eur(String(i)) } })));
  const closes = entries => entries.reduce((days, p) => appendAccountClose(days, p.t, p.account), emptyAccountCloses());
  const daily = closes(rows);
  assert.deepEqual(daily.days.map(d => [d.day, d.t]), [
    ['2000-02-29', times[0]], ['2026-03-28', times[1]], ['2026-03-29', times[3]], ['2026-03-30', times[4]],
    ['2026-10-24', times[5]], ['2026-10-25', times[9]], ['2026-10-26', times[10]],
  ]);
  assert.deepEqual(closes(rows.toReversed()), daily);
  assert.equal(closes(rows.slice(7, 9)).days[0].equity.amount, '8');
  const now = '2075-01-01T00:00:00.000Z';
  assert.deepEqual(compactAccountPoints(rows, now), rows);
  assert.deepEqual(compactHistory(times.map(point), { now }), { points: times.map(point), intervals: [] });
  const shifted = structuredClone(daily);
  shifted.days[2].cashAt = times[1];
  assert.throws(() => validateAccountCloses(shifted), /contract_invalid/);
});

test('restart checks both generation anchors at five seconds even after later transport receipts', () => {
  const dataDir = dirFor(), options = { dataDir, clock: () => at(0) };
  const model = createReadModel(options), result = structuredClone(valid.results);
  delete result.receivedAt;
  result.generatedAt = at(5);
  assert.equal(model.accept(snapshot(5)).ok, true);
  assert.equal(model.acceptResults(result).ok, true);
  for (const kind of ['data', 'results']) {
    const file = join(dataDir, kind + '-state.json'), original = read(file);
    const later = structuredClone(original);
    later.feed.value.receivedAt = at(60);
    fs.writeFileSync(file, JSON.stringify(later));
    assert.equal(createReadModel(options).feeds()[kind].reason, null);
    for (const patch of [{ generatedAdvancedAt: at(-0.001) }, { untrusted: 'extra' }]) {
      const bad = { ...later, feed: { ...later.feed, ...patch } };
      fs.writeFileSync(file, JSON.stringify(bad));
      const cold = createReadModel(options);
      assert.equal(cold.feeds()[kind].reason, 'contract_invalid');
      assert.equal(cold.feeds()[kind].value == null, true);
      assert.equal(cold.feeds()[kind === 'data' ? 'results' : 'data'].reason, null);
      assert.deepEqual(read(file), bad);
    }
    fs.writeFileSync(file, JSON.stringify(original));
  }
});

test('partial day provenance cannot be mistaken for a legacy cell set', () => {
  const dataDir = dirFor(), file = join(dataDir, 'data-state.json');
  assert.ok(createReadModel({ dataDir, clock: () => at(0) }).accept(snapshot(0)).ok);
  const original = read(file);
  for (const missing of [['valueObservedAt'], ['valueSource'], ['valueSource', 'valueObservedAt']]) {
    const broken = structuredClone(original);
    for (const field of missing) delete broken.cells['today.dayPnl'][field];
    fs.writeFileSync(file, JSON.stringify(broken));
    const cold = createReadModel({ dataDir, clock: () => at(1) });
    assert.equal(cold.feeds().data.reason, 'contract_invalid');
    assert.equal(cold.accept(snapshot(1)).status, 503);
    assert.deepEqual(read(file), broken);
  }
});

test('a write that races after validation cannot claim the newer sequence or its history', () => {
  const dataDir = dirFor(), file = join(dataDir, 'data-state.json');
  const options = { dataDir, clock: () => at(5) }, concurrent = createReadModel(options);
  let interrupted = false;
  const stale = createReadModel({ ...options, write(target, ...args) {
    if (target === file && !interrupted) {
      interrupted = true;
      assert.equal(concurrent.accept(snapshot(3)).status, 200);
    }
    atomicWrite(target, ...args);
  } });
  assert.deepEqual(stale.accept(snapshot(2)), { ok: false, status: 503, reason: 'refresh_failed' });
  assert.equal(interrupted, true);
  assert.equal(stale.hasData(), false);
  const cold = createReadModel(options);
  assert.equal(cold.feeds().data.value.seq, 104);
  assert.equal(cold.feeds().data.reason, null);
  assert.deepEqual(cold.feeds().history.value.points.map(p => p.t), [at(3)]);
  assert.deepEqual(cold.accountHistory().points.map(p => p.t), [at(3)]);
  assert.equal(fs.readdirSync(dataDir).some(name => name.endsWith('.next')), false);
});

test('a file disappearing across both startup attempts is never classified as a new empty store', t => {
  const dataDir = dirFor(), file = join(dataDir, 'data-state.json'), saved = file + '.moved';
  const options = { dataDir, clock: () => at(5) };
  assert.equal(createReadModel(options).accept(snapshot(2)).status, 200);
  const open = fs.openSync;
  let moved = false;
  t.mock.method(fs, 'openSync', (target, ...args) => {
    if (target === file && !moved) {
      moved = true;
      fs.renameSync(file, saved);
    }
    return open(target, ...args);
  });
  const cold = createReadModel(options);
  assert.equal(cold.feeds().data.reason, 'contract_invalid');
  assert.equal(cold.accept(snapshot(1)).status, 503);
  assert.equal(fs.existsSync(file), false);
  assert.equal(read(saved).feed.value.seq, 103);
});
