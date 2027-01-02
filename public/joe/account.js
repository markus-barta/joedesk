// Desk's first block: the whole IB paper account, kept holdings included, in
// EUR (the account's base currency). Its value is the largest number on Desk;
// below it the change over the chosen range, Since start from the account
// start set in Settings, Cash and the kept holdings in their own currencies,
// then a stock-app chart (1D to All) of what the board server recorded, with
// History's natural input and, on wider screens, an overview strip.
// Read-only: nothing here can trade, and kept holdings are never actionable.
import { $, $$, icon, scopeInfo, setTermDetails, term, bn, statePhrase, patch, dashWords, moneyNoWrap, NOT_EXACT } from './ui.js';
import { esc, money, digits, dayDM, dayDDM, dayFull, localDay, viennaTimeHM, timeHMS, age, MINUS, NB, cashAmount } from './format.js';
import { decimalUnits, unitsDecimal, UNIT } from './contracts/decimal.mjs';
import { cellReason, capital } from './health.js';
import { asOf, outageValue, trustedCurrent, NOT_EXACT_REASONS } from './board-state.js';
import { accountStart, boardSettingsState } from './board-settings.js';
import { drawChart, chartAxis, chartDots, axis, finiteExtent, eurAxis, overviewTargets, createWheelLatch, wheelPixels, wheelZoomFactor, chartZoomKey, chartHintHtml, chartHintSeen, dismissChartHint, createAxisMode } from './chart.js';
import { panWindow, zoomWindow, placeWindow, followWindow, endsAtNewest, atLiveEdge, easeOut, lerpWindow, toStrip, fromStrip } from './history-model.js';
import { zonedInstant, VIENNA } from './time.mjs';
import * as M from './account-model.js';
import { readJSON, readFailure, boardSession } from './transport.js';

const TONE_ICON = { ok: 'ok', warn: 'half', bad: 'stop', none: 'ring' };
const MIN = 60e3;
// The chart's state: the chosen range, a window the viewer moved (null while
// a range shows) and whether it follows the newest value. full and shown are
// the loaded range and the window drawn last, for the input below.
export const AS = { range: '1M', view: null, follow: true, full: null, shown: null };
// The accepted series survive failed reads. Keep read errors separate
// from a valid response's account feed diagnostic.
const store = { value: null, reason: 'loading', feedReason: null, loadedAt: null, key: null, version: 0, busy: false, next: 0 };
const READ_MS = 60000, RETRY_MS = 15000, TIMEOUT_MS = 15000;
const phone = () => matchMedia('(max-width: 480px)').matches;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const coarse = () => matchMedia('(pointer: coarse), (max-width: 700px)').matches;
// A sign never splits from its amount (JOED-152): moneyNoWrap (ui.js) for
// money, this for a percentage.
const nw = html => `<span class="nowrap">${html}</span>`;
const units = value => { try { return typeof value?.amount === 'string' && typeof value.currency === 'string' ? decimalUnits(value.amount) : null; } catch { return null; } };
const plain = html => html.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]);
const startDate = date => `${dayDM(zonedInstant(date, '12:00:00', VIENNA))} ${date.slice(0, 4)}`;
const startMoney = start => {
  const amount = M.accountStartUnits(start);
  return amount === null ? '—' : moneyNoWrap(amount, 'EUR', false, amount % UNIT ? 2 : 0);
};
// A plain link: the router (route.js) opens Settings at the account start.
const settingsLink = words => `<a class="set-link" href="#settings/set-account">${words}</a>`;

// The vertical axis, every time chart's (JOED-154, chart.js): Auto fits the
// shown window and glides with every move, Max holds everything loaded (the
// store drawn: snapshots or daily closes), Custom is the viewer's own bottom
// and top in euros. One choice for this chart, 'account', remembered per
// viewer in this browser; Controls offers it.
const yAxis = createAxisMode('account');
export const accountAxis = () => yAxis;

// The first-visit hint under the chart is every chart's (chart.js): shown
// until the first drag, zoom or key on any chart, then never again in this
// browser (JOED-154's chartHintSeen and dismissChartHint).

// ---------- The figures ----------
// Account History includes kept holdings. It is evidence for this value
// alone, never the desks' money or a new point at the live chart edge.
export function accountCell(ctx, history = store.value) {
  const cell = ctx.states.paperAccount;
  if (!cell?.recorded || cell.value || !history) return cell;
  const latest = M.lastAccountBalance(history, Date.parse(ctx.now));
  if (!latest) return cell;
  const at = new Date(latest.t).toISOString();
  return { ...cell, state: 'stale', retained: true, recorded: asOf(at), valueReceivedAt: at,
    value: { currency: 'EUR', amount: unitsDecimal(latest.units) } };
}

// The value, or a dash with the reason. A value that is not current and
// exact keeps its state words in the change line, never shown as current.
export function valueHtml(cell) {
  const n = cell?.value?.currency === 'EUR' ? units(cell.value) : null;
  if (n === null) {
    const words = `Whole account: ${cell?.recorded ?? dashWords(cell?.reason ?? (cell?.state === 'not reported' ? 'feed_not_received' : null))}`;
    return `<span class="bn muted" role="img" title="${esc(words)}" aria-label="${esc(words)}">—</span>`;
  }
  return bn(n, 'EUR', false);
}
// The value's own state when it is not current and exact, in one line.
export function stateLine(cell) {
  if (trustedCurrent(cell)) return null;
  const p = statePhrase(cell, 'acct.value', 'last good value');
  const text = capital(p.text || 'not available');
  return { tone: p.tone, icon: p.icon ?? TONE_ICON[p.tone], html: text, text: plain(text) };
}
// The change over the window: arrow, signed amount, percent and the range,
// or the words for what the window covers when it is not a whole range.
export function changeHtml(change, chip, chipTitle) {
  const tag = `<span class="acct-rng mono" title="${esc(chipTitle)}">${esc(chip)}</span>`;
  if (!change) return `<span class="acct-delta"><span class="bn muted">—</span>${tag}</span>`;
  const tone = change.change > 0n ? 'gain' : change.change < 0n ? 'loss' : '';
  return `<span class="acct-delta">${bn(change.change, 'EUR', true)}<span class="acct-pct ${tone}">${nw(M.pctText(change.pct))}</span>${tag}</span>`;
}
// Since start, against the account start in Settings. Until it is set the
// board shows no figure and says where to set it.
function sinceParts(cell, start, settings) {
  const dated = cell?.recorded && cell.value && localDay(cell.valueReceivedAt) >= start?.date;
  const n = (trustedCurrent(cell) || dated) && cell.value.currency === 'EUR' ? units(cell.value) : null;
  if (!start) {
    const reason = settings?.reason;
    const words = reason === 'loading' ? 'Account start loading' : reason === 'refresh_failed' ? 'Account start could not be checked'
      : ['invalid', 'unreadable'].includes(reason) ? 'Account start unreadable' : 'No account start';
    const link = reason === 'loading' ? '' : ` · ${settingsLink(reason === 'refresh_failed' ? 'open Settings' : 'set in Settings')}`;
    return { wide: `${words}${link}`, narrow: `${words}${link}`, detail: '' };
  }
  const since = M.sinceStart(n, start);
  const tone = since ? since.change > 0n ? ' gain' : since.change < 0n ? ' loss' : '' : '';
  const amount = since ? moneyNoWrap(since.change, 'EUR', true) : '—', pct = since ? nw(M.pctText(since.pct)) : '';
  const basis = `${startMoney(start)} on ${esc(startDate(start.date))}`;
  return { wide: `Since start (${basis}): <b class="acct-fig${tone}">${amount}</b>${pct ? ` · <b class="acct-fig${tone}">${pct}</b>` : ''}`,
    narrow: `Since start <b class="acct-fig${tone}">${amount}</b>${pct ? ` <b class="acct-fig${tone}">(${pct})</b>` : ''}`,
    detail: `Start: <b>${basis}</b> · ${settingsLink('change in Settings')}` };
}
// Desk's Cash (JOED-49), as the broker reports it: two decimals, the broker's
// exact lexeme in the title and accessible name, and Desk's dash rules. A
// missing Cash names its reason once ("no data received yet" when none came),
// a not-exact one "not exact" (JOED-148), and Cash an outage kept
// is withheld (JOED-91). A reason the account value shares is said once, in
// the change line; the name always carries it.
export function cashPart(cash, shared = null) {
  const value = cash?.state === 'broken' && cash.retained ? null : cash?.value ?? null;
  const n = value ? units(value) : null;
  const reason = cash?.reason ?? (n === null ? 'feed_not_received' : null);
  const why = cash?.recorded ?? (reason ? cellReason(reason) : ''), own = cash?.recorded ?? (reason && reason !== shared ? why : '');
  let shown, name;
  if (n !== null) {
    shown = `<b>${moneyNoWrap(n, value.currency)}</b>${own ? ` · ${esc(own)}` : ''}`;
    name = `${cashAmount(value).title}${cash?.reason ? ` · ${why}` : ''}`;
  } else if (NOT_EXACT_REASONS.has(cash?.reason)) {
    shown = `<b class="muted">—</b> · ${NOT_EXACT}${own && own !== NOT_EXACT ? ` · ${esc(own)}` : ''}`;
    name = `Cash: ${dashWords(cash.reason)}`;
  } else {
    shown = `<b class="muted">—</b>${own ? ` · ${esc(own)}` : ''}`;
    name = `Cash ${cash?.recorded ?? dashWords(reason)}`;
  }
  return `<span class="acct-cash" data-cash="acct.cash" data-state="${esc(cash?.state ?? 'not reported')}" role="group" title="${esc(name)}" aria-label="${esc(name)}">Cash ${shown}</span>`;
}
// Each kept holding in the currency the feed carries it in, never converted.
// Plain text: nothing about a kept holding can be acted on.
export function keptWorth(kept, shared) {
  const rows = kept?.value;
  const own = kept?.reason && kept.reason !== shared ? ` · ${esc(cellReason(kept.reason))}` : '';
  if (!Array.isArray(rows) || rows.some(r => !r?.symbol || typeof r.symbol !== 'string') || (outageValue(kept) && !kept.recorded)) return { html: `<b>—</b>${own}`, rows: null };
  const list = [...rows].sort((a, b) => a.symbol.localeCompare(b.symbol)).map(r => {
    const n = units(r.marketValue);
    return `<b class="nowrap">${esc(r.symbol)} ${n === null ? '—' : esc(money(n, r.marketValue.currency))}</b>`;
  });
  return { html: list.join(' · ') + (kept.recorded ? ` · ${esc(kept.recorded)}` : ''), rows: rows.length };
}
export function subParts(ctx, start = accountStart(), settings = boardSettingsState()) {
  const cell = accountCell(ctx), shared = cell?.reason ?? null;
  const since = sinceParts(cell, start, settings), cash = cashPart(ctx.states.paperCash, shared), kept = keptWorth(ctx.states.kept, shared);
  const sep = '<span class="acct-sep" aria-hidden="true"></span>';
  const keptWide = kept.rows === 0 ? 'No kept holdings in this snapshot' : `Kept holdings ${kept.html}`;
  const keptDetail = kept.rows === 0 ? '<p>No kept holdings in this snapshot.</p>'
    : `<p>Desk results exclude kept holdings. Each holding is shown in its own currency.</p> <p>${kept.html}</p>`;
  return {
    wide: `<span class="acct-item">${since.wide}</span>${sep}<span class="acct-item">${cash}</span>${sep}<span class="acct-item">${keptWide}</span>`,
    narrow: `<span class="acct-item">${since.narrow}</span> · <span class="acct-item">${cash}</span>`,
    details: `<div class="acct-details"><p>Base currency · EUR</p> ${keptDetail}${since.detail ? `<p>${since.detail}</p>` : ''}</div>`,
  };
}

