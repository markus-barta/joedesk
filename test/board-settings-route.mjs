import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Agent, request as httpRequest } from 'node:http';
import { text } from 'node:stream/consumers';
import path from 'node:path';
import { boardHttpFixture } from './board-http-fixture.mjs';
import { BOARD_SETTINGS_MAX_BYTES, createBoardSettingsStore } from '../server/board-settings.mjs';
import { atomicWrite } from '../server/storage.mjs';
import release from '../release.json' with { type: 'json' };

const value = { accountStart: { amountEur: 12.34, date: '2024-02-29' } };
const encoded = JSON.stringify(value);
const actor = { 'x-auth-request-user': 'fixture-user' };
async function setup(t, options = {}) {
  const { dataDir, listen } = boardHttpFixture(t, 'joed-155-route-');
  const { origin: base } = await listen({ clock: () => '2026-10-29T10:00:00.000Z', ...options });
  const headers = { ...actor, origin: base, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
  // Bound independent reads and paired refusals to two reusable sockets.
  // Inspect each original HTTP response, including redirects.
  const agent = new Agent({ keepAlive: true, maxSockets: 2 });
  t.after(() => agent.destroy());
  const getResponse = (url, { method, headers, body } = {}) => new Promise((resolve, reject) => {
    httpRequest(url, { agent, method, headers }, resolve).on('error', reject).end(body);
  });
  const request = async (init = {}, route = '/joe/board-settings.json', origin = base) => {
    const response = await getResponse(origin + route, init);
    const raw = await text(response);
    return { status: response.statusCode, body: raw ? JSON.parse(raw) : null, headers: response.headers };
  };
  const post = (body = encoded, override = {}) => request({ method: 'POST', headers: { ...headers, ...override },
    body: typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body) });
  return { dataDir, listen, request, post, headers, getResponse };
}

test('HTTP fixture stops both listeners before removing a restart store', async t => {
  const servers = [], closed = [];
  let dir, second;
  await t.test('start two servers with one private store', async t => {
    const { dataDir, listen } = boardHttpFixture(t, 'joed-155-restart-');
    dir = dataDir;
    const track = ({ server }) => {
      servers.push(server);
      server.once('close', () => closed.push(fs.existsSync(dir)));
    };
    track(await listen());
    // Let teardown begin with the second bind still pending.
    second = listen().then(track);
  });
  await second;
  assert.deepEqual(closed, [true, true]);
  assert.ok(servers.every(server => !server.listening));
  if (process.env.CI === 'true') assert.equal(fs.existsSync(dir), false);
});

