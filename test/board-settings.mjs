import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import './register-browser-contracts.mjs';
import { boardStoreFactory } from './board-http-fixture.mjs';
import { createBoardSettingsStore, validateBoardSettings, BOARD_SETTINGS_MAX_BYTES } from '../server/board-settings.mjs';
import { boardSettingsDiagnostics } from '../public/joe/board-settings-validation.js';

const { accountStart } = await import('../public/joe/board-settings.js');
const { createBoardSettings } = await import('../public/joe/board-settings-write.js');
const { freshPageSession } = await import('./fixtures/board-session.mjs');

function settingsClient(t, options) {
  const client = createBoardSettings(options);
  t.after(client.stop);
  return client;
}

const value = { accountStart: { amountEur: 12.34, date: '2024-02-29' } };
const temporary = boardStoreFactory('joed-155-store-');

test('missing, unset and corrupt storage never invent an account start', () => {
  const dataDir = temporary(), file = path.join(dataDir, 'board-settings.json');
  const store = createBoardSettingsStore({ dataDir });
  assert.deepEqual(store.read(), { accountStart: null, reason: 'missing' });
  assert.equal(fs.existsSync(file), false, 'reading missing storage does not create it');
  const padded = JSON.stringify(value).padEnd(BOARD_SETTINGS_MAX_BYTES);
  fs.writeFileSync(file, padded);
  assert.deepEqual(store.read(), { ...value, reason: null });
  for (const body of ['{', '{}', 'null', '[]', '{"accountStart":false}', Buffer.from([0xff]),
    JSON.stringify({ ...value, policy: 'paper' }),
    ' '.repeat(BOARD_SETTINGS_MAX_BYTES + 1), padded + ' ']) {
    fs.writeFileSync(file, body);
    assert.deepEqual(store.read(), { accountStart: null, reason: 'invalid' });
  }
  store.save({ accountStart: null });
  assert.deepEqual(store.read(), { accountStart: null, reason: 'unset' });
});

test('store writes only its own bounded private file, reads after restart and refuses invalid replacements', () => {
  const dataDir = temporary(), file = path.join(dataDir, 'board-settings.json');
  const store = createBoardSettingsStore({ dataDir });
  assert.deepEqual(store.save(value), { ...value, reason: null });
  assert.deepEqual(createBoardSettingsStore({ dataDir }).read(), { ...value, reason: null });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), value);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(dataDir), ['board-settings.json']);
  assert.throws(() => store.save({ accountStart: { amountEur: 0, date: '2024-02-29' } }), /positive EUR/);
  assert.deepEqual(store.read(), { ...value, reason: null });
  const failed = createBoardSettingsStore({ dataDir, write: () => { throw new Error('fixture write failed'); } });
  assert.throws(() => failed.save({ accountStart: null }), /fixture write failed/);
  assert.deepEqual(store.read(), { ...value, reason: null });
});

test('unreadable storage is unset with a distinct reason', () => {
  const dataDir = temporary();
  fs.mkdirSync(path.join(dataDir, 'board-settings.json'));
  assert.deepEqual(createBoardSettingsStore({ dataDir }).read(), { accountStart: null, reason: 'unreadable' });
});

test('board saves refuse linked destinations and changing or revoked proxy records', () => {
  const dataDir = temporary(), file = path.join(dataDir, 'board-settings.json');
  const store = createBoardSettingsStore({ dataDir });
  store.save(value);
  const original = fs.readFileSync(file);
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  const traps = { get() { throw new Error('must not inspect proxy'); } };
  for (const [input, at] of [
    [new Proxy(value, traps), '$'], [revoked.proxy, '$'],
    [{ accountStart: new Proxy(value.accountStart, traps) }, 'accountStart'],
    [{ accountStart: revoked.proxy }, 'accountStart'],
  ]) {
    assert.ok(validateBoardSettings(input));
    assert.throws(() => store.save(input), { name: 'TypeError', path: at });
    assert.deepEqual(fs.readFileSync(file), original);
  }
  const target = file + '.original';
  fs.renameSync(file, target);
  fs.symlinkSync(target, file);
  assert.equal(store.read().reason, 'unreadable');
  assert.throws(() => store.save({ accountStart: null }), /storage_not_regular/);
  assert.equal(fs.readlinkSync(file), target);
  assert.deepEqual(fs.readFileSync(target), original);
  fs.unlinkSync(file);
  fs.linkSync(target, file);
  assert.deepEqual(store.read(), { accountStart: null, reason: 'unreadable' });
  assert.throws(() => store.save({ accountStart: null }), /storage_not_regular/);
  assert.equal(fs.statSync(target).nlink, 2);
  assert.deepEqual(fs.readFileSync(file), original);
});

