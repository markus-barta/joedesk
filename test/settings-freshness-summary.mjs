import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { at, valid } from '../scripts/browser/board.mjs';

const { freshnessRows, freshnessSummary } = await import('../public/joe/settings-model.js');
const { boardStates } = await import('../public/joe/board-state.js');

const now = valid.data.receivedAt;
function sample() {
  const feeds = Object.fromEntries(['data', 'history', 'results', 'fleet-config']
    .map(key => [key, { value: structuredClone(valid[key]), reason: null }]));
  feeds['fleet-config'].receivedAt = at(now, -3 * 86400);
  return feeds;
}
const context = feeds => ({ feeds, now, states: boardStates(feeds, now) });
const select = feeds => freshnessSummary(freshnessRows(context(feeds)));

test('All five checks count as current even when the stored fleet config is old', () => {
  assert.deepEqual(select(sample()), { summary: 'All 5 checks current.', tone: 'ok' });
});

test('Warnings name each affected check without repeating ages or reasons', () => {
  const feeds = sample();
  feeds.history.value.receivedAt = at(now, -60);
  assert.deepEqual(select(feeds), { summary: '4 of 5 checks current · History late.', tone: 'warn' });
  Object.assign(feeds.data.value.safety.gateway, { apiSessionReady: false, reason: 'gateway_degraded' });
  assert.deepEqual(select(feeds), { summary: '3 of 5 checks current · History late, Broker check unstable.', tone: 'warn' });
});

test('Failures take priority over warnings and keep the order of the rows', () => {
  const feeds = sample();
  feeds.data.generatedAdvancedAt = at(now, -180);
  Object.assign(feeds.data.value.safety.gateway, { apiSessionReady: false, reason: 'gateway_down' });
  assert.deepEqual(select(feeds), { summary: '3 of 5 checks current · Board data stopped, Broker check down.', tone: 'bad' });
  feeds.history.value.receivedAt = at(now, -60);
  const rows = freshnessRows(context(feeds)), before = structuredClone(rows);
  assert.deepEqual(freshnessSummary(rows), { summary: '2 of 5 checks current · Board data stopped, Broker check down.', tone: 'bad' });
  assert.deepEqual(rows, before);
});

test('Empty and partly loaded checks stay neutral unless a failure is reported', () => {
  const empty = { summary: 'Not loaded.', tone: 'none' };
  assert.deepEqual(freshnessSummary([]), empty);
  assert.deepEqual(freshnessSummary(freshnessRows()), empty);
  const feeds = sample();
  delete feeds.history;
  delete feeds.results;
  assert.deepEqual(select(feeds), { summary: '3 of 5 checks current.', tone: 'none' });
  assert.deepEqual(select({ data: { value: null, reason: 'feed_not_received' } }),
    { summary: '0 of 5 checks current · Board data missing.', tone: 'bad' });
});

test('Sign-out suppresses cached counts and problems on either session or feed expiry', () => {
  const feeds = sample();
  feeds.history.value.receivedAt = at(now, -180);
  const expired = { summary: 'Signed out', tone: 'none' };
  assert.deepEqual(freshnessSummary(freshnessRows({ feeds, states: { session: 'signed-out' }, now })), expired);
  feeds.results.reason = 'auth_required';
  assert.deepEqual(select(feeds), expired);
});

test('The freshness heading updates its text and tone with the five rows', async t => {
  const previous = globalThis.document;
  const doc = htmlDocument('');
  globalThis.document = doc;
  t.after(() => { globalThis.document = previous; });
  const { freshnessSection, renderFreshness } = await builders('settings.js', ['freshnessSection', 'renderFreshness']);
  doc.innerHTML = freshnessSection();
  const summary = doc.querySelector('.sec-head #freshnessSummary');
  const feeds = sample();
  renderFreshness(context(feeds));
  assert.equal(summary.querySelector('.st.ok').textContent, 'All 5 checks current.');
  feeds.history.value.receivedAt = at(now, -60);
  renderFreshness(context(feeds));
  assert.equal(summary.querySelector('.st.warn').textContent, '4 of 5 checks current · History late.');
  assert.equal(doc.querySelector('#freshnessRows .st.warn').textContent, 'Late');
  assert.equal(doc.querySelectorAll('#freshnessRows dt').length, 5);
});
