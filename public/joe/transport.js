// All JSON reads use this boundary, on the page and in workers. Authentication
// evidence is separate from a bad document or an unavailable board server.
import { CONTRACTS, REASONS } from './contracts/index.mjs';
import { acceptRead } from './contracts/read.mjs';
import { validInstant } from './contracts/schema-validator.mjs';

export const AUTH_FAILURE = 'AUTH_FAILURE';
export const AUTHENTICATED = 'AUTHENTICATED';
export const NO_EVIDENCE = 'NO_EVIDENCE';
const AUTH = new Set([301, 302, 303, 307, 308, 401, 403]);

// Revision 12 validates the document. Check the additional receipt and
// progress metadata before replacing any cached value or clock.
function validReadMetadata(kind, { payload, receivedAt, generatedAdvancedAt, gatewayProgress }) {
  if (receivedAt != null && (!validInstant(receivedAt) || (payload.receivedAt && receivedAt !== payload.receivedAt))) return false;
  if (kind === 'data' && generatedAdvancedAt === null) return false;
  if (generatedAdvancedAt != null && (!validInstant(generatedAdvancedAt) || generatedAdvancedAt > payload.receivedAt)) return false;
  if (gatewayProgress == null) return true;
  const { checkedAt, advancedAt, initialAgeMs } = gatewayProgress;
  return validInstant(advancedAt) && advancedAt <= payload.receivedAt &&
    validInstant(checkedAt) && checkedAt <= payload.generatedAt &&
    Number.isSafeInteger(initialAgeMs) && initialAgeMs >= 0 &&
    initialAgeMs <= Date.parse(payload.generatedAt) - Date.parse(checkedAt);
}

export function acceptFeedRead(kind, response, previous = null) {
  const read = acceptRead(kind, response ?? {}, previous);
  if (response?.redirected || AUTH.has(response?.status)) return read;
  const accepted = response?.status === 200 && read.value != null && read.value === response.payload;
  if ((response?.reason != null && !REASONS.includes(response.reason)) || (accepted && !validReadMetadata(kind, response))) {
    return { ...previous, value: previous?.value ?? null, reason: 'contract_invalid' };
  }
  return read;
}

export const acceptStateData = data => acceptFeedRead('data', data.value != null
  ? { status: 200, payload: data.value, receivedAt: data.receivedAt ?? data.value.receivedAt,
    generatedAdvancedAt: data.generatedAdvancedAt, gatewayProgress: data.gatewayProgress, reason: data.reason }
  : { status: 503, reason: data.reason ?? 'contract_invalid' });

// The endpoint owns validation; a parsed 200 alone never proves sign-in.
function validBody(url, response) {
  const path = new URL(url, 'https://board/joe/').pathname, body = response.payload;
  if (path === '/joe/state.json') {
    const data = body?.feeds?.data;
    if (data?.value === null) return REASONS.includes(data.reason);
    if (!data?.value) return false;
    return acceptStateData(data).value === data.value;
  }
  return false;
}

export function classifyResponse(url, response = {}) {
  if (!response || response.crossedOrigin) return NO_EVIDENCE;
  if (response.auth === true || AUTH.has(response.status)) return AUTH_FAILURE;
  if (!Number.isInteger(response.status) || response.status < 200 || response.status >= 300) return NO_EVIDENCE;
  try { return validBody(url, response) ? AUTHENTICATED : NO_EVIDENCE; }
  catch { return NO_EVIDENCE; }
}

const HTML = /^\s*(?:<!doctype\s+html\b|<!--|<\/?[a-z][\w:-]*(?:\s|\/?>))/i;
export function serverClock(headers) {
  if (typeof headers?.get !== 'function') return null;
  const own = headers.get('X-Joe-Server-Now');
  if (validInstant(own)) return { at: own, precise: true };
  // Require a real HTTP date. Date.parse also normalizes impossible dates
  // and accepts bare numbers and local times.
  const date = headers.get('Date');
  if (typeof date !== 'string' || date.length !== 29) return null;
  const instant = new Date(date);
  return instant.toUTCString() === date ? { at: instant.toISOString(), precise: false } : null;
}