// ---------- The account history ----------
// Read by a worker (account-worker.js) that parses and checks it off the
// main thread and hands over compact columns; without module workers, or
// when the worker fails or does not answer, the same read and checks run
// here (the worker's life is below, at `reader`). A failed read
// keeps the last good series and says why. The worker is started on the
// first read, under this release's own path, as feed.js starts History's.
const timing = (reason, ms) => {
  const list = globalThis.__joedesk?.timings;
  if (!Array.isArray(list) || !Number.isFinite(ms)) return;
  list.push({ reason, ms, at: performance.now() });
  if (list.length > 200) list.shift();
};
const read = readJSON;
// Takes an endpoint body read on the page; on a refused one the last good series stays.
export function useAccountHistory(body, at = performance.now()) {
  try {
    store.value = M.acceptAccountHistory(body);
    store.reason = null; store.feedReason = store.value.short.reason; store.loadedAt = at; store.key = null; store.version++;
    return true;
  } catch { store.reason = 'contract_invalid'; return false; }
}
// The worker validates the wire document. Check the transferred columns
// before replacing either of the last good stores.
function completeSeries(s, source) {
  return s?.source === source && s.t instanceof Float64Array && s.v instanceof Float64Array &&
    s.why instanceof Uint8Array && Array.isArray(s.u) && Array.isArray(s.reasons) &&
    s.v.length === s.t.length && s.u.length === s.t.length && s.why.length === s.t.length &&
    (source === 'short' ? s.day === null : Array.isArray(s.day) && s.day.length === s.t.length);
}
// A worker's or the page's reply; returns whether the history is current.
function useReply(reply) {
  if (!boardSession.accept('/joe/account-history.json', reply)) return false;
  if (reply?.kind === 'account' && reply.value) {
    if (!completeSeries(reply.value.short, 'short') || !completeSeries(reply.value.daily, 'daily')) {
      store.reason = 'contract_invalid';
      return false;
    }
    Object.assign(store, { value: reply.value, key: reply.key ?? null, version: store.version + 1 });
  } else if (reply?.kind !== 'unchanged' || !store.value || reply.key !== store.key) {
    store.reason = reply?.reason ?? 'refresh_failed';
    return false;
  }
  // A valid document can still report a store failure. A header-only
  // clock warning (or its recovery) must also reach an unchanged chart.
  store.reason = null;
  store.feedReason = reply.reason ?? store.value.short.reason;
  store.loadedAt = performance.now();
  return !['clock_regressed', 'history_write_failed'].includes(store.feedReason);
}
// The read worker's life. It starts on the first read. One that times out or
// fails is terminated, never posted to again, and that read goes to the page
// at once. The next read tries one new worker; after a second failure (or
// without module workers) the page reads for the rest of the session.
const reader = { worker: null, failures: 0, waiting: null, reading: null };
const WORKER_TRIES = 2;
// Each worker fails once, however many errors it reports.
function dropWorker(w) {
  if (reader.worker !== w) return;
  reader.worker = null;
  reader.failures++;
  try { w.terminate(); } catch { /* already gone */ }
}
function startWorker() {
  if (reader.worker || reader.failures >= WORKER_TRIES) return reader.worker;
  const version = globalThis.JoeVersion?.APP_VERSION;
  if (!version || typeof Worker !== 'function') { reader.failures = WORKER_TRIES; return null; }
  try {
    const w = new Worker(new URL(`./v/${encodeURIComponent(version)}/account-worker.js`, import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => { if (reader.worker !== w) return; const done = reader.waiting; reader.waiting = null; done?.(data); };
    // A failure during a read ends that read (refresh drops the worker);
    // one between reads drops it now.
    w.onerror = () => { if (reader.worker !== w) return; const done = reader.waiting; reader.waiting = null; if (done) done(null); else dropWorker(w); };
    reader.worker = w;
  } catch { reader.failures = WORKER_TRIES; reader.worker = null; }
  return reader.worker;
}
async function readOnPage() {
  const started = performance.now(), res = await read('./account-history.json');
  if (res.status !== 200) return { evidence: res.evidence, kind: 'account', status: res.status, reason: readFailure(res), value: null };
  try {
    const value = M.acceptAccountHistory(res.payload);
    timing('account-accept', performance.now() - started);
    return { evidence: res.evidence, kind: 'account', status: 200, reason: res.headers?.get('X-Joe-Feed-Reason') ?? null, value };
  } catch { return { evidence: res.evidence, kind: 'account', status: 200, reason: 'contract_invalid', value: null }; }
}
// One read at a time: a read asked for while one runs is that read, so no
// reply can go to the wrong caller (and leave a healthy worker timed out).
function refresh() {
  if (!reader.reading) {
    const now = readHistory().finally(() => { if (reader.reading === now) reader.reading = null; });
    reader.reading = now;
  }
  return reader.reading;
}
async function readHistory() {
  store.busy = true;
  const w = startWorker();
  let reply = null;
  if (w) {
    let guard;
    // The worker's own read gives up after TIMEOUT_MS; this guard catches a
    // worker that never answers at all. A refused post fails it at once.
    reply = await Promise.race([
      new Promise(resolve => {
        reader.waiting = resolve;
        try { w.postMessage({ read: 'account', have: store.value ? store.key : null }); } catch { resolve(null); }
      }),
      new Promise(resolve => { guard = setTimeout(() => resolve(null), TIMEOUT_MS + 5000); }),
    ]);
    clearTimeout(guard); reader.waiting = null;
    if (reply) timing('account-worker', reply.ms);
    else dropWorker(w);
  }
  // No worker, or it timed out or failed: this same read runs on the page.
  const ok = useReply(reply ?? await readOnPage());
  store.busy = false;
  store.next = performance.now() + (ok ? READ_MS : RETRY_MS);
  if (last.ctx && !boardSession.signedOut()) renderAccount(last.ctx);
  return ok;
}
export const forgetAccountHistory = () => Object.assign(store, { value: null, reason: 'loading', feedReason: null, loadedAt: null, key: null, version: store.version + 1, busy: false, next: 0 });
// Read now (a retry, the budget run, a test), whatever the schedule says.
export const refreshAccountHistory = () => refresh();
export const accountHistoryIdle = () => reader.reading ?? Promise.resolve();
export function pollAccountHistory() {
  if (!boardSession.signedOut() && !store.busy && performance.now() >= store.next && typeof fetch === 'function') return refresh();
}
// Forget the worker and its failures (tests): the next read starts a new one.
export const forgetAccountWorker = () => {
  try { reader.worker?.terminate?.(); } catch { /* already gone */ }
  Object.assign(reader, { worker: null, failures: 0, waiting: null, reading: null });
};
// Keep both sources: even when the chart draws snapshots, daily changes
// use the broker's last observation of each Vienna day in the same window.
const merged = { short: {}, daily: {} };
const liveKey = live => (live ? `${live.t}|${live.observedAt}|${live.amount}` : '');
function seriesFor(source, live) {
  const cached = merged[source], key = `${store.version}|${liveKey(live)}`;
  if (cached.key !== key) {
    cached.key = key;
    cached.series = M.withLive(store.value?.[source] ?? M.emptySeries(source), live);
  }
  return cached.series;
}
// One plain line under the chart about the history shown, or ''. A failed
// read leads, then the store's own state, then a range longer than the record.
function noteText(series, source, now) {
  if (store.reason && store.reason !== 'loading') {
    const why = store.reason === 'contract_invalid' ? 'the history could not be checked' : cellReason(store.reason);
    return store.value ? `Update failed · showing what loaded ${age((performance.now() - store.loadedAt) / 1000)} ago` : `History unavailable · ${why}`;
  }
  if (store.feedReason === 'clock_regressed') return `History · ${cellReason(store.feedReason)}`;
  // The endpoint's diagnostic belongs to 1D and 5D. Keep longer ranges
  // usable and give any independent daily-store problem its own priority.
  const own = M.storeNote(series);
  if (own) return own;
  if (store.feedReason === 'history_write_failed') return `1D / 5D · ${cellReason(store.feedReason)}`;
  if (['contract_invalid', 'store_version_unsupported'].includes(store.feedReason) && !store.value.short.loss)
    return `1D / 5D · ${M.storeNote({ reason: store.feedReason })}`;
  if (store.value && !AS.full) return source === 'daily' ? 'This range uses the last value of each Vienna day.' : '1D and 5D use snapshots throughout the day.';
  return M.recordingText(M.coverage(series, AS.range, now), source, now);
}
function emptyText(series) {
  if (store.reason === 'loading' && !store.value) return 'Loading the account history';
  if (!store.value) return 'Account history unavailable';
  return series.t.length ? 'No value recorded yet' : 'Nothing recorded yet';
}

// ---------- The chart ----------
// The chart's and the strip's sizes come from a ResizeObserver, so a Desk
// update never asks the browser for layout. Without one (or before its first
// report) an element's own size is read, as a draw does anyway. A size the
// chart was not drawn at draws it again.
const sizes = new WeakMap();
let watched = null;
function watchSizes() {
  watched?.disconnect();
  watched = typeof ResizeObserver === 'function' ? new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) sizes.set(target, { w: Math.round(contentRect.width), h: Math.round(contentRect.height),
      ...(target.id === 'acctTrack' ? { off: target.offsetLeft || 0, room: $('#acctStrip')?.clientWidth || 0 } : {}) });
    if (last.ctx && drawKey(last.ctx) !== last.key) requestDraw();
  }) : null;
  for (const el of [$('#acctChart'), $('#acctTrack')]) if (el) watched?.observe(el);
}
const sizeOf = el => sizes.get(el) ?? { w: el.clientWidth, h: el.clientHeight };
// Every drawing of the chart and of the strip, counted (tests).
const counts = { chart: 0, strip: 0 };
export const accountDraws = () => ({ ...counts });
const chartDraw = (el, o) => { counts.chart++; return drawChart(el, o); };
// key: what the chart was drawn for (drawKey); moved: the live value it
// shows; drawn: what moveLive needs to move a new one in place; fine: the
// window ends at "now" itself (zoomed in, a minute is more than a pixel).
const last = { ctx: null, key: null, scale: null, series: null, live: null, frame: 0, moved: null, drawn: null, fine: false };
const motion = { from: null, start: 0 };
// The automatic fits' margin: a share of the values' range on each side.
const AXIS_MARGIN = 0.08;
const eurK = (v, step) => (step >= 1000 ? `${v < 0 ? MINUS : ''}€${NB}${digits(Math.abs(v) / 1000, step >= 10000 ? 0 : 1)}k` : eurAxis(v, step));
const padFor = () => (phone() ? { l: 50, r: 8, t: 12, b: 22 } : { l: 58, r: 14, t: 14, b: 24 });
// All can outlive the monthly tick generator's 400-month horizon. Step
// directly between Vienna New Years on such long windows.
function accountTimeLabels(x0, x1, width, gap) {
  const years = (x1 - x0) / (365 * 864e5);
  if (years < 33) return M.timeLabels(x0, x1, width, gap);
  const start = Number(localDay(new Date(x0).toISOString()).slice(0, 4));
  const stride = Math.max(1, Math.ceil(years * gap / width));
  const newYear = year => Date.parse(zonedInstant(`${String(year).padStart(4, '0')}-01-01`, '00:00:00', VIENNA));
  const labels = [];
  for (let year = newYear(start) < x0 ? start + 1 : start; year <= 9999; year += stride) {
    const x = newYear(year);
    if ((x1 - x) / (x1 - x0) * width < 40) break;
    labels.push({ x, text: String(year), anchor: 'start', date: true });
  }
  return { labels, lines: labels.map(({ x }) => ({ x })) };
}
function glide() { if (AS.shown && !reducedMotion()) { motion.from = AS.shown.slice(); motion.start = performance.now(); } }
function frameWindow(target) {
  if (!motion.from) return target;
  const k = (performance.now() - motion.start) / 200;
  if (k >= 1) { motion.from = null; return target; }
  requestDraw();
  return lerpWindow(motion.from, target, easeOut(k));
}
function requestDraw() {
  if (boardSession.signedOut() || last.frame || typeof requestAnimationFrame !== 'function') return;
  last.frame = requestAnimationFrame(() => { last.frame = 0; draw(); });
}
// Keep the full daily record's years when zoomed into just one of them.
// The loaded window also covers any gap from the last close to now.
const windowDate = at => `${dayDM(at)} ${localDay(at).slice(0, 4)}`;
function spansYears(times) {
  const year = ms => localDay(new Date(ms).toISOString()).slice(0, 4);
  return times?.length > 1 && year(times[0]) !== year(times.at(-1));
}
const readingDay = (source, times) => source === 'daily' && spansYears(times) ? dayFull : dayDDM;
const whenText = (ms, day) => { const at = new Date(Math.round(ms)).toISOString(); return `${day(at)}, ${viennaTimeHM(at)}`; };
// One wording for the visible tooltip and the polite keyboard announcement.
export function pointDetails(p, x, series, full) {
  if (!p) return { html: '', text: '' };
  const day = readingDay(series.source, full ?? series.t);
  if (p.gap) {
    const lines = [`${whenText(x, day)} Vienna time`, `No value recorded here${p.why ? ` · ${cellReason(p.why)}` : ''}`];
    return { text: lines.join('\n'), html: `<b>${esc(lines[0])}</b><br>${esc(lines[1])}` };
  }
  const at = new Date(p.x).toISOString(), value = money(p.u);
  if (series.source === 'daily') {
    const today = p.i === series.t.length - 1 && series.live === p.x;
    const lines = [`${day(at)} · ${today ? 'so far today' : 'last value of the day'}`, `${value} at ${viennaTimeHM(at)} Vienna time`];
    return { text: lines.join('\n'), html: `<b>${esc(lines[0])}</b><br>${esc(value)} <span class="t2">at ${esc(viennaTimeHM(at))} Vienna time</span>` };
  }
  const lines = [`${day(at)}, ${viennaTimeHM(at)} Vienna time`, value];
  return { text: lines.join('\n'), html: `<b>${esc(lines[0])}</b><br>${esc(value)}` };
}
// Use the same dates for daily window readings and the change they cover.
function dailySpan(a, b, toNow, chip = false) {
  const years = spansYears(AS.full), day = years ? windowDate : dayDM;
  const start = day(new Date(a).toISOString());
  if (toNow) return chip ? `since ${start}` : `${start} – now`;
  // Fit both four-digit years beside the change on phones. The title
  // keeps the full spacing, as do the keyboard and overview readings.
  const span = `${start} – ${day(new Date(b).toISOString())}`;
  return chip && years && phone() ? span.replace(/\s/g, '') : span;
}
// What a change covers, in a few words for its chip: since when, when it
// runs to now, else from one end to the other. The title gives it whole.
// Snapshots name their time: on the same day the time alone, within six
// days the weekday and time ("since Tue 19:47"), else the date and time.
const spanChip = ([a, b], source, toNow) => {
  if (source === 'daily') return dailySpan(a, b, toNow, true);
  const at = ms => new Date(ms).toISOString();
  const moment = (ms, sameDay) => (sameDay ? viennaTimeHM(at(ms)) : b - ms < 6 * 864e5 ? `${dayDDM(at(ms)).split(' ')[0]} ${viennaTimeHM(at(ms))}` : `${dayDM(at(ms))}, ${viennaTimeHM(at(ms))}`);
  const sameDay = dayDM(at(a)) === dayDM(at(b));
  return toNow ? `since ${moment(a, sameDay)}` : `${moment(a, sameDay)} – ${sameDay ? viennaTimeHM(at(b)) : moment(b, false)}`;
};
const spanLabel = ([a, b], source, toNow) => {
  if (source === 'daily') return dailySpan(a, b, toNow);
  const at = ms => new Date(ms).toISOString();
  const sameDay = dayDM(at(a)) === dayDM(at(b));
  return `${dayDM(at(a))}, ${viennaTimeHM(at(a))} – ${toNow ? 'now' : sameDay ? viennaTimeHM(at(b)) : `${dayDM(at(b))}, ${viennaTimeHM(at(b))}`}`;
};

