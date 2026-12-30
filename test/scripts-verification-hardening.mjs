import assert from 'node:assert/strict';
import childProcess, { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { acceptSnapshot } from '../contracts/accept.mjs';
import { CONTRACTS } from '../contracts/index.mjs';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { checkAdoption } from '../scripts/check-adoption.mjs';
import { readOCI } from '../scripts/release-set.mjs';
import { APP_ORIGIN_HEADER, smokeRelease } from '../scripts/smoke-release.mjs';
import { PROVENANCE_FORMAT, SBOM_FORMAT, readCommitMetadata, sha256, validateReleaseSet } from '../scripts/verify-release-set.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const json = file => JSON.parse(fs.readFileSync(join(root, file)));
const sample = json('fixtures/valid.json'), release = json('release.json');
function temporary(t) {
  const dir = scratch('joed verification #-', undefined, { removeOnDiscard: true });
  t.after(() => discard(dir, 'script verification test'));
  return dir;
}
const execute = promisify(execFile);
const preload = source => ({ NODE_OPTIONS: '--import=data:text/javascript;base64,' + Buffer.from(source).toString('base64') });
async function cli(name, args = [], { checkout = root, cwd = checkout, env = {} } = {}) {
  try {
    const output = await execute(process.execPath, [join(checkout, 'scripts', name + '.mjs'), ...args],
      { cwd, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL' });
    return { status: 0, ...output };
  } catch (error) {
    // Surface spawn failures, timeouts and signals even for negative cases.
    if (!Number.isInteger(error.code) || error.signal || error.killed) throw error;
    return { status: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}
function write(file, value) {
  fs.mkdirSync(dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value));
}

// Independent checkouts may overlap. Keep every mutation and assertion within
// a checkout ordered, and keep the process-wide Git spy outside this suite.
describe('Verification CLIs', { concurrency: 4 }, () => {
  test('offline migration rejects unsafe, oversized and clock-ahead inputs before creating a store', migration);
  test('offline and fleet reads fail without waiting for a pipe writer', { skip: process.platform === 'win32' }, pipeReads);
  test('static checks work in escaped paths, identify broken inputs and stop after the first failing check', staticChecks);
  test('release-set publishes exact checksums without overwriting existing paths or leaving partial outputs', publishReleaseSet);
  test('server contract runner fails before spawning with an unpinned test image', unpinnedImage);
  test('release evidence pins the emitted bytes and requires an unambiguous source identity', releaseEvidence);
  test('browser smoke rejects malformed and linked inputs before launch', browserInputs);
  test('browser smoke cleans up the profile after a navigation error', browserCleanup);
  test('fleet checks reject schema bypasses and unexpected audit names', fleetSchema);
  test('position checks reject misleading errors and mixed-list validation gaps', positionValidation);
});

async function migration(t) {
  const dir = temporary(t), source = join(dir, 'source'), backup = join(dir, 'backup'), dest = join(dir, 'store');
  write(join(source, 'data.json'), { schema: 'inspr.joe.household.v1' });
  const prep = (...args) => cli('prepare-data', args);
  const invalid = await prep('backup', '--offline', source, backup, 'constructor');
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, '');
  assert.equal(invalid.stderr, 'Data preparation failed: backup_schema_required\n');
  assert.equal(fs.existsSync(backup), false);
  assert.equal((await prep('backup', '--offline', source, backup, 'v1')).status, 0);
  const verified = await prep('verify', '--offline', backup);
  assert.equal(verified.status, 0, verified.stderr);
  assert.deepEqual(JSON.parse(verified.stdout), { boardSchema: 'v1', verified: true });
  const { receivedAt, ...snapshot } = sample.data;
  const file = join(dir, 'PRIVATE_INPUT'), alias = file + '-alias';
  const migrate = (input, time = receivedAt) => prep('migrate-v2', '--offline', backup, dest, input, time);
  function rejected(result, code) {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr.trim(), 'Data preparation failed: ' + code);
    assert.equal(fs.existsSync(dest), false);
  }
  rejected(await migrate(file), 'ENOENT');
  rejected(await migrate(dir), 'snapshot_file_invalid');
  write(file, Buffer.from([0x22, 0xff, 0x22]));
  rejected(await migrate(file), 'input_json_invalid');
  // Grow a valid input by one whitespace byte during the read. The new
  // document would still pass both the JSON and the contract checks.
  write(file, snapshot);
  const grow = `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const file = process.argv.at(-2), ino = fs.statSync(file).ino;
    const read = fs.readSync;
    fs.readSync = (fd, ...args) => {
      const n = read(fd, ...args);
      if (n && fs.fstatSync(fd).ino === ino) {
        fs.readSync = read;
        fs.appendFileSync(file, ' ');
      }
      return n;
    };
    syncBuiltinESMExports();
  `;
  rejected(await cli('prepare-data', ['migrate-v2', '--offline', backup, dest, file, receivedAt], {
    env: preload(grow),
  }), 'snapshot_changed');
  write(file, JSON.stringify(snapshot).padEnd(CONTRACTS.limits.data + 1));
  rejected(await migrate(file), 'snapshot_size_limit');
  fs.truncateSync(file, CONTRACTS.limits.data);
  fs.symlinkSync(file, alias);
  rejected(await migrate(alias), 'ELOOP');
  rejected(await migrate(file, '2000-01-01T00:00:00.000Z'), 'migration_acceptance_failed');
  const ok = await migrate(file);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).seq, snapshot.seq);
  assert.equal(fs.existsSync(join(source, 'history.json')), false);
}

