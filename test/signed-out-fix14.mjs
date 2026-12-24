import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';
import { Worker as NodeWorker, parentPort, workerData } from 'node:worker_threads';
import { htmlDocument } from './fixtures/preview-dom.mjs';

// Replay production sources in memory; the checkout and historical fixtures stay intact.
if (process.env.JOED_FIX14_BASELINE) registerHooks({ load(url, context, next) {
  if (url.startsWith('file:') && /\/public\/joe\/[^/]+\.js(?:\?.*)?$/.test(url)) {
    const path = new URL(url).pathname.split('/public/joe/')[1];
    return { format: 'module', source: execFileSync('git', ['show', `${process.env.JOED_FIX14_BASELINE}:public/joe/${path}`], { encoding: 'utf8' }), shortCircuit: true };
  }
  return next(url, context);
} });

// A worker needs the same URL hooks as the page, but none of its test
// fixtures. Load the production handler before draining queued messages.
async function runHistoryWorker() {
  const pending = new Map();
  let id = 0;
  globalThis.self = { postMessage: (data, transfer) => parentPort.postMessage(data, transfer) };
  globalThis.fetch = url => new Promise((resolve, reject) => {
    const request = ++id;
    pending.set(request, { resolve, reject });
    parentPort.postMessage({ request, url });
  });
  await import('../public/joe/history-worker.js');
  parentPort.on('message', m => {
    if (!m.response) return self.onmessage({ data: m });
    const request = pending.get(m.response);
    pending.delete(m.response);
    if (m.error) request.reject(new TypeError('offline'));
    else request.resolve(new Response(m.body, { status: m.status, headers: m.headers }));
  });
}

const good = payload => ({ status: 200, payload, body: JSON.stringify(payload) });
const bad = { status: 503, payload: {}, body: '{}' };
const body = r => r.body ?? JSON.stringify(r.payload);
const response = (r, now) => {
  if (r.network) throw new TypeError('offline');
  const res = new Response(r.status === 304 ? null : body(r), { status: r.status,
    headers: { 'X-Joe-Server-Now': now, ...r.headers } });
  if (r.crossedOrigin) Object.defineProperties(res, { redirected: { value: true }, url: { value: 'https://sso.example.invalid/sign_in' } });
  return res;
};

