import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile, execFileSync } from 'node:child_process';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { checkRelease, checkAdoptedRelease } from '../scripts/check-release.mjs';
import { validateAdoption } from '../scripts/check-adoption.mjs';
import { createReleaseSet } from '../scripts/release-set.mjs';
import { sha256, SBOM_FORMAT, PROVENANCE_FORMAT } from '../scripts/verify-release-set.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const json = name => JSON.parse(fs.readFileSync(join(repoRoot, name)));
const active = json('release.json'), contracts = json('release/contracts.json');
const closure = json('release/closure.json');
const archiveFiles = [...closure.files.map(file => file.path), 'release/closure.json', 'scripts/check-release.mjs'];
const archiveDirs = new Set(archiveFiles.map(dirname));
const instant = '2026-10-19T16:00:00.000Z';
const digest = char => `sha256:${char.repeat(64)}`;
const git = (root, args, input) => execFileSync('git', args, { cwd: root, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const recordPath = root => join(root, 'adoption', `${active.version}.json`);
function good() {
  return {
    schema: 'joedesk.adoption.v1', version: active.version, version_scheme: active.version_scheme,
    release_channel: active.release_channel, release_sequence: active.release_sequence,
    source: { commit: 'a'.repeat(40), tree: 'b'.repeat(40) },
    release_set_sha256: 'c'.repeat(64), image_digest: digest('d'), contract_set_sha256: contracts.contract_set_sha256,
    validation_run_id: '123456', decisions: ['d4509143-261d-4bd4-8de0-439fe0d80b2b'],
    deployment: { deployed_at: instant, operator_ticket: 'OPS-354', rollback_reference: 'retained-v1-artifact-and-matching-backup' },
    live_checks: Object.fromEntries(['joed_live_check', 'ops_t76_live', 'smoke_release', 'spoof_check']
      .map(name => [name, { status: 'pass', checked_at: instant }])),
    markus_ui_look: { status: 'confirmed', checked_at: instant }, adopted_at: instant,
  };
}
function delegated() {
  const record = good();
  record.markus_ui_look = { status: 'delegated', checked_at: instant, performed_by: 'JOED',
    delegation: 'JOED-42 comment 2026-10-20: Markus delegated the post-switch look to JOED' };
  return record;
}
function put(record, field, value) {
  const names = field.split('.'), last = names.pop();
  let target = record;
  for (const name of names) target = target[name];
  target[last] = value;
}
function at(record, field) { return field.split('.').reduce((value, name) => value[name], record); }
function writeRecord(root, record) {
  fs.mkdirSync(join(root, 'adoption'), { recursive: true });
  fs.writeFileSync(recordPath(root), JSON.stringify(record));
}
function temporary(t, { adoptionTools = true } = {}) {
  const root = scratch('joed-adoption-', undefined, { removeOnDiscard: true });
  t.after(() => discard(root, 'adoption test'));
  for (const dir of archiveDirs) fs.mkdirSync(join(root, dir), { recursive: true });
  const files = adoptionTools ? [...archiveFiles, 'scripts/check-adoption.mjs', 'scripts/verify-release-set.mjs'] : archiveFiles;
  for (const name of files) fs.copyFileSync(join(repoRoot, name), join(root, name));
  return root;
}
function committed(t) {
  const root = temporary(t);
  git(root, ['init', '-q']);
  git(root, ['add', '.']);
  const tree = git(root, ['write-tree']);
  // Fixture Git objects only; no source-branch commits or hooks are involved.
  const makeCommit = (message, parent) => git(root, ['-c', 'user.name=Markus Barta', '-c', 'user.email=markus@barta.com',
    'commit-tree', tree, ...(parent ? ['-p', parent] : [])], `${message}\n`);
  const commit = makeCommit('JOED-51 synthetic publication');
  git(root, ['update-ref', 'HEAD', commit]);
  const record = good(); record.source = { commit, tree };
  writeRecord(root, record);
  return { root, record, makeCommit };
}
function releaseSet(root, record) {
  const manifest = createReleaseSet({ source_commit: record.source.commit,
    image: { digest: record.image_digest, index_digest: digest('e'), config_digest: digest('f'), platform: 'linux/amd64' },
    sbom: { format: SBOM_FORMAT, digest: digest('a') }, provenance: { format: PROVENANCE_FORMAT, digest: digest('b') },
    reproducible: { checked: true, identical: true } },
  { repository: 'markus-barta/joedesk', commit: record.source.commit, ref: 'refs/heads/main', event: 'push',
    run_id: record.validation_run_id, run_attempt: '1', workflow: 'ci', server_url: 'https://github.com', generated_at: instant }, root);
  return manifest;
}
function writeSet(root, record, manifest) {
  const bytes = JSON.stringify(manifest, null, 2) + '\n';
  fs.writeFileSync(join(root, 'release-set.json'), bytes);
  record.release_set_sha256 = sha256(bytes);
  writeRecord(root, record);
}
function cli(root, args = []) {
  return new Promise(resolve => {
    execFile(process.execPath, [join(root, 'scripts/check-release.mjs'), ...args], { cwd: root, timeout: 30000, killSignal: 'SIGKILL' }, (error, stdout, stderr) => {
      resolve({ status: error ? error.code : 0, stdout, stderr });
    });
  });
}
const rejects = (root, reason, options = {}) => assert.rejects(checkAdoptedRelease({ root, ...options }), { message: `adoption_${reason}` });

describe('Independent archive checks', { concurrency: 3 }, () => {
  test('adoption: non-flag CLI bytes stay unchanged with absent, valid or malformed records and no adoption tools', async t => {
    const root = temporary(t, { adoptionTools: false });
    const expected = JSON.stringify({ ok: true, candidate: active.version, contractSet: contracts.contract_set_sha256,
      presentation: 'integrated', authoritative: false }) + '\n';
    for (const record of [undefined, good(), '{']) {
      if (record !== undefined) { writeRecord(root, record); if (record === '{') fs.writeFileSync(recordPath(root), record); }
      const result = await cli(root);
      assert.equal(result.status, 0, result.stderr); assert.equal(result.stdout, expected); assert.equal(result.stderr, '');
    }
  });

  // The Git and usage fixtures have private archives. Overlap their CLI
  // waits with independent checks, keeping each archive's mutations serial.
  test('adoption: release-set binds exact bytes, image, run, commit and committed metadata via the shared verifier', checkSetBinding);
  test('adoption: Git accepts the source itself and descendants; rejects missing commits, non-commits, wrong trees and unrelated HEAD', checkSourceHistory);
  test('adoption: release-set missing/invalid JSON and adoption CLI usage fail closed', checkSetUsage);

  test('adoption: missing active-version record fails after existing checks', async t => {
    const root = temporary(t);
    await rejects(root, 'record_missing');
    const other = good(); other.version = '261019102826.0.0';
    fs.mkdirSync(join(root, 'adoption'));
    fs.writeFileSync(join(root, 'adoption', `${other.version}.json`), JSON.stringify(other));
    await rejects(root, 'record_missing');
    const result = await cli(root, ['--require-adoption']);
    assert.equal(result.status, 1); assert.equal(result.stderr, 'release-check: adoption_record_missing\n');
    assert.equal(result.stdout, '');
    fs.appendFileSync(join(root, 'server.mjs'), '\n');
    await assert.rejects(checkAdoptedRelease({ root }), { message: 'closure_payload_mismatch' });
  });

  for (const fixture of [good, delegated]) test(`adoption: valid ${fixture().markus_ui_look.status} synthetic archive record passes without Git and returns only fixed release metadata`, async t => {
    const root = temporary(t), record = fixture(); writeRecord(root, record);
    assert.equal(validateAdoption(record), record);
    assert.deepEqual(await checkAdoptedRelease({ root }), { ...checkRelease({ root }), authoritative: true, adopted: active.version });
    const result = await cli(root, ['--require-adoption']);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), await checkAdoptedRelease({ root }));
    assert.equal(result.stderr, '');
  });
});

