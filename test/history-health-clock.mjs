import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import release from '../release.json' with { type: 'json' };
import { ACTOR, NOW, at, measureHistory, panelStates, scenario, valid } from '../scripts/browser/board.mjs';
import { healthProjection } from '../server/health.mjs';
import { historyEnvelope } from '../server/history.mjs';
import { boardHttpFixture } from './board-http-fixture.mjs';

const fresh = { state: 'fresh', ageSeconds: 0, reason: null };
const stale = { state: 'stale', ageSeconds: 60, reason: 'snapshot_stale' };
const missing = { state: 'not reported', ageSeconds: null, reason: 'feed_not_received' };
const broken = (reason, ageSeconds = null) => ({ state: 'broken', ageSeconds, reason });
const ahead = broken('clock_ahead'), rollback = broken('clock_regressed');
const offsets = [[0, fresh], [5000, fresh], [5001, ahead], [86400000, ahead], [0, fresh]];
const compacted = { compactedThrough: at(NOW, -300), reason: 'history_compacted' };
const { snapshot, history: sample } = scenario(NOW, { historyFrom: at(NOW, -300) });

function series(ms, fields) {
  const history = structuredClone(sample);
  history.seq++;
  history.generatedAt = history.receivedAt = NOW;
  history.points.at(-1).t = new Date(Date.parse(NOW) + ms).toISOString();
  Object.assign(history, fields);
  measureHistory(history);
  return history;
}

function project(history, now = NOW) {
  const data = { value: { ...snapshot, receivedAt: NOW } };
  return healthProjection({ feeds: () => ({ history, data }), panels: () => panelStates({ data }, now) }, release, now);
}

test('History health uses the series receipt, independent of generation, outer receipt, data and gateway', () => {
  const control = project();
  assert.deepEqual(control.feeds.history, missing);
  assert.deepEqual(control.feeds.data, fresh);
  assert.equal(control.snapshotAgeSeconds, 0);
  assert.deepEqual(control.gateway, { confirmed: true, checkAgeSeconds: 9, reason: null });
  for (const [ms, expected] of offsets) {
    const value = series(ms, { generatedAt: at(NOW, ms <= 5000 ? -60 : 5) });
    const feed = { value, receivedAt: at(NOW, 86400) };
    const before = structuredClone(feed);
    assert.deepEqual(project(feed), { ...control, feeds: { ...control.feeds, history: expected } }, `+${ms} ms`);
    assert.deepEqual(feed, before);
  }
});

test('History health distinguishes compaction, stale receipts, clock rollback and explicit failures', () => {
  const value = series(5001, compacted);
  const history = (feed, seconds = 0) => project(feed, at(NOW, seconds)).feeds.history;
  assert.deepEqual(history({ value }, -0.001), rollback);
  assert.deepEqual(history({ value }, 86401), ahead);
  assert.deepEqual(history({ value: series(5000, compacted) }, 60), stale);
  assert.deepEqual(history({ value: series(0, { points: [] }) }), fresh);
  assert.deepEqual(history({ value: series(0, { reason: 'history_size_limit' }) }), broken('history_size_limit', 0));
  assert.deepEqual(history({ reason: 'history_write_failed' }), broken('history_write_failed'));
  const failed = { ...value, reason: 'history_write_failed' };
  assert.deepEqual(history({ value: failed }), broken('history_write_failed'));
  for (const reason of ['refresh_failed', 'auth_required', 'sequence_replayed', 'history_size_limit'])
    assert.deepEqual(history({ value: failed, reason }), broken(reason));
});

test('malformed History envelopes and final observations fail closed without coercion or private diagnostics', () => {
  const value = series(5001), invalid = broken('contract_invalid', 0);
  const check = (feed, expected = invalid) => assert.deepEqual(project(feed).feeds.history, expected);
  check({ value: { ...value, receivedAt: 'invalid' } }, broken('contract_invalid'));
  for (const fields of [{ schema: 'invalid' }, { generatedAt: null }, { points: 2 }, { reason: '/private/history' }])
    check({ value: { ...value, ...fields } });
  check({ value, generatedAdvancedAt: at(NOW, 1) });
  check({ value, reason: '/private/history' });
  const opaque = { [Symbol.toPrimitive]() { assert.fail('coerced an observation'); } };
  for (const last of [null, [], {}, NOW, Object.create({ t: NOW }), { t: Date.parse(NOW) }, { t: [NOW] }, { t: opaque },
    { t: NOW.replace('.000Z', 'Z') }, { t: '2026-02-30T12:00:00.000Z' }, { t: '/private/history' }])
    check({ value: { ...value, points: [last] } });
});

