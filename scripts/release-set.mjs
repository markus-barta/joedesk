#!/usr/bin/env node
// BuildKit OCI evidence -> a stable, commit-bound CI release-set record. No deps.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, linkSync, lstatSync, mkdtempSync, openSync, readFileSync, readSync, realpathSync,
  rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JOBS, SBOM_FORMAT, PROVENANCE_FORMATS, sha256, parseJSON, readEvidenceJSON, requireThat, keys,
  readCommitMetadata, validateReleaseSet, checkCommitFields } from './verify-release-set.mjs';

const INDEX = 'application/vnd.oci.image.index.v1+json';
const MANIFEST = 'application/vnd.oci.image.manifest.v1+json';
const ATTESTATION = 'application/vnd.docker.attestation.manifest.v1+json';
function ociJSON(bytes, name) {
  const value = parseJSON(bytes, `OCI: ${name}`);
  requireThat(value && typeof value === 'object' && !Array.isArray(value), `OCI: invalid ${name}`);
  return value;
}

function openRegular(file, expectedSize) {
  let fd;
  try {
    // Refuse special files before opening them, then verify the opened file.
    requireThat(lstatSync(file).isFile(), 'OCI: regular file required');
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    requireThat(stat.isFile(), 'OCI: regular file required');
    if (expectedSize !== undefined) requireThat(stat.size === expectedSize, 'OCI: blob digest/size mismatch');
    return fd;
  } catch (error) {
    if (fd !== undefined) closeSync(fd);
    if (error.code === 'ELOOP') throw new Error('OCI: regular file required');
    if (error.code === 'ENOENT') throw new Error(`OCI: missing file ${basename(file)}`);
    throw error;
  }
}

