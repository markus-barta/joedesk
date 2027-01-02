import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { acceptSnapshot } from '../contracts/accept.mjs';
import { acceptRead } from '../contracts/read.mjs';
import { panelStates, stateTable, PANELS } from '../contracts/panel-state.mjs';
import { validateContract } from '../contracts/index.mjs';
import { healthProjection } from '../server/health.mjs';
import release from '../release.json' with { type: 'json' };

// Package CI runs this entry, so register both standalone suites here.
import './history-health-clock.mjs';
import './results-store-ambiguity.mjs';

const read = file => JSON.parse(readFileSync(new URL(`../fixtures/${file}`, import.meta.url)));
const valid = read('valid.json');
const table = read('panel-state-table.json');
const panelNames = [...PANELS].sort();
const feedsTemplate = Object.fromEntries(['data', 'history', 'results', 'fleet-config'].map(kind => [kind, {
  value: valid[kind], receivedAt: valid.data.receivedAt,
  generatedAdvancedAt: valid.data.receivedAt, status: 200, reason: null,
}]));
// The table varies feed envelopes, never the accepted payloads or prior
// panel values. Fail immediately if a case tries to mutate that baseline.
function freezeTree(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freezeTree(child);
  }
  return value;
}
freezeTree(feedsTemplate);
const previousPanels = freezeTree(panelStates(feedsTemplate, valid.data.receivedAt));

test('health isolates missing feeds, malformed receipts and unknown diagnostics', () => {
  const feeds = structuredClone(feedsTemplate), now = valid.data.receivedAt;
  delete feeds.results;
  delete feeds.history.value.receivedAt;
  delete feeds.history.receivedAt;
  feeds['fleet-config'].reason = 'private failure detail';
  const model = { feeds: () => feeds, panels: () => ({ gateway: { ageSeconds: 0, reason: null } }) };
  const health = healthProjection(model, release, now);
  assert.equal(validateContract('healthz', health).ok, true);
  assert.deepEqual(health.feeds.results, { state: 'not reported', ageSeconds: null, reason: 'feed_not_received' });
  assert.deepEqual(health.feeds.history, { state: 'broken', ageSeconds: null, reason: 'contract_invalid' });
  assert.deepEqual(health.feeds['fleet-config'], { state: 'broken', ageSeconds: 0, reason: 'contract_invalid' });
  assert.equal(health.gateway.confirmed, true);
  delete feeds.data;
  const cold = healthProjection(model, release, now);
  assert.deepEqual(cold.gateway, { confirmed: false, checkAgeSeconds: null, reason: 'gateway_unconfirmed' });
  assert.equal(cold.snapshotAgeSeconds, null);
});

test('fixture table is exhaustive for a–j and declares every panel', () => {
  assert.deepEqual(table.panels, PANELS);
  assert.deepEqual([...new Set(table.cases.map(c => c.failureClass))].sort(), 'abcdefghij'.split(''));
  assert.equal(new Set(table.cases.map(c => c.id)).size, table.cases.length);
  assert.equal(new Set(table.cases.map(c => c.file)).size, table.cases.length);
});

test('JOED-34 failure fixture: a closed partial day without reasons retains the accepted results', () => {
  const fixture = read('failures/results-closed-partial-without-reasons.json');
  const previous = structuredClone(feedsTemplate.results);
  const accepted = acceptSnapshot(fixture.feed, fixture.payload, previous, fixture.receivedAt);
  assert.equal(accepted.status, fixture.expectedStatus);
  assert.equal(accepted.reason, 'contract_invalid');
  assert.deepEqual(accepted.errors, fixture.expectedErrors);
  assert.strictEqual(accepted.value, previous.value);
  assert.equal(accepted.value.receivedAt, valid.results.receivedAt);
});

