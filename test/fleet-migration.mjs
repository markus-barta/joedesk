import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import fs from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { listenFixture } from '../scripts/run-server-contract.mjs';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { backupStore, migrateToV2, checkFleet } from '../release/data-migration.mjs';
import { createReadModel } from '../server/read-model.mjs';
import { healthProjection } from '../server/health.mjs';
import { createJoeServer } from '../server.mjs';
import { validateContract } from '../contracts/index.mjs';
import { checkSchema } from '../contracts/schema-validator.mjs';
import { inspectFleetConfig, normalizeFleetConfig } from '../server/fleet-normalization.mjs';
import actionSchema from '../public/joe/fleet-config-actions.schema.json' with { type: 'json' };
import fleetExample from '../public/joe/fleet-config.example.json' with { type: 'json' };
import valid from '../fixtures/valid.json' with { type: 'json' };
import release from '../release.json' with { type: 'json' };

const sample = valid.data;
const NOW = sample.receivedAt;
const at = ms => new Date(Date.parse(NOW) + ms).toISOString();
const ingress = () => { const value = structuredClone(sample); delete value.receivedAt; return value; };
const audit = { schema: 'inspr.joe.fleet-config.actions.v1', entries: [
  { id: 'fa-100-1234abcd', at: NOW, actor: 'fixture', revBefore: 'fc-000001', revAfter: null,
    changedKeys: [], outcome: 'pending', reason: 'write_started' },
  { id: 'fa-101-1234abce', at: NOW, actor: 'fixture', revBefore: 'fc-000001', revAfter: 'fc-000001',
    changedKeys: [], outcome: 'failure', reason: 'revision_conflict' },
] };
const cases = [
  ['missing TSLA', ['EXAMPLE', 'SXR8'], ['EXAMPLE', 'SXR8', 'TSLA']],
  ['missing SXR8', ['EXAMPLE', 'TSLA'], ['EXAMPLE', 'TSLA', 'SXR8']],
  ['missing both (live shape)', ['EXAMPLE', 'ALPHA'], ['EXAMPLE', 'ALPHA', 'SXR8', 'TSLA']],
  ['empty KEEP', [], ['SXR8', 'TSLA']],
];
const servers = new Map();
async function stopServer(root) {
  const close = servers.get(root);
  if (!close) return;
  try { await close(); }
  finally { servers.delete(root); }
}
// Give every store a private directory. Close its listeners per test,
// then discard the whole tree once, after both suites have drained.
let workspace;
after(() => workspace && discard(workspace, 'fleet migration tests'));
function temporary(t) {
  workspace ??= scratch('joed-58-test-');
  const root = fs.mkdtempSync(join(workspace, 'store-'));
  t.after(() => stopServer(root));
  return root;
}
function fleet(keep = ['SXR8', 'TSLA']) {
  const value = structuredClone(fleetExample);
  value.rev = 'fc-000019';
  value.desks.keep = keep;
  value.mac.shared = { configPath: '/fixture/config.json', docsPath: '/fixture/docs' };
  value.tools.entries = [{ id: 'fixture', label: 'Fixture' }];
  value.secretSlots = { agenix: [], janus: [] };
  return value;
}

test('inspection only offers KEEP changes for otherwise valid, writable configurations', () => {
  for (const [change, path, rule] of [
    [c => { delete c.desks; }, '$.desks', 'required'],
    [c => { c.desks = null; }, '$.desks', 'type'],
    [c => { c.desks = []; }, '$.desks', 'type'],
    [c => { delete c.desks.stage0.capEur; }, '$.desks.stage0.capEur', 'required'],
    [c => { c.desks.keep = null; }, '$.desks.keep', 'type'],
    [c => { c.desks.keep = Array(1); }, '$.desks.keep[0]', 'required'],
    [c => { delete c.quota.codex; }, '$.quota.codex', 'required'],
    [c => { delete c.desks.keep; Object.setPrototypeOf(c.desks, { keep: [] }); }, '$.desks.keep', 'required'],
    [c => { c.desks.keep = ['AAA', 'AAA']; }, '$.desks.keep', 'uniqueItems'],
    [c => { c.desks.keep = Array.from({ length: 63 }, (_, i) => 'X' + i); }, '$.desks.keep', 'maxItems'],
    [c => { c.rev = 'fc-999999'; }, '$.rev', 'revisionExhausted'],
    [c => { c.tools.entries = Array(1); }, '$.tools.entries[0]', 'required'],
    [c => { c.cadence.wakeWindows = Array(1); }, '$.cadence.wakeWindows[0]', 'required'],
    [c => { c.quota.grok.reservePct = false; }, '$.quota.grok.reservePct', 'type'],
  ]) {
    const config = fleet([]);
    change(config);
    const inspected = inspectFleetConfig(config);
    assert.equal(inspected.ok, false, path);
    assert.equal(inspected.value, config);
    assert.deepEqual(inspected.added, []);
    assert.deepEqual(inspected.errors, [{ path, rule }]);
    assert.throws(() => normalizeFleetConfig(config, NOW), { message: 'migration_fleet_invalid', detail: inspected.errors });
  }
});

test('normalization preserves unfamiliar wake-window desk IDs and reaches the exact size and revision limits', () => {
  const config = fleet(Array.from({ length: 62 }, (_, i) => 'SYM' + i));
  config.rev = 'fc-999998';
  config.cadence.wakeWindows = [{ id: 'test', days: ['mon'], from: '09:00', until: '10:00', desks: ['desk-7'] }];
  const before = structuredClone(config);
  const normalized = normalizeFleetConfig(config, NOW);
  assert.deepEqual(normalized.value.cadence, before.cadence);
  assert.deepEqual(normalized.value.desks.keep, [...before.desks.keep, 'SXR8', 'TSLA']);
  assert.equal(normalized.value.rev, 'fc-999999');
  assert.deepEqual(normalizeFleetConfig(config, NOW), normalized);
  assert.deepEqual(normalizeFleetConfig(normalized.value, NOW).added, []);
  assert.deepEqual(config, before);
});

