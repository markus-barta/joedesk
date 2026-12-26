#!/usr/bin/env node
// Emits preparation evidence only. The coordinator adds built artifact digests,
// signatures and downstream compatibility before publishing a release set.
import { execFileSync } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

// Pin the actual bytes used for output, even if a concurrent edit is gone
// by the time checkRelease or Git reads the same path.
function pinnedJSON(path, pin) {
  const fd = openSync(new URL('../' + path, import.meta.url), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd, { bigint: true });
    const size = Number(stat.size);
    if (!pin || !stat.isFile() || size > 16 * 1024 * 1024 || (pin.size !== undefined && size !== pin.size))
      throw new Error('invalid_release_file');
    const bytes = Buffer.allocUnsafe(size);
    for (let offset = 0; offset < size;) {
      const count = readSync(fd, bytes, offset, size - offset);
      if (!count) throw new Error('release_file_changed');
      offset += count;
    }
    const end = fstatSync(fd, { bigint: true });
    if (stat.size !== end.size || stat.ctimeNs !== end.ctimeNs) throw new Error('release_file_changed');
    if (digest(bytes) !== pin.sha256) throw new Error('closure_payload_mismatch');
    return JSON.parse(decoder.decode(bytes));
  } finally { closeSync(fd); }
}

function git(args) {
  const output = execFileSync('git', ['--no-replace-objects', ...args], {
    cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  return output.replace(/\n$/, '').split('\n');
}

try {
  const [validationRun, ...extra] = process.argv.slice(2);
  if (extra.length || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(validationRun ?? '')) throw new Error('validation_run_required');
  const { checkRelease, CLOSURE_SHA256 } = await import('./check-release.mjs');
  // Bracket validation and evidence reads with the two existing Git calls.
  // A clean checkout of a different commit at the end must also fail.
  const [commit, tree, ...other] = git(['log', '-1', '--no-show-signature', '--no-notes', '--no-decorate', '--format=%H%n%T', 'HEAD', '--']);
  if (other.length || ![commit, tree].every(sha => /^[a-f0-9]{40}$/.test(sha))) throw new Error('invalid_source_identity');
  if (!lstatSync(new URL('../release', import.meta.url)).isDirectory()) throw new Error('invalid_release_file');
  const closure = pinnedJSON('release/closure.json', { sha256: CLOSURE_SHA256 });
  const pins = new Map(closure.files.map(entry => [entry.path, entry]));
  const metadata = path => pinnedJSON(path, pins.get(path));
  const prep = metadata('release/preparation.json');
  const contracts = metadata('release/contracts.json');
  const release = metadata('release.json');
  checkRelease();
  const [oid, head, ...status] = git(['status', '--porcelain=v2', '--branch', '--no-ahead-behind',
    '--untracked-files=normal', '--ignore-submodules=none', '--no-renames']);
  if (oid !== `# branch.oid ${commit}` || !/^# branch\.head \S+$/.test(head) ||
      status.some(line => !line.startsWith('# ') || line.startsWith('# branch.oid ') || line.startsWith('# branch.head '))) {
    throw new Error('clean_committed_source_required');
  }
  console.log(JSON.stringify({ schema: 'joedesk.release-evidence.v1', status: 'candidate-awaiting-coordinator-gates',
    source_commit: commit, source_tree: tree, release, candidate: prep.reservation,
    runtime: prep.runtime, runtime_closure_sha256: CLOSURE_SHA256,
    preparation_sha256: pins.get('release/preparation.json').sha256,
    contracts, validation_run: validationRun, published_artifacts: [], pending_gates: prep.gates }, null, 2));
} catch (error) {
  const invalid = error instanceof SyntaxError || error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA';
  const reason = invalid ? 'invalid_release_json' : /^[a-z][a-z0-9_]*$/.test(error.message) ? error.message : 'source_verification_failed';
  console.error(`release-evidence: ${reason}`);
  process.exitCode = 1;
}
