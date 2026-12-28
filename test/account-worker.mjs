// JOED-156: the whole account's read worker. What it posts for a read (two
// series with fixed-width columns transferred and exact amounts cloned), for
// a copy the page already holds,
// for a failed read and for a body off the contract; and that every module
// it imports is served under the release's own path, as Workers need.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { body, close, history, point } from './fixtures/account-fixtures.mjs';

const M = await import('../public/joe/account-model.js');
// Share only the wire text. The worker still parses each response itself.
const historyText = JSON.stringify(history());

async function worker(t) {
  const posted = [];
  const workerSelf = { postMessage: (message, transfer) => posted.push({ message, transfer }) };
  const realSelf = Object.getOwnPropertyDescriptor(globalThis, 'self');
  Object.defineProperty(globalThis, 'self', { configurable: true, writable: true, value: workerSelf });
  t.after(() => { if (realSelf) Object.defineProperty(globalThis, 'self', realSelf); else delete globalThis.self; });
  // Each test starts with its own pending request and last-delivered fingerprint.
  const api = await import(`../public/joe/account-worker.js?${encodeURIComponent(t.name)}`);
  return { ...api, posted, workerSelf, send: data => workerSelf.onmessage({ data }) };
}

const answer = (t, reply) => {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(String(url));
    const { status = 200, text = '{}' } = reply;
    return { type: 'basic', status, headers: reply.headers, text: async () => text, json: async () => JSON.parse(text) };
  });
  return urls;
};

test('JOED-156 worker: a read transfers fixed-width columns and clones arbitrary-precision amounts', async t => {
  const payload = JSON.parse(historyText), amount = '9007199254740993.12345678';
  payload.points[0].account.equity.amount = amount;
  const { send, posted } = await worker(t), urls = answer(t, { text: JSON.stringify(payload) });
  await send({ read: 'account', have: null });
  assert.deepEqual(urls, ['/joe/account-history.json'], 'the board’s own route, from the worker’s release path');
  assert.equal(posted.length, 1);
  const { message, transfer } = posted[0];
  assert.deepEqual(Object.keys(message).sort(), ['evidence', 'key', 'kind', 'ms', 'reason', 'status', 'value']);
  assert.deepEqual([message.kind, message.status, message.reason], ['account', 200, null]);
  assert.ok(typeof message.key === 'string' && message.key.length > 10 && Number.isFinite(message.ms));
  for (const name of ['short', 'daily']) {
    const s = message.value[name];
    assert.equal(s.source, name);
    assert.ok(s.t instanceof Float64Array && s.v instanceof Float64Array && Array.isArray(s.u) && s.why instanceof Uint8Array, `${name}: compact columns`);
    assert.ok([s.v, s.u, s.why].every(column => column.length === s.t.length));
  }
  assert.ok(Array.isArray(message.value.daily.day) && message.value.short.day === null && Array.isArray(message.value.short.reasons));
  assert.deepEqual(transfer, M.accountTransferables(message.value), 'every fixed-width column’s buffer is handed over');
  assert.equal(new Set(transfer).size, 6);
  // What postMessage does with it: exact values are cloned while typed buffers move.
  const cloned = structuredClone(message, { transfer });
  assert.equal(message.value.short.t.length, 0, 'moved, not copied');
  const expected = M.acceptAccountHistory(payload).short.u[0];
  assert.equal(message.value.short.u[0], expected, 'BigInt amounts remain in the worker copy');
  assert.equal(cloned.value.short.u[0], expected);
});

test('JOED-156 worker: "unchanged" only for exactly the response it last sent; the key fingerprints all of it', async t => {
  const fresh = await worker(t);
  answer(t, { text: historyText });
  const first = (await fresh.readAccount(null)).message;
  assert.equal(first.kind, 'account');
  assert.equal(first.key, fresh.fingerprint(historyText), 'the response’s length and hash');
  assert.match(first.key, /^\d+:[0-9a-f]{16}$/);
  const same = await fresh.readAccount(first.key);
  assert.deepEqual([same.message.kind, same.message.key, same.transfer], ['unchanged', first.key, []]);
  assert.equal((await fresh.readAccount(null)).message.kind, 'account', 'a page that holds nothing gets the data');
  // Another worker (one started after a failure) has sent nothing: data, whatever the page holds.
  globalThis.self = { postMessage() {} };
  const other = await import('../public/joe/account-worker.js?exact-other');
  assert.equal((await other.readAccount(first.key)).message.kind, 'account');
});

