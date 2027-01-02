// Results: the period switch and the desk switch drive every number, all
// from the closed-trade record (results v2) by spec r3 §4.2: the hero with
// its result-so-far chart, eight tiles, By desk, the calendar and a day's
// trades, laid out as the approved board design. Before a valid push arrives
// Results shows its existing unavailable state: dashes, never a zero or an
// estimate.
import { $, $$, icon, term, deskMark, deskPicker, inlineMark, swatch, patch, bn, pl, st, symBadge, ageSpan, statePhrase, openDialog } from './ui.js';
import { TERMS } from './terms.js';
import { esc, eur, digits, pct, money, isZero, tone, MINUS, NB, viennaTimeHM, age, quantity, currencySymbol } from './format.js';
import { cellReason, STALE_AFTER_S } from './health.js';
import { drawChart, eurAxis } from './chart.js';
import { decimalUnits, divRound, UNIT } from './contracts/decimal.mjs';
import { basisKey, rowAt } from './history-model.js';
import { percentHtml } from './desk.js';
import { exactCell } from './performance.js';
import { outageValue, trustedCurrent } from './board-state.js';
import * as M from './results-model.js';

export { periodOf } from './results-model.js';
const DESKS = M.DESK_IDS;
const LABEL = { j: 'J', joe: 'Joe', joel: 'Joel' };
const KEEP_FLOOR = ['SXR8', 'TSLA'];
// The anchor, the selected day and the shown month follow the board's today
// (its clock can arrive after the first render) until the user moves them.
export const RS = { period: 'week', anchor: null, sel: null, desk: 'all', cal: null, moved: false };

// Keep both panels mounted so switching views preserves their controls and disclosures.
export function showResultsView(curve) {
  $('#resultsSummary').hidden = $('#summarySub').hidden = curve;
  $('#resultsCurve').hidden = $('#histSub').hidden = !curve;
  for (const b of $$('#resultsViews button')) b.setAttribute('aria-pressed', String(b.dataset.view === (curve ? 'curve' : 'summary')));
}

// Before the server's clock is known Results labels its calendar by this
// browser's date; no number is shown without a clock, so none depends on it.
// All instant-derived keys use the index's padded, era-aware conversion.
// Calendar keys use M.dateKey/addDays, sharing that same canonical form.
const dateKeyAt = instant => M.viennaDate(instant);
export const resultsToday = now => dateKeyAt(Date.parse(now ?? new Date().toISOString()));

// The record, its state and everything the numbers need from the snapshot:
// each desk's money now (only a current value, never a retained one), the
// basis it is on, and History's observations with their bases.
export function resultsView(ctx) {
  const today = resultsToday(ctx.now);
  const cell = ctx.states.results;
  let ix = cell?.value?.index ?? null, reason = cell?.reason ?? (cell?.value ? null : 'feed_not_received');
  // The accepted kept-holdings policy wins: a record that still trades a kept
  // symbol is not authoritative, so nothing is derived from it.
  const keep = [...new Set([...KEEP_FLOOR, ...(ctx.feeds['fleet-config']?.value?.desks?.keep ?? [])])];
  if (ix && M.keptInRecord(ix, keep).length) { ix = null; reason = 'source_not_authoritative'; }
  const todayUnits = DESKS.map(id => exactCell(ctx.states[`desks.${id}.equity`]));
  const moneyCells = DESKS.map(id => ctx.states[`desks.${id}.equity`]);
  const desksNow = ctx.feeds.data?.value?.desks;
  const current = Object.fromEntries(DESKS.map((id, i) => [id, todayUnits[i] === null || !Array.isArray(desksNow) ? null : desksNow.find(d => d?.id === id) ?? null]));
  const nowMs = ctx.now ? Date.parse(ctx.now) : null, cols = ctx.feeds.history?.value?.columns ?? null;
  const positionsCell = ctx.states.positions;
  // A current contribution note needs current, nonzero desk holdings. Retained
  // observations stay on Desk with their own age/reason, outside this claim.
  const positions = positionsCell?.state === 'fresh' && !outageValue(positionsCell)
    ? (positionsCell.value ?? []).filter(p => p.scope === 'stage0' && DESKS.includes(p.desk) && !keep.includes(p.symbol)
      && p.quantity != null && decimalUnits(p.quantity) !== 0n) : [];
  return { today, clock: Boolean(ctx.now), cell, ix, reason, trackingStart: ix?.meta.trackingStart ?? null, todayUnits, moneyCells, nowMs, cols,
    cuts: M.basisCuts(cols, current, nowMs), basis: DESKS.map(id => (current[id] ? basisKey(current[id]) : '')).join('|'), positionsCell, positions };
}

// With no record to retain, expiry explains the unavailable placeholder once,
// before the shell freezes it. A populated Results document stays untouched.
export function explainResultsSignIn(ctx) {
  if (ctx.feeds.results?.value || ctx.states.results?.value) return;
  const sentence = $('#rheroL .say');
  if (sentence) sentence.textContent = `Results are unavailable: ${cellReason('auth_required')}.`;
}

// ---------- What the controls change (app.js) ----------
// The selected day always lies inside the shown period (All takes any day),
// so one date names both and a link restores exactly what was shown. Days
// still ahead are not selectable, as the stepper stops at today. A user's
// own change also drops a link that is still waiting (below).
export function stepPeriod(dir, view) {
  pendingRoute = null;
  RS.anchor = RS.sel = M.stepAnchor(RS.period, RS.anchor, dir, view.today, view.trackingStart);
  RS.cal = M.ymOf(RS.anchor);
  RS.moved = true;
}

// Day, Week and Month show the one that contains the selected day. This year
// is this calendar year, as its tab says (an earlier year comes only from a
// link or a day of that year), so a day of another year gives way to today.
// All holds every day.
function setPeriod(period, today) {
  const sel = RS.sel ?? today;
  RS.period = period;
  if (period === 'ytd' && M.ymOf(sel)[0] !== M.ymOf(today)[0]) {
    RS.anchor = RS.sel = today; RS.cal = M.ymOf(today); RS.moved = false;
    return;
  }
  RS.anchor = period === 'all' ? today : sel;
}

export function choosePeriod(period, view) {
  pendingRoute = null;
  setPeriod(period, view.today);
}

export function chooseDesk(desk) {
  if (desk !== 'all' && !DESKS.includes(desk)) return;
  pendingRoute = null;
  RS.desk = desk;
}

// Returns whether the day became the selected one: a link can name every
// day the calendar lets you select, and nothing after today.
export function selectDay(k, view) {
  if (!k || M.compareDates(k, view.today) > 0 || M.compareDates(k, M.firstStep(view.trackingStart)) < 0) return false;
  pendingRoute = null;
  RS.sel = k;
  // The period follows the day: Day that day, Week and Month the ones that
  // contain it, This year its calendar year. All keeps the whole record.
  if (RS.period !== 'all') RS.anchor = k;
  RS.moved = k !== view.today;
  return true;
}

export function showMonth(dir) {
  pendingRoute = null;
  const [y, m] = RS.cal;
  RS.cal = dir < 0 ? (m ? [y, m - 1] : [y - 1, 11]) : (m === 11 ? [y + 1, 0] : [y, m + 1]);
  RS.moved = true;
}

// ---------- Deep links (README: Results deep links) ----------
// A link from outside waits until the record's tracking start and the server's
// date are known: a cold load starts before either, and the browser's date
// or a fallback start could reject a valid link. Then it is checked and
// applied once. A newer address replaces it, even one that names nothing;
// a user's change drops it. Returns whether a link waits.
let pendingRoute = null;
export function requestResultsRoute(query) {
  const route = M.parseResultsRoute(query);
  pendingRoute = route.period || route.date || route.desk ? query : null;
  return pendingRoute !== null;
}
export const resultsRoutePending = () => pendingRoute !== null;
export function settleResultsRoute(view) {
  if (pendingRoute === null || !view.clock || !view.ix) return false;
  const query = pendingRoute;
  pendingRoute = null;
  return applyResultsRoute(query, view);
}

// A link sets what it names. Each missing or invalid part keeps the current
// view, which on a fresh page is This week, today and All desks; a date after
// today or before the first step is invalid too. Returns whether it applied.
export function applyResultsRoute(query, view) {
  const route = M.parseResultsRoute(query), today = view.today;
  const date = route.date && M.compareDates(route.date, today) <= 0 && M.compareDates(route.date, M.firstStep(view.trackingStart)) >= 0 ? route.date : null;
  if (!route.period && !route.desk && !date) return false;
  if (route.desk) RS.desk = route.desk;
  if (date) {
    // The date becomes the selected day and the period the one that contains
    // it (an earlier calendar year too); a link to today keeps following the
    // board's today.
    RS.period = route.period ?? RS.period;
    RS.anchor = RS.period === 'all' ? today : date;
    RS.sel = date;
    RS.cal = M.ymOf(date);
    RS.moved = date !== today;
  } else if (route.period) setPeriod(route.period, today);
  return true;
}

// The view as its canonical link: the period, the selected day (which lies
// inside it) and the desk.
const summaryLink = date => `#results?${M.resultsRoute({ period: RS.period, date, desk: RS.desk })}`;
export function resultsUrl(view) {
  return summaryLink(RS.sel ?? RS.anchor ?? view.today);
}

// Neither the browser's day nor the stepper's fallback year is a jump bound.
function dateJumpBounds(view) {
  if (resultsRoutePending() || !view?.clock || !view.ix || !view.trackingStart || !view.today) return null;
  const min = M.firstStep(view.trackingStart), max = view.today;
  return M.compareDates(min, max) <= 0 ? { min, max } : null;
}

function dateJumpUrl(date, bounds) {
  if (!bounds || resultsRoutePending() || !date || M.parseResultsRoute(`date=${date}`).date !== date) return null;
  if (M.compareDates(date, bounds.min) < 0 || M.compareDates(date, bounds.max) > 0) return null;
  return summaryLink(date);
}

function todayJumpUrl(bounds) {
  if (!bounds || !RS.sel || !RS.cal) return null;
  const [year, month] = M.ymOf(bounds.max);
  const browsing = RS.cal[0] !== year || RS.cal[1] !== month;
  return browsing || M.compareDates(RS.sel, bounds.max) < 0 ? dateJumpUrl(bounds.max, bounds) : null;
}

const D = '<span class="bn muted">—</span>';
const deskSet = () => (RS.desk === 'all' ? DESKS.slice() : [RS.desk]);
const whoOf = desks => (desks.length === 3 ? 'All desks' : LABEL[desks[0]]);
// A signed amount that never wraps or parts from its sign, coloured by its sign.
const signed = u => (isZero(u) ? `<span class="nw">${money(0)}</span>` : `<span class="nw ${u > 0n ? 'gain' : 'loss'}">${eur(u, true)}</span>`);
const names = ids => (ids.length === 1 ? LABEL[ids[0]] : `${ids.slice(0, -1).map(d => LABEL[d]).join(', ')} and ${LABEL[ids[ids.length - 1]]}`);
// Money text is formatted from exact units (BigInt), never from a Number.
const absUnits = u => (u < 0n ? -u : u);

