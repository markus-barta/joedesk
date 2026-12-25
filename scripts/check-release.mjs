#!/usr/bin/env node
// Offline build verification. Expected pins are committed literals, never
// recomputed from candidate bytes to make a check pass.
import fs from 'node:fs';
import path from 'node:path';
import { hash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { reserveVersion, compareReleases } from '../release/versioning.mjs';

export const CLOSURE_SHA256 = 'a1906860f11bad0dc9d4a9393b23084e1ad52e6a0cac77fdc85c3936a69a525d';
export const PRESENTATION_PIN = Object.freeze({
  source_commit: '01b3080948c21899cbbacbfa3447da6799af1b56',
  config_sha256: 'bf6aa144cd73dc97dc941f0f0914138b04ae0a28fbead5123465b15b1f2a2fd9',
  manifest_sha256: 'd4dcb8c05d0fcad7d60183156166c5a30f21e6abc1ac0c274ee3e0791e5ea912',
});
const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const sha = bytes => hash('sha256', bytes);
function filesBelow(dir, prefix = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    if (e.isSymbolicLink() || (!e.isDirectory() && !e.isFile())) throw new Error('closure_regular_files_required');
    const name = prefix + e.name;
    return e.isDirectory() ? filesBelow(path.join(dir, e.name), name + '/') : [name];
  });
}
const bundle = 'public/joe/vendor/calver/';
const metadata = new Set(['release.json', 'release/preparation.json', 'package.json', 'release/contracts.json', 'contracts/manifest.json']);
const readFlags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;

