// History: each desk's change since the start of the shown window (or its
// money as observed), dashed where a desk's numbers are estimated and
// hatched where no numbers arrived, an overview strip of all kept history
// with the shown window, its Controls, J's bookkeeping with its captured
// results, and the desk changes this browser saw.
import { $, $$, icon, term, st, pl, deskPicker, swatch, ageSpan, patch, statePhrase, stateCaption, isPhone } from './ui.js';
import { esc, amountOf, eur, age, dayDDM, dayDM, localDay, viennaTimeHM, timeHMS, money, digits, isZero, tone, MINUS, NB } from './format.js';
import { decimalUnits, UNIT } from './contracts/decimal.mjs';
import { cellReason } from './health.js';
import { exactCell, percentOf } from './performance.js';
import { drawChart, eurAxis, changeAxis, axis, finiteExtent, overviewTargets, createWheelLatch, wheelPixels, wheelZoomFactor, createAxisMode, chartZoomKey, chartHintHtml, chartHintSeen, dismissChartHint, DRAWN_SLACK } from './chart.js';
import { boardDesks } from './board-state.js';
import { validDate, validInstant } from './contracts/schema-validator.mjs';
import { DESK_IDS, FIELDS, ASSUMED_BASELINE, OBSERVATION_INTERVAL_MS, continuitySeries, coverageUnknownAt, sharedWindowCompare, windowDrawdown, observedMoveSummary, visibleDaySummary, windowDeskBreakdown, basisNotice, toColumns, rowAt, rangeSpanMs,
  keptRange, placeWindow, panWindow, zoomWindow, resizeWindow, atLiveEdge, endsAtNewest, followWindow, presetSpan, windowPreset, resolveView,
  missingBands, easeOut, lerpWindow, toStrip, fromStrip, parseHistoryRoute, historyRouteQuery, changeExtremes } from './history-model.js';
import { boardSession } from './transport.js';
import { viennaDay, zonedInstant, VIENNA, NY } from './time.mjs';

const LABEL = { j: 'J', joe: 'Joe', joel: 'Joel' };
const EMPTY = toColumns([]);
const DESK_COLUMNS = [...FIELDS, 'identified', 'basis', 'equityUnits'];
function columnsOf(cell) {
  const cols = cell?.value?.columns;
  if (!cols?.desks || !Number.isInteger(cols.n) || cols.n < 1 || cols.t?.length !== cols.n ||
    !Number.isFinite(cols.t[0]) || !Number.isFinite(cols.t[cols.n - 1])) return EMPTY;
  // An incomplete desk cannot establish its bookkeeping basis. Keep the
  // other desks usable in the chart and the exact window summaries alike.
  const incomplete = DESK_IDS.filter(id => cols.desks[id] && DESK_COLUMNS.some(k => cols.desks[id][k]?.length !== cols.n));
  if (!incomplete.length) return cols;
  const desks = { ...cols.desks };
  for (const id of incomplete) delete desks[id];
  return { ...cols, desks };
}
// The chosen desks, the last chosen preset, a manual window (null while a
// preset shows), whether the window follows the newest time and what the
// lines measure ('change' since the window's start, or 'money'). full and
// shown are the kept range and the window drawn last, for the input below.
export const HS = { desks: DESK_IDS.slice(), preset: '1w', view: null, follow: true, measure: 'change', full: null, shown: null };
const RANGE_WORD = { '1d': 'last day', '1w': 'last week', '1m': 'last month', ytd: 'this year', all: 'all kept history' };
const DAY = 864e5, HOUR = 3600e3;
function chartScope(cols, bounds, endAt, preset) {
  const all = cols?.n && cols.t[0] < endAt && bounds[0] === cols.t[0] && bounds[1] === endAt &&
    rangeSpanMs(preset, endAt) > endAt - cols.t[0];
  const change = HS.measure === 'change';
  const measure = all ? `${change ? 'Change' : 'Balances'} over all ${spanText(endAt - cols.t[0])}`
    : change ? 'Change from the start of the range' : 'Recorded balances';
  return `${measure} · Paper desks in EUR · Excludes kept holdings`;
}

// The vertical axis, one choice per measure (their euros differ), each
// remembered in this browser (chart.js: createAxisMode).
const AXES = { change: createAxisMode('history.change'), money: createAxisMode('history.money') };
export const historyAxis = (measure = HS.measure) => AXES[measure] ?? AXES.change;

// The address of what History shows (history-model.js: the route format).
export const historyQuery = () => historyRouteQuery(HS);
// A route's parameters (URLSearchParams or a query string), before History
// renders; a missing or unreadable one keeps the current choice. A preset
// shows from the newest time, as its button does.
export function readHistoryRoute(params) {
  const route = parseHistoryRoute(params);
  if (route.preset || route.desks || route.measure) cancelInteractions();
  if (route.preset) { HS.preset = route.preset; HS.view = null; HS.follow = true; }
  if (route.desks) HS.desks = route.desks;
  if (route.measure) HS.measure = route.measure;
  return route;
}

export function chooseHistoryDesk(id, toggle = false) {
  if (id !== 'all' && !DESK_IDS.includes(id)) return;
  cancelInteractions();
  if (id === 'all') HS.desks = DESK_IDS.slice();
  else if (!toggle) HS.desks = [id];
  else HS.desks = DESK_IDS.filter(d => d === id ? !HS.desks.includes(d) : HS.desks.includes(d));
}

// History's own state, with its age and reason. It sits inside the chart's
// fixed box and the plot starts below it, so a change of state moves nothing.
function statusLine(cell) {
  const p = statePhrase(cell, 'hist', 'last good history');
  if (p.state === 'fresh') return '';
  const why = cell?.reason ? esc(cellReason(cell.reason)) : null;
  const ago = () => ageSpan('hist', cell.ageSeconds == null ? 'an unknown time' : `${age(cell.ageSeconds)} ago`);
  const text = p.state === 'not reported' ? `History has not arrived yet${why && cell.reason !== 'feed_not_received' ? `: ${why}` : ''}.`
    : cell.value == null ? `History refresh failed: ${why ?? 'not available'}. Nothing to show yet.`
      : cell.retained ? `${p.state === 'broken' ? 'History refresh failed' : 'History update not used'}: ${why ?? 'not available'}. Showing the last good history from ${ago()}.`
        : p.state === 'stale' ? `History as of ${ago()}${why ? ` · ${why}` : ''}.` : `History: ${why ?? 'not available'} · as of ${ago()}.`;
  const retry = p.state === 'broken' || p.state === 'not reported' ? '<button type="button" class="btn quiet" id="histRetry">Retry</button>' : '';
  return `<div class="hist-state" data-state="${p.state}">${st(p.tone, text)}${retry}</div>`;
}

// The window the comparison uses: the one the chart settles on (a glide
// between two windows draws the frames in between, never compares them).
export function historyWindow(cols, endAt) {
  return resolveView(keptRange(cols, endAt), HS);
}
const thinnedOf = cell => { const at = Date.parse(cell?.value?.compactedThrough ?? ''); return Number.isFinite(at) ? at : null; };

// The comparison follows the measure: in Change, each desk's change in
// euros over the stretch it compares ("Change from … to …: J −€ 1,20 · …");
// in Money, its money at both ends ("J € 4.976,58", an arrow, "€ 5.000,00"), exact
// from the stored decimals. { text, html }: the words, and the markup with
// an arrow icon between the two ends (the words say "to").
const plainLine = text => ({ text, html: esc(text) });
const EQUAL_COLUMNS = 'minmax(0,1fr)';
function compareLine(cols, bounds, endAt, measure = HS.measure) {
  if (!HS.desks.length) return plainLine('No desks selected. Choose All desks to compare.');
  if (HS.desks.length === 1) return plainLine(`Showing ${LABEL[HS.desks[0]]} only. Choose All desks to compare.`);
  const result = sharedWindowCompare(cols, HS.desks, bounds, endAt);
  if (!result.ok) {
    return plainLine(result.reason === 'incomplete-coverage' ? 'The desks need two readings at matching times.'
      : result.reason === 'gap' ? 'Comparison needs two readings in a row after the gap.'
        : result.reason === 'incompatible-basis' ? 'Comparing needs two moments on every chosen desk’s current bookkeeping basis.'
          : result.reason === 'insufficient-points' ? 'Not enough history in this window to compare.' : 'Choose All desks to compare.');
  }
  return compareWords(result, measure, globalThis.matchMedia && isPhone() ? EQUAL_COLUMNS : 'auto');
}
function compareWords(result, measure, columns) {
  const when = iso => `${dayDDM(iso)}, ${viennaTimeHM(iso)}`, change = measure === 'change';
  const value = html => `<span style="display:inline-block;max-width:100%;overflow-wrap:anywhere">${html}</span>`;
  const figures = result.desks.map(d => {
    const exact = typeof d.startUnits === 'bigint' && typeof d.endUnits === 'bigint';
    const start = exact ? d.startUnits : d.start, end = exact ? d.endUnits : d.end, name = LABEL[d.id];
    if (change) {
      const delta = end - start, amount = eur(delta, true);
      return { text: `${name} ${amount}`, html: value(`${esc(name)} <b class="${tone(delta)}">${esc(amount)}</b>`) };
    }
    // The usual .i is block-level. Keep this arrow beside its destination
    // even when the pair wraps onto two lines in a phone column.
    const first = `${name} ${eur(start)}`, last = eur(end);
    const to = `${icon('arrow', 'cmp-to')}<span class="vh"> to </span>${esc(last)}`;
    return { text: `${first} to ${last}`, html: `<span>${value(esc(first))}${value(to)}</span>` };
  });
  // A comparison that cannot use the whole window names the stretch it uses:
  // continuous data (every interval observed, every number there) after a gap
  // or a missing number, or the current bookkeeping after a basis change.
  let lead;
  if (result.after) {
    const run = age((Date.parse(result.endAt) - Date.parse(result.startAt)) / 1000);
    const stretch = `${run} ${result.after === 'incompatible-basis' ? 'on the current bookkeeping' : 'with continuous data'}, from ${when(result.startAt)}`;
    lead = change ? `Change in the last ${stretch}` : `Last ${stretch}`;
  } else lead = `${change ? 'Change from' : 'From'} ${when(result.startAt)} to ${when(result.endAt)}`;
  const layout = change ? 'display:inline-block' : `display:inline-grid;grid-auto-flow:column;grid-auto-columns:${columns};column-gap:12px`;
  const values = figures.map(f => f.html).join(change ? ' · ' : '<span class="vh"> · </span>');
  return { text: `${lead}: ${figures.map(f => f.text).join(' · ')}`,
    html: `<span style="display:inline-block;max-width:100%;text-wrap:balance">${esc(lead)}:</span> <span style="${layout};max-width:100%;vertical-align:top">${values}</span>` };
}
// Keep the hidden sizing row at three equal columns even on desktop, so
// both measures reserve the same space regardless of the visible desks.
const SIZING_AT = Date.parse('2025-05-28T21:59:00.000Z');
let sizing;
function compareSizing() {
  return (sizing ??= compareWords({ after: 'incompatible-basis', startAt: new Date(SIZING_AT - 86340e3).toISOString(), endAt: new Date(SIZING_AT).toISOString(),
    desks: DESK_IDS.map(id => ({ id, start: 88888.88, end: 88888.88 })) }, 'money', EQUAL_COLUMNS).html);
}

