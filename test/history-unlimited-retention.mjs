import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { CONTRACTS, validateContract } from '../contracts/index.mjs';
import { panelStates } from '../contracts/panel-state.mjs';
import { emptyContinuity, validContinuity } from '../public/joe/history-continuity.js';
import { boardStoreFactory } from './board-http-fixture.mjs';
import valid from '../fixtures/valid.json' with { type: 'json' };
import { createJoeServer } from '../server.mjs';
import { immutableJson } from '../server/account-store.mjs';
import { createReadModel } from '../server/read-model.mjs';
import { appendHistory, compactHistory, historyEnvelope, historyPoint, measureHistory,
  storedHistory, HISTORY_CAP, HISTORY_POINTS } from '../server/history.mjs';
import { appendAccountHistory, compactAccountPoints, emptyAccountHistory, validateAccountHistory,
  validateAccountCloses, ACCOUNT_HISTORY_CAP, ACCOUNT_HISTORY_POINTS } from '../server/account-history.mjs';
import { viennaDay } from '../time.mjs';

const day = 86400000, minute = 60000, start = Date.parse('2023-01-01T00:00:00.000Z');
const at = offset => new Date(start + offset).toISOString();
const eur = amount => ({ currency: 'EUR', amount });
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const newStore = boardStoreFactory('joed-r86-');
function snapshot(t) {
  const value = structuredClone(valid.data);
  value.safety.gateway.checkedAt = value.brokerAccount.observedAt = value.generatedAt = value.receivedAt = t;
  value.brokerAccount.cash = eur('0');
  return value;
}
const observation = (t, amount = '4.00000001') => ({ t, desks: { j: { money: { equity: eur(amount) } } }, totals: {} });
const row = (t, amount = '4.00000001') => ({ ...observation(t, amount),
  account: { observedAt: t, equity: eur(amount), cash: eur('-0.00000001') } });
const deskRow = ({ t, desks, totals }) => ({ t, desks, totals });

test('desk and account appends keep sparse observations beyond 14, 90, 400 and 730 days', () => {
  let history = null, account = emptyAccountHistory();
  const dates = [0, 15, 91, 401, 731, 1100].map(d => at(d * day));
  for (const t of dates) {
    const value = snapshot(t), states = panelStates({ data: { value } }, t);
    history = appendHistory(history, value, states, t);
    account = appendAccountHistory(account, value, states, t);
  }
  for (const series of [history, account]) assert.deepEqual(series.points.map(p => p.t), dates);
  // A later receipt cannot turn a duplicate or an older sample into a new close.
  const now = at(1101 * day);
  for (const t of [dates.at(-1), dates[0]]) {
    const value = snapshot(t), states = panelStates({ data: { value } }, now);
    assert.strictEqual(appendHistory(history, value, states, now), history, t);
    assert.strictEqual(appendAccountHistory(account, value, states, now), account, t);
  }
  for (const series of [history, account]) assert.deepEqual(series.points.map(p => p.t), dates);
});