test('a failed board replacement cleans its staging file and can be retried', t => {
  const dataDir = temporary(), store = createBoardSettingsStore({ dataDir });
  const file = path.join(dataDir, 'board-settings.json');
  store.save(value);
  const before = fs.readFileSync(file);
  const failure = new Error('injected rename failure');
  t.mock.method(fs, 'renameSync', (from, to) => {
    assert.equal(from, file + '.next');
    assert.equal(to, file);
    assert.deepEqual(JSON.parse(fs.readFileSync(from)), { accountStart: null });
    throw failure;
  }, { times: 1 });
  assert.throws(() => store.save({ accountStart: null }), failure);
  assert.deepEqual(fs.readdirSync(dataDir), ['board-settings.json']);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.deepEqual(store.save({ accountStart: null }), { accountStart: null, reason: 'unset' });
  assert.deepEqual(store.read(), { accountStart: null, reason: 'unset' });
});

test('a concurrent board reader sees complete values on either side of the rename', t => {
  const dataDir = temporary(), reader = createBoardSettingsStore({ dataDir });
  reader.save(value);
  const rename = fs.renameSync;
  const seen = [];
  t.mock.method(fs, 'renameSync', (...args) => {
    seen.push(reader.read());
    rename(...args);
    seen.push(reader.read());
  });
  const cleared = createBoardSettingsStore({ dataDir }).save({ accountStart: null });
  assert.deepEqual(seen, [{ ...value, reason: null }, cleared]);
});

test('invalid board writes identify the field and leave the last saved bytes intact', () => {
  const dataDir = temporary(), file = path.join(dataDir, 'board-settings.json');
  const store = createBoardSettingsStore({ dataDir });
  const draft = structuredClone(value);
  const receipt = store.save(draft);
  const before = fs.readFileSync(file);
  draft.accountStart.amountEur = 0;
  assert.deepEqual(receipt, { ...value, reason: null });
  const hidden = { ...value.accountStart };
  Object.defineProperty(hidden, 'toJSON', { value: () => null });
  const inherited = Object.assign(Object.create({ toJSON: () => null }), value.accountStart);
  for (const [bad, path] of [
    [{ accountStart: { date: '2024-01-01' } }, 'accountStart.amountEur'],
    [{ accountStart: { ...value.accountStart, amountEur: true } }, 'accountStart.amountEur'],
    [{ accountStart: { amountEur: 1 } }, 'accountStart.date'],
    [{ accountStart: hidden }, 'accountStart'],
    [{ accountStart: inherited }, 'accountStart'],
    [{ accountStart: { ...value.accountStart, [Symbol('extra')]: true } }, 'accountStart'],
    [{ accountStart: { ...value.accountStart, get date() { throw new Error('must not be read'); } } }, 'accountStart'],
    [{ get accountStart() { throw new Error('must not be read'); } }, '$'],
    [JSON.parse('{"accountStart":null,"__proto__":{"private":true}}'), '$'],
    [{ accountStart: { ...value.accountStart, constructor: { prototype: {} } } }, 'accountStart'],
  ]) {
    const message = validateBoardSettings(bad);
    assert.ok(message);
    assert.throws(() => store.save(bad), { name: 'TypeError', message, path });
    assert.deepEqual(fs.readFileSync(file), before);
  }
  const start = Object.assign(Object.create(null), value.accountStart);
  assert.deepEqual(store.save({ accountStart: start }), receipt);
  assert.deepEqual(store.read(), receipt);
});

