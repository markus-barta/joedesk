import { CONTRACTS, SCHEMAS, validateContract } from '../contracts/index.mjs';
import { MONEY_FIELDS } from '../contracts/panel-state.mjs';
import { decimalUnits } from '../contracts/decimal.mjs';
import { viennaDay, GAP_MS } from '../time.mjs';
import { emptyContinuity, continuityClaims } from '../public/joe/history-continuity.js';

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
const gapReason = (cell, fallback) => cell?.reason === 'intent_unmatched' ? 'desk_unmapped' : cell?.reason ?? fallback;

export function historyPoint(snapshot, states) {
  const desks = {};
  for (const id of DESKS) {
    const source = snapshot.desks.find(d => d.id === id);
    const money = {}, reasons = {};
    for (const field of MONEY_FIELDS) {
      const cell = states[`desks.${id}.${field}`];
      money[field] = exactValue(cell);
      if (!money[field]) reasons[field] = gapReason(cell, cell?.retained ? 'retained_values' : 'source_unavailable');
    }
    if (Object.keys(reasons).length) money.reasons = reasons;
    desks[id] = { money, ...(source?.accounting ? { accounting: source.accounting } : {}),
      ...(source?.historyBasis ? { historyBasis: source.historyBasis } : {}) };
  }
  const totals = {}, reasons = {};
  for (const field of MONEY_FIELDS) {
    const cell = states[`today.${field}`];
    totals[field] = DESKS.every(id => desks[id].money[field]) ? exactValue(cell) : null;
    if (!totals[field]) reasons[field] = gapReason(cell, 'family_projection_unavailable');
  }
  if (Object.keys(reasons).length) totals.reasons = reasons;
  return { t: snapshot.generatedAt, desks, totals };
}

