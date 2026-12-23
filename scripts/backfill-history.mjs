#!/usr/bin/env node
// Offline only. Stop the board writer before importing into its data directory.
import { lstatSync, readFileSync } from 'node:fs';
import { isUtf8 } from 'node:buffer';
import { basename, join } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { CONTRACTS, validateContract } from '../contracts/index.mjs';
import { MONEY_FIELDS } from '../contracts/panel-state.mjs';
import { validInstant } from '../contracts/schema-validator.mjs';
import { GAP_MS, viennaDay } from '../time.mjs';
import { atomicWrite } from '../server/storage.mjs';
import { DESKS, HISTORY_CAP, HISTORY_POINTS, compactHistory, deskBasis, historyEnvelope, measureHistory,
  retainedContinuity, storedHistory, validateHistory } from '../server/history.mjs';
import { CONTINUITY_CAP, continuityClaims, emptyContinuity, validContinuity } from '../public/joe/history-continuity.js';
import { ACCOUNT_FIELDS, ACCOUNT_HISTORY_FORMAT, ACCOUNT_HISTORY_CAP, ACCOUNT_HISTORY_POINTS,
  ACCOUNT_CLOSES_CAP, ACCOUNT_CLOSES_FORMAT, accountCloseForDay, compactAccountPoints, emptyAccountCloses,
  emptyAccountHistory, exactEUR, validateAccountCloses, validateAccountHistory } from '../server/account-history.mjs';

const usage = 'node scripts/backfill-history.mjs --data-dir DIR --input FILE.json[l] [--dry-run | --apply] [--fill-null-gaps]';
const assert = (condition, message = 'contract_invalid') => { if (!condition) throw new Error(message); };
const keysOnly = (value, names) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(k => names.includes(k));
const size = value => Buffer.byteLength(JSON.stringify(value));
const byTime = (a, b) => a.t.localeCompare(b.t);
const counts = () => ({ added: 0, skipped: 0, gapFilled: 0 });
const changed = count => count.added || count.gapFilled;

// server.mjs owns this private Results projection. Keep the same v1 store
// shape and limits, including exact decimal strings and composite bases.
const DESK_FORMAT = 'joedesk.desk-closes-store.v1', DESK_CAP = 2 * 1024 * 1024, DESK_DAYS = 2196;
const emptyDeskCloses = () => ({ schema: 'inspr.joe.desk-closes.v1', timeZone: 'Europe/Vienna', days: [] });
function validateDeskCloses(value) {
  assert(keysOnly(value, ['schema', 'timeZone', 'days']) && value.schema === emptyDeskCloses().schema &&
    value.timeZone === 'Europe/Vienna' && Array.isArray(value.days) && value.days.length <= DESK_DAYS);
  let previous;
  for (const day of value.days) {
    assert(keysOnly(day, ['date', 'desks']) && keysOnly(day.desks, DESKS) && Object.keys(day.desks).length &&
      (!previous || day.date > previous));
    for (const close of Object.values(day.desks)) {
      assert(keysOnly(close, ['equityClose', 'observedAt', 'basis']) && exactEUR(close.equityClose) &&
        validInstant(close.observedAt) && viennaDay(close.observedAt) === day.date &&
        typeof close.basis === 'string' && close.basis.length <= 512);
      const parts = JSON.parse(close.basis);
      assert(Array.isArray(parts) && parts.length === 3 && parts.every(p => p === null || typeof p === 'string'));
    }
    previous = day.date;
  }
  return value;
}

function readInput(file) {
  const bytes = readFileSync(file);
  assert(isUtf8(bytes), 'invalid_utf8');
  const body = bytes.toString('utf8');
  const data = file.endsWith('.jsonl') ? body.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line))
    : JSON.parse(body);
  if (Array.isArray(data)) return data;
  if (keysOnly(data, ['points']) && Array.isArray(data.points)) return data.points;
  return [data];
}

