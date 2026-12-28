#!/usr/bin/env node
// Offline only. Stop the board writer before importing into its data directory.
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, mkdtempSync, openSync, readSync,
  realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { constants as bufferLimits } from 'node:buffer';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { CONTRACTS, validateContract } from '../contracts/index.mjs';
import { MONEY_FIELDS } from '../contracts/panel-state.mjs';
import { validInstant } from '../contracts/schema-validator.mjs';
import { GAP_MS, viennaDay } from '../time.mjs';
import { readJson } from '../server/storage.mjs';
import { immutableJson } from '../server/account-store.mjs';
import { DESKS, HISTORY_CAP, HISTORY_POINTS, compactHistory, deskBasis, historyEnvelope, measureHistory,
  retainedContinuity, storedHistory, validateHistory } from '../server/history.mjs';
import { CONTINUITY_CAP, continuityClaims, emptyContinuity, validContinuity } from '../public/joe/history-continuity.js';
import { ACCOUNT_FIELDS, ACCOUNT_HISTORY_FORMAT, ACCOUNT_HISTORY_CAP, ACCOUNT_HISTORY_POINTS,
  ACCOUNT_CLOSES_CAP, ACCOUNT_CLOSES_FORMAT, accountCloseForDay, compactAccountPoints, emptyAccountCloses,
  emptyAccountHistory, exactEUR, validAccountObservation, validateAccountCloses, validateAccountHistory } from '../server/account-history.mjs';

const usage = 'node scripts/backfill-history.mjs --data-dir DIR --input FILE.json[l] [--dry-run | --apply] [--fill-null-gaps]';
const assert = (condition, message = 'contract_invalid') => { if (!condition) throw new Error(message); };
const keysOnly = (value, names) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(k => names.includes(k));
const size = value => Buffer.byteLength(JSON.stringify(value));
const byTime = (a, b) => a.t < b.t ? -1 : a.t > b.t ? 1 : 0;
const counts = () => ({ added: 0, skipped: 0, gapFilled: 0 });
const changed = count => count.added || count.gapFilled;
const stat = file => lstatSync(file, { throwIfNoEntry: false, bigint: true });
const sameFile = (a, b) => a?.dev === b?.dev && a?.ino === b?.ino;
const unchanged = (a, b) => sameFile(a, b) && a?.ctimeNs === b?.ctimeNs && a?.mtimeNs === b?.mtimeNs &&
  a?.size === b?.size && a?.mode === b?.mode && a?.nlink === b?.nlink;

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

// A UTF-8 character may straddle two reads. Bound one line by the History
// document limit, never the number of records.
function* jsonLines(file) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd, { bigint: true });
    assert(info.isFile(), 'invalid_input');
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const chunk = Buffer.allocUnsafe(64 * 1024);
    let tail = '', offset = 0;
    for (;;) {
      const n = readSync(fd, chunk);
      offset += n;
      assert(offset <= info.size, 'input_changed');
      const lines = decoder.decode(chunk.subarray(0, n), { stream: n > 0 }).split('\n');
      lines[0] = tail + lines[0];
      tail = n ? lines.pop() : '';
      // Most observations are tiny. Even three bytes per UTF-16 code
      // unit fit comfortably, so measure UTF-8 only near the line limit.
      const limit = CONTRACTS.limits.history;
      assert(tail.length <= limit, 'input_line_too_large');
      for (const line of lines) {
        if (line.length * 3 > limit) assert(Buffer.byteLength(line) <= limit, 'input_line_too_large');
        if (!/^[ \t\r]*$/.test(line)) yield JSON.parse(line);
      }
      if (!n) break;
    }
    assert(BigInt(offset) === info.size && unchanged(info, fstatSync(fd, { bigint: true })) &&
      unchanged(info, stat(file)), 'input_changed');
  } finally { closeSync(fd); }
}

function readInput(file) {
  if (file.endsWith('.jsonl')) return jsonLines(file);
  const data = readJson(file, bufferLimits.MAX_STRING_LENGTH);
  if (Array.isArray(data)) return data;
  if (keysOnly(data, ['points']) && Array.isArray(data.points)) return data.points;
  return [data];
}

