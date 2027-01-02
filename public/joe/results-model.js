// Results model (pure; shared by the page, the read worker and the tests). The
// validated closed-trade record (results v2) is indexed once into columns,
// then every Results number is derived from that index exactly as spec r3
// §4.2 defines it. Money stays in exact 10⁻⁸ units as BigInt, at any size the
// contract accepts (never a 64-bit or floating-point stand-in), and is rounded
// once, for display. A trade's day is the Vienna date of closedAt.
import { wall, marketSession, sessionBounds, zonedInstant, VIENNA, NY } from './time.mjs';
import { decimalUnits, divRound, UNIT } from './contracts/decimal.mjs';
import { validInstant } from './contracts/schema-validator.mjs';
import { basisKey, meaningful, rowAt } from './history-model.js';
import { STARTING_MONEY, percentOf } from './performance.js';

export const DESK_IDS = Object.freeze(['j', 'joe', 'joel']);
// Use the same groups and order even before the first record arrives.
export const HEADLINE_TILES = Object.freeze(['trades', 'won', 'avgtrade', 'dip']);
export const MORE_TILES = Object.freeze(['pf', 'typical', 'besttrade', 'bestday']);
const DESK_INDEX = Object.freeze({ j: 0, joe: 1, joel: 2 });
// Before tracking starts each desk holds its € 5.000 of practice capital.
export const START_EQUITY = 5000n * UNIT;
// A trade is won at € 0,005 or more and lost at −€ 0,005 or less; the rest is flat.
export const SCRATCH = 500000n;
export const SMALL_SAMPLE = 30;
const CENT = 1000000n;

// Rev-5 reasons in their canonical presentation order. Unknown future codes
// never become copy; a legacy partial row keeps the generic fallback.
export const PARTIAL_REASON = "Part of this day's activity couldn't be confirmed, so its result may be incomplete.";
export const PARTIAL_DESK_NOTE = 'This day’s warning may not affect this desk.';
export const PARTIAL_REASONS = Object.freeze([
  ['capture_gap', 'Capture gap', 'Trade capture had a gap on this day.'],
  ['history_gap', 'History gap', 'The trade history has a gap that covers this day.'],
  ['broker_trade_count_mismatch', 'Broker trade count mismatch', "Our trade count differs from the broker's."],
  ['broker_realised_pnl_mismatch', 'Broker result mismatch', 'Our result and the broker’s differ by over €0.01.'],
  ['unattributed_activity', 'Unattributed activity', "Some trades couldn't be matched to a desk."],
  ['avg_cost_mismatch', 'Average-cost mismatch', "Our average cost differs from the broker's."],
  ['fx_disabled', 'FX sampling off', 'EUR conversion was switched off for this day.'],
  ['fx_missing', 'FX missing', 'No EUR exchange rate was recorded for this day.'],
  ['broker_evidence_missing', 'Broker evidence missing', 'Some fees or results still need broker confirmation.'],
].map(Object.freeze));
export function partialReasons(day) {
  const codes = new Set(Array.isArray(day?.partialReasons) ? day.partialReasons : []);
  if (codes.has('fx_disabled')) codes.delete('fx_missing');
  return PARTIAL_REASONS.filter(([code]) => codes.has(code)).map(([code, label, sentence]) => ({ label,
    text: code === 'unattributed_activity' && Number.isSafeInteger(day.unattributedCount) && day.unattributedCount >= 1
      ? `${day.unattributedCount}${NB}trade${day.unattributedCount === 1 ? '' : 's'} couldn't be matched to a desk.` : sentence }));
}
export function partialReasonLabel(day) {
  const reasons = partialReasons(day);
  return reasons.length ? `${reasons[0].label}${reasons.length > 1 ? `, and ${reasons.length - 1} more` : ''}` : PARTIAL_REASON;
}

// Keep Set membership for calendar cells. Range queries share one ordered
// view per immutable coverage set, even after worker transfer.
const coverageDates = new WeakMap();
function orderedDays(days) {
  if (!days?.size) return [];
  if (!coverageDates.has(days)) coverageDates.set(days, [...days].sort(compareDates));
  return coverageDates.get(days);
}

// Coverage belongs to the whole Vienna day, independently of trades, desk
// filters and escalation from Partial to Stale. The open day never counts.
export function countPartialDays(ix, per, today) {
  const days = orderedDays(ix?.partialDays);
  return Math.max(0, Math.min(upper(days, per.end), lower(days, today)) - lower(days, per.start));
}

// ---------- Vienna dates ----------
// The fast path is deliberately limited to Vienna dates in 1950–2199. IANA
// Europe/Vienna uses CET/CEST (3600/7200 seconds) throughout this window;
// LMT ended in 1893. 1950 excludes LMT and the wartime rule changes,
// and 2199 is a conservative finite ceiling on the recurring EU rules.
// Bounds are Vienna midnights, in UTC. Outside them use the exact offset,
// including historical seconds, and astronomical years (1 BC is year 0).
const MODERN_START = Date.parse('1949-12-31T23:00:00.000Z');
const MODERN_END = Date.parse('2199-12-31T23:00:00.000Z');
export const isModernResultsInstant = ms => ms >= MODERN_START && ms < MODERN_END;
export const isModernResultsDate = k => /^\d{4}-\d{2}-\d{2}$/.test(k) && k >= '1950-01-01' && k < '2200-01-01';
// One UTC hour has one Vienna date in the modern window only.
const hourDays = new Map();
const offsetFormatter = new Intl.DateTimeFormat('en-GB', { timeZone: VIENNA, timeZoneName: 'longOffset' });
function viennaOffset(ms) {
  const name = offsetFormatter.formatToParts(new Date(ms)).find(p => p.type === 'timeZoneName').value;
  if (name === 'GMT') return 0;
  const [, sign, h, m = '0', s = '0'] = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(name);
  return (sign === '-' ? -1 : 1) * (Number(h) * 3600 + Number(m) * 60 + Number(s)) * 1000;
}
export function viennaDate(ms) {
  if (!isModernResultsInstant(ms)) return kOf(new Date(ms + viennaOffset(ms)));
  const hour = Math.floor(ms / 3600000);
  let day = hourDays.get(hour);
  if (day === undefined) {
    const local = wall(new Date(hour * 3600000).toISOString(), VIENNA);
    const [y, m, d] = local.split(' ')[0].split('-');
    day = dateKey(Number(y), Number(m) - 1, Number(d));
    if (hourDays.size >= 100000) hourDays.clear();
    hourDays.set(hour, day);
  }
  return day;
}
// The instant a Vienna date begins. Preserve the modern chart policy;
// historical dates can have a repeated midnight (for example 1916-10-01).
const midnights = new Map();
export function viennaMidnight(k) {
  let ms = midnights.get(k);
  if (ms === undefined) {
    if (isModernResultsDate(k)) ms = Date.parse(zonedInstant(k, '00:00:00', VIENNA));
    else {
      const target = parse(k).getTime();
      let lo = target - 43200000, hi = target + 43200000;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (mid + viennaOffset(mid) < target) lo = mid + 1;
        else hi = mid;
      }
      ms = lo;
    }
    if (midnights.size >= 8192) midnights.clear();
    midnights.set(k, ms);
  }
  return ms;
}

