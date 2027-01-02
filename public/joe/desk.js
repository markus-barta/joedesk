// Desk: health line and details, Today, the three desks, positions and the
// kept holdings. Every number keeps its panel state; matching snapshot captions
// are shared once, while different ages and reasons stay beside their values.
import { $, icon, term, scopeInfo, setTermDetails, st, bn, pl, deskMark, inlineMark, symBadge, ageSpan, patch, statePhrase, stateCaption, reservedCaption, interactionWithin, NOT_EXACT, dashWords } from './ui.js';
import { esc, amountOf, money, currencySymbol, eur, age, quantity, sumByCurrency, timeHM, timeHMS, viennaTimeHM, updatedShort, dayDDM, dayDM, dateTimeFull, isZero, arrowOf, localDay, ledgerSize, digits, MINUS, NB, joinUnits } from './format.js';
import { boardHealthPresentation, boardDiagnostics, brokerState, brokerOffText, dataAge, cellReason, capital, deskValuesNotExact, STALE_AFTER_S, STUCK_REASON, statusPresentation, executorPresentation } from './health.js';
import { sessionBounds, nextOpen, previousSession, zonedInstant, nyDay, viennaDay, wall, NY, VIENNA, sessionLabel, sessionDayName, zoneGap, USUAL_GAP_HOURS } from './time.mjs';
import { gatewayCheckAgeMs } from './contracts/gateway.mjs';
import { TERMS, termLabel } from './terms.js';
import { drawChart } from './chart.js';
import { DESK_IDS as DESKS, intraday } from './history-model.js';
import { learningLine, PUSHER_STATUS } from './events.js';
import { panelState } from './contracts/panel-state.mjs';
import { decimalUnits, divRound, unitsDecimal, UNIT } from './contracts/decimal.mjs';
import { validInstant } from './contracts/schema-validator.mjs';
import { STARTING_MONEY, sinceStarts, exactCell, todayPercent, todayBase, sincePercent, percentOf, rankDesks } from './performance.js';
import { boardDesks, NOT_EXACT_REASONS, notExactDash, waitingOnPrices, classifyDay, classifyDays, classifyCells, dayChannels, absentPnl, outageValue, trustedCurrent, withGenerationAge, scheduledBrokerOff } from './board-state.js';
// Results' own view of the record (keep policy, money now, bookkeeping
// cuts). results.js imports percentHtml from here; both modules only call
// each other's functions at render time, so the cycle is safe.
import { calAmount, resultsView } from './results.js';
import * as RM from './results-model.js';

const deskFor = (data, id) => boardDesks(data).find(d => d?.id === id);
// The selectors for Results and accounting dates expect a list. A partial
// snapshot can omit a desk or contain an empty slot. Keep the feed intact.
function deskFeeds(feeds) {
  const data = feeds.data?.value;
  if (!data || (Array.isArray(data.desks) && data.desks.findIndex(d => !d) === -1)) return feeds;
  return { ...feeds, data: { ...feeds.data, value: { ...data, desks: boardDesks(data).filter(Boolean) } } };
}
const deskStarts = feeds => sinceStarts(deskFeeds(feeds));
function deskResults(ctx) {
  let feeds = deskFeeds(ctx.feeds);
  const config = feeds['fleet-config']?.value;
  if (config && !Array.isArray(config.desks?.keep)) feeds = { ...feeds, 'fleet-config': undefined };
  const cell = ctx.states.positions;
  const states = cell?.value ? { ...ctx.states, positions: { ...cell, value: openPositionRows(cell) } } : ctx.states;
  return resultsView({ ...ctx, feeds, states });
}
const LABEL = { j: 'J', joe: 'Joe', joel: 'Joel' };
const TONE_ICON = { ok: 'ok', warn: 'half', bad: 'stop', none: 'ring' };
// The Open figure's own label (JOED-153: "Open result"), which JOED-157's
// price-wait and fault wording key on wherever the figure is shown.
const OPEN = termLabel('open');
// "10 Sep" for a New York day; "Since 10 Sep", or "Since start" when the day is unknown.
const dayText = day => dayDM(zonedInstant(day, '12:00:00', NY), NY);
export const sinceLabel = day => day ? `Since ${dayText(day)}` : 'Since start';
const STATE = {
  working: { tone: 'ok', icon: 'work', word: 'Working' },
  'sit-out': { tone: 'none', icon: 'pause', word: 'Sitting out' },
  stuck: { tone: 'bad', icon: 'stop', word: 'Stuck' },
  closed: { tone: 'none', icon: 'clock', word: 'Market closed' },
};

// The same reading order and disclosure choices at every width, for this visit only.
const expanded = new Set(['positions']);
export function syncDeskDisclosures() {
  for (const control of document.querySelectorAll('[data-desk-disclosure]')) {
    const open = expanded.has(control.dataset.deskDisclosure);
    if (control.getAttribute('aria-expanded') !== String(open)) control.setAttribute('aria-expanded', String(open));
    const body = document.getElementById(control.getAttribute('aria-controls'));
    if (body.hidden !== !open) body.hidden = !open;
  }
  const sentence = document.querySelector('#heroL .say > span');
  if (sentence && sentence.parentElement.title !== sentence.textContent) sentence.parentElement.title = sentence.textContent;
}
export function toggleDeskDisclosure(key) {
  if (expanded.has(key)) expanded.delete(key); else expanded.add(key);
}

// Compare the reader's words: gateway_down and upstream_lost deliberately
// describe the same problem. Only repeated, affected reasons can be shared.
export function sharedSectionReason(cells) {
  const counts = new Map();
  for (const cell of cells) {
    if (!cell?.reason || cell.state === 'fresh' || cell.recorded) continue;
    const reason = cellReason(cell.reason);
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).find(([, count]) => count > 1)?.[0] ?? null;
}

// Shared hero and Account lines use the same not-exact words as the cards.
export function sharedSectionPhrase(cell) {
  return cell?.value == null && NOT_EXACT_REASONS.has(cell?.reason)
    ? `Numbers: ${statePhrase(cell, '').text}`
    : `Numbers unavailable · ${esc(cellReason(cell.reason))}`;
}

// Open's pending prices have their own word. Keep this scoped to Open so
// Today's fault vocabulary and last-good observation ages stay unchanged.
function figurePhrase(cell, key, label, held, sharedReason = null) {
  const p = statePhrase(cell, key, held, sharedReason);
  if (label === OPEN && waitingOnPrices(cell)) return { ...p, text: 'waiting on prices' };
  if (['Today', OPEN].includes(label) && cell?.state === 'broken' && cell.value != null && !cell.retained)
    return { ...p, text: `unavailable · ${p.text}` };
  return p;
}

// Rank the actual selector states, including retained values. A fresh panel
// may still contain partial rows; those reasons join the same summary ranking.
export function disclosureProblem(candidates) {
  const severity = { bad: 3, warn: 2, none: 1 };
  const problems = candidates.flatMap(([label, cell, caption]) => {
    if (cell?.recorded) return [];
    // A figure's own marker (Results' Partial or Stale, the record's state, a
    // missing day's money), in its own words.
    if (cell?.mark) return [{ tone: cell.mark.tone, icon: cell.mark.icon, priority: cell.mark.priority ?? (cell.mark.tone === 'bad' ? 3 : severity[cell.mark.tone] ?? 2),
      why: null, reason: cell.mark.why, label: `${label}: ${cell.mark.state}` }];
    const p = figurePhrase(cell, '', label);
    if (p.state === 'fresh') return [];
    const state = label === OPEN && waitingOnPrices(cell) ? 'waiting on prices'
      : notExactDash(cell) ? NOT_EXACT : cell?.retained ? 'last good' : p.state === 'stale' ? 'stale'
      : p.state === 'not reported' ? 'not reported' : 'unavailable';
    const reason = cell?.reason ?? (p.state === 'not reported' && !['Today', OPEN].includes(label) ? 'feed_not_received' : null);
    // Unavailable money leads even when its honest not-exact icon is neutral;
    // an old check-in must not obscure that the row's figures are unknown.
    const priority = cell?.state === 'broken' || state === 'unavailable' ? 3 : severity[p.tone];
    const why = state === 'waiting on prices' ? null : reason ? cellReason(reason) : null;
    return [{ tone: p.tone, icon: p.icon ?? TONE_ICON[p.tone], priority, why, reason: caption || why === state ? null : why, label: `${label}: ${caption ? caption[0].toLowerCase() + caption.slice(1) : state}` }];
  });
  problems.sort((a, b) => b.priority - a.priority || severity[b.tone] - severity[a.tone]);
  if (!problems.length) return null;
  const summarize = list => {
    if (!list.length) return null;
    const seen = new Set();
    const detail = list.map(p => {
      const suffix = p.reason && !seen.has(p.reason) ? ` · ${p.reason}` : '';
      seen.add(p.reason);
      return p.label + suffix;
    }).join('; ');
    const first = list[0];
    return { tone: first.tone, icon: first.icon, text: first.label + (first.reason ? ` · ${first.reason}` : ''), detail };
  };
  // A position section's header shares the reason its body states ("Prices
  // unavailable · …"), so the open header never repeats the body's line and
  // keeps every other warning; any other header, the reason its figures repeat.
  const sharedReason = candidates.filter(([, cell]) => Array.isArray(cell?.value)).map(([, cell]) => positionSectionReason(cell)).find(Boolean) ??
    sharedSectionReason(candidates.map(([, cell]) => cell)) ?? null;
  return { ...summarize(problems), sharedReason,
    expanded: sharedReason ? summarize(problems.filter(p => p.why !== sharedReason)) : null };
}
function recordedNote(text) {
  return text ? { tone: 'none', icon: 'clock', text, detail: text } : null;
}
function recordedSummary(cell) {
  if (!cell?.recorded) return null;
  const amount = moneyUnits(cell.value);
  const text = amount === null ? capital(cell.recorded) : `${eur(amount)} · ${cell.recorded}`;
  // The expanded panel already captions each figure.
  return { ...recordedNote(text), sharedReason: cell.reason };
}
function problemHtml(problem) {
  const html = p => p ? `${icon(p.icon, `i tone-${p.tone}`)}<span class="summary-text" title="${esc(p.detail)}" aria-hidden="true">${esc(p.text)}</span><span class="vh">${esc(p.detail)}</span>` : '';
  return problem?.sharedReason ? `<span class="collapsed-summary">${html(problem)}</span><span class="expanded-summary">${html(problem.expanded)}</span>` : html(problem);
}
function disclosureButton(key, label, bodyId, problem = null) {
  return `<button type="button" class="desk-disclosure" data-desk-disclosure="${key}" aria-expanded="${expanded.has(key)}" aria-controls="${bodyId}"><span>${esc(label)}</span><span class="disclosure-warning">${problemHtml(problem)}</span>${icon('chev-d', 'i disclosure-chevron')}</button>`;
}

// A row's not-exact Today's result is no warning of the closed section: no
// column shows that figure and the feed sends it as a not-exact null on every
// row, so it would lead the section's one line for good, ahead of a panel
// that went stale. Shared nulls are explained once in the scope popover.
export function rowProblems(cell) {
  return (cell?.value ?? []).flatMap(row => Object.entries(row.reasons ?? {})
    .filter(([field, reason]) => !(field === 'dayPnl' && NOT_EXACT_REASONS.has(reason)) && !(cell.recorded && reason === 'gateway_unconfirmed'))
    .map(([field, reason]) => [`${row.symbol} ${POSITION_FIELDS[field] ?? field}`, { state: 'broken', value: null, reason }]));
}

// Only a feed that sends check-ins can show one as missing; the v2 feed sends
// none, so its desks never warn about a check-in that does not exist.
export const carriesCheckIns = data => boardDesks(data).some(desk => desk?.heartbeatAt != null);
function heartbeatAge({ feeds, now }, desk) {
  const feed = feeds.data;
  if (!desk?.heartbeatAt || feed.value.receivedAt > now) return null;
  const elapsed = feed.generatedAdvancedAt ? Math.max(0, Date.parse(now) - Date.parse(feed.generatedAdvancedAt)) : 0;
  return gatewayCheckAgeMs({ checkedAt: desk.heartbeatAt }, feed.value.generatedAt, elapsed);
}
// The paper pusher's own valuation sentences (PUSHER_STATUS, events.js) say
// nothing about what a desk is doing; the card's header says that from the
// desk's state instead (M5).

// A phone row's warning: the desk's own figures, state and check-in (History
// no longer feeds a card, so its state is not a desk's problem). Before the
// open the row's first figure is the last session's from Results, so its
// marker or its fault is the problem instead of the Today cell's.
function deskProblem(ctx, id, facts = null) {
  const desk = deskFor(ctx.feeds.data?.value, id);
  const first = facts?.label?.phase === 'last' ? lastSessionProblems(facts.view, facts.last[id]) : [['Today', ctx.states[`desks.${id}.dayPnl`]]];
  // The card shows Results' bars (and before the open its first figure) in
  // every phase, so the row names the Results feed's own state in every phase:
  // an old or kept record, or a failed read. A record that has simply not
  // arrived yet is the bars' own note in the session; before the open it is
  // the row's first figure, so the row says it then.
  const feed = facts?.view ? resultsFeedProblem(facts.view) : null;
  const sayFeed = feed && (feed.state !== 'not reported' || (!facts.off && facts.label?.phase === 'last'));
  const cells = [...first, [termLabel('open'), ctx.states[`desks.${id}.openPnl`]], [sinceLabel(deskStarts(ctx.feeds).days[id]), ctx.states[`desks.${id}.totalPnl`]]];
  if (!facts?.off && desk?.state === 'stuck') cells.unshift(['Desk stuck', { state: 'broken', value: null }]);
  if (desk?.learning?.status === 'blocked') cells.push(['Learning blocked', { state: 'broken', value: null }]);
  const heartbeat = heartbeatAge(ctx, desk);
  if (!facts?.off && desk && carriesCheckIns(ctx.feeds.data.value) && (heartbeat == null || heartbeat / 1000 >= STALE_AFTER_S)) cells.unshift(['Check-in', { state: heartbeat == null ? 'not reported' : 'stale', value: heartbeat }]);
  if (sayFeed) cells.push(['Results', feed]);
  return disclosureProblem(cells);
}
// The last session's figure as row problems: the day's own Partial/Stale
// marker (beside an amount or an empty day's dash) and a day whose money is
// not known. The Results feed's own state is its own row problem (deskProblem).
// A dash that only states a fact (no trades, before the start, a basis change)
// adds nothing itself.
function lastSessionProblems(view, f) {
  const out = [];
  if (!f) return out;
  if ((f.units !== null || f.kind === 'empty') && f.warning) {
    out.push([termLabel('lastsession'), { mark: { state: f.warning.label.toLowerCase(), why: f.warning.text.replace(/^(Partial|Stale): /, ''), tone: 'warn', icon: 'half' } }]);
  }
  if (f.kind === 'money') out.push([termLabel('lastsession'), { mark: { state: 'unavailable', why: f.reason, tone: 'bad', icon: TONE_ICON.bad } }]);
  return out;
}
// The Results feed's own state as a row problem, or null while it is fresh
// and used: a record kept after a rejected read is "last good", an old one
// "stale", each with its age and reason; without a record, its reason.
export function resultsFeedProblem(view) {
  const cell = view.cell;
  if (view.ix) {
    if (!cell || cell.state === 'fresh') return null;
    const ago = cell.ageSeconds == null ? 'age unknown' : `${age(cell.ageSeconds)} ago`;
    // A refused refresh outranks a day's marker in the row's one visible line.
    return { mark: { state: cell.retained ? 'last good' : 'stale', why: cell.reason ? `${ago} · ${cellReason(cell.reason)}` : ago, tone: 'warn', icon: 'half', priority: cell.retained ? 3 : 2 } };
  }
  if (!cell || cell.state === 'not reported') return { state: 'not reported', value: null, reason: view.reason ?? 'feed_not_received' };
  return { state: 'broken', value: null, reason: view.reason ?? cell.reason ?? null };
}

// Keep the session wording in the state tooltip. The second line gives
// the count once with the full gross amount in its accessible name.
function deskOpenHtml({ count, total, currency }) {
  const gross = total === null ? 'unavailable' : money(total, currency);
  const title = `${count} open position${count === 1 ? '' : 's'} · Gross exposure ${gross}`;
  const amount = total === null ? '' : ` · ${compactExposure(total, currency)}`;
  return `<span class="num" data-desk-open style="margin-left:auto" role="img" title="${esc(title)}" aria-label="${esc(title)}">${count}${NB}open${esc(amount)}</span>`;
}

// The compact desk row: the desk, what it is doing, its
// first figure for the session the hero names (labelled "Today" or by the
// session's weekday) and Since start; a tap opens the whole card.
export function compactDesk(ctx, id, facts = deskFacts(ctx)) {
  const desk = deskFor(ctx.feeds.data?.value, id);
  const info = facts.off ? STATE.closed : STATE[desk?.state] ?? { tone: 'none', icon: 'ring', word: 'Not reported' };
  const shared = sharedSectionReason(['dayPnl', 'openPnl', 'totalPnl'].map(name => ctx.states[`desks.${id}.${name}`]));
  const since = sinceLabel(deskStarts(ctx.feeds).days[id]);
  const first = deskFirst(ctx, facts, id);
  const figure = (name, label, shown = label) => {
    const cell = (facts.states ?? ctx.states)[`desks.${id}.${name}`], value = cellView(cell, `compact.${id}.${name}`, { label });
    const marker = cellIcon(cell, shared, name === 'openPnl' ? OPEN : null).replace('cell-state', 'compact-state');
    const characters = value.units === null ? 1 : eur(value.units, true).length;
    return `<span class="compact-figure" data-compact-value="${name}" style="--digits:${characters}"><span class="compact-label">${shown}${marker}${name === 'dayPnl' ? dayEstimateMark(ctx, id) : ''}</span>${value.html}</span>`;
  };
  // Before the open: the last session's Results figure, with Results' marker
  // (its words are in the row's warning line, visible and in the name).
  const lastFigure = f => {
    const marks = lastMarks(facts.view, f);
    const name = f.units === null ? lastDashName(`${LABEL[id]} · ${first.label}`, f, marks) : `${LABEL[id]} · ${first.label}: ${eur(f.units, true)}${marksText(marks)}`;
    const html = f.units === null ? `<span class="bn muted" role="img" title="${esc(name)}" aria-label="${esc(name)}">—</span>` : bn(f.units);
    const marker = marks.length ? `<span class="compact-state tone-warn" role="img" aria-label="${esc(marks.map(m => m.label).join(', '))}">${icon('half')}</span>` : '';
    return `<span class="compact-figure" data-compact-value="dayPnl" style="--digits:${f.units === null ? 1 : eur(f.units, true).length}"><span class="compact-label">${first.short}${marker}</span>${html}</span>`;
  };
  const open = ctx.now && ctx.feeds.data?.value?.mode === 'PAPER' ? deskOpen(ctx.states.positions, id) : null;
  const held = facts.label?.phase === 'live' ? 'open' : 'held';
  const count = open ? `${NB}· ${open.count}${NB}${held}` : '';
  const total = facts.states?.[`desks.${id}.totalPnl`], dated = total?.recorded;
  const note = total?.tradesOnly && first.last?.kind === 'trades' ? capital(dated)
    : facts.off && [first.last?.caption, dated && `${since} · ${dated}`].filter(Boolean).join(' · ');
  const problem = deskProblem(ctx, id, facts) ?? recordedNote(note);
  const trade = facts.off ? '' : lastTradeAge(facts, id) ?? (problem ? '' : 'Last trade unavailable');
  // Warnings and the longer “Last recorded trade” need the whole line on
  // a narrow phone. Keep it visible when a shared warning moves to the card.
  const lineStyle = facts.gaps?.[id] && facts.recent[id].length && trade ? ' style="display:flex;font-size:min(11px,3cqw)"'
    : trade || open ? ` style="${problem ? 'display:flex' : 'grid-column:2/-1'}"` : '';
  return `<button type="button" class="desk-disclosure desk-row" data-desk-disclosure="${id}" aria-expanded="${expanded.has(id)}" aria-controls="detail-${id}">
    ${deskMark(id)}<span class="compact-identity"><strong>${esc(desk?.label ?? LABEL[id])}</strong><span class="compact-word tone-${info.tone}">${icon(info.icon)}<span class="cut-line" title="${esc(info.word + count)}">${esc(info.word)}${count ? `<span class="compact-count" hidden>${count}</span>` : ''}</span></span></span>
    ${first.last ? lastFigure(first.last) : figure('dayPnl', first.label, first.short)}${figure('totalPnl', since)}${icon('chev-d', 'i disclosure-chevron')}
    <span class="disclosure-warning"${lineStyle}>${problemHtml(problem)}${trade ? ageSpan(`trade.${id}`, trade) : ''}${open ? deskOpenHtml(open) : ''}</span></button>`;
}