test('equal text on a fresh fetch reuses the delivered key and reports the latest evidence and reason', async t => {
  const { readAccount, fingerprint } = await worker(t);
  const payload = body([point(Date.parse('2026-10-14'), '12')], []);
  const stale = fingerprint(JSON.stringify(body([], [])));
  const before = '2026-10-14T12:00:00.000Z', after = '2026-10-14T12:00:30.000Z';
  const headers = new Headers({ 'X-Joe-Server-Now': before });
  const get = t.mock.method(headers, 'get');
  const reply = { headers, get text() { return JSON.stringify(payload); } };
  const urls = answer(t, reply);
  const encode = t.mock.method(TextEncoder.prototype, 'encode');
  const { message: first } = await readAccount();
  assert.equal(first.reason, null);
  assert.equal(encode.mock.callCount(), 1);

  headers.set('X-Joe-Server-Now', after);
  headers.set('X-Joe-Feed-Reason', 'gateway_down');
  const { message, transfer } = await readAccount(first.key);
  assert.deepEqual({ ...message, ms: 0 }, { kind: 'unchanged', feed: 'account', key: first.key, evidence: 'NO_EVIDENCE', reason: 'gateway_down', ms: 0 });
  assert.deepEqual(transfer, []);
  assert.deepEqual(get.mock.calls.filter(call => call.arguments[0] === 'X-Joe-Server-Now').map(call => call.result), [before, after]);
  assert.equal(encode.mock.callCount(), 1, 'no second UTF-8 conversion');

  reply.status = 401;
  assert.equal((await readAccount(first.key)).message.evidence, 'AUTH_FAILURE');
  reply.status = 200;
  headers.delete('X-Joe-Feed-Reason');
  const recovered = (await readAccount(first.key)).message;
  assert.deepEqual([recovered.kind, recovered.evidence, recovered.reason], ['unchanged', 'NO_EVIDENCE', null]);
  assert.equal(encode.mock.callCount(), 1);
  for (const have of [null, stale]) {
    const data = await readAccount(have);
    assert.deepEqual([data.message.kind, data.message.key, data.transfer.length], ['account', first.key, 6]);
    assert.deepEqual([...data.message.value.short.v], [12]);
  }
  assert.equal(encode.mock.callCount(), 3, 'missing and stale page keys take the full path');
  assert.equal(urls.length, 6);
});

test('JOED-156 fix round 2: offsetting corrections, a zero becoming unavailable and a changed reason all send the data', async t => {
  const fresh = await worker(t);
  const base = JSON.parse(historyText);
  base.points[5].account.equity = { amount: '0', currency: 'EUR' };
  base.points[6].account = { observedAt: base.points[6].t, equity: null, cash: null, reasons: { equity: 'gateway_down', cash: 'gateway_down' } };
  const original = JSON.stringify(base), reply = { text: original };
  answer(t, reply);
  const held = (await fresh.readAccount(null)).message;
  const cases = {
    // The same sums of times and amounts: one value up, another down by as much.
    'offsetting corrections': {
      10: { equity: { amount: '27006.00', currency: 'EUR' } },
      11: { equity: { amount: '27004.50', currency: 'EUR' } },
    },
    'zero becomes unavailable': { 5: { equity: null, reasons: { equity: 'source_unavailable' } } },
    'a changed reason': { 6: { reasons: { equity: 'contract_invalid', cash: 'gateway_down' } } },
  };
  // What the page holding the original is sent: 'data' is the history with a new key.
  const seen = {}, sentAs = (m, key) => (m.kind === 'account' && m.value && (key ? m.key === key : m.key !== held.key) ? 'data' : m.kind);
  for (const [name, edits] of Object.entries(cases)) {
    const points = base.points.slice();
    for (const [i, fields] of Object.entries(edits))
      points[i] = { ...points[i], account: { ...points[i].account, ...fields } };
    reply.text = JSON.stringify({ ...base, points });
    seen[name] = sentAs((await fresh.readAccount(held.key)).message);
    // Back to the page's copy: the worker last sent the changed history, so
    // the original comes as data again, with its own key.
    reply.text = original;
    seen[`${name}, then back`] = sentAs((await fresh.readAccount(held.key)).message, held.key);
  }
  assert.deepEqual(seen, Object.fromEntries(Object.keys(cases).flatMap(name => [[name, 'data'], [`${name}, then back`, 'data']])));
});

