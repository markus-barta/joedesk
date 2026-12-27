// Test-only: a deterministic closed-trade record (results v2) for the design
// scenario, never shipped and never under public/. Equity closes follow the
// P3 scenario's history (the last observation of each Vienna date) and walk
// back to € 5.000 per desk at the tracking start; trades sit in the regular
// New York session, with exact FX arithmetic: gross = quantity × price move ×
// close rate, net = gross − fees.
import { deserialize, serialize } from 'node:v8';
import { ACTOR, scenario, startBoard, NOW, valid } from './board.mjs';
import { launch, openPage } from './cdp.mjs';
import { closeBoardRun, withDocumentScript } from './board-run.mjs';
import { clickAndPaint } from './gate.mjs';
import { configure, functionalWaits, load, navigate, runBoth, settle, waitFor, waitForBoard } from './shots.mjs';
import { SCHEMAS, validateContract } from '../../contracts/index.mjs';
import { marketSession, viennaDay } from '../../time.mjs';
import { decimalUnits, unitsDecimal } from '../../contracts/decimal.mjs';

const DESKS = ['j', 'joe', 'joel'];
const SYMBOLS = [['BAC', 'Bank of America', 46], ['INTC', 'Intel', 24], ['F', 'Ford', 11.5], ['SOFI', 'SoFi Technologies', 14.5], ['T', 'AT&T', 27],
  ['PFE', 'Pfizer', 25], ['KO', 'Coca-Cola', 70], ['CSCO', 'Cisco', 58], ['VZ', 'Verizon', 41], ['AAL', 'American Airlines', 12.4],
  ['SNAP', 'Snap', 8.6], ['WBD', 'Warner Bros. Discovery', 11.9], ['NIO', 'NIO', 6.2], ['AMD', 'Advanced Micro Devices', 162], ['UBER', 'Uber', 78]];
