// Test-only: the real P2 board server in a private temporary store with an
// injected clock, fed through its inbox. The synthetic scenario lives here,
// never under public/; P1 fixtures drive the panel states.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scratch, discard } from './scratch.mjs';
import { nextDeskFixture } from './hero-wording-fixtures.mjs';
import { panelStates } from '../../contracts/panel-state.mjs';
import { validInstant } from '../../contracts/schema-validator.mjs';
import { SCHEMAS, validateContract } from '../../contracts/index.mjs';
import { acceptSnapshot } from '../../contracts/accept.mjs';
import { historyEnvelope, historyPoint, measureHistory, HISTORY_CAP } from '../../server/history.mjs';
import { ACCOUNT_HISTORY_FORMAT, ACCOUNT_HISTORY_CAP, ACCOUNT_CLOSES_CAP, ACCOUNT_CLOSES_DAYS, accountClosesEnvelope, validateAccountHistory, validateAccountCloses } from '../../server/account-history.mjs';
import { immutableJson } from '../../server/account-store.mjs';
import { atomicWrite } from '../../server/storage.mjs';
import { sessionBounds, viennaDay, zonedInstant, NY, VIENNA } from '../../time.mjs';

const root = new URL('../../', import.meta.url);
export const read = file => JSON.parse(readFileSync(new URL(file, root)));
export const valid = read('fixtures/valid.json');
export const fixture = id => read(`fixtures/failures/${id}.json`);
export const TOKEN = 'joedesk-p3-browser-fixture';
export const ACTOR = 'p3-browser';
export const NOW = '2026-10-14T17:42:22.000Z';
export const at = (base, seconds) => new Date(Date.parse(base) + seconds * 1000).toISOString();
export const ingress = value => { const copy = structuredClone(value); delete copy.receivedAt; return copy; };

// Fail before HTTP or a page wait. Intentional rejection scenarios must name
// their expected outcome; every other browser fixture must be accepted.
export function preflightSnapshot(kind, payload, previous, receivedAt, { status = 200, reason = null } = {}) {
  const checked = acceptSnapshot(kind, payload, previous, receivedAt);
  if (checked.status !== status || checked.reason !== reason) {
    throw new Error(`browser ${kind} fixture: expected ${status}/${reason}, got ${checked.status}/${checked.reason}; ${JSON.stringify(checked.errors)}`);
  }
  return checked;
}

export async function startBoard(options = {}) {
  const dataDir = scratch('joed-p3-board-');
  // The runner can only register a board for teardown once startup returns.
  try { return await openBoard(dataDir, options); }
  catch (error) {
    try { await discard(dataDir, 'board store'); }
    catch (cleanup) { throw new AggregateError([error, cleanup], 'Board startup and store cleanup failed'); }
    throw error;
  }
}

async function stopServer(server) {
  const closed = Promise.withResolvers();
  server.close(error => error ? closed.reject(error) : closed.resolve());
  // Even if draining the polls fails, wait for the close callback before
  // discarding the store. A synchronous exception must not mask its error.
  try { server.closeAllConnections(); }
  catch (drain) {
    try { await closed.promise; }
    catch (error) { throw new AggregateError([drain, error], 'Board drain and shutdown failed'); }
    throw drain;
  }
  await closed.promise;
}

async function listen(server) {
  const ready = Promise.withResolvers();
  server.once('error', ready.reject);
  server.once('listening', ready.resolve);
  try {
    server.listen(0, '127.0.0.1');
    await ready.promise;
    const port = server.address()?.port;
    if (!port) throw new Error('Board did not bind a port');
    return port;
  } catch (error) {
    if (server.listening) {
      try { await stopServer(server); }
      catch (cleanup) { throw new AggregateError([error, cleanup], 'Board startup and server shutdown failed'); }
    }
    throw error;
  } finally {
    server.off('error', ready.reject);
    server.off('listening', ready.resolve);
  }
}

