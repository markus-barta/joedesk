import assert from 'node:assert/strict';
import { test } from 'node:test';
import './fixtures/preview-dom.mjs';
import { at } from './board-http-fixture.mjs';
import valid from '../fixtures/valid.json' with { type: 'json' };
// The package UI selection reaches these Appearance checks through settings-status.mjs.
import './settings-appearance.mjs';

const { deskStatusSummary } = await import('../public/joe/settings-model.js');
const { boardStates } = await import('../public/joe/board-state.js');
const { positionCounts } = await import('../public/joe/desk.js');

const now = valid.data.receivedAt;
const sample = () => ({ data: { value: structuredClone(valid.data), reason: null } });
function select(feeds, time = now) {
  const states = boardStates(feeds, time);
  return deskStatusSummary({ feeds, states, now: time }, positionCounts(states));
}

test('Settings shows the snapshot desks in order, independently of whether they are working or checking in', () => {
  const feeds = sample();
  const [j, joe, joel] = feeds.data.value.desks;
  Object.assign(joel, { label: 'Joel East', state: 'stuck', heartbeatAt: at(now, -9) });
  joe.heartbeatAt = at(now, -60);
  delete j.heartbeatAt;
  feeds.data.value.desks = [joel, j, joe];
  const before = structuredClone(feeds);
  const { summary, rows } = select(feeds);
  assert.equal(summary, '1 of 3 desks reported in the last minute.');
  assert.deepEqual(rows.map(r => [r.key, r.label, r.state, r.tone, r.positions]), [
    ['joel', 'Joel East', 'Stuck', 'bad', 'No open positions'],
    ['j', 'J', 'Working', 'ok', '1 open position'],
    ['joe', 'Joe', 'Sitting out', 'none', 'No open positions'],
  ]);
  assert.deepEqual(rows.map(r => r.checkIn), [
    { state: 'Checked in', tone: 'ok', age: '9 s ago' },
    { state: 'Check-in missing', tone: 'bad' },
    { state: 'Late check-in', tone: 'warn', age: '1 min ago' },
  ]);
  assert.deepEqual(feeds, before);
});

test('Desk ages tick through the same minute and three-minute bounds as feed freshness', () => {
  const feeds = sample();
  for (const [seconds, state, tone, age] of [
    [0, 'Checked in', 'ok', '0 s ago'], [59.999, 'Checked in', 'ok', '59 s ago'],
    [60, 'Late check-in', 'warn', '1 min ago'], [179.999, 'Late check-in', 'warn', '2 min ago'],
    [180, 'Stale check-in', 'bad', '3 min ago'], [8280, 'Stale check-in', 'bad', '2 h 18 min ago'],
    [86400, 'Stale check-in', 'bad', '1 day ago'],
  ]) {
    const { rows, summary } = select(feeds, at(now, seconds));
    assert.deepEqual(rows[0].checkIn, { state, tone, age });
    assert.equal(summary, `${seconds < 60 ? 3 : 0} of 3 desks reported in the last minute.`);
  }
});

test('A receipt cannot reset desk check-ins, and producer clock skew never ages them against server time', () => {
  const feeds = sample(), data = feeds.data.value;
  data.generatedAt = at(now, -3600);
  data.desks[0].heartbeatAt = at(data.generatedAt, -12);
  assert.equal(select(feeds, at(now, 2)).rows[0].checkIn.age, '14 s ago');
  feeds.data.generatedAdvancedAt = at(now, -48);
  assert.deepEqual(select(feeds).rows[0].checkIn, { state: 'Late check-in', tone: 'warn', age: '1 min ago' });
  feeds.data.reason = 'refresh_failed';
  assert.equal(select(feeds, at(now, 120)).rows[0].checkIn.age, '3 min ago');
});

test('Unknown and future check-in times cannot borrow another clock or count as recent', () => {
  const feeds = sample(), data = feeds.data.value;
  const unknown = time => {
    const { rows, summary } = deskStatusSummary({ feeds, now: time });
    assert.deepEqual(rows[0].checkIn, { state: 'Check-in time unknown', tone: 'warn' });
    assert.match(summary, /^0 of 3/);
  };
  for (const time of [null, 'invalid', at(now, -1)]) unknown(time);
  for (const anchor of [null, 'invalid', at(now, 1)]) {
    feeds.data.generatedAdvancedAt = anchor;
    unknown(now);
  }
  delete feeds.data.generatedAdvancedAt;
  for (const field of ['receivedAt', 'generatedAt']) {
    delete data[field];
    unknown(now);
    data[field] = now;
  }
  for (const heartbeatAt of ['invalid', at(now, 1)]) {
    data.desks.forEach(d => { d.heartbeatAt = heartbeatAt; });
    unknown(at(now, 2));
  }
});