function random(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const cents = c => { const s = (Math.abs(c) / 100).toFixed(2).replace(/\.?0+$/, ''); return `${c < 0 && s !== '0' ? '-' : ''}${s}`; };
const dec = (n, d) => { const s = n.toFixed(d).replace(/\.?0+$/, ''); return s === '-0' ? '0' : s; };
const addDays = (k, n) => new Date(Date.parse(`${k}T00:00:00.000Z`) + n * 864e5).toISOString().slice(0, 10);
// Only the New York calendar date matters. 17:00 UTC falls on that date
// in both standard and daylight time, including early-close days.
const session = k => marketSession(`${k}T17:00:00.000Z`).reason !== 'market_closed';

// Exact decimal arithmetic in 10⁻⁶ steps for the generator's own sums.
const U = 1e6;
const toU = s => Math.round(Number(s) * U);
const fromU = u => dec(u / U, 6);

function summary({ count, net, fees }) {
  return { realisedNet: { amount: unitsDecimal(net), currency: 'EUR' },
    fees: { amount: unitsDecimal(fees), currency: 'EUR' }, trades: count };
}

// Fixture builder: retain independently chosen equity closes, but supply real
// day/desk trade totals when a scenario replaces or expands the trade window.
export function withTradeSummaries(record) {
  const days = new Map(record.days.map(day => [day.date, day]));
  // Keep the running sums in exact units. Format only the final two amounts
  // per desk and day, even for the 14,000-trade budget record.
  const totals = new Map();
  for (const day of record.days) for (const d of Object.values(day.desks)) {
    totals.set(d, { count: 0, net: 0n, fees: 0n });
  }
  for (const t of record.trades) {
    const total = totals.get(days.get(viennaDay(t.closedAt))?.desks[t.desk]);
    if (!total) continue;
    total.count++;
    total.net += decimalUnits(t.netEur.amount);
    total.fees += decimalUnits(t.feesEur.amount);
  }
  for (const [desk, total] of totals) Object.assign(desk, summary(total));
  return record;
}

// JOED-31: exact large results beside long native price pairs, plus a short
// result to prove the desktop 92 px minimum, phone content sizing and common
// right alignment. Equal fractional parts preserve the million row's exact
// gross/net while exercising the formatter's full eight price decimals.
export function tradeAmountResults(now = NOW) {
  const date = '2026-10-13';
  const eur = amount => ({ amount, currency: 'EUR' });
  const cases = [
    ['loss', '1', '102000', '2000', '-100000', '0.12', '-100000.12'],
    ['gain', '10', '2000', '102000', '1000000', '0.01', '999999.99'],
    ['million', '10', '102000.12345678', '2000.12345678', '-1000000', '0.12', '-1000000.12'],
    ['short', '1', '2000', '2012.35', '12.35', '0.01', '12.34'],
  ];
  const record = withTradeSummaries({ ...structuredClone(valid.results), generatedAt: now,
    days: [{ date, desks: structuredClone(valid.results.days[0].desks) }],
    trades: cases.map(([id, quantity, entry, exit, gross, fees, net], i) => ({
      ...structuredClone(valid.results.trades[0]), id: `rt-amount-${id}`, desk: DESKS[i % DESKS.length],
      company: 'Demonstration company with a long name', quantity,
      openedAt: `${date}T14:00:00.000Z`, closedAt: `${date}T15:0${i}:00.000Z`,
      entryPrice: { amount: entry, currency: 'USD' }, exitPrice: { amount: exit, currency: 'USD' },
      grossEur: eur(gross), feesEur: eur(fees), netEur: eur(net),
      fx: { ...structuredClone(valid.results.trades[0].fx), rate: '1', observedAt: `${date}T15:0${i}:00.000Z` },
    })),
  });
  delete record.receivedAt;
  return { date, record };
}

// JOED-30: only yesterday can remain Partial under T+1. Capture the traded
// and unattributed-only versions of that date as separate accepted snapshots.
function partialSnapshots(now) {
  const dates = { partial: '2026-10-15', escalated: '2026-10-14', missing: '2026-10-13',
    normal: '2026-10-12', emptyEscalated: '2026-10-11', today: '2026-10-16' };
  const baseline = withTradeSummaries({ ...structuredClone(valid.results), generatedAt: now,
    days: [dates.emptyEscalated, dates.normal, dates.escalated, dates.partial, dates.today].map(date => ({ date,
      desks: date === dates.emptyEscalated ? {} : structuredClone(valid.results.days[0].desks),
      ...(date === dates.today ? { coverage: 'partial' } : {}) })),
    trades: [dates.normal, dates.missing, dates.escalated, dates.partial, dates.today].map((date, i) => ({
      ...structuredClone(valid.results.trades[0]), id: `rt-partial-${i}`,
      openedAt: `${date}T10:00:00.000Z`, closedAt: `${date}T10:10:00.000Z` })),
  });
  delete baseline.receivedAt;
  const partial = structuredClone(baseline);
  for (const day of partial.days.filter(d => [dates.partial, dates.escalated, dates.emptyEscalated].includes(d.date))) {
    day.coverage = 'partial';
    day.partialReasons = ['history_gap'];
    for (const desk of Object.values(day.desks)) desk.realisedNet = desk.fees = null;
  }
  return { dates, baseline, partial };
}

export function partialDaysResults(now = '2026-10-16T12:00:00.000Z') {
  const { dates, baseline, partial } = partialSnapshots(now);
  const empty = structuredClone(partial);
  empty.trades = empty.trades.filter(t => viennaDay(t.closedAt) !== dates.partial);
  empty.days.find(d => d.date === dates.partial).desks = {};
  const missing = structuredClone(partial);
  missing.days = missing.days.filter(d => d.date !== dates.partial);
  const large = structuredClone(partial), template = large.trades.find(t => viennaDay(t.closedAt) === dates.partial);
  large.trades = large.trades.filter(t => viennaDay(t.closedAt) !== dates.partial);
  large.trades.push(...Array.from({ length: 99 }, (_, i) => {
    const t = structuredClone(template);
    t.id = `rt-partial-large-${i}`;
    t.netEur.amount = i === 98 ? '-999999.99' : '0';
    t.grossEur.amount = unitsDecimal(decimalUnits(t.netEur.amount) + decimalUnits(t.feesEur.amount));
    return t;
  }));
  const emptyMonth = withTradeSummaries(structuredClone({ ...empty, trades: [] }));
  const reasons = structuredClone(partial);
  reasons.days.find(d => d.date === dates.partial).partialReasons = ['capture_gap', 'history_gap', 'broker_trade_count_mismatch',
    'broker_realised_pnl_mismatch', 'unattributed_activity', 'avg_cost_mismatch', 'fx_disabled', 'fx_missing', 'broker_evidence_missing'];
  reasons.days.find(d => d.date === dates.today).partialReasons = ['history_gap'];
  const singleReason = structuredClone(partial);
  singleReason.days.find(d => d.date === dates.partial).partialReasons = ['history_gap'];
  const counted = structuredClone(partial);
  Object.assign(counted.days.find(d => d.date === dates.partial), { partialReasons: ['unattributed_activity'], unattributedCount: 2 });
  const threeReasons = structuredClone(partial);
  threeReasons.days.find(d => d.date === dates.partial).partialReasons = ['capture_gap', 'history_gap', 'broker_trade_count_mismatch'];
  const emptyToday = structuredClone(reasons);
  emptyToday.trades = emptyToday.trades.filter(t => viennaDay(t.closedAt) !== dates.today);
  emptyToday.days.find(d => d.date === dates.today).desks = {};
  const todayWithoutReasons = structuredClone(emptyToday);
  delete todayWithoutReasons.days.find(d => d.date === dates.today).partialReasons;
  const filteredReasons = structuredClone(singleReason);
  filteredReasons.days.find(d => d.date === dates.today).partialReasons = ['history_gap'];
  const growingReasons = structuredClone(partial);
  growingReasons.days.find(d => d.date === dates.escalated).partialReasons = ['capture_gap', 'history_gap',
    'broker_trade_count_mismatch', 'broker_realised_pnl_mismatch', 'unattributed_activity'];
  const largeFull = structuredClone(large);
  largeFull.days.find(d => d.date === dates.partial).coverage = 'full';
  delete largeFull.days.find(d => d.date === dates.partial).partialReasons;
  withTradeSummaries(largeFull);
  return { dates, baseline, partial, empty, missing, large, emptyMonth, reasons, singleReason, counted, threeReasons,
    emptyToday, todayWithoutReasons, filteredReasons, growingReasons, largeFull };
}

// A reasonless open-day record stays valid at its original receipt after
// midnight. Viewed the next day, it exercises the board's default sentence
// without sending a reasonless closed day or an enum-unknown reason.
export function retainedPartialResults() {
  const receivedAt = '2026-10-15T21:59:50.000Z';
  const { dates, partial: record } = partialSnapshots(receivedAt);
  record.days = record.days.filter(day => day.date <= dates.partial);
  record.trades = record.trades.filter(trade => viennaDay(trade.closedAt) <= dates.partial);
  delete record.days.find(day => day.date === dates.partial).partialReasons;
  return { receivedAt, record };
}

// scenario() already returns independent copies from its per-worker cache.
// Only an injected builder needs its own serialized week. Keep the shared
// money objects of the snapshot and last history point within each copy.
export function createResultsFixtures(build = scenario) {
  let encoded, record;
  const board = () => build === scenario ? scenario(NOW) : deserialize(encoded ??= serialize(build(NOW)));
  return {
    board,
    record: () => structuredClone(record ??= designResults(NOW, { history: board().history })),
  };
}

// The fallback belongs to this navigation only. Configuration, navigation
// and the first settled render can all fail with the script installed.
export function loadResultsView(page, url, viewport, theme, { disableWorker = false } = {}) {
  const open = async () => {
    await configure(page, viewport, theme);
    await load(page, url, 'results');
  };
  return disableWorker ? withDocumentScript(page, 'globalThis.Worker = undefined;', open) : open();
}

// Results and Desk use a separate origin per board. Only a return to the
// same board needs a blank document to prevent a hash-only navigation.
// Results writes its selection into the hash, so check the board and screen
// separately. The caller settles the layout after any disclosure clicks.
export async function openResultsBoard(page, url, screen) {
  const origin = new URL(url).origin;
  // Drain both pipe replies before a failed setup can retry or tear down.
  const [, sameBoard] = await runBoth(
    () => page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 }),
    () => page.evaluate(`location.origin === ${JSON.stringify(origin)}`));
  if (sameBoard) {
    await navigate(page, 'about:blank');
    await waitFor(page, `location.href === 'about:blank'`);
  }
  await navigate(page, `${url}#${screen}`);
  await waitForBoard(page, url, screen);
  await page.evaluate('document.fonts.ready.then(() => true)');
}

