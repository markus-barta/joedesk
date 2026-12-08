import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changedAuditKeys } from '../server/fleet-audit.mjs';
import { validateFleetActions } from '../server/fleet-normalization.mjs';

test('JOED-202 duplicate morning mappings produce one schema-valid audit key', () => {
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