// Bound the walk before calling recursive immutableJson on parsed input.
// The deepest History object is point.desks.j.money.equity.fx.
function shallowPoint(value, depth = 6) {
  if (!value || typeof value !== 'object') return true;
  if (!depth || Array.isArray(value)) return false;
  for (const key in value) if (!shallowPoint(value[key], depth - 1)) return false;
  return true;
}

// Validate even rows that turn out to be duplicates. Only supported
// observations can contribute fields or daily closes.
function observations(rows, now, prior, short, fill, report) {
  const history = merger(prior, fill, report.history);
  const account = merger(short, fill, report.accountHistory);
  for (const row of rows) {
    assert(keysOnly(row, ['t', 'desks', 'totals', 'account']) && validInstant(row.t) && row.t <= now &&
      (row.desks !== undefined || row.account !== undefined) && (!Object.hasOwn(row, 'totals') || row.desks !== undefined));
    const { t, desks, totals = {} } = row;
    if (desks !== undefined) {
      const point = { t, desks, totals };
      assert(validateContract('history', { schema: CONTRACTS.contracts.history, seq: 1,
        generatedAt: now, receivedAt: now, sizeBytes: 0, points: [point] }).ok);
      const bags = Object.values(desks).map(d => d.money);
      assert(bags.some(bag => MONEY_FIELDS.some(f => bag[f] || bag.reasons?.[f])));
      for (const bag of [totals, ...bags]) for (const f of MONEY_FIELDS) {
        // A reason alone cannot turn an omitted field into gap evidence.
        assert((bag[f] === null) === Boolean(bag.reasons?.[f]));
      }
      history.add(point);
    }
    if (row.account !== undefined) {
      const point = { t, account: row.account };
      // The row timestamp was checked above. Validate each observation (even
      // duplicates) without building and measuring a one-point store per row.
      assert(validAccountObservation(point.account) && (!point.account.observedAt || point.account.observedAt <= t));
      account.add(point);
    }
  }
  assert(history.submitted.size || account.submitted.size, 'empty_input');
  return { history: history.sorted(), account: account.sorted(), modified: history.modified,
    submitted: { history: history.submitted, account: account.submitted } };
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

// Resolve each valid row immediately. Repeated timestamps do not accumulate
// duplicate observations in memory, even on an out-of-order JSONL replay.
function merger(old, fill, count) {
  const points = new Map(old.map(p => [p.t, p]));
  const submitted = new Map(), modified = new Set();
  function add(point) {
    const prior = points.get(point.t);
    submitted.set(point.t, prior ?? point);
    if (!prior) {
      points.set(point.t, point);
      count.added++;
    } else if (fill && fillPoint(prior, point)) {
      // A second partial row can complete an addition in this batch.
      // Count the timestamp once, even if compaction later omits it.
      if (!modified.has(point.t)) count.gapFilled++;
    } else { count.skipped++; return; }
    modified.add(point.t);
  }
  return { add, submitted, modified, sorted: () => modified.size ? [...points.values()].sort(byTime) : old };
}

// Row skips include duplicates. Count distinct submitted timestamps separately,
// using only observations that will survive the write. A reporting gap is
// bridged only when the entire path between its original endpoints is proven.
function summarize(before, after, submitted, count, previous, continuity) {
  const { added, gapFilled: updated, compacted = 0 } = count;
  const summary = { added, updated, unchanged: submitted.size - added - updated - compacted,
    compacted, gapsBridged: 0, gapsRemaining: 0 };
  const claims = continuityClaims(continuity);
  const oldClaims = previous === continuity ? claims : continuityClaims(previous);
  if (continuity) summary.desksCovered = Object.fromEntries(DESKS.map(id => [id, 0]));
  // Both compactors preserve every old point during an import.
  let next = 0, broken = false, previousTime, previousOldTime;
  for (const [i, point] of after.entries()) {
    const time = Date.parse(point.t);
    if (i && time - previousTime > GAP_MS && !claims.has(`${after[i - 1].t}/${point.t}`)) {
      summary.gapsRemaining++;
      broken = true;
    }
    previousTime = time;
    if (point.t === before[next]?.t) {
      if (next && !broken && time - previousOldTime > GAP_MS &&
          !oldClaims.has(`${before[next - 1].t}/${point.t}`)) summary.gapsBridged++;
      previousOldTime = time;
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
  // Resolve civil dates once across both series. Broker time can differ from
  // generation time, and only the accepted row may select a recovery date.
  const dates = new Map();
  function dateOf(t) {
    if (!dates.has(t)) dates.set(t, viennaDay(t));
    return dates.get(t);
  }
  const accountDates = new Set();
  for (const { account: observation } of submitted.account.values()) {
    if (observation.observedAt) accountDates.add(dateOf(observation.observedAt));
  }
  const desks = new Map(), accounts = new Map();
  // Only resolve Vienna dates near submissions. The full day can include
  // retained observations on either side, with a different last exact
  // equity per desk. Visit each touched day once, newest sample first.
  for (let i = 0; submitted.history.size && i < history.length; i++) {
    if (!submitted.history.has(history[i].t)) continue;
    const date = dateOf(history[i].t);
    let first = i;
    while (first && dateOf(history[first - 1].t) === date) first--;
    while (i + 1 < history.length && dateOf(history[i + 1].t) === date) i++;
    const day = { date, desks: {} };
    for (let k = i; k >= first; k--) {
      const { t, desks: observations } = history[k];
      for (const [id, desk] of Object.entries(observations)) {
        if (day.desks[id] || !desk.money.equity || desk.money.reasons?.equity) continue;
        const { amount, currency } = desk.money.equity;
        day.desks[id] = { equityClose: { amount, currency }, observedAt: t, basis: deskBasis(desk) };
      }
    }
    if (Object.keys(day.desks).length) desks.set(date, day);
  }
  if (accountDates.size) for (const { account: observation } of account) {
    if (!ACCOUNT_FIELDS.some(f => observation[f])) continue;
    const day = dateOf(observation.observedAt);
    if (!accountDates.has(day)) continue;
    accounts.set(day, accountCloseForDay(accounts.get(day), day, observation));
  }
  return { desks, accounts };
}

function mergeDays(value, candidates, key, fill, count) {
  if (!candidates.size) return value;
  const days = new Map(value.days.map(day => [day[key], day]));
  // Keep the existing Results cache intact. If an import spans more
  // dates than it can mirror, prefer recent dates and report the rest.
  // Only the bounded desk cache needs newest-first admission at capacity.
  const entries = key === 'date' && days.size + candidates.size > DESK_DAYS
    ? [...candidates].sort(([a], [b]) => a < b ? 1 : a > b ? -1 : 0) : candidates;
  for (const [date, candidate] of entries) {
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
  if (!count.added) return value;
  return { ...value, days: [...days.keys()].sort().map(date => days.get(date)) };
}

function syncDirectory(dir) {
  const fd = openSync(dir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

// Finish every write and file sync before publishing even the sidecar.
// Renames are still per-file and require the writer to remain stopped.
function publish(dir, directory, originals, writes, checkInput) {
  function recheck() {
    checkInput();
    assert(sameFile(directory, stat(dir)), 'store_changed');
    for (const [file, info] of originals) assert(unchanged(info, stat(file)), 'store_changed');
  }
  recheck();
  const stage = mkdtempSync(join(dir, '.backfill-'));
  const stagingDirectory = stat(stage);
  assert(stagingDirectory?.isDirectory(), 'store_changed');
  const staged = new Map();
  try {
    // This private directory is already the staging area. Write each
    // premeasured body once and sync the directory once for the whole batch.
    for (const { name, body, bytes } of writes) {
      const tmp = join(stage, name);
      const fd = openSync(tmp, 'wx', 0o600);
      let written;
      try {
        fchmodSync(fd, 0o600);
        writeFileSync(fd, body);
        written = fstatSync(fd, { bigint: true });
        fsyncSync(fd);
      } finally {
        try { staged.set(tmp, fstatSync(fd, { bigint: true })); }
        finally { closeSync(fd); }
      }
      const info = staged.get(tmp);
      assert(unchanged(written, info) && info.size === BigInt(bytes) && (info.mode & 0o777n) === 0o600n, 'store_changed');
    }
    syncDirectory(stage);
    recheck();
    assert(sameFile(stagingDirectory, stat(stage)), 'store_changed');
    for (const [tmp, info] of staged)
      assert(info?.isFile() && info.nlink === 1n && unchanged(info, stat(tmp)), 'store_changed');
    for (const { name, file } of writes) {
      const tmp = join(stage, name);
      renameSync(tmp, file);
      staged.delete(tmp);
    }
    syncDirectory(dir);
  } finally {
    // A replacement in the staging area does not belong to this import.
    if (sameFile(stagingDirectory, stat(stage))) {
      for (const [tmp, info] of staged) if (unchanged(info, stat(tmp))) unlinkSync(tmp);
      try { rmdirSync(stage); } catch (error) { if (error.code !== 'ENOTEMPTY') throw error; }
    }
  }
}

function run() {
  const { values: flags, tokens } = parseArgs({ tokens: true, options: {
    'data-dir': { type: 'string' }, input: { type: 'string' }, 'dry-run': { type: 'boolean' },
    apply: { type: 'boolean' }, 'fill-null-gaps': { type: 'boolean' },
  } });
  const fill = flags['fill-null-gaps'];
  assert(flags['data-dir']?.trim() && flags.input?.trim() && !(flags.apply && flags['dry-run']) &&
    tokens.length === Object.keys(flags).length, usage);
  const dir = resolve(flags['data-dir']);
  const directory = stat(dir);
  assert(directory?.isDirectory() && realpathSync.native(flags['data-dir']) === dir, 'data_directory_required');
  const parent = dirname(flags.input);
  assert(realpathSync.native(parent) === resolve(parent), 'invalid_input');
  const input = stat(flags.input);
  assert(input?.isFile(), 'invalid_input');
  const checkInput = () => assert(unchanged(input, stat(flags.input)) &&
    realpathSync.native(parent) === resolve(parent), 'input_changed');
  const now = new Date().toISOString();
  const report = { mode: flags.apply ? 'apply' : 'dry-run', history: counts(), accountHistory: counts(),
    deskCloses: counts(), accountCloses: counts(), files: [] };
  const writes = [], originals = new Map();
  // An interrupted save may concern a journal or the alternate account
  // filename, even if this particular import does not plan to replace it.
  function checkPending(file) {
    const tmp = `${file}.next`;
    assert(!stat(tmp), 'pending_store_write');
    originals.set(tmp, undefined);
  }
  function load(name, cap) {
    const file = join(dir, name), info = stat(file);
    if (!originals.has(file)) checkPending(file);
    else assert(unchanged(originals.get(file), info), 'store_changed');
    originals.set(file, info);
    if (!info) return;
    assert(info.isFile() && info.size <= cap, 'invalid_store');
    const value = readJson(file, cap);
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
        marker.reason === 'contract_invalid' && typeof marker.preservedAs === 'string');
      const base = `${name}.damaged-${marker.at}`;
      assert(marker.preservedAs.startsWith(base) && /^(?:-[1-9][0-9]*)?$/.test(marker.preservedAs.slice(base.length)));
      envelope.discontinuity = marker;
    }
    return envelope;
  }
  function plan(name, value, cap) {
    const file = join(dir, name);
    const body = JSON.stringify(value), bytes = Buffer.byteLength(body);
    assert(bytes <= cap, 'storage_size_limit');
    report.files.push(name);
    writes.push({ name, file, body, bytes });
  }
  // A new alternate store or loss journal would make the directory ambiguous
  // even when nothing we loaded changed. Include both names in the recheck.
  function present(name) {
    const file = join(dir, name), journal = `${file}.discontinuity.json`;
    checkPending(file);
    checkPending(journal);
    originals.set(file, stat(file));
    originals.set(journal, stat(journal));
    return originals.get(file) || originals.get(journal);
  }
  const accountName = present('account-history-state.json') ? 'account-history-state.json' : 'account-history.json';
  assert(accountName === 'account-history.json' || !present('account-history.json'), 'ambiguous_account_store');
  const saved = load('history-state.json', HISTORY_CAP);
  const prior = saved?.value?.points ?? [];
  function readBatch() {
    const sidecar = load('history-continuity.json', CONTINUITY_CAP) ?? emptyContinuity();
    assert(validContinuity(sidecar));
    const short = store(accountName, ACCOUNT_HISTORY_CAP, ACCOUNT_HISTORY_FORMAT, emptyAccountHistory, validateAccountHistory);
    const daily = store('account-closes-state.json', ACCOUNT_CLOSES_CAP, ACCOUNT_CLOSES_FORMAT, emptyAccountCloses, validateAccountCloses);
    const ledger = store('desk-closes-state.json', DESK_CAP, DESK_FORMAT, emptyDeskCloses, validateDeskCloses);
    return { sidecar, short, daily, ledger, ...observations(readInput(flags.input), now, prior, short.value.points, fill, report) };
  }
  // Without gap repair the merge only reads prior timestamp strings. At
  // capacity, wait for a real addition before paying to freeze retained rows.
  let batch;
  if (!fill && Array.isArray(prior) && prior.length === HISTORY_POINTS && prior.every(p => typeof p?.t === 'string')) {
    try { batch = readBatch(); }
    catch (error) {
      storedHistory(saved); // A damaged History still takes precedence.
      throw error;
    }
    // At the continuity limit a new proof can fail before the second check.
    // Only storedHistory can establish which immutable rows are valid.
    if (batch.modified.size && batch.sidecar.intervals.length < 10000 && prior.every(p => shallowPoint(p)))
      immutableJson(prior);
  }
  const old = saved ? storedHistory(saved) : null;
  const { sidecar, short, daily, ledger, history, account: mergedAccount, submitted, modified } = batch ?? readBatch();
  // A claim must be adjacent both before and after the merge. Otherwise a
  // new point could activate a stale claim that never described the store.
  const oldContinuity = retainedContinuity(prior, sidecar.historySeq === old?.seq ? sidecar : null, old?.seq ?? null);
  let account = mergedAccount;
  let continuity = oldContinuity, nextHistory = old;
  if (changed(report.history)) {
    const receipt = old && history.at(-1).t === old.points.at(-1)?.t ? old.receivedAt : now;
    const value = { ...old, schema: CONTRACTS.contracts.history, seq: (old?.seq ?? 0) + 1,
      generatedAt: receipt, receivedAt: receipt, points: history };
    continuity = retainedContinuity(history, oldContinuity, value.seq);
    // The shared sidecar cannot prove an omitted desk or field existed
    // between two thinned rows just because we repaired its endpoints.
    continuity.intervals = continuity.intervals.filter(([a, b]) => !modified.has(a) && !modified.has(b));
    if (history.length > HISTORY_POINTS || measureHistory(value) > HISTORY_CAP) {
      const preserve = new Set(prior.map(p => p.t));
      const compacted = compactHistory(history, { now: receipt, continuity, preserve });
      // The bounded sidecar prefers recent pairs. A new bridge must not
      // silently turn an unrelated, previously proven interval into a gap.
      const kept = new Set(compacted.intervals.map(([a, b]) => `${a}/${b}`));
      assert(continuity.intervals.every(([a, b]) => Date.parse(b) - Date.parse(a) <= GAP_MS ||
        kept.has(`${a}/${b}`)), 'continuity_size_limit');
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
  // Daily evidence includes accepted rows even when the point stores thin them.
  const { desks, accounts } = dailyCandidates(history, mergedAccount, submitted);
  ledger.value = mergeDays(ledger.value, desks, 'date', fill, report.deskCloses);
  daily.value = mergeDays(daily.value, accounts, 'day', fill, report.accountCloses);
  if (changed(report.deskCloses)) {
    validateDeskCloses(ledger.value);
    plan('desk-closes-state.json', ledger, DESK_CAP);
  }
  if (changed(report.accountCloses)) {
    validateAccountCloses(daily.value);
    plan('account-closes-state.json', daily, ACCOUNT_CLOSES_CAP);
  }
  report.summary = {
    history: historySummary,
    accountHistory: summarize(short.value.points, account, submitted.account, report.accountHistory),
  };

  if (flags.apply && writes.length) publish(dir, directory, originals, writes, checkInput);
  else checkInput();
  console.log(JSON.stringify(report));
}

try { run(); }
catch (error) {
  // Avoid echoing raw input or account values in diagnostics.
  const reason = error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA' || error.message === 'invalid_utf8' ? 'invalid_utf8'
    : error instanceof SyntaxError ? 'invalid_json'
    : /^[A-Z][A-Z0-9_]*$/.test(error.code) ? error.code
    : error.message === usage || /^[a-z_]+$/.test(error.message) ? error.message : 'contract_invalid';
  console.error('backfill-history:', reason);
  process.exitCode = 1;
}