// Accepted snapshots are immutable between reads. Format this snapshot-only
// explanation once, rather than redoing ledger arithmetic on Desk live ticks.
const executorProblems = new WeakMap();
export function executorProblem(data) {
  if (!data) return null;
  if (executorProblems.has(data)) return executorProblems.get(data);
  const executor = data.safety?.executor;
  const problem = executor?.reason === 'ledger_size_limit' ? 'Trade record is full: new orders refused'
    : executor?.status === 'degraded' && executor.reason === 'results_capture_failed'
      ? `Paper executor degraded: ${executorPresentation(executor, data.safety.halt).reason.replace(' — ', ', ')}` : null;
  const ledger = problem ? ledgerSize(executor) : null;
  const sentence = problem ? `${problem}${ledger ? ` (${ledger.text})` : ''}.` : null;
  executorProblems.set(data, sentence);
  return sentence;
}

// Dashes are named by dashWords (ui.js), shared with Cash.
export { dashWords };

// One money cell: the value (or a dash) and a caption for exactly the state
// the shared selector gave it, with this cell's own age and reason. A fresh
// value keeps the designed caption.
export function cellView(cell, key, { signed = true, caption = '', sharedReason = null, label = null } = {}) {
  const value = cell?.value ?? null;
  const units = moneyUnits(value);
  const n = units === null ? null : amountOf(value);
  const priceWait = label === OPEN && waitingOnPrices(cell);
  const missingLabel = `${label}: ${cell?.recorded ?? (priceWait ? 'waiting on prices' : dashWords(cell?.reason))}`;
  const html = units === null && label ? `<span class="bn muted" role="img" title="${esc(missingLabel)}" aria-label="${esc(missingLabel)}">—</span>` : bn(units, value?.currency ?? 'EUR', signed);
  return { html, caption: priceWait ? 'Waiting on prices' : stateCaption(cell, key, caption, undefined, sharedReason), state: cell?.state ?? 'not reported', n, units };
}

// One snapshot-level caption. A different reason, age, retention or missing
// value remains local to its cell; only an identical state is shared.
export function boardCaptionCell(ctx) {
  const data = ctx.feeds.data?.value;
  if (!data || !ctx.now) return null;
  const cell = withGenerationAge(panelState(ctx.feeds.data, data, null, ctx.now), ctx.feeds.data, ctx.now);
  if (data.receivedAt > ctx.now) return { ...cell, state: 'broken', reason: 'clock_regressed', value: null, retained: false };
  return cell.state === 'fresh' ? null : cell;
}
export function sharesBoardCaption(cell, board) {
  return Boolean(board && cell && ['state', 'reason', 'retained', 'ageSeconds'].every(k => cell[k] === board[k]) &&
    (cell.health?.available ?? (cell.value != null)) === (board.value != null));
}
function cellIcon(cell, sharedReason = null, figureLabel = null) {
  if (!cell || cell.state === 'fresh' || cell.recorded) return '';
  const p = figurePhrase(cell, '', figureLabel);
  if (figureLabel === OPEN && waitingOnPrices(cell)) return `<span class="cell-state tone-${p.tone}" role="img" aria-label="Waiting on prices">${icon(p.icon)}</span>`;
  // A not-exact dash names itself (dashWords); its info icon only marks it, with
  // the same words as a pointer tip, so a screen reader hears the reason once.
  if (notExactDash(cell)) return `<span class="cell-state tone-${p.tone}" aria-hidden="true" title="${esc(capital(statePhrase(cell, '', undefined, sharedReason).text))}">${icon(p.icon)}</span>`;
  const label = `${capital(p.state)}${cell.reason && cellReason(cell.reason) !== sharedReason ? ` · ${cellReason(cell.reason)}` : ''}`;
  return `<span class="cell-state tone-${p.tone}" role="img" aria-label="${esc(label)}">${icon(p.icon ?? TONE_ICON[p.tone])}</span>`;
}
export function percentHtml(hundredths) {
  if (hundredths === null) return '';
  const sign = hundredths < 0n ? MINUS : hundredths > 0n ? '+' : '';
  return `<span class="performance-pct${hundredths ? hundredths > 0n ? ' gain' : ' loss' : ''}">${sign}${digits(hundredths * UNIT / 100n, 2)}${NB}%</span>`;
}

function healthFacts(ctx, health) {
  const { states, feeds, now } = ctx;
  const data = feeds.data?.value;
  const reason = esc(capital(health.reason === 'board_ok' ? 'numbers up to date' : health.explanation));
  const facts = [`<span class="st ${health.statusTone} why">${icon(TONE_ICON[health.statusTone])}<span>${reason}</span></span>`];
  if (data) {
    const broker = brokerState(states, data);
    const words = { OK: `checked ${ageSpan('strip.broker', `${age(states.gateway?.ageSeconds)} ago`)}`, degraded: 'unstable', down: 'down', unsure: 'has not checked in' };
    facts.push(health.off ? st('none', `${term('broker')} off`, 'clock') : st(broker.tone, `${term('broker')} ${words[broker.word]}`));
    facts.push(states.halt?.value == null ? st('none', `${term('halt')} not reported`) : st(states.halt.value ? 'bad' : 'ok', `${term('halt')} ${states.halt.value ? 'on' : 'off'}`));
    const { receipt, frozen } = dataAge(feeds, now);
    const dated = validInstant(data.generatedAt);
    const dataTone = !dated || feeds.data.reason || frozen >= STALE_AFTER_S ? 'warn' : 'ok';
    facts.push(st(dataTone, `${term('datafrom', dated ? `Data from ${timeHMS(data.generatedAt)}` : 'Data time unknown')}${receipt >= STALE_AFTER_S ? ` · ${ageSpan('strip.data', `${age(receipt)} old`)}` : ''}`));
  } else {
    const why = feeds.data?.reason && feeds.data.reason !== 'feed_not_received' ? feeds.data.reason : null;
    facts.push(st('none', `${term('broker')} not reported`), st('none', `${term('halt')} not reported`));
    facts.push(why ? st('bad', `No data · ${esc(cellReason(why))}`) : st('none', 'No data yet'));
  }
  return `<div class="health-facts">${facts.join('')}</div>`;
}

function dayMethodLabel(source) {
  if (!source || source.status !== 'available') return null;
  const start = validInstant(source.periodStart) ? timeHM(source.periodStart) : null;
  if (source.method === 'sod-virtual-equity') return start ? `Counted from ${start}${source.periodStart && wall(source.periodStart, NY).slice(11, 16) === '00:00' ? ' (midnight in New York)' : ''}` : 'Counted from the start of the day';
  if (source.method === 'session-open-estimate') return `Estimated from the session open${start ? ` at ${start}` : ''}`;
  if (source.method === 'ib-daily-pnl') return 'Reported by Interactive Brokers';
  return null;
}
function dayEstimateMark(ctx, id) {
  const cell = ctx.states[`desks.${id}.dayPnl`], source = cell?.valueSource;
  if (cell?.value == null || source?.status !== 'available' || source.method !== 'session-open-estimate') return '';
  return `<span class="estimate-mark" role="img" aria-label="${esc(dayMethodLabel(source))}">Estimated</span>`;
}
function openMethodLabel(source) {
  if (!source || source.status !== 'available') return null;
  return source.method === 'ib-unrealized-pnl' ? 'Valued by Interactive Brokers' : source.method === 'owned-lots-current-mark-fx' ? 'Valued from the desks’ own purchases at the last price' : null;
}