async function pipeReads(t) {
  const dir = temporary(t), destination = join(temporary(t), 'backup');
  execFileSync('mkfifo', [join(dir, 'fleet-config.json')]);
  for (const args of [['check-fleet', dir], ['backup', '--offline', dir, destination, 'v1']]) {
    const result = await cli('prepare-data', args);
    assert.equal(result.status, 1);
    assert.equal(result.stderr.trim(), 'Data preparation failed: backup_file_invalid');
  }
  assert.equal(fs.existsSync(destination), false);
}

async function staticChecks(t) {
  const checkout = copyInputs(t, ['package.json', 'release.json', 'release/preparation.json', 'Dockerfile', 'default.nix',
    'fleet-config.mjs', 'validate.mjs', 'server.mjs', 'time.mjs', 'market-calendar.json', 'contracts', 'public/joe',
    'docs/examples', 'docs/joe-fleet-config-secrets.md', 'docs/fleet-config-human.md', 'docs/fleet-config-scatter-map.md',
    ...['static', 'package', 'fleet-config', 'joe-ui', 'position-contract'].map(check => 'scripts/check-' + check + '.mjs')]);
  for (const entry of ['browser-p3', 'browser/signed-out-pages', 'run-results-gate', 'browser-p4', 'browser-p5',
    'preview-capture', 'preview-capture-ci', 'browser-p6']) write(join(checkout, 'scripts', entry + '.mjs'), 'export {};');
  const check = () => cli('check-static', [], { checkout, cwd: root });
  const ok = await check();
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /"sparseDesks": true/);
  assert.match(ok.stdout, /"longBackfill": true/);
  write(join(checkout, 'docs/examples/joe-data.sample.json'), 'PRIVATE_MALFORMED_SAMPLE');
  assert.equal((await check()).stderr.trim(), 'check-position-contract: joe-data.sample.json: invalid JSON');
  const actions = 'public/joe/fleet-config-actions.schema.json', schema = json(actions);
  delete schema.properties.entries.items;
  write(join(checkout, actions), schema);
  assert.match((await check()).stderr, /^check-fleet-config: Fleet action log must be bounded[^\n]*\n$/);
  write(join(checkout, 'server.mjs'), 'const UI_MODULES = null;');
  assert.match((await check()).stderr, /^check-package: server.mjs must declare UI_MODULES/);
  const asset = join(checkout, 'public/joe/vendor/calver/display.json');
  fs.renameSync(asset, asset + '.original');
  fs.mkdirSync(asset);
  fs.unlinkSync(join(checkout, 'contracts/history.schema.json'));
  const missing = await check();
  failed(missing, /missing or unreadable required file: contracts\/history.schema.json/);
  assert.match(missing.stderr, /nonempty regular file required: public\/joe\/vendor\/calver\/display.json/);
}