for (const field of ['status', 'checked_at', 'performed_by', 'delegation']) {
  test(`adoption schema: delegated look requires ${field}`, () => {
    const record = delegated(); delete record.markus_ui_look[field];
    assert.throws(() => validateAdoption(record), { message: 'adoption_markus_ui_look_keys' });
  });
}

test('adoption schema: both UI look shapes reject extra keys and mixed evidence', () => {
  for (const fixture of [good, delegated]) {
    const record = fixture(); record.markus_ui_look.extra = true;
    assert.throws(() => validateAdoption(record), { message: 'adoption_markus_ui_look_keys' });
  }
  for (const field of ['performed_by', 'delegation']) {
    const record = good(); record.markus_ui_look[field] = delegated().markus_ui_look[field];
    assert.throws(() => validateAdoption(record), { message: 'adoption_markus_ui_look_keys' });
  }
});

for (const [field, values] of [
  ['performed_by', [null, 1, '', 'J', 'joed', 'J_oed', ' JOED', 'JOED ', 'JOED\n', '-JOED', 'J'.repeat(33)]],
  ['delegation', [null, 1, '', ' ', '\n', 'JOED-42\ncomment', 'x'.repeat(501)]],
]) test(`adoption schema: delegated look validates ${field}`, () => {
  for (const value of values) {
    const record = delegated(); record.markus_ui_look[field] = value;
    assert.throws(() => validateAdoption(record), { message: `adoption_markus_ui_look_${field}_invalid` });
  }
});

