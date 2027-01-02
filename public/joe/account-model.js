// The whole IB paper account over time (pure, display only). The board server
// records the account's exact EUR value, kept holdings included, in two
// stores (GET /joe/account-history.json): snapshots, thinned more aggressively
// after 14 days, and the last exact value of each Vienna calendar day.
// 1D and 5D read the first, the longer ranges the second. Only recorded
// values are drawn: nothing before the first or after the last observation,
// a gap breaks the line, and no value is ever interpolated, carried or
// extrapolated. Changes are exact: decimal strings become BigInt units.
import { viennaDay, zonedInstant, VIENNA } from './time.mjs';
import { decimalUnits, divRound, UNIT } from './contracts/decimal.mjs';
import { validDate, validInstant } from './contracts/schema-validator.mjs';
import { placeWindow, resolveView, resizeWindow } from './history-model.js';
import { trustedCurrent } from './board-state.js';
import { dayDM, viennaTimeHM, digits, MONTH, MINUS, NB } from './format.js';

export const RANGES = Object.freeze(['1D', '5D', '1M', '6M', 'YTD', '1Y', 'All']);
const MIN = 60e3, HOUR = 3600e3, DAY = 864e5;
const SPAN = { '1D': DAY, '5D': 5 * DAY, '1M': 30 * DAY, '6M': 182 * DAY, '1Y': 365 * DAY };
// What each range button stands for, in words.
export const RANGE_TITLE = Object.freeze({ '1D': 'The last day', '5D': 'The last 5 days', '1M': 'The last month', '6M': 'The last 6 months',
  YTD: 'Year to date: since 1 January', '1Y': 'The last year', All: 'Everything recorded' });
// The same, as words after "the whole paper account" in the chart's name.
export const RANGE_WORD = Object.freeze({ '1D': 'over the last day', '5D': 'over the last 5 days', '1M': 'over the last month', '6M': 'over the last 6 months',
  YTD: 'since 1 January', '1Y': 'over the last year', All: 'everything recorded' });
export const sourceOf = range => (range === '1D' || range === '5D' ? 'short' : 'daily');
// Snapshots arrive about every 30 seconds; compaction ensures
// kept points are at most 15 minutes apart wherever snapshots were recorded. Over 20 minutes
// between two points is a gap, never joined.
// Closes are joined only from one calendar day to the next.
export const SHORT_GAP_MS = 20 * MIN;
// How far a change may reach for its starting value: an observation this
// close to the window's start stands for it.
const TOLERANCE = { short: SHORT_GAP_MS, daily: 1.5 * DAY };
// The narrowest window: five minutes of snapshots, or three days of closes.
export const MIN_SPAN = Object.freeze({ short: 5 * MIN, daily: 3 * DAY });

// ---------- The read ----------
// A series is compact columns, the same in the read worker and on the page:
// times (t, ms), values for drawing (v, NaN where unavailable), exact amounts
// (u, BigInt units of 10⁻⁸ EUR), why each unavailable value is missing (why,
// an index into reasons, 0 for a value) and, for closes, the Vienna day.
// The fixed-width columns move from the worker by transfer. Exact amounts are
// ordinary BigInt arrays so every value accepted by the contract stays exact.
const DECIMAL = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]{1,8})?$/;
const exactEur = m => Boolean(m) && typeof m === 'object' && m.currency === 'EUR' && typeof m.amount === 'string' && m.amount.length <= 32 && DECIMAL.test(m.amount);
const reasonOf = r => (typeof r === 'string' && /^[a-z_]{1,64}$/.test(r) ? r : null);
const lossOf = d => (d && typeof d === 'object' && validInstant(d.at) ? { at: d.at, reason: reasonOf(d.reason) } : null);
const invalid = () => { throw new Error('contract_invalid'); };
const unitsOf = decimalUnits;
const START_AMOUNT = /^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?$/;
const CENT = UNIT / 100n, MAX_SAFE_CENTS = BigInt(Number.MAX_SAFE_INTEGER);
const columns = (source, n) => ({ source, t: new Float64Array(n), v: new Float64Array(n), u: new Array(n).fill(0n), why: new Uint8Array(n),
  reasons: [], day: source === 'daily' ? [] : null });