// What the chart and the strip are drawn for. Anything else (a new live
// value inside the minute) moves in place (moveLive); zoomed in, the live
// value is part of it.
function drawKey(ctx, live = ctx ? M.liveObservation(ctx.states.paperAccount, ctx.feeds.data?.value) : null) {
  const size = el => (el ? sizeOf(el) : { w: 0, h: 0 }), chart = size($('#acctChart')), track = size($('#acctTrack'));
  const now = ctx?.now ? Date.parse(ctx.now) : null;
  return JSON.stringify([store.version, store.reason, Boolean(live), AS.range, AS.view, AS.follow, chart.w, chart.h, track.w, track.h, yAxis.get(),
    now === null ? null : Math.floor(now / MIN), phone(), last.fine ? liveKey(live) : '']);
}
function chartLabel(source, range, choice = { mode: 'auto' }) {
  const axisWords = choice.mode === 'max' ? '; vertical axis fixed to everything loaded'
    : choice.mode === 'custom' ? `; custom vertical axis from ${money(choice.min, 'EUR')} to ${money(choice.max, 'EUR')}` : '';
  return range ? `The whole paper account, kept holdings included, ${M.RANGE_WORD[range]}, in euros${axisWords}`
    : `The whole paper account, kept holdings included, zoomed: ${spanLabel(AS.shown, source, false)} Vienna time, in euros${axisWords}`;
}
function draw() {
  if (boardSession.signedOut()) return;
  const el = $('#acctChart'), size = el ? sizeOf(el) : null;
  if (!el) return;
  const ctx = last.ctx, inspect = { description: 'acctInspectHelp', live: $('#acctLive'), points: [] }, pad = padFor();
  // What this drawing is for (again below, once the window's kind is known).
  last.drawn = null; last.key = drawKey(ctx);
  const empty = text => {
    resetInput();
    AS.full = null; AS.shown = null;
    last.scale = chartDraw(el, { size, series: [], xDomain: [0, 1], empty: true, emptyText: text, inspect, pad, label: `The whole paper account over time: ${text.toLowerCase()}` });
    stripOff(); syncWindowParts();
  };
  if (!Number.isFinite(Date.parse(ctx?.now))) { empty('Waiting for the board server’s clock'); return; }
  const source = M.sourceOf(AS.range), live = M.liveObservation(ctx.states.paperAccount, ctx.feeds.data?.value);
  const series = seriesFor(source, live), now = Date.parse(ctx.now);
  last.series = series; last.live = live; last.moved = liveKey(live);
  // "Now" to the minute, or a later value: the now marker, and the end of a
  // gap since the last value. The window ends there too where a minute is
  // more than a pixel (zoomed in); otherwise at the end of the minute, at
  // most a pixel on, so a new live value inside the minute moves in place.
  const settled = Math.max(Math.floor(now / MIN) * MIN, series.t.at(-1) ?? -Infinity);
  const pw = Math.max(1, size.w - pad.l - pad.r);
  let full = M.keptRange(series, Math.max(settled, Math.floor(now / MIN) * MIN + MIN)), target = full && M.accountWindow(full, AS);
  last.fine = Boolean(target) && pw * MIN > target[1] - target[0];
  if (last.fine) { full = M.keptRange(series, settled); target = M.accountWindow(full, AS); }
  last.key = drawKey(ctx);
  if (!full) { empty(emptyText(series)); return; }
  AS.full = full;
  const [x0, x1] = frameWindow(target);
  AS.shown = [x0, x1];
  // Follow stops even a pixel from the edge. A clamped window can already
  // be there, and an empty stretch of a valid window can have no scale.
  $('#acctLatest')?.toggleAttribute('hidden', !size.w || !size.h || AS.follow || endsAtNewest(full, AS.shown));
  // The change line stays visible with the chart collapsed. It must use
  // the latest store and window even when there is no SVG to draw.
  if (!size.w || !size.h) { last.scale = null; syncWindowParts(); return; }
  const buckets = Math.max(200, size.w);
  const { pts, bands, thinned } = M.chartPoints(series, [x0, x1], settled, buckets);
  const ext = M.extents(series, [x0, x1]);
  const first = pts.find(p => p.v !== null && p.x >= x0);
  const base = first?.v ?? ext.visible?.[0] ?? 0;
  const ticks = phone() ? 3 : 4;
  const time = accountTimeLabels(x0, x1, pw, phone() ? 50 : 56);
  const following = AS.follow && atLiveEdge(full, [x0, x1]);
  const range = M.windowRange(full, [x0, x1], source, AS.range);
  // The tip and the reading follow the live value as it moves (last.series).
  const hitTest = x => { const p = M.pointNear(last.series ?? series, x, settled); return [!p ? null : p.stands ? { ...p, gap: false } : { x, v: p.v, gap: true, why: p.why, estimated: true }]; };
  // Auto: the values in the window, with the money charts' honest minimum span
  // (base); Max: every value loaded; Custom: the viewer's own bounds.
  const choice = yAxis.get();
  last.scale = chartDraw(el, {
    size,
    // Max keeps one base too (the lowest value loaded), so no window rescales it.
    axis: choice, maxValues: ext.loaded ?? null, ease: 180, easeKey: source, again: requestDraw,
    series: [{ pts, color: 'var(--accent)', w: 1.9, live: following && Boolean(series.live), area: false }],
    xDomain: [x0, x1], base: choice.mode === 'max' && ext.loaded ? ext.loaded[0] : base, yValues: ext.visible ?? [], margin: AXIS_MARGIN, yFmt: eurK, ticks, pad, bands,
    vlines: time.lines, xLabels: time.labels, now: following ? settled : null,
    emptyText: 'No value recorded in this window', label: chartLabel(source, range, choice),
    isPanning: () => Boolean(input.drag?.moved || (input.touch && input.touch.phase !== 'scrub')), isPinned: () => input.pinned,
    inspect: { ...inspect, points: M.observedTimes(series, [x0, x1]) },
    hitTest, tipFmt: (near, x) => pointDetails(near[0], x, last.series ?? series, full),
  });
  const svg = el.querySelector(':scope > svg'), points = pts.filter(p => p.v !== null).length;
  if (svg) Object.assign(svg.dataset, { x0: String(Math.round(x0)), x1: String(Math.round(x1)), source, range: range ?? '', points: String(points) });
  if (!last.fine) {
    const notes = ext.visible && { above: ext.visible[1] > last.scale?.ax.hi, below: ext.visible[0] < last.scale?.ax.lo };
    last.drawn = drawnLive(el, series, { source, x0, x1, buckets, thinned, following, choice, base, baseIsLive: Boolean(series.live) && first?.x === series.t.at(-1), ticks, points, notes });
  }
  el.classList.toggle('pannable', canPan());
  drawStrip(series, full, [x0, x1], settled);
  syncWindowParts();
  // A redraw clears the chart's live region while focus is on Controls.
  // Wait for the vertical axis to settle, then announce the time span once.
  if (input.announceLatest && !last.frame) {
    input.announceLatest = false;
    inspect.live.textContent = `Showing the latest chart window, ${spanLabel(AS.shown, source, false)} Vienna time`;
  }
}