test('adoption schema: delegated look accepts performer and delegation length boundaries', () => {
  for (const performed_by of ['JO', 'JOED-42', 'J'.repeat(32)]) {
    for (const delegation of ['x', 'x'.repeat(500)]) {
      const record = delegated(); Object.assign(record.markus_ui_look, { performed_by, delegation });
      assert.equal(validateAdoption(record), record);
    }
  }
});

test('adoption schema: delegated look requires the same real UTC instant as confirmed', () => {
  for (const checked_at of [null, 123, '2026-10-19', '2026-10-19T16:00:00+00:00', '2026-02-30T16:00:00.000Z',
    '2026-10-19T24:00:00.000Z', '2026-10-19T16:00:00.00Z']) {
    const record = delegated(); record.markus_ui_look.checked_at = checked_at;
    assert.throws(() => validateAdoption(record), { message: 'adoption_markus_ui_look_checked_at_invalid' });
  }
  const record = delegated(); record.markus_ui_look.checked_at = '2026-10-19T16:00:00Z';
  assert.equal(validateAdoption(record), record);
});

test('adoption: each active/reservation coordinate and contract mismatch has a distinct error', async t => {
  const root = temporary(t);
  for (const [field, value] of [['version', '261019102826.0.0'], ['version_scheme', 'inspr-calendar-v2'],
    ['release_channel', 'preview'], ['release_sequence', active.release_sequence + 1], ['contract_set_sha256', 'f'.repeat(64)]]) {
    const record = good(); put(record, field, value); writeRecord(root, record);
    await rejects(root, `${field}_mismatch`);
  }
});

test('adoption: malformed JSON fails with a value-free error', async t => {
  const root = temporary(t); writeRecord(root, good());
  fs.writeFileSync(recordPath(root), '{"untrusted":');
  await rejects(root, 'record_invalid_json');
});

test('adoption rejects shadowed evidence fields without counting punctuation in strings', async t => {
  const root = temporary(t), record = delegated();
  record.markus_ui_look.delegation = 'Review: "approved": \\';
  writeRecord(root, record);
  assert.equal((await checkAdoptedRelease({ root })).adopted, active.version);
  const bytes = JSON.stringify(record);
  for (const body of [
    '{"source":{},' + bytes.slice(1),
    bytes.replace('"status":"pass"', '"st\\u0061tus":"fail","status":"pass"'),
  ]) {
    fs.writeFileSync(recordPath(root), body);
    await rejects(root, 'record_invalid_json');
  }
  writeRecord(root, record);
  fs.writeFileSync(join(root, 'set.json'), '{"jobs":[{"id":"private","id":"5"}]}');
  await rejects(root, 'release_set_invalid_json', { releaseSet: 'set.json' });
});

test('adoption: a linked active record or release set fails before following its target', async t => {
  const root = temporary(t), file = recordPath(root);
  writeRecord(root, good());
  fs.renameSync(file, file + '.original');
  fs.symlinkSync(file + '.original', file);
  await rejects(root, 'record_unreadable');
  fs.renameSync(file + '.original', file);
  fs.symlinkSync(file, join(root, 'linked.json'));
  await rejects(root, 'release_set_unreadable', { releaseSet: 'linked.json' });
  fs.symlinkSync(dirname(file), join(root, 'alias'));
  await rejects(root, 'release_set_unreadable', { releaseSet: 'alias/' + active.version + '.json' });
  fs.renameSync(dirname(file), join(root, 'real-records'));
  fs.symlinkSync('real-records', dirname(file));
  await rejects(root, 'record_unreadable');
});