const pad = n => String(n).padStart(2, '0');
export const dateKey = (y, m, d) => `${y < 0 ? '-' : ''}${String(Math.abs(y)).padStart(4, '0')}-${pad(m + 1)}-${pad(d)}`;
const parts = k => /^(-?\d+)-(\d{2})-(\d{2})$/.exec(k).slice(1).map(Number);
const utcDate = (y, m, d) => { const dt = new Date(0); dt.setUTCFullYear(y, m, d); return dt; };
// Cache only UTC milliseconds for short civil keys (up to -YYYYYY-MM-DD).
// addDays and stepAnchor each need their own mutable Date.
const utcDayMillis = new Map();
function parse(k) {
  const ms = utcDayMillis.get(k);
  if (ms !== undefined) return new Date(ms);
  const [y, m, d] = parts(k), date = utcDate(y, m - 1, d);
  if (typeof k === 'string' && k.length <= 13) {
    if (utcDayMillis.size >= 256) utcDayMillis.clear();
    utcDayMillis.set(k, date.getTime());
  }
  return date;
}
const kOf = dt => dateKey(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
export const addDays = (k, n) => { const d = parse(k); d.setUTCDate(d.getUTCDate() + n); return kOf(d); };
export const dowOf = k => parse(k).getUTCDay();
export const dayOf = k => parse(k).getUTCDate();
export const ymOf = k => {
  const d = parse(k);
  // A non-string key may yield a different value on its second coercion.
  return [d.getUTCFullYear(), (typeof k === 'string' ? d : parse(k)).getUTCMonth()];
};
export const monday = k => addDays(k, -((dowOf(k) + 6) % 7));
export const daysIn = (y, m) => utcDate(y, m + 1, 0).getUTCDate();
export const isWeekend = k => dowOf(k) === 0 || dowOf(k) === 6;
// A US market holiday (the pinned calendar): no regular session on that date.
const holidays = new Map();
export function marketHoliday(k) {
  if (!holidays.has(k)) {
    if (holidays.size >= 4096) holidays.clear();
    // The pinned market calendar has no holidays outside the modern window.
    holidays.set(k, isModernResultsDate(k) && !isWeekend(k) && marketSession(zonedInstant(k, '12:00:00', NY)).reason === 'market_closed');
  }
  return holidays.get(k);
}

// A day and its month never part (r3.1): they are joined by a non-breaking space.
const NB = '\u00a0';
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const fmtDM = k => { const d = parse(k); return `${d.getUTCDate()}${NB}${MON[d.getUTCMonth()]}`; };
export const fmtDDM = k => `${DOW[dowOf(k)]} ${fmtDM(k)}`;
export const fmtDay = k => `${fmtDDM(k)} ${k.slice(0, -6)}`;
function rangeLabel(s, e, today) {
  const a = parse(s), b = parse(e), year = b.getUTCFullYear() === ymOf(today)[0] ? '' : ` ${b.getUTCFullYear()}`;
  return a.getUTCMonth() === b.getUTCMonth() ? `${a.getUTCDate()}–${b.getUTCDate()}${NB}${MON[b.getUTCMonth()]}${year}`
    : `${fmtDM(s)}${a.getUTCFullYear() === b.getUTCFullYear() ? '' : ` ${a.getUTCFullYear()}`} – ${fmtDM(e)}${year}`;
}

// The stepper stops at 1 Aug of the first tracked year (never after tracking starts).
export function firstStep(trackingStart) {
  const [y, m] = ymOf(trackingStart ?? '2026-08-01'), floor = dateKey(y, 7, 1);
  return trackingStart && compareDates(trackingStart, floor) < 0 ? dateKey(y, m, 1) : floor;
}

// A period: its dates, the stepper label, the heading token and the sentence phrase.
export function periodOf(p, a, today, trackingStart = null) {
  const [y, m] = ymOf(a);
  if (p === 'day') {
    const yesterday = a === addDays(today, -1);
    return { p, start: a, end: a, lab: a === today ? `Today · ${fmtDDM(a)}` : yesterday ? `Yesterday · ${fmtDDM(a)}` : fmtDay(a),
      head: a === today ? 'today' : fmtDDM(a), phrase: a === today ? 'today' : yesterday ? 'yesterday' : `on ${fmtDDM(a)}` };
  }
  if (p === 'week') {
    const s = monday(a), e = addDays(s, 6), cur = s === monday(today), prev = s === addDays(monday(today), -7), r = rangeLabel(s, e, today);
    return { p, start: s, end: e, lab: cur ? `This week · ${r}` : prev ? `Last week · ${r}` : r,
      head: cur ? 'this week' : prev ? 'last week' : `week of ${fmtDM(s)}`, phrase: cur ? 'this week' : prev ? 'last week' : `in the week of ${fmtDM(s)}` };
  }
  if (p === 'month') {
    const [ty, tm] = ymOf(today), cur = y === ty && m === tm, prev = (y === ty && m === tm - 1) || (y === ty - 1 && tm === 0 && m === 11);
    const name = y === ty ? MONTH[m] : `${MONTH[m]} ${y}`;
    return { p, start: dateKey(y, m, 1), end: dateKey(y, m, daysIn(y, m)), lab: cur ? `This month · ${MONTH[m]}` : prev ? `Last month · ${MONTH[m]}` : `${MONTH[m]} ${y}`,
      head: cur ? 'this month' : prev ? 'last month' : name, phrase: cur ? 'this month' : prev ? 'last month' : `in ${name}` };
  }
  if (p === 'ytd') {
    // The anchor's calendar year: this year runs to today. An earlier year,
    // reached through a deep link, is that whole calendar year.
    const ty = ymOf(today)[0];
    if (y >= ty) return { p, start: dateKey(ty, 0, 1), end: today, lab: `This year · since 1${NB}Jan`, head: 'this year', phrase: 'this year' };
    const prev = y === ty - 1;
    return { p, start: dateKey(y, 0, 1), end: dateKey(y, 11, 31), lab: prev ? `Last year · ${y}` : `${y}`, head: prev ? 'last year' : `${y}`, phrase: prev ? 'last year' : `in ${y}` };
  }
  const start = trackingStart ?? firstStep(null);
  return { p: 'all', start, end: today, lab: trackingStart ? `All time · since ${fmtDM(trackingStart)}` : 'All time', head: 'all time',
    phrase: trackingStart ? `since ${fmtDM(trackingStart)}` : 'so far' };
}

// The anchor one Day, Week or Month on, clamped to [first step, today].
export function stepAnchor(period, anchor, dir, today, trackingStart = null) {
  const a = parse(anchor);
  if (period === 'day') a.setUTCDate(a.getUTCDate() + dir);
  if (period === 'week') a.setUTCDate(a.getUTCDate() + 7 * dir);
  if (period === 'month') { a.setUTCDate(1); a.setUTCMonth(a.getUTCMonth() + dir); }
  const k = kOf(a), first = firstStep(trackingStart);
  return compareDates(k, today) > 0 ? today : compareDates(k, first) < 0 ? first : k;
}

// ---------- Deep links ----------
// #results?period=day|week|month|year|all&date=YYYY-MM-DD&desk=all|j|joe|joel
// (README: Results deep links). Parsing keeps only valid values: the page
// takes every missing or invalid one from its current view. The date is any
// Vienna date inside the period: Day is that date, Week its Monday-to-Sunday
// week, Month its calendar month and year its calendar year.
const ROUTE_PERIOD = new Map([['day', 'day'], ['week', 'week'], ['month', 'month'], ['year', 'ytd'], ['all', 'all']]);
const ROUTE_NAME = new Map([...ROUTE_PERIOD].map(([name, period]) => [period, name]));
const ROUTE_DESKS = new Set(['all', ...DESK_IDS]);
const validDate = k => typeof k === 'string' && /^-?\d{4,6}-\d{2}-\d{2}$/.test(k) && kOf(parse(k)) === k;
export function parseResultsRoute(query) {
  const params = new URLSearchParams(String(query ?? '').replace(/^\?/, ''));
  const value = key => params.get(key)?.trim().toLowerCase() ?? '';
  const date = value('date');
  return { period: ROUTE_PERIOD.get(value('period')) ?? null, date: validDate(date) ? date : null,
    desk: ROUTE_DESKS.has(value('desk')) ? value('desk') : null };
}
// The canonical form names all three, so each history entry is a whole view.
export const resultsRoute = ({ period, date, desk }) => `period=${ROUTE_NAME.get(period) ?? 'week'}&date=${date}&desk=${ROUTE_DESKS.has(desk) ? desk : 'all'}`;

// ---------- Index ----------
const FIELD = '\u001f';
const cmpTrade = (ms, ids) => (a, b) => ms[a] - ms[b] || (ids[a] < ids[b] ? -1 : ids[a] > ids[b] ? 1 : 0);
// Exact money columns: BigInt has no fixed width, so no amount or sum the
// contract accepts can wrap (a BigInt64Array would, past € 92 billion).
const exact = n => new Array(n).fill(0n);

// Only modern dates resolve a close eagerly. Historical and expanded years
// use exact conversion lazily, keeping the modern index fast.
function closeCoordinate(k) {
  return isModernResultsDate(k) ? viennaMidnight(addDays(k, 1)) : NaN;
}

// Fixed-width schema dates retain their cheap ordering. Expanded years and
// the preceding day of year 0 use the same numeric calendar order everywhere.
const numericDate = k => { const [y, m, d] = parts(k); return y * 10000 + m * 100 + d; };
export function compareDates(a, b) {
  if (a.length === 10 && b.length === 10) return a < b ? -1 : a > b ? 1 : 0;
  return numericDate(a) - numericDate(b);
}

// One pass over a validated results v2 payload. Trades are sorted by closedAt;
// every (Vienna date, desk) cell carries its counts and exact sums, and each
// desk's equity close (0 none that day, 1 a value, 2 reported unknown).
export function indexResults(value) {
  const raw = value.trades, n = raw.length;
  const closed = new Float64Array(n), ids = raw.map(t => t.id);
  for (let i = 0; i < n; i++) closed[i] = Date.parse(raw[i].closedAt);
  const order = Array.from({ length: n }, (_, i) => i).sort(cmpTrade(closed, ids));
  const tradeDates = order.map(i => viennaDate(closed[i]));
  const dates = [...new Set([...value.days.map(d => d.date), ...tradeDates])].sort(compareDates);
  const di = new Map(dates.map((d, i) => [d, i]));
  const cells = dates.length * 3;
  const agg = { count: new Int32Array(cells), won: new Int32Array(cells), lost: new Int32Array(cells), net: exact(cells), gross: exact(cells),
    fees: exact(cells), winSum: exact(cells), lossSum: exact(cells), best: new Int32Array(cells).fill(-1), worst: new Int32Array(cells).fill(-1) };
  const trades = { n, desk: new Uint8Array(n), date: new Int32Array(n), closedAt: new Float64Array(n), openedAt: new Float64Array(n),
    net: exact(n), gross: exact(n), fees: exact(n), offsets: new Uint32Array(n + 1), blob: '' };
  const text = [], symbols = new Map();
  let length = 0;
  for (let k = 0; k < n; k++) {
    const t = raw[order[k]], desk = DESK_INDEX[t.desk], date = di.get(tradeDates[k]), cell = date * 3 + desk;
    const net = decimalUnits(t.netEur.amount);
    trades.desk[k] = desk; trades.date[k] = date; trades.closedAt[k] = closed[order[k]]; trades.openedAt[k] = Date.parse(t.openedAt);
    trades.net[k] = net; trades.gross[k] = decimalUnits(t.grossEur.amount); trades.fees[k] = decimalUnits(t.feesEur.amount);
    // Company text may contain FIELD; JSON escapes it before offsets are measured.
    // The trade's own rate (quote EUR per one base unit) is shown as recorded.
    const record = [t.id, t.symbol, JSON.stringify(t.company ?? ''), t.side, t.quantity, t.entryPrice.amount, t.entryPrice.currency, t.exitPrice.amount, t.exitPrice.currency,
      t.fx?.base ?? '', t.fx?.rate ?? ''].join(FIELD);
    text.push(record); trades.offsets[k] = length; length += record.length;
    symbols.set(t.symbol, (symbols.get(t.symbol) ?? 0) | (1 << desk));
    agg.count[cell]++; agg.net[cell] += net; agg.gross[cell] += trades.gross[k]; agg.fees[cell] += trades.fees[k];
    if (net >= SCRATCH) {
      agg.won[cell]++; agg.winSum[cell] += net;
      if (agg.best[cell] < 0 || net > trades.net[agg.best[cell]]) agg.best[cell] = k;
    } else if (net <= -SCRATCH) {
      agg.lost[cell]++; agg.lossSum[cell] += net;
      if (agg.worst[cell] < 0 || net < trades.net[agg.worst[cell]]) agg.worst[cell] = k;
    }
  }
  trades.offsets[n] = length;
  trades.blob = text.join('');
  // The chart places a close at the following Vienna midnight. Resolve it
  // once with the index in the worker, instead of during a period switch.
  // Other dates resolve lazily if a chart needs them.
  const close = { amount: exact(cells), state: new Uint8Array(cells), entry: new Int32Array(cells).fill(-1),
    at: Float64Array.from(dates, closeCoordinate) };
  for (const day of value.days) {
    const i = di.get(day.date);
    for (const [id, d] of Object.entries(day.desks)) {
      const cell = i * 3 + DESK_INDEX[id];
      close.state[cell] = d.equityClose ? 1 : 2;
      close.amount[cell] = d.equityClose ? decimalUnits(d.equityClose.amount) : 0n;
    }
  }
  // Each desk's latest close on or before every date (sessionless days carry it).
  for (let desk = 0; desk < 3; desk++) {
    let last = -1;
    for (let i = 0; i < dates.length; i++) { if (close.state[i * 3 + desk]) last = i; close.entry[i * 3 + desk] = last; }
  }
  // Prefix of the aggregate after-fee result, including open movement. Daily
  // equity changes telescope to E(date) − initial equity; use the carried
  // closes directly so an unknown close can recover at the next known one.
  // Keep pre-tracking closes too: a query after tracking starts may carry
  // one through a gap with no later indexed date, including an unknown.
  // Only All desks has an authoritative percentage base (JOED-55).
  const netPrefix = dates.map((_, i) => {
    let net = 0n;
    for (let desk = 0; desk < 3; desk++) {
      const at = close.entry[i * 3 + desk];
      if (at < 0) continue;
      const cell = at * 3 + desk;
      if (close.state[cell] !== 1) return null;
      net += close.amount[cell] - START_EQUITY;
    }
    return net;
  });
  return {
    meta: { schema: value.schema, seq: value.seq, generatedAt: value.generatedAt, receivedAt: value.receivedAt, reason: value.reason ?? null,
      trackingStart: value.trackingStart, days: value.days.length, trades: n },
    missingDays: new Set(value.missingDays ?? []),
    partialDays: new Set(value.days.filter(d => d.coverage === 'partial').map(d => d.date)),
    partialDetails: new Map(value.days.filter(d => d.coverage === 'partial').map(d => [d.date,
      { partialReasons: d.partialReasons?.slice(), unattributedCount: d.unattributedCount }])),
    dates, agg, close, netPrefix, trades, symbols: [...symbols.keys()], symbolDesks: Uint8Array.from(symbols.values()),
  };
}

// The typed columns move by transfer; the exact money columns are cloned.
export const transferables = ix => [...Object.values(ix.agg), ...Object.values(ix.close), ...Object.values(ix.trades), ix.symbolDesks]
  .filter(a => ArrayBuffer.isView(a)).map(a => a.buffer);

// Symbols the accepted kept-holdings policy protects that the record still
// trades: the record is then not authoritative and no number is derived.
export const keptInRecord = (ix, keep) => ix.symbols.filter(s => keep.includes(s));

// First date >= k (lower) or > k (upper), in numeric calendar order.
function lower(dates, k, after = false) {
  let lo = 0, hi = dates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1, order = compareDates(dates[mid], k);
    if (order < 0 || (after && order === 0)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
const upper = (dates, k) => lower(dates, k, true);

// The date of a desk's latest close on or before a Vienna date (null before
// tracking starts or before its first close).
function closeDate(ix, desk, k) {
  if (compareDates(k, ix.meta.trackingStart) < 0) return null;
  const i = upper(ix.dates, k) - 1;
  const at = i < 0 ? -1 : ix.close.entry[i * 3 + desk];
  return at < 0 ? null : ix.dates[at];
}

// A desk's equity close on a Vienna date: its latest close on or before it;
// € 5.000 before tracking starts or before its first close. Null when the
// record says the close is unknown.
export function closeUnits(ix, desk, k) {
  if (!Number.isInteger(desk) || desk < 0 || desk >= DESK_IDS.length) return null;
  return closeAt(ix, desk, compareDates(k, ix.meta.trackingStart) < 0 ? -1 : upper(ix.dates, k) - 1);
}
function closeAt(ix, desk, i) {
  const at = i < 0 ? -1 : ix.close.entry[i * 3 + desk];
  if (at < 0) return START_EQUITY;
  return ix.close.state[at * 3 + desk] === 1 ? ix.close.amount[at * 3 + desk] : null;
}

// Desk's closed-market view needs real dates. Unlike closeAt, this never
// carries a different day's money or substitutes the opening capital.
// Read newest first, filling only missing closes with that day's last exact
// History observation. Require all selected desks on the same Vienna date.
export function recordedEquity({ ix, cols, nowMs }, desks, through, from = null) {
  const selected = deskIdx(desks);
  if (!selected.length || !Number.isFinite(nowMs)) return null;
  const until = Math.min(nowMs + 1, viennaMidnight(addDays(through, 1)));
  let i = ix ? upper(ix.dates, through) - 1 : -1;
  let j = cols?.n ? rowAt(cols, until) - 1 : -1;
  while (i >= 0 || j >= 0) {
    const date = i >= 0 ? ix.dates[i] : '';
    const observed = j >= 0 ? viennaDate(cols.t[j]) : '';
    const day = date > observed ? date : observed;
    if (from && day < from) break;
    const values = new Map();
    if (date === day) {
      for (const d of selected) {
        const c = i * DESK_IDS.length + d;
        if (ix.close.state[c] === 1) values.set(d, ix.close.amount[c]);
      }
      i--;
    }
    const midnight = viennaMidnight(day);
    let history = false;
    while (j >= 0 && cols.t[j] >= midnight && values.size < selected.length) {
      for (const d of selected) {
        const col = cols.desks[DESK_IDS[d]], units = col.equityUnits[j];
        if (!values.has(d) && Number.isFinite(col.equity[j]) && typeof units === 'bigint') {
          values.set(d, units);
          history = true;
        }
      }
      j--;
    }
    if (values.size === selected.length) return { day, history, units: [...values.values()].reduce((a, b) => a + b) };
  }
  return null;
}

// A stale or duplicate selection cannot stand for a smaller set of desks.
// Resolve once per range, including for trade reports and calendar totals.
function deskIdx(desks) {
  if (!Array.isArray(desks) || !desks.length || desks.length > DESK_IDS.length) return [];
  const ids = DESK_IDS.filter(id => desks.includes(id));
  return ids.length === desks.length ? ids.map(id => DESK_INDEX[id]) : [];
}

// E(d) of the selected desks. Today it is now: the snapshot's current desk
// equity (ctx.todayUnits) and nothing else. Without it, or with only a
// retained one (the page passes null), E(today) is unknown: a close in the
// record never stands in for the money now.
export function equityAt(ix, desks, k, ctx) {
  return selectedEquity(ix, deskIdx(desks), k, ctx);
}
function selectedEquity(ix, sel, k, ctx, row) {
  if (!sel.length) return null;
  const live = k === ctx.today;
  const i = live || compareDates(k, ix.meta.trackingStart) < 0 ? -1 : row ?? upper(ix.dates, k) - 1;
  let sum = 0n;
  for (const desk of sel) {
    const v = live ? ctx.todayUnits?.[desk] : closeAt(ix, desk, i);
    if (typeof v !== 'bigint') return null;
    sum += v;
  }
  return sum;
}

// ---------- Bookkeeping basis ----------
// A change of a desk's bookkeeping basis is not a profit or loss (History
// contract), so no Results number is derived across one. The bases come from
// History (every observation carries its desk's basis) and from the snapshot
// (the basis of the money now); the record carries none, so each of its
// closes is on the basis of that date's last observation. A cut is one desk's
// change between two observations: rows up to `from` are on the old basis,
// rows from `at` on the new one.
function lastObservation(cols, id, before) {
  if (!cols.desks[id]) return -1;
  for (let i = before - 1; i >= 0; i--) {
    if (Number.isFinite(cols.t[i]) && meaningful(cols, id, i)) return i;
  }
  return -1;
}
function cutsIn(cols, ids, r0, r1) {
  const cuts = [];
  for (const id of ids) {
    const b = cols.desks[id]?.basis;
    if (!b) continue;
    let prev = lastObservation(cols, id, r0);
    for (let i = r0; i < r1; i++) {
      if (!Number.isFinite(cols.t[i]) || !meaningful(cols, id, i)) continue;
      if (prev >= 0 && b[i] !== b[prev]) cuts.push({ desk: id, from: cols.t[prev], at: cols.t[i] });
      prev = i;
    }
  }
  return cuts;
}
function cutOf(cuts) {
  const desks = new Set();
  let at = Infinity;
  for (const cut of cuts) {
    desks.add(cut.desk);
    if (cut.at < at) at = cut.at;
  }
  return { desks: DESK_IDS.filter(id => desks.has(id)), at };
}

// Every cut in History (once per accepted History), plus one at now for each
// desk whose current snapshot (`current[id]`, given only while its money now
// is known) is on another basis than its last observation.
const historyCuts = new WeakMap();
export function basisCuts(cols, current = {}, nowMs = null) {
  if (!cols?.n) return [];
  let h = historyCuts.get(cols);
  if (!h) {
    h = { cuts: cutsIn(cols, DESK_IDS, 0, cols.n), last: {} };
    for (const id of DESK_IDS) h.last[id] = lastObservation(cols, id, cols.n);
    historyCuts.set(cols, h);
  }
  const cuts = h.cuts.map(c => ({ ...c }));
  for (const id of DESK_IDS) {
    const now = current?.[id];
    if (!now || !Number.isFinite(nowMs)) continue;
    // History may extend past the board clock. Compare the snapshot only
    // with an observation already visible at that instant.
    let i = h.last[id];
    if (i >= 0 && cols.t[i] > nowMs) i = lastObservation(cols, id, rowAt(cols, Math.floor(nowMs) + 1));
    if (i < 0 || nowMs <= cols.t[i]) continue;
    if (cols.basisKeys[cols.desks[id].basis[i]] !== basisKey(now)) cuts.push({ desk: id, from: cols.t[i], at: nowMs, now: true });
  }
  return cuts.sort((a, b) => a.at - b.at || DESK_INDEX[a.desk] - DESK_INDEX[b.desk]);
}

// Observed intraday equity of the selected desks on one Vienna date, from the
// History columns' exact equity (observed rows only; estimates never enter
// Results). Every observation's basis is checked: across a change of basis
// (from the last observation before the date on) there are no points, only the cut.
export function intraday(cols, k, desks, nowMs = null) {
  if (!cols?.n || !cols.desks || cols.t?.length !== cols.n || !deskIdx(desks).length ||
      !validDate(k) || (nowMs !== null && !Number.isFinite(nowMs))) return { pts: [], cut: null };
  const until = Number.isFinite(nowMs) ? Math.floor(nowMs) + 1 : Infinity;
  const r0 = rowAt(cols, viennaMidnight(k)), r1 = rowAt(cols, Math.min(until, viennaMidnight(addDays(k, 1))));
  if (r0 >= r1) return { pts: [], cut: null };
  const cuts = cutsIn(cols, desks, r0, r1);
  if (cuts.length) return { pts: [], cut: cutOf(cuts) };
  const pts = [];
  for (let i = r0; i < r1; i++) {
    if (!Number.isFinite(cols.t[i])) continue;
    let sum = 0n, ok = true;
    for (const id of desks) {
      const desk = cols.desks[id], v = desk?.equityUnits?.[i];
      if (typeof v !== 'bigint' || !Number.isFinite(desk.equity?.[i])) { ok = false; break; }
      sum += v;
    }
    if (ok) pts.push({ t: cols.t[i], units: sum });
  }
  return { pts, cut: null };
}

// Everything one period's money needs beyond the record: today's money now,
// the board's time, History's intraday points (the Day period only, by its
// kind) and the change of bookkeeping basis its money would cross, if any:
// for each desk, after the close E(S−1) stands on and up to the close E(end)
// stands on, or now. The page and the browser gate both build it here.
export function moneyContext(ix, inputs, per, desks) {
  const nowMs = Number.isFinite(inputs.nowMs) ? inputs.nowMs : null;
  const ctx = { today: inputs.today, todayUnits: inputs.todayUnits, nowMs, intraday: null, cut: null };
  const end = compareDates(per.end, ctx.today) > 0 ? ctx.today : per.end;
  if (compareDates(per.start, end) > 0 || !deskIdx(desks).length) return ctx;
  const hits = [], live = end === ctx.today;
  for (const desk of desks) {
    const d0 = closeDate(ix, DESK_INDEX[desk], addDays(per.start, -1));
    const from = viennaMidnight(d0 ? addDays(d0, 1) : per.start);
    const d1 = live ? null : closeDate(ix, DESK_INDEX[desk], end);
    if (!live && !d1) continue;
    const through = live ? nowMs ?? Infinity : viennaMidnight(addDays(d1, 1)) - 1;
    // Only the earliest change per desk can affect this period.
    let first = null;
    for (const c of inputs.cuts ?? []) {
      if (c.desk === desk && Number.isFinite(c.at) && c.at >= from && c.at <= through && (!first || c.at < first.at)) first = c;
    }
    if (first) hits.push(first);
  }
  if (hits.length) ctx.cut = cutOf(hits);
  else if (per.p === 'day') ({ pts: ctx.intraday, cut: ctx.cut } = intraday(inputs.cols, per.start, desks, live ? nowMs : null));
  return ctx;
}

const cents = units => Number(divRound(units, CENT)) / 100;
const meanCents = (units, count) => divRound(units, BigInt(count) * CENT);
const centsOf = (units, count) => Number(meanCents(units, count)) / 100;
const hundredths = (num, den) => Number(divRound(num * 100n, den)) / 100;

// Aggregate money at the period start, exactly as the prior after-fee rollup.
// The index owns the immutable prefix; one binary search replaces a full
// rollup on every switch. Live money and basis cuts are checked on every call.
export function periodBase(ix, inputs, per, desks) {
  if (!ix || deskIdx(desks).length !== DESK_IDS.length) return null;
  if (per.p === 'all' || compareDates(per.start, ix.meta.trackingStart) <= 0) return STARTING_MONEY;
  const before = { p: 'all', start: ix.meta.trackingStart, end: addDays(per.start, -1) };
  const ctx = moneyContext(ix, inputs, before, desks);
  if (ctx.cut) return null;
  const startE = equityAt(ix, desks, addDays(before.start, -1), ctx);
  if (startE === null) return null;
  const end = compareDates(before.end, ctx.today) > 0 ? ctx.today : before.end;
  let endE = startE;
  if (compareDates(before.start, end) <= 0) {
    if (end === ctx.today) endE = equityAt(ix, desks, end, ctx);
    else {
      const i = upper(ix.dates, end) - 1, net = i < 0 ? 0n : ix.netPrefix[i];
      endE = net === null ? null : STARTING_MONEY + net;
    }
  }
  if (endE === null) return null;
  const base = STARTING_MONEY + endE - startE;
  return base > 0n ? base : null;
}

// The percentage and the base it divides by, from one prefix search.
export function periodQuote(ix, inputs, per, desks, result) {
  if (!result || result.cut || result.empty || !Number.isFinite(result.net) || typeof result.units?.net !== 'bigint') return { percent: null, base: null };
  const base = periodBase(ix, inputs, per, desks);
  const percent = percentOf(result.units.net, base);
  return { percent, base: percent === null ? null : base };
}

export function periodPercent(ix, inputs, per, desks, result) {
  return periodQuote(ix, inputs, per, desks, result).percent;
}

// Desk and Results share the same denominators and single rounding step.
// Flat closes count in the average, but have no bearing on the win rate.
export const meanTrade = (units, count) => typeof units === 'bigint' && Number.isSafeInteger(count) && count > 0
  ? meanCents(units, count) * CENT : null;
export function winRate(won, lost) {
  if (!Number.isSafeInteger(won) || !Number.isSafeInteger(lost) || won < 0 || lost < 0 || !(won || lost)) return null;
  return Number(divRound(BigInt(won) * 100n, BigInt(won) + BigInt(lost)));
}

// Every §4.2 number for one period and desk set. Display values are rounded
// once from exact sums; the exact sums ride along as units. Day uses the
// observed intraday points; every other period (also a Week on its Monday,
// a Month on its first) uses session closes.
export function rollup(ix, per, desks, ctx) {
  const end = compareDates(per.end, ctx.today) > 0 ? ctx.today : per.end, day = per.p === 'day', cut = ctx.cut ?? null;
  const sel = deskIdx(desks);
  const i0 = upper(ix.dates, addDays(per.start, -1)), i1 = upper(ix.dates, end);
  let trades = 0, won = 0, lost = 0, realised = 0n, gross = 0n, fees = 0n, winSum = 0n, lossSum = 0n, best = -1, worst = -1, days = 0;
  let bestDay = null, worstDay = null;
  const tn = ix.trades.net;
  for (let i = i0; i < i1; i++) {
    let dayCount = 0, dayNet = 0n;
    for (const desk of sel) {
      const c = i * 3 + desk, count = ix.agg.count[c];
      if (!count) continue;
      dayCount += count; dayNet += ix.agg.net[c];
      trades += count; won += ix.agg.won[c]; lost += ix.agg.lost[c];
      realised += ix.agg.net[c]; gross += ix.agg.gross[c]; fees += ix.agg.fees[c]; winSum += ix.agg.winSum[c]; lossSum += ix.agg.lossSum[c];
      const b = ix.agg.best[c], w = ix.agg.worst[c];
      if (b >= 0 && (best < 0 || tn[b] > tn[best] || (tn[b] === tn[best] && b < best))) best = b;
      if (w >= 0 && (worst < 0 || tn[w] < tn[worst] || (tn[w] === tn[worst] && w < worst))) worst = w;
    }
    if (!dayCount) continue;
    days++;
    const result = { date: ix.dates[i], units: dayNet, net: cents(dayNet) };
    // Ties: the best day is the first, the worst the last, so equal days name two dates.
    if (!bestDay || dayNet > bestDay.units) bestDay = result;
    if (!worstDay || dayNet <= worstDay.units) worstDay = result;
  }
  // The money: E(S−1) and E(end). Across a change of bookkeeping basis no
  // result is derived (cut); a value that is not known stays unknown.
  const startE = cut ? null : selectedEquity(ix, sel, addDays(per.start, -1), ctx, i0 - 1);
  const endE = cut ? null : compareDates(per.start, end) > 0 ? startE : selectedEquity(ix, sel, end, ctx, i1 - 1);
  const net = startE !== null && endE !== null ? endE - startE : null;
  // Drawdown path: E(S−1), each session's close (Day: every observed intraday
  // point), then E(end). One unknown value on it leaves the drawdown unknown.
  let drawn = net !== null && compareDates(per.start, end) <= 0;
  let peak = startE, dd = 0n, ddPeak = null;
  function observe(v) {
    if (typeof v !== 'bigint') { drawn = false; return; }
    if (v > peak) peak = v;
    if (v - peak < dd) { dd = v - peak; ddPeak = peak; }
  }
  if (drawn && day) for (const p of ctx.intraday ?? []) observe(p.units);
  else for (let i = i0; drawn && i < i1; i++) {
    if (ix.dates[i] === ctx.today || !sel.some(desk => ix.close.state[i * 3 + desk])) continue;
    observe(selectedEquity(ix, sel, ix.dates[i], ctx, i));
  }
  if (drawn) observe(endE);
  const dipPercent = dd === 0n ? 0n : percentOf(dd, ddPeak);
  const decided = won + lost;
  const empty = trades === 0 && net !== null && (net < SCRATCH && net > -SCRATCH);
  return {
    start: per.start, end, empty, days, trades, won, lost, flat: trades - won - lost, cut,
    units: { net, realised, gross, fees, winSum, lossSum, startE, endE, dd: drawn ? dd : null, unreal: net === null ? null : net - realised,
      expectancy: meanTrade(realised, trades), avgWin: meanTrade(winSum, won), avgLoss: meanTrade(lossSum, lost) },
    net: net === null ? null : cents(net), realised: cents(realised), unreal: net === null ? null : cents(net - realised),
    gross: cents(gross), fees: cents(fees),
    winRate: winRate(won, lost), small: decided > 0 && decided < SMALL_SAMPLE,
    expectancy: trades ? centsOf(realised, trades) : null,
    pf: lost ? hundredths(winSum, -lossSum) : null, wonEur: cents(winSum), lostEur: cents(-lossSum),
    avgWin: won ? centsOf(winSum, won) : null, avgLoss: lost ? centsOf(lossSum, lost) : null,
    sizeRatio: won && lost ? hundredths(winSum * BigInt(lost), -lossSum * BigInt(won)) : null,
    best: best >= 0 ? trade(ix, best) : null, worst: worst >= 0 ? trade(ix, worst) : null,
    dd: drawn ? cents(dd) : null, ddPct: drawn && dipPercent !== null ? Number(dipPercent) / 100 : null,
    bestDay, worstDay,
  };
}

const tradeFields = (t, k, limit) => t.blob.slice(t.offsets[k], t.offsets[k + 1]).split(FIELD, limit);

// One trade for display, from the index.
export function trade(ix, k) {
  const t = ix?.trades;
  if (!Number.isInteger(k) || k < 0 || !(k < t?.n)) return null;
  const [id, symbol, company, side, quantity, entry, entryCur, exit, exitCur, fxBase, fxRate] = tradeFields(t, k);
  return { k, id, desk: DESK_IDS[t.desk[k]], symbol, company: JSON.parse(company) || null, side, quantity,
    entry: { amount: entry, currency: entryCur }, exit: { amount: exit, currency: exitCur }, fx: fxRate ? { base: fxBase, rate: fxRate } : null,
    date: ix.dates[t.date[k]], closedAt: t.closedAt[k], openedAt: t.openedAt[k],
    net: cents(t.net[k]), gross: cents(t.gross[k]), fees: cents(t.fees[k]), units: { net: t.net[k], gross: t.gross[k], fees: t.fees[k] } };
}

// The first trade on or after an indexed Vienna date.
function firstTrade(ix, i) {
  let lo = 0, hi = ix.trades.n;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (ix.trades.date[mid] < i) lo = mid + 1; else hi = mid; }
  return lo;
}

// A day's closed trades of the selected desks, oldest first.
export function tradesOn(ix, k, desks) {
  const i = upper(ix.dates, k) - 1;
  if (i < 0 || ix.dates[i] !== k) return [];
  const sel = new Set(deskIdx(desks)), out = [];
  for (let k2 = firstTrade(ix, i); k2 < ix.trades.n && ix.trades.date[k2] === i; k2++) if (sel.has(ix.trades.desk[k2])) out.push(trade(ix, k2));
  return out;
}

// Like Desk's recent trades, stop at the earlier of generation and receipt,
// even if a later close shares that Vienna day.
export function reportCutoff(ix) {
  const { generatedAt, receivedAt } = ix?.meta ?? {};
  if (!validInstant(generatedAt) || !validInstant(receivedAt)) return NaN;
  return Date.parse(generatedAt < receivedAt ? generatedAt : receivedAt);
}

// The closed-trade reports share their coverage and the exact same
// chronological slice (Vienna close date, then report cutoff and desk).
function visitCloses(ix, per, desks, today, visit) {
  const t = ix.trades, sel = new Set(deskIdx(desks));
  const start = compareDates(per.start, ix.meta.trackingStart) < 0 ? ix.meta.trackingStart : per.start;
  const end = compareDates(per.end, today) > 0 ? today : per.end;
  const cutoff = reportCutoff(ix);
  const from = firstTrade(ix, lower(ix.dates, start)), until = upper(ix.dates, end);
  for (let k = from; k < t.n && t.date[k] < until && t.closedAt[k] <= cutoff; k++) {
    if (sel.has(t.desk[k])) visit(k);
  }
  // An open day normally starts partial. An explicit gap can hide trades
  // even when a particular desk has no recorded closes at all.
  // Only the last possible day (today) can be partial without a warning.
  const firstInRange = set => {
    const days = orderedDays(set), k = days[lower(days, start)];
    return k && compareDates(k, end) <= 0 ? k : null;
  };
  const partial = firstInRange(ix.partialDays);
  return { start, incomplete: Boolean(firstInRange(ix.missingDays) ||
    (partial && (partial !== today || ix.partialDetails.get(partial)?.partialReasons?.length))) };
}

// Classify the combined net of each active Vienna day before rounding.
// In close order, ties match rollup: first best day, last worst day.
function dailyCadence(days) {
  if (days.size < 2) return null;
  let best = null, worst = null, up = 0, down = 0, net = 0n;
  for (const day of days.values()) {
    net += day.net;
    if (day.net >= SCRATCH) up++;
    else if (day.net <= -SCRATCH) down++;
    if (!best || day.net > best.net) best = day;
    if (!worst || day.net <= worst.net) worst = day;
  }
  return { days: days.size, up, down, flat: days.size - up - down, best, worst, average: meanTrade(net, days.size) };
}

const tradeTotals = () => ({ count: 0, won: 0, lost: 0, flat: 0, net: 0n });
function addClose(row, net, outcome) {
  row.count++; row.net += net; row[outcome]++;
}

// Count outcomes in close order (trade ID breaks ties). Flats count toward
// the two-close minimum but neither break nor extend the current run.
function visitProfileCloses(ix, per, desks, today, visit) {
  const t = ix.trades, rows = DESK_IDS.map(desk => ({ desk, ...tradeTotals() }));
  let count = 0, won = 0, lost = 0, winSum = 0n, lossSum = 0n;
  let winRun = 0, lossRun = 0, winStreak = 0, lossStreak = 0;
  const coverage = visitCloses(ix, per, desks, today, k => {
    const net = t.net[k], outcome = net >= SCRATCH ? 'won' : net <= -SCRATCH ? 'lost' : 'flat';
    count++;
    if (outcome === 'won') {
      won++; winSum += net;
      lossRun = 0;
      winStreak = Math.max(winStreak, ++winRun);
    } else if (outcome === 'lost') {
      lost++; lossSum += net;
      winRun = 0;
      lossStreak = Math.max(lossStreak, ++lossRun);
    }
    addClose(rows[t.desk[k]], net, outcome);
    visit?.(k, outcome);
  });
  const decided = won + lost, active = rows.filter(row => row.count);
  active.sort((a, b) => a.net === b.net ? b.count - a.count || a.desk.localeCompare(b.desk, 'en') : a.net > b.net ? -1 : 1);
  return { ...coverage, count, small: decided > 0 && decided < SMALL_SAMPLE, winStreak, lossStreak,
    outcomes: count < 2 ? null : { winRun, lossRun,
      avgWinCents: won ? meanCents(winSum, won) : null, avgLossCents: lost ? meanCents(lossSum, lost) : null },
    // As in rollup, divide total gains by absolute losses after fees.
    factor: winSum && lossSum ? divRound(winSum * 100n, -lossSum) * CENT : null,
    byDesk: active.length < 2 ? null : active };
}

export function deskBreakdown(ix, per, desks, today) {
  return visitProfileCloses(ix, per, desks, today).byDesk;
}

export function tradeOutcomeProfile(ix, per, desks, today) {
  return visitProfileCloses(ix, per, desks, today).outcomes;
}

export function tradeProfile(ix, per, desks, today) {
  const t = ix.trades, holds = [], days = new Map();
  const long = tradeTotals(), short = tradeTotals(), unknown = tradeTotals();
  const grossWins = { count: 0, won: 0, flat: 0, lost: 0 };
  let high = -1, low = -1, last = -1;
  const summary = visitProfileCloses(ix, per, desks, today, (k, outcome) => {
    if (t.gross[k] >= SCRATCH) {
      grossWins.count++;
      grossWins[outcome]++;
    }
    const elapsed = t.closedAt[k] - t.openedAt[k];
    if (Number.isFinite(elapsed) && elapsed >= 0) holds.push(elapsed);

    // Include flat trades in their day's net and count.
    const net = t.net[k], date = ix.dates[t.date[k]];
    if (!days.has(date)) days.set(date, { date, count: 0, net: 0n });
    const day = days.get(date);
    day.count++; day.net += net;

    // Read through the recorded side only. An unknown side still counts
    // toward the overall profile, but belongs to neither side's total.
    const [, , , side] = tradeFields(t, k, 4);
    addClose(side === 'long' ? long : side === 'short' ? short : unknown, net, outcome);

    // Rank every close by exact net, including flats. Keep the first close
    // on ties, using the last for worst only when every net is identical.
    if (high < 0 || net > t.net[high]) high = k;
    if (low < 0 || net < t.net[low]) low = k;
    last = k;
  });
  holds.sort((a, b) => a - b);
  const mid = Math.floor(holds.length / 2);
  const medianHoldMs = !holds.length ? null : holds.length % 2 ? holds[mid] : (holds[mid - 1] + holds[mid]) / 2;
  const highest = high < 0 ? null : trade(ix, high);
  const lowest = low === high ? highest : trade(ix, low);
  return { ...summary, medianHoldMs, cadence: dailyCadence(days),
    grossWins: summary.count ? grossWins : null,
    sides: summary.count === unknown.count ? null : { long, short, unknown: unknown.count },
    tradeExtremes: summary.count < 2 ? null : { best: highest, worst: high === low ? trade(ix, last) : lowest },
    // Largest win and largest loss still require a decided trade of that sign.
    best: highest && highest.units.net >= SCRATCH ? highest : null,
    worst: lowest && lowest.units.net <= -SCRATCH ? lowest : null };
}

const symbolAmounts = () => ({ count: 0, gross: 0n, fees: 0n, net: 0n });
const bySymbol = (a, b) => a.symbol.localeCompare(b.symbol, 'en');
function symbolTotals(ix, per, desks, today) {
  const t = ix.trades, symbols = new Map();
  const coverage = visitCloses(ix, per, desks, today, k => {
    // Read only the symbol, without decoding prices, company or FX.
    const offset = t.blob.indexOf(FIELD, t.offsets[k]) + 1;
    const symbol = t.blob.slice(offset, t.blob.indexOf(FIELD, offset));
    if (!symbols.has(symbol)) symbols.set(symbol, { symbol, ...symbolAmounts() });
    const row = symbols.get(symbol);
    row.count++; row.gross += t.gross[k]; row.fees += t.fees[k]; row.net += t.net[k];
  });
  return { rows: [...symbols.values()], ...coverage };
}

// Combine every close first, including flats. Rank exact after-fee totals,
// breaking ties by symbol just as in the fees table.
export function symbolMovers(ix, per, desks, today) {
  const { rows, ...coverage } = symbolTotals(ix, per, desks, today);
  let best = null, worst = null;
  for (const row of rows) {
    if (row.net >= SCRATCH && (!best || row.net > best.net || (row.net === best.net && bySymbol(row, best) < 0))) best = row;
    if (row.net <= -SCRATCH && (!worst || row.net < worst.net || (row.net === worst.net && bySymbol(row, worst) < 0))) worst = row;
  }
  return { ...coverage, symbols: rows.length, best, worst, flat: rows.length === 1 && !best && !worst ? rows[0] : null };
}

export function feesBySymbol(ix, per, desks, today) {
  const { rows, ...coverage } = symbolTotals(ix, per, desks, today);
  const total = symbolAmounts();
  for (const row of rows) {
    total.count += row.count; total.gross += row.gross; total.fees += row.fees; total.net += row.net;
  }
  rows.sort((a, b) => a.fees === b.fees ? bySymbol(a, b) : a.fees > b.fees ? -1 : 1);
  return { rows, total, ...coverage };
}

// One Vienna date's closed-trade result for the selected desks.
export function dayResult(ix, k, desks) {
  const i = upper(ix.dates, k) - 1;
  if (i < 0 || ix.dates[i] !== k) return { count: 0, units: 0n, net: 0 };
  let count = 0, units = 0n;
  for (const desk of deskIdx(desks)) { count += ix.agg.count[i * 3 + desk]; units += ix.agg.net[i * 3 + desk]; }
  return { count, units, net: cents(units) };
}

// The largest single-day result (either sign) over every tracked day for the
// selected desks: the calendar's tint scale.
export function maxAbsDay(ix, desks) {
  const sel = deskIdx(desks);
  let max = 0n;
  for (let i = 0; i < ix.dates.length; i++) {
    let v = 0n;
    for (const desk of sel) v += ix.agg.net[i * 3 + desk];
    if (v < 0n) v = -v;
    if (v > max) max = v;
  }
  return max;
}
// The tint step 1–4 of a day: |net| over the largest day, in quarters.
export function tintStep(units, max) {
  if (max <= 0n) return 1;
  const abs = units < 0n ? -units : units, step = (4n * abs + max - 1n) / max;
  return Number(step < 1n ? 1n : step > 4n ? 4n : step);
}
export const unitsCents = cents;

// The hero chart: the period's result so far from € 0 (v for drawing, u in
// exact units for the text), on a real time axis. Day draws the intraday
// observations and ends at now or a known close. Other periods put each
// session close at the end of its Vienna date and today's money at now.
// Missing dates keep their width, a session without a close breaks the
// line, and before tracking the line is zero by definition.
// Across a change of bookkeeping basis nothing is drawn (cut).
export function curve(ix, per, desks, ctx) {
  const end = compareDates(per.end, ctx.today) > 0 ? ctx.today : per.end, day = per.p === 'day';
  if (ctx.cut) return { pts: [], startE: null, day, cut: ctx.cut };
  const startE = equityAt(ix, desks, addDays(per.start, -1), ctx);
  if (startE === null || compareDates(per.start, end) > 0) return { pts: [], startE, day };
  if (day) {
    const pts = dayWindow((ctx.intraday ?? []).map(p => ({ x: p.t, v: cents(p.units - startE), u: p.units - startE, at: p.t })), per.start);
    const endE = equityAt(ix, desks, end, ctx);
    if (end === ctx.today && endE !== null && Number.isFinite(ctx.nowMs) && (!pts.length || ctx.nowMs > pts[pts.length - 1].x)) pts.push({ x: ctx.nowMs, v: cents(endE - startE), u: endE - startE, at: ctx.nowMs, now: true });
    if (pts.length < 2 && endE !== null) {
      return { pts: [{ x: 0, v: 0, u: 0n, edge: 'start' }, { x: 1, v: cents(endE - startE), u: endE - startE, edge: end === ctx.today ? 'now' : 'close' }], startE, day: true, edges: true, domain: [0, 1] };
    }
    // History can stop before the day's final valuation. Mark a differing
    // close at the Vienna day boundary only with same-day money for every desk.
    if (end !== ctx.today && endE !== null && pts.at(-1).u !== endE - startE &&
        deskIdx(desks).every(desk => closeDate(ix, desk, end) === end)) {
      pts.push({ x: viennaMidnight(addDays(end, 1)), v: cents(endE - startE), u: endE - startE, edge: 'close' });
    }
    return { pts, startE, day: true, domain: pts.length ? [pts[0].x, pts[pts.length - 1].x] : [0, 1] };
  }
  const live = end === ctx.today, ts = ix.meta.trackingStart, sel = deskIdx(desks);
  const x0 = viennaMidnight(per.start);
  const x1 = live && Number.isFinite(ctx.nowMs) ? Math.max(ctx.nowMs, x0 + 1) : viennaMidnight(addDays(end, 1));
  const tracking = compareDates(per.start, ts) <= 0 && compareDates(ts, end) <= 0 ? viennaMidnight(ts) : null;
  const pts = [{ x: x0, v: 0, u: 0n, edge: 'start', k: per.start }];
  let prev = addDays(per.start, -1);
  if (compareDates(per.start, ts) < 0 && compareDates(ts, end) <= 0) { pts.push({ x: tracking, v: 0, u: 0n, edge: 'tracking', k: ts }); prev = addDays(ts, -1); }
  // A regular session after tracking starts, strictly between two dates.
  const missing = (a, b) => { for (let k = addDays(a, 1); compareDates(k, b) < 0; k = addDays(k, 1)) if (compareDates(k, ts) >= 0 && !isWeekend(k) && !marketHoliday(k)) return true; return false; };
  const point = (k, x, e, extra) => {
    if (missing(prev, k)) pts.push({ x: (pts[pts.length - 1].x + x) / 2, v: null, gap: true });
    pts.push({ x, v: e === null ? null : cents(e - startE), u: e === null ? null : e - startE, k, ...extra });
    prev = k;
  };
  const i0 = upper(ix.dates, addDays(per.start, -1)), i1 = upper(ix.dates, end);
  for (let i = i0; i < i1; i++) {
    const k = ix.dates[i];
    if (k === ctx.today || !sel.some(desk => ix.close.state[i * 3 + desk])) continue;
    point(k, Number.isNaN(ix.close.at[i]) ? viennaMidnight(addDays(k, 1)) : ix.close.at[i], selectedEquity(ix, sel, k, ctx, i));
  }
  if (live) point(end, x1, equityAt(ix, desks, end, ctx), { now: true });
  return { pts, startE, day: false, domain: [x0, x1], tracking };
}

// A day's chart shows its regular New York session (in Vienna time), widened
// to any change outside it; the flat night before it is not drawn.
function dayWindow(pts, k) {
  if (!isModernResultsDate(k)) return pts;
  const s = sessionBounds(zonedInstant(k, '12:00:00', NY));
  if (!s.openAt || pts.length < 2) return pts;
  let lo = Date.parse(s.openAt), hi = Date.parse(s.closeAt);
  const open = lo, close = hi;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].u === pts[i - 1].u) continue;
    if (pts[i].x < open) lo = Math.min(lo, pts[i - 1].x);
    if (pts[i].x > close) hi = Math.max(hi, pts[i].x);
  }
  const kept = pts.filter(p => p.x >= lo && p.x <= hi);
  const before = pts.filter(p => p.x < lo).at(-1);
  if (before && (!kept.length || kept[0].x > lo)) kept.unshift({ ...before, x: lo, at: lo });
  return kept.length >= 2 ? kept : pts;
}

// The FX arithmetic behind a trade's result, exactly: quantity × (exit − entry)
// for a long (entry − exit for a short), at the close rate, in euro units.
export function grossFromFx(t) {
  const q = decimalUnits(t.quantity), move = decimalUnits(t.exitPrice.amount) - decimalUnits(t.entryPrice.amount);
  const native = divRound(q * (t.side === 'short' ? -move : move), UNIT);
  return divRound(native * decimalUnits(t.fx.rate), UNIT);
}