test('JOED-156 worker: the fingerprint is 64-bit FNV-1a over the bytes, with their length', async t => {
  const W = await worker(t);
  const enc = text => new TextEncoder().encode(text);
  for (const [text, hash] of [['', 'cbf29ce484222325'], ['a', 'af63dc4c8601ec8c'], ['foobar', '85944171f73967e8']]) assert.equal(W.fnv1a64(enc(text)), hash, JSON.stringify(text));
  const reference = bytes => {
    let h = 0xcbf29ce484222325n;
    for (const b of bytes) h = ((h ^ BigInt(b)) * 0x100000001b3n) & 0xffffffffffffffffn;
    return h.toString(16).padStart(16, '0');
  };
  for (const text of ['', 'fo', '€ 985.100,10', 'ünchanged · “quoted”', '\0🌍e\u0301\ud800', historyText.slice(0, 5000)]) {
    const bytes = enc(text), hash = reference(bytes);
    assert.equal(W.fnv1a64(bytes), hash, text.slice(0, 20));
    assert.equal(W.fingerprint(text), `${bytes.length}:${hash}`, text.slice(0, 20));
  }
  assert.equal(W.fingerprint('€'), `3:${reference(enc('€'))}`, 'the length is in bytes');
  const varied = Uint8Array.from({ length: 65552 }, (_, i) => (i * 197) ^ (i >>> 8));
  for (const length of [0, 1, 2, 3, 7, 8, 15, 16, 17, 31, 32, 33, 255, 256, 257, 4095, 4096, 4097, 65535, 65536, 65537]) {
    const offset = 1 + length % 7, bytes = varied.subarray(offset, offset + length);
    assert.equal(W.fnv1a64(bytes), reference(bytes), `${length} bytes at offset ${offset}`);
  }
  for (const byte of [0, 0xff]) {
    const bytes = new Uint8Array(4097).fill(byte);
    assert.equal(W.fnv1a64(bytes), reference(bytes), `repeated byte ${byte}`);
  }
});

test('JOED-156 worker: a failed read or a body off the contract posts its reason and no columns', async t => {
  const { send, posted } = await worker(t), reply = {};
  answer(t, reply);
  for (const [status, reason] of [[401, 'auth_required'], [302, 'auth_required'], [404, 'route_not_found'], [503, 'refresh_failed']]) {
    reply.status = status;
    posted.length = 0;
    await send({ read: 'account', have: null });
    assert.deepEqual({ ...posted[0].message, ms: 0 }, { evidence: [401, 302].includes(status) ? 'AUTH_FAILURE' : 'NO_EVIDENCE', kind: 'account', status, reason, value: null, key: null, ms: 0 }, String(status));
    assert.deepEqual(posted[0].transfer, []);
  }
  reply.status = 200;
  reply.text = JSON.stringify({ ...JSON.parse(historyText), schema: 'inspr.joe.account-history.v2' });
  posted.length = 0;
  await send({ read: 'account', have: null });
  assert.deepEqual([posted[0].message.status, posted[0].message.reason, posted[0].message.value], [200, 'contract_invalid', null]);
  posted.length = 0;
  await send('poll');
  await send({ read: 'history' });
  assert.equal(posted.length, 0, 'other messages are not the account worker’s');
});

test('malformed reads never transfer columns or displace the last delivered account key', async t => {
  const { readAccount } = await worker(t);
  const original = JSON.stringify(body([], [])), reply = { text: original };
  answer(t, reply);
  const { message: { key } } = await readAccount();
  assert.ok(key);
  for (const [text, reason] of [['', 'refresh_failed'], ['{', 'refresh_failed'], ['null', 'contract_invalid'], [original.replace('.v1', '.v2'), 'contract_invalid'],
    [JSON.stringify(body([null], [])), 'contract_invalid'], [JSON.stringify(body([], [null])), 'contract_invalid']]) {
    reply.text = text;
    const { message, transfer } = await readAccount(key);
    assert.deepEqual([message.kind, message.reason, message.value, message.key, transfer], ['account', reason, null, null, []]);
  }
  reply.text = original;
  const { message, transfer } = await readAccount(key);
  assert.deepEqual([message.kind, message.key, transfer], ['unchanged', key, []]);
});

