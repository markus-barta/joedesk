import assert from 'node:assert/strict';
import { test } from 'node:test';
import './fixtures/preview-dom.mjs';
import { at, now, boardFeeds as sample } from './board-http-fixture.mjs';

const { freshnessRows, freshnessSummary } = await import('../public/joe/settings-model.js');
const { boardStates } = await import('../public/joe/board-state.js');
const { indexResults } = await import('../public/joe/results-model.js');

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

// Match the accepted worker value. The producer's timestamp deliberately
// predates both server observations and must never supply the display age.
function stalledResults(reason = 'clock_ahead', receivedAt = at(now, -5)) {
  const feeds = sample();
  const index = indexResults({ ...feeds.results.value, receivedAt, generatedAt: at(now, -600) });
  feeds.results = { value: { ...index.meta, index }, reason, generatedAdvancedAt: at(now, -180) };
  return feeds;
}

function readResults(feeds, readAt = {}) {
  const { results } = feeds, { value } = results, index = value?.index;
  const before = structuredClone(feeds);
  const states = boardStates(feeds, now, {}, readAt);
  const rows = freshnessRows({ feeds, states, now });
  const summary = freshnessSummary(rows);
  assert.deepEqual(feeds, before);
  assert.equal(feeds.results, results);
  assert.equal(results.value, value);
  assert.equal(states.results.value, value);
  assert.equal(states.results.value?.index, index);
  assert.equal(states.results.valueReceivedAt, value?.receivedAt ?? null);
  return { cell: states.results, row: rows[2], summary };
}

test('A rejected Results update keeps the stall age at the Late and Stopped boundaries', () => {
  const feeds = stalledResults();
  for (const [stall, seconds, state, tone, age] of [
    [59.999, 5, 'Degraded', 'warn', '5 s ago'], [60, 60, 'Late', 'warn', '1 min ago'],
    [179.999, 179.999, 'Late', 'warn', '2 min ago'], [180, 180, 'Stopped', 'bad', '3 min ago'],
  ]) {
    feeds.results.generatedAdvancedAt = at(now, -stall);
    const { cell, row, summary } = readResults(feeds, { results: at(now, -1) });
    assert.deepEqual([cell.state, cell.reason, cell.retained, cell.ageSeconds], ['broken', 'clock_ahead', true, seconds]);
    assert.deepEqual(cell.health, seconds === 5 ? undefined : { available: true, retained: true, ageSeconds: 5 });
    assert.deepEqual(row, { key: 'results', label: 'Results', state, tone, age, reason: 'last update had a clock ahead' });
    assert.deepEqual(summary, { summary: '4 of 5 checks current.', tone, issues: [`Results ${state.toLowerCase()}`] });
  }
});

test('A failed Results read, advisory replay or producer clock rejection keeps its own reason and receipt', () => {
  for (const [reason, state, why] of [
    ['refresh_failed', 'broken', 'update failed'],
    ['sequence_replayed', 'stale', 'last update repeated an old one'],
    ['clock_regressed', 'broken', 'last update had a clock behind'],
  ]) {
    const { cell, row, summary } = readResults(stalledResults(reason, now), { results: now });
    assert.deepEqual([cell.state, cell.reason, cell.retained, cell.ageSeconds], [state, reason, true, 180]);
    assert.deepEqual(cell.health, { available: true, retained: true, ageSeconds: 0 });
    assert.deepEqual([row.state, row.age, row.reason], ['Stopped', '3 min ago', why]);
    assert.deepEqual(summary, { summary: '4 of 5 checks current.', tone: 'bad', issues: ['Results stopped'] });
  }
});

test('Results keeps an older receipt and ignores missing or invalid generation progress', () => {
  for (const seconds of [180, 240]) {
    const { cell, row } = readResults(stalledResults('refresh_failed', at(now, -seconds)));
    assert.deepEqual([cell.ageSeconds, cell.health, row.state, row.age], [seconds, undefined, 'Stopped', `${seconds / 60} min ago`]);
  }
  const feeds = stalledResults();
  delete feeds.results.generatedAdvancedAt;
  for (const anchor of [undefined, 'invalid', '2026-10-01', at(now, 1)]) {
    if (anchor !== undefined) feeds.results.generatedAdvancedAt = anchor;
    const { cell, row } = readResults(feeds);
    assert.deepEqual([cell.ageSeconds, cell.health, row.state, row.age], [5, undefined, 'Degraded', '5 s ago']);
  }
});

test('Stalled Results cannot date a missing value, an unknown or future receipt, or a read before its receipt', () => {
  const missing = stalledResults('feed_not_received');
  missing.results.value = null;
  const { cell, row } = readResults(missing);
  assert.deepEqual([cell.retained, cell.ageSeconds, row.state, row.age], [false, null, 'Missing', '—']);
  for (const [receipt, reason, readAt, why] of [
    [null, 'refresh_failed', now, 'update failed'],
    [at(now, 1), 'clock_ahead', now, 'last update had a clock ahead'],
    [at(now, -5), 'clock_regressed', at(now, -6), 'last update had a clock behind'],
  ]) {
    const { cell, row, summary } = readResults(stalledResults(reason, receipt), { results: readAt });
    assert.deepEqual([cell.retained, cell.ageSeconds, cell.health], [true, null, undefined]);
    assert.deepEqual([row.state, row.age, row.reason], ['Unsure', '—', why]);
    assert.deepEqual(summary, { summary: '4 of 5 checks current.', tone: 'warn', issues: ['Results unsure'] });
  }
});

test('Only advancing Results generation clears the stall and restores ordinary receipt age', () => {
  const feeds = stalledResults(null);
  const stalled = readResults(feeds);
  assert.deepEqual([stalled.cell.reason, stalled.cell.retained, stalled.row.age], ['producer_frozen', false, '3 min ago']);
  const receipt = at(now, -2);
  const index = indexResults({ ...sample().results.value, seq: feeds.results.value.seq + 1, receivedAt: receipt, generatedAt: receipt });
  feeds.results = { value: { ...index.meta, index }, reason: null, generatedAdvancedAt: receipt };
  const { cell, row, summary } = readResults(feeds);
  assert.deepEqual([cell.state, cell.retained, cell.reason, cell.ageSeconds, cell.health], ['fresh', false, null, 2, undefined]);
  assert.deepEqual([row.state, row.age, row.reason], ['Fresh', '2 s ago', '']);
  assert.deepEqual(summary, { summary: 'All 5 checks current.', tone: 'ok' });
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