test('amount and calendar validation is strict, timezone independent and never rounds input', () => {
  for (const amountEur of [0.01, 0.29, 1, 12.34, 100.1]) assert.equal(validateBoardSettings({ accountStart: { ...value.accountStart, amountEur } }), null);
  for (const amountEur of [0, -1, -0, NaN, Infinity, '12.34', null, 0.001, 1.001, 1.0000000000000002, 1e21, 9007199254740991]) {
    assert.match(validateBoardSettings({ accountStart: { ...value.accountStart, amountEur } }), /positive EUR/);
  }
  for (const date of ['2023-02-29', '2024-02-30', '2024-04-31', '2024-00-01', '2024-13-01', '2024-01-00', '0000-01-01', '2024-2-01', '2024-01-01T00:00:00Z', '', null]) {
    assert.match(validateBoardSettings({ accountStart: { ...value.accountStart, date } }), /calendar date/);
  }
  for (const date of ['0001-01-01', '2024-03-31', '2024-11-03', '9999-12-31']) assert.equal(validateBoardSettings({ accountStart: { amountEur: 1, date } }), null);
  for (const bad of [null, [], {}, { accountStart: {} }, { accountStart: [] }, { accountStart: { ...value.accountStart, extra: true } }, { ...value, reason: null }]) assert.ok(validateBoardSettings(bad));
  assert.equal(validateBoardSettings({ accountStart: null }), null);
});

test('board diagnostics name every invalid leaf in form order without changing the saved value', () => {
  const start = Object.freeze({ date: '2025-02-29', amountEur: -2 });
  const draft = Object.freeze({ accountStart: start });
  const issues = boardSettingsDiagnostics(draft);
  assert.deepEqual(issues, [
    { path: 'accountStart.amountEur', reason: 'Enter a positive EUR amount greater than zero.', value: -2 },
    { path: 'accountStart.date', reason: 'Enter a real calendar date as YYYY-MM-DD.', value: '2025-02-29' },
  ]);
  assert.equal(validateBoardSettings(draft), issues[0].reason);
  assert.deepEqual(boardSettingsDiagnostics({ accountStart: { amountEur: -2, date: start.date } }), issues);
  assert.deepEqual(boardSettingsDiagnostics({ accountStart: {} }).map(issue => issue.path), ['accountStart.amountEur', 'accountStart.date']);
  assert.deepEqual(boardSettingsDiagnostics(value), []);
  assert.deepEqual(boardSettingsDiagnostics({ accountStart: null }), []);
  for (const [amountEur, reason] of [[1.001, /two decimal places/], [1e21, /smaller/], [Infinity, /number/]]) {
    const [issue] = boardSettingsDiagnostics({ accountStart: { ...start, amountEur } });
    assert.match(issue.reason, reason);
    assert.equal(Object.hasOwn(issue, 'value'), Number.isFinite(amountEur));
  }
});

test('unexpected keys, objects and arbitrary text stay out of board diagnostics and server errors', () => {
  const secret = 'private-test-value';
  for (const [draft, path] of [
    [{ ...value, [secret]: secret }, '$'],
    [{ [secret]: secret }, 'accountStart'],
    [{ accountStart: { ...value.accountStart, [secret]: secret } }, 'accountStart'],
    [{ accountStart: { date: secret, amountEur: { password: secret } } }, 'accountStart.amountEur'],
    [{ accountStart: { date: [secret], amountEur: 1 } }, 'accountStart.date'],
  ]) {
    const issues = boardSettingsDiagnostics(draft);
    assert.equal(issues[0].path, path);
    assert.equal(validateBoardSettings(draft), issues[0].reason);
    assert.ok(!JSON.stringify(issues).includes(secret));
  }
});

const response = (body, status = 200) => ({ status, json: async () => body });
// Only browser cases own a session. Avoid installing a file-wide hook on
// storage tests or unrelated suites running in the same process.
function pageTest(name, run) {
  test(name, t => {
    t.after(freshPageSession());
    return run(t);
  });
}

const saved = { ...value, reason: null };
const unset = { accountStart: null, reason: 'unset' };

// Model browser delivery to every other open channel with the same name.
// The window and its listeners belong only to this test's clients.
function browserWindow(t) {
  const peers = [], sent = [];
  class Channel {
    constructor(name) { this.name = name; peers.push(this); }
    postMessage(data) {
      sent.push(data);
      for (const peer of peers) {
        if (peer !== this && !peer.closed && peer.name === this.name) peer.onmessage?.({ data });
      }
    }
    close() { this.closed = true; }
  }
  const page = Object.assign(new EventTarget(), { BroadcastChannel: Channel, document: { visibilityState: 'visible' } });
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: page });
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'window', previous); else delete globalThis.window; });
  const lifecycle = (type, persisted = true) => page.dispatchEvent(Object.assign(new Event(type), { persisted }));
  const signal = () => peers.at(-1).onmessage({ data: 'changed' });
  const detached = () => {
    for (const type of ['pagehide', 'pageshow']) assert.equal(getEventListeners(page, type).length, 0);
  };
  return { page, peers, sent, signal, lifecycle, detached };
}

