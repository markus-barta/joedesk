import assert from 'node:assert/strict';
import test from 'node:test';
import { checkBoardPrivacy, checkBoardRequests } from '../scripts/browser/board-requests.mjs';

const navigation = 'http://joedesk.example.test:8080/joe/';
const page = { method: 'GET', url: navigation };
const stub = { gate: true, app: true, text: 'Joe lives at home.' };

function result(audit, ...args) {
  const rows = [];
  audit((ac, name, ok, detail) => rows.push({ ac, name, ok, detail }), ...args);
  assert.equal(rows.length, 1);
  // Neither the check name nor the detail may copy any request or page values.
  assert.ok(!JSON.stringify(rows).includes('synthetic-marker'));
  return rows[0];
}

test('privacy covers every dashboard read, legacy data and board health on either request source', () => {
  // Independent of the audit list and of which loaders the stub happens to run.
  const reads = ['state.json', 'history.json', 'history-continuity.json', 'results.json',
    'fleet-config.json', 'fleet-config/actions.json', 'board-settings.json', 'account-history.json',
    'data.json', 'healthz', '/healthz', '/readyz'];
  for (const path of reads) for (const worker of [false, true]) {
    for (const query of ['', '?v=synthetic-marker&retry=1']) {
      const url = new URL(path + query, worker ? 'http://127.0.0.1:8080/joe/' : navigation).href;
      const attempt = { method: 'GET', url, worker };
      const row = result(checkBoardPrivacy, [page, attempt], navigation, stub);
      assert.equal(row.ok, false, path);
      assert.equal(row.detail.reads, 1);
    }
  }
});

test('the privacy page may load static assets, even with feed names in query strings', () => {
  const assets = ['app.css', 'joe-version.js', 'app.js', 'contracts/common.schema.json',
    'contracts/manifest.json', 'contracts/history.schema.json', 'data.schema.json',
    'market-calendar.json', 'time.mjs', 'vendor/calver/display.json', 'vendor/calver/version.js',
    'v/123.0.0/history-worker.js', 'v/123.0.0/contracts/results.schema.json',
    'v/123.0.0/market-calendar.json', 'v/123.0.0/vendor/calver/display.json'];
  const requests = assets.map(path => ({
    method: 'GET', url: navigation + path + '?v=123.0.0&source=state.json', worker: path.startsWith('v/'),
  }));
  assert.equal(result(checkBoardPrivacy, [page, ...requests], navigation, stub).ok, true);
  assert.equal(result(checkBoardPrivacy, [page, ...requests, { ...page, method: 'HEAD', url: navigation + 'data.json' }],
    navigation, stub).ok, false);
});

test('privacy needs recorded navigation, visible stub, hidden app and expected copy', () => {
  for (const requests of [[], [{ ...page, worker: true }], [{ ...page, url: navigation + 'app.js' }],
    [page, { ...page, url: 'synthetic-marker' }]]) {
    assert.equal(result(checkBoardPrivacy, requests, navigation, stub).ok, false);
  }
  for (const change of [{ gate: false }, { app: false }, { text: 'synthetic-marker' }]) {
    assert.equal(result(checkBoardPrivacy, [page], navigation, { ...stub, ...change }).ok, false);
  }
  assert.equal(result(checkBoardPrivacy, [page], navigation, stub).ok, true);
});

test('AC-5 requires more than 100 requests for design and positive evidence elsewhere', () => {
  for (const [design, boundary] of [[true, 100], [false, 0]]) {
    const requests = Array(boundary).fill(page);
    assert.equal(result(checkBoardRequests, requests, { design }).ok, false);
    requests.push({ ...page, worker: true });
    assert.equal(result(checkBoardRequests, requests, { design }).ok, true);
  }
});

test('AC-5 rejects every non-GET anywhere in either log and reports counts only', () => {
  const attempt = { url: navigation + 'app.js?synthetic-marker', postData: 'synthetic-marker',
    headers: { example: 'synthetic-marker' } };
  for (const design of [false, true]) for (const worker of [false, true]) {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'get', 'synthetic-marker', undefined]) {
      const requests = Array(101).fill(page);
      requests.splice(worker ? requests.length : 0, 0, { ...attempt, worker, method });
      const row = result(checkBoardRequests, requests, { design });
      assert.equal(row.ok, false);
      assert.deepEqual(row.detail, { requests: 102, minimum: design ? 101 : 1,
        nonGet: { page: Number(!worker), worker: Number(worker) } });
    }
  }
});
