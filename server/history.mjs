import { CONTRACTS, SCHEMAS, validateContract } from '../contracts/index.mjs';
import { MONEY_FIELDS } from '../contracts/panel-state.mjs';
import { decimalUnits } from '../contracts/decimal.mjs';
import { validInstant } from '../contracts/schema-validator.mjs';
import { viennaDay, GAP_MS } from '../time.mjs';
import { emptyContinuity, continuityClaims, validContinuity } from '../public/joe/history-continuity.js';
import { isImmutableJson } from './account-store.mjs';

// Keep the pinned v2 read contract and its compaction trigger independent
// of the full on-disk budget. Only stores larger than a v2 read need v3.
const READ_POINTS = SCHEMAS.history.properties.points.maxItems;
const READ_BYTES = CONTRACTS.limits.history;
export const HISTORY_CAP = 32 * 1024 * 1024;
export const HISTORY_POINTS = 50000;
export const HISTORY_WARNING = Math.floor(READ_BYTES * 0.8);
export const DESKS = Object.freeze(['j', 'joe', 'joel']);
const fitsRead = value => value.sizeBytes <= READ_BYTES && value.points.length <= READ_POINTS;
export const historyEnvelope = value => ({ format: fitsRead(value) ? 'joedesk.history-store.v2' : 'joedesk.history-store.v3', value });

export const deskBasis = desk => JSON.stringify([desk?.historyBasis ?? null,
  desk?.accounting?.periodStart ?? null, desk?.accounting?.method ?? null]);

const exactValue = cell => cell?.state === 'fresh' && !cell.retained && !cell.reason ? cell.value ?? null : null;
const gapReason = (reason, fallback) => reason === 'intent_unmatched' ? 'desk_unmapped' : reason ?? fallback;

export function historyPoint(snapshot, states) {
  const desks = {};
  for (const id of DESKS) {
    const source = snapshot.desks.find(d => d.id === id);
    const money = {}, reasons = {};
    for (const field of MONEY_FIELDS) {
      const cell = states[`desks.${id}.${field}`];
      // A selection alone cannot establish that this desk reported the field.
      const reason = cell?.reason ?? source?.money?.reasons?.[field];
      money[field] = source?.money?.[field] && !reason ? exactValue(cell) : null;
      if (!money[field]) reasons[field] = gapReason(reason, cell?.retained ? 'retained_values' : 'source_unavailable');
    }
    if (Object.keys(reasons).length) money.reasons = reasons;
    desks[id] = { money, ...(source?.accounting ? { accounting: source.accounting } : {}),
      ...(source?.historyBasis ? { historyBasis: source.historyBasis } : {}) };
  }
  const totals = {}, reasons = {};
  for (const field of MONEY_FIELDS) {
    const cell = states[`today.${field}`];
    totals[field] = DESKS.every(id => desks[id].money[field]) ? exactValue(cell) : null;
    if (!totals[field]) reasons[field] = gapReason(cell?.reason, 'family_projection_unavailable');
  }
  if (Object.keys(reasons).length) totals.reasons = reasons;
  return { t: snapshot.generatedAt, desks, totals };
}

// Split the absolute intraday grid at Vienna midnight so no day's extrema
// or last observation can be swallowed by a neighbouring day. Older days
// use the Vienna date itself, including 23- and 25-hour days.
const DAY = 86400000;
const DAY_PROBE_MS = 3 * 3600000;
function compactDay(t, at, previous, probe) {
  // Since 1970 Vienna dates are nondecreasing even when the clock repeats
  // an hour. If the previous observation and this UTC window's end
  // have the same date, so does every validated instant between them.
  if (at - previous.at <= GAP_MS && at > previous.at && previous.at >= 0 && validInstant(t)) {
    if (at > probe.end) {
      probe.end = (Math.floor(at / DAY_PROBE_MS) + 1) * DAY_PROBE_MS - 1;
      probe.day = viennaDay(new Date(probe.end).toISOString());
    }
    if (previous.day === probe.day) return previous.day;
  }
  return viennaDay(t);
}

// Large read projections can take two passes on every new receipt. Reuse
// civil dates and bookkeeping identities only for unchanged model rows.
const rowMetadata = new WeakMap();
function metadata(point, previous, probe) {
  let info = rowMetadata.get(point);
  if (!info) {
    const t = point.t, at = Date.parse(t);
    info = { at, day: compactDay(t, at, previous, probe),
      bases: DESKS.map(id => point.desks[id] ? deskBasis(point.desks[id]) : null) };
    if (isImmutableJson(point)) rowMetadata.set(point, info);
  }
  return info;
}