// Validate even rows that turn out to be duplicates. Only supported
// observations can contribute fields or daily closes.
function observations(rows, now) {
  const history = [], account = [];
  for (const row of rows) {
    assert(keysOnly(row, ['t', 'desks', 'totals', 'account']) && validInstant(row.t) && row.t <= now &&
      (row.desks !== undefined || row.account !== undefined) && (!Object.hasOwn(row, 'totals') || row.desks !== undefined));
    const { t, desks, totals = {} } = row;
    if (desks !== undefined) {
      const point = { t, desks, totals };
      assert(validateContract('history', { schema: CONTRACTS.contracts.history, seq: 1,
        generatedAt: now, receivedAt: now, sizeBytes: 0, points: [point] }).ok);
      assert(Object.keys(desks).length);
      for (const bag of [totals, ...Object.values(desks).map(d => d.money)])
        for (const field of MONEY_FIELDS) assert(!bag[field] || !bag.reasons?.[field]);
      history.push(point);
    }
    if (row.account !== undefined) {
      const point = { t, account: row.account };
      validateAccountHistory({ ...emptyAccountHistory(), generatedAt: now, receivedAt: now, points: [point] });
      account.push(point);
    }
  }
  return { history, account };
}

function fillBag(target, source, fields) {
  let filled = false;
  for (const f of fields) if (target[f] == null && source[f] != null) {
    target[f] = source[f];
    if (target.reasons) {
      delete target.reasons[f];
      if (!Object.keys(target.reasons).length) delete target.reasons;
    }
    filled = true;
  }
  return filled;
}

function fillPoint(old, point) {
  if (old.account) {
    // All values in a point share one broker timestamp.
    if (old.account.observedAt && old.account.observedAt !== point.account.observedAt) return false;
    if (!fillBag(old.account, point.account, ACCOUNT_FIELDS)) return false;
    old.account.observedAt ??= point.account.observedAt;
    return true;
  }
  let filled = false;
  for (const [id, desk] of Object.entries(point.desks)) {
    const prior = old.desks[id];
    if (!prior) {
      if (MONEY_FIELDS.some(f => desk.money[f])) { old.desks[id] = desk; filled = true; }
    } else if (deskBasis(prior) === deskBasis(desk) && fillBag(prior.money, desk.money, MONEY_FIELDS)) filled = true;
  }
  // A conflicting input may carry a valid total for its own three desks
  // that no longer describes the preserved observations.
  const comparable = MONEY_FIELDS.filter(f => point.totals[f] && DESKS.every(id =>
    old.desks[id]?.money[f]?.amount === point.desks[id]?.money[f]?.amount &&
    !old.desks[id]?.money.reasons?.[f] && deskBasis(old.desks[id]) === deskBasis(point.desks[id])));
  return fillBag(old.totals, point.totals, comparable) || filled;
}

function mergePoints(old, input, fill, count) {
  const points = new Map(old.map(p => [p.t, p]));
  const modified = new Set();
  for (const point of input) {
    const prior = points.get(point.t);
    if (!prior) {
      points.set(point.t, point);
      count.added++;
    } else if (fill && fillPoint(prior, point)) {
      // A second partial row can complete an addition in this batch.
      // Count the timestamp once, even if compaction later omits it.
      if (!modified.has(point.t)) count.gapFilled++;
    } else { count.skipped++; continue; }
    modified.add(point.t);
  }
  return [...points.values()].sort(byTime);
}

