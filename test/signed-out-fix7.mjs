import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { on, once } from 'node:events';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';
import { MessageChannel, Worker as NodeWorker, parentPort, workerData } from 'node:worker_threads';
import { htmlDocument } from './fixtures/preview-dom.mjs';
// Replay the production modules under repair, without another checkout.
if (process.env.JOED_FIX7_BASELINE) {
  const sources = new Map();
  registerHooks({ load(url, context, next) {
    const name = new URL(url).pathname.split('/').at(-1);
    if (url.startsWith('file:') && url.includes('/public/joe/') && ['feed.js', 'history-worker.js', 'transport.js'].includes(name)) {
      if (!sources.has(name)) sources.set(name, execFileSync('git', ['show', `${process.env.JOED_FIX7_BASELINE}:public/joe/${name}`], { encoding: 'utf8' }));
      return { format: 'module', source: sources.get(name), shortCircuit: true };
    }
    return next(url, context);
  } });
}
const { createFeed } = await import('../public/joe/feed.js');
const { createBoardSession } = await import('../public/joe/transport.js');
const { createBoardFreeze } = await import('../public/joe/presentation.js');
const indexHtml = readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8');
const valid = JSON.parse(readFileSync(new URL('../fixtures/valid.json', import.meta.url)));

// Keep the handshake and all replies on the board's own port. The next
// module gets a fresh ordering floor and frozen latch only after close.
async function serveBoards() {
  const fetch = globalThis.fetch;
  const messageError = error => { throw error; };
  for await (const [{ port, board }] of on(parentPort, 'message')) {
    const closed = once(port, 'close'), requests = new Map();
    let serial = 0;
    globalThis.self = { postMessage: (data, transfer) => port.postMessage(data, transfer) };
    globalThis.fetch = url => new Promise(resolve => {
      const id = ++serial;
      requests.set(id, resolve);
      port.postMessage({ request: id, url: String(url) });
    });
    const receive = data => {
      if (data.response) {
        requests.get(data.response)(new Response(data.body, { status: data.status, headers: data.headers }));
        requests.delete(data.response);
      } else self.onmessage({ data });
    };
    try {
      await import(`../public/joe/history-worker.js?board=${board}`);
      port.on('message', receive);
      port.on('messageerror', messageError);
      port.postMessage('ready');
      await closed;
      // Local port close can precede a thread's error/exit. Report a live
      // peer closing separately, tagged in case the next board has started.
      parentPort.postMessage({ closed: board });
    } finally {
      port.off('message', receive);
      port.off('messageerror', messageError);
      port.close();
      requests.clear();
      globalThis.fetch = fetch;
      delete globalThis.self;
    }
  }
}

// A loaded CI host can take nearly a second to start the thread. Stay well
// below the feed's 30 s page fallback, which can independently pass these tests.
const WORKER_TIMEOUT_MS = 5000;
function workerFixture() {
  let thread, broken, pending, sequence = 0;
  const fail = error => {
    broken ??= error;
    pending?.reject(broken);
  };
  const exited = code => fail(new Error(`thread exited early (code ${code})`));
  after(async () => {
    if (!thread) return;
    thread.off('exit', exited);
    try { await thread.terminate(); }
    finally { thread.off('error', fail); thread.off('messageerror', fail); }
  });

  // Only one operation is in flight. Once the thread stops responding,
  // never give a later board another deadline or reuse its global self.
  async function wait(kind, phase, run) {
    const label = `${kind} worker ${phase}`;
    if (broken) throw new Error(`${label}: shared thread unavailable after ${broken.message}`, { cause: broken });
    pending = Promise.withResolvers();
    const timer = setTimeout(() => fail(new Error(`timed out after ${WORKER_TIMEOUT_MS} ms`)), WORKER_TIMEOUT_MS);
    try {
      return await Promise.race([pending.promise, run()]);
    } catch (cause) {
      const error = new Error(`${label}: ${cause.message}`, { cause });
      if (broken === cause) broken = error;
      throw error;
    } finally {
      clearTimeout(timer);
      pending = undefined;
    }
  }

  function connect(t, kind, receive) {
    return wait(kind, 'ready', async () => {
      if (!thread) {
        thread = new NodeWorker(new URL(import.meta.url), { workerData: 'fix7' });
        thread.on('error', fail).on('messageerror', fail).on('exit', exited);
      }
      const { port1: port, port2 } = new MessageChannel();
      const board = ++sequence, lifetime = new AbortController();
      const premature = ({ closed }) => {
        if (closed === board) fail(new Error('board port closed prematurely'));
      };
      const message = data => {
        try { receive(data); } catch (error) { fail(error); }
      };
      const close = () => {
        if (lifetime.signal.aborted) return;
        lifetime.abort();
        thread.off('message', premature);
        port.off('messageerror', fail);
        port.off('message', message);
        port.close();
      };
      t.after(close);
      thread.on('message', premature);
      port.on('messageerror', fail);
      try { thread.postMessage({ port: port2, board }, [port2]); }
      catch (error) { port2.close(); throw error; }
      assert.deepEqual(await once(port, 'message', { signal: lifetime.signal }), ['ready']);
      port.on('message', message);
      return { port, close, wait: (phase, run) => wait(kind, phase, run) };
    });
  }
  return (t, kind, options) => createBoard(t, kind, connect, options);
}