function deferredClient(t) {
  const calls = [], changes = [];
  const client = settingsClient(t, {
    fetcher: (_, { method }) => {
      const { promise, resolve } = Promise.withResolvers();
      calls.push({ method, resolve });
      return promise;
    },
    changed: () => changes.push(client.snapshot()),
  });
  return { client, calls, changes, methods: () => calls.map(c => c.method) };
}

pageTest('Node and an inactive board open no channel, even with BroadcastChannel available', async t => {
  const channel = t.mock.method(globalThis, 'BroadcastChannel', class {});
  const node = settingsClient(t, { fetcher: async () => response(saved) });
  await node.refresh();
  assert.equal(channel.mock.callCount(), 0);
  const { peers, detached } = browserWindow(t);
  const inactive = settingsClient(t, {});
  assert.equal(inactive.snapshot().reason, 'loading');
  assert.equal((await inactive.save({ accountStart: {} })).ok, false);
  assert.equal(peers.length, 0);
  detached();
});

pageTest('confirmed save and clear send one identical hint each, with no echo or local GET', async t => {
  const { peers, sent } = browserWindow(t);
  const writes = [], reads = [], changes = [];
  let receipt = saved, current = unset;
  const writer = settingsClient(t, { fetcher: async (_, { method }) => {
    writes.push(method);
    return response({ ok: true, ...receipt });
  } });
  const reader = settingsClient(t, { fetcher: async (url, { method, cache, credentials, redirect }) => {
    reads.push([url, method, cache, credentials, redirect]);
    return response(current);
  }, changed: () => changes.push(reader.snapshot()) });
  await reader.refresh();
  // Another change can already be on the server when the GET arrives.
  const latest = { accountStart: { ...value.accountStart, amountEur: 56.78 }, reason: null };
  current = latest;
  assert.deepEqual(await writer.save(value), { ok: true });
  await nextTurn();
  assert.deepEqual(writer.snapshot(), saved);
  assert.deepEqual(reader.snapshot(), latest);
  receipt = current = unset;
  assert.deepEqual(await writer.save({ accountStart: null }), { ok: true });
  await nextTurn();
  assert.deepEqual(peers.map(peer => peer.name), ['joedesk-board-settings', 'joedesk-board-settings']);
  assert.deepEqual(sent, ['changed', 'changed']);
  assert.deepEqual(writes, ['POST', 'POST']);
  assert.deepEqual(reads, Array(3).fill(['./board-settings.json', 'GET', 'no-store', 'same-origin', 'manual']));
  assert.deepEqual(changes, [unset, latest, unset]);
});

pageTest('failed and mismatched saves stay local, unknown hints are inert and invalid GETs hide the base', async t => {
  const { peers, sent, signal } = browserWindow(t);
  const methods = [];
  let reply;
  const client = settingsClient(t, { fetcher: async (_, { method }) => { methods.push(method); return reply; } });
  for (reply of [response(saved), response({ ok: false, ...saved }), response({ ok: true, ...saved }, 500),
    response({ ok: true, accountStart: { ...value.accountStart, amountEur: 99 }, reason: null }),
    response({ ok: true, accountStart: { ...value.accountStart, date: '2024-02-28' }, reason: null })]) {
    assert.equal((await client.save(value)).ok, false);
  }
  reply = response({ ok: true, accountStart: null, reason: 'missing' });
  assert.equal((await client.save({ accountStart: null })).ok, false);
  for (const data of [null, undefined, 'change', ['changed'], { type: 'changed' }, saved]) peers[0].onmessage({ data });
  assert.deepEqual(methods, Array(6).fill('POST'));
  reply = response(saved);
  assert.deepEqual(await client.refresh(), { ok: true });
  assert.deepEqual(client.snapshot(), saved);
  reply = response({ ...value, reason: 'unset' });
  signal();
  await nextTurn();
  assert.deepEqual(client.snapshot(), { accountStart: null, reason: 'refresh_failed' });
  reply = response(saved);
  signal();
  await nextTurn();
  assert.deepEqual(client.snapshot(), saved);
  assert.deepEqual(methods.slice(6), ['GET', 'GET', 'GET']);
  assert.deepEqual(sent, []);
});