// Row skips include duplicates. Count distinct submitted timestamps separately,
// using only observations that will survive the write. A reporting gap is
// bridged only when the entire path between its original endpoints is proven.
function summarize(before, after, submitted, count, previous, continuity) {
  const { added, gapFilled: updated, compacted = 0 } = count;
  const summary = { added, updated, unchanged: submitted.size - added - updated - compacted,
    compacted, gapsBridged: 0, gapsRemaining: 0 };
  const oldClaims = continuityClaims(previous), claims = continuityClaims(continuity);
  const gap = (a, b, pairs) => Date.parse(b) - Date.parse(a) > GAP_MS && !pairs.has(`${a}/${b}`);
  if (continuity) summary.desksCovered = Object.fromEntries(DESKS.map(id => [id, 0]));
  // Both compactors preserve every old point during an import.
  let next = 0, broken = false;
  for (const [i, point] of after.entries()) {
    if (i && gap(after[i - 1].t, point.t, claims)) {
      summary.gapsRemaining++;
      broken = true;
    }
    if (point.t === before[next]?.t) {
      if (next && !broken && gap(before[next - 1].t, point.t, oldClaims)) summary.gapsBridged++;
      next++;
      broken = false;
    }
    if (continuity && submitted.has(point.t)) for (const id of DESKS) {
      const bag = point.desks[id]?.money;
      if (MONEY_FIELDS.some(f => bag?.[f] && !bag.reasons?.[f])) summary.desksCovered[id]++;
    }
  }
  return summary;
}

// Rebuild candidates from accepted values, never from a conflicting duplicate.
// A later observation in an import cannot replace an existing exact close.
function dailyCandidates(history, account, submitted) {
  const deskDates = new Set([...submitted.history].map(viennaDay));
  const accountDates = new Set();
  for (const { t, account: observation } of account) {
    if (submitted.account.has(t) && observation.observedAt) accountDates.add(viennaDay(observation.observedAt));
  }
  const desks = new Map(), accounts = new Map();
  for (const { t, desks: observations } of history) {
    const date = viennaDay(t);
    if (!deskDates.has(date)) continue;
    for (const [id, desk] of Object.entries(observations)) {
      if (!desk.money.equity || desk.money.reasons?.equity) continue;
      const { amount, currency } = desk.money.equity;
      const day = desks.get(date) ?? { date, desks: {} };
      day.desks[id] = { equityClose: { amount, currency }, observedAt: t, basis: deskBasis(desk) };
      desks.set(date, day);
    }
  }
  for (const { account: observation } of account) {
    if (!ACCOUNT_FIELDS.some(f => observation[f])) continue;
    const day = viennaDay(observation.observedAt);
    if (!accountDates.has(day)) continue;
    accounts.set(day, accountCloseForDay(accounts.get(day), day, observation));
  }
  return { desks, accounts };
}

function mergeDays(value, candidates, key, fill, count) {
  const days = new Map(value.days.map(day => [day[key], day]));
  // Keep the existing Results cache intact. If an import spans more
  // dates than it can mirror, prefer recent dates and report the rest.
  for (const [date, candidate] of [...candidates].sort(([a], [b]) => b.localeCompare(a))) {
    const prior = days.get(date);
    if (!prior && key === 'date' && days.size >= DESK_DAYS) {
      count.skipped++;
      count.capacitySkipped = (count.capacitySkipped ?? 0) + 1;
      continue;
    }
    if (!prior) { days.set(date, candidate); count.added++; continue; }
    let filled = false;
    if (fill && key === 'date') {
      for (const id of DESKS) if (!prior.desks[id] && candidate.desks[id]) {
        prior.desks[id] = candidate.desks[id]; filled = true;
      }
    } else if (fill) {
      for (const f of ACCOUNT_FIELDS) if (prior[f] === null && candidate[f]) {
        prior[f] = candidate[f]; prior[`${f}At`] = candidate[`${f}At`]; filled = true;
        if (prior[`${f}At`] > prior.t) prior.t = prior[`${f}At`];
      }
    }
    if (filled) count.gapFilled++;
    else count.skipped++;
  }
  return { ...value, days: [...days.values()].sort((a, b) => a[key].localeCompare(b[key])) };
}

