import assert from 'node:assert/strict';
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
  boardSession.observe('/joe/state.json', { status: 401 });
  receipt.resolve({ ok: true, accountStart: null, reason: 'unset' });
  const outcome = await save;
  assert.equal(outcome.ok, false);
  assert.equal(outcome.abandoned, true);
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