function statusRows(rows) {
  if (!rows.length) return '';
  return `<dl style="grid-template-columns:min(40%,150px) minmax(0,1fr);overflow-wrap:anywhere">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
}

export function healthPop(ctx, health) {
  const { states, feeds, now } = ctx;
  const data = feeds.data?.value;
  const problems = boardDiagnostics(states, feeds, now);
  const executor = executorProblem(data);
  if (executor) problems.push(executor);
  const rows = [], calculations = [];
  if (data) {
    const { receipt } = dataAge(feeds, now);
    const gateway = data.safety?.gateway;
    const broker = brokerState(states, data);
    rows.push(['Data', `${validInstant(data.generatedAt) ? dateTimeFull(data.generatedAt) : 'Data time unknown'} · ${ageSpan('pop.data', receipt == null ? 'age unknown' : `${age(receipt)} old`)} · refreshes every 15${NB}s`]);
    rows.push(['Broker connection', health.off ? 'Scheduled break · connection unconfirmed' : `${broker.word === 'OK' ? 'Answering' : broker.word === 'down' ? 'Down' : broker.word === 'degraded' ? 'Unstable' : 'Not confirmed'}${gateway?.reason ? ` · ${esc(cellReason(gateway.reason))}` : ''}${validInstant(gateway?.checkedAt) ? ` · checked ${timeHMS(gateway.checkedAt)}` : ' · no check reported'}`]);
    rows.push(['Emergency stop', data.safety?.halt == null ? 'Not reported' : data.safety.halt ? `On: ${esc(cellReason(data.safety.haltReason))}` : 'Off']);
    if (carriesCheckIns(data)) rows.push([term('heartbeat'), boardDesks(data).filter(desk => DESKS.includes(desk?.id)).map(desk => {
      const ms = heartbeatAge(ctx, desk);
      const missing = desk.heartbeatAt && receipt == null ? 'age unknown' : 'not reported';
      return `<span style="display:inline-block;max-width:100%">${esc(desk.label ?? LABEL[desk.id])}: ${ms == null ? missing : ageSpan(`pop.hb.${desk.id}`, `${age(ms / 1000)} ago`)}</span>`;
    }).join(' · ')]);
    const days = classifyDays(states, data), ownDay = dayChannels(data, 'today');
    const ownDayReasons = [ownDay.moneyReason, ownDay.source?.reason].filter(Boolean);
    // A fault inherited from a desk changes the household caption, while the
    // existing per-desk row still explains its original not-exact total.
    const inheritedDayFault = DESKS.some(id => days[id].kind === 'fault') && ownDayReasons.length > 0 && ownDayReasons.every(reason => NOT_EXACT_REASONS.has(reason));
    // Even on a green board a desk may have an estimate or a missing value.
    // Only move the method and its conversions together for an exact Today.
    const method = dayMethodLabel(ownDay.source);
    const knownStart = ownDay.source?.method !== 'sod-virtual-equity' || validInstant(ownDay.source.periodStart);
    const dayRows = method && knownStart && Object.values(days).every(day => day.kind === 'exact' && !day.estimated) ? calculations : rows;
    if (!health.off) dayRows.push(['Today’s result', esc(days.today.reason === 'family_projection_unavailable' ? `Not available · ${cellReason(days.today.reason)}`
      : days.today.kind === 'notExact' || inheritedDayFault ? dayBreakdown(states, data)
      : method ?? `Not available · ${cellReason(ownDay.source?.reason ?? states['today.dayPnl']?.reason ?? 'feed_not_received')}`)]);
    for (const id of DESKS) {
      const fx = dayChannels(data, id).source?.fx;
      if (days[id].kind === 'exact' && validInstant(fx?.start?.observedAt) && validInstant(fx?.end?.observedAt)) dayRows.push([`${LABEL[id]} Today conversion`,
        esc(`converted at the start-of-day rate from ${timeHM(fx.start.observedAt, VIENNA)} and the current rate from ${timeHM(fx.end.observedAt, VIENNA)}`)]);
    }
    // Before the open Desk's first figure is the last session's, from Results.
    const label = now ? sessionLabel(now) : null;
    if (health.off) {
      const last = deskFacts(ctx).last?.all;
      if (last) rows.push(['Last session', esc(`${sessionDayName(label.day)} · ${last.caption ?? last.reason ?? 'Recorded change after fees'}`)]);
    } else if (label?.phase === 'last') {
      const feed = feedMark(deskResults(ctx));
      rows.push(['Last session', esc(`${sessionDayName(label.day)} from Results · Day: closed trades plus still-open movement, after fees${feed ? ` · ${feed.text}` : ''}`)]);
    }
    const opens = Object.values(classifyCells(states, data, 'openPnl'));
    const exactOpen = opens.every(open => open.kind === 'exact');
    const valuation = openMethodLabel(data.pnlSources?.open);
    const openRows = exactOpen && valuation && !opens.some(open => open.estimated) ? calculations : rows;
    openRows.push(['Open positions', esc(states.positions?.recorded ? capital(states.positions.recorded)
      : exactOpen ? valuation ?? 'Each desk exact' : openBreakdown(states, data))]);
    const source = data.source?.label;
    (source ? calculations : rows).push(['Source', `${esc(source ?? 'Not reported')} · paper only`]);
  }
  const since = startsDiffer(feeds);
  // The healthy sentence is a ticking age. Patch its text in place.
  const sentence = statusPresentation(ctx, health).sentence;
  // Extend the opaque heading through the dialog padding while it scrolls.
  return `<div style="position:sticky;top:-16px;z-index:1;background:var(--surface);margin:-16px -18px -8px;padding:16px 18px 8px;
      display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
      <div>
        <h3>${icon(TONE_ICON[health.statusTone])}Board status details</h3>
        <p class="status-sentence">${health.tone === 'green' ? ageSpan('pop.updated', sentence) : esc(sentence)}</p>
      </div>
      <button type="button" class="icon-btn" id="healthClose" aria-label="Close" style="width:44px;height:44px">${icon('x')}</button>
    </div>
    ${healthFacts(ctx, health)}
    <p>${problems.length ? esc(problems.join(' ')) : 'No current problems.'}</p>
    ${deskValuesNotExact(states) ? `<p>${st('none', 'Desk values are not exact', 'info')}</p>` : ''}
    ${since ? `<p class="pstate">${st('warn', esc(since))}</p>` : ''}
    ${statusRows(rows)}
    <p>If a light turns yellow or red: reload once. If it stays, tell Amy what the light says and how old the data is.</p>
    <div style="margin-top:8px">
      ${calculations.length ? `<details class="more-stats">
        <summary>How figures are calculated</summary>${statusRows(calculations)}
      </details>` : ''}
      <button type="button" class="btn quiet link" data-go="history" data-anchor="j-accounting">${icon('book')}J’s bookkeeping${icon('chev-r')}</button>
    </div>`;
}

export function headerHealth(ctx, health) {
  const status = statusPresentation(ctx, health);
  const summary = health.tone === 'green' ? status.announcement : `${status.sentence}.`;
  return { ...status, html: `${icon(health.tone === 'green' ? 'check' : TONE_ICON[health.statusTone], `i tone-${health.statusTone}`)}<span class="lbl"><b data-clamp="1" title="${esc(status.sentence)}"><span class="status-full">${esc(status.sentence)}</span><span class="status-compact">${esc(status.compact)}</span></b></span>${icon('chev-d', 'i status-chevron')}`,
    label: `${summary} Open status details.`, title: status.sentence };
}

// ---------- The New York market block (M3): a linear day bar ----------
// The Vienna day from 00 to 24: the New York day from its midnight (05 or 06),
// the regular session (early closes from the calendar), a "now" marker. Above
// it the market's state and the next session, below it New York's own time
// and how far behind Vienna it is this week. Times are Vienna times.
let gapMemo = null;
const gapOf = now => {
  const hour = Math.floor(Date.parse(now) / 3600000);
  if (gapMemo?.hour !== hour) gapMemo = { hour, gap: zoneGap(now) };
  return gapMemo.gap;
};
export function nyLine(now) {
  const gap = gapOf(now);
  return `New York ${timeHM(now, NY)} · ${gap.hours}${NB}h behind${gap.until ? ` until ${sessionDayName(gap.until)}` : ''}${gap.hours !== USUAL_GAP_HOURS ? ` (usually ${USUAL_GAP_HOURS}${NB}h)` : ''}`;
}
function dayBar(now) {
  const vday = viennaDay(now), start = Date.parse(zonedInstant(vday, '00:00:00', VIENNA)), end = Date.parse(zonedInstant(RM.addDays(vday, 1), '00:00:00', VIENNA));
  const at = ms => Math.max(0, Math.min(100, (ms - start) / (end - start) * 100)), P = ms => `${at(ms).toFixed(3)}%`;
  const t = Date.parse(now), nyStart = Date.parse(zonedInstant(vday, '00:00:00', NY));
  const s = sessionBounds(zonedInstant(vday, '12:00:00', NY));
  const hm = ms => timeHM(new Date(ms).toISOString());
  let block, ticks, session;
  if (s.openAt) {
    const o = Date.parse(s.openAt), c = Date.parse(s.closeAt), phase = t < o ? 'upcoming' : t < c ? 'live' : 'done';
    block = `<span class="db-sess ${phase}" style="left:${P(o)};width:${(at(c) - at(o)).toFixed(3)}%"></span>${phase === 'live' ? `<span class="db-fill" style="left:${P(o)};width:${(at(t) - at(o)).toFixed(3)}%"></span>` : ''}`;
    ticks = `<span style="left:${P(o)}">${hm(o)}</span><span style="left:${P(c)}">${hm(c)}</span>`;
    session = `, regular session ${hm(o)} to ${hm(c)}`;
  } else if (s.reason === 'calendar_unavailable') {
    block = '';
    ticks = '<span class="nyl" style="left:62%">session hours not known</span>';
    session = ', session hours not known';
  } else {
    // A day without a session keeps its usual place, outlined and empty.
    const o = Date.parse(zonedInstant(vday, '09:30:00', NY)), c = Date.parse(zonedInstant(vday, '16:00:00', NY));
    block = `<span class="db-sess none" style="left:${P(o)};width:${(at(c) - at(o)).toFixed(3)}%"></span>`;
    ticks = `<span class="nyl" style="left:${((at(o) + at(c)) / 2).toFixed(3)}%">no session today</span>`;
    session = ', no session today';
  }
  const nowAt = at(t), align = nowAt > 86 ? ' r' : nowAt < 8 ? ' l' : '';
  return `<div class="daybar" role="img" aria-label="${esc(`Vienna day from 00 to 24: the New York day begins at ${hm(nyStart)}${session}; now ${hm(t)}`)}">
      <span class="db-now-l${align}" style="left:${nowAt.toFixed(3)}%">now ${hm(t)}</span>
      <span class="db-track"><span class="db-ny" style="left:${P(nyStart)};right:0"></span>${block}</span><span class="db-now" style="left:${nowAt.toFixed(3)}%"></span>
      <span class="db-ticks"><span class="s" style="left:0">00</span><span style="left:${P(nyStart)}">${hm(nyStart).slice(0, 2)}</span><span class="s nyl" style="left:calc(${P(nyStart)} + 11px)">New York day</span>${ticks}<span class="e" style="left:100%">24</span></span></div>`;
}
const sessionSpan = openAt => {
  const { closeAt } = sessionBounds(openAt);
  return `${timeHM(openAt)}–${timeHM(closeAt)}`;
};
// The market block's words and the phone's one-line summary of them.
export function marketBlock(now) {
  const head = (state, rest = '') => `<div class="mkt-t"><span class="mkt-name">New York market</span>${state ? st(state === 'open' ? 'ok' : 'none', state, state === 'open' ? 'ok' : 'ring') : ''}${rest ? `<span class="rest">${rest}</span>` : ''}</div>`;
  if (!now) return { summary: 'Time not known', html: `${head('')}<div class="mkt-s">Time not known · waiting for the board server’s clock</div>` };
  const b = sessionBounds(now);
  if (b.reason === 'calendar_unavailable') return { summary: 'Market hours not known', html: `${head('')}<div class="mkt-s">Market hours not known · the market calendar does not cover this date</div>${dayBarless(now)}` };
  const t = Date.parse(now), next = nextOpen(now), vday = viennaDay(now);
  const nextDay = next && viennaDay(next) === vday ? 'today' : next ? sessionDayName(viennaDay(next)) : null;
  const nextIn = next ? age((Date.parse(next) - t) / 1000) : null;
  let html, summary;
  if (b.rth) {
    const left = age(Math.max(60, (Date.parse(b.closeAt) - t) / 1000)), early = b.close !== '16:00:00';
    html = `${head('open', `closes ${timeHM(b.closeAt)} · ${left} left`)}<div class="mkt-s">${early ? 'Early close today · session' : 'Regular session'} <b>${timeHM(b.openAt)}–${timeHM(b.closeAt)}</b> Vienna</div>`;
    summary = `Open · closes ${timeHM(b.closeAt)} · ${left} left`;
  } else {
    const after = b.closeAt && t >= Date.parse(b.closeAt), none = !b.openAt;
    const weekend = none && [0, 6].includes(new Date(`${b.day}T12:00:00.000Z`).getUTCDay());
    const rest = after ? `since ${timeHM(b.closeAt)}` : none ? `for the ${weekend ? 'weekend' : 'holiday'}` : '';
    const sub = !next ? 'Next session not known' : nextDay === 'today'
      ? `Next session today <b>${sessionSpan(next)}</b> · opens in <b>${nextIn}</b>` : `Next session <b>${nextDay}, ${sessionSpan(next)}</b> Vienna`;
    html = `${head('closed', rest)}<div class="mkt-s">${sub}</div>`;
    summary = !next ? 'Closed' : nextDay === 'today' ? `Closed · opens ${timeHM(next)} · in ${nextIn}`
      : `${after ? `Closed at ${timeHM(b.closeAt)}` : none ? `Closed for the ${weekend ? 'weekend' : 'holiday'}` : 'Closed'} · next ${nextDay}, ${timeHM(next)}`;
  }
  return { summary, html: `${html}${dayBar(now)}<div class="mkt-ny">${nyLine(now)}</div>` };
}
// The open card already gives the full market status above its day bar.
// Ease the tracking back to normal above the narrowest phone widths.
export const marketTitle = summary => expanded.has('chart') ? 'Market hours'
  : `New York<span class="market-suffix"> market</span><span class="dis-sub" style="letter-spacing:clamp(-.035em,1vw - 4px,0em)"><span class="vh"> · </span>${esc(summary)}</span>`;
// Without the calendar there is no session to place; New York's time still is.
const dayBarless = now => `<div class="mkt-ny">${nyLine(now)}</div>`;

const byDesk = (a, b) => DESKS.indexOf(a) - DESKS.indexOf(b);
export const deskNames = ids => ids.length > 1 ? `${ids.slice(0, -1).map(id => LABEL[id]).join(', ')} and ${LABEL[ids.at(-1)]}` : LABEL[ids[0]];
// Each desk's own Today in plain words, grouped by word and reason in desk
// order, from the one classifier the light uses (classifyDays, every channel):
// exact or estimated figures, not-exact dashes, and faults named by their
// cell's state. Nothing is computed from money.
export function deskDays(states, data, field = 'dayPnl') {
  const days = classifyCells(states, data, field), groups = [];
  for (const id of DESKS) {
    const cell = states[`desks.${id}.${field}`], day = days[id];
    const priceWait = field === 'openPnl' && day.kind === 'notExact' && day.reason === 'open_pnl_unavailable';
    const word = priceWait ? cell?.retained ? 'last good' : 'waiting on prices'
      : day.kind === 'exact' ? day.estimated ? 'estimated' : 'exact' : day.kind === 'notExact' ? NOT_EXACT
      : cell?.retained ? 'last good' : cell?.state === 'stale' ? 'stale'
        : cell?.value == null && (cell?.state ?? 'not reported') === 'not reported' ? 'not reported' : 'unavailable';
    const why = word === 'waiting on prices' ? null : day.reason ? cellReason(day.reason) : null;
    const reason = why !== word ? why : null;
    const group = groups.find(g => g.word === word && g.reason === reason);
    if (group) group.ids.push(id); else groups.push({ word, reason, ids: [id] });
  }
  return groups;
}
// Details: every desk's Today, exact ones first, e.g. "Exact for Joel; not
// exact for J and Joe · start-of-day value missing". This one row is also
// how Details explains a green light beside a not-exact Today (Amy's A3).
// A household withheld as not exact while every desk is exact says so itself:
// "Household not exact · <reason>; each desk exact".
const DAY_ORDER = ['exact', 'estimated', NOT_EXACT, 'waiting on prices'];
const dayRank = g => DAY_ORDER.includes(g.word) ? DAY_ORDER.indexOf(g.word) : DAY_ORDER.length;
export function dayBreakdown(states, data) {
  const groups = deskDays(states, data).sort((a, b) => dayRank(a) - dayRank(b) || byDesk(a.ids[0], b.ids[0]));
  const today = classifyDays(states, data).today;
  if (today.kind === 'notExact' && groups.every(g => ['exact', 'estimated'].includes(g.word))) {
    const why = cellReason(today.reason);
    const desks = groups.length === 1 && groups[0].word === 'exact' ? 'each desk exact' : groups.map(g => `${g.word} for ${deskNames(g.ids)}`).join('; ');
    return `Household not exact${why !== NOT_EXACT ? ` · ${why}` : ''}; ${desks}`;
  }
  return capital(groups.map(g => `${g.word} for ${deskNames(g.ids)}${g.reason ? ` · ${g.reason}` : ''}`).join('; '));
}

// Open uses the same classification as the light. A household-only gap must
// explain itself even when each desk is exact. Keep household faults beside
// the desk breakdown too, so a desk gap never drops the household's fault.
function openBreakdown(states, data) {
  const groups = deskDays(states, data, 'openPnl').sort((a, b) => dayRank(a) - dayRank(b) || byDesk(a.ids[0], b.ids[0]));
  const household = classifyCells(states, data, 'openPnl').today;
  const eachExact = groups.every(g => g.word === 'exact');
  if (household.kind === 'fault' || (household.kind === 'notExact' && eachExact)) {
    const word = household.kind === 'notExact' ? household.reason === 'open_pnl_unavailable' ? 'waiting on prices' : NOT_EXACT : 'unavailable';
    const why = word === 'waiting on prices' ? null : household.reason ? cellReason(household.reason) : null;
    const desks = eachExact ? 'each desk exact' : groups.map(g => `${deskNames(g.ids)}: ${g.word}${g.reason ? ` · ${g.reason}` : ''}`).join('; ');
    return `Household ${word}${why && why !== word ? ` · ${why}` : ''}; ${desks}`;
  }
  return groups.map(g => `${deskNames(g.ids)}: ${g.word}${g.reason ? ` · ${g.reason}` : ''}`).join('; ');
}

// Details flags a closed-trade record that starts on another day than a
// desk's effective Since start, naming the days each desk actually counts
// from, and which desks Desk then shows without a date until they agree.
export function startsDiffer(feeds) {
  const starts = deskStarts(feeds);
  if (!starts.conflict) return null;
  const groups = [];
  for (const id of DESKS) {
    const group = groups.find(g => g.day === starts.effective[id]);
    if (group) group.ids.push(id); else groups.push({ day: starts.effective[id], ids: [id] });
  }
  const counts = groups.map((g, i) => `${deskNames(g.ids)}${i ? '' : g.ids.length > 1 ? ' count' : ' counts'} from ${dayText(g.day)}`).join(', ');
  const undated = DESKS.filter(id => starts.days[id] === null);
  const shown = undated.length ? ` Desk shows no date${undated.length === DESKS.length ? '' : ` for ${deskNames(undated)}`} until they agree.` : '';
  return `Since start dates differ: Results start on ${dayText(starts.trackingStart)}; ${counts}.${shown}`;
}

// Household results need all three desks. Inherited faults name the faulty
// desks first, with their reasons, then any not-exact desks. The household is
// unavailable even if a faulty desk still shows its last good observation;
// its caption names that desk's own word, as do Details and the cards.
// For a not-exact Today, preserve the existing shared-reason presentation.
export function householdPnlReason(states, data, field, sharedReason = null) {
  if (absentPnl(states, data, field)) return null;
  const results = classifyCells(states, data, field);
  const faulty = DESKS.filter(id => results[id].kind === 'fault');
  if (results.today.kind === 'fault' && faulty.length) {
    const cell = states[`today.${field}`], reason = results.today.reason;
    // Keep a figure's own fault, shared outage wording and retained ages.
    // Desk attribution explains only a household dash inherited from desks.
    if (cell?.value != null || outageValue(cell) || NOT_EXACT_REASONS.has(cell?.reason)
      || (reason && cellReason(reason) === sharedReason && states.gateway?.reason && cellReason(states.gateway.reason) === sharedReason)
      || (reason !== 'source_unavailable' && !faulty.some(id => results[id].reason === reason))) return null;
    const groups = deskDays(states, data, field).filter(g => !['exact', 'estimated'].includes(g.word));
    const isFault = g => g.ids.some(id => results[id].kind === 'fault');
    groups.sort((a, b) => Number(isFault(b)) - Number(isFault(a)) || byDesk(a.ids[0], b.ids[0]));
    return capital(groups.map(g => `${g.word} for ${deskNames(g.ids)}${isFault(g) && g.reason && g.reason !== sharedReason ? ` · ${g.reason}` : ''}`).join('; '));
  }
  if (results.today.kind !== 'notExact') return null;
  // An all-price-wait household keeps its producer wording through retained
  // observations. Mixed not-exact blockers still need every desk named.
  if (field === 'openPnl' && results.today.reason === 'open_pnl_unavailable' &&
      !DESKS.some(id => results[id].kind === 'notExact' && results[id].reason !== 'open_pnl_unavailable')) return null;
  // Name every desk blocker, including mixed waiting and not-exact states.
  // With no desk blocker the producer's own household caption stays below.
  const blocking = deskDays(states, data, field).filter(g => !['exact', 'estimated'].includes(g.word));
  if (!blocking.length) return null;
  if (blocking.length === 1) {
    const [{ word, reason, ids }] = blocking, all = ids.length === DESKS.length;
    if (all && (reason ?? word) === sharedReason) return '';
    return capital(`${word}${all ? '' : ` for ${deskNames(ids)}`}${reason && reason !== sharedReason ? ` · ${reason}` : ''}`);
  }
  // Several states: name the desks per state; each card keeps its own reason.
  const words = [];
  for (const g of blocking) {
    const same = words.find(w => w.word === g.word);
    if (same) same.ids.push(...g.ids); else words.push({ word: g.word, ids: [...g.ids] });
  }
  return capital(words.map(w => `${w.word} for ${deskNames(w.ids.sort(byDesk))}`).join('; '));
}
export const householdDayReason = (states, data, sharedReason = null) => householdPnlReason(states, data, 'dayPnl', sharedReason);

// ---------- The session Desk names (M1) and Results' Day figures (A2, M4) ----------
// Desk's links into Results and History (M6). Results reads period, date (a
// Vienna date, which is also the session's New York date) and desk.
export const resultsHref = (period, date, desk = 'all') => `#results?period=${period}${date ? `&date=${date}` : ''}&desk=${desk}`;
export const MONEY_HISTORY_HREF = '#history?range=week&mode=money';

// The regular sessions up to and including a New York day, oldest first: at
// most `count`, none before `from` (Results' tracking start) and none past a
// day the pinned calendar does not cover.
export function sessionDays(day, count, from = null) {
  const days = [];
  for (let d = day, steps = 0; days.length < count && steps < 4 * count + 12; steps++, d = RM.addDays(d, -1)) {
    if (from && d < from) break;
    const s = sessionBounds(zonedInstant(d, '12:00:00', NY));
    if (s.reason === 'calendar_unavailable') break;
    if (s.openAt) days.unshift(d);
  }
  return days;
}

// Results' Partial/Stale marker for one date, in Results' own words and order
// (results.js dayWarning: a missing daily summary first, then partial coverage).
export function sessionWarning(view, k, desks) {
  if (!view.ix || k >= view.today) return null;
  if (view.ix.missingDays?.has(k) && RM.dayResult(view.ix, k, desks).count > 0) return { label: 'Stale', text: `Stale: daily summary missing for ${RM.fmtDay(k)}` };
  if (view.ix.partialDays?.has(k)) {
    const reason = RM.partialReasonLabel(view.ix.partialDetails?.get(k));
    return k <= RM.addDays(view.today, -2)
      ? { label: 'Stale', text: `Stale: still incomplete; ${reason}` }
      : { label: 'Partial', text: `Partial: this day's record is incomplete. ${reason}` };
  }
  return null;
}

// One date's Results · Day figure for a set of desks, computed exactly as
// Results computes it: the desks' money at that date's close against the
// close before, so closed trades plus still-open movement, after fees. Only
// all three desks have a percentage, on Results' base for the day. Without a
// figure there is one plain reason instead, never a number; `kind` says which
// (feed, start, cut, empty or money), so a row can tell a fault from a fact.
export function resultsDay(view, k, desks) {
  const warning = sessionWarning(view, k, desks);
  if (!view.ix) return { units: null, kind: 'feed', reason: `Results unavailable · ${cellReason(view.reason ?? 'feed_not_received')}`, warning };
  if (view.trackingStart && k < view.trackingStart) return { units: null, kind: 'start', reason: `paper results start on ${RM.fmtDay(view.trackingStart)}`, warning };
  const per = RM.periodOf('day', k, view.today, view.trackingStart);
  const day = RM.rollup(view.ix, per, desks, RM.moneyContext(view.ix, view, per, desks));
  if (day.cut) return { units: null, kind: 'cut', reason: `${deskNames(day.cut.desks)}’s bookkeeping basis changed on ${RM.fmtDDM(RM.viennaDate(day.cut.at))}`, warning };
  // No trade and no change in the record is no evidence of a result: Results'
  // Day hero shows a dash for it ("No trades …"), so Desk never shows € 0 or
  // 0 % for it either.
  if (day.empty) return { units: null, kind: 'empty', reason: 'no trades recorded', warning };
  if (day.units.net === null) return { units: null, kind: 'money', reason: `the desks’ money on ${RM.fmtDDM(k)} is not known`, warning };
  const base = desks.length === DESKS.length ? RM.periodBase(view.ix, view, per, desks) : null;
  return { units: day.units.net, closed: day.units.realised, open: day.units.unreal, trades: day.trades, base, percent: percentOf(day.units.net, base), warning };
}

// Use only the named session and its predecessor. A carried Wednesday
// balance cannot prove Thursday's change, even if Thursday had trades.
function recordedSession(view, label, desks, latest) {
  const normal = resultsDay(view, label.day, desks);
  if (['cut', 'start'].includes(normal.kind)) return normal;
  const before = previousSession(label.openAt)?.day;
  const end = latest?.day === label.day ? latest : RM.recordedEquity(view, desks, label.day, label.day);
  const start = before && RM.recordedEquity(view, desks, before, before);
  const cut = before && view.cuts.some(c => desks.includes(c.desk) && RM.viennaDate(c.at) > before && RM.viennaDate(c.at) <= label.day);
  const warning = normal.warning;
  if (start && end && !cut) {
    const units = end.units - start.units;
    if (!start.history && !end.history && (normal.units === units || (normal.kind === 'empty' && units === 0n))) return normal;
    const base = desks.length === DESKS.length ? start.units : null;
    const caption = start.history || end.history ? 'Change from recorded observations' : 'Change from recorded closes';
    return { units, base, percent: percentOf(units, base), caption, warning };
  }
  const trades = view.ix && RM.dayResult(view.ix, label.day, desks);
  if (trades?.count) return { units: trades.units, caption: 'Closed trades after fees', kind: 'trades', percent: null, warning };
  return { units: null, kind: 'unrecorded', reason: 'no result recorded', warning };
}

// Without a single recorded valuation, the only result we can name is
// the net of the recorded closes. Never use it to reconstruct equity.
function recordedTrades(view) {
  const { ix, nowMs, trackingStart } = view;
  const cutoff = Math.min(nowMs, Date.parse(ix.meta.generatedAt), Date.parse(ix.meta.receivedAt));
  const totals = {};
  for (let k = ix.trades.n - 1; k >= 0; k--) {
    const day = ix.dates[ix.trades.date[k]];
    if (day < trackingStart || ix.trades.closedAt[k] > cutoff) continue;
    for (const id of ['all', DESKS[ix.trades.desk[k]]]) {
      totals[id] ??= { day, units: 0n };
      totals[id].units += ix.trades.net[k];
    }
  }
  return totals;
}

// Display only. The live cells and the Results index never receive a
// backfilled value. Prefer an actual retained P&L over deriving it from
// the corresponding equity and the Results ledger's starting capital.
function recordedMoney(states, { latest, realised }, starts, view) {
  const shown = { ...states };
  const fill = (name, units, recorded, tradesOnly = false) => {
    const cell = states[name];
    if (cell?.recorded && !cell.value && recorded) shown[name] = { ...cell, recorded, tradesOnly,
      state: 'stale', retained: true, value: { amount: unitsDecimal(units), currency: 'EUR' } };
  };
  for (const id of ['all', ...DESKS]) {
    const all = id === 'all', ids = all ? DESKS : [id], prefix = all ? 'today' : `desks.${id}`;
    const last = latest[id], equity = `${prefix}.equity`;
    if (last) fill(equity, last.units, `as of ${RM.fmtDM(last.day)}`);
    const cell = shown[equity], units = moneyUnits(cell?.value);
    if (!cell?.recorded || ids.some(d => starts.differ.includes(d) || !starts.days[d]) ||
        view.cuts.some(c => ids.includes(c.desk) && RM.viennaDate(c.at) >= starts.days[c.desk])) continue;
    const name = `${prefix}.totalPnl`, trades = realised?.[id];
    if (units !== null) fill(name, units - (all ? STARTING_MONEY : RM.START_EQUITY), cell.recorded);
    else if (trades) fill(name, trades.units, `closed trades after fees · as of ${RM.fmtDM(trades.day)}`, true);
  }
  return shown;
}

// Keep the full counts for the quiet-desk proof. Use the indexed net amounts
// for this week's totals and decode only the last few trades per desk.
const RECENT_LIMIT = 3;
const tradeSummaries = new WeakMap();
const emptyTally = () => ({ count: 0, won: 0, lost: 0, net: 0n });
function tallyClose(tally, net) {
  tally.count++;
  tally.net += net;
  if (net >= RM.SCRATCH) tally.won++;
  else if (net <= -RM.SCRATCH) tally.lost++;
}

function closedTrades(ix) {
  if (!ix) return { trades: null, recent: null, comparison: null };
  if (tradeSummaries.has(ix)) return tradeSummaries.get(ix);
  const trades = Object.fromEntries(DESKS.map(id => [id, 0]));
  for (let c = 0; c < ix.agg.count.length; c++) trades[DESKS[c % 3]] += ix.agg.count[c];
  const recent = Object.fromEntries(DESKS.map(id => [id, []]));
  // The trade contract checks open <= close, but a close can still be
  // dated after the report or outside its tracking period. A daily aggregate
  // can include such a close, so use the same cutoff as the recent list.
  const cutoff = Math.min(Date.parse(ix.meta.generatedAt), Date.parse(ix.meta.receivedAt));
  const day = RM.viennaDate(cutoff), monday = RM.monday(day);
  const start = RM.compareDates(ix.meta.trackingStart, monday) > 0 ? ix.meta.trackingStart : monday;
  const desks = Object.fromEntries(DESKS.map(id => [id, { today: emptyTally(), week: emptyTally() }]));
  let remaining = DESKS.reduce((sum, id) => sum + Math.min(trades[id], RECENT_LIMIT), 0);
  for (let k = ix.trades.n - 1; k >= 0; k--) {
    if (ix.trades.closedAt[k] > cutoff) continue;
    const date = ix.dates[ix.trades.date[k]], id = DESKS[ix.trades.desk[k]];
    if (RM.compareDates(date, ix.meta.trackingStart) < 0) break;
    if (RM.compareDates(date, start) >= 0) {
      tallyClose(desks[id].week, ix.trades.net[k]);
      if (date === day) tallyClose(desks[id].today, ix.trades.net[k]);
    } else if (!remaining) break;
    const list = recent[id];
    if (list.length === RECENT_LIMIT) continue;
    list.push(RM.trade(ix, k));
    remaining--;
  }
  const summary = { trades, recent, comparison: { day, start, monday, desks } };
  tradeSummaries.set(ix, summary);
  return summary;
}

// A gap can hide trades even on a day with no listed fills. The open day
// normally starts partial and only indicates a gap with an explicit reason.
function tradeGap(view, from) {
  const { ix, today } = view;
  for (const k of ix.missingDays) if (k >= from && k <= today) return true;
  for (const k of ix.partialDays) {
    if (k >= from && (k < today || (k === today && ix.partialDetails.get(k)?.partialReasons?.length))) return true;
  }
  return false;
}

// One render's session facts: the label, Results' view and, from the record,
// the last session's figures (until the open) and every desk's last ten
// sessions. Recomputed only when the record, History, a bookkeeping cut or the
// session changes; Today's own figures are read from the states on every
// render. A cut at "now" lies after every past day, so it never changes them.
// The last few distinct inputs' facts: the page shows one board at a time,
// and a check that alternates two (with and without a record) stays cheap.
const factsMemos = [];
export function deskFacts(ctx) {
  const now = ctx.now ?? null, session = now ? sessionLabel(now) : null;
  const off = scheduledBrokerOff(ctx.states, ctx.feeds, now);
  // After the close but before New York midnight, today's live cell is
  // already gone. Use that finished session's record just as on Saturday.
  const label = off && session?.phase === 'closed'
    ? { ...session, phase: 'last', text: `Last session · ${sessionDayName(session.day)}` } : session;
  const view = deskResults(ctx);
  if (off) view.cols = ctx.states.history?.value?.columns ?? null;
  const cuts = JSON.stringify(view.cuts.filter(c => !c.now).map(c => [c.desk, c.from, c.at]));
  const dates = deskStarts(ctx.feeds), starts = dates.effective;
  const key = [view.ix, view.cols, view.reason, view.today, view.trackingStart, label?.phase, label?.day, cuts, JSON.stringify(starts), off];
  let memo = factsMemos.find(m => m.key.every((v, i) => v === key[i]));
  if (!memo) {
    const ts = view.trackingStart, { trades, recent, comparison } = closedTrades(view.ix);
    const scopes = [['all', DESKS], ...DESKS.map(id => [id, [id]])];
    const latest = off && Object.fromEntries(scopes.map(([k, ids]) =>
      [k, RM.recordedEquity(view, ids, view.today, ts)]));
    const realised = off && view.ix && Object.values(latest).some(v => !v) ? recordedTrades(view) : null;
    const last = label?.phase === 'last'
      ? Object.fromEntries(scopes.map(([k, ids]) => [k, off ? recordedSession(view, label, ids, latest[k]) : resultsDay(view, label.day, ids)])) : null;
    const days = !label ? [] : label.phase === 'last' ? sessionDays(label.day, 10, ts) : [...sessionDays(RM.addDays(label.day, -1), 9, ts), label.day];
    const bars = Object.fromEntries(DESKS.map(id => [id, days.map(k => label.phase !== 'last' && k === label.day
      ? { day: k, today: true } : { day: k, ...resultsDay(view, k, [id]) })]));
    const quiet = Object.fromEntries(DESKS.map(id => [id, recordedQuiet(view, starts[id], id, trades)]));
    const gaps = recent && Object.fromEntries(DESKS.map(id => {
      const from = recent[id].length === RECENT_LIMIT ? recent[id].at(-1).date : ts;
      return [id, tradeGap(view, from)];
    }));
    const periods = comparison && { ...comparison, todayGap: tradeGap(view, view.today), weekGap: tradeGap(view, comparison.start) };
    memo = { key, value: { last, latest, realised, days, bars, trades, recent, gaps, quiet, periods } };
    factsMemos.unshift(memo);
    if (factsMemos.length > 4) factsMemos.pop();
  }
  const states = off ? recordedMoney(ctx.states, memo.value, dates, view) : ctx.states;
  return { ...memo.value, label, view, now, off, states };
}

// Use the same gross worth as Positions, limited to this desk's paper rows.
// Unknown quantities leave the count uncertain. Missing prices and mixed
// currencies only withhold the amount.
export function deskOpen(cell, id) {
  if (!trustedCurrent(cell)) return null;
  const rows = openPositionRows(cell).filter(row => row.scope === 'stage0' && row.desk === id);
  if (!rows.length || rows.some(unknownQuantity)) return null;
  const { count, total, currency } = exposureFor(rows).exposure;
  return { count, total, currency: currency ?? null };
}

// Keep the small amounts in cents. Round larger totals once to tenths of
// the displayed unit, promoting 999,95k to 1M.
export function compactExposure(total, currency) {
  if (total < 1000n * UNIT) return money(total, currency);
  const prefix = currencySymbol(currency) + NB;
  let scale = UNIT;
  for (const suffix of ['k', 'M', 'B', 'T']) {
    scale *= 1000n;
    const tenths = divRound(total * 10n, scale);
    if (tenths < 10000n) return `${prefix}${tenths / 10n}${tenths % 10n ? `,${tenths % 10n}` : ''}${suffix}`;
  }
  return prefix + calAmount(total).text;
}

// The fresh positions panel's open desk positions, all desks and per desk: the
// rows the desks' Open result counts (a row matched to no desk is not one).
// Null when the panel is not fresh: no count is shown then, never an old one.
export function positionCounts(states) {
  const cell = states.positions;
  if (cell?.state !== 'fresh' || outageValue(cell)) return null;
  const rows = (openPositionRows(cell) ?? []).filter(row => DESKS.includes(row.desk));
  return Object.fromEntries([['all', rows.length], ...DESKS.map(id => [id, rows.filter(row => row.desk === id).length])]);
}
// How positions are held from the session Desk names to the next open:
// overnight, over a weekend, or over a weekday holiday. Nothing while live.
export function heldWord(now, label) {
  if (!now || !label || label.phase === 'live') return '';
  const next = nextOpen(now);
  if (!next) return '';
  let weekend = false, holiday = false;
  for (let d = RM.addDays(label.day, 1); d < nyDay(next); d = RM.addDays(d, 1)) { if (RM.isWeekend(d)) weekend = true; else holiday = true; }
  return weekend ? 'over the weekend' : holiday ? 'over the holiday' : 'overnight';
}
export const positionsText = (count, held = '') => count == null ? '' : count === 0 ? 'no positions'
  : `${count}${NB}position${count === 1 ? '' : 's'}${held ? ` held ${held}` : ''}`;

// A signed amount in its sign's colour; the sign never parts from it.
const signedMoney = (units, currency = 'EUR') => `<span class="num${isZero(units) ? '' : units > 0n ? ' gain' : ' loss'}">${money(units, currency, true)}</span>`;
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const weekdayOf = day => WEEKDAY[new Date(`${day}T12:00:00.000Z`).getUTCDay()];

// The hero's sentence (P1-2): each desk's own figure for the session the hero
// names, in sign colours, then what those figures alone do not say. In the
// session and after the close only desks whose Today is exact through the one
// classifier get a number; the others are named by the figure's caption and
// their cards, so the hero states a not-exact reason once (JOED-148). Without
// any exact desk the sentence says so, as before. Before the open the figures
// are Results' Day figures, and a not-exact Today is said once here, with its
// reason and without a timing promise (A5). Null without a snapshot.
export function heroSentence(ctx, facts = deskFacts(ctx)) {
  const { states } = ctx, data = ctx.feeds.data?.value, label = facts.label;
  if (!data) return null;
  const days = classifyDays(states, data), counts = positionCounts(states), held = heldWord(ctx.now, label);
  const amount = (id, units, estimated = false) => `<span class="desk-pnl">${LABEL[id]} ${isZero(units) ? 'flat' : signedMoney(units)}</span>${estimated ? ' estimated' : ''}`;
  const extra = [];
  if (held && counts?.all) extra.push(positionsText(counts.all, held));
  if (label?.phase === 'last') {
    const shown = DESKS.filter(id => facts.last[id].units !== null);
    if (facts.off && !shown.length) return `No result recorded for ${weekdayOf(label.day)}.`;
    // A desk the record shows without a trade or a change is said as the
    // record says it, "no trades recorded" with the day's own coverage marker
    // (a capture gap can hide trades), never as € 0 or "no trades"; a desk
    // without a figure for another reason is not known.
    const quiet = DESKS.filter(id => facts.last[id].kind === 'empty');
    const qualified = f => (f.warning ? ` (${f.warning.label})` : '');
    // Its figures come from the record: an old or kept record says so here
    // too, as beside the figure, so the sentence (and its tip) never stands
    // without it.
    const feed = feedMark(facts.view), source = feed ? [esc(feed.short)] : [];
    if (!facts.off && days.today.kind === 'notExact') extra.push(`Today: ${householdDayReason(states, data)?.replace(/^Not exact/, NOT_EXACT) || NOT_EXACT}`);
    if (shown.length || (quiet.length && quiet.length < DESKS.length)) {
      const missing = DESKS.filter(id => !shown.includes(id) && !quiet.includes(id));
      return `${weekdayOf(label.day)}: ${[...DESKS.flatMap(id => shown.includes(id) ? [amount(id, facts.last[id].units) + (facts.last[id].kind === 'trades' ? ' closed trades after fees' : '')] : quiet.includes(id) ? [`${LABEL[id]} no trades recorded${qualified(facts.last[id])}`] : []),
        ...(missing.length ? [`${deskNames(missing)} ${facts.off ? 'no result recorded' : 'not known'}`] : []), ...source, ...extra].join(' · ')}`;
    }
    const tail = [...source, ...extra];
    if (quiet.length) return `No trades recorded on ${weekdayOf(label.day)}${qualified(facts.last.all)}${tail.length ? ` · ${tail.join(' · ')}` : '.'}`;
    // No desk has a figure for that day: the figure's caption says why once.
    return extra.length ? capital(tail.join(' · ')) : `No result for ${weekdayOf(label.day)} from the trade record${source.length ? ` · ${source[0]}` : ''}.`;
  }
  const shown = DESKS.flatMap(id => {
    const units = days[id].kind === 'exact' ? exactCell(states[`desks.${id}.dayPnl`]) : null;
    return units === null ? [] : [amount(id, units, days[id].estimated)];
  });
  if (!shown.length) return null;
  const open = days.today.kind === 'exact' ? null : exactCell(states['today.openPnl']);
  return [...shown, ...(open !== null ? [`open result ${signedMoney(open)}`] : []), ...extra].join(' · ');
}

// Results' marker beside a figure from the record: a short visible label, the
// whole sentence for screen readers and as the pointer title.
const markHtml = mark => mark ? ` <span class="st warn" title="${esc(mark.text)}">${icon('half')}<span>${esc(mark.label)}</span></span><span class="vh">: ${esc(mark.text)}</span>` : '';

// The hero's and a card's figure links (M6): the amount stays the link's text.
const figureLink = (html, href, name) => `<a class="fig-link" href="${esc(href)}" aria-label="${esc(name)}">${html}</a>`;
const plainText = html => html.replace(/<[^>]+>/g, '');
// Results' record state, when it is not fresh, beside a figure taken from it.
export const recordState = view => view.cell && view.ix && view.cell.state !== 'fresh'
  ? capital(plainText(statePhrase(view.cell, 'desk.results', 'last good results').text).replace(/^as of/, 'Results as of')) : null;
// The Results feed's own state beside anything Desk takes from the record
// (Last session, the last sessions' bars, the one-row claim), in every phase:
// "Last good" after a rejected read, "Results stale" for an old record, each
// with its age and reason. Null while the record is fresh, and without a
// record, where Desk says Results is unavailable instead of showing data.
export function feedMark(view) {
  const text = recordState(view);
  if (!text) return null;
  const cell = view.cell, ago = cell.ageSeconds == null ? 'age unknown' : `${age(cell.ageSeconds)} ago`;
  // `short`: the state and its age, for a sentence that already names the day.
  return { label: cell.retained ? 'Last good' : 'Results stale', text, short: cell.retained ? `Results last good, ${ago}` : `Results as of ${ago}` };
}
// A last-session figure's markers: the day's own Partial/Stale (beside an
// amount, and beside an empty day's dash, whose "no trades recorded" a
// capture gap could hide trades in) and the feed's state. Both are said;
// neither hides the other.
const lastMarks = (view, f) => [f.units !== null || f.kind === 'empty' ? f.warning : null, f.kind === 'feed' ? null : feedMark(view)].filter(Boolean);
const marksHtml = marks => marks.map(markHtml).join('');
const marksText = marks => marks.map(m => ` · ${m.text}`).join('');
// A dash's own name: its reason, then its markers' words, so a screen reader
// hears the qualifications too.
const lastDashName = (prefix, f, marks) => `${prefix}: ${f.reason}${marksText(marks)}`;
const lastCaption = f => f.units === null ? esc(capital(f.reason)) : f.caption ? esc(f.caption)
  : `closed ${signedMoney(f.closed)} · still open ${signedMoney(f.open)}`;
const lastState = (f, marks) => f.kind === 'unrecorded' ? 'not reported' : f.units === null ? 'broken' : marks.length ? 'stale' : 'fresh';

// A line that may end in an ellipsis on a phone (the session-dated label, a
// phone row's words): its whole words are its title and its control's name.
// Its separators and units are joined as the page joins them on a phone
// (app.js fixUnits), so the words on screen are exactly the title's.
const cutWords = html => joinUnits(html, { joinDot: true });
const cutLabel = termHtml => termHtml.replace(/>([^<]*)<\/button>$/, (_, words) => `><span class="cut-line" title="${cutWords(words)}">${cutWords(words)}</span></button>`);

// The hero's first figure (M1, A2, P0-1): Today's cell in the session and after
// the close, read exactly as before; from New York midnight until the open,
// and on days without a session, the last session's Results · Day figure.
function heroFirst(ctx, facts, shared, board) {
  const { states } = ctx, data = ctx.feeds.data?.value, label = facts.label, today = facts.view.today;
  if (label?.phase === 'last') {
    const f = facts.last.all, marks = lastMarks(facts.view, f);
    const name = f.units === null ? lastDashName(label.text, f, marks) : `${label.text}: ${eur(f.units, true)}${marksText(marks)}`;
    const value = f.units === null ? `<span class="bn muted" role="img" title="${esc(name)}" aria-label="${esc(name)}">—</span>`
      : figureLink(bn(f.units), resultsHref('day', label.day, 'all'), `${name}. Opens Results for that day.`);
    const pct = f.units === null ? '' : percentHtml(f.percent);
    const caption = lastCaption(f) + marksHtml(marks);
    return { caption, html: `<div class="primary" data-cell="hero.day" data-phase="last" data-state="${lastState(f, marks)}"><div class="hero-k">${icon('clock')}${cutLabel(term('lastsession', label.text))}</div>
        <div class="display">${value}</div><div class="pct-slot">${pct}</div><span class="c primary-caption">${caption}</span></div>` };
  }
  const dayCell = states['today.dayPnl'], source = data?.pnlSources?.day;
  const day = cellView(dayCell, 'hero.day', { sharedReason: shared, label: 'Today' });
  const why = dayCell?.reason ? cellReason(dayCell.reason) : null, onBoard = sharesBoardCaption(dayCell, board);
  // A dashed Today states its reason once, here, unless the section says it.
  // A not-exact household Today names the desks that keep it from being exact.
  const household = onBoard ? null : householdDayReason(states, data, shared);
  const estimated = day.units !== null && source?.status === 'available' && source.method === 'session-open-estimate' ? dayMethodLabel(source) : null;
  const designed = estimated ?? '';
  const caption = day.units !== null ? onBoard ? designed : stateCaption(dayCell, 'hero.day', designed, undefined, shared)
    : household ?? (day.state === 'broken' && !onBoard && (!shared || why !== shared) ? day.caption : '');
  const text = label?.text ?? 'Today';
  const value = day.units === null ? day.html : figureLink(day.html, resultsHref('day', label?.day ?? today, 'all'), `${text}: ${eur(day.units, true)}. Opens Results for that day.`);
  const pct = percentHtml(todayPercent(states, source));
  const k = label?.phase === 'live' ? '<span class="live-dot" aria-hidden="true"></span>' : icon('clock');
  return { caption, html: `<div class="primary" data-cell="hero.day" data-phase="${label?.phase ?? 'today'}" data-state="${day.state}"><div class="hero-k">${k}${cutLabel(term(label?.phase === 'closed' ? 'closedday' : 'today', text))}${cellIcon(dayCell, shared)}</div>
        <div class="display">${value}</div><div class="pct-slot">${pct}</div>
        <span class="c primary-caption day-caption" title="${esc(plainText(caption))}">${caption}</span></div>` };
}

export function heroLeft(ctx, facts = deskFacts(ctx)) {
  const { states = ctx.states } = facts, { feeds } = ctx;
  const data = feeds.data?.value;
  const dayCell = states['today.dayPnl'];
  const board = boardCaptionCell(ctx);
  const shared = data ? sharedSectionReason(['today.dayPnl', 'today.totalPnl', 'today.openPnl', 'today.equity'].map(name => states[name])) : null;
  // JOED-157: a household Open withheld because of desks names them, fault first.
  const openFault = states['today.openPnl']?.recorded ? null : householdPnlReason(states, data, 'openPnl', shared) ??
    (data && absentPnl(states, data, 'openPnl') ? 'Unavailable' : null);
  const kpi = (termKey, label, name, key, opts) => {
    const v = cellView(states[name], key, { ...opts, sharedReason: shared, label: label ?? { open: OPEN, desksmoney: 'Desks’ money' }[termKey] });
    const caption = reservedCaption(sharesBoardCaption(states[name], board) ? '' : name === 'today.openPnl' && openFault != null ? esc(openFault) : v.caption, opts.captions ?? [opts.caption]);
    const value = opts.href && v.units !== null ? figureLink(v.html, opts.href, `${label ?? termLabel(termKey)}: ${eur(v.units, opts.signed !== false)}. ${opts.goes}`) : v.html;
    return `<div class="kpi" data-cell="${key}" data-state="${v.state}"><dt>${term(termKey, label ?? undefined)}${cellIcon(states[name], shared, name === 'today.openPnl' ? OPEN : null)}</dt><dd>${value}<span class="c">${caption}</span></dd></div>`;
  };
  const jIncomplete = data && (states['desks.j.equity']?.value == null || states['desks.j.totalPnl']?.value == null);
  // Since start counts from one known day for all desks, or the hero names none.
  const starts = deskStarts(feeds), sinceText = sinceLabel(starts.common);
  const started = `started with ${eur(STARTING_MONEY, false, 0)}`;
  const moneyCaptions = [starts.common ? `${started} on ${dayText(starts.common)}` : started, 'J’s bookkeeping incomplete · desk total unavailable', started];
  const first = heroFirst(ctx, facts, shared, board);
  const day = cellView(dayCell, 'hero.day', { sharedReason: shared, label: 'Today' }), why = dayCell?.reason ? cellReason(dayCell.reason) : null;
  const onBoard = sharesBoardCaption(dayCell, board), dayAmount = day.units === null ? null : eur(day.units < 0n ? -day.units : day.units);
  // JOED-157: a dashed Today whose reason no caption, board or section line
  // gives keeps its one statement in the sentence instead of the desks' figures.
  const stated = facts.label?.phase === 'last' || day.units !== null || Boolean(first.caption) || onBoard || (shared != null && why === shared);
  let say = stated ? heroSentence(ctx, facts) : null;
  if (say === null) {
    // No snapshot, or no desk with an exact Today: the sentences as before,
    // never repeating the reason the caption or the section line gives.
    say = !data ? day.state === 'not reported' ? 'No numbers yet: no board data has arrived.' : `No numbers: ${esc(why ?? 'not available')}.`
      : day.units === null ? classifyDays(states, data).today.kind === 'notExact' ? 'No desk has an exact result for today.'
        : `Today’s result is not available${why !== shared && !first.caption && !onBoard ? `: ${esc(why ?? 'not reported')}` : ''}.`
        // A shown value that is not current: its state is the figure's caption.
        : `${isZero(day.units) ? 'Flat' : `${day.units > 0n ? 'Up' : 'Down'} ${dayAmount}`} today.`;
  }
  const sinceCell = states['today.totalPnl'], since = cellView(sinceCell, 'hero.since', { sharedReason: shared, label: sinceText });
  const sinceCaption = sharesBoardCaption(sinceCell, board) ? '' : since.caption;
  const sincePct = sinceCell?.tradesOnly ? null : sinceCell?.recorded ? percentOf(since.units, STARTING_MONEY) : sincePercent(states);
  const sinceValue = since.units === null ? since.html : figureLink(since.html, resultsHref('all', facts.view.today, 'all'), `${sinceText}: ${eur(since.units, true)}. Opens Results for all time.`);
  const sharedCell = shared ? Object.values(states).find(cell => cell?.reason && cellReason(cell.reason) === shared && cell.state !== 'fresh') : null;
  const boardText = [board ? st(statePhrase(board, '').tone, stateCaption(board, 'board.caption')) : '',
    shared && (!board?.reason || cellReason(board.reason) !== shared) ? st(statePhrase(sharedCell, '').tone, sharedSectionPhrase(sharedCell), statePhrase(sharedCell, '').icon) : ''].filter(Boolean).join(' ');
  const counts = positionCounts(states);
  const openCaption = counts ? positionsText(counts.all) : '';
  return `<div class="hero-primary"><div class="performance">
      ${first.html}
      <div class="primary since-primary" data-cell="hero.since" data-state="${since.state}"><div class="hero-k">${term('since', sinceText)}${cellIcon(sinceCell, shared)}</div>
        <div class="display">${sinceValue}</div><div class="pct-slot">${percentHtml(sincePct)}</div>
        <span class="c primary-caption">${sinceCaption}</span>
        ${sinceCaption ? `<button type="button" class="phone-primary-note" data-say="since" aria-label="About Since start" aria-expanded="false"><span data-clamp="3">${stateCaption(sinceCell, 'hero.phone.since', '', undefined, shared)}</span></button>` : ''}</div>
    </div>
    <button type="button" class="say" data-say="today" aria-expanded="false"><span data-clamp="2">${say}</span></button>
    <p class="board-caption">${boardText}</p></div>
    <div class="account-section" id="accountSection">${disclosureButton('account', 'Desks’ money', 'accountDetail', disclosureProblem([
      [OPEN, states['today.openPnl'], openFault], ['Desks’ money', states['today.equity']],
    ]) ?? recordedSummary(states['today.equity']))}<div class="disclosure-body" id="accountDetail"><p class="pstate account-state"${shared ? '' : ' aria-hidden="true"'}>${shared ? st(statePhrase(sharedCell, '').tone, sharedSectionPhrase(sharedCell), statePhrase(sharedCell, '').icon) : ''}</p><dl class="kpis">
      ${kpi('open', null, 'today.openPnl', 'hero.open', { caption: openCaption, captions: [positionsText(999)] })}
      ${kpi('desksmoney', null, 'today.equity', 'hero.equity', { signed: false, caption: moneyCaptions[jIncomplete ? 1 : 0], captions: moneyCaptions, href: MONEY_HISTORY_HREF, goes: 'Opens History, the desks’ money this week.' })}
    </dl></div></div>`;
}

// The board resets paragraph margins. Leave a gap before the next paragraph
// or the glossary text that follows a shared position note.
const scopeParagraph = text => `<p style="margin-bottom:8px;text-wrap:pretty">${esc(text)}</p>`;

// The Desks disclosure covers the percentage bases and all three trade lists.
export function deskScopeDetails(ctx, facts = deskFacts(ctx)) {
  const last = facts.label?.phase === 'last' ? facts.last.all : null;
  const source = ctx.feeds.data?.value?.pnlSources?.day;
  const base = last ? (last.units !== null && last.percent !== null ? last.base : null) : todayBase(ctx.states, source);
  const day = base === null ? '' : `${last ? 'Last session uses the Results day base' : 'Today uses the start-of-day balance'} of ${eur(base)}. `;
  const paragraphs = [
    'Results are after fees. These euro figures cover J, Joe and Joel. Kept holdings count only in the paper account.',
    'Today starts at midnight in New York unless marked as an estimate. Since start includes open positions, whose value can change until they close.',
    `For percentages, ${day}Since start uses ${eur(STARTING_MONEY, false, 0)} of practice capital.`,
    'Past session bars use the trade record in Results. Prices and exchange rates can change today’s result after the close.',
  ];
  if (facts.recent) paragraphs.push('Trades are grouped by closing time in Vienna. The average includes flat trades (no gain or loss). The win rate excludes them.');
  return paragraphs.map(scopeParagraph).join('');
}

export function desksEyebrow(data, details, off = null) {
  // Count each of the board's cards once, even if a newer feed also
  // carries desks this release cannot display.
  const working = DESKS.filter(id => deskFor(data, id)?.state === 'working').length;
  // data-say supplies the entire tip body, so the glossary doesn't append
  // the fee sentence a second time. data-term keeps hover and focus support.
  const info = details ? `<button type="button" class="learn scope-info" data-term="deskscope" data-say="deskscope"
    data-learn="1" aria-expanded="false" aria-label="Learn about ${esc(termLabel('deskscope'))}">${icon('info')}<template data-clamp hidden>${details}<span class="t2">Term: ${esc(TERMS.deskscope[2])}</span></template></button>` : scopeInfo('deskscope');
  const summary = off ? capital(brokerOffText(off)) : Array.isArray(data?.desks) ? `${working} of ${DESKS.length} working` : 'Waiting for the first valid snapshot';
  return `${icon('desk')}<span>Desks</span>${info}<span class="sub" id="desksSub">${summary}</span>`;
}

// ---------- The desk cards (M5) and their last ten sessions (M4) ----------
// A desk's first figure for the session the hero names: its Today cell in the
// session and after the close (the one classifier and its reasons apply), or
// its Results · Day figure for the last session, from New York midnight to the
// open. Labelled by phase: "Today", or the session's date.
function deskFirst(ctx, facts, id) {
  const label = facts.label;
  if (label?.phase === 'last') return { last: facts.last[id], label: sessionDayName(label.day), short: sessionDayName(label.day).slice(0, 3), termKey: 'lastsession', day: label.day };
  const dated = label?.phase === 'closed';
  return { cell: ctx.states[`desks.${id}.dayPnl`], label: dated ? sessionDayName(label.day) : 'Today', short: dated ? sessionDayName(label.day).slice(0, 3) : 'Today',
    termKey: dated ? 'closedday' : 'today', day: label?.day ?? facts.view.today };
}
// A card figure's caption: its designed words while its value is current;
// otherwise only its state's word, the word its status line uses ("Waiting on
// prices", "Not exact today", "Last good", "Unavailable"). The reason stays
// where JOED-148 put it: on the dash's own name and title and, unless
// Today's not-exact dash is the card's only problem, on the status line.
function cardCaption(cell, designed, board, today = '', label = null) {
  if (cell?.recorded) return capital(cell.recorded);
  // JOED-157's Open words, as the status line says them: a price wait is
  // waiting, never "Unavailable".
  if (label === OPEN && waitingOnPrices(cell)) return 'Waiting on prices';
  // A current value, or one that is only old (the board says how old): its
  // designed words.
  if (cell?.value != null && (cell.state === 'fresh' || (cell.state === 'stale' && !cell.retained))) return designed;
  if (sharesBoardCaption(cell, board)) return '';
  // A value kept from before a fault is the state's own word, never the
  // designed words of a current one.
  if (cell?.value != null) return cell.retained ? 'Last good' : 'Unavailable';
  return notExactDash(cell) ? `Not exact${today}` : (cell?.state ?? 'not reported') === 'not reported' ? 'Not reported' : 'Unavailable';
}
// M5: a desk is one row only when Results' record proves it has not traded:
// no closed trade for it in a record that covers its whole period (tracking
// started on or before the desk's start), with no partial closed day (capture
// gaps and unattributed activity are partial), no missing daily summary, no
// open day with a real cause, and not a retained (last good) record. Unknown
// is never none, and only the record decides: positions going stale change
// the row's words, never the layout (an old but accepted record still holds).
// Returns the desk's start day, or null for the normal card.
export function noTradesSinceStart(ctx, facts, id) {
  const cell = facts.view.cell;
  if (!cell || cell.retained || cell.state === 'broken') return null;
  return facts.quiet?.[id] ?? null;
}
// The record's own proof for one desk (memoised with the record): no closed
// trade, and coverage of every closed session from the desk's start: a daily
// summary for each, none partial or missing, and no real cause on the open day.
function recordedQuiet(view, start, id, trades) {
  const ix = view.ix;
  if (!ix || !start || !view.trackingStart || view.trackingStart > start || trades?.[id] !== 0) return null;
  for (const k of ix.partialDays) if (k >= start && (k < view.today || ix.partialDetails.get(k)?.partialReasons?.length)) return null;
  for (const k of ix.missingDays) if (k >= start) return null;
  // Every day back to the desk's start: a session needs its summary, and a day
  // the market calendar does not cover proves nothing, so the claim fails.
  const at = new Map(ix.dates.map((d, i) => [d, i])), desk = DESKS.indexOf(id);
  for (let k = RM.addDays(view.today, -1); k >= start; k = RM.addDays(k, -1)) {
    const s = sessionBounds(zonedInstant(k, '12:00:00', NY));
    if (s.reason === 'calendar_unavailable') return null;
    if (!s.openAt) continue;
    const i = at.get(k);
    if (i === undefined || !ix.close.state[i * 3 + desk]) return null;
  }
  return start;
}
// What a desk holds, in words, from the fresh positions panel; otherwise the
// panel's state, so a stale panel is said and never read as no positions.
export function positionsWord(states, id, held = '') {
  if (states.positions?.recorded) {
    const rows = openPositionRows(states.positions)?.filter(row => row.desk === id);
    return rows ? `${positionsText(rows.length)} ${states.positions.recorded}` : 'no positions record';
  }
  const counts = positionCounts(states);
  if (counts) return positionsText(counts[id], held);
  const state = states.positions?.state ?? 'not reported';
  return state === 'not reported' ? 'positions not reported' : state === 'broken' ? 'positions unavailable' : 'positions not current';
}

// Today's bar on a card: the desk's Today through the one classifier; a
// figure only when it is exact (an estimate keeps its mark).
function todayBar(ctx, id) {
  const cell = ctx.states[`desks.${id}.dayPnl`], day = classifyDay(cell, dayChannels(ctx.feeds.data?.value, id));
  const units = day.kind === 'exact' ? exactCell(cell) : null;
  if (units !== null) return { units, estimated: day.estimated };
  const why = day.reason ? cellReason(day.reason) : cell?.reason ? cellReason(cell.reason) : null;
  return { units: null, reason: day.kind === 'notExact' ? `not exact today${why && why !== NOT_EXACT ? ` · ${why}` : ''}` : `unavailable today${why ? ` · ${why}` : ''}` };
}

// A bar's value label: whole euros, two decimals under € 1, k and M above a
// thousand; from exact units, rounded once.
export function barLabel(units) {
  if (isZero(units)) return '0';
  const abs = units < 0n ? -units : units, sign = units < 0n ? MINUS : '+', whole = divRound(abs, UNIT);
  if (whole === 0n) return `${sign}0,${String(divRound(abs * 100n, UNIT)).padStart(2, '0')}`;
  if (whole < 1000n) return `${sign}${whole}`;
  const scaled = (exp, cap) => { const tenths = divRound(abs * 10n, 10n ** BigInt(exp) * UNIT); return tenths < cap ? `${tenths / 10n}${tenths % 10n ? `,${tenths % 10n}` : ''}` : `${divRound(abs, 10n ** BigInt(exp) * UNIT)}`; };
  return whole < 1000000n ? `${sign}${scaled(3, 100n)}k` : `${sign}${scaled(6, 100n)}M`;
}

// M4: the desk's last ten sessions as bars on its own scale, from Results'
// Day figures, today's still-moving bar from its Today. Every bar carries its
// value: inside the bar when the label fits, else at the bar's x on the other
// side of zero. Where labels would collide (data-lc and the container width,
// in CSS), the extremes and today's keep theirs and the others show on hover
// or focus, with the date and the exact amount. Every bar opens Results.
const BAR_BOX = 76, LABEL_ROOM = 13, LABEL_LINE = 11;
function barsHtml(ctx, facts, id) {
  const label = facts.label, why = text => `<div class="bars bars-why" role="note"><span>${esc(text)}</span></div><div class="bars-ax"></div>`;
  if (!label) return { head: 'Last sessions', html: why(ctx.now ? 'Sessions not known: market calendar not available' : 'Time not known: waiting for the board server’s clock') };
  if (!facts.view.ix) return { head: 'Last sessions', html: why(capital(resultsDay(facts.view, label.day, [id]).reason)) };
  const items = facts.bars[id].map(b => (b.today ? { ...b, ...todayBar(ctx, id) } : b));
  if (!items.length) return { head: 'Last sessions', html: why('No session since paper results started') };
  // The record's own state when it is not fresh, on every bar taken from it
  // and in the bars' caption (today's bar is Today, not the record).
  const feed = feedMark(facts.view), feedNote = feed ? ` · ${feed.text}` : '';
  const vals = items.map(b => (b.units === null ? null : Number(b.units) / 1e8)), known = vals.filter(v => v !== null);
  const hi = Math.max(0, ...known), lo = Math.min(0, ...known), span = hi - lo, plot = BAR_BOX - 2 * LABEL_ROOM;
  const z = span > 0 ? LABEL_ROOM + hi / span * plot : BAR_BOX / 2;
  const labels = items.map(b => (b.units === null ? null : barLabel(b.units)));
  const chars = Math.max(1, ...labels.filter(Boolean).map(l => l.length));
  const iMax = known.length ? vals.indexOf(Math.max(...known)) : -1, iMin = known.length ? vals.indexOf(Math.min(...known)) : -1;
  // The label beside zero: below it for a gain, above it for a loss or flat.
  const zly = (v, flat) => (flat || v < 0 ? z - LABEL_LINE - 2 : z + 2);
  // Results keys are calendar dates. Count whole dates in UTC so weekends
  // and holidays keep their width even across a daylight-saving transition.
  const start = Date.parse(items[0].day);
  const columns = items.map(b => 1 + (Date.parse(b.day) - start) / 864e5);
  const days = columns.at(-1);
  const bars = items.map((b, i) => {
    const href = resultsHref('day', b.day, id), when = b.today ? `Today · ${sessionDayName(b.day)}` : sessionDayName(b.day);
    if (b.units === null) {
      const why = `${b.reason}${b.warning ? ` · ${b.warning.text}` : ''}${b.today ? '' : feedNote}`;
      return `<a class="b${b.today ? ' today' : ''}" data-day="${b.day}" style="grid-column:${columns[i]}" href="${href}" aria-label="${esc(`${when}: ${why}`)}"><i class="nx" style="top:${(z - 9).toFixed(1)}px;height:18px"></i><span class="bt" aria-hidden="true"><b>${esc(when)}</b><span>${esc(why)}</span></span></a>`;
    }
    const v = vals[i], flat = isZero(b.units), h = flat ? (b.today ? 3 : 2) : Math.max(3, Math.abs(v) / span * plot);
    // Today's 60 % fill cannot carry a small label at 4.5:1 in the dark theme,
    // so its label always sits on the other side of zero.
    const top = flat ? z - h / 2 : v > 0 ? z - h : z, inside = !flat && !b.today && h >= LABEL_LINE + 4;
    const tone = flat ? 'flat' : v > 0 ? 'gain' : 'loss', amount = eur(b.units, true);
    const note = b.today ? b.estimated ? 'estimated from the session open' : 'so far · after fees' : `after fees · from Results${b.warning ? ` · ${b.warning.text}` : ''}${feedNote}`;
    const keep = i === iMax || i === iMin || b.today ? ' keep' : '', c = labels[i].length;
    const own = inside ? `<span class="bl in" data-c="${c}" style="${v > 0 ? 'top' : 'bottom'}:2px" aria-hidden="true">${labels[i]}</span>` : '';
    return `<a class="b${b.today ? ' today' : ''}${inside ? ' has-in' : ''}" data-c="${c}" data-day="${b.day}" style="grid-column:${columns[i]}" href="${href}" aria-label="${esc(`${when}: ${amount}, ${note}`)}"><i class="${tone}${b.today ? ' live' : ''}${b.estimated ? ' est' : ''}" style="top:${top.toFixed(1)}px;height:${h.toFixed(1)}px">${own}</i><span class="bl out ${tone}${keep}" style="top:${zly(v, flat).toFixed(1)}px" aria-hidden="true">${labels[i]}</span><span class="bt" aria-hidden="true"><b>${esc(when)}</b> · ${amount}<span>${esc(note)}</span></span></a>`;
  }).join('');
  // The width the labels need side by side (at most 5.8 px a character in
  // 9.5 px mono, 4 px between labels; in tenths of a pixel), in 20 px steps:
  // below it only the extremes and today keep theirs (app.css, @container spark).
  const need = Math.min(400, Math.max(100, Math.ceil((days * (58 * chars + 40) - 40) / 200) * 20));
  const last = items.at(-1);
  return { head: `Last ${items.length} session${items.length === 1 ? '' : 's'}`, feed,
    html: `<div class="bars" style="--days:${days}" role="group" aria-label="${esc(`${LABEL[id]}: last ${items.length} sessions, each session’s result after fees${feedNote}`)}" data-lc="${chars}" data-need="${need}"><span class="bz" style="top:${z.toFixed(1)}px"></span>${bars}</div>
      <div class="bars-ax"><span>${sessionDayName(items[0].day)}</span><span>${last.today ? 'today' : sessionDayName(last.day)}</span></div>` };
}

// M4 on a touch screen: the first tap on a bar shows its tip (the date, the
// exact amount and "Open in Results"); that link, or a second tap on the same
// bar, opens Results. Escape or a tap anywhere else closes it. A mouse keeps
// hover and the keyboard keeps focus (app.css); neither is changed here.
export function barTapAction(open, { bar = null, touch = false, inTip = false, onTip = false } = {}) {
  if (inTip) return 'follow';
  if (onTip) return null;
  if (bar && touch) return bar === open ? 'follow' : 'open';
  return open ? 'close' : null;
}
// The tapped bar's tip: its own hover tip's words, then the way to Results.
export const barTipHtml = (words, href) => `${words}<a class="bars-go" href="${esc(href)}">Open in Results${icon('chev-r')}</a>`;
const barKey = bar => `${bar.closest('.dcard')?.id ?? ''}|${bar.dataset.day ?? ''}`;
let tapped = null, barTimer = null;
export function cancelBarInteractions() { clearTimeout(barTimer); barTimer = null; tapped = null; }
function closeBarTip() {
  tapped = null;
  for (const tip of document.querySelectorAll('.desk-sessions .bars-tap')) if (!tip.hidden) { tip.hidden = true; tip.innerHTML = ''; }
  for (const bar of document.querySelectorAll('.desk-sessions .bars a.b.tapped')) bar.classList.remove('tapped');
}
function openBarTip(bar) {
  const box = bar.closest('.desk-sessions'), tip = box?.querySelector('.bars-tap'), bars = bar.closest('.bars');
  if (!tip || !bars) return;
  closeBarTip();
  tapped = barKey(bar);
  bar.classList.add('tapped');
  tip.innerHTML = barTipHtml(bar.querySelector('.bt')?.innerHTML ?? '', bar.getAttribute('href'));
  tip.hidden = false;
  // Above the bars, centred on the tapped one and kept inside the card.
  const b = bar.getBoundingClientRect(), s = box.getBoundingClientRect(), w = tip.offsetWidth;
  tip.style.left = `${Math.max(0, Math.min(s.width - w, b.left - s.left + b.width / 2 - w / 2))}px`;
  tip.style.top = `${bars.offsetTop}px`;
}
// A rebuilt card keeps the tip open on the same desk and session.
function restoreBarTip() {
  if (!tapped) return;
  const [card, day] = tapped.split('|');
  const bar = document.getElementById(card)?.querySelector(`.desk-sessions .bars a.b[data-day="${day}"]`);
  if (!bar) { tapped = null; return; }
  if (!bar.classList.contains('tapped')) openBarTip(bar);
}
// Only a Desk session chart's bar, never another screen's `.b`.
const sessionBar = el => { const bar = el?.closest?.('a.b'); return bar?.closest('.bars') && bar.closest('.desk-sessions') ? bar : null; };
export function initBarTaps() {
  let pointer = '';
  document.addEventListener('pointerdown', e => { pointer = e.pointerType ?? ''; }, true);
  document.addEventListener('click', e => {
    const bar = sessionBar(e.target);
    const touch = (e.pointerType || pointer) === 'touch' && e.detail !== 0;
    const tip = e.target.closest?.('.bars-tap')?.closest('.desk-sessions') ? e.target.closest('.bars-tap') : null;
    const action = barTapAction(tapped, { bar: bar && barKey(bar), touch, inTip: Boolean(tip && e.target.closest('.bars-go')), onTip: Boolean(tip) });
    if (action === 'open') { e.preventDefault(); openBarTip(bar); }
    // Following a link closes the tip after the link has done its work.
    else if (action === 'follow') (barTimer = setTimeout(closeBarTip));
    else if (action) closeBarTip();
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && tapped) closeBarTip(); });
}