// The standalone reports change the board clock and closed trades only.
// Read both together and start painting as soon as the render is visible.
export async function refreshResults(page, condition) {
  const ready = await settle(page, `
    await Promise.all([window.__joedesk.refresh('state'), window.__joedesk.refresh('results')]);
    if (!(${condition})) return false`);
  if (ready === false) {
    await waitFor(page, condition);
    await settle(page);
  }
}

// Serialized into Chrome. Fail with the control name instead of leaving a
// pending event listener until the browser command itself times out.
export async function toggleReport(selector) {
  const panel = document.querySelector(selector);
  const summary = panel?.querySelector('summary');
  if (!summary) throw new Error('Missing Results disclosure: ' + selector);
  let timer, done;
  try {
    await new Promise((resolve, reject) => {
      done = resolve;
      panel.addEventListener('toggle', done, { once: true });
      timer = setTimeout(() => reject(new Error('Timed out toggling Results disclosure: ' + selector)), 15000);
      summary.click();
    });
  } finally {
    clearTimeout(timer);
    panel.removeEventListener('toggle', done);
  }
}

// Prepare the blank tab while the independent board starts and accepts its
// fixtures. Neither operation may still be running when teardown begins.
export async function startResultsTest(t, phone, { preload = false } = {}) {
  const browser = await launch({ commandTimeout: 30000 });
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  const [page, record] = await runBoth(async () => {
    const tab = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
    functionalWaits(tab);
    await configure(tab, phone, 'light');
    return tab;
  }, async () => {
    const { snapshot, history } = scenario();
    board = await startBoard({ history });
    board.setNow(NOW);
    await board.push(snapshot);
    const record = designResults(NOW, { history });
    delete record.receivedAt;
    if (preload) await board.pushResults(record);
    return record;
  });
  await openResultsBoard(page, board.url, 'results');
  await settle(page);
  // Period and desk clicks render synchronously. A disclosure dispatches
  // toggle in a later task and can schedule another render from that task.
  const click = selector => clickAndPaint(page, selector);
  const toggle = selector => settle(page, `await (${toggleReport})(${JSON.stringify(selector)})`);
  const refresh = condition => refreshResults(page, condition);
  return { board, browser, page, record, click, toggle, refresh };
}

