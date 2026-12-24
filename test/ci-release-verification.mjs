import assert from 'node:assert/strict';
import childProcess, { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { createReleaseSet } from '../scripts/release-set.mjs';
import { APP_ORIGIN_HEADER, smokeRelease } from '../scripts/smoke-release.mjs';
import { PROVENANCE_FORMAT, SBOM_FORMAT, readEvidenceJSON, sha256, verifyReleaseSet } from '../scripts/verify-release-set.mjs';

function temporary(t) {
  const dir = scratch('joed-ci-evidence-');
  t.after(() => discard(dir, 'CI evidence fixture'));
  return dir;
}

function mockBuiltin(t, module, method, implementation) {
  const spy = t.mock.method(module, method, implementation);
  syncBuiltinESMExports();
  t.after(() => { spy.mock.restore(); syncBuiltinESMExports(); });
  return spy;
}

test('assembly and standalone verification each read Git independently in three calls, once per distinct blob', t => {
  const root = temporary(t);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q');
  for (const dir of ['release', 'contracts', 'scripts']) fs.mkdirSync(join(root, dir));
  for (const path of ['release.json', 'release/preparation.json', 'release/closure.json', 'scripts/check-release.mjs']) {
    fs.copyFileSync(new URL('../' + path, import.meta.url), join(root, path));
  }
  const bytes = Buffer.from([0, 0xff, 10, 0]);
  const entries = [['contracts/a\nb', bytes], ['contracts/duplicate', bytes], ['contracts/manifest.json', Buffer.from('{"revision":7}')]]
    .map(([path, body]) => {
      fs.writeFileSync(join(root, path), body);
      return { path, size: body.length, sha256: sha256(body) };
    });
  const contractSet = sha256(JSON.stringify(entries));
  fs.writeFileSync(join(root, 'release/contracts.json'), JSON.stringify({ manifest_revision: 7, contract_set_sha256: contractSet }));
  git('add', '.');
  git('-c', 'user.name=CI', '-c', 'user.email=ci@example.test', 'commit', '-qm', 'fixture');
  const commit = git('rev-parse', 'HEAD'), tree = git('rev-parse', 'HEAD^{tree}');
  const context = { repository: 'test/repo', commit, ref: 'refs/heads/main', event: 'push', run_id: '1',
    run_attempt: '1', workflow: 'ci', server_url: 'https://github.com' };
  const digest = 'sha256:' + 'a'.repeat(64);
  const evidence = { source_commit: commit, image: { digest, index_digest: digest, config_digest: digest, platform: 'linux/amd64' },
    sbom: { format: SBOM_FORMAT, digest }, provenance: { format: PROVENANCE_FORMAT, digest }, reproducible: { checked: true, identical: false } };
  const spy = mockBuiltin(t, childProcess, 'execFileSync');
  const manifest = createReleaseSet(evidence, context, root);
  assert.equal(manifest.contracts.contract_set_sha256, contractSet);
  assert.equal(manifest.source.tree, tree);
  assert.equal(spy.mock.callCount(), 3);
  assert.equal(verifyReleaseSet(manifest, { root, commit }), manifest);
  assert.equal(spy.mock.callCount(), 6);
  const batches = [];
  for (const { arguments: [command, args, options] } of spy.mock.calls) {
    assert.equal(command, 'git');
    assert.equal(args[0], '--no-replace-objects');
    if (args.includes('--batch')) batches.push(options.input.trim().split('\n'));
  }
  assert.equal(batches.length, 2);
  for (const ids of batches) {
    assert.equal(ids.length, 7, 'five declarations and two distinct contract objects');
    assert.equal(new Set(ids).size, ids.length);
  }
  assert.throws(() => createReleaseSet({ ...evidence, source_commit: tree }, { ...context, commit: tree }, root), /not a commit/);
});

test('release evidence rejects a clean HEAD change during validation', () => {
  const preload = `
    import child from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    const run = child.execFileSync;
    child.execFileSync = (command, args, options) => {
      if (command === 'git' && args.includes('status')) {
        return args.includes('--branch') ? '# branch.oid ' + '0'.repeat(40) + '\\n# branch.head main\\n' : '';
      }
      return run(command, args, options);
    };
    syncBuiltinESMExports();
  `;
  const result = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(preload),
    'scripts/release-evidence.mjs', 'ci-1'], { encoding: 'utf8', timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr.trim(), 'release-evidence: clean_committed_source_required');
});

test('release evidence detects a same-size modification during the read', t => {
  const file = join(temporary(t), 'input.json');
  fs.writeFileSync(file, '{"ok":true}');
  const stat = fs.fstatSync;
  let calls = 0;
  mockBuiltin(t, fs, 'fstatSync', (fd, options) => {
    const value = stat(fd, options);
    if (++calls === 2) value.ctimeNs += 1n;
    return value;
  });
  assert.throws(() => readEvidenceJSON(file, 'manifest'), /manifest: file changed while reading/);
});

test('smoke drains failed cancellations without hiding a health or access failure', async () => {
  const { healthz } = JSON.parse(fs.readFileSync(new URL('../fixtures/valid.json', import.meta.url)));
  const expected = { version: healthz.version, version_scheme: healthz.versionScheme };
  for (const [status, message] of [[503, 'health_unavailable'], [200, 'protected_read_exposed'], [403, 'response_cancel_failed']]) {
    let cancelled = 0;
    async function fetcher(url) {
      if (status !== 503 && url.pathname === '/joe/healthz') return Response.json(healthz, { headers: { [APP_ORIGIN_HEADER]: 'app' } });
      return new Response(new ReadableStream({ async cancel() {
        await Promise.resolve();
        cancelled++;
        throw new Error('private response detail');
      } }), { status });
    }
    await assert.rejects(smokeRelease('https://board.example.invalid/joe/', expected, { fetcher }), { message });
    assert.equal(cancelled, status === 503 ? 1 : 5);
  }
});
