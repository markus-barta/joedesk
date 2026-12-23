import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changedAuditKeys } from '../server/fleet-audit.mjs';
import { appendFleetNormalizationAudit, validateFleetActions } from '../server/fleet-normalization.mjs';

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
});