test('smoke refuses malformed readiness options and health bodies before access probes', async () => {
  const base = 'https://board.example.invalid/joe/';
  const headers = { [APP_ORIGIN_HEADER]: 'app' };
  for (const options of [{ allowUnreported: 'false' }, { maxSnapshotAgeSeconds: Infinity }, { maxSnapshotAgeSeconds: 0 }]) {
    await assert.rejects(smokeRelease(base, release, { ...options, fetcher: () => assert.fail('unexpected fetch') }), /smoke_readiness_invalid/);
  }
  for (const body of [null, 'PRIVATE_RESPONSE', Buffer.from([0xff])]) {
    await assert.rejects(smokeRelease(base, release, { fetcher: () => new Response(body, { headers }) }),
      { message: 'health_contract_invalid' });
  }
  let cancelled = 0;
  for (const status of [503, 200]) {
    const body = new ReadableStream({
      start(c) { c.enqueue(new Uint8Array(CONTRACTS.limits.healthz)); c.enqueue(new Uint8Array(1)); },
      cancel() { cancelled++; },
    });
    await assert.rejects(smokeRelease(base, release, { fetcher: () => new Response(body, { status, headers }) }),
      { message: status === 503 ? 'health_unavailable' : 'health_size_limit' });
  }
  assert.equal(cancelled, 2);
});

test('smoke checks the entire fragmented health response and still requires reported history', async () => {
  const health = { ...structuredClone(sample.healthz), version: release.version, versionScheme: release.version_scheme };
  health.feeds.history = { state: 'not reported', ageSeconds: null, reason: 'feed_not_received' };
  const bytes = Buffer.from(JSON.stringify(health).padEnd(CONTRACTS.limits.healthz));
  const body = new ReadableStream({
    start(c) {
      for (let i = 0; i < bytes.length; i += 17) c.enqueue(bytes.subarray(i, i + 17));
      c.close();
    },
  });
  const fetcher = url => {
    assert.equal(url.pathname, '/joe/healthz');
    return new Response(body, { headers: { [APP_ORIGIN_HEADER]: 'app' } });
  };
  await assert.rejects(smokeRelease('https://board.example.invalid/joe/', release, { fetcher, maxWaitSeconds: 0 }),
    { message: 'feeds_not_ready' });
});

test('OCI rejects bad wrappers, malformed descriptors and symlinked blob directories', t => {
  const dir = temporary(t), blobs = join(dir, 'blobs/sha256');
  fs.mkdirSync(blobs, { recursive: true });
  write(join(dir, 'oci-layout'), { imageLayoutVersion: '1.0.0' });
  const index = join(dir, 'index.json');
  const descriptor = { mediaType: 'application/vnd.oci.image.index.v1+json', size: 2, digest: 'sha256:' + sha256('{}') };
  write(index, { schemaVersion: 1, manifests: [descriptor] });
  assert.throws(() => readOCI(dir), /image index required/);
  write(index, { schemaVersion: 2, manifests: [null] });
  assert.throws(() => readOCI(dir), /image index required/);
  write(index, { schemaVersion: 2, manifests: [{ ...descriptor, digest: [descriptor.digest] }] });
  assert.throws(() => readOCI(dir), /invalid descriptor/);
  write(index, 'PRIVATE_INVALID_JSON');
  assert.throws(() => readOCI(dir), { message: 'OCI: image index: invalid JSON' });
  fs.renameSync(blobs, blobs + '.original');
  fs.symlinkSync(blobs + '.original', blobs);
  assert.throws(() => readOCI(dir), /real directory required/);
});