async function createBoard(t, kind, connect, { cold = false, mode = 'worker' } = {}) {
  const path = `/joe/${kind}.json`, sidecar = '/joe/history-continuity.json';
  const session = createBoardSession(), messages = [];
  let transform = data => data, activeWorker, expectWorker = mode !== 'disabled';
  let response = { status: 200, payload: valid[kind] }, continuity = { status: 200, payload: { schema: 'joedesk.history-continuity.v1', historySeq: valid.history.seq, intervals: [] } };
  const channel = expectWorker && await connect(t, kind, data => {
    if (data.request) {
      const r = data.url.endsWith('history-continuity.json') ? continuity : response;
      channel.port.postMessage({ response: data.request, status: r.status, body: r.body ?? JSON.stringify(r.payload), headers: { 'X-Joe-Server-Now': valid[kind].receivedAt, ...r.headers } });
    } else { messages.push(data); activeWorker.onmessage({ data: transform(data) }); }
  });
  t.mock.method(globalThis, 'fetch', async url => {
    const route = String(url).split('/').at(-1);
    const r = route === 'history-continuity.json' ? continuity : route === `${kind}.json` ? response
      : { status: 200, payload: valid[route.replace('.json', '')] };
    return new Response(r.body ?? JSON.stringify(r.payload), { status: r.status,
      headers: { 'X-Joe-Server-Now': valid[kind].receivedAt, ...r.headers } });
  });
  const old = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  globalThis.Worker = class {
    constructor() {
      if (mode === 'disabled') throw new Error('Module workers unavailable');
      activeWorker = this;
    }
    postMessage(data) { channel.port.postMessage(data); }
    terminate() { channel.close(); }
  };
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'Worker', old);
    else delete globalThis.Worker;
  });
  const feed = createFeed(() => {}, () => {}, '', { session }); t.after(feed.stop);
  const doc = htmlDocument(indexHtml);
  const freeze = createBoardFreeze(doc, session); t.after(freeze.stop);
  const read = kind === 'history' ? feed.refreshHistory : feed.refreshResults;
  const refresh = async () => {
    if (!expectWorker) return read();
    const before = messages.length;
    await channel.wait('refresh', read);
    assert.equal(feed.usesWorker(), true, `${kind} worker refresh unexpectedly fell back`);
    assert.equal(messages.length, before + 1, `${kind} worker refresh must receive one reply`);
  };
  assert.equal(feed.usesWorker(), mode !== 'disabled');
  if (!cold) {
    await refresh();
    assert.equal(messages[0]?.kind, kind, 'the first worker read must publish a fresh document');
  }
  feed.select(); freeze.rendered(valid[kind].receivedAt);
  return { feed, session, doc, messages, refresh, path,
    fallback: async () => {
      expectWorker = false;
      activeWorker.onerror();
      await channel.wait('fallback idle', feed.whenIdle);
      assert.equal(feed.usesWorker(), false);
    },
    set: r => { response = r; }, sidecar: r => { continuity = r; },
    transform: fn => { transform = fn; },
    expire: () => session.observe(path, { auth: true }),
  };
}
// Async discovery through desk-session can finish file hooks while the
// selected case is still starting. Own the thread in the serial suite.
if (workerData === 'fix7') {
  await serveBoards();
} else describe('History and Results feed workers', { concurrency: false }, () => {
  const board = workerFixture();
  for (const kind of ['history', 'results']) for (const mode of ['worker', 'fallback', 'disabled'])
  test(`JOED-173 fix9 ${kind} cold ${mode} retains validated rejected bodies and equal re-serves`, async t => {
    const b = await board(t, kind, { cold: true, mode });
    b.set({ status: 200, payload: valid[kind], headers: { 'X-Joe-Feed-Reason': 'sequence_replayed' } });
    if (mode === 'fallback') await b.fallback(); else await b.refresh();
    const retained = b.feed.feeds[kind].value;
    assert.ok(retained); assert.equal(retained.seq, valid[kind].seq);
    assert.equal(retained.receivedAt, valid[kind].receivedAt);
    assert.equal(b.feed.feeds[kind].reason, 'sequence_replayed');
    assert.equal(b.feed.select().states[kind].state, 'stale');
    const newer = { ...valid[kind], seq: retained.seq + 1 };
    b.set({ status: 200, payload: newer, headers: { 'X-Joe-Feed-Reason': 'sequence_replayed' } }); await b.refresh();
    assert.equal(b.feed.feeds[kind].value.seq, newer.seq);
    b.set({ status: 200, payload: valid[kind] }); await b.refresh();
    assert.equal(b.feed.feeds[kind].value.seq, newer.seq);
    assert.equal(b.feed.feeds[kind].reason, 'sequence_replayed');
    b.set({ status: 200, payload: newer }); await b.refresh(); await b.refresh();
    assert.equal(b.feed.select().states[kind].state, 'fresh', 'equal receipt and sequence is a valid re-serve');
    const frozen = structuredClone(b.feed.select()); b.expire(); await b.refresh();
    assert.equal(b.session.signedOut(), true); assert.deepEqual(b.feed.select(), frozen);
  });
  for (const mode of ['worker', 'fallback']) for (const kind of ['history', 'results'])
  for (const outcome of ['ok newer', 'ok replay', 'receivedAt regression', '401', '503', 'malformed', 'header failure']) for (const frozen of [false, true])
  test(`JOED-173 fix15 worker/fallback retention: ${mode} / ${kind} / ${outcome} / frozen=${frozen}`, async t => {
    const b = await board(t, kind), original = valid[kind], before = structuredClone(b.feed.select());
    if (frozen) b.expire();
    const ok = outcome === 'ok newer', replay = ['ok replay', 'receivedAt regression'].includes(outcome);
    const reason = outcome === '401' ? 'auth_required' : ok ? null : replay ? 'sequence_replayed' : outcome === 'malformed' ? 'contract_invalid' : 'refresh_failed';
    b.set({ status: outcome === '401' ? 401 : outcome === '503' ? 503 : 200,
      payload: outcome === 'malformed' ? { schema: original.schema } : { ...original,
        seq: original.seq + (ok || outcome === 'receivedAt regression' ? 1 : replay ? -1 : 0),
        receivedAt: outcome === 'receivedAt regression' ? new Date(Date.parse(original.receivedAt) - 1000).toISOString() : original.receivedAt },
      headers: outcome === 'header failure' ? { 'X-Joe-Feed-Reason': 'refresh_failed' } : {} });
    if (mode === 'fallback') await b.fallback(); else await b.refresh();
    const signedOut = frozen || outcome === '401';
    assert.equal(b.session.signedOut(), signedOut);
    assert.equal(b.doc.getElementById('app').hasAttribute('data-last-known'), signedOut);
    if (signedOut) assert.deepEqual(b.feed.select(), before);
    else {
      assert.equal(b.feed.select().states[kind].state, ok ? 'fresh' : replay ? 'stale' : 'broken');
      assert.equal(b.feed.select().states[kind].reason, reason);
      assert.equal(b.feed.feeds[kind].value.seq, original.seq + (ok ? 1 : 0));
      assert.equal(b.feed.feeds[kind].value.receivedAt, original.receivedAt);
    }
  });
  for (const kind of ['history', 'results']) test(`JOED-173 fix15 ${kind} crash keeps the page ordering floor on an older receipt`, async t => {
    const b = await board(t, kind), original = valid[kind];
    b.set({ status: 200, payload: { ...original, seq: original.seq + 1,
      receivedAt: new Date(Date.parse(original.receivedAt) - 1000).toISOString() } });
    await b.fallback();
    assert.equal(b.feed.feeds[kind].value.seq, original.seq);
    assert.equal(b.feed.feeds[kind].value.receivedAt, original.receivedAt);
    assert.equal(b.feed.feeds[kind].reason, 'sequence_replayed');
    b.set({ status: 200, payload: original }); await b.refresh();
    assert.equal(b.feed.select().states[kind].state, 'fresh');
  });
  for (const kind of ['history', 'results']) test(`JOED-173 fix7 ${kind} unchanged errors preserve their reason on every reply`, async t => {
    const b = await board(t, kind);
    b.set({ status: 200, payload: valid[kind], headers: { 'X-Joe-Feed-Reason': 'refresh_failed' } });
    await b.refresh(); await b.refresh();
    assert.equal(b.messages.at(-1).kind, 'unchanged');
    assert.equal(b.messages.at(-1).reason, 'refresh_failed');
    assert.equal(b.feed.select().states[kind].reason, 'refresh_failed');
    assert.equal(b.session.signedOut(), false);
  });
});