function twoYearsOfHistory(t) {
  // Group by local date independently of the recorder, including short and long days.
  const dateKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' });
  const desks = [], accounts = [], daily = new Map(), offset = 731 * day;
  const basisCut = 1234, gap = 4321, outage = 5432;
  // The series cycles through 97 amounts. Share only immutable values,
  // keeping every timestamp and the independent desk and account gaps.
  const amounts = immutableJson(Array.from({ length: 97 }, (_, i) => eur(String(i))));
  const cash = immutableJson(eur('-0.00000001'));
  for (let i = 0; i < offset / (15 * minute); i++) {
    if (i === outage) continue;
    const offsetMs = i * 15 * minute, time = at(offsetMs), date = dateKey.format(start + offsetMs);
    const equity = amounts[(i * 43) % amounts.length];
    const value = { t: time, desks: { j: { money: { equity } } }, totals: {}, account: { observedAt: time, equity, cash } };
    if (i >= basisCut) value.desks.j.historyBasis = 'changed';
    if (i === gap) {
      value.desks.j.money = { equity: null, reasons: { equity: 'desk_unmapped' } };
      value.account.cash = null; value.account.reasons = { cash: 'upstream_lost' };
    }
    desks.push(deskRow(value)); accounts.push({ t: time, account: value.account });
    if (i !== gap) {
      const current = daily.get(date) ?? { min: value, max: value };
      if (+value.account.equity.amount < +current.min.account.equity.amount) current.min = value;
      if (+value.account.equity.amount > +current.max.account.equity.amount) current.max = value;
      current.last = value;
      daily.set(date, current);
    }
  }
  const now = at(offset), value = snapshot(now), states = panelStates({ data: { value } }, now);
  const claims = emptyContinuity(1);
  const history = appendHistory({ seq: 1, points: desks }, value, states, now, claims);
  const account = appendAccountHistory({ ...emptyAccountHistory(), points: accounts }, value, states, now);
  assert.ok(history.sizeBytes < HISTORY_CAP / 4 && history.points.length < HISTORY_POINTS / 4);
  assert.ok(Buffer.byteLength(JSON.stringify(account)) < ACCOUNT_HISTORY_CAP / 4 && account.points.length < ACCOUNT_HISTORY_POINTS / 4);
  assert.ok(validContinuity(claims));
  assert.equal(validateContract('history', history).ok, true);
  assert.equal(validateAccountHistory(account), account);
  const today = dateKey.format(start + offset), recent = at(offset - 14 * day);
  const beforeOutage = at((outage - 1) * 15 * minute), afterOutage = at((outage + 1) * 15 * minute);
  for (const [kind, series] of Object.entries({ history, account })) {
    const kept = new Set(series.points.map(p => p.t));
    for (const [date, entry] of daily) {
      if (date === today) continue;
      for (const [role, point] of Object.entries(entry)) assert.ok(kept.has(point.t), `${kind} ${date} ${role}: ${point.t}`);
    }
    for (const i of [gap - 1, gap, gap + 1, outage - 1, outage + 1])
      assert.ok(kept.has(at(i * 15 * minute)), `${kind} missing gap edge at row ${i}`);
    assert.equal(kept.has(at(outage * 15 * minute)), false, kind);
    if (series === history) for (const i of [basisCut - 1, basisCut])
      assert.ok(kept.has(at(i * 15 * minute)), `missing basis change at row ${i}`);
  }
  assert.ok(claims.intervals.length > 0);
  assert.ok(claims.intervals.every(([a, b]) => b <= beforeOutage || a >= afterOutage), 'no proof spans the outage');
  assert.equal(account.points.filter(p => p.t >= recent).length, 14 * 96 + 1);
  assert.deepEqual(compactAccountPoints(account.points), account.points);
  const repeated = compactHistory(history.points, { continuity: claims });
  assert.deepEqual(repeated.points, history.points);
  assert.deepEqual(repeated.intervals, claims.intervals);
  t.diagnostic(`${desks.length} rows, kept ${history.points.length} desk and ${account.points.length} account rows`);
}

function checkDeskCompaction(rows, options, kept, intervals) {
  const result = compactHistory(rows, options);
  assert.equal(result.points.length, kept.length);
  kept.forEach((index, i) => assert.equal(result.points[i], rows[index]));
  assert.deepEqual(result.intervals, intervals.map(([a, b]) => [rows[a].t, rows[b].t]));
}

test('dense desk compaction splits at Vienna midnight on both DST changes and at New Year', () => {
  for (const [midnight, hours] of [
    ['2024-03-30T23:00:00.000Z', 23], ['2024-10-26T22:00:00.000Z', 25], ['2024-12-30T23:00:00.000Z', 24],
  ]) {
    // Four flat readings on each side of a full Vienna day. Ties keep the first and the close.
    const next = 4 + hours * 4;
    const rows = Array.from({ length: next + 4 }, (_, i) =>
      observation(new Date(Date.parse(midnight) + (i - 4) * 15 * minute).toISOString()));
    checkDeskCompaction(rows, { now: at(800 * day) }, [0, 3, 4, next - 1, next, next + 3],
      [[0, 3], [4, next - 1], [next, next + 3]]);
  }
});

test('dense desk compaction respects gaps, preserved rows and sparse jumps with and without proof', () => {
  const rows = [0, 5, 10, 15, 50, 55, 60, 65, 70, 75, 80].map(m => observation(at(m * minute)));
  rows.push(observation(at(366 * day)), observation(at(731 * day)));
  const preserve = new Set([rows[7].t]);
  checkDeskCompaction(rows, { preserve }, [0, 3, 4, 7, 10, 11, 12], [[0, 3], [4, 7], [7, 10]]);
  const continuity = { ...emptyContinuity(1), intervals: [[rows[3].t, rows[4].t]] };
  checkDeskCompaction(rows, { preserve, continuity }, [0, 7, 10, 11, 12], [[0, 7], [7, 10]]);
  checkDeskCompaction(rows, { preserve, dailyView: true, summarizeGaps: true }, [0, 7, 10, 11, 12], [[7, 10]]);
});