pageTest('a burst during a GET discards its stale result and queues only one fresh read', async t => {
  const { signal, sent } = browserWindow(t);
  const { client, calls, changes, methods } = deferredClient(t);
  const original = client.refresh();
  for (let i = 0; i < 100; i++) signal();
  assert.deepEqual(methods(), ['GET']);
  calls[0].resolve(response(unset));
  assert.equal((await original).ok, false);
  assert.deepEqual(changes, []);
  for (let i = 0; i < 100; i++) signal();
  assert.deepEqual(methods(), ['GET', 'GET']);
  calls[1].resolve(response(unset));
  await nextTurn();
  assert.deepEqual(changes, []);
  calls[2].resolve(response(saved));
  await nextTurn();
  assert.deepEqual(changes, [saved]);
  assert.deepEqual(methods(), ['GET', 'GET', 'GET']);
  assert.deepEqual(sent, []);
});

pageTest('a save supersedes a hint read and drains hints received under the save lock exactly once', async t => {
  const { signal, sent } = browserWindow(t);
  const { client, calls, changes, methods } = deferredClient(t);
  const initial = client.refresh();
  calls[0].resolve(response(unset));
  await initial;
  signal();
  const save = client.save(value);
  for (let i = 0; i < 100; i++) signal();
  calls[1].resolve(response(unset));
  await nextTurn();
  assert.equal((await client.refresh()).ok, false);
  assert.equal((await client.save(value)).ok, false);
  assert.deepEqual(methods(), ['GET', 'GET', 'POST']);
  assert.deepEqual(changes, [unset]);
  assert.deepEqual(sent, []);
  calls[2].resolve(response({ ok: true, ...saved }));
  assert.deepEqual(await save, { ok: true });
  assert.deepEqual(changes, [unset, saved]);
  calls[3].resolve(response(unset));
  await nextTurn();
  assert.deepEqual(changes, [unset, saved, unset]);
  assert.deepEqual(methods(), ['GET', 'GET', 'POST', 'GET']);
  assert.deepEqual(sent, ['changed']);
});

pageTest('a failed save releases one queued recheck without signalling a write', async t => {
  const { signal, sent } = browserWindow(t);
  const { client, calls, changes, methods } = deferredClient(t);
  const save = client.save(value);
  signal(); signal();
  assert.deepEqual(methods(), ['POST']);
  calls[0].resolve(response({ ok: false }, 503));
  assert.equal((await save).ok, false);
  calls[1].resolve(response(saved));
  await nextTurn();
  assert.deepEqual(methods(), ['POST', 'GET']);
  assert.deepEqual(changes, [{ accountStart: null, reason: 'refresh_failed' }, saved]);
  assert.deepEqual(sent, []);
});

pageTest('hidden boards skip both incoming and queued hints and recover on the usual visible read', async t => {
  const { page, signal } = browserWindow(t);
  const { client, calls, changes, methods } = deferredClient(t);
  const first = client.refresh();
  signal();
  page.document.visibilityState = 'hidden';
  calls[0].resolve(response(unset));
  await first;
  signal();
  assert.deepEqual(methods(), ['GET']);
  page.document.visibilityState = 'visible';
  const visible = client.refresh();
  calls[1].resolve(response(saved));
  await visible;
  assert.deepEqual(changes, [saved]);
  assert.deepEqual(methods(), ['GET', 'GET']);
});

pageTest('an expired GET freezes the last value even when another hint is queued', async t => {
  const { signal, peers, sent, detached } = browserWindow(t);
  const { client, calls, changes, methods } = deferredClient(t);
  const first = client.refresh();
  calls[0].resolve(response(saved));
  await first;
  signal(); signal();
  calls[1].resolve(response({}, 401));
  await nextTurn();
  assert.ok(peers[0].closed);
  detached();
  assert.equal((await client.refresh()).ok, false);
  assert.deepEqual(methods(), ['GET', 'GET']);
  assert.deepEqual(changes, [saved]);
  assert.deepEqual(client.snapshot(), saved);
  assert.deepEqual(sent, []);
});

