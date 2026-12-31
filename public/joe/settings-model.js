// Settings: the fleet settings' fields, their validation, the draft and its
// diff, and the edit flow's states (Edit, Review changes, Confirm, Send).
// Pure functions over plain data; settings.js draws them, fleet-write.js is
// the only place a reviewed draft leaves the browser. Paper is fixed: no
// function here can produce anything but mode "paper".
import { age, digits, money, NB } from './format.js';
import { brokerCheckAge, brokerState, capital, cellReason, dataAge, FEED_STOPPED_S, STALE_AFTER_S } from './health.js';
import { observedInterval, toColumns, validMillis } from './history-model.js';
import { compareDates, fmtDM, viennaDate, viennaMidnight } from './results-model.js';
import { gatewayCheckAgeMs } from './contracts/gateway.mjs';
import { validDate, validInstant } from './contracts/schema-validator.mjs';
import { boardSettingsDiagnostics, validateBoardSettings } from './board-settings-validation.js';

const FRESHNESS_LABELS = {
  data: 'Board data', history: 'History', results: 'Results', 'fleet-config': 'Fleet settings', gateway: 'Broker check',
};

function freshnessRow(key, state, tone, seconds, reason = '') {
  const ago = Number.isFinite(seconds) && seconds >= 0 ? `${age(seconds)} ago` : '—';
  return { key, label: FRESHNESS_LABELS[key], state, tone, age: ago, reason };
}

function feedRow(key, feed, cell) {
  const reason = feed?.reason ?? cell?.reason;
  if (!feed?.value) return reason
    ? freshnessRow(key, 'Missing', 'bad', null, cellReason(reason))
    : freshnessRow(key, 'Not loaded', 'none', null);

  const seconds = cell?.ageSeconds;
  if (!Number.isFinite(seconds) || seconds < 0)
    return freshnessRow(key, 'Unsure', 'warn', null, reason ? cellReason(reason) : 'update time unknown');

  // The stored revision stays current across unchanged reads, however old.
  const config = key === 'fleet-config';
  if (config && !feed.reason && (!reason || reason === 'snapshot_stale'))
    return freshnessRow(key, 'Current', 'ok', seconds);

  if (!config && seconds >= STALE_AFTER_S) {
    const stopped = seconds >= FEED_STOPPED_S;
    // Late/Stopped and the age already say when an update is overdue.
    const why = reason && reason !== 'snapshot_stale' ? cellReason(reason) : '';
    return freshnessRow(key, stopped ? 'Stopped' : 'Late', stopped ? 'bad' : 'warn', seconds, why);
  }
  if (reason || cell.state !== 'fresh') return freshnessRow(key, 'Degraded', 'warn', seconds, cellReason(reason));
  return freshnessRow(key, 'Fresh', 'ok', seconds);
}

function brokerRow(states, data) {
  if (!data) return freshnessRow('gateway', 'Not loaded', 'none', null);
  if (!data.safety?.gateway) return freshnessRow('gateway', 'Unsure', 'warn', null, 'no check reported');
  const check = brokerCheckAge(states, data);
  const { word, tone } = brokerState(states, data);
  if (word === 'down' || word === 'degraded')
    return freshnessRow('gateway', word === 'down' ? 'Down' : 'Unstable', tone, check);
  if (check === null) return freshnessRow('gateway', 'Unsure', 'warn', null, 'check time unknown');
  return freshnessRow('gateway', word === 'OK' ? 'OK' : 'Unsure', tone, check);
}

export const signedOut = (feeds = {}, states = {}) => states.session === 'signed-out' || Object.values(feeds).some(feed => feed?.reason === 'auth_required');

// Use the feed's own progress clock for Board data, independent of any
// money cell or broker failure. The other feeds already have panel states.
export function freshnessRows({ feeds = {}, states = {}, now } = {}) {
  if (signedOut(feeds, states))
    return Object.keys(FRESHNESS_LABELS).map(key => freshnessRow(key, 'Signed out', 'none', null));

  const board = validInstant(now) ? dataAge(feeds, now) : {};
  return [
    feedRow('data', feeds.data, { ...board, ageSeconds: board.frozen }),
    ...['history', 'results', 'fleet-config'].map(key => feedRow(key, feeds[key], states[key])),
    brokerRow(states, feeds.data?.value),
  ];
}

export function freshnessSummary(rows = []) {
  if (rows.some(row => row.state === 'Signed out')) return { summary: 'Signed out', tone: 'none' };
  const total = Object.keys(FRESHNESS_LABELS).length;
  const current = rows.filter(row => row.tone === 'ok').length;
  if (current === total) return { summary: `All ${total} checks current.`, tone: 'ok' };

  const count = `${current} of ${total} checks current`;
  for (const tone of ['bad', 'warn']) {
    const issues = rows.filter(row => row.tone === tone).map(row => `${row.label} ${row.state.toLowerCase()}`);
    if (issues.length) return { summary: `${count}.`, tone, issues };
  }
  return { summary: current ? `${count}.` : 'Not loaded.', tone: 'none' };
}

function coverageRange(from, to) {
  const when = date => `${fmtDM(date)}${NB}${date.slice(0, -6)}`;
  return from === to ? when(from) : `${when(from)} – ${when(to)}`;
}

// Count Vienna dates with readings, including partial days. History already
// knows which long intervals stayed continuous through compaction.
export function historyCoverageSummary(historyState) {
  if (historyState?.reason === 'auth_required' || historyState?.state === 'unavailable') return null;
  const { columns, points } = historyState?.value ?? {};
  const cols = columns ?? (Array.isArray(points) && points.every(p => validInstant(p?.t)) ? toColumns(points) : null);
  if (!Number.isSafeInteger(cols?.n) || cols.n <= 0 || cols.t?.length !== cols.n) return null;

  let days = 0, firstDate, lastDate, gapCount = 0;
  for (let i = 0; i < cols.n; i++) {
    if (!validMillis(cols.t[i]) || (i && cols.t[i] <= cols.t[i - 1])) return null;
    const date = viennaDate(cols.t[i]);
    firstDate ??= date;
    if (date !== lastDate) days++;
    lastDate = date;
    if (i && !observedInterval(cols, i)) gapCount++;
  }
  const range = coverageRange(firstDate, lastDate);
  const detail = cols.n === 1 ? 'one reading' : gapCount ? `${digits(gapCount, 0)}${NB}gap${gapCount === 1 ? '' : 's'}` : 'no gaps';
  const label = `History · ${digits(days, 0)}${NB}day${days === 1 ? '' : 's'} · ${detail}\n${range}`;
  return { days, firstDate, lastDate, gapCount, label };
}

// As in Results' visitCloses, a gap anywhere in the report can hide closes.
// A partial day without a reason is normal only on the report's as-of date.
function incompleteResultsCoverage({ days, missingDays, partialDays, partialDetails }, trackingStart, cutoff) {
  const asOf = Number.isFinite(cutoff) ? viennaDate(cutoff) : null;
  const inWindow = date => validDate(date) && (!trackingStart || compareDates(date, trackingStart) >= 0) &&
    (!asOf || compareDates(date, asOf) <= 0);
  for (const date of missingDays ?? []) if (inWindow(date)) return true;

  const gap = (date, day) => inWindow(date) && (date !== asOf || day?.partialReasons?.length);
  if (Array.isArray(days)) return days.some(day => day?.coverage === 'partial' && gap(day.date, day));
  for (const date of partialDays ?? []) if (gap(date, partialDetails?.get(date))) return true;
  return false;
}