// Both chart modes describe the same observed equity. Change's shifted
// baseline and the chart's estimated edges never enter the percentage.
const windowScope = ids => ids.length === DESK_IDS.length ? 'Total' : ids.map(id => LABEL[id]).join(' + ');
function changePercent(units, base) {
  const pct = percentOf(units, base);
  if (pct === null) return '% unavailable';
  if (pct === 0n && units !== 0n) return `&lt; 0,01${NB}%`;
  const sign = pct < 0n ? MINUS : pct > 0n ? '+' : '';
  return `${sign}${digits(pct * UNIT / 100n)}${NB}%`;
}

function drawdownHtml(cell, bounds, endAt) {
  const ids = HS.desks, scope = windowScope(ids);
  const label = `<p class="dd-label">${term('dip', 'Max drawdown')}${scope ? ` · ${esc(scope)}` : ''}</p>`;
  const result = bounds ? windowDrawdown(columnsOf(cell), ids, bounds, endAt) : { state: 'waiting' };
  const notes = [
    cell?.state === 'stale' ? 'Stale history' : cell?.retained ? 'Last good history' : cell?.state === 'broken' ? 'History unavailable' : '',
    result.reset ? 'Since basis reset' : '', result.gaps ? 'Gaps excluded' : '',
  ].filter(Boolean);
  const coverage = `<div class="dd-notes">${notes.map(note => `<p>${note}</p>`).join('')}</div>`;
  if (result.state !== 'drop') {
    const message = result.state === 'waiting' ? 'Waiting for the board clock.'
      : result.state === 'unselected' ? 'Choose a desk to see its biggest dip.'
        : result.state === 'no-drop' ? 'No drop observed in this window.'
          : result.reset ? 'Need two consecutive values after the bookkeeping reset.'
            : 'Need two consecutive values in this window.';
    return `<div class="dd-figure">${label}</div><p class="dd-empty">${message}</p>${coverage}`;
  }
  // Distinguish a fall or recovery within one minute, keeping the offset
  // that identifies the repeated hour when summer time ends.
  const sameMinute = (a, b) => Math.floor(a / 60000) === Math.floor(b / 60000);
  const seconds = sameMinute(result.peakAt, result.troughAt) ||
    (result.recoveredAt !== null && sameMinute(result.troughAt, result.recoveredAt));
  const time = ms => {
    const iso = new Date(ms).toISOString();
    const hm = viennaTimeHM(iso);
    const clock = seconds ? timeHMS(iso) + hm.slice(5) : hm;
    return `<time datetime="${iso}">${dayDM(iso)} ${clock}</time>`;
  };
  const amount = isZero(result.dropUnits) ? `&lt; €${NB}0,01` : eur(result.dropUnits);
  const percent = changePercent(result.dropUnits, result.peakUnits);
  const recovery = result.recovery === 'unknown' ? 'Recovery unknown after a gap'
    : result.recovery === 'below' ? `Still below peak at ${time(result.lastAt)}`
      : `Recovered ${time(result.recoveredAt)}${result.belowAgain ? ' · Below again' : ''}`;
  return `<div class="dd-figure">${label}<strong class="loss">${amount} (${percent})</strong></div>
    <div class="dd-peak"><p class="dd-label">Peak</p>${time(result.peakAt)}</div>
    <div class="dd-trough"><p class="dd-label">Trough</p>${time(result.troughAt)}</div>
    <div class="dd-recovery"><p class="dd-label">After the trough</p>${recovery}</div>
    ${coverage}`;
}

function changeAmount(changeUnits) {
  return changeUnits !== 0n && isZero(changeUnits)
    ? `${changeUnits > 0n ? 'Up' : 'Down'} &lt; €${NB}0,01` : eur(changeUnits, true);
}

function changeFigure(label, { changeUnits, baseUnits }) {
  return `<div><p class="dd-label">${label}</p>
    <span class="${tone(changeUnits)}">${changeAmount(changeUnits)} (${changePercent(changeUnits, baseUnits)})</span></div>`;
}

function streakHtml({ streak }) {
  const run = !streak ? 'None' : streak.count === 1 ? `1${NB}day ${streak.direction}`
    : `${streak.count}${NB}${streak.direction} in a row`;
  return `<div class="dd-recovery"><span class="muted">Current streak</span> · ${run}</div>`;
}

function dailyMovesHtml(result, breadth = null, intervals = null) {
  if (!result) return '';
  const { best, worst, up, down, flat, averageUnits } = result;
  const counts = `${up}${NB}up · ${down}${NB}down${flat ? ` · ${flat}${NB}flat` : ''}`;
  const heading = title => `<div><p class="dd-label">${title} · ${esc(windowScope(HS.desks))}</p>${counts}</div>`;
  const average = label => `<div><p class="dd-label">${label}</p><span class="${tone(averageUnits)}">${eur(averageUnits, true)}</span></div>`;
  const date = at => {
    const iso = new Date(at).toISOString();
    const year = intervals?.crossesYear ? NB + localDay(iso).slice(0, 4) : '';
    return `<time datetime="${iso}">${dayDM(iso)}${year}</time>`;
  };
  if (intervals) {
    const span = (from, move) => `${date(from)} to ${date(move.at)}`;
    const bestSpan = span(intervals.bestFrom, best);
    if (up + down + flat === 1)
      return `${heading('Change between observations')}${changeFigure(bestSpan, best)}`;
    return `${heading('Changes between observations')}${average('Average change')}
      ${changeFigure(`Best change · ${bestSpan}`, best)}
      ${changeFigure(`Worst change · ${span(intervals.worstFrom, worst)}`, worst)}`;
  }
  const day = (label, move, area) => {
    if (!breadth) return changeFigure(`${label} · ${date(move.at)}`, move);
    return `<div class="${area}"><p class="dd-label">${label}</p>
      <span class="${tone(move.changeUnits)}">${changeAmount(move.changeUnits)}</span> on ${date(move.at)}</div>`;
  };
  // On phones both days sit side by side above the one-line streak.
  return `${heading(breadth ? 'Days without gaps' : 'Daily moves')}${average('Average daily move')}
    ${day('Best day', best, 'dd-peak')}${day('Worst day', worst, 'dd-trough')}
    ${breadth ? streakHtml(breadth) : ''}`;
}

function deskBreakdownHtml(result) {
  if (!result) return '';
  return `<div><p class="dd-label">Change by desk</p>Best to worst in €</div>
    ${result.desks.map(d => changeFigure(LABEL[d.id], d)).join('')}
    ${result.skipped.map(id => `<div><p class="dd-label">${LABEL[id]}</p>Not enough data</div>`).join('')}`;
}

function renderWindowSummaries(cell, bounds, endAt) {
  const cols = columnsOf(cell);
  const card = $('#histDrawdown').parentElement, help = $('.hist-help', card);
  const show = (id, before, minDesks, label, html) => {
    let el = $(`#${id}`);
    if (!html && (!bounds || HS.desks.length >= minDesks)) { el?.remove(); return; }
    if (!el && html) {
      card.insertAdjacentHTML('afterbegin',
        `<div class="hist-drawdown" id="${id}" role="group"></div>`);
      el = card.firstElementChild;
      card.insertBefore(el, before);
    }
    // Keep the chart card steady when too few desks are selected.
    if (el) {
      if (label) setAttrs(el, { 'aria-label': label });
      else el.removeAttribute('aria-label');
      el.style.visibility = html ? '' : 'hidden';
      patch(el, html);
    }
    return el;
  };
  // Only rank a failed refresh if History kept its last good observations.
  const ranked = cell?.state === 'broken' && !cell.retained ? null : windowDeskBreakdown(cols, HS.desks, bounds, endAt);
  const breakdown = show('histDeskBreakdown', help, 2, 'Desk changes over the last continuous stretch in the shown window, best to worst in euros',
    deskBreakdownHtml(ranked));
  // Use the same row for both summaries so each day is named only once.
  const days = visibleDaySummary(cols, HS.desks, bounds, endAt) ?? observedMoveSummary(cols, HS.desks, bounds, endAt);
  const label = days?.intervals ? 'Changes between observations on Vienna dates in the shown window, including gaps'
    : 'Daily moves from the last observed value on each Vienna day in the shown window';
  show('histDailyMoves', breakdown ?? help, 1, days && label, dailyMovesHtml(days?.moves, days?.breadth, days?.intervals));
}

