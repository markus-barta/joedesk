import assert from 'node:assert/strict';
import { test } from 'node:test';
import './fixtures/preview-dom.mjs';
import { at, now, boardFeeds as sample } from './board-http-fixture.mjs';

const { freshnessRows, freshnessSummary } = await import('../public/joe/settings-model.js');
const { boardStates } = await import('../public/joe/board-state.js');

const select = (feeds, time = now) => freshnessRows({ feeds, now: time, states: boardStates(feeds, time) });

test('Settings dates each feed independently and keeps the stored revision current', () => {
  const feeds = sample();
  feeds.history.value.receivedAt = at(now, -60);
  feeds.results.value.receivedAt = at(now, -180);
  feeds.data.value.safety.gateway.checkedAt = at(now, -19);
  const before = structuredClone(feeds);
  assert.deepEqual(select(feeds).map(r => [r.label, r.state, r.age, r.tone]), [
    ['Board data', 'Fresh', '0 s ago', 'ok'],
    ['History', 'Late', '1 min ago', 'warn'],
    ['Results', 'Stopped', '3 min ago', 'bad'],
    ['Fleet settings', 'Current', '3 days ago', 'ok'],
    ['Broker check', 'OK', '19 s ago', 'ok'],
  ]);
  assert.deepEqual(feeds, before);
  for (const [seconds, state] of [[59, 'Fresh'], [60, 'Late'], [179, 'Late'], [180, 'Stopped']]) {
    const [board] = select(feeds, at(now, seconds));
    assert.equal(board.state, state);
    assert.equal(board.reason, '', 'the age and state already explain a late update');
  }
});

test('A partial board ages a retained Results feed until a new observation arrives', () => {
  const { results, 'fleet-config': config } = sample();
  const feeds = { results, 'fleet-config': config };
  results.reason = 'refresh_failed';
  for (const [seconds, state, tone, age] of [
    [59.999, 'Degraded', 'warn', '59 s ago'], [60, 'Late', 'warn', '1 min ago'],
    [179.999, 'Late', 'warn', '2 min ago'], [180, 'Stopped', 'bad', '3 min ago'],
  ]) {
    const rows = select(feeds, at(now, seconds));
    assert.deepEqual(rows.map(row => row.state), ['Not loaded', 'Not loaded', state, 'Current', 'Not loaded']);
    assert.equal(rows[2].age, age);
    assert.equal(rows[2].reason, 'update failed');
    assert.deepEqual(freshnessSummary(rows), { summary: '1 of 5 checks current.', tone, issues: [`Results ${state.toLowerCase()}`] });
  }
  const receipt = at(now, 181);
  results.reason = null;
  results.value.receivedAt = receipt;
  results.generatedAdvancedAt = now;
  const stalled = select(feeds, receipt)[2];
  assert.deepEqual([stalled.state, stalled.reason, stalled.age], ['Stopped', 'updates are stuck', '3 min ago']);
  results.value.generatedAt = results.generatedAdvancedAt = receipt;
  const recovered = select(feeds, receipt);
  assert.deepEqual(recovered[2], { key: 'results', label: 'Results', state: 'Fresh', tone: 'ok', age: '0 s ago', reason: '' });
  assert.deepEqual(freshnessSummary(recovered), { summary: '2 of 5 checks current.', tone: 'none' });
});

test('A new receipt cannot freshen a stalled producer or replace a retained feed age', () => {
  const feeds = sample();
  feeds.data.generatedAdvancedAt = at(now, -8280);
  feeds.results.generatedAdvancedAt = at(now, -75);
  feeds.history.value.receivedAt = at(now, -17);
  feeds.history.reason = 'sequence_replayed';
  feeds['fleet-config'].reason = 'refresh_failed';
  assert.deepEqual(select(feeds).slice(0, 4).map(r => [r.state, r.age, r.reason]), [
    ['Stopped', '2 h 18 min ago', 'updates are stuck'],
    ['Degraded', '17 s ago', 'last update repeated an old one'],
    ['Late', '1 min ago', 'updates are stuck'],
    ['Degraded', '3 days ago', 'update failed'],
  ]);
  feeds.data.reason = 'contract_invalid';
  assert.equal(select(feeds)[0].reason, 'last update was rejected');
  feeds.history.reason = null;
  feeds.history.value.reason = 'history_compacted';
  assert.equal(select(feeds)[1].state, 'Fresh', 'successful compaction is metadata');
});

test('Cold, missing, undated and future receipts never turn into zero-second ages', () => {
  assert.ok(freshnessRows().every(r => r.state === 'Not loaded' && r.age === '—'));
  const feeds = sample();
  feeds.data = { value: null, reason: 'feed_not_received' };
  feeds.history = { value: null, reason: 'refresh_failed' };
  feeds.results.value.receivedAt = at(now, 1);
  delete feeds['fleet-config'].receivedAt;
  const rows = select(feeds);
  assert.deepEqual(rows.map(r => r.state), ['Missing', 'Missing', 'Unsure', 'Unsure', 'Not loaded']);
  assert.ok(rows.every(r => r.age === '—'));
  assert.equal(rows[0].reason, 'no data received yet');
  assert.equal(rows[1].reason, 'update failed');
  assert.ok(freshnessRows({ feeds: sample(), now: null }).every(r => r.age === '—'));
  assert.ok(select(sample(), at(now, -1)).filter(r => r.key !== 'fleet-config').every(r => r.age === '—'));
});

test('Broker confirmation and check age use the gateway, independent of board receipt and executor', () => {
  const feeds = sample();
  const gateway = feeds.data.value.safety.gateway;
  feeds.data.gatewayProgress = { checkedAt: gateway.checkedAt, advancedAt: at(now, -60), initialAgeMs: 0 };
  const rows = select(feeds);
  assert.equal(rows[0].state, 'Fresh');
  assert.equal(rows[4].state, 'Unsure');
  assert.equal(rows[4].age, '1 min ago');
  delete feeds.data.gatewayProgress;
  for (const [reason, state] of [['gateway_down', 'Down'], ['upstream_lost', 'Down'], ['gateway_degraded', 'Unstable']]) {
    Object.assign(gateway, { apiSessionReady: false, reason, checkedAt: at(now, -21) });
    const [data, , , , broker] = select(feeds);
    assert.equal(data.state, 'Fresh');
    assert.equal(broker.state, state);
    assert.equal(broker.age, '21 s ago');
  }
});

test('A missing or invalid broker check cannot borrow a panel receipt age', () => {
  const feeds = sample();
  for (const checkedAt of [null, 'invalid', at(now, 1)]) {
    feeds.data.value.safety.gateway.checkedAt = checkedAt;
    const states = boardStates(feeds, now);
    states.gateway.ageSeconds = 12;
    const broker = freshnessRows({ feeds, states, now }).at(-1);
    assert.equal(broker.state, 'Unsure');
    assert.equal(broker.age, '—');
  }
  delete feeds.data.value.safety.gateway;
  assert.equal(select(feeds).at(-1).age, '—');
});

test('Signed-out selections suppress every live status and age, including cached checks', () => {
  const feeds = sample();
  const states = boardStates(feeds, now);
  const expired = rows => assert.ok(rows.every(r => r.state === 'Signed out' && r.age === '—'));
  expired(freshnessRows({ feeds, states: { ...states, session: 'signed-out' }, now }));
  feeds.results.reason = 'auth_required';
  expired(select(feeds));
});