pageTest('page cache restoration reconnects once and teardown retires stale callbacks and pending reads', async t => {
  const { peers, lifecycle, signal, detached } = browserWindow(t);
  const { client, calls, changes, methods } = deferredClient(t);
  const first = client.refresh();
  const late = peers[0].onmessage;
  signal();
  lifecycle('pagehide');
  assert.ok(peers[0].closed);
  calls[0].resolve(response(unset));
  assert.equal((await first).ok, false);
  lifecycle('pageshow'); lifecycle('pageshow');
  assert.equal(peers.length, 2);
  late({ data: 'changed' });
  assert.deepEqual(methods(), ['GET']);
  signal();
  calls[1].resolve(response(saved));
  await nextTurn();
  assert.deepEqual(changes, [saved]);
  signal(); signal();
  lifecycle('pagehide', false);
  assert.ok(peers[1].closed);
  calls[2].resolve(response(unset));
  await nextTurn();
  lifecycle('pageshow');
  assert.deepEqual(changes, [saved]);
  assert.deepEqual(methods(), ['GET', 'GET', 'GET']);
  assert.equal(peers.length, 2);
  detached();
});

pageTest('unavailable and throwing channels preserve ordinary refresh, receipts, publication and cleanup', async t => {
  const { page, peers, detached } = browserWindow(t);
  const Channel = page.BroadcastChannel;
  for (const stage of ['absent', 'open', 'listen', 'send', 'close']) {
    const calls = [], changes = [];
    page.BroadcastChannel = stage === 'absent' ? undefined : class extends Channel {
      constructor(name) {
        if (stage === 'open') throw new Error('unavailable');
        super(name);
        if (stage === 'listen') Object.defineProperty(this, 'onmessage', { set() { throw new Error('cannot listen'); } });
      }
      postMessage(data) {
        if (stage === 'send') throw new Error('cannot send');
        super.postMessage(data);
      }
      close() {
        if (stage === 'close') throw new Error('cannot close');
        super.close();
      }
    };
    const client = settingsClient(t, {
      fetcher: async (_, { method }) => {
        calls.push(method);
        return response(method === 'POST' ? { ok: true, ...saved } : unset);
      },
      changed: () => changes.push(client.snapshot()),
    });
    assert.deepEqual(await client.refresh(), { ok: true });
    assert.deepEqual(await client.save(value), { ok: true });
    assert.deepEqual(await client.refresh(), { ok: true });
    const late = peers.at(-1)?.onmessage;
    client.stop(); client.stop();
    if (late) assert.equal(peers.at(-1).onmessage, null, stage);
    late?.({ data: 'changed' });
    detached();
    assert.deepEqual(calls, ['GET', 'POST', 'GET'], stage);
    assert.deepEqual(changes, [unset, saved, unset], stage);
  }
});

pageTest('page accessor starts unset; private reads and saves expose only validated server values', async t => {
  assert.equal(accountStart(), null);
  const calls = [];
  const client = settingsClient(t, { fetcher: async (...args) => { calls.push(args); return response({ ok: true, ...value, reason: null }); } });
  assert.equal(client.accountStart(), null);
  assert.deepEqual(await client.refresh(), { ok: true });
  assert.deepEqual(client.accountStart(), value.accountStart);
  const copy = client.accountStart(); copy.amountEur = 99;
  assert.deepEqual(client.accountStart(), value.accountStart);
  assert.deepEqual(await client.save(value), { ok: true });
  assert.deepEqual(calls.map(([, options]) => [options.method, options.credentials, options.cache, options.redirect]), [
    ['GET', 'same-origin', 'no-store', 'manual'], ['POST', 'same-origin', 'no-store', 'manual'],
  ]);
  assert.equal(calls[1][1].body, JSON.stringify(value));
  assert.equal((await client.save({ accountStart: {} })).ok, false);
  assert.equal(calls.length, 2);
});

pageTest('client hides account start on failed or invalid reads and accepts missing/unset reasons', async t => {
  let body = { ...value, reason: null }, status = 200;
  const client = settingsClient(t, { fetcher: async () => response(body, status) });
  await client.refresh();
  for (const invalid of [{ ...value, reason: 'invalid' }, { ...value, reason: 'unknown' }, { accountStart: null, reason: null }, { accountStart: {} }, {}]) {
    body = invalid; assert.equal((await client.refresh()).ok, false); assert.equal(client.accountStart(), null);
  }
  for (const reason of ['missing', 'unset', 'invalid', 'unreadable']) {
    body = { accountStart: null, reason }; assert.equal((await client.refresh()).ok, true);
    assert.deepEqual(client.snapshot(), body);
  }
  body = { ...value, reason: null }; status = 401;
  assert.equal((await client.refresh()).ok, false); assert.equal(client.accountStart(), null);
});