test('account worker discards a late read without replacing the last delivered fingerprint', async t => {
  const { send, posted } = await worker(t), first = Promise.withResolvers();
  const years = ['2010-01-01', '2018-05-01', '2026-10-15'];
  const points = years.map((day, i) => point(Date.parse(day), i === 1 ? null : String(i)));
  const current = body(points, [close(years[0], points[0].t, '0'), close(years[2], points[2].t, '2')]);
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(current));
  fetch.mock.mockImplementationOnce(() => first.promise);
  const old = send({ read: 'account' });
  try {
    await send({ read: 'account' });
    assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted, true);
  } finally {
    first.resolve(Response.json(body([], [])));
    await old;
  }
  assert.equal(posted.length, 1);
  const { value, key } = posted[0].message;
  assert.deepEqual([...value.short.v], [0, NaN, 2]);
  assert.deepEqual(value.daily.day, [years[0], years[2]]);
  const firstAt = Date.parse(years[0]), lastAt = Date.parse(years[2]);
  for (const series of [value.short, value.daily]) {
    const full = M.keptRange(series, lastAt);
    assert.deepEqual(full, [firstAt, lastAt]);
    assert.deepEqual(M.accountWindow(full, { range: 'All' }), full);
    assert.deepEqual(M.chartPoints(series, full, lastAt).bands, [[firstAt, lastAt]]);
    assert.equal(M.rangeChange(series, [firstAt + 1, lastAt]), null, 'no baseline across the gap');
  }
  await send({ read: 'account', have: key });
  assert.equal(posted.at(-1).message.kind, 'unchanged');
});

test('account worker retries an undelivered empty series after a transfer failure', async t => {
  const { send, posted, workerSelf, fingerprint } = await worker(t);
  const text = JSON.stringify(body([], [])), key = fingerprint(text);
  answer(t, { text });
  t.mock.method(workerSelf, 'postMessage').mock.mockImplementationOnce(() => { throw new DOMException('clone', 'DataCloneError'); });
  await send({ read: 'account' });
  assert.deepEqual([posted[0].message.reason, posted[0].message.value, posted[0].transfer], ['refresh_failed', null, []]);
  await send({ read: 'account', have: key });
  const { message, transfer } = posted[1];
  assert.equal(message.kind, 'account');
  assert.equal(message.value.short.t.length, 0);
  assert.equal(message.value.daily.t.length, 0);
  assert.equal(transfer.length, 6);
});

test('a failed transfer of a same-length correction preserves the last delivery until a successful retry', async t => {
  const { readAccount, fingerprint } = await worker(t);
  const text = amount => JSON.stringify(body([point(Date.parse('2026-10-14'), amount)], []));
  const original = text('12'), corrected = text('13'), reply = { text: original };
  assert.equal(corrected.length, original.length);
  answer(t, reply);
  const { message: { key } } = await readAccount();
  reply.text = corrected;
  const failed = await readAccount(key, message => {
    if (message.value) throw new DOMException('clone', 'DataCloneError');
  });
  assert.deepEqual([failed.message.reason, failed.message.key, failed.message.value, failed.transfer], ['refresh_failed', null, null, []]);
  reply.text = original;
  assert.equal((await readAccount(key)).message.kind, 'unchanged');
  reply.text = corrected;
  const { message, transfer } = await readAccount(key);
  assert.deepEqual([message.kind, message.key, transfer.length], ['account', fingerprint(corrected), 6]);
  assert.deepEqual([...message.value.short.v], [13]);
  assert.equal((await readAccount(message.key)).message.kind, 'unchanged');
});

test('JOED-156 worker: every module it imports is served under the release’s own path', () => {
  const server = readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  const ui = JSON.parse(server.match(/const UI_MODULES = (\[[^\]]+\]);/)[1]);
  const contracts = [...server.match(/const CONTRACT_FILES = Object\.freeze\(Object\.fromEntries\(\[([\s\S]*?)\]\.map/)[1].matchAll(/"([^"]+)"/g)].map(m => `contracts/${m[1]}`);
  const shared = ['time.mjs', 'market-calendar.json'];
  const source = name => readFileSync(new URL(name.startsWith('contracts/') || shared.includes(name) ? `../${name}` : `../public/joe/${name}`, import.meta.url), 'utf8');
  const seen = new Set(), queue = ['account-worker.js'];
  while (queue.length) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    assert.ok(ui.includes(name) || contracts.includes(name) || shared.includes(name), `${name} is served under /joe/v/<release>/`);
    if (name.endsWith('.json')) continue;
    for (const [, spec] of source(name).matchAll(/\b(?:from|import)\s*['"](\.\/[^'"]+)['"]/g)) {
      const base = name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : '';
      queue.push(new URL(spec, `http://x/${base}`).pathname.slice(1));
    }
  }
  assert.ok(seen.has('account-model.js') && seen.has('contracts/decimal.mjs') && seen.has('time.mjs'), [...seen].join(' '));
});
