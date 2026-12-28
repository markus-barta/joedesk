import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import './fixtures/preview-dom.mjs';
import { freshPageSession } from './fixtures/board-session.mjs';
const [{ createFeed }, { statusPresentation }, { readJSON, createBoardSession, boardSession, serverClock, startAuthProbe, classifyResponse, acceptFeedRead },
  { createBoardSettings }, { history: accountHistory }] = await Promise.all([
  import('../public/joe/feed.js'), import('../public/joe/health.js'), import('../public/joe/transport.js'),
  import('../public/joe/board-settings-write.js'), import('./fixtures/account-fixtures.mjs'),
]);

function testFeed(t, options = {}, onChange = () => {}) {
  const feed = createFeed(onChange, undefined, '', options);
  t.after(async () => { feed.stop(); await feed.whenIdle(); });
  return feed;
}

// Wait for the actual fetch or body reader to start before acting on it.
function heldRead() {
  const started = Promise.withResolvers(), held = Promise.withResolvers();
  return { started: started.promise, read() { started.resolve(); return held.promise; }, release: held.resolve };
}

function property(t, key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  t.after(() => { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; });
}

const fixture = JSON.parse(readFileSync(new URL('../fixtures/valid.json', import.meta.url)));
const stamp = fixture.data.receivedAt;
const turn = () => new Promise(resolve => setImmediate(resolve));
const payloadFor = url => url.includes('state.json') ? { serverNow: stamp, feeds: { data: { value: fixture.data } }, panels: {} }
  : url.includes('actions.json') ? { schema: 'inspr.joe.fleet-config.actions.v1', entries: [] }
    : url.includes('fleet-config') ? fixture['fleet-config'] : url.includes('history.json') ? fixture.history : fixture.results;
const replyHeaders = headers => new Headers({ ...headers, 'X-Joe-Received-At': stamp, ETag: '"fixture"' });
const standardHeaders = replyHeaders({ 'X-Joe-Server-Now': stamp });
function reply(url, headers) {
  return { status: 200, ok: true, headers: headers ? replyHeaders(headers) : standardHeaders,
    json: async () => payloadFor(String(url)) };
}
function scheduler(t) {
  const deadlines = new Map(), intervals = new Map();
  let next = 0, perf = 0;
  t.mock.method(globalThis.performance, 'now', () => perf);
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { const id = ++next; deadlines.set(id, { fn, ms }); return id; });
  t.mock.method(globalThis, 'clearTimeout', id => deadlines.delete(id));
  t.mock.method(globalThis, 'setInterval', (fn, ms) => { const id = ++next; intervals.set(id, { fn, ms }); return id; });
  t.mock.method(globalThis, 'clearInterval', id => intervals.delete(id));
  return { deadlines, intervals, advance(ms) { perf += ms; },
    expire(delay = 15000) {
      for (const [id, { fn, ms }] of [...deadlines]) {
        if (ms > delay) continue;
        assert.equal(ms, delay);
        deadlines.delete(id); fn();
      }
    } };
}

test('caller cancellation covers fetch and body reads even when the reader ignores abort', async t => {
  const clock = scheduler(t);
  for (const phase of ['before', 'fetch', 'body']) {
    const caller = new AbortController();
    let signal;
    const held = heldRead();
    if (phase === 'before') caller.abort();
    const pending = readJSON('./state.json', { signal: caller.signal }, { fetcher: async (_, init) => {
      signal = init.signal;
      return phase === 'fetch' ? held.read() : { ...reply('state.json'), json: held.read };
    } });
    if (phase !== 'before') await held.started;
    caller.abort();
    if (phase === 'before') assert.equal(signal, undefined);
    else assert.equal(signal.aborted, true);
    const result = await pending;
    assert.equal(result.status, 0);
    assert.equal(result.evidence, 'NO_EVIDENCE');
    assert.equal(result.timedOut, undefined);
    assert.equal(clock.deadlines.size, 0);
    held.release(reply('state.json'));
  }
});

test('a redirected response from another origin cannot supply a board clock', async () => {
  const result = await readJSON('https://board.example/joe/state.json', {}, { fetcher: async () => ({
    ...reply('state.json'), redirected: true, url: 'https://other.example/sign-in',
  }) });
  assert.equal(result.status, 0);
  assert.equal(result.evidence, 'NO_EVIDENCE');
  assert.equal(result.clock, null);
});

test('only canonical stamps or a real HTTP date can anchor the board clock', () => {
  const date = 'Wed, 14 Oct 2026 17:42:22 GMT';
  for (const bad of ['', '0', '2026-02-29T12:00:00.000Z', '2026-10-14', '2026-10-14T17:42:22Z']) {
    const headers = new Headers({ 'X-Joe-Server-Now': bad, Date: 'Mon, 30 Feb 2026 17:42:22 GMT' });
    assert.equal(serverClock(headers), null);
    headers.set('Date', date);
    assert.deepEqual(serverClock(headers), { at: stamp, precise: false });
  }
  assert.deepEqual(serverClock(new Headers({ 'X-Joe-Server-Now': stamp, Date: date })), { at: stamp, precise: true });
  assert.equal(serverClock({}), null);
  const payload = payloadFor('state.json');
  const session = createBoardSession();
  assert.equal(session.accept('state', null), true);
  assert.equal(classifyResponse('./state.json', null), 'NO_EVIDENCE');
  assert.equal(classifyResponse('./state.json', { status: '200', payload }), 'NO_EVIDENCE');
  payload.feeds.data.generatedAdvancedAt = null;
  assert.equal(classifyResponse('./state.json', { status: 200, payload }), 'NO_EVIDENCE');
});