test('adoption evidence requires own data fields and dense decision IDs independent of iteration', () => {
  for (const change of [
    ids => { Object.setPrototypeOf(ids, [ids.pop()]); ids.length = 1; },
    ids => { ids[Symbol.iterator] = function* () {}; ids[0] = 'invalid'; },
    ids => { Object.defineProperty(ids, '0', { enumerable: false }); },
    ids => { ids.extra = 'unrecorded'; },
  ]) {
    const record = good();
    change(record.decisions);
    assert.throws(() => validateAdoption(record), { message: 'adoption_decisions_invalid' });
  }
  const record = good();
  Object.defineProperty(record.markus_ui_look, 'status', { get() { throw new Error('private'); } });
  assert.throws(() => validateAdoption(record), { message: 'adoption_markus_ui_look_keys' });
});

for (const field of ['', 'source', 'deployment', 'live_checks', ...Object.keys(good().live_checks).map(name => `live_checks.${name}`), 'markus_ui_look']) {
  test(`adoption schema: exact keys and object types in ${field || 'record'}`, () => {
    const name = field.replaceAll('.', '_') || 'record';
    const error = { message: `adoption_${name}_keys` };
    for (const mutation of ['unknown', 'missing', 'null', 'array', 'string']) {
      const record = good(), target = field ? at(record, field) : record;
      if (mutation === 'unknown') target.unrecognized = true;
      else if (mutation === 'missing') delete target[Object.keys(target)[0]];
      else {
        const value = mutation === 'null' ? null : mutation === 'array' ? [] : 'object';
        if (!field) { assert.throws(() => validateAdoption(value), error); continue; }
        put(record, field, value);
      }
      assert.throws(() => validateAdoption(record), error);
    }
  });
}

for (const [field, values] of [
  ['schema', [null, 1, 'joedesk.adoption.v2']],
  ...['version', 'version_scheme', 'release_channel'].map(field => [field, [null, 25, '', ' ', '\n']]),
  ['release_sequence', [null, '25', 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]],
  ...['source.commit', 'source.tree'].map(field => [field, [null, 123, 'HEAD', 'f'.repeat(39), 'F'.repeat(40)]]),
  ...['release_set_sha256', 'contract_set_sha256'].map(field => [field, [null, 123, '', 'f'.repeat(63), 'F'.repeat(64)]]),
  ['image_digest', [null, 123, '', 'f'.repeat(64), digest('F'), 'sha512:' + 'f'.repeat(64)]],
  ['validation_run_id', [null, 123456, '', '0', '01', '1.5']],
  ['decisions', [null, 'question', [], [null], ['not-a-uuid'], [123], [...good().decisions, ...good().decisions]]],
  ['deployment.operator_ticket', [null, 354, '', 'ops-354', 'OPS-0', 'OPS-0354', 'OPS-354 extra']],
  ['deployment.rollback_reference', [null, 1, '', ' ', '\n', 'x'.repeat(501)]],
  ...Object.keys(good().live_checks).map(name => [`live_checks.${name}.status`, [null, true, 'fail', 'pending']]),
  ['markus_ui_look.status', [null, true, 'pass', 'pending', 'skipped']],
]) test(`adoption schema: exact type and grammar for ${field}`, () => {
  for (const value of values) {
    const record = good(); put(record, field, value);
    assert.throws(() => validateAdoption(record), { message: `adoption_${field.replaceAll('.', '_')}_invalid` });
  }
});

for (const field of ['deployment.deployed_at', ...Object.keys(good().live_checks).map(name => `live_checks.${name}.checked_at`),
  'markus_ui_look.checked_at', 'adopted_at']) test(`adoption schema: real UTC instants required at ${field}`, () => {
  for (const value of [null, 123, '2026-10-19', '2026-10-19T16:00:00+00:00', '2026-02-30T16:00:00.000Z',
    '2026-10-19T24:00:00.000Z', '2026-10-19T16:00:00.00Z']) {
    const record = good(); put(record, field, value);
    assert.throws(() => validateAdoption(record), { message: `adoption_${field.replaceAll('.', '_')}_invalid` });
  }
  const record = good(); put(record, field, '2026-10-19T16:00:00Z');
  assert.equal(validateAdoption(record), record);
});

test('adoption: CLI fails for unknown keys, failed live checks and unconfirmed UI', async t => {
  const root = temporary(t);
  const unknown = good(); unknown.extra = true; writeRecord(root, unknown); await rejects(root, 'record_keys');
  for (const name of Object.keys(good().live_checks)) {
    const record = good(); record.live_checks[name].status = 'fail'; writeRecord(root, record);
    await rejects(root, `live_checks_${name}_status_invalid`);
  }
  const record = good(); record.markus_ui_look.status = 'pending'; writeRecord(root, record);
  await rejects(root, 'markus_ui_look_status_invalid');
});