// The endpoint's body as two series. Anything outside the documented shape
// refuses the whole read (the last good one stays), like every feed.
export function acceptAccountHistory(body) {
  if (!body || body.schema !== 'inspr.joe.account-history.v1' || !Array.isArray(body.points) || !Array.isArray(body.dailyCloses?.days)) invalid();
  const short = columns('short', body.points.length), codes = new Map();
  let last = -Infinity;
  body.points.forEach((p, i) => {
    const t = validInstant(p?.t) ? Date.parse(p.t) : NaN, equity = p?.account?.equity;
    if (!(t > last) || (equity !== null && !exactEur(equity))) invalid();
    last = t; short.t[i] = t;
    if (equity) { short.u[i] = unitsOf(equity.amount); short.v[i] = Number(equity.amount); return; }
    short.v[i] = NaN;
    const why = reasonOf(p.account?.reasons?.equity) ?? 'source_unavailable';
    if (!codes.has(why)) { if (codes.size >= 255) invalid(); codes.set(why, codes.size + 1); short.reasons.push(why); }
    short.why[i] = codes.get(why);
  });
  const kept = [];
  let lastDay = '';
  last = -Infinity;
  for (const d of body.dailyCloses.days) {
    if (!validDate(d?.day) || d.day <= lastDay) invalid();
    lastDay = d.day;
    // A day that recorded only cash has no account value to draw.
    if (d.equity === null) continue;
    const t = validInstant(d.equityAt) ? Date.parse(d.equityAt) : NaN;
    if (!exactEur(d.equity) || !(t > last) || viennaDay(d.equityAt) !== d.day) invalid();
    last = t;
    kept.push([t, d]);
  }
  const daily = columns('daily', kept.length);
  kept.forEach(([t, d], i) => { daily.t[i] = t; daily.u[i] = unitsOf(d.equity.amount); daily.v[i] = Number(d.equity.amount); daily.day.push(d.day); });
  return {
    short: { ...short, reason: reasonOf(body.reason), loss: lossOf(body.discontinuity) },
    daily: { ...daily, reason: reasonOf(body.dailyCloses.reason), loss: lossOf(body.dailyCloses.discontinuity) },
  };
}
// The fixed-width buffers a read worker hands over. BigInt arrays are cloned.
export const accountTransferables = value => [value.short, value.daily].flatMap(s => [s.t.buffer, s.v.buffer, s.why.buffer]);
export const emptySeries = source => ({ ...columns(source, 0), reason: null, loss: null });
// Why the value at i is missing, or null for a value.
export const reasonAt = (series, i) => (series.why[i] ? series.reasons[series.why[i] - 1] ?? null : null);
// Rows [a, b) of a series, as a series.
export const sliceSeries = (s, a, b) => ({ ...s, t: s.t.slice(a, b), v: s.v.slice(a, b), u: s.u.slice(a, b), why: s.why.slice(a, b), day: s.day ? s.day.slice(a, b) : null });

// ---------- The live edge ----------
// The account value the board shows now, when it is current and exact: the
// same observation the server records from this snapshot. Never a retained,
// stale or not-exact value.
export function liveObservation(cell, data) {
  if (!trustedCurrent(cell) || !exactEur(cell.value)) return null;
  const t = validInstant(data?.generatedAt) ? Date.parse(data.generatedAt) : NaN, observedAt = data?.brokerAccount?.observedAt;
  if (!Number.isFinite(t) || !validInstant(observedAt) || Date.parse(observedAt) > t) return null;
  try { unitsOf(cell.value.amount); } catch { return null; }
  return { t, observedAt, amount: cell.value.amount };
}
// The series through the headline snapshot, with its live value as the
// newest point or today's close so far. A live value alone is no chart.
export function withLive(series, live) {
  if (!live) return series;
  // History is read independently and can already include the next snapshot.
  // Limit only the display copy to the headline's generation time. An older
  // broker observation must still leave a newer close within that snapshot intact.
  if (series.t.at(-1) > live.t) series = sliceSeries(series, 0, upper(series.t, live.t));
  if (!series.v.some(Number.isFinite)) return series;
  const n = series.t.length, add = (at, day, replace) => {
    const keep = replace ? n - 1 : n;
    const put = (column, x) => { const out = new column.constructor(keep + 1); out.set(column.subarray(0, keep)); out[keep] = x; return out; };
    return { ...series, t: put(series.t, at), v: put(series.v, Number(live.amount)), u: [...series.u.slice(0, keep), unitsOf(live.amount)], why: put(series.why, 0),
      day: series.day ? [...series.day.slice(0, keep), day] : null, live: at };
  };
  if (series.source === 'short') return n && series.t[n - 1] >= live.t ? series : add(live.t, null, false);
  const at = Date.parse(live.observedAt), day = viennaDay(live.observedAt), lastDay = series.day[n - 1];
  if (n && (lastDay > day || (lastDay === day && series.t[n - 1] >= at))) return series;
  return add(at, day, Boolean(n) && lastDay === day);
}