// A tiny independent repository exercises both CLIs without requiring a clean
// developer checkout. Two paths share an object, with binary bytes and newlines.
function committedFixture(dir) {
  const cwd = join(dir, 'fixture');
  fs.mkdirSync(cwd);
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  const repeated = Buffer.from([0, 10, 0xff, 13, 10]);
  const entries = [['contracts/a\nb', repeated], ['contracts/manifest.json', Buffer.from('{"revision":1}')],
    ['contracts/nested/other', repeated]].map(([path, bytes]) => {
    write(join(cwd, path), bytes);
    return { path, size: bytes.length, sha256: sha256(bytes) };
  });
  const contractSet = sha256(JSON.stringify(entries));
  write(join(cwd, 'release/contracts.json'), { manifest_revision: 1, contract_set_sha256: contractSet });
  write(join(cwd, 'release.json'), release);
  write(join(cwd, 'release/preparation.json'), json('release/preparation.json'));
  for (const name of ['release/closure.json', 'scripts/check-release.mjs']) fs.cpSync(join(root, name), join(cwd, name));
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture');
  const commit = git('rev-parse', 'HEAD');
  const env = { GITHUB_SHA: commit, GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'push', GITHUB_RUN_ID: '19',
    GITHUB_RUN_ATTEMPT: '1', GITHUB_WORKFLOW: 'ci', GITHUB_REPOSITORY: 'test/repo', GITHUB_SERVER_URL: 'https://github.com' };
  return { cwd, git, commit, env, contractSet };
}

test('batched Git verification preserves binary payloads and ignores replacement objects', t => {
  const { cwd, git, commit, contractSet } = committedFixture(temporary(t));
  assert.equal(readCommitMetadata(cwd, commit).contracts.contract_set_sha256, contractSet);
  const id = git('rev-parse', 'HEAD:contracts/nested/other');
  const replacement = git('rev-parse', 'HEAD:release.json');
  git('replace', id, replacement);
  assert.equal(readCommitMetadata(cwd, commit).contracts.contract_set_sha256, contractSet);
  assert.throws(() => readCommitMetadata(cwd, id), /not a commit/);
});

test('adoption batches source lookups and ignores replaced trees and invented ancestry', t => {
  const { cwd, git, commit, contractSet } = committedFixture(temporary(t));
  const file = join(cwd, 'adoption', release.version + '.json');
  const tree = git('rev-parse', 'HEAD^{tree}'), otherTree = git('rev-parse', 'HEAD:contracts');
  const makeCommit = (...args) => git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit-tree', otherTree, '-m', 'unrelated', ...args);
  const unrelated = makeCommit();
  git('replace', commit, makeCommit('-p', unrelated));
  const at = '2026-10-19T16:00:00Z';
  const { version, version_scheme, release_channel, release_sequence } = release;
  const record = {
    schema: 'joedesk.adoption.v1', version, version_scheme, release_channel, release_sequence,
    source: { commit, tree }, contract_set_sha256: contractSet, release_set_sha256: 'a'.repeat(64),
    image_digest: 'sha256:' + 'b'.repeat(64), validation_run_id: '19', decisions: ['d4509143-261d-4bd4-8de0-439fe0d80b2b'],
    deployment: { deployed_at: at, operator_ticket: 'OPS-1', rollback_reference: 'fixture' },
    live_checks: Object.fromEntries(['joed_live_check', 'ops_t76_live', 'smoke_release', 'spoof_check']
      .map(name => [name, { status: 'pass', checked_at: at }])),
    markus_ui_look: { status: 'confirmed', checked_at: at }, adopted_at: at,
  };
  const verify = () => checkAdoption({ root: cwd, active: release, reservation: release, contractSet });
  write(file, record);
  const spy = t.mock.method(childProcess, 'execFileSync');
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  assert.deepEqual(verify(), record);
  assert.equal(spy.mock.callCount(), 2);
  write(file, { ...record, source: { commit, tree: otherTree } });
  assert.throws(verify, { message: 'adoption_source_tree_mismatch' });
  write(file, { ...record, source: { commit: unrelated, tree: otherTree } });
  assert.throws(verify, { message: 'adoption_source_not_ancestor' });
});