test('preflight reports each path and rule once in stable order without echoing unexpected keys', () => {
  const config = fleet([]);
  config.desks.maxBusyDesks = 0;
  config.quota.codex.reservePct = 101;
  config.mode = 'PRIVATE_FIELD_SENTINEL';
  Object.assign(config.desks, { constructor: {}, PRIVATE_KEY_SENTINEL: true });
  const expected = [
    { path: '$.desks', rule: 'additionalProperties' },
    { path: '$.desks.maxBusyDesks', rule: 'minimum' },
    { path: '$.mode', rule: 'const' },
    { path: '$.quota.codex.reservePct', rule: 'maximum' },
  ];
  assert.deepEqual(inspectFleetConfig(config).errors, expected);
  assert.deepEqual(inspectFleetConfig(Object.fromEntries(Object.entries(config).reverse())).errors, expected);
});

test('normalization requires an exact UTC receipt only when committing a new revision', () => {
  const config = fleet(['EXAMPLE']);
  for (const receivedAt of [null, 0, 'not-a-date', '2026-02-29T00:00:00.000Z', '2026-02-28']) {
    assert.throws(() => normalizeFleetConfig(config, receivedAt), {
      message: 'migration_fleet_invalid', detail: [{ path: '$.updatedAt', rule: 'date-time' }],
    });
  }
  const { value } = normalizeFleetConfig(config, NOW);
  assert.equal(value.updatedAt, NOW);
  assert.deepEqual(config, fleet(['EXAMPLE']));
  assert.equal(normalizeFleetConfig(value, null).value, value);
  value.rev = 'fc-999999';
  assert.equal(inspectFleetConfig(value).ok, true);
});
function pendingNormalization(config) {
  const keep = [...config.desks.keep];
  for (const symbol of ['SXR8', 'TSLA']) if (!keep.includes(symbol)) keep.push(symbol);
  const normalized = { ...config, rev: 'fc-000020', updatedAt: NOW,
    desks: { ...config.desks, keep } };
  return { normalized, pending: { schema: 'inspr.joe.fleet-config.actions.v1', entries: [{
    id: `fa-${Date.parse(NOW)}-1234abcd`, at: normalized.updatedAt, actor: 'migration',
    revBefore: config.rev, revAfter: normalized.rev, changedKeys: ['desks.keep'],
    outcome: 'pending', reason: 'write_started',
  }] } };
}
function history(length) {
  return { ...audit, entries: Array.from({ length }, (_, i) => ({
    ...audit.entries[i % audit.entries.length], id: `fa-${1000 + i}-${i.toString(16).padStart(8, '0')}`,
  })) };
}
function legacy(root, config, log = audit) {
  const source = join(root, 'source'), backup = join(root, 'backup'), destination = join(root, 'v2');
  fs.mkdirSync(source);
  fs.writeFileSync(join(source, 'data.json'), '{"schema":"inspr.joe.household.v1"}\n');
  fs.writeFileSync(join(source, 'fleet-config.json'), typeof config === 'string' ? config : JSON.stringify(config, null, 4) + '\n\n');
  if (log !== null) fs.writeFileSync(join(source, 'fleet-config-actions.json'), typeof log === 'string' ? log : JSON.stringify(log, null, 4) + '\n\n');
  backupStore({ source, destination: backup, boardSchema: 'v1' });
  return { source, backup, destination, snapshot: ingress(), receivedAt: NOW };
}
function contents(dir) {
  return ['.', ...fs.readdirSync(dir).sort()].map(name => {
    const file = join(dir, name), stat = fs.lstatSync(file);
    return { name, mode: stat.mode, size: stat.size, mtime: stat.mtimeMs, ctime: stat.ctimeMs,
      bytes: stat.isFile() ? fs.readFileSync(file).toString('hex') : null };
  });
}
// Adapt only the unsupported union syntax once. Validate every log against
// the actual audit schema independently of the implementation's check.
const auditSchema = structuredClone(actionSchema);
for (const key of ['revBefore', 'revAfter']) {
  const field = auditSchema.$defs.action.properties[key];
  assert.deepEqual(field.type, ['string', 'null']);
  field.anyOf = field.type.map(type => ({ type }));
  delete field.type;
}
function assertAudit(log) {
  assert.deepEqual(checkSchema(auditSchema, log, {}), []);
}
const prepareData = fileURLToPath(new URL('../scripts/prepare-data.mjs', import.meta.url));
function cli(args) {
  return new Promise((resolve, reject) => {
    // Bound a stuck CLI without treating a suspended CI host as a slow test.
    const timeout = 180000;
    execFile(process.execPath, [prepareData, ...args], { timeout, killSignal: 'SIGKILL' }, (error, stdout, stderr) => {
      // A failed launch, timeout or signal must never look like an expected
      // validation failure, even in cases that only assert the exit status.
      if (error && (error.killed || error.signal || !Number.isInteger(error.code))) {
        const detail = error.killed ? `timeout after ${timeout}ms` : error.signal ?? error.code;
        reject(new Error(`prepare-data ${args[0]} failed (${detail})`, { cause: error }));
      } else resolve({ status: error?.code ?? 0, stdout, stderr });
    });
  });
}

// Keep slots busy across slow and fast stores. Always wait for every child
// to close before reporting a failure and allowing scratch cleanup to run.
async function cliBatch(commands) {
  const pending = commands.entries(), results = [];
  const slots = Math.min(commands.length, 6, availableParallelism());
  const workers = Array.from({ length: slots }, async () => {
    for (const [index, command] of pending) results[index] = await cli(command);
  });
  const done = await Promise.allSettled(workers);
  const failure = done.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
  return results;
}

async function listen(dataDir, clock = () => NOW) {
  // A restart must not leave the previous server attached to this store.
  await stopServer(dataDir);
  const server = createJoeServer({ dataDir, clock, inboxToken: 'joed-58-fixture' });
  const { base, close } = await listenFixture(server);
  servers.set(dataDir, close);
  return base + '/joe/';
}

// The CLI reads separate fixtures. Overlap its bounded child pool with
// the in-process tests, keeping restart and recovery sequences serial.
describe('fleet migration', { concurrency: 2 }, () => {
  describe('offline CLI', { concurrency: 1 }, cliTests);
  describe('stores and board', { concurrency: 1 }, storeTests);
});