// ---------- The overview strip (not on a phone) ----------
const setAttrs = (node, attrs) => { for (const [k, v] of Object.entries(attrs)) if (node.getAttribute(k) !== String(v)) node.setAttribute(k, String(v)); };
function stripOff() {
  const strip = $('#acctStrip');
  if (!strip) return;
  strip.setAttribute('data-off', '');
  for (const n of [$('#acctWin'), ...$$('#acctStrip [data-edge]')]) if (n) setAttrs(n, { tabindex: '-1', 'aria-hidden': 'true' });
  const plot = $('#acctMiniPlot');
  if (plot?.innerHTML) plot.innerHTML = '';
  Object.assign(strips, { key: null, series: null, live: null });
}
// The strip as drawn: what for (key), from which series, and what moving a
// new live value in place needs (stripSvg).
const strips = { key: null, series: null, live: null };
function stripSvg(series, full, width, height, settled) {
  const buckets = Math.max(50, Math.round(width));
  const { pts, bands, thinned } = M.chartPoints(series, full, settled, buckets);
  const values = pts.filter(p => p.v !== null).map(p => p.v);
  if (!values.length) return { html: '', live: null };
  const ax = axis(...finiteExtent(values), 2, values[0]);
  const X = x => toStrip(full, width, x).toFixed(1), Y = v => (4 + (ax.hi - v) / (ax.hi - ax.lo) * (height - 8)).toFixed(1);
  let g = bands.length ? '<defs><pattern id="ht-acctmini" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" stroke="var(--line-2)" stroke-width="1.2"/></pattern></defs>' : '';
  for (const [a, b] of bands) g += `<rect x="${X(a)}" y="0" width="${Math.max(1, toStrip(full, width, b) - toStrip(full, width, a)).toFixed(1)}" height="${height}" fill="url(#ht-acctmini)"/>`;
  // The line; the points a new live value changes are its last (M.liveTail),
  // while no gap runs from it to now.
  const n = series.t.length - 1, tail = n >= 0 && !M.gapToNow(series, n, settled) ? M.liveTail(series, full, buckets, thinned) : null;
  const cut = tail ? pts.length - tail.pts.length : -1;
  let path = '', pen = false, before = null;
  pts.forEach((p, i) => {
    if (i === cut) before = { d: path, pen };
    if (p.v === null) { pen = false; return; }
    path += `${pen ? 'L' : 'M'}${X(p.x)} ${Y(p.v)}`; pen = true;
  });
  if (path) g += `<path d="${path}" fill="none" stroke="var(--accent)" stroke-width="1.2" stroke-linejoin="round" stroke-opacity=".85"/>`;
  const html = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true" focusable="false">${g}</svg>`;
  if (!before || !tail.pts.every((q, i) => pts[cut + i].x === q.x && pts[cut + i].v === q.v)) return { html, live: null };
  const rest = values.slice(0, values.length - tail.pts.length);
  const [lo, hi] = finiteExtent(rest) ?? [Infinity, -Infinity];
  return { html, live: { full, buckets, thinned, ax, X, Y, before, from: tail.from, length: series.t.length,
    lo, hi, first: rest[0] ?? null } };
}
// Moves a new live value on the drawn strip; false when the strip must be
// drawn again (its scale would change, or the line before it).
function moveStripLive(series, settled) {
  const s = strips.live, path = $('#acctMiniPlot')?.querySelector('path');
  if (!s || !path || series.t.length !== s.length || M.gapToNow(series, s.length - 1, settled)) return false;
  const tail = M.liveTail(series, s.full, s.buckets, s.thinned);
  if (!tail || tail.from !== s.from) return false;
  const vs = tail.pts.map(p => p.v), ax = axis(Math.min(s.lo, ...vs), Math.max(s.hi, ...vs), 2, s.first ?? vs[0]);
  if (ax.lo !== s.ax.lo || ax.hi !== s.ax.hi) return false;
  path.setAttribute('d', tail.pts.reduce((d, p, i) => `${d}${i || s.before.pen ? 'L' : 'M'}${s.X(p.x)} ${s.Y(p.v)}`, s.before.d));
  strips.series = series;
  return true;
}
// The strip for this series, drawn again only when it must.
function stripFor(series, full, width, height, settled) {
  const plot = $('#acctMiniPlot');
  const key = `${width}|${height}|${store.version}|${series.source}|${Boolean(series.live)}|${Math.round(full[0])}|${Math.round(full[1])}`;
  if (strips.key === key && (strips.series === series || moveStripLive(series, settled))) return;
  counts.strip++;
  const drawn = stripSvg(series, full, width, height, settled);
  plot.innerHTML = drawn.html;
  Object.assign(strips, { key, series, live: drawn.live });
}
function drawStrip(series, full, [a, b], settled) {
  const strip = $('#acctStrip'), track = $('#acctTrack'), plot = $('#acctMiniPlot');
  if (!strip || !track || !plot) return;
  const { w: width, h: height, off = track.offsetLeft || 0, room = strip.clientWidth || 0 } = sizeOf(track);
  if (!width || !height || full[1] <= full[0]) { stripOff(); return; }
  // The observer measures the handle room with the track. Before its first
  // report, read once here, before replacing the strip's SVG.
  strip.removeAttribute('data-off');
  setAttrs(strip, { 'data-k0': Math.round(full[0]), 'data-k1': Math.round(full[1]) });
  // Drawn again for a new history, range, size or end (each minute, or each
  // value zoomed in); a new live value inside the minute moves in place.
  stripFor(series, full, width, height, settled);
  const t = overviewTargets({ width, left: toStrip(full, width, a), right: toStrip(full, width, b), hit: coarse() ? 44 : 16, lo: -off, hi: Math.max(width, room - off) });
  const win = $('#acctWin'), from = $('#acctStrip [data-edge="from"]'), to = $('#acctStrip [data-edge="to"]');
  win.style.left = `${t.win.x}px`; win.style.width = `${t.win.w}px`;
  win.style.setProperty?.('--hl', `${t.win.hit.x - t.win.x}px`);
  win.style.setProperty?.('--hr', `${t.win.x + t.win.w - t.win.hit.x - t.win.hit.w}px`);
  for (const [node, box] of [[from, t.from], [to, t.to]]) {
    node.style.left = `${box.x}px`; node.style.width = `${box.w}px`;
    node.firstElementChild.style.left = `${box.gx - box.x}px`;
  }
  const min = ms => Math.round(ms / MIN), live = AS.follow && atLiveEdge(full, [a, b]), source = series.source;
  const span = M.spanWords(full[1] - full[0]), day = readingDay(source, full);
  setAttrs(win, { tabindex: '0', 'aria-hidden': 'false', 'aria-valuemin': min(full[0]), 'aria-valuemax': min(full[1] - (b - a)), 'aria-valuenow': min(a),
    'aria-valuetext': `${spanLabel([a, b], source, live)} Vienna time, of ${span} loaded${live ? ', following the newest' : ''}` });
  setAttrs(from, { tabindex: '0', 'aria-hidden': 'false', 'aria-valuemin': min(full[0]), 'aria-valuemax': min(b), 'aria-valuenow': min(a), 'aria-valuetext': `From ${whenText(a, day)} Vienna time` });
  // Following, the window may end with the minute: its end is "now" to the minute.
  setAttrs(to, { tabindex: '0', 'aria-hidden': 'false', 'aria-valuemin': min(a), 'aria-valuemax': min(full[1]), 'aria-valuenow': min(b), 'aria-valuetext': `To ${whenText(live ? Math.min(b, settled) : b, day)} Vienna time${live ? ', the newest' : ''}` });
}

