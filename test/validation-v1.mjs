import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateFleetConfig } from '../fleet-config.mjs';
import { validateHouseholdSnapshot } from '../validate.mjs';
import fleet from '../public/joe/fleet-config.example.json' with { type: 'json' };
import household from '../docs/examples/joe-data.sample.json' with { type: 'json' };
// The package job discovers the browser link check through test/contracts.mjs.
import './browser-entry-links.mjs';

const morning = { id: 'morning', days: ['mon'], from: '09:00', until: '11:00', desks: ['joe'] };

test('fleet entries are unique by ID regardless of label, key order or window contents', () => {
  const config = structuredClone(fleet);
  config.cadence.wakeWindows = [morning, { ...morning, desks: ['j', 'joel'] }];
  const tool = config.tools.entries[0];
  config.tools.entries = [tool, { label: tool.label, id: tool.id }, { id: tool.id, label: 'Different' }];
  assert.deepEqual(validateFleetConfig(config).errors, [
    'fleetConfig.cadence.wakeWindows[1].id is duplicated',
    'fleetConfig.tools.entries[1].id is duplicated',
    'fleetConfig.tools.entries[2].id is duplicated',
  ]);
  config.cadence.wakeWindows[1].id = 'second';
  config.tools.entries = [tool, { id: 'other', label: tool.label }];
  assert.deepEqual(validateFleetConfig(config), { ok: true, errors: [] });
});

test('fleet rejects partial, sparse, and non-JSON entries with indexed diagnostics', () => {
  const config = structuredClone(fleet);
  config.tools.entries = [null, , { id: 'test' }, { id: 'bad', label: 1n }];
  config.cadence.wakeWindows = [, { ...morning, days: Array(1), desks: ['j', 'j'] }];
  config.desks.keep = Array(1);
  config.secretSlots.janus = Array(1);
  const { errors } = validateFleetConfig(config);
  for (const path of ['tools.entries[0]', 'tools.entries[1]', 'tools.entries[2].label', 'tools.entries[3].label',
    'cadence.wakeWindows[0]', 'cadence.wakeWindows[1].days[0]', 'cadence.wakeWindows[1].desks[1]',
    'desks.keep[0]', 'secretSlots.janus[0]']) {
    assert.ok(errors.some(e => e.startsWith(`fleetConfig.${path} `)), path);
  }
});

test('fleet never coerces partial quota or desk limits and accepts both endpoints', () => {
  const config = structuredClone(fleet);
  for (const [section, key, min, max] of [
    ['quota.grok', 'reservePct', 0, 100], ['desks', 'maxBusyDesks', 1, 32], ['desks.stage0', 'capEur', 0, 1_000_000],
  ]) {
    const target = section.split('.').reduce((value, part) => value[part], config);
    const original = target[key];
    for (const bad of [false, null, String(min), min - 1, max + 1, NaN, Infinity, ...(key === 'capEur' ? [] : [1.5])]) {
      target[key] = bad;
      assert.ok(validateFleetConfig(config).errors.some(e => e.startsWith(`fleetConfig.${section}.${key} must be`)));
    }
    for (const good of [min, max]) {
      target[key] = good;
      assert.equal(validateFleetConfig(config).ok, true);
    }
    target[key] = original;
    assert.deepEqual(config, fleet, 'validation leaves the other fields intact');
  }
});

test('v1 accepts real leap days and offsets through 14 hours, without normalizing invalid instants', () => {
  for (const generatedAt of ['2000-02-29T23:59:59.123456789+14:00', '2024-02-29T00:00:00-14:00']) {
    assert.deepEqual(validateHouseholdSnapshot({ ...household, generatedAt }), { ok: true, errors: [] });
  }
  for (const generatedAt of ['1900-02-29T00:00:00Z', '2024-02-29T24:00:00Z', '2024-02-29T00:00:00+14:01',
    '2024-02-29T00:00:00-14:01', '2024-02-29T00:00:00.1234567890Z', '2024-02-29T00:00:00']) {
    assert.deepEqual(validateHouseholdSnapshot({ ...household, generatedAt }),
      { ok: false, errors: ['generatedAt must be a valid timestamp'] }, generatedAt);
  }
});

