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
  function run(rows, flags = [], { jsonl = false, reject = false } = {}) {
    const input = join(dir, jsonl ? 'input.jsonl' : 'input.json');
    writeFileSync(input, jsonl ? rows.map(r => JSON.stringify(r)).join('\n') + '\n' : JSON.stringify(rows));
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/backfill-history.mjs', import.meta.url)),
      '--data-dir', data, '--input', input, ...flags], { encoding: 'utf8' });
    if (reject) { assert.notEqual(result.status, 0); return; }
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  return { data, run, contents, file, value: name => read(file(name)).value };
}
const historyName = 'history-state.json', accountName = 'account-history.json';
const deskDays = 'desk-closes-state.json', accountDays = 'account-closes-state.json';
const apply = ['--apply'], fill = ['--apply', '--fill-null-gaps'];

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

test('imports keep dates beyond the Results cache capacity and report uncached closes', t => {
  const { run, value } = importer(t);
  const rows = Array.from({ length: 2200 }, (_, i) => row(at((i - 2200) * day)));
  const result = run(rows, apply);
  assert.equal(result.history.added, 2200);
  assert.equal(result.accountCloses.added, 2200);
  assert.equal(result.deskCloses.capacitySkipped, 4);
  assert.equal(value(deskDays).days[0].date, viennaDay(rows[4].t));
  assert.equal(value(historyName).points[0].t, rows[0].t);
  assert.equal(value(accountName).points[0].t, rows[0].t);
  assert.deepEqual(run(rows, apply).files, []);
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