function tradesUnavailable(view) {
  return !view.ix ? cellReason(view.reason ?? 'feed_not_received')
    : !view.clock ? 'waiting for the board clock'
      : Date.parse(view.ix.meta.receivedAt) > view.nowMs ? 'the report is ahead of the board clock' : null;
}

const emptyTrades = (facts, id) => facts.trades[id] ? 'No closes within the reporting period.' : 'No closed trades recorded.';

// The recent list already applies the record's cutoff and tracking start.
// Only the board clock changes between ticks, so keep the age out of the memo.
export function lastTradeAge({ view, recent, quiet, trades, gaps }, id) {
  if (tradesUnavailable(view) || !trustedCurrent(view.cell)) return null;
  const last = recent[id][0];
  if (!last) {
    if (quiet[id]) return 'No trades yet';
    return trades[id] ? 'No closes in period' : 'No trades recorded';
  }
  const elapsed = view.nowMs - last.closedAt;
  if (!Number.isFinite(elapsed) || elapsed < 0) return null;
  return `${gaps[id] ? 'Last recorded trade' : 'Last trade'} ${age(elapsed / 1000)} ago`;
}

function summaryIssue(cell) {
  if (cell?.state === 'stale' || outageValue(cell) || cell?.reason === 'position_stale') return 'stale';
  return trustedCurrent(cell) ? null : 'unavailable';
}