// Display-only thinning: per pixel bucket keep the first, lowest, highest and
// last observation, and every gap marker, so extrema and breaks survive.
export function downsample(pts, x0, x1, buckets) {
  if (pts.length <= buckets * 4) return pts;
  const out = [], width = (x1 - x0) / buckets;
  let bucket = null, group = [];
  const flush = () => {
    if (!group.length) return;
    const lo = group.reduce((a, b) => (b.v < a.v ? b : a)), hi = group.reduce((a, b) => (b.v > a.v ? b : a));
    for (const p of [...new Set([group[0], lo, hi, group[group.length - 1]])].sort((a, b) => a.x - b.x)) out.push(p);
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

// Vienna wall-clock instants, cached: every frame asks for the same few days.
const instants = new Map();
function viennaAt(day, hour = 0) {
  const key = `${day}T${hour}`;
  let at = instants.get(key);
  if (at === undefined) {
    if (instants.size > 2000) instants.clear();
    at = Date.parse(zonedInstant(day, `${String(hour).padStart(2, '0')}:00:00`, VIENNA));
    instants.set(key, at);
  }
  return at;
}
const nextDay = (day, count = 1) => new Date(Date.parse(`${day}T12:00:00Z`) + count * DAY).toISOString().slice(0, 10);
// Wall-clock ticks in Vienna every stepMin minutes inside [from, to], in
// order; a tick at midnight is a date. Days of a clock change are 23 or 25
// hours long: steps within the hour count real time from midnight, so every
// instant of such a day has its tick (03:00 follows 01:45 in spring, 02:00
// comes twice in autumn); hour steps are placed by the clock, and an hour the
// change skips is the next one. No instant is ever listed twice.
export function wallTicks(from, to, stepMin) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || !Number.isInteger(stepMin) || stepMin < 1) return [];
  const out = [], seen = new Set();
  const add = (at, midnight, day) => { if (at >= from && at <= to && !seen.has(at)) { seen.add(at); out.push({ at, midnight, day }); } };
  let day = viennaDay(new Date(Math.floor(from)).toISOString());
  const lastDay = viennaDay(new Date(Math.floor(to)).toISOString());
  while (day <= lastDay && validDate(day)) {
    if (stepMin >= 1440) {
      const start = viennaAt(day);
      if (start > to) break;
      add(start, true, day);
      const step = start < from ? 1 : Math.floor(stepMin / 1440);
      if (step > Math.ceil((to - start) / DAY) + 1) break;
      day = nextDay(day, step);
      continue;
    }
    const start = viennaAt(day), next = nextDay(day), end = viennaAt(next);
    if (start > to) break;
    if (end >= from && stepMin < 60) {
      const step = stepMin * 60e3;
      for (let at = start + Math.max(0, Math.ceil((from - start) / step)) * step; at < end && at <= to; at += step) add(at, at === start, day);
    } else if (end >= from) {
      const regular = end - start === DAY;
      for (let hour = 0; hour < 24; hour += stepMin / 60) add(regular ? start + hour * HOUR : viennaAt(day, hour), hour === 0, day);
    }
    day = next;
  }
  return out.sort((a, b) => a.at - b.at);
}
const dayWord = at => dayDDM(new Date(at).toISOString()).split(NB)[0];
// Chart text is 10.5 px monospace (about 6.4 px per character). Keep the
// existing 40 px minimum room, but reserve longer fallback-hour labels fully.
const axisLabelRoom = text => Math.max(40, text.length * 6.4 + 8);
// For longer histories step directly between labelled Vienna dates. Both
// plots stay proportional to their width, even across many years and DST.
function dateTicks(from, to, width, gap = 56 + DRAWN_SLACK) {
  const days = (to - from) / DAY, long = days > 31;
  const year = days >= 365;
  const room = Math.max(gap, axisLabelRoom(year ? '28 Sep 2026' : '28 Sep'));
  const stride = long ? Math.max(1, Math.ceil(days * room / Math.max(1, width))) : 1;
  return wallTicks(from, to, stride * 1440).map(t => ({
    x: t.at, text: long ? dayDM(new Date(t.at).toISOString()) + (year ? ` ${t.day.slice(0, 4)}` : '') : dayWord(t.at),
  }));
}
// Axis labels at least `gap` pixels apart at every width: clock times for a
// day or two, dates beyond; a label at midnight is always the date, and a
// window that starts during a day names that day at its left edge ("Wed 28"
// before the midnight line marked "Thu 29"). Steps are planned from the
// average pixels per minute; a last pass drops any label a short day (the
// spring clock change) or the left-edge date brings closer than `gap`. The
// gap includes chart.js's DRAWN_SLACK, so labels drawn to a tenth of a pixel
// stay 56 px apart.
function axisLabels(x0, x1, pw, gap = 56 + DRAWN_SLACK, dates = dateTicks(x0, x1, pw, gap)) {
  const span = x1 - x0, perMin = pw / (span / 60e3) || 0;
  if (span <= 0) return [];
  const stepMin = [5, 10, 15, 30, 60, 120, 180, 360, 720].find(s => s * perMin >= gap);
  const labels = [];
  if (stepMin) {
    const ticks = wallTicks(x0, x1, stepMin), lead = ticks[0]?.at === x0 && ticks[0].midnight ? null : x0;
    if (lead !== null) labels.push({ x: lead, text: dayWord(lead), anchor: 'start' });
    for (const t of ticks) {
      if (lead !== null && (t.at - lead) * perMin / 60e3 < gap) continue;
      labels.push({ x: t.at, text: t.midnight ? dayWord(t.at) : viennaTimeHM(new Date(t.at).toISOString()), anchor: 'start' });
    }
  } else {
    const every = span > 31 * DAY ? 1 : [1, 2, 4, 7, 14].find(n => n * 1440 * perMin >= gap) ?? 14;
    dates.forEach((t, i) => { if (i % every === 0) labels.push({ ...t, anchor: 'start' }); });
  }
  const px = l => (l.x - x0) / span * pw, kept = [];
  for (const l of labels) {
    const previous = kept.at(-1);
    if (px(l) + axisLabelRoom(l.text) > pw || (previous && px(l) - px(previous) < Math.max(gap, axisLabelRoom(previous.text)))) continue;
    kept.push(l);
  }
  return kept;
}

// First point at or after x; both observations and gap samples are ordered.
function pointAt(points, x) {
  let lo = 0, hi = points.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (points[mid].x < x) lo = mid + 1; else hi = mid; }
  return lo;
}
// Index bounds in sorted times: the first at or after x, the first after x.
function firstAt(xs, x, after = false) {
  let lo = 0, hi = xs.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (xs[mid] < x || (after && xs[mid] === x)) lo = mid + 1; else hi = mid; }
  return lo;
}

function estimatedHit(left, right, x, assumption) {
  const v = right.x === left.x ? right.y : left.y + (right.y - left.y) * ((x - left.x) / (right.x - left.x));
  return { x, v, estimated: true, assumption };
}

// Display-only hits use original observations, never the thinned SVG points.
// An actual observation wins at its timestamp; inside a gap show its estimate.
// On a continuous line snap to the nearest visible observation. A zoom
// wholly between two rows can only show the line's estimate at x.
function historyHit(observed, gaps, x, x0, x1) {
  const i = pointAt(observed, x), a = observed[i - 1], b = observed[i];
  if (b?.x === x) return { x, v: b.y };
  const gap = gaps.find(g => g[0].x <= x && g[g.length - 1].x >= x);
  if (gap) {
    const k = pointAt(gap, x);
    return estimatedHit(gap[Math.max(0, k - 1)], gap[k], x, gap[0].assumption);
  }
  const left = a?.x >= x0 ? a : null, right = b?.x <= x1 ? b : null;
  if (!left && !right && a && b) return estimatedHit(a, b, x, 'interpolated');
  const p = !left ? right : !right || x - left.x <= right.x - x ? left : right;
  return p && ((a && b) || Math.abs(p.x - x) <= OBSERVATION_INTERVAL_MS) ? { x: p.x, v: p.y } : null;
}

function readingLabel(point) {
  if (!point.estimated) return 'observed';
  switch (point.assumption) {
    case 'interpolated': return 'estimated between readings';
    case 'last-value-carry': return 'estimated (last reading carried forward)';
    case 'assumed-baseline': return 'estimated (assumed start to first reading)';
    case 'no-history-baseline': return 'estimated (assumed start, no readings)';
    default: return 'estimated';
  }
}

// One wording for the visible tooltip and the polite keyboard announcement.
// Inside a stretch without rows that an older version may have thinned
// (coverageUnknownAt), a last line says its coverage is unknown. In Change
// (since: the window's start, in ms) each value is that desk's signed change
// since then, and a second line says since when; a desk whose value at that
// start is itself an estimate (estimatedStart[i]) says so.
const historyTipTime = (near, x) => near.find(p => Number.isFinite(p?.x))?.x ?? x;
export function historyPointDetails(near, x, desks, unknown = false, since = null, estimatedStart = []) {
  const at = new Date(Math.round(historyTipTime(near, x))).toISOString(), change = Number.isFinite(since);
  const lines = [`${dayDDM(at)}, ${viennaTimeHM(at)} Vienna time`, ...(change ? [`Change since ${when(since)}`] : []), ...desks.map((id, i) => {
    const p = near[i];
    if (!p) return `${LABEL[id]} no value here`;
    return `${LABEL[id]} ${eur(p.v, change)} ${readingLabel(p)}${change && estimatedStart[i] ? ', from an estimated start' : ''}`;
  }), ...(unknown ? ['Thinned or not reported: coverage unknown'] : [])];
  return { text: lines.join('\n'), html: `<b>${esc(lines[0])}</b>${lines.slice(1).map(line => `<br>${esc(line)}`).join('')}` };
}

// ---------- The drawn model ----------
// Rebuilt only when the history, the desk choice or the rows up to the
// board's time change. Between updates only each desk's trailing estimate
// (its held last value, or the assumed start of a desk never observed)
// reaches the board's current time, so a frame of panning or zooming never
// walks the whole history.
let model = null;
function deskModel(cols, id, endAt) {
  if (!cols.desks[id]?.equity) {
    // Same display-only assumption as a column with no reported values.
    const [x] = keptRange(cols, endAt);
    return { id, lines: [], hits: [], body: [], tail: [{ x, y: ASSUMED_BASELINE, assumption: 'no-history-baseline' }] };
  }
  const s = continuitySeries(cols, id, 'all', endAt);
  const end = s.gaps.at(-1);
  const tail = end && end.at(-1).x === endAt && ['last-value-carry', 'no-history-baseline'].includes(end[0].assumption) ? end : null;
  const hits = s.observed.filter(p => p.y !== null);
  return { id, lines: s.observed.map(p => ({ x: p.x, v: p.y })), hits, body: tail ? s.gaps.slice(0, -1) : s.gaps, tail };
}
function historyModel(cols, endAt) {
  const last = rowAt(cols, endAt + 1), desks = HS.desks.join();
  if (!model || !last || model.cols !== cols || model.desks !== desks || model.last !== last) {
    const models = HS.desks.map(id => deskModel(cols, id, endAt));
    // Every original moment keyboard inspection can stop at, in order.
    const xs = [...new Set(models.flatMap(m => [...m.lines.map(p => p.x), ...m.body.flatMap(g => g.map(p => p.x)), ...(m.tail ? [m.tail[0].x] : [])]))].sort((a, b) => a - b);
    model = { cols, desks, last, models, xs, overview: null };
  }
  return model;
}
function gapsAt(m, endAt) {
  const lastSeen = m.hits.at(-1);
  const from = m.tail?.[0] ?? (lastSeen ? { x: lastSeen.x, y: lastSeen.y, estimated: true, assumption: 'last-value-carry', observedBoundary: true } : null);
  if (!from || endAt < from.x || (endAt === from.x && lastSeen)) return m.body;
  return [...m.body, [from, { x: endAt, y: from.y, estimated: true, assumption: from.assumption }]];
}
// A line's value at x, between its neighbours (null across a break).
function lineAt(pts, x) {
  const k = pointAt(pts, x), a = pts[k - 1], b = pts[k];
  if (b?.x === x) return b.v;
  if (!a || !b || a.v === null || b.v === null) return null;
  return a.v + (b.v - a.v) * ((x - a.x) / (b.x - a.x));
}
const segmentAt = (g, x) => g[0].y + (g[g.length - 1].y - g[0].y) * ((x - g[0].x) / ((g[g.length - 1].x - g[0].x) || 1));

// ---------- Motion ----------
// Preset jumps, Fit all and centring ease over about 200 ms; with reduced
// motion they land at once. The target is resolved every frame, so a glide
// that follows the newest time still ends exactly on it.
const motion = { from: null, start: 0 };
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function glide() {
  if (HS.shown && input.schedule && !reducedMotion()) { motion.from = HS.shown.slice(); motion.start = performance.now(); }
}
function frameWindow(target) {
  if (!motion.from) return target;
  const t = (performance.now() - motion.start) / 200;
  if (t >= 1) { motion.from = null; return target; }
  input.schedule('history-anim');
  return lerpWindow(motion.from, target, easeOut(t));
}