test('adoption rejects invalid UTF-8, oversized files and symlinks before validation', t => {
  const cwd = temporary(t), file = join(cwd, 'adoption', release.version + '.json');
  const verify = () => checkAdoption({ root: cwd, active: release });
  write(file, Buffer.from([0x22, 0xff, 0x22]));
  assert.throws(verify, { message: 'adoption_record_invalid_json' });
  fs.truncateSync(file, 16 * 1024 * 1024 + 1);
  assert.throws(verify, { message: 'adoption_record_unreadable' });
  fs.renameSync(file, file + '.original');
  write(file + '.original', {});
  fs.symlinkSync(file + '.original', file);
  assert.throws(verify, { message: 'adoption_record_unreadable' });
});

async function publishReleaseSet(t) {
  const dir = temporary(t), { cwd, commit, env } = committedFixture(dir);
  const digest = 'sha256:' + 'a'.repeat(64), input = join(dir, 'input.json');
  const file = join(dir, 'release-set.json'), sum = file + '.sha256';
  write(input, { source_commit: commit, image: { digest, index_digest: digest, config_digest: digest, platform: 'linux/amd64' },
    sbom: { format: SBOM_FORMAT, digest }, provenance: { format: PROVENANCE_FORMAT, digest }, reproducible: { checked: true, identical: false } });
  const publish = () => cli('release-set', ['manifest', input, file], { cwd, env });
  write(sum, 'existing');
  assert.match((await publish()).stderr, /EEXIST/);
  assert.equal(fs.readFileSync(sum, 'utf8'), 'existing');
  assert.equal(fs.existsSync(file), false);
  fs.unlinkSync(sum);
  fs.symlinkSync(input, file);
  assert.match((await publish()).stderr, /EEXIST/);
  assert.equal(fs.readlinkSync(file), input);
  assert.equal(fs.existsSync(sum), false);
  fs.unlinkSync(file);
  const result = await publish();
  assert.equal(result.status, 0, result.stderr);
  const bytes = fs.readFileSync(file);
  assert.equal(fs.readFileSync(sum, 'utf8'), sha256(bytes) + '  release-set.json\n');
  assert.equal(fs.readdirSync(dir).some(name => name.startsWith('.release-set-')), false);
  const verify = () => cli('verify-release-set', [file, '--commit', commit], { cwd });
  assert.equal((await verify()).status, 0);
  fs.symlinkSync(file, file + '.link');
  assert.equal((await cli('verify-release-set', [file + '.link'], { cwd })).status, 1);
  const manifest = JSON.parse(bytes), url = manifest.validation_run.url;
  for (const invalid of [[url], url + '?', url.replace('/test/', '/other/../test/')]) {
    manifest.validation_run.url = invalid;
    assert.throws(() => validateReleaseSet(manifest), /validation_run.url/);
  }
  write(file, 'PRIVATE_MALFORMED_MANIFEST');
  assert.equal((await verify()).stderr.trim(), 'release-set: manifest: invalid JSON');
  fs.truncateSync(file, 16 * 1024 * 1024 + 1);
  assert.match((await verify()).stderr, /regular file up to 16 MiB/);
}

async function unpinnedImage(t) {
  const checkout = copyInputs(t, ['scripts/run-server-contract.mjs']);
  write(join(checkout, 'release/preparation.json'), { runtime: { test_image: 'node:latest' } });
  const result = await cli('run-server-contract', [], { checkout, env: { PATH: '' } });
  failed(result, /immutable runtime.test_image required/);
}

function copyInputs(t, names) {
  const checkout = temporary(t);
  for (const name of names) fs.cpSync(join(root, name), join(checkout, name), { recursive: true });
  return checkout;
}

function failed(result, message) {
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, '');
  if (typeof message === 'string') assert.equal(result.stderr, message + '\n');
  else assert.match(result.stderr, message);
}

