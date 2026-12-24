#!/usr/bin/env node
// Emits preparation evidence only. The coordinator adds built artifact digests,
// signatures and downstream compatibility before publishing a release set.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { checkRelease, CLOSURE_SHA256 } from './check-release.mjs';

try {
  const [validationRun, ...extra] = process.argv.slice(2);
  if (extra.length || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(validationRun ?? '')) throw new Error('validation_run_required');
  const git = args => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  // Bracket validation and evidence reads with the two existing Git calls.
  // A clean checkout of a different commit at the end must also fail.
  const [commit, tree, ...other] = git(['log', '-1', '--no-show-signature', '--format=%H%n%T', 'HEAD', '--']).split('\n');
  if (other.length || ![commit, tree].every(sha => /^[a-f0-9]{40}$/.test(sha))) throw new Error('invalid_source_identity');
  checkRelease();
  const decode = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  const prepBytes = readFileSync(new URL('../release/preparation.json', import.meta.url));
  const prep = decode(prepBytes);
  const contracts = decode(readFileSync(new URL('../release/contracts.json', import.meta.url)));
  const release = decode(readFileSync(new URL('../release.json', import.meta.url)));
  const status = git(['status', '--porcelain=v2', '--branch', '--no-ahead-behind',
    '--untracked-files=normal', '--ignore-submodules=none']).split('\n');
  if (!status.includes(`# branch.oid ${commit}`) || status.some(line => !line.startsWith('# '))) {
    throw new Error('clean_committed_source_required');
  }
  console.log(JSON.stringify({ schema: 'joedesk.release-evidence.v1', status: 'candidate-awaiting-coordinator-gates',
    source_commit: commit, source_tree: tree, release, candidate: prep.reservation,
    runtime: prep.runtime, runtime_closure_sha256: CLOSURE_SHA256,
    preparation_sha256: createHash('sha256').update(prepBytes).digest('hex'),
    contracts, validation_run: validationRun, published_artifacts: [], pending_gates: prep.gates }, null, 2));
} catch (error) {
  const invalid = error instanceof SyntaxError || error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA';
  console.error(`release-evidence: ${invalid ? 'invalid_release_json' : error.message}`);
  process.exitCode = 1;
}