async function registerTests() {
  const { createFeed } = await import('../public/joe/feed.js');
  const { createBoardSession, readJSON } = await import('../public/joe/transport.js');
  const { createBoardFreeze } = await import('../public/joe/presentation.js');
  const { history: accountHistory, valid } = await import('./fixtures/account-fixtures.mjs');
  const now = valid.history.receivedAt;
  const shell = readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8');
  const continuity = { schema: 'joedesk.history-continuity.v1', historySeq: valid.history.seq, intervals: [] };
  const responses = {
    'history.json': valid.history, 'results.json': valid.results,
    'history-continuity.json': continuity,
    'state.json': { serverNow: valid.data.receivedAt, feeds: { data: { value: valid.data } } },
    'data.json': valid.data, 'fleet-config.json': valid['fleet-config'],
    'fleet-config/actions.json': { schema: 'inspr.joe.fleet-config.actions.v1', entries: [] },
    'account-history.json': accountHistory(), 'board-settings.json': { accountStart: null, reason: 'unset' },
  };
  const initial = new Map(Object.entries(responses).map(([url, payload]) => [url, good(payload)]));
  const next = structuredClone(valid.data);
  next.seq++; next.brokerAccount.equity.amount = '29001';
  const siblings = new Map(initial);
  siblings.delete('history.json'); siblings.delete('history-continuity.json');
  siblings.set('state.json', good({ serverNow: next.receivedAt, feeds: { data: { value: next } } }));

  async function board(t, mode, sidecarFirst) {
    const session = createBoardSession(), replies = new Map(initial);
    const order = ['history.json', 'history-continuity.json'];
    if (sidecarFirst) order.reverse();
    // Worker messages can arrive on separate turns. Release each pair in
    // the requested order only once both requests have actually arrived.
    const waiting = new Map();
    let pairs = 0;
    function deliver(url, send) {
      const path = String(url).replace(/^.*\/joe\//, '').replace(/^\.\//, '');
      const reply = replies.get(path) ?? bad;
      if (!order.includes(path)) return send(reply);
      waiting.set(path, () => send(reply));
      if (waiting.size === 2) {
        const [first, second] = order.map(key => waiting.get(key));
        waiting.clear();
        // Give the first response its own turn, including body parsing.
        first();
        setImmediate(second);
        pairs++;
      }
    }
    const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker'), workers = [];
    let feed, freeze, workerFailure;
    t.after(async () => {
      try { freeze?.stop(); }
      finally {
        if (original) Object.defineProperty(globalThis, 'Worker', original);
        else delete globalThis.Worker;
        try { feed?.stop(); }
        finally { await Promise.all(workers.map(worker => worker.terminate())); }
      }
      if (workerFailure) throw workerFailure;
    });
    t.mock.method(globalThis, 'fetch', async url => response(await new Promise(resolve => deliver(url, resolve)), now));
    globalThis.Worker = mode === 'fallback' ? undefined : class {
      constructor() {
        this.node = new NodeWorker(new URL(import.meta.url), { workerData: 'history-worker' });
        workers.push(this);
        this.node.on('error', error => { workerFailure = error; this.onerror?.(error); });
        this.node.on('message', data => {
          if (!data.request) return this.onmessage?.({ data });
          deliver(data.url, r => this.node.postMessage({ response: data.request, error: r.network, status: r.status,
            body: body(r), headers: { 'X-Joe-Server-Now': now, ...r.headers } }));
        });
      }
      postMessage(data) { this.node.postMessage(data); }
      terminate() { return this.stopped ??= this.node.terminate(); }
    };
    feed = createFeed(() => {}, () => {}, '', { session });
    assert.equal(feed.usesWorker(), mode === 'worker');
    const doc = htmlDocument(shell);
    freeze = createBoardFreeze(doc, session);
    await feed.refreshHistory(); feed.select(); freeze.rendered(feed.now());
    // No unrelated endpoint can supply accidental post-expiry evidence.
    for (const key of replies.keys()) replies.set(key, bad);
    replies.set('history.json', { status: 401, payload: {} }); await feed.refreshHistory();
    assert.equal(session.signedOut(), true);
    assert.equal(pairs, 2);
    return { feed, session, doc, replies,
      async poll(history, sidecar) {
        replies.set('history.json', history); replies.set('history-continuity.json', sidecar);
        const before = pairs;
        await feed.refreshHistory(); await feed.whenIdle();
        assert.equal(pairs, before + 1, 'even a frozen refresh must exercise both replies');
      },
    };
  }

  test('JOED-173 fix15 one worker/fallback parity table: every response sequence preserves the frozen display', async t => {
    const historyOK = initial.get('history.json'), sidecarOK = initial.get('history-continuity.json');
    const table = [
      [good({ ...valid.history, seq: valid.history.seq + 1 }), bad],
      [historyOK, { status: 404, payload: {} }],
      [historyOK, { network: true }],
      [historyOK, { status: 200, body: '{bad' }],
      [{ status: 401, payload: {} }, sidecarOK],
      [bad, bad],
      [historyOK, { status: 401, payload: {} }],
      [bad, bad],
      [bad, good({ ...continuity, intervals: [['bad', 'bad']] })],
      [historyOK, sidecarOK, true],
      [historyOK, sidecarOK],
    ];
    const states = {};
    for (const mode of ['worker', 'fallback']) for (const sidecarFirst of [false, true]) await t.test(`${mode} / ${sidecarFirst ? 'Continuity first' : 'History first'}`, async t => {
      const b = await board(t, mode, sidecarFirst), key = `${mode}/${sidecarFirst}`;
      const frozen = structuredClone(b.feed.select()), markup = b.doc.getElementById('app').innerHTML;
      const marked = b.doc.querySelectorAll('[data-frozen]');
      assert.ok(marked.length);
      const message = b.doc.querySelector('#signedOutBanner strong').textContent;
      states[key] = [];
      for (const [history, sidecar, resultsFailed] of table) {
        await b.poll(history, sidecar); await b.poll(history, sidecar);
        // All other feeds succeed together; neither order nor sibling matters.
        for (const [url, reply] of siblings) b.replies.set(url, reply);
        if (resultsFailed) b.replies.set('results.json', bad);
        await b.feed.refresh(); await b.feed.refreshActions();
        b.session.accept('/joe/board-settings.json', initial.get('board-settings.json'));
        b.session.accept('/joe/account-history.json', initial.get('account-history.json'));
        states[key].push(b.session.signedOut());
        assert.equal(b.session.signedOut(), true);
        assert.equal(b.feed.usesWorker(), mode === 'worker');
        assert.deepEqual(b.feed.select(), frozen);
        assert.equal(b.doc.getElementById('app').innerHTML, markup);
        assert.equal(b.doc.getElementById('app').hasAttribute('inert'), true);
        assert.equal(b.doc.getElementById('signedOutBanner').hidden, false);
        assert.ok(marked.every(node => node.hasAttribute('data-frozen')));
        assert.equal(b.doc.querySelector('#signedOutBanner strong').textContent, message);
      }
    });
    assert.deepEqual(states['worker/false'], states['fallback/false']);
    assert.deepEqual(states['worker/true'], states['fallback/true']);
    assert.deepEqual(states['worker/false'], states['worker/true']);
  });
  for (const endpoint of Object.keys(responses)) test(`JOED-173 fix15 any protected read freezes until reload: ${endpoint}`, async () => {
    const key = `/joe/${endpoint}`, session = createBoardSession();
    session.observe(key, { auth: true });
    for (const r of [good({}), { status: 200, body: '<form>Sign in</form>' }, { status: 200, body: '{bad' },
      { ...initial.get(endpoint), crossedOrigin: true }, { status: 304 }, bad, initial.get(endpoint)]) {
      const result = await readJSON(key, {}, { fetcher: async () => response(r, now) });
      assert.equal(session.accept(key, result), false);
      assert.equal(session.signedOut(), true);
    }
    assert.equal(createBoardSession().signedOut(), false, 'a new document has a new session');
  });
}

if (workerData === 'history-worker') await runHistoryWorker();
else await registerTests();