async function releaseEvidence(t) {
  const checkout = copyInputs(t, [...json('release/closure.json').files.map(entry => entry.path),
    'release/closure.json', 'scripts/check-release.mjs', 'scripts/release-evidence.mjs']);
  const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'candidate');
  const run = 'a'.repeat(120);
  const evidence = (env, id = run) => cli('release-evidence', [id], { checkout, env });
  const result = await evidence();
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.validation_run, run);
  assert.equal(output.source_commit, git('rev-parse', 'HEAD'));
  assert.equal(output.source_tree, git('rev-parse', 'HEAD^{tree}'));
  assert.equal(output.preparation_sha256, sha256(fs.readFileSync(join(checkout, 'release/preparation.json'))));
  const fragment = `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const ino = fs.statSync('release/preparation.json').ino, read = fs.readSync;
    fs.readSync = (fd, bytes, offset, length, position) => {
      if (fs.fstatSync(fd).ino !== ino) return read(fd, bytes, offset, length, position);
      const count = read(fd, bytes, offset, Math.min(127, length), position);
      if (process.env.ALTER_BYTES && offset === 0) bytes[1] = 32;
      return count;
    };
    syncBuiltinESMExports();
  `;
  assert.deepEqual(await evidence(preload(fragment)), result);
  failed(await evidence({}, run + 'a'), 'release-evidence: validation_run_required');
  // Change only whitespace in the bytes returned to the evidence reader.
  failed(await evidence({ ...preload(fragment), ALTER_BYTES: '1' }), 'release-evidence: closure_payload_mismatch');
  failed(await evidence(preload(`
    import child from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    const exec = child.execFileSync;
    child.execFileSync = (cmd, args, opts) => {
      const result = exec(cmd, args, opts);
      return args.includes('status') ? result + '# branch.oid ' + '0'.repeat(40) + '\\n' : result;
    };
    syncBuiltinESMExports();
  `)), 'release-evidence: clean_committed_source_required');
  fs.truncateSync(join(checkout, 'release/closure.json'), 16 * 1024 * 1024 + 1);
  failed(await evidence(), 'release-evidence: invalid_release_file');
}

async function browserInputs(t) {
  const checkout = copyInputs(t, ['scripts/smoke-contracts-browser.mjs', 'scripts/browser/cdp.mjs',
    'scripts/browser/scratch.mjs', 'scripts/browser/shots.mjs', 'contracts', 'fixtures/valid.json']);
  const dir = temporary(t), file = join(checkout, 'fixtures/valid.json');
  const smoke = () => cli('smoke-contracts-browser', [], { checkout, env: { CI: 'true', TMPDIR: dir, BROWSER_PATH: join(dir, 'absent') } });
  write(file, 'PRIVATE_MALFORMED_FIXTURE');
  write(join(checkout, 'contracts/index.mjs'), Buffer.from([255]));
  const first = await smoke();
  failed(first, /Invalid UTF-8 in contract fixture \/contracts\/index.mjs/);
  assert.doesNotMatch(first.stderr, /PRIVATE|launching Chrome/);
  fs.copyFileSync(join(root, 'contracts/index.mjs'), join(checkout, 'contracts/index.mjs'));
  const invalid = await smoke();
  failed(invalid, /Invalid JSON in contract fixture \/fixtures\/valid.json/);
  assert.doesNotMatch(invalid.stderr, /PRIVATE/);
  fs.unlinkSync(file);
  fs.symlinkSync(join(root, 'fixtures/valid.json'), file);
  failed(await smoke(), /Nonempty regular file required: \/fixtures\/valid.json/);
  fs.renameSync(join(checkout, 'contracts'), join(checkout, 'original'));
  fs.symlinkSync('original', join(checkout, 'contracts'));
  failed(await smoke(), /Real directory required: contracts/);
  assert.deepEqual(fs.readdirSync(dir), []);
}

test('browser smoke detects matching omissions in the manifest and fixture and a lost last-good value on replay', async () => {
  const script = fs.readFileSync(join(root, 'scripts/smoke-contracts-browser.mjs'), 'utf8');
  const [, source] = script.match(/<script type="module">([\s\S]*?)<\/script>/);
  const run = async (samples, overrides) => {
    const document = { body: { textContent: 'pending' } };
    const request = async path => ({ ...await import(new URL('..' + path, import.meta.url)), ...overrides });
    await runInNewContext(`(async () => { ${source.replaceAll('import(', 'request(')} })()`, {
      document, window: {}, structuredClone, request, fetch: async () => ({ ok: true, json: () => samples }),
    });
    return document.body.textContent;
  };
  const partial = { ...sample }, contracts = { ...CONTRACTS.contracts };
  delete partial.history;
  delete contracts.history;
  assert.equal(await run(partial, { CONTRACTS: { contracts } }), 'FAILED: fixture does not cover every contract');
  const brokenReplay = (...args) => {
    const result = acceptSnapshot(...args);
    return result.reason === 'sequence_replayed' ? { ...result, value: null } : result;
  };
  assert.equal(await run(sample, { acceptSnapshot: brokenReplay }), 'FAILED: last-good/replay rule lost');
});