function lastTradeText(facts, id) {
  const last = facts.recent[id][0];
  const text = last
    ? `Last recorded trade · ${last.symbol} closed on ${RM.fmtDay(last.date)} (${eur(last.units.net, true)}).`
    : emptyTrades(facts, id);
  return facts.gaps[id] ? `${text} Some trades may be missing.` : text;
}

const positionId = (desk, symbol) => `position-${desk}-${symbol}`;

// Results and positions refresh independently. Use Desk's own open rows,
// never a past close, to decide what the reader can check next.
function deskSummary(facts, id, mode) {
  const plain = text => `<p class="desk-summary" style="text-wrap:balance">${esc(text)}</p>`;
  const { view } = facts;
  if (facts.off) return plain(view.ix ? lastTradeText(facts, id) : 'No trade record available.');
  const history = tradesUnavailable(view) ? 'unavailable' : summaryIssue(view.cell);
  const positions = view.clock ? summaryIssue(view.positionsCell) : 'unavailable';
  if (history && history === positions) return plain(`Trade history and positions are ${history}. Check for an update.`);

  const happened = history ? `Trade history is ${history}.` : lastTradeText(facts, id);
  if (positions) return plain(`${happened} Positions are ${positions}. Check for an update.`);
  const open = openPositionRows(view.positionsCell).filter(row => row.desk === id);
  if (open.some(row => row.reasons?.quantity === 'position_stale')) return plain(`${happened} Position sizes are stale. Check for an update.`);
  if (open.some(row => row.quantity == null)) return plain(`${happened} Position sizes are incomplete. Check for an update.`);
  if (!open.length) return plain(`${happened} No open positions. ${history ? 'Check for an update.' : 'Watch for new trades in Results.'}`);
  const what = open.length === 1 ? `open ${open[0].symbol} position` : `${open.length} open positions`;
  const text = `${happened} Next, check the ${what}.`;
  // The accepted view excludes kept symbols and non-desk holdings. Only
  // link when the whole claim corresponds to known paper rows.
  if (mode !== 'PAPER' || open.some(row => unknownQuantity(row) || row.symbol === '—') ||
      view.positions.filter(row => row.desk === id).length !== open.length) return plain(text);
  const target = open.length === 1 ? positionId(id, open[0].symbol) : 'positions';
  const name = `${LABEL[id]} · ${text} Go to Positions.`;
  const arrow = `<span style="color:var(--accent-ink);background:var(--accent-tint);border-radius:50%;padding:1px;transform:rotate(90deg)">${icon('arrow')}</span>`;
  return `<button type="button" class="desk-summary" id="jump-${id}-${esc(target)}" data-position-jump="${id}"
    aria-controls="${esc(target)}" aria-label="${esc(name)}"
    style="text-wrap:balance;text-align:left;border:0;display:flex;align-items:center;gap:8px">${esc(text)}${arrow}</button>`;
}

