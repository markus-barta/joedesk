import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { createImageEvidence, createReleaseSet, readOCI } from '../scripts/release-set.mjs';
import { main as updatePins } from '../scripts/set-deployment-pins.mjs';
import { JOBS, SBOM_FORMAT, PROVENANCE_FORMAT, readEvidenceJSON, sha256, validateReleaseSet, verifyReleaseSet } from '../scripts/verify-release-set.mjs';
import './ci-release-verification.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const git = (args, cwd = root, input) => execFileSync('git', ['--no-replace-objects', ...args], {
  cwd, input, maxBuffer: 16 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'],
});
const commit = git(['rev-parse', 'HEAD']).toString().trim();
// Fetch by object ID in one batch so paths with newlines and binary files
// stay intact, independent of the working tree and checkout filters.
function fixtureFiles() {
  const listing = git(['ls-tree', '-rz', commit, '--', 'contracts/', 'release.json', 'release/preparation.json',
    'release/contracts.json', 'release/closure.json', 'scripts/check-release.mjs']);
  const entries = new TextDecoder('utf-8', { fatal: true }).decode(listing).split('\0').filter(Boolean).map(line => {
    const tab = line.indexOf('\t');
    assert.match(line.slice(0, tab), /^100(?:644|755) blob [a-f0-9]{40}$/);
    return [line.slice(tab + 1), line.slice(0, tab).split(' ')[2]];
  });
  const batch = git(['cat-file', '--batch=%(objectsize)'], root, entries.map(([, id]) => id + '\n').join(''));
  let offset = 0;
  const files = new Map();
  for (const [name] of entries) {
    const end = batch.indexOf(10, offset);
    const size = Number(batch.toString('ascii', offset, end));
    assert.ok(end > offset && Number.isSafeInteger(size) && size >= 0);
    files.set(name, batch.subarray(end + 1, end + 1 + size));
    offset = end + 1 + size;
    assert.equal(batch[offset++], 10);
  }
  assert.equal(offset, batch.length);
  return files;
}
const fixtureBlobs = fixtureFiles();
const committedRelease = JSON.parse(fixtureBlobs.get('release.json'));
const committedPreparation = JSON.parse(fixtureBlobs.get('release/preparation.json'));
const context = { repository: 'markus-barta/joedesk', commit, ref: 'refs/pull/49/merge', event: 'pull_request',
  run_id: '123456', run_attempt: '2', workflow: 'ci', server_url: 'https://github.com', generated_at: '2026-10-18T12:00:00.000Z' };
const digest = n => 'sha256:' + n.repeat(64);
const evidence = { source_commit: commit,
  image: { digest: digest('a'), index_digest: digest('b'), config_digest: digest('c'), platform: 'linux/amd64' },
  sbom: { format: SBOM_FORMAT, digest: digest('d') }, provenance: { format: PROVENANCE_FORMAT, digest: digest('e') },
  reproducible: { checked: true, identical: false } };
const goodFixture = createReleaseSet(structuredClone(evidence), context, root);
const good = () => structuredClone(goodFixture);
function temporary(t) { const dir = scratch('joed-release-set-'); t.after(() => discard(dir, 'release-set test')); return dir; }
function put(m, path, value) {
  const names = path.split('.'), last = names.pop();
  let obj = m;
  for (const key of names) obj = obj[key];
  obj[last] = value;
}

test('published release-set hashes cover contracts/ and the exact release/contracts.json bytes', () => {
  const entries = [...fixtureBlobs.keys()].filter(name => name.startsWith('contracts/')).sort().map(path => {
    const bytes = fixtureBlobs.get(path);
    return { path, size: bytes.length, sha256: sha256(bytes) };
  });
  const declaration = fixtureBlobs.get('release/contracts.json'), published = goodFixture.contracts;
  // Complement the set, revision and participant pins in test/release.mjs with the published byte hash from T100.
  assert.equal(published.contracts_json_sha256, '2d1285a27a74db80df8d843aec98209a6376dd2ea0b742800ad95e073e14c973');
  assert.equal(published.contracts_json_sha256, sha256(declaration));
  assert.equal(published.manifest_revision, JSON.parse(fixtureBlobs.get('contracts/manifest.json')).revision);
  assert.equal(published.contract_set_sha256, sha256(JSON.stringify(entries)));
  assert.equal(published.contract_set_sha256, JSON.parse(declaration).contract_set_sha256);
});