export const HISTORY_BUCKET_MS = Object.freeze([4 * 3600000, 12 * 3600000, DAY]);
export function compactHistory(points, { now = points.at(-1)?.t, continuity = null, dailyView = false,
  summarizeGaps = false, preserve = null } = {}) {
  if (!points.length) return { points: [], intervals: [] };
  const keep = new Set([0, points.length - 1]);
  const claims = continuityClaims(continuity);
  const today = Math.floor(Date.parse(now) / DAY) * DAY;
  const bucket = (t, day) => {
    const age = today - Math.floor(t / DAY) * DAY;
    const band = age < DAY ? 0 : age < 7 * DAY ? 1 : 2;
    return band === 2 ? day : `${day}/${band}/${Math.floor(t / HISTORY_BUCKET_MS[band])}`;
  };
  const series = p => [...DESKS.map(id => p.desks[id]?.money), p.totals];
  const previousStatus = [];
  // Flat series often repeat the same exact decimal for many buckets.
  // Retain at most one conversion per desk/field, even on a large import.
  const amounts = [], converted = [];
  const probe = { end: -1 };
  let previous = { at: -1, bases: [] }, previousBucket;
  let dailyLast = [], extrema = new Map();
  // A prefix count lets us prove a kept interval contains no unknown/raw gap.
  const breaks = new Uint32Array(points.length);
  const keepExtrema = e => { keep.add(e.minAt); keep.add(e.maxAt); };
  const finishBucket = last => {
    if (last < 0) return;
    keep.add(last); // last actual observation, not a synthetic average
    for (const e of extrema.values()) keepExtrema(e);
  };
  for (let i = 0; i < points.length; i++) {
    const p = points[i], info = metadata(p, previous, probe);
    // The importer orders and resolves duplicates before compaction. A
    // backwards step must never be treated as evidence of continuous time.
    if (i && info.at <= previous.at) throw new Error('history_write_failed');
    if (preserve?.has(points[i].t)) keep.add(i);
    const connected = i && (info.at - previous.at <= GAP_MS || claims.has(`${points[i - 1].t}/${points[i].t}`));
    breaks[i] = (breaks[i - 1] ?? 0) + (i && !connected ? 1 : 0);
    const day = info.day, key = bucket(info.at, day);
    const summarize = dailyView && today - Math.floor(info.at / DAY) * DAY >= 7 * DAY;
    const gap = !connected && !(summarize && summarizeGaps);
    if (i && (gap || key !== previousBucket)) {
      finishBucket(i - 1); extrema = new Map();
    }
    if (i && gap) keep.add(i);
    // Absence differs from a present, untyped desk reporting no amounts.
    // A household amount depends on all three bookkeeping identities.
    const bases = info.bases;
    const changed = bases.map((basis, desk) => basis !== previous.bases[desk]);
    changed.push(changed.some(Boolean));
    if (previous.day && day !== previous.day) {
      for (const index of dailyLast) if (index !== undefined) keep.add(index);
      dailyLast = [];
    }
    let fieldIndex = 0;
    for (const [desk, bag] of series(p).entries()) for (const field of MONEY_FIELDS) {
      const index = fieldIndex++, value = bag?.[field], reason = bag?.reasons?.[field];
      const state = reason ?? (value != null);
      let old = extrema.get(index);
      if (i && (changed[desk] || state !== previousStatus[index])) {
        keep.add(i - 1); keep.add(i);
        // Do not compare extrema across a cut in this series, or reset
        // another desk's extrema when only this one changed.
        if (old) { keepExtrema(old); extrema.delete(index); old = null; }
      }
      previousStatus[index] = state;
      if (!value || reason) continue;
      dailyLast[index] = i;
      if (summarize) continue;
      if (value.amount !== amounts[index] || converted[index] === undefined) {
        converted[index] = decimalUnits(value.amount);
        amounts[index] = value.amount;
      }
      const units = converted[index];
      if (!old) extrema.set(index, { min: units, max: units, minAt: i, maxAt: i });
      else {
        if (units < old.min) { old.min = units; old.minAt = i; }
        if (units > old.max) { old.max = units; old.maxAt = i; }
      }
    }
    previous = info; previousBucket = key;
  }
  finishBucket(points.length - 1);
  for (const index of dailyLast) if (index !== undefined) keep.add(index);
  const indices = [...keep].sort((a, b) => a - b), intervals = [];
  for (let k = 1; k < indices.length; k++) {
    const a = indices[k - 1], b = indices[k];
    if (breaks[a] === breaks[b] && (b > a + 1 || claims.has(`${points[a].t}/${points[b].t}`))) {
      intervals.push([points[a].t, points[b].t]);
    }
  }
  // Pairs within the normal reporting cadence need no proof. Do not let
  // thousands of these displace the only evidence for a longer interval.
  const needed = intervals.length > 10000
    ? intervals.filter(([a, b]) => Date.parse(b) - Date.parse(a) > GAP_MS) : intervals;
  return { points: indices.map(i => points[i]), intervals: needed.slice(-10000) };
}