// The board keeps the worker's trade columns instead of the raw trades.
// Daily equity readings can extend beyond the first and last trade.
export function resultsCoverageSummary(resultsState) {
  if (resultsState?.reason === 'auth_required' || resultsState?.state === 'unavailable') return null;
  const value = resultsState?.value ?? resultsState ?? {};
  const { trades, index } = value;
  const cols = index?.trades;
  if (cols) {
    if (!Number.isSafeInteger(cols.n) || cols.n < 0 || cols.closedAt?.length !== cols.n || cols.desk?.length !== cols.n) return null;
  } else if (!Array.isArray(trades)) return null;

  // Match Results' inclusive report window. A bare trade list can omit either bound.
  const { trackingStart, generatedAt, receivedAt } = index?.meta ?? value;
  if ((trackingStart !== undefined && !validDate(trackingStart)) ||
      [generatedAt, receivedAt].some(t => t !== undefined && !validInstant(t))) return null;
  const start = trackingStart ? viennaMidnight(trackingStart) : -Infinity;
  const cutoff = Math.min(generatedAt ? Date.parse(generatedAt) : Infinity, receivedAt ? Date.parse(receivedAt) : Infinity);
  const n = cols?.n ?? trades.length;
  const desks = new Set();
  let count = 0, first = Infinity, last = -Infinity, hasValidClose = false;
  for (let i = 0; i < n; i++) {
    if (cols && !Number.isInteger(cols.desk[i])) return null;
    const desk = cols ? DESK_IDS[cols.desk[i]] : trades[i]?.desk;
    if (cols && (!desk || !validMillis(cols.closedAt[i]))) return null;
    if (!DESK_IDS.includes(desk) || (!cols && !validInstant(trades[i].closedAt))) continue;
    const closed = cols ? cols.closedAt[i] : Date.parse(trades[i].closedAt);
    if (!Number.isFinite(closed)) continue;
    hasValidClose = true;
    if (closed < start || closed > cutoff) continue;
    count++;
    desks.add(desk);
    first = Math.min(first, closed);
    last = Math.max(last, closed);
  }
  if (n && !hasValidClose) return null;
  const incomplete = incompleteResultsCoverage(index ?? value, trackingStart, cutoff);
  if (!count) {
    const label = incomplete
      ? 'Results incomplete\nNo closed paper trades recorded. Some may be missing.'
      : 'Results · No closed paper trades yet.';
    return { count: 0, deskCount: 0, from: null, to: null, incomplete, label };
  }
  const deskCount = desks.size, from = viennaDate(first), to = viennaDate(last);
  const total = `${digits(count, 0)}${NB}closed paper trade${count === 1 ? '' : 's'}`;
  const scope = `${deskCount}${NB}desk${deskCount === 1 ? '' : 's'}`;
  const detail = incomplete ? `Results incomplete · ${total} recorded` : `Results · ${total}`;
  const label = `${detail}\n${scope} · ${coverageRange(from, to)}`;
  return { count, deskCount, from, to, incomplete, label };
}

const DESK_STATE = {
  working: { state: 'Working', tone: 'ok' },
  'sit-out': { state: 'Sitting out', tone: 'none' },
  stuck: { state: 'Stuck', tone: 'bad' },
};

function deskCheckIn(heartbeatAt, generatedAt, elapsed) {
  if (heartbeatAt == null) return { state: 'Check-in missing', tone: 'bad' };
  const ms = gatewayCheckAgeMs({ checkedAt: heartbeatAt }, generatedAt, elapsed);
  if (ms === null) return { state: 'Check-in time unknown', tone: 'warn' };
  const seconds = ms / 1000, ago = `${age(seconds)} ago`;
  if (seconds >= FEED_STOPPED_S) return { state: 'Stale check-in', tone: 'bad', age: ago };
  if (seconds >= STALE_AFTER_S) return { state: 'Late check-in', tone: 'warn', age: ago };
  return { state: 'Checked in', tone: 'ok', age: ago };
}

// Desk's open counts come from the fresh positions panel, independently
// of the desks' check-ins. An unavailable panel never means zero positions.
function deskPositions(count, cell) {
  if (Number.isSafeInteger(count) && count >= 0)
    return count ? `${count}${NB}open position${count === 1 ? '' : 's'}` : 'No open positions';
  if (!cell || cell.state === 'not reported') return 'Positions not reported';
  return cell.state === 'stale' ? 'Positions not current' : 'Positions unavailable';
}

export function deskStatusSummary({ feeds = {}, states = {}, now } = {}, counts) {
  if (signedOut(feeds, states)) return { summary: 'Signed out', rows: [] };
  const feed = feeds.data, data = feed?.value;
  if (!data) return { summary: feed?.reason ? capital(cellReason(feed.reason)) : 'Not loaded', rows: [] };
  const desks = data.mode === 'PAPER' && Array.isArray(data.desks) ? data.desks.filter(d => DESK_IDS.includes(d?.id)) : [];
  if (!desks.length) return { summary: 'No paper desks reported', rows: [] };

  // Measure the initial age on the producer's clock, then advance it from
  // the last change of generation. A repeated snapshot cannot reset it.
  const anchor = feed.generatedAdvancedAt === undefined ? data.receivedAt : feed.generatedAdvancedAt;
  const elapsed = validInstant(now) && validInstant(data.receivedAt) && validInstant(anchor) && anchor <= data.receivedAt && data.receivedAt <= now
    ? Date.parse(now) - Date.parse(anchor) : null;
  // Some snapshots omit check-ins altogether. Explain that once, without
  // marking every desk as having missed a check-in.
  const checkIns = desks.some(d => d.heartbeatAt != null);
  const rows = desks.map(d => {
    const label = typeof d.label === 'string' && d.label.trim() ? d.label.trim() : DESK_NAME[d.id];
    const status = typeof d.state === 'string' && Object.hasOwn(DESK_STATE, d.state) ? DESK_STATE[d.state] : { state: 'Not reported', tone: 'none' };
    return { key: d.id, label, ...status, positions: deskPositions(counts?.[d.id], states.positions),
      checkIn: checkIns ? deskCheckIn(d.heartbeatAt, data.generatedAt, elapsed) : null };
  });
  const recent = rows.filter(row => row.checkIn?.tone === 'ok').length;
  const summary = checkIns ? `${recent} of ${rows.length} ${rows.length === 1 ? 'desk' : 'desks'} reported in the last minute.` : 'Check-ins not reported.';
  return { summary, rows };
}

// Display settings have their own save; never add them to the fleet draft.
const ACCOUNT_START_UNSET = "Not set: the whole account's 'Since start' stays hidden until you set it.";
export function accountStartRow(snapshot) {
  const value = { accountStart: snapshot?.accountStart };
  const valid = !validateBoardSettings(value) && ((snapshot?.reason === null) === (value.accountStart !== null));
  const start = valid && snapshot.reason === null ? value.accountStart : null;
  const reason = snapshot?.reason;
  const note = ({ loading: 'Loading the saved account start.', missing: 'No account start has been saved.',
    invalid: 'The saved account start is invalid. Set it again.', unreadable: 'The saved account start could not be read. Retry or save it again.',
    refresh_failed: 'The account start could not be refreshed. Retry before saving.' })[reason] ?? '';
  return { text: start ? `Account start: ${money(start.amountEur)} on ${start.date}` : ACCOUNT_START_UNSET,
    note: valid ? note : 'The account start could not be checked. Retry before saving.',
    editable: valid && ['missing', 'invalid', 'unreadable', 'unset', null].includes(reason) };
}
export function accountStartDraft(start) {
  return { amount: start ? String(start.amountEur) : '', date: start?.date ?? '', clear: false };
}
// A new read can reorder JSON fields without changing the saved value.
export const accountStartBase = start => JSON.stringify(start && [start.amountEur, start.date]);
export function reviewAccountStart(draft, snapshot) {
  if (!accountStartRow(snapshot).editable) return { error: 'Refresh the saved account start before reviewing.' };
  const amount = String(draft.amount ?? '').trim().replace(',', '.');
  const amountEur = /^-?\d+(?:\.\d{1,2})?$/.test(amount) ? Number(amount) : null;
  const value = { accountStart: draft.clear ? null : { amountEur, date: draft.date } };
  const diagnostics = boardSettingsDiagnostics(value);
  // Near the safe-cent limit, different decimal inputs can become the
  // same Number. Require the exact cents to survive JSON serialization.
  if (!draft.clear && !diagnostics.some(issue => issue.path === 'accountStart.amountEur')) {
    if (canonicalDecimal(amount) !== String(amountEur)) diagnostics.unshift({ path: 'accountStart.amountEur',
      reason: 'Enter a smaller EUR amount so the exact cents can be saved.' });
  }
  if (diagnostics.length) {
    const errors = {};
    for (const issue of diagnostics) {
      const field = issue.path === 'accountStart.amountEur' ? 'amount' : 'date';
      if (field === 'amount' && amountEur === null)
        issue.reason = 'Enter a positive EUR amount with at most two decimal places. Use a decimal point or comma, without grouping.';
      errors[field] = issue.reason;
    }
    return { error: diagnostics[0].reason, errors, diagnostics };
  }
  const replacing = ['missing', 'invalid', 'unreadable'].includes(snapshot.reason);
  const changedFields = replacing || Boolean(value.accountStart) !== Boolean(snapshot.accountStart) ? ['accountStart']
    : ['amountEur', 'date'].filter(key => value.accountStart?.[key] !== snapshot.accountStart?.[key]).map(key => `accountStart.${key}`);
  if (!changedFields.length) return { error: 'Account start matches the saved value.' };
  return { value, base: accountStartBase(snapshot.accountStart), baseReason: snapshot.reason, changedFields,
    before: draft.clear && replacing ? `Replace the ${snapshot.reason} account start with 'not set'.` : accountStartRow(snapshot).text,
    after: accountStartRow({ ...value, reason: value.accountStart ? null : 'unset' }).text };
}

