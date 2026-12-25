#!/usr/bin/env node
// Verify source evidence using Git objects, never the potentially dirty checkout.
import { execFileSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const sha256 = bytes => hash('sha256', bytes);
export const JOBS = Object.freeze(['package', 'browser', 'docker']);
export const SBOM_FORMAT = 'https://spdx.dev/Document';
export const PROVENANCE_FORMAT = 'https://slsa.dev/provenance/v0.2';
export const PROVENANCE_FORMATS = Object.freeze([PROVENANCE_FORMAT, 'https://slsa.dev/provenance/v1']);
const hex = /^[a-f0-9]{64}$/;
const oid = /^[a-f0-9]{40}$/;
export function requireThat(ok, reason) { if (!ok) throw new Error(reason); }
export function keys(value, expected, name) {
  requireThat(value && typeof value === 'object' && !Array.isArray(value) &&
    Reflect.ownKeys(value).length === expected.length && expected.every(key => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      return field?.enumerable && Object.hasOwn(field, 'value');
    }), `${name}: exact keys required`);
}
function text(value) { return typeof value === 'string' && value.trim().length > 0 && !/[\x00-\x1f\x7f]/.test(value); }
export function validateReleaseSet(m) {
  keys(m, ['schema', 'version', 'version_scheme', 'release_channel', 'release_sequence', 'source', 'contracts',
    'closure_sha256', 'image', 'sbom', 'provenance', 'reproducible', 'validation_run', 'generated_at'], 'release-set');
  requireThat(m.schema === 'joedesk.release-set.v1', 'schema: unsupported release-set');
  for (const k of ['version', 'version_scheme', 'release_channel']) requireThat(text(m[k]), `${k}: nonempty string required`);
  requireThat(Number.isSafeInteger(m.release_sequence) && m.release_sequence > 0, 'release_sequence: positive integer required');
  keys(m.source, ['repository', 'commit', 'tree', 'ref', 'event'], 'source');
  requireThat(typeof m.source.repository === 'string' && /^[\w.-]+\/[\w.-]+$/.test(m.source.repository), 'source.repository: owner/repo required');
  for (const k of ['commit', 'tree']) requireThat(typeof m.source[k] === 'string' && oid.test(m.source[k]), `source.${k}: full Git SHA required`);
  requireThat(text(m.source.ref) && m.source.ref.startsWith('refs/'), 'source.ref: full ref required');
  requireThat(['push', 'pull_request', 'workflow_dispatch'].includes(m.source.event), 'source.event: push, pull_request or workflow_dispatch required');
  keys(m.contracts, ['manifest_revision', 'contract_set_sha256', 'contracts_json_sha256'], 'contracts');
  requireThat(Number.isSafeInteger(m.contracts.manifest_revision) && m.contracts.manifest_revision > 0, 'contracts.manifest_revision: positive integer required');
  for (const [name, value] of Object.entries({ closure_sha256: m.closure_sha256,
    'contracts.contract_set_sha256': m.contracts.contract_set_sha256, 'contracts.contracts_json_sha256': m.contracts.contracts_json_sha256 })) {
    requireThat(typeof value === 'string' && hex.test(value), `${name}: lowercase SHA256 required`);
  }
  keys(m.image, ['digest', 'index_digest', 'config_digest', 'platform', 'base_image'], 'image');
  keys(m.sbom, ['format', 'digest'], 'sbom');
  keys(m.provenance, ['format', 'digest'], 'provenance');
  for (const [name, value] of Object.entries({ 'image.digest': m.image.digest, 'image.index_digest': m.image.index_digest,
    'image.config_digest': m.image.config_digest, 'sbom.digest': m.sbom.digest, 'provenance.digest': m.provenance.digest })) {
    requireThat(typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value), `${name}: sha256 digest required`);
  }
  requireThat(m.image.platform === 'linux/amd64', 'image.platform: expected linux/amd64');
  requireThat(typeof m.image.base_image === 'string' && /^[^\s@]+@sha256:[a-f0-9]{64}$/.test(m.image.base_image), 'image.base_image: immutable base required');
  requireThat(m.sbom.format === SBOM_FORMAT, 'sbom.format: expected SPDX in-toto predicate');
  requireThat(PROVENANCE_FORMATS.includes(m.provenance.format), 'provenance.format: expected SLSA v0.2 or v1 in-toto predicate');
  keys(m.reproducible, ['checked', 'identical'], 'reproducible');
  requireThat(typeof m.reproducible.checked === 'boolean' && (m.reproducible.checked ?
    typeof m.reproducible.identical === 'boolean' : m.reproducible.identical === null), 'reproducible: unchecked requires null, checked requires boolean');
  keys(m.validation_run, ['id', 'attempt', 'workflow', 'url', 'jobs'], 'validation_run');
  for (const k of ['id', 'attempt']) requireThat(typeof m.validation_run[k] === 'string' && /^[1-9]\d*$/.test(m.validation_run[k]), `validation_run.${k}: positive decimal string required`);
  requireThat(text(m.validation_run.workflow), 'validation_run.workflow: name required');
  const path = `/${m.source.repository}/actions/runs/${m.validation_run.id}`;
  requireThat(m.validation_run.url === `https://github.com${path}` && new URL(m.validation_run.url).pathname === path,
    'validation_run.url: must identify this repository and run');
  const { jobs } = m.validation_run;
  requireThat(Array.isArray(jobs) && jobs.length === JOBS.length && Reflect.ownKeys(jobs).length === JOBS.length + 1 &&
    JOBS.every((job, i) => {
      const field = Object.getOwnPropertyDescriptor(jobs, i);
      return field?.enumerable && field.value === job;
    }),
    'validation_run.jobs: package, browser, docker required');
  requireThat(typeof m.generated_at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(m.generated_at) &&
    Number.isFinite(Date.parse(m.generated_at)) && new Date(m.generated_at).toISOString() === m.generated_at, 'generated_at: UTC instant required');
  return m;
}