export function jumpToPosition(button, render) {
  expanded.add('positions');
  // Consume any pending refresh before resolving the advice. A different
  // symbol or a withdrawn summary must not inherit the original click.
  if (!render('disclosure') || !document.getElementById(button.id)) return;
  const panel = $('#positions'), target = button.getAttribute('aria-controls');
  for (const row of panel.querySelectorAll('.prow[id]')) {
    if (row.dataset.desk !== button.dataset.positionJump || (target !== panel.id && target !== row.id)) continue;
    if (!row.getClientRects().length) continue;
    row.focus({ preventScroll: true, focusVisible: true });
    if (document.activeElement !== row) continue;
    row.scrollIntoView({ block: 'center', behavior: 'instant' });
    return;
  }
}

function tradePeriodRow(label, { count, won, lost, net }) {
  const heading = `<th scope="row">${label}</th>`;
  if (!count) return `<tr>${heading}<td colspan="3" class="muted">No trades recorded</td></tr>`;
  const rate = RM.winRate(won, lost);
  const wins = rate === null ? 'All flat'
    : `${rate}${NB}% <span class="win-count">${digits(won, 0)} of ${digits(won + lost, 0)}</span>`;
  return `<tr>${heading}<td>${digits(count, 0)}</td><td>${wins}</td><td>${signedMoney(RM.meanTrade(net, count))}</td></tr>`;
}

function tradeComparisonHtml({ view, periods }, id) {
  // The summary and recent list already explain an unavailable or old feed.
  // Recheck freshness on each render, even when the index hasn't changed.
  if (tradesUnavailable(view) || !trustedCurrent(view.cell)) return '';
  const { day, start, monday, desks, todayGap, weekGap } = periods;
  if (day !== view.today) return '<p class="trade-comparison">Waiting for today’s first trade report.</p>';
  if (RM.compareDates(start, day) > 0) return `<p class="trade-comparison">Trade tracking starts on ${RM.fmtDay(start)}.</p>`;
  const { today, week } = desks[id];
  const basis = start === monday ? 'week starts' : 'tracking from';
  const gap = todayGap ? 'Today and this week may be incomplete.' : weekGap ? 'This week may be incomplete.' : '';
  return `<section class="trade-comparison">
    <div class="trade-head" id="trade-title-${id}"><h4><span class="vh">${LABEL[id]} · </span>Closed paper trades</h4><span>Vienna time · ${basis} ${RM.fmtDDM(start)}</span></div>
    ${gap ? `<p class="trade-note" id="trade-gap-${id}">${st('warn', `${gap} Only recorded trades are shown.`, 'half')}</p>` : ''}
    <table aria-labelledby="trade-title-${id}"${gap ? ` aria-describedby="trade-gap-${id}"` : ''}>
      <thead><tr><th scope="col">Period</th><th scope="col">Trades</th><th scope="col">Win rate</th><th scope="col">Avg per trade</th></tr></thead>
      <tbody>${tradePeriodRow('Today', today)}${tradePeriodRow('This week', week)}</tbody>
    </table>
  </section>`;
}

// Read the same accepted Results view as the bars. A row is one recorded
// close, so its outcome is that trade's own net, never the session change.
function recentTradesHtml(facts, id, feed) {
  const { view, recent, gaps } = facts;
  const title = '<h4>Recent paper trades</h4>';
  const unavailable = tradesUnavailable(view);
  if (unavailable) {
    return `<section class="recent-trades">${title}<p>Closed trades unavailable · ${esc(unavailable)}</p></section>`;
  }
  const notes = [feed?.text, gaps[id] && 'Some trades may be missing.'].filter(Boolean).join(' · ');
  const warning = notes ? `<p class="trade-note" id="trade-note-${id}">${st('warn', esc(notes), 'half')}</p>` : '';
  const rows = recent[id].map(t => {
    const iso = new Date(t.closedAt).toISOString();
    const when = `${RM.fmtDay(t.date)}, ${viennaTimeHM(iso)}`;
    const side = t.side === 'short' ? 'Short' : 'Long';
    const name = `${LABEL[id]} · ${t.symbol} ${side} closed ${when} Vienna time · ${eur(t.units.net, true)} after fees. Open day in Results.`;
    return `<li><a id="close-${id}-${esc(t.id)}" href="${esc(resultsHref('day', t.date, id))}" aria-label="${esc(name)}"${notes ? ` aria-describedby="trade-note-${id}"` : ''}>
      <time datetime="${iso}">${when}</time><span class="trade-symbol"><b>${esc(t.symbol)}</b> ${side}</span>
      ${signedMoney(t.units.net)}${icon('chev-r')}</a></li>`;
  }).join('');
  return `<section class="recent-trades" style="--desk:var(--desk-${id})">
    ${title}
    ${warning}${rows ? `<ol role="list">${rows}</ol>` : `<p>${emptyTrades(facts, id)}</p>`}
  </section>`;
}

function stateSinceText(desk, generatedAt, now) {
  if (desk?.state !== 'sit-out' && desk?.state !== 'stuck') return '';
  const start = desk.stateSince;
  if (!validInstant(start) || !validInstant(generatedAt) || !validInstant(now)) return '';
  // A later receipt cannot establish a state change after this snapshot was made.
  if (Date.parse(start) > Math.min(Date.parse(generatedAt), Date.parse(now))) return '';
  const day = localDay(start), today = localDay(now), time = viennaTimeHM(start);
  if (day === today) return ` since ${time}`;
  const year = day.slice(0, 4) === today.slice(0, 4) ? '' : ` ${day.slice(0, 4)}`;
  return ` since ${dayDM(start)}${year}, ${time}`;
}

function deskCard(ctx, id, facts = deskFacts(ctx)) {
  const { states = ctx.states } = facts, { feeds, now } = ctx;
  const data = feeds.data?.value;
  const desk = deskFor(data, id);
  const info = facts.off ? STATE.closed : STATE[desk?.state] ?? { tone: 'none', icon: 'ring', word: 'Not reported' };
  const since = facts.off ? '' : stateSinceText(desk, data?.generatedAt, now);
  const hbMs = heartbeatAge(ctx, desk);
  const snapshotAge = dataAge(feeds, now).receipt;
  const hb = facts.off ? '' : hbMs != null ? hbMs / 1000 >= STALE_AFTER_S
    ? `${term('heartbeat')} ${ageSpan(`hb.${id}`, `${age(hbMs / 1000)} ago`)}` : ''
    : snapshotAge != null && snapshotAge >= STALE_AFTER_S ? `Data ${ageSpan(`hb.${id}`, `${age(snapshotAge)} old`)}` : '';
  const board = boardCaptionCell(ctx), first = deskFirst(ctx, facts, id), today = facts.view.today;
  // The desk's own accounting start wins; else the board's verified start (A4).
  const sinceText = sinceLabel(deskStarts(feeds).days[id]);
  const openCell = states[`desks.${id}.openPnl`], sinceCell = states[`desks.${id}.totalPnl`];
  const cells = [...(first.cell !== undefined ? [[first.label, first.cell]] : []), [termLabel('open'), openCell], [sinceText, sinceCell]];
  const shared = sharedSectionReason(cells.map(([, cell]) => cell));
  const counts = positionCounts(states), held = heldWord(now, facts.label);
  // A dash's caption repeats its accessible name, so only sighted readers get it.
  const num = (k, html, cell, caption, state, digits, extra = '', quiet = false) => `<div data-state="${state}"><span class="k">${k}${cell ? cellIcon(cell, shared, cell === openCell ? OPEN : null) : ''}${extra}</span><span class="v" style="--digits:${digits}">${html}</span><span class="c"${quiet ? ' aria-hidden="true"' : ''} title="${esc(plainText(caption))}">${caption}</span></div>`;
  const linked = (v, href, name) => (v.units === null ? v.html : figureLink(v.html, href, name));
  // The first figure, by phase.
  let firstNum;
  if (first.last) {
    const f = first.last, marks = lastMarks(facts.view, f);
    const name = f.units === null ? lastDashName(`${LABEL[id]} · ${first.label}`, f, marks) : `${LABEL[id]} · ${first.label}: ${eur(f.units, true)}${marksText(marks)}`;
    const html = f.units === null ? `<span class="bn muted" role="img" title="${esc(name)}" aria-label="${esc(name)}">—</span>` : figureLink(bn(f.units), resultsHref('day', first.day, id), `${name}. Opens Results for that day.`);
    firstNum = num(term(first.termKey, first.label), html, null, lastCaption(f) + marksHtml(marks),
      lastState(f, marks), f.units === null ? 1 : eur(f.units, true).length);
  } else {
    const v = cellView(first.cell, `d.${id}.day`, { label: first.label, sharedReason: shared });
    firstNum = num(term(first.termKey, first.label), linked(v, resultsHref('day', first.day, id), `${LABEL[id]} · ${first.label}: ${v.units === null ? '' : eur(v.units, true)}. Opens Results for that day.`), first.cell,
      cardCaption(first.cell, '', board, first.label === 'Today' ? ' today' : '', first.label), v.state, v.units === null ? 1 : eur(v.units, true).length, dayEstimateMark(ctx, id), v.units === null);
  }
  const openV = cellView(openCell, `d.${id}.open`, { label: termLabel('open'), sharedReason: shared });
  const sinceV = cellView(sinceCell, `d.${id}.since`, { label: sinceText, sharedReason: shared });
  const sinceNum = num(term('since', sinceText), linked(sinceV, resultsHref('all', today, id), `${LABEL[id]} · ${sinceText}: ${sinceV.units === null ? '' : eur(sinceV.units, true)}. Opens Results for all time.`),
    sinceCell, cardCaption(sinceCell, '', board, '', sinceText), sinceV.state, sinceV.units === null ? 1 : eur(sinceV.units, true).length, '', sinceV.units === null);
  const go = `<a class="card-go" href="${resultsHref('week', today, id)}" aria-label="${esc(`Results for ${LABEL[id]}`)}">Results${icon('chev-r')}</a>`;
  const name = esc(desk?.label ?? LABEL[id]);
  const quietSince = noTradesSinceStart(ctx, facts, id), feed = feedMark(facts.view);
  const summary = deskSummary(facts, id, data?.mode);
  // Every number that is not fresh gets its own line, age and reason; numbers
  // that share all three share a line, and a reason the whole snapshot shares
  // is on the hero's line instead. A not-exact Today that is the card's only
  // problem needs no line: its info icon and its dash's name and title give it.
  const loneNotExactDay = first.cell !== undefined && classifyDay(first.cell, dayChannels(data, id)).kind === 'notExact'
    && cells.slice(1).every(([, cell]) => cell?.state === 'fresh' || sharesBoardCaption(cell, board));
  const cellStatus = loneNotExactDay ? '' : cardStatus(id, cells, board, 3);
  if (quietSince) {
    // One row still says every figure's state, age and reason, Open's too
    // (it shows no Open figure), on its own reserved line.
    // The claim comes from the record: an old record says so beside it.
    return `<div class="drow">${deskMark(id)}<div class="who"><h3>${name}</h3><span class="sep" aria-hidden="true"> · </span><span class="state st ${info.tone}">${icon(info.icon)}<span>${info.word.toLowerCase()}${since} · no trades since ${dayText(quietSince)}${marksHtml(feed ? [feed] : [])} · ${positionsWord(states, id, held)}</span></span></div>
      <div class="dnums">${firstNum}${sinceNum}</div><span class="hb warn">${hb}</span>${go}
      ${summary}<div class="drow-status"${cellStatus ? '' : ' aria-hidden="true"'}>${cellStatus}</div></div>`;
  }
  const detail = !facts.off && desk?.state === 'stuck' ? STUCK_REASON : desk ? positionsWord(states, id, held) : '';
  // Only a real activity sentence is shown; the pusher's valuation status
  // sentences say nothing about what the desk is doing (JOED-148 P0-5).
  const activity = !desk ? data ? 'Desk not reported in this snapshot.' : 'Waiting for the first valid snapshot.'
    : facts.off || !desk.action || PUSHER_STATUS.has(desk.action) ? '' : esc(desk.action);
  const bars = barsHtml(ctx, facts, id), learning = learningLine(desk?.learning);
  // The status lines cover the bars; when those come from an old record, the
  // record's state is one of the lines, as it is the bars' caption otherwise.
  const status = cellStatus && bars.feed ? `${cellStatus}${st('warn', esc(bars.feed.text), 'half')}` : cellStatus;
  const comparison = tradeComparisonHtml(facts, id), recent = recentTradesHtml(facts, id, feed);
  return `<header>${deskMark(id)}<div class="who"><h3>${name}</h3><div class="state st ${info.tone}">${icon(info.icon)}<span title="${esc(`${info.word}${since}${detail ? `${NB}· ${plainText(detail)}` : ''}`)}">${info.word}${since}${detail ? `<span class="detail">${NB}· ${detail}</span>` : ''}</span></div></div><span class="hb warn">${hb}</span>${go}</header>
      ${summary}
      ${activity ? `<p class="now">${activity}</p>` : ''}
      <div class="dnums">
        ${firstNum}
        ${num(term('open'), openV.html, openCell, cardCaption(openCell, counts ? positionsText(counts[id]) : '', board, '', OPEN), openV.state, openV.units === null ? 1 : eur(openV.units, true).length, '', openV.units === null)}
        ${sinceNum}
      </div>
      <div class="spark desk-sessions${status ? ' off' : ''}"><div class="spark-h"><span><b>${bars.head}</b>${bars.feed ? ` · ${st('warn', esc(bars.feed.text), 'half')}` : ''}</span></div>${bars.html}<div class="bars-tap" hidden></div>${status ? `<div class="card-status">${status}</div>` : ''}</div>
      ${comparison ? `<div class="desk-trades">${comparison}${recent}</div>` : recent}
      ${learning ? `<footer>${icon('learning')}<span>${term('learning')}: ${esc(learning)}${desk.learning.status === 'blocked' ? ' · blocked' : ''}</span></footer>` : ''}`;
}

// The card's numbers that are not fresh, each with its own state, age and
// reason. Numbers that share all three share a line. The lines sit in the
// bars' fixed header slot, so a fresh card keeps the approved spacing and a
// change of state moves nothing. `total` is how many figures the card has:
// "Numbers" means all of them.
export function cardStatus(id, cells, board = null, total = cells.length) {
  const groups = [];
  for (const [label, cell] of cells) {
    if (cell?.recorded || (cell?.state ?? 'not reported') === 'fresh' || sharesBoardCaption(cell, board)) continue;
    // Figures share a line only when they would say the same words on their
    // own (JOED-157: Open's price wait keeps "waiting on prices" beside a
    // Today with the same raw state), the same age and the same retention.
    const words = figurePhrase(cell, '', label, 'last good').text;
    const key = JSON.stringify([cell?.state, cell?.reason, cell?.ageSeconds, cell?.retained, cell?.value == null, cell?.retained ? cell.valueReceivedAt : null, words]);
    const group = groups.find(g => g.key === key);
    if (group) group.labels.push(label); else groups.push({ key, labels: [label], cell });
  }
  if (!groups.length) return '';
  const seen = new Set();
  return groups.map((g, i) => {
    const reason = g.cell?.reason ? cellReason(g.cell.reason) : null;
    // Every figure of a group says these words on its own; its first speaks for all.
    const p = figurePhrase(g.cell, `card.${id}.${i}`, g.labels[0], 'last good', seen.has(reason) ? reason : null);
    seen.add(reason);
    const who = g.labels.length === total ? 'Numbers' : g.labels.length === 2 ? `${g.labels[0]} and ${g.labels[1]}` : g.labels[0];
    return st(p.tone, `${esc(who)}: ${p.text}`, p.icon);
  }).join('');
}

// One reserved line per section for its own panel state: fresh says so, any
// other state gives its age and reason. It never appears or disappears, so a
// change of state moves nothing below it.
function sectionState(cell, key, { fresh, held, missing, absent, sharedReason = null, detail = '' }) {
  const p = statePhrase(cell, key, held, sharedReason);
  if (cell?.recorded) {
    const prices = cell.value?.length && cell.value.every(r => r.mark == null && r.marketValue == null) ? ' · No prices recorded' : '';
    return `<p class="pstate" data-state="${p.state}">${st(p.tone, capital(p.text) + prices + detail, p.icon)}</p>`;
  }
  const text = sharedReason ? `Prices unavailable · ${esc(sharedReason)}${p.text ? ` · ${p.text}` : ''}` : p.state === 'fresh' ? fresh
    : cell?.value == null ? (p.state === 'not reported' ? absent : `${missing}: ${esc(cellReason(cell?.reason ?? 'feed_not_received'))}.`)
      : capital(p.text);
  const indicator = sharedReason && p.state === 'fresh' ? statePhrase(positionProblems(cell).find(c => cellReason(c.reason) === sharedReason), '') : p;
  return `<p class="pstate" data-state="${p.state}">${st(indicator.tone, text + detail, indicator.icon)}</p>`;
}

const POSITION_FIELDS = { quantity: 'Quantity', mark: 'Last price', marketValue: 'Worth', dayPnl: 'Today’s result', openPnl: 'Open result' };
const presentNull = (row, field) => Object.hasOwn(row, field) && row[field] === null;
const rowReason = (row, field, cell) => cellReason(row.reasons?.[field] ?? cell?.reason ?? 'feed_not_received');
const missingPositionFields = row => Object.entries(POSITION_FIELDS).filter(([field]) =>
  presentNull(row, field) || (['mark', 'marketValue'].includes(field) && row[field] == null));
function positionProblems(cell, fields = null) {
  return (cell?.value ?? []).flatMap(row => missingPositionFields(row).filter(([field]) => !fields || fields.includes(field)).map(([field]) =>
    ({ state: 'broken', value: null, reason: row.reasons?.[field] ?? cell?.reason ?? 'feed_not_received' })));
}
// The section's shared reason ("Prices unavailable · …") is the panel's own or
// that of missing quantities, prices, worths and open results. Today's result
// has no column, and the feed sends it as a not-exact null on every row: a
// reason only those nulls share says nothing about the prices.
const PRICE_FIELDS = ['quantity', 'mark', 'marketValue', 'openPnl'];
export function positionSectionReason(cell) {
  return sharedSectionReason([cell, ...positionProblems(cell, PRICE_FIELDS)]);
}
// The feed sends the broker's signed position, so a short holding's quantity
// is negative. Its side already says the direction: "Short 12", as Results
// writes a short trade, never "Short −12". A sign the side does not explain stays.
const heldQuantity = row => (row.side === 'short' ? String(row.quantity).replace(/^-/, '') : row.quantity);
function positionValue(row, field, cell) {
  const value = row[field];
  if (field === 'quantity' && value != null) return quantity(heldQuantity(row));
  const units = moneyUnits(value);
  if (units !== null) return money(units, value.currency);
  return missingPositionValue(row, field, cell);
}
function missingPositionValue(row, field, cell) {
  const reason = row.reasons?.[field] ?? cell?.reason ?? 'feed_not_received';
  const label = `${POSITION_FIELDS[field]}: ${cell?.recorded && reason === 'gateway_unconfirmed' ? 'no record' : dashWords(reason)}`;
  return `<span class="position-value" role="img" title="${esc(label)}" aria-label="${esc(label)}">—</span>`;
}
function positionReasons(row, cell, sharedReason = null) {
  const missing = missingPositionFields(row).filter(([field]) => rowReason(row, field, cell) !== sharedReason &&
    !(cell?.recorded && (row.reasons?.[field] ?? cell.reason) === 'gateway_unconfirmed'));
  const reasons = missing.length ? `<span class="position-reasons">${missing.map(([field, label]) =>
    `${esc(label)}: ${esc(rowReason(row, field, cell))}`).join(' · ')}</span>` : '';
  // Today's result has no value column. Name a shared-reason null here,
  // while independent reasons keep their existing field list.
  const day = !cell?.recorded && sharedReason && presentNull(row, 'dayPnl') && rowReason(row, 'dayPnl', cell) === sharedReason
    ? `<span class="position-day">Today’s result: ${positionValue(row, 'dayPnl', cell)}</span>` : '';
  return { day, reasons };
}
function positionNotes(row, cell, sharedReason, dayNote, keptColumns = false) {
  if (dayNote && !keptColumns) return { byName: '', byWorth: '' };
  const { day, reasons } = dayNote ? { day: '', reasons: '' } : positionReasons(row, cell, sharedReason);
  const hidden = day || reasons ? '' : ' aria-hidden="true"';
  // Only the short “Today’s result: —” needs a stable slot beside Worth.
  // Longer field explanations keep the wider space under the holding name.
  if (keptColumns && !reasons) {
    return { byName: '', byWorth: `<span class="position-notes sub" style="display:block;flex:auto;min-height:1lh"${hidden}>${day}</span>` };
  }
  return { byName: `<span class="position-notes"${hidden}>${day}${reasons}</span>`, byWorth: '' };
}