function storeTests() {
  test('health crosses the stale boundary, isolates rejected unknown desks and recovers after restart', t => {
    const dataDir = temporary(t);
    let now = NOW;
    const open = () => createReadModel({ dataDir, clock: () => now });
    let model = open();
    const health = () => healthProjection(model, release, now);
    assert.ok(model.observeFleet(fleet()).ok);
    assert.ok(model.accept(ingress()).ok);
    const saved = contents(dataDir);
    for (const [ms, state, reason, age] of [
      [-1, 'broken', 'clock_regressed', null], [0, 'fresh', null, 0],
      [59999, 'fresh', null, 59.999], [60000, 'stale', 'snapshot_stale', 60],
    ]) {
      now = at(ms);
      const result = health();
      assert.deepEqual(result.feeds.data, { state, reason, ageSeconds: age });
      assert.equal(result.snapshotAgeSeconds, age);
      assert.equal(result.gateway.confirmed, state === 'fresh');
      assert.equal(result.gateway.checkAgeSeconds, age);
      assert.deepEqual(health(), result);
    }
    assert.deepEqual(contents(dataDir), saved);
    assert.equal(health().feeds['fleet-config'].state, 'current');
    const invalid = ingress();
    invalid.seq++;
    invalid.desks[1].id = 'unknown-desk';
    const rejected = model.accept(invalid);
    assert.equal(rejected.status, 422);
    assert.ok(rejected.errors.some(e => e.path === '$.desks[1].id' && e.rule === 'enum'));
    model = open();
    assert.equal(health().feeds.data.reason, 'contract_invalid');
    assert.equal(health().gateway.confirmed, false);
    assert.doesNotMatch(JSON.stringify(health()), /unknown-desk/);
    const next = ingress();
    next.seq++;
    next.generatedAt = next.safety.gateway.checkedAt = now;
    assert.ok(model.accept(next).ok);
    assert.deepEqual(health().gateway, { confirmed: true, reason: null, checkAgeSeconds: 0 });
  });

  test('health never renews a stalled generation or gateway check from a newer receipt or younger panel', () => {
    const data = { value: { ...sample, receivedAt: at(59000) }, generatedAdvancedAt: NOW };
    const gateway = { state: 'fresh', ageSeconds: 0 };
    const model = { feeds: () => ({ data }), panels: () => ({ gateway }) };
    const health = ms => healthProjection(model, release, at(ms));
    assert.deepEqual(health(59999).gateway, { confirmed: true, checkAgeSeconds: 59.999, reason: null });
    assert.deepEqual(health(60000).feeds.data, { state: 'stale', ageSeconds: 60, reason: 'producer_frozen' });
    assert.equal(health(60000).snapshotAgeSeconds, 1);
    assert.equal(health(60000).gateway.confirmed, false);
    data.generatedAdvancedAt = data.value.receivedAt;
    data.gatewayProgress = { advancedAt: NOW, checkedAt: sample.generatedAt, initialAgeMs: 0 };
    assert.equal(health(59999).gateway.confirmed, true);
    assert.equal(health(60000).feeds.data.state, 'fresh');
    assert.deepEqual(health(60000).gateway, { confirmed: false, checkAgeSeconds: 60, reason: 'gateway_unconfirmed' });
    data.gatewayProgress.advancedAt = at(59001);
    assert.deepEqual(health(60000).gateway, { confirmed: false, checkAgeSeconds: null, reason: 'contract_invalid' });
    delete data.gatewayProgress;
    for (const age of [null, -1, NaN, Infinity, '0', 60]) {
      gateway.ageSeconds = age;
      assert.equal(health(60000).gateway.confirmed, false);
    }
    gateway.ageSeconds = 1;
    gateway.reason = 'PRIVATE_SENTINEL';
    assert.equal(health(60000).gateway.reason, 'contract_invalid');
    delete gateway.reason;
    for (const retained of [true, 0, null]) {
      gateway.retained = retained;
      assert.equal(health(60000).gateway.confirmed, false);
    }
    gateway.retained = false;
    gateway.state = 'stale';
    assert.equal(health(60000).gateway.confirmed, false);
    gateway.state = 'fresh';
    assert.deepEqual(health(60000).gateway, { confirmed: true, checkAgeSeconds: 1, reason: null });
    data.reason = 'clock_regressed';
    assert.equal(health(60000).snapshotAgeSeconds, 1, 'a rejected producer clock does not erase the accepted receipt');
    assert.equal(health(60000).gateway.confirmed, false);
  });

  test('malformed feed envelopes and partial policy stay isolated from the other health fields', () => {
    const source = { data: { value: sample }, history: { value: valid.history },
      'fleet-config': { value: { ...fleet(), desks: {} }, receivedAt: NOW } };
    const model = { feeds: () => source, panels: () => ({ gateway: { ageSeconds: 0 } }) };
    for (const value of [false, 0, 'PRIVATE_SENTINEL', [], {}, { ...valid.results, schema: 'wrong' }]) {
      source.results = { value, receivedAt: NOW };
      const result = healthProjection(model, release, NOW);
      assert.deepEqual(result.feeds.results, { state: 'broken', ageSeconds: 0, reason: 'contract_invalid' });
      assert.deepEqual(result.feeds['fleet-config'], { state: 'broken', ageSeconds: 0, reason: 'contract_invalid' });
      assert.equal(result.feeds.history.state, 'fresh');
      assert.equal(result.gateway.confirmed, true);
      assert.doesNotMatch(JSON.stringify(result), /PRIVATE_SENTINEL/);
    }
    for (const desks of [null, [], [null], [sample.desks[0], sample.desks[0], sample.desks[2]],
      [...sample.desks.slice(0, 2), { ...sample.desks[2], id: 'unknown-desk' }]]) {
      source.data.value = { ...sample, desks };
      const result = healthProjection(model, release, NOW);
      assert.equal(result.feeds.data.reason, 'contract_invalid');
      assert.deepEqual(result.gateway, { confirmed: false, checkAgeSeconds: null, reason: 'contract_invalid' });
    }
    for (const gateway of [null, {}, { apiSessionReady: true, checkedAt: 'bad' },
      { ...sample.safety.gateway, apiSessionReady: 'true' }]) {
      source.data.value = { ...sample, safety: { ...sample.safety, gateway } };
      assert.deepEqual(healthProjection(model, release, NOW).gateway,
        { confirmed: false, checkAgeSeconds: null, reason: 'contract_invalid' });
    }
  });

  test('JOED-118: an uninitialized installation may keep using the starter across restart', async t => {
    const root = temporary(t);
    for (let boot = 0; boot < 2; boot++) {
      const base = await listen(root);
      const response = await fetch(base + 'fleet-config.json', { headers: { 'x-auth-request-user': 'fixture' } });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('x-joe-fleet-source-kind'), 'example');
      assert.deepEqual(await response.json(), fleetExample);
      assert.equal(fs.existsSync(join(root, 'fleet-config.json')), false);
    }
  });

  for (const [first, rev] of [['read', 'fc-000019'], ['propagate', 'fc-000019'],
    ['restart', 'fc-000019'], ['restart', 'fc-000000']]) test(`JOED-118: missing accepted policy ${rev} fails closed on ${first}; restoration preserves receipt`, async t => {
    const root = temporary(t), config = fleet(['SXR8', 'TSLA', 'DEMO']);
    config.rev = rev;
    config.desks.maxBusyDesks = 1;
    config.desks.stage0.capEur = 1;
    const file = join(root, 'fleet-config.json'), offline = join(root, 'fleet-config.offline.json');
    fs.writeFileSync(file, JSON.stringify(config));
    let base = await listen(root);
    const receipt = fs.readFileSync(join(root, 'fleet-receipt.json'));
    fs.renameSync(file, offline); // This test's own file, restored below.
    if (first === 'restart') base = await listen(root, () => new Date(Date.parse(NOW) + 60000).toISOString());
    const request = (route, init = {}) => fetch(base + route, { ...init,
      headers: { 'x-auth-request-user': 'fixture', ...init.headers } });
    const state = async () => (await request('state.json')).json();
    const propagate = candidate => request('fleet-config/propagate', { method: 'POST', headers: {
      'content-type': 'application/json', origin: new URL(base).origin, 'sec-fetch-site': 'same-origin',
    }, body: JSON.stringify({ baseRev: candidate.rev, config: candidate }) });
    const starter = structuredClone(fleetExample); starter.desks.maxBusyDesks = 2;
    const changed = structuredClone(config); changed.desks.maxBusyDesks = 2;
    const assertUnavailable = async () => {
      const view = await state();
      assert.deepEqual(view.feeds['fleet-config'].value, config);
      assert.equal(view.feeds['fleet-config'].receivedAt, NOW);
      assert.equal(view.feeds['fleet-config'].reason, 'refresh_failed');
      assert.equal(view.panels['fleet-config'].state, 'broken');
      assert.equal(view.panels['fleet-config'].retained, true);
      assert.deepEqual(fs.readFileSync(join(root, 'fleet-receipt.json')), receipt);
      assert.equal(fs.existsSync(file), false);
    };
    if (first === 'restart') await assertUnavailable(); // Before a settings read.
    if (first === 'propagate') {
      const response = await propagate(starter);
      assert.equal(response.status, 503);
      await response.body?.cancel();
      await assertUnavailable();
    }
    for (const headers of [{}, { 'if-none-match': `"${config.rev}"` }]) {
      const response = await request('fleet-config.json', { headers });
      assert.equal(response.status, 503);
      assert.equal((await response.json()).reason, 'refresh_failed');
      await assertUnavailable();
    }
    for (const candidate of [starter, changed]) {
      const response = await propagate(candidate);
      assert.equal(response.status, 503);
      await response.body?.cancel();
      await assertUnavailable();
    }
    const accepted = await request('inbox', { method: 'POST',
      headers: { authorization: 'Bearer joed-58-fixture' }, body: JSON.stringify(ingress()) });
    assert.equal(accepted.status, 200); await accepted.body?.cancel();
    assert.equal((await state()).panels['desks.j.equity'].reason, 'source_not_authoritative',
      'the extra accepted KEEP symbol must still constrain incoming money');
    fs.renameSync(offline, file);
    const restored = await request('fleet-config.json', { headers: { 'if-none-match': `"${config.rev}"` } });
    assert.equal(restored.status, 304);
    const recovered = (await state()).feeds['fleet-config'];
    assert.deepEqual(recovered.value, config); assert.equal(recovered.reason, null);
    assert.equal(recovered.receivedAt, NOW);
    assert.deepEqual(fs.readFileSync(join(root, 'fleet-receipt.json')), receipt);
    const propagated = await propagate(changed);
    assert.equal(propagated.status, 200); await propagated.body?.cancel();
    assert.equal(JSON.parse(fs.readFileSync(file)).desks.maxBusyDesks, 2);
  });

  test('JOED-118: the read model rejects starter replacement of accepted policy, including after restart', t => {
    const root = temporary(t), config = fleet(['SXR8', 'TSLA', 'DEMO']);
    config.desks.maxBusyDesks = 1;
    const starter = structuredClone(fleetExample);
    let model = createReadModel({ dataDir: root, clock: () => NOW });
    assert.equal(model.observeFleet(config).ok, true);
    const receipt = fs.readFileSync(join(root, 'fleet-receipt.json'));
    for (let boot = 0; boot < 2; boot++) {
      if (boot) model = createReadModel({ dataDir: root, clock: () => NOW });
      assert.equal(model.observeFleet(starter).ok, false);
      assert.deepEqual(model.feeds()['fleet-config'].value, config);
      assert.equal(model.feeds()['fleet-config'].reason, 'refresh_failed');
      assert.deepEqual(fs.readFileSync(join(root, 'fleet-receipt.json')), receipt);
      assert.equal(model.observeFleet(config).ok, true);
      assert.equal(model.feeds()['fleet-config'].reason, null);
    }
  });

  for (const [name, keep, expected] of cases) test(`JOED-58 migration: ${name}; one revision and valid audit; restart retains policy`, t => {
    const config = fleet(keep), original = structuredClone(config);
    const paths = legacy(temporary(t), config);
    const before = [contents(paths.source), contents(paths.backup)];
    assert.equal(inspectFleetConfig(config).ok, true);
    assert.deepEqual(config, original, 'inspection must not mutate its caller');
    migrateToV2(paths);
    const migrated = JSON.parse(fs.readFileSync(join(paths.destination, 'fleet-config.json')));
    assert.deepEqual(migrated, { ...original, rev: 'fc-000020', updatedAt: NOW, desks: { ...original.desks, keep: expected } });
    assert.equal(validateContract('fleet-config', migrated).ok, true);
    const log = JSON.parse(fs.readFileSync(join(paths.destination, 'fleet-config-actions.json')));
    assert.deepEqual(log.entries.slice(0, -1), audit.entries);
    assert.equal(log.entries.length, audit.entries.length + 1);
    assert.deepEqual({ ...log.entries.at(-1), id: 'checked-separately' }, {
      id: 'checked-separately', at: NOW, actor: 'migration', revBefore: original.rev, revAfter: migrated.rev,
      changedKeys: ['desks.keep'], outcome: 'success', reason: 'propagated',
    });
    assertAudit(log);
    assert.equal(fs.statSync(join(paths.destination, 'fleet-config.json')).mode & 0o777, 0o600);
    assert.equal(fs.statSync(join(paths.destination, 'fleet-config-actions.json')).mode & 0o777, 0o600);
    const model = createReadModel({ dataDir: paths.destination, clock: () => NOW });
    assert.deepEqual(model.feeds()['fleet-config'].value, migrated);
    assert.equal(model.feeds()['fleet-config'].reason, null);
    assert.equal(model.observeFleet(migrated).ok, true);
    assert.equal(model.accept({ ...ingress(), seq: sample.seq + 1 }).ok, true);
    const restarted = createReadModel({ dataDir: paths.destination, clock: () => NOW });
    assert.deepEqual(restarted.feeds()['fleet-config'].value, migrated);
    assert.equal(restarted.feeds().data.value.seq, sample.seq + 1);
    assert.deepEqual([contents(paths.source), contents(paths.backup)], before);
  });

  test('JOED-58 migration: compliant config and audit stay byte-identical; absent audit stays absent', t => {
    for (const log of [audit, null]) {
      const paths = legacy(temporary(t), fleet(['TSLA', 'EXAMPLE', 'SXR8']), log);
      migrateToV2(paths);
      assert.deepEqual(fs.readFileSync(join(paths.destination, 'fleet-config.json')), fs.readFileSync(join(paths.source, 'fleet-config.json')));
      if (log) assert.deepEqual(fs.readFileSync(join(paths.destination, 'fleet-config-actions.json')), fs.readFileSync(join(paths.source, 'fleet-config-actions.json')));
      else assert.equal(fs.existsSync(join(paths.destination, 'fleet-config-actions.json')), false);
    }
  });

  test('JOED-58 migration: normalization creates a missing audit', t => {
    const paths = legacy(temporary(t), fleet([]), null);
    migrateToV2(paths);
    const log = JSON.parse(fs.readFileSync(join(paths.destination, 'fleet-config-actions.json')));
    assert.equal(log.entries.length, 1);
    assert.equal(log.entries[0].actor, 'migration');
    assertAudit(log);
  });

  test('JOED-58 migration: other violations fail closed with value-free path/rule detail before any output', t => {
    const invalid = [
      [config => { config.mode = 'PRIVATE_FIELD_SENTINEL'; }, '$.mode', 'const'],
      [config => { config.rev = 'invalid'; }, '$.rev', 'pattern'],
      [config => { config.updatedAt = 'invalid'; }, '$.updatedAt', 'date-time'],
      [config => { config.desks.keep = ['EXAMPLE', 'EXAMPLE']; }, '$.desks.keep', 'uniqueItems'],
      [config => { config.desks.keep = ['invalid symbol']; }, '$.desks.keep[0]', 'pattern'],
      [config => { config.desks.keep = 'EXAMPLE'; }, '$.desks.keep', 'type'],
      [config => { config.desks.keep = Array.from({ length: 64 }, (_, i) => 'SYM' + i); }, '$.desks.keep', 'maxItems'],
      [config => { config.rev = 'fc-999999'; }, '$.rev', 'revisionExhausted'],
    ];
    for (const [change, path, rule] of invalid) {
      const config = fleet([]); change(config);
      const paths = legacy(temporary(t), config);
      const before = contents(paths.backup);
      assert.throws(() => migrateToV2(paths), error => {
        assert.equal(error.message, 'migration_fleet_invalid');
        assert.ok(error.detail.some(item => item.path === path && item.rule === rule));
        assert.ok(error.detail.every(item => Object.keys(item).sort().join(',') === 'path,rule'));
        assert.equal(JSON.stringify(error.detail).includes('PRIVATE_FIELD_SENTINEL'), false);
        return true;
      });
      assert.equal(fs.existsSync(paths.destination), false);
      assert.deepEqual(contents(paths.backup), before);
    }
    const paths = legacy(temporary(t), '{"invalid-json-sentinel":');
    assert.throws(() => migrateToV2(paths), error => error.message === 'migration_fleet_invalid' &&
      JSON.stringify(error.detail) === '[{"path":"$","rule":"json"}]');
    assert.equal(fs.existsSync(paths.destination), false);
  });

  test('JOED-58 migration: a full audit uses the 200-row ring; verified v1 backup bytes stay unchanged', t => {
    const prior = history(200), paths = legacy(temporary(t), fleet([]), prior);
    const before = [contents(paths.source), contents(paths.backup)];
    migrateToV2(paths);
    const log = JSON.parse(fs.readFileSync(join(paths.destination, 'fleet-config-actions.json')));
    assert.equal(log.entries.length, 200);
    assert.deepEqual(log.entries.slice(0, -1), prior.entries.slice(1));
    assert.deepEqual({ ...log.entries.at(-1), id: 'checked-separately' }, {
      id: 'checked-separately', at: NOW, actor: 'migration', revBefore: 'fc-000019', revAfter: 'fc-000020',
      changedKeys: ['desks.keep'], outcome: 'success', reason: 'propagated',
    });
    assertAudit(log);
    assert.deepEqual([contents(paths.source), contents(paths.backup)], before);
  });

  test('JOED-58 migration: invalid audits fail closed before ring truncation or output', t => {
    const invalidOldest = history(200); invalidOldest.entries[0] = {};
    for (const log of [history(201), invalidOldest, { ...audit, entries: [{}] },
      { ...audit, schema: 'invalid' }, '{"private-actions-sentinel":']) {
      const paths = legacy(temporary(t), fleet([]), log), before = contents(paths.backup);
      assert.throws(() => migrateToV2(paths), /migration_fleet_actions_invalid/);
      assert.equal(fs.existsSync(paths.destination), false);
      assert.deepEqual(contents(paths.backup), before);
    }
  });

  test('JOED-58 board load: stored v1 KEEP normalizes once, persists, audits and survives restart', async t => {
    const root = temporary(t), config = fleet(['EXAMPLE']);
    fs.writeFileSync(join(root, 'fleet-config.json'), JSON.stringify(config));
    fs.writeFileSync(join(root, 'fleet-config-actions.json'), JSON.stringify(audit));
    const base = await listen(root);
    const response = await fetch(base + 'fleet-config.json', { headers: { 'x-auth-request-user': 'fixture' } });
    assert.equal(response.status, 200);
    const migrated = await response.json();
    assert.deepEqual(migrated, { ...config, rev: 'fc-000020', updatedAt: NOW, desks: { ...config.desks, keep: ['EXAMPLE', 'SXR8', 'TSLA'] } });
    const log = JSON.parse(fs.readFileSync(join(root, 'fleet-config-actions.json')));
    assert.equal(log.entries.length, audit.entries.length + 1);
    assert.deepEqual(log.entries.slice(0, -1), audit.entries);
    assertAudit(log);
    assert.equal(log.entries.at(-1).outcome, 'success');
    const before = contents(root);
    const restart = await listen(root);
    const again = await fetch(restart + 'fleet-config.json', { headers: { 'x-auth-request-user': 'fixture' } });
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), migrated);
    assert.deepEqual(contents(root), before, 'restart and reads must not re-audit or freshen the config');
    const submitted = { ...migrated, desks: { ...migrated.desks, keep: [] } };
    const rejected = await fetch(restart + 'fleet-config/propagate', { method: 'POST', headers: {
      'x-auth-request-user': 'fixture', 'content-type': 'application/json', origin: new URL(restart).origin, 'sec-fetch-site': 'same-origin',
    }, body: JSON.stringify({ baseRev: migrated.rev, config: submitted }) });
    assert.equal(rejected.status, 422, 'submitted settings must still satisfy the unchanged contract');
    await rejected.body?.cancel();
    assert.deepEqual(JSON.parse(fs.readFileSync(join(root, 'fleet-config.json'))), migrated);
  });

  for (const count of [199, 200]) test(`JOED-58 board load: ${count} prior actions normalize with the 200-row ring, oldest dropped only as needed`, async t => {
    const root = temporary(t), config = fleet([]), prior = history(count);
    fs.writeFileSync(join(root, 'fleet-config.json'), JSON.stringify(config));
    fs.writeFileSync(join(root, 'fleet-config-actions.json'), JSON.stringify(prior));
    const base = await listen(root);
    const response = await fetch(base + 'fleet-config.json', { headers: { 'x-auth-request-user': 'fixture' } });
    assert.equal(response.status, 200);
    const migrated = await response.json();
    assert.deepEqual(migrated.desks.keep, ['SXR8', 'TSLA']);
    assert.equal(migrated.rev, 'fc-000020');
    const log = JSON.parse(fs.readFileSync(join(root, 'fleet-config-actions.json')));
    assert.equal(log.entries.length, 200);
    assert.deepEqual(log.entries.slice(0, -1), prior.entries.slice(count - 199));
    assert.equal(log.entries.at(-1).actor, 'migration');
    assert.equal(log.entries.at(-1).outcome, 'success');
    assert.equal(log.entries.at(-1).reason, 'propagated');
    assert.equal(log.entries.at(-1).at, migrated.updatedAt);
    assertAudit(log);
  });

  test('JOED-58 board load: unrelated invalid config or invalid audit stays unavailable and unchanged', async t => {
    const invalidOldest = history(200); invalidOldest.entries[0] = {};
    for (const log of [null, history(201), invalidOldest, { ...audit, schema: 'invalid' }, '{"private-actions-sentinel":']) {
      const root = temporary(t), config = fleet([]);
      if (log === null) config.mode = 'invalid';
      fs.writeFileSync(join(root, 'fleet-config.json'), JSON.stringify(config));
      if (log !== null) fs.writeFileSync(join(root, 'fleet-config-actions.json'), typeof log === 'string' ? log : JSON.stringify(log));
      const before = contents(root), base = await listen(root);
      const response = await fetch(base + 'fleet-config.json', { headers: { 'x-auth-request-user': 'fixture' } });
      assert.equal(response.status, 503);
      await response.body?.cancel();
      assert.deepEqual(contents(root), before);
    }
  });

  for (const count of [0, 199, 200]) test(`JOED-58 board load: failed startup and two GETs reuse one row; recovery finalizes it (${count} prior actions)`, async t => {
    const root = temporary(t), config = fleet([]), prior = history(count);
    fs.writeFileSync(join(root, 'fleet-config.json'), JSON.stringify(config));
    if (count) fs.writeFileSync(join(root, 'fleet-config-actions.json'), JSON.stringify(prior));
    const blocker = join(root, 'fleet-config.json.next');
    fs.mkdirSync(blocker);
    const configBefore = contents(root).find(entry => entry.name === 'fleet-config.json');
    let receivedAt = NOW;
    const base = await listen(root, () => receivedAt);
    const readLog = () => JSON.parse(fs.readFileSync(join(root, 'fleet-config-actions.json')));
    const id = readLog().entries.at(-1).id;
    function assertFailure() {
      assert.deepEqual(contents(root).find(entry => entry.name === 'fleet-config.json'), configBefore);
      const log = readLog();
      assert.equal(log.entries.length, Math.min(count + 1, 200));
      assert.deepEqual(log.entries.slice(0, -1), prior.entries.slice(Math.max(0, count - 199)));
      assert.deepEqual(log.entries.at(-1), {
        id, at: receivedAt, actor: 'migration', revBefore: config.rev, revAfter: config.rev,
        changedKeys: ['desks.keep'], outcome: 'failure', reason: 'store_failed',
      });
      assertAudit(log);
    }
    assertFailure();
    for (let i = 1; i <= 2; i++) {
      receivedAt = new Date(Date.parse(NOW) + i * 1000).toISOString();
      const response = await fetch(base + 'fleet-config.json', { headers: { 'x-auth-request-user': 'fixture' } });
      assert.equal(response.status, 503);
      await response.body?.cancel();
      assertFailure();
    }
    // Move this test's own blocker aside; both scratch roots are trashed by teardown.
    fs.renameSync(blocker, join(temporary(t), 'config-write-blocker'));
    receivedAt = new Date(Date.parse(NOW) + 3000).toISOString();
    const response = await fetch(base + 'fleet-config.json', { headers: { 'x-auth-request-user': 'fixture' } });
    assert.equal(response.status, 200);
    const migrated = await response.json();
    assert.deepEqual(migrated, { ...config, rev: 'fc-000020', updatedAt: receivedAt,
      desks: { ...config.desks, keep: ['SXR8', 'TSLA'] } });
    assert.deepEqual(JSON.parse(fs.readFileSync(join(root, 'fleet-config.json'))), migrated);
    const log = readLog();
    assert.equal(log.entries.length, Math.min(count + 1, 200));
    assert.deepEqual(log.entries.slice(0, -1), prior.entries.slice(Math.max(0, count - 199)));
    assert.deepEqual(log.entries.at(-1), {
      id, at: migrated.updatedAt, actor: 'migration', revBefore: config.rev, revAfter: migrated.rev,
      changedKeys: ['desks.keep'], outcome: 'success', reason: 'propagated',
    });
    assertAudit(log);
  });

  test('JOED-58 board load: recovery finalizes a pending audit after the normalized config was replaced', async t => {
    const root = temporary(t), config = fleet([]);
    const { normalized, pending } = pendingNormalization(config);
    fs.writeFileSync(join(root, 'fleet-config.json'), JSON.stringify(normalized));
    fs.writeFileSync(join(root, 'fleet-config-actions.json'), JSON.stringify(pending));

    const base = await listen(root);
    const response = await fetch(base + 'fleet-config.json', { headers: { 'x-auth-request-user': 'fixture' } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), normalized);

    const actionResponse = await fetch(base + 'fleet-config/actions.json', { headers: { 'x-auth-request-user': 'fixture' } });
    assert.equal(actionResponse.status, 200);
    const recovered = await actionResponse.json();
    assert.deepEqual(recovered.entries, [{ ...pending.entries[0], outcome: 'success', reason: 'propagated' }]);
    assertAudit(recovered);
    assert.deepEqual(JSON.parse(fs.readFileSync(join(root, 'fleet-config-actions.json'))), recovered);

    const beforeRestart = contents(root);
    const restarted = await listen(root);
    const again = await fetch(restarted + 'fleet-config.json', { headers: { 'x-auth-request-user': 'fixture' } });
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), normalized);
    assert.deepEqual(contents(root), beforeRestart, 'restarts must not rewrite a recovered action or renew its receipt');
  });

  test('JOED-58 board load: failed audit recovery keeps the committed config available and policy active, then retries', async t => {
    const root = temporary(t), config = fleet(['DEMO']);
    const { normalized, pending } = pendingNormalization(config);
    const actionFile = join(root, 'fleet-config-actions.json');
    const blocker = actionFile + '.next';
    fs.writeFileSync(join(root, 'fleet-config.json'), JSON.stringify(normalized));
    fs.writeFileSync(actionFile, JSON.stringify(pending));
    fs.mkdirSync(blocker);
    const pendingBytes = fs.readFileSync(actionFile);

    const base = await listen(root);
    const headers = { 'x-auth-request-user': 'fixture' };
    const response = await fetch(base + 'fleet-config.json', { headers });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), normalized);
    assert.deepEqual(fs.readFileSync(actionFile), pendingBytes,
      'a failed final audit replacement must leave the durable row pending');

    const startupState = await fetch(base + 'state.json', { headers });
    assert.equal(startupState.status, 200);
    const startupView = await startupState.json();
    assert.deepEqual(startupView.feeds['fleet-config'].value, normalized);
    assert.equal(startupView.feeds['fleet-config'].reason, null);
    const receipt = fs.readFileSync(join(root, 'fleet-receipt.json'));

    const accepted = await fetch(base + 'inbox', { method: 'POST',
      headers: { authorization: 'Bearer joed-58-fixture' }, body: JSON.stringify(ingress()) });
    assert.equal(accepted.status, 200); await accepted.body?.cancel();
    const constrained = await fetch(base + 'state.json', { headers });
    assert.equal(constrained.status, 200);
    assert.equal((await constrained.json()).panels['desks.j.equity'].reason, 'source_not_authoritative',
      'the committed KEEP policy must constrain the first ingress after startup');

    const actionResponse = await fetch(base + 'fleet-config/actions.json', { headers });
    assert.equal(actionResponse.status, 200);
    assert.deepEqual(await actionResponse.json(), pending);
    fs.renameSync(blocker, join(temporary(t), 'audit-write-blocker'));

    const retried = await fetch(base + 'fleet-config.json', { headers });
    assert.equal(retried.status, 200);
    assert.deepEqual(await retried.json(), normalized);
    const recovered = JSON.parse(fs.readFileSync(actionFile));
    assert.deepEqual(recovered.entries, [{ ...pending.entries[0], outcome: 'success', reason: 'propagated' }]);
    assertAudit(recovered);
    assert.deepEqual(fs.readFileSync(join(root, 'fleet-receipt.json')), receipt,
      'retrying audit finalization must not renew the Fleet receipt');
  });

  test('JOED-58 board load: audit recovery ignores pending rows not proven by the committed config', async t => {
    const mismatches = [
      ['different receipt', action => { action.at = new Date(Date.parse(action.at) + 1000).toISOString(); }],
      ['other actor', action => { action.actor = 'fixture'; }],
      ['two-step revision', action => { action.revBefore = 'fc-000018'; }],
      ['other changed keys', action => { action.changedKeys = ['mode']; }],
      ['null prior revision', action => { action.revBefore = null; }],
    ];
    for (const [name, mutate] of mismatches) {
      const root = temporary(t), config = fleet([]);
      const { normalized, pending } = pendingNormalization(config);
      mutate(pending.entries[0]);
      assertAudit(pending);
      const actionFile = join(root, 'fleet-config-actions.json');
      fs.writeFileSync(join(root, 'fleet-config.json'), JSON.stringify(normalized));
      fs.writeFileSync(actionFile, JSON.stringify(pending));
      const before = fs.readFileSync(actionFile);

      const base = await listen(root);
      const response = await fetch(base + 'fleet-config.json', { headers: { 'x-auth-request-user': 'fixture' } });
      assert.equal(response.status, 200, name);
      assert.deepEqual(await response.json(), normalized, name);
      assert.deepEqual(fs.readFileSync(actionFile), before, name);
    }
  });

  for (const outcome of ['pending', 'failure']) test(`JOED-58 board load: reuse the latest eligible ${outcome} migration row for the stored revision`, async t => {
    const root = temporary(t), config = fleet([]), prior = history(6);
    for (const entry of prior.entries) entry.actor = 'migration';
    prior.entries[0].revBefore = config.rev;
    prior.entries[1].revBefore = config.rev;
    prior.entries[2] = { ...prior.entries[2], revBefore: config.rev, outcome,
      reason: outcome === 'pending' ? 'write_started' : 'store_failed' };
    prior.entries[3] = { ...prior.entries[3], revBefore: config.rev, outcome: 'success', reason: 'propagated' };
    prior.entries[5].actor = 'fixture'; prior.entries[5].revBefore = config.rev;
    fs.writeFileSync(join(root, 'fleet-config.json'), JSON.stringify(config));
    fs.writeFileSync(join(root, 'fleet-config-actions.json'), JSON.stringify(prior));
    const base = await listen(root);
    const response = await fetch(base + 'fleet-config.json', { headers: { 'x-auth-request-user': 'fixture' } });
    assert.equal(response.status, 200);
    const migrated = await response.json();
    const log = JSON.parse(fs.readFileSync(join(root, 'fleet-config-actions.json')));
    const expected = structuredClone(prior);
    expected.entries[2] = { ...prior.entries[2], at: migrated.updatedAt, revAfter: migrated.rev,
      changedKeys: ['desks.keep'], outcome: 'success', reason: 'propagated' };
    assert.deepEqual(log, expected);
    assertAudit(log);
  });
}