test('release-set good fixture verifies the exact commit and stable key order; PR merge is the source', () => {
  const m = good();
  assert.equal(verifyReleaseSet(m, { root, commit }), m);
  assert.equal(JSON.stringify(m), JSON.stringify(good()));
  assert.deepEqual(Object.keys(m), ['schema', 'version', 'version_scheme', 'release_channel', 'release_sequence', 'source',
    'contracts', 'closure_sha256', 'image', 'sbom', 'provenance', 'reproducible', 'validation_run', 'generated_at']);
  assert.deepEqual(Object.keys(m.source), ['repository', 'commit', 'tree', 'ref', 'event']);
  assert.deepEqual(Object.keys(m.contracts), ['manifest_revision', 'contract_set_sha256', 'contracts_json_sha256']);
  assert.deepEqual(Object.keys(m.image), ['digest', 'index_digest', 'config_digest', 'platform', 'base_image']);
  assert.deepEqual(m.validation_run.jobs, JOBS);
  assert.equal(m.generated_at, context.generated_at);
  assert.equal(m.version, committedRelease.version, 'use the committed reservation, never the generation clock');
  assert.equal(m.release_sequence, committedRelease.release_sequence);
  const main = createReleaseSet(evidence, { ...context, ref: 'refs/heads/main', event: 'push' }, root);
  assert.equal(main.source.event, 'push');
  const manual = createReleaseSet(evidence, { ...context, ref: 'refs/heads/main', event: 'workflow_dispatch' }, root);
  assert.equal(verifyReleaseSet(manual, { root, commit }).source.event, 'workflow_dispatch');
});

for (const [field, value, reason] of [
  ['source.commit', 'f'.repeat(40), /commit does not exist/],
  ['source.tree', 'f'.repeat(40), /source.tree/],
  ['version', committedPreparation.previous_release.version, /version:/],
  ['version_scheme', 'inspr-calendar-v2', /version_scheme:/],
  ['release_channel', 'preview', /release_channel:/],
  ['release_sequence', committedRelease.release_sequence + 1, /release_sequence:/],
  ['contracts.manifest_revision', goodFixture.contracts.manifest_revision + 1, /manifest_revision/],
  ['contracts.contract_set_sha256', 'f'.repeat(64), /contract_set_sha256/],
  ['contracts.contracts_json_sha256', 'f'.repeat(64), /contracts_json_sha256/],
  ['closure_sha256', 'f'.repeat(64), /closure_sha256/],
  ['image.base_image', 'node:22-alpine@' + digest('f'), /image.base_image/],
]) test(`release-set rejects tampered ${field}`, () => {
  const m = good(); put(m, field, value);
  assert.throws(() => verifyReleaseSet(m, { root }), reason);
});

test('release-set --commit binds to the full SHA and cannot silently select another commit', () => {
  for (const expected of ['f'.repeat(40), commit.slice(0, 7), 'HEAD', '--help']) {
    assert.throws(() => verifyReleaseSet(good(), { root, commit: expected }), /--commit/);
  }
});

for (const field of ['', 'source', 'contracts', 'image', 'sbom', 'provenance', 'reproducible', 'validation_run']) {
  test(`release-set exact schema rejects unknown/missing keys in ${field || 'root'}`, () => {
    let m = good(), obj = field ? m[field] : m;
    obj.unknown = true; assert.throws(() => validateReleaseSet(m), /exact keys/);
    m = good(); obj = field ? m[field] : m;
    delete obj[Object.keys(obj)[0]]; assert.throws(() => validateReleaseSet(m), /exact keys/);
    if (field) { m = good(); m[field] = []; assert.throws(() => validateReleaseSet(m), /exact keys/); }
  });
}

