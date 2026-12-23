import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import './register-browser-contracts.mjs';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { createBoardSettingsStore, validateBoardSettings, BOARD_SETTINGS_MAX_BYTES } from '../server/board-settings.mjs';
import { boardSettingsDiagnostics } from '../public/joe/board-settings-validation.js';

const { accountStart } = await import('../public/joe/board-settings.js');
const { createBoardSettings } = await import('../public/joe/board-settings-write.js');
const { freshPageSession } = await import('./fixtures/board-session.mjs');

beforeEach(t => { const restore = freshPageSession(); t.after(restore); });

const value = { accountStart: { amountEur: 12.34, date: '2024-02-29' } };
function temporary(t) { const root = scratch('joed-155-store-'); t.after(() => discard(root, 'board settings unit test')); return root; }

test('missing, unset and corrupt storage never invent an account start', t => {
  const dataDir = temporary(t), file = path.join(dataDir, 'board-settings.json');
  const store = createBoardSettingsStore({ dataDir });
  assert.deepEqual(store.read(), { accountStart: null, reason: 'missing' });
  assert.equal(fs.existsSync(file), false, 'reading missing storage does not create it');
  for (const body of ['{', '{}', 'null', JSON.stringify({ ...value, policy: 'paper' }), ' '.repeat(BOARD_SETTINGS_MAX_BYTES + 1)]) {
    fs.writeFileSync(file, body);
    assert.deepEqual(store.read(), { accountStart: null, reason: 'invalid' });
  }
  store.save({ accountStart: null });
  assert.deepEqual(store.read(), { accountStart: null, reason: 'unset' });
});

test('store writes only its own bounded private file, reads after restart and refuses invalid replacements', t => {
  const dataDir = temporary(t), file = path.join(dataDir, 'board-settings.json');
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

test('unreadable storage is unset with a distinct reason', t => {
  const dataDir = temporary(t);
  fs.mkdirSync(path.join(dataDir, 'board-settings.json'));
  assert.deepEqual(createBoardSettingsStore({ dataDir }).read(), { accountStart: null, reason: 'unreadable' });
});

test('board saves refuse linked destinations and changing or revoked proxy records', t => {
  const dataDir = temporary(t), file = path.join(dataDir, 'board-settings.json');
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
});

test('a concurrent board reader sees complete values on either side of the rename', t => {
  const dataDir = temporary(t), reader = createBoardSettingsStore({ dataDir });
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

test('invalid board writes identify the field and leave the last saved bytes intact', t => {
  const dataDir = temporary(t), file = path.join(dataDir, 'board-settings.json');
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
test('page accessor starts unset; private reads and saves expose only validated server values', async () => {
  assert.equal(accountStart(), null);
  const calls = [];
  const client = createBoardSettings({ fetcher: async (...args) => { calls.push(args); return response({ ok: true, ...value, reason: null }); } });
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

test('client hides account start on failed or invalid reads and accepts missing/unset reasons', async () => {
  let body = { ...value, reason: null }, status = 200;
  const client = createBoardSettings({ fetcher: async () => response(body, status) });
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

test('late GET cannot overwrite a newer save; background refresh does not race an active save', async () => {
  let resolveRead, resolveSave;
  const client = createBoardSettings({ fetcher: (_, options) => new Promise(resolve => { if (options.method === 'GET') resolveRead = resolve; else resolveSave = resolve; }) });
  const read = client.refresh(), save = client.save(value);
  assert.equal((await client.refresh()).ok, false);
  resolveSave(response({ ok: true, ...value, reason: null })); await save;
  resolveRead(response({ accountStart: null, reason: 'missing' })); await read;
  assert.deepEqual(client.accountStart(), value.accountStart);
});

test('a save needs a success receipt for the exact reviewed amount/date', async () => {
  let body;
  const client = createBoardSettings({ fetcher: async () => response(body) });
  for (body of [{ ...value, reason: null }, { ok: false, ...value, reason: null },
    { ok: true, accountStart: { ...value.accountStart, amountEur: 99 }, reason: null },
    { ok: true, accountStart: null, reason: 'unset' }]) {
    assert.equal((await client.save(value)).ok, false);
    assert.equal(client.accountStart(), null);
  }
});

test('fetch/body timeouts abort, hide the base, release the save lock and ignore late answers', async () => {
  for (const stage of ['fetch', 'body']) {
    let release, signal;
    const late = new Promise(resolve => { release = resolve; });
    const client = createBoardSettings({ timeoutMs: 5, fetcher: async (_, options) => {
      signal = options.signal;
      if (stage === 'fetch') return late;
      return { status: 200, json: () => late };
    } });
    const answer = await client.save(value);
    assert.equal(answer.ok, false); assert.match(answer.error, /timed out/);
    assert.equal(signal.aborted, true);
    assert.deepEqual(client.snapshot(), { accountStart: null, reason: 'refresh_failed' });
    const body = { ok: true, ...value, reason: null };
    release(stage === 'fetch' ? response(body) : body);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(client.accountStart(), null);
    const retry = await client.save(value);
    assert.equal(retry.ok, true, 'timed-out save releases its lock for a later request');
  }
});

test('JOED-155 Low 4: Settings and hero listeners coexist and unsubscribe independently', async () => {
  const board = await import('../public/joe/board-settings.js');
  const originalFetch = globalThis.fetch;
  const calls = [];
  let offSettings, offHero;
  globalThis.fetch = async () => response({ ...value, reason: null });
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
    globalThis.fetch = originalFetch;
  }
});
