// The whole account's history (snapshots and daily closes) is fetched,
// parsed and checked here, off the page's main thread, through the same
// acceptance as on the page (acceptAccountHistory); the page receives the
// fixed-width columns by transfer and exact BigInt amounts by clone. The page
// starts this worker
// under its release's own path (as history-worker.js), so the imports below
// resolve to that same release.
//
// Message in: { read: 'account', have }: have is the key of the history the
// page holds (or null). Messages out:
//   { kind: 'account', status, reason, value, key, ms }: value holds the two
//     series (null when the read failed, with its reason);
//   { kind: 'unchanged', feed: 'account', reason, key, ms }: same columns,
//     but the server clock and feed diagnostic can change between reads.
// The key fingerprints the complete response (its length in bytes and a
// 64-bit FNV-1a hash of them): every time, amount, reason and day of both
// stores. "unchanged" needs more than a matching key: the response must be
// exactly the one this worker last sent the page.
import { acceptAccountHistory, accountTransferables } from './account-model.js';
import { readJSON, readFailure } from './transport.js';

// 64-bit FNV-1a over bytes, in two 32-bit words (exact without BigInt):
// hash ^= byte, then hash *= 2^40 + 0x1b3, modulo 2^64.
export function fnv1a64(bytes) {
  let lo = 0x84222325, hi = 0xcbf29ce4;
  for (let i = 0; i < bytes.length; i++) {
    lo ^= bytes[i];
    // Multiply the low word in 16-bit halves to recover the carry that
    // imul drops. The 2^40 term contributes only lo << 8 to the high word.
    const r0 = (lo & 0xffff) * 0x1b3, r1 = (lo >>> 16) * 0x1b3 + (r0 >>> 16);
    hi = (Math.imul(hi, 0x1b3) + (r1 >>> 16) + (lo << 8)) | 0;
    lo = Math.imul(lo, 0x1b3);
  }
  return [hi, lo].map(word => (word >>> 0).toString(16).padStart(8, '0')).join('');
}
// The response's fingerprint: its length in bytes and their hash.
export function fingerprint(text) {
  const bytes = new TextEncoder().encode(text);
  return `${bytes.length}:${fnv1a64(bytes)}`;
}
// The response last sent to the page with its data, to confirm "unchanged".
let sent = null, pending = null;

export async function readAccount(have = null, post = null) {
  pending?.abort();
  const request = new AbortController(), started = performance.now();
  pending = request;
  const res = await readJSON('/joe/account-history.json', { signal: request.signal }, { text: true });
  if (pending === request) pending = null;
  // A superseded read cannot replace the page's columns or the worker's
  // fingerprint. An authentication refusal still belongs to the session.
  if (post && request.signal.aborted && !res.auth) return;
  const reply = (fields, transfer = []) => {
    const message = { evidence: res.evidence, ...fields, ms: performance.now() - started };
    post?.(message, transfer);
    if (message.value && !request.signal.aborted) sent = { key: message.key, text: res.text };
    return { message, transfer };
  };
  const failed = (status, reason) => reply({ kind: 'account', status, reason, value: null, key: null });
  if (res.status !== 200) return failed(res.status, readFailure(res));
  const unchanged = sent !== null && have === sent.key && sent.text === res.text;
  const key = unchanged ? sent.key : fingerprint(res.text);
  const reason = res.headers?.get('X-Joe-Feed-Reason') ?? null;
  let value;
  if (!unchanged) {
    try { value = acceptAccountHistory(res.payload); }
    catch { return failed(200, 'contract_invalid'); }
  }
  try {
    return unchanged ? reply({ kind: 'unchanged', feed: 'account', reason, key })
      : reply({ kind: 'account', status: 200, reason, value, key }, accountTransferables(value));
  } catch {
    // A failed clone/transfer leaves the page holding its previous series.
    return failed(0, 'refresh_failed');
  }
}

self.onmessage = async ({ data }) => {
  if (data?.read !== 'account') return;
  await readAccount(typeof data.have === 'string' ? data.have : null, (message, transfer) => self.postMessage(message, transfer));
};