// ---------- Windows ----------
const firstObserved = s => s.v.findIndex(Number.isFinite);
// Everything this series can show: from its first recorded value to now.
export function keptRange(series, now) {
  const i = firstObserved(series);
  if (i < 0) return null;
  return [series.t[i], Math.max(now, series.t.at(-1))];
}
export function rangeStart(range, now) {
  if (range === 'All') return -Infinity;
  if (range === 'YTD') return Date.parse(zonedInstant(`${viennaDay(new Date(now).toISOString()).slice(0, 4)}-01-01`, '00:00:00', VIENNA));
  return now - SPAN[range];
}
// A range ends now; one longer than what is recorded shows all of it.
export function presetWindow(full, range) {
  const start = rangeStart(range, full[1]);
  return start <= full[0] ? [full[0], full[1]] : placeWindow(full, full[1] - start, full[1], 1);
}
// The window shown: the chosen range, or a window the viewer moved, which
// follows the newest value while it ends there (History's rules).
export const accountWindow = (full, { range, view = null, follow = true }) => (view ? resolveView(full, { view, follow }) : presetWindow(full, range));
// One edge moved, the other kept, never narrower than the source allows
// (MIN_SPAN: minutes of snapshots, days of closes) and never outside the
// range. Every resize of the account chart goes through here.
export function resizeWithin(full, base, edge, to, floor) {
  const next = resizeWindow(full, base, edge, to), min = Math.min(floor, full[1] - full[0]);
  if (next[1] - next[0] >= min) return next;
  return edge === 'from' ? placeWindow(full, min, next[1], 1) : placeWindow(full, min, next[0], 0);
}
// The range a window matches, if any: the chosen one first.
export function windowRange(full, [a, b], source, chosen) {
  if (full[1] - b > Math.max(1000, (b - a) * 0.002)) return null;
  const near = ([p, q]) => Math.abs(p - a) <= Math.max(1000, (b - a) * 0.002) && Math.abs(q - b) <= Math.max(1000, (b - a) * 0.002);
  const fits = RANGES.filter(r => sourceOf(r) === source && near(presetWindow(full, r)));
  return fits.includes(chosen) ? chosen : fits[0] ?? null;
}