// ---------- The chart ----------
const when = ms => { const at = new Date(Math.round(ms)).toISOString(); return `${dayDDM(at)}, ${viennaTimeHM(at)}`; };
// The plot's edges, even across a gap or an estimated tail. Keep each
// endpoint together when the range wraps beside Controls.
function windowCaption([x0, x1]) {
  const a = new Date(Math.round(x0)).toISOString(), b = new Date(Math.round(x1)).toISOString();
  const from = localDay(a), to = localDay(b);
  const years = from.slice(0, 4) !== to.slice(0, 4);
  const date = (iso, day) => dayDM(iso) + (years ? NB + day.slice(0, 4) : '') + NB;
  const clock = iso => viennaTimeHM(iso).replace(' ', NB);
  return `Vienna${NB}· ${date(a, from)}${clock(a)} to${NB}${from === to ? '' : date(b, to)}${clock(b)}`;
}
function showWindowCaption(bounds) {
  let caption = $('#histWindowCaption');
  const hint = $('#histHint');
  if (!HS.view || !bounds || bounds[1] <= bounds[0] || !hint?.hasAttribute('data-seen')) {
    setText(caption, '');
    return;
  }
  if (!caption) {
    // Share one cell with the retired hint. Its hidden text still sizes
    // the row, and Controls keeps its natural width without measuring it.
    const foot = hint.parentElement;
    Object.assign(foot.style, { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto' });
    hint.style.gridArea = '1 / 1';
    foot.insertAdjacentHTML('afterbegin', `<p id="histWindowCaption" class="muted"
      style="grid-area:1/1;font-size:13.5px;line-height:1.25;text-wrap:balance;overflow-wrap:anywhere"></p>`);
    caption = foot.firstElementChild;
  }
  setText(caption, windowCaption(bounds));
}
function spanText(ms) {
  if (ms >= 2 * DAY) return `${digits(ms / DAY, ms >= 10 * DAY || Math.abs(ms / DAY - Math.round(ms / DAY)) < 0.05 ? 0 : 1)}${NB}days`;
  if (ms >= 2 * HOUR) return `${Math.round(ms / HOUR)}${NB}h`;
  return `${Math.max(1, Math.round(ms / 60e3))}${NB}min`;
}
function chartLabel(range, shown, yAxis = { mode: 'auto' }) {
  const what = HS.measure === 'change' ? 'Each desk’s change since the start of the window' : 'Each desk’s money';
  const axisWords = yAxis.mode === 'max' ? '; vertical axis fixed to all kept history'
    : yAxis.mode === 'custom' ? `; custom vertical axis from ${eur(yAxis.min, HS.measure === 'change')} to ${eur(yAxis.max, HS.measure === 'change')}` : '';
  const pressed = windowPreset(range, shown, HS.preset);
  if (pressed === 'all' || (pressed && presetSpan(range, pressed) < rangeSpanMs(pressed, range[1]))) return `${what}, ${RANGE_WORD.all}${axisWords}`;
  if (pressed && HS.follow && atLiveEdge(range, shown)) return `${what}, ${RANGE_WORD[pressed]}${axisWords}`;
  return `${what}, zoomed: ${when(shown[0])} to ${when(shown[1])} Vienna time${axisWords}`;
}
// Change: a desk's value at the window's left edge, where its line starts
// at 0. That is the drawn line there: the observed line where it is solid,
// otherwise the estimate that crosses the edge (and then the start is an
// estimate, which the tooltip says).
function edgeValue(d, gaps, x) {
  const v = lineAt(d.lines, x);
  if (v !== null) return { v, estimated: false };
  const g = gaps.find(s => s[0].x <= x && s[s.length - 1].x >= x);
  if (g) return { v: segmentAt(g, x), estimated: true };
  const next = d.lines.find(p => p.v !== null && p.x >= x);
  return next ? { v: next.v, estimated: false } : { v: ASSUMED_BASELINE, estimated: true };
}
// Max: every drawn value of the chosen desks over all kept history (the
// observed lines and the corners of their estimates), as Money's lowest and
// highest value, Change's largest fall and rise (changeExtremes) and the
// money the scale's ±0,5 % floor is taken of. Kept until the model changes.
function historyExtremes(m, gaps) {
  if (m.extremes) return m.extremes;
  let lo = Infinity, hi = -Infinity, fall = 0, rise = 0;
  const firsts = [];
  m.models.forEach((d, i) => {
    const pts = d.lines.filter(p => p.v !== null).map(p => [p.x, p.v]);
    for (const g of gaps[i]) pts.push([g[0].x, g[0].y], [g[g.length - 1].x, g[g.length - 1].y]);
    pts.sort((p, q) => p[0] - q[0]);
    const values = pts.map(p => p[1]);
    for (const v of values) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const [down, up] = changeExtremes(values);
    fall = Math.min(fall, down); rise = Math.max(rise, up);
    firsts.push(values[0] ?? ASSUMED_BASELINE);
  });
  m.extremes = { money: lo <= hi ? [lo, hi] : null, change: [fall, rise], base: firsts.length ? firsts.reduce((a, b) => a + b, 0) / firsts.length : ASSUMED_BASELINE };
  return m.extremes;
}
let lastScale = null;
export function historyChart(ctx) {
  const el = $('#histChart');
  const top = Math.ceil($('#histStatus')?.offsetHeight ?? 0);
  const inspection = { description: 'histStatus histInspectHelp', live: $('#histLive'), points: [] };
  if (!Number.isFinite(Date.parse(ctx.now))) {
    cancelInteractions();
    HS.full = null; HS.shown = null; overviewOff();
    showWindowCaption(null);
    return (lastScale = drawChart(el, { series: [], xDomain: [0, 1], empty: true, inspect: inspection, pad: { t: 12 + top }, emptyText: 'Waiting for the board server’s clock', label: 'Each desk’s money: the board server’s time is not known yet' }));
  }
  const cell = ctx.states.history;
  const cols = columnsOf(cell);
  // Wrap longer explanations at the chart width regardless of the previous
  // cursor position. With no history, leave the status and Retry visible.
  const tip = $('#histTip');
  if (tip) Object.assign(tip.style, {
    width: 'max-content', maxWidth: '100%', whiteSpace: 'normal', textWrap: 'pretty', overflowWrap: 'anywhere',
    marginTop: cols.n ? '' : `${top}px`, zIndex: '2',
  });
  const endAt = Date.parse(ctx.now), thin = thinnedOf(cell);
  const m = historyModel(cols, endAt);
  const desks = m.models.map(d => d.id);
  const selection = desks.length ? `Showing ${desks.map(id => LABEL[id]).join(', ')}` : 'No desks selected';
  const range = keptRange(cols, endAt);
  const gaps = m.models.map(d => gapsAt(d, endAt));
  const bands = missingBands(gaps);
  const target = resolveView(range, HS);
  const [x0, x1] = frameWindow(target);
  HS.full = range; HS.shown = [x0, x1];
  const pw = Math.max(1, el.clientWidth - 78);
  const change = HS.measure === 'change', yAxis = historyAxis().get();
  // Change shifts each desk by its value at the left edge, so every line
  // starts at 0; Money draws the money itself. The classifier, the bands and
  // the estimates are the same in both; only the numbers move.
  const starts = m.models.map((d, i) => (change ? edgeValue(d, gaps[i], x0) : { v: 0, estimated: false }));
  const shifts = starts.map(start => start.v), estimatedStart = starts.map(start => start.estimated);
  const series = [], firsts = [], yValues = [];
  m.models.forEach((d, i) => {
    const shift = shifts[i];
    const from = Math.max(0, pointAt(d.lines, x0) - 1), to = Math.min(d.lines.length, pointAt(d.lines, x1) + 1);
    const visible = downsample(d.lines.slice(from, to), x0, x1, Math.max(200, el.clientWidth));
    let first = null;
    for (const p of visible) if (p.v !== null && p.x >= x0 && p.x <= x1) { yValues.push(p.v - shift); first ??= p.v; }
    for (const x of [x0, x1]) { const v = lineAt(d.lines, x); if (v !== null) yValues.push(v - shift); }
    let firstGap = null;
    const estimates = [];
    // Each estimate is one straight segment (its markers lie on it).
    for (const g of gaps[i]) {
      if (g[g.length - 1].x < x0 || g[0].x > x1) continue;
      const a = Math.max(x0, g[0].x), b = Math.min(x1, g[g.length - 1].x);
      const start = segmentAt(g, a), end = segmentAt(g, b);
      yValues.push(start - shift, end - shift);
      firstGap ??= start;
      if (estimates.length) estimates.push(null);
      estimates.push({ x: a, v: start - shift }, { x: b, v: end - shift });
    }
    if (estimates.length) series.push({ pts: estimates, color: 'var(--est)', estimate: true, desk: d.id });
    firsts.push(first ?? firstGap ?? ASSUMED_BASELINE);
    series.push({ pts: shift ? visible.map(p => (p.v === null ? p : { x: p.x, v: p.v - shift })) : visible, color: `var(--desk-${d.id})`, w: 1.8, live: true, area: false, desk: d.id });
  });
  // The ±0,5 % floor is always taken of the money, also in Change: a change
  // of a few cents never fills the chart.
  const base = firsts.length ? firsts.reduce((a, b) => a + b, 0) / firsts.length : ASSUMED_BASELINE;
  const most = yAxis.mode === 'max' && HS.desks.length ? historyExtremes(m, gaps) : null;
  const hitsAt = xv => m.models.map((d, i) => {
    const hit = historyHit(d.hits, gaps[i], xv, x0, x1);
    return hit && shifts[i] ? { ...hit, v: hit.v - shifts[i] } : hit;
  });
  // The crosshair snaps to a real observation whenever one answers. Re-read
  // every desk at that shared instant so the header, values and markers all
  // describe one time; a window containing estimates only stays at the
  // pointer's interpolated instant.
  const hitTest = xv => {
    // The chart accepts pointer events a few pixels beyond either edge.
    const x = Math.max(x0, Math.min(x1, xv));
    let near = hitsAt(x);
    const observed = near.find(p => p && !p.estimated);
    if (observed && observed.x !== x) near = hitsAt(observed.x);
    return near;
  };
  const tipFmt = (near, xv) => {
    const at = historyTipTime(near, xv);
    return historyPointDetails(near, at, desks, coverageUnknownAt(cols, at, thin), change ? x0 : null, estimatedStart);
  };
  const points = [x0, ...m.xs.slice(firstAt(m.xs, x0), firstAt(m.xs, x1, true)), x1].filter((x, i, list) => x !== list[i - 1]);
  // Synthetic window edges can snap to an observation in the same minute.
  // Keep every original observation, but skip an edge that repeats its neighbour.
  for (const edge of [x0, x1]) {
    const i = points.indexOf(edge), adjacent = points[i === 0 ? 1 : i - 1];
    if (i < 0 || adjacent === undefined || m.models.some(d => d.hits[pointAt(d.hits, edge)]?.x === edge)) continue;
    if (tipFmt(hitTest(edge), edge).text === tipFmt(hitTest(adjacent), adjacent).text) points.splice(i, 1);
  }
  // The vertical axis: Auto re-fits to the window on every pan and zoom,
  // gliding over 180 ms; Max holds every value kept; Custom is the reader's.
  // Labels keep 56 px apart on both axes.
  const dates = dateTicks(x0, x1, pw);
  const scale = drawChart(el, {
    series, xDomain: [x0, x1], base: most ? most.base : base, yValues, margin: 0.08, yFmt: change ? changeAxis : eurAxis, ticks: 5, tickGap: 56, pad: { t: 12 + top },
    zero: change, axis: yAxis, maxValues: most?.[HS.measure] ?? null, ease: 180, easeKey: HS.measure, again: () => input.schedule?.('history-anim'),
    vlines: dates.map(({ x }) => ({ x, dashed: true })), xLabels: axisLabels(x0, x1, pw, 56 + DRAWN_SLACK, dates), bands, now: endAt,
    empty: !HS.desks.length, emptyText: 'Choose a desk to draw its line',
    label: `${chartLabel(range, [x0, x1], yAxis)}. ${selection}.`,
    isPanning: () => Boolean(ctx.panning?.() || input.blocksTip()), isPinned: () => input.pinned,
    inspect: { ...inspection, points },
    hitTest, tipFmt,
  });
  lastScale = scale;
  el.classList.toggle('pannable', canPan());
  // The drawn window and what it measures, for the zoom, pan and mode checks.
  const svg = el.querySelector(':scope > svg');
  if (svg) { svg.dataset.x0 = String(Math.round(x0)); svg.dataset.x1 = String(Math.round(x1)); svg.dataset.measure = HS.measure; }
  if (HS.desks.length && range[1] > range[0]) drawOverview(m, range, gaps, bands, [x0, x1]);
  else overviewOff();
  // An empty history also draws a placeholder range. Only label a real plot.
  showWindowCaption(scale && m.last ? HS.shown : null);
  return scale;
}

// ---------- The overview strip ----------
// The whole kept range of the chosen desks as compact lines on one shared,
// honest scale (the same ±0,5 % floor as the chart), with the shown window
// and its two edge handles kept in step with the chart.
const coarse = () => matchMedia('(pointer: coarse), (max-width: 700px)').matches;
function overviewSvg(m, range, gaps, bands, width, height) {
  const [k0, k1] = range, X = x => toStrip(range, width, x).toFixed(1);
  const top = 5, bottom = height - 17;
  const lines = m.models.map(d => downsample(d.lines, k0, k1, Math.max(50, Math.round(width))));
  const values = [];
  for (const l of lines) for (const p of l) if (p.v !== null) values.push(p.v);
  for (const g of gaps.flat()) values.push(g[0].y, g[g.length - 1].y);
  const firsts = lines.map((l, i) => l.find(p => p.v !== null)?.v ?? gaps[i][0]?.[0].y ?? ASSUMED_BASELINE);
  const extent = finiteExtent(values);
  if (!extent) return '';
  const ax = axis(...extent, 2, firsts.reduce((a, b) => a + b, 0) / firsts.length);
  const Y = v => (top + (ax.hi - v) / (ax.hi - ax.lo) * (bottom - top)).toFixed(1);
  let g = bands.length ? '<defs><pattern id="ht-mini" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" stroke="var(--line-2)" stroke-width="1.2"/></pattern></defs>' : '';
  for (const [a, b] of bands) g += `<rect x="${X(a)}" y="0" width="${Math.max(1, toStrip(range, width, b) - toStrip(range, width, a)).toFixed(1)}" height="${bottom + 3}" fill="url(#ht-mini)"/>`;
  const days = dateTicks(k0, k1, width), every = k1 - k0 > 31 * DAY ? 1 : [1, 2, 4, 7, 14].find(n => n * DAY / (k1 - k0) * width >= 56) ?? 14;
  // Day labels keep 56 px apart as drawn, also across a 23-hour day.
  let labelled = -Infinity;
  days.forEach(({ x, text }, i) => {
    g += `<line x1="${X(x)}" x2="${X(x)}" y1="0" y2="${bottom + 3}" stroke="var(--line)"/>`;
    const at = toStrip(range, width, x);
    if (i % every === 0 && at + axisLabelRoom(text) <= width && at - labelled >= 56 + DRAWN_SLACK) { g += `<text x="${(at + 3).toFixed(1)}" y="${height - 4}">${esc(text)}</text>`; labelled = at; }
  });
  for (const list of gaps) {
    const path = list.map(s => `M${X(s[0].x)} ${Y(s[0].y)} L${X(s.at(-1).x)} ${Y(s.at(-1).y)}`).join(' ');
    if (path) g += `<path d="${path}" fill="none" stroke="var(--est)" stroke-width="1" stroke-dasharray="3 3"/>`;
  }
  m.models.forEach((d, i) => {
    let path = '', pen = false;
    for (const p of lines[i]) { if (p.v === null) { pen = false; continue; } path += `${pen ? 'L' : 'M'}${X(p.x)} ${Y(p.v)}`; pen = true; }
    if (path) g += `<path d="${path}" fill="none" stroke="var(--desk-${d.id})" stroke-width="1.3" stroke-linejoin="round"/>`;
  });
  return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true" focusable="false">${g}</svg>`;
}
const setAttrs = (node, attrs) => { for (const [k, v] of Object.entries(attrs)) if (node.getAttribute(k) !== String(v)) node.setAttribute(k, String(v)); };
const setText = (node, text) => { if (node && node.textContent !== text) node.textContent = text; };
function overviewOff() {
  const mini = $('#histMini');
  if (!mini) return;
  mini.setAttribute('data-off', '');
  for (const n of [$('#histWin'), ...$$('#histMini [data-edge]')]) setAttrs(n, { tabindex: '-1', 'aria-hidden': 'true' });
  const plot = $('#histMiniPlot');
  if (plot && plot.innerHTML) plot.innerHTML = '';
  if (model) model.overview = null;
  setText($('#histKept'), '');
}
function drawOverview(m, range, gaps, bands, [a, b]) {
  const mini = $('#histMini'), track = $('#histTrack'), plot = $('#histMiniPlot');
  if (!mini || !track || !plot) return;
  const width = track.clientWidth, height = track.clientHeight;
  if (!width || !height) return;
  mini.removeAttribute('data-off');
  setAttrs(mini, { 'data-k0': Math.round(range[0]), 'data-k1': Math.round(range[1]) });
  // Redrawn when the range moves by a pixel or more, not on every frame.
  const key = `${width}|${height}|${Math.round(range[0])}|${Math.round(range[1] / ((range[1] - range[0]) / width))}`;
  if (m.overview !== key) { plot.innerHTML = overviewSvg(m, range, gaps, bands, width, height); m.overview = key; }
  // The handles may use the room beside the track inside the strip, so a
  // window narrower than a finger keeps its own target and both edges.
  const off = track.offsetLeft || 0;
  const t = overviewTargets({ width, left: toStrip(range, width, a), right: toStrip(range, width, b), hit: coarse() ? 44 : 16,
    lo: -off, hi: Math.max(width, (mini.clientWidth || 0) - off) });
  const win = $('#histWin'), from = $('#histMini [data-edge="from"]'), to = $('#histMini [data-edge="to"]');
  win.style.left = `${t.win.x}px`; win.style.width = `${t.win.w}px`;
  // The window's target (its ::after) reaches past a narrow window, never past the strip.
  win.style.setProperty?.('--hl', `${t.win.hit.x - t.win.x}px`);
  win.style.setProperty?.('--hr', `${t.win.x + t.win.w - t.win.hit.x - t.win.hit.w}px`);
  for (const [node, box] of [[from, t.from], [to, t.to]]) {
    node.style.left = `${box.x}px`; node.style.width = `${box.w}px`;
    node.firstElementChild.style.left = `${box.gx - box.x}px`;
  }
  const min = ms => Math.round(ms / 60e3), kept = spanText(range[1] - range[0]), live = HS.follow && atLiveEdge(range, [a, b]);
  setAttrs(win, { tabindex: '0', 'aria-hidden': 'false', 'aria-valuemin': min(range[0]), 'aria-valuemax': min(range[1] - (b - a)), 'aria-valuenow': min(a),
    'aria-valuetext': `${when(a)} to ${when(b)} Vienna time, ${spanText(b - a)} of ${kept} kept${live ? ', following the newest' : ''}` });
  setAttrs(from, { tabindex: '0', 'aria-hidden': 'false', 'aria-valuemin': min(range[0]), 'aria-valuemax': min(b), 'aria-valuenow': min(a), 'aria-valuetext': `From ${when(a)} Vienna time` });
  setAttrs(to, { tabindex: '0', 'aria-hidden': 'false', 'aria-valuemin': min(a), 'aria-valuemax': min(range[1]), 'aria-valuenow': min(b), 'aria-valuetext': `To ${when(b)} Vienna time${live ? ', the newest' : ''}` });
  const label = $('#histKept');
  if (label && label.textContent !== kept) label.textContent = kept;
}

// ---------- Input ----------
// Who owns what: on the chart, Left and Right inspect points (JOED-121) and
// Shift with them moves the window; plus and minus zoom; 0 shows all. On
// the strip, the window and its edges are sliders. A pointer drags the chart
// sideways; a plain vertical wheel always scrolls the page.
const input = { schedule: null, drag: null, touch: null, pinned: false, blocksTip: () => false };
const canPan = () => Boolean(HS.full && HS.shown && HS.shown[1] - HS.shown[0] < (HS.full[1] - HS.full[0]) * 0.999);
// The first gesture or key on the chart or its strip retires the first-visit
// hint for good (its room stays, so nothing moves).
function gestured() { if (boardSession.signedOut()) return; if (dismissChartHint()) $('#histHint')?.setAttribute('data-seen', ''); }
// A person's change of the window. Its width may match a preset again; it
// follows the newest time only while it ends exactly there, so a pan of a
// single pixel into the past turns Follow off.
function setView(next) {
  if (boardSession.signedOut() || !HS.full) return;
  HS.view = next; HS.follow = endsAtNewest(HS.full, next);
  lastScale?.setWindowAnnouncement(null);
  gestured();
  input.schedule?.('history-pan');
}
// The window a move starts from: the frame on screen while a glide runs,
// otherwise the window as it stands now. Several wheel events can arrive
// before the next frame; each builds on the one before, so small moves add
// up instead of replacing each other.
const current = () => (motion.from || !HS.full || !HS.shown ? HS.shown : resolveView(HS.full, HS));
function announceWindow() {
  if (!HS.full || !HS.shown) return;
  const next = resolveView(HS.full, HS);
  lastScale?.setWindowAnnouncement(`Showing ${when(next[0])} to ${when(next[1])} Vienna time${HS.follow ? ', following the newest' : ''}`);
}
// A preset: its span (Fit all: everything kept) ending at the newest time.
export function historyPreset(preset) {
  cancelInteractions();
  glide();
  HS.preset = preset; HS.view = null; HS.follow = true;
}
// Follow on keeps the window's width and moves it to the newest time; off
// keeps it where it is while newer history arrives.
export function toggleFollow() {
  lastScale?.setWindowAnnouncement(null);
  if (!HS.full || !HS.shown) { HS.follow = !HS.follow; return; }
  if (HS.follow) { HS.view = HS.shown.slice(); HS.follow = false; return; }
  glide();
  HS.view = followWindow(HS.full, HS.shown); HS.follow = true;
}
const fitAll = () => { gestured(); historyPreset('all'); input.schedule?.('history-range'); };

export function cancelInteractions() {
  clearTimeout(input.touch?.timer);
  input.touch = input.drag = input.lastTap = null; input.pinned = false; motion.from = null;
  lastScale?.setWindowAnnouncement(null);
  input.cancelPointers?.();
}

export function initHistoryInput({ schedule }) {
  input.schedule = schedule;
  const chart = $('#histChart'), track = $('#histTrack');
  setText($('#histControls .mod-key'), chartZoomKey());
  const plotWidth = () => lastScale?.pw ?? Math.max(1, chart.clientWidth - 78);
  const perPx = () => (HS.shown ? (HS.shown[1] - HS.shown[0]) / plotWidth() : 0);
  const chartTime = (clientX, [a, b] = current()) => {
    const r = chart.getBoundingClientRect();
    return a + Math.min(1, Math.max(0, (clientX - r.left - (lastScale?.pad.l ?? 64)) / plotWidth())) * (b - a);
  };
  const stripTime = clientX => fromStrip(HS.full, track.clientWidth, clientX - track.getBoundingClientRect().left);
  const stop = () => { motion.from = null; };
  const unpin = () => { if (input.pinned) { input.pinned = false; lastScale?.release(); } };

  // Wheel and trackpad: ⌘/Ctrl or a pinch zooms around the pointer, a
  // sideways swipe pans, a plain vertical wheel is the page's.
  const latch = createWheelLatch();
  const wheel = (e, time) => {
    if (!HS.full || !HS.shown) return;
    const intent = latch(e, e.timeStamp);
    if (intent === 'page') return;
    e.preventDefault();
    const base = current(), dx = wheelPixels(e.deltaX, e.deltaMode), dy = wheelPixels(e.deltaY, e.deltaMode);
    stop();
    if (intent === 'zoom') setView(zoomWindow(HS.full, base, wheelZoomFactor(dy), time(e.clientX, base)));
    else setView(panWindow(HS.full, base, (e.shiftKey && Math.abs(dy) > Math.abs(dx) ? dy : dx) * (base[1] - base[0]) / plotWidth()));
  };
  chart.addEventListener('wheel', e => wheel(e, chartTime), { passive: false });
  track.addEventListener('wheel', e => { if (track.clientWidth) wheel(e, stripTime); }, { passive: false });
  // Safari reports a trackpad pinch as gesture events, not as a Ctrl wheel
  // (on a phone the pointer pinch below handles it).
  const touches = new Map();
  let gesture = null;
  input.cancelPointers = () => { touches.clear(); gesture = null; chart.classList.remove('panning'); track.classList.remove('dragging'); };
  chart.addEventListener('gesturestart', e => { if (!HS.shown || touches.size) return; const start = current(); e.preventDefault(); stop(); gesture = { start, at: chartTime(e.clientX, start) }; });
  chart.addEventListener('gesturechange', e => { if (!gesture) return; e.preventDefault(); setView(zoomWindow(HS.full, gesture.start, 1 / Math.max(0.05, e.scale), gesture.at)); });
  chart.addEventListener('gestureend', () => { gesture = null; });

  // Mouse and pen: drag pans after 3 px, double-click shows everything kept.
  // Touch: a clear sideways swipe pans (a vertical one scrolls the page), two
  // fingers pinch and pan, a tap or a long press inspects, a double tap fits.
  input.blocksTip = () => Boolean(input.drag?.moved || (input.touch && input.touch.phase !== 'scrub'));
  chart.addEventListener('pointerdown', e => {
    if (!HS.shown || e.target.closest('.hist-status')) return;
    const start = current();
    stop();
    if (e.pointerType !== 'touch') {
      // With everything kept in view there is nothing to drag; hover keeps inspecting.
      if (e.button === 0 && canPan()) input.drag = { kind: 'chart', id: e.pointerId, x: e.clientX, start, perPx: perPx(), moved: false };
      return;
    }
    // The chart holds every finger until it lifts. Each frame replaces the
    // drawing under the finger, which ends the browser's own hold on it, so
    // a finger lifted beyond the chart (a pinch spreads past its edges)
    // would never end its gesture and every later touch would be ignored.
    chart.setPointerCapture?.(e.pointerId);
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    clearTimeout(input.touch?.timer);
    if (touches.size === 1) {
      const t = { phase: 'pending', id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, down: e.timeStamp, start, perPx: perPx() };
      t.timer = setTimeout(() => { if (!boardSession.signedOut() && input.touch === t && t.phase === 'pending') { t.phase = 'scrub'; input.pinned = true; lastScale?.inspectAt(t.lastX); } }, 350);
      input.touch = t;
    } else if (touches.size === 2) {
      const [p, q] = [...touches.values()], mid = (p.x + q.x) / 2;
      unpin();
      input.touch = { phase: 'pinch', start, spread: Math.max(24, Math.hypot(p.x - q.x, p.y - q.y)), mid, at: chartTime(mid, start), perPx: perPx() };
    }
  });
  chart.addEventListener('pointermove', e => {
    const d = input.drag;
    if (d?.kind === 'chart' && d.id === e.pointerId) {
      const dx = e.clientX - d.x;
      if (!d.moved && Math.abs(dx) < 3) return;
      if (!d.moved) { d.moved = true; chart.setPointerCapture(e.pointerId); chart.classList.add('panning'); lastScale?.release(); }
      setView(panWindow(HS.full, d.start, -dx * d.perPx));
      return;
    }
    if (!touches.has(e.pointerId) || !input.touch) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const t = input.touch;
    if (t.phase === 'pinch') {
      if (touches.size !== 2) return;
      const [p, q] = [...touches.values()], spread = Math.max(24, Math.hypot(p.x - q.x, p.y - q.y)), mid = (p.x + q.x) / 2;
      const zoomed = zoomWindow(HS.full, t.start, t.spread / spread, t.at);
      setView(panWindow(HS.full, zoomed, -(mid - t.mid) * t.perPx * (zoomed[1] - zoomed[0]) / (t.start[1] - t.start[0])));
      return;
    }
    if (t.id !== e.pointerId) return;
    t.lastX = e.clientX;
    const dx = e.clientX - t.x, dy = e.clientY - t.y;
    if (t.phase === 'pending') {
      if (Math.hypot(dx, dy) < 8) return;
      clearTimeout(t.timer);
      if (Math.abs(dx) <= Math.abs(dy)) { t.phase = 'page'; return; }
      unpin();
      t.phase = canPan() ? 'pan' : 'scrub';
      if (t.phase === 'scrub') input.pinned = true;
    }
    if (t.phase === 'pan') setView(panWindow(HS.full, t.start, -dx * t.perPx));
  });
  // Fingers are tracked by id. Whichever lifts last ends the gesture, pinch or
  // swipe, so none of its state outlives it and a mouse or pen inspects again.
  const release = e => {
    if (input.drag?.kind === 'chart' && input.drag.id === e.pointerId) { input.drag = null; chart.classList.remove('panning'); return; }
    if (!touches.delete(e.pointerId)) return;
    const t = input.touch;
    if (!touches.size) input.touch = null;
    if (!t) return;
    clearTimeout(t.timer);
    if (t.phase === 'pinch' || t.phase === 'done') { if (touches.size) t.phase = 'done'; return; }
    if (t.id !== e.pointerId) return;
    input.touch = null;
    if (e.type === 'pointercancel') { unpin(); return; }
    if (t.phase !== 'pending' || e.timeStamp - t.down > 300) return;
    const tap = input.lastTap;
    if (tap && e.timeStamp - tap.at < 300 && Math.abs(e.clientX - tap.x) < 24) { input.lastTap = null; unpin(); fitAll(); return; }
    input.lastTap = { at: e.timeStamp, x: e.clientX };
    input.pinned = Boolean(lastScale?.inspectAt(e.clientX));
  };
  chart.addEventListener('pointerup', release);
  chart.addEventListener('pointercancel', release);
  chart.addEventListener('dblclick', e => { if (!e.target.closest('.hist-status')) fitAll(); });
  document.addEventListener('pointerdown', e => { if (!chart.contains(e.target)) unpin(); }, true);

  // Keys on the focused chart; the arrows alone stay with point inspection.
  chart.addEventListener('keydown', e => {
    if (e.target !== chart || e.altKey || e.ctrlKey || e.metaKey || !HS.shown) return;
    if (!['Tab', 'Shift'].includes(e.key)) gestured();
    const shown = current(), [a, b] = shown, w = b - a, anchor = HS.follow ? b : (a + b) / 2;
    const next = e.shiftKey && e.key === 'ArrowLeft' ? panWindow(HS.full, shown, -w * 0.1)
      : e.shiftKey && e.key === 'ArrowRight' ? panWindow(HS.full, shown, w * 0.1)
        : e.shiftKey && e.key === 'Home' ? placeWindow(HS.full, w, HS.full[0], 0)
          : e.shiftKey && e.key === 'End' ? placeWindow(HS.full, w, HS.full[1], 1)
            : e.key === '+' || e.key === '=' ? zoomWindow(HS.full, shown, 1 / 1.5, anchor)
              : e.key === '-' || e.key === '_' ? zoomWindow(HS.full, shown, 1.5, anchor) : null;
    if (e.key === '0') { e.preventDefault(); historyPreset('all'); announceWindow(); schedule('history-range'); return; }
    if (!next) return;
    e.preventDefault(); stop();
    setView(next); announceWindow();
  });

  // The strip: drag the window to pan, drag an edge to resize, click beside
  // the window to centre it there; a drag on the background pans too.
  track.addEventListener('pointerdown', e => {
    if (!HS.full || !HS.shown || !track.clientWidth || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const edge = e.target.closest('[data-edge]')?.dataset.edge ?? null, start = current();
    stop();
    input.drag = { kind: edge ? 'edge' : e.target.closest('#histWin') ? 'window' : 'strip', edge, id: e.pointerId, x: e.clientX, start, moved: false };
    track.setPointerCapture?.(e.pointerId);
  });
  track.addEventListener('pointermove', e => {
    const d = input.drag;
    if (!d || d.kind === 'chart' || d.id !== e.pointerId || !track.clientWidth) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 3) return;
    if (!d.moved) { d.moved = true; track.classList.add('dragging'); }
    const per = (HS.full[1] - HS.full[0]) / track.clientWidth;
    setView(d.kind === 'edge' ? resizeWindow(HS.full, d.start, d.edge, d.start[d.edge === 'from' ? 0 : 1] + dx * per) : panWindow(HS.full, d.start, dx * per));
  });
  const drop = e => {
    const d = input.drag;
    if (!d || d.kind === 'chart' || d.id !== e.pointerId) return;
    input.drag = null; track.classList.remove('dragging');
    if (d.moved || d.kind !== 'strip' || e.type !== 'pointerup' || !track.clientWidth) return;
    glide();
    setView(placeWindow(HS.full, d.start[1] - d.start[0], stripTime(e.clientX), 0.5));
  };
  track.addEventListener('pointerup', drop);
  track.addEventListener('pointercancel', drop);
  track.addEventListener('keydown', e => {
    const target = e.target.closest('#histWin, [data-edge]');
    if (!target || !HS.full || !HS.shown || e.altKey || e.ctrlKey || e.metaKey) return;
    const full = HS.full, shown = current(), [a, b] = shown, w = b - a, edge = target.dataset.edge;
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    let next = null;
    if (edge) {
      const at = edge === 'from' ? a : b;
      const to = step ? at + step * w * (e.shiftKey ? 0.5 : 0.1) : { PageUp: at + w, PageDown: at - w, Home: full[0], End: full[1] }[e.key];
      if (to !== undefined) next = resizeWindow(full, shown, edge, to);
    } else if (step && e.shiftKey) next = zoomWindow(full, shown, step < 0 ? 1 / 1.5 : 1.5, HS.follow ? b : (a + b) / 2);
    else if (step) next = panWindow(full, shown, step * w * 0.1);
    else if (e.key === 'PageUp' || e.key === 'PageDown') next = panWindow(full, shown, (e.key === 'PageUp' ? 1 : -1) * w);
    else if (e.key === 'Home') next = placeWindow(full, w, full[0], 0);
    else if (e.key === 'End') next = placeWindow(full, w, full[1], 1);
    if (!next) return;
    e.preventDefault(); stop();
    if (!step) glide();
    setView(next);
  });
}

// ---------- Controls ----------
// One small button under the chart opens the gestures and keys and the
// vertical axis (Auto, Max, Custom). The button again, Escape or a click
// outside closes it; Escape returns focus to the button. Auto and Max apply
// at once; Custom starts from the range on screen, and its bottom and top
// apply with Enter or Apply, in euros of the current measure.
const AXIS_NOTE = {
  auto: () => 'Fits the values in view as you move or zoom.',
  max: () => (HS.measure === 'change' ? 'One scale for all rises and falls in history.' : 'One scale for all balances in history.'),
  custom: () => `Set the lowest and highest ${HS.measure === 'change' ? 'change' : 'balance'} in euros.`,
};
const typedBound = n => `${n < 0 ? MINUS : ''}${String(Math.abs(n)).replace('.', ',')}`;
const axisShown = { key: null };
// A field's validation state: invalid fields name the error, valid ones only
// the unit. Set on every check, whatever has focus.
function markBound(field, invalid) {
  if (!field) return;
  field.setAttribute('aria-invalid', String(invalid));
  field.setAttribute('aria-describedby', invalid ? 'histAxisUnit histAxisError' : 'histAxisUnit');
}
function syncAxisControls(force = false) {
  const choice = historyAxis().get(), pop = $('#histControls');
  if (!pop) return;
  for (const b of $$('#histAxis [data-axis]')) setAttrs(b, { 'aria-pressed': b.dataset.axis === choice.mode });
  setText($('#histAxisNote'), AXIS_NOTE[choice.mode]());
  setText($('#histAxisUnit'), HS.measure === 'change' ? `In euros of change, for example ${MINUS}25 or 40,50.` : 'In euros, for example 4950 or 5050,50.');
  const form = $('#histAxisForm');
  if (form) form.hidden = choice.mode !== 'custom';
  // The fields follow the saved bounds when the measure or the choice
  // changes, never while the reader is typing.
  const key = `${HS.measure}|${choice.mode}|${choice.min}|${choice.max}`;
  if (!force && axisShown.key === key) return;
  axisShown.key = key;
  for (const [id, value] of [['#histAxisMin', choice.min], ['#histAxisMax', choice.max]]) {
    const field = $(id);
    markBound(field, false);
    if (field && document.activeElement !== field) field.value = choice.mode === 'custom' ? typedBound(value) : '';
  }
  setText($('#histAxisError'), '');
}

const controlsActive = button => !boardSession.signedOut() && !document.hidden &&
  !button.closest('[hidden], [inert]') && button.getClientRects().length;

function trackControls(button, pop, form, close) {
  const foot = pop.parentElement, header = $('header.top'), nav = $('.bottom-nav'), view = window.visualViewport;
  const listeners = new AbortController(), { signal } = listeners;
  const original = pop.getAttribute('style');
  const inset = 8, gap = 6; // Match the CSS gap above the footer.
  let frame = null, up = null;
  function place() {
    frame = null;
    if (pop.hidden || !controlsActive(button)) { close(); return; }
    const bar = nav.getBoundingClientRect();
    const top = Math.max(view?.offsetTop ?? 0, header.getBoundingClientRect().bottom) + inset;
    const bottom = Math.min(view ? view.offsetTop + view.height : innerHeight, bar.height ? bar.top : innerHeight) - inset;
    const left = (view?.offsetLeft ?? 0) + inset, right = left + (view?.width ?? innerWidth) - 2 * inset;
    // Leave the CSS placement alone while the complete panel fits. For
    // overflow, lift the same group above the card's stacking context so
    // the Desk changes fields cannot paint over the controls below it.
    if (pop.showPopover && !pop.hasAttribute('popover')) {
      const box = pop.getBoundingClientRect();
      if (box.top >= top && box.bottom <= bottom && box.left >= left && box.right <= right &&
          pop.scrollHeight <= pop.clientHeight) { up = true; return; }
      pop.popover = 'manual';
      Object.assign(pop.style, { position: 'fixed', inset: 'auto', margin: '0', border: '0', color: 'inherit' });
      pop.showPopover();
    }

    // Measure the usual CSS anchor, unaffected by the pressed transform.
    const r = foot.getBoundingClientRect();
    const parent = pop.showPopover ? { top: 0, left: 0, bottom: document.documentElement.clientHeight } : r;
    const end = Math.min(r.top - gap, bottom), start = Math.max(r.bottom + gap, top);
    const above = Math.floor(end - top), below = Math.floor(bottom - start);
    // Account for wrapping in a zoomed viewport. Compare all the content,
    // never the height left by the last placement.
    const edge = Math.min(r.right, right);
    pop.style.maxWidth = `${Math.min(r.width, edge - left)}px`;
    up ??= above >= below || above >= pop.scrollHeight;
    pop.style.left = `${edge - parent.left - pop.getBoundingClientRect().width}px`;
    pop.style.top = up ? 'auto' : `${start - parent.top}px`;
    pop.style.bottom = up ? `${parent.bottom - end}px` : 'auto';
    pop.style.maxHeight = `${Math.max(0, up ? above : below)}px`;

    // Reveal the bounds, Apply and any error together if they fit. Moving
    // just this scroll box keeps the chart in place when the keyboard opens.
    const focus = document.activeElement;
    if (!pop.contains(focus) || pop.scrollHeight <= pop.clientHeight) return;
    const target = form?.contains(focus) && form.offsetHeight + 2 * gap <= pop.clientHeight ? form : focus;
    const box = pop.getBoundingClientRect(), field = target.getBoundingClientRect();
    const dy = Math.min(0, field.top - box.top - gap) || Math.max(0, field.bottom - box.bottom + gap);
    if (dy) pop.scrollTop += dy;
  }
  const update = () => { frame ??= requestAnimationFrame(place); };
  const moved = () => { up = null; update(); };
  for (const target of [window, view]) {
    target?.addEventListener('scroll', moved, { passive: true, signal });
    target?.addEventListener('resize', moved, { signal });
  }
  const sizes = new ResizeObserver(update);
  for (const el of [header, nav, foot, ...pop.children]) sizes.observe(el);
  // Leaving Curve by keyboard, Back or sign-out can hide the panel directly.
  const hidden = new MutationObserver(() => { if (pop.hidden) close(); });
  hidden.observe(pop, { attributeFilter: ['hidden'] });
  window.addEventListener('pagehide', () => close(), { signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) close(); }, { signal });
  pop.addEventListener('focusin', update, { signal });
  document.addEventListener('pointerdown', e => {
    if (!pop.contains(e.target) && !button.contains(e.target)) close();
  }, { capture: true, signal });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || pop.hidden) return;
    const inside = pop.contains(document.activeElement) || document.activeElement === button;
    if (inside) e.preventDefault();
    close(inside);
  }, { signal });
  pop.scrollTop = 0;
  place();
  return {
    update,
    stop() {
      listeners.abort();
      sizes.disconnect(); hidden.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
      pop.removeAttribute('popover');
      if (original === null) pop.removeAttribute('style');
      else pop.setAttribute('style', original);
    },
  };
}

