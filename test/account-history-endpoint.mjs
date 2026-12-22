import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { createJoeServer } from '../server.mjs';
import { validateContract } from '../contracts/index.mjs';
import { emptyContinuity } from '../public/joe/history-continuity.js';

const T0 = '2026-10-24T21:59:59.000Z';
const eur = amount => ({ amount, currency: 'EUR' });
function snapshot() {
  const value = JSON.parse(readFileSync(new URL('../fixtures/valid.json', import.meta.url))).data;
  delete value.receivedAt;
  value.generatedAt = value.safety.gateway.checkedAt = value.brokerAccount.observedAt = T0;
  value.brokerAccount.cash = eur('100.00000001');
  return value;
}

const headers = { 'x-auth-request-user': 'synthetic-account-reader' };
function requests(dataDir) {
  const server = createJoeServer({ dataDir, clock: () => T0, inboxToken: 'synthetic-account-test-inbox' });
  // Exercise the actual handler without a listening socket, as board-state
  // tests do. Every persisted path belongs to this disposable fixture.
  return async (url, { method = 'GET', headers = {}, body } = {}) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
    Object.assign(req, { url, method, headers });
    let status, responseHeaders, responseBody;
    const res = { writeHead(code, values) { status = code; responseHeaders = new Headers(values); },
      end(value) { responseBody = value; } };
    await server.listeners('request')[0](req, res);
    return { status, headers: responseHeaders, json: async () => JSON.parse(responseBody) };
  };
}

test('read-only account endpoint exposes both stores with existing auth, cache and CSP; desk endpoint stays v2', async t => {
  const dataDir = scratch('joed-150-http-'); t.after(() => discard(dataDir, 'JOED-150 HTTP fixture'));
  const request = requests(dataDir);
  const route = '/joe/account-history.json';
  assert.equal((await request(route)).status, 401);
  const empty = await request(route, { headers }); assert.equal(empty.status, 200);
  assert.equal((await empty.json()).dailyCloses.reason, 'feed_not_received');
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']) {
    const response = await request(route, { method, headers });
    assert.equal(response.status, 405); assert.equal(response.headers.get('allow'), 'GET');
  }
  assert.equal((await request('/joe/inbox', { method: 'POST',
    headers: { authorization: 'Bearer synthetic-account-test-inbox' }, body: JSON.stringify(snapshot()) })).status, 200);
  const response = await request(route, { headers }), body = await response.json();
  assert.equal(body.schema, 'inspr.joe.account-history.v1');
  assert.deepEqual(body.points, [{ t: T0, account: { observedAt: T0, equity: eur('28000'), cash: eur('100.00000001') } }]);
  assert.equal(body.dailyCloses.schema, 'inspr.joe.account-closes.v1');
  assert.equal(body.dailyCloses.timeZone, 'Europe/Vienna'); assert.equal(body.dailyCloses.reason, null);
  assert.equal(body.dailyCloses.days[0].day, '2026-10-24');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('content-security-policy'), "frame-ancestors 'none'");
  assert.equal(response.headers.get('x-joe-server-now'), T0);
  assert.equal(response.headers.get('x-joe-received-at'), T0);
  const desk = await (await request('/joe/history.json', { headers })).json();
  assert.equal(validateContract('history', desk).ok, true);
  assert.ok(desk.points.every(p => !Object.hasOwn(p, 'account')));
  assert.equal(desk.sizeBytes, statSync(join(dataDir, 'history-state.json')).size);
});

test('reopened endpoints expose ordered backfill, first exact values and only surviving continuity pairs', async t => {
  const dir = scratch('history-backfill-http-');
  t.after(() => discard(dir, 'history backfill fixture'));
  const input = join(dir, 'observations.json');
  function apply(rows) {
    writeFileSync(input, JSON.stringify(rows));
    return JSON.parse(execFileSync(process.execPath, [
      fileURLToPath(new URL('../scripts/backfill-history.mjs', import.meta.url)),
      '--data-dir', dir, '--input', input, '--apply', '--fill-null-gaps',
    ]));
  }
  const at = minutes => new Date(Date.parse('2023-10-29T00:00:00.000Z') + minutes * 60000).toISOString();
  const row = (m, amount) => ({ t: at(m), desks: { joe: { money: { equity: eur(amount) } } },
    account: { observedAt: at(m), equity: eur(amount), cash: eur('0') } });
  apply([row(120, '3'), row(0, '1'), row(60, '2')]);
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
  apply(rows);
  assert.deepEqual(apply(rows).files, []);
  const request = requests(dir);
  const get = async name => (await request(`/joe/${name}.json`, { headers })).json();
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
});