test('board settings read routes', async t => {
  const s = await setup(t);
  await t.test('new module is served on the existing release paths without changing release coordinates', async () => {
    for (const [name, content] of [
      ['board-settings.js', /export \{ accountStart/],
      ['board-settings-validation.js', /export function validateBoardSettings/],
      ['board-settings-write.js', /export function createBoardSettings/],
    ]) {
      await Promise.all([`/joe/${name}`, `/joe/v/${release.version}/${name}`].map(async route => {
        const response = await s.getResponse(s.headers.origin + route);
        const source = await text(response);
        assert.equal(response.statusCode, 200);
        assert.match(response.headers['content-type'], /javascript/);
        assert.match(source, content);
      }));
    }
  });
  await t.test('GET is authenticated, no-store, CSP protected and gives explicit unset reasons', async () => {
    assert.equal((await s.request()).status, 401);
    const read = await s.request({ headers: actor });
    assert.equal(read.status, 200);
    assert.deepEqual(read.body, { accountStart: null, reason: 'missing' });
    assert.equal(read.headers['cache-control'], 'no-store');
    assert.equal(read.headers['content-security-policy'], "frame-ancestors 'none'");
    assert.equal(read.headers['x-frame-options'], 'DENY');
    assert.equal(read.headers['x-content-type-options'], 'nosniff');
    assert.equal(read.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal((await s.request({ method: 'HEAD' })).status, 401);
    const head = await s.request({ method: 'HEAD', headers: actor });
    assert.equal(head.status, 200); assert.equal(head.body, null);
    fs.writeFileSync(path.join(s.dataDir, 'board-settings.json'), '{');
    assert.deepEqual((await s.request({ headers: actor })).body, { accountStart: null, reason: 'invalid' });
  });

  const file = path.join(s.dataDir, 'board-settings.json');
  const store = createBoardSettingsStore({ dataDir: s.dataDir });
  const stored = token => encoded.replace('12.34', token);
  const saved = amountEur => ({ accountStart: { amountEur, date: value.accountStart.date }, reason: null });
  const invalid = { accountStart: null, reason: 'invalid' };
  async function checkRead(raw, expected) {
    const bytes = Buffer.from(raw);
    fs.writeFileSync(file, bytes);
    const response = await s.request({ headers: actor });
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, expected);
    assert.deepEqual(store.read(), expected);
    assert.ok(fs.readFileSync(file).equals(bytes), 'reading must preserve the stored bytes');
  }

  await t.test('keeps exact decimal and exponent spellings, including large writer amounts', async () => {
    for (const [token, amount] of [
      ['15000.05', 15000.05], ['12.3400', 12.34], ['1234e-2', 12.34], ['1.5e4', 15000],
      ['0.01', 0.01], ['1E-2', 0.01], ['0.001234e4', 12.34],
      ['70368744177664.02', 70368744177664.02], ['90071992547409.90', 90071992547409.9],
    ]) await checkRead(stored(token), saved(amount));
  });

  await t.test('rejects fractional cents and cents rounded up or down, then recovers on the next read', async () => {
    for (const token of [
      '15000.005', '15000.0500000000001', '70368744177664.01', '90071992547409.91',
      '7036874417766401e-2', '9007199254740991e-2',
    ]) await checkRead(stored(token), invalid);
    await checkRead(stored('15000.05'), saved(15000.05));
  });

  await t.test('checks the effective amount after decoding keys and resolving duplicate fields', async () => {
    const escaped = token => stored(token)
      .replace('accountStart', 'account\\u0053tart').replace('amountEur', 'amount\\u0045ur');
    await checkRead(escaped('12.34'), saved(12.34));
    await checkRead(escaped('70368744177664.01'), invalid);
    // Both tokens parse to the same Number, but only one preserves the cents.
    await checkRead(escaped('70368744177664.01,"amountEur":70368744177664.02'), saved(70368744177664.02));
    await checkRead(escaped('70368744177664.02,"amountEur":70368744177664.01'), invalid);
  });

  await t.test('bounds long mantissas and extreme exponents at the storage byte limit', async () => {
    const zeros = '0'.repeat(BOARD_SETTINGS_MAX_BYTES - Buffer.byteLength(encoded));
    const exact = stored('12.34' + zeros);
    await checkRead(exact, saved(12.34));
    await checkRead(exact + ' ', invalid);
    await checkRead(stored('12.34' + zeros.slice(1) + '1'), invalid);
    await checkRead(stored('1234' + '0'.repeat(3900) + 'e-3902'), saved(12.34));
    await checkRead(stored('1.234E+' + '0'.repeat(3900) + '1'), saved(12.34));
    for (const sign of ['+', '-']) await checkRead(stored('1e' + sign + '9'.repeat(3900)), invalid);
  });

  await t.test('preserves strict UTF-8, shape, date, damaged file and clear handling', async () => {
    // A replacement decoder would silently discard the damaged first value.
    const duplicate = '{"accountStart":"€",' + encoded.slice(1);
    const boundary = Buffer.from(duplicate + ' '.repeat(BOARD_SETTINGS_MAX_BYTES - Buffer.byteLength(duplicate)));
    await checkRead(boundary, saved(12.34));
    await checkRead(Buffer.concat([boundary, Buffer.of(32)]), invalid);
    boundary[boundary.indexOf('€')] = 0xff;
    await checkRead(boundary, invalid);
    for (const raw of [encoded.slice(1), stored('"12.34"'), encoded.replace('2024', '2023'),
      stored('12.34,"extra":true'), stored('['.repeat(2000) + ']'.repeat(2000))])
      await checkRead(raw, invalid);
    await checkRead('{"accountStart":null}', { accountStart: null, reason: 'unset' });
  });

  await t.test('a hard-linked setting remains unreadable', async () => {
    fs.writeFileSync(file, encoded);
    fs.linkSync(file, path.join(s.dataDir, 'alias.json'));
    const response = await s.request({ headers: actor });
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { accountStart: null, reason: 'unreadable' });
    assert.ok(fs.readFileSync(file, 'utf8') === encoded);
  });
});