export function initHistoryControls({ schedule }) {
  const legend = $('#histLegend');
  if (legend) legend.onclick = e => {
    const key = e.target.closest('button[data-line-desk]');
    if (!key || boardSession.signedOut()) return;
    chooseHistoryDesk(key.dataset.lineDesk, true);
    schedule('history-desks');
  };
  const button = $('#histCtl'), pop = $('#histControls'), form = $('#histAxisForm');
  if (!button || !pop) return;
  let placement;
  const close = (focus = false) => {
    placement?.stop();
    placement = null;
    pop.hidden = true; button.setAttribute('aria-expanded', 'false');
    if (focus) button.focus({ preventScroll: true });
  };
  button.addEventListener('click', () => {
    if (!pop.hidden) { close(); return; }
    if (!controlsActive(button)) return;
    syncAxisControls(true);
    pop.hidden = false; button.setAttribute('aria-expanded', 'true');
    placement = trackControls(button, pop, form, close);
  });
  const applied = () => { syncAxisControls(true); placement?.update(); schedule('history-axis'); };
  $('#histAxis')?.addEventListener('click', e => {
    const b = e.target.closest('[data-axis]');
    if (!b) return;
    const yAxis = historyAxis();
    if (b.dataset.axis !== 'custom') { yAxis.setAxisMode({ mode: b.dataset.axis }); applied(); return; }
    if (yAxis.get().mode !== 'custom') {
      // Custom starts from the range on screen, in whole euros.
      const shown = lastScale?.target ?? { lo: 0, hi: 1 }, lo = Math.floor(shown.lo), hi = Math.ceil(shown.hi);
      yAxis.setAxisMode({ mode: 'custom', min: lo, max: hi > lo ? hi : lo + 1 });
    }
    applied();
    $('#histAxisMin')?.focus({ preventScroll: true });
  });
  form?.addEventListener('submit', e => {
    e.preventDefault();
    const min = $('#histAxisMin'), max = $('#histAxisMax');
    const result = historyAxis().setAxisMode({ mode: 'custom', min: min.value, max: max.value });
    if (!result.ok) {
      markBound(min, result.field === 'min');
      markBound(max, result.field === 'max');
      setText($('#histAxisError'), result.error);
      (result.field === 'min' ? min : max).focus({ preventScroll: true });
      placement?.update();
      return;
    }
    // Both fields are valid again and show the bounds as read, the focused one included.
    for (const field of [min, max]) markBound(field, false);
    min.value = typedBound(result.choice.min); max.value = typedBound(result.choice.max);
    applied();
  });
}