// Scope reuse to one frozen record. Phone text is fixed at startup and a
// day selection opens a modal on phones, so both need fresh documents.
export function createResultsView(page, url, { opensDay = false } = {}) {
  let previousMobile;
  return async (viewport, theme) => {
    const reload = previousMobile === undefined || previousMobile !== viewport.mobile || (opensDay && viewport.mobile);
    // A failed resize, navigation or refresh leaves no settled document.
    previousMobile = undefined;
    await configure(page, viewport, theme);
    if (reload) {
      await openResultsBoard(page, url, 'results');
      await settle(page);
    } else {
      // refresh waits for the state render. Let the following frame run
      // the header fit queued by ResizeObserver, then yield after paint.
      await page.evaluate(`(async () => {
        window.scrollTo(0, 0);
        await window.__joedesk.refresh('state');
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      })()`);
    }
    previousMobile = viewport.mobile;
    return reload;
  };
}

export function designResults(now = NOW, { trackingStart = '2026-09-10', seq = 412, history = scenario(now).history } = {}) {
  if (!Array.isArray(history?.points) || !history.points.length) throw new Error('Design Results require history points');
  const R = random(20261015);
  const today = viennaDay(now);
  // The last observed equity of each Vienna date in the History scenario.
  const observed = new Map();
  for (const p of history.points) observed.set(viennaDay(p.t), p);
  const equity = point => Object.fromEntries(DESKS.map(id => [id, Math.round(Number(point.desks[id].money.equity.amount) * 100)]));
  const historyDays = [...observed.keys()].filter(k => k < today).sort();
  const anchor = equity(history.points[0]);
  const before = [];
  for (let k = trackingStart; k < historyDays[0]; k = addDays(k, 1)) if (session(k)) before.push(k);
  // A walk from € 5.000 that lands on the History scenario's first observation.
  const closes = new Map();
  const walk = Object.fromEntries(DESKS.map(id => [id, [500000]]));
  for (const k of before) for (const id of DESKS) walk[id].push(walk[id].at(-1) + Math.round((R() - 0.47) * 900));
  before.forEach((k, i) => closes.set(k, Object.fromEntries(DESKS.map(id => {
    const w = walk[id], drift = (anchor[id] - w.at(-1)) * (i + 1) / before.length;
    return [id, w[i + 1] + Math.round(drift)];
  }))));
  for (const k of historyDays) if (session(k)) closes.set(k, equity(observed.get(k)));
  const trades = [];
  const days = [];
  let id = 4000;
  const prev = Object.fromEntries(DESKS.map(d => [d, 500000]));
  for (const k of [...closes.keys()].sort().concat(today)) {
    const close = closes.get(k);
    const midnight = Date.parse(`${k}T00:00:00.000Z`);
    const day = { date: k, desks: {} };
    for (const desk of DESKS) {
      // Joe sits out today; otherwise zero to four closed trades a session.
      const count = k === today ? (desk === 'j' ? 2 : 0) : Math.floor(R() * (desk === 'joel' ? 3 : 5));
      const change = close ? close[desk] - prev[desk] : 0;
      let netU = 0, feesU = 0;
      for (let i = 0; i < count; i++) {
        const [symbol, company, base] = SYMBOLS[Math.floor(R() * SYMBOLS.length)];
        const side = R() < 0.18 ? 'short' : 'long';
        const qty = Math.max(1, Math.floor(R() * Math.min(14, 220 / base)) + 1);
        const rate = (0.8450 + R() * 0.03).toFixed(4);
        const fees = (0.30 + Math.floor(R() * 40) / 100).toFixed(2);
        // Aim this trade at its share of the day's move, then let the price round.
        const share = (change / 100) * (0.55 + R() * 0.4) / count + (R() - 0.5) * 3;
        const move = ((share + Number(fees)) / (qty * Number(rate))) * (side === 'short' ? -1 : 1);
        const entry = Number((base * (0.96 + R() * 0.08)).toFixed(2));
        const exit = Math.max(0.5, Number((entry + move).toFixed(2)));
        const grossU = Math.round(qty * Math.round((exit - entry) * 100) * (side === 'short' ? -1 : 1) * Number(rate) * U / 100);
        const net = grossU - toU(fees);
        netU += net; feesU += toU(fees);
        const closeMin = k === today ? 13 * 60 + 40 + i * 140 : 13 * 60 + 35 + Math.floor(R() * 380);
        const heldMin = 6 + Math.floor(R() * 220);
        const overnight = k !== today && R() < 0.12;
        const closeMs = midnight + closeMin * 60000;
        const closedAt = new Date(closeMs).toISOString();
        const duration = overnight ? 24 * 60 + heldMin : Math.min(heldMin, closeMin - 13 * 60 - 31);
        const openedAt = new Date(closeMs - duration * 60000).toISOString();
        trades.push({ id: `rt-${String(++id).padStart(6, '0')}`, desk, symbol, company, side, quantity: String(qty), openedAt, closedAt,
          entryPrice: { amount: dec(entry, 2), currency: 'USD' }, exitPrice: { amount: dec(exit, 2), currency: 'USD' },
          grossEur: { amount: fromU(grossU), currency: 'EUR' }, feesEur: { amount: fees.replace(/\.?0+$/, ''), currency: 'EUR' }, netEur: { amount: fromU(net), currency: 'EUR' },
          fx: { base: 'USD', quote: 'EUR', rate: rate.replace(/0+$/, ''), source: 'ib-close-rate', observedAt: closedAt }, method: 'execution-fifo-net-current-fx' });
      }
      if (close) day.desks[desk] = { equityClose: { amount: cents(close[desk]), currency: 'EUR' }, realisedNet: { amount: fromU(netU), currency: 'EUR' }, fees: { amount: fromU(feesU), currency: 'EUR' }, trades: count };
      if (close) prev[desk] = close[desk];
    }
    if (close) days.push(day);
  }
  const generatedAt = new Date(Date.parse(now) - 20000).toISOString();
  const payload = { schema: 'inspr.joe.household.results.v2', seq, generatedAt, receivedAt: new Date(Date.parse(now) - 18000).toISOString(),
    currency: 'EUR', timeZone: 'Europe/Vienna', trackingStart, days, trades, benchmark: null };
  const checked = validateContract('results', payload);
  if (!checked.ok) throw new Error(`design results invalid: ${JSON.stringify(checked.errors.slice(0, 5))}`);
  return payload;
}