test('invalid read metadata cannot replace the last receipt or prove sign-in', () => {
  const previous = Object.freeze({ value: fixture.data, generatedAdvancedAt: stamp });
  const later = new Date(Date.parse(stamp) + 1).toISOString();
  const progress = { checkedAt: stamp, advancedAt: stamp, initialAgeMs: 0 };
  const payload = { ...fixture.data, seq: fixture.data.seq + 1 };
  for (const patch of [{ reason: '' }, { receivedAt: later }, { generatedAdvancedAt: later },
    { generatedAdvancedAt: null }, { generatedAdvancedAt: '2026-02-30T00:00:00.000Z' },
    ...[{ advancedAt: later }, { checkedAt: later }, { initialAgeMs: NaN }, { initialAgeMs: -1 },
      { initialAgeMs: 0.5 }, { initialAgeMs: 1 }].map(change => ({ gatewayProgress: { ...progress, ...change } }))]) {
    const read = acceptFeedRead('data', { status: 200, payload, ...patch }, previous);
    assert.deepEqual(read, { ...previous, reason: 'contract_invalid' });
    assert.equal(read.value, previous.value);
    const body = { feeds: { data: { value: payload, ...patch } } };
    assert.equal(classifyResponse('./state.json', { status: 200, payload: body }), 'NO_EVIDENCE');
  }
  assert.deepEqual(acceptFeedRead('data', null, previous), { ...previous, reason: 'refresh_failed' });
  assert.equal(acceptFeedRead('data', { status: 401, reason: '' }, previous).reason, 'auth_required');
  const clean = acceptFeedRead('data', { status: 200, payload, gatewayProgress: progress }, previous);
  assert.equal(clean.reason, null);
  assert.equal(clean.value, payload);
});

test('a bad progress header cannot advance the Results worker cache or the page fallback', async t => {
  const messages = [];
  property(t, 'Worker', undefined);
  property(t, 'self', { postMessage(message) { messages.push(message); } });
  let value = fixture.results, progress = stamp;
  t.mock.method(globalThis, 'fetch', async () => Response.json(value, {
    headers: { 'X-Joe-Generated-Advanced-At': progress, 'X-Joe-Server-Now': stamp },
  }));
  await import('../public/joe/history-worker.js?progress-header');
  const feed = testFeed(t);
  const poll = async () => {
    await Promise.all([feed.refreshResults(), self.onmessage({ data: 'results' })]);
    return messages.at(-1);
  };
  assert.equal((await poll()).kind, 'results');
  const prior = feed.feeds.results.value;
  value = { ...value, seq: value.seq + 1 };
  progress = '2026-02-30T00:00:00.000Z';
  const rejected = await poll();
  assert.equal(rejected.kind, 'unchanged');
  assert.equal(rejected.reason, 'contract_invalid');
  assert.equal(rejected.status['/joe/results.json'].document.seq, prior.seq);
  assert.equal(feed.feeds.results.reason, 'contract_invalid');
  assert.equal(feed.feeds.results.value, prior);
  progress = stamp;
  assert.equal((await poll()).index.meta.seq, value.seq);
  assert.equal(feed.feeds.results.value.seq, value.seq);
  assert.equal(feed.feeds.results.reason, null);
});

test('failed reads detach the caller and deadline on every retry, including late JSON completion', async t => {
  const clock = scheduler(t), caller = new AbortController();
  const read = fetcher => readJSON('./data.json', { signal: caller.signal }, { fetcher, text: true });
  const clean = () => {
    assert.deepEqual(getEventListeners(caller.signal, 'abort'), []);
    assert.equal(clock.deadlines.size, 0);
  };
  for (const fail of [() => { throw new Error('offline'); }, () => ({ status: 200, text: async () => '{' }),
    () => ({ status: 200, json: async () => { throw new Error('body'); } })]) {
    assert.equal((await read(fail)).status, 0);
    clean();
  }
  const held = heldRead();
  let serialized = false;
  const pending = read(() => ({ status: 200, json: held.read }));
  await held.started;
  assert.equal(getEventListeners(caller.signal, 'abort').length, 1);
  clock.expire();
  assert.equal((await pending).timedOut, true);
  clean();
  held.release({ toJSON() { serialized = true; } });
  assert.equal((await read(() => reply('results.json'))).status, 200);
  clean();
  assert.equal(serialized, false);
});

test('pausing a probe aborts the active request and a late success after resume cannot reload', async t => {
  const clock = scheduler(t), session = createBoardSession(), held = heldRead();
  let signal, reloads = 0;
  const stop = startAuthProbe(session, { read: s => { signal = s; return held.read(); }, reload: () => { reloads++; } });
  t.after(stop);
  session.observe('state', { status: 401 });
  clock.expire(30000);
  await held.started;
  stop.pause();
  assert.equal(signal.aborted, true);
  stop.resume();
  held.release({ status: 200, payload: payloadFor('state.json') });
  await turn();
  assert.equal(reloads, 0);
  assert.deepEqual([...clock.deadlines.values()].map(timer => timer.ms), [60000]);
  stop(); stop.resume();
  assert.equal(clock.deadlines.size, 0);
});