// Compatibility for callers needing only the unchanged rows. Without a
// sidecar, previously thinned long intervals are conservatively run edges.
export const compactPoints = points => compactHistory(points).points;

// Retain claims only for exact adjacent pairs still in the retained store.
export function retainedContinuity(points, continuity, historySeq) {
  // Both lists are sorted. Walk them once without constructing a new
  // timestamp string and hash set entry for every pair in the store.
  const retained = emptyContinuity(historySeq);
  if (!validContinuity(continuity)) return retained;
  let i = 1;
  for (const [a, b] of continuity.intervals) {
    while (i < points.length && points[i].t < b) i++;
    if (i >= points.length) break;
    if (points[i].t === b && points[i - 1].t === a) retained.intervals.push([a, b]);
  }
  return retained;
}

// Only server-owned immutable rows can reuse an earlier measurement or
// contract check. Offline backfill edits rows in place and always rechecks.
const sizes = new WeakMap(), checked = new WeakSet();
function pointBytes(point) {
  const cached = sizes.get(point);
  if (cached !== undefined) return cached;
  const size = Buffer.byteLength(JSON.stringify(point));
  if (isImmutableJson(point)) sizes.set(point, size);
  return size;
}

function envelopeOverhead(value) {
  // The v2 and v3 format tags have equal byte lengths. The empty array
  // includes both brackets. Account separately for the sizeBytes digits.
  return Buffer.byteLength(JSON.stringify(historyEnvelope({ ...value, points: [], sizeBytes: 0 }))) - 1;
}
function measuredBytes(fixed) {
  let bytes = fixed;
  while (bytes !== fixed + String(bytes).length) bytes = fixed + String(bytes).length;
  return bytes;
}

export function measureHistory(value) {
  let fixed = envelopeOverhead(value) + Math.max(0, value.points.length - 1);
  for (const point of value.points) fixed += pointBytes(point);
  value.sizeBytes = measuredBytes(fixed);
  return value.sizeBytes;
}

// A large store still consists entirely of v2 observations. Validate every
// new row with the shared contract in bounded batches. Always check the
// current header and ordering, including across cached and batch boundaries.
export function validateHistory(value) {
  return checkHistory(value, 'history_write_failed');
}

function checkHistory(value, sizeError) {
  if (!Array.isArray(value?.points) || !Number.isSafeInteger(value.sizeBytes) || value.sizeBytes < 0)
    throw new Error('history_write_failed');
  if (value.compactedThrough && (!value.points.length || value.compactedThrough > value.points.at(-1)?.t))
    throw new Error('history_write_failed');
  if (value.sizeBytes > HISTORY_CAP || value.points.length > HISTORY_POINTS) throw new Error('history_size_limit');
  const overhead = envelopeOverhead(value);
  let total = overhead + Math.max(0, value.points.length - 1);
  const bodies = new Map();
  let batch = [], shared = [], bytes = overhead, previous;
  function check() {
    const page = { ...value, points: batch, sizeBytes: measuredBytes(bytes) };
    if (!validateContract('history', page).ok) throw new Error('history_write_failed');
    for (const point of batch) if (isImmutableJson(point)) checked.add(point);
    for (const point of shared) checked.add(point);
    batch = []; shared = []; bodies.clear(); bytes = overhead;
  }
  for (const point of value.points) {
    if (!point || (previous !== undefined && point.t <= previous)) throw new Error('history_write_failed');
    previous = point.t;
    const size = pointBytes(point);
    total += size;
    if (checked.has(point)) continue;
    // Replayed flat observations can share both immutable subtrees. Their
    // only independent field is t. Check its canonical form and ordering
    // on every row, and validate the common body in this same batch.
    if (point.totals && bodies.get(point.desks) === point.totals && isImmutableJson(point) &&
        Object.keys(point).length === 3 && Object.hasOwn(point, 't') &&
        Object.hasOwn(point, 'desks') && Object.hasOwn(point, 'totals') && validInstant(point.t)) {
      shared.push(point);
      continue;
    }
    if (batch.length && (batch.length >= READ_POINTS || measuredBytes(bytes + 1 + size) > READ_BYTES)) check();
    bytes += size + (batch.length ? 1 : 0);
    batch.push(point);
    if (isImmutableJson(point)) bodies.set(point.desks, point.totals);
  }
  check();
  if (measuredBytes(total) !== value.sizeBytes) throw new Error(sizeError);
  return value;
}