export function readOCI(root) {
  for (const dir of [root, join(root, 'blobs'), join(root, 'blobs/sha256')]) {
    requireThat(lstatSync(dir).isDirectory(), 'OCI: real directory required');
  }
  function read(file, expectedSize) {
    const fd = openRegular(file, expectedSize);
    try { return readFileSync(fd); }
    finally { closeSync(fd); }
  }
  function blobPath(d) {
    requireThat(typeof d?.digest === 'string' && /^sha256:[a-f0-9]{64}$/.test(d.digest) && Number.isSafeInteger(d.size) && d.size >= 0, 'OCI: invalid descriptor');
    return join(root, 'blobs/sha256', d.digest.slice(7));
  }
  function blob(d) {
    const bytes = read(blobPath(d), d.size);
    requireThat(bytes.length === d.size && `sha256:${sha256(bytes)}` === d.digest, 'OCI: blob digest/size mismatch');
    return bytes;
  }
  requireThat(ociJSON(read(join(root, 'oci-layout')), 'layout').imageLayoutVersion === '1.0.0', 'OCI: unsupported layout');
  let indexBytes = read(join(root, 'index.json')), index, indexDigest;
  // Validate every wrapper before following its sole descriptor.
  for (let depth = 0; ; depth++) {
    index = ociJSON(indexBytes, 'image index');
    requireThat(index.schemaVersion === 2 && (index.mediaType === undefined || index.mediaType === INDEX) && Array.isArray(index.manifests) &&
      index.manifests.every(d => typeof d?.mediaType === 'string'), 'OCI: image index required');
    if (index.manifests.length !== 1 || index.manifests[0].mediaType !== INDEX) break;
    requireThat(depth < 4, 'OCI: excessive index nesting');
    indexBytes = blob(index.manifests[0]);
    indexDigest = index.manifests[0].digest; // just verified against these exact bytes
  }
  const images = index.manifests.filter(d => d.mediaType === MANIFEST && d.platform?.os === 'linux' && d.platform?.architecture === 'amd64' && !d.platform?.variant);
  requireThat(images.length === 1, 'OCI: exactly one linux/amd64 image required');
  const imageDescriptor = images[0], image = ociJSON(blob(imageDescriptor), 'image manifest');
  requireThat(image.schemaVersion === 2 && image.mediaType === MANIFEST && Array.isArray(image.layers), 'OCI: invalid image manifest');
  const config = ociJSON(blob(image.config), 'image config');
  requireThat(config.os === 'linux' && config.architecture === 'amd64', 'OCI: image config platform mismatch');
  // Image layers only need verification. Hash every byte of both exports
  // without allocating a fresh, potentially very large buffer for each layer.
  const chunk = Buffer.allocUnsafe(1024 * 1024);
  for (const layer of image.layers) {
    const hash = createHash('sha256'), fd = openRegular(blobPath(layer), layer.size);
    let size = 0;
    try {
      for (let n; (n = readSync(fd, chunk)) > 0;) {
        hash.update(chunk.subarray(0, n));
        size += n;
      }
    } finally { closeSync(fd); }
    requireThat(size === layer.size && `sha256:${hash.digest('hex')}` === layer.digest, 'OCI: blob digest/size mismatch');
  }
  const attestations = new Map();
  for (const descriptor of index.manifests.filter(d => d.mediaType === MANIFEST &&
    (d.annotations?.['vnd.docker.reference.type'] === 'attestation-manifest' || d.artifactType === ATTESTATION))) {
    const att = ociJSON(blob(descriptor), 'attestation manifest');
    requireThat(att.schemaVersion === 2 && att.mediaType === MANIFEST && Array.isArray(att.layers), 'OCI: invalid attestation manifest');
    const targets = [att.subject?.digest, descriptor.annotations?.['vnd.docker.reference.digest']].filter(v => v !== undefined);
    requireThat(targets.length > 0 && targets.every(v => v === imageDescriptor.digest), 'OCI: attestation targets another image');
    if (att.subject !== undefined) {
      requireThat(att.subject?.digest === imageDescriptor.digest && att.subject.size === imageDescriptor.size &&
        att.subject.mediaType === MANIFEST, 'OCI: invalid attestation subject descriptor');
    }
    blob(att.config);
    for (const layer of att.layers) {
      const bytes = blob(layer);
      if (layer.mediaType !== 'application/vnd.in-toto+json') continue;
      const statement = ociJSON(bytes, 'attestation statement'), format = statement.predicateType;
      requireThat(format === layer.annotations?.['in-toto.io/predicate-type'], 'OCI: predicate annotation mismatch');
      if (![SBOM_FORMAT, ...PROVENANCE_FORMATS].includes(format)) continue;
      // OCI artifact storage binds the image on the attestation manifest and
      // BuildKit emits an empty in-toto subject. Legacy storage binds it here.
      const boundSubject = Array.isArray(statement.subject) && statement.subject.every(s => s && typeof s === 'object' && !Array.isArray(s)) &&
        (statement.subject.some(s => s.digest?.sha256 === imageDescriptor.digest.slice(7)) ||
        (statement.subject.length === 0 && statement._type === 'https://in-toto.io/Statement/v1' &&
          att.artifactType === ATTESTATION && att.subject?.digest === imageDescriptor.digest));
      requireThat(['https://in-toto.io/Statement/v0.1', 'https://in-toto.io/Statement/v1'].includes(statement._type) &&
        boundSubject && statement.predicate &&
        typeof statement.predicate === 'object' && !Array.isArray(statement.predicate), 'OCI: attestation subject/predicate mismatch');
      requireThat(!attestations.has(format), 'OCI: duplicate attestation predicate');
      attestations.set(format, { format, digest: layer.digest });
    }
  }
  const provenance = PROVENANCE_FORMATS.filter(format => attestations.has(format));
  requireThat(attestations.has(SBOM_FORMAT) && provenance.length === 1, 'OCI: SBOM and one supported provenance required');
  return {
    image: { digest: imageDescriptor.digest, index_digest: indexDigest ?? `sha256:${sha256(indexBytes)}`, config_digest: image.config.digest, platform: 'linux/amd64' },
    sbom: attestations.get(SBOM_FORMAT), provenance: attestations.get(provenance[0]),
  };
}

export function createImageEvidence(first, second, commit) {
  const left = lstatSync(first, { bigint: true }), right = lstatSync(second, { bigint: true });
  requireThat(left.dev !== right.dev || left.ino !== right.ino, 'OCI: two distinct export directories required');
  const a = readOCI(first), b = readOCI(second);
  return { source_commit: commit, ...a, reproducible: { checked: true, identical: a.image.digest === b.image.digest } };
}