// JOED-32's own accepted snapshots: two closed partial dates (one already
// escalated), while all trade amounts and equity closes stay identical.
export function periodHintResults(now = '2026-10-16T12:00:00.000Z') {
  const { snapshot, history } = scenario(now);
  const baseline = designResults(now, { history }), partial = structuredClone(baseline);
  for (const day of partial.days.filter(d => ['2026-10-14', '2026-10-15'].includes(d.date))) {
    day.coverage = 'partial';
    day.partialReasons = ['history_gap'];
    for (const desk of Object.values(day.desks)) desk.realisedNet = desk.fees = null;
  }
  for (const value of [baseline, partial]) delete value.receivedAt;
  const empty = withTradeSummaries(structuredClone({ ...partial, trades: [] }));
  // A wide real date for the longest sentence that still carries the hint.
  empty.trackingStart = '2026-09-30';
  empty.days = empty.days.filter(day => day.date >= empty.trackingStart);
  // No closed trades alone is not empty: flatten every close to today's
  // observed equity so this snapshot exercises the actual empty hero branch.
  const equity = Object.fromEntries(snapshot.desks.map(d => [d.id, d.money.equity]));
  for (const day of empty.days) for (const [id, desk] of Object.entries(day.desks)) desk.equityClose = structuredClone(equity[id]);
  const unknown = structuredClone(partial);
  for (const day of unknown.days) for (const desk of Object.values(day.desks)) desk.equityClose = null;
  return { baseline, partial, empty, unknown };
}