// ---------- Parts that follow the window ----------
// Keep cents and any extra recorded precision. Even a sub-cent fall must
// remain distinguishable from a window with no drawdown.
const windowMoney = (n, signed = false) => money(n, 'EUR', signed, Math.max(2, unitsDecimal(n).split('.')[1]?.length ?? 0));
const windowPct = ({ change, pct }) => change !== 0n && pct === 0n ? `<0,01${NB}%` : M.pctText(pct);
function windowFigure(amount, tone) {
  // A 32-digit balance minus a fractional amount can take 55 characters.
  // Keep the sign and every digit together in the 312 px phone summary.
  const fit = amount.length > 48 ? ' style="letter-spacing:-.04em"' : '';
  return `<b class="acct-fig${tone}"${fit}>${esc(amount)}</b>`;
}
function maxDrawdownHtml(point) {
  if (!point) return '<span class="muted" title="Needs a positive high and a later value in this window">—</span>';
  const tone = point.change < 0n ? ' loss' : '';
  return `${windowFigure(windowPct(point), tone)} · ${windowFigure(windowMoney(point.change), tone)}`;
}
function drawdownDetails(series, stats) {
  const definition = '<p>Max drawdown is the largest percentage fall from a positive high to a later value in the visible window. The euro amount shows the same fall. Biggest drop ranks falls by euros.</p>';
  if (!stats?.summary.drawdown) return '<p>Both drops need two exact values in this window.</p>' + definition;
  const interval = ({ peak, trough }) => {
    if (series.day) return `${startDate(series.day[peak])} to ${startDate(series.day[trough])}`;
    const from = new Date(series.t[peak]).toISOString(), to = new Date(series.t[trough]).toISOString();
    const endDay = localDay(from) === localDay(to) ? '' : `${windowDate(to)}, `;
    // Two snapshots can share a minute. Keep the repeated-hour suffix
    // after any seconds or milliseconds needed to tell them apart.
    const time = at => {
      const hm = viennaTimeHM(at);
      if (from.slice(0, 16) !== to.slice(0, 16)) return hm;
      const fraction = from.slice(0, 19) === to.slice(0, 19) ? at.slice(19, -1) : '';
      return timeHMS(at) + fraction + hm.slice(5);
    };
    return `${windowDate(from)}, ${time(from)} to ${endDay}${time(to)}`;
  };
  const { maxDrawdown, biggestDrop } = stats.intervals;
  const heading = maxDrawdown || biggestDrop ? `<p>Peak to trough (Vienna ${series.day ? 'dates' : 'time'})</p>` : '';
  const relative = maxDrawdown ? interval(maxDrawdown) : stats.maxDrawdown ? 'No fall' : 'Needs a positive high and a later value';
  return `${heading}<p><b>Max drawdown</b> ${esc(relative)}</p>
    <p><b>Biggest drop</b> ${esc(biggestDrop ? interval(biggestDrop) : 'No fall')}</p>${definition}`;
}
function cadenceHtml({ up, days, streak }) {
  const run = streak.count < 2 ? '' : ` · ${streak.count} ${streak.direction} in a row`;
  return `<span id="acctCadence" class="ink2" style="flex-basis:100%">Up ${up} of ${days} days${run}</span>`;
}
function averagesHtml({ upAvg, downAvg }) {
  const figure = (amount, tone) => windowFigure(amount === 0n ? `<€${NB}0,01` : windowMoney(amount, true), ` ${tone} nowrap`);
  const items = [];
  if (upAvg !== null) items.push(`Average up day ${figure(upAvg, 'gain')}`);
  if (downAvg !== null) items.push(`Average down day ${figure(downAvg, 'loss')}`);
  return items.length ? `<span id="acctAverages" class="ink2" style="flex-basis:100%;letter-spacing:-.03em;text-wrap:balance">${items.join(' · ')}</span>` : '';
}
function dailyHtml({ changes, averages, cadence }, short) {
  const { best, worst, up, down, flat } = changes;
  const counts = `${up} up · ${down} down${flat ? ` · ${flat} flat` : ''}`;
  const item = (label, point) => {
    const tone = point.change > 0n ? ' gain' : point.change < 0n ? ' loss' : '';
    const date = windowDate(new Date(point.t).toISOString());
    return `<p style="flex:auto;overflow-wrap:anywhere">
      <span class="ink2">${label}</span> <span class="muted">· ${esc(date)}</span><br>
      ${windowFigure(windowMoney(point.change, true), tone)} <span class="muted">${esc(windowPct(point))}</span></p>`;
  };
  const days = best.t === worst.t ? item('Best and worst day', best) : item('Best day', best) + item('Worst day', worst);
  const details = cadence ? averagesHtml(averages) + (short ? '' : cadenceHtml(cadence)) : '';
  return `<div id="acctDaily" style="flex:2 1 320px;min-width:0">
    <div class="account-line"><b id="acctDailyTitle" title="Changes in euros between the last values of consecutive Vienna days in this window">Daily changes</b><span class="muted">· ${counts}</span></div>
    <div class="account-line" role="group" aria-labelledby="acctDailyTitle">${days}${details}</div></div>`;
}
function windowHtml(series, shown, daily, narrow, stats = M.windowFigures(series, shown)) {
  const { summary: { count, high, low, drawdown }, fromHigh } = stats;
  const short = series.source === 'short';
  const observations = `${count} ${short ? 'snapshot' : 'daily value'}${count === 1 ? '' : 's'}`;
  const item = (label, amount, detail, tone = '') => `<span class="ink2">${label}</span><br>${windowFigure(amount, tone)}${detail ? `<br><span class="muted">${esc(detail)}</span>` : ''}`;
  const extreme = (label, point) => {
    if (!point) return item(label, '—', '');
    const at = new Date(point.t).toISOString();
    const when = short ? `${dayDM(at)}, ${viennaTimeHM(at)}` : windowDate(at);
    return item(label, windowMoney(point.u), when);
  };
  const fall = (label, point, flat) => !point ? item(label, '—', '')
    : point.change === 0n ? item(label, flat, `0${NB}%`)
    : item(label, windowMoney(point.change), windowPct(point), ' loss');
  const drop = '<span title="Largest fall in euros from a preceding high in this window">Biggest drop</span>';
  const distance = '<span title="The last value in this window compared with its high">From high</span>';
  // Both drop figures need a pair. Say so once and keep their third
  // line reserved when panning through an empty stretch.
  const clock = short ? ' · Vienna time' : '';
  const title = count < 2
    ? `<b id="acctWindowTitle" class="vh">Visible window</b><b>${observations}</b><span class="muted">${clock} · Drops need 2 values</span>`
    : `<b id="acctWindowTitle">Visible window</b> <span class="muted">· ${observations}${clock}</span>`;
  const style = 'flex:auto;min-height:3lh;overflow-wrap:anywhere';
  const extremes = [extreme('High', high), extreme('Low', low), fall(drop, drawdown, 'None')];
  const figures = `<span class="account-line" role="group" aria-labelledby="acctWindowTitle">
    ${extremes.map(html => `<span class="acct-item" style="${style}">${html}</span>`).join('')}
    <span id="acctFromHigh" style="${style}">${fall(distance, fromHigh, 'At high')}</span></span>`;
  const summary = count < 2 ? null : M.dailySummary(daily, shown);
  const changes = summary ? dailyHtml(summary, short) : '';
  // On phones the existing facts make one large tap target. Keep the
  // chart and its controls together until the viewer asks for more.
  if (changes && narrow) return `<details id="acctDays">
    <summary id="acctDaysToggle" style="cursor:pointer;text-align:right;color:var(--accent-ink);padding-top:2px">
      <span style="float:left;color:var(--ink)">${title}</span><b>${short ? 'Days' : 'Daily changes'}</b>
      <span style="display:block;clear:both;padding-top:2px;text-align:left;color:var(--ink)">${figures}</span>
    </summary>${changes}</details>`;
  const facts = `<div class="account-line">${title}</div>${figures}`;
  return changes ? `<div class="account-line" style="padding:0;column-gap:24px">
    <div style="flex:3 1 320px;min-width:0">${facts}</div>${changes}</div>` : facts;
}

// Reserve the phone's heading and three lines of figures while loading.
// A nonempty window also keeps the wider layout's daily comparison space.
const emptyWindow = '<div style="height:calc(4lh + 8px)" aria-hidden="true"></div>';

// The change line (or the value's state), the pressed range and the line
// under the chart, kept in step with the window drawn.
function syncWindowParts() {
  if (boardSession.signedOut()) return;
  const ctx = last.ctx;
  if (!ctx) return;
  const cell = accountCell(ctx), state = stateLine(cell), source = M.sourceOf(AS.range);
  const series = last.series ?? seriesFor(source, null), clock = Date.parse(ctx.now), now = Number.isFinite(clock) ? clock : null;
  const stats = AS.shown && M.windowFigures(series, AS.shown, { intervals: true });
  // Keep the row's height even before there is a chart window to describe.
  $('#acctMaxDrawdown > span')?.toggleAttribute('hidden', !stats);
  patch($('#acctDrawdownValue'), maxDrawdownHtml(stats?.maxDrawdown));
  setTermDetails($('#acctMaxDrawdown .term'), drawdownDetails(series, stats));
  // Keep the phone disclosure open across range changes and live updates.
  const open = $('#acctDays')?.open, daily = source === 'daily' ? series : seriesFor('daily', last.live);
  if (patch($('#acctWindow'), stats ? windowHtml(series, AS.shown, daily, phone(), stats) : emptyWindow) && open) {
    const days = $('#acctDays');
    if (days) days.open = true;
  }
  const range = AS.full && AS.shown ? M.windowRange(AS.full, AS.shown, source, AS.range) : AS.view ? null : AS.range;
  for (const b of $$('#acctRanges [data-acct-range]')) setAttrs(b, { 'aria-pressed': b.dataset.acctRange === range });
  const box = $('#acctChange');
  if (state) {
    patch(box, `<span class="st ${state.tone} acct-state" title="${esc(state.text)}">${icon(state.icon)}<span data-clamp="1">${state.html}</span></span>`);
    // Ages tick in place; the full words follow them in the title.
    const text = box.querySelector('[data-clamp]')?.textContent ?? state.text, node = box.querySelector('.acct-state');
    if (node && node.getAttribute('title') !== text) node.setAttribute('title', text);
  } else {
    const change = AS.shown ? M.rangeChange(series, AS.shown) : null;
    // It ends now when it ends on the value shown above (recorded or not yet).
    const live = last.live, liveAt = live ? (source === 'daily' ? Date.parse(live.observedAt) : live.t) : null;
    const toNow = Boolean(change && liveAt !== null && change.to >= liveAt);
    // The range's name only when the change covers all of it: from its start
    // (recorded that far back) to now. Otherwise the span it does cover.
    const whole = Boolean(range && change?.fromStart && toNow && now !== null && M.coverage(series, range, now).complete);
    const covered = change ? [change.from, change.to] : AS.shown;
    const chip = whole ? range : covered ? spanChip(covered, source, toNow) : AS.range;
    const title = whole ? M.RANGE_TITLE[range] : covered ? `Change from ${spanLabel(covered, source, toNow).replace(' – ', ' to ')}` : M.RANGE_TITLE[AS.range];
    patch(box, changeHtml(change, chip, title));
    if (input.announceChange && !motion.from) {
      input.announceChange = false;
      const region = $('#acctLive');
      if (region) region.textContent = change ? `${title}: ${money(change.change, 'EUR', true)}, ${M.pctText(change.pct)}` : `${title}: no change recorded yet`;
    }
  }
  const note = $('#acctNote'), text = now === null ? '' : noteText(series, source, now);
  const hint = !text && !chartHintSeen();
  patch(note, text ? esc(text) : hint ? chartHintHtml() : '');
  note?.setAttribute('data-kind', text ? 'note' : hint ? 'hint' : 'none');
}