function capturedHtml(desk) {
  const backfill = desk?.backfill;
  const captured = backfill?.capturedSubtotal;
  if (!captured) return '';
  const points = Array.isArray(captured.points) ? captured.points : [];
  const currency = captured.realizedPnl?.currency ?? points[0]?.realizedPnl?.currency;
  const cur = /^[A-Z]{3}$/.test(currency) ? currency : null;
  // Don't join the two sides of an invalid point or mix currencies on
  // one scale. The independent subtotal and coverage can still be shown.
  const pts = points.map(p => ({ x: validInstant(p?.at) ? Date.parse(p.at) : NaN, v: amountOf(p?.realizedPnl) }));
  const total = cur && amountOf(captured.realizedPnl) !== null ? decimalUnits(captured.realizedPnl.amount) : null;
  let chart = '';
  if (cur && pts.length && pts.every((p, i) => Number.isFinite(p.x) && Number.isFinite(p.v) && points[i].realizedPnl.currency === cur)) {
    const W = 320, H = 96, xs = pts.map(p => p.x), vs = pts.map(p => p.v).concat(0);
    const lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1, t0 = Math.min(...xs), t1 = Math.max(...xs);
    const cx = x => 10 + (t1 === t0 ? (W - 20) / 2 : (x - t0) / (t1 - t0) * (W - 20)), cy = v => 8 + (hi - v) / span * (H - 16);
    const last = pts[pts.length - 1].v, color = last < 0 ? 'var(--loss)' : last > 0 ? 'var(--gain)' : 'var(--ink-3)';
    const tint = last < 0 ? 'loss' : 'gain';
    const firstMoney = decimalUnits(captured.points[0].realizedPnl.amount), lastMoney = decimalUnits(captured.points.at(-1).realizedPnl.amount);
    chart = `<svg class="capt" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" data-zero="1" data-ylo="${lo}" data-yhi="${hi}" role="img" aria-label="Captured J results in ${cur === 'USD' ? 'dollars' : esc(cur)}: from ${money(firstMoney, cur, true)} to ${money(lastMoney, cur, true)}"><defs><linearGradient id="ga-capt" x1="0" y1="${last < 0 ? 1 : 0}" x2="0" y2="${last < 0 ? 0 : 1}"><stop offset="0" style="stop-color:var(--${tint});stop-opacity:.22"/><stop offset="1" style="stop-color:var(--${tint});stop-opacity:0"/></linearGradient></defs><line x1="0" x2="${W}" y1="${cy(0).toFixed(1)}" y2="${cy(0).toFixed(1)}" stroke="var(--line-2)" vector-effect="non-scaling-stroke"/>${pts.length > 1 ? `<path d="M${pts.map(p => `${cx(p.x).toFixed(1)} ${cy(p.v).toFixed(1)}`).join(' L')} L${cx(pts[pts.length - 1].x).toFixed(1)} ${cy(0).toFixed(1)} L${cx(pts[0].x).toFixed(1)} ${cy(0).toFixed(1)} Z" fill="url(#ga-capt)"/><polyline points="${pts.map(p => `${cx(p.x).toFixed(1)},${cy(p.v).toFixed(1)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="1.8" vector-effect="non-scaling-stroke"/>` : `<circle cx="${cx(pts[0].x)}" cy="${cy(pts[0].v)}" r="3" fill="${color}"/>`}</svg>`;
  }
  const curWord = cur === 'USD' ? 'dollars' : cur === 'EUR' ? 'euros' : cur ?? 'original currency';
  const span = (from, to) => !validInstant(from) || !validInstant(to) ? 'Not reported'
    : viennaDay(from) === viennaDay(to) ? `${dayDM(from)}, ${viennaTimeHM(from)} to ${viennaTimeHM(to)}` : `${dayDM(from)}, ${viennaTimeHM(from)} to ${dayDM(to)}, ${viennaTimeHM(to)}`;
  const count = n => Number.isSafeInteger(n) && n >= 0 ? n : '—';
  const coverage = backfill.coverage;
  const partial = backfill.status === 'COMPLETE' ? 'complete' : 'partial';
  return `<div class="sec-h small"><h2>${term('captured')}, ${partial}</h2><span class="sub">In ${curWord} · Separate scale · Excluded from euro totals</span></div>
    ${chart}
    <dl class="facts-dl">
      <dt>Captured result</dt><dd>${pl(total, cur)} from ${count(captured.executionCount)}${NB}fills and ${count(captured.commissionCount)}${NB}commissions</dd>
      <dt>How it is counted</dt><dd>${captured.method === 'captured-fifo-matched-roundtrips' ? 'Buys and sells matched, oldest first' : 'Not reported'}</dd>
      <dt>Covers</dt><dd>${span(captured.fromInclusive, captured.throughInclusive)}${captured.pointsTruncated ? ' · only part of the curve is kept' : ''}</dd>
      <dt>Record checked</dt><dd>${span(coverage?.fromInclusive, coverage?.toExclusive)} · ${count(coverage?.gapCount)} gap${coverage?.gapCount === 1 ? '' : 's'}</dd>
      <dt>Currency</dt><dd>Kept in ${curWord}${cur === 'EUR' ? '' : ': no euro rate from that time is known'}</dd>
      <dt>Gaps in the record</dt><dd>${count(backfill.missingOpeningLotCount)} opening purchase${backfill.missingOpeningLotCount === 1 ? '' : 's'} missing · ${count(backfill.orphanCommissionCount)} commission${backfill.orphanCommissionCount === 1 ? '' : 's'} without its trade</dd>
    </dl>`;
}