for (const field of ['image.digest', 'image.index_digest', 'image.config_digest', 'sbom.digest', 'provenance.digest',
  'closure_sha256', 'contracts.contract_set_sha256', 'contracts.contracts_json_sha256']) {
  test(`release-set validates digest grammar for ${field}`, () => {
    for (const value of [null, 123, '', 'f'.repeat(63), 'sha256:' + 'F'.repeat(64), 'sha512:' + 'f'.repeat(64), '../blob']) {
      const m = good(); put(m, field, value);
      assert.throws(() => validateReleaseSet(m), /[Dd]igest|SHA256/);
    }
  });
}

for (const [field, value, reason] of [
  ['schema', 'joedesk.release-set.v2', /schema/], ['version', null, /version/],
  ['release_sequence', '24', /release_sequence/], ['release_sequence', 0, /release_sequence/],
  ['contracts.manifest_revision', 6.1, /manifest_revision/], ['source.repository', 'repo', /repository/],
  ['source.commit', 'HEAD', /full Git SHA/], ['source.tree', 'a'.repeat(39), /full Git SHA/],
  ['source.ref', 'main', /source.ref/], ['source.event', 'pull_request_target', /source.event/],
  ['image.platform', 'linux/arm64', /platform/], ['image.base_image', 'node:22-alpine', /immutable base/],
  ['sbom.format', 'spdx', /sbom.format/], ['provenance.format', 'unknown', /provenance.format/],
  ['reproducible.checked', 'true', /reproducible/], ['reproducible.identical', null, /reproducible/],
  ['validation_run.id', 123456, /validation_run.id/], ['validation_run.attempt', '0', /attempt/],
  ['validation_run.workflow', '', /workflow/], ['validation_run.jobs', ['package', 'docker'], /jobs/],
  ['validation_run.url', 'https://github.com/elsewhere/repo/actions/runs/123456', /url/],
  ['validation_run.url', 'https://github.com/markus-barta/joedesk/actions/runs/999', /url/],
  ['validation_run.url', 'http://github.com/markus-barta/joedesk/actions/runs/123456', /url/],
  ['validation_run.url', 'https://unrelated.invalid/markus-barta/joedesk/actions/runs/123456', /url/],
  ['generated_at', '2026-10-18T12:00:00+02:00', /UTC instant/],
  ['generated_at', '2026-02-30T12:00:00.000Z', /UTC instant/],
]) test(`release-set rejects malformed ${field}: ${JSON.stringify(value)}`, () => {
  const m = good(); put(m, field, value); assert.throws(() => validateReleaseSet(m), reason);
});

test('release-set represents an unchecked comparison without claiming identity', () => {
  const m = good(); m.reproducible = { checked: false, identical: null };
  assert.equal(validateReleaseSet(m), m);
  m.reproducible.identical = true; assert.throws(() => validateReleaseSet(m), /reproducible/);
});

test('required jobs must be a plain list of data values without hidden keys or serialization hooks', () => {
  const getter = [...JOBS];
  Object.defineProperty(getter, 0, { get: () => assert.fail('unexpected job getter') });
  for (const jobs of [getter, Object.assign([...JOBS], { extra: true }), { toJSON: () => JOBS },
    Object.defineProperty([...JOBS], 'extra', { value: true })]) {
    const m = good();
    m.validation_run.jobs = jobs;
    assert.throws(() => validateReleaseSet(m), /validation_run.jobs/);
  }
});

