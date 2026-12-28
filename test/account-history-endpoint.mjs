import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { execFile } from 'node:child_process';
import { linkSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { PassThrough, Readable } from 'node:stream';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { boardStoreFactory } from './board-http-fixture.mjs';
import valid from '../fixtures/valid.json' with { type: 'json' };
import { createJoeServer } from '../server.mjs';
import { CONTRACTS, validateContract } from '../contracts/index.mjs';
import { emptyContinuity } from '../public/joe/history-continuity.js';

const T0 = '2026-10-24T21:59:59.000Z';
const sample = { ...valid.data };
delete sample.receivedAt;
const eur = amount => ({ amount, currency: 'EUR' });
function snapshot(t = T0, seq = sample.seq) {
  return JSON.stringify({ ...sample, seq, generatedAt: t,
    safety: { ...sample.safety, gateway: { ...sample.safety.gateway, checkedAt: t } },
    brokerAccount: { ...sample.brokerAccount, observedAt: t, cash: eur('100.00000001') } });
}

const headers = { 'x-auth-request-user': 'synthetic-account-reader' };
const post = { method: 'POST', headers: { authorization: 'Bearer synthetic-account-test-inbox' } };
const upload = { ...post, body: snapshot() };
// Each endpoint still has a private store. Drain them in one suite cleanup.
const newStore = boardStoreFactory('joed-account-endpoints-');

function requests(dataDir, clock = () => T0) {
  const server = createJoeServer({ dataDir, clock, inboxToken: 'synthetic-account-test-inbox' });
  const [handle] = server.listeners('request');
  // Exercise the actual handler without a listening socket, as board-state
  // tests do. Every persisted path belongs to this disposable fixture.
  async function request(url, { method = 'GET', headers = {}, body } = {}) {
    const payload = typeof body === 'string' ? Buffer.from(body) : body;
    const req = payload instanceof Readable ? payload : Readable.from(payload === undefined ? [] : [payload]);
    Object.assign(req, { url, method, headers });
    let status, responseHeaders, responseBody;
    const res = { writeHead(code, values) { assert.equal(status, undefined); status = code; responseHeaders = new Headers(values); },
      end(value) { assert.equal(responseBody, undefined); responseBody = value; } };
    await handle(req, res);
    assert.equal(responseHeaders.get('content-type'), 'application/json; charset=utf-8', url);
    assert.equal(responseHeaders.get('content-length'), String(Buffer.byteLength(responseBody)), url);
    assert.equal(responseHeaders.get('cache-control'), 'no-store', url);
    assert.equal(responseHeaders.get('x-joedesk-origin'), 'app', url);
    return { status, headers: responseHeaders, body: JSON.parse(responseBody), raw: responseBody };
  }
  return Object.assign(request, { model: server.readModel });
}

async function readHistory(request, name, receivedAt = T0) {
  const response = await request(`/joe/${name}.json`, { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-joe-received-at'), receivedAt);
  return response.body;
}

test('a concurrent incomplete inbox upload cannot replace or degrade a completed snapshot', { timeout: 5000 }, async () => {
  const dir = newStore();
  const request = requests(dir);
  const body = new PassThrough();
  const pending = request('/joe/inbox', { ...post, body });
  let before, aborted;
  try {
    body.write('{"schema":');
    const accepted = await request('/joe/inbox', upload);
    assert.equal(accepted.status, 200);
    before = (await request('/joe/healthz')).body;
  } finally {
    body.destroy();
    aborted = await pending;
  }
  assert.equal(aborted.status, 400);
  for (const event of ['data', 'end', 'aborted', 'error', 'close']) assert.equal(body.listenerCount(event), 0, event);
  const short = await request('/joe/inbox', { ...post, headers: { ...post.headers, 'content-length': '55' }, body: '{}' });
  assert.equal(short.status, 400);
  assert.deepEqual((await request('/joe/healthz')).body, before);
  assert.equal(readdirSync(dir).includes('feed-rejections.json'), false);
  const reopened = await readHistory(requests(dir), 'account-history');
  assert.equal(reopened.points.length, 1);
  assert.equal(reopened.dailyCloses.days.length, 1);
});

test('the inbox releases its body listeners after completion, failure and early size rejection', async () => {
  const dir = newStore();
  const request = requests(dir);
  for (const [payload, status] of [[upload.body, 200], ['{', 400], ['x'.repeat(CONTRACTS.limits.data + 1), 413]]) {
    const body = new PassThrough();
    const pending = request('/joe/inbox', { ...post, body });
    body.end(payload);
    assert.equal((await pending).status, status);
    for (const event of ['data', 'end', 'aborted', 'error', 'close']) assert.equal(body.listenerCount(event), 0, event);
  }
});

test('health cannot confirm a gateway watermark later than the stored snapshot receipt', async () => {
  const dir = newStore();
  assert.equal((await requests(dir)('/joe/inbox', upload)).status, 200);
  const file = join(dir, 'data-state.json'), stored = JSON.parse(readFileSync(file));
  stored.gatewayProgress.advancedAt = new Date(Date.parse(T0) + 1000).toISOString();
  const bytes = JSON.stringify(stored);
  writeFileSync(file, bytes);
  let now = T0;
  const request = requests(dir, () => now);
  for (const time of [T0, stored.gatewayProgress.advancedAt]) {
    now = time;
    const response = await request('/joe/healthz');
    assert.equal(response.status, 200);
    const health = response.body;
    assert.equal(validateContract('healthz', health).ok, true);
    assert.deepEqual(health.gateway, { confirmed: false, checkAgeSeconds: null, reason: 'contract_invalid' });
    assert.equal(health.feeds.history.state, 'fresh');
  }
  assert.equal(readFileSync(file, 'utf8'), bytes);
});

test('malformed targets and disallowed methods return bounded JSON and route-specific headers', async () => {
  const dir = newStore();
  const request = requests(dir);
  const malformed = await request('/joe/healthz', { headers: { host: '[invalid' } });
  assert.equal(malformed.status, 400);
  assert.deepEqual(malformed.body, { ok: false, reason: 'contract_invalid' });
  for (const [path, method, allow] of [['healthz', 'POST', 'GET, HEAD'], ['history.json', 'PUT', 'GET, HEAD'],
    ['inbox', 'GET', 'POST'], ['inbox/results', 'GET', 'POST']]) {
    const response = await request('/joe/' + path, { method, headers });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), allow);
  }
  assert.deepEqual(readdirSync(dir), []);
});

async function checkHistory(t, request, value, encodings, { now = T0, reason = null, method = 'GET' } = {}) {
  const expected = JSON.stringify(value) + '\n';
  const stringify = t.mock.method(JSON, 'stringify');
  try {
    const response = await request('/joe/history.json', { method, headers });
    assert.equal(response.status, 200);
    // The handler supplies the same string for HEAD. Node suppresses it on the wire.
    assert.equal(response.raw, expected);
    assert.equal(response.headers.get('x-joe-server-now'), now);
    assert.equal(response.headers.get('x-joe-received-at'), value.receivedAt);
    assert.equal(response.headers.get('x-joe-feed-reason'), reason);
    assert.equal(response.headers.has('etag'), false);
    assert.equal(stringify.mock.calls.filter(call => call.arguments[0] === value).length, encodings);
  } finally {
    stringify.mock.restore();
  }
}

test('History encodes each view once across GET, HEAD, rejection and clock recovery', async t => {
  let now = T0;
  const request = requests(newStore(), () => now);
  const empty = await request('/joe/history.json', { headers });
  assert.equal(empty.status, 503);
  assert.equal(empty.headers.get('x-joe-feed-reason'), 'feed_not_received');
  assert.equal(empty.headers.has('x-joe-received-at'), false);
  assert.equal((await request('/joe/inbox', upload)).status, 200);
  const first = request.model.feeds().history.value;
  await checkHistory(t, request, first, 1);
  const denied = await request('/joe/history.json');
  assert.equal(denied.status, 401);
  assert.deepEqual(denied.body, { ok: false, reason: 'auth_required' });
  assert.equal(denied.headers.has('x-joe-received-at'), false);
  assert.equal(denied.headers.has('x-joe-server-now'), false);

  now = '2026-10-24T22:00:00.000Z';
  await checkHistory(t, request, first, 0, { now, method: 'HEAD' });
  const reason = 'history_write_failed';
  request.model.reject(reason, 503, 'history');
  assert.equal(request.model.feeds().history.value, first);
  await checkHistory(t, request, first, 0, { now, reason });
  now = '2026-10-24T21:59:58.000Z';
  await checkHistory(t, request, first, 0, { now, reason: 'clock_regressed' });
  now = '2026-10-24T22:01:00.000Z';
  await checkHistory(t, request, first, 0, { now, reason });
  assert.equal((await request('/joe/inbox', { ...post, body: snapshot(now, sample.seq + 1) })).status, 200);
  const next = request.model.feeds().history.value;
  assert.notEqual(next, first);
  assert.equal(next.receivedAt, now);
  await checkHistory(t, request, next, 1, { now });
  await checkHistory(t, request, next, 0, { now });
});

test('History keeps one body per server by owned identity and re-encodes mutable inputs', async t => {
  function seeded(detail) {
    const request = requests(newStore());
    const data = JSON.parse(snapshot());
    data.desks[0].accounting = { periodStart: T0, method: 'execution-fifo-net-current-fx', detail };
    assert.ok(request.model.accept(data).ok);
    return request;
  }
  const left = seeded('€界'), right = seeded('界€');
  const a = left.model.feeds().history.value, b = right.model.feeds().history.value;
  assert.equal(a.seq, b.seq);
  assert.equal(a.sizeBytes, b.sizeBytes);
  const json = JSON.stringify(a);
  assert.ok(Buffer.byteLength(json) > json.length);
  await checkHistory(t, left, a, 1);
  await checkHistory(t, right, b, 1);
  await checkHistory(t, left, a, 0);

  // Share the exact view across servers, then revisit the evicted view with identical metadata.
  let value = a;
  t.mock.method(right.model, 'feeds', () => ({ history: { value } }));
  await checkHistory(t, right, a, 1);
  await checkHistory(t, right, a, 0);
  value = b;
  await checkHistory(t, right, b, 1);
  value = Object.freeze(structuredClone(b));
  await checkHistory(t, right, value, 1);
  value.points[0].desks.j.accounting.detail = '€€';
  await checkHistory(t, right, value, 1);
});

test('audit retries replace a partial file and refuse links to account history', async t => {
  t.mock.method(console, 'error', () => {});
  for (const link of [linkSync, symlinkSync, null]) {
    const dir = newStore();
    const request = requests(dir);
    assert.equal((await request('/joe/inbox', upload)).status, 200);
    const file = join(dir, 'account-history-state.json'), before = readFileSync(file);
    const audit = join(dir, 'fleet-config-actions.json');
    if (link) link(file, audit + '.next');
    else writeFileSync(audit + '.next', '{"entries":[' + ' '.repeat(2048));
    const response = await request('/joe/fleet-config/propagate', { method: 'POST',
      headers: { ...headers, host: 'board.invalid', origin: 'https://board.invalid', 'content-type': 'application/json' },
      body: Buffer.from([0x22, 0xff, 0x22]) });
    assert.equal(response.status, 400);
    assert.deepEqual(readFileSync(file), before);
    if (link) {
      assert.deepEqual(response.body.audit, { recorded: false });
      assert.equal(readdirSync(dir).includes('fleet-config-actions.json'), false);
    } else {
      assert.deepEqual(JSON.parse(readFileSync(audit)).entries, [response.body.action]);
      assert.equal(statSync(audit).mode & 0o777, 0o600);
      assert.equal(readdirSync(dir).includes('fleet-config-actions.json.next'), false);
    }
  }
});

test('read-only account endpoint exposes both stores with existing auth, cache and CSP; desk endpoint stays v2', async () => {
  const dataDir = newStore();
  const request = requests(dataDir);
  const route = '/joe/account-history.json';
  for (const path of [route, '/joe/history.json', '/joe/history-continuity.json']) {
    const denied = await request(path);
    assert.equal(denied.status, 401);
    assert.deepEqual(denied.body, { ok: false, reason: 'auth_required' });
    assert.equal(denied.headers.has('x-joe-received-at'), false);
  }
  const empty = await request(route, { headers }); assert.equal(empty.status, 200);
  assert.deepEqual(empty.body, { schema: 'inspr.joe.account-history.v1', generatedAt: null, receivedAt: null,
    reason: 'feed_not_received', points: [], dailyCloses: { schema: 'inspr.joe.account-closes.v1',
      timeZone: 'Europe/Vienna', reason: 'feed_not_received', days: [] } });
  assert.equal(empty.headers.get('x-joe-feed-reason'), 'feed_not_received');
  assert.equal(empty.headers.has('x-joe-received-at'), false);
  const missing = await request('/joe/history.json', { headers });
  assert.equal(missing.status, 503);
  assert.deepEqual(missing.body, { ok: false, schema: CONTRACTS.contracts.history, reason: 'feed_not_received' });
  assert.deepEqual(await readHistory(request, 'history-continuity', null), emptyContinuity());
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']) {
    const response = await request(route, { method, headers });
    assert.equal(response.status, 405); assert.equal(response.headers.get('allow'), 'GET');
    assert.deepEqual(response.body, { ok: false, error: 'method not allowed' });
  }
  assert.deepEqual(readdirSync(dataDir), []);
  assert.equal((await request('/joe/inbox', upload)).status, 200);
  const response = await request(route, { headers }), body = response.body;
  assert.equal(response.status, 200);
  assert.equal(body.schema, 'inspr.joe.account-history.v1');
  assert.deepEqual([body.generatedAt, body.receivedAt, body.reason], [T0, T0, null]);
  assert.deepEqual(body.points, [{ t: T0, account: { observedAt: T0, equity: eur('28000'), cash: eur('100.00000001') } }]);
  assert.equal(body.dailyCloses.schema, 'inspr.joe.account-closes.v1');
  assert.equal(body.dailyCloses.timeZone, 'Europe/Vienna'); assert.equal(body.dailyCloses.reason, null);
  assert.deepEqual(body.dailyCloses.days, [{ day: '2026-10-24', t: T0, equity: eur('28000'), equityAt: T0,
    cash: eur('100.00000001'), cashAt: T0 }]);
  assert.equal(response.headers.has('x-joe-feed-reason'), false);
  assert.equal(response.headers.get('content-security-policy'), "frame-ancestors 'none'");
  assert.equal(response.headers.get('x-joe-server-now'), T0);
  assert.equal(response.headers.get('x-joe-received-at'), T0);
  const desk = await readHistory(request, 'history');
  assert.equal(validateContract('history', desk).ok, true);
  assert.ok(desk.points.every(p => !Object.hasOwn(p, 'account')));
  assert.equal(desk.sizeBytes, statSync(join(dataDir, 'history-state.json')).size);
});

