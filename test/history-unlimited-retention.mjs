import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { CONTRACTS, validateContract } from '../contracts/index.mjs';
import { panelStates } from '../contracts/panel-state.mjs';
import { emptyContinuity, validContinuity } from '../public/joe/history-continuity.js';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { createJoeServer } from '../server.mjs';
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
const valid = read(new URL('../fixtures/valid.json', import.meta.url));
const dirFor = t => {
  const dir = scratch('joed-r86-');
  t.after(() => discard(dir, 'retention fixtures'));
  return dir;
};
function snapshot(t) {
  const value = structuredClone(valid.data);
  value.safety.gateway.checkedAt = value.brokerAccount.observedAt = value.generatedAt = value.receivedAt = t;
  value.brokerAccount.cash = eur('0');
  return value;
}
const row = (t, amount = '4.00000001') => ({ t, desks: { j: { money: { equity: eur(amount) } } }, totals: {},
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
});

test('two years of 15-minute observations keep Vienna closes, extrema, basis and gap edges through compaction', t => {
  const desks = [], accounts = [], daily = new Map(), offset = 731 * day;
  const basisCut = 1234, gap = 4321, outage = 5432;
  for (let i = 0; i < offset / (15 * minute); i++) {
    if (i === outage) continue;
    const time = at(i * 15 * minute), date = viennaDay(time);
    const value = row(time, String((i * 43) % 97));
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
      daily.set(date, { ...current, last: value });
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
  for (const series of [history, account]) {
    const kept = new Set(series.points.map(p => p.t));
    for (const [date, entry] of daily) {
      if (date === viennaDay(now)) continue;
      for (const point of Object.values(entry)) assert.ok(kept.has(point.t), point.t);
    }
    for (const i of [gap - 1, gap, gap + 1]) assert.ok(kept.has(at(i * 15 * minute)));
  }
  for (const i of [basisCut - 1, basisCut, outage - 1, outage + 1])
    assert.ok(history.points.some(p => p.t === at(i * 15 * minute)));
  assert.equal(account.points.filter(p => p.t >= at(offset - 14 * day)).length, 14 * 96 + 1);
  assert.deepEqual(compactAccountPoints(account.points), account.points);
  assert.deepEqual(compactHistory(history.points, { continuity: claims }).points, history.points);
  t.diagnostic(`${desks.length} rows, kept ${history.points.length} desk and ${account.points.length} account rows`);
});

test('a large validated store reopens, serves a v2 page and keeps recording all dates', t => {
  const dir = dirFor(t);
  const points = Array.from({ length: 10001 }, (_, i) => deskRow(row(at(i * 15 * minute), String(i % 27))));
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
  assert.deepEqual(days(view.points), days(points));
  const value = snapshot(now); delete value.receivedAt;
  assert.equal(model.accept(value).historyReason, null);
  const next = storedHistory(read(file));
  assert.deepEqual(days(next.points), new Set([...days(points), viennaDay(now)]));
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

test('inbox records two exact desks and their closes through unmatched, unavailable and retained J readings', async t => {
  const dir = dirFor(t), token = 'isolated-history-test';
  let now;
  const server = createJoeServer({ dataDir: dir, clock: () => now, inboxToken: token });
  for (const [i, reason] of ['intent_unmatched', 'source_unavailable', 'retained_values'].entries()) {
    const value = read(new URL('../fixtures/phase-b.json', import.meta.url)).mixed;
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

function importer(t) {
  const dir = dirFor(t), data = join(dir, 'data');
  mkdirSync(data);
  const file = name => join(data, name);
  const contents = () => Object.fromEntries(readdirSync(data).map(name => [name, readFileSync(file(name), 'utf8')]));
  function run(rows, flags = [], { jsonl = false, reject = false, raw = false } = {}) {
    const input = join(dir, jsonl ? 'input.jsonl' : 'input.json');
    writeFileSync(input, raw ? rows : jsonl ? rows.map(r => JSON.stringify(r)).join('\n') + '\n' : JSON.stringify(rows));
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/backfill-history.mjs', import.meta.url)),
      '--data-dir', data, '--input', input, ...flags], { encoding: 'utf8' });
    if (reject) { assert.equal(result.status, 1); assert.equal(result.stdout, ''); return result.stderr.trim(); }
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  return { data, run, contents, file, value: name => read(file(name)).value };
}
const historyName = 'history-state.json', accountName = 'account-history.json';
const deskDays = 'desk-closes-state.json', accountDays = 'account-closes-state.json';
const apply = ['--apply'], fill = ['--apply', '--fill-null-gaps'];

test('JSONL preserves split UTF-8 and a final unterminated row, validating even the last duplicate before apply', t => {
  const { run, value, contents } = importer(t);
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
    assert.equal(run(body, apply, { ...raw, reject: true }), 'backfill-history: ' + reason);
    assert.deepEqual(contents(), {});
  }
  const body = prefix + (line + '\n').repeat(1000) + JSON.stringify(last);
  const result = run(body, apply, raw);
  assert.deepEqual(result.history, { added: 2, skipped: 1000, gapFilled: 0 });
  assert.deepEqual(value(historyName).points, [deskRow(first), deskRow(last)]);
  const before = contents();
  assert.deepEqual(run(body, apply, raw).files, []);
  assert.deepEqual(contents(), before);
});

test('repairing missing desk endpoints cannot extend a sibling’s continuity proof to unobserved values', t => {
  const { run, file, value, contents } = importer(t);
  const points = [0, 60, 120, 180, 240].map(m => deskRow(row(at(m * minute))));
  points[2].desks.joe = { money: { equity: null, reasons: { equity: 'desk_unmapped' } } };
  run(points, apply);
  const seq = value(historyName).seq, sidecar = file('history-continuity.json');
  const intervals = points.slice(1).map((point, i) => [points[i].t, point.t]);
  writeFileSync(sidecar, JSON.stringify({ ...emptyContinuity(seq), intervals }));
  const repairs = points.slice(1, 3).map(({ t }) => ({ t, desks: { joe: { money: { equity: eur('0') } } } }));
  const before = contents();
  assert.deepEqual(run(repairs, apply).files, []);
  const preview = run(repairs, ['--fill-null-gaps']);
  assert.equal(preview.summary.history.gapsRemaining, 3);
  assert.deepEqual(contents(), before);
  assert.deepEqual(run(repairs, fill), { ...preview, mode: 'apply' });
  assert.deepEqual(read(sidecar), { ...emptyContinuity(seq + 1), intervals: intervals.slice(-1) });
  assert.deepEqual(value(historyName).points.map(p => p.desks.j), points.map(p => p.desks.j));
  assert.deepEqual(value(historyName).points.filter(p => p.desks.joe).map(p => p.t), repairs.map(p => p.t));
  const repaired = contents();
  assert.deepEqual(run(repairs, fill).files, []);
  assert.deepEqual(contents(), repaired);
});

test('backfill requires the recorder’s exact loss timestamp and collision suffix before replacing any store', t => {
  const { run, file, contents } = importer(t);
  const journal = file(accountName + '.discontinuity.json');
  const base = `${accountName}.damaged-`;
  for (const name of [at(day), at(0) + '-0', at(0) + '-01', 'unknown']) {
    writeFileSync(journal, JSON.stringify({ at: at(0), reason: 'contract_invalid', preservedAs: base + name }));
    const before = contents();
    run([row(at(day))], apply, { reject: true });
    assert.deepEqual(contents(), before);
  }
  const marker = { at: at(0), reason: 'contract_invalid', preservedAs: base + at(0) + '-2' };
  writeFileSync(journal, JSON.stringify(marker));
  run([row(at(day))], apply);
  assert.deepEqual(read(file(accountName)).discontinuity, marker);
});

test('backfill previews JSON and JSONL, writes ordered private stores, and is byte-idempotent', t => {
  const { run, contents, file, value, data } = importer(t);
  const records = [row(at(401 * day)), row(at(0)), row(at(0), '99')];
  const preview = run(records);
  assert.equal(preview.mode, 'dry-run');
  assert.deepEqual(preview.history, { added: 2, skipped: 1, gapFilled: 0 });
  assert.equal(preview.accountHistory.added, 2);
  assert.equal(preview.deskCloses.added, 2); assert.equal(preview.accountCloses.added, 2);
  assert.deepEqual(run(records, ['--dry-run'], { jsonl: true }), preview);
  assert.deepEqual(contents(), {});
  const result = run(records, apply, { jsonl: true });
  assert.deepEqual(result, { ...preview, mode: 'apply' });
  assert.deepEqual(Object.keys(contents()).sort(), [historyName, accountName, deskDays, accountDays].sort());
  for (const name of result.files) assert.equal(statSync(file(name)).mode & 0o777, 0o600);
  for (const name of [historyName, accountName]) assert.deepEqual(value(name).points.map(p => p.t), [at(0), at(401 * day)]);
  assert.equal(value(historyName).sizeBytes, statSync(file(historyName)).size);
  assert.ok(validateContract('history', value(historyName)).ok);
  validateAccountHistory(value(accountName)); validateAccountCloses(value(accountDays));
  assert.equal(value(deskDays).days[0].desks.j.equityClose.amount, '4.00000001');
  assert.equal(value(accountDays).days[0].equity.amount, '4.00000001');
  const before = contents();
  assert.deepEqual(run(records, fill).files, []);
  assert.deepEqual(contents(), before);
  const model = createReadModel({ dataDir: data });
  assert.deepEqual(model.feeds().history.value, value(historyName));
  assert.deepEqual(model.accountHistory().points, value(accountName).points);
});

test('backfill counts unique timestamps, exact desk coverage and only fully bridged reporting gaps', t => {
  const { run, contents, file, value } = importer(t);
  const time = m => at(m * minute);
  const first = row(time(0));
  first.account.cash = null; first.account.reasons = { cash: 'source_unavailable' };
  run([first, ...[60, 120, 180, 240].map(m => row(time(m)))], apply);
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
  const preview = run(rows, ['--dry-run', '--fill-null-gaps'], { jsonl: true });
  assert.deepEqual(contents(), before);
  const counts = { added: 4, updated: 1, unchanged: 1, compacted: 0, gapsBridged: 1 };
  assert.deepEqual(preview.summary, {
    history: { ...counts, gapsRemaining: 4, desksCovered: { j: 6, joe: 2, joel: 0 } },
    accountHistory: { ...counts, gapsRemaining: 5 },
  });
  assert.deepEqual(run(rows, fill), { ...preview, mode: 'apply' });
  assert.deepEqual(read(sidecar), { ...emptyContinuity(seq + 1), intervals: [[time(120), time(180)]] });
  const repaired = contents(), replay = run(rows, fill);
  assert.deepEqual(replay.files, []);
  for (const key of ['history', 'accountHistory']) {
    assert.deepEqual(replay.summary[key], { ...preview.summary[key], added: 0, updated: 0, unchanged: 6, gapsBridged: 0 });
  }
  assert.deepEqual(contents(), repaired);
});

test('a skipped broker timestamp cannot select an unrelated Vienna date for close recovery', t => {
  const { run, file, value } = importer(t);
  const first = row(at(0)), last = row(at(day));
  run([last, first], apply);
  const daily = read(file(accountDays));
  daily.value.days = [];
  writeFileSync(file(accountDays), JSON.stringify(daily));
  last.account.observedAt = first.t;
  run([last], fill);
  assert.deepEqual(value(accountDays).days.map(d => d.day), [viennaDay(at(day))]);
  assert.deepEqual(run([last], fill).files, []);
});

test('a full store retains new continuity proof even when the bridging sample is thinned', t => {
  const { run, contents, file, value } = importer(t);
  const point = m => deskRow(row(at(m * minute)));
  const points = Array.from({ length: HISTORY_POINTS }, (_, i) => point(i ? i + 39 : 0));
  const receipt = points.at(-1).t;
  const initial = { schema: CONTRACTS.contracts.history, seq: 5, generatedAt: receipt, receivedAt: receipt, points };
  measureHistory(initial);
  writeFileSync(file(historyName), JSON.stringify(historyEnvelope(initial)));
  const result = run([point(20)], apply);
  assert.equal(result.summary.history.compacted, 1);
  assert.equal(result.summary.history.added, 0);
  assert.equal(result.summary.history.gapsBridged, 1);
  assert.equal(result.summary.history.gapsRemaining, 0);
  const saved = value(historyName);
  assert.equal(saved.seq, 6);
  assert.equal(saved.receivedAt, receipt);
  assert.deepEqual(saved.points, points);
  assert.deepEqual(read(file('history-continuity.json')), { ...emptyContinuity(saved.seq),
    intervals: [[points[0].t, points[1].t]] });
  const before = contents(), replay = run([point(20)], apply);
  assert.equal(replay.summary.history.gapsBridged, 0);
  assert.deepEqual(replay.files, []);
  assert.deepEqual(contents(), before);
});

test('backfill follows interrupted account recovery and refuses invalid loss journals before writes', t => {
  const { run, file, contents, data } = importer(t);
  const name = 'account-history-state.json', journal = file(`${name}.discontinuity.json`);
  const marker = { at: at(0), reason: 'contract_invalid', preservedAs: `${name}.damaged-${at(0)}` };
  writeFileSync(journal, JSON.stringify(marker));
  writeFileSync(file(`${deskDays}.discontinuity.json`), '{}');
  const before = contents();
  run([row(at(day))], apply, { reject: true });
  assert.deepEqual(contents(), before);
  writeFileSync(file(`${deskDays}.discontinuity.json`), JSON.stringify({ ...marker,
    preservedAs: `${deskDays}.damaged-${at(0)}` }));
  assert.ok(run([row(at(day))], apply).files.includes(name));
  assert.equal(Object.hasOwn(contents(), accountName), false);
  assert.deepEqual(read(file(name)).discontinuity, marker);
  assert.deepEqual(createReadModel({ dataDir: data }).accountHistory().discontinuity, marker);
  assert.deepEqual(run([row(at(day))], apply).files, []);
  writeFileSync(journal, JSON.stringify({ ...marker, at: at(day) }));
  const mismatch = contents();
  run([row(at(2 * day))], apply, { reject: true });
  assert.deepEqual(contents(), mismatch);
});

test('the recorder resumes the offline account filename after an interrupted recovery', t => {
  const { data, file } = importer(t);
  const marker = { at: at(0), reason: 'contract_invalid', preservedAs: `${accountName}.damaged-${at(0)}` };
  writeFileSync(file(`${accountName}.discontinuity.json`), JSON.stringify(marker));
  const model = createReadModel({ dataDir: data, clock: () => at(day) });
  assert.deepEqual(model.accountHistory().discontinuity, marker);
  const candidate = snapshot(at(day)); delete candidate.receivedAt;
  assert.equal(model.accept(candidate).ok, true);
  assert.deepEqual(read(file(accountName)).discontinuity, marker);
  assert.ok(!readdirSync(data).includes('account-history-state.json'));
});

test('only explicit gap filling changes nulls, never existing money, clocks, basis or independent closes', t => {
  const { run, contents, value } = importer(t);
  const partial = row(at(0), '0');
  partial.desks.j.money.dayPnl = null; partial.desks.j.money.reasons = { dayPnl: 'source_unavailable' };
  partial.account.cash = null; partial.account.reasons = { cash: 'source_unavailable' };
  run([partial], apply);
  const before = contents(), repair = row(at(0), '9999');
  repair.desks.j.money.dayPnl = eur('-1.23000000');
  repair.desks.joe = { money: { equity: eur('25') } };
  assert.deepEqual(run([repair], apply).files, []);
  assert.deepEqual(contents(), before);
  const preview = run([repair], ['--fill-null-gaps']);
  for (const kind of ['history', 'accountHistory', 'deskCloses', 'accountCloses']) assert.equal(preview[kind].gapFilled, 1);
  assert.deepEqual(contents(), before);
  run([repair], fill);
  const h = value(historyName), a = value(accountName);
  assert.equal(h.receivedAt, JSON.parse(before[historyName]).value.receivedAt);
  assert.deepEqual(h.points[0].desks.j.money, { equity: eur('0'), dayPnl: eur('-1.23000000') });
  assert.deepEqual(a.points[0].account, { observedAt: at(0), equity: eur('0'), cash: eur('-0.00000001') });
  assert.equal(value(deskDays).days[0].desks.joe.equityClose.amount, '25');
  const repaired = contents();
  assert.deepEqual(run([repair], fill).files, []);
  assert.deepEqual(contents(), repaired);
  run([row(at(minute), '100')], fill);
  for (const name of [deskDays, accountDays]) assert.equal(contents()[name], repaired[name]);
});

test('backfill refuses mismatched evidence and preserves runtime filenames and matching continuity pairs', t => {
  const { run, file, value, data } = importer(t);
  const clock = () => at(2 * day), model = createReadModel({ dataDir: data, clock });
  const sample = snapshot(clock()); delete sample.receivedAt;
  assert.equal(model.accept(sample).ok, true);
  const name = 'account-history-state.json';
  assert.equal(value(name).points.length, 1);
  const one = row(at(0)), two = row(at(day));
  one.account.cash = null; one.account.reasons = { cash: 'source_unavailable' };
  one.desks.j.historyBasis = 'old';
  run([two, one], apply);
  writeFileSync(file('history-continuity.json'), JSON.stringify({ ...emptyContinuity(value(historyName).seq),
    intervals: [[one.t, two.t], [two.t, clock()]] }));
  const repair = row(one.t);
  repair.account.observedAt = at(-minute);
  repair.desks.j.money.dayPnl = eur('7');
  assert.deepEqual(run([repair], fill).files, []);
  run([row(at(minute))], apply);
  assert.deepEqual(read(file('history-continuity.json')), { ...emptyContinuity(value(historyName).seq), intervals: [[two.t, clock()]] });
  assert.equal(value(name).points.length, 4);
  assert.equal(value(name).points[0].account.cash, null);
  assert.equal(value(historyName).points[0].desks.j.money.dayPnl, undefined);
});

test('invalid input, conflicting options and damaged stores fail before any replacement', t => {
  const { run, contents, file } = importer(t);
  const good = row(at(0));
  for (const mutate of [p => { p.t = 'invalid'; }, p => { p.account.equity.amount = 2; },
    p => { p.account.observedAt = at(day); }, p => { p.desks.j.money.equity.currency = 'USD'; },
    p => { p.totals.equity = eur('0'); }, p => { p.desks.j.money.equity.amount = '01'; }]) {
    const bad = structuredClone(good); mutate(bad);
    run([good, bad], apply, { reject: true });
    assert.deepEqual(contents(), {});
  }
  run([good], ['--dry-run', '--apply'], { reject: true });
  assert.deepEqual(contents(), {});
  run([good], apply);
  writeFileSync(file(accountDays), '{}');
  const before = contents();
  run([row(at(day))], fill, { reject: true });
  assert.deepEqual(contents(), before);
});

test('imports keep dates beyond the Results cache capacity without rewriting it on frozen pushes', async t => {
  const { run, value, data, file } = importer(t);
  const rows = Array.from({ length: 2200 }, (_, i) => row(at((i - 2200) * day)));
  const result = run(rows, apply);
  assert.equal(result.history.added, 2200);
  assert.equal(result.accountCloses.added, 2200);
  assert.equal(result.deskCloses.capacitySkipped, 4);
  assert.equal(value(deskDays).days[0].date, viennaDay(rows[4].t));
  assert.equal(value(historyName).points[0].t, rows[0].t);
  assert.equal(value(accountName).points[0].t, rows[0].t);
  assert.deepEqual(run(rows, apply).files, []);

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
  assert.equal(value(deskDays).days.at(-1).date, viennaDay(at(0)));
  const inode = statSync(file(deskDays)).ino;
  candidate.seq++;
  await push();
  assert.equal(statSync(file(deskDays)).ino, inode);
  assert.equal(value(accountName).points.length, rows.length + 1);
  assert.equal(value(accountDays).days.length, rows.length + 1);
});

test('a conflicting household total cannot block an exact independent desk repair', t => {
  const { run, value, contents } = importer(t);
  const old = deskRow(row(at(0), '5'));
  old.desks.joe = { money: { equity: null, reasons: { equity: 'desk_unmapped' } } };
  old.totals = { equity: null, reasons: { equity: 'family_projection_unavailable' } };
  run([old], apply);
  const repair = deskRow(row(at(0), '99'));
  repair.desks.joe = { money: { equity: eur('2') } };
  repair.desks.joel = { money: { equity: eur('3') } };
  repair.totals = { equity: eur('104') };
  run([repair], fill);
  const point = value(historyName).points[0];
  assert.deepEqual(point.desks.j, old.desks.j);
  assert.deepEqual(point.desks.joe, repair.desks.joe);
  assert.deepEqual(point.desks.joel, repair.desks.joel);
  assert.deepEqual(point.totals, old.totals);
  const before = contents();
  assert.deepEqual(run([repair], fill).files, []);
  assert.deepEqual(contents(), before);
});