const MAX_BYTES = 16 * 1024 * 1024;
export function parseJSON(bytes, name) {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)); }
  catch { throw new Error(`${name}: invalid JSON`); }
}
export function readEvidenceJSON(file, name) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd, { bigint: true });
    requireThat(stat.isFile() && stat.size <= MAX_BYTES, `${name}: expected regular file up to 16 MiB`);
    const bytes = Buffer.allocUnsafe(Number(stat.size) + 1);
    let size = 0;
    for (let n; (n = readSync(fd, bytes, size, bytes.length - size)) > 0;) size += n;
    const end = fstatSync(fd, { bigint: true });
    requireThat(size === Number(stat.size) && end.size === stat.size, `${name}: file size changed while reading`);
    requireThat(end.ctimeNs === stat.ctimeNs, `${name}: file changed while reading`);
    return parseJSON(bytes.subarray(0, size), name);
  } finally { closeSync(fd); }
}

function git(root, args, input) {
  return execFileSync('git', ['--no-replace-objects', ...args], { cwd: root, input, maxBuffer: MAX_BYTES, stdio: ['pipe', 'pipe', 'pipe'] });
}

// Request by object ID, never by a newline-delimited path. Frame by byte
// length so binary blobs, repeated objects and embedded newlines stay exact.
function committedBlobs(root, commit) {
  const metadata = ['release.json', 'release/preparation.json', 'release/contracts.json', 'release/closure.json', 'scripts/check-release.mjs'];
  // ls-tree accepts a commit directly, but also accepts tags and bare trees.
  // Check its exact object type and tree ID in the first blob batch below.
  let listing;
  try { listing = git(root, ['ls-tree', '-rlz', '--full-tree', commit, '--', 'contracts/', ...metadata]); }
  catch (error) {
    if (error.status !== 128) throw error;
    const type = git(root, ['cat-file', '--batch-check=%(objecttype)'], commit + '\n').toString().trim();
    requireThat(type !== `${commit} missing`, 'source.commit: commit does not exist locally');
    requireThat(type === 'commit', 'source.commit: not a commit');
    throw new Error('source.tree: cannot read commit tree');
  }
  const files = new Map(), entries = [], objects = new Map();
  for (const line of new TextDecoder('utf-8', { fatal: true }).decode(listing).split('\0')) {
    if (!line) continue;
    const tab = line.indexOf('\t'), name = line.slice(tab + 1);
    const [mode, type, id, length] = line.slice(0, tab).split(/ +/);
    const size = Number(length);
    requireThat(['100644', '100755'].includes(mode) && type === 'blob', 'contracts and release metadata: regular files required');
    requireThat(oid.test(id) && Number.isSafeInteger(size) && size >= 0 && size <= MAX_BYTES, 'source: invalid Git blob size or ID');
    // Validate every path, but fetch each immutable object just once per tree.
    if (!objects.has(id)) objects.set(id, { id, size, paths: [] });
    const object = objects.get(id);
    requireThat(object.size === size, 'source: inconsistent Git blob size');
    object.paths.push(name);
  }
  function record({ paths, size }, bytes) {
    requireThat(bytes.length === size, 'source: invalid Git blob size');
    let digest;
    for (const path of paths) {
      if (path.startsWith('contracts/')) {
        digest ??= sha256(bytes);
        entries.push({ path, size, sha256: digest });
      }
      // Copy metadata slices so the full batch can be released.
      if (metadata.includes(path) || path === 'contracts/manifest.json') files.set(path, Buffer.from(bytes));
    }
  }
  // Reserve room for two info lines (OID, type and decimal object size).
  let tree, batch = [], batchSize = 160;
  function flush() {
    if (tree && !batch.length) return;
    const info = tree ? '' : `info ${commit}\ninfo ${commit}^{tree}\n`;
    const bytes = git(root, ['cat-file', '--batch-command'], info + batch.map(f => `contents ${f.id}\n`).join(''));
    let offset = 0;
    if (!tree) {
      const first = bytes.indexOf(10), second = bytes.indexOf(10, first + 1);
      const identity = bytes.toString('utf8', 0, first).match(/^([a-f0-9]{40}) commit \d+$/);
      requireThat(identity?.[1] === commit, 'source.commit: not a commit');
      tree = bytes.toString('utf8', first + 1, second).match(/^([a-f0-9]{40}) tree \d+$/)?.[1];
      requireThat(tree, 'source.tree: missing or invalid commit tree');
      offset = second + 1;
    }
    for (const object of batch) {
      const { id, size } = object;
      const header = `${id} blob ${size}\n`;
      const start = offset + header.length, end = start + size;
      requireThat(bytes.toString('utf8', offset, start) === header && bytes[end] === 10, 'source: invalid Git blob response');
      record(object, bytes.subarray(start, end));
      offset = end + 1;
    }
    requireThat(offset === bytes.length, 'source: unexpected Git blob data');
    batch = [];
    batchSize = 0;
  }
  for (const object of objects.values()) {
    const { id, size } = object;
    // Keep the old per-blob limit even if the batch header puts a single
    // blob over the subprocess output limit.
    const framedSize = size + `${id} blob ${size}\n\n`.length;
    if (batchSize + framedSize > MAX_BYTES) flush();
    if (framedSize > MAX_BYTES) record(object, git(root, ['cat-file', 'blob', id]));
    else { batch.push(object); batchSize += framedSize; }
  }
  flush();
  for (const name of [...metadata, 'contracts/manifest.json']) requireThat(files.has(name), `${name}: missing at commit`);
  return { files, entries, tree };
}
export function readCommitMetadata(root, commit) {
  requireThat(typeof commit === 'string' && oid.test(commit), 'source.commit: full Git SHA required');
  const { files, entries, tree } = committedBlobs(root, commit);
  const json = name => parseJSON(files.get(name), name);
  const release = json('release.json'), prep = json('release/preparation.json');
  requireThat(release && prep?.reservation && prep.runtime?.image, 'release: committed reservation and runtime required');
  for (const k of ['version', 'version_scheme', 'release_channel', 'release_sequence']) {
    requireThat(release[k] === prep.reservation[k], `${k}: release.json and reservation disagree at commit`);
  }
  const contractBytes = files.get('release/contracts.json'), contracts = json('release/contracts.json');
  entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const contractSet = sha256(JSON.stringify(entries));
  requireThat(entries.length > 0 && contractSet === contracts?.contract_set_sha256, 'contracts.contract_set_sha256: committed contracts/ do not match');
  const manifest = json('contracts/manifest.json');
  requireThat(manifest?.revision === contracts.manifest_revision && Number.isSafeInteger(manifest?.revision), 'contracts.manifest_revision: committed manifest disagrees');
  const checker = new TextDecoder('utf-8', { fatal: true }).decode(files.get('scripts/check-release.mjs'));
  const pins = [...checker.matchAll(/^export const CLOSURE_SHA256 = '([a-f0-9]{64})';$/gm)];
  const pin = pins.length === 1 && pins[0][1];
  requireThat(pin && pin === sha256(files.get('release/closure.json')), 'closure_sha256: committed closure does not match CLOSURE_SHA256 pin');
  return {
    release, commit, tree,
    contracts: { manifest_revision: manifest.revision, contract_set_sha256: contractSet, contracts_json_sha256: sha256(contractBytes) },
    closure_sha256: pin, base_image: prep.runtime.image,
  };
}