for (const entry of table.cases) test(`fixture ${entry.failureClass}: ${entry.id}`, () => {
  const fixture = read(entry.file);
  assert.equal(fixture.id, entry.id);
  assert.equal(fixture.failureClass, entry.failureClass);
  assert.deepEqual(Object.keys(fixture.expected).sort(), panelNames);
  const feeds = Object.fromEntries(Object.entries(feedsTemplate).map(([key, feed]) => [key, { ...feed }]));
  if (fixture.transportReason) {
    feeds[fixture.feed].reason = fixture.transportReason;
  } else {
    const accepted = acceptSnapshot(fixture.feed, fixture.payload, feeds[fixture.feed], fixture.receivedAt);
    assert.equal(accepted.status, fixture.expectedStatus);
    if (accepted.status === 422) {
      assert.ok(fixture.expectedErrors?.length, 'every 422 fixture names its failing rules and paths');
      assert.strictEqual(accepted.value, feeds[fixture.feed].value);
      assert.equal(accepted.value.receivedAt, valid[fixture.feed].receivedAt);
      assert.ok(Date.parse(fixture.receivedAt) > Date.parse(accepted.value.receivedAt), 'rejection must be later than last-good');
    }
    for (const error of fixture.expectedErrors || []) assert.ok(accepted.errors.some(e =>
      e.path === error.path && e.rule === error.rule), JSON.stringify(error));
    feeds[fixture.feed] = accepted;
  }
  if (fixture.fleetConfig) {
    assert.equal(validateContract('fleet-config', fixture.fleetConfig).ok, true);
    feeds['fleet-config'].value = fixture.fleetConfig;
  }
  for (const kind of fixture.absentFeeds || []) delete feeds[kind];
  const states = panelStates(feeds, fixture.now, previousPanels);
  assert.deepEqual(stateTable(states), fixture.expected);
  for (const [panel, symbols] of Object.entries(fixture.expectedRows || {})) {
    assert.deepEqual(states[panel].value.map(row => row.symbol), symbols);
  }
  if (fixture.transportReason) assert.strictEqual(feeds[fixture.feed].value.schema, valid[fixture.feed].schema);
});

const atMs = ms => new Date(Date.parse(valid.data.receivedAt) + ms).toISOString();
function nextData(step, lead = 0) {
  const elapsed = step * 10000;
  return { ...valid.data, seq: valid.data.seq + step, receivedAt: atMs(elapsed), generatedAt: atMs(elapsed + lead) };
}

test('paper data reads match ingress at the five-second receipt boundary', () => {
  const { receivedAt, ...producer } = valid.data;
  for (const [lead, status, reason] of [
    [-61000, 200, null], [4999, 200, null], [5000, 200, null], [5001, 422, 'clock_ahead'],
  ]) {
    // Keep the producer and its gateway check identical, varying only the server receipt.
    const receipt = atMs(-lead);
    const ingress = acceptSnapshot('data', producer, null, receipt);
    assert.deepEqual([ingress.status, ingress.reason], [status, reason], `${lead} ms at ingress`);
    const payload = { ...producer, receivedAt: receipt };
    assert.deepEqual(ingress.value, reason ? null : payload);
    const served = acceptRead('data', { status: 200, payload });
    assert.deepEqual(served, { value: reason ? null : payload, reason }, `${lead} ms on first read`);
  }
  // Neither optional envelope stamp can excuse a lead over the payload's own receipt.
  const payload = { ...producer, receivedAt: atMs(-5001) };
  assert.deepEqual(acceptRead('data', { status: 200, payload, receivedAt, generatedAdvancedAt: receivedAt }),
    { value: null, reason: 'clock_ahead' });
});

test('paper data reads keep failure precedence and leave other feeds alone', () => {
  const future = { ...valid.data, generatedAt: atMs(5001) };
  for (const [patch, reason] of [
    [{ redirected: true, reason: 'unknown' }, 'auth_required'],
    [{ status: 401 }, 'auth_required'], [{ status: 403 }, 'auth_required'],
    [{ status: 404 }, 'route_not_found'], [{ status: 503 }, 'refresh_failed'],
    [{ status: 503, reason: 'feed_not_received' }, 'feed_not_received'],
    [{ reason: 'unknown' }, 'contract_invalid'],
    [{ payload: { ...future, schema: 'unknown' } }, 'schema_unsupported'],
    [{ payload: { ...future, desks: [] } }, 'contract_invalid'],
    [{ payload: { ...future, receivedAt: null } }, 'contract_invalid'],
    [{ payload: { ...future, generatedAt: 'bad' } }, 'contract_invalid'],
  ]) {
    assert.deepEqual(acceptRead('data', { status: 200, payload: future, ...patch }), { value: null, reason });
  }
  for (const kind of ['history', 'results']) {
    const payload = { ...valid[kind], generatedAt: atMs(5001) };
    assert.deepEqual(acceptRead(kind, { status: 200, payload }), { value: payload, reason: null });
  }
});