function bookkeepingHtml(ctx) {
  const data = ctx.feeds.data?.value;
  const desk = boardDesks(data).find(d => d?.id === 'j');
  if (!desk) return `<p class="empty-line">${icon('info')}<span>Waiting for J’s first update.</span></p>`;
  const acc = desk.accounting;
  const cell = ctx.states['desks.j.totalPnl'];
  const since = validInstant(acc?.periodStart) ? dayDM(acc.periodStart, NY) : null;
  const caption = stateCaption(cell, 'jacct', '');
  const result = exactCell(cell);
  const value = `${result !== null ? pl(result) : '<span class="muted">—</span>'}${caption ? ` <span class="cap" data-state="${cell?.state ?? 'not reported'}">· ${caption}</span>` : ''}`;
  return `<dl class="facts-dl">
      <dt>Counted from</dt><dd>${since ? `${since} (New York date)` : 'Not reported'}</dd>
      <dt>Method</dt><dd>${acc ? `${term('bookkeeping')} · Oldest purchase first, after fees` : 'Not reported'}</dd>
      <dt>Note</dt><dd>${acc?.detail ? esc(acc.detail) : 'No details reported.'}</dd>
      <dt>J ${since ? `since ${since}` : 'since start'}</dt><dd class="jtotal">${value}</dd>
    </dl>${capturedHtml(desk)}`;
}

