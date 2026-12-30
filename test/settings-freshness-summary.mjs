import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { at, now, boardFeeds as sample } from './board-http-fixture.mjs';
// Package CI reaches this suite via ui-modules → position-claims → desk-open-breadth → settings-status.
import './board-reader-tools.mjs';

const { freshnessRows, freshnessSummary } = await import('../public/joe/settings-model.js');
const { boardStates } = await import('../public/joe/board-state.js');

const context = feeds => ({ feeds, now, states: boardStates(feeds, now) });
const select = feeds => freshnessSummary(freshnessRows(context(feeds)));

test('All five checks count as current even when the stored fleet config is old', () => {
  assert.deepEqual(select(sample()), { summary: 'All 5 checks current.', tone: 'ok' });
});

test('Warnings name each affected check without repeating ages or reasons', () => {
  const feeds = sample();
  feeds.history.value.receivedAt = at(now, -60);
  assert.deepEqual(select(feeds), { summary: '4 of 5 checks current.', tone: 'warn', issues: ['History late'] });
  Object.assign(feeds.data.value.safety.gateway, { apiSessionReady: false, reason: 'gateway_degraded' });
  assert.deepEqual(select(feeds), { summary: '3 of 5 checks current.', tone: 'warn', issues: ['History late', 'Broker check unstable'] });
});

test('Failures take priority over warnings and keep the order of the rows', () => {
  const feeds = sample();
  feeds.data.generatedAdvancedAt = at(now, -180);
  Object.assign(feeds.data.value.safety.gateway, { apiSessionReady: false, reason: 'gateway_down' });
  assert.deepEqual(select(feeds), { summary: '3 of 5 checks current.', tone: 'bad', issues: ['Board data stopped', 'Broker check down'] });
  feeds.history.value.receivedAt = at(now, -60);
  const rows = freshnessRows(context(feeds)), before = structuredClone(rows);
  assert.deepEqual(freshnessSummary(rows), { summary: '2 of 5 checks current.', tone: 'bad', issues: ['Board data stopped', 'Broker check down'] });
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
    { summary: '0 of 5 checks current.', tone: 'bad', issues: ['Board data missing'] });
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
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const doc = htmlDocument('');
  globalThis.document = doc;
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  const { freshnessSection, renderFreshness } = await builders('settings.js', ['freshnessSection', 'renderFreshness']);
  doc.innerHTML = freshnessSection();
  const summary = doc.querySelector('.sec-head #freshnessSummary');
  const feeds = sample();
  renderFreshness(context(feeds));
  assert.equal(summary.querySelector('.st.ok').textContent, 'All 5 checks current.');
  feeds.history.value.receivedAt = at(now, -60);
  renderFreshness(context(feeds));
  assert.equal(summary.querySelector('.st.warn').textContent, '4 of 5 checks current.');
  assert.equal(summary.textContent, '4 of 5 checks current. History late.');
  assert.equal(summary.querySelector('.vh').textContent.trim(), 'History late.');
  assert.equal(doc.querySelector('#freshnessRows .st.warn').textContent, 'Late');
  assert.equal(doc.querySelectorAll('#freshnessRows dt').length, 5);
});
