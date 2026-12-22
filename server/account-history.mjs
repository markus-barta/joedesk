import { REASONS } from '../contracts/index.mjs';
import { MAX_CLOCK_AHEAD_MS } from '../contracts/accept.mjs';
import { validInstant } from '../contracts/schema-validator.mjs';
import { GAP_MS, viennaDay } from '../time.mjs';
import { decimalUnits } from '../contracts/decimal.mjs';

export const ACCOUNT_FIELDS = Object.freeze(['equity', 'cash']);
export const ACCOUNT_HISTORY_FORMAT = 'joedesk.account-history.v1';
export const ACCOUNT_HISTORY_CAP = 8 * 1024 * 1024;
export const ACCOUNT_HISTORY_POINTS = 50000;
export const emptyAccountHistory = () => ({ schema: 'inspr.joe.account-series.v1',
  generatedAt: null, receivedAt: null, points: [] });
// This window controls sample density only. No observation expires by age.
const RECENT_MS = 14 * 86400000;
const COMPACTION_MAX_INTERVAL_MS = 15 * 60 * 1000;
export const ACCOUNT_CLOSES_FORMAT = 'joedesk.account-closes-store.v1';
export const ACCOUNT_CLOSES_SCHEMA = 'inspr.joe.account-closes.v1';
export const ACCOUNT_CLOSES_CAP = 8 * 1024 * 1024;
// A safety limit, never a rolling window. Refuse an oversized write intact.
export const ACCOUNT_CLOSES_DAYS = 25000;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const keysOnly = (value, keys) => object(value) && Object.keys(value).every(key => keys.includes(key));
export const exactEUR = value => keysOnly(value, ['amount', 'currency']) && value.currency === 'EUR' &&
  typeof value.amount === 'string' && value.amount.length <= 32 && /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]{1,8})?$/.test(value.amount);

export function accountObservation(snapshot, states) {
  const observedAt = snapshot.brokerAccount?.observedAt ?? null;
  const timingReason = !validInstant(observedAt) ? 'source_unavailable'
    : Date.parse(observedAt) > Date.parse(snapshot.generatedAt) ? 'clock_ahead' : null;
  const account = { observedAt }, reasons = {};
  for (const [field, panel] of [['equity', 'paperAccount'], ['cash', 'paperCash']]) {
    const cell = states[panel], value = snapshot.brokerAccount?.[field];
    const reason = field === 'equity' ? snapshot.brokerAccount?.reason : snapshot.brokerAccount?.reasons?.cash;
    account[field] = value && !timingReason && cell?.state === 'fresh' && !cell.retained && !cell.reason && !reason
      ? { amount: value.amount, currency: value.currency } : null;
    if (account[field] === null) reasons[field] = cell?.reason ?? reason ?? timingReason ?? (cell?.retained ? 'retained_values' : 'source_unavailable');
  }
  if (Object.keys(reasons).length) account.reasons = reasons;
  return account;
}

export function validAccountObservation(account) {
  return keysOnly(account, [...ACCOUNT_FIELDS, 'observedAt', 'reasons']) &&
    (account.observedAt === null || validInstant(account.observedAt)) &&
    (account.reasons === undefined || keysOnly(account.reasons, ACCOUNT_FIELDS)) &&
    ACCOUNT_FIELDS.every(field => account[field] === null
      ? REASONS.includes(account.reasons?.[field])
      : validInstant(account.observedAt) && exactEUR(account[field]) && account.reasons?.[field] === undefined);
}

export function validateAccountHistory(value) {
  if (!keysOnly(value, ['schema', 'generatedAt', 'receivedAt', 'points']) ||
      value.schema !== 'inspr.joe.account-series.v1' || !Array.isArray(value.points) || value.points.length > ACCOUNT_HISTORY_POINTS ||
      !validInstant(value.generatedAt) || !validInstant(value.receivedAt) ||
      Buffer.byteLength(JSON.stringify({ format: ACCOUNT_HISTORY_FORMAT, value })) > ACCOUNT_HISTORY_CAP - 4096) throw new Error('contract_invalid');
  let previous;
  const latestAcceptedTime = Date.parse(value.receivedAt) + MAX_CLOCK_AHEAD_MS;
  for (const p of value.points) {
    if (!keysOnly(p, ['t', 'account']) || !validInstant(p.t) || !validAccountObservation(p.account) ||
        (previous && p.t <= previous) || Date.parse(p.t) > latestAcceptedTime ||
        (ACCOUNT_FIELDS.some(f => p.account[f] !== null) && p.account.observedAt > p.t)) throw new Error('contract_invalid');
    previous = p.t;
  }
  return value;
}

