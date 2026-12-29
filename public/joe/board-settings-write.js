// Settings owns this write capability; the page facade re-exports only reads.
import { validateBoardSettings } from './board-settings-validation.js';
import { readJSON, boardSession } from './transport.js';

const CHANGED = 'changed';

// A rendering error is independent of the server receipt. Keep the saved
// state, notify the other readers and surface the error to the browser.
function notify(listener) {
  try { listener(); } catch (error) { globalThis.reportError?.(error); }
}

// Non-auth failures hide the write base. Expired authentication freezes it;
// saves still require an authenticated session.
// A late read may never replace the result of a more recent save.
export function createBoardSettings({ fetcher = (...args) => fetch(...args), changed = () => {}, timeoutMs = 15000 } = {}) {
  let state = { accountStart: null, reason: 'loading' }, generation = 0, activeMethod = null;
  const page = globalThis.window;
  let channel, pendingRefresh = false;
  const unsubscribe = boardSession.subscribe(() => {
    if (boardSession.signedOut()) stop();
  });

  // One channel per active board. BroadcastChannel excludes the sending
  // object. A hint from another window can only prompt our own validated GET.
  function recheck() {
    if (!channel || page.document.visibilityState !== 'visible' || boardSession.signedOut()) return;
    if (activeMethod) pendingRefresh = true;
    else void request('GET');
  }
  function connect() {
    try {
      const peer = new page.BroadcastChannel('joedesk-board-settings');
      channel = peer;
      peer.onmessage = event => {
        if (channel === peer && event.data === CHANGED) recheck();
      };
    } catch { disconnect(); }
  }
  function disconnect() {
    const peer = channel;
    channel = null;
    pendingRefresh = false;
    if (!peer) return;
    try { peer.onmessage = null; } catch { /* the listener setter may have failed */ }
    try { peer.close(); } catch { /* detached above */ }
  }
  function hide(event) {
    if (!event.persisted) return stop();
    disconnect();
    if (activeMethod === 'GET') { generation++; activeMethod = null; }
  }
  function show(event) {
    if (event.persisted && !channel) connect();
  }
  function stop() {
    unsubscribe();
    generation++;
    activeMethod = null;
    disconnect();
    page?.removeEventListener?.('pagehide', hide);
    page?.removeEventListener?.('pageshow', show);
  }

  const snapshot = () => structuredClone(state);
  const publish = next => { state = next; notify(changed); };
  async function request(method, value) {
    if (boardSession.signedOut()) return { ok: false, error: 'Sign-in expired. Reload to sign in.' };
    if (activeMethod === 'POST') return { ok: false, error: 'Account start is being saved.' };
    // The privacy stub imports this module but never starts Settings.
    if (channel === undefined && page?.document) {
      connect();
      if (channel) {
        page.addEventListener('pagehide', hide);
        page.addEventListener('pageshow', show);
      }
    }
    const current = ++generation;
    activeMethod = method;
    pendingRefresh = false;
    const failureReason = 'refresh_failed';
    try {
      // Bind the receipt to the request bytes, even if the caller reuses
      // the draft object while the POST is in flight.
      if (method === 'POST') value = structuredClone(value);
      const response = await readJSON('./board-settings.json', { method, credentials: 'same-origin',
        ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) } : {}) }, { fetcher, timeoutMs });
      if (current !== generation) return { ok: false, abandoned: method === 'POST', error: 'A newer request replaced this read.' };
      // Honour expiry even on a read that predates a new notification.
      if (!boardSession.accept('/joe/board-settings.json', response)) return { ok: false, error: 'Sign-in expired. Reload to sign in.' };
      if (method === 'GET' && pendingRefresh) return { ok: false, error: 'A newer request replaced this read.' };
      if (response.timedOut) throw new Error('Account start request timed out. Refresh before retrying.');
      const body = response.payload;
      const settings = { accountStart: body?.accountStart };
      if (response.status !== 200 || validateBoardSettings(settings) || !['missing', 'invalid', 'unreadable', 'unset', null].includes(body.reason)) {
        throw new Error(response.status !== 200 && typeof body?.error === 'string' ? body.error : 'Account start could not be checked.');
      }
      if ((body.reason === null) !== (settings.accountStart !== null)) {
        throw new Error('Account start could not be checked.');
      }
      if (method === 'POST' && (body.ok !== true || (value.accountStart === null ? body.reason !== 'unset' :
        settings.accountStart?.amountEur !== value.accountStart.amountEur || settings.accountStart?.date !== value.accountStart.date))) throw new Error('The saved account start could not be confirmed. Refresh before retrying.');
      if (current === generation) {
        publish({ accountStart: settings.accountStart && { ...settings.accountStart }, reason: body.reason });
        if (method === 'POST') {
          try { channel?.postMessage(CHANGED); } catch { /* other windows still refresh on focus and visibility */ }
        }
      }
      return { ok: true };
    } catch (error) {
      if (current !== generation) return { ok: false, abandoned: method === 'POST' };
      if (boardSession.accepting()) publish({ accountStart: null, reason: failureReason });
      return { ok: false, error: error.message || 'Account start could not be saved.' };
    } finally {
      if (current === generation) {
        activeMethod = null;
        // A burst during a read or a save needs just one trailing read.
        if (pendingRefresh) { pendingRefresh = false; recheck(); }
      }
    }
  }
  return { snapshot, stop, accountStart: () => snapshot().accountStart,
    refresh: () => request('GET'),
    save: value => {
      const error = validateBoardSettings(value);
      return error ? Promise.resolve({ ok: false, error }) : request('POST', value);
    } };
}

const listeners = new Set();
const settings = createBoardSettings({ changed: () => { for (const listener of listeners) notify(listener); } });
export const accountStart = () => settings.accountStart();
export const boardSettingsState = () => settings.snapshot();
export const refreshBoardSettings = () => settings.refresh();
export const saveBoardSettings = value => settings.save(value);
export const onBoardSettingsChange = callback => {
  listeners.add(callback);
  return () => listeners.delete(callback);
};
