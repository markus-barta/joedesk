import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { changedAuditKeys } from '../server/fleet-audit.mjs';
import { appendFleetNormalizationAudit, inspectFleetConfig, normalizeFleetConfig, validateFleetActions } from '../server/fleet-normalization.mjs';

test('JOED-202 audit mapping deduplication remains schema-valid', () => {
  const before = { amy: { routines: { morning: 'Old routine' } } };
  const after = { amy: { routines: { morning: 'New routine' } } };
  const duplicateMorningPaths = [
    ['amy.routines.morning', 'amy.routines.morning'],
    ['amy.routines.morning', 'amy.routines.morning'],
  ];
  const changedKeys = changedAuditKeys(before, after, duplicateMorningPaths);

  assert.deepEqual(changedKeys, ['amy.routines.morning']);
  assert.doesNotThrow(() => validateFleetActions({
    schema: 'inspr.joe.fleet-config.actions.v1',
    entries: [{
      id: 'fa-123456-1234abcd',
      at: '2026-12-08T08:02:24.000Z',
      actor: 'codex-sol-improve',
      revBefore: 'fc-000001',
      revAfter: 'fc-000002',
      changedKeys,
      outcome: 'success',
      reason: 'propagated',
    }],
  }));
});

test('audit follows own fields and preserves mapping order, removals and redacted aliases', () => {
  const paths = [
    ['secretSlots.agenix', 'secretSlots.[redacted]'],
    ['desks.maxBusyDesks', 'desks.maxBusyDesks'],
    ['secretSlots.janus', 'secretSlots.[redacted]'],
    ['desks.keep', 'desks.keep'],
    ['quota.grok.reservePct', 'quota.grok.reservePct'],
  ];
  const before = { desks: { keep: ['TSLA'], maxBusyDesks: 1 }, secretSlots: { agenix: [], janus: [] } };
  const after = { desks: Object.create(before.desks), secretSlots: { janus: ['private'], agenix: ['private'] } };
  const expected = ['secretSlots.[redacted]', 'desks.maxBusyDesks', 'desks.keep'];
  assert.deepEqual(changedAuditKeys(before, after, paths), expected);
  assert.deepEqual(changedAuditKeys(before, { secretSlots: after.secretSlots, desks: null }, paths), expected);
  assert.deepEqual(changedAuditKeys(before, structuredClone(before), paths), []);
  for (const invalid of [null, [], false]) assert.deepEqual(changedAuditKeys(before, invalid, paths), []);
});

test('audit never follows prototype paths, even when supplied as own JSON keys', () => {
  const keys = ['__proto__', 'constructor', 'prototype'];
  const after = Object.fromEntries(keys.map(key => [key, { mode: 'paper' }]));
  assert.deepEqual(changedAuditKeys({}, after, keys.map(key => [`${key}.mode`, 'mode'])), []);
});

test('malformed mappings cannot add arbitrary names or hide later valid changes', () => {
  const after = { mode: 'paper', desks: { maxBusyDesks: 2 } };
  Object.defineProperty(after, 'unexpected', { get() { throw new Error('must not evaluate'); } });
  const paths = [null, 'mode', [], [null, 'mode'], ['mode'], ['mode', 'unknown'],
    ['mode', 'mode', 'extra'], ['unexpected', 'mode'], ['desks.maxBusyDesks', 'desks.maxBusyDesks']];
  assert.deepEqual(changedAuditKeys(null, after, paths), ['desks.maxBusyDesks']);
  assert.deepEqual(changedAuditKeys(null, after, null), []);
});

test('audit ignores malformed pairs and inaccessible fields without executing user code', () => {
  let calls = 0;
  const trap = () => { calls++; throw new Error('private value'); };
  const revoked = Proxy.revocable([], {});
  revoked.revoke();
  const after = { mode: 'paper', desks: new Proxy({}, { getOwnPropertyDescriptor: trap }),
    tools: { get entries() { return trap(); } } };
  const pair = Object.defineProperty(['mode', 'mode'], 1, { get: trap });
  const paths = [revoked.proxy, null, pair, ['desks.keep', 'desks.keep'], ['tools', 'tools.[read-only]'],
    ['mode', 'mode']];
  Object.defineProperty(paths, 1, { get: trap });
  assert.deepEqual(changedAuditKeys({ tools: { entries: [] } }, after, paths), ['mode']);
  const cyclic = {};
  cyclic.entries = [cyclic];
  assert.deepEqual(changedAuditKeys(null, { ...after, tools: cyclic }, paths), ['mode']);
  assert.deepEqual(changedAuditKeys(null, revoked.proxy, paths), []);
  assert.deepEqual(changedAuditKeys(null, after, revoked.proxy), []);
  assert.equal(calls, 0);
});