// Account compaction has its own endpoints, extrema, null-gap edges and last
// observations per Vienna day. It neither reads nor influences desk History.
export function compactAccountPoints(points, now = points.at(-1)?.t) {
  if (!points.length) return [];
  const keep = new Set([0, points.length - 1]);
  const times = points.map(p => Date.parse(p.t));
  const recent = Date.parse(now) - RECENT_MS;
  const closes = new Map();
  let previousDay, previousStatus, extrema = new Map();
  const finishDay = index => {
    keep.add(index);
    for (const e of extrema.values()) { keep.add(e.minAt); keep.add(e.maxAt); keep.add(e.last); }
  };
  for (const [i, { t, account }] of points.entries()) {
    // Validate before thinning can hide a duplicate or reversed timestamp.
    if (i && times[i] <= times[i - 1]) throw new Error('contract_invalid');
    const day = viennaDay(t), status = ACCOUNT_FIELDS.map(f => account.reasons?.[f] ?? (account[f] !== null)).join(',');
    if (i && previousDay !== day) { finishDay(i - 1); keep.add(i); extrema = new Map(); }
    // Protect both sides of reporting outages and changes of evidence even
    // after they leave the high-resolution window. No account sidecar exists.
    if (i && (times[i] - times[i - 1] > GAP_MS || status !== previousStatus)) { keep.add(i - 1); keep.add(i); }
    // Broker observations can lag a generation past midnight or arrive
    // out of order. Protect those exact closes as well as generation days.
    const observedDay = account.observedAt && viennaDay(account.observedAt);
    for (const field of ACCOUNT_FIELDS) {
      if (account[field] === null) continue;
      const key = `${observedDay}/${field}`, prior = closes.get(key);
      if (prior === undefined || account.observedAt > points[prior].account.observedAt) closes.set(key, i);
      const units = decimalUnits(account[field].amount), old = extrema.get(field);
      if (!old) extrema.set(field, { min: units, max: units, minAt: i, maxAt: i, last: i });
      else {
        old.last = i;
        if (units < old.min) { old.min = units; old.minAt = i; }
        if (units > old.max) { old.max = units; old.maxAt = i; }
      }
    }
    previousStatus = status; previousDay = day;
  }
  finishDay(points.length - 1);
  for (const index of closes.values()) keep.add(index);
  // Retain real samples at most 15 minutes apart on the recent stretch,
  // preserving both ends of a longer raw gap even across repeated passes.
  let lastKept;
  for (let i = 0; i + 1 < points.length; i++) {
    if (times[i] < recent) continue;
    if (lastKept === undefined) keep.add(i);
    if (keep.has(i)) lastKept = times[i];
    if (times[i + 1] - lastKept <= COMPACTION_MAX_INTERVAL_MS) continue;
    keep.add(i); lastKept = times[i];
    if (times[i + 1] - times[i] > COMPACTION_MAX_INTERVAL_MS) keep.add(i + 1);
  }
  return points.filter((_, i) => keep.has(i));
}

export function appendAccountHistory(previous, snapshot, states, now) {
  if (previous.points.length && snapshot.generatedAt <= previous.points.at(-1).t) return previous;
  const points = [...previous.points, { t: snapshot.generatedAt, account: accountObservation(snapshot, states) }];
  const next = { ...previous, generatedAt: now, receivedAt: now, points };
  if (points.length > 10000 || Buffer.byteLength(JSON.stringify(next)) >= ACCOUNT_HISTORY_CAP * 0.8) {
    next.points = compactAccountPoints(points, now);
  }
  return validateAccountHistory(next);
}

export const emptyAccountCloses = () => ({ schema: ACCOUNT_CLOSES_SCHEMA, timeZone: 'Europe/Vienna', days: [] });
export const accountClosesEnvelope = value => ({ format: ACCOUNT_CLOSES_FORMAT, value });

export function validateAccountCloses(value) {
  if (!keysOnly(value, ['schema', 'timeZone', 'days']) || value.schema !== ACCOUNT_CLOSES_SCHEMA ||
      value.timeZone !== 'Europe/Vienna' || !Array.isArray(value.days) || value.days.length > ACCOUNT_CLOSES_DAYS ||
      Buffer.byteLength(JSON.stringify(accountClosesEnvelope(value))) > ACCOUNT_CLOSES_CAP) throw new Error('contract_invalid');
  let previous;
  for (const day of value.days) {
    if (!keysOnly(day, ['day', 't', 'equity', 'cash', 'equityAt', 'cashAt']) || !validInstant(day.t) ||
        day.day !== viennaDay(day.t) || (previous && day.day <= previous) ||
        !ACCOUNT_FIELDS.some(field => day[field] !== null) ||
        !ACCOUNT_FIELDS.every(field => day[field] === null ? day[`${field}At`] === null :
          exactEUR(day[field]) && validInstant(day[`${field}At`]) && viennaDay(day[`${field}At`]) === day.day &&
          Date.parse(day[`${field}At`]) <= Date.parse(day.t)) ||
        !ACCOUNT_FIELDS.some(field => day[`${field}At`] === day.t)) throw new Error('contract_invalid');
    previous = day.day;
  }
  return value;
}

// Fields advance independently: an unavailable later sample never overwrites
// an exact close or gives it a newer observation timestamp.
export function appendAccountClose(previous, t, account) {
  if (!validInstant(t) || t !== account?.observedAt || !validAccountObservation(account)) throw new Error('contract_invalid');
  if (!ACCOUNT_FIELDS.some(field => account[field] !== null)) return previous;
  const day = viennaDay(t);
  const index = previous.days.findIndex(entry => entry.day === day);
  const entry = accountCloseForDay(previous.days[index], day, account);
  if (entry === previous.days[index]) return previous;
  const days = [...previous.days];
  if (index >= 0) days[index] = entry;
  else { days.push(entry); days.sort((a, b) => a.day.localeCompare(b.day)); }
  return validateAccountCloses({ ...previous, days });
}

// One already-validated observation, shared with the offline batch importer.
export function accountCloseForDay(previous, day, account) {
  const t = account.observedAt;
  const entry = previous ? { ...previous } : { day, t, equity: null, cash: null, equityAt: null, cashAt: null };
  let changed = false;
  for (const field of ACCOUNT_FIELDS) if (account[field] !== null &&
      (entry[`${field}At`] === null || Date.parse(t) > Date.parse(entry[`${field}At`]))) {
    entry[field] = account[field]; entry[`${field}At`] = t;
    changed = true;
  }
  if (!changed) return previous;
  entry.t = ACCOUNT_FIELDS.map(field => entry[`${field}At`]).filter(Boolean).sort().at(-1);
  return entry;
}