// ---------- Honest coverage ----------
// Whether the series reaches back to the range's start, and since when it
// records: a range without enough history says so, never extrapolates.
export function coverage(series, range, now) {
  const i = firstObserved(series);
  if (i < 0) return { recorded: false, complete: false };
  const first = series.t[i];
  const complete = range === 'All' || first - rangeStart(range, now) <= TOLERANCE[series.source];
  const days = series.day ? new Set(series.day.filter((_, k) => Number.isFinite(series.v[k]))).size : 0;
  return { recorded: true, complete, first, days };
}
export function spanWords(ms) {
  if (ms < HOUR) return `${Math.max(1, Math.floor(ms / MIN))}${NB}min`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)}${NB}h`;
  const d = Math.floor(ms / DAY);
  return `${d}${NB}day${d === 1 ? '' : 's'}`;
}
const when = (ms, withTime) => { const at = new Date(ms).toISOString(); return withTime ? `${dayDM(at)}, ${viennaTimeHM(at)}` : dayDM(at); };
export function recordingText(cov, source, now) {
  if (!cov.recorded || cov.complete) return '';
  // Count recorded dates for daily values. The snapshot span is elapsed
  // time and can include gaps.
  return source === 'daily'
    ? `${cov.days}${NB}day${cov.days === 1 ? '' : 's'} recorded since ${when(cov.first, false)}`
    : `History starts ${when(cov.first, true)}${now - cov.first >= MIN ? ` · ${spanWords(now - cov.first)} ago` : ''}`;
}

// ---------- The change over a window ----------
const lower = (t, x) => { let lo = 0, hi = t.length; while (lo < hi) { const m = (lo + hi) >> 1; if (t[m] < x) lo = m + 1; else hi = m; } return lo; };
const upper = (t, x) => { let lo = 0, hi = t.length; while (lo < hi) { const m = (lo + hi) >> 1; if (t[m] <= x) lo = m + 1; else hi = m; } return lo; };
// Inclusive time bounds, half-open row indices. Infinity can explicitly
// open an edge, but a missing or NaN edge cannot select the whole record.
function windowRows(t, shown) {
  const left = shown?.[0], right = shown?.[1];
  if (!t?.length || typeof left !== 'number' || typeof right !== 'number' || !(left <= right)) return [0, 0];
  return [lower(t, left), upper(t, right)];
}
// Unavailable snapshots have a placeholder 0n. Both columns must agree
// that an observation is usable, including after a worker transfer.
const exactAt = (s, i) => Number.isFinite(s.t[i]) && Number.isFinite(s.v[i]) && typeof s.u?.[i] === 'bigint';

// Neither the selected chart range nor a gap at the tail should hide the
// last observed balance. The two stores may have advanced independently.
export function lastAccountBalance(history, now) {
  let latest = null;
  for (const series of [history.short, history.daily]) {
    for (let i = upper(series.t, now) - 1; i >= 0; i--) {
      if (!exactAt(series, i)) continue;
      const t = series.t[i];
      if (!latest || t > latest.t) latest = { t, units: series.u[i] };
      break;
    }
  }
  return latest;
}

// Only exact observations inside both edges count. The chart can draw a
// line through an edge and rangeChange can look back before it. Neither
// supplies a peak here. Keep the first occurrence of equal extremes.
// The optional intervals name rows of this series, including its live edge.
export function windowFigures(series, shown, options) {
  const { t, u } = series ?? {};
  let count = 0, high = -1, low = -1, last = -1;
  let drop = 0n, peak = -1, trough = -1;
  let relativeDrop = 0n, relativePeak = -1, relativeTrough = -1;
  const [start, end] = windowRows(t, shown);
  for (let i = start; i < end; i++) {
    if (!exactAt(series, i)) continue;
    count++;
    last = i;
    if (low < 0 || u[i] < u[low]) low = i;
    if (high < 0) { high = i; continue; }
    const previousHigh = u[high], change = u[i] - previousHigh;
    // Biggest drop ranks euros. Max drawdown ranks the loss as a share
    // of its own positive peak. Compare exact ratios before rounding.
    if (change < drop) { drop = change; peak = high; trough = i; }
    if (previousHigh > 0n) {
      // A positive peak with a later value qualifies even without a fall.
      if (relativePeak < 0) relativePeak = high;
      if (change < 0n && change * u[relativePeak] < relativeDrop * previousHigh) {
        relativeDrop = change;
        relativePeak = high;
        relativeTrough = i;
      }
    }
    if (change > 0n) high = i;
  }
  const point = i => i < 0 ? null : { t: t[i], u: u[i] };
  const pct = drop === 0n ? 0n : u[peak] > 0n ? divRound(drop * 10000n, u[peak]) : null;
  const summary = { count, high: point(high), low: point(low), drawdown: count < 2 ? null : { change: drop, pct } };
  const maxDrawdown = relativePeak < 0 ? null : { change: relativeDrop, pct: divRound(relativeDrop * 10000n, u[relativePeak]) };
  // The latest value may have recovered some or all of the biggest drop.
  const change = count < 2 ? null : u[last] - u[high];
  const fromHigh = change === null ? null : { t: t[last], highAt: t[high], change, pct: u[high] > 0n ? divRound(change * 10000n, u[high]) : null };
  const figures = { summary, maxDrawdown, fromHigh };
  if (options?.intervals) figures.intervals = {
    maxDrawdown: relativeTrough < 0 ? null : { peak: relativePeak, trough: relativeTrough },
    biggestDrop: trough < 0 ? null : { peak, trough },
  };
  return figures;
}
export const windowSummary = (series, shown) => windowFigures(series, shown).summary;

// Compare the last exact values of consecutive Vienna days. Both must be
// visible: a close before the window or a missing day supplies no baseline.
// Rank by euros. As on Results, equal changes name the first best day and
// the last worst day, so only a single comparison names the same day twice.
export function dailySummary(series, shown) {
  const { t, u, day } = series ?? {};
  if (!day) return null;
  const counts = { up: 0, down: 0, flat: 0 }, totals = { up: 0n, down: 0n };
  let best = null, worst = null, last = -1, direction = null, count = 0;
  const [start, end] = windowRows(t, shown);
  for (let i = start + 1; i < end; i++) {
    if (!exactAt(series, i - 1) || !exactAt(series, i) || !day[i] || day[i] !== nextDay(day[i - 1])) continue;
    const change = u[i] - u[i - 1];
    const move = change > 0n ? 'up' : change < 0n ? 'down' : 'flat';
    counts[move]++;
    if (move !== 'flat') totals[move] += change;
    // A skipped pair breaks a run, even if the next move has the same sign.
    count = last === i - 1 && direction === move ? count + 1 : 1;
    last = i; direction = move;
    if (!best || change > best.change) best = { i, change };
    if (!worst || change <= worst.change) worst = { i, change };
  }
  if (!best) return null;
  const point = ({ i, change }) => ({ t: t[i], change, pct: u[i - 1] > 0n ? divRound(change * 10000n, u[i - 1]) : null });
  const days = counts.up + counts.down + counts.flat;
  // Keep sub-cent moves in their own direction and round each mean once, to cents.
  const average = move => counts[move] ? divRound(totals[move], BigInt(counts[move]) * CENT) * CENT : null;
  return { changes: { best: point(best), worst: point(worst), ...counts },
    averages: { upAvg: average('up'), downAvg: average('down'), upCount: counts.up, downCount: counts.down },
    cadence: days < 2 ? null : { ...counts, days, streak: { direction, count } } };
}
export const dailyChanges = (series, shown) => dailySummary(series, shown)?.changes ?? null;
export const dailyAverages = (series, shown) => dailySummary(series, shown)?.averages ?? null;
export const dailyCadence = (series, shown) => dailySummary(series, shown)?.cadence ?? null;

// Exact: from the value standing at the window's start to the last value
// inside it. A value stands at the start when it is the last observation at
// or before it, close enough, and the line runs on from it there: no
// unavailable observation and no gap follows it before the start. Otherwise
// (an unavailable observation, a gap, nothing recorded yet) the change starts
// at the first value after it, and fromStart says it does not cover the start.
export function rangeChange(series, shown) {
  const { t, u } = series ?? {};
  const [start, end] = windowRows(t, shown);
  let e = end - 1;
  while (e >= start && !exactAt(series, e)) e--;
  if (e < start) return null;
  const x0 = shown[0], k = t[start] === x0 ? start : start - 1;
  const stands = k >= 0 && exactAt(series, k) && (t[k] === x0 ||
    (x0 - t[k] <= TOLERANCE[series.source] && exactAt(series, start) && !apart(series, k, start)));
  let s = stands ? k : start;
  while (s < e && !exactAt(series, s)) s++;
  if (s >= e) return null;
  const a = u[s], b = u[e];
  return { from: t[s], to: t[e], startUnits: a, endUnits: b, change: b - a,
    pct: a > 0n ? divRound((b - a) * 10000n, a) : null, fromStart: stands };
}
// Settings stores the start as a Number, but its canonical decimal is the
// value the board validated and reviewed. Parse that decimal directly: even
// safe integer cents near Number.MAX_SAFE_INTEGER can move by one cent when
// the amount is first multiplied by 100 in binary floating point.
export function accountStartUnits(start) {
  const amount = start?.amountEur, text = typeof amount === 'number' && Number.isFinite(amount) ? String(amount) : '';
  if (!(amount > 0) || !START_AMOUNT.test(text)) return null;
  const units = unitsOf(text), cents = units / CENT;
  return units % CENT === 0n && cents <= MAX_SAFE_CENTS ? units : null;
}
// The whole account against the account start set in Settings.
export function sinceStart(units, start) {
  const base = accountStartUnits(start);
  if (typeof units !== 'bigint' || base === null) return null;
  return { base, change: units - base, pct: divRound((units - base) * 10000n, base) };
}
// Hundredths of a percent as words: "+6,75 %", "−1,49 %", "0,00 %".
export const pctText = hundredths => (hundredths === null || typeof hundredths !== 'bigint' ? '—'
  : `${hundredths < 0n ? MINUS : hundredths > 0n ? '+' : ''}${digits((hundredths < 0n ? -hundredths : hundredths) * (UNIT / 100n), 2)}${NB}%`);

// ---------- What the chart draws ----------
// Calendar successors never change. The overview checks every retained close
// on a draw; do not redo thousands of Date conversions for the same days.
const nextDays = new Map();
const nextDay = day => {
  if (!nextDays.has(day)) {
    if (!validDate(day)) return null;
    if (nextDays.size >= 4096) nextDays.clear();
    nextDays.set(day, new Date(Date.parse(`${day}T12:00:00Z`) + DAY).toISOString().slice(0, 10));
  }
  return nextDays.get(day);
};
// Two neighbouring values with a gap between them: more than the snapshot
// cadence apart, or closes that are not on consecutive calendar days.
function apart(series, a, b) {
  return series.day ? series.day[b] !== nextDay(series.day[a]) : series.t[b] - series.t[a] > SHORT_GAP_MS;
}
// The time from the value at i to now is a gap: longer than the snapshot
// cadence, or a calendar day after the close's without one.
export const gapToNow = (series, i, now) => (series.day ? viennaDay(new Date(now).toISOString()) > nextDay(series.day[i]) : now - series.t[i] > SHORT_GAP_MS);
// The series ends on the live value, joined to the value before it (no gap).
export const liveJoined = series => {
  const n = series.t.length - 1;
  return Boolean(series.live) && n >= 1 && Number.isFinite(series.v[n - 1]) && Number.isFinite(series.v[n]) && !apart(series, n - 1, n);
};
// Display thinning per pixel bucket, past four points a bucket (thin):
// first, lowest, highest and last, and every break, so extremes and gaps
// survive.
export const downsample = (pts, x0, x1, buckets) => (pts.length <= buckets * 4 ? pts : thin(pts, x0, x1, buckets));
export function thin(pts, x0, x1, buckets) {
  const out = [], width = (x1 - x0) / buckets;
  let bucket = null, group = [];
  const flush = () => {
    if (!group.length) return;
    const lo = group.reduce((a, b) => (b.v < a.v ? b : a)), hi = group.reduce((a, b) => (b.v > a.v ? b : a));
    for (const p of [...new Set([group[0], lo, hi, group.at(-1)])].sort((a, b) => a.x - b.x)) out.push(p);
    group = [];
  };
  for (const p of pts) {
    if (p.v === null) { flush(); out.push(p); bucket = null; continue; }
    const b = Math.floor((p.x - x0) / width);
    if (b !== bucket) { flush(); bucket = b; }
    group.push(p);
  }
  flush();
  return out;
}
// Points for the window (one beyond each edge, so lines run to the edges),
// a break wherever the series has a gap, and the gaps as hatched bands: an
// unavailable value, an interval longer than the snapshot cadence, a missing
// calendar day, and the time since the last value when it is that long.
export function chartPoints(series, [x0, x1], now, buckets = Infinity) {
  const { t, v } = series, pts = [], bands = [];
  // From the last value before the window, across unavailable ones, so a gap
  // at the left edge is still drawn as one.
  let i0 = Math.max(0, lower(t, x0) - 1);
  while (i0 > 0 && !Number.isFinite(v[i0])) i0--;
  // To the value after the window, across unavailable ones, so a gap at the
  // right edge reaches the edge too.
  let i1 = Math.min(t.length, upper(t, x1) + 1);
  while (i1 < t.length && !Number.isFinite(v[i1 - 1])) i1++;
  let prev = -1, missing = false;
  for (let i = i0; i < i1; i++) {
    if (!Number.isFinite(v[i])) { missing = true; continue; }
    if (prev >= 0 && (missing || apart(series, prev, i))) { pts.push({ x: (t[prev] + t[i]) / 2, v: null }); bands.push([t[prev], t[i]]); }
    pts.push({ x: t[i], v: v[i] });
    prev = i; missing = false;
  }
  const lastSeen = prev >= 0 && i1 === t.length ? t[prev] : null;
  if (lastSeen !== null && (missing || gapToNow(series, prev, now))) bands.push([lastSeen, now]);
  const drawn = downsample(pts, x0, x1, buckets);
  // thinned: the points are thinned per bucket (thin).
  return { pts: drawn, bands, thinned: drawn !== pts };
}
// The points a new live value changes in a drawing of chartPoints: the live
// value and, thinned, the bucket group of the value before it (a group ends
// at a break or a new bucket, so every point before `from` is drawn as it
// was). Null unless the series ends on the live value joined to the value
// before it, and that value is inside the window (the live value may be the
// one after it).
export function liveTail(series, [x0, x1], buckets, thinned) {
  if (!liveJoined(series)) return null;
  const { t, v } = series, n = t.length - 1, p = n - 1;
  if (t[p] < x0 || t[p] > x1) return null;
  let from = n;
  if (thinned) {
    const width = (x1 - x0) / buckets, bucket = i => Math.floor((t[i] - x0) / width);
    for (from = p; from > 0 && bucket(from - 1) === bucket(p) && Number.isFinite(v[from - 1]) && !apart(series, from - 1, from); from--);
  }
  const pts = [];
  for (let i = from; i <= n; i++) pts.push({ x: t[i], v: v[i] });
  return { from, pts: thinned ? thin(pts, x0, x1, buckets) : pts };
}
// The observation nearest to x and whether it stands for x. Exact recorded
// gap edges stand; strictly inside a cadence, calendar or unavailable-sample
// gap, including one from the last point to now, the tooltip says no value
// was recorded.
export function pointNear(series, x, now = null) {
  const { t, v } = series, n = t.length;
  if (!n) return null;
  let b = lower(t, x), a = b - 1;
  // The nearest sample of any kind: an unavailable one nearer than every
  // value means no value stands here, for its own reason.
  const any = b >= n || (a >= 0 && x - t[a] <= t[b] - x) ? a : b;
  while (a >= 0 && !Number.isFinite(v[a])) a--;
  while (b < n && !Number.isFinite(v[b])) b++;
  const k = a < 0 ? (b < n ? b : -1) : b >= n || x - t[a] <= t[b] - x ? a : b;
  if (k < 0) return null;
  const reach = series.day ? 0.75 * DAY : SHORT_GAP_MS / 2;
  const why = any !== k && !Number.isFinite(v[any]) && Math.abs(t[any] - x) < Math.abs(t[k] - x) ? reasonAt(series, any) ?? 'source_unavailable' : null;
  const insideGap = a >= 0 && b < n && t[a] < x && x < t[b] && (b > a + 1 || apart(series, a, b));
  const trailingGap = Number.isFinite(now) && a >= 0 && b >= n && t[a] < x && x <= now &&
    (a + 1 < n || gapToNow(series, a, now));
  return { i: k, x: t[k], v: v[k], u: series.u[k], day: series.day?.[k] ?? null,
    stands: Math.abs(t[k] - x) <= reach && !insideGap && !trailingGap && !why, why };
}
export const observedTimes = (series, [x0, x1]) => series.t.filter((x, i) => x >= x0 && x <= x1 && Number.isFinite(series.v[i]));
// The value extents of the window (the values inside it and where its line
// crosses each edge) and of everything loaded, for the vertical axis.
export function extents(series, [x0, x1]) {
  const { t, v } = series;
  let lo = Infinity, hi = -Infinity, alo = Infinity, ahi = -Infinity;
  const take = y => { if (y < lo) lo = y; if (y > hi) hi = y; };
  for (let i = 0; i < t.length; i++) {
    if (!Number.isFinite(v[i])) continue;
    if (v[i] < alo) alo = v[i];
    if (v[i] > ahi) ahi = v[i];
    if (t[i] >= x0 && t[i] <= x1) take(v[i]);
  }
  for (const x of [x0, x1]) {
    const b = lower(t, x), a = b - 1;
    if (a < 0 || b >= t.length || !Number.isFinite(v[a]) || !Number.isFinite(v[b]) || apart(series, a, b)) continue;
    take(v[a] + (v[b] - v[a]) * ((x - t[a]) / (t[b] - t[a] || 1)));
  }
  return { visible: lo <= hi ? [lo, hi] : null, loaded: alo <= ahi ? [alo, ahi] : null };
}

// ---------- The time axis ----------
// Labels at least `gap` pixels apart, on Vienna wall-clock ticks: times
// within a day (a midnight is its date), dates, weeks from Monday, months
// (January is its year). Ticks sit on absolute steps, so a pan never
// reshuffles them. Returns the labels and the lines behind them.
const midnights = new Map();
function midnight(day) {
  let at = midnights.get(day);
  if (at === undefined) { if (midnights.size > 4000) midnights.clear(); at = Date.parse(zonedInstant(day, '00:00:00', VIENNA)); midnights.set(day, at); }
  return at;
}
const dayIndex = day => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY);
const MON3 = MONTH.map(m => m.slice(0, 3));
// Chart text is 10.5 px monospace (about 6.4 px per character). Keep the
// existing 40 px minimum room, but reserve longer fallback-hour labels fully.
const axisLabelRoom = text => Math.max(40, text.length * 6.4 + 8);
export function timeLabels(x0, x1, pw, gap = 56) {
  const span = x1 - x0, perMs = span > 0 ? pw / span : 0;
  const ticks = [];
  const minute = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720].find(m => m * MIN * perMs >= gap);
  const days = minute ? null : [1, 2, 7, 14].find(d => d * DAY * perMs >= gap);
  const months = minute || days ? null : [1, 2, 3, 6, 12].find(m => m * 30.44 * DAY * perMs >= gap) ?? 12;
  let day = viennaDay(new Date(Math.floor(x0)).toISOString());
  if (months) {
    let [y, m] = day.split('-').map(Number);
    for (let k = 0; k < 400; k++) {
      const first = `${y}-${String(m).padStart(2, '0')}-01`, at = midnight(first), index = y * 12 + m - 1;
      if (at > x1) break;
      if (at >= x0 && index % months === 0) ticks.push({ at, text: m === 1 ? String(y) : MON3[m - 1], date: true });
      if (++m > 12) { m = 1; y++; }
    }
  } else {
    for (let k = 0; k < 800; k++) {
      const start = midnight(day), next = nextDay(day), end = midnight(next);
      if (start > x1) break;
      if (minute) {
        // Skip directly to the first visible step, counting elapsed minutes from Vienna midnight.
        const step = minute * MIN, first = start + Math.ceil(Math.max(0, x0 - start) / step) * step;
        for (let at = first; at < end && at <= x1; at += step) {
          ticks.push({ at, text: at === start ? dayDM(new Date(at).toISOString()) : viennaTimeHM(new Date(at).toISOString()), date: at === start });
        }
      } else if (start >= x0) {
        const index = dayIndex(day), weekday = (index + 3) % 7; // 1970-01-01 was a Thursday: 0 is Monday
        const step = days === 14 ? weekday === 0 && Math.floor(index / 7) % 2 === 0 : days === 7 ? weekday === 0 : index % days === 0;
        if (step) ticks.push({ at: start, text: dayDM(new Date(start).toISOString()), date: true });
      }
      day = next;
    }
  }
  const labels = [];
  for (const tick of ticks) {
    const px = (tick.at - x0) * perMs, previous = labels.at(-1);
    if (px + axisLabelRoom(tick.text) > pw || (previous && px - (previous.x - x0) * perMs < Math.max(gap, axisLabelRoom(previous.text)))) continue;
    labels.push({ x: tick.at, text: tick.text, anchor: 'start', date: tick.date });
  }
  // Within days the dashed lines mark each midnight; across weeks and months
  // a faint line stands behind each label.
  const lines = minute ? ticks.filter(tick => tick.date).map(tick => ({ x: tick.at, dashed: true })) : labels.map(l => ({ x: l.x }));
  return { labels, lines };
}

// ---------- Words for the store's state ----------
// One plain line about the stored history, or '' when there is nothing to
// say. Every line stays short enough for two lines on a phone.
export function storeNote(series) {
  if (series.loss) return `Recording restarted ${dayDM(series.loss.at)} after history was damaged`;
  return ({ history_write_failed: 'The latest values could not be saved', store_version_unsupported: 'This version can’t read the newer format',
    contract_invalid: 'The stored history could not be read' })[series.reason] ?? '';
}
