import assert from 'node:assert/strict';
import { test } from 'node:test';
import { valid } from './fixtures/account-fixtures.mjs';
import { emptyContinuity } from '../public/joe/history-continuity.js';

// Walk the outgoing views independently of both models' transfer lists.
function viewBuffers(value, sizes = new Map()) {
  if (ArrayBuffer.isView(value)) sizes.set(value.buffer, value.buffer.byteLength);
  else if (value && typeof value === 'object') {
    const children = value instanceof Map || value instanceof Set ? value : Object.values(value);
    for (const child of children) viewBuffers(child, sizes);
  }
  return sizes;
}

async function readTwice(t, feed, payload) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'self'), replies = [];
  t.after(() => { if (prior) Object.defineProperty(globalThis, 'self', prior); else delete globalThis.self; });
  globalThis.self = { postMessage(message, transfer = []) {
    const buffers = viewBuffers(message.columns ?? message.index);
    const reply = { buffers, sent: [...transfer], before: structuredClone(message) };
    replies.push(reply);
    reply.received = structuredClone(message, { transfer });
  } };
  const reads = { [`/joe/${feed}.json`]: payload, '/joe/history-continuity.json': emptyContinuity(payload.seq) };
  t.mock.method(globalThis, 'fetch', url => Response.json(reads[url]));
  await import(`../public/joe/history-worker.js?${encodeURIComponent(t.name)}`);

  // The worker catches postMessage errors and can send a fallback. Assert outside it.
  async function read(kind) {
    await self.onmessage({ data: feed === 'history' ? 'poll' : 'results' });
    assert.equal(replies.length, 1, `expected one ${kind} reply`);
    const reply = replies.shift();
    assert.equal(reply.received.kind, kind);
    assert.equal(reply.received.reason, null);
    assert.equal(reply.received.valid, true);
    assert.deepEqual(reply.received, reply.before);
    return reply;
  }

  const { buffers, sent, received } = await read(feed);
  assert.ok(buffers.size > 0);
  const transferred = new Set(sent);
  assert.equal(transferred.size, sent.length, 'duplicate transfer');
  assert.equal(transferred.size, buffers.size, 'one transfer per distinct backing buffer');
  for (const [buffer, bytes] of buffers) {
    assert.ok(transferred.has(buffer), 'transfer must reference the original backing buffer');
    assert.ok(bytes > 0);
    assert.equal(buffer.detached, true);
  }

  const repeat = await read('unchanged');
  assert.equal(repeat.received.feed, feed);
  assert.equal(repeat.sent.length, 0);
  for (const key of ['columns', 'meta', 'closes', 'index'])
    assert.ok(!Object.hasOwn(repeat.received, key), `unchanged reply included ${key}`);
  return received;
}

// The final decimal place would be lost in a floating-point drawing coordinate.
const equity = '1000000000.00000001', exact = 100_000_000_000_000_001n;

test('Paper board worker transfers: History moves all typed columns once across identical reads', async t => {
  const history = structuredClone(valid.history);
  history.points[0].desks.j.money.equity.amount = equity;
  history.points[0].totals.equity.amount = '1000010000.00000001'; // Includes the other two €5,000 desks.
  const { columns } = await readTwice(t, 'history', history);
  assert.equal(columns.desks.j.equityUnits[0], exact);
});

test('Paper board worker transfers: Results moves all typed index buffers once across identical reads', async t => {
  const results = structuredClone(valid.results);
  results.days[0].desks.j.equityClose.amount = equity;
  const { index } = await readTwice(t, 'results', results);
  assert.equal(index.close.amount[0], exact);
});
