// History and the closed-trade record are the board's largest reads (up to
// 8 MiB each). They are fetched, parsed and validated here, off the page's
// main thread, through the same acceptRead boundary; the page receives typed
// columns by transfer, never a copy. The page starts this worker under its
// release's own path, so the imports below resolve to that same release.
import { CONTRACTS } from './contracts/index.mjs';
import { CONTINUITY_CAP, validContinuity } from './history-continuity.js';
import { toColumns, transferables, sessionCloses, DESK_IDS } from './history-model.js';
import { indexResults, transferables as resultsTransferables } from './results-model.js';
import { acceptFeedRead, readJSON, documentRegressed } from './transport.js';

const previous = { history: null, results: null };
const pending = new Map(), continuityUrl = '/joe/history-continuity.json';
let frozen = false;

// Document outcome is independent of the page's permanent expiry latch.
function outcome(res, accepted) {
  return { state: res.auth === true ? 'auth' : accepted.reason ? 'error' : 'ok',
    evidence: res.evidence, auth: res.auth, reason: accepted.reason ?? null,
    document: accepted.value ? { seq: accepted.value.seq, receivedAt: accepted.value.receivedAt } : null };
}
const sidecarOutcome = res => ({ evidence: res.evidence, state: res.auth === true ? 'auth' : res.status === 200 ? 'ok' : 'error',
  auth: res.auth, reason: res.auth === true ? 'auth_required' : res.reason ?? (res.status === 200 ? null : res.status === 404 ? 'route_not_found' : 'refresh_failed') });
async function read(url, signal) {
  const res = await readJSON(url, { signal }, { text: true });
  if (url === continuityUrl && res.status === 200 && (typeof res.text !== 'string' || res.text.length > CONTINUITY_CAP ||
      new TextEncoder().encode(res.text).length > CONTINUITY_CAP || !validContinuity(res.payload))) {
    return { status: 0, evidence: res.evidence, auth: res.auth, reason: 'contract_invalid' };
  }
  const reason = res.headers?.get('X-Joe-Feed-Reason') ?? (res.status === 200 ? undefined : res.payload?.reason);
  return { ...res, reason: reason == null || typeof reason === 'string' ? reason : 'contract_invalid',
    generatedAdvancedAt: res.headers?.get('X-Joe-Generated-Advanced-At') ?? undefined };
}

// The server's time when this message leaves: its stamp plus the time spent here.
function clockNow(res) {
  if (!res.clock) return null;
  const now = new Date(Date.parse(res.clock.at) + performance.now() - res.at);
  return Number.isFinite(now.getTime()) ? { at: now.toISOString(), precise: res.clock.precise } : null;
}

function historyData(value, provenance) {
  const meta = { schema: value.schema, seq: value.seq, generatedAt: value.generatedAt, receivedAt: value.receivedAt,
    sizeBytes: value.sizeBytes, compactedThrough: value.compactedThrough ?? null, reason: value.reason ?? null, points: value.points.length };
  const columns = toColumns(value.points, provenance, value.seq);
  const closes = Object.fromEntries(DESK_IDS.map(id => [id, sessionCloses(columns, id, 'totalPnl', 9)]));
  return { meta, columns, closes };
}

const blocked = feed => self.postMessage({ kind: 'blocked', feed });
async function poll(kind) {
  pending.get(kind)?.abort();
  const started = performance.now(), url = `/joe/${kind}.json`;
  const request = new AbortController(), startedFrozen = frozen;
  pending.set(kind, request);
  const [res, sidecar] = await Promise.all([read(url, request.signal), kind === 'history' ? read(continuityUrl, request.signal) : null]);
  const current = pending.get(kind) === request;
  if (current) pending.delete(kind);
  // Explicit refreshes still read while frozen, but never publish a document.
  if (frozen || startedFrozen) return current && blocked(kind);
  // Only the latest poll per feed owns its reply and cache. Native auth
  // refusals still reach the page even if another poll has since started.
  const refused = res.auth === true || sidecar?.auth === true;
  if (!current && !refused) return;
  const auth = { [url]: res.auth }, status = {};
  if (sidecar) {
    auth[continuityUrl] = sidecar.auth;
    status[continuityUrl] = sidecarOutcome(sidecar);
  }
  if (refused) {
    status[url] = outcome(res, { reason: res.auth ? 'auth_required' : 'refresh_failed' });
    self.postMessage({ kind: 'blocked', feed: kind, auth, status });
    return;
  }

  const prior = previous[kind];
  const send = (accepted, valid, same) => {
    status[url] = outcome(res, accepted);
    const value = accepted.value;
    const message = { kind, status, valid, auth, reason: accepted.reason ?? null };
    let transfer;
    if (!value) message[kind === 'history' ? 'meta' : 'index'] = null;
    else {
      if (kind === 'results') message.generatedAdvancedAt = accepted.generatedAdvancedAt;
      if (same) { message.kind = 'unchanged'; message.feed = kind; }
      else if (kind === 'history') {
        Object.assign(message, historyData(value, sidecar.status === 200 ? sidecar.payload : null));
        transfer = transferables(message.columns);
      } else {
        message.index = indexResults(value);
        transfer = resultsTransferables(message.index);
      }
    }
    // The page also compares this stamp with the receipt to decide if it can
    // show an age. Conversion or a slow sidecar must not erase a rollback.
    const rollback = kind === 'history' && accepted.reason === 'clock_regressed' &&
      res.clock?.precise && value && res.clock.at < value.receivedAt;
    self.postMessage({ ...message, clock: rollback ? res.clock : clockNow(res), ms: performance.now() - started }, transfer);
  };

  try {
    let accepted = acceptFeedRead(kind, res, prior);
    if (documentRegressed(prior?.value, accepted.value)) accepted = { ...prior, reason: 'sequence_replayed' };
    if (!accepted.value || accepted.value !== res.payload) {
      // The page already owns the last good columns and their gap evidence.
      send(accepted, res.status !== 200, true);
      return;
    }
    // Equal receipts and lengths can hide corrected neighbours or new daily
    // closes. Compare the exact read texts, never stringify untrusted sidecars.
    const text = res.text.length <= CONTRACTS.limits[kind] ? res.text : null;
    const continuity = sidecar?.status === 200 ? sidecar.text : null;
    const same = text != null && text === prior?.text && continuity === prior.continuity && accepted.reason === prior.reason;
    send(accepted, true, same);
    // Keep only the receipt for replay checks alongside the bounded text.
    previous[kind] = { ...accepted, value: status[url].document, text, continuity };
  } catch {
    // A failed conversion or transfer must settle the page's pending read
    // without advancing the receipt or suppressing a retry of the same data.
    send({ ...prior, reason: 'refresh_failed' }, false, true);
  }
}

self.onmessage = ({ data }) => {
  if (typeof data?.frozen === 'boolean') {
    frozen = data.frozen;
    if (frozen) {
      for (const [kind, request] of pending) {
        request.abort();
        blocked(kind);
      }
      pending.clear();
    }
    return;
  }
  if (data === 'poll') return poll('history');
  if (data === 'results') return poll('results');
};