pageTest('late GET cannot overwrite a newer save; background refresh does not race an active save', async t => {
  const get = Promise.withResolvers(), post = Promise.withResolvers();
  const client = settingsClient(t, { fetcher: (_, options) => options.method === 'GET' ? get.promise : post.promise });
  const read = client.refresh(), save = client.save(value);
  assert.equal((await client.refresh()).ok, false);
  post.resolve(response({ ok: true, ...value, reason: null }));
  assert.deepEqual(await save, { ok: true });
  get.resolve(response({ accountStart: null, reason: 'missing' }));
  assert.equal((await read).ok, false);
  assert.deepEqual(client.accountStart(), value.accountStart);
});

pageTest('expiry while a save receipt is pending freezes the last confirmed account start', async t => {
  const { boardSession } = await import('../public/joe/transport.js');
  const { signal, peers, sent, lifecycle, detached } = browserWindow(t);
  const reading = Promise.withResolvers(), receipt = Promise.withResolvers();
  const calls = [], changes = [];
  const client = settingsClient(t, {
    changed: () => changes.push(client.snapshot()),
    fetcher: async (_, { method }) => {
      calls.push(method);
      if (method === 'GET') return response({ ...value, reason: null });
      return { status: 200, json() { reading.resolve(); return receipt.promise; } };
    },
  });
  assert.deepEqual(await client.refresh(), { ok: true });
  const save = client.save({ accountStart: null });
  await reading.promise;
  signal();
  const late = peers[0].onmessage;
  boardSession.observe('/joe/state.json', { status: 401 });
  late({ data: 'changed' });
  lifecycle('pageshow');
  assert.equal(peers.length, 1);
  assert.ok(peers[0].closed);
  detached();
  receipt.resolve({ ok: true, accountStart: null, reason: 'unset' });
  const outcome = await save;
  assert.equal(outcome.ok, false);
  assert.equal(outcome.abandoned, true);
  assert.deepEqual(sent, []);
  assert.equal((await client.save(value)).ok, false);
  assert.equal((await client.refresh()).ok, false);
  assert.deepEqual(calls, ['GET', 'POST']);
  assert.deepEqual(changes, [{ ...value, reason: null }]);
  assert.deepEqual(client.snapshot(), { ...value, reason: null });
});

pageTest('a save needs a success receipt for the exact reviewed amount/date', async t => {
  let body;
  const client = settingsClient(t, { fetcher: async () => response(body) });
  for (body of [{ ...value, reason: null }, { ok: false, ...value, reason: null },
    { ok: true, accountStart: { ...value.accountStart, amountEur: 99 }, reason: null },
    { ok: true, accountStart: null, reason: 'unset' }]) {
    assert.equal((await client.save(value)).ok, false);
    assert.equal(client.accountStart(), null);
  }
});

pageTest('fetch/body timeouts abort, hide the base, release the save lock and ignore late answers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const stage of ['fetch', 'body']) {
    let signal, readingBody = false;
    const late = Promise.withResolvers(), reading = Promise.withResolvers();
    const client = settingsClient(t, { timeoutMs: 5, fetcher: async (_, options) => {
      signal = options.signal;
      if (stage === 'fetch') return late.promise;
      return { status: 200, json: () => { readingBody = true; reading.resolve(); return late.promise; } };
    } });
    const pending = client.save(value);
    if (stage === 'body') await reading.promise;
    assert.equal(readingBody, stage === 'body');
    t.mock.timers.tick(4);
    assert.equal(signal.aborted, false);
    t.mock.timers.tick(1);
    const answer = await pending;
    assert.equal(answer.ok, false); assert.match(answer.error, /timed out/);
    assert.equal(signal.aborted, true);
    assert.deepEqual(client.snapshot(), { accountStart: null, reason: 'refresh_failed' });
    const body = { ok: true, ...value, reason: null };
    late.resolve(stage === 'fetch' ? response(body) : body);
    await nextTurn();
    assert.equal(client.accountStart(), null);
    const retry = await client.save(value);
    assert.equal(retry.ok, true, 'timed-out save releases its lock for a later request');
  }
});