async function browserCleanup(t) {
  const dir = temporary(t), browser = join(dir, 'browser');
  write(browser, `#!/usr/bin/env node
const { Socket } = require('node:net');
const { writeSync, writeFileSync } = require('node:fs');
let partial = '';
new Socket({ fd: 3 }).setEncoding('utf8').on('data', chunk => {
  const frames = (partial + chunk).split('\\0');
  partial = frames.pop();
  for (const frame of frames) {
    const { id, method } = JSON.parse(frame);
    if (method === 'Browser.close') {
      writeFileSync(process.env.TMPDIR + '/closed', method);
      process.exit(0);
    }
    const result = method === 'Page.navigate' ? { errorText: 'navigation refused' } : { targetId: 'target', sessionId: 'session' };
    writeSync(4, JSON.stringify({ id, result }) + '\\0');
  }
});
`);
  fs.chmodSync(browser, 0o700);
  failed(await cli('smoke-contracts-browser', [], { env: { BROWSER_PATH: browser, TMPDIR: dir, CI: 'true' } }),
    /Browser navigation failed: navigation refused/);
  assert.equal(fs.readFileSync(join(dir, 'closed'), 'utf8'), 'Browser.close');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['browser', 'closed']);
}

async function fleetSchema(t) {
  const actions = 'public/joe/fleet-config-actions.schema.json';
  const checkout = copyInputs(t, ['scripts/check-static.mjs', 'scripts/check-fleet-config.mjs', 'package.json',
    'fleet-config.mjs', 'public/joe/fleet-config.schema.json', 'public/joe/fleet-config.example.json',
    'docs/joe-fleet-config-secrets.md', 'docs/fleet-config-human.md', 'docs/fleet-config-scatter-map.md']);
  for (const [change, message] of [
    [s => { s.properties.entries.prefixItems = [true]; }, /must be bounded and validate each action/],
    [s => { s.$defs.action.patternProperties = { '.*': true }; }, /require redacted changed keys/],
    [s => { s.$defs.action.properties.changedKeys.items.enum[0] = 'secretSlots_private'; }, /bounded, unique and redacted/],
    [s => { s.$defs.action.properties.actor = {}; }, /actor must be constrained/],
    [s => { s.$defs.action.properties.reason = { type: 'string' }; }, /reasons are invalid/],
  ]) {
    const schema = json(actions);
    change(schema);
    write(join(checkout, actions), schema);
    failed(await cli('check-fleet-config', [], { checkout }), message);
  }
}

async function positionValidation(t) {
  const checkout = copyInputs(t, ['scripts/check-static.mjs', 'scripts/check-position-contract.mjs',
    'validate.mjs', 'docs/examples/joe-data.sample.json']);
  fs.renameSync(join(checkout, 'validate.mjs'), join(checkout, 'original.mjs'));
  for (const [replacement, message] of [
    ['{ ok: true, errors: [] }', /empty top-level list cannot mask a bad desk quantity: expected rejection/],
    ['{ ok: false, errors: [...result.errors, ,] }', /validator errors must be nonempty strings/],
  ]) {
    write(join(checkout, 'validate.mjs'), `
      export { validIsoTimestamp } from './original.mjs';
      import { validateHouseholdSnapshot as check } from './original.mjs';
      export function validateHouseholdSnapshot(value) {
        const result = check(value);
        return value.positions?.length === 0 && value.desks[0].positions?.[1]?.quantity === "0" ? ${replacement} : result;
      }
    `);
    failed(await cli('check-position-contract', [], { checkout }), message);
  }
}