test('partial or ambiguous image evidence fails before Git, including a supplied base image', () => {
  const missing = structuredClone(evidence);
  delete missing.sbom;
  for (const invalid of [missing, { ...evidence, extra: true }, { ...evidence, image: null },
    { ...evidence, sbom: {} }, { ...evidence, provenance: null }, { ...evidence, reproducible: { checked: true } },
    { ...evidence, image: { ...evidence.image, base_image: goodFixture.image.base_image } }]) {
    assert.throws(() => createReleaseSet(invalid, context, 'missing-checkout'), /image evidence.*exact keys/);
  }
});

test('corrupt evidence and deployment pin files fail without staging or changing the input', t => {
  const dir = realpathSync(temporary(t)), file = join(dir, 'contracts #1.json');
  const update = () => updatePins(['--pusher', 'a'.repeat(40)], file);
  const original = fixtureBlobs.get('release/contracts.json');
  for (const bytes of [Buffer.alloc(0), original.subarray(0, original.lastIndexOf('}')),
    Buffer.from([0x22, 0xff, 0x22]), Buffer.from('{"PRIVATE":')]) {
    writeFileSync(file, bytes);
    assert.throws(() => readEvidenceJSON(file, 'image evidence'), { message: 'image evidence: invalid JSON' });
    assert.throws(update, { message: 'invalid_manifest' });
    assert.deepEqual(readFileSync(file), bytes);
    assert.deepEqual(readdirSync(dir), ['contracts #1.json']);
  }
  const damaged = JSON.parse(original);
  damaged.participants.executor.deployment_pin = 'a'.repeat(39);
  writeFileSync(file, JSON.stringify(damaged));
  assert.throws(update, /pin_manifest:.*participants\.executor/);
  assert.deepEqual(JSON.parse(readFileSync(file)), damaged);
  truncateSync(file, 16 * 1024 * 1024 + 1);
  assert.throws(() => readEvidenceJSON(file, 'manifest'), /regular file up to 16 MiB/);
  assert.throws(update, { message: 'invalid_manifest' });
  assert.deepEqual(readdirSync(dir), ['contracts #1.json']);
});

// Import independent root commits in one pack. No case inherits another
// case's edits, and verification always reads a specific immutable commit.
function committedFixtures(dir, mutations) {
  git(['init', '-q'], dir);
  const input = [], refs = [];
  for (const [index, mutate] of mutations.entries()) {
    const files = new Map(fixtureBlobs);
    mutate(files);
    const ref = `refs/heads/fixture-${index}`;
    refs.push(ref, ref + '^{tree}');
    input.push(Buffer.from(`commit ${ref}\ncommitter CI <ci@example.test> 1700000000 +0000\ndata 7\nfixture\n`));
    for (const [name, bytes] of files) {
      input.push(Buffer.from(`M 100644 inline ${JSON.stringify(name)}\ndata ${bytes.length}\n`), bytes, Buffer.from('\n'));
    }
    input.push(Buffer.from('\n'));
  }
  git(['-c', 'fastimport.unpackLimit=0', 'fast-import', '--quiet'], dir, Buffer.concat(input));
  const ids = git(['rev-parse', ...refs], dir).toString().trim().split('\n');
  assert.equal(ids.length, refs.length);
  return mutations.map((_, i) => {
    const manifest = good();
    manifest.source.commit = ids[i * 2];
    manifest.source.tree = ids[i * 2 + 1];
    return manifest;
  });
}

test('release-set reads the recorded commit even in a dirty unrelated checkout', t => {
  const dir = temporary(t), [manifest] = committedFixtures(dir, [() => {}]);
  writeFileSync(join(dir, 'release.json'), '{"version":"tampered checkout"}');
  assert.equal(verifyReleaseSet(manifest, { root: dir }), manifest);
  const { commit } = manifest.source;
  assert.deepEqual(createReleaseSet({ ...evidence, source_commit: commit }, { ...context, commit }, dir), manifest);
});