pageTest('JOED-155 Low 4: Settings and hero listeners coexist and unsubscribe independently', async t => {
  const board = await import('../public/joe/board-settings.js');
  const calls = [];
  let offSettings, offHero;
  t.mock.method(globalThis, 'fetch', async () => response({ ...value, reason: null }));
  try {
    offSettings = board.onBoardSettingsChange(() => calls.push('settings'));
    offHero = board.onBoardSettingsChange(() => calls.push('hero'));
    await board.refreshBoardSettings();
    assert.deepEqual(calls, ['settings', 'hero']);
    offSettings(); offSettings();
    await board.refreshBoardSettings();
    assert.deepEqual(calls, ['settings', 'hero', 'hero']);
    offHero(); await board.refreshBoardSettings();
    assert.deepEqual(calls, ['settings', 'hero', 'hero']);
  } finally {
    if (typeof offSettings === 'function') offSettings();
    if (typeof offHero === 'function') offHero();
  }
});

pageTest('Board saves reject accessor and serialization hooks before sending anything', async t => {
  let calls = 0;
  const client = settingsClient(t, { fetcher: async () => { calls++; return response({ ok: true, ...value, reason: null }); } });
  const start = { ...value.accountStart };
  Object.defineProperty(start, 'toJSON', { value: () => null });
  for (const draft of [{ accountStart: start }, Object.assign(Object.create({ toJSON: () => null }), value),
    { get accountStart() { throw new Error('must not run'); } },
    { accountStart: { get amountEur() { throw new Error('must not run'); }, date: '2024-02-29' } }]) {
    assert.equal((await client.save(draft)).ok, false);
  }
  assert.equal(calls, 0);
  assert.equal((await client.save({ accountStart: Object.assign(Object.create(null), value.accountStart) })).ok, true);
  assert.equal(calls, 1);
});

pageTest('Board receipts must match the submitted snapshot through double clicks and caller edits', async t => {
  const calls = [];
  const client = settingsClient(t, { fetcher: (_, init) => new Promise(resolve => calls.push({ init, resolve })) });
  const draft = structuredClone(value);
  const first = client.save(draft);
  draft.accountStart.amountEur = 99;
  assert.equal((await client.save(draft)).ok, false);
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls[0].init.body), value);
  calls[0].resolve(response({ ok: true, ...draft, reason: null }));
  assert.equal((await first).ok, false, 'a receipt for the subsequent edit cannot confirm the POST');
  assert.equal(client.snapshot().reason, 'refresh_failed');
  const retry = client.save(draft);
  draft.accountStart = null;
  const receipt = { ok: true, accountStart: { ...value.accountStart, amountEur: 99 }, reason: null };
  calls[1].resolve(response(receipt));
  assert.deepEqual(await retry, { ok: true });
  receipt.accountStart.amountEur = 0;
  assert.equal(client.accountStart().amountEur, 99);
});

pageTest('Only an explicit unset receipt confirms clearing the account start', async t => {
  let reason;
  const client = settingsClient(t, { fetcher: async () => response({ ok: true, accountStart: null, reason }) });
  for (reason of ['missing', 'invalid', 'unreadable']) {
    assert.equal((await client.save({ accountStart: null })).ok, false);
    assert.equal(client.snapshot().reason, 'refresh_failed');
    assert.equal((await client.refresh()).ok, true, 'the same reason is valid on GET');
    assert.equal(client.snapshot().reason, reason);
  }
  reason = 'unset';
  assert.deepEqual(await client.save({ accountStart: null }), { ok: true });
  assert.equal(client.snapshot().reason, 'unset');
});

pageTest('A rendering error cannot turn a confirmed write into a failure or skip another listener', async t => {
  const board = await import('../public/joe/board-settings.js');
  const { saveBoardSettings } = await import('../public/joe/board-settings-write.js');
  const failure = new Error('render failed'), errors = [], seen = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'reportError');
  Object.defineProperty(globalThis, 'reportError', { configurable: true, value: error => errors.push(error) });
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'reportError', previous); else delete globalThis.reportError; });
  const reply = async () => response({ ok: true, ...value, reason: null });
  const broken = () => { throw failure; };
  const client = settingsClient(t, { fetcher: reply, changed: broken });
  assert.deepEqual(await client.save(value), { ok: true });
  assert.deepEqual(client.accountStart(), value.accountStart);
  t.mock.method(globalThis, 'fetch', reply);
  t.after(board.onBoardSettingsChange(broken));
  t.after(board.onBoardSettingsChange(() => seen.push(board.accountStart())));
  assert.deepEqual(await saveBoardSettings(value), { ok: true });
  assert.deepEqual(await board.refreshBoardSettings(), { ok: true });
  assert.deepEqual(errors, [failure, failure, failure]);
  assert.deepEqual(seen, [value.accountStart, value.accountStart]);
});