test('hidden required fields cannot disappear on serialization and malformed inputs have value-free errors', () => {
  const config = JSON.parse(readFileSync(new URL('../fixtures/valid.json', import.meta.url)))['fleet-config'];
  Object.defineProperty(config, 'rev', { enumerable: false });
  const expected = [{ path: '$', rule: 'json' }];
  assert.deepEqual(inspectFleetConfig(config).errors, expected);
  assert.throws(() => normalizeFleetConfig(config, null), { message: 'migration_fleet_invalid', detail: expected });
  const log = { schema: 'inspr.joe.fleet-config.actions.v1' };
  Object.defineProperty(log, 'entries', { value: [] });
  assert.throws(() => validateFleetActions(log), { message: 'migration_fleet_actions_invalid', detail: expected });
  const unreadable = { get schema() { throw new Error('private value'); } };
  assert.deepEqual(inspectFleetConfig(unreadable).errors, expected);
});

test('fleet preflight never invokes input hooks or lets array overrides change the audit', () => {
  const config = JSON.parse(readFileSync(new URL('../fixtures/valid.json', import.meta.url)))['fleet-config'];
  let calls = 0;
  const trap = () => { calls++; throw new Error('private value'); };
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  for (const candidate of [
    { ...config, get rev() { return trap(); } },
    { ...config, desks: new Proxy(config.desks, { get: trap }) },
    { ...config, desks: { ...config.desks, keep: Object.assign([], { includes: trap }) } },
    { ...config, [Symbol('hidden')]: true },
    { ...config, PRIVATE_KEY: { get toJSON() { return trap(); } } },
    revoked.proxy,
  ]) {
    const result = inspectFleetConfig(candidate);
    assert.equal(result.ok, false);
    assert.deepEqual(result.added, []);
    assert.doesNotMatch(JSON.stringify(result.errors), /PRIVATE_KEY|private value/);
    assert.throws(() => normalizeFleetConfig(candidate, null), { message: 'migration_fleet_invalid', detail: result.errors });
  }
  const log = { schema: 'inspr.joe.fleet-config.actions.v1', entries: [] };
  for (const entries of [Object.assign([], { entries: trap }), Object.assign([], { [Symbol.iterator]: trap }),
    Object.defineProperty([{}], 0, { get: trap }), revoked.proxy]) {
    assert.throws(() => validateFleetActions({ ...log, entries }), { message: 'migration_fleet_actions_invalid' });
  }
  assert.throws(() => appendFleetNormalizationAudit(log, revoked.proxy, null, null), {
    message: 'migration_fleet_actions_invalid', detail: [{ path: '$.revBefore', rule: 'revision' }],
  });
  assert.equal(calls, 0);
});

test('normalization audit requires an own consecutive revision pair and an exact receipt, and replays once', () => {
  const at = '2026-12-08T08:02:24.000Z', before = { rev: 'fc-000019' }, after = { rev: 'fc-000020' };
  const log = { schema: 'inspr.joe.fleet-config.actions.v1', entries: [] };
  for (const args of [[null, after, at], [before, null, at], [Object.create(before), after, at],
    [before, Object.create(after), at], [before, before, at], [before, { rev: 'fc-000021' }, at], [before, after, null]]) {
    assert.throws(() => appendFleetNormalizationAudit(log, ...args), { message: 'migration_fleet_actions_invalid' });
  }
  for (const pending of [true, false]) {
    const append = source => appendFleetNormalizationAudit(source, before, after, at, { pending });
    const next = append(log);
    assert.equal(next.entries.length, 1);
    assert.deepEqual(append(next), next);
    assert.deepEqual(log.entries, []);
  }
});

test('ambiguous and malformed actions fail with value-free detail before appending', () => {
  const entry = {
    id: 'fa-123456-1234abcd', at: '2026-12-08T08:02:24.000Z', actor: 'fixture',
    revBefore: 'fc-000001', revAfter: 'fc-000002', changedKeys: ['desks.keep'],
    outcome: 'success', reason: 'propagated',
  };
  for (const [entries, path, rule] of [
    [[entry, { ...entry, actor: 'different' }], '$.entries[1].id', 'duplicate'],
    [[{ ...entry, reason: 'write_started' }], '$.entries[0].reason', 'outcomeMismatch'],
    [[{ ...entry, outcome: 'pending', reason: 'store_failed' }], '$.entries[0].reason', 'outcomeMismatch'],
    [[{ ...entry, changedKeys: ['private-field'] }], '$.entries[0].changedKeys[0]', 'enum'],
    [[{ ...entry, changedKeys: Array(1) }], '$.entries[0].changedKeys[0]', 'required'],
    [Array(1), '$.entries[0]', 'required'],
  ]) {
    const log = { schema: 'inspr.joe.fleet-config.actions.v1', entries };
    const original = structuredClone(log);
    const expected = { message: 'migration_fleet_actions_invalid', detail: [{ path, rule }] };
    assert.throws(() => validateFleetActions(log), expected);
    assert.throws(() => appendFleetNormalizationAudit(log, { rev: entry.revBefore }, { rev: entry.revAfter }, entry.at), expected);
    assert.deepEqual(log, original);
  }
  const conflict = { ...entry, reason: 'write_started' };
  const log = { schema: 'inspr.joe.fleet-config.actions.v1', entries: [entry, conflict] };
  assert.throws(() => validateFleetActions(log), {
    message: 'migration_fleet_actions_invalid',
    detail: [
      { path: '$.entries[1].id', rule: 'duplicate' },
      { path: '$.entries[1].reason', rule: 'outcomeMismatch' },
    ],
  });
});
