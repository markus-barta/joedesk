// The fleet policy write: a reviewed paper draft of the fleet settings, sent
// to the board server's propagate route as { baseRev, config }. Board display
// settings have their own writer. The mode stays paper: a
// candidate in any other mode, or not based on the version it names, is
// refused here before any request is made.
const ROUTE = './fleet-config/propagate';
import { readJSON, boardSession } from './transport.js';

function checkDraft(baseRev, config) {
  if (!config || typeof config !== 'object' || Array.isArray(config) || config.mode !== 'paper' ||
      typeof baseRev !== 'string' || !/^fc-\d{6}$/.test(baseRev) || config.rev !== baseRev) {
    throw new Error('refused: only a paper draft of the version it names can be sent');
  }
}

// Two confirmations of the same bytes share one outcome. Never queue another
// draft behind it: the first save may have changed the revision under review.
let pending = null;
export async function sendFleetDraft(baseRev, config) {
  checkDraft(baseRev, config);
  if (boardSession.signedOut()) return { status: 401, body: null };
  let body;
  try { body = JSON.stringify({ baseRev, config }); }
  catch { return { status: 400, body: { error: 'The draft could not be encoded' } }; }
  checkDraft(baseRev, JSON.parse(body).config);
  if (pending) {
    if (pending.body === body) return pending.result;
    return { status: 409, body: { error: 'Another draft is being sent' } };
  }
  pending = { body, result: postDraft(body) };
  try { return await pending.result; }
  finally { pending = null; }
}

async function postDraft(body) {
  const epoch = boardSession.epoch();
  const controller = new AbortController();
  const unsubscribe = boardSession.subscribe(() => controller.abort());
  const leave = event => { if (!event.persisted) controller.abort(); };
  globalThis.addEventListener?.('pagehide', leave);
  try {
    const response = await readJSON(ROUTE, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'manual',
      headers: { 'content-type': 'application/json' }, body, signal: controller.signal,
    });
    if (controller.signal.aborted || epoch !== boardSession.epoch()) return { abandoned: true };
    const accepted = boardSession.accept('/joe/fleet-config.json', response);
    return { status: response.httpStatus ?? response.status, body: accepted ? response.payload ?? null : null };
  } finally {
    unsubscribe();
    globalThis.removeEventListener?.('pagehide', leave);
  }
}