test('reopening keeps both sides of Vienna leap-day midnight after decades without a report', async () => {
  const dir = newStore();
  const times = ['2000-02-29T22:59:59.999Z', '2000-02-29T23:00:00.000Z', T0];
  let now = times[0];
  const push = requests(dir, () => now);
  for (const [i, time] of times.entries()) {
    now = time;
    const reply = await push('/joe/inbox', { ...post, body: snapshot(time, sample.seq + i) });
    assert.equal(reply.status, 200);
    assert.equal(reply.body.historyPoints, i + 1);
  }
  const request = requests(dir);
  const account = await readHistory(request, 'account-history');
  const history = await readHistory(request, 'history');
  assert.equal(validateContract('history', history).ok, true);
  for (const series of [history, account]) assert.deepEqual(series.points.map(p => p.t), times);
  assert.deepEqual(account.dailyCloses.days.map(d => [d.day, d.equityAt, d.cashAt, d.cash.amount]),
    ['2000-02-29', '2000-03-01', '2026-10-24'].map((day, i) => [day, times[i], times[i], '100.00000001']));
  assert.deepEqual(await readHistory(request, 'history-continuity'), emptyContinuity(history.seq));
});

// Both CI entry points run the full retention suite. Its original tests keep
// their order while our independent CLI works on a separate directory.
describe('history retention and backfill', { concurrency: 2 }, () => {
  test('reopened endpoints expose ordered backfill, first exact values and only surviving continuity pairs', reopenedBackfill);
  describe('unlimited retention', { concurrency: 1 }, async () => {
    await import('./history-unlimited-retention.mjs');
  });
});