test('dense desk compaction rechecks mutable interiors and ordering across cached immutable rows', () => {
  const rows = Array.from({ length: 40 }, (_, i) => observation(at(59 * day + i * minute)));
  const options = { now: at(800 * day) }, edited = rows[12];
  immutableJson(rows[10]); immutableJson(rows[11]);
  checkDeskCompaction(rows, options, [0, 39], [[0, 39]]);
  edited.desks.j.historyBasis = 'changed';
  checkDeskCompaction(rows, options, [0, 11, 12, 13, 39], [[0, 11], [13, 39]]);
  // Both parse to the original instant, but neither is canonical.
  for (const t of ['2023-02-29T00:12:00.000Z', '2023-03-01T00:12:00Z']) {
    edited.t = t;
    assert.throws(() => compactHistory(rows, options), { name: 'TypeError', message: 'Explicit UTC instant required' });
  }
  for (const prior of [rows[11], rows[10]]) for (const replay of [structuredClone(prior), prior]) {
    rows[12] = replay;
    assert.throws(() => compactHistory(rows, options), /history_write_failed/);
  }
});

test('a large validated store reopens, serves a v2 page and keeps recording all dates', () => {
  const dir = newStore();
  const points = Array.from({ length: 10001 }, (_, i) => observation(at(i * 15 * minute), String(i % 27)));
  const initial = { schema: CONTRACTS.contracts.history, seq: 5, generatedAt: points.at(-1).t,
    receivedAt: points.at(-1).t, points };
  measureHistory(initial);
  const file = join(dir, 'history-state.json');
  writeFileSync(file, JSON.stringify(historyEnvelope(initial)));
  const now = at(800 * day);
  const model = createReadModel({ dataDir: dir, clock: () => now });
  const view = model.feeds().history.value;
  assert.equal(validateContract('history', view).ok, true);
  const days = rows => new Set(rows.map(p => viennaDay(p.t)));
  const originalDays = days(points);
  assert.deepEqual(days(view.points), originalDays);
  const value = snapshot(now); delete value.receivedAt;
  assert.equal(model.accept(value).historyReason, null);
  const next = storedHistory(read(file));
  assert.deepEqual(days(next.points), new Set([...originalDays, viennaDay(now)]));
  const mid = Math.floor(points.length / 2);
  points[mid].t = points[mid - 1].t;
  assert.throws(() => storedHistory(historyEnvelope(initial)), /history_write_failed/);
});

test('an absent panel or reason-bearing fresh panel leaves independent desk money intact', () => {
  const t = at(0), value = snapshot(t), states = panelStates({ data: { value } }, t);
  delete states['desks.j.equity'];
  states['desks.j.dayPnl'].reason = 'intent_unmatched';
  const point = historyPoint(value, states);
  assert.equal(point.desks.j.money.equity, null);
  assert.equal(point.desks.j.money.dayPnl, null);
  assert.equal(point.desks.j.money.reasons.dayPnl, 'desk_unmapped');
  assert.equal(point.totals.equity, null);
  for (const desk of value.desks.slice(1)) assert.deepEqual(point.desks[desk.id].money, desk.money);
});

test('inbox records two exact desks and their closes through unmatched, unavailable and retained J readings', async () => {
  const dir = newStore(), token = 'isolated-history-test';
  let now;
  const server = createJoeServer({ dataDir: dir, clock: () => now, inboxToken: token });
  const { mixed } = read(new URL('../fixtures/phase-b.json', import.meta.url));
  for (const [i, reason] of ['intent_unmatched', 'source_unavailable', 'retained_values'].entries()) {
    const value = structuredClone(mixed);
    delete value.receivedAt;
    value.seq += i;
    now = value.generatedAt = value.safety.gateway.checkedAt = at(i * minute);
    const j = value.desks[0];
    for (const field of Object.keys(j.money.reasons)) j.money.reasons[field] = reason;
    for (const source of Object.values(j.pnlSources)) source.reason = reason;
    if (reason === 'retained_values') j.money.equity = eur('999');
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(value))]), { url: '/joe/inbox',
      method: 'POST', headers: { authorization: `Bearer ${token}` } });
    let status, body;
    await server.listeners('request')[0](req, { writeHead(code) { status = code; }, end(text) { body = JSON.parse(text); } });
    assert.equal(status, 200, JSON.stringify(body)); assert.equal(body.historyReason, null);
    const history = read(join(dir, 'history-state.json')).value;
    assert.equal(validateContract('history', history).ok, true);
    const point = history.points.at(-1), closes = read(join(dir, 'desk-closes-state.json')).value.days[0].desks;
    assert.equal(point.t, now); assert.equal(point.desks.j.money.equity, null);
    assert.equal(point.totals.equity, null); assert.equal(closes.j, undefined);
    for (const desk of value.desks.slice(1)) {
      assert.deepEqual(point.desks[desk.id].money, desk.money);
      assert.deepEqual(closes[desk.id].equityClose, desk.money.equity);
      assert.equal(closes[desk.id].observedAt, now);
    }
  }
});