export function createReleaseSet(evidence, context, root = process.cwd()) {
  const { commit } = context;
  requireThat(evidence?.source_commit === commit, 'image evidence: source commit mismatch');
  // Reject partial or ambiguous evidence before reading Git. In particular,
  // the base image comes solely from the committed runtime reservation.
  keys(evidence, ['source_commit', 'image', 'sbom', 'provenance', 'reproducible'], 'image evidence');
  keys(evidence.image, ['digest', 'index_digest', 'config_digest', 'platform'], 'image evidence.image');
  keys(evidence.sbom, ['format', 'digest'], 'image evidence.sbom');
  keys(evidence.provenance, ['format', 'digest'], 'image evidence.provenance');
  keys(evidence.reproducible, ['checked', 'identical'], 'image evidence.reproducible');
  // Read declarations once. readCommitMetadata verifies the reservation,
  // hashes the actual contract set and compares the closure with its pin.
  const expected = readCommitMetadata(root, commit);
  const { release, tree } = expected;
  const manifest = {
    schema: 'joedesk.release-set.v1',
    version: release.version, version_scheme: release.version_scheme,
    release_channel: release.release_channel, release_sequence: release.release_sequence,
    source: { repository: context.repository, commit, tree, ref: context.ref, event: context.event },
    contracts: { ...expected.contracts },
    closure_sha256: expected.closure_sha256,
    image: { ...evidence.image, base_image: expected.base_image }, sbom: evidence.sbom, provenance: evidence.provenance,
    reproducible: evidence.reproducible,
    validation_run: { id: context.run_id, attempt: context.run_attempt, workflow: context.workflow,
      url: `${context.server_url}/${context.repository}/actions/runs/${context.run_id}`, jobs: [...JOBS] },
    generated_at: context.generated_at ?? new Date().toISOString(),
  };
  validateReleaseSet(manifest);
  return checkCommitFields(manifest, expected);
}

// Stage complete files on the destination filesystem. Hard links publish
// without replacing existing paths. Publish the manifest last so its presence
// never signals success before its checksum is available.
function publish(file, record, checksum = false) {
  const bytes = JSON.stringify(record, null, 2) + '\n';
  const name = basename(file);
  requireThat(!/[\r\n\\]/.test(name), 'invalid output filename');
  const stage = mkdtempSync(join(dirname(file), '.release-set-'));
  const payload = join(stage, 'payload'), sum = join(stage, 'checksum'), sidecar = `${file}.sha256`;
  try {
    writeFileSync(payload, bytes, { flag: 'wx', flush: true });
    if (checksum) {
      writeFileSync(sum, `${sha256(bytes)}  ${name}\n`, { flag: 'wx', flush: true });
      linkSync(sum, sidecar);
    }
    try { linkSync(payload, file); }
    catch (error) {
      if (checksum) {
        const ours = lstatSync(sum, { bigint: true }), current = lstatSync(sidecar, { bigint: true, throwIfNoEntry: false });
        if (current?.dev === ours.dev && current.ino === ours.ino) unlinkSync(sidecar);
      }
      throw error;
    }
  } finally { rmSync(stage, { recursive: true, force: true }); }
}

if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try {
    const [mode, ...args] = process.argv.slice(2);
    const git = args => execFileSync('git', ['--no-replace-objects', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const status = git(['status', '--porcelain=v2', '--branch', '--no-ahead-behind',
      '--untracked-files=all', '--ignore-submodules=none']).split('\n');
    requireThat(status.every(line => line.startsWith('# ')), 'clean committed source required');
    requireThat(/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA) && status.includes(`# branch.oid ${process.env.GITHUB_SHA}`),
      'GITHUB_SHA must equal checkout HEAD');
    if (mode === 'image-evidence') {
      requireThat(args.length === 3, 'usage: release-set.mjs image-evidence <oci-layout> <repeat-layout> <output.json>');
      publish(args[2], createImageEvidence(args[0], args[1], process.env.GITHUB_SHA));
    } else {
      requireThat(mode === 'manifest' && args.length === 2, 'usage: release-set.mjs manifest <image-evidence.json> <release-set.json>');
      const manifest = createReleaseSet(readEvidenceJSON(args[0], 'image evidence'), {
        repository: process.env.GITHUB_REPOSITORY, commit: process.env.GITHUB_SHA, ref: process.env.GITHUB_REF,
        event: process.env.GITHUB_EVENT_NAME, run_id: process.env.GITHUB_RUN_ID, run_attempt: process.env.GITHUB_RUN_ATTEMPT,
        workflow: process.env.GITHUB_WORKFLOW, server_url: process.env.GITHUB_SERVER_URL,
      });
      publish(args[1], manifest, true);
      console.log(`release-set: ${manifest.source.commit}; reproducible image: ${manifest.reproducible.identical}`);
    }
  } catch (error) { console.error(`release-set: ${error.message}`); process.exitCode = 1; }
}