const EVENT_ICON = { state: 'work', action: 'work', learning: 'learning', issues: 'warn' };
const EVENT_WORD = { state: 'state', action: 'what it does', learning: 'learning', issues: 'problem' };
function eventsHtml(ctx) {
  const list = ctx.events.recent();
  if (!list.length) return `<li class="ev-empty"><span class="ev">${icon('info')}</span><div>${ctx.events.baseline() ? 'Baseline recorded. No desk changes yet.' : 'Waiting for the first snapshot.'}</div></li>`;
  return list.map(e => `<li><span class="ev">${icon(EVENT_ICON[e.kind] ?? 'info')}</span><div><div>${esc(e.summary)}</div><div class="m">${dayDDM(e.snapshotAt)}, ${viennaTimeHM(e.snapshotAt)} · ${LABEL[e.deskId] ?? esc(e.deskId)} · ${EVENT_WORD[e.kind] ?? esc(e.kind)} · ${esc(e.sourceLabel)}</div></div></li>`).join('');
}

const hatch = '<svg viewBox="0 0 22 10" aria-hidden="true"><defs><pattern id="ht-lg" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="4" stroke="var(--ink-3)" stroke-width="1.2"/></pattern></defs><rect x="1" y="0.5" width="20" height="9" rx="2" fill="url(#ht-lg)"/></svg>';
const lineKeys = DESK_IDS.map(id => `<button type="button" data-line-desk="${id}" aria-controls="histChart"
  style="padding-inline:8px"><span class="lg">${swatch(`var(--desk-${id})`, '', 2.4)}${LABEL[id]}</span>${icon('ring')}</button>`).join('');
// Leave space for the glossary's enlarged touch targets when it wraps below the keys.
const legendHtml = `<span class="seg" role="group" aria-label="Show desk lines" style="gap:4px">${lineKeys}</span>
  <span style="display:inline-flex;flex-wrap:wrap;gap:inherit;padding-block:10px">
    <span class="lg">${swatch('var(--est)', '5 4', 1.6)}${term('estimate')}</span><span class="lg">${hatch}${term('nodata')}</span>
  </span>`;

export function renderHistory(ctx) {
  patch($('#histDesks'), deskPicker(HS.desks, 'hdesk'));
  for (const b of $$('#histMeasure [data-measure]')) setAttrs(b, { 'aria-pressed': b.dataset.measure === HS.measure });
  // Keep the keys and glossary anchors in place through selection changes and refreshes.
  patch($('#histLegend'), legendHtml);
  for (const key of $$('#histLegend [data-line-desk]')) {
    const shown = HS.desks.includes(key.dataset.lineDesk);
    setAttrs(key, { 'aria-pressed': shown });
    setAttrs($('line', key), { 'stroke-opacity': shown ? 1 : 0.78, 'stroke-width': shown ? 2.4 : 2 });
    setAttrs($('use', key), { href: shown ? '#i-ok' : '#i-ring' });
  }
  patch($('#histCompareSize'), compareSizing());
  const hint = $('#histHint');
  patch(hint, chartHintHtml());
  if (hint && chartHintSeen() && hint.getAttribute('data-seen') === null) hint.setAttribute('data-seen', '');
  syncAxisControls();
  const cell = ctx.states.history;
  const cols = columnsOf(cell);
  const moved = patch($('#histStatus'), statusLine(cell));
  let pressed = HS.view ? null : HS.preset;
  if (Number.isFinite(Date.parse(ctx.now))) {
    const endAt = Date.parse(ctx.now), range = keptRange(cols, endAt), bounds = resolveView(range, HS);
    pressed = windowPreset(range, bounds, HS.preset);
    setText($('#histSub'), chartScope(cols, bounds, endAt, pressed));
    patch($('#histCompare'), compareLine(cols, bounds, endAt).html);
    patch($('#histDrawdown'), drawdownHtml(cell, bounds, endAt));
    renderWindowSummaries(cell, bounds, endAt);
    // Named over everything kept and every desk, so switching desks or the
    // window never moves the lines below.
    const excluded = basisNotice(cols, DESK_IDS, range, endAt);
    setText($('#histBasis'), excluded.length ? `This chart shows comparable records for ${excluded.map(id => LABEL[id]).join(' and ')}. Older records on another bookkeeping basis stay in the history file.` : '');
    const thin = thinnedOf(cell);
    setText($('#histThin'), thin !== null && thin > range[0] ? `Fewer readings are stored before ${when(Math.min(thin, endAt))}. Solid lines show continuous reporting. Check hatched gaps for “coverage unknown”.` : '');
  } else {
    setText($('#histSub'), chartScope());
    patch($('#histCompare'), esc('Waiting for the board clock to compare desks.'));
    patch($('#histDrawdown'), drawdownHtml(cell));
    renderWindowSummaries();
    setText($('#histBasis'), '');
    setText($('#histThin'), '');
  }
  for (const b of $$('#histRange button')) setAttrs(b, { 'aria-pressed': b.dataset.range === pressed });
  for (const follow of $$('[data-follow]')) setAttrs(follow, { 'aria-pressed': HS.follow });
  patch($('#jAcct'), bookkeepingHtml(ctx));
  patch($('#events'), eventsHtml(ctx));
  return { redraw: moved };
}