test('paper data reads retain a served last-good value and its progress until a clean read', () => {
  const receivedAt = valid.data.receivedAt;
  const gatewayProgress = { checkedAt: receivedAt, advancedAt: receivedAt, initialAgeMs: 0 };
  const stamps = { receivedAt, generatedAdvancedAt: receivedAt, gatewayProgress };
  const good = { status: 200, payload: valid.data, ...stamps };
  const served = acceptRead('data', { ...good, reason: 'clock_ahead' });
  assert.deepEqual(served, { value: valid.data, reason: 'clock_ahead', ...stamps });
  const prior = freezeTree(acceptRead('data', good, served));
  assert.deepEqual(prior, { ...served, reason: null });
  let read = prior;
  for (const step of [1, 2]) {
    const payload = nextData(step, 5001);
    read = acceptRead('data', { status: 200, payload, receivedAt: payload.receivedAt, generatedAdvancedAt: payload.receivedAt,
      gatewayProgress: { checkedAt: receivedAt, advancedAt: payload.receivedAt, initialAgeMs: step * 10000 + 5001 } }, read);
    assert.deepEqual(read, { ...prior, reason: 'clock_ahead' });
    assert.strictEqual(read.value, prior.value);
    assert.strictEqual(read.gatewayProgress, gatewayProgress);
  }
  const recovered = nextData(3, 5000);
  assert.deepEqual(acceptRead('data', { status: 200, payload: recovered }, read), { value: recovered, reason: null });
});

test('paper data reads preserve the Board clock and server panels across future generations', async t => {
  await import('./fixtures/preview-dom.mjs');
  const { createFeed } = await import('../public/joe/feed.js');
  let elapsed = 0, body;
  t.mock.method(performance, 'now', () => elapsed);
  t.mock.method(globalThis, 'fetch', async () => Response.json(body));
  const feed = createFeed(() => {});
  t.after(async () => { feed.stop(); await feed.whenIdle(); });
  body = { serverNow: atMs(0), feeds: { data: { value: { ...valid.data, receivedAt: atMs(-5001) } } } };
  await feed.refreshState();
  assert.deepEqual(feed.feeds.data, { value: null, reason: 'clock_ahead' });
  assert.equal(feed.now(), null);

  const value = structuredClone(valid.data);
  value.desks[0].money.reasons = { equity: 'retained_values' };
  const key = 'desks.j.equity', panel = { value: value.desks[0].money.equity, valueReceivedAt: atMs(-10000) };
  body = { serverNow: atMs(0), feeds: { data: { value } }, panels: { [key]: panel } };
  await feed.refreshState();
  const good = feed.feeds.data;
  assert.equal(good.reason, null);
  for (const step of [1, 2]) {
    elapsed = step * 1000;
    body = { serverNow: atMs(60000), feeds: { data: { value: nextData(step, 5001) } }, panels: {} };
    await feed.refreshState();
    const ctx = feed.select();
    assert.equal(ctx.now, atMs(elapsed));
    assert.strictEqual(ctx.feeds.data.value, good.value);
    assert.equal(ctx.feeds.data.reason, 'clock_ahead');
    assert.equal(ctx.states[key].valueReceivedAt, panel.valueReceivedAt);
    assert.deepEqual(ctx.states[key].value, panel.value);
  }
  const next = nextData(3);
  body = { serverNow: next.receivedAt, feeds: { data: { value: next } }, panels: {} };
  await feed.refreshState();
  const ctx = feed.select();
  assert.equal(ctx.now, next.receivedAt);
  assert.equal(ctx.feeds.data.reason, null);
  assert.equal(ctx.feeds.data.value.seq, next.seq);
  assert.equal(ctx.states[key].state, 'fresh');
});