test('partial worker replies release overlapping reads even when worker teardown throws', async t => {
  const { indexResults } = await import('../public/joe/results-model.js');
  const clock = scheduler(t), calls = [];
  let worker;
  property(t, 'Worker', class {
    constructor() { worker = this; }
    postMessage() {}
    terminate() { throw new Error('already terminated'); }
  });
  t.mock.method(globalThis, 'fetch', async url => { calls.push(url); return reply(url); });
  const document = { seq: fixture.results.seq, receivedAt: stamp };
  const truncated = indexResults(fixture.results);
  delete truncated.trades.offsets;
  for (const index of [{ meta: document }, truncated, {}]) {
    calls.length = 0;
    const feed = testFeed(t);
    const pending = [feed.refreshResults(), feed.refreshHistory(), feed.refreshResults()];
    const outcome = index.meta ? { state: 'ok', document } : { state: 'error', reason: 'refresh_failed', document: null };
    worker.onmessage({ data: { kind: 'results', index, status: { '/joe/results.json': outcome } } });
    await Promise.all(pending);
    assert.equal(feed.usesWorker(), false);
    assert.deepEqual(calls.sort(), ['./history-continuity.json', './history.json', './results.json']);
    assert.equal(feed.feeds.results.value.index.trades.n, fixture.results.trades.length);
    assert.equal(feed.feeds.history.value.columns.n, fixture.history.points.length);
    assert.equal(clock.deadlines.size, 0);
  }
});

test('bad metadata and missing fleet headers preserve the accepted records until a clean retry', async t => {
  const clock = scheduler(t);
  property(t, 'Worker', undefined);
  let bad = false;
  t.mock.method(globalThis, 'fetch', async url => {
    if (!bad) return reply(url);
    if (url.includes('fleet')) return { ...reply(url), headers: undefined };
    const payload = payloadFor(url);
    payload.feeds.data.generatedAdvancedAt = '2026-02-30T00:00:00.000Z';
    payload.serverNow = '2026-10-14T16:42:22.000Z';
    return { ...reply(url), json: async () => payload };
  });
  const feed = testFeed(t);
  const refresh = () => Promise.all([feed.refreshState(), feed.refreshFleet()]);
  await refresh();
  const prior = { ...feed.feeds };
  for (const fail of [true, false]) {
    bad = fail;
    await refresh();
    for (const name of ['data', 'fleet-config']) {
      assert.equal(feed.feeds[name].value, prior[name].value);
      assert.equal(feed.feeds[name].reason, bad ? 'contract_invalid' : null);
    }
    assert.equal(feed.now(), stamp);
    assert.equal(clock.deadlines.size, 0);
  }
});

test('a late auxiliary read cannot rewind a newer server clock before state arrives', async t => {
  const clock = scheduler(t);
  property(t, 'Worker', undefined);
  const newer = new Date(Date.parse(stamp) + 90000).toISOString();
  const held = heldRead();
  t.mock.method(globalThis, 'fetch', async url => url.includes('fleet')
    ? { ...reply(url), json: held.read }
    : reply(url, { 'X-Joe-Server-Now': newer }));
  const feed = testFeed(t);
  const late = feed.refreshFleet();
  await held.started;
  clock.advance(1000);
  await feed.refreshResults();
  held.release(fixture['fleet-config']);
  await late;
  assert.equal(feed.now(), newer);
  assert.equal(feed.select().states['fleet-config'].reason, 'snapshot_stale');
});

test('only a matching 304 clears a fleet read failure and the original receipt still ages', async t => {
  const clock = scheduler(t), tags = [];
  let response = reply('fleet-config.json');
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    tags.push(new Headers(init.headers).get('If-None-Match'));
    return response;
  });
  const feed = testFeed(t);
  await feed.refreshFleet();
  const saved = feed.feeds['fleet-config'].value;
  assert.equal(saved, fixture['fleet-config']);
  clock.advance(59999);
  assert.equal(feed.select().states['fleet-config'].state, 'fresh');
  clock.advance(1);
  for (const [status, tag, reason] of [[503, null, 'refresh_failed'], [304, '"other"', 'refresh_failed'], [304, '"fixture"', null]]) {
    response = new Response(null, { status, headers: tag ? { ETag: tag } : {} });
    await feed.refreshFleet();
    const config = feed.feeds['fleet-config'];
    assert.equal(config.value, saved);
    assert.equal(config.receivedAt, stamp);
    assert.equal(config.reason, reason);
    const cell = feed.select().states['fleet-config'];
    assert.deepEqual([cell.state, cell.reason, cell.ageSeconds], [reason ? 'broken' : 'stale', reason ?? 'snapshot_stale', 60]);
    assert.equal(clock.deadlines.size, 0);
  }
  assert.deepEqual(tags, [null, '"fixture"', '"fixture"', '"fixture"']);
});

test('startup stays pending through the state read chained after fleet', async t => {
  scheduler(t);
  property(t, 'Worker', undefined);
  const held = heldRead();
  let idle = false;
  t.mock.method(globalThis, 'fetch', async url => url.includes('state.json')
    ? held.read() : reply(url));
  const feed = testFeed(t);
  feed.start();
  const pending = feed.whenIdle().then(() => { idle = true; });
  await held.started;
  await turn(); // Give every unblocked startup read a chance to finish.
  assert.equal(idle, false);
  held.release(reply('state.json'));
  await pending;
  assert.ok(feed.settled());
});

test('stopping a feed releases page and worker reads and prevents chained startup reads', async t => {
  const clock = scheduler(t), calls = [], changes = [];
  let release;
  property(t, 'Worker', class { postMessage() {} });
  t.mock.method(globalThis, 'fetch', (url, init) => {
    calls.push(init.signal);
    return new Promise(resolve => { release = resolve; });
  });
  const feed = testFeed(t, {}, kind => changes.push(kind));
  feed.start(); feed.start();
  assert.equal(clock.intervals.size, 3);
  const idle = feed.whenIdle();
  feed.stop();
  assert.equal(calls[0].aborted, true);
  release(new Response(null, { status: 401 }));
  await idle;
  assert.equal(clock.intervals.size, 0);
  assert.equal(clock.deadlines.size, 0);
  assert.equal(calls.length, 1, 'stopped startup cannot launch state after fleet');
  assert.equal(feed.signedOut(), false);
  assert.deepEqual(changes, []);
});

