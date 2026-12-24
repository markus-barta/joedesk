import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { acceptSnapshot } from '../contracts/accept.mjs';
import { panelStates, stateTable, PANELS } from '../contracts/panel-state.mjs';
import { validateContract } from '../contracts/index.mjs';
import { healthProjection } from '../server/health.mjs';
import release from '../release.json' with { type: 'json' };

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