// Split the absolute intraday grid at Vienna midnight so no day's extrema
// or last observation can be swallowed by a neighbouring day. Older days
// use the Vienna date itself, including 23- and 25-hour days.
const DAY = 86400000;
export const HISTORY_BUCKET_MS = Object.freeze([4 * 3600000, 12 * 3600000, DAY]);
export function compactHistory(points, { now = points.at(-1)?.t, continuity = null, dailyView = false, preserve = null } = {}) {
  if (!points.length) return { points: [], intervals: [] };
  const keep = new Set([0, points.length - 1]);
  const claims = continuityClaims(continuity);
  const at = points.map(p => Date.parse(p.t));
  const today = Math.floor(Date.parse(now) / DAY) * DAY;
  const bucket = (t, day) => {
    const age = today - Math.floor(t / DAY) * DAY;
    const band = age < DAY ? 0 : age < 7 * DAY ? 1 : 2;
    return band === 2 ? day : `${day}/${band}/${Math.floor(t / HISTORY_BUCKET_MS[band])}`;
  };
  const series = p => [...DESKS.map(id => p.desks[id]?.money), p.totals];
  const basis = p => JSON.stringify(DESKS.map(id => deskBasis(p.desks[id])));
  let previousBasis, previousPresence, previousDay, previousBucket;
  let dailyLast = [], extrema = new Map();
  // A prefix count lets us prove a kept interval contains no unknown/raw gap.
  const breaks = new Uint32Array(points.length);
  const finishBucket = last => {
    if (last < 0) return;
    keep.add(last); // last actual observation, not a synthetic average
    for (const e of extrema.values()) { keep.add(e.minAt); keep.add(e.maxAt); }
  };
  for (let i = 0; i < points.length; i++) {
    if (preserve?.has(points[i].t)) keep.add(i);
    const connected = i && (at[i] - at[i - 1] <= GAP_MS || claims.has(`${points[i - 1].t}/${points[i].t}`));
    breaks[i] = (breaks[i - 1] ?? 0) + (i && !connected ? 1 : 0);
    const p = points[i], day = viennaDay(p.t), key = bucket(at[i], day);
    // A display-only daily summary can omit intraday rows on sparse
    // dates. The prefix count still forbids claims across any raw gap.
    const summarize = dailyView && today - Math.floor(at[i] / DAY) * DAY >= 7 * DAY;
    if (i && ((!connected && !summarize) || key !== previousBucket)) {
      finishBucket(i - 1); extrema = new Map();
    }
    if (i && !connected && !summarize) { keep.add(i - 1); keep.add(i); }
    const identity = basis(p);
    if (previousDay && day !== previousDay) {
      for (const index of dailyLast) if (index !== undefined) keep.add(index);
      dailyLast = [];
    }
    const values = series(p).flatMap(bag => MONEY_FIELDS.map(field => bag?.[field] ?? null));
    const presence = values.map(v => v !== null).join(',');
    if (i && (identity !== previousBasis || presence !== previousPresence)) { keep.add(i - 1); keep.add(i); }
    values.forEach((value, key) => {
      if (!value) return;
      dailyLast[key] = i;
      if (summarize) return;
      const units = decimalUnits(value.amount), old = extrema.get(key);
      if (!old) extrema.set(key, { min: units, max: units, minAt: i, maxAt: i });
      else {
        if (units < old.min) { old.min = units; old.minAt = i; }
        if (units > old.max) { old.max = units; old.maxAt = i; }
      }
    });
    previousBasis = identity; previousPresence = presence; previousDay = day; previousBucket = key;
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
  // The optional v1 sidecar accepts 10,000 claims. Unproven intervals
  // remain gaps. Never discard an observation to make provenance fit.
  return { points: indices.map(i => points[i]), intervals: intervals.slice(-10000) };
}

// Compatibility for callers needing only the unchanged rows. Without a
// sidecar, previously thinned long intervals are conservatively run edges.
export const compactPoints = points => compactHistory(points).points;

// Retain claims only for exact adjacent pairs still in the retained store.
export function retainedContinuity(points, continuity, historySeq) {
  const claims = continuityClaims(continuity), intervals = [];
  for (let i = 1; i < points.length; i++) if (claims.has(`${points[i - 1].t}/${points[i].t}`)) intervals.push([points[i - 1].t, points[i].t]);
  return { ...emptyContinuity(historySeq), intervals };
}

export function measureHistory(value) {
  // sizeBytes measures the persisted UTF-8 envelope, including this field.
  value.sizeBytes = 0;
  const fixed = Buffer.byteLength(JSON.stringify(historyEnvelope(value))) - 1;
  let bytes = fixed;
  do { value.sizeBytes = bytes; bytes = fixed + String(bytes).length; }
  while (value.sizeBytes !== bytes);
  return bytes;
}

// A large store still consists entirely of v2 observations. Validate every
// row with the shared contract, including ordering across page boundaries.
export function validateHistory(value) {
  if (value.sizeBytes > HISTORY_CAP || value.points.length > HISTORY_POINTS) throw new Error('history_size_limit');
  function check(page) {
    if (fitsRead(page)) {
      if (!validateContract('history', page).ok) throw new Error('history_write_failed');
      return;
    }
    const mid = Math.floor(page.points.length / 2);
    if (!mid || page.points[mid - 1].t >= page.points[mid].t) throw new Error('history_write_failed');
    for (const points of [page.points.slice(0, mid), page.points.slice(mid)]) {
      const part = { ...page, points };
      measureHistory(part);
      check(part);
    }
  }
  check(value);
  return value;
}

// The sealed client accepts a single v2 page. When necessary, thin older
// extrema for display only. Keep every day's closes, gaps and basis
// cuts in the view and all extrema in the store. A pathological series with
// more mandatory boundaries than a page can hold gets an explicit alarm.
export function historyRead(value, continuity) {
  if (!value || fitsRead(value)) return { value, continuity };
  const compacted = compactHistory(value.points, { now: value.generatedAt, continuity, dailyView: true });
  const page = { ...value, points: compacted.points, compactedThrough: value.points.at(-1).t };
  measureHistory(page);
  if (!fitsRead(page)) {
    page.reason = 'history_size_limit';
    page.points = page.points.slice(-READ_POINTS);
    while (measureHistory(page) > READ_BYTES) page.points = page.points.slice(Math.ceil(page.points.length / 4));
  }
  return { value: validateHistory(page), continuity: retainedContinuity(page.points,
    { ...emptyContinuity(value.seq), intervals: compacted.intervals }, value.seq) };
}

export function storedHistory(stored) {
  const value = stored.value;
  if (Object.keys(stored).length !== 2 || stored.format !== historyEnvelope(value).format ||
      value.generatedAt !== value.receivedAt ||
      measureHistory({ ...value }) !== value.sizeBytes) throw new Error('contract_invalid');
  return validateHistory(value);
}

export function boundHistory(value, continuity = emptyContinuity()) {
  if (value.reason === 'history_compacted') delete value.reason;
  const bytes = measureHistory(value);
  // A multi-year compacted baseline may itself exceed the soft trigger.
  // Allow another hour of raw samples before thinning it again, unless a
  // hard limit is reached first.
  const due = !value.compactedThrough || Date.parse(value.points.at(-1)?.t) - Date.parse(value.compactedThrough) >= 3600000;
  if (bytes > HISTORY_CAP || value.points.length > HISTORY_POINTS ||
      (due && (bytes >= HISTORY_WARNING || value.points.length > READ_POINTS))) {
    const compacted = compactHistory(value.points, { now: value.generatedAt, continuity });
    value.points = compacted.points;
    continuity.intervals = compacted.intervals;
    value.compactedThrough = value.points.at(-1)?.t ?? value.generatedAt;
    measureHistory(value);
  }
  Object.assign(continuity, retainedContinuity(value.points, continuity, value.seq));
  return validateHistory(value);
}

export function appendHistory(previous, snapshot, states, now, continuity = emptyContinuity()) {
  if (previous && Date.parse(snapshot.generatedAt) <= Date.parse(previous.points.at(-1)?.t)) return previous;
  const points = [...(previous?.points ?? []), historyPoint(snapshot, states)];
  return boundHistory({ schema: CONTRACTS.contracts.history, seq: (previous?.seq ?? 0) + 1,
    generatedAt: now, receivedAt: now, points, sizeBytes: 0,
    ...(previous?.compactedThrough ? { compactedThrough: previous.compactedThrough } : {}) }, continuity);
}