// A calendar amount in its cell's room, from exact units and rounded once.
// Desktop (also the week column): "4,10", "123", "12k", "1,2M" … "9e15";
// phones: "1", "4,1", "123", "1k", "1,2k", "12k", "1M", "0,1M" … "9e15",
// with no trailing ",0", the scaled forms a step smaller. Rounded phone zero
// has no sign. Phone cells omit the arrow; the exact amount is in the label
// and the day's trades. Desktop and the week column retain their arrows.
const SCALES = [['k', 3], ['M', 6], ['B', 9], ['T', 12]];
export function calAmount(u, phone = false) {
  const a = absUnits(u), at = (exp, d) => divRound(a * 10n ** BigInt(d), 10n ** BigInt(exp) * UNIT);
  const one = m => phone && m % 10n === 0n ? `${m / 10n}` : `${m / 10n},${m % 10n}`;
  if (phone ? at(0, 1) < 100n : at(0, 2) < 10000n) return { text: phone ? one(at(0, 1)) : digits(u), cls: '' };
  if (at(0, 0) < (phone ? 1000n : 10000n)) return { text: digits(at(0, 0) * UNIT, 0), cls: '' };
  // From here on: a unit with at most two (phones) or three digits, one decimal below 10.
  for (const [unit, exp] of SCALES) {
    if (!phone && exp === 3) { if (at(3, 0) < 1000n) return { text: `${at(3, 0)}k`, cls: '' }; continue; }
    if (at(exp, 1) < 100n) return { text: `${one(at(exp, 1))}${unit}`, cls: phone ? (exp === 3 ? 'sc' : 'sx') : '' };
    if (at(exp, 0) < (phone ? 100n : 1000n)) return { text: `${at(exp, 0)}${unit}`, cls: phone ? (exp === 3 ? 'sc' : 'sx') : '' };
  }
  // Past a thousand (phones: a hundred) trillion: its leading digit and power of ten.
  let e = String(a / UNIT).length - 1, n = at(e, 0);
  if (n >= 10n) n = at(++e, 0);
  return { text: `${n}e${e}`, cls: phone ? 'sx' : '' };
}
const calHtml = (u, phone) => {
  if (isZero(u)) return `<span class="pl">${phone ? '0' : '0,00'}</span>`;
  const { text, cls } = calAmount(u, phone);
  if (phone && text === '0') return '<span class="pl">0</span>';
  return `<span class="pl${cls ? ` ${cls}` : ''}">${phone ? '' : icon(u > 0n ? 'up' : 'down')}${u < 0n ? MINUS : '+'}${text}</span>`;
};
const plain = u => calHtml(u, false);
const compact = u => calHtml(u, true);
const plural = (n, word) => `${n}${NB}${word}${n === 1 ? '' : 's'}`;
const signedWord = u => (isZero(u) ? 'Flat' : u > 0n ? `Up ${eur(absUnits(u))}` : `Down ${eur(absUnits(u))}`);
const startText = ts => (ts ? `${M.fmtDM(ts)} ${M.ymOf(ts)[0]}` : 'their first trading day');
// A change of bookkeeping basis, said as such.
const cutText = cut => `${names(cut.desks)}’s bookkeeping basis changed on ${M.fmtDDM(dateKeyAt(cut.at))}`;

const missingDay = (ix, k, desks) => ix?.missingDays?.has(k) && M.dayResult(ix, k, desks).count > 0;
const missingDayText = k => `Stale: daily summary missing for ${M.fmtDay(k)}`;
const PARTIAL_REASON = M.PARTIAL_REASON;
const partialDay = (view, k) => M.compareDates(k, view.today) < 0 && view.ix?.partialDays?.has(k);
const partialHint = count => count ? ` ${st('warn', `incl. ${count} partial day${count === 1 ? '' : 's'}`)}` : '';
// One warning slot, with a missing summary taking priority over partial coverage.
function dayWarning(view, k, desks) {
  if (M.compareDates(k, view.today) >= 0) return null;
  if (missingDay(view.ix, k, desks)) return { label: 'Stale', text: missingDayText(k), note: 'Daily summary missing.' };
  if (partialDay(view, k)) {
    const reason = M.partialReasonLabel(view.ix.partialDetails?.get(k));
    return M.compareDates(k, M.addDays(view.today, -2)) <= 0
      ? { label: 'Stale', text: `Stale: still incomplete; ${reason}`, note: PARTIAL_REASON }
      : { label: 'Partial', text: `Partial: this day's record is incomplete. ${reason}`, note: PARTIAL_REASON };
  }
  return null;
}

// The context every number of one render shares (the model builds it).
const numbers = (view, per, desks) => M.moneyContext(view.ix, view, per, desks);

// The 1 s tick changes nothing here but ages: Results is rebuilt only when
// its inputs change (record, snapshot money, History, the controls, the width).
let last = null;
let feeTable = null;
let tradeRequest = null;
// Keep the page across a resize, but release the old index with the chart.
const feePage = { key: null, number: 0, hit: null };
export const forgetResults = () => { last = feeTable = tradeRequest = null; };