function inspectRelease(root) {
  // Check the whole directory chain before opening either manifest. A regular
  // leaf does not rule out a symlinked parent, including public/ itself.
  const dirs = ['public/joe', 'contracts', 'server', 'release'];
  for (const dir of ['public', ...dirs]) {
    if (!fs.lstatSync(path.join(root, dir)).isDirectory()) throw new Error('closure_real_directory_required');
  }
  const actual = new Set(dirs.flatMap(dir => filesBelow(path.join(root, dir), dir + '/')));
  if (!actual.delete('release/closure.json')) throw new Error('closure_manifest_missing');
  const read = name => fs.readFileSync(path.join(root, name), { flag: readFlags });
  const bytes = read('release/closure.json');
  if (sha(bytes) !== CLOSURE_SHA256) throw new Error('closure_manifest_pin_mismatch');
  const closure = JSON.parse(bytes);
  const names = closure.files.map(f => f.path);
  if (new Set(names).size !== names.length || names.some(n => !/^(?:public\/joe\/|contracts\/|server\/|release\/|[a-z-]+\.(?:mjs|json)$)/.test(n) || n.includes('..'))) throw new Error('closure_path_invalid');
  for (const name of names) {
    if (name.includes('/') && !actual.delete(name)) throw new Error('closure_extra_or_missing');
  }
  if (actual.size) throw new Error('closure_extra_or_missing');

  // Hash each payload once. Both pins must agree with the same bytes, and
  // all semantic checks below consume only metadata verified by this pass.
  const documents = new Map(), presentation = new Map();
  for (const f of closure.files) {
    const stat = fs.lstatSync(path.join(root, f.path));
    if (!stat.isFile() || stat.size !== f.size) throw new Error('closure_payload_mismatch');
    const payload = read(f.path);
    if (payload.length !== f.size || sha(payload) !== f.sha256) throw new Error('closure_payload_mismatch');
    if (metadata.has(f.path) || f.path === bundle + 'manifest.json') documents.set(f.path, payload);
    if (f.path.startsWith(bundle)) presentation.set(f.path.slice(bundle.length), f);
  }
  const json = name => {
    if (!documents.has(name)) throw new Error('closure_metadata_missing');
    return JSON.parse(documents.get(name));
  };
  if (presentation.get('manifest.json')?.sha256 !== PRESENTATION_PIN.manifest_sha256) throw new Error('presentation_manifest_pin_mismatch');
  const manifest = json(bundle + 'manifest.json');
  if (manifest.revision !== PRESENTATION_PIN.source_commit || manifest.expectedConfigSha256 !== PRESENTATION_PIN.config_sha256 || manifest.schema !== 'inspr.calver-display.v3') throw new Error('presentation_source_mismatch');
  if (presentation.size !== manifest.files.length + 1) throw new Error('presentation_closure_mismatch');
  for (const f of manifest.files) {
    const entry = presentation.get(f.outputPath);
    if (entry?.size !== f.size || entry.sha256 !== f.sha256) throw new Error('presentation_payload_mismatch');
  }
  const marker = fs.lstatSync(path.join(root, '.git'), { throwIfNoEntry: false });
  if (marker) {
    // Tarball/Docker/Nix builds carry the pinned closure; working-tree builds
    // additionally refuse untracked payloads even if their bytes match.
    if (!marker.isDirectory() && !marker.isFile()) throw new Error('closure_git_marker_invalid');
    try {
      execFileSync('git', ['--literal-pathspecs', 'ls-files', '--error-unmatch', '--', 'release/closure.json', 'scripts/check-release.mjs', ...names], { cwd: root, stdio: 'pipe' });
    } catch { throw new Error('closure_tracking_check_failed'); }
  }
  const active = json('release.json'), prep = json('release/preparation.json'), pkg = json('package.json');
  if (closure.candidate_version !== active.version) throw new Error('closure_candidate_mismatch');
  const reserved = reserveVersion(prep.previous_release, prep.reservation.reserved_at);
  for (const key of Object.keys(reserved)) if (reserved[key] !== prep.reservation[key]) throw new Error('reservation_mismatch');
  if (compareReleases(prep.previous_release, prep.reservation, prep.anchor) !== -1) throw new Error('anchor_order');
  for (const key of Object.keys(reserved)) if (active[key] !== reserved[key]) throw new Error('active_candidate_mismatch');
  if (pkg.version !== active.version || pkg.dependencies || pkg.devDependencies) throw new Error('release_package_mismatch');
  const contract = json('release/contracts.json');
  const entries = closure.files.filter(f => f.path.startsWith('contracts/'));
  if (sha(Buffer.from(JSON.stringify(entries))) !== contract.contract_set_sha256 ||
      JSON.stringify(json('contracts/manifest.json').compatibility) !== JSON.stringify(contract.compatibility)) throw new Error('contract_set_mismatch');
  for (const key of Object.keys(PRESENTATION_PIN)) if (prep.presentation[key] !== PRESENTATION_PIN[key]) throw new Error('presentation_pin_mismatch');
  if (prep.presentation.status !== 'integrated' || prep.status !== 'candidate') throw new Error('presentation_inactive');
  const result = { ok: true, candidate: reserved.version, contractSet: contract.contract_set_sha256, presentation: prep.presentation.status, authoritative: false };
  return { result, active, reservation: prep.reservation };
}

export function checkRelease({ root = repoRoot } = {}) {
  return inspectRelease(root).result;
}

export async function checkAdoptedRelease({ root = repoRoot, releaseSet } = {}) {
  const { result, active, reservation } = inspectRelease(root);
  // The normal Docker COPY set intentionally contains only this checker.
  // Adoption tooling and records are checkout-only and loaded after all build checks.
  const { checkAdoption } = await import('./check-adoption.mjs');
  const record = checkAdoption({ root, active, reservation, contractSet: result.contractSet, releaseSet });
  return { ...result, adopted: record.version, authoritative: true };
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length > 2) {
      const args = process.argv.slice(2), flags = args.filter(arg => arg === '--require-adoption');
      const rest = args.filter(arg => arg !== '--require-adoption');
      if (flags.length !== 1 || !(rest.length === 0 ||
          (rest.length === 2 && rest[0] === '--release-set' && rest[1] && !rest[1].startsWith('--')))) throw new Error('adoption_usage');
      console.log(JSON.stringify(await checkAdoptedRelease({ releaseSet: rest[1] })));
    } else console.log(JSON.stringify(checkRelease()));
  }
  catch (error) { console.error(`release-check: ${error.message}`); process.exitCode = 1; }
}