test('Open counts use Desk’s assigned nonzero rows, including shorts and excluding kept and unmatched rows', () => {
  const feeds = sample(), rows = feeds.data.value.positions.rows;
  const open = rows[0];
  rows.push({ ...open, symbol: 'ABC', quantity: '-0.00000001', side: 'short' },
    { ...open, symbol: 'DEF', desk: 'joe', quantity: '0.00000000' },
    { ...open, symbol: 'GHI', desk: null, reasons: { desk: 'desk_unmapped' } },
    { ...open, symbol: 'JKL', desk: 'joel', quantity: null, reasons: { quantity: 'not_exact_yet' } });
  assert.deepEqual(select(feeds).rows.map(r => r.positions), ['2 open positions', 'No open positions', '1 open position']);
  feeds.data.value.positions.rows = [];
  assert.ok(select(feeds).rows.every(r => r.positions === 'No open positions'));
});

test('Missing, stale, and retained positions never look like an empty or current book', () => {
  const feeds = sample();
  assert.ok(select(feeds, at(now, 60)).rows.every(r => r.positions === 'Positions not current'));
  feeds.data.reason = 'refresh_failed';
  assert.ok(select(feeds).rows.every(r => r.positions === 'Positions unavailable' && r.checkIn.tone === 'ok'));
  feeds.data.reason = null;
  delete feeds.data.value.positions;
  assert.ok(select(feeds).rows.every(r => r.positions === 'Positions not reported'));
});

test('A snapshot without any check-ins explains the omission once and still lists desk states and counts', () => {
  const feeds = sample();
  for (const desk of feeds.data.value.desks) delete desk.heartbeatAt;
  const { summary, rows } = select(feeds);
  assert.equal(summary, 'Check-ins not reported.');
  assert.equal(rows.length, 3);
  assert.ok(rows.every(r => r.checkIn === null));
  assert.equal(rows[0].state, 'Working');
  assert.equal(rows[0].positions, '1 open position');
});

test('Cold, missing, non-paper and partial desk data never invent desks, states or position counts', () => {
  assert.deepEqual(deskStatusSummary(), { summary: 'Not loaded', rows: [] });
  assert.deepEqual(deskStatusSummary({ feeds: { data: { value: null, reason: 'feed_not_received' } } }),
    { summary: 'No data received yet', rows: [] });
  const feeds = sample(), data = feeds.data.value;
  data.mode = 'other';
  assert.deepEqual(deskStatusSummary({ feeds, now }).rows, []);
  data.mode = 'PAPER';
  for (const desks of [null, {}, [], [null, {}, 'bad']]) {
    data.desks = desks;
    assert.deepEqual(deskStatusSummary({ feeds, now }), { summary: 'No paper desks reported', rows: [] });
  }
  data.desks = [null, { id: 'joe', label: ' ', heartbeatAt: now }, { id: 'j', state: 'constructor', heartbeatAt: null }];
  const { rows, summary } = deskStatusSummary({ feeds, now }, { joe: NaN });
  assert.equal(summary, '1 of 2 desks reported in the last minute.');
  assert.deepEqual(rows.map(r => [r.label, r.state, r.positions]), [
    ['Joe', 'Not reported', 'Positions not reported'], ['J', 'Not reported', 'Positions not reported'],
  ]);
  assert.equal(rows[1].checkIn.state, 'Check-in missing');
  assert.doesNotMatch(JSON.stringify(rows), /NaN|undefined/);
  data.desks = [data.desks[1]];
  assert.equal(deskStatusSummary({ feeds, now }).summary, '1 of 1 desk reported in the last minute.');
});

test('A signed-out selection suppresses all cached desk details', () => {
  const feeds = sample(), states = boardStates(feeds, now);
  const expired = { summary: 'Signed out', rows: [] };
  assert.deepEqual(deskStatusSummary({ feeds, states: { ...states, session: 'signed-out' }, now }, positionCounts(states)), expired);
  feeds.history = { reason: 'auth_required' };
  assert.deepEqual(select(feeds), expired);
});
