import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { join } from 'node:path';
import { CONTRACTS, validateContract } from '../contracts/index.mjs';
import { panelStates } from '../contracts/panel-state.mjs';
import { emptyContinuity, validContinuity } from '../public/joe/history-continuity.js';
import release from '../release.json' with { type: 'json' };
import valid from '../fixtures/valid.json' with { type: 'json' };
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { atomicWrite } from '../server/storage.mjs';
import { createReadModel } from '../server/read-model.mjs';
import { healthProjection } from '../server/health.mjs';
import { appendHistory, compactHistory, historyEnvelope, historyRead, measureHistory,
  storedHistory, validateHistory } from '../server/history.mjs';
import { ACCOUNT_HISTORY_CAP, ACCOUNT_HISTORY_FORMAT, appendAccountClose, appendAccountHistory,
  emptyAccountCloses, emptyAccountHistory, validateAccountHistory, validateAccountCloses } from '../server/account-history.mjs';
import { immutableJson, openAccountStore } from '../server/account-store.mjs';

const dirFor = t => {
  const dir = scratch('joed-history-safety-');
  t.after(() => discard(dir, 'history fixtures'));
  return dir;
};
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
  const points = Array.from({ length: 9500 }, (_, i) => {
    const key = i % 2 ? 'joe' : 'joel';
    return { t: at(i * 86400), desks: { [key]: { accounting: { detail: '界'.repeat(240), periodStart: at(0),
      method: 'execution-fifo-net-current-fx' }, money: { equity: eur('1.00000001') } } }, totals: {} };
  });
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