for (const failure of ['error', 'messageerror', 'silent', 'dispatch']) test(`worker ${failure} falls back once and ignores late replies`, async t => {
  const clock = scheduler(t), calls = [];
  let worker;
  property(t, 'Worker', class {
    constructor() { worker = this; }
    postMessage() { if (failure === 'dispatch') throw new Error('worker unavailable'); }
  });
  t.mock.method(globalThis, 'fetch', async url => { calls.push(url); return reply(url); });
  const feed = testFeed(t);
  const pending = feed.refreshResults(), overlap = feed.refreshResults();
  if (failure === 'silent') clock.expire(30000);
  else if (failure !== 'dispatch') worker[`on${failure}`]();
  assert.equal(feed.usesWorker(), false);
  await Promise.all([pending, overlap]);
  assert.equal(calls.filter(url => url === './results.json').length, 1);
  assert.equal(clock.deadlines.size, 0);
  const accepted = feed.feeds.results;
  assert.equal(accepted.value.seq, fixture.results.seq);
  worker.onmessage({ data: { kind: 'results', index: null, status: {
    '/joe/results.json': { state: 'error', reason: 'refresh_failed', document: null },
  } } });
  worker.onerror();
  await feed.whenIdle();
  assert.equal(feed.feeds.results, accepted);
  assert.equal(calls.filter(url => url === './results.json').length, 1);
});

for (const route of ['state.json', 'history.json', 'results.json', 'fleet-config.json', 'fleet-config/actions.json']) {
  test(`JOED-130 header clock includes delayed ${route} body consumption`, async t => {
    const clock = scheduler(t);
    property(t, 'Worker', undefined);
    t.mock.method(globalThis, 'fetch', async url => {
      if (!String(url).endsWith(route)) return { status: 503, ok: false, headers: new Headers(), json: async () => ({}) };
      const res = reply(url);
      res.json = async () => { clock.advance(240000); return payloadFor(String(url)); };
      return res;
    });
    const feed = testFeed(t);
    await (route.includes('actions') ? feed.refreshActions() : feed.refresh());
    assert.equal(feed.now(), new Date(Date.parse(stamp) + 240000).toISOString());
    if (route === 'state.json') {
      assert.equal(feed.select().states['today.equity'].ageSeconds, 240);
      assert.equal(statusPresentation(feed.select()).sentence, 'Board updates stopped');
      assert.equal(statusPresentation(feed.select()).tone, 'red');
    }
    assert.equal(clock.deadlines.size, 0, 'successful reads clear their deadline');
  });
}

for (const phase of ['fetch', 'body']) test(`JOED-130 page ${phase} deadlines release all reads and allow polling recovery`, async t => {
  const clock = scheduler(t), calls = [];
  property(t, 'Worker', undefined);
  let hanging = true;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: String(url), signal: init.signal });
    if (!hanging) return reply(url);
    if (phase === 'fetch') return new Promise(() => {});
    return { ...reply(url), json: () => new Promise(() => {}) };
  });
  const feed = testFeed(t, { actionsWanted: () => true });
  feed.start();
  const actions = feed.refreshActions();
  await turn();
  let refreshed = false, actionsFinished = false;
  const refresh = feed.refresh().then(() => { refreshed = true; });
  const concurrentActions = feed.refreshActions().then(() => { actionsFinished = true; });
  await turn();
  assert.equal(refreshed, false, 'overlapping refresh waits for the active attempts');
  assert.equal(actionsFinished, false);
  assert.equal(calls.length, 6, 'one attempt per feed and the continuity sidecar, including state from manual refresh');
  assert.ok(calls.every(call => call.signal instanceof AbortSignal), 'every read supplies an abort signal');
  clock.expire();
  await turn();
  // start() chains its first state read after fleet; let that bounded attempt fail too.
  clock.expire();
  await turn();
  await Promise.all([refresh, actions, concurrentActions]);
  assert.ok(calls.every(call => call.signal.aborted), 'fetch and body attempts are aborted');
  assert.ok(feed.settled(), 'cold failures settle readiness with a reason');
  for (const value of Object.values(feed.feeds)) assert.equal(value.reason, 'refresh_failed');
  assert.equal(feed.select().actions.reason, 'refresh_failed');
  assert.equal(clock.deadlines.size, 0);
  hanging = false;
  for (const { fn, ms } of clock.intervals.values()) if (ms !== 1000) fn();
  await feed.refresh();
  await feed.refreshActions();
  assert.ok(feed.feeds.data.value);
  for (const value of Object.values(feed.feeds)) assert.equal(value.reason, null);
  assert.equal(feed.select().actions.reason, null);
  assert.equal(clock.deadlines.size, 0);
});

for (const phase of ['fetch', 'body']) test(`JOED-130 actual worker ${phase} deadline completes page refresh and retries`, async t => {
  const clock = scheduler(t), calls = [], messages = [];
  let worker, hanging = true;
  property(t, 'self', { postMessage(data) { messages.push(data); worker.onmessage({ data }); } });
  await import(`../public/joe/history-worker.js?joed130-${phase}`);
  const handle = self.onmessage;
  property(t, 'Worker', class {
    constructor() { worker = this; }
    postMessage(data) { handle({ data }); }
  });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url).startsWith('./')) return reply(url);
    calls.push({ url: String(url), signal: init.signal });
    if (!hanging) return reply(url);
    if (phase === 'fetch') return new Promise(() => {});
    return { ...reply(url), json: () => new Promise(() => {}) };
  });
  const feed = testFeed(t);
  let finished = false;
  const pending = feed.refresh().then(() => { finished = true; });
  const overlap = feed.refresh();
  await turn();
  assert.equal(finished, false);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(call => call.signal instanceof AbortSignal));
  clock.expire();
  await Promise.all([pending, overlap]);
  assert.ok(calls.every(call => call.signal.aborted));
  assert.equal(feed.feeds.history.reason, 'refresh_failed');
  assert.equal(feed.feeds.results.reason, 'refresh_failed');
  assert.ok(feed.settled());
  hanging = false;
  await feed.refresh();
  assert.ok(feed.feeds.history.value);
  assert.ok(feed.feeds.results.value);
  assert.equal(feed.feeds.history.reason, null);
  assert.equal(feed.feeds.results.reason, null);
  assert.equal(messages.length, 4);
  assert.equal(clock.deadlines.size, 0);
});