// JOED-207: up to 700 px the Positions header row is hidden and side, price
// and worth move into the holding's line, so the one figure left at the right
// gets a visible caption. Above that width the caption is display:none: the
// valued figure's one accessible name carries both label and amount instead.
// A reasoned dash already owns that complete name, so it remains the cell's
// only accessible object.
const openCaption = () => `<span class="open-cap" aria-hidden="true">${OPEN}</span>`;
function openResultFigure(row, cell, fallbackCurrency) {
  const units = moneyUnits(row.openPnl);
  if (units === null && row.openPnl !== undefined)
    return { html: `<div class="r c-open">${openCaption()}${missingPositionValue(row, 'openPnl', cell)}</div>` };
  const currency = row.openPnl?.currency ?? fallbackCurrency;
  const text = money(units, currency, true), label = `${OPEN}: ${text}`, figure = pl(units, currency);
  return { text, label, figure, arrow: arrowOf(units),
    html: `<div class="r c-open" role="img" aria-label="${esc(label)}">${openCaption()}${figure}</div>` };
}

// Unknown quantity remains unknown; only an exact, confirmed zero is flat.
function openPositionRows(cell) {
  if (!Array.isArray(cell?.value)) return;
  const rows = [];
  for (let row of cell.value) {
    if (!row) continue;
    if (row.quantity != null) {
      try { if (decimalUnits(row.quantity) === 0n) continue; }
      catch { row = { ...row, quantity: null }; }
    }
    if (typeof row.symbol !== 'string' || !row.symbol) row = { ...row, symbol: '—' };
    rows.push(row);
  }
  return rows;
}

// Rows can still show a last-known amount with its state. Only an amount
// without a field reason can contribute to the current summary.
function moneyUnits(value) {
  if (!value || !/^[A-Z]{3}$/.test(value.currency)) return null;
  try { return decimalUnits(value.amount); } catch { return null; }
}
const reportedPositionUnits = (row, field) => row.reasons?.[field] ? null : moneyUnits(row[field]);
const unknownQuantity = row => row.quantity == null || row.reasons?.quantity;
const emptyBreadth = () => ({ up: 0, down: 0, flat: 0, unknown: 0 });
function positionSize(row) {
  const units = reportedPositionUnits(row, 'marketValue');
  return units !== null && units < 0n ? -units : units;
}

// Use the policy-filtered Positions panel. Its values are native amounts;
// the feed supplies no conversion rate for a non-euro position.
function openSummary(cell) {
  if (!trustedCurrent(cell)) return null;
  const rows = openPositionRows(cell).filter(row => row.scope !== 'keep');
  if (!rows.length) return null;

  // Count at the precision of the displayed arrow, but rank exact results
  // per position, even when two desks hold the same symbol.
  const breadth = emptyBreadth(), sizes = rows.map(positionSize);
  const desks = Object.fromEntries(DESKS.map(id => [id, { count: 0, breadth: emptyBreadth(), total: 0n }]));
  const currency = rows[0].openPnl?.currency;
  let best = null, worst = null;
  for (const [i, row] of rows.entries()) {
    const pnl = reportedPositionUnits(row, 'openPnl');
    const outcome = pnl === null ? 'unknown' : arrowOf(pnl);
    breadth[outcome]++;
    // Each desk can average its own worth even if currencies differ across desks.
    const desk = DESKS.includes(row.desk) ? desks[row.desk] : null;
    if (desk) {
      desk.count++;
      desk.breadth[outcome]++;
      if (unknownQuantity(row)) desk.incomplete = true;
      desk.currency ??= row.marketValue?.currency;
      if (sizes[i] === null || row.marketValue.currency !== desk.currency) desk.total = null;
      else if (desk.total !== null) desk.total += sizes[i];
    }
    if (pnl === null) continue;
    const { symbol } = row;
    if (!best || pnl > best.pnl || (pnl === best.pnl && symbol < best.symbol)) best = { symbol, pnl };
    if (!worst || pnl < worst.pnl || (pnl === worst.pnl && symbol < worst.symbol)) worst = { symbol, pnl };
  }
  const { exposure, direction } = exposureFor(rows, breadth, sizes);
  // An unreported result could be either extreme. Missing worth alone
  // doesn't invalidate a position's own reported result.
  const movers = breadth.unknown || exposure.issue === 'size' || rows.some(row => row.openPnl?.currency !== currency)
    ? null : { best, worst, currency };
  return { exposure, direction, desks, movers, stage: stageExposure(rows, exposure) };
}

export const openExposure = cell => openSummary(cell)?.exposure ?? null;

// Older holdings still belong to the panel totals. Reuse the same gross
// ranking unless those holdings put the first stage on a different base.
function stageExposure(rows, exposure) {
  const stage = rows.filter(row => row.scope === 'stage0');
  if (!stage.length) return null;
  const gross = stage.length === exposure?.count ? exposure : exposureFor(stage).exposure;
  const { currency, total, largest } = gross;
  const top = currency === 'EUR' && largest
    ? { symbol: largest.symbol, value: largest.value, percent: divRound(largest.value * 100n, total) } : null;
  let first = null;
  for (const row of stage) {
    if (!validInstant(row.openedAt)) continue;
    if (!first || row.openedAt < first.openedAt || (row.openedAt === first.openedAt &&
        (row.symbol < first.symbol || (row.symbol === first.symbol && (row.desk ?? '') < (first.desk ?? ''))))) first = row;
  }
  return { gross, top, first };
}

// The earliest valid instant is fixed for this snapshot. If it's still
// ahead of the board clock, none of the positions has a known age yet.
function concentrationAt(stage, nowMs) {
  if (!stage) return null;
  const { gross, top, first } = stage;
  const opened = first ? Date.parse(first.openedAt) : null;
  const oldest = first && Number.isFinite(nowMs) && opened <= nowMs
    ? { symbol: first.symbol, desk: first.desk, age: age((nowMs - opened) / 1000) } : null;
  return { count: gross.count, largest: top, oldest };
}

export function openConcentration(positions, nowMs) {
  const stage = Array.isArray(positions) ? stageExposure(openPositionRows({ value: positions })) : openSummary(positions)?.stage;
  return concentrationAt(stage, nowMs);
}

function exposureFor(rows, breadth, sizes = rows.map(positionSize)) {
  const summary = { count: rows.length, symbols: new Set(rows.map(row => row.symbol)).size, breadth };
  const currency = rows[0].marketValue?.currency;
  const issue = rows.some(unknownQuantity) ? 'size'
    : sizes.includes(null) ? 'value'
      : rows.some(row => row.marketValue.currency !== currency) ? 'currency' : null;

  // Use the reported side and absolute worth. A short may have a negative
  // value. Counts still work when the amounts can't be added together.
  const long = { count: 0, value: 0n }, short = { count: 0, value: 0n };
  const bySymbol = new Map();
  let total = 0n, largest = null;
  for (const [i, size] of sizes.entries()) {
    const { symbol, side } = rows[i];
    const group = side === 'long' ? long : side === 'short' ? short : null;
    if (group) group.count++;
    if (issue) continue;
    if (group) group.value += size;
    bySymbol.set(symbol, (bySymbol.get(symbol) ?? 0n) + size);
    total += size;
  }
  const unknown = rows.length - long.count - short.count;
  const net = issue || unknown ? null : long.value - short.value;
  if (net === null) long.value = short.value = null;
  const direction = { long, short, unknown, net };
  if (issue) return { exposure: { ...summary, issue, total: null, largest: null }, direction };

  // Rank symbols by gross value and compare the exact share before rounding.
  for (const [symbol, value] of bySymbol) {
    if (!largest || value > largest.value || (value === largest.value && symbol < largest.symbol)) {
      largest = { symbol, value, share: percentOf(value, total), concentrated: value * 100n > total * 35n };
    }
  }
  return { exposure: { ...summary, currency, total, largest: total > 0n ? largest : null }, direction };
}

function openDirectionHtml({ long, short, unknown, net }, currency) {
  const side = (label, { count, value }) =>
    `<span>${label}${NB}(${count})${value === null ? '' : ` ${money(value, currency)}`}</span>`;
  const parts = [side('Long', long), side('Short', short)];
  if (unknown) parts.push(`<span>${unknown}${NB}unknown side${unknown === 1 ? '' : 's'}</span>`);
  parts.push(`<span>Net exposure ${net === null ? 'unavailable' : `<b>${money(net, currency, true)}</b>`}</span>`);
  return `<span class="legend" data-open-direction>${parts.join(' ')}</span>`;
}

function openBreadthHtml(desks) {
  const labels = { up: 'ahead', down: 'behind', flat: 'flat', unknown: 'unknown' };
  const parts = [];
  for (const id of DESKS) {
    const { count, breadth, total, currency, incomplete } = desks[id];
    if (!count || incomplete) continue;
    const results = Object.entries(breadth).filter(([, n]) => n)
      .map(([word, n]) => `${n}${NB}${labels[word]}`).join(' · ');
    const average = total === null ? 'unavailable' : money(RM.meanTrade(total, count), currency);
    parts.push(`<span class="legend" data-open-breadth="${id}"><span><b>${LABEL[id]}</b>${NB}${results}</span> <span>Average size ${average}</span></span>`);
  }
  return parts.join(' ');
}

function openMoversHtml(movers, count) {
  if (!movers) return '';
  const { best, worst, currency } = movers;
  const result = ({ symbol, pnl }) => `<b>${esc(symbol)}</b> ${signedMoney(pnl, currency)}`;
  const text = count === 1 ? `<span>${result(best)}</span>`
    : best.pnl === worst.pnl || (isZero(best.pnl) && isZero(worst.pnl)) ? `<span>Each ${signedMoney(best.pnl, currency)}</span>`
      : `<span>Best ${result(best)}</span> <span>Worst ${result(worst)}</span>`;
  return `<span class="legend" data-open-pnl>${text}</span>`;
}

function largestHtml({ currency, total, largest }, whole) {
  const { symbol, value, share, concentrated } = largest;
  // Keep the exact warning boundary and never imply that a smaller
  // holding disappeared just because the largest rounded up to 100%.
  let percent = whole ?? digits(share * UNIT / 100n).replace(/,00$/, '');
  if (concentrated && (whole === 35n || share === 3500n)) percent = '&gt;35';
  if (value < total && share === 10000n) percent = '&gt;99,99';
  else if (value < total && whole === 100n) percent = '&gt;99';
  return `<span>Largest <b>${esc(symbol)}</b> ${money(value, currency)} (${percent}${NB}%)</span>`;
}

function openConcentrationHtml({ stage, exposure }, concentration) {
  const { count, largest, oldest } = concentration ?? {};
  // Keep the warning visible even with the breakdown closed. Its scope
  // must be the same as the ranking, especially with older holdings.
  const ranked = largest ? stage.gross : (!stage || count === exposure.count) ? exposure : null;
  const warning = ranked?.largest?.concentrated && ranked.count > 1
    ? `<strong class="tone-warn" title="More than 35${NB}% in one symbol">${ranked.count === exposure.count ? 'Concentrated' : 'First stage concentrated'}</strong>` : '';
  const native = !largest && ranked?.largest ? largestHtml(ranked) : '';
  if (!largest && !oldest) return { warning, detail: native };
  const note = [];
  if (count !== exposure.count) note.push('<b>First stage</b>');
  if (largest) note.push(count === 1 && oldest
    ? `<span><b>${esc(largest.symbol)}</b> ${eur(largest.value)} (${largest.percent}${NB}%)</span>`
    : largestHtml(stage.gross, largest.percent));
  if (oldest) {
    const duration = ageSpan('pos.oldest', oldest.age);
    const desk = DESKS.includes(oldest.desk) ? ` (${LABEL[oldest.desk]})` : '';
    note.push(count === 1 ? `<span>Open for ${duration}</span>`
      : `<span>Oldest <b>${esc(oldest.symbol)}</b>${desk} · ${duration}</span>`);
  }
  return { warning, detail: `${native} <span class="legend" data-open-concentration>${note.join(' ')}</span>` };
}

function openSummaryBody(summary, concentration) {
  if (!summary) return '';
  const { count, symbols, issue, total, currency, breadth } = summary.exposure;
  const across = count === 1 ? '' : ` across ${symbols} symbol${symbols === 1 ? '' : 's'}`;
  const reason = { size: 'sizes incomplete', value: 'missing values', currency: 'mixed currencies' }[issue];
  const value = issue ? `Total unavailable · ${reason}` : `Gross value <b>${money(total, currency)}</b>`;
  const { warning, detail } = openConcentrationHtml(summary, concentration);
  const bothSides = count > 1 && !breadth.unknown;
  const results = breadth.unknown === count ? 'unavailable' : Object.entries(breadth)
    .filter(([word, n]) => n || (bothSides && (word === 'up' || word === 'down')))
    .map(([word, n]) => `${n}${NB}${word}`).join(' · ');
  return `
    <summary style="width:100%;font-weight:400">
      <span class="legend" data-open-exposure style="display:inline-flex;vertical-align:top;max-width:calc(100% - 20px)">
        <span>${value}</span> ${warning} <span><b>${OPEN}</b> ${results}</span>
      </span>
    </summary>
    <div class="legend" style="flex-direction:column;align-items:stretch;padding:10px 0;border-top:1px solid var(--line)">
      <div class="legend" data-open-composition><span>${count} ${issue === 'size' ? 'listed' : 'open'}${across}</span> ${detail}</div>
      ${openDirectionHtml(summary.direction, currency)}
      ${openBreadthHtml(summary.desks)}
      ${openMoversHtml(summary.movers, count)}
    </div>
  `;
}

// The v2 feed can withhold just the unlisted Today figure for every
// holding. Explain that once. Mixed or incomplete rows keep local reasons.
function sharedDayNote(cell, rows) {
  return cell?.state === 'fresh' && rows?.length && rows.every(row =>
    row.dayPnl === null && row.reasons?.dayPnl === 'not_exact_yet' && PRICE_FIELDS.every(field => row[field] != null))
    ? scopeParagraph('Today’s result is not exact for any holding in this list.') : '';
}

const paperSummary = ctx => ctx.now && ctx.feeds.data?.value?.mode === 'PAPER' ? openSummary(ctx.states.positions) : null;

// Feed snapshots and their rows are immutable between accepted reads.
// Only reformat a cached section when its displayed age changes.
// Faults and retained values keep the uncached path, including ticking ages.
let positionsMemo = null;
function positionsFor(ctx) {
  const data = ctx.feeds.data?.value, cell = ctx.states.positions;
  if (!data || !trustedCurrent(cell)) return positionsHtml(ctx);
  const key = [data, ctx.now ? localDay(ctx.now, NY) : null, cell.valueReceivedAt];
  const same = positionsMemo && key.every((v, i) => v === positionsMemo.key[i]) && cell.value.length === positionsMemo.rows.length &&
    cell.value.every((row, i) => row === positionsMemo.rows[i]);
  const summary = same ? positionsMemo.summary : paperSummary(ctx);
  const concentration = concentrationAt(summary?.stage, Date.parse(ctx.now));
  const duration = concentration?.oldest?.age;
  if (same && duration === positionsMemo.duration) return positionsMemo.value;
  const value = positionPanel(ctx, summary, concentration, Boolean(summary));
  positionsMemo = { key, rows: cell.value.slice(), summary, duration, value };
  return value;
}

export function positionsHtml(ctx, summary = paperSummary(ctx), concentration = concentrationAt(summary?.stage, Date.parse(ctx.now))) {
  return positionPanel(ctx, summary, concentration, false);
}

function positionPanel(ctx, summary, concentration, track) {
  const { states } = ctx;
  const cell = states.positions;
  const rows = openPositionRows(cell);
  const data = ctx.feeds.data?.value;
  const shared = positionSectionReason(cell);
  // The card already supplies the side gutters. Give the holding name
  // that extra space at 360px and keep the header columns aligned.
  const header = `<div class="prow hd" style="padding-inline:0"><span></span><span class="sub">Holding</span><span class="sub c-side">${term('side')}</span><span class="sub r c-px">${term('lastprice')}</span><span class="sub c-worth">${term('worth')}</span><span class="sub r">${term('open', 'Open result')}</span><span class="sub r c-opened">Updated</span></div>`;
  const observed = data?.positions?.observedAt ?? data?.generatedAt;
  const state = sectionState(cell, 'pos', { fresh: `Up to date · prices from ${validInstant(observed) ? timeHMS(observed) : 'the last snapshot'}`, held: 'last good positions',
    missing: 'Position detail is unavailable', absent: 'Position detail is not present in this snapshot.', sharedReason: shared });
  if (!rows) return { sub: 'Desk positions', html: state };
  if (!rows.length) return { sub: '0 open', html: `${state}<p class="empty-line">${icon('info')}<span>No open positions.</span></p>` };
  const unmapped = row => row.scope === 'stage0' && !DESKS.includes(row.desk);
  const deskOrder = row => unmapped(row) ? DESKS.length : DESKS.indexOf(row.desk);
  const sorted = [...rows].sort((a, b) => deskOrder(a) - deskOrder(b) || a.symbol.localeCompare(b.symbol));
  const dayNote = sharedDayNote(cell, sorted);
  const maxByCurrency = new Map();
  for (const r of sorted) {
    const units = moneyUnits(r.marketValue);
    if (units === null) continue;
    const abs = units < 0n ? -units : units, currency = r.marketValue.currency;
    if (abs > (maxByCurrency.get(currency) ?? 0n)) maxByCurrency.set(currency, abs);
  }
  const today = ctx.now ? localDay(ctx.now, NY) : null;
  // A snapshot commonly stamps every row at the same instant. Convert each
  // timestamp once per render; the next render still observes midnight.
  const openedLabels = new Map(), updatedLabels = new Map(), updatedNotes = new Map();
  // Only current paper positions with plain quantities and prices, a bar
  // and a same-session time can update in place. Dashes add extra elements
  // to the phone copy. Keep the full HTML as the fallback.
  const updates = track && !shared ? [] : null;
  const body = sorted.map(r => {
    const cur = r.mark?.currency ?? r.marketValue?.currency ?? 'USD';
    const value = moneyUnits(r.marketValue), max = maxByCurrency.get(r.marketValue?.currency) ?? 0n;
    // A bounded percent, rounded to three decimal places from exact money.
    const width = !outageValue(cell) && value != null && max > 0n ? unitsDecimal(divRound((value < 0n ? -value : value) * 100000n, max) * (UNIT / 1000n)) : null;
    if (!openedLabels.has(r.openedAt) && validInstant(r.openedAt)) openedLabels.set(r.openedAt,
      ` · opened ${localDay(r.openedAt, NY) === today ? `today ${timeHM(r.openedAt)}` : dayDDM(r.openedAt)}`);
    if (!updatedLabels.has(r.updatedAt) && validInstant(r.updatedAt)) {
      const full = `Updated ${dateTimeFull(r.updatedAt)} Vienna`;
      const short = updatedShort(r.updatedAt, today);
      updatedLabels.set(r.updatedAt, { full, short, html: `<time datetime="${esc(r.updatedAt)}" role="img" title="${esc(full)}" aria-label="${esc(full)}">${short}</time>` });
      // Below 1181 px the Updated column is hidden. A row from another
      // session day then says so in its holding line; today's rows stay quiet.
      updatedNotes.set(r.updatedAt, today && localDay(r.updatedAt, NY) === today ? ''
        : `<span class="position-updated"> · updated <time datetime="${esc(r.updatedAt)}" title="${esc(full)}">${short}</time></span>`);
    }
    const opened = openedLabels.get(r.openedAt) ?? '';
    const legacy = r.scope === 'legacy' ? ` · older holding, outside the ${term('stage0', 'first stage')}` : '';
    const knownDesk = DESKS.includes(r.desk);
    const deskLabel = unmapped(r) ? `${r.desk || 'No desk'} · ${cellReason(r.reasons?.desk ?? 'desk_unmapped')}` : null;
    const side = r.side === 'long' ? 'Long' : r.side === 'short' ? 'Short' : null;
    const quantity = positionValue(r, 'quantity', cell), mark = positionValue(r, 'mark', cell);
    const worth = value === null ? missingPositionValue(r, 'marketValue', cell) : money(value, r.marketValue.currency);
    // Worth starts its own line, as in Kept. Only a spoken reading
    // needs a separator between the two lines.
    const mobile = `<span class="position-mobile">${side ?? 'Side unknown'} ${quantity} · <span style="display:inline-block">last price ${mark}</span><span class="vh"> · </span><span>worth ${worth}</span></span>`;
    // Keep long symbols out of the neighbouring text in the 38 px badge.
    // The holding and its open result always use the full symbol.
    const badge = r.symbol.length > 5 ? `${r.symbol.slice(0, 3)}…` : r.symbol;
    const updated = updatedLabels.get(r.updatedAt);
    const result = openResultFigure(r, cell, cur);
    const notes = positionNotes(r, cell, shared, dayNote).byName;
    if (updates && knownDesk && r.scope === 'stage0' && r.quantity != null && width !== null && moneyUnits(r.mark) !== null &&
        result.arrow && updated && !updatedNotes.get(r.updatedAt)) {
      updates.push({ row: r, opened, notes, quantity, mark, worth, width, result, updated });
    }
    // A rebuild can restore focus by desk and symbol, never by row index.
    const destination = summary && knownDesk && r.scope === 'stage0' && !unknownQuantity(r)
      ? ` id="${esc(positionId(r.desk, r.symbol))}" tabindex="-1"` : '';
    return `<div class="prow" data-desk="${esc(r.desk ?? '')}"${destination} style="padding-inline:0">
      ${symBadge(badge, knownDesk ? r.desk : null)}
      <div class="name"><b>${esc(r.symbol)}</b>${r.company ? ` · ${esc(r.company)}` : ''}<span${deskLabel ? ` title="${esc(deskLabel)}" aria-label="${esc(deskLabel)}"` : ''}>${deskLabel ? esc(deskLabel) : knownDesk ? `${inlineMark(r.desk)} ${LABEL[r.desk]}` : 'No desk'}${opened}${legacy}${updatedNotes.get(r.updatedAt) ?? ''}</span>${mobile}${notes}</div>
      <div class="side c-side">${side ? icon(r.side) + side : 'Side unknown'} ${quantity}</div>
      <div class="r c-px num">${mark}</div>
      <div class="c-worth"><span class="num">${worth}</span><span class="vbar"${value == null ? ' style="visibility:hidden"' : ''}>${width !== null ? `<i data-v="${esc(r.marketValue.amount)}" data-cur="${esc(r.marketValue.currency)}" style="width:${width}%"></i>` : ''}</span></div>
      ${result.html}
      <div class="r c-opened num">${updated?.html ?? '—'}</div>
    </div>`;
  }).join('');
  const unmatched = rows.filter(unmapped).length;
  const breakdown = openSummaryBody(summary, concentration);
  const note = breakdown ? `<details id="positionBreakdown" class="position-summary desk-summary more-stats" style="min-height:0;padding-block:0">${breakdown}</details>` : '';
  const currency = summary?.exposure.currency;
  const exposureNote = summary ? scopeParagraph('Gross value adds longs and shorts. Net exposure subtracts shorts. Concentrated means over 35% in one symbol.' +
    (currency && currency !== 'EUR' ? ' No euro conversion is available.' : '')) : '';
  const panel = { sub: `${rows.length} open${unmatched ? ` · ${unmatched} not matched to a desk` : ''}`, html: `${state}${note}${header}${body}`, dayNote, exposureNote };
  if (updates?.length === rows.length) panel.refresh = { state, breakdown, rows: updates };
  return panel;
}