export function renderResults(ctx) {
  const view = resultsView(ctx);
  const { today, ix } = view;
  if (!RS.moved || !RS.anchor) { RS.anchor = RS.sel = today; RS.cal = M.ymOf(today); }
  // A waiting link applies against the authoritative today and tracking start.
  settleResultsRoute(view);
  const tradeStatus = feeProblem(view), feesOpen = $('#symbolFees')?.open;
  // An unchanged History may contain rows ahead of the board clock. Redraw
  // when one becomes visible, even if the snapshot's equity hasn't changed.
  const visibleRows = view.cols && view.clock ? rowAt(view.cols, Math.floor(view.nowMs) + 1) : 0;
  const sig = [ix, view.cols, visibleRows, view.reason, view.cell?.state, today, tradeStatus, feesOpen, view.todayUnits.join(), view.moneyCells.map(c => c?.reason).join(), view.basis, view.positions.map(p => `${p.desk}|${p.symbol}|${p.company}|${p.openedAt}`).join(),
    JSON.stringify(RS), $('#curve').clientWidth, $('#daySheet')?.open];
  // While a link waits, the address keeps it (app.js writes nothing).
  const address = () => (pendingRoute === null ? resultsUrl(view) : '');
  // The clock can arrive with the very same day as the browser fallback.
  syncDateJump?.(view);
  if (last && sig.every((v, i) => v === last[i])) { renderStatus(view); return address(); }
  // A failed render may have patched only some panels. Retry on the next tick.
  if (!last) feeTable = tradeRequest = null;
  last = null;
  const per = M.periodOf(RS.period, RS.anchor, today, view.trackingStart);
  const desks = deskSet();
  $$('#periodSeg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.period === RS.period)));
  patch($('#deskSeg'), deskPicker(desks, 'desk'));
  // The stepper label keeps one width: its widest forms sit invisibly in the same cell.
  patch($('#perLabel'), `<span class="cur">${esc(per.lab)}</span>${['Last week · 28 Sep – 4 Oct', 'This week · 28 Sep – 4 Oct', 'Last month · September', 'Yesterday · Wed 30 Sep', 'All time · since 30 Sep'].map(t => `<span aria-hidden="true">${t}</span>`).join('')}`);
  const stepable = ['day', 'week', 'month'].includes(RS.period);
  $('#prevPer').disabled = !stepable || M.compareDates(per.start, M.firstStep(view.trackingStart)) <= 0;
  $('#nextPer').disabled = !stepable || M.compareDates(per.end, today) >= 0;
  $('#bdTitle').textContent = `By desk · ${per.head}`;
  patch($('#summarySub'), 'Paper · EUR after fees · Vienna time');
  patch($('.calcard')?.previousElementSibling?.querySelector('.sub'), 'Closed trades · select a day for details');
  const mctx = ix ? numbers(view, per, desks) : null;
  const R = ix ? M.rollup(ix, per, desks, mctx) : null;
  renderHero(view, per, desks, R);
  renderTiles(R);
  const problem = tradeStatus || tradePeriodProblem(view, per);
  renderTradeReports(view, per, desks, problem);
  renderSymbolFees(view, per, desks, feesOpen ? problem : null);
  renderBreakdown(view, per, desks, ix ? DESKS.map(d => M.rollup(ix, per, [d], numbers(view, per, [d]))).concat(desks.length === 3 ? [R] : [M.rollup(ix, per, DESKS, numbers(view, per, DESKS))]) : null);
  renderCalendar(view, per, desks);
  renderStatus(view);
  renderCurve(view, per, desks, R, mctx);
  last = sig;
  return address();
}

const cutSentence = (phrase, cut) => `No result ${phrase}: ${cutText(cut)}, and a change of basis is not a gain or a loss.`;
const unknownSentence = (phrase, when) => `The result ${phrase} is not known yet: the desks’ money ${when} is not available.`;
const missingCloseSentence = (phrase, date) => `The result ${phrase} cannot be established: no exact desk close was reported or recorded for ${M.fmtDDM(date)}.`;
const missingBoundary = R => R.units.startE === null ? M.addDays(R.start, -1) : R.end;
function heroSentence(view, per, R, partialDays) {
  if (!view.ix) return `Results are unavailable: ${cellReason(view.reason)}.`;
  if (R.cut) return cutSentence(per.phrase, R.cut);
  if (R.empty) return `No trades${partialDays ? ' recorded' : ''} ${per.phrase}. Paper results start on ${startText(view.trackingStart)}.`;
  if (R.net === null) {
    const missing = missingBoundary(R);
    return missing === view.today ? unknownSentence(per.phrase, 'now') : missingCloseSentence(per.phrase, missing);
  }
  return `${signedWord(R.units.net)} ${per.phrase}.`;
}

// The two explanations can outgrow the three-line sentence row (a change of
// basis across all three desks, an unknown result on a past date). Their
// widest forms sit invisibly in the same cell, so the split starts below the
// longest copy of that state wherever it shows: nothing overlaps, and
// switching period or desk within the state moves nothing. Widest forms:
// all three desks, a Wednesday in May (the widest weekday and month), and
// each of the widest period phrases (an older week, a month of another year,
// a past day), whose line breaks differ.
const WIDE_DATE = `Wed 27${NB}May`;
const WIDE_PHRASES = [`in the week of 25${NB}May`, 'in September 2025', `on ${WIDE_DATE}`];
const WIDE_CUT = { desks: DESKS, at: Date.parse('2026-05-27T12:00:00.000Z') };
const SENTENCE_RESERVE = {
  cut: WIDE_PHRASES.map(phrase => cutSentence(phrase, WIDE_CUT)),
  unknown: WIDE_PHRASES.map(phrase => unknownSentence(phrase, `on ${WIDE_DATE}`)),
  missingClose: WIDE_PHRASES.map(phrase => missingCloseSentence(phrase, '2026-05-27')),
};
export const sentenceReserve = (view, R) => (!view.ix || !R ? [] : R.cut ? SENTENCE_RESERVE.cut
  : !R.empty && R.net === null ? SENTENCE_RESERVE[missingBoundary(R) === view.today ? 'unknown' : 'missingClose'] : []);

// The hero names what it shows (result, desks, period) above the figure, its
// percentage with the base it divides by, the sentence and the split. Each row
// keeps a fixed line box, so no sentence or amount moves another row.
export function renderHero(view, per, desks, R) {
  const none = !R || R.empty;
  // One quote: the percentage and the money it divides by. A second prefix
  // search would repeat the work periodPercent already does.
  const { percent, base } = M.periodQuote(view.ix, view, per, desks, R);
  const baseText = base === null ? '' : eur(base);
  const percentMarkup = percentHtml(percent);
  const percentDigits = percent === null ? 1 : digits(percent * UNIT / 100n, 2).length + (percent ? 1 : 0) + 2 + (baseText ? 4 + baseText.length : 0);
  const resultDigits = none || R.net === null ? 1 : eur(R.units.net, true).length;
  // Coverage qualifies a stated result, not an explanation of a missing one.
  const partialDays = view.ix && !R.cut && (R.empty || R.net !== null) ? M.countPartialDays(view.ix, per, view.today) : 0;
  const sentence = heroSentence(view, per, R, partialDays), reserve = sentenceReserve(view, R);
  patch($('#rheroL'), `
    <div class="hero-k">${icon('results')}<span>${term('result')} · ${esc(whoOf(desks))} · ${esc(per.head)}</span></div>
    <div class="result-figure" role="group" aria-label="Period result" style="--result-digits:${resultDigits};--percent-digits:${percentDigits}">
      <div class="display">${none || R.net === null ? D : bn(R.units.net)}</div>
      <div class="period-percent-slot">${percentMarkup}${percent === null ? '' : ` <button type="button" class="term of" data-term="result">of <span class="nw">${esc(baseText)}</span></button><span class="vh">, the money at the period start</span>`}</div>
    </div>
    <p class="say">${esc(partialDays ? sentence.replace(/\.$/, '') : sentence)}${partialHint(partialDays)}</p>${reserve.length
      ? `<p class="say-size" aria-hidden="true">${reserve.map(copy => `<span>${esc(copy)}</span>`).join('')}</p>` : ''}
    <dl class="split">
      <dt>${term('closed')}</dt><dd>${none ? '—' : signed(R.units.realised)}</dd>
      <dt>${term('stillopen')}</dt><dd>${none || R.unreal === null ? '—' : signed(R.units.unreal)}</dd>
      <dt>${term('beforefees')}</dt><dd>${none ? '—' : signed(R.units.gross)}</dd>
      <dt>${term('fees')}</dt><dd class="num">${none ? '—' : `<span class="nw">${eur(-R.units.fees)}</span>`}</dd>
    </dl>`);
}

// For amounts too wide even on their own line, allow breaks only after
// thousands separators. Keep the sign and fractional digits attached.
const profileAmount = net => `<span class="${tone(net)}">${eur(net, true).replaceAll('.', '.<wbr>')}</span>`;
const wideAmount = net => absUnits(net) >= 1_000_000_000n * UNIT;
const tileAmount = net => wideAmount(net) ? profileAmount(net) : bn(net);
const size = html => Math.max(1, html.replace(/<[^>]*>/g, '').length);
// Span an extra auto row so a long caption can grow past the reserved lines
// without widening the grid or painting over the next card.
function tile(k, val, mean) {
  const wrap = val.includes('<wbr>');
  return `<article class="card tile" role="listitem" data-tile="${k}"${wrap ? ' style="grid-template-rows:auto auto auto"' : ''}>
  <div class="tile-top"><h3 style="text-wrap:balance">${TERMS[k][0]}</h3><button type="button" class="learn metric-info" data-term="${k}" data-learn="1" aria-expanded="false" aria-label="Learn about ${TERMS[k][0]}">${icon('info')}</button></div>
  <div class="tval" style="--characters:${size(val)}${wrap ? ';height:auto;white-space:normal;font-size:13px;line-height:18px;text-wrap:balance' : ''}">${val}</div>
  <p class="tmean" style="grid-row:3 / span 2;min-width:0;white-space:normal;overflow-wrap:anywhere;text-wrap:balance">${mean}</p>
</article>`;
}
// Two signed amounts share a tile: one line where there is room, else one
// line each (phones). Each part carries its own length for that case.
function two(a, b) {
  if (a.includes('<wbr>') || b.includes('<wbr>')) return `${a}<br><span class="sl">/</span>${b}`;
  return `<span class="pair-value" style="--characters:${size(a)}">${a}</span><span class="pair-value" style="--characters:${size(b) + 1}"><span class="sl">/</span>${b}</span>`;
}
const tradeName = t => `${esc(t.symbol)} (${LABEL[t.desk]})`;

// Best and worst day: one value and "only day" for a period with one trading
// day; else both, with their dates (equal days are two days, never one).
export function dayTile(R) {
  if (!R?.bestDay) return { val: D, mean: 'No trading day' };
  if (R.days === 1) return { val: tileAmount(R.bestDay.units), mean: `${M.fmtDDM(R.bestDay.date)} · only day` };
  return { val: two(tileAmount(R.bestDay.units), tileAmount(R.worstDay.units)), mean: `${M.fmtDDM(R.bestDay.date)} · ${M.fmtDDM(R.worstDay.date)}` };
}

// Only patch the contents so More stats keeps its open state and focus.
function renderTiles(R) {
  const values = R && tileValues(R);
  const cards = keys => keys.map(k => values ? tile(k, ...values[k]) : tile(k, D, 'Unavailable')).join('');
  patch($('#headlineTiles'), cards(M.HEADLINE_TILES));
  patch($('#moreTiles'), cards(M.MORE_TILES));
  // Explain the hero's scope or missing value without repeating its amount.
  const reason = !R ? 'Unavailable' : R.empty ? 'No change in this period' : R.cut ? 'Bookkeeping basis changed'
    : R.net === null ? 'The desks’ money is not available' : null;
  const note = reason ? `<span class="num">${D}</span> · ${reason}` : 'includes changes in open positions.';
  patch($('#periodResult'), `<span class="result-status">${term('result')} ${note}</span>
    <span style="display:block;text-wrap:balance">Calendar and reports show closed trades only. Weeks start Monday. Kept holdings are excluded.</span>
    <span style="display:block;text-wrap:balance">Prices stay in the trading currency. Fees and results use each trade’s Interactive Brokers exchange rate.</span>`);
}

function tileValues(R) {
  const decided = R.won + R.lost, u = R.units;
  const typical = R.avgWin === null && R.avgLoss === null ? D : two(R.avgWin === null ? '—' : tileAmount(u.avgWin), R.avgLoss === null ? '—' : tileAmount(u.avgLoss));
  const extremes = R.best || R.worst ? two(R.best ? tileAmount(R.best.units.net) : '—', R.worst ? tileAmount(R.worst.units.net) : '—') : D;
  const days = dayTile(R);
  return {
    // A valid record can have zero closes even when open positions moved.
    trades: [`<span class="num">${R.trades}</span>`,
      R.trades ? `${R.won} won · ${R.lost} lost${R.flat ? ` · ${R.flat} flat` : ''}` : 'No finished trades'],
    won: [R.winRate === null ? D : `<span class="num">${digits(R.winRate, 0)}</span><small>%</small>`, R.winRate === null ? 'Needs a win or loss' : `${R.won} of ${decided}${R.small ? ' · small sample' : ''}`],
    avgtrade: [R.expectancy === null ? D : tileAmount(u.expectancy), R.expectancy === null ? 'No finished trades'
      : isZero(u.expectancy) ? 'Break-even' : u.expectancy > 0n ? 'Average gain' : 'Average loss'],
    dip: [R.empty || R.dd === null ? D : tileAmount(u.dd), R.empty ? 'No change' : R.cut ? 'Bookkeeping basis changed' : R.dd === null ? 'Desk value unavailable'
      : R.dd === 0 ? 'No drop from peak' : `${pct(-R.ddPct, 2)} below the high point`],
    pf: [R.pf === null ? D : `<span class="num">${digits(R.pf)}</span>`, R.pf === null ? 'Needs a losing trade' : R.pf > 1 ? 'Gains exceed losses' : R.pf < 1 ? 'Losses exceed gains' : 'Roughly even'],
    typical: [typical, R.sizeRatio !== null ? `A win is ${digits(R.sizeRatio)} times a loss` : 'Needs a win and a loss'],
    besttrade: [extremes, R.best && R.worst ? `${tradeName(R.best)} · ${tradeName(R.worst)}` : R.best ? `${tradeName(R.best)} · no losing trade` : R.worst ? `No winning trade · ${tradeName(R.worst)}` : R.trades ? 'All trades were flat' : 'No finished trades'],
    bestday: [days.val, days.mean],
  };
}

// The trade reports need only the closed-trade record, even when the period
// result is unknown because a desk's equity close is missing or its basis changed.
function feeProblem(view) {
  if (!view.ix) return `Closed trades unavailable · ${cellReason(view.reason)}.`;
  if (!view.clock) return 'Waiting for the board clock.';
  if (Date.parse(view.ix.meta.receivedAt) > view.nowMs) return 'The trade report is ahead of the board clock.';
  if (view.cell.state === 'stale' || view.nowMs - M.reportCutoff(view.ix) >= STALE_AFTER_S * 1000)
    return 'Results are stale. Waiting for an updated trade report.';
  if (!trustedCurrent(view.cell)) return `Closed trades unavailable · ${cellReason(view.reason)}.`;
  return '';
}

function tradePeriodProblem(view, per) {
  if (M.compareDates(view.trackingStart, per.end) > 0 || M.compareDates(view.trackingStart, view.today) > 0)
    return `Trade tracking starts on ${M.fmtDay(view.trackingStart)}.`;
  if (M.compareDates(per.end, view.today) >= 0 && M.viennaDate(M.reportCutoff(view.ix)) !== view.today)
    return 'Waiting for today’s first trade report.';
  return '';
}

function tradeScope(desks, per, start, today) {
  // Use the same Vienna window as the report, even in a week that ends next year.
  const end = M.compareDates(per.end, today) > 0 ? today : per.end;
  const showYear = M.ymOf(start)[0] !== M.ymOf(end)[0];
  let label = per.lab;
  if (per.p === 'all' && showYear) label = `All time · since ${startText(start)}`;
  // A midyear start supersedes the period label's “since 1 Jan”.
  else if (per.p === 'ytd' && start !== per.start) label = `${M.ymOf(start)[0]} · tracked from ${M.fmtDM(start)}`;
  else if (start !== per.start) label += ` · tracking from ${M.fmtDay(start)}`;
  return { label: `${whoOf(desks)} · ${label}`, showYear };
}

const tradeGap = () => st('warn', 'Some trades may be missing. Only recorded trades are shown.', 'half');
const tradeReportKey = (per, desks, today) => [per.p, per.start, per.end, today, ...desks].join('|');

function renderTradeReports({ ix, today }, per, desks, problem) {
  const key = tradeReportKey(per, desks, today);
  if (!problem && tradeRequest?.ix === ix && tradeRequest.key === key) return;
  tradeRequest = problem ? null : { ix, per, desks, today, key };
  renderTradeReport('tradeProfile', 'Trade profile', M.tradeProfile, tradeProfileHtml, problem);
  renderTradeReport('symbolMovers', 'Best and worst symbols', M.symbolMovers, symbolMoversHtml, problem);
}

// Offer each disclosure with the first usable report. Keep it mounted
// through filter changes and outages, including the user's open state.
function renderTradeReport(id, label, read, html, problem) {
  let panel = $(`#${id}`);
  if (!panel) {
    const fees = $('#symbolFees');
    if (!fees || problem) return;
    fees.insertAdjacentHTML('afterend',
      `<details id="${id}" class="trade-report"><summary>${label}</summary><div class="card bdcard"></div></details>`);
    panel = $(`#${id}`);
    panel.ontoggle = () => drawTradeReport(panel, read, html);
  }
  if (problem) patch($('.card', panel), `<p>${esc(problem)}</p>`);
  else drawTradeReport(panel, read, html);
}

// Defer each scan until opened. A scope change while closed
// clears the previous values before the reader can see them again.
function drawTradeReport(panel, read, html) {
  if (!tradeRequest) return;
  const body = $('.card', panel);
  if (!panel.open) { patch(body, ''); return; }
  const { ix, per, desks, today } = tradeRequest;
  const report = read(ix, per, desks, today);
  const { label, showYear } = tradeScope(desks, per, report.start, today);
  patch(body, html(report, label, showYear));
}

function symbolMoversHtml({ symbols, best, worst, flat, incomplete }, scope) {
  const sample = symbols ? ` · ${plural(symbols, 'symbol')}` : '';
  const header = `<p class="trade-head"><strong style="text-wrap:balance">${esc(scope)}${sample}</strong></p>
    ${incomplete ? `<p>${tradeGap()}</p>` : ''}`;
  if (!symbols) return `${header}<p>No closed trades recorded.</p>`;
  const row = (label, r) => `<p class="trade-head"><span>${label} · <strong>${esc(r.symbol)}</strong></span>
    <span>${profileAmount(r.net)} · ${plural(r.count, 'trade')}</span></p>`;
  if (flat) return header + row('Flat', flat);
  if (!best && !worst) return `${header}<p>All symbols were flat.</p>`;
  return `${header}
    <div class="trade-head">
      ${best ? row('Best', best) : '<p>No winning symbols.</p>'}
      ${worst ? row('Worst', worst) : '<p>No losing symbols.</p>'}
    </div>`;
}

function tradeExtremesHtml({ best, worst }, showYear) {
  const row = (label, t) => {
    const date = showYear ? startText(t.date) : M.fmtDM(t.date);
    const closed = `${date}${NB}${viennaTimeHM(new Date(t.closedAt).toISOString())}`;
    return `<p><strong>${label}</strong> · ${tradeName(t)} · ${profileAmount(t.units.net)} · ${closed}</p>`;
  };
  return `<section class="trade-comparison trade-head" id="tradeExtremes" aria-label="Best and worst paper trades after fees, Vienna time">
    ${row('Best trade', best)}${row('Worst trade', worst)}
  </section>`;
}

function dailyCadenceHtml({ days, up, down, flat, best, worst, average }) {
  const counts = `${up}${NB}up · ${down}${NB}down${flat ? ` · ${flat}${NB}flat` : ''}`;
  const day = (label, d) => `<p><strong>${label}</strong> · ${M.fmtDay(d.date)} · ${profileAmount(d.net)} · ${plural(d.count, 'trade')}</p>`;
  return `<section class="trade-comparison" id="dailyCadence" aria-label="Trading days">
    <div class="trade-head"><h4>${plural(days, 'trading day')} · ${counts}</h4>
      <p>Average net per active day <strong>${profileAmount(average)}</strong></p></div>
    <div class="trade-head">${day('Best day', best)}${day('Worst day', worst)}</div>
  </section>`;
}

function sideSplitHtml({ long, short, unknown }) {
  const row = (label, { count, won, lost, flat, net }) => {
    const counts = `${won}${NB}won · ${lost}${NB}lost${flat ? ` · ${flat}${NB}flat` : ''}`;
    const result = count ? `${plural(count, 'trade')} · ${profileAmount(net)} net · ${counts}` : 'No trades recorded';
    return `<p><strong>${label}</strong> · ${result}</p>`;
  };
  return `<section class="trade-comparison trade-head" id="sideSplit" aria-label="Long vs Short">
    ${row('Long', long)}${row('Short', short)}
    ${unknown ? `<p>Side unknown for ${plural(unknown, 'trade')}.</p>` : ''}
  </section>`;
}

function deskWinRate({ won, lost, flat, winRate = M.winRate(won, lost) }) {
  if (winRate === null) return 'all flat';
  const roundedEndpoint = (winRate === 100 && lost > 0) || (winRate === 0 && won > 0);
  if (!flat && !roundedEndpoint) return `${winRate}${NB}% won`;
  const flats = flat ? `${flat}${NB}flat · ` : '';
  return `${flats}won${NB}${won}${NB}of${NB}${won + lost} (${winRate}%)`;
}

function deskBreakdownHtml(rows) {
  const row = r => `<p><strong>${LABEL[r.desk]}</strong> · ${plural(r.count, 'trade')} · ${deskWinRate(r)} · ${profileAmount(r.net)} net</p>`;
  return `<section class="trade-comparison trade-head" id="deskBreakdown" aria-label="Closed trades by desk, highest net after fees first">
    ${rows.map(row).join('')}
  </section>`;
}

function tradeOutcomesHtml({ avgWinCents, avgLossCents, winRun, lossRun }) {
  if (!winRun && !lossRun) return '<p id="tradeOutcomes">All trades were flat. No current streak.</p>';
  const amount = cents => profileAmount(cents * UNIT / 100n);
  const streak = winRun ? plural(winRun, 'win') : `${lossRun}${NB}${lossRun === 1 ? 'loss' : 'losses'}`;
  return `<p class="trade-head" id="tradeOutcomes">
    <span>${avgWinCents === null ? 'No wins' : `Average win ${amount(avgWinCents)}`}</span>
    <span>${avgLossCents === null ? 'No losses' : `Average loss ${amount(avgLossCents)}`}</span>
    <span>Current streak <strong>${streak}</strong></span>
  </p>`;
}

function feesOnWinsText({ count, won, flat, lost }) {
  if (!count) return 'No recorded wins before fees.';
  return `${plural(count, 'recorded win')} before fees. After fees, ${won}${NB}stayed profitable, ` +
    `${flat}${NB}finished flat and ${lost}${NB}became ${lost === 1 ? 'a loss' : 'losses'}.`;
}

function tradeProfileHtml({ count, small, incomplete, factor, best, worst, medianHoldMs, winStreak, lossStreak,
  outcomes, grossWins, tradeExtremes, cadence, sides, byDesk }, scope, showYear = false) {
  const sample = count ? ` · ${plural(count, 'closed paper trade')}${small ? ' · small sample' : ''}` : '';
  const header = `<p><strong>${esc(scope)}</strong>${sample}</p>${incomplete ? `<p>${tradeGap()}</p>` : ''}`;
  if (!count) return `${header}<p>No closed trades recorded.</p>`;
  const ratio = factor === null ? (best ? 'No losses' : worst ? 'No wins' : '—')
    : factor === 0n ? '&lt;0,01×' : `${digits(factor)}×`;
  const extreme = t => t ? `${profileAmount(t.units.net)} <small>${tradeName(t)}</small>` : '—';
  return `${header}
    <dl>
      <div><dt>${term('pf', 'Profit factor')}</dt><dd>${ratio}</dd></div>
      <div><dt>Median hold</dt><dd>${medianHoldMs === null ? '—' : holdDuration(medianHoldMs)}</dd></div>
      <div><dt>Largest win</dt><dd>${extreme(best)}</dd></div>
      <div><dt>Largest loss</dt><dd>${extreme(worst)}</dd></div>
      <div><dt>Longest win streak</dt><dd>${winStreak || '—'}</dd></div>
      <div><dt>Longest loss streak</dt><dd>${lossStreak || '—'}</dd></div>
    </dl>
    ${outcomes ? tradeOutcomesHtml(outcomes) : ''}
    <p>Streaks follow closing time. Flat trades neither break nor extend a streak.</p>
    <p id="feesOnWins">${esc(feesOnWinsText(grossWins))}</p>
    ${tradeExtremes ? tradeExtremesHtml(tradeExtremes, showYear) : ''}
    ${cadence ? dailyCadenceHtml(cadence) : ''}
    ${sides ? sideSplitHtml(sides) : ''}
    ${byDesk ? deskBreakdownHtml(byDesk) : ''}`;
}

const FEE_PAGE_SIZE = 8;
function renderSymbolFees(view, per, desks, problem) {
  if (problem === null && !feePage.key) return;
  if (problem !== '') {
    feeTable = null;
    feePage.key = null;
    resetFeeFind();
    $('#feePages').hidden = true;
    patch($('#feeReport'), problem ? `<p>${esc(problem)}</p>` : '');
    return;
  }
  // Only group the selected closes on demand. A quote refresh or paging
  // through symbols never needs to scan the record again.
  const key = tradeReportKey(per, desks, view.today) + '|' + view.trackingStart;
  if (feePage.key === key && feeTable?.ix === view.ix) return;
  const report = M.feesBySymbol(view.ix, per, desks, view.today);
  if (feePage.key !== key || report.rows.length <= FEE_PAGE_SIZE) resetFeeFind();
  if (feePage.key !== key) { feePage.key = key; feePage.number = 0; }
  feeTable = { ix: view.ix, scope: tradeScope(desks, per, report.start, view.today).label, report };
  if (report.rows.length > FEE_PAGE_SIZE && !$('#feeFind')) initFeeFind();
  // A refresh can change the ranking. Never follow a moving target or
  // mark the row that took its place.
  const { hit } = feePage;
  stepFeePage(0, hit && report.rows[hit.index]?.symbol === hit.symbol ? hit : null);
}

function resetFeeFind() {
  feePage.hit = null;
  $('#feeFind')?.remove();
}

function findFeeSymbol(rows, value) {
  const query = value.trim().toUpperCase();
  if (!query) return { error: 'Enter a symbol.' };
  const index = rows.findIndex(row => row.symbol.toUpperCase() === query);
  return index < 0 ? { error: 'No exact match in this report.' } : { index, symbol: rows[index].symbol };
}

function feeFeedback(message, invalid = false) {
  const field = $('#feeSymbol'), status = $('#feeFindStatus');
  if (invalid) field.setAttribute('aria-invalid', 'true');
  else field.removeAttribute('aria-invalid');
  status.className = invalid ? 'ctl-err' : 'ctl-note';
  const text = message || 'Full symbol · all pages';
  if (status.textContent !== text) status.textContent = text;
}

function feeControlsActive() {
  const panel = $('#symbolFees');
  return feeTable && panel.open && !document.hidden && !resultsRoutePending() && location.hash === summaryLink(RS.sel) &&
    !panel.closest('[hidden], [inert]') && panel.getClientRects().length && !$('dialog[open]');
}

function initFeeFind() {
  // Keep the field and its selection outside the table patch. No name or
  // form data: Enter and the touch button share one local submit handler.
  $('#feeReport').insertAdjacentHTML('beforebegin', `<form id="feeFind" autocomplete="off"
    style="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 8px;max-width:360px;margin:4px 0 12px">
    <div style="grid-column:1/-1;display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:2px 8px">
      <label class="ctl-h" for="feeSymbol">Find symbol</label>
      <span id="feeFindStatus" role="status" aria-atomic="true"></span>
    </div>
    <input class="inp" id="feeSymbol" type="search" enterkeyhint="search" autocomplete="off" autocorrect="off"
      spellcheck="false" aria-describedby="feeFindStatus" style="min-width:0;font-size:16px;scroll-margin-block:84px">
    <button class="btn" type="submit" style="min-width:64px;scroll-margin-block:84px">Find</button>
  </form>`);
  const form = $('#feeFind'), field = $('#feeSymbol');
  field.oninput = () => {
    if (!feePage.hit && !field.hasAttribute('aria-invalid')) return;
    if (!form.isConnected || !feeControlsActive()) return;
    if (feePage.hit) stepFeePage(0);
    else feeFeedback();
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (!form.isConnected || !feeControlsActive()) return;
    const hit = findFeeSymbol(feeTable.report.rows, field.value);
    if (hit.error) {
      if (feePage.hit) stepFeePage(0);
      feeFeedback(hit.error, true);
      field.focus();
      field.select();
      return;
    }
    stepFeePage(Math.floor(hit.index / FEE_PAGE_SIZE) - feePage.number, hit);
    // Leave the text field (and dismiss the phone keyboard) before scrolling.
    // Keep the finder in reach when it and the entire row fit together.
    const row = $('#feeMatch'), viewport = window.visualViewport;
    row.focus({ preventScroll: true });
    const top = $('#symbolFees').getBoundingClientRect().top - $('header.top').getBoundingClientRect().bottom - 12;
    const bottom = row.getBoundingClientRect().bottom - (viewport?.height ?? innerHeight) + $('.bottom-nav').offsetHeight + 12;
    if (bottom > (viewport?.offsetTop ?? 0) || row.getBoundingClientRect().top < $('header.top').getBoundingClientRect().bottom + 12)
      scrollBy(0, Math.max(top, bottom) - (viewport?.offsetTop ?? 0));
  };
}

function feeRow(row, hit) {
  const marker = hit ? ' id="feeMatch" aria-current="true" tabindex="-1" style="background:var(--accent-tint);outline:2px solid var(--focus);outline-offset:2px"' : '';
  return `<tr${marker}>
    <th scope="row">${esc(row.symbol ?? 'Total')} <span>${plural(row.count, 'trade')}</span></th>
    <td class="${tone(row.gross)}">${eur(row.gross, true)}</td>
    <td>${eur(-row.fees)}</td>
    <td class="${tone(row.net)}">${eur(row.net, true)}</td>
  </tr>`;
}

function feeReportHtml({ rows, total, incomplete }, scope, offset, hitIndex) {
  const notice = incomplete ? `<p id="feeGap">${tradeGap()}</p>` : '';
  const heading = `<p id="feeScope">Closed paper trades <span>${esc(scope)}</span></p>${notice}`;
  if (!rows.length) return `${heading}<p>No closed trades recorded.</p>`;
  return `${heading}
    <p id="feeOrder">Highest fees first. Totals use unrounded amounts for all symbols.</p>
    <table aria-labelledby="feeScope" aria-describedby="feeOrder${incomplete ? ' feeGap' : ''}">
      <thead><tr><th scope="col">Symbol</th><th scope="col">Gross</th><th scope="col">Fees</th><th scope="col">Net</th></tr></thead>
      <tbody>${rows.slice(offset, offset + FEE_PAGE_SIZE).map((row, i) => feeRow(row, offset + i === hitIndex)).join('')}</tbody>
      <tfoot>${feeRow(total)}</tfoot>
    </table>`;
}

export function stepFeePage(dir, hit = null) {
  if (!feeTable || (dir && !feeControlsActive())) return;
  const { report, scope } = feeTable, count = report.rows.length;
  const lastPage = Math.ceil(count / FEE_PAGE_SIZE) - 1;
  feePage.number = Math.max(0, Math.min(lastPage, feePage.number + dir));
  feePage.hit = hit;
  const offset = feePage.number * FEE_PAGE_SIZE;
  patch($('#feeReport'), feeReportHtml(report, scope, offset, hit?.index));
  $('#feePages').hidden = lastPage < 1;
  if (lastPage < 1) return;
  feeFeedback(hit && `Found ${hit.symbol} · ${hit.index + 1} of ${count}`);
  const prev = $('#prevFees'), next = $('#nextFees');
  const source = dir < 0 ? prev : next, focused = document.activeElement === source;
  prev.disabled = feePage.number === 0;
  next.disabled = feePage.number === lastPage;
  const range = `${offset + 1}–${Math.min(offset + FEE_PAGE_SIZE, count)} of ${count}`;
  if ($('#feeRange').textContent !== range) $('#feeRange').textContent = range;
  // Only Previous and Next step without a match. Find handles its own focus.
  if (dir && !hit) {
    if (focused && source.disabled) (source === prev ? next : prev).focus({ preventScroll: true });
    revealFeePage();
  }
}

function revealFeePage() {
  const { offsetTop = 0, height = innerHeight } = window.visualViewport ?? {};
  const top = Math.max(offsetTop, $('header.top').getBoundingClientRect().bottom) + 4;
  const bottom = Math.min(offsetTop + height, innerHeight - $('.bottom-nav').offsetHeight);
  const pager = $('#feePages').getBoundingClientRect(); // Includes space below the focus ring.
  if (pager.bottom > bottom) return scrollBy(0, pager.bottom - bottom);

  const table = $('#feeReport table'), first = table.tBodies[0].getBoundingClientRect().top;
  if (first >= top) return;
  // Include headings if they fit. On an unusually tall page protect the pager
  // and leave the reader free to scroll back through the rows.
  const earliest = pager.bottom - (bottom - top);
  const heading = table.getBoundingClientRect().top;
  const start = heading >= earliest ? heading : first >= earliest ? first : pager.top;
  if (start < top) scrollBy(0, start - top);
}

// Every desk and All desks on one scale; the row of the chosen desks is tinted.
function renderBreakdown(view, per, desks, rows) {
  const list = [...DESKS.map(d => ({ id: d, name: LABEL[d] })), { id: 'all', name: 'All desks' }];
  const who = r => `<div class="who">${r.id === 'all' ? '' : deskMark(r.id)}${r.name}</div>`;
  if (!rows) {
    patch($('#breakdown'), list.map(r => `
    <div class="brow${r.id === 'all' ? ' total' : ''}${RS.desk === r.id ? ' sel' : ''}" data-row="${r.id}">
      ${who(r)}
      <div class="track" role="img" aria-label="${r.name}: unavailable"><span class="z"></span></div>
      <div class="val"><span class="muted">—</span></div>
      <div class="facts">Unavailable</div>
    </div>`).join(''));
    return;
  }
  const max = Math.max(...rows.map(x => (x.net === null || x.empty ? 0 : Math.abs(x.net))), 0.01);
  patch($('#breakdown'), list.map((r, i) => {
    const x = rows[i], shown = !x.empty && x.net !== null, w = shown ? Math.abs(x.net) / max * 50 : 0;
    // Phones hide the facts column. Put the same trade details below the bar there.
    const facts = x.trades ? `${plural(x.trades, 'trade')} · ${deskWinRate(x)} · fees <span class="nw">${eur(x.units.fees)}</span>` : 'No trades';
    const bar = shown && Math.abs(x.net) >= 0.005 ? `<span class="b" data-v="${x.net}" style="${x.net > 0 ? `left:50%;width:${w.toFixed(3)}%` : `right:50%;width:${w.toFixed(3)}%`};background:${x.net > 0 ? 'var(--gain)' : 'var(--loss)'}"></span>` : '';
    return `
    <div class="brow${r.id === 'all' ? ' total' : ''}${RS.desk === r.id ? ' sel' : ''}" data-row="${r.id}">
      ${who(r)}
      <div class="track" role="img" aria-label="${r.name}: ${x.empty ? 'no change' : x.cut ? 'bookkeeping basis changed' : x.net === null ? 'not known yet' : eur(x.units.net, true)}"><span class="z"></span>${bar}</div>
      <div class="val">${shown ? pl(x.units.net) : '<span class="muted">—</span>'}</div>
      <div class="facts">${facts}</div>
    </div>${x.trades ? `<p class="phone-only sub"><span>${facts}</span></p>` : ''}`;
  }).join(''));
}

// ---------- Calendar ----------
// Mount once with the calendar, outside the month arrows and roving day stop.
// Keep both button slots when hidden so the heading and grid stay put.
let syncDateJump;
function initDateJump(cal, signal) {
  const card = cal.closest('.calcard'), heading = card?.previousElementSibling;
  if (!heading || $('#dateJump')) return;
  heading.classList.add('set-head');
  heading.insertAdjacentHTML('beforeend', `<div style="display:flex;gap:8px;margin-left:auto">
    <button type="button" class="btn" id="calToday" disabled style="visibility:hidden;scroll-margin-block:84px">Today</button>
    <button type="button" class="btn" id="dateJump" disabled
      aria-haspopup="dialog" aria-controls="dateJumpDialog" style="visibility:hidden;scroll-margin-block:84px">Go to date</button>
  </div>`);
  card.insertAdjacentHTML('afterend', `<dialog class="dlg" id="dateJumpDialog" aria-labelledby="dateJumpTitle" style="max-width:min(440px,100%);margin-inline:auto">
    <form class="dlg-in" method="dialog" novalidate autocomplete="off">
      <div class="dlg-h"><h2 id="dateJumpTitle">Go to date</h2></div>
      <div class="dlg-b">
        <div style="display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:4px 12px;margin-bottom:6px">
          <label class="ctl-h" for="viennaDate">Vienna date</label>
          <span class="ctl-note" id="dateJumpRange"></span>
        </div>
        <input class="inp" id="viennaDate" type="date" required autocomplete="off" aria-describedby="dateJumpRange dateJumpError" style="min-width:0;font-size:16px">
        <p class="ctl-err" id="dateJumpError" role="alert" style="display:block;min-height:1lh;margin-top:6px;overflow-wrap:anywhere"></p>
      </div>
      <div class="dlg-f" style="padding-bottom:calc(16px + var(--safe-bottom))">
        <button type="button" class="btn quiet">Cancel</button>
        <button type="submit" class="btn primary" style="min-width:64px">Go</button>
      </div>
    </form>
  </dialog>`);
  const todayButton = $('#calToday'), dateButton = $('#dateJump'), dialog = $('#dateJumpDialog');
  const field = $('#viennaDate'), error = $('#dateJumpError');
  let bounds;
  const clearError = () => {
    field.removeAttribute('aria-invalid');
    error.textContent = '';
  };
  const showError = () => {
    field.setAttribute('aria-invalid', 'true');
    error.textContent = field.validity.rangeUnderflow ? `Choose ${startText(bounds.min)} or later.`
      : field.validity.rangeOverflow ? `Choose ${startText(bounds.max)} or earlier.` : 'Enter a complete, valid date.';
  };
  const setDisabled = (control, disabled) => {
    if (control.disabled === disabled) return;
    control.disabled = disabled;
    control.style.visibility = disabled ? 'hidden' : '';
  };
  syncDateJump = view => {
    const next = dateJumpBounds(view);
    // Selection and the browsed month can change with identical bounds.
    setDisabled(todayButton, !todayJumpUrl(next));
    if (bounds?.min === next?.min && bounds?.max === next?.max) return;
    bounds = next;
    setDisabled(dateButton, !bounds);
    if (!bounds) { dialog.close(); return; }
    // Refresh only the limits, leaving even an incomplete native edit alone.
    field.min = bounds.min;
    field.max = bounds.max;
    $('#dateJumpRange').textContent = `${startText(bounds.min)} – ${startText(bounds.max)}`;
    if (dialog.open && error.textContent) {
      if (field.validity.valid) clearError(); else showError();
    }
  };
  // A new address can already be waiting for the shell's hashchange event.
  const active = control => bounds && !resultsRoutePending() && location.hash === summaryLink(RS.sel) &&
    !control.closest('[hidden], [inert]') && control.getClientRects().length;
  todayButton.addEventListener('click', () => {
    if (!active(todayButton) || $('dialog[open]')) return;
    const href = todayJumpUrl(bounds);
    if (href) jump(bounds.max, href);
  }, { signal });
  dateButton.addEventListener('click', () => {
    if (!active(dateButton) || $('dialog[open]')) return;
    field.value = RS.sel;
    clearError();
    dateButton.focus({ preventScroll: true }); // Native Cancel and Escape return here, including after a tap.
    openDialog(dialog);
  }, { signal });
  $('button[type="button"]', dialog).addEventListener('click', () => dialog.close(), { signal });
  dialog.addEventListener('close', () => {
    if (!dialog.open) field.value = '';
  }, { signal });
  field.addEventListener('input', clearError, { signal });
  dialog.addEventListener('submit', event => {
    event.preventDefault();
    if (!dialog.open || !active(dialog)) return;
    const date = field.value, href = dateJumpUrl(date, bounds);
    if (!href) { showError(); field.focus(); return; }
    jump(date, href);
  }, { signal });

  function jump(date, href) {
    // Let the document's Summary link handler close the dialog, restore the
    // month (even at the same address) and make the single history decision.
    const link = document.createElement('a');
    link.href = href;
    (dialog.open ? dialog : heading).append(link);
    link.click();
    link.remove();
    const day = $('[data-day][aria-pressed="true"]', cal);
    if (dialog.open || day?.dataset.day !== date) return;
    day.focus({ preventScroll: true });
    // Keep the month in view. Late in the narrow agenda the day needs
    // more room, so let it clear the fixed phone navigation first.
    const top = heading.getBoundingClientRect().top - $('header.top').getBoundingClientRect().bottom - 16;
    const bottom = day.getBoundingClientRect().bottom - innerHeight + $('.bottom-nav').offsetHeight + 16;
    scrollBy(0, Math.max(top, bottom));
  }
}

const enabledDay = cell => cell?.matches('button[data-day]:not([disabled])');

// Keep the cursor on the live buttons, separate from the selected date and
// the HTML cached by patch. A new selection or month starts a new cursor.
function patchCalendar(cal, html) {
  const [previous] = $$('[data-day][tabindex="0"]', cal);
  const [pressed] = $$('[data-day][aria-pressed="true"]', cal);
  const hadFocus = previous && previous === document.activeElement;
  if (!patch(cal, html)) return;
  const days = $$('[data-day]', cal);
  const enabled = days.filter(enabledDay);
  const selected = enabled.find(day => day.dataset.day === RS.sel);
  const saved = pressed?.dataset.day === selected?.dataset.day
    ? enabled.find(day => day.dataset.day === previous?.dataset.day) : null;
  const stop = saved ?? selected ?? enabled[0];
  for (const day of days) day.tabIndex = day === stop ? 0 : -1;
  // patch restores a surviving focused date by data-day. Follow the new
  // stop only if focus was here and that date is no longer the stop.
  if (hadFocus && stop && document.activeElement !== stop) stop.focus({ preventScroll: true });
}

export function initCalendarKeys(cal, signal) {
  initDateJump(cal, signal);
  cal.addEventListener('focusin', ({ target, relatedTarget }) => {
    // patch restores focus before tabIndex is applied. Leave the reader's
    // scroll position alone on refresh, pointer input and dialog return.
    if (!enabledDay(target) || !target.hasAttribute('tabindex')) return;
    if (relatedTarget && !relatedTarget.closest('dialog') && target.matches(':focus-visible')) {
      // Native focus scrolling can leave a row behind the sticky header
      // or the phone navigation. Allow room for the outline and its offset.
      const box = target.getBoundingClientRect();
      if (box.top < $('header.top').getBoundingClientRect().bottom + 4 ||
          box.bottom > innerHeight - $('.bottom-nav').offsetHeight - 4) target.scrollIntoView({ block: 'center' });
    }
    if (target.tabIndex === 0) return;
    const previous = $('[data-day][tabindex="0"]', cal);
    if (previous) previous.tabIndex = -1;
    target.tabIndex = 0;
  }, { signal });
  cal.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
        !enabledDay(e.target) || e.target !== document.activeElement) return;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    // Both layouts keep the blank .cell slots. Week totals and headings
    // are separate, even where the wide layout shows an eighth column.
    const cells = $$('.cell', cal), i = cells.indexOf(e.target);
    const columns = matchMedia('(max-width: 382px)').matches ? 3 : 7;
    let next;
    if (e.key === 'Home' || e.key === 'End') {
      const start = i - i % columns;
      const row = cells.slice(start, start + columns);
      next = e.key === 'Home' ? row.find(enabledDay) : row.findLast(enabledDay);
    } else {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns };
      next = cells[i + step[e.key]];
    }
    if (enabledDay(next) && next !== e.target) next.focus();
  }, { signal });
}