test('JOED-130 a delayed state body never rewinds a warm clock or freshens its receipt', async t => {
  const clock = scheduler(t);
  property(t, 'Worker', undefined);
  let delayed = false;
  const body = heldRead();
  t.mock.method(globalThis, 'fetch', async url => {
    const res = reply(url);
    if (String(url).includes('state.json') && delayed) {
      const serverNow = new Date(Date.parse(stamp) + 1000).toISOString();
      res.json = async () => { clock.advance(240000); await body.read(); return { ...payloadFor(String(url)), serverNow }; };
    }
    return res;
  });
  const feed = testFeed(t);
  await feed.refresh();
  clock.advance(1000);
  delayed = true;
  const pending = feed.refresh();
  await body.started;
  const beforeAcceptance = feed.now();
  body.release();
  await pending;
  assert.equal(feed.now(), beforeAcceptance);
  assert.equal(feed.now(), new Date(Date.parse(stamp) + 241000).toISOString());
  assert.equal(feed.feeds.data.value.receivedAt, stamp);
  assert.equal(feed.select().states['today.equity'].ageSeconds, 241);
  assert.equal(statusPresentation(feed.select()).sentence, 'Board updates stopped');
});

test('JOED-130 timeouts retain warm values and ignore late bodies before a clean retry', async t => {
  const clock = scheduler(t), release = [];
  property(t, 'Worker', undefined);
  let hanging = false;
  t.mock.method(globalThis, 'fetch', async url => {
    const res = reply(url);
    if (hanging) res.json = () => new Promise(resolve => release.push(() => resolve(payloadFor(String(url)))));
    return res;
  });
  const feed = testFeed(t);
  await feed.refresh();
  const previous = Object.fromEntries(Object.entries(feed.feeds).map(([key, value]) => [key, value.value]));
  hanging = true;
  const pending = feed.refresh();
  await turn();
  assert.equal(clock.deadlines.size, 5, 'all warm reads and provenance have a deadline');
  clock.advance(15000);
  clock.expire();
  await pending;
  for (const [key, value] of Object.entries(feed.feeds)) {
    assert.deepEqual(value.value, previous[key]);
    assert.equal(value.reason, 'refresh_failed');
    assert.equal(value.value.receivedAt, previous[key].receivedAt);
  }
  assert.equal(feed.feeds['fleet-config'].receivedAt, stamp);
  for (const finish of release) finish();
  await turn();
  for (const value of Object.values(feed.feeds)) assert.equal(value.reason, 'refresh_failed', 'late success cannot restore fresh data');
  hanging = false;
  await feed.refresh();
  for (const value of Object.values(feed.feeds)) assert.equal(value.reason, null);
  assert.equal(feed.feeds.data.value.receivedAt, stamp);
  assert.equal(clock.deadlines.size, 0);
});

test('daily desk closes: worker reindexes server close evidence without a new producer sequence', async t => {
  let value = structuredClone(fixture.results), resolveReply;
  property(t, 'self', { postMessage(data) { resolveReply?.(data); } });
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(value), {
    headers: { 'X-Joe-Server-Now': stamp },
  }));
  await import('../public/joe/history-worker.js?daily-desk-closes');
  const poll = () => new Promise(resolve => { resolveReply = resolve; self.onmessage({ data: 'results' }); });
  const first = await poll();
  assert.equal(first.kind, 'results');

  value = structuredClone(value);
  value.days[0].desks.j.equityClose.amount = '4998';
  const second = await poll();
  assert.equal(second.kind, 'results', 'the served close projection changes the index even while seq and receipt stay fixed');
  assert.equal(second.index.close.amount[0], 499800000000n);
  assert.equal((await poll()).kind, 'unchanged', 'the same evidence remains a cheap unchanged read');
});