const inconsistent = [
  ['contracts/ payload', files => files.set('contracts/index.mjs', Buffer.from('tampered')), /contract_set_sha256/],
  ['extra contract', files => files.set('contracts/extra.json', Buffer.from('{}')), /contract_set_sha256/],
  ['missing contract', files => files.delete('contracts/index.mjs'), /contract_set_sha256/],
  ['contract revision', files => { const contracts = JSON.parse(files.get('release/contracts.json')); contracts.manifest_revision++;
    files.set('release/contracts.json', Buffer.from(JSON.stringify(contracts))); }, /manifest_revision/],
  ['release reservation', files => { const prep = JSON.parse(files.get('release/preparation.json')); prep.reservation.release_sequence++;
    files.set('release/preparation.json', Buffer.from(JSON.stringify(prep))); }, /reservation disagree/],
  ['closure bytes', files => files.set('release/closure.json', Buffer.concat([files.get('release/closure.json'), Buffer.from('\n')])), /committed closure/],
  ['closure pin', files => files.set('scripts/check-release.mjs', Buffer.from(`export const CLOSURE_SHA256 = '${'f'.repeat(64)}';\n`)), /committed closure/],
  ['duplicate closure pin', files => files.set('scripts/check-release.mjs', Buffer.concat([
    files.get('scripts/check-release.mjs'), Buffer.from(`\nexport const CLOSURE_SHA256 = '${'f'.repeat(64)}';\n`),
  ])), /committed closure/],
  ['truncated preparation', files => files.set('release/preparation.json', Buffer.from('{"reservation":')), /preparation\.json: invalid JSON/],
];
test('release-set verifies independent mutations of committed metadata', async t => {
  const dir = temporary(t);
  const manifests = committedFixtures(dir, [...inconsistent.map(([, mutate]) => mutate),
    files => files.set('release/contracts.json', Buffer.concat([files.get('release/contracts.json'), Buffer.from('\n')]))]);
  for (const [i, [name, , reason]] of inconsistent.entries()) {
    await t.test(`release-set rejects inconsistent committed ${name}`, () => {
      const manifest = manifests[i], { commit } = manifest.source;
      assert.throws(() => verifyReleaseSet(manifest, { root: dir }), reason);
      assert.throws(() => createReleaseSet({ ...evidence, source_commit: commit }, { ...context, commit }, dir), reason);
    });
  }
  await t.test('release-set contracts_json_sha256 covers exact bytes beyond the contract-set pin', () => {
    assert.throws(() => verifyReleaseSet(manifests.at(-1), { root: dir }), /contracts_json_sha256/);
  });
});