// The sealed client accepts a single v2 page. Thin older extrema for
// display only, keeping both edges of outages whenever the page permits.
export function historyRead(value, continuity) {
  if (!value) return { value, continuity: emptyContinuity() };
  if (continuity?.historySeq !== value.seq) continuity = emptyContinuity(value.seq);
  if (fitsRead(value)) return { value, continuity: retainedContinuity(value.points, continuity, value.seq) };
  const options = { now: value.generatedAt, continuity, dailyView: true };
  let compacted = compactHistory(value.points, options);
  const page = { ...value, points: compacted.points, compactedThrough: value.points.at(-1).t };
  measureHistory(page);
  if (!fitsRead(page)) {
    // Sparse imports can have more than a page of outages. Prefer all dates
    // to a truncated window. The break counts still forbid bridging gaps.
    compacted = compactHistory(value.points, { ...options, summarizeGaps: true });
    page.points = compacted.points;
    measureHistory(page);
  }
  if (!fitsRead(page)) {
    page.reason = 'history_size_limit';
    // Take the largest complete suffix that fits. Repeated percentage cuts
    // could discard years of sparse dates for a one-byte overrun.
    let start = page.points.length, bytes = envelopeOverhead(page);
    const first = Math.max(0, start - READ_POINTS);
    while (start > first) {
      const next = bytes + pointBytes(page.points[start - 1]) + (start < page.points.length ? 1 : 0);
      if (measuredBytes(next) > READ_BYTES) break;
      bytes = next; start--;
    }
    if (start === page.points.length) throw new Error('history_size_limit');
    page.points = page.points.slice(start);
    page.sizeBytes = measuredBytes(bytes);
  }
  return { value: validateHistory(page), continuity: retainedContinuity(page.points,
    { ...emptyContinuity(value.seq), intervals: compacted.intervals }, value.seq) };
}

export function storedHistory(stored) {
  const value = stored?.value;
  if (!Array.isArray(value?.points) || Object.keys(stored).length !== 2 || stored.format !== historyEnvelope(value).format ||
      value.generatedAt !== value.receivedAt) throw new Error('contract_invalid');
  return checkHistory(value, 'contract_invalid');
}

export function boundHistory(value, continuity = emptyContinuity()) {
  if (value.reason === 'history_compacted') delete value.reason;
  const bytes = measureHistory(value);
  // A multi-year compacted baseline may itself exceed the soft trigger.
  // Allow another hour of raw samples before thinning it again, unless a
  // hard limit is reached first.
  const due = !value.compactedThrough || Date.parse(value.points.at(-1)?.t) - Date.parse(value.compactedThrough) >= 3600000;
  let evidence = continuity;
  if (bytes > HISTORY_CAP || value.points.length > HISTORY_POINTS ||
      (due && (bytes >= HISTORY_WARNING || value.points.length > READ_POINTS))) {
    const compacted = compactHistory(value.points, { now: value.generatedAt, continuity });
    value.points = compacted.points;
    evidence = { ...emptyContinuity(value.seq), intervals: compacted.intervals };
    value.compactedThrough = value.points.at(-1)?.t ?? value.generatedAt;
    measureHistory(value);
  }
  validateHistory(value);
  Object.assign(continuity, retainedContinuity(value.points, evidence, value.seq));
  return value;
}

export function appendHistory(previous, snapshot, states, now, continuity = emptyContinuity()) {
  if (previous && Date.parse(snapshot.generatedAt) <= Date.parse(previous.points.at(-1)?.t)) return previous;
  // A stale or orphaned pair must not spring to life when its endpoint
  // happens to arrive in the next generation.
  const evidence = retainedContinuity(previous?.points ?? [],
    continuity.historySeq === previous?.seq ? continuity : null, previous?.seq ?? null);
  const points = [...(previous?.points ?? []), historyPoint(snapshot, states)];
  const next = boundHistory({ schema: CONTRACTS.contracts.history, seq: (previous?.seq ?? 0) + 1,
    generatedAt: now, receivedAt: now, points, sizeBytes: 0,
    ...(previous?.compactedThrough ? { compactedThrough: previous.compactedThrough } : {}) }, evidence);
  Object.assign(continuity, evidence);
  return next;
}
