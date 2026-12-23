// Transport: the board server's state, history, closed-trade record and fleet
// settings, read through
// the shared acceptRead boundary and selector, then the board display policy.
// The clock is the server's, anchored to a monotonic timer, so a
// wrong browser clock cannot make old data look fresh.
import { acceptRead } from './contracts/read.mjs';
import { REASONS } from './contracts/index.mjs';
import { validInstant } from './contracts/schema-validator.mjs';
import { boardStates } from './board-state.js';
import { toColumns, sessionCloses, DESK_IDS } from './history-model.js';
import { indexResults } from './results-model.js';
import { acceptActions } from './settings-model.js';

export const POLL_DATA_MS = 15000;
export const POLL_HISTORY_MS = 30000;
export const TICK_MS = 1000;
// Before any server clock is known no feed holds a value (every read that
// brings one also brings the clock), so no state can depend on the instant;
// this fixed one only satisfies the selector's input.
const NO_CLOCK = '1970-01-01T00:00:00.000Z';

export { serverClock } from './transport.js';
import { readJSON, createBoardSession, documentRegressed, AUTH_FAILURE } from './transport.js';

export function createFeed(onChange, measure = () => {}, version = '', { actionsWanted = () => false, session = createBoardSession() } = {}) {
  let anchor = null, serverPanels = {}, clockWarnings = [], fleetTag = null;
  let frozen = null, selected = null;
  const lifetime = new AbortController();
  const active = () => !lifetime.signal.aborted && session.accepting();
  const unsubscribe = session.subscribe(() => {
    frozen = session.signedOut() ? selected ?? select() : null;
    try { worker?.postMessage({ frozen: session.signedOut() }); }
    catch { discardWorker(); }
    onChange('session');
  });
  const read = async (url, init) => {
    const res = await readJSON(url, { ...init, signal: lifetime.signal });
    if (!active()) return null;
    session.accept(new URL(url, 'https://board/joe/').pathname, res);
    return res.evidence === AUTH_FAILURE ? null : res;
  };
  // Where the server read the fleet settings from, and its change log.
  let fleetSource = null, actions = null;
  const feeds = { data: null, history: null, results: null, 'fleet-config': null };
  const reads = new Map();
  // Overlapping refreshes await the same bounded attempt, including acceptance.
  // Expiry pauses automatic polling and blocks acceptance, but explicit reads
  // still run against the frozen document. Only stop() ends all reads.
  const poll = (kind, run) => {
    if (reads.has(kind)) return reads.get(kind);
    if (lifetime.signal.aborted) return Promise.resolve();
    const promise = run().finally(() => { if (reads.get(kind) === promise) reads.delete(kind); });
    reads.set(kind, promise);
    return promise;
  };
  const now = () => frozen ? frozen.now : (anchor ? new Date(Math.round(anchor.serverMs + performance.now() - anchor.perf)).toISOString() : null);
  const settle = (key, value) => { feeds[key] = value; };
  // Keep the accepted snapshot or index together with its original receipt.
  // Neither sequence nor receipt may go backwards.
  function retainOnFailure(kind, value, reason) {
    const prior = feeds[kind];
    if (!prior?.value) return false;
    const replay = documentRegressed(prior.value, value);
    if (value && !replay) return false;
    settle(kind, { ...prior, reason: replay ? 'sequence_replayed' : reason ?? 'refresh_failed' });
    onChange(kind);
    return true;
  }

  // state.json's serverNow owns the clock once it has answered; until then
  // any other read's stamp (or, failing that, its HTTP date) anchors it.
  function anchorTo(serverNow, source, perf = performance.now()) {
    const ms = Date.parse(serverNow ?? '');
    if (!Number.isFinite(ms)) return;
    // Independent bodies can finish in either order. Compare their clocks
    // at the same monotonic instant, but allow state to report real rollback.
    if (!anchor || source === 'state' || (source === 'stamp' && anchor.source === 'date') ||
        (source === anchor.source && ms - perf > anchor.serverMs - anchor.perf)) {
      anchor = { serverMs: ms, perf, source };
    }
  }
  // An independent read can report rollback before the next state poll.
  // Its stamp can invalidate its own receipt without rewinding the board.
  const readAt = {};
  function anchorFrom(res, kind) {
    if (kind) readAt[kind] = res.clock?.precise ? res.clock.at : null;
    if (res.clock) anchorTo(res.clock.at, res.clock.precise ? 'stamp' : 'date', res.at);
  }

  function pollState() { return poll('state', async () => {
    const res = await read('./state.json');
    if (!res || !active()) return;
    const d = res.payload?.feeds?.data;
    if (res.status !== 200 || !d) {
      // Keep the last good snapshot and its original receipts; only the reason changes.
      anchorFrom(res);
      settle('data', acceptRead('data', { status: res.status === 200 ? 0 : res.status, redirected: res.redirected }, feeds.data));
      onChange('data'); return;
    }
    const started = performance.now();
    const accepted = acceptRead('data', d.value
      ? { status: 200, payload: d.value, receivedAt: d.value.receivedAt, generatedAdvancedAt: d.generatedAdvancedAt, gatewayProgress: d.gatewayProgress, reason: d.reason ?? undefined }
      : { status: 503, payload: { reason: d.reason }, reason: d.reason ?? undefined });
    // The clock and last-good panels belong to the same validated snapshot.
    // A clean re-serve may still clear a rejection or report clock rollback.
    if (retainOnFailure('data', accepted.value, accepted.reason)) return;
    settle('data', accepted);
    if (accepted.value !== d.value) { onChange('data'); return; }
    if (validInstant(res.payload.serverNow)) anchorTo(res.payload.serverNow, 'state', res.at);
    else anchorFrom(res);
    // History and results have their own worker-fed reads; only the data panels carry over.
    const { history: _history, results: _results, ...panels } = res.payload.panels ?? {};
    serverPanels = panels;
    // State polls twice as often as the other feeds. A rollback can
    // invalidate their cached receipts before their next read.
    clockWarnings = ['history', 'results', 'fleet-config'].filter(key => res.payload.feeds[key]?.reason === 'clock_regressed');
    measure('data-accept', performance.now() - started);
    onChange('data');
  }); }

  // History and the closed-trade record are read, parsed and validated in a
  // worker; the page only receives typed columns. Workers ignore the page's
  // import map, so the worker and every module it imports load under this
  // release's own path; another release's path is not served. Without module
  // workers the same steps run here.
  let worker = null;
  // A refresh completes when its worker reply has been accepted, including an
  // unchanged reply. Dispatch alone keeps the read pending: the next refresh would
  // otherwise silently skip the read (for example after a rejected push).
  const workerReads = new Map();
  function discardWorker() {
    worker?.terminate?.();
    worker = null;
    for (const complete of workerReads.values()) complete(false);
    workerReads.clear();
  }
  const readInWorker = (kind, message) => new Promise(resolve => {
    // Allow the worker's own 15 s fetch deadline and parsing time. If the
    // worker itself stalls, resume the same pending polls on the page.
    const timer = setTimeout(discardWorker, POLL_HISTORY_MS);
    workerReads.set(kind, handled => { clearTimeout(timer); resolve(handled); });
    try { worker.postMessage(message); }
    catch { discardWorker(); }
  });
  try {
    worker = new Worker(new URL(`./v/${encodeURIComponent(version)}/history-worker.js`, import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const kind = ['unchanged', 'blocked'].includes(data?.kind) ? data.feed : data?.kind;
      const pending = workerReads.get(kind);
      if (!pending) return;
      workerReads.delete(kind);
      try {
        const paths = kind === 'history' ? ['/joe/history.json', '/joe/history-continuity.json'] : ['/joe/results.json'];
        const evidence = paths.map(key => [key, data.status?.[key]]);
        // Native auth refusals freeze the page even beside successful siblings.
        for (const [key, status] of evidence) {
          if (status) session.accept(key, status);
        }
        if (data.kind === 'blocked') return;
        if (evidence.some(([, status]) => !['auth', 'ok', 'error'].includes(status?.state))) return;
        const status = data.status?.[`/joe/${kind}.json`], document = status?.document;
        const prior = feeds[kind]?.value;
        const reason = status?.reason ?? data.reason ?? null;
        if (!session.accepting() || evidence.some(([, s]) => s?.auth === true)) return;
        anchorFrom(data, kind);
        measure(`${kind}-worker`, data.ms);
        // A failed worker read can re-send the old points without their
        // continuity. Keep the page's columns until a successful re-serve.
        const same = prior && document?.seq === prior.seq && document?.receivedAt === prior.receivedAt;
        if (data.kind === 'unchanged' || (kind === 'history' && same && reason)) {
          if (!same) return;
          settle(kind, { ...feeds[kind], reason,
            ...(data.generatedAdvancedAt ? { generatedAdvancedAt: data.generatedAdvancedAt } : {}) });
          onChange(kind); return;
        }
        if (retainOnFailure(kind, document, reason)) return;
        if (kind === 'results') { settle('results', resultsFeed(data.index, reason, data.generatedAdvancedAt)); onChange('results'); return; }
        settle('history', { value: data.meta ? { ...data.meta, columns: data.columns, closes: data.closes } : null, reason });
        onChange('history');
      } finally { pending(true); }
    };
    worker.onerror = worker.onmessageerror = () => {
      if (!worker) return;
      discardWorker();
      // Also refresh idle feeds after a worker crash. Pending callers share
      // their original promise through the fallback.
      if (active()) { pollHistory(); pollResults(); }
    };
  } catch { worker = null; }

  function pollHistory() { return poll('history', async () => {
    if (worker && (await readInWorker('history', 'poll') || !active())) return;
    const [res, sidecar] = await Promise.all([read('./history.json'), read('./history-continuity.json')]);
    if (!res || !sidecar || !active()) return;
    anchorFrom(res, 'history');
    const reason = res.headers?.get('X-Joe-Feed-Reason') ?? undefined;
    const started = performance.now();
    const accepted = acceptRead('history', res.status === 200 ? { status: 200, payload: res.payload, reason }
      : { status: res.status, redirected: res.redirected, payload: res.payload, reason: res.payload?.reason ?? undefined });
    if (retainOnFailure('history', accepted.value, accepted.reason)) return;
    const v = accepted.value;
    const columns = v ? toColumns(v.points, sidecar.status === 200 ? sidecar.payload : null, v.seq) : null;
    settle('history', { value: v ? { schema: v.schema, seq: v.seq, generatedAt: v.generatedAt, receivedAt: v.receivedAt, compactedThrough: v.compactedThrough ?? null, reason: v.reason ?? null,
      points: v.points.length, columns, closes: Object.fromEntries(DESK_IDS.map(id => [id, sessionCloses(columns, id, 'totalPnl', 9)])) } : null, reason: accepted.reason });
    measure('history-accept', performance.now() - started);
    onChange('history');
  }); }

  // The accepted closed-trade record from the machine inbox. Keep its index,
  // original receipt and generation progress through refreshes and rejections.
  const resultsFeed = (index, reason, generatedAdvancedAt) => ({ value: index ? { ...index.meta, index } : null, reason: reason ?? null,
    ...(generatedAdvancedAt ? { generatedAdvancedAt } : {}) });
  function pollResults() { return poll('results', async () => {
    if (worker && (await readInWorker('results', 'results') || !active())) return;
    const res = await read('./results.json');
    if (!res || !active()) return;
    anchorFrom(res, 'results');
    const reason = res.headers?.get('X-Joe-Feed-Reason') ?? undefined;
    const started = performance.now();
    const accepted = acceptRead('results', res.status === 200 ? { status: 200, payload: res.payload, reason,
      generatedAdvancedAt: res.headers?.get('X-Joe-Generated-Advanced-At') ?? undefined }
      : { status: res.status, redirected: res.redirected, payload: res.payload, reason: res.payload?.reason ?? undefined });
    if (retainOnFailure('results', accepted.value, accepted.reason)) return;
    const v = accepted.value;
    settle('results', resultsFeed(v ? indexResults(v) : null, accepted.reason, accepted.generatedAdvancedAt));
    measure('results-accept', performance.now() - started);
    onChange('results');
  }); }

  function pollFleet() { return poll('fleet', async () => {
    const res = await read('./fleet-config.json', fleetTag ? { headers: { 'If-None-Match': fleetTag } } : {});
    if (!res || !active()) return;
    anchorFrom(res, 'fleet-config');
    const header = res.headers?.get('X-Joe-Feed-Reason') ?? null;
    // Only a conditional response for the validated saved document can clear
    // a rejection. Its receipt still belongs to the original read.
    if (res.status === 304 && fleetTag && feeds['fleet-config']?.value && res.headers?.get('ETag') === fleetTag) {
      const reason = header && !REASONS.includes(header) ? 'contract_invalid' : header;
      if (feeds['fleet-config'].reason !== reason) {
        settle('fleet-config', { ...feeds['fleet-config'], reason });
        onChange('fleet');
      }
      return;
    }
    const accepted = acceptRead('fleet-config', res.status === 200
      ? { status: 200, payload: res.payload, reason: header, receivedAt: res.headers.get('X-Joe-Received-At') ?? undefined }
      : { status: res.status, redirected: res.redirected, payload: res.payload }, feeds['fleet-config']);
    if (res.status === 200 && accepted.value && accepted.value === res.payload) {
      fleetTag = res.headers.get('ETag');
      const path = res.headers.get('X-Joe-Fleet-Source-Path'), kind = res.headers.get('X-Joe-Fleet-Source-Kind');
      fleetSource = { path: path && /^\/[\x20-\x7e]{1,200}$/.test(path) ? path : null, kind: ['stored', 'example'].includes(kind) ? kind : null };
    }
    settle('fleet-config', accepted);
    onChange('fleet');
  }); }

  // The fleet settings' change log: every send to the desks, newest first.
  // A failed read keeps the last good log and says why.
  function pollActions() { return poll('actions', async () => {
    const res = await read('./fleet-config/actions.json');
    if (!res || !active()) return;
    anchorFrom(res);
    const entries = res.status === 200 ? acceptActions(res.payload) : null;
    actions = entries ? { entries, reason: null } : { entries: actions?.entries ?? null, reason: res.auth ? 'auth_required' : res.status === 200 ? 'contract_invalid' : 'refresh_failed' };
    onChange('actions');
  }); }

  // Every panel through the shared selector at the anchored server time. The
  // server's own panels carry retained last-good values and their receipts.
  // Without any server clock each panel still gets its state and reason: a
  // value that arrived without one cannot be dated, so it is not shown.
  function select() {
    if (frozen) return frozen;
    const at = now();
    const input = Object.fromEntries(Object.entries(feeds).filter(([, feed]) => feed));
    for (const key of clockWarnings) {
      const feed = input[key];
      if (at && (feed?.value?.receivedAt ?? feed?.receivedAt) > at) input[key] = { ...feed, reason: 'clock_regressed' };
    }
    if (at) return (selected = { now: at, feeds: input, states: boardStates(input, at, serverPanels, readAt), fleetSource, actions });
    const undated = Object.fromEntries(Object.entries(input).map(([key, feed]) => [key, feed.value == null ? feed : { value: null, reason: feed.reason ?? null }]));
    return (selected = { now: null, feeds: undated, states: boardStates(undated, NO_CLOCK, {}), fleetSource, actions });
  }
  // Every first read (state, history, closed-trade record, fleet settings) has
  // answered, with a value or a reason; the page then marks itself ready.
  const settled = () => ['data', 'history', 'results', 'fleet-config'].every(key => feeds[key] && (feeds[key].value != null || feeds[key].reason));

  let timers = [];
  function start() {
    if (timers.length || !active()) return;
    poll('startup', async () => {
      await pollFleet();
      if (active()) await pollState();
    });
    pollHistory();
    pollResults();
    timers = [
      setInterval(() => { if (!session.signedOut()) pollState(); }, POLL_DATA_MS),
      setInterval(() => { if (!session.signedOut()) { pollHistory(); pollResults(); pollFleet(); if (actionsWanted()) pollActions(); } }, POLL_HISTORY_MS),
      setInterval(() => { if (!session.signedOut()) onChange('tick'); }, TICK_MS),
    ];
  }
  function stop() {
    lifetime.abort();
    timers.forEach(clearInterval); timers = [];
    discardWorker();
    unsubscribe();
  }
  const refresh = () => Promise.all([pollFleet(), pollState(), pollHistory(), pollResults()]);
  return { start, stop, whenIdle: () => Promise.all([...reads.values()]), select, now, settled, signedOut: session.signedOut, refresh, refreshState: pollState, refreshHistory: pollHistory, refreshResults: pollResults, refreshFleet: pollFleet, refreshActions: pollActions, usesWorker: () => Boolean(worker), feeds };
}