// Both assembly and standalone verification compare every field. The latter
// always reads its own Git objects, even for an already verified manifest.
export function checkCommitFields(manifest, expected) {
  requireThat(manifest.source.commit === expected.commit, 'source.commit: does not match requested commit');
  requireThat(manifest.source.tree === expected.tree, 'source.tree: does not match commit tree');
  for (const k of ['version', 'version_scheme', 'release_channel', 'release_sequence']) requireThat(manifest[k] === expected.release[k], `${k}: does not match committed reservation`);
  for (const k of Object.keys(expected.contracts)) requireThat(manifest.contracts[k] === expected.contracts[k], `contracts.${k}: does not match commit`);
  requireThat(manifest.closure_sha256 === expected.closure_sha256, 'closure_sha256: does not match committed pin');
  requireThat(manifest.image.base_image === expected.base_image, 'image.base_image: does not match committed runtime pin');
  return manifest;
}

export function verifyReleaseSet(manifest, { root = process.cwd(), commit } = {}) {
  validateReleaseSet(manifest);
  if (commit !== undefined) requireThat(oid.test(commit) && commit === manifest.source.commit, '--commit: does not match source.commit (full SHA required)');
  return checkCommitFields(manifest, readCommitMetadata(root, manifest.source.commit));
}

if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try {
    const [file, flag, commit, ...extra] = process.argv.slice(2);
    requireThat(file && !extra.length && (flag === undefined || (flag === '--commit' && commit)), 'usage: verify-release-set.mjs <release-set.json> [--commit <sha>]');
    const manifest = verifyReleaseSet(readEvidenceJSON(file, 'manifest'), { commit });
    console.log(`release-set: verified ${manifest.source.commit} (${manifest.version})`);
  } catch (error) { console.error(`release-set: ${error.message}`); process.exitCode = 1; }
}