export const PREVIEW_KEY = 'joe-fleet-config-preview-v1';
// The two kept holdings the settings format requires; never removable.
export const KEEP_FLOOR = Object.freeze(['SXR8', 'TSLA']);
export const MAX_WINDOWS = 32;
export const MAX_WINDOW_DESKS = 32;
const ROUTINE_ID = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;
const SYMBOL = /^[A-Z0-9][A-Z0-9._-]{0,15}$/;
const HHMM = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
const PRINTABLE = /^[\x20-\x7e]+$/;
export const DAYS = Object.freeze(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
export const DAY_NAME = Object.freeze({ mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' });
export const DESK_IDS = Object.freeze(['j', 'joe', 'joel']);
export const DESK_NAME = Object.freeze({ j: 'J', joe: 'Joe', joel: 'Joel' });
export const deskName = id => Object.hasOwn(DESK_NAME, id) ? DESK_NAME[id] : id;
export const POLICY = Object.freeze({
  run_normally: 'Work runs normally',
  slow_nonessential: 'Nonessential work slows down',
  park_nonessential: 'Nonessential work is parked',
});

// Groups in spec §8.3 order. Leave the inline hint empty when the label,
// value or group already explains it. Every field retains its Learn tip.
// [key, label, hint, longer help, applies to, type, extra]
export const GROUPS = Object.freeze([
  { id: 'desks', icon: 'sliders', nav: 'Desk limits', title: 'Desk limits', purpose: 'Limits for paper desks and protection for kept holdings.', fields: [
    ['desks.maxBusyDesks', 'Busy desks at once', '', 'A whole number from 1 to 32. Limits how many learning desks may be busy together.', 'Paper learning-desk fleet', 'int', { min: 1, max: 32, unit: 'desks' }],
    ['desks.stage0.capEur', 'Capital cap per desk', 'Maximum for each first-stage desk.', 'In euros, from 0 to 1.000.000. A capital ceiling for first-stage paper work, not a daily loss limit.', 'First-stage paper desks', 'num', { min: 0, max: 1000000 }],
    ['desks.keep', 'Kept holdings', 'Desks can never trade these symbols.', 'SXR8 and TSLA always stay on the list. Other uppercase symbols are added with commas, for example DEMO,SPY. Kept holdings show on Desk and stay out of every result.', 'Holdings named in this list', 'symbols']] },
  { id: 'quota', icon: 'gauge', nav: 'AI capacity', title: 'AI capacity', purpose: 'Capacity kept free for monitoring and recovery.', fields: [
    ['quota.grok.reservePct', 'Grok capacity kept free', '', 'From 0 to 100 %. 10 % means 10 of every 100 units stay free for watching and recovery.', 'Grok usage policy', 'pct', { min: 0, max: 100 }],
    ['quota.codex.reservePct', 'Codex capacity kept free', '', 'From 0 to 100 %. 15 % means 15 of every 100 units stay free for watching and recovery.', 'Codex usage policy', 'pct', { min: 0, max: 100 }],
    ['quota.behavior.green', 'When capacity is plentiful', '', 'Fixed by the settings format: plenty of capacity always means normal work.', 'Fleet usage policy', 'fixed', { dot: 'ok', policy: true }],
    ['quota.behavior.amber', 'When capacity gets low', '', 'When capacity runs low, nonessential work either slows down or stops (parks).', 'Fleet usage policy', 'switch', { dot: 'warn', on: 'park_nonessential', off: 'slow_nonessential', text: 'Park nonessential work instead of slowing it' }],
    ['quota.behavior.red', 'When capacity is too low', '', 'Fixed by the settings format: too little capacity always parks nonessential work.', 'Fleet usage policy', 'fixed', { dot: 'bad', policy: true }]] },
  { id: 'cadence', icon: 'alarm', nav: 'Wake times', title: 'Wake times', purpose: 'Schedules use Vienna time. Routine names don’t set run times.', fields: [
    ['cadence.timeZone', 'Time zone', '', 'Fixed by the settings format, including daylight-saving changes.', 'All schedules', 'fixed', {}],
    ['cadence.usOpenArm', 'Earliest US-open start', '24-hour Vienna time.', '24-hour time, for example 15:35. Settings say when a routine may run; they do not show whether it ran.', 'US-open paper routine', 'time'],
    ['cadence.wakeWindows', 'When desks may wake', '', 'An empty list does not prove the desks are asleep; their scheduler may be set elsewhere.', 'Named paper desks, Vienna time', 'windows'],
    ['cadence.deskWatch', 'Desk watcher routine', '', 'Lowercase routine name. This names the routine; it is not how often it runs.', 'Desk monitoring', 'routine'],
    ['cadence.darwin', 'Learning review routine', '', 'Lowercase routine name; not a repeat interval.', 'Learning review', 'routine'],
    ['cadence.quotaGovernor', 'Capacity check routine', '', 'Lowercase routine name; not a timer.', 'Capacity governor', 'routine']] },
  { id: 'amy', icon: 'chat', nav: 'Amy’s check-ins', title: 'Amy’s check-ins', purpose: 'Check-in names don’t affect the schedule.', fields: [
    ['amy.routines.morning', 'Morning check-in', 'Today’s limits and priorities.', 'A label up to 80 characters. It does not set a run time.', 'Amy’s morning routine', 'text'],
    ['amy.routines.review', 'Desk review', 'Lessons and safeguards to review.', 'A label up to 80 characters. It does not set a run time.', 'Amy’s review routine', 'text'],
    ['amy.routines.close', 'Close of day', 'The day’s result.', 'A label up to 80 characters. It does not set a run time.', 'Amy’s close routine', 'text']] },
  { id: 'tools', icon: 'link', nav: 'Connections', title: 'Connections', purpose: 'Runtime state shows availability.', fields: [
    ['tools.statusSource', 'Where health comes from', '', 'Fixed by the settings format. A connection listed below may still be down; see Runtime state.', 'This board', 'fixed', {}],
    ['tools.entries', 'Expected connections', '', 'Declared names only; host connection settings and credentials stay in their host workflow.', 'Declared connections', 'entries']] },
  { id: 'secrets', icon: 'key', nav: 'Secret references', title: 'Secret references', purpose: 'Only names reach JoeDesk. Values stay hidden.', fields: [
    ['secretSlots.agenix', 'Host secret store', '', 'Reference names only. Rotation and injection stay in the host secret workflow.', 'Host secret store, read-only', 'refs'],
    ['secretSlots.janus', 'Handed-out secrets', '', 'Reference names only. Their values never enter this screen.', 'Secrets service, read-only', 'refs']] },
  { id: 'mac', icon: 'folder', nav: 'Old Mac paths', title: 'Old Mac paths', purpose: 'These old paths are for reference only.', fields: [
    ['mac.shared.configPath', 'Old settings mirror', '', 'JoeDesk never reads it. See the current file under Where this is defined.', 'Mac-side mirror', 'fixed', { why: 'Read-only · not used' }],
    ['mac.shared.docsPath', 'Old documentation folder', '', 'Kept for reference; it does not control the board.', 'Mac-side documentation', 'fixed', { why: 'Read-only · not used' }],
    ['mac.knobs.syncMode', 'How readers reload', 'Amy and the desks reload on a new version.', 'Fixed by the settings format: Amy and the desks reread the file only when its version changes.', 'Amy and desk processes', 'fixed', {}]] },
].map(g => Object.freeze({ ...g, fields: Object.freeze(g.fields.map(([key, label, help, long, scope, type, x = {}]) => Object.freeze({ key, label, help, long, scope, type, x: Object.freeze(x), group: g.id }))) })));

export const FIELDS = Object.freeze(GROUPS.flatMap(g => g.fields));
export const FIELD = Object.freeze(Object.fromEntries(FIELDS.map(f => [f.key, f])));
// Today's editability (the legacy editor's fields with editable !== false).
export const EDITABLE_TYPES = Object.freeze(['int', 'num', 'pct', 'symbols', 'time', 'routine', 'text', 'switch', 'windows']);
export const EDITABLE = Object.freeze(FIELDS.filter(f => EDITABLE_TYPES.includes(f.type)).map(f => f.key));
// Sub-keys shown beside their arrays, and the keys of Mode and Where this is defined.
export const ITEM_KEYS = Object.freeze({
  'cadence.wakeWindows': ['id', 'days', 'from', 'until', 'desks'].map(k => `cadence.wakeWindows[].${k}`),
  'tools.entries': ['id', 'label'].map(k => `tools.entries[].${k}`),
});
// An item key reads as its own name after its array's key ("id", "days").
export const itemName = key => key.slice(key.lastIndexOf('[].') + 3);
export const SOURCE_KEYS = Object.freeze(['$schema', 'schema', 'rev', 'updatedAt']);
// Every key Settings and System show, in page order.
export const SHOWN_KEYS = Object.freeze(['mode', ...FIELDS.flatMap(f => [f.key, ...(ITEM_KEYS[f.key] ?? [])]), ...SOURCE_KEYS]);

// What Settings calls a key in its messages and its change log. The server
// logs a change to the connections or the secret references under one masked
// name each; they read as their groups. A name not known here stays as it is.
const groupTitle = id => GROUPS.find(g => g.id === id).title;
const KEY_NAMES = new Map([['mode', 'Mode'], ...FIELDS.map(f => [f.key, f.label]),
  ['tools.[read-only]', groupTitle('tools')], ['secretSlots.[redacted]', groupTitle('secrets')]]);
export const isNamed = key => KEY_NAMES.has(key);
export const keyName = key => KEY_NAMES.get(key) ?? key;

// One home per setting: where each is read from, and what is never an input.
export const SOURCES = Object.freeze({
  'desks.maxBusyDesks': 'trading-team/CONFIG.md is an old policy note; JoeDesk does not read it',
  'desks.stage0.capEur': 'trading-team/CONFIG.md has old context; not used for this setting',
  'desks.keep': 'desk journals are evidence only; they never change the kept list',
  'quota.grok.reservePct': 'quota-state.json only reports current capacity',
  'quota.codex.reservePct': 'quota-state.json only reports current capacity',
  'quota.behavior.amber': 'quota-state.json only reports current capacity',
  'cadence.usOpenArm': 'schedulers must read this version; wiring is outside JoeDesk',
  'cadence.wakeWindows': 'schedulers must adopt these windows',
  'cadence.deskWatch': 'routine names in journals are history',
  'cadence.darwin': 'repeat intervals live in the scheduler',
  'cadence.quotaGovernor': 'routine names in journals are history',
  'amy.routines.morning': 'Amy’s routine definitions must read this version',
  'amy.routines.review': 'Amy’s routine definitions must read this version',
  'amy.routines.close': 'Amy’s routine definitions must read this version',
});

// Each field's Learn tip: the longer help, where it applies and the exact key.
export const FIELD_TERMS = Object.freeze(Object.fromEntries(FIELDS.map(f => [`f:${f.key}`, [f.label, `${f.long} Applies to: ${f.scope}.`, f.key]])));

// The schema's leaf keys: every property without properties of its own, and
// for an array of objects the array and each of its item keys.
export function schemaLeafKeys(schema) {
  const resolve = node => (node?.$ref ? schema.$defs[node.$ref.split('/').pop()] : node);
  const out = [];
  const walk = (raw, path) => {
    const node = resolve(raw);
    if (node.properties) { for (const [k, v] of Object.entries(node.properties)) walk(v, path ? `${path}.${k}` : k); return; }
    out.push(path);
    const item = node.type === 'array' ? resolve(node.items) : null;
    if (item?.properties) for (const k of Object.keys(item.properties)) walk(item.properties[k], `${path}[].${k}`);
  };
  walk(schema, '');
  return out;
}

export const get = (o, path) => path.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
function set(o, path, value) {
  const parts = path.split('.');
  let cursor = o;
  for (const p of parts.slice(0, -1)) cursor = cursor[p];
  cursor[parts.at(-1)] = value;
}
export const vnum = rev => (typeof rev === 'string' && /^fc-\d{6}$/.test(rev) ? Number(rev.slice(3)) : null);
export const nextRev = rev => (vnum(rev) === null || rev === 'fc-999999' ? null : `fc-${String(vnum(rev) + 1).padStart(6, '0')}`);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------- Draft values: each editable field as the text its control holds ----------
export const keepExtras = keep => (Array.isArray(keep) ? keep.filter(s => !KEEP_FLOOR.includes(s)) : []);
function canonicalDecimal(text) {
  const [whole, fraction = ''] = text.split('.');
  const tail = fraction.replace(/0+$/, '');
  return whole.replace(/^0+(?=\d)/, '') + (tail ? `.${tail}` : '');
}
// The complete normalized decimal for a cap, without exponent notation.
function capDecimal(n) {
  const [coefficient, exponent = '0'] = String(n).split('e');
  const [integer, fraction = ''] = coefficient.split('.');
  const all = integer + fraction, point = integer.length + Number(exponent);
  return point <= 0 ? `0.${'0'.repeat(-point)}${all}`
    : point >= all.length ? all.padEnd(point, '0') : `${all.slice(0, point)}.${all.slice(point)}`;
}
export function rawOf(field, config) {
  const v = get(config, field.key);
  if (field.type === 'symbols') return keepExtras(v).join(',');
  if (field.type === 'windows') return JSON.stringify(Array.isArray(v) ? v : []);
  if (field.type === 'num' && Number.isFinite(v)) return capDecimal(v);
  return v == null ? '' : String(v);
}
export const valuesOf = config => Object.fromEntries(EDITABLE.map(key => [key, rawOf(FIELD[key], config)]));

// Diagnostics use zero-based paths into the candidate. Only pass known-safe
// context here, never a raw draft, free text, unknown key or JSON parse error.
function diagnostic(path, reason, value) {
  return value === undefined ? { path, reason } : { path, reason, value };
}
function invalidField(diagnostics, at = null) {
  return Object.assign(new Error(diagnostics[0].reason), { diagnostics, at });
}
const routineId = v => typeof v === 'string' && v.length <= 64 && ROUTINE_ID.test(v);
const clockContext = v => typeof v === 'string' && /^\d{1,2}:\d{1,2}$/.test(v) ? v : undefined;
const WINDOW_KEYS = Object.freeze(['id', 'days', 'from', 'until', 'desks']);

function parseWindows(key, value) {
  let windows;
  try { windows = JSON.parse(value); } catch {
    throw invalidField([diagnostic(key, 'The wake windows could not be read. Reload Settings and try again.')]);
  }
  if (!Array.isArray(windows)) throw invalidField([diagnostic(key, 'Wake windows must be a list.')]);
  if (windows.length > MAX_WINDOWS) throw invalidField([diagnostic(key, `Use at most ${MAX_WINDOWS} wake windows.`, windows.length)]);

  const diagnostics = [], ids = new Map();
  let at = null;
  windows.forEach((w, i) => {
    const name = `Wake window ${i + 1}`, path = `${key}[${i}]`;
    function report(part, reason, context, index) {
      if (!diagnostics.length && part) at = { window: i, part };
      const target = part ? `${path}.${part}` : path;
      diagnostics.push(diagnostic(index === undefined ? target : `${target}[${index}]`, `${name} ${reason}`, context));
    }
    if (!w || typeof w !== 'object' || Array.isArray(w)) {
      report(null, 'must be an object with a name, days, times and desks.');
      return;
    }
    if (!routineId(w.id)) report('id', 'needs a lowercase name, for example us-session.');
    else if (ids.has(w.id)) report('id', `has the same name as wake window ${ids.get(w.id) + 1}. Choose a unique name.`);
    else ids.set(w.id, i);

    function checkList(part, item, limit, valid, safeValues, hint) {
      const entries = w[part];
      if (!Array.isArray(entries)) return report(part, `needs a list of ${part}.`);
      if (!entries.length) return report(part, `needs at least one ${item}.`);
      if (entries.length > limit) return report(part, `can have at most ${limit} ${part}.`, entries.length);
      const seen = new Map();
      entries.forEach((entry, j) => {
        if (!valid(entry)) report(part, `has an invalid ${item} at position ${j + 1}. ${hint}`, undefined, j);
        else if (seen.has(entry)) report(part, `repeats the ${item} at position ${seen.get(entry) + 1}. Remove the duplicate at position ${j + 1}.`,
          safeValues.includes(entry) ? entry : undefined, j);
        else seen.set(entry, j);
      });
    }
    checkList('days', 'day', DAYS.length, d => DAYS.includes(d), DAYS, 'Use mon, tue, wed, thu, fri, sat or sun.');
    for (const part of ['from', 'until']) {
      if (typeof w[part] !== 'string' || !HHMM.test(w[part])) report(part, 'times must use 24-hour time like 15:25.', clockContext(w[part]));
    }
    checkList('desks', 'desk', MAX_WINDOW_DESKS, routineId, DESK_IDS, 'Use a lowercase desk ID of up to 64 characters.');
    if (Object.keys(w).some(k => !WINDOW_KEYS.includes(k))) report(null, 'accepts only id, days, from, until and desks.');
  });
  if (diagnostics.length) throw invalidField(diagnostics, at);
  return windows.map(w => ({ id: w.id, days: DAYS.filter(d => w.days.includes(d)), from: w.from, until: w.until, desks: w.desks.slice() }));
}

// Preserve the first message and control for the editor. Review can also
// show all the problems in one schedule without reparsing the draft.
export function parseField(field, raw) {
  const value = String(raw ?? '').trim();
  const fail = (reason, context, path = field.key) => { throw invalidField([diagnostic(path, reason, context)]); };
  if (field.type === 'windows') return parseWindows(field.key, value);
  if (field.type === 'switch') {
    if (![field.x.on, field.x.off].includes(value)) fail(`${field.label} is invalid.`);
    return value;
  }
  if (field.type === 'int' || field.type === 'pct') {
    if (!/^-?[0-9]+$/.test(value)) fail(`${field.label} must be a whole number.`);
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < field.x.min || n > field.x.max) fail(`${field.label} must be from ${field.x.min} to ${field.x.max}.`, Number.isSafeInteger(n) ? n : undefined);
    return n;
  }
  if (field.type === 'num') {
    if (!/^-?(?:0|[1-9][0-9]*)(?:[.,][0-9]+)?$/.test(value)) fail(`${field.label} must be a number of euros, for example 250.`);
    const decimal = value.replace(',', '.'), n = Number(decimal);
    if (!Number.isFinite(n) || value.startsWith('-') || n < field.x.min || n > field.x.max)
      fail(`${field.label} must be from ${digits(field.x.min, 0)} to ${digits(field.x.max, 0)} euros.`, Number.isFinite(n) ? n : undefined);
    if (canonicalDecimal(decimal) !== capDecimal(n)) fail(`${field.label} needs fewer significant digits to save it without rounding.`);
    return n;
  }
  if (field.type === 'symbols') {
    const extras = value.split(',').map(s => s.trim()).filter(Boolean);
    const count = extras.length + KEEP_FLOOR.length;
    if (count > 64) fail(`${field.label} can hold at most 64 symbols.`, count);
    const seen = new Set();
    extras.forEach((symbol, i) => {
      const path = `${field.key}[${KEEP_FLOOR.length + i}]`;
      if (KEEP_FLOOR.includes(symbol)) fail('SXR8 and TSLA are always kept; list only the other symbols.', symbol, path);
      if (!SYMBOL.test(symbol) || seen.has(symbol)) fail(`${field.label} must be unique uppercase symbols separated by commas.`, undefined, path);
      seen.add(symbol);
    });
    return extras;
  }
  if (field.type === 'time' && !HHMM.test(value)) fail(`${field.label} must use 24-hour time like 15:35.`, clockContext(value));
  if (field.type === 'routine' && !routineId(value)) fail(`${field.label} must be a lowercase routine name, for example desk-watch.`);
  if (!value || value.length > 80 || !PRINTABLE.test(value)) fail(`${field.label} must be 1 to 80 plain characters.`);
  return value;
}

// The text a parsed value is held as again (so "  7" reviews as "7").
export function rawFromParsed(field, parsed) {
  if (field.type === 'symbols') return parsed.join(',');
  if (field.type === 'windows') return JSON.stringify(parsed);
  if (field.type === 'num') return capDecimal(parsed);
  return String(parsed);
}

export const changedKeys = (base, draft) => EDITABLE.filter(key => draft[key] !== base[key]);
export const fingerprint = (base, draft) => JSON.stringify(changedKeys(base, draft).map(key => [key, base[key], draft[key]]));

// The candidate the server receives: the saved settings with each changed,
// validated field applied. Mode, version and every read-only value are the
// saved ones; the kept list always starts with its floor.
export function buildCandidate(config, base, draft) {
  if (!config || config.mode !== 'paper') throw new Error('The saved fleet settings are not loaded.');
  const candidate = structuredClone(config);
  for (const key of changedKeys(base, draft)) {
    const field = FIELD[key];
    const parsed = parseField(field, draft[key]);
    if (field.type === 'symbols') {
      const floor = config.desks.keep.filter(s => KEEP_FLOOR.includes(s));
      for (const s of KEEP_FLOOR) if (!floor.includes(s)) floor.push(s);
      set(candidate, key, [...floor, ...parsed]);
    } else set(candidate, key, parsed);
  }
  candidate.mode = 'paper';
  return candidate;
}

// Before and After, in plain words (fleetDiffDisplay).
export function display(field, raw) {
  const value = String(raw ?? '').trim();
  if (field.type === 'symbols') return [...KEEP_FLOOR, ...value.split(',').map(s => s.trim()).filter(Boolean)].join(', ');
  if (!value) return '(empty)';
  if (field.type === 'switch') return POLICY[value] ?? value;
  if (field.type === 'windows') {
    try {
      const ws = JSON.parse(value);
      return ws.length ? ws.map(w => `${w.id}: ${w.days.map(d => DAY_NAME[d] ?? d).join(', ')}, ${w.from} to ${w.until}, desks ${w.desks.map(deskName).join(', ')}`).join('; ') : 'No wake windows';
    } catch { return 'Unreadable wake windows'; }
  }
  if (field.type === 'num') {
    const n = Number(value.replace(',', '.'));
    if (!Number.isFinite(n)) return value;
    // Localize the normalized Number's complete decimal, including small
    // caps written in exponent form. toFixed would hide accepted differences.
    const [whole, tail] = capDecimal(n).split('.');
    return `€${NB}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${tail ? `,${tail}` : ''}`;
  }
  if (field.type === 'pct') return `${value}${NB}%`;
  if (field.type === 'int') return /^\d+$/.test(value) ? `${value}${NB}${Number(value) === 1 ? field.x.unit.replace(/s$/, '') : field.x.unit}` : value;
  if (field.type === 'time') return `${value} Vienna time`;
  return value;
}
// Compact Saved captions. Full values remain in the control and Review changes.
export function savedText(field, raw) {
  if (field.type === 'windows') {
    const n = windowsOf(raw)?.length ?? 0;
    return `${n} wake window${n === 1 ? '' : 's'}`;
  }
  if (field.type === 'symbols') {
    const symbols = [...new Set([...KEEP_FLOOR, ...String(raw).split(',').map(s => s.trim()).filter(Boolean)])];
    if (symbols.length > 4) return `${symbols.length} kept symbols`;
  }
  return display(field, raw);
}
// A wake window as a phone shows it: its name and times, then its days and desks.
export const windowLines = w => ({ id: w.id, times: `${w.from} to ${w.until}`,
  rest: `${w.days.map(d => DAY_NAME[d] ?? d).join(', ')} · desks ${w.desks.map(deskName).join(', ')}` });

// ---------- The edit flow ----------
// state: { config: the saved settings the draft is based on, base, draft,
// readAvailable / readReason describe the latest fleet read independently of
// the saved version and local draft; reviewed / confirmed are fingerprints;
// errors: what Review changes found wrong, by key in page order, until fixed;
// latest: a newer saved version than the one the draft was made on;
// overlap: the draft's settings that such a version changed too;
// stranded: { rev, at }: the draft stored in this browser was made on version
// `rev` and could not be moved to version `at`; it is kept but not shown.
export function editState(config = null) {
  const values = config ? valuesOf(config) : null;
  return { config, base: values, draft: values ? { ...values } : null, readAvailable: Boolean(config), readReason: null,
    reviewed: null, confirmed: null, errors: {}, latest: null, overlap: [], stranded: null, busy: false, outcome: null, requiredRev: null };
}
export const changes = s => (s.base ? changedKeys(s.base, s.draft) : []);
export const isDirty = s => changes(s).length > 0;
// A draft from an older version may need Discard even when its changes
// cannot be shown in the current fields. A browser save is still unsent.
export const hasUnsentChanges = s => isDirty(s) || Boolean(s.stranded);
const current = s => (s.base ? fingerprint(s.base, s.draft) : null);
export const isConfirmed = s => isDirty(s) && s.confirmed !== null && s.confirmed === current(s);
// A conflict or a stored write can name a newer version before its values
// arrive. Editing away the outcome message must not lift that requirement.
const awaitingRead = s => vnum(s.requiredRev) > vnum((s.latest ?? s.config)?.rev);
export const canSend = s => s.readAvailable && !s.latest && !awaitingRead(s) && Boolean(nextRev(s.config?.rev)) && isConfirmed(s) && !s.busy;

// A newer saved version replaces a clean draft. Under a draft in progress
// nothing moves: the newer version waits as `latest`, an earlier review no
// longer counts, and Review changes compares the draft with that version.
export function adopt(s, config, reason = null) {
  const available = Boolean(config) && !reason;
  if (s.readAvailable !== available || s.readReason !== reason) {
    s = { ...s, readAvailable: available, readReason: reason, reviewed: null, confirmed: null };
  }
  if (!config || s.config === config) return s;
  if (s.requiredRev && vnum(config.rev) < vnum(s.requiredRev)) return s;
  if (s.requiredRev) s = { ...s, requiredRev: null };
  if (s.config && isDirty(s)) {
    if (vnum(config.rev) <= vnum((s.latest ?? s.config).rev)) return s;
    return { ...s, latest: config, reviewed: null, confirmed: null };
  }
  // Just written: an older read in flight never replaces the version written.
  if ((s.outcome?.ok || s.outcome?.stored) && vnum(config.rev) < vnum(s.config.rev)) return s;
  const values = valuesOf(config);
  return { ...s, config, base: values, draft: { ...values }, reviewed: null, confirmed: null, errors: {}, latest: null, overlap: [] };
}
// The reader's own changes (a draft against the values it was made on) laid
// over another saved version's values, and which of them that version had
// changed as well, to something else.
function carry(base, draft, values) {
  const own = EDITABLE.filter(key => Object.hasOwn(base, key) && Object.hasOwn(draft, key) && draft[key] !== base[key]);
  return { draft: { ...values, ...Object.fromEntries(own.map(key => [key, draft[key]])) },
    overlap: own.filter(key => values[key] !== base[key] && values[key] !== draft[key]) };
}
// The draft moved onto the newer saved version: only the reader's own changes
// differ from it, so sending never takes back what the other save changed
// elsewhere. An outcome named the version left behind, so it goes.
function rebase(s) {
  if (!s.latest) return s;
  const values = valuesOf(s.latest), moved = carry(s.base, s.draft, values);
  return { ...s, config: s.latest, base: values, draft: moved.draft, latest: null,
    overlap: [...new Set([...s.overlap, ...moved.overlap])], reviewed: null, confirmed: null, outcome: null };
}
function inspectField(key, raw) {
  try { return { parsed: parseField(FIELD[key], raw) }; }
  catch (error) {
    if (!error.diagnostics) throw error;
    return { error: { message: error.message, at: error.at }, diagnostics: error.diagnostics };
  }
}

function membershipChanges(before, after) {
  return {
    added: after.filter(id => !before.includes(id)).sort(),
    removed: before.filter(id => !after.includes(id)).sort(),
  };
}

// Wake-window membership is the fleet format's per-desk schedule. Match by
// ID so moving a window doesn't reassign any desk. Only a change of days or
// times affects desks that stay in the same window.
function scheduleChanges(before, after) {
  const previous = new Map(before.map(w => [w.id, w]));
  const current = new Map(after.map(w => [w.id, w]));
  const changed = [];
  for (const id of [...current.keys()].sort()) {
    if (!previous.has(id)) continue;
    const from = previous.get(id), to = current.get(id);
    const fields = ['days', 'from', 'until', 'desks'].filter(part => Array.isArray(from[part])
      ? from[part].length !== to[part].length || from[part].some(item => !to[part].includes(item))
      : from[part] !== to[part]);
    if (fields.length) changed.push({ id, fields });
  }
  const wakeWindows = { ...membershipChanges([...previous.keys()], [...current.keys()]), changed };
  const deskOverrides = [];
  const desks = new Set([...before, ...after].flatMap(w => w.desks));
  const assigned = (windows, desk) => windows.filter(w => w.desks.includes(desk)).map(w => w.id);
  for (const desk of [...desks].sort()) {
    const oldIds = assigned(before, desk), newIds = assigned(after, desk);
    const { added, removed } = membershipChanges(oldIds, newIds);
    const updated = changed.filter(({ id, fields }) => oldIds.includes(id) && newIds.includes(id) && fields.some(f => f !== 'desks'));
    if (added.length || removed.length || updated.length)
      deskOverrides.push({ desk, added, removed, changed: updated.map(w => w.id) });
  }
  return { wakeWindows, deskOverrides };
}

// Review and the standalone summary share one validation and normalization
// pass. Keep rejected controls as typed, but never copy them into the summary.
function inspectChanges(base, raw) {
  const draft = { ...raw }, errors = {}, diagnostics = [];
  let keptSymbols = membershipChanges([], []);
  let schedule = scheduleChanges([], []);
  for (const key of changedKeys(base, raw)) {
    const result = inspectField(key, raw[key]);
    if (result.error) {
      errors[key] = result.error;
      diagnostics.push(...result.diagnostics);
    } else draft[key] = rawFromParsed(FIELD[key], result.parsed);

    const field = FIELD[key];
    if (field.type !== 'windows' && field.type !== 'symbols') continue;
    // Older saved schedules can contain duplicate IDs. Do not silently pick
    // a winner, or prevent the operator from replacing an ambiguous list.
    const saved = inspectField(key, base[key]);
    if (saved.error) diagnostics.push(...saved.diagnostics.map(issue => ({ ...issue, source: 'base' })));
    if (saved.error || result.error) {
      if (field.type === 'symbols') keptSymbols = null;
      else schedule = { wakeWindows: null, deskOverrides: null };
    } else if (rawFromParsed(field, saved.parsed) === draft[key]) {
      draft[key] = base[key]; // Same values, e.g. JSON properties in a different order.
    } else if (field.type === 'symbols') keptSymbols = membershipChanges(saved.parsed, result.parsed);
    else schedule = scheduleChanges(saved.parsed, result.parsed);
  }
  const summary = { changedFields: changedKeys(base, draft), keptSymbols, ...schedule, diagnostics };
  return { draft, errors, summary };
}

// Inputs are the two editable value maps from editState. Field order follows
// Settings, list differences use lexical ID order and exclude the kept floor.
// A null list diff means a diagnostic prevented comparison on that field.
export function summarizeChanges(base, draft) {
  return inspectChanges(base, draft).summary;
}
// An edit never adds an error to a field Review changes has not refused; a
// refused one keeps its error, in its current words, until its value is valid
// or the saved one again.
export function edit(s, key, raw) {
  if (!s.base || s.busy || !EDITABLE.includes(key)) return s;
  const draft = { ...s.draft, [key]: String(raw) };
  let errors = s.errors;
  if (errors[key]) {
    const error = draft[key] === s.base[key] ? null : inspectField(key, draft[key]).error;
    errors = Object.fromEntries(Object.entries({ ...errors, [key]: error }).filter(([, e]) => e));
  }
  return { ...s, draft, reviewed: null, confirmed: null, errors, outcome: null };
}
// Review changes: every changed field validated; the draft keeps the parsed
// form, so the dialog shows exactly what would be sent. Every field that is
// not valid keeps its own error; `invalid` is the first one's key. The draft
// is reviewed against the newest saved version known; a row says when another
// save changed that setting too (`overlap`).
export function review(s) {
  if (!s.base || s.busy) return { s, error: null, rows: [] };
  if (!s.readAvailable) return { s, error: 'The current fleet settings could not be checked. Reopen Settings to retry; your draft is kept.', rows: [] };
  if (awaitingRead(s)) return { s, error: `Wait for version ${vnum(s.requiredRev)} before reviewing.`, rows: [] };
  s = rebase(s);
  if (!nextRev(s.config.rev)) return { s, error: 'The fleet version limit has been reached.', rows: [] };
  const { draft, errors, summary } = inspectChanges(s.base, s.draft);
  const [invalid] = Object.keys(errors);
  if (invalid) return { s: { ...s, reviewed: null, confirmed: null, errors }, error: errors[invalid].message, invalid, rows: [], summary };
  const next = { ...s, draft, confirmed: null, errors };
  const keys = summary.changedFields;
  if (!keys.length) return { s: { ...next, reviewed: null }, error: 'Your draft matches the saved settings.', rows: [], summary };
  return { s: { ...next, reviewed: fingerprint(next.base, draft) }, error: null, summary,
    rows: keys.map(key => ({ key, label: FIELD[key].label, before: display(FIELD[key], next.base[key]), after: display(FIELD[key], draft[key]), overlap: next.overlap.includes(key) })) };
}
export function confirm(s, ticked) {
  if (s.busy || s.latest || awaitingRead(s) || !s.readAvailable || !ticked || !s.reviewed || s.reviewed !== current(s) || !isDirty(s)) return s;
  return { ...s, confirmed: s.reviewed };
}
export const start = s => canSend(s) ? { ...s, busy: true, outcome: null } : s;
// After a send: success adopts the written settings (validated by the caller
// against the shared contract); failure keeps the draft, unconfirmed. Stored
// with an unfinished change-log entry: the reviewed draft is what the shared
// file now holds, so it shows as saved until that version is read back.
export function finish(s, result) {
  // Reads received during the write were held beside the locked draft.
  // Never replace a newer read with an earlier POST receipt.
  const latest = s.latest;
  if (result.ok) {
    const config = vnum(latest?.rev) > vnum(result.config.rev) ? latest : result.config;
    const values = valuesOf(config);
    return { ...s, config, base: values, draft: { ...values }, reviewed: null, confirmed: null, latest: null, overlap: [], busy: false,
      outcome: { ok: true, rev: result.config.rev, keys: result.keys } };
  }
  if (result.stored) {
    const stored = { ...s, base: { ...s.draft }, busy: false, reviewed: null, confirmed: null, latest: null, overlap: [], requiredRev: result.rev,
      outcome: { ok: false, stored: true, rev: result.rev, keys: result.keys, reason: result.reason } };
    return latest ? adopt(stored, latest, s.readReason) : stored;
  }
  return { ...s, busy: false, reviewed: null, confirmed: null, requiredRev: result.currentRev ?? null,
    outcome: { ok: false, rev: s.config?.rev ?? null, keys: result.keys, reason: result.reason, currentRev: result.currentRev ?? null } };
}
// Discard throws away the changes on the page. A stranded stored draft is not
// among them: it goes only when there is nothing else to discard. Right after a
// send only it goes: the page keeps the version written, which may be unread.
export function discard(s, config) {
  if (s.busy) return s;
  if (!isDirty(s) && s.outcome) return { ...s, stranded: null };
  const newest = s.latest ?? s.config;
  if (vnum(newest?.rev) > vnum(config?.rev)) config = newest;
  if (awaitingRead(s) && vnum(config?.rev) < vnum(s.requiredRev))
    return { ...s, draft: { ...s.base }, errors: {}, reviewed: null, confirmed: null, overlap: [], outcome: null };
  const fresh = editState(config ?? s.config);
  return { ...fresh, readAvailable: s.readAvailable, readReason: s.readReason, stranded: isDirty(s) ? s.stranded : null, outcome: null };
}

// What the server's answer means (status and body as received).
export function sendOutcome(status, body, attemptedKeys) {
  if (status === 200 && body?.ok === true && body.config && typeof body.rev === 'string') {
    const changed = body.action?.changedKeys;
    const keys = Array.isArray(changed) && changed.length && changed.every(key => typeof key === 'string') ? changed : attemptedKeys;
    return { ok: true, config: body.config, rev: body.rev, keys };
  }
  if (status === 0) return { ok: false, keys: attemptedKeys, reason: 'the board server did not answer' };
  if ([301, 302, 303, 307, 308, 401, 403].includes(status) && !body?.error) return { ok: false, keys: attemptedKeys, reason: 'sign-in expired — reload' };
  const currentRev = typeof body?.currentRev === 'string' && /^fc-\d{6}$/.test(body.currentRev) ? body.currentRev : null;
  // Only a 409 is a revision conflict. A 500 naming the current version means
  // the server stored the draft as that version but could not finish its
  // change-log entry: written, not "Not sent", and not a clean success either.
  if (status === 409 && currentRev) return { ok: false, keys: attemptedKeys, reason: `version ${vnum(currentRev)} was saved meanwhile`, currentRev };
  if (status === 500 && currentRev) return { ok: false, stored: true, rev: currentRev, keys: attemptedKeys, reason: 'the change log could not record it' };
  const detail = Array.isArray(body?.errors) && body.errors.length ? body.errors[0] : body?.error;
  return { ok: false, keys: attemptedKeys, reason: typeof detail === 'string' && PRINTABLE.test(detail) ? detail.slice(0, 160) : 'request rejected' };
}

// The toast after a send, naming each setting as the page does.
export function sendMessage(outcome, baseRev) {
  const names = outcome.keys.map(keyName).join(', ');
  if (!outcome.ok && !outcome.stored) return `Sending failed for version ${vnum(baseRev)} (${names}): ${outcome.reason}.`;
  const pending = outcome.ok ? '' : 'The change log could not record it and shows it as pending. ';
  return `Sent version ${vnum(outcome.rev)} to the desks: ${names}. ${pending}Amy and the desks pick it up on their next read; this board cannot confirm that.`;
}

// A stored draft that is kept but not shown: in short, beside whatever else the
// edit bar says, and why.
const strandedNote = s => (s.stranded ? `Saved draft from version ${vnum(s.stranded.rev)} not shown.` : '');
export const strandedWords = s => `made on version ${vnum(s.stranded.rev)} without a record of its changes, so it cannot move to version ${vnum(s.config.rev)}`;

// The edit bar: the note and which buttons are enabled (spec §8.4, Part A words).
// A stranded draft is named in every state, and only a write in progress turns
// Discard off under it. `stored`: this draft is the one saved in this browser
// (isStored), so a draft in progress says whether a reload would keep it.
export function bar(s, { loaded = Boolean(s.base), failed = Boolean(s.readReason), stored = false } = {}) {
  const n = changes(s).length, v = vnum(s.config?.rev);
  const off = { discard: false, save: false, review: false, send: false };
  if (!loaded) return { tone: failed ? 'bad' : 'none', state: failed ? 'unavailable' : 'loading', lead: failed ? 'Fleet settings unavailable' : 'Loading the fleet settings', rest: failed ? 'values are hidden and editing is disabled. Reopen Settings to retry.' : '', buttons: off };
  if (s.busy) return { tone: 'none', state: 'writing', lead: `Writing version ${v + 1}…`, rest: strandedNote(s), buttons: off };
  // A send refused for a newer version: Review waits until that one is read.
  const newer = s.outcome?.currentRev ?? null, awaiting = awaitingRead(s);
  const buttons = { discard: n > 0 || Boolean(s.stranded), save: n > 0, review: n > 0 && !awaiting, send: canSend(s) };
  const noted = b => (s.stranded ? { ...b, rest: `${b.rest}${/[.!?]$/.test(b.rest) ? '' : '.'} ${strandedNote(s)}` } : b);
  const kept = rev => `${n === 1 ? 'your change is kept; review it' : `your ${n} changes are kept; review them`} against version ${vnum(rev)}`;
  // A newer version read since is named beside whatever the bar says first.
  const readable = s.readAvailable && !failed, since = s.latest ? ` Version ${vnum(s.latest.rev)} was saved meanwhile` : '';
  const sinceFailure = since && `${since}${readable ? `; review your ${n === 1 ? 'change' : `${n} changes`} against it` : ''}.`;
  let outcome = null;
  if (s.outcome?.ok && !n) outcome = { tone: 'ok', state: 'sent', lead: `Sent version ${vnum(s.outcome.rev)}`, rest: 'saved to the shared file. The desks’ reload is not confirmed.', buttons };
  if (s.outcome?.stored && !n) outcome = { tone: 'warn', state: 'stored', lead: `Sent version ${vnum(s.outcome.rev)}`, rest: `saved to the shared file, but ${s.outcome.reason}. The desks’ reload is not confirmed.`, buttons };
  if (s.outcome && !s.outcome.ok && !s.outcome.stored) outcome = { tone: 'bad', state: 'failed', lead: 'Not sent', buttons,
    rest: newer ? `${s.outcome.reason}. ${kept(s.latest?.rev ?? newer).replace(/^y/, 'Y')}.` : `version ${vnum(s.outcome.rev)} was not confirmed as written: ${s.outcome.reason}.${sinceFailure}` };
  if (!readable) {
    const lead = 'Fleet settings unavailable · showing last good';
    // Shorter beside a stranded draft's note: the bar's height is fixed.
    const retry = n && !s.stranded ? 'Your local draft is kept; reopen Settings to retry before reviewing or sending.'
      : n ? 'Your changes are kept; reopen Settings to retry.' : 'Reopen Settings to retry.';
    const rest = `version ${s.latest ? `${vnum(s.latest.rev)}, saved meanwhile,` : v} could not be revalidated${s.readReason ? `: ${s.readReason === 'auth_required' ? 'sign-in required' : s.readReason.replaceAll('_', ' ')}` : ''}. ${retry}`;
    // Keep the write's answer first, alongside the independent read failure.
    return noted({ tone: outcome?.tone === 'bad' ? 'bad' : 'warn', state: 'last-good', lead: outcome?.lead ?? lead,
      rest: outcome ? `${outcome.rest} ${lead}.` : rest,
      buttons: { ...off, discard: buttons.discard, save: buttons.save } });
  }
  if (outcome) return noted(outcome);
  if (awaiting) return noted({ tone: 'warn', state: 'outdated', lead: `Waiting for version ${vnum(s.requiredRev)}`, rest: 'Reopen Settings to retry.', buttons });
  if (!n && s.stranded) return { tone: 'warn', state: 'stranded', lead: 'Saved draft not shown', rest: `${strandedWords(s)}. Kept in this browser until you discard or replace it.`, buttons: { ...off, discard: true } };
  if (!n) return { tone: 'ok', state: 'clean', lead: 'No changes', rest: `version ${v} is current`, buttons };
  const errors = Object.values(s.errors);
  if (errors.length) return noted({ tone: 'bad', state: 'invalid', lead: plural(errors.length, 'setting needs fixing', 'settings need fixing'), rest: `${errors[0].message}${since && `${since}.`}`, buttons });
  if (s.latest) return noted({ tone: 'warn', state: 'outdated', lead: `Version ${vnum(s.latest.rev)} was saved meanwhile`, rest: kept(s.latest.rev), buttons });
  if (isConfirmed(s)) return noted({ tone: 'ok', state: 'reviewed', lead: `${plural(n, 'change')} reviewed`, rest: `ready to send as version ${v + 1}`, buttons });
  return noted({ tone: 'warn', state: 'dirty', lead: `${plural(n, 'change')} in your draft`, rest: `${stored ? '' : 'not '}saved in this browser; review before you send`, buttons });
}

// ---------- The browser-local draft (Save draft) ----------
// The saved values the draft was made on go with it, so that under another
// version the reader's own changes can still be told apart; so do the settings
// another save changed too, so that a later review still says so.
export const previewPayload = s => JSON.stringify({ baseRev: s.config.rev, base: s.base, values: s.draft, overlap: s.overlap });
// A draft value has the shape its control can hold: a line of text, one of
// the switch's two values, or a list of wake windows the editor can draw.
// Review changes still validates the content.
const LINE = /^[^\x00-\x1f\x7f]*$/;
export function windowsOf(raw) {
  let ws;
  try { ws = JSON.parse(raw); } catch { return null; }
  const line = v => typeof v === 'string' && LINE.test(v);
  const shaped = w => w && typeof w === 'object' && !Array.isArray(w) && Object.keys(w).length === WINDOW_KEYS.length && WINDOW_KEYS.every(k => Object.hasOwn(w, k)) &&
    line(w.id) && line(w.from) && line(w.until) && Array.isArray(w.days) && w.days.length <= DAYS.length && w.days.every(d => DAYS.includes(d)) &&
    Array.isArray(w.desks) && w.desks.length <= MAX_WINDOW_DESKS && w.desks.every(line);
  return Array.isArray(ws) && ws.length <= MAX_WINDOWS && ws.every(shaped) ? ws : null;
}
function draftValueOk(field, v) {
  if (typeof v !== 'string' || v.length > (field.type === 'windows' ? 131072 : 1200)) return false;
  if (field.type === 'windows') return windowsOf(v) !== null;
  if (field.type === 'switch') return [field.x.on, field.x.off].includes(v);
  return LINE.test(v);
}
// The draft saved in this browser comes back as its own changes, laid over the
// saved version (movedFrom: the version it names, when that is another one).
// Only whole: one value of the wrong shape, or a key that is not an editable
// setting, drops it (dropped: true; the caller forgets it and says so).
// Release 56 and earlier stored a draft without the values it was made on.
// While its version is the saved one those are known: it comes back, and the
// caller stores it again complete (migrate: true). On any other version its
// changes cannot be told from another save's: kept, not shown (stranded),
// unless every value in it is saved already (spent: true; the caller forgets it).
export function readPreview(text, s) {
  if (s.stranded) s = { ...s, stranded: null };
  if (!s.config || !text) return { s, dropped: false };
  const map = o => o !== null && typeof o === 'object' && !Array.isArray(o);
  const shaped = o => map(o) && Object.entries(o).every(([key, v]) => EDITABLE.includes(key) && draftValueOk(FIELD[key], v));
  let stored;
  try { stored = JSON.parse(text); } catch { return { s, dropped: true }; }
  if (!map(stored) || vnum(stored.baseRev) === null || !shaped(stored.values)) return { s, dropped: true };
  const { baseRev, base, values, overlap = [] } = stored;
  if (!Array.isArray(overlap) || !overlap.every(key => EDITABLE.includes(key))) return { s, dropped: true };
  const same = baseRev === s.config.rev;
  const complete = shaped(base) && Object.keys(values).every(key => Object.hasOwn(base, key));
  if (!complete && !same) {
    if (Object.keys(values).every(key => values[key] === s.base[key])) return { s, dropped: false, spent: true };
    return { s: { ...s, stranded: { rev: baseRev, at: s.config.rev } }, dropped: false };
  }
  const own = carry(complete ? base : s.base, values, s.base);
  const moved = { ...s, draft: own.draft, overlap: [...new Set([...overlap, ...own.overlap])], reviewed: null, confirmed: null };
  if (!complete) return { s: moved, dropped: false, migrate: true };
  if (!isDirty(moved)) return { s, dropped: false };
  return same ? { s: moved, dropped: false } : { s: moved, dropped: false, movedFrom: baseRev };
}

// Whether the text stored in this browser brings back exactly the changes now
// on the page: asked of the reader that a reload uses, so it cannot say "saved"
// about a draft that would not return.
export function isStored(text, s) {
  if (!text || !isDirty(s)) return false;
  return current(readPreview(text, { ...s, draft: { ...s.base }, overlap: [] }).s) === current(s);
}

// ---------- The change log (/joe/fleet-config/actions.json) ----------
const REASON_WORDS = Object.freeze({
  propagated: 'sent', write_started: 'writing started; no outcome recorded', revision_conflict: 'the version had changed',
  schema_rejected: 'the settings format rejected the change', read_only_tools: 'connections are read-only',
  read_only_secret_slots: 'secret references are read-only', no_changes: 'nothing had changed',
  store_failed: 'the shared file could not be written', origin_rejected: 'not sent from this board’s page',
  content_type_rejected: 'the request was malformed', body_too_large: 'the request was too large', body_rejected: 'the request was malformed',
  json_rejected: 'the request was malformed', envelope_rejected: 'the request was malformed', config_unavailable: 'the saved settings could not be read',
});
const ACTION_KEYS = ['id', 'at', 'actor', 'revBefore', 'revAfter', 'changedKeys', 'outcome', 'reason'];
const actionKeys = new Set([...KEY_NAMES.keys()].filter(key => !/^(?:tools|secretSlots)\./.test(key))
  .concat('tools.[read-only]', 'secretSlots.[redacted]'));
export function acceptActions(payload) {
  if (payload?.schema !== 'inspr.joe.fleet-config.actions.v1' || Object.keys(payload).length !== 2 ||
      !Object.hasOwn(payload, 'schema') || !Object.hasOwn(payload, 'entries') ||
      !Array.isArray(payload.entries) || payload.entries.length > 200) return null;
  const ok = e => e && typeof e === 'object' && Object.keys(e).length === ACTION_KEYS.length && ACTION_KEYS.every(k => Object.hasOwn(e, k)) &&
    typeof e.id === 'string' && /^fa-\d+-[a-f0-9]{8}$/.test(e.id) && validInstant(e.at) &&
    typeof e.reason === 'string' && Object.hasOwn(REASON_WORDS, e.reason) &&
    e.outcome === (e.reason === 'write_started' ? 'pending' : e.reason === 'propagated' ? 'success' : 'failure') &&
    Array.isArray(e.changedKeys) && e.changedKeys.length <= 24 && new Set(e.changedKeys).size === e.changedKeys.length &&
    !e.changedKeys.includes(undefined) && e.changedKeys.every(k => actionKeys.has(k)) &&
    typeof e.actor === 'string' && /^[A-Za-z0-9][A-Za-z0-9@._+-]{0,159}$/.test(e.actor) && [e.revBefore, e.revAfter].every(r => r === null || vnum(r) !== null);
  const ids = new Set();
  for (const entry of payload.entries) {
    if (!ok(entry) || ids.has(entry.id)) return null;
    ids.add(entry.id);
  }
  return payload.entries.slice().reverse();
}
export function actionView(e) {
  const tone = e.outcome === 'success' ? 'ok' : e.outcome === 'pending' ? 'warn' : 'bad';
  const word = e.outcome === 'success' ? 'Sent' : e.outcome === 'pending' ? 'Pending' : 'Not sent';
  const before = vnum(e.revBefore), after = vnum(e.revAfter);
  const versions = e.outcome === 'success' ? { from: before, to: after } : e.outcome === 'pending' ? { from: before, to: after, note: 'not confirmed' } : { from: before, to: null, note: 'not changed' };
  const what = e.outcome === 'success' ? null : REASON_WORDS[e.reason] ?? 'not recorded';
  return { tone, word, versions, actor: e.actor, keys: e.changedKeys, what };
}