// The largest record the 8 MiB contract allows for this trade shape, for the
// render budget: a year of sessions with many trades a day.
export function largeResults(now = NOW, trades = 14000, history) {
  if (!Number.isSafeInteger(trades) || trades < 0 || trades > SCHEMAS.results.properties.trades.maxItems) {
    throw new RangeError('Invalid Results fixture trade count');
  }
  const base = designResults(now, { history });
  const out = { ...base, trackingStart: '2025-10-01', trades: [] };
  const R = random(7);
  const sessions = [], today = viennaDay(now);
  for (let k = out.trackingStart; k < today; k = addDays(k, 1)) if (session(k)) sessions.push(k);
  // Every synthetic close falls between 13:35 and 19:54 UTC, on the same
  // Vienna date. Accumulate exact units in its known session while building
  // the record, converting each repeated template's amounts just once.
  const amounts = base.trades.map(t => ({ net: decimalUnits(t.netEur.amount), fees: decimalUnits(t.feesEur.amount) }));
  const days = sessions.map(date => ({ date, start: Date.parse(`${date}T13:35:00.000Z`),
    totals: Object.fromEntries(DESKS.map(d => [d, { count: 0, net: 0n, fees: 0n }])) }));
  for (let i = 0; i < trades; i++) {
    const index = i % base.trades.length, t = base.trades[index];
    const day = days[Math.floor(i * days.length / trades)], total = day.totals[t.desk];
    total.count++;
    total.net += amounts[index].net;
    total.fees += amounts[index].fees;
    const closeMs = day.start + Math.floor(R() * 380) * 60000;
    const closedAt = new Date(closeMs).toISOString();
    // Each repeated template still owns all six mutable price, money and
    // FX objects, without a general-purpose deep clone for every trade.
    out.trades.push({ ...t, id: `rt-big-${i}`, closedAt, openedAt: new Date(closeMs - 600000).toISOString(),
      entryPrice: { ...t.entryPrice }, exitPrice: { ...t.exitPrice }, grossEur: { ...t.grossEur },
      feesEur: { ...t.feesEur }, netEur: { ...t.netEur }, fx: { ...t.fx, observedAt: closedAt } });
  }
  const level = { j: 500000, joe: 500000, joel: 500000 };
  out.days = days.map(({ date, totals }) => ({ date, desks: Object.fromEntries(DESKS.map(d => {
    level[d] += Math.round((R() - 0.5) * 400);
    return [d, { equityClose: { amount: cents(level[d]), currency: 'EUR' }, ...summary(totals[d]) }];
  })) }));
  const checked = validateContract('results', out);
  if (!checked.ok) throw new Error(`large results invalid: ${JSON.stringify(checked.errors.slice(0, 5))}`);
  return out;
}