async function checkSourceHistory(t) {
  const { root, record, makeCommit } = committed(t);
  assert.equal((await checkAdoptedRelease({ root })).adopted, active.version);
  git(root, ['update-ref', 'HEAD', makeCommit('JOED-51 synthetic adoption PR', record.source.commit)]);
  assert.equal((await checkAdoptedRelease({ root })).adopted, active.version);
  for (const [field, value, reason] of [
    ['source.commit', 'f'.repeat(40), 'source_commit_missing'],
    ['source.commit', record.source.tree, 'source_commit_invalid'],
    ['source.tree', 'f'.repeat(40), 'source_tree_mismatch'],
    ['source.commit', makeCommit('JOED-51 unrelated history'), 'source_not_ancestor'],
  ]) {
    const invalid = structuredClone(record); put(invalid, field, value); writeRecord(root, invalid);
    await rejects(root, reason);
  }
}

async function checkSetBinding(t) {
  const { root, record, makeCommit } = committed(t);
  const manifest = releaseSet(root, record);
  writeSet(root, record, manifest);
  const options = { releaseSet: 'release-set.json' };
  assert.equal((await checkAdoptedRelease({ root, ...options })).adopted, active.version);
  const result = await cli(root, ['--require-adoption', '--release-set', join(root, 'release-set.json')]);
  assert.equal(result.status, 0, result.stderr); assert.equal(JSON.parse(result.stdout).adopted, active.version);
  for (const [field, value, reason] of [
    ['release_set_sha256', 'f'.repeat(64), 'release_set_sha256_mismatch'],
    ['image_digest', digest('e'), 'image_digest_mismatch'],
    ['validation_run_id', '999999', 'validation_run_id_mismatch'],
  ]) {
    const invalid = structuredClone(record); put(invalid, field, value); writeRecord(root, invalid);
    await rejects(root, reason, options);
  }
  writeRecord(root, record);
  fs.appendFileSync(join(root, 'release-set.json'), '\n');
  await rejects(root, 'release_set_sha256_mismatch', options);
  for (const [field, value] of [['extra', true], ['source.tree', 'f'.repeat(40)], ['closure_sha256', 'f'.repeat(64)],
    ['version', '261019102826.0.0'], ['contracts.contract_set_sha256', 'f'.repeat(64)], ['image.base_image', 'node:22']]) {
    const invalid = structuredClone(manifest); put(invalid, field, value); writeSet(root, record, invalid);
    await rejects(root, 'release_set_invalid', options);
  }
  writeSet(root, record, manifest);
  const ancestor = record.source.commit;
  record.source.commit = makeCommit('JOED-51 different source at same tree', ancestor);
  git(root, ['update-ref', 'HEAD', record.source.commit]);
  writeRecord(root, record);
  await rejects(root, 'source_commit_mismatch', options);
}

async function checkSetUsage(t) {
  const root = temporary(t); writeRecord(root, good());
  await rejects(root, 'release_set_missing', { releaseSet: 'absent.json' });
  fs.writeFileSync(join(root, 'release-set.json'), '{');
  await rejects(root, 'release_set_invalid_json', { releaseSet: 'release-set.json' });
  // The four usage errors do not modify the archive. Join all children
  // before making assertions so teardown never races another CLI.
  const invalid = [['--require-adoption', '--release-set'], ['--require-adoption', '--unknown'],
    ['--require-adoption', '--require-adoption'], ['--require-adoption', '--release-set', '--unknown']];
  for (const result of await Promise.all(invalid.map(args => cli(root, args)))) {
    assert.equal(result.status, 1); assert.equal(result.stderr, 'release-check: adoption_usage\n');
    assert.equal(result.stdout, '');
  }
}

test('adoption: record directory is outside both the pinned closure and Docker COPY sources', t => {
  const root = temporary(t); writeRecord(root, good());
  assert.equal(checkRelease({ root }).ok, true, 'adding a record must not require resealing the closure');
  assert.equal(closure.files.some(file => file.path.startsWith('adoption/')), false);
  assert.equal(closure.files.some(file => file.path === 'scripts/check-release.mjs'), false);
  const copies = fs.readFileSync(join(repoRoot, 'Dockerfile'), 'utf8').split('\n').filter(line => line.startsWith('COPY '));
  assert.equal(copies.some(line => line.includes('adoption') || /^COPY\s+\.\s/.test(line)), false);
  assert.equal(copies.includes('COPY scripts/check-release.mjs ./scripts/check-release.mjs'), true);
});