async function reopenedBackfill() {
  const dir = newStore();
  const input = join(dir, 'observations.json');
  const run = promisify(execFile);
  const script = fileURLToPath(new URL('../scripts/backfill-history.mjs', import.meta.url));
  async function apply(rows) {
    writeFileSync(input, JSON.stringify(rows));
    const { stdout, stderr } = await run(process.execPath, [script,
      '--data-dir', dir, '--input', input, '--apply', '--fill-null-gaps',
    ], { timeout: 60000 });
    assert.equal(stderr, '');
    return JSON.parse(stdout);
  }
  const start = Date.parse('2023-10-29T00:00:00.000Z');
  const at = minutes => new Date(start + minutes * 60000).toISOString();
  const row = (m, amount) => ({ t: at(m), desks: { joe: { money: { equity: eur(amount) } } },
    account: { observedAt: at(m), equity: eur(amount), cash: eur('0') } });
  await apply([row(120, '3'), row(0, '1'), row(60, '2')]);
  const initial = JSON.parse(readFileSync(join(dir, 'history-state.json'))).value;
  writeFileSync(join(dir, 'history-continuity.json'), JSON.stringify({ ...emptyContinuity(initial.seq),
    intervals: [[at(0), at(60)], [at(60), at(120)]] }));

  const partial = row(30, '1.00000001');
  partial.account.cash = null;
  partial.account.reasons = { cash: 'upstream_lost' };
  const repair = row(30, '999');
  repair.desks.j = { historyBasis: 'brief', money: { equity: eur('-2') } };
  repair.account.cash = eur('-0.00000001');
  const rows = [partial, row(-180 * 1440, '0'), repair, row(60, '999')];
  await apply(rows);
  assert.deepEqual((await apply(rows)).files, []);
  const request = requests(dir, () => initial.receivedAt);
  const get = name => readHistory(request, name, initial.receivedAt);
  const history = await get('history'), account = await get('account-history');
  assert.equal(validateContract('history', history).ok, true);
  assert.equal(history.receivedAt, initial.receivedAt);
  assert.equal(account.receivedAt, initial.receivedAt);
  assert.equal(history.seq, initial.seq + 1);
  for (const series of [history, account]) {
    assert.deepEqual(series.points.map(p => p.t), [-180 * 1440, 0, 30, 60, 120].map(at));
  }
  assert.deepEqual(history.points.filter(p => p.desks.j).map(p => p.t), [at(30)]);
  assert.deepEqual(history.points[2].desks, { ...partial.desks, j: repair.desks.j });
  assert.deepEqual(history.points[2].totals, {});
  assert.deepEqual(account.points[2].account, { observedAt: at(30), equity: eur('1.00000001'), cash: repair.account.cash });
  assert.deepEqual(history.points[3], initial.points[1]);
  assert.deepEqual(account.dailyCloses.days.map(d => d.equity.amount), ['0', '3']);
  assert.deepEqual(await get('history-continuity'), { ...emptyContinuity(history.seq), intervals: [[at(60), at(120)]] });
}
