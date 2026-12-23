// Settings owns this write capability; the page facade re-exports only reads.
import { validateBoardSettings } from './board-settings-validation.js';
import { readJSON, boardSession } from './transport.js';

// A rendering error is independent of the server receipt. Keep the saved
// state, notify the other readers and surface the error to the browser.
function notify(listener) {
  try { listener(); } catch (error) { globalThis.reportError?.(error); }
}

// Non-auth failures hide the write base. Expired authentication freezes it;
// saves still require an authenticated session.
// A late read may never replace the result of a more recent save.
export function createBoardSettings({ fetcher = (...args) => fetch(...args), changed = () => {}, timeoutMs = 15000 } = {}) {
  let state = { accountStart: null, reason: 'loading' }, generation = 0, saving = false;
  const stop = boardSession.subscribe(() => {
    if (boardSession.signedOut()) { generation++; saving = false; }
  });
  const snapshot = () => structuredClone(state);
  const publish = next => { state = next; notify(changed); };
  async function request(method, value) {
    if (boardSession.signedOut()) return { ok: false, error: 'Sign-in expired. Reload to sign in.' };
    if (saving) return { ok: false, error: 'Account start is being saved.' };
    const current = ++generation;
    saving = method === 'POST';
    const failureReason = 'refresh_failed';
    try {
      // Bind the receipt to the request bytes, even if the caller reuses
      // the draft object while the POST is in flight.
      if (saving) value = structuredClone(value);
      const response = await readJSON('./board-settings.json', { method, credentials: 'same-origin',
        ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) } : {}) }, { fetcher, timeoutMs });
      if (current !== generation) return { ok: false, abandoned: method === 'POST', error: 'A newer request replaced this read.' };
      if (!boardSession.accept('/joe/board-settings.json', response)) return { ok: false, error: 'Sign-in expired. Reload to sign in.' };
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
      }
      return { ok: true };
    } catch (error) {
      if (current !== generation) return { ok: false, abandoned: method === 'POST' };
      if (boardSession.accepting()) publish({ accountStart: null, reason: failureReason });
      return { ok: false, error: error.message || 'Account start could not be saved.' };
    } finally { if (current === generation) saving = false; }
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