// ---------- Rendering ----------
export function renderAccount(ctx) {
  if (boardSession.signedOut()) return;
  last.ctx = ctx;
  const root = $('#acctHero');
  if (!root) return;
  if (!boardSession.signedOut() && !store.busy && performance.now() >= store.next && typeof fetch === 'function') refresh();
  // The value and its panel state (fresh, stale, broken or not reported).
  const value = $('#acctValue'), cell = accountCell(ctx), state = cell?.state ?? 'not reported';
  patch(value, valueHtml(cell));
  if (value.dataset.state !== state) value.dataset.state = state;
  const parts = subParts(ctx);
  patch($('#acctSub'), parts.wide);
  patch($('#acctSubN'), parts.narrow);
  setTermDetails($('#acctDetailsBtn'), parts.details);
  root.dataset.history = store.reason ?? store.feedReason ?? store.value?.[M.sourceOf(AS.range)].reason ?? 'ok';
  // The chart and the strip are drawn again only for what drawKey names; a
  // new live value inside the minute moves in place (moveLive).
  const live = M.liveObservation(ctx.states.paperAccount, ctx.feeds.data?.value);
  if (drawKey(ctx, live) !== last.key || motion.from) { draw(); return; }
  if (liveKey(live) !== last.moved && !moveLive()) { draw(); return; }
  syncWindowParts();
}

// ---------- The live value, in place ----------
// A new live value inside the minute changes only the line's last points
// (M.liveTail), its end dot and halo, and "now" where it stands on the live
// value. moveLive moves them on the drawn chart where a new drawing would
// put them, while a new drawing would draw nothing else differently: the
// same window, the same vertical axis (Auto and Max follow the values; a
// custom axis keeps its notes), no gap to now, no tip open. Anything else is
// drawn again. drawnLive keeps what that needs, or null when the drawing has
// no live value, its axis is still gliding or its line draws in.
const vertex = (scale, p) => `${scale.X(p.x).toFixed(1)} ${scale.Y(p.v).toFixed(1)}`;
function drawnLive(el, series, o) {
  const svg = el.querySelector(':scope > svg'), scale = last.scale, n = series.t.length - 1;
  if (!svg || !scale || !series.live || n < 1 || scale.ax.lo !== scale.target.lo || scale.ax.hi !== scale.target.hi) return null;
  const drawing = { ...o, el, svg, scale, length: series.t.length, tail: null };
  // The window ends before the value before the live one: neither is drawn.
  if (series.t[n - 1] > o.x1) return drawing;
  const tail = M.liveTail(series, [o.x0, o.x1], o.buckets, o.thinned);
  const path = [...svg.querySelectorAll('path')].filter(p => p.getAttribute('stroke') === 'var(--accent)').at(-1);
  if (!tail || !path || path.getAttribute('data-draw') !== null) return null;
  const drawn = (path.getAttribute('d') ?? '').slice(1).split(' L'), at = drawn.length - tail.pts.length;
  if (at < 0 || tail.pts.some((p, i) => vertex(scale, p) !== drawn[at + i])) return null;
  const circles = [...svg.querySelectorAll('circle')];
  return { ...drawing, tail, path, before: drawn.slice(0, at),
    ring: circles.find(c => c.getAttribute('r') === '4' && c.getAttribute('class') === null) ?? null,
    halo: circles.find(c => c.getAttribute('class') === 'dot-live') ?? null,
    now: svg.querySelector('[data-now]'), nowText: [...svg.querySelectorAll('text')].find(t => t.textContent === 'now') ?? null };
}
// Moves a new live value on the drawn chart and strip; false when the chart
// must be drawn again.
function moveLive() {
  const d = last.drawn, ctx = last.ctx;
  if (!d || !ctx?.now || d.el.querySelector(':scope > svg') !== d.svg || d.el.querySelector('.ctip.on')) return false;
  const live = M.liveObservation(ctx.states.paperAccount, ctx.feeds.data?.value);
  const series = seriesFor(d.source, live), n = series.t.length - 1, now = Date.parse(ctx.now);
  if (!series.live || series.t.length !== d.length) return false;
  const settled = Math.max(Math.floor(now / MIN) * MIN, series.t[n]);
  // The vertical axis a new drawing would settle on (drawChart's Auto and
  // Max fits), or a custom axis's notes on values beyond it.
  const ext = M.extents(series, [d.x0, d.x1]), { ax, target } = d.scale;
  if (!ext.visible) return false;
  if (d.choice.mode === 'custom') {
    if (!d.notes || (ext.visible[1] > ax.hi) !== d.notes.above || (ext.visible[0] < ax.lo) !== d.notes.below) return false;
  } else {
    const next = chartAxis({ axis: d.choice, maxValues: ext.loaded, margin: AXIS_MARGIN, ticks: d.ticks,
      base: d.choice.mode === 'max' && ext.loaded ? ext.loaded[0] : d.baseIsLive ? series.v[n] : d.base }, ext.visible, d.scale.ph);
    if (next.lo !== target.lo || next.hi !== target.hi || next.step !== target.step) return false;
  }
  if (d.tail) {
    const tail = M.gapToNow(series, n, settled) ? null : M.liveTail(series, [d.x0, d.x1], d.buckets, d.thinned);
    if (!tail || tail.from !== d.tail.from) return false;
    // The end dot and its halo where a drawing draws them (drawChart's fits).
    const { X, Y } = d.scale, x = series.t[n], cy = Y(series.v[n]);
    const { ring, halo, beyond } = chartDots(d.scale).end(x, series.v[n], d.following);
    const nowAt = d.following && settled >= d.x0 && settled <= d.x1;
    if (ring !== Boolean(d.ring) || halo !== Boolean(d.halo) || beyond || nowAt !== Boolean(d.now)) return false;
    d.scale.moveLastPoint?.(last.series.t[n], x);
    d.path.setAttribute('d', `M${[...d.before, ...tail.pts.map(p => vertex(d.scale, p))].join(' L')}`);
    for (const dot of [d.ring, d.halo]) if (dot) { dot.setAttribute('cx', X(x).toFixed(1)); dot.setAttribute('cy', cy.toFixed(1)); }
    if (d.now) {
      for (const k of ['x1', 'x2']) d.now.setAttribute(k, X(settled).toFixed(1));
      d.nowText?.setAttribute('x', (X(settled) - 5).toFixed(1));
    }
    d.points += tail.pts.length - d.tail.pts.length;
    d.svg.dataset.points = String(d.points);
    d.tail = tail;
  }
  last.series = series; last.live = live; last.moved = liveKey(live);
  if (strips.key) { const { w, h } = sizeOf($('#acctTrack')); stripFor(series, AS.full, w, h, settled); }
  return true;
}

// ---------- Input ----------
// History's model: a drag or a sideways wheel pans, ⌘ or Ctrl with the wheel
// and a pinch zoom at the pointer, a plain vertical wheel scrolls the page,
// double-click shows everything loaded; keys on the chart and the strip.
const input = { drag: null, touch: null, pinned: false, lastTap: null, announceChange: false, announceLatest: false };
const canPan = () => Boolean(AS.full && AS.shown && AS.shown[1] - AS.shown[0] < (AS.full[1] - AS.full[0]) * 0.999);
const current = () => (motion.from || !AS.full || !AS.shown ? AS.shown : M.accountWindow(AS.full, AS));
function seen() { if (dismissChartHint()) syncWindowParts(); }
function setView(next) {
  if (!AS.full) return;
  AS.view = next; AS.follow = endsAtNewest(AS.full, next);
  input.announceLatest = false;
  last.scale?.setWindowAnnouncement(null);
  seen(); requestDraw();
}
// No window narrows below the source's floor (minutes of snapshots, days of
// closes): zooms clamp their factor to it, and every resize of an edge, by
// pointer or key, goes through resizeTo.
const floorSpan = () => Math.min(M.MIN_SPAN[M.sourceOf(AS.range)], AS.full[1] - AS.full[0]);
function zoomBy(base, factor, at) {
  return zoomWindow(AS.full, base, Math.max(factor, floorSpan() / Math.max(1, base[1] - base[0])), at);
}
const resizeTo = (base, edge, to) => M.resizeWithin(AS.full, base, edge, to, floorSpan());
function announceWindow() {
  if (!AS.full) return;
  const next = M.accountWindow(AS.full, AS);
  last.scale?.setWindowAnnouncement(`Showing ${spanLabel(next, M.sourceOf(AS.range), AS.follow)} Vienna time`);
}
export function chooseRange(range) {
  if (!M.RANGES.includes(range)) return;
  resetInput();
  last.key = null;
  if (M.sourceOf(range) === M.sourceOf(AS.range)) glide();
  else {
    // Until the next draw, the old window belongs to a different store.
    AS.full = AS.shown = null;
    last.scale = last.drawn = null;
  }
  Object.assign(AS, { range, view: null, follow: true });
  input.announceChange = true;
  requestDraw();
}
function fitAll() { if (!AS.full) return; glide(); AS.view = AS.full.slice(); AS.follow = true; seen(); requestDraw(); }
const unpin = () => { if (input.pinned) { input.pinned = false; last.scale?.release(); } };

function resetInput() {
  clearTimeout(input.touch?.timer);
  motion.from = null;
  input.announceChange = input.announceLatest = false;
  $('#acctLatest')?.toggleAttribute('hidden', true);
  last.scale?.setWindowAnnouncement(null);
  input.touch = input.drag = input.lastTap = null; input.pinned = false;
  input.cancelPointers?.();
}
export function cancelInteractions() {
  if (last.frame) cancelAnimationFrame(last.frame);
  last.frame = 0;
  resetInput();
}