test('write mirrors Fleet Settings identity and CSRF refusals, including Bearer-only requests', async t => {
  const s = await setup(t);
  for (const override of [
    { 'x-auth-request-user': '' }, { 'x-auth-request-user': 'invalid user' },
    { 'x-auth-request-user': '', authorization: 'Bearer fixture-only' },
    { 'x-auth-request-user': 'a'.repeat(161) },
    { origin: 'https://fixture.invalid.evil', 'x-forwarded-host': 'fixture.invalid' },
    { origin: 'https://fixture.invalid:8443', 'x-forwarded-host': 'fixture.invalid' },
    { origin: '' }, { origin: 'https://foreign.invalid' }, { origin: 'null' },
    { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' },
    { 'sec-fetch-site': 'none' },
  ]) {
    const headers = { ...s.headers, ...override };
    const [board, fleet] = await Promise.all([
      s.post(encoded, override),
      s.request({ method: 'POST', headers, body: '{}' }, '/joe/fleet-config/propagate'),
    ]);
    assert.equal(board.status, 403); assert.equal(board.status, fleet.status);
    assert.equal(board.body.error, fleet.body.error);
  }
  assert.equal(fs.existsSync(path.join(s.dataDir, 'board-settings.json')), false);
  const put = await s.request({ method: 'PUT', headers: s.headers, body: encoded });
  assert.equal(put.status, 405);
  assert.equal(put.headers.allow, 'GET, HEAD, POST');
  // Origin is mandatory; Fetch Metadata is optional, just as in Fleet Config.
  assert.equal((await s.post(encoded, { 'sec-fetch-site': '' })).status, 200);
  assert.equal((await s.post(encoded, { 'x-auth-request-user': 'a'.repeat(160) })).status, 200);
  assert.equal((await s.post(encoded, { origin: 'https://fixture.invalid', 'x-forwarded-host': 'fixture.invalid' })).status, 200);
});

test('write rejects content type, JSON, oversize and invalid values without replacing saved settings', async t => {
  const logs = [];
  t.mock.method(console, 'info', message => logs.push(JSON.parse(message)));
  const s = await setup(t);
  assert.equal((await s.post()).status, 200);
  const limit = 262144;
  const padded = encoded.padEnd(limit);
  const exact = await s.post(padded);
  assert.equal(exact.status, 200);
  assert.deepEqual(exact.body, { ok: true, ...value, reason: null });
  const file = path.join(s.dataDir, 'board-settings.json'), before = fs.readFileSync(file);
  for (const [body, headers, status] of [
    [encoded, { 'content-type': 'text/plain' }, 415], [encoded, { 'content-type': '' }, 415],
    ['{', {}, 400], [' '.repeat(limit + 1), {}, 413], [padded + ' ', {}, 413],
    [padded + ' ', { 'transfer-encoding': 'chunked' }, 413],
    [Buffer.concat([Buffer.from('{"accountStart":"'), Buffer.from([0xff]), Buffer.from('"}')]), {}, 400],
    ['', {}, 400], [null, {}, 422], [[], {}, 422], [{ accountStart: false }, {}, 422],
    ['{"accountStart":null,"__proto__":"PRIVATE_SENTINEL"}', {}, 422],
    ['{"accountStart":{"amountEur":1e999,"date":"2024-02-29"}}', {}, 422],
    [{ ...value, actor: 'fixture' }, {}, 422], [{ accountStart: { amountEur: 0, date: '2024-02-29' } }, {}, 422],
    [{ accountStart: { amountEur: 1.001, date: '2024-02-29' } }, {}, 422],
    [{ accountStart: { amountEur: 1, date: '2023-02-29' } }, {}, 422],
  ]) {
    const count = logs.length;
    const answer = await s.post(body, headers);
    assert.equal(answer.status, status); assert.equal(answer.body.ok, false); assert.ok(answer.body.error);
    assert.equal(logs.length, count + 1);
    assert.equal(logs.at(-1).outcome, 'failure');
    assert.doesNotMatch(JSON.stringify([answer.body, logs.at(-1)]), /PRIVATE_SENTINEL/);
    assert.deepEqual(fs.readFileSync(file), before);
    assert.deepEqual((await s.request({ headers: actor })).body, { ...value, reason: null });
  }
});

test('save, restart read and clear never modify executor policy and log only actor/keys/outcome', async t => {
  const logs = [];
  t.mock.method(console, 'info', text => logs.push(JSON.parse(text)));
  const s = await setup(t);
  const policy = fs.readFileSync(new URL('../public/joe/fleet-config.example.json', import.meta.url), 'utf8');
  fs.writeFileSync(path.join(s.dataDir, 'fleet-config.json'), policy);
  const answer = await s.post();
  assert.equal(answer.status, 200); assert.deepEqual(answer.body, { ok: true, ...value, reason: null });
  assert.equal(fs.readFileSync(path.join(s.dataDir, 'fleet-config.json'), 'utf8'), policy);
  assert.equal(fs.existsSync(path.join(s.dataDir, 'fleet-config-actions.json')), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.dataDir, 'board-settings.json'), 'utf8')), value);
  const restarted = await s.listen();
  const read = await s.request({ headers: actor }, '/joe/board-settings.json', restarted.origin);
  assert.equal(read.status, 200);
  assert.deepEqual(read.body, { ...value, reason: null });
  assert.deepEqual((await s.post({ accountStart: null })).body, { ok: true, accountStart: null, reason: 'unset' });
  assert.deepEqual((await s.request({ headers: actor })).body, { accountStart: null, reason: 'unset' });
  assert.deepEqual(logs.map(log => [log.outcome, log.reason]), [['pending', 'write_started'], ['success', 'saved'], ['pending', 'write_started'], ['success', 'saved']]);
  for (const log of logs) {
    assert.equal(log.actor, actor['x-auth-request-user']);
    assert.deepEqual(log.changedKeys, ['accountStart']);
    assert.deepEqual(Object.keys(log).sort(), ['actor', 'at', 'changedKeys', 'event', 'outcome', 'reason']);
  }
});