const mountedPositions = new WeakMap();
function sameHolding(next, last) {
  const a = next.row, b = last.row;
  return a.desk === b.desk && a.symbol === b.symbol && a.company === b.company &&
    a.side === b.side && next.quantity === last.quantity && next.opened === last.opened && next.notes === last.notes;
}

function patchPositions(root, panel) {
  if (!root) return;
  const next = panel.refresh, last = mountedPositions.get(root);
  if (next && last === next) return;
  const breakdown = root.querySelector('#positionBreakdown');
  // Match every sorted row before writing anything. Only a stable structure
  // bypasses the shared patch, which still owns full rebuilds, focus and tips.
  const rows = next && last && breakdown?.nextElementSibling?.matches('.prow.hd') && root.querySelectorAll('.prow[data-desk]');
  if (rows && rows.length === next.rows.length && last.rows.length === rows.length &&
      next.rows.every((item, i) => sameHolding(item, last.rows[i]))) {
    if (next.state !== last.state) root.firstElementChild.outerHTML = next.state;
    if (next.breakdown !== last.breakdown) patch(breakdown, next.breakdown);
    next.rows.forEach((item, i) => updatePosition(rows[i], item, last.rows[i]));
  } else {
    const open = breakdown?.open;
    if (patch(root, panel.html) && open) {
      const current = root.querySelector('#positionBreakdown');
      if (current) current.open = true;
    }
  }
  mountedPositions.set(root, next);
}

function updatePosition(row, next, last) {
  if (next.mark !== last.mark || next.worth !== last.worth) {
    const mobile = row.querySelector('.position-mobile');
    if (next.mark !== last.mark) {
      row.querySelector('.c-px').firstChild.data = next.mark;
      mobile.firstElementChild.firstChild.data = `last price ${next.mark}`;
    }
    if (next.worth !== last.worth) {
      row.querySelector('.c-worth .num').firstChild.data = next.worth;
      mobile.lastElementChild.firstChild.data = `worth ${next.worth}`;
    }
  }
  const bar = row.querySelector('.vbar i'), { amount, currency } = next.row.marketValue;
  if (amount !== last.row.marketValue.amount) bar.setAttribute('data-v', amount);
  if (currency !== last.row.marketValue.currency) bar.setAttribute('data-cur', currency);
  if (next.width !== last.width) bar.setAttribute('style', `width:${next.width}%`);
  if (next.result.label !== last.result.label) {
    const result = row.querySelector('.c-open');
    result.setAttribute('aria-label', next.result.label);
    // Let pl() own changes of arrow, sign and tone, including a rounded zero.
    if (next.result.arrow !== last.result.arrow) result.lastElementChild.outerHTML = next.result.figure;
    else result.lastElementChild.lastChild.data = next.result.text;
  }
  if (next.row.updatedAt !== last.row.updatedAt) {
    const time = row.querySelector('.c-opened time');
    time.dateTime = next.row.updatedAt;
    time.title = next.updated.full;
    time.setAttribute('aria-label', next.updated.full);
    if (next.updated.short !== last.updated.short) time.firstChild.data = next.updated.short;
  }
}

// The heading already says Read-only. Keep the whole account separate from
// the holdings' own worth and its freshness state.
export function keptHtml(ctx, dayNote = sharedDayNote(ctx.states.kept, ctx.states.kept?.value)) {
  const { states } = ctx;
  const cell = states.kept;
  const rows = cell?.value;
  const shared = positionSectionReason(cell);
  const navUnits = exactCell(states.paperAccount), nav = navUnits === null ? '—' : eur(navUnits);
  const incomplete = rows?.filter(r => r.marketValue == null) ?? [];
  const worth = (!outageValue(cell) || cell?.recorded) && rows?.length ? sumByCurrency(rows.map(r => r.marketValue))?.map(s => money(s.units, s.currency)).join(' and ') : null;
  const worthReasons = [...new Set(incomplete.map(r => rowReason(r, 'marketValue', cell)))].filter(reason => reason !== shared);
  const unavailableWorth = `Worth not available${worthReasons.length ? ` · ${worthReasons.map(esc).join(' · ')}` : ''}`;
  const caption = `<p class="keep-cap">${icon('keep')}<span>Included in paper account${cell?.recorded ? '' : ` (${nav})`}</span></p>`;
  const p = statePhrase(cell, 'kept', 'last good values', shared);
  const fresh = incomplete.length ? unavailableWorth : worth ? `Worth ${worth} now.` : 'Up to date.';
  const state = cell?.recorded
    ? sectionState(cell, 'kept', { detail: worth ? ` · worth ${worth}` : '' })
    : shared
    ? sectionState(cell, 'kept', { held: 'last good values', sharedReason: shared,
      detail: outageValue(cell) ? ' · worth —' : incomplete.length ? ' · worth not available' : worth ? ` · worth ${worth}` : '' })
    : incomplete.length
    ? `<p class="pstate" data-state="${p.state}">${st(p.state === 'fresh' ? 'none' : p.tone, `${p.text ? `${capital(p.text)} · ` : ''}${unavailableWorth}`, p.icon)}</p>`
    : rows && (worth || outageValue(cell)) && p.state !== 'fresh'
    ? `<p class="pstate" data-state="${p.state}">${st(p.tone, `${capital(p.text)} · worth ${worth ?? '—'}`, p.icon)}</p>`
    : sectionState(cell, 'kept', { fresh, held: 'last good values', missing: 'Kept holdings are unavailable', absent: 'Kept holdings are not present in this snapshot.' });
  if (!rows) return `${caption}${state}`;
  if (!rows.length) return `${caption}${state}<p class="empty-line">${icon('info')}<span>No kept holdings in this snapshot.</span></p>`;
  // The kept grid hides Side and Last price at 900px. Name the columns
  // once above that width and keep their values under each name below it.
  const columns = globalThis.matchMedia?.('(max-width: 900px)').matches === false;
  const header = columns ? '<div class="prow hd"><span></span><span class="sub">Holding</span><span class="sub">Side</span><span class="sub r">Last price</span><span class="sub">Worth</span></div>' : '';
  return `${caption}${state}${header}${[...rows].sort((a, b) => a.symbol.localeCompare(b.symbol)).map(r => {
    const side = r.side === 'long' ? 'Long' : 'Short';
    const quantity = positionValue(r, 'quantity', cell), mark = positionValue(r, 'mark', cell);
    const summary = columns ? '' : `<span class="position-summary">${side} ${quantity} · last price ${mark}</span>`;
    const { byName, byWorth } = positionNotes(r, cell, shared, dayNote, columns);
    const value = positionValue(r, 'marketValue', cell);
    const worthCell = byWorth
      ? `<div class="c-worth" style="display:flex;align-items:center;flex-wrap:wrap;column-gap:12px"><span class="num">${value}</span>${byWorth}</div>`
      : `<div class="c-worth num">${value}</div>`;
    return `<div class="prow" data-keep="${esc(r.symbol)}">
      ${symBadge(r.symbol)}
      <div class="name" style="text-wrap:pretty"><b>${esc(r.symbol)}</b>${r.company ? ` · ${esc(r.company)}` : ''}${summary}<span class="position-mobile">Worth ${value}</span>${byName}</div>
      <div class="side c-side">${icon(r.side)}${side} ${quantity}</div>
      <div class="r c-px num">${mark}</div>
      ${worthCell}
      <div class="r"><span class="kept-label">${icon('keep')}<span>Kept</span><span class="vh"> · not traded by any desk</span></span></div>
    </div>`;
  }).join('')}`;
}

const chartKeys = new Map();
function chartOnce(el, key, draw) {
  if (!el || !el.clientWidth) return;
  if (chartKeys.get(el.id) === key && el.querySelector(':scope > svg')) return;
  chartKeys.set(el.id, key);
  draw();
}
export const forgetCharts = () => chartKeys.clear();

// The small session line (M3): the household's Today through the regular
// session, from History's observed points, only in the session and after the
// close (the hero reserves its room in those phases only). Without a line the
// chart is hidden and holds nothing: no empty chart box (P0-6). Returns
// whether the line is shown.
function drawHeroChart(ctx, history, label = ctx.now ? sessionLabel(ctx.now) : null) {
  const el = $('#heroChart'), axis = $('#sessAxis');
  if (!el) return false;
  const on = label && label.phase !== 'last';
  const nowMs = Date.parse(ctx.now);
  const series = on && history?.columns?.totals?.dayPnl ? intraday(history.columns, 'dayPnl', label.openAt, label.closeAt, nowMs) : [];
  if (!series.length) {
    el.onpointerleave?.();
    el.onpointermove = el.onpointerleave = null;
    el.hidden = true;
    el.querySelector(':scope > svg')?.remove();
    chartKeys.delete(el.id);
    if (axis) patch(axis, '');
    return false;
  }
  el.hidden = false;
  const open = Date.parse(label.openAt), close = Date.parse(label.closeAt), last = series.at(-1);
  const live = label.phase === 'live', colour = last.v < 0 ? 'var(--loss)' : 'var(--gain)';
  const current = live && ctx.states.history?.state === 'fresh' && !ctx.states.history.retained &&
    last.x === history.columns.t.at(-1) && nowMs - last.x < STALE_AFTER_S * 1000;
  const bands = [];
  for (let i = 1; i < series.length - 1; i++) {
    if (series[i].v === null) bands.push([series[i - 1].x, series[i + 1].x]);
  }
  const end = `${eur(last.v, true)} at ${timeHM(new Date(last.x).toISOString())}`;
  if (axis) patch(axis, `<span>${timeHM(label.openAt)}</span><span class="sl-v ${last.v < 0 ? 'loss' : last.v > 0 ? 'gain' : ''}">${end}</span><span class="e">${timeHM(label.closeAt)}</span>`);
  // Continuity evidence may arrive independently of the history sequence.
  const key = JSON.stringify([label.openAt, Math.floor(nowMs / 60000), history.seq, history.receivedAt, last.x, current, bands, el.clientWidth, el.clientHeight]);
  if (chartKeys.get(el.id) === key && el.querySelector(':scope > svg')) return true;
  chartOnce(el, key, () => {
    drawChart(el, {
      series: [{ pts: series, color: colour, live: current, w: 1.75 }], xDomain: [open, close], bands, zero: true, ticks: 1, noY: true, pad: { l: 1, r: 4, t: 3, b: 3 },
      future: live ? [nowMs, close] : null,
      label: `Today’s result through the regular session: ${end}${bands.length ? '. Shading marks gaps in the observations.' : ''}`,
      tipFmt: (near, x) => `${bands.some(([a, b]) => a < x && x < b) ? 'Gap · nearest result<br>' : ''}<b>${timeHM(new Date(near[0].x).toISOString())}</b> · ${eur(near[0].v, true)}`,
    });
  });
  return true;
}

// Arrange the existing page once, in reading and keyboard order. Move the
// account nodes themselves to retain the chart listeners and resize observer.
function arrangeDesk() {
  const screen = $('#scr-desk'), hero = $('#deskHero'), market = $('.hero-r');
  if (market.parentElement !== hero) return;
  const positions = $('.positions-section'), kept = $('.kept-section'), account = $('#acctHero');
  hero.insertBefore($('#desksEyebrow'), $('#heroL'));
  $('.desks-heading').remove();
  screen.insertBefore(market, positions);
  screen.insertBefore(account, kept);

  // Scope help remains reachable without opening a disclosure, outside
  // both the toggle and the read-only rows.
  for (const [section, key] of [[market, 'session'], [positions, 'positionscope'], [kept, 'keptscope']]) {
    const toggle = section.querySelector('.desk-disclosure');
    section.insertAdjacentHTML('afterbegin', `<div class="scope-row">${scopeInfo(key)}</div>`);
    const row = section.firstElementChild;
    row.insertBefore(toggle, row.firstElementChild);
    section.querySelector('.sec-h')?.remove();
  }
  $('#positionsTitle').innerHTML = 'Positions · <span id="posSub"></span>';

  const line = account.querySelector('.acct-eyebrow');
  const keepIcon = line.firstElementChild, details = $('#acctDetailsBtn');
  $('#acctTitle').textContent = 'Paper account';
  line.querySelector('.acct-chip').remove();
  line.insertAdjacentHTML('afterbegin', `<div class="account-line"><span id="acctIncludes"></span></div>${disclosureButton('whole', 'Chart', 'wholeDetail')}`);
  const summary = line.firstElementChild;
  summary.insertBefore($('#acctTitle'), $('#acctIncludes'));
  summary.insertBefore($('#acctValue'), $('#acctIncludes'));
  line.insertBefore(keepIcon, summary);
  line.insertBefore(details, line.querySelector('[data-desk-disclosure="whole"]'));
  account.insertAdjacentHTML('afterbegin', '<div id="wholeDetail" class="disclosure-body" hidden></div>');
  const body = $('#wholeDetail');
  // The account's own stale/unavailable line must stay beside the value.
  const change = $('#acctChange');
  for (const child of [...account.children]) {
    if (child.tagName && child !== line && child !== change && child !== body) body.insertBefore(child, null);
  }
  account.insertBefore(body, null);
}

function accountIncludes(kept) {
  if (kept?.state !== 'fresh' || !kept.value || outageValue(kept)) return '';
  const symbols = kept.value.map(row => row.symbol).sort();
  return symbols.length ? `· incl. ${symbols.join(', ')}` : '';
}

export function renderDesk(ctx) {
  const health = boardHealthPresentation(ctx.states, ctx.feeds, ctx.now);
  const facts = deskFacts(ctx), phase = facts.label?.phase ?? 'none';
  arrangeDesk();
  const included = $('#acctIncludes'), symbols = accountIncludes(ctx.states.kept);
  if (included.textContent !== symbols) included.textContent = symbols;
  const eyebrow = $('#desksEyebrow');
  patch(eyebrow, desksEyebrow(ctx.feeds.data?.value, deskScopeDetails(ctx, facts), facts.off));
  const hero = $('#deskHero');
  if (hero && hero.dataset.phase !== phase) hero.dataset.phase = phase;
  patch($('#heroL'), heroLeft(ctx, facts));
  const market = marketBlock(ctx.now);
  patch($('#heroSession'), market.html);
  let redraw = false;
  const rows = new Set();
  for (const id of DESKS) {
    const card = $(`#desk-${id}`);
    if (!card.querySelector('.desk-detail')) card.innerHTML = `<div class="compact-row"></div><div class="desk-detail disclosure-body" id="detail-${id}"></div>`;
    patch(card.querySelector('.compact-row'), compactDesk(ctx, id, facts));
    const layout = noTradesSinceStart(ctx, facts, id) ? 'row' : 'card';
    if (layout === 'row') rows.add(id);
    if (card.dataset.layout !== layout) card.dataset.layout = layout;
    if (patch(card.querySelector('.desk-detail'), deskCard(ctx, id, facts))) redraw = true;
  }
  restoreBarTip();
  const grid = $('.desk-grid');
  if (grid && grid.dataset.rows !== String(rows.size)) grid.dataset.rows = String(rows.size);
  patch($('#chartTitle'), marketTitle(market.summary));
  patch($('#chartSummary'), problemHtml(disclosureProblem([
    ['History', ctx.states.history], ...(!ctx.now ? [['Clock', { state: 'not reported', value: null }]]
      : sessionBounds(ctx.now).reason === 'calendar_unavailable' ? [['Market hours', { state: 'broken', value: null, reason: 'calendar_unavailable' }]] : []),
  ])));
  const pos = positionsFor(ctx);
  patch($('#posSub'), ctx.states.positions?.value ? esc(pos.sub) : '— open');
  $('#keptTitle').textContent = `Kept holdings · ${ctx.states.kept?.value?.length ?? '—'} · Read-only`;
  patch($('#positionsSummary'), problemHtml(disclosureProblem([['Positions', ctx.states.positions], ...rowProblems(ctx.states.positions)]) ?? recordedSummary(ctx.states.positions)));
  patch($('#keptSummary'), problemHtml(disclosureProblem([['Kept holdings', ctx.states.kept], ...rowProblems(ctx.states.kept)]) ?? recordedSummary(ctx.states.kept)));
  syncDeskDisclosures();
  const currentOrder = [...grid.children].map(card => card.id.slice(5));
  // Re-ranking must not detach a focused row or a term's open tip.
  // Values still refresh; apply the latest ranking once the user leaves.
  // Full cards rank by Since start, best first; one-row cards come after them.
  if (!interactionWithin(grid)) {
    const ranked = rankDesks(ctx.states, currentOrder), order = [...ranked.filter(id => !rows.has(id)), ...ranked.filter(id => rows.has(id))];
    for (const [index, id] of order.entries()) {
      const card = $(`#desk-${id}`);
      if (grid.children[index] !== card) grid.insertBefore(card, grid.children[index]);
    }
  }
  // The chart measures its box before the long sections below change, so an
  // update never forces a layout of the whole position list mid-render.
  const history = ctx.states.history?.value?.columns ? ctx.states.history.value : null;
  drawHeroChart(ctx, history, facts.label);
  patchPositions($('#positions'), pos);
  setTermDetails($('.positions-section .scope-info'), (pos.dayNote ?? '') + (pos.exposureNote ?? ''));
  const keptNote = sharedDayNote(ctx.states.kept, ctx.states.kept?.value);
  setTermDetails($('.kept-section .scope-info'), keptNote);
  patch($('#kept'), keptHtml(ctx, keptNote));
  return { health, redraw };
}