const authResponses = {
  '302 to SSO': () => new Response(null, { status: 302, headers: { Location: 'https://auth.inspr.at/sign-in' } }),
  '303 to SSO': () => new Response(null, { status: 303, headers: { Location: 'https://auth.inspr.at/sign-in' } }),
  opaqueredirect: () => ({ type: 'opaqueredirect', status: 0 }),
  '401': () => new Response('{}', { status: 401 }),
  '403': () => new Response('{}', { status: 403 }),
  'HTML content type': () => new Response('<h1>Sign in</h1>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }),
  'HTML body': () => new Response(' \n<!doctype html><html><body>Sign in</body></html>', { headers: { 'Content-Type': 'application/json' } }),
  'HTML fragment': () => new Response('<form action="/login">Sign in</form>'),
};

test('explicit page refreshes still reach every feed after expiry without changing the frozen board', async t => {
  property(t, 'Worker', undefined);
  const changes = [], session = createBoardSession();
  const fetcher = t.mock.method(globalThis, 'fetch', async url => reply(url));
  const feed = testFeed(t, { session }, kind => changes.push(kind));
  await feed.refresh();
  const selected = feed.select();
  session.observe('/joe/board-settings.json', { status: 401 });
  const frozen = structuredClone(feed.feeds);
  changes.length = 0;
  for (const respond of [authResponses['302 to SSO'], reply]) {
    fetcher.mock.resetCalls();
    fetcher.mock.mockImplementation(async url => respond(url));
    await Promise.all([feed.refresh(), feed.refreshActions()]);
    const urls = fetcher.mock.calls.map(call => call.arguments[0]);
    assert.deepEqual(urls.sort(), ['./fleet-config.json', './fleet-config/actions.json', './history-continuity.json',
      './history.json', './results.json', './state.json']);
    assert.equal(feed.signedOut(), true);
    assert.equal(feed.select(), selected);
    assert.deepEqual(feed.feeds, frozen);
    assert.deepEqual(changes, []);
  }
});

test('expiry during startup prevents the chained state read and worker crash retries', async t => {
  const clock = scheduler(t), calls = [];
  let worker;
  property(t, 'Worker', class { constructor() { worker = this; } postMessage() {} });
  t.mock.method(globalThis, 'fetch', async url => { calls.push(url); return authResponses['HTML fragment'](); });
  const feed = testFeed(t);
  feed.start();
  await turn();
  assert.equal(feed.signedOut(), true);
  // Results is idle when the worker fails, History is still pending.
  worker.onmessage({ data: { kind: 'blocked', feed: 'results' } });
  await turn();
  worker.onerror();
  await feed.whenIdle();
  assert.deepEqual(calls, ['./fleet-config.json']);
  assert.equal(clock.deadlines.size, 0);
});

// Only settings and account reads need the singleton. Restore it before
// any outer teardown hooks run when ui-modules imports this file.
function pageSessionTest(name, run) {
  test(name, async t => {
    const restore = freshPageSession();
    try { await run(t); } finally { restore(); }
  });
}

for (const [name, response] of Object.entries(authResponses)) pageSessionTest(`JOED-173 protected board settings freezes before store acceptance: ${name}`, async t => {
  property(t, 'Worker', undefined);
  let refused = false, fail503 = false;
  const good = { accountStart: { amountEur: 100000, date: '2026-01-01' }, reason: null };
  t.mock.method(globalThis, 'fetch', async url => String(url).endsWith('board-settings.json')
    ? fail503 ? new Response('{}', { status: 503 }) : refused ? response() : new Response(JSON.stringify(good)) : reply(url));
  const feed = testFeed(t, { session: boardSession });
  const settings = createBoardSettings();
  t.after(settings.stop);
  await feed.refresh(); await settings.refresh(); const before = settings.snapshot(), selected = feed.select();
  refused = true; await settings.refresh();
  assert.equal(feed.signedOut(), true); assert.deepEqual(settings.snapshot(), before); assert.equal(feed.select(), selected);
  assert.equal((await settings.save({ accountStart: null })).ok, false, 'frozen display never grants write permission');
  fail503 = true; await settings.refresh(); await feed.refresh();
  assert.equal(feed.signedOut(), true, '503 and successful sibling reads cannot reopen the old document');
  await settings.refresh();
  assert.deepEqual(settings.snapshot(), before, 'the settings baseline remains frozen');
  refused = fail503 = false; await settings.refresh();
  assert.equal(feed.signedOut(), true); assert.deepEqual(settings.snapshot(), before);
});

test('JOED-173 fix1 Medium: HTTP 200 history_compacted metadata stays accepted in worker and page', async t => {
  let worker;
  const history = { ...fixture.history, reason: 'history_compacted', compactedThrough: fixture.history.points[0].t };
  const messages = [];
  property(t, 'self', { postMessage(data) { messages.push(data); worker.onmessage({ data }); } });
  await import('../public/joe/history-worker.js?joed173-fix1-compacted');
  const handle = self.onmessage;
  const workerClass = class { constructor() { worker = this; } postMessage(data) { handle({ data }); } };
  property(t, 'Worker', workerClass);
  t.mock.method(globalThis, 'fetch', async url => String(url).endsWith('history.json') ? new Response(JSON.stringify(history)) : reply(url));
  for (const mode of ['worker', 'page']) {
    globalThis.Worker = mode === 'worker' ? workerClass : undefined;
    const feed = testFeed(t);
    await feed.refresh();
    assert.equal(feed.feeds.history.reason, null, `${mode}: successful metadata is not a feed failure`);
    assert.equal(feed.feeds.history.value.reason, 'history_compacted');
    assert.equal(feed.feeds.history.value.compactedThrough, history.compactedThrough);
    assert.equal(feed.select().states.history.retained, false);
  }
  assert.equal(messages.find(m => m.kind === 'history').reason, null);
});

for (const mode of ['worker', 'fallback', 'worker loss']) for (const proof of [true, false]) {
  test(`History ${mode}: failed re-serves ignore sidecar ${proof ? 'loss' : 'addition'} until a clean read`, async t => {
    const clock = scheduler(t), calls = [], changes = [];
    let worker, loseWorker = false;
    property(t, 'Worker', undefined);
    if (mode !== 'fallback') {
      property(t, 'self', { postMessage(data, transfer) { worker.onmessage({ data: structuredClone(data, { transfer }) }); } });
      await import(`../public/joe/history-worker.js?coverage-${mode}-${proof}`);
      const handle = self.onmessage;
      globalThis.Worker = class {
        constructor() { worker = this; }
        postMessage(data) {
          if (loseWorker) throw new Error('worker unavailable');
          handle({ data });
        }
      };
    }

    const history = structuredClone(fixture.history);
    history.points[0].t = new Date(Date.parse(stamp) - 40 * 60000).toISOString();
    history.compactedThrough = history.points[1].t;
    history.reason = 'history_compacted';
    const sidecar = { schema: 'joedesk.history-continuity.v1', historySeq: history.seq, intervals: [history.points.map(p => p.t)] };
    let available = proof, failure = null, now = stamp;
    t.mock.method(globalThis, 'fetch', async url => {
      const path = String(url).split('/').at(-1);
      calls.push(path);
      if (path === 'history-continuity.json') return available ? Response.json(sidecar) : new Response(null, { status: 404 });
      const headers = { 'X-Joe-Server-Now': now };
      if (failure) headers['X-Joe-Feed-Reason'] = failure;
      return Response.json(history, { headers });
    });
    const feed = testFeed(t, {}, kind => changes.push(kind));
    const poll = async reason => {
      failure = reason;
      const pending = feed.refreshHistory();
      assert.equal(feed.refreshHistory(), pending);
      await pending;
      assert.deepEqual(calls.splice(0).sort(), ['history-continuity.json', 'history.json']);
      assert.deepEqual(changes.splice(0), ['history']);
      assert.equal(clock.deadlines.size, 0);
      assert.equal(feed.usesWorker(), mode !== 'fallback' && !loseWorker);
      assert.equal(feed.now(), now);
      assert.equal(feed.feeds.history.reason, reason);
      return feed.feeds.history.value;
    };

    const saved = await poll(null), snapshot = structuredClone(saved);
    const { columns, closes } = saved;
    assert.equal(columns.continuous[1], Number(proof));
    assert.equal(saved.reason, 'history_compacted');
    assert.equal(saved.compactedThrough, history.compactedThrough);
    available = !proof;
    loseWorker = mode === 'worker loss';
    now = new Date(Date.parse(stamp) + 1000).toISOString();
    for (const reason of ['refresh_failed', 'refresh_failed', 'history_write_failed']) {
      const retained = await poll(reason);
      assert.equal(retained.columns.continuous[1], Number(proof));
      assert.equal(retained, saved);
      assert.equal(retained.columns, columns);
      assert.equal(retained.closes, closes);
      assert.deepEqual(retained, snapshot);
    }
    const recovered = await poll(null);
    assert.equal(recovered.seq, saved.seq);
    assert.equal(recovered.receivedAt, saved.receivedAt);
    assert.equal(recovered.reason, 'history_compacted');
    assert.equal(recovered.columns.continuous[1], Number(!proof));
  });
}

test('History fallback accepts cold and advancing failed reads, rejects regressions and validates equal receipts', async t => {
  property(t, 'Worker', undefined);
  const { seq, receivedAt } = fixture.history;
  const later = new Date(Date.parse(receivedAt) + 1000).toISOString();
  let history;
  t.mock.method(globalThis, 'fetch', async url => String(url).endsWith('history.json')
    ? Response.json(history, { headers: { 'X-Joe-Server-Now': later, 'X-Joe-Feed-Reason': 'refresh_failed' } })
    : new Response(null, { status: 404 }));
  const feed = testFeed(t);
  const poll = async (patch, reason) => {
    history = { ...fixture.history, ...patch };
    await feed.refreshHistory();
    assert.equal(feed.feeds.history.reason, reason);
    return feed.feeds.history.value;
  };
  for (const receipt of [{ seq, receivedAt }, { seq: seq + 1, receivedAt }, { seq: seq + 1, receivedAt: later }]) {
    const value = await poll(receipt, 'refresh_failed');
    assert.equal(value.seq, receipt.seq);
    assert.equal(value.receivedAt, receipt.receivedAt);
    assert.equal(value.columns.n, history.points.length);
  }
  const saved = feed.feeds.history.value;
  assert.equal(await poll({ seq, receivedAt: later }, 'sequence_replayed'), saved);
  assert.equal(await poll({ seq: seq + 2, receivedAt }, 'sequence_replayed'), saved);
  assert.equal(await poll({ seq: seq + 1, receivedAt: later, points: null }, 'contract_invalid'), saved);
});

test('JOED-173 fix1 Medium: transport is registered in package modules and pinned in the page import map', () => {
  const source = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const modules = text => JSON.parse(text.match(/const UI_MODULES = (\[[\s\S]*?\]);/)[1]);
  const server = modules(source('server.mjs')), checker = modules(source('scripts/check-package.mjs'));
  assert.ok(checker.includes('transport.js'), 'package checker registers transport');
  assert.deepEqual(checker.toSorted(), server.toSorted());
  const map = JSON.parse(source('public/joe/index.html').match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
  const pkg = JSON.parse(source('package.json'));
  assert.equal(map.imports['/joe/transport.js'], `/joe/transport.js?v=${pkg.version}`);
});

for (const route of ['state.json', 'history.json', 'results.json', 'account-history.json', 'healthz']) {
  for (const [name, response] of Object.entries(authResponses)) test(`JOED-173 shared boundary: ${route}, ${name}`, async () => {
    let redirect;
    const res = await readJSON(`https://board.example/joe/${route}`, {}, {
      fetcher: (_url, init) => { redirect = init.redirect; return response(); },
    });
    assert.equal(redirect, 'manual');
    assert.equal(res.auth, true);
    assert.equal(res.payload, undefined, 'sign-in responses never become documents');
  });
}

for (const route of ['state.json', 'history.json', 'history-continuity.json', 'results.json', 'fleet-config.json', 'fleet-config/actions.json']) {
  test(`JOED-173 freeze survives 503 after 401 and all-200: ${route}`, async t => {
    const clock = scheduler(t); property(t, 'Worker', undefined);
    let refused = false, fail503 = false;
    t.mock.method(globalThis, 'fetch', async url => fail503 ? new Response('{}', { status: 503 })
      : refused && String(url).endsWith(route) ? authResponses['401']() : reply(url));
    const session = createBoardSession();
    const feed = testFeed(t, { session });
    await feed.refresh(); await feed.refreshActions();
    const selected = feed.select();
    const stores = structuredClone(feed.feeds);
    refused = true; await feed.refresh(); await feed.refreshActions();
    assert.equal(feed.signedOut(), true); assert.equal(feed.select(), selected);
    assert.ok(Object.values(feed.feeds).every(f => f.reason !== 'auth_required'), 'no auth failure enters a feed');
    fail503 = true; const frozenStores = structuredClone(feed.feeds);
    clock.advance(125000); await feed.refresh(); await feed.refreshActions();
    assert.equal(feed.select(), selected, 'the selection stays frozen for this document');
    for (const [name, record] of Object.entries(feed.feeds)) {
      assert.deepEqual(record.value, frozenStores[name].value, 'failed attempts keep the last-good document');
      assert.equal(record.reason, frozenStores[name].reason, 'no late response changes a frozen reason');
    }
    assert.equal(feed.now(), selected.now, 'the anchored presentation clock is frozen');
    assert.deepEqual(selected.feeds, stores, 'no value, reason or receipt in last rendered selection changes');
    refused = fail503 = false; await feed.refresh(); await feed.refreshActions();
    assert.equal(feed.signedOut(), true); assert.equal(feed.select(), selected);
    clock.advance(2000); assert.equal(feed.now(), selected.now, 'clock never resumes in this document');
  });
}

test('JOED-173 fix15 a session never recovers from any endpoint response', () => {
  const session = createBoardSession();
  let changes = 0;
  const stop = session.subscribe(() => changes++);
  session.observe('state', { auth: true }); session.observe('healthz', { auth: true });
  session.observe('history', { evidence: 'AUTHENTICATED', auth: false }); session.observe('state', { status: 0 });
  assert.equal(session.signedOut(), true);
  session.observe('state', { evidence: 'AUTHENTICATED', auth: false });
  assert.equal(session.signedOut(), true);
  session.observe('healthz', { evidence: 'AUTHENTICATED', auth: false });
  assert.equal(session.signedOut(), true);
  assert.equal(changes, 1, 'only expiry announces; successful responses do not transition');
  stop();
});

for (const route of ['history.json', 'history-continuity.json', 'results.json']) test(`JOED-173 actual history worker freezes permanently on auth: ${route}`, async t => {
  let worker, refused = false;
  property(t, 'self', { postMessage(data) { worker.onmessage({ data }); } });
  await import(`../public/joe/history-worker.js?joed173-${route}`);
  const handle = self.onmessage;
  property(t, 'Worker', class { constructor() { worker = this; } postMessage(data) { handle({ data }); } });
  t.mock.method(globalThis, 'fetch', async url => refused && String(url).endsWith(route) ? authResponses['HTML body']() : reply(url));
  const feed = testFeed(t);
  await feed.refresh();
  refused = true; await feed.refresh();
  assert.equal(feed.signedOut(), true);
  refused = false; await feed.refresh();
  assert.equal(feed.signedOut(), true);
  await feed.refresh();
  assert.equal(feed.signedOut(), true, 'unchanged worker replies never restore sign-in');
});

let accountBody;
for (const mode of ['page', 'worker']) pageSessionTest(`JOED-173 account history ${mode} participates in the board session`, async t => {
  let handle, send, refused = false;
  property(t, 'Worker', undefined);
  const { refreshAccountHistory, forgetAccountHistory, forgetAccountWorker } = await import(`../public/joe/account.js?joed173-${mode}`);
  if (mode === 'worker') {
    property(t, 'self', { postMessage(data) { handle.onmessage({ data }); } });
    await import('../public/joe/account-worker.js?joed173');
    send = self.onmessage;
    property(t, 'JoeVersion', { APP_VERSION: 'test' });
  }
  t.mock.method(globalThis, 'fetch', async url => {
    if (String(url).endsWith('account-history.json')) return refused ? authResponses['HTML body']() : new Response(accountBody ??= JSON.stringify(accountHistory()));
    return reply(url);
  });
  // Feed uses the application's shared session here; ordinary feeds have
  // independent sessions so a different board instance cannot contaminate it.
  const feed = testFeed(t, { session: boardSession });
  if (mode === 'worker') globalThis.Worker = class { constructor() { handle = this; } postMessage(data) { send({ data }); } };
  t.after(forgetAccountHistory);
  t.after(forgetAccountWorker);
  await feed.refresh(); await refreshAccountHistory();
  refused = true; await refreshAccountHistory();
  assert.equal(feed.signedOut(), true);
  await feed.refresh();
  assert.equal(feed.signedOut(), true, 'main feed cannot clear an account read failure');
  refused = false; await refreshAccountHistory();
  assert.equal(feed.signedOut(), true);
});

for (const [name, response, expected] of [
  ['proxy HTML', () => new Response('<html>Bad gateway</html>', { status: 503, headers: { 'Content-Type': 'text/html' } }), 'refresh_failed'],
  ['invalid JSON', () => new Response('{bad json'), 'refresh_failed'],
  ['invalid data', () => new Response('{}'), 'refresh_failed'],
  ['network down', () => { throw new TypeError('offline'); }, 'refresh_failed'],
  ['missing route', () => new Response('{}', { status: 404 }), 'route_not_found'],
]) test(`JOED-173 non-auth failure stays honest: ${name}`, async t => {
  property(t, 'Worker', undefined);
  let fail = false;
  t.mock.method(globalThis, 'fetch', async url => fail && String(url).endsWith('state.json') ? response() : reply(url));
  const feed = testFeed(t);
  await feed.refresh(); fail = true; await feed.refresh();
  assert.equal(feed.feeds.data.reason, expected);
  assert.notEqual(statusPresentation(feed.select()).reason, 'signed-out');
});