const backfill = fileURLToPath(new URL('../scripts/backfill-history.mjs', import.meta.url));
const execute = promisify(execFile);
// Keep real, independent CLI processes. Share only Node's compiled modules
// in the suite's private scratch tree, outside all input and data directories.
let compileCache;
function importer() {
  const dir = newStore(), data = join(dir, 'data');
  mkdirSync(data);
  const file = name => join(data, name);
  const contents = () => Object.fromEntries(readdirSync(data).map(name => [name, readFileSync(file(name), 'utf8')]));
  async function run(rows, flags = [], { jsonl = false, reject, raw = false } = {}) {
    const input = join(dir, jsonl ? 'input.jsonl' : 'input.json');
    writeFileSync(input, raw ? rows : jsonl ? rows.map(r => JSON.stringify(r)).join('\n') + '\n' : JSON.stringify(rows));
    const args = [backfill, '--data-dir', data, '--input', input, ...flags];
    compileCache ??= process.env.NODE_COMPILE_CACHE ?? newStore();
    const env = { ...process.env, NODE_COMPILE_CACHE: compileCache };
    const { code = 0, stdout, stderr } = await execute(process.execPath, args, { timeout: 60000, env }).catch(error => {
      // Only a clean CLI refusal is an expected negative result.
      if (error.code !== 1 || error.killed || error.signal) throw error;
      return error;
    });
    const label = `${jsonl ? 'JSONL' : 'JSON'} ${flags.join(' ')}`;
    assert.equal(code, reject ? 1 : 0, `${label}: ${stderr.trim()}`);
    if (reject) {
      assert.equal(stdout, '', label);
      assert.equal(stderr.trim(), 'backfill-history: ' + reject, label);
      return;
    }
    assert.equal(stderr, '', label);
    return JSON.parse(stdout);
  }
  return { data, run, contents, file, value: name => read(file(name)).value };
}
const historyName = 'history-state.json', accountName = 'account-history.json';
const deskDays = 'desk-closes-state.json', accountDays = 'account-closes-state.json';
const apply = ['--apply'], fill = ['--apply', '--fill-null-gaps'];