async function openBoard(dataDir, { fleetConfig = null, history = null, fleetConfigRaw = null, fleetActions = null, accountHistory = null }) {
  if (fleetConfig) writeFileSync(join(dataDir, 'fleet-config.json'), JSON.stringify(fleetConfig));
  // P5: a stored file the server cannot read, and a seeded change log.
  if (fleetConfigRaw !== null) writeFileSync(join(dataDir, 'fleet-config.json'), fleetConfigRaw);
  if (fleetActions) writeFileSync(join(dataDir, 'fleet-config-actions.json'), JSON.stringify({ schema: 'inspr.joe.fleet-config.actions.v1', entries: fleetActions }));
  if (history) atomicWrite(join(dataDir, 'history-state.json'), historyEnvelope(history), HISTORY_CAP);
  // JOED-156: the whole account's two stores, as the server writes them.
  if (accountHistory) {
    atomicWrite(join(dataDir, 'account-history-state.json'), { format: ACCOUNT_HISTORY_FORMAT, value: validateAccountHistory(accountHistory.short) }, ACCOUNT_HISTORY_CAP);
    atomicWrite(join(dataDir, 'account-closes-state.json'), accountClosesEnvelope(validateAccountCloses(accountHistory.daily)), ACCOUNT_CLOSES_CAP);
  }
  // Fixture-only tests don't need to load the HTTP service.
  const { createJoeServer } = await import('../../server.mjs');
  let base = Date.parse(NOW), real = performance.now(), frozen = false;
  const clock = () => new Date(Math.round(base + (frozen ? 0 : performance.now() - real))).toISOString();
  const server = createJoeServer({ dataDir, clock, inboxToken: TOKEN });
  const port = await listen(server);
  const accepted = new Map();
  let closing;
  const push = async (payload, kind = 'data', expected) => {
    if (closing) throw new Error('Board is closing');
    const fixed = frozen;
    const checked = preflightSnapshot(kind, payload, accepted.get(kind), clock(), expected);
    const response = await fetch(`http://127.0.0.1:${port}/joe/inbox${kind === 'results' ? '/results' : ''}`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const body = await response.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error(`browser ${kind} inbox: invalid response`);
    if (response.status !== checked.status || (body.reason ?? null) !== checked.reason) {
      throw new Error(`browser ${kind} inbox disagrees with preflight: ${response.status}; ${JSON.stringify(body)}`);
    }
    if (checked.status === 200) {
      // Only a ticking board may advance between preflight and HTTP.
      if (fixed && body.receivedAt !== checked.value.receivedAt) {
        throw new Error(`browser ${kind} inbox: expected frozen receipt ${checked.value.receivedAt}, got ${body.receivedAt}`);
      }
      if (!validInstant(body.receivedAt)) throw new Error(`browser ${kind} inbox: missing or invalid receipt`);
      accepted.set(kind, fixed ? checked : { ...checked, value: { ...checked.value, receivedAt: body.receivedAt } });
    }
    return { status: response.status, body };
  };
  async function close() {
    // Stop accepting new connections before draining any remaining polls.
    try { await stopServer(server); }
    catch (error) {
      if (!server.listening) {
        try { await discard(dataDir, 'board store'); }
        catch (cleanup) { throw new AggregateError([error, cleanup], 'Board shutdown and store cleanup failed'); }
      }
      throw error;
    }
    await discard(dataDir, 'board store');
  }
  return {
    port, url: `http://127.0.0.1:${port}/joe/`, push, pushResults: (payload, expected) => push(payload, 'results', expected), clock, dataDir,
    setNow(iso, { freeze = true } = {}) {
      if (!validInstant(iso)) throw new RangeError('Invalid board clock time');
      base = Date.parse(iso); real = performance.now(); frozen = freeze;
    },
    close: () => closing ??= close(),
  };
}

// The default week has four EUR cells per bag and one accounting record
// shared by J's points. Copy that fixed shape without re-parsing several
// megabytes of repeated keys. The validated template never escapes.
function copyWeek(history) {
  const accounting = { ...history.points[0].desks.j.accounting };
  const bag = m => ({ equity: { ...m.equity }, dayPnl: { ...m.dayPnl },
    openPnl: { ...m.openPnl }, totalPnl: { ...m.totalPnl } });
  return { ...history, points: history.points.map(({ t, desks: { j, joe, joel }, totals }) => ({
    t, desks: {
      j: { ...j, money: bag(j.money), accounting },
      joe: { ...joe, money: bag(joe.money) },
      joel: { ...joel, money: bag(joel.money) },
    }, totals: bag(totals),
  })) };
}

// Points advance on a fixed grid, even when two snapshots have different
// receipt times. Custom histories always go through full validation.
const DEFAULT_STEP_MINUTES = 4;
let week;
export function scenario(now = NOW, options) {
  if (!validInstant(now)) throw new RangeError('Invalid board scenario time');
  const end = Date.parse(now) - 30000;
  let history;
  if (options === undefined && now === NOW && !week) week = buildHistory(end);
  const last = week && Date.parse(week.generatedAt);
  if (options === undefined && week && end >= last && end < last + DEFAULT_STEP_MINUTES * 60000) history = copyWeek(week);
  else history = buildHistory(end, options);
  const snapshot = buildSnapshot(now, history.points.at(-1));
  const check = validateContract('data', snapshot, { stage: 'ingress' });
  if (!check.ok) throw new Error(`scenario invalid: ${JSON.stringify(check.errors.slice(0, 5))}`);
  return { snapshot, history };
}

// Both generators walk forwards. Resolve the real session bounds once per
// New York day, including holidays, early closes and changes of UTC offset.
function sessions() {
  let day, open, close, midnight;
  return iso => {
    if (!day || iso >= midnight) {
      const session = sessionBounds(iso);
      day = session.day;
      open = session.openAt;
      close = session.closeAt;
      const tomorrow = new Date(Date.parse(day) + 864e5).toISOString().slice(0, 10);
      midnight = zonedInstant(tomorrow, '00:00:00', NY);
    }
    return { day, rth: open !== null && iso >= open && iso < close };
  };
}

function outageBounds(outage) {
  if (!Array.isArray(outage) || outage.length !== 2 || !validInstant(outage[0]) ||
      !validInstant(outage[1]) || outage[0] > outage[1]) throw new RangeError('Invalid fixture outage');
  return outage.map(Date.parse);
}

// Deterministic synthetic household: three desks, two desk positions, the two
// kept holdings, a week of 4-minute history with one outage, and J's captured
// partial record. Values are cents, so family sums are exact decimals.
const money = cents => ({ amount: String(cents / 100), currency: 'EUR' });
const amounts = f => ({ equity: money(f.equity), dayPnl: money(f.dayPnl), openPnl: money(f.openPnl), totalPnl: money(f.totalPnl) });
const usd = value => ({ amount: String(value), currency: 'USD' });
function random(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function buildHistory(end, { historyFrom = '2026-10-07T00:00:00.000Z', stepMinutes = DEFAULT_STEP_MINUTES, outage = ['2026-10-08T15:30:00.000Z', '2026-10-08T18:00:00.000Z'], compact = false } = {}) {
  const R = random(20261014), desks = ['j', 'joe', 'joel'];
  const drift = { j: 0.02, joe: -0.03, joel: 0.05 };
  if (!validInstant(historyFrom) || Date.parse(historyFrom) > end) throw new RangeError('Invalid board history start');
  const interval = stepMinutes * 60000;
  if (!Number.isFinite(stepMinutes) || !Number.isSafeInteger(interval) || interval <= 0) throw new RangeError('Invalid board history step');
  const start = Date.parse(historyFrom), session = sessions();
  // A snapshot-only fixture (P5 switch set) has no interval to interrupt.
  // Multi-point histories always need an explicit pair of outage bounds.
  const single = end - start < interval;
  const [outageStart, outageEnd] = single && Array.isArray(outage) && !outage.length
    ? [start, start] : outageBounds(outage);
  const raw = [];
  const level = { j: 499000, joe: 500400, joel: 499500 };
  for (let t = start; t <= end; t += interval) {
    if (t >= outageStart && t < outageEnd) {
      t += (Math.ceil((outageEnd - t) / interval) - 1) * interval;
      continue;
    }
    if (raw.length >= SCHEMAS.history.properties.points.maxItems) throw new RangeError('Too many board history points');
    const iso = new Date(t).toISOString(), { day, rth } = session(iso);
    if (rth) for (const id of desks) level[id] += Math.round((R() - 0.5 + drift[id]) * 120);
    raw.push({ t: iso, day, cents: { ...level } });
  }
  if (!raw.length) throw new RangeError('No board history points outside outage');
  const target = { j: 498742, joe: 498346, joel: 502630 };
  const shift = Object.fromEntries(desks.map(id => [id, target[id] - raw.at(-1).cents[id]]));
  // Rows are chronological. Day changes cancel the constant shift, so
  // keep one unshifted baseline and apply the shift only at emission.
  let midnight = raw[0].cents;
  const deskMeta = compact ? { j: { historyBasis: 'j.paper.v2' }, joe: { historyBasis: 'joe.paper.v2' }, joel: { historyBasis: 'joel.paper.v2' } } : {
    j: { accounting: { periodStart: '2026-09-10T04:00:00.000Z', method: 'execution-fifo-net-current-fx', detail: 'J and its sub-desks J2 to J5 are counted together; earlier results are not available.' }, historyBasis: 'j.paper.v2' },
    joe: { historyBasis: 'joe.paper.v2' }, joel: { historyBasis: 'joel.paper.v2' },
  };
  const open = { j: 77, joe: 0, joel: 147 };
  const points = raw.map((r, i) => {
    if (i && r.day !== raw[i - 1].day) midnight = raw[i - 1].cents;
    const last = i === raw.length - 1;
    const desksOut = {}, totals = { equity: 0, dayPnl: 0, openPnl: 0, totalPnl: 0 };
    for (const id of desks) {
      const equity = r.cents[id] + shift[id];
      const f = { equity, dayPnl: r.cents[id] - midnight[id], openPnl: last ? open[id] : 0, totalPnl: equity - 500000 };
      for (const k of Object.keys(totals)) totals[k] += f[k];
      desksOut[id] = { money: amounts(f), ...deskMeta[id] };
    }
    return { t: r.t, desks: desksOut, totals: amounts(totals) };
  });
  const last = points[points.length - 1];
  const history = { schema: 'inspr.joe.household.history.v2', seq: points.length, generatedAt: last.t, receivedAt: last.t, points, sizeBytes: 0 };
  measureHistory(history);
  const check = validateContract('history', history);
  if (!check.ok) throw new Error(`scenario invalid: ${JSON.stringify(check.errors.slice(0, 5))}`);
  return history;
}

function buildSnapshot(now, last) {
  const checked = at(now, -9);
  return {
    schema: 'inspr.joe.household.v2', seq: 1001, generatedAt: now, mode: 'PAPER', currency: 'EUR',
    source: { kind: 'live-ib-api', label: 'The desks’ paper book' },
    safety: { halt: false, haltReason: null, gateway: { apiSessionReady: true, checkedAt: checked },
      executor: { status: 'running', halt: false, brakes: false, gatewayReachable: true, checkedAt: checked } },
    desks: [
      { id: 'j', label: 'J', state: 'working', stateSince: '2026-10-14T13:31:00.000Z', heartbeatAt: checked,
        action: 'Holding 5 Bank of America (BAC) since 16:05; the exit rule closes it before 21:55.',
        learning: { status: 'iterating', headline: 'Testing a smaller first position against yesterday’s rule', detail: 'A half-size entry is compared with the full-size one', iteration: 18 },
        ...last.desks.j, moneyEvidence: { status: 'observed', observedAt: checked },
        backfill: { status: 'BEST_AVAILABLE', fullTotalAvailable: false,
          capturedSubtotal: { realizedPnl: usd('-37.13'), method: 'captured-fifo-matched-roundtrips', fromInclusive: '2026-09-10T08:00:00.000Z', throughInclusive: '2026-09-10T08:05:00.000Z',
            points: [[0, '0'], [40, '-4.5'], [95, '-9.2'], [150, '-16.4'], [200, '-21'], [245, '-28.75'], [300, '-37.13']].map(([s, v]) => ({ at: at('2026-09-10T08:00:00.000Z', s), realizedPnl: usd(v) })),
            pointsTruncated: false, executionCount: 43, commissionCount: 42 },
          coverage: { fromInclusive: '2026-09-10T08:00:00.000Z', toExclusive: '2026-09-10T08:20:00.000Z', gapCount: 1 }, missingOpeningLotCount: 1, orphanCommissionCount: 1 } },
      { id: 'joe', label: 'Joe', state: 'sit-out', stateSince: '2026-10-14T14:02:00.000Z', heartbeatAt: checked,
        action: 'The setup is not clean enough, so Joe is sitting out.',
        learning: { status: 'learning', headline: 'Writing down why the trade was skipped', detail: 'The next review checks if the warning repeats', iteration: 7 },
        ...last.desks.joe, moneyEvidence: { status: 'observed', observedAt: checked } },
      { id: 'joel', label: 'Joel', state: 'working', stateSince: '2026-10-09T19:45:00.000Z', heartbeatAt: at(now, -11),
        action: 'Holding 3 Coca-Cola (KO) since Fri 9 Oct; no change is planned.',
        learning: { status: 'steady', headline: 'Rule unchanged: Joel is practising patience, not hunting for a new entry', detail: 'Rule unchanged: Joel is practising patience, not hunting for a new entry', iteration: 31 },
        ...last.desks.joel, moneyEvidence: { status: 'observed', observedAt: checked } },
    ],
    totals: last.totals,
    pnlSources: {
      day: { status: 'available', method: 'sod-virtual-equity', currency: 'EUR', scope: 'virtual-desks', observedAt: checked, periodStart: '2026-10-14T04:00:00.000Z' },
      open: { status: 'available', method: 'owned-lots-current-mark-fx', currency: 'EUR', scope: 'virtual-desks', observedAt: checked },
    },
    brokerAccount: { equity: { amount: '31482.75', currency: 'EUR' }, scope: 'paper-account-including-keep', observedAt: checked },
    positions: { source: 'live-ib-api', observedAt: checked, rows: [
      { desk: 'j', symbol: 'BAC', company: 'Bank of America', side: 'long', quantity: '5', mark: usd('46.82'), marketValue: usd('234.1'), dayPnl: usd('0.85'), openPnl: usd('0.85'), openedAt: '2026-10-14T14:05:00.000Z', updatedAt: checked, scope: 'stage0' },
      { desk: 'joel', symbol: 'KO', company: 'Coca-Cola', side: 'long', quantity: '3', mark: usd('70.12'), marketValue: usd('210.36'), dayPnl: usd('0.42'), openPnl: usd('1.62'), openedAt: '2026-10-09T19:45:00.000Z', updatedAt: checked, scope: 'stage0' },
      { desk: null, symbol: 'SXR8', company: 'iShares Core S&P 500 ETF', side: 'long', quantity: '20', mark: { amount: '612.4', currency: 'EUR' }, marketValue: { amount: '12248', currency: 'EUR' }, updatedAt: checked, scope: 'keep' },
      { desk: null, symbol: 'TSLA', company: 'Tesla', side: 'long', quantity: '1', mark: usd('441.2'), marketValue: usd('441.2'), updatedAt: checked, scope: 'keep' },
    ] },
  };
}

// The whole account's recorded history for the design scenario (JOED-156):
// three days of five-minute snapshots up to a minute before now, with a
// two-hour outage, ending on the snapshot's € 31.482,75, and 40 Vienna days
// of last values with one day missing. Cash and kept holdings are included.
// The render budget's { largest: true } returns a fresh, deeply read-only
// fixture with 9,990 two-minute points (room for pushes) and 25,000 closes.
// Each width and retry still validates both series, reusing the sizes of
// previously validated immutable rows. All other fixtures stay mutable.
const euros = cents => ({ amount: (cents / 100).toFixed(2), currency: 'EUR' });
let account;
export function accountScenario(now = NOW, options) {
  if (!validInstant(now)) throw new RangeError('Invalid account scenario time');
  if (now !== NOW || options !== undefined) return buildAccountScenario(now, options);
  if (account) return JSON.parse(account);
  const first = buildAccountScenario(now);
  account = JSON.stringify(first);
  return first;
}

function buildAccountScenario(now, { closeDays = 40, missingDay = 10, outage = ['2026-10-13T09:00:00.000Z', '2026-10-13T11:00:00.000Z'], largest = false } = {}) {
  if (largest) { closeDays = ACCOUNT_CLOSES_DAYS + 1; missingDay = -1; outage = [now, now]; }
  const R = random(20261029), nowMs = Date.parse(now), end = nowMs - 60000, raw = [];
  if (!Number.isSafeInteger(closeDays) || closeDays < 1 || closeDays > ACCOUNT_CLOSES_DAYS + 1) throw new RangeError('Invalid account close days');
  const [outageStart, outageEnd] = outageBounds(outage);
  const session = sessions();
  const step = (largest ? 2 : 5) * 60000;
  const sample = JSON.stringify({ t: now, account: { observedAt: now, equity: euros(3110000), cash: euros(421277) } }).length + 1;
  const count = largest ? Math.min(9990, Math.floor((ACCOUNT_HISTORY_CAP * 0.8 - 65536) / sample)) : Math.floor(3 * 864e5 / step) + 1;
  let cents = 3110000;
  for (let t = end - (count - 1) * step; t <= end; t += step) {
    if (t >= outageStart && t < outageEnd) continue;
    const iso = new Date(t).toISOString();
    if (session(iso).rth) cents += Math.round((R() - 0.47) * 900);
    raw.push({ iso, cents });
  }
  if (!raw.length) throw new RangeError('No account history points outside outage');
  const shift = 3148275 - raw.at(-1).cents;
  const points = raw.map(r => ({ t: r.iso, account: { observedAt: r.iso, equity: euros(r.cents + shift), cash: euros(421277) } }));
  // Step through calendar dates. Subtracting elapsed hours from a Vienna
  // instant can skip or repeat a day near midnight across a DST change.
  const days = [], today = Date.parse(viennaDay(now));
  let close = 2980000;
  for (let k = closeDays - 1; k >= 1; k--) {
    close += Math.round((R() - 0.45) * 30000);
    if (k === missingDay) continue;
    const day = new Date(today - k * 864e5).toISOString().slice(0, 10);
    const t = zonedInstant(day, '22:00:00', VIENNA);
    days.push({ day, t, equity: euros(close), cash: euros(421277), equityAt: t, cashAt: t });
  }
  const at = new Date(end).toISOString();
  const fixture = { short: { schema: 'inspr.joe.account-series.v1', generatedAt: at, receivedAt: at, points },
    daily: { schema: 'inspr.joe.account-closes.v1', timeZone: 'Europe/Vienna', days } };
  return largest === true ? immutableJson(fixture) : fixture;
}

// The largest history the 8 MiB contract allows for this point shape (about
// 908 bytes each): 9,000 one-minute points for the render budget trace. With
// live pushes the server compacts at its 6.4 MiB warning, so the live trace
// uses the largest history that stays below it (7,200 points).
export function largeScenario(now = NOW, points = 9000) {
  if (!Number.isSafeInteger(points) || points < 1 || points > SCHEMAS.history.properties.points.maxItems) {
    throw new RangeError('Invalid board history point count');
  }
  return scenario(now, { historyFrom: at(now, -points * 60), stepMinutes: 1, outage: [now, now], compact: true });
}
// The next snapshot from the same producer: a new sequence and generation
// time, every check and observation just before it, money moved by cents.
export function advance(snapshot, when, seq, { cents = [37, -12, 5] } = {}) {
  const next = structuredClone(snapshot);
  const before = at(when, -3);
  next.seq = seq; next.generatedAt = when;
  next.safety.gateway.checkedAt = before; next.safety.executor.checkedAt = before;
  for (const d of next.desks) { d.heartbeatAt = before; d.moneyEvidence.observedAt = before; }
  for (const s of Object.values(next.pnlSources)) s.observedAt = before;
  next.brokerAccount.observedAt = before; next.positions.observedAt = before;
  const bump = (m, c) => (m ? { ...m, amount: (Math.round(Number(m.amount) * 100 + c) / 100).toFixed(2) } : m);
  let total = 0;
  next.desks.forEach((d, i) => { const c = cents[i] ?? 0; total += c; for (const f of ['equity', 'dayPnl', 'totalPnl']) d.money[f] = bump(d.money[f], c); });
  for (const f of ['equity', 'dayPnl', 'totalPnl']) next.totals[f] = bump(next.totals[f], total);
  return next;
}

// The contract's largest position list: 256 rows (254 desk positions and the
// two kept holdings), for the render budget with live pushes.
export function wideSnapshot(snapshot, when, seq, shift = 0) {
  const next = advance(snapshot, when, seq);
  const kept = next.positions.rows.filter(r => r.scope === 'keep');
  const rows = Array.from({ length: 254 }, (_, i) => {
    const desk = ['j', 'joe', 'joel'][i % 3];
    const mark = (20 + ((i * 7.31 + shift) % 480)).toFixed(2), qty = String(1 + (i % 9));
    const value = (Number(mark) * Number(qty)).toFixed(2), open = (((i * 13 + shift) % 41) - 20) / 10;
    return { desk, symbol: `P${String(i).padStart(3, '0')}`, company: `Practice holding ${i + 1}`, side: i % 7 === 3 ? 'short' : 'long', quantity: qty,
      mark: usd(mark), marketValue: usd(value), dayPnl: usd(open.toFixed(2)), openPnl: usd(open.toFixed(2)), openedAt: '2026-10-14T14:05:00.000Z', updatedAt: at(when, -3), scope: 'stage0' };
  });
  next.positions.rows = [...rows, ...kept.map(r => ({ ...r, updatedAt: at(when, -3) }))];
  const checked = validateContract('data', next, { stage: 'ingress' });
  if (!checked.ok) throw new Error(`wide snapshot invalid: ${JSON.stringify(checked.errors.slice(0, 5))}`);
  return next;
}

// ADR deferred P3 rows: one missing desk beside two observed siblings, and
// equity with total result both unavailable when they depend on missing marks.
export function singleMissingDesk() {
  const next = nextDeskFixture(valid.data), { payload } = next;
  payload.desks[0].money.equity = null; payload.desks[0].money.reasons = { equity: 'retained_values' };
  payload.totals.equity = null; payload.totals.reasons = { equity: 'family_projection_unavailable' };
  return next;
}
export function coupledUnavailable() {
  const next = nextDeskFixture(valid.data), { payload } = next;
  for (const bag of [payload.totals, ...payload.desks.map(d => d.money)]) {
    bag.equity = null; bag.totalPnl = null; bag.reasons = { equity: 'all_desk_equity_unavailable', totalPnl: 'all_desk_equity_unavailable' };
  }
  return next;
}

export { panelStates, acceptSnapshot, historyPoint, measureHistory };