const maxCache = new WeakMap();
function maxDay(ix, desks) {
  const key = desks.join();
  let byDesks = maxCache.get(ix);
  if (!byDesks) maxCache.set(ix, byDesks = new Map());
  if (!byDesks.has(key)) byDesks.set(key, M.maxAbsDay(ix, desks));
  return byDesks.get(key);
}

// One day's state: future, closed (weekend or a US holiday), before tracking,
// a session without trades, or its trades with their tint (sign + arrow + tint).
function dayState(view, k, desks, max) {
  const { ix, today } = view;
  if (M.compareDates(k, today) > 0) return { cls: 'fut', note: '', aria: 'still ahead' };
  const r = ix ? M.dayResult(ix, k, desks) : { count: 0 };
  if (r.count) {
    const note = plural(r.count, 'trade');
    if (isZero(r.units)) return { cls: 'flat', r, note, aria: `${money(0)} from ${note}` };
    return { cls: `${r.units > 0n ? 'g' : 'l'}${M.tintStep(r.units, max)}`, r, note, aria: `${eur(r.units, true)} from ${note}` };
  }
  if (partialDay(view, k)) return { cls: 'none', note: 'Partial', aria: 'no complete record', dash: true };
  const closed = M.isWeekend(k) || M.marketHoliday(k);
  if (closed) return { cls: 'we', note: 'closed', aria: M.isWeekend(k) ? 'weekend, markets closed' : 'US market holiday, markets closed' };
  if (!ix) return { cls: 'nw', note: '', aria: 'unavailable', dash: true };
  if (M.compareDates(k, view.trackingStart) < 0) return { cls: 'we pre', note: '', aria: 'before paper results start' };
  return { cls: 'none', note: 'no trades', aria: 'no trades' };
}