test('v1 requires matching P&L evidence for every desk, the total and even zero-valued positions', () => {
  for (const [kind, field] of [['day', 'dayPnl'], ['open', 'openPnl']]) {
    const snapshot = structuredClone(household);
    const check = (...errors) => assert.deepEqual(validateHouseholdSnapshot(snapshot), { ok: !errors.length, errors });
    const desks = snapshot.desks;
    desks[0].money[field] = null;
    check(`pnlSources.${kind} available requires finite ${field} for every desk and totals`);
    snapshot.pnlSources[kind].status = 'unavailable';
    const partial = `pnlSources.${kind} unavailable requires null ${field} for every desk and totals`;
    check(partial);
    for (const desk of desks) desk.money[field] = null;
    check(partial);
    snapshot.totals[field] = null;
    check();
    const position = { desk: 'j', symbol: 'EXAMPLE', [field]: 0 };
    const missing = `position ${field} requires available pnlSources.${kind}`;
    snapshot.positions = [position];
    check(missing);
    delete snapshot.positions;
    desks[0].positions = [position];
    check(missing);
    delete snapshot.pnlSources[kind];
    check(missing);
    position[field] = null;
    check();
  }
});

test('v1 position diagnostics identify the owning desk, sparse row and non-finite fields', () => {
  const snapshot = structuredClone(household);
  snapshot.desks[1].positions = [, {
    symbol: 'EXAMPLE', desk: 'j', quantity: '0', mark: NaN, marketValue: Infinity, updatedAt: '2026-02-29T00:00:00Z',
  }];
  assert.deepEqual(validateHouseholdSnapshot(snapshot), { ok: false, errors: [
    'desks[1].positions[0] must be object',
    'desks[1].positions[1].desk must match joe',
    'desks[1].positions[1].quantity must be number or null',
    'desks[1].positions[1].mark must be number or null',
    'desks[1].positions[1].marketValue must be number or null',
    'desks[1].positions[1].updatedAt invalid',
  ] });
});

test('v1 roster identifies missing, duplicate and retired desks without computing misleading totals', () => {
  const snapshot = structuredClone(household);
  const { desks } = snapshot;
  assert.equal(validateHouseholdSnapshot({ ...snapshot, desks: [...desks].reverse() }).ok, true);
  const errors = rows => validateHouseholdSnapshot({ ...snapshot, desks: rows }).errors;
  assert.deepEqual(errors([desks[1]]), ['desks must have length 3', 'missing desk j', 'missing desk joel']);
  assert.deepEqual(errors([desks[1], desks[1], desks[2]]), ['desks[1].id duplicate of desks[0].id', 'missing desk j']);
  assert.deepEqual(errors([...desks, { ...desks[0], id: 'retired' }]), [
    'desks must have length 3', 'desks[3].id invalid (expected j, joe, joel)',
  ]);
  assert.deepEqual(errors([null, , desks[2]]), [
    'desks[0] must be object', 'desks[1] must be object', 'missing desk j', 'missing desk joe',
  ]);
  delete desks[0].id;
  delete desks[1].id;
  assert.deepEqual(errors(desks), ['desks[0].id required', 'desks[1].id required', 'missing desk j', 'missing desk joe']);
});

test('invalid v1 IDs and dates cannot throw through implicit string conversion', () => {
  const snapshot = structuredClone(household);
  const invalid = { toString: 'private-value' };
  snapshot.desks[1].id = invalid;
  snapshot.desks[1].positions = [{ desk: 'joe', symbol: 'EXAMPLE' }];
  snapshot.desks[0].backfill = { capturedSubtotal: {
    fromInclusive: invalid, throughInclusive: invalid, points: [], pointsTruncated: false,
  } };
  const { errors } = validateHouseholdSnapshot(snapshot);
  assert.ok(errors.includes('desks[0].backfill.capturedSubtotal.fromInclusive invalid'));
  assert.ok(errors.includes('desks[1].id invalid (expected j, joe, joel)'));
  assert.ok(errors.includes('missing desk joe'));
  assert.doesNotMatch(errors.join(' '), /private-value|must match/);
});

test('v1 denies reserved keys and inherited records, checks safety and dates without coercion', () => {
  const snapshot = structuredClone(household);
  snapshot.generatedAt = '2026-02-29T12:00:00Z';
  snapshot.safety.halt = 'false';
  snapshot.safety.staleAfterSeconds = Number.MAX_SAFE_INTEGER + 1;
  snapshot.safety.gateway = { status: 'ok' };
  snapshot.desks[0].stateSince = 'yesterday';
  snapshot.desks[0].learning.iteration = -1;
  snapshot.desks[1] = Object.create(snapshot.desks[1]);
  snapshot.desks[2].constructor = {};
  const { errors } = validateHouseholdSnapshot({ ...snapshot, ...JSON.parse('{"__proto__":{}}') });
  for (const path of ['body forbidden key __proto__', 'generatedAt', 'safety.halt', 'safety.staleAfterSeconds',
    'safety.gateway.detail', 'safety.gateway.lastSeenAt', 'desks[0].stateSince', 'desks[0].learning.iteration',
    'desks[1] must be object', 'desks[2] forbidden key constructor', 'missing desk joe']) {
    assert.ok(errors.some(e => e.startsWith(path)), path);
  }
});