export async function readJSON(url, init = {}, { text = false, fetcher = (...args) => fetch(...args), timeoutMs = 15000 } = {}) {
  const signal = init.signal;
  if (signal?.aborted) return { status: 0, evidence: NO_EVIDENCE };
  const controller = new AbortController();
  let timer, abort, clock = null, at, timedOut = false;
  try {
    const result = await Promise.race([
      // Bound the entire read, even if the body reader ignores cancellation.
      new Promise((_, reject) => {
        abort = () => { reject(new Error('Read aborted')); controller.abort(); };
        signal?.addEventListener('abort', abort, { once: true });
        timer = setTimeout(() => { timedOut = true; abort(); }, timeoutMs);
      }),
      (async () => {
        const response = await fetcher(url, { cache: 'no-store', credentials: 'same-origin', ...init, redirect: 'manual', signal: controller.signal });
        if (controller.signal.aborted) return { status: 0 };
        at = performance.now();
        const crossedOrigin = response.redirected && response.url && new URL(response.url).origin !== new URL(url, globalThis.location?.href ?? import.meta.url).origin;
        if (crossedOrigin) return { status: 0, crossedOrigin: true, clock, at };
        clock = serverClock(response.headers);
        if (response.type === 'opaqueredirect') return { status: 302, redirected: true, auth: true, clock, at };
        if (AUTH.has(response.status)) return { status: response.status, auth: true, clock, at };
        if (response.status === 304) return { status: 304, headers: response.headers, auth: false, clock, at };
        const ok = response.status >= 200 && response.status < 300;
        // A proxy's 5xx HTML error remains a server failure. Successful HTML
        // instead of the requested JSON is the sign-in page.
        if (ok && /\b(?:text\/html|application\/xhtml\+xml)\b/i.test(response.headers?.get('Content-Type') ?? ''))
          return { status: 401, auth: true, clock, at };
        let payload = null, body;
        try {
          if (typeof response.text === 'function') {
            body = await response.text();
            if (controller.signal.aborted) return { status: 0 };
            if (ok && HTML.test(body)) return { status: 401, auth: true, clock, at };
            payload = JSON.parse(body);
          } else {
            payload = await response.json();
            if (controller.signal.aborted) return { status: 0 };
            if (text) body = JSON.stringify(payload);
          }
        } catch { if (ok) return { status: 0, httpStatus: response.status, clock, at }; }
        return { status: response.status, payload, ...(text ? { text: body } : {}), headers: response.headers,
          ...(ok ? { auth: false } : {}), clock, at };
      })(),
    ]);
    const evidence = result.auth === true ? AUTH_FAILURE : NO_EVIDENCE;
    return { ...result, evidence };
  } catch { return { status: 0, evidence: NO_EVIDENCE, clock, at, ...(timedOut ? { timedOut: true } : {}) }; }
  finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export const readFailure = ({ auth, status }) => auth ? 'auth_required' : status === 404 ? 'route_not_found' : 'refresh_failed';

// Check generation order only between full Board snapshots. History and
// Results reads can carry corrections or just worker metadata.
const isBoardSnapshot = doc => doc.schema === CONTRACTS.contracts.data && Array.isArray(doc.desks) &&
  Number.isSafeInteger(doc.seq) && validInstant(doc.receivedAt) && validInstant(doc.generatedAt);

// Compare validated documents independently of the server's failure label.
// A sequence_replayed header can accompany useful last-good data on a cold read.
export const documentRegressed = (retained, incoming) => Boolean(retained && incoming &&
  (incoming.seq < retained.seq || Date.parse(incoming.receivedAt) < Date.parse(retained.receivedAt) ||
    (isBoardSnapshot(retained) && isBoardSnapshot(incoming) && incoming.generatedAt < retained.generatedAt)));

// Expiry is a page-lifetime latch. Only a new document creates a live session.
export function createBoardSession() {
  const listeners = new Set();
  let frozen = false, epoch = 0;
  const session = {
    signedOut: () => frozen,
    epoch: () => epoch,
    accepting: () => !frozen,
    observe(_key, response = {}) {
      if (!frozen && response && !response.crossedOrigin && (response.auth === true || AUTH.has(response.status) || response.evidence === AUTH_FAILURE)) {
        frozen = true; epoch++;
        for (const listener of listeners) listener();
      }
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    accept(key, response) { session.observe(key, response); return !frozen; },
  };
  return session;
}
export const boardSession = createBoardSession();

export const PROBE_RELOAD_KEY = 'joe-auth-probe-reloads-v1';
const RELOAD_WINDOW_MS = 10 * 60 * 1000;
// One normal, validated protected read. This never accepts data into a store.
export function startAuthProbe(session, {
  read = signal => readJSON('/joe/state.json', { signal }),
  reload = () => globalThis.location.reload(),
  storage = () => globalThis.sessionStorage,
  now = () => Date.now(),
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = id => clearTimeout(id),
} = {}) {
  let timer = null, stopped = false, paused = false, pending = null, delay = 30000, pageReloads = 0, storageFailed = false;
  const history = () => {
    if (storageFailed) return null;
    try {
      const value = JSON.parse(storage().getItem(PROBE_RELOAD_KEY) ?? '[]');
      if (!Array.isArray(value) || value.some(at => !Number.isFinite(at))) throw new Error('Invalid reload history');
      return value.filter(at => at > now() - RELOAD_WINDOW_MS);
    } catch { storageFailed = true; return null; }
  };
  const allowed = entries => entries === null ? pageReloads < 1 : entries.length < 3;
  const arm = () => {
    if (stopped || paused || pending || timer !== null || !session.signedOut()) return;
    if (!allowed(history())) { stopped = true; return; }
    timer = schedule(probe, delay);
  };
  async function probe() {
    timer = null;
    if (stopped || paused || pending || !session.signedOut()) return;
    pending = new AbortController();
    try {
      const response = await read(pending.signal);
      if (stopped || paused || pending.signal.aborted) return;
      if (classifyResponse('/joe/state.json', response) === AUTHENTICATED) {
        const entries = history();
        if (!allowed(entries)) { stopped = true; return; }
        if (entries !== null) {
          try { storage().setItem(PROBE_RELOAD_KEY, JSON.stringify([...entries, now()])); }
          catch { storageFailed = true; if (pageReloads >= 1) { stopped = true; return; } }
        }
        pageReloads++;
        stopped = true;
        reload();
        return;
      }
    } catch { /* Network/storage/reload failure leaves the marked document. */ }
    finally {
      pending = null;
      if (!stopped && !paused) {
        delay = Math.min(delay * 2, 120000);
        arm();
      }
    }
  }
  const unsubscribe = session.subscribe(arm);
  arm();
  // A cached document keeps its subscription, backoff and reload guard. Only
  // disposal is permanent; neither resume nor a late read can undo it.
  const pause = () => {
    paused = true;
    pending?.abort();
    if (timer !== null) cancel(timer);
    timer = null;
  };
  return Object.assign(() => { stopped = true; pause(); unsubscribe(); }, {
    pause,
    resume() { paused = false; arm(); },
  });
}