const INDEX = 'application/vnd.oci.image.index.v1+json', MANIFEST = 'application/vnd.oci.image.manifest.v1+json';
function ociFixture(dir, options = {}) {
  mkdirSync(join(dir, 'blobs/sha256'), { recursive: true });
  const write = (value, mediaType, extra = {}) => {
    const bytes = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)), hash = sha256(bytes);
    writeFileSync(join(dir, 'blobs/sha256', hash), bytes);
    return { mediaType, digest: `sha256:${hash}`, size: bytes.length, ...extra };
  };
  const config = write({ os: 'linux', architecture: 'amd64', created: options.created ?? '2026-10-16T15:12:18Z' }, 'application/vnd.oci.image.config.v1+json');
  const layer = write(options.layer ?? 'fixture layer', 'application/vnd.oci.image.layer.v1.tar+gzip');
  const image = write({ schemaVersion: 2, mediaType: MANIFEST, config, layers: [layer] }, MANIFEST,
    { platform: { os: 'linux', architecture: options.platform ?? 'amd64' } });
  const statement = format => write({ _type: options.emptySubject ? 'https://in-toto.io/Statement/v1' : 'https://in-toto.io/Statement/v0.1', predicateType: format,
    subject: options.emptySubject ? [] : [{ name: '_', digest: { sha256: options.subject ?? image.digest.slice(7) } }],
    predicate: { fixture: true, spdxVersion: 'SPDX-2.3', invocation: options.invocation ?? 'first' },
  }, 'application/vnd.in-toto+json', { annotations: { 'in-toto.io/predicate-type': options.annotation ?? format } });
  const layers = [statement(options.provenanceFormat ?? PROVENANCE_FORMAT), ...(options.noSBOM ? [] : [statement(SBOM_FORMAT)])];
  if (options.duplicate) layers.push(statement(SBOM_FORMAT));
  const target = options.target ?? image.digest;
  const att = write({ schemaVersion: 2, mediaType: MANIFEST, config: write({}, 'application/vnd.oci.empty.v1+json'), layers,
    ...(options.artifact ? { artifactType: 'application/vnd.docker.attestation.manifest.v1+json',
      subject: { ...image, digest: target, ...options.subjectOverride } } : {}),
  }, MANIFEST, { platform: { os: 'unknown', architecture: 'unknown' }, annotations: {
    'vnd.docker.reference.type': 'attestation-manifest', 'vnd.docker.reference.digest': target,
  } });
  const index = { schemaVersion: 2, mediaType: options.indexType ?? INDEX, manifests: [image, att] }, descriptor = write(index, INDEX);
  writeFileSync(join(dir, 'oci-layout'), '{"imageLayoutVersion":"1.0.0"}');
  writeFileSync(join(dir, 'index.json'), JSON.stringify(options.direct ? index : { schemaVersion: 2, mediaType: INDEX, manifests: [descriptor] }));
  return { image, config, index: descriptor, layers, layer };
}

test('OCI fixture extracts the platform image and exported index, not the wrapper or attestation manifest', t => {
  const dir = temporary(t), descriptors = ociFixture(dir), result = readOCI(dir);
  assert.equal(result.image.digest, descriptors.image.digest);
  assert.equal(result.image.index_digest, descriptors.index.digest);
  assert.equal(result.image.config_digest, descriptors.config.digest);
  assert.equal(result.sbom.digest, descriptors.layers[1].digest);
  assert.equal(result.provenance.digest, descriptors.layers[0].digest);
  assert.equal(createReleaseSet({ source_commit: commit, ...result, reproducible: { checked: true, identical: true } }, context, root).source.commit, commit);
});

test('OCI supports direct index and OCI artifact attestation storage', t => {
  for (const options of [{ direct: true }, { artifact: true }, { artifact: true, emptySubject: true, provenanceFormat: 'https://slsa.dev/provenance/v1' }]) {
    const dir = join(temporary(t), 'oci'), descriptors = ociFixture(dir, options), result = readOCI(dir);
    assert.equal(result.image.index_digest, descriptors.index.digest);
    assert.equal(result.provenance.format, options.provenanceFormat ?? PROVENANCE_FORMAT);
    const manifest = createReleaseSet({ source_commit: commit, ...result, reproducible: { checked: true, identical: true } }, context, root);
    assert.equal(verifyReleaseSet(manifest, { root }), manifest);
  }
});

for (const [options, reason] of [
  [{ indexType: MANIFEST }, /image index required/],
  [{ artifact: true, emptySubject: true, subjectOverride: { size: 0 } }, /invalid attestation subject descriptor/],
  [{ artifact: true, subjectOverride: { mediaType: INDEX } }, /invalid attestation subject descriptor/],
  [{ platform: 'arm64' }, /exactly one linux\/amd64/], [{ noSBOM: true }, /SBOM and one supported provenance/],
  [{ emptySubject: true }, /subject\/predicate/],
  [{ target: digest('f') }, /targets another image/], [{ subject: 'f'.repeat(64) }, /subject\/predicate/],
  [{ annotation: 'unknown' }, /predicate annotation/], [{ duplicate: true }, /duplicate attestation/],
]) test(`OCI rejects invalid attestation/image fixture ${JSON.stringify(options)}`, t => {
  const dir = temporary(t); ociFixture(dir, options); assert.throws(() => readOCI(dir), reason);
});