// Snapshot each independent store and backup before starting the batch.
// Collect every exit, including failures, before assertions or teardown.
async function checkStores(t, fixtures) {
  const stores = fixtures.flatMap((fixture, index) => {
    const { source, backup } = legacy(temporary(t), fixture.config, fixture.log);
    return [source, backup].map(path => ({ ...fixture, path, before: contents(path),
      label: `check-fleet fixture ${index + 1} ${path === source ? 'source' : 'backup'}` }));
  });
  const results = await cliBatch(stores.map(({ path }) => ['check-fleet', path]));
  for (const [i, store] of stores.entries()) {
    const { path, before, output, status, actionsOk, label } = store;
    const result = results[i];
    assert.equal(result.status, status, `${label}: ${result.stderr}`);
    assert.equal(result.stdout.trim(), output, label);
    assert.equal(result.stderr, '', label);
    if (actionsOk !== undefined) {
      const checked = checkFleet(path);
      assert.equal(checked.ok, actionsOk, label);
      assert.equal(checked.actionsOk, actionsOk, label);
    }
    assert.deepEqual(contents(path), before, label);
  }
}

function cliTests() {
  test('JOED-58 check-fleet: config outcomes and actions ok for store and backup; no files, bytes or timestamps written', async t => {
    await checkStores(t, [
      [fleet(), 'fleet ok', 0],
      [fleet([]), 'fleet normalizable (keep: +SXR8 +TSLA)', 0],
      [fleet(['SXR8']), 'fleet normalizable (keep: +TSLA)', 0],
      [fleet(['TSLA']), 'fleet normalizable (keep: +SXR8)', 0],
      [{ ...fleet([]), mode: 'PRIVATE_FIELD_SENTINEL' }, 'fleet invalid: $.mode/const', 1],
      ['{"private-json-sentinel":', 'fleet invalid: $/json', 1],
    ].map(([config, output, status]) => ({ config, output: output + '\nactions ok', status })));
    const paths = legacy(temporary(t), fleet([]));
    fs.appendFileSync(join(paths.backup, 'fleet-config.json'), ' ');
    const before = contents(paths.backup), root = temporary(t);
    fs.symlinkSync(join(paths.source, 'fleet-config.json'), join(root, 'fleet-config.json'));
    const [result, linked] = await cliBatch([['check-fleet', paths.backup], ['check-fleet', root]]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /backup_digest_mismatch/);
    assert.deepEqual(contents(paths.backup), before);
    assert.equal(linked.status, 1);
  });

  test('JOED-58 check-fleet: actions ok for absent/full logs; actions invalid for bad JSON, schema or entries; read-only', async t => {
    const invalidOldest = history(200); invalidOldest.entries[0] = {};
    const logs = [
      [null, true], [history(199), true], [history(200), true], [history(201), false],
      [invalidOldest, false], [{ ...audit, schema: 'PRIVATE_ACTIONS_SENTINEL' }, false],
      ['{"private-actions-sentinel":', false],
    ];
    await checkStores(t, [fleet(), fleet([])].flatMap(config => logs.map(([log, actionsOk]) => {
      const fleetLine = config.desks.keep.length ? 'fleet ok' : 'fleet normalizable (keep: +SXR8 +TSLA)';
      return { config, log, actionsOk, status: actionsOk ? 0 : 1, output: fleetLine + '\nactions ' + (actionsOk ? 'ok' : 'invalid') };
    })));
    const paths = legacy(temporary(t), { ...fleet([]), mode: 'PRIVATE_FIELD_SENTINEL' }, { ...audit, entries: [{}] });
    const before = contents(paths.source), result = await cli(['check-fleet', paths.source]);
    assert.equal(result.status, 1);
    assert.equal(result.stdout.trim(), 'fleet invalid: $.mode/const\nactions invalid');
    assert.equal(result.stderr, '');
    assert.deepEqual(contents(paths.source), before);
  });

  test('JOED-58 prepare-data: specific codes and value-free validator details replace generic usage', async t => {
    const paths = legacy(temporary(t), { ...fleet([]), mode: 'PRIVATE_FIELD_SENTINEL' });
    const snapshot = join(temporary(t), 'snapshot.json'); fs.writeFileSync(snapshot, JSON.stringify(ingress()));
    const args = ['migrate-v2', '--offline', paths.backup, paths.destination, snapshot, NOW];
    const [invalid, receipt, offline] = await cliBatch([args, [...args.slice(0, -1), 'invalid'], ['verify', paths.backup]]);
    assert.equal(invalid.status, 1);
    assert.equal(invalid.stderr.trim(), 'Data preparation failed: migration_fleet_invalid: $.mode/const');
    for (const forbidden of ['PRIVATE_FIELD_SENTINEL', paths.backup, 'Use backup', 'usage']) assert.equal(invalid.stderr.includes(forbidden), false);
    assert.equal(receipt.status, 1);
    assert.match(receipt.stderr, /migration_receipt_required/);
    assert.equal(offline.status, 1);
    assert.match(offline.stderr, /offline_writers_must_be_stopped/);
    fs.writeFileSync(snapshot, '{"private-json-sentinel":');
    const malformed = await cli(args);
    assert.equal(malformed.status, 1);
    assert.equal(malformed.stderr.trim(), 'Data preparation failed: input_json_invalid');
    assert.equal(fs.existsSync(paths.destination), false);
    const valid = legacy(temporary(t), fleet([]));
    fs.writeFileSync(snapshot, JSON.stringify(ingress()));
    const migrated = await cli(['migrate-v2', '--offline', valid.backup, valid.destination, snapshot, NOW]);
    assert.equal(migrated.status, 0, migrated.stderr);
    assert.equal(JSON.parse(migrated.stdout).schema, 'inspr.joe.household.v2');
    assert.deepEqual(checkFleet(valid.destination), { ok: true, added: [], errors: [], actionsOk: true });
  });
}