// Launch both large imports before the synchronous two-year compaction.
// Each case has a private data directory and serializes its own CLI calls.
describe('history retention and offline backfill', { concurrency: 3 }, () => {
  test('a full store retains new continuity proof even when the bridging sample is thinned', async () => {
    const { run, contents, file } = importer();
    const point = m => observation(at(m * minute));
    // The bridge and its whole day have exact balances. Fill the intervening
    // dates with timestamp-only observations up to the same hard point cap.
    const balance = immutableJson(point(0));
    const points = Array.from({ length: HISTORY_POINTS }, (_, i) => {
      const t = at((i ? i + 39 : 0) * minute);
      return i < 1440 || i === HISTORY_POINTS - 1 ? { ...balance, t } : { t, desks: {}, totals: {} };
    });
    const receipt = points.at(-1).t;
    const initial = { schema: CONTRACTS.contracts.history, seq: 5, generatedAt: receipt, receivedAt: receipt, points };
    measureHistory(initial);
    writeFileSync(file(historyName), JSON.stringify(historyEnvelope(initial)));
    const result = await run([point(20)], apply);
    assert.equal(result.summary.history.compacted, 1);
    assert.equal(result.summary.history.added, 0);
    assert.equal(result.summary.history.gapsBridged, 1);
    assert.equal(result.summary.history.gapsRemaining, 0);
    const before = contents(), saved = JSON.parse(before[historyName]).value;
    assert.equal(saved.seq, 6);
    assert.equal(saved.receivedAt, receipt);
    assert.deepEqual(saved.points, points);
    assert.deepEqual(JSON.parse(before['history-continuity.json']), { ...emptyContinuity(saved.seq),
      intervals: [[points[0].t, points[1].t]] });
    const replay = await run([point(20)], apply);
    assert.equal(replay.summary.history.gapsBridged, 0);
    assert.deepEqual(replay.files, []);
    assert.deepEqual(contents(), before);
  });

  test('imports keep dates beyond the Results cache capacity without rewriting it on frozen pushes', async () => {
    const { run, value, data, file } = importer();
    const rows = Array.from({ length: 2200 }, (_, i) => row(at((i - 2200) * day)));
    const result = await run(rows, apply);
    assert.equal(result.history.added, 2200);
    assert.equal(result.accountCloses.added, 2200);
    assert.equal(result.deskCloses.capacitySkipped, 4);
    const retained = value(deskDays).days;
    assert.equal(retained.length, 2196);
    assert.equal(retained[0].date, viennaDay(rows[4].t));
    assert.equal(retained.at(-1).date, viennaDay(rows.at(-1).t));
    assert.equal(value(historyName).points[0].t, rows[0].t);
    assert.equal(value(accountName).points[0].t, rows[0].t);
    assert.deepEqual((await run(rows, apply)).files, []);

    const server = createJoeServer({ dataDir: data, clock: () => at(0), inboxToken: 'isolated-history-test' });
    const candidate = snapshot(at(0)); delete candidate.receivedAt;
    const push = async () => {
      const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(candidate))]), { url: '/joe/inbox',
        method: 'POST', headers: { authorization: 'Bearer isolated-history-test' } });
      let status;
      await server.listeners('request')[0](req, { writeHead(code) { status = code; }, end() {} });
      assert.equal(status, 200);
    };
    await push();
    const advanced = value(deskDays).days;
    assert.equal(advanced.length, 2196);
    assert.deepEqual(advanced.slice(0, -1), retained.slice(1));
    assert.equal(advanced.at(-1).date, viennaDay(at(0)));
    const inode = statSync(file(deskDays)).ino;
    candidate.seq++;
    await push();
    assert.equal(statSync(file(deskDays)).ino, inode);
    assert.equal(value(accountName).points.length, rows.length + 1);
    assert.equal(value(accountDays).days.length, rows.length + 1);
  });

  test('two years of 15-minute observations keep Vienna closes, extrema, basis and gap edges through compaction', twoYearsOfHistory);

  test('JSONL preserves split UTF-8 and a final unterminated row, validating even the last duplicate before apply', async () => {
    const { run, value, contents } = importer();
    const first = row(at(0)), last = row(at(minute));
    first.desks.j.historyBasis = 'évidence';
    const line = JSON.stringify(first);
    const prefix = ' '.repeat(65535 - line.indexOf('é')) + line + '\r\n\n';
    const raw = { raw: true, jsonl: true };
    for (const [bad, reason] of [
      ['{"private-sentinel":', 'invalid_json'],
      [Buffer.from([0xc3]), 'invalid_utf8'],
      [JSON.stringify({ ...first, desks: { j: { money: {} } } }), 'contract_invalid'],
      [JSON.stringify({ ...first, desks: { j: { money: { equity: null } } } }), 'contract_invalid'],
      [JSON.stringify({ ...first, account: { observedAt: last.t, equity: null, cash: null,
        reasons: { equity: 'source_unavailable', cash: 'source_unavailable' } } }), 'contract_invalid'],
    ]) {
      const body = Buffer.concat([Buffer.from(prefix), Buffer.from(bad)]);
      await run(body, apply, { ...raw, reject: reason });
      assert.deepEqual(contents(), {});
    }
    const body = prefix + (line + '\n').repeat(1000) + JSON.stringify(last);
    const result = await run(body, apply, raw);
    assert.deepEqual(result.history, { added: 2, skipped: 1000, gapFilled: 0 });
    assert.deepEqual(value(historyName).points, [deskRow(first), deskRow(last)]);
    const before = contents();
    assert.deepEqual((await run(body, apply, raw)).files, []);
    assert.deepEqual(contents(), before);
  });

  test('repairing missing desk endpoints cannot extend a sibling’s continuity proof to unobserved values', async () => {
    const { run, file, value, contents } = importer();
    const points = [0, 60, 120, 180, 240].map(m => observation(at(m * minute)));
    points[2].desks.joe = { money: { equity: null, reasons: { equity: 'desk_unmapped' } } };
    await run(points, apply);
    const seq = value(historyName).seq, sidecar = file('history-continuity.json');
    const intervals = points.slice(1).map((point, i) => [points[i].t, point.t]);
    writeFileSync(sidecar, JSON.stringify({ ...emptyContinuity(seq), intervals }));
    const repairs = points.slice(1, 3).map(({ t }) => ({ t, desks: { joe: { money: { equity: eur('0') } } } }));
    const before = contents();
    assert.deepEqual((await run(repairs, apply)).files, []);
    const preview = await run(repairs, ['--fill-null-gaps']);
    assert.equal(preview.summary.history.gapsRemaining, 3);
    assert.deepEqual(contents(), before);
    assert.deepEqual(await run(repairs, fill), { ...preview, mode: 'apply' });
    assert.deepEqual(read(sidecar), { ...emptyContinuity(seq + 1), intervals: intervals.slice(-1) });
    const saved = value(historyName).points;
    assert.deepEqual(saved.map(p => p.desks.j), points.map(p => p.desks.j));
    assert.deepEqual(saved.filter(p => p.desks.joe).map(p => p.t), repairs.map(p => p.t));
    const repaired = contents();
    assert.deepEqual((await run(repairs, fill)).files, []);
    assert.deepEqual(contents(), repaired);
  });

  test('backfill requires the recorder’s exact loss timestamp and collision suffix before replacing any store', async () => {
    const { run, file, contents } = importer();
    const journal = file(accountName + '.discontinuity.json');
    const base = `${accountName}.damaged-`;
    for (const name of [at(day), at(0) + '-0', at(0) + '-01', 'unknown']) {
      writeFileSync(journal, JSON.stringify({ at: at(0), reason: 'contract_invalid', preservedAs: base + name }));
      const before = contents();
      await run([row(at(day))], apply, { reject: 'contract_invalid' });
      assert.deepEqual(contents(), before);
    }
    const marker = { at: at(0), reason: 'contract_invalid', preservedAs: base + at(0) + '-2' };
    writeFileSync(journal, JSON.stringify(marker));
    await run([row(at(day))], apply);
    assert.deepEqual(read(file(accountName)).discontinuity, marker);
  });

  test('backfill previews JSON and JSONL, writes ordered private stores, and is byte-idempotent', async () => {
    const { run, contents, file, value, data } = importer();
    const records = [row(at(401 * day)), row(at(0)), row(at(0), '99')];
    const preview = await run(records);
    assert.equal(preview.mode, 'dry-run');
    assert.deepEqual(preview.history, { added: 2, skipped: 1, gapFilled: 0 });
    assert.equal(preview.accountHistory.added, 2);
    assert.equal(preview.deskCloses.added, 2); assert.equal(preview.accountCloses.added, 2);
    assert.deepEqual(await run(records, ['--dry-run'], { jsonl: true }), preview);
    assert.deepEqual(contents(), {});
    const result = await run(records, apply, { jsonl: true });
    assert.deepEqual(result, { ...preview, mode: 'apply' });
    assert.deepEqual(readdirSync(data).sort(), [historyName, accountName, deskDays, accountDays].sort());
    for (const name of result.files) assert.equal(statSync(file(name)).mode & 0o777, 0o600);
    const history = value(historyName), account = value(accountName), closes = value(accountDays);
    for (const series of [history, account]) assert.deepEqual(series.points.map(p => p.t), [at(0), at(401 * day)]);
    assert.equal(history.sizeBytes, statSync(file(historyName)).size);
    assert.ok(validateContract('history', history).ok);
    validateAccountHistory(account); validateAccountCloses(closes);
    assert.equal(value(deskDays).days[0].desks.j.equityClose.amount, '4.00000001');
    assert.equal(closes.days[0].equity.amount, '4.00000001');
    const before = contents();
    assert.deepEqual((await run(records, fill)).files, []);
    assert.deepEqual(contents(), before);
    const model = createReadModel({ dataDir: data, clock: () => history.receivedAt });
    assert.deepEqual(model.feeds().history.value, history);
    assert.deepEqual(model.accountHistory().points, account.points);
  });

  test('backfill counts unique timestamps, exact desk coverage and only fully bridged reporting gaps', async () => {
    const { run, contents, file, value } = importer();
    const time = m => at(m * minute);
    const first = row(time(0));
    first.account.cash = null; first.account.reasons = { cash: 'source_unavailable' };
    await run([first, ...[60, 120, 180, 240].map(m => row(time(m)))], apply);
    const seq = value(historyName).seq;
    const sidecar = file('history-continuity.json');
    // Only the first pair actually existed. Inserting 210 must not activate
    // an orphaned claim, even with the right sequence.
    writeFileSync(sidecar, JSON.stringify({ ...emptyContinuity(seq),
      intervals: [[time(120), time(180)], [time(180), time(210)]] }));
    const repair = row(time(0));
    repair.desks.joe = { money: { equity: eur('0') } };
    const partial = { t: time(20), desks: { joe: repair.desks.joe,
      joel: { money: { equity: null, reasons: { equity: 'desk_unmapped' } } } } };
    const rows = [row(time(210)), row(time(40)), repair, row(time(90)), partial, row(time(20)),
      row(time(60), '99'), repair];
    const before = contents();
    const preview = await run(rows, ['--dry-run', '--fill-null-gaps'], { jsonl: true });
    assert.deepEqual(contents(), before);
    const counts = { added: 4, updated: 1, unchanged: 1, compacted: 0, gapsBridged: 1 };
    assert.deepEqual(preview.summary, {
      history: { ...counts, gapsRemaining: 4, desksCovered: { j: 6, joe: 2, joel: 0 } },
      accountHistory: { ...counts, gapsRemaining: 5 },
    });
    assert.deepEqual(await run(rows, fill), { ...preview, mode: 'apply' });
    assert.deepEqual(read(sidecar), { ...emptyContinuity(seq + 1), intervals: [[time(120), time(180)]] });
    const repaired = contents(), replay = await run(rows, fill);
    assert.deepEqual(replay.files, []);
    for (const key of ['history', 'accountHistory']) {
      assert.deepEqual(replay.summary[key], { ...preview.summary[key], added: 0, updated: 0, unchanged: 6, gapsBridged: 0 });
    }
    assert.deepEqual(contents(), repaired);
  });

  test('a skipped broker timestamp cannot select an unrelated Vienna date for close recovery', async () => {
    const { run, file, value } = importer();
    const first = row(at(0)), last = row(at(day));
    await run([last, first], apply);
    const daily = read(file(accountDays));
    daily.value.days = [];
    writeFileSync(file(accountDays), JSON.stringify(daily));
    last.account.observedAt = first.t;
    await run([last], fill);
    assert.deepEqual(value(accountDays).days.map(d => d.day), [viennaDay(at(day))]);
    assert.deepEqual((await run([last], fill)).files, []);
  });

  test('backfill follows interrupted account recovery and refuses invalid loss journals before writes', async () => {
    const { run, file, contents, data } = importer();
    const name = 'account-history-state.json', journal = file(`${name}.discontinuity.json`);
    const marker = { at: at(0), reason: 'contract_invalid', preservedAs: `${name}.damaged-${at(0)}` };
    writeFileSync(journal, JSON.stringify(marker));
    writeFileSync(file(`${deskDays}.discontinuity.json`), '{}');
    const before = contents();
    await run([row(at(day))], apply, { reject: 'contract_invalid' });
    assert.deepEqual(contents(), before);
    writeFileSync(file(`${deskDays}.discontinuity.json`), JSON.stringify({ ...marker,
      preservedAs: `${deskDays}.damaged-${at(0)}` }));
    assert.ok((await run([row(at(day))], apply)).files.includes(name));
    assert.equal(Object.hasOwn(contents(), accountName), false);
    assert.deepEqual(read(file(name)).discontinuity, marker);
    assert.deepEqual(createReadModel({ dataDir: data }).accountHistory().discontinuity, marker);
    assert.deepEqual((await run([row(at(day))], apply)).files, []);
    writeFileSync(journal, JSON.stringify({ ...marker, at: at(day) }));
    const mismatch = contents();
    await run([row(at(2 * day))], apply, { reject: 'contract_invalid' });
    assert.deepEqual(contents(), mismatch);
  });

  test('the recorder resumes the offline account filename after an interrupted recovery', () => {
    const { data, file } = importer();
    const marker = { at: at(0), reason: 'contract_invalid', preservedAs: `${accountName}.damaged-${at(0)}` };
    writeFileSync(file(`${accountName}.discontinuity.json`), JSON.stringify(marker));
    const model = createReadModel({ dataDir: data, clock: () => at(day) });
    assert.deepEqual(model.accountHistory().discontinuity, marker);
    const candidate = snapshot(at(day)); delete candidate.receivedAt;
    assert.equal(model.accept(candidate).ok, true);
    assert.deepEqual(read(file(accountName)).discontinuity, marker);
    assert.ok(!readdirSync(data).includes('account-history-state.json'));
  });

  test('only explicit gap filling changes nulls, never existing money, clocks, basis or independent closes', async () => {
    const { run, contents, value } = importer();
    const partial = row(at(0), '0');
    partial.desks.j.money.dayPnl = null; partial.desks.j.money.reasons = { dayPnl: 'source_unavailable' };
    partial.account.cash = null; partial.account.reasons = { cash: 'source_unavailable' };
    await run([partial], apply);
    const before = contents(), repair = row(at(0), '9999');
    repair.desks.j.money.dayPnl = eur('-1.23000000');
    repair.desks.joe = { money: { equity: eur('25') } };
    assert.deepEqual((await run([repair], apply)).files, []);
    assert.deepEqual(contents(), before);
    const preview = await run([repair], ['--fill-null-gaps']);
    for (const kind of ['history', 'accountHistory', 'deskCloses', 'accountCloses']) assert.equal(preview[kind].gapFilled, 1);
    assert.deepEqual(contents(), before);
    await run([repair], fill);
    const h = value(historyName), a = value(accountName);
    assert.equal(h.receivedAt, JSON.parse(before[historyName]).value.receivedAt);
    assert.deepEqual(h.points[0].desks.j.money, { equity: eur('0'), dayPnl: eur('-1.23000000') });
    assert.deepEqual(a.points[0].account, { observedAt: at(0), equity: eur('0'), cash: eur('-0.00000001') });
    assert.equal(value(deskDays).days[0].desks.joe.equityClose.amount, '25');
    const repaired = contents();
    assert.deepEqual((await run([repair], fill)).files, []);
    assert.deepEqual(contents(), repaired);
    await run([row(at(minute), '100')], fill);
    const updated = contents();
    for (const name of [deskDays, accountDays]) assert.equal(updated[name], repaired[name]);
  });

  test('backfill refuses mismatched evidence and preserves runtime filenames and matching continuity pairs', async () => {
    const { run, file, value, data } = importer();
    const clock = () => at(2 * day), model = createReadModel({ dataDir: data, clock });
    const sample = snapshot(clock()); delete sample.receivedAt;
    assert.equal(model.accept(sample).ok, true);
    const name = 'account-history-state.json';
    assert.equal(value(name).points.length, 1);
    const one = row(at(0)), two = row(at(day));
    one.account.cash = null; one.account.reasons = { cash: 'source_unavailable' };
    one.desks.j.historyBasis = 'old';
    await run([two, one], apply);
    writeFileSync(file('history-continuity.json'), JSON.stringify({ ...emptyContinuity(value(historyName).seq),
      intervals: [[one.t, two.t], [two.t, clock()]] }));
    const repair = row(one.t);
    repair.account.observedAt = at(-minute);
    repair.desks.j.money.dayPnl = eur('7');
    assert.deepEqual((await run([repair], fill)).files, []);
    await run([row(at(minute))], apply);
    assert.deepEqual(read(file('history-continuity.json')), { ...emptyContinuity(value(historyName).seq), intervals: [[two.t, clock()]] });
    const recorded = value(name).points;
    assert.equal(recorded.length, 4);
    assert.equal(recorded[0].account.cash, null);
    assert.equal(value(historyName).points[0].desks.j.money.dayPnl, undefined);
  });

  test('invalid input, conflicting options and damaged stores fail before any replacement', async () => {
    const { run, contents, file } = importer();
    const good = row(at(0));
    for (const mutate of [p => { p.t = 'invalid'; }, p => { p.account.equity.amount = 2; },
      p => { p.account.observedAt = at(day); }, p => { p.desks.j.money.equity.currency = 'USD'; },
      p => { p.totals.equity = eur('0'); }, p => { p.desks.j.money.equity.amount = '01'; }]) {
      const bad = row(good.t); mutate(bad);
      await run([good, bad], apply, { reject: 'contract_invalid' });
      assert.deepEqual(contents(), {});
    }
    await run([good], ['--dry-run', '--apply'], {
      reject: 'node scripts/backfill-history.mjs --data-dir DIR --input FILE.json[l] [--dry-run | --apply] [--fill-null-gaps]',
    });
    assert.deepEqual(contents(), {});
    await run([good], apply);
    writeFileSync(file(accountDays), '{}');
    const before = contents();
    await run([row(at(day))], fill, { reject: 'contract_invalid' });
    assert.deepEqual(contents(), before);
  });

  test('a conflicting household total cannot block an exact independent desk repair', async () => {
    const { run, value, contents } = importer();
    const old = observation(at(0), '5');
    old.desks.joe = { money: { equity: null, reasons: { equity: 'desk_unmapped' } } };
    old.totals = { equity: null, reasons: { equity: 'family_projection_unavailable' } };
    await run([old], apply);
    const repair = observation(at(0), '99');
    repair.desks.joe = { money: { equity: eur('2') } };
    repair.desks.joel = { money: { equity: eur('3') } };
    repair.totals = { equity: eur('104') };
    await run([repair], fill);
    const point = value(historyName).points[0];
    assert.deepEqual(point.desks.j, old.desks.j);
    assert.deepEqual(point.desks.joe, repair.desks.joe);
    assert.deepEqual(point.desks.joel, repair.desks.joel);
    assert.deepEqual(point.totals, old.totals);
    const before = contents();
    assert.deepEqual((await run([repair], fill)).files, []);
    assert.deepEqual(contents(), before);
  });
});