test('History health reads only the final observation from one immutable snapshot', () => {
  for (const [ms, expected] of [[5000, fresh], [5001, ahead]]) {
    const value = series(ms);
    Object.defineProperty(value.points, 0, { get() { assert.fail('read earlier History'); } });
    Object.defineProperty(value.points.at(-1), 'desks', { get() { assert.fail('read observation values'); } });
    Object.freeze(value.points.at(-1));
    Object.freeze(value.points);
    const history = Object.freeze({ value: Object.freeze(value) });
    let reads = 0;
    const health = healthProjection({ feeds() { reads++; return { history }; } }, release, NOW);
    assert.equal(reads, 1);
    assert.deepEqual(health.feeds.history, expected);
  }
});

async function publicHealth(url, now, history, fleet, privateValues) {
  const get = await fetch(url);
  const body = await get.text();
  const head = await fetch(url, { method: 'HEAD' });
  assert.equal(await head.text(), '');
  for (const response of [get, head]) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('content-length'), String(Buffer.byteLength(body)));
    assert.match(response.headers.get('content-type'), /^application\/json/);
    const headers = JSON.stringify([...response.headers]);
    for (const value of privateValues) assert.ok(!headers.includes(value), 'private History in public headers');
  }
  for (const value of privateValues) assert.ok(!body.includes(value), 'private History in public body');
  assert.deepEqual(JSON.parse(body), {
    schema: 'inspr.joe.healthz.v2', version: release.version, versionScheme: release.version_scheme,
    schemaVersion: 'joedesk.contracts.v2', serverNow: now, snapshotAgeSeconds: null,
    feeds: { data: missing, history, results: missing, 'fleet-config': fleet },
    gateway: { confirmed: false, checkAgeSeconds: null, reason: 'gateway_unconfirmed' },
  });
}

async function openHistory(t, history, rejection) {
  const { dataDir, listen } = boardHttpFixture(t, 'joed-history-health-');
  const file = join(dataDir, 'history-state.json');
  const original = history && Buffer.from(JSON.stringify(historyEnvelope(history)));
  if (original) writeFileSync(file, original);
  if (rejection) writeFileSync(join(dataDir, 'feed-rejections.json'), JSON.stringify({ history: rejection }));
  writeFileSync(join(dataDir, 'fleet-config.json'), JSON.stringify(valid['fleet-config']));
  let now = NOW;
  const { origin } = await listen({ clock: () => now });
  async function check(seconds, expected) {
    now = at(NOW, seconds);
    const fleet = seconds < 0 ? rollback : { state: 'current', ageSeconds: seconds, reason: null };
    const privateValues = [dataDir, 'history-state.json', sample.points[0].t, sample.points.at(-1).totals.equity.amount];
    const last = history?.points.at(-1)?.t;
    if (last && last !== now) privateValues.push(last);
    await publicHealth(origin + '/joe/healthz', now, expected, fleet, privateValues);
    if (original) assert.deepEqual(readFileSync(file), original);
  }
  return { origin, check };
}

test('anonymous GET and HEAD preserve the raw History, private store and independent feed across fresh opens', async t => {
  for (const [ms, expected] of offsets) {
    const history = series(ms);
    const { origin, check } = await openHistory(t, history);
    await check(0, expected);
    await check(-0.001, rollback);
    await check(60, expected === fresh ? stale : ahead);
    if (ms === 86400000) await check(86401, ahead);
    await check(0, expected);
    const raw = await fetch(origin + '/joe/history.json', { headers: { 'x-auth-request-user': ACTOR } });
    assert.equal(raw.status, 200);
    assert.deepEqual((await raw.json()).points, history.points);
  }
});

test('public health distinguishes missing, empty, compacted, limited, rejected and unreadable History', async t => {
  for (const [history, expected, rejection] of [
    [null, missing],
    [series(0, { points: [] }), fresh],
    [series(5000, compacted), fresh],
    [series(5001, compacted), ahead],
    [series(0, { reason: 'history_size_limit' }), broken('history_size_limit', 0)],
    [series(5001), broken('history_write_failed'), 'history_write_failed'],
    [series(0, { points: [{ t: '/private/history' }] }), broken('history_write_failed')],
  ]) {
    const { check } = await openHistory(t, history, rejection);
    await check(0, expected);
  }
});