function run() {
  const { values: flags } = parseArgs({ options: {
    'data-dir': { type: 'string' }, input: { type: 'string' }, 'dry-run': { type: 'boolean' },
    apply: { type: 'boolean' }, 'fill-null-gaps': { type: 'boolean' },
  } });
  const dir = flags['data-dir'], fill = flags['fill-null-gaps'];
  assert(dir && flags.input && !(flags.apply && flags['dry-run']), usage);
  assert(lstatSync(dir).isDirectory(), 'data_directory_required');
  const now = new Date().toISOString();
  const input = observations(readInput(flags.input), now);
  const report = { mode: flags.apply ? 'apply' : 'dry-run', history: counts(), accountHistory: counts(),
    deskCloses: counts(), accountCloses: counts(), files: [] };
  const writes = [], originals = new Map();
  const stat = file => lstatSync(file, { throwIfNoEntry: false });
  function load(name, cap) {
    const file = join(dir, name), info = stat(file);
    originals.set(file, info);
    if (!info) return;
    assert(info.isFile() && info.size <= cap, 'invalid_store');
    const body = readFileSync(file);
    assert(isUtf8(body), 'invalid_utf8');
    const value = JSON.parse(body);
    assert(value !== null && typeof value === 'object' && !Array.isArray(value), 'invalid_store');
    return value;
  }
  function store(name, cap, format, empty, validate) {
    const saved = load(name, cap), journal = load(`${name}.discontinuity.json`, 4096);
    if (saved) {
      assert(keysOnly(saved, ['format', 'value', 'discontinuity']) && saved.format === format);
      validate(saved.value);
    }
    const envelope = saved ?? { format, value: empty() };
    // A crash after preservation can leave only the loss journal. Carry it
    // into the replacement just as the live recorder does.
    if (journal && saved?.discontinuity !== undefined) assert(isDeepStrictEqual(journal, saved.discontinuity));
    const marker = journal ?? saved?.discontinuity;
    if (marker !== undefined) {
      assert(keysOnly(marker, ['at', 'reason', 'preservedAs']) && validInstant(marker.at) &&
        marker.reason === 'contract_invalid' && typeof marker.preservedAs === 'string' &&
        marker.preservedAs.startsWith(`${name}.damaged-`) &&
        basename(marker.preservedAs) === marker.preservedAs);
      envelope.discontinuity = marker;
    }
    return envelope;
  }
  function plan(name, value, cap) {
    const file = join(dir, name);
    assert(size(value) <= cap, 'storage_size_limit');
    assert(!stat(`${file}.next`), 'pending_store_write');
    report.files.push(name);
    writes.push({ file, value, cap });
  }
  const present = name => stat(join(dir, name)) || stat(join(dir, `${name}.discontinuity.json`));
  const accountName = present('account-history-state.json') ? 'account-history-state.json' : 'account-history.json';
  assert(accountName === 'account-history.json' || !present('account-history.json'), 'ambiguous_account_store');
  const saved = load('history-state.json', HISTORY_CAP);
  const old = saved ? storedHistory(saved) : null;
  const sidecar = load('history-continuity.json', CONTINUITY_CAP) ?? emptyContinuity();
  assert(validContinuity(sidecar));
  const short = store(accountName, ACCOUNT_HISTORY_CAP, ACCOUNT_HISTORY_FORMAT, emptyAccountHistory, validateAccountHistory);
  const daily = store('account-closes-state.json', ACCOUNT_CLOSES_CAP, ACCOUNT_CLOSES_FORMAT, emptyAccountCloses, validateAccountCloses);
  const ledger = store('desk-closes-state.json', DESK_CAP, DESK_FORMAT, emptyDeskCloses, validateDeskCloses);
  const prior = old?.points ?? [];
  // A claim must be adjacent both before and after the merge. Otherwise a
  // new point could activate a stale claim that never described the store.
  const oldContinuity = retainedContinuity(prior, sidecar.historySeq === old?.seq ? sidecar : null, old?.seq ?? null);
  const history = mergePoints(prior, input.history, fill, report.history);
  let account = mergePoints(short.value.points, input.account, fill, report.accountHistory);
  const submitted = { history: new Set(input.history.map(p => p.t)), account: new Set(input.account.map(p => p.t)) };
  const { desks, accounts } = dailyCandidates(history, account, submitted);
  let continuity = oldContinuity, nextHistory = old;
  if (changed(report.history)) {
    const receipt = old && history.at(-1).t === old.points.at(-1)?.t ? old.receivedAt : now;
    const value = { ...old, schema: CONTRACTS.contracts.history, seq: (old?.seq ?? 0) + 1,
      generatedAt: receipt, receivedAt: receipt, points: history };
    continuity = retainedContinuity(history, oldContinuity, value.seq);
    if (measureHistory(value) > HISTORY_CAP || history.length > HISTORY_POINTS) {
      const preserve = new Set(prior.map(p => p.t));
      const compacted = compactHistory(history, { now: receipt, continuity, preserve });
      value.points = compacted.points;
      value.compactedThrough = history.at(-1).t;
      continuity.intervals = compacted.intervals;
      report.history.compacted = history.length - value.points.length;
      report.history.added -= report.history.compacted;
      measureHistory(value);
    }
    nextHistory = validateHistory(value);
    assert(validContinuity(continuity));
  }
  const historySummary = summarize(prior, nextHistory?.points ?? [], submitted.history, report.history, oldContinuity, continuity);
  // At capacity every inserted sample may be thinned, yet still prove a
  // previously unknown interval. Publish that evidence exactly once.
  if (changed(report.history) || historySummary.gapsBridged) {
    if (sidecar.historySeq !== null || continuity.intervals.length) plan('history-continuity.json', continuity, CONTINUITY_CAP);
    plan('history-state.json', historyEnvelope(nextHistory), HISTORY_CAP);
  }
  if (changed(report.accountHistory)) {
    const receipt = account.at(-1).t === short.value.points.at(-1)?.t ? short.value.receivedAt : now;
    const value = { ...short.value, generatedAt: receipt, receivedAt: receipt, points: account };
    if (account.length > ACCOUNT_HISTORY_POINTS || size({ ...short, value }) > ACCOUNT_HISTORY_CAP - 4096) {
      const keep = new Set([...compactAccountPoints(account, receipt), ...short.value.points]);
      value.points = account.filter(p => keep.has(p));
      report.accountHistory.compacted = account.length - value.points.length;
      report.accountHistory.added -= report.accountHistory.compacted;
      account = value.points;
    }
    validateAccountHistory(value);
    if (changed(report.accountHistory)) plan(accountName, { ...short, value }, ACCOUNT_HISTORY_CAP);
  }
  ledger.value = validateDeskCloses(mergeDays(ledger.value, desks, 'date', fill, report.deskCloses));
  daily.value = validateAccountCloses(mergeDays(daily.value, accounts, 'day', fill, report.accountCloses));
  if (changed(report.deskCloses)) plan('desk-closes-state.json', ledger, DESK_CAP);
  if (changed(report.accountCloses)) plan('account-closes-state.json', daily, ACCOUNT_CLOSES_CAP);
  report.summary = {
    history: historySummary,
    accountHistory: summarize(short.value.points, account, submitted.account, report.accountHistory),
  };

  // Finish all validation before the first rename. The stopped-writer
  // requirement still applies across these per-file atomic replacements.
  if (flags.apply) {
    for (const [file, info] of originals) {
      const current = stat(file);
      assert(info?.ino === current?.ino && info?.ctimeMs === current?.ctimeMs, 'store_changed');
    }
    for (const { file, value, cap } of writes) atomicWrite(file, value, cap, 0o600);
  }
  console.log(JSON.stringify(report));
}

try { run(); }
catch (error) {
  // Avoid echoing raw input or account values in diagnostics.
  console.error('backfill-history:', error instanceof SyntaxError ? 'invalid_json' : error.code ?? error.message);
  process.exitCode = 1;
}