export function renderCalendar(view, per, desks) {
  const { ix, today } = view;
  const [y, m] = RS.cal;
  const first = M.dateKey(y, m, 1);
  patch($('#calTitle'), `<span class="cur">${M.MONTH[m]} ${y}</span><span aria-hidden="true">September 2026</span>`);
  $('#prevMonth').disabled = M.compareDates(first, M.firstStep(view.trackingStart)) <= 0;
  $('#nextMonth').disabled = M.compareDates(first, M.dateKey(...M.ymOf(today), 1)) >= 0;
  const max = ix ? maxDay(ix, desks) : 0n;
  const partialDays = M.countPartialDays(ix, { start: first, end: M.dateKey(y, m, M.daysIn(y, m)) }, today);
  let monthCount = 0, monthUnits = 0n, monthDays = 0;
  const monthLength = M.daysIn(y, m);
  if (ix) for (let d = 1; d <= monthLength; d++) {
    const k = M.dateKey(y, m, d);
    if (M.compareDates(k, today) > 0) break;
    const r = M.dayResult(ix, k, desks);
    if (r.count) { monthCount += r.count; monthUnits += r.units; monthDays++; }
  }
  const monthSum = !ix ? 'Unavailable' : monthCount
    ? `${signedWord(monthUnits)} <span class="month-long">over ${plural(monthDays, 'trading day')}</span><span class="month-short">in ${plural(monthDays, 'day')}</span>`
    : partialDays ? 'No trades recorded this month' : 'No trades this month';
  patch($('#calSum'), `${monthSum}${partialHint(partialDays)}`);
  const start = M.monday(first);
  const inPer = k => (RS.period === 'day' || RS.period === 'week') && M.compareDates(k, per.start) >= 0 && M.compareDates(k, per.end) <= 0;
  let html = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="dow" aria-hidden="true">${d}</div>`).join('') + '<div class="dow wkh" aria-hidden="true">Week</div>';
  for (let r = 0; r < 6; r++) {
    const wk = M.addDays(start, r * 7);
    let inMonth = false, wkCount = 0, wkUnits = 0n, wkDays = 0;
    for (let c = 0; c < 7; c++) {
      const k = M.addDays(wk, c), [cy, cm] = M.ymOf(k);
      if (ix && M.compareDates(k, today) <= 0) { const res = M.dayResult(ix, k, desks); if (res.count) { wkCount += res.count; wkUnits += res.units; wkDays++; } }
      if (cy !== y || cm !== m) { html += '<div class="cell out" aria-hidden="true"></div>'; continue; }
      inMonth = true;
      const s = dayState(view, k, desks, max);
      const warning = dayWarning(view, k, desks);
      // Both warnings inherit heatmap ink on tinted cells. Only a Partial
      // warning on a neutral no-trade cell uses the warning token.
      const cls = ['cell', s.cls, warning ? 'day-incomplete' : '', k === today ? 'today' : '', k === RS.sel ? 'sel' : '', inPer(k) ? 'inper' : ''].filter(Boolean).join(' ');
      const value = s.r ? `<span class="vl">${plain(s.r.units)}</span><span class="vs">${compact(s.r.units)}</span>` : s.dash ? '<span class="muted">—</span>' : '';
      html += `<button type="button" class="${cls}" data-day="${k}"${s.cls === 'fut' ? ' disabled' : ''} aria-pressed="${k === RS.sel}" aria-label="${M.fmtDay(k)}${k === today ? ', today' : ''}: ${esc(s.aria)}${warning ? `; ${esc(warning.text)}` : ''}"><span class="d"><span class="agenda-date">${M.fmtDDM(k)}</span><span class="grid-date">${M.dayOf(k)}</span></span>${warning ? `<span class="day-warning st${warning.label === 'Partial' && s.cls === 'none' ? ' warn' : ''}" title="${esc(warning.text)}" aria-hidden="true">${icon('half')}</span>` : ''}<span class="v">${value}</span><span class="n">${warning ? warning.label : s.note}</span></button>`;
    }
    // A week still ahead has nothing to sum yet.
    const ahead = M.compareDates(wk, today) > 0;
    const wkValue = ahead ? '<span class="v"></span>' : !ix ? '<span class="v muted">—</span>' : `<span class="v">${wkCount ? plain(wkUnits) : '—'}</span>`;
    html += inMonth ? `<div class="wk" role="group" aria-label="Week of ${M.fmtDay(wk)}"><span>${!ix || ahead ? '' : wkDays ? plural(wkDays, 'day') : 'no trades'}</span>${wkValue}</div>` : '<div class="wk" style="visibility:hidden" aria-hidden="true"></div>';
  }
  patchCalendar($('#cal'), html);
  patch($('#calLegend'), `<span class="nowrap">Loss <span class="ramp"><i style="background:var(--l4)"></i><i style="background:var(--l3)"></i><i style="background:var(--l2)"></i><i style="background:var(--l1)"></i></span></span>
    <span class="nowrap"><span class="ramp"><i style="background:var(--flat)"></i></span> Flat</span>
    <span class="nowrap"><span class="ramp"><i style="background:var(--g1)"></i><i style="background:var(--g2)"></i><i style="background:var(--g3)"></i><i style="background:var(--g4)"></i></span> Gain</span>
    <span>${!ix ? 'Tints appear once results arrive' : max > 0n ? `Darkest: ${eur(max * 3n / 4n)} to ${eur(max)} in a day` : 'No trading day yet'}</span>`);
  const day = dayContent(view, RS.sel, desks);
  const panel = $('#daypanel');
  const rebuilt = patch(panel, `<div class="dp-head"><h3>Trades on ${M.fmtDDM(RS.sel)}</h3><span class="dp-sum">${day.sum}</span></div><div class="dp-list">${day.body}${dayNote(day)}</div>`);
  const roots = [panel];
  const sheet = $('#daySheet');
  if (sheet?.open) {
    $('#sheetTitle').textContent = `Trades on ${M.fmtDDM(RS.sel)}`;
    patch($('#sheetBody'), sheetContent(day));
    roots.push($('#sheetBody'));
  }
  fitLayouts(roots, $('#calSum'), sheet?.open ? sheet : null, rebuilt ? panel : null);
}

// Measure full wording and the visible count on natural-state copies in
// the very same read pass as the trades; the live summary is never reset.
function prepareMonthSummary(el, copies) {
  if (!el?.cloneNode || !styleOf(el) || styleOf(el).display === 'none') return () => () => {};
  const parent = measurementCopy(el.parentElement, copies);
  const sum = parent.querySelector('#calSum');
  token(sum, 'compact', false);
  return () => {
    const compact = Boolean(sum.clientWidth && parent.scrollWidth > parent.clientWidth);
    return () => token(el, 'compact', compact);
  };
}
function prepareDaySummary(root, copies) {
  const sum = root?.querySelector?.('.dp-sum'), count = sum?.querySelector('.dp-trades');
  if (!count || !sum.cloneNode || !styleOf(sum)) return () => () => {};
  const head = root.querySelector('.dp-head');
  const copy = measurementCopy(head ?? sum, copies);
  const nextSum = head ? copy.querySelector('.dp-sum') : copy;
  nextSum.querySelector('.dp-trades').hidden = false;
  return () => {
    const hidden = Boolean(nextSum.clientWidth && (nextSum.scrollWidth > nextSum.clientWidth || (head && copy.scrollWidth > copy.clientWidth)));
    return Object.assign(() => { if (count.hidden !== hidden) count.hidden = hidden; }, { summary: sum, hidden });
  };
}

// ---------- A day's trades ----------
export const stripSoftHyphens = text => text.replaceAll('\u00ad', '').replaceAll('\u00a0', ' ');
export function copyDayText(event) {
  const root = event.currentTarget, selection = root.ownerDocument.getSelection();
  if (!event.clipboardData || !selection || selection.isCollapsed || !selection.rangeCount) return;
  for (let i = 0; i < selection.rangeCount; i++) {
    if (!root.contains(selection.getRangeAt(i).commonAncestorContainer)) return;
  }
  event.clipboardData.setData('text/plain', stripSoftHyphens(selection.toString()));
  event.preventDefault();
}

function holdDuration(ms) {
  const min = Math.max(0, Math.round(ms / 60000));
  return min >= 60 ? `${Math.floor(min / 60)}${NB}h ${min % 60}${NB}min` : `${min}${NB}min`;
}
function held(t) {
  const opened = M.viennaDate(t.openedAt);
  if (opened !== t.date) return `held since ${M.fmtDM(opened)}`;
  return `held ${holdDuration(t.closedAt - t.openedAt)}`;
}
// A price in full, exactly as recorded (at least two decimals).
const price = p => money(decimalUnits(p.amount), p.currency, false, Math.max(2, (p.amount.split('.')[1] ?? '').length));
// Company letters only: deterministic breaks need no browser dictionary.
// Each opportunity leaves at least three source letters on either side.
const softHyphens = word => word.replace(/\p{L}{8,}/gu, letters => letters.replace(/(\p{L}{3})(?=\p{L}{3})/gu, '$1\u00ad'));
const tradeWords = text => text.split(/(\s+)/u).map(word => /^\s+$/u.test(word) ? esc(word) : `<span class="word">${esc(softHyphens(word))}</span>`).join('');
const metaSuffix = '<span class="meta-sep" aria-hidden="true"> ·</span>';
// The trade's own rate as recorded: euro per one unit of its price currency.
// A price already in euro has no rate to show.
function rate(t) {
  if (!t.fx?.rate || t.fx.base === 'EUR') return '';
  const shown = money(decimalUnits(t.fx.rate), 'EUR', false, Math.max(2, (t.fx.rate.split('.')[1] ?? '').length));
  return `<span role="group" aria-label="Exchange rate">at ${shown} per ${esc(currencySymbol(t.fx.base))}</span>`;
}
// The decorative badge has 38 px. The name beside it always carries the
// full ticker. Give exceptional amounts a line of their own so the name
// and closing time still have room on phones.
function tradeNet(net) {
  const wide = wideAmount(net);
  return `<div class="trade-net${wide ? '' : ' nowrap'}" role="group" aria-label="Net after fees" style="align-self:start;text-align:right;font-weight:650${wide ? ';grid-column:1 / -1;grid-row:3' : ''}">${wide ? profileAmount(net) : pl(net)}</div>`;
}
function tradeRows(ts) {
  return `<div role="list" aria-label="Closed trades">${ts.map(t => `<div class="trow" data-trade="${esc(t.id)}" role="listitem">
    ${symBadge(t.symbol.length > 4 ? t.symbol.slice(0, 2) + '…' : t.symbol, t.desk)}
    <div class="name" lang="en"><b class="word">${esc(t.symbol)}</b>${t.company ? ` · ${tradeWords(t.company)}` : ''}<span class="meta"><span class="meta-unit">${inlineMark(t.desk)} ${LABEL[t.desk]}${metaSuffix}</span> <span class="meta-unit">${icon(t.side === 'short' ? 'short' : 'long', 'i side')} ${t.side === 'short' ? 'Short' : 'Long'} ${esc(quantity(t.quantity))}${metaSuffix}</span> <span class="meta-unit">closed ${viennaTimeHM(new Date(t.closedAt).toISOString())}${metaSuffix}</span> <span class="meta-unit">${held(t)}</span></span></div>
    <div class="px"><span class="ln"><span role="group" aria-label="Entry price">${price(t.entry)}</span><span role="group" aria-label="Exit price">${icon('arrow')}${price(t.exit)}</span>${rate(t)}</span><span class="fee">fees ${eur(t.units.fees)}</span></div>
    ${tradeNet(t.units.net)}
  </div>`).join('')}</div>`;
}

// Natural rows share their real scrolling container, including on a refit.
// Every fit scans only through the first overflow; any overflow delegates
// the entire live panel to the frozen legacy fitter, without simulation.
const token = (el, name, on) => { if (el && el.classList.contains(name) !== on) el.classList.toggle(name, on); };
const styleOf = el => globalThis.getComputedStyle?.(el);
const columnOf = row => {
  const px = row.querySelector('.px'), ln = px?.querySelector('.ln');
  return { row, px, ln, prices: [...ln?.children ?? []].filter(el => el?.classList),
    fee: px?.querySelector('.fee'), units: [...row.querySelectorAll('.meta-unit')] };
};
function measurementCopy(el, copies, preserveHeight = false) {
  const copy = el.cloneNode(true), cs = styleOf(el);
  // Keep the same selector ancestry, inherited typography, box sizing and
  // fractional content width. Fixed positioning keeps copies out of flow.
  Object.assign(copy.style, { position: 'fixed', left: '-100000px', top: '0',
    width: cs.width, height: preserveHeight ? cs.height : 'auto', maxHeight: preserveHeight ? cs.maxHeight : 'none', visibility: 'hidden', pointerEvents: 'none' });
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  copies.push([el.parentElement, copy]);
  return copy;
}
const overflows = (el, column) => {
  const box = column.getBoundingClientRect(), range = document.createRange();
  range.selectNodeContents(el);
  return el.scrollWidth > el.clientWidth || [...range.getClientRects()].some(r => r.left < box.left || r.right > box.right);
};
// Exactly the legacy first-decision predicate, including its short circuits.
const needsFit = ({ px, ln, prices, fee }) => px.clientWidth &&
  (prices.some(el => overflows(el, ln)) || overflows(fee, px));

function measureLineEnds(units) {
  // Metadata still fits when a price column alone is hidden.
  const active = units.map(unit => Boolean(unit.querySelector('.meta-sep') && unit.clientWidth));
  const boxes = units.map((unit, i) => active[i] || active[i - 1] ? unit.getBoundingClientRect() : null);
  return active.map((on, i) => on ? !boxes[i + 1] || boxes[i + 1].top >= boxes[i].bottom - 0.5 : null);
}

function applyPlan(columns, plan) {
  columns.forEach((col, i) => {
    const step = plan[i];
    token(col.px, 'small', step.small);
    token(col.px, 'wrap-fee', step.wrap);
    token(col.row, 'prices-below', step.below);
    col.units.forEach((unit, u) => {
      if (step.lineEnds[u] !== null) token(unit.querySelector('.meta-sep'), 'line-end', step.lineEnds[u]);
    });
  });
}
function prepareTrades(root, copies, rebuilt) {
  const columns = [...root?.querySelectorAll?.('.trow') ?? []].map(columnOf);
  if (!columns.length) return () => () => {};
  // Non-browser markup callers have no CSSOM and cannot measure layout.
  if (!globalThis.getComputedStyle) return () => () => {
    for (const col of columns) { token(col.row, 'prices-below', false); token(col.px, 'small', false); token(col.px, 'wrap-fee', false); }
  };
  // Newly inserted rows already have natural sizes. A second layout of
  // every trade on a busy day is needed only when resetting a prior fit.
  let probe = columns;
  if (!rebuilt) {
    const copy = measurementCopy(root, copies, true);
    probe = [...copy.querySelectorAll('.trow')].map(columnOf);
    for (const col of probe) {
      token(col.row, 'prices-below', false);
      token(col.px, 'small', false);
      token(col.px, 'wrap-fee', false);
    }
  }
  return () => {
    // No attached-copy writes during this scan. Stop at the first witness:
    // a full prescan would duplicate work the legacy fitter short-circuits.
    if (probe.some(needsFit)) return () => fitTradeRowsLegacy(root);
    // With no natural overflow the legacy second pass cannot add a class.
    const plan = probe.map(col => ({ small: false, wrap: false, below: false, lineEnds: measureLineEnds(col.units) }));
    return () => applyPlan(columns, plan);
  };
}
// Frozen verbatim from 9becb33 (private name/export only changed).
function fitTradeRowsLegacy(root) {
  const rows = [...root?.querySelectorAll?.('.trow') ?? []];
  const columns = rows.map(row => {
    const px = row.querySelector('.px');
    row.classList.remove('prices-below');
    px.classList.remove('small', 'wrap-fee');
    const ln = px.querySelector('.ln'), prices = [...ln.children], fee = px.querySelector('.fee');
    return { row, px, ln, prices, fee };
  });
  const overflows = (el, column) => {
    const box = column.getBoundingClientRect(), range = document.createRange();
    range.selectNodeContents(el);
    // scrollWidth misses overflow to the left of right-aligned fee text.
    return el.scrollWidth > el.clientWidth || [...range.getClientRects()].some(r => r.left < box.left || r.right > box.right);
  };
  const needsSmall = columns.some(({ px, ln, prices, fee }) => px.clientWidth &&
    (prices.some(el => overflows(el, ln)) || overflows(fee, px)));
  // Decide once for the panel, before any fee or below-row fallback.
  if (needsSmall) for (const { px } of columns) px.classList.add('small');
  for (const { row, px, ln, prices, fee } of columns) {
    if (!px.clientWidth) continue;
    const pricesOverflow = () => prices.some(el => overflows(el, ln));
    if (pricesOverflow() || overflows(fee, px)) px.classList.add('wrap-fee');
    // Beyond the supported long-price fixture, keep an indivisible price
    // visible beneath the first row if even the small token cannot fit.
    if (pricesOverflow()) row.classList.add('prices-below');
  }
  for (const row of rows) {
    const units = [...row.querySelectorAll('.meta-unit')];
    for (const [i, unit] of units.entries()) {
      const suffix = unit.querySelector('.meta-sep');
      if (!suffix || !unit.clientWidth) continue;
      const box = unit.getBoundingClientRect(), next = units[i + 1]?.getBoundingClientRect();
      // Visibility keeps the suffix's width. Repeated fits and resizes cannot
      // move a unit back onto the preceding line and flip the dot on again.
      suffix.classList.toggle('line-end', !next || next.top >= box.bottom - 0.5);
    }
  }
}

function fitLayouts(roots, month = null, sheet = null, rebuiltPanel = null) {
  const copies = [];
  try {
    const read = roots.map(root => prepareTrades(root, copies, root === rebuiltPanel));
    read.push(...roots.map(root => prepareDaySummary(root, copies)));
    read.push(prepareMonthSummary(month, copies));
    for (const [parent, copy] of copies) parent.appendChild(copy);
    const write = read.map(measure => measure());
    // Remove measurement copies before applying any live class/visibility.
    for (const [, copy] of copies) copy.remove();
    for (const apply of write) apply();
    if (sheet) fitDaySheet(sheet);
  } finally {
    for (const [, copy] of copies) if (copy.parentElement) copy.remove();
  }
}
export function fitTradeRows(root) { fitLayouts([root]); }

function dayContent(view, k, desks) {
  const { ix, today } = view;
  const ts = ix ? M.tradesOn(ix, k, desks) : [];
  if (!ix) {
    return { sum: '—', body: `<p class="dp-empty">${icon('info')}<span>${M.compareDates(k, today) > 0 ? `${M.fmtDDM(k)} is still ahead.`
      : `No closed-trade record for ${M.fmtDDM(k)}: ${esc(cellReason(view.reason))}.`}</span></p>`, note: '' };
  }
  const r = M.dayResult(ix, k, desks);
  const warning = dayWarning(view, k, desks);
  const partial = M.compareDates(k, today) <= 0 && ix.partialDays?.has(k), incomplete = partial && !ts.length;
  const summary = partial ? ts.length
    ? `<span class="dp-trades">${plural(ts.length, 'trade')} · </span><span class="dp-amount">${eur(r.units, true)} so far</span>`
    : k === today ? 'No trades so far' : 'record incomplete'
    : ts.length ? `${plural(ts.length, 'trade')} · ${eur(r.units, true)}` : 'No trades closed';
  const sum = warning ? `${st('warn', warning.label)} · ${summary}` : summary;
  const closed = M.isWeekend(k) || M.marketHoliday(k);
  const why = M.compareDates(k, today) > 0 ? `${M.fmtDDM(k)} is still ahead.`
    : closed ? (M.isWeekend(k) ? 'Markets close on weekends.' : 'US markets are closed for the holiday.')
    : M.compareDates(k, view.trackingStart) < 0 ? `Paper results start on ${startText(view.trackingStart)}.` : '';
  const body = ts.length ? tradeRows(ts) : incomplete || !why ? '' : `<p class="dp-empty">${icon(closed ? 'clock' : 'info')}<span>${esc(why)}</span></p>`;
  // A lot opened this day and still held counts in Still open and on Desk.
  const opened = (view.positions ?? []).filter(p => p.openedAt && desks.includes(p.desk) && dateKeyAt(Date.parse(p.openedAt)) === k);
  const reasons = partial && !missingDay(ix, k, desks) ? M.partialReasons(ix.partialDetails?.get(k)) : [];
  const note = reasons.length || k === today ? '' : warning?.note ?? (partial ? PARTIAL_REASON : '');
  const positionNote = opened.map(p => `${p.company ? `${p.company} (${p.symbol}, ${LABEL[p.desk]})` : `${p.symbol} (${LABEL[p.desk]})`}, opened ${k === today ? `today at ${viennaTimeHM(p.openedAt)}` : 'this day'}, is still open; it counts as Still open and on Desk.`).join(' ');
  return { sum, hasTrades: ts.length > 0, body, note, reasons, deskNote: partial && desks.length === 1 && (note || reasons.length) ? M.PARTIAL_DESK_NOTE : '', positionNote };
}

function sheetContent(day) {
  // Keep the full sheet width for the warning and amount even after the count drops.
  const label = day.hasTrades ? '<p class="sub"><strong class="ink2">Total after fees</strong></p>' : '';
  return `${label}<p class="dp-sum">${day.sum}</p>${day.body}${dayNote(day, true)}`;
}

// The sheet already has room for every reason. Remove the one-way disclosure
// and focus its first revealed line without scrolling anything under the tap.
export function toggleDayReasons(button) {
  const extra = button.parentElement.querySelector('.dp-reasons-extra');
  if (!extra) return;
  extra.hidden = false;
  button.remove();
  extra.querySelector('.dp-reason')?.focus({ preventScroll: true });
}

function dayNote(day, sheet = false) {
  const { reasons = [], note, deskNote, positionNote } = day;
  const line = (reason, revealed = false) => `<span class="dp-reason"${revealed ? ' tabindex="-1"' : ''}>${esc(reason.text)}</span>`;
  const more = reasons.length - 2;
  const reasonLines = reasons.length ? `<span class="dp-note-lead">Result may be incomplete.</span>${reasons.slice(0, sheet ? 2 : reasons.length).map(reason => line(reason)).join('')}${sheet && more > 0
    ? `<button type="button" class="dp-reasons-more" aria-expanded="false" aria-controls="dayReasonsExtra" aria-label="Show ${more} more reason${more === 1 ? '' : 's'}">+${more} more</button><span class="dp-reasons-extra" id="dayReasonsExtra" aria-live="polite" hidden>${reasons.slice(2).map(reason => line(reason, true)).join('')}</span>` : ''}` : '';
  const explanation = `${reasonLines}${note ? `<span>${esc(note)}</span>` : ''}${deskNote ? `<span class="dp-desk-note">${esc(deskNote)}</span>` : ''}`;
  const content = `${explanation ? `<p class="dp-note-lines">${explanation}</p>` : ''}${positionNote ? `<p class="dp-position-note">${esc(positionNote)}</p>` : ''}`;
  return content ? `<div class="dp-note">${icon('info')}<div class="dp-note-copy" style="text-wrap:balance;overflow-wrap:anywhere">${content}</div></div>` : '';
}

// The typography MutationObserver joins units before this microtask, as in
// the legacy sheet fitter. Both disclosure heights still finish before any
// live summary/height write in this deferred pass.
function fitDaySheet(sheet) {
  if (!sheet?.getBoundingClientRect) return;
  queueMicrotask(() => {
    if (!sheet.open || (sheet.querySelector('.dp-reasons-extra') && !sheet.querySelector('.dp-reasons-more'))) return;
    const copies = [], body = sheet.querySelector('.dlg-b');
    try {
      const read = prepareDaySummary(body, copies);
      for (const [parent, copy] of copies) parent.appendChild(copy);
      const summary = read();
      for (const [, copy] of copies) copy.remove();
      const height = measureSheetHeight(sheet, summary, copies);
      for (const [, copy] of copies) copy.remove();
      summary();
      height();
    } finally {
      for (const [, copy] of copies) if (copy.parentElement) copy.remove();
    }
  });
}

// Prepare both sheet disclosure states from the fitted, unit-joined live body.
// These copies stay detached while their classes/visibility are set. Their
// heights are read before the deferred summary and height writes.
function measureSheetHeight(sheet, summary, copies) {
  if (!sheet?.getBoundingClientRect) return () => {};
  const extra = sheet.querySelector('.dp-reasons-extra'), button = sheet.querySelector('.dp-reasons-more');
  if (extra && !button) return () => {};
  if (!extra || !button) return () => { sheet.style.height = ''; };
  const body = sheet.querySelector('.dlg-b'), head = sheet.querySelector('.dlg-h');
  const start = copies.length;
  const collapsed = measurementCopy(body, copies), expanded = measurementCopy(body, copies);
  for (const copy of [collapsed, expanded]) {
    const count = copy.querySelector('.dp-trades');
    if (count && summary.summary) count.hidden = summary.hidden;
  }
  expanded.querySelector('.dp-reasons-extra').hidden = false;
  expanded.querySelector('.dp-reasons-more').hidden = true;
  for (const [parent, copy] of copies.slice(start)) parent.appendChild(copy);
  const height = Math.ceil(head.getBoundingClientRect().height + Math.max(collapsed.scrollHeight, expanded.scrollHeight));
  return () => { sheet.style.height = `${height}px`; };
}

// Opened by a tap, focus goes to the sheet's heading without a ring; from the
// keyboard, to its close button with the ring (ui.js openDialog).
export function openDaySheet(view, k, { pointer = false } = {}) {
  const sheet = $('#daySheet');
  if (!sheet) return;
  const day = dayContent(view, k, deskSet());
  $('#sheetTitle').textContent = `Trades on ${M.fmtDDM(k)}`;
  // Rebuild even when patch's cached source matches the last opening: the
  // disclosure may have removed itself from that DOM in the meantime.
  patch($('#sheetBody'), '');
  patch($('#sheetBody'), sheetContent(day));
  openDialog(sheet, { pointer });
  fitLayouts([$('#sheetBody')], null, sheet);
}

// ---------- The record's own state, inside the chart's fixed box ----------
function renderStatus(view) {
  const cell = view.cell, el = $('#resStatus');
  if (!el) return;
  // The current-money input has its own feed. Explain its absence even when
  // the closed-trade record is fresh, inside the existing fixed chart box.
  const data = deskSet().map(id => view.moneyCells?.[DESKS.indexOf(id)])
    .find(cell => outageValue(cell) || cell?.outageExpired);
  const dataText = data ? `Desks’ money is not available: ${esc(cellReason(data.reason))}.` : '';
  if (!view.ix || !cell) { patch(el, ''); return; }
  if (cell.state === 'fresh') {
    patch(el, dataText ? `<div class="res-state" data-state="stale">${st('warn', dataText)}</div>` : '');
    return;
  }
  const p = statePhrase(cell, 'res', 'last good results');
  const why = cell.reason ? esc(cellReason(cell.reason)) : null;
  const ago = () => ageSpan('res', cell.ageSeconds == null ? 'an unknown time' : `${age(cell.ageSeconds)} ago`);
  const text = cell.retained ? `${cell.reason === 'sequence_replayed' ? 'Results update not used' : 'Results refresh failed'}: ${why ?? 'not available'}. Showing the last good results from ${ago()}.`
    : p.state === 'stale' ? `Results as of ${ago()}${why ? ` · ${why}` : ''}.` : `Results: ${why ?? 'not available'} · as of ${ago()}.`;
  const stale = p.state === 'stale' || cell.ageSeconds >= STALE_AFTER_S;
  patch(el, `<div class="res-state" data-state="${p.state}">${st(p.tone, `${stale ? 'Stale · ' : ''}${text}${dataText ? ` ${dataText}` : ''}`)}</div>`);
}

// ---------- The hero chart: result so far, from € 0 ----------
// renderCurve describes the period's line; drawResultChart, the one seam to
// the chart renderer, draws that description. The shared time-chart
// component replaces only drawResultChart: the points, scale and words stay.
function renderCurve(view, per, desks, R, mctx) {
  const el = $('#curve'), color = desks.length === 1 ? `var(--desk-${desks[0]})` : 'var(--accent)';
  patch($('#curveLegend'), `<span class="lg">${swatch(color)}<span>Result so far · ${esc(whoOf(desks))}</span></span><span class="lg">${swatch('var(--ink-3)', '3 3', 1.4)}Zero</span><span class="lg muted">${swatch('var(--est)', '1 3.5', 1.6)}${term('benchmark', 'No index chosen')}</span>`);
  const top = 12 + Math.ceil($('#resStatus')?.offsetHeight ?? 0);
  if (!view.ix) {
    drawResultChart(el, { empty: 'Results are unavailable', label: 'Result so far: unavailable', top });
    return;
  }
  const c = M.curve(view.ix, per, desks, mctx);
  const pts = c.pts, known = pts.filter(p => p.v !== null);
  if (c.cut) {
    drawResultChart(el, { empty: cutText(c.cut), label: `Result so far, ${per.lab}: not shown, ${cutText(c.cut)}`, top });
    return;
  }
  if (R.empty || known.length < 2) {
    drawResultChart(el, { empty: R.net === null && !R.empty ? 'The desks’ money is not available' : 'No change in this period', label: `Result so far, ${per.lab}: ${R.empty ? 'no change' : 'not known yet'}`, top });
    return;
  }
  // Both lists are chronological. Visit each close once, including all
  // ties at the right edge of an interval, even on a busy intraday chart.
  const closes = c.day && !c.edges ? M.tradesOn(view.ix, per.start, desks) : [];
  let nextClose = 0;
  const lab = p => {
    if (c.day) {
      if (p.edge) return p.edge === 'start' ? 'Start of day' : p.edge === 'now' ? 'Now' : 'Close';
      const sym = [];
      while (nextClose < closes.length && closes[nextClose].closedAt <= p.at) sym.push(closes[nextClose++].symbol);
      return `${viennaTimeHM(new Date(p.at).toISOString())}${p.now ? ', now' : ''}${sym.length ? ` · ${sym.join(', ')} closed` : ''}`;
    }
    return p.gap ? '' : p.edge === 'start' ? 'Start of period' : p.edge === 'tracking' ? `Tracking from ${M.fmtDM(p.k)}` : p.now ? 'Today, now' : M.fmtDDM(p.k);
  };
  pts.forEach(p => { p.lab = lab(p); });
  const axisText = p => (c.day ? (p.edge ? (p.edge === 'start' ? 'start' : p.edge) : viennaTimeHM(new Date(p.at).toISOString())) : p.edge === 'start' ? 'start' : M.fmtDM(p.k));
  // The axis is real time: the period's own span (Day: its points), labelled at
  // the first and last points and the point nearest the middle, if it is clear of both.
  const [x0, x1] = c.domain, span = x1 - x0 || 1;
  const first = known[0], last = known[known.length - 1];
  const middle = known.reduce((a, p) => (Math.abs(p.x - (x0 + x1) / 2) < Math.abs(a.x - (x0 + x1) / 2) ? p : a));
  const marks = [first, ...(middle.x - first.x > span / 5 && last.x - middle.x > span / 5 ? [middle] : []), last];
  const trackAt = c.day ? (view.trackingStart && M.compareDates(per.start, view.trackingStart) <= 0 ? x0 : null) : c.tracking;
  drawResultChart(el, {
    pts, domain: [x0, x1], color, live: M.compareDates(per.end, view.today) >= 0, top, grid: c.day ? [] : timeMarks(per.start, x0, x1),
    // Honest scale: zero is always in view, and the span is at least ±0,5 % of the
    // desks' money at the period start, so a few euros never look like a crash.
    base: M.unitsCents(c.startE),
    xLabels: marks.map((p, i, list) => ({ x: p.x, text: axisText(p), anchor: i === 0 ? 'start' : i === list.length - 1 ? 'end' : 'middle' })),
    marker: trackAt !== null && trackAt !== undefined ? { x: trackAt, text: `tracking from ${M.fmtDM(view.trackingStart)}` } : null,
    label: `Result so far, ${per.lab}: ${R.net === null ? 'not known yet' : eur(R.units.net, true)}`,
    tipFmt: n => `<b>${esc(n[0].lab)}</b> · result so far ${eur(n[0].u ?? n[0].v, true)}`,
  });
}

// The design's quiet time marks, at Vienna midnights inside the domain: every
// day up to 16 days, then Mondays, month starts and finally year boundaries.
export function timeMarks(start, x0, x1) {
  const days = (x1 - x0) / 864e5, out = [];
  const end = dateKeyAt(x1);
  // Keep the full domain, limiting just the background lines. Historic
  // Vienna midnights are expensive, so resolve only the marks we draw.
  const [y, m] = M.ymOf(start), [ey, em] = M.ymOf(end);
  if ((ey - y) * 12 + em - m > 120) {
    const step = Math.ceil((ey - y) / 120);
    for (let year = (Math.floor(y / step) + 1) * step; year <= ey; year += step) {
      const x = M.viennaMidnight(M.dateKey(year, 0, 1));
      if (x < x1) out.push(x);
    }
    return out;
  }
  const nextMonth = k => M.addDays(M.dateKey(...M.ymOf(k), 1), M.daysIn(...M.ymOf(k)));
  let k = days <= 16 ? M.addDays(start, 1) : days <= 120 ? M.addDays(M.monday(start), 7) : nextMonth(start);
  while (M.compareDates(k, end) <= 0) {
    const x = M.viennaMidnight(k);
    if (x >= x1) break;
    out.push(x);
    k = days <= 16 ? M.addDays(k, 1) : days <= 120 ? M.addDays(k, 7) : nextMonth(k);
  }
  return out;
}

// The seam. A description is either { empty, label, top } or the line: its
// points ({ x, v, u, lab }, v null for a break), x domain, colour, whether it
// runs to now, the period-start money for the minimum span, the time marks,
// axis labels, the tracking marker, the accessible label and the crosshair
// text. The design's line: one thin stroke without an area, its end marked,
// zero dashed (CSS).
function drawResultChart(el, spec) {
  if (spec.empty) {
    drawChart(el, { series: [], xDomain: [0, 1], empty: true, emptyText: spec.empty, label: spec.label, pad: { t: spec.top } });
    return;
  }
  drawChart(el, {
    series: [{ pts: spec.pts, color: spec.color, live: spec.live, w: 1.8, area: false }], xDomain: spec.domain, zero: true, strongZero: true, yFmt: eurAxis, ticks: 4,
    base: spec.base, pad: { t: spec.top }, vlines: (spec.grid ?? []).map(x => ({ x })), xLabels: spec.xLabels, marker: spec.marker, label: spec.label, tipFmt: spec.tipFmt,
  });
}