test('failed atomic writes return a clear failure and preserve the previous base', async t => {
  const logs = [];
  t.mock.method(console, 'info', message => logs.push(JSON.parse(message)));
  let fail = false;
  const s = await setup(t, { write: (file, ...args) => {
    if (!fail || !file.endsWith('board-settings.json')) return atomicWrite(file, ...args);
    if (fail === 'committed') atomicWrite(file, ...args);
    throw Object.assign(new Error('fixture failure'), { committed: fail === 'committed' });
  } });
  assert.equal((await s.post()).status, 200); fail = true;
  const answer = await s.post({ accountStart: null });
  assert.equal(answer.status, 500); assert.equal(answer.body.error, 'board settings store failed');
  assert.deepEqual((await s.request({ headers: actor })).body, { ...value, reason: null });
  fail = 'committed';
  const uncertain = await s.post({ accountStart: null });
  assert.equal(uncertain.status, 500);
  assert.deepEqual(uncertain.body, { ok: false, error: 'board settings replaced but durability could not be confirmed; reload before retrying' });
  assert.deepEqual((await s.request({ headers: actor })).body, { accountStart: null, reason: 'unset' });
  assert.deepEqual(logs.slice(2).map(log => [log.outcome, log.reason]), [
    ['pending', 'write_started'], ['failure', 'store_failed'], ['pending', 'write_started'], ['failure', 'store_failed'],
  ]);
  assert.equal(fs.existsSync(path.join(s.dataDir, 'board-settings.json.next')), false);
  fail = false;
  assert.equal((await s.post()).status, 200);
});