function bindChart(chart, track) {
  const plotWidth = () => last.scale?.pw ?? Math.max(1, chart.clientWidth - padFor().l - padFor().r);
  const perPx = () => (AS.shown ? (AS.shown[1] - AS.shown[0]) / plotWidth() : 0);
  const chartTime = (clientX, [a, b] = current()) => {
    const r = chart.getBoundingClientRect();
    return a + Math.min(1, Math.max(0, (clientX - r.left - (last.scale?.pad.l ?? padFor().l)) / plotWidth())) * (b - a);
  };
  const stripTime = clientX => fromStrip(AS.full, track.clientWidth, clientX - track.getBoundingClientRect().left);
  const stop = () => { motion.from = null; };
  const latch = createWheelLatch();
  const wheel = (e, time) => {
    if (!AS.full || !AS.shown) return;
    const intent = latch(e, e.timeStamp);
    if (intent === 'page') return;
    e.preventDefault();
    const base = current(), dx = wheelPixels(e.deltaX, e.deltaMode), dy = wheelPixels(e.deltaY, e.deltaMode);
    stop();
    if (intent === 'zoom') setView(zoomBy(base, wheelZoomFactor(dy), time(e.clientX, base)));
    else setView(panWindow(AS.full, base, (e.shiftKey && Math.abs(dy) > Math.abs(dx) ? dy : dx) * (base[1] - base[0]) / plotWidth()));
  };
  chart.addEventListener('wheel', e => wheel(e, chartTime), { passive: false });
  track.addEventListener('wheel', e => { if (track.clientWidth) wheel(e, stripTime); }, { passive: false });
  // Safari reports a trackpad pinch as gesture events, not as a Ctrl wheel.
  const touches = new Map();
  let gesture = null;
  input.cancelPointers = () => { touches.clear(); gesture = null; chart.classList.remove('panning'); track.classList.remove('dragging'); };
  chart.addEventListener('gesturestart', e => { if (!AS.shown || touches.size) return; const start = current(); e.preventDefault(); stop(); gesture = { start, at: chartTime(e.clientX, start) }; });
  chart.addEventListener('gesturechange', e => { if (!gesture) return; e.preventDefault(); setView(zoomBy(gesture.start, 1 / Math.max(0.05, e.scale), gesture.at)); });
  chart.addEventListener('gestureend', () => { gesture = null; });
  // Mouse and pen drag after 3 px; touch pans only after a clear sideways
  // swipe (a vertical one scrolls the page), pinches with two fingers, a tap
  // or a long press inspects and a double tap shows everything.
  chart.addEventListener('pointerdown', e => {
    if (!AS.shown) return;
    const start = current();
    stop();
    if (e.pointerType !== 'touch') {
      if (e.button === 0 && canPan()) input.drag = { id: e.pointerId, x: e.clientX, start, perPx: perPx(), moved: false };
      return;
    }
    // Hold each finger until it lifts, even beyond the chart: redrawing the
    // SVG under it ends the browser's own hold and would leave it in touches.
    chart.setPointerCapture?.(e.pointerId);
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    clearTimeout(input.touch?.timer);
    if (touches.size === 1) {
      const t = { phase: 'pending', id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, down: e.timeStamp, start, perPx: perPx() };
      t.timer = setTimeout(() => { if (!boardSession.signedOut() && input.touch === t && t.phase === 'pending') { t.phase = 'scrub'; input.pinned = true; last.scale?.inspectAt(t.lastX); } }, 350);
      input.touch = t;
    } else if (touches.size === 2) {
      const [p, q] = [...touches.values()], mid = (p.x + q.x) / 2;
      unpin();
      input.touch = { phase: 'pinch', start, spread: Math.max(24, Math.abs(p.x - q.x)), mid, at: chartTime(mid, start), perPx: perPx() };
    }
  });
  chart.addEventListener('pointermove', e => {
    const d = input.drag;
    if (d && !d.strip && d.id === e.pointerId) {
      const dx = e.clientX - d.x;
      if (!d.moved && Math.abs(dx) < 3) return;
      if (!d.moved) { d.moved = true; chart.setPointerCapture?.(e.pointerId); chart.classList.add('panning'); last.scale?.release(); }
      setView(panWindow(AS.full, d.start, -dx * d.perPx));
      return;
    }
    if (!touches.has(e.pointerId) || !input.touch) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const t = input.touch;
    if (t.phase === 'pinch') {
      if (touches.size !== 2) return;
      const [p, q] = [...touches.values()], spread = Math.max(24, Math.abs(p.x - q.x)), mid = (p.x + q.x) / 2;
      const zoomed = zoomBy(t.start, t.spread / spread, t.at);
      setView(panWindow(AS.full, zoomed, -(mid - t.mid) * t.perPx * (zoomed[1] - zoomed[0]) / (t.start[1] - t.start[0])));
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
    if (t.phase === 'pan') setView(panWindow(AS.full, t.start, -dx * t.perPx));
  });
  const release = e => {
    if (input.drag && !input.drag.strip && input.drag.id === e.pointerId) { input.drag = null; chart.classList.remove('panning'); return; }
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
    input.pinned = Boolean(last.scale?.inspectAt(e.clientX));
  };
  chart.addEventListener('pointerup', release);
  chart.addEventListener('pointercancel', release);
  chart.addEventListener('dblclick', () => fitAll());
  document.addEventListener('pointerdown', e => { if (!chart.contains(e.target)) unpin(); }, true);
  // Keys on the focused chart: the arrows alone inspect (drawChart).
  chart.addEventListener('keydown', e => {
    if (e.target !== chart || e.altKey || e.ctrlKey || e.metaKey || !AS.shown) return;
    if (!['Tab', 'Shift'].includes(e.key)) seen();
    const shown = current(), [a, b] = shown, w = b - a, anchor = AS.follow ? b : (a + b) / 2;
    const next = e.shiftKey && e.key === 'ArrowLeft' ? panWindow(AS.full, shown, -w * 0.1)
      : e.shiftKey && e.key === 'ArrowRight' ? panWindow(AS.full, shown, w * 0.1)
        : e.shiftKey && e.key === 'Home' ? placeWindow(AS.full, w, AS.full[0], 0)
          : e.shiftKey && e.key === 'End' ? followWindow(AS.full, shown)
            : e.key === '+' || e.key === '=' ? zoomBy(shown, 1 / 1.5, anchor)
              : e.key === '-' || e.key === '_' ? zoomBy(shown, 1.5, anchor) : null;
    if (e.key === '0') { e.preventDefault(); fitAll(); announceWindow(); return; }
    if (!next) return;
    e.preventDefault(); stop();
    setView(next); announceWindow();
  });
  // The strip: drag the window to pan, drag an edge to resize, click beside
  // the window to centre it there; its window and edges are sliders.
  track.addEventListener('pointerdown', e => {
    if (!AS.full || !AS.shown || !track.clientWidth || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const edge = e.target.closest('[data-edge]')?.dataset.edge ?? null, start = current();
    stop();
    input.drag = { strip: true, kind: edge ? 'edge' : e.target.closest('#acctWin') ? 'window' : 'strip', edge, id: e.pointerId, x: e.clientX, start, moved: false };
    track.setPointerCapture?.(e.pointerId);
  });
  track.addEventListener('pointermove', e => {
    const d = input.drag;
    if (!d?.strip || d.id !== e.pointerId || !track.clientWidth) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 3) return;
    if (!d.moved) { d.moved = true; track.classList.add('dragging'); }
    const per = (AS.full[1] - AS.full[0]) / track.clientWidth;
    setView(d.kind === 'edge' ? resizeTo(d.start, d.edge, d.start[d.edge === 'from' ? 0 : 1] + dx * per) : panWindow(AS.full, d.start, dx * per));
  });
  const drop = e => {
    const d = input.drag;
    if (!d?.strip || d.id !== e.pointerId) return;
    input.drag = null; track.classList.remove('dragging');
    if (d.moved || d.kind !== 'strip' || e.type !== 'pointerup' || !track.clientWidth) return;
    glide();
    setView(placeWindow(AS.full, d.start[1] - d.start[0], stripTime(e.clientX), 0.5));
  };
  track.addEventListener('pointerup', drop);
  track.addEventListener('pointercancel', drop);
  track.addEventListener('keydown', e => {
    const target = e.target.closest('#acctWin, [data-edge]');
    if (!target || !AS.full || !AS.shown || e.altKey || e.ctrlKey || e.metaKey) return;
    const full = AS.full, shown = current(), [a, b] = shown, w = b - a, edge = target.dataset.edge;
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    let next = null;
    if (edge) {
      const at = edge === 'from' ? a : b;
      const to = step ? at + step * w * (e.shiftKey ? 0.5 : 0.1) : { PageUp: at + w, PageDown: at - w, Home: full[0], End: full[1] }[e.key];
      if (to !== undefined) next = resizeTo(shown, edge, to);
    } else if (step && e.shiftKey) next = zoomBy(shown, step < 0 ? 1 / 1.5 : 1.5, AS.follow ? b : (a + b) / 2);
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

// ---------- Controls: how to move, zoom and read the chart ----------
// A disclosure under the chart: the pointer's or the finger's list, whichever
// this device has. The vertical axis control joins it with JOED-154.
export function controlsHtml() {
  return `<dl class="acct-keys hint-fine">
    <dt>Drag, or scroll sideways</dt><dd>move in time</dd>
    <dt><kbd class="mod-key">${chartZoomKey()}</kbd> + scroll, or pinch</dt><dd>zoom at the pointer</dd>
    <dt>Scroll up or down</dt><dd>moves the page, never the chart</dd>
    <dt>Double-click</dt><dd>show everything loaded</dd>
    <dt><kbd>Left</kbd> <kbd>Right</kbd></dt><dd>read value by value</dd>
    <dt><kbd>Shift</kbd> + <kbd>Left</kbd> <kbd>Right</kbd></dt><dd>move</dd>
    <dt><kbd>+</kbd> <kbd>−</kbd> · <kbd>0</kbd></dt><dd>zoom · show everything</dd>
    <dt>Overview strip</dt><dd>drag the window or an edge, or click to jump there</dd>
  </dl><dl class="acct-keys hint-touch">
    <dt>Swipe sideways</dt><dd>move in time</dd><dt>Pinch</dt><dd>zoom</dd>
    <dt>Double-tap</dt><dd>show everything loaded</dd><dt>Tap or hold</dt><dd>read a value</dd>
  </dl><div class="ctl-axis">
    <p class="ctl-h" id="acctAxisName">Vertical axis</p>
    <div class="seg" role="group" aria-labelledby="acctAxisName" aria-describedby="acctAxisNote" id="acctAxis">
      <button type="button" data-axis="auto" aria-pressed="true">Auto</button><button type="button" data-axis="max" aria-pressed="false">Max</button><button type="button" data-axis="custom" aria-pressed="false">Custom</button>
    </div>
    <p class="ctl-note" id="acctAxisNote">${AXIS_NOTE.auto}</p>
    <form class="ctl-custom" id="acctAxisForm" novalidate hidden>
      <label for="acctAxisMin">Bottom</label><input class="inp" id="acctAxisMin" inputmode="decimal" autocomplete="off" aria-invalid="false" aria-describedby="acctAxisUnit">
      <label for="acctAxisMax">Top</label><input class="inp" id="acctAxisMax" inputmode="decimal" autocomplete="off" aria-invalid="false" aria-describedby="acctAxisUnit">
      <button type="submit" class="btn">Apply</button>
      <p class="ctl-note" id="acctAxisUnit">In euros, for example 980000 or 985000,50.</p>
      <p class="ctl-err" id="acctAxisError" aria-live="polite"></p>
    </form>
  </div>`;
}
// The vertical axis in Controls, as on History: Auto, Max and Custom apply at
// once; Custom starts from the axis on screen, and its bottom and top apply
// with Enter or Apply. A bound that cannot be read is refused with its reason.
const AXIS_NOTE = {
  auto: 'Fits the values in view as you move or zoom.',
  max: 'One scale for all loaded values.',
  custom: 'Set the lowest and highest values in euros.',
};
const typedBound = n => `${n < 0 ? MINUS : ''}${String(Math.abs(n)).replace('.', ',')}`;
const axisShown = { key: null };
function markBound(field, invalid) {
  if (!field) return;
  field.setAttribute('aria-invalid', String(invalid));
  field.setAttribute('aria-describedby', invalid ? 'acctAxisUnit acctAxisError' : 'acctAxisUnit');
}
const axisError = text => { const error = $('#acctAxisError'); if (error && error.textContent !== text) error.textContent = text; };
// The control follows the saved choice; the fields only when the choice
// changes, never while the viewer is typing in them.
function syncAxisControls(force = false) {
  if (!$('#acctAxis')) return;
  const choice = yAxis.get();
  for (const b of $$('#acctAxis [data-axis]')) setAttrs(b, { 'aria-pressed': b.dataset.axis === choice.mode });
  const note = $('#acctAxisNote');
  if (note && note.textContent !== AXIS_NOTE[choice.mode]) note.textContent = AXIS_NOTE[choice.mode];
  const form = $('#acctAxisForm');
  if (form) form.hidden = choice.mode !== 'custom';
  const key = `${choice.mode}|${choice.min}|${choice.max}`;
  if (!force && axisShown.key === key) return;
  axisShown.key = key;
  for (const [id, value] of [['#acctAxisMin', choice.min], ['#acctAxisMax', choice.max]]) {
    const field = $(id);
    markBound(field, false);
    if (field && document.activeElement !== field) field.value = choice.mode === 'custom' ? typedBound(value) : '';
  }
  axisError('');
}
function axisChanged() { syncAxisControls(true); last.key = null; requestDraw(); }
export function chooseAxis(mode) {
  if (mode !== 'custom') { yAxis.setAxisMode({ mode }); axisChanged(); return; }
  if (yAxis.get().mode !== 'custom') {
    // Custom starts from the axis on screen, in whole euros.
    const shown = last.scale?.target, lo = Math.floor(shown?.lo ?? 0), hi = Math.ceil(shown?.hi ?? 1);
    const result = yAxis.setAxisMode({ mode: 'custom', min: lo, max: hi > lo ? hi : lo + 1 });
    if (!result.ok) { syncAxisControls(true); axisError(result.error); return; }
  }
  axisChanged();
  $('#acctAxisMin')?.focus();
}
export function applyCustomAxis() {
  const min = $('#acctAxisMin'), max = $('#acctAxisMax');
  if (!min || !max) return false;
  const result = yAxis.setAxisMode({ mode: 'custom', min: min.value, max: max.value });
  if (!result.ok) {
    markBound(min, result.field === 'min');
    markBound(max, result.field === 'max');
    axisError(result.error);
    (result.field === 'min' ? min : max).focus();
    return false;
  }
  // Both fields read again as the bounds now drawn.
  for (const field of [min, max]) markBound(field, false);
  min.value = typedBound(result.choice.min); max.value = typedBound(result.choice.max);
  axisChanged();
  return true;
}
function openControls(open) {
  if (boardSession.signedOut()) return;
  const pop = $('#acctPop'), button = $('#acctCtl');
  if (!pop || !button) return;
  if (open && !pop.innerHTML) pop.innerHTML = controlsHtml();
  if (open) syncAxisControls(true);
  pop.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
}
function bindControls() {
  const button = $('#acctCtl'), pop = $('#acctPop'), foot = $('#acctHero .acct-foot');
  if (!button || !pop || !foot) return;
  const latest = $('#acctLatest');
  latest.addEventListener('click', () => {
    if (boardSession.signedOut() || latest.hidden || $('#wholeDetail')?.hidden || !AS.full || !AS.shown || AS.follow) return;
    const next = followWindow(AS.full, current());
    if (!pop.hidden) openControls(false);
    // Keep focus in the same row without starting a new point inspection.
    if (document.activeElement === latest) button.focus({ preventScroll: true });
    resetInput();
    setView(next);
    input.announceLatest = true;
  });
  button.addEventListener('click', () => openControls(pop.hidden));
  // The vertical axis inside: its three choices and Custom's form (filled on first open).
  pop.addEventListener('click', e => { const b = e.target?.closest?.('[data-axis]'); if (b) chooseAxis(b.dataset.axis); });
  pop.addEventListener('submit', e => { e.preventDefault(); applyCustomAxis(); });
  // Escape, a press outside or focus leaving closes it; Escape keeps focus on Controls.
  foot.addEventListener('keydown', e => { if (e.key === 'Escape' && !pop.hidden) { e.preventDefault(); openControls(false); button.focus({ preventScroll: true }); } });
  document.addEventListener('pointerdown', e => { if (!pop.hidden && !foot.contains(e.target)) openControls(false); }, true);
  foot.addEventListener('focusout', e => { if (!pop.hidden && e.relatedTarget && !foot.contains(e.relatedTarget)) openControls(false); });
}

// ---------- Skeleton ----------
// Built once: the parts that change are patched, the controls keep their
// listeners. Account details opens from the scope line at every width.
export function accountSkeleton() {
  const ranges = M.RANGES.map(r => `<button type="button" data-acct-range="${r}" aria-pressed="${r === AS.range}" title="${esc(M.RANGE_TITLE[r])}"><span class="mono">${r}</span></button>`).join('');
  // Use the range and chart top margins for one reserved line on phones.
  // The phone footer has 4 px above it and 14 px below. Use that space
  // for a third notice line and a 44 px target, keeping both pills aligned.
  return `<div class="acct-eyebrow">${icon('keep')}<h2 class="acct-title" id="acctTitle">Whole paper account</h2><span class="acct-chip mono">EUR</span>${scopeInfo('paperacct', { id: 'acctDetailsBtn', label: 'Account details' })}</div>
    <div class="acct-value" id="acctValue"></div>
    <div class="acct-change" id="acctChange"></div>
    <p id="acctMaxDrawdown" class="ink2" style="font-size:12px;line-height:18px;min-height:1lh;overflow-wrap:anywhere">
      <span hidden>${term('paperacct', 'Max drawdown')} <span id="acctDrawdownValue">${maxDrawdownHtml(null)}</span></span></p>
    <p class="acct-sub acct-wide" id="acctSub"></p>
    <p class="acct-sub acct-narrow" id="acctSubN" style="text-wrap:balance"></p>
    <div class="seg acct-ranges" role="group" aria-label="Chart range" id="acctRanges" style="margin-top:0">${ranges}</div>
    <div class="chart acct-chart" id="acctChart" style="margin-top:0"><div class="ctip" id="acctTip" aria-hidden="true"></div></div>
    <p class="vh" id="acctInspectHelp">Use Left and Right to read the recorded values, Home and End for the ends, and Page Up and Page Down for larger steps. Shift with Left and Right moves the shown time, plus and minus zoom, and 0 shows everything loaded. Escape leaves the chart’s reading; Tab moves on.</p>
    <div class="vh" id="acctLive" aria-live="polite" aria-atomic="true"></div>
    <div class="acct-strip" id="acctStrip" data-off role="group" aria-label="Everything loaded, with the shown window">
      <div class="mini-track" id="acctTrack"><div class="mini-plot" id="acctMiniPlot"></div>
        <div class="mini-win" id="acctWin" role="slider" tabindex="-1" aria-hidden="true" aria-label="Shown window" aria-describedby="acctMiniHelp" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0"></div>
        <div class="mini-h" data-edge="from" role="slider" tabindex="-1" aria-hidden="true" aria-label="Start of the shown window" aria-describedby="acctMiniHelp" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0"><span class="grip"></span></div>
        <div class="mini-h" data-edge="to" role="slider" tabindex="-1" aria-hidden="true" aria-label="End of the shown window" aria-describedby="acctMiniHelp" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0"><span class="grip"></span></div>
      </div>
    </div>
    <p class="vh" id="acctMiniHelp">Left and Right move the shown window by a tenth, Page Up and Page Down by its width, Home and End to the oldest and newest values; Shift with Left and Right makes it narrower or wider. On an edge, Left and Right move that edge.</p>
    <div class="acct-keys" id="acctWindow">${emptyWindow}</div>
    <div class="acct-foot">
      <p class="acct-note" id="acctNote" style="text-wrap:balance;height:auto;min-height:30px;align-self:safe center;margin-block:-4px"></p>
      <button type="button" id="acctLatest" hidden aria-controls="acctChart" aria-label="Latest — move the account chart window to the end at this zoom" title="Move to the latest time at this zoom"
        style="flex:none;height:44px;margin:6px -6px 0;padding:0 0 6px;border:0;background:transparent;outline-offset:-2px">
        <span class="acct-ctl" style="pointer-events:none;color:var(--accent-ink);padding-inline:6px;gap:2px">Latest${icon('arrow')}</span></button>
      <button type="button" class="acct-ctl" id="acctCtl" aria-expanded="false" aria-controls="acctPop">${icon('sliders')}Controls</button>
      <div class="acct-pop" id="acctPop" role="group" aria-label="Chart controls" hidden></div></div>`;
}
export function initAccount() {
  const root = $('#acctHero');
  if (!root) return;
  root.innerHTML = accountSkeleton();
  watchSizes();
  // The board's own read-only hooks: read the account history now, and
  // whether a worker reads it (the browser budget checks both).
  const hooks = globalThis.__joedesk;
  if (hooks && typeof hooks === 'object') Object.assign(hooks, { refreshAccount: () => refresh(), accountWorker: () => Boolean(reader.worker) });
  $('#acctRanges').addEventListener('click', e => {
    const b = e.target.closest('[data-acct-range]');
    if (b) chooseRange(b.dataset.acctRange);
  });
  bindChart($('#acctChart'), $('#acctTrack'));
  bindControls();
}