test('OCI hashes referenced blobs instead of trusting their digest filenames', t => {
  for (const field of ['image', 'config', 'index', 'sbom', 'provenance', 'layer']) {
    const dir = join(temporary(t), 'oci'), d = ociFixture(dir);
    const descriptor = field === 'sbom' ? d.layers[1] : field === 'provenance' ? d.layers[0] : d[field];
    writeFileSync(join(dir, 'blobs/sha256', descriptor.digest.slice(7)), '{}');
    assert.throws(() => readOCI(dir), /blob digest\/size mismatch/);
  }
});

test('OCI checks the last partial chunk of both builds and refuses symlinked layers', t => {
  const first = temporary(t), repeat = temporary(t), data = 'x'.repeat(1024 * 1024 + 1);
  ociFixture(first, { layer: data });
  const { layer } = ociFixture(repeat, { layer: data });
  const file = join(repeat, 'blobs/sha256', layer.digest.slice(7));
  assert.equal(createImageEvidence(first, repeat, commit).reproducible.identical, true);
  writeFileSync(file, data.slice(0, -1) + 'y');
  assert.throws(() => createImageEvidence(first, repeat, commit), /blob digest\/size mismatch/);
  writeFileSync(file, data);
  renameSync(file, file + '.original');
  symlinkSync(file + '.original', file);
  assert.throws(() => readOCI(repeat), /regular file required/);
});

test('reproducibility compares platform image bytes; attestation timestamps may differ and mismatches are recorded', t => {
  const dir = temporary(t), first = join(dir, 'first'), repeat = join(dir, 'repeat'), different = join(dir, 'different');
  ociFixture(first); ociFixture(repeat, { invocation: 'repeat' }); ociFixture(different, { created: '2026-10-18T12:00:00Z' });
  assert.throws(() => createImageEvidence(first, first + '/.', commit), /two distinct export directories/);
  assert.notEqual(readOCI(first).image.index_digest, readOCI(repeat).image.index_digest);
  assert.deepEqual(createImageEvidence(first, repeat, commit).reproducible, { checked: true, identical: true });
  const e = createImageEvidence(first, different, commit);
  assert.deepEqual(e.reproducible, { checked: true, identical: false });
  assert.equal(createReleaseSet(e, context, root).reproducible.identical, false);
  assert.throws(() => createReleaseSet({ ...e, source_commit: 'f'.repeat(40) }, context, root), /source commit mismatch/);
});

test('verifier CLI exits 0 for a good file and 1 with a clear reason for tampering, malformed JSON and usage', async t => {
  const dir = temporary(t), file = join(dir, 'release-set.json'), script = resolve(root, 'scripts/verify-release-set.mjs');
  const execute = promisify(execFile);
  const run = args => execute(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', timeout: 10000 });
  const bad = good(); bad.source.tree = 'f'.repeat(40);
  const other = join(dir, 'tampered.json'), broken = join(dir, 'truncated #.json');
  writeFileSync(file, JSON.stringify(good()));
  writeFileSync(other, JSON.stringify(bad));
  writeFileSync(broken, '{');
  const [ok, tampered, malformed] = await Promise.allSettled([run([file, '--commit', commit]), run([other]), run([broken])]);
  assert.equal(ok.status, 'fulfilled', ok.reason?.stderr);
  assert.match(ok.value.stdout, /verified/);
  assert.equal(tampered.reason?.code, 1); assert.match(tampered.reason.stderr, /source.tree/);
  assert.equal(malformed.reason?.code, 1); assert.equal(malformed.reason.stderr, 'release-set: manifest: invalid JSON\n');
  const usage = await Promise.allSettled([run([file, '--commit']), run([]), run([file, '--unknown'])]);
  for (const { reason } of usage) {
    assert.equal(reason?.code, 1);
    assert.match(reason.stderr, /usage: verify-release-set/);
    assert.equal(reason.stdout, '');
  }
});
