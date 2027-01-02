import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { promisify } from 'node:util';
import { parse } from 'yaml';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { parseResultsGateArgs } from '../scripts/results-gate-plan.mjs';
import { APP_ORIGIN_HEADER, PROTECTED_READS, smokeRelease } from '../scripts/smoke-release.mjs';
// Both lightweight suites join the existing contracts/CI path.
import './results-gate.mjs';
import './browser-lock.mjs';
import './browser-ci-selection.mjs';
import './browser-board-sweep-integrity.mjs';

const GUARDED_RUNNER = '${{ (vars.JOEDESK_AGM2 == \'on\' && (github.event_name != \'pull_request\' || github.event.pull_request.head.repo.full_name == github.repository)) && fromJSON(\'["self-hosted","agm2"]\') || \'ubuntu-latest\' }}';
const directory = new URL('../.github/workflows/', import.meta.url);
const files = readdirSync(directory).filter(name => /\.ya?ml$/i.test(name)).sort();
assert.ok(files.length, 'At least one workflow must be checked');

const execute = promisify(execFile);

// The workflow shells read shared fixtures but write only their own runner
// files. Drain the whole group before an assertion can trigger cleanup.
async function checkCases(cases, check) {
  for (let i = 0; i < cases.length; i += 4) {
    const group = await Promise.allSettled(cases.slice(i, i + 4).map(check));
    const failed = group.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
}

async function workflowShell(script, env, cwd) {
  try {
    const result = await execute('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script],
      { cwd, env, encoding: 'utf8', timeout: 10000 });
    return { status: 0, ...result };
  } catch (error) {
    if (!Number.isInteger(error.code) || error.killed) throw error;
    return { status: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

test('release evidence binds one run to the committed tree even with local Git overrides', async t => {
  const cwd = scratch('joed-release-evidence-');
  t.after(() => discard(cwd, 'release evidence checkout'));
  const root = new URL('../', import.meta.url);
  const closure = JSON.parse(readFileSync(new URL('release/closure.json', root)));
  const script = 'scripts/release-evidence.mjs';
  for (const file of [...closure.files.map(f => f.path), 'release/closure.json', 'scripts/check-release.mjs', script]) {
    const target = join(cwd, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(new URL(file, root), target);
  }
  const git = (...args) => execFileSync('git', ['-c', 'user.name=CI', '-c', 'user.email=ci@example.test', ...args],
    { cwd, encoding: 'utf8' }).trim();
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'candidate');
  const [commit, tree] = git('rev-parse', 'HEAD', 'HEAD^{tree}').split('\n');
  const [result, ...invalidRuns] = await Promise.allSettled([['ci-123'], [], ['bad run'], ['ci-123', 'extra']].map(args =>
    execute(process.execPath, [script, ...args], { cwd, encoding: 'utf8', timeout: 10000 })));
  assert.equal(result.status, 'fulfilled', result.reason?.stderr);
  const evidence = JSON.parse(result.value.stdout);
  assert.equal(evidence.validation_run, 'ci-123');
  assert.equal(evidence.source_commit, commit);
  assert.equal(evidence.source_tree, tree);
  assert.equal(evidence.preparation_sha256, createHash('sha256').update(readFileSync(join(cwd, 'release/preparation.json'))).digest('hex'));
  for (const { status, reason: invalid } of invalidRuns) {
    assert.equal(status, 'rejected');
    assert.equal(invalid.code, 1);
    assert.equal(invalid.stdout, '');
    assert.equal(invalid.stderr, 'release-evidence: validation_run_required\n');
  }
  git('config', 'status.showUntrackedFiles', 'no');
  writeFileSync(join(cwd, 'untracked'), 'other tree');
  const dirty = run('ci-123');
  assert.equal(dirty.status, 1);
  assert.equal(dirty.stdout, '');
  assert.equal(dirty.stderr, 'release-evidence: clean_committed_source_required\n');
  git('add', 'untracked');
  git('commit', '-qm', 'next');
  const [head, nextTree] = git('rev-parse', 'HEAD', 'HEAD^{tree}').split('\n');
  git('replace', head, commit);
  const replaced = run('ci-123');
  assert.equal(replaced.status, 0, replaced.stderr);
  assert.equal(JSON.parse(replaced.stdout).source_tree, nextTree);
});

test('release smoke overlaps bounded probes, drains cancellations and keeps anonymous checks first', async () => {
  const { healthz } = JSON.parse(readFileSync(new URL('../fixtures/valid.json', import.meta.url)));
  const expected = { version: healthz.version, version_scheme: healthz.versionScheme };
  const base = 'https://board.example.invalid/joe/';
  const routes = [...PROTECTED_READS, '', `app.js?v=${expected.version}`, 'healthz/', 'healthz-extra'];
  for (const invalid of [base + '?', base + '#', base + ' ', base + '../joe/', base + '%2e/', base.replace('/joe/', '\\joe/'),
    'https://@board.example.invalid/joe/', 'https://board.example.invalid:bad/joe/']) {
    await assert.rejects(smokeRelease(invalid, expected, { fetcher: () => assert.fail('unexpected fetch') }),
      { message: 'smoke_base_invalid' });
  }
  for (const fail of [false, true]) {
    const calls = [], batches = [];
    let active = 0, cancelled = 0;
    const fetcher = async (url, init) => {
      if (url.pathname === '/joe/healthz') return Response.json(healthz, { headers: { [APP_ORIGIN_HEADER]: 'app' } });
      const spoof = !!init.headers['x-auth-request-user'];
      assert.equal(init.headers['x-forwarded-user'], init.headers['x-auth-request-user']);
      if (active === 0) batches.push(0);
      active++;
      batches[batches.length - 1]++;
      const index = calls.push([url.href, spoof]);
      // Route 2 can fail first, but the diagnostic must still come from route 1.
      if (index === 1) await nextTurn();
      const body = new ReadableStream({ async cancel() {
        await nextTurn();
        active--;
        cancelled++;
      } });
      if (fail && index === 1) return new Response(body, { status: 401, headers: { [APP_ORIGIN_HEADER]: 'app' } });
      return new Response(body, { status: fail && index === 2 ? 200 : 403 });
    };
    const result = smokeRelease(base, expected, { fetcher });
    if (fail) await assert.rejects(result, { message: 'sso_not_proven' });
    else assert.equal((await result).ok, true);
    assert.equal(active, 0);
    assert.equal(cancelled, calls.length);
    const all = [false, true].flatMap(spoof => routes.map(route => [base + route, spoof]));
    assert.deepEqual(calls, fail ? all.slice(0, 5) : all);
    assert.deepEqual(batches, fail ? [5] : [5, 5, 5, 5]);
  }
});

const parseWorkflow = source => parse(source, { version: '1.2', uniqueKeys: true });
const runnerPolicy = (source, name) => checkRunners(parseWorkflow(source), name);
function checkRunners(workflow, name) {
  assert.ok(workflow && typeof workflow === 'object' && !Array.isArray(workflow), `${name}: workflow mapping required`);
  const triggers = typeof workflow.on === 'string' ? [workflow.on] :
    Array.isArray(workflow.on) ? workflow.on : Object.keys(workflow.on ?? {});
  assert.ok(!triggers.includes('pull_request_target'), `${name}: pull_request_target is forbidden`);
  assert.ok(workflow.jobs && Object.keys(workflow.jobs).length, `${name}: jobs required`);
  for (const [id, job] of Object.entries(workflow.jobs)) {
    if (name === 'ci.yml' && ['docker', 'release-set', 'publish'].includes(id)) {
      assert.equal(job['runs-on'], 'ubuntu-latest', `${name}/${id} must always run hosted`);
    } else {
      assert.equal(job['runs-on'], GUARDED_RUNNER, `${name}/${id}: exact fork-safe, opt-in runner expression required`);
    }
    const labels = Array.isArray(job['runs-on']) ? job['runs-on'] : [job['runs-on']];
    assert.ok(!labels.includes('self-hosted'), `${name}/${id}: unguarded self-hosted label is forbidden`);
  }
  return workflow;
}

const workflows = new Map(files.map(name => [name, parseWorkflow(readFileSync(new URL(name, directory), 'utf8'))]));
for (const [name, workflow] of workflows) test(`workflow ${name}: only guarded same-repository jobs can use agm2`, () => {
  checkRunners(workflow, name);
});

test('only docker, release-set and publish in ci.yml require a fixed hosted runner', () => {
  const fixture = (id, runner) => JSON.stringify({ on: 'push', jobs: { [id]: { 'runs-on': runner } } });
  for (const id of ['docker', 'release-set', 'publish']) {
    const hosted = fixture(id, 'ubuntu-latest');
    assert.doesNotThrow(() => runnerPolicy(hosted, 'ci.yml'));
    assert.throws(() => runnerPolicy(hosted, 'other.yml'), /exact fork-safe/);
    for (const runner of [GUARDED_RUNNER, ['self-hosted', 'agm2'], 'self-hosted', 'ubuntu-24.04']) {
      assert.throws(() => runnerPolicy(fixture(id, runner), 'ci.yml'), /must always run hosted/);
    }
  }
  for (const id of ['package', 'browser', 'extra']) {
    assert.throws(() => runnerPolicy(fixture(id, 'ubuntu-latest'), 'ci.yml'), /exact fork-safe/);
  }
});

test('workflow lint rejects alternate trigger syntax, unguarded labels and a bypass on an extra job', () => {
  const fixture = { on: { push: null }, jobs: { package: { 'runs-on': GUARDED_RUNNER } } };
  assert.doesNotThrow(() => runnerPolicy(JSON.stringify(fixture), 'fixture.yaml'));
  for (const on of ['pull_request_target', ['push', 'pull_request_target'], { pull_request_target: null }]) {
    assert.throws(() => runnerPolicy(JSON.stringify({ ...fixture, on }), 'fixture.yaml'), /pull_request_target is forbidden/);
  }
  for (const runner of ['self-hosted', ['self-hosted', 'agm2'], { group: 'agm2' },
    'ubuntu-latest', "${{ vars.JOEDESK_AGM2 == 'on' && 'self-hosted' || 'ubuntu-latest' }}"]) {
    assert.throws(() => runnerPolicy(JSON.stringify({ ...fixture,
      jobs: { ...fixture.jobs, extra: { 'runs-on': runner } } }), 'fixture.yaml'), /exact fork-safe/);
  }
  assert.throws(() => runnerPolicy('on: push\njobs: {}\njobs: {}\n', 'fixture.yaml'), /keys must be unique/);
});

test('runner expression stays hosted by default and for fork PRs even when opted in', () => {
  // The policy above accepts only this fixed expression, whose operators also
  // have JavaScript syntax. Evaluate its actual branches with fixture contexts.
  const evaluate = new Function('vars', 'github', 'fromJSON', `return (${GUARDED_RUNNER.slice(3, -2)});`);
  const repository = 'markus-barta/joedesk';
  for (const setting of [undefined, '', 'off', 'on']) {
    for (const event of ['push', 'workflow_dispatch', 'pull_request']) {
      for (const head of [repository, 'outside/fork', undefined]) {
        const github = { repository, event_name: event, event: {
          pull_request: head ? { head: { repo: { full_name: head } } } : { head: { repo: {} } },
        } };
        const expected = setting === 'on' && (event !== 'pull_request' || head === repository)
          ? ['self-hosted', 'agm2'] : 'ubuntu-latest';
        assert.deepEqual(evaluate({ JOEDESK_AGM2: setting }, github, JSON.parse), expected,
          `${setting ?? 'unset'} / ${event} / ${head ?? 'missing head'}`);
      }
    }
  }
  assert.deepEqual(evaluate({ JOEDESK_AGM2: 'on' }, { repository, event_name: 'push', event: {} }, JSON.parse), ['self-hosted', 'agm2']);
});

const ci = workflows.get('ci.yml'), nightly = workflows.get('results-nightly.yml');
const browser = ci.jobs.browser;
const runBrowser = "steps.paths.outputs.skip != 'true'";

test('Browser selection binds to required workflow names', () => {
  assert.equal(ci.name, 'ci', 'ci.yml: with-browser-lock.sh matches ci/browser to reject local overrides');
  assert.equal(nightly.name, 'results-nightly',
    'results-nightly.yml: with-browser-lock.sh matches results-nightly/results to reject local overrides');
});

test('CI actions are pinned and only the release publisher can write packages', () => {
  for (const [name, workflow] of workflows) {
    assert.deepEqual(workflow.permissions, { contents: 'read' }, name);
    for (const [id, job] of Object.entries(workflow.jobs)) {
      const publisher = name === 'ci.yml' && id === 'publish';
      assert.deepEqual(job.permissions, publisher ? { contents: 'read', packages: 'write' } : undefined, `${name}/${id}`);
      for (const step of job.steps) {
        if (step.uses) assert.match(step.uses, /^[\w.-]+\/[\w.-]+@[a-f0-9]{40}$/, `${name}/${id}: pin action to a full commit`);
      }
    }
  }
});

test('browser plan skips only verified server-only merge diffs, including both sides of renames', async t => {
  const checkout = browser.steps.find(step => step.id === 'checkout');
  assert.equal(checkout.if, "github.event_name == 'pull_request'");
  assert.equal(checkout.with['fetch-depth'], 2);
  assert.equal(checkout['continue-on-error'], true);
  assert.equal(browser.outputs.skip, "${{ steps.paths.outputs.skip || 'false' }}");
  const step = browser.steps.find(step => step.id === 'paths');
  const dir = scratch('joed-browser-paths-');
  t.after(() => discard(dir, 'browser plan test'));
  const server = ['server/storage.mjs', 'server/health.mjs'];
  const mixed = ['-public/joe/app.js', 'public/joe/app.css', 'server.mjs', 'server/new.mjs', 'server/read-model.mjs',
    'server/storage.mjs\nunknown', 'server/health.mjs\t', 'package.json', 'test/package-lock.json', '.github/workflows/ci.yml', 'time.mjs',
    'scripts/browser-p3.mjs', 'scripts/browser/board.mjs', 'scripts/with-browser-lock.sh', 'test/fixtures/some.mjs',
    'fixtures/valid.json', 'contracts/index.mjs', 'unknown'];
  // Import real two-parent merge commits in one pass. Every head starts
  // from the same base. Quoted paths preserve tabs and embedded newlines.
  const input = ['blob', 'mark :1', 'data 13', 'same contents'];
  let mark = 1;
  function commit(changes, ...parents) {
    const id = ':' + ++mark;
    input.push(`commit refs/heads/case-${mark}`, 'mark ' + id, 'committer CI <ci@example.test> 1700000000 +0000',
      'data 7', 'fixture', ...parents.map((p, i) => (i ? 'merge ' : 'from ') + p));
    for (const path of changes) input.push(path.startsWith('-') ? 'D ' + JSON.stringify(path.slice(1)) : 'M 100644 :1 ' + JSON.stringify(path));
    input.push('', 'get-mark ' + id);
    return id;
  }
  const parent = commit(['public/joe/app.js']);
  const cases = [server, [], [...server, 'server/account-store.mjs', 'server/fleet-audit.mjs'], ...mixed.map(path => [...server, path])];
  for (const changes of cases) {
    const head = commit(changes, parent);
    commit(changes, parent, head);
  }
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const [base, ...ids] = execFileSync('git', ['-c', 'fastimport.unpackLimit=0', 'fast-import', '--quiet'], {
    cwd: dir, input: input.join('\n') + '\n', encoding: 'utf8',
  }).trim().split('\n');
  assert.equal(ids.length, cases.length * 2);
  const merges = cases.map((_, i) => ({ head: ids[i * 2], merge: ids[i * 2 + 1] }));
  const [serverOnly, empty, allAllowed, ...others] = merges;
  const overrides = [{ CHECKOUT: 'failure' }, { BASE: '' }, { HEAD_SHA: base }, { GITHUB_SHA: '0'.repeat(40) },
    { GITHUB_EVENT_NAME: 'push' }, { GITHUB_EVENT_NAME: 'workflow_dispatch' }];
  const plans = [
    [serverOnly, true, 'server only'], [empty, false, 'empty'], [allAllowed, true, 'all allowed'],
    ...overrides.map(env => [serverOnly, false, JSON.stringify(env), env]),
    ...others.map((merge, i) => [merge, false, mixed[i]]),
  ];
  let n = 0;
  await checkCases(plans, async ([{ head, merge }, skip, label, env]) => {
    const temp = join(dir, `case-${++n}`), output = join(temp, 'outputs');
    mkdirSync(temp);
    writeFileSync(output, '');
    const result = await workflowShell(step.run, { ...process.env, RUNNER_TEMP: temp, GITHUB_OUTPUT: output, CHECKOUT: 'success',
      GITHUB_EVENT_NAME: 'pull_request', BASE: base, HEAD_SHA: head, GITHUB_SHA: merge, ...env }, dir);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(output, 'utf8'), skip ? 'skip=true\n' : '', label);
  });
});

test('release-set requires all three successful jobs and verifies the downloaded evidence at the workflow SHA', () => {
  const job = ci.jobs['release-set'];
  assert.equal(job['continue-on-error'], undefined);
  assert.deepEqual(job.needs, ['package', 'browser', 'docker']);
  assert.equal(job.if, "${{ !cancelled() && needs.package.result == 'success' && needs.browser.result == 'success' && needs.docker.result == 'success' }}");
  const download = job.steps.find(step => step.uses?.startsWith('actions/download-artifact@'));
  assert.deepEqual(download.with, { name: 'joedesk-oci-image', path: '${{ runner.temp }}/image-evidence' });
  const verify = job.steps.find(step => step.run?.includes('node scripts/release-set.mjs manifest'));
  assert.ok(verify.run.includes('"$RUNNER_TEMP/image-evidence/image-evidence.json" "$RUNNER_TEMP/release-set.json"'));
  assert.ok(verify.run.includes('node scripts/verify-release-set.mjs "$RUNNER_TEMP/release-set.json" --commit "$GITHUB_SHA"'));
  const upload = job.steps.find(step => step.uses?.startsWith('actions/upload-artifact@'));
  assert.equal(upload.with.name, 'joedesk-release-set');
  assert.deepEqual(upload.with.path.trim().split('\n'), ['${{ runner.temp }}/release-set.json', '${{ runner.temp }}/release-set.json.sha256']);
  assert.equal(upload.with['if-no-files-found'], 'error');
  assert.equal(upload.with['retention-days'], 90);
  for (const step of [download, verify, upload]) {
    assert.equal(step.if, undefined);
    assert.equal(step['continue-on-error'], undefined);
  }
  assert.ok(job.steps.indexOf(download) < job.steps.indexOf(verify) && job.steps.indexOf(verify) < job.steps.indexOf(upload));
});

test('release detection compares a merge with its first parent and requires both version and sequence to advance', async t => {
  const { docker } = ci.jobs, detect = docker.steps.find(step => step.id === 'release');
  const checkout = docker.steps.find(step => step.uses?.startsWith('actions/checkout@'));
  assert.equal(checkout.with['fetch-depth'], "${{ github.event_name == 'push' && 2 || 1 }}");
  assert.equal(docker.outputs.release_version, '${{ steps.release.outputs.version }}');
  const dir = scratch('joed-release-merge-');
  t.after(() => discard(dir, 'release merge fixture'));
  mkdirSync(join(dir, 'release'));
  copyFileSync(new URL('../release/versioning.mjs', import.meta.url), join(dir, 'release/versioning.mjs'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=CI', '-c', 'user.email=ci@example.test', ...args],
    { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q');
  function commit(release, ...parents) {
    writeFileSync(join(dir, 'release.json'), JSON.stringify(release));
    git('add', 'release.json');
    return git('commit-tree', git('write-tree'), '-m', 'fixture', ...parents.flatMap(id => ['-p', id]));
  }
  const prior = { version_scheme: 'inspr-calver-3', release_channel: 'stable', version: '261201000000.0.0', release_sequence: 90 };
  const next = { ...prior, version: '261202000000.0.0', release_sequence: 91 };
  const base = commit(prior), head = commit(next, base);
  for (const [current, parents, expected] of [
    [next, [base, head], `version=${next.version}\n`],
    [{ ...next, note: 'ordinary' }, [head], ''],
    [prior, [head], ''],
    [{ ...next, version: prior.version }, [base], ''],
    [{ ...prior, version: next.version }, [base], ''],
  ]) {
    const sha = commit(current, ...parents), output = join(dir, sha);
    const result = await workflowShell(detect.run, { ...process.env, GITHUB_SHA: sha, GITHUB_OUTPUT: output }, dir);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(output, 'utf8'), expected);
  }
});

test('only a new main push can publish the checked OCI artifact after release-set succeeds', () => {
  const { publish, docker } = ci.jobs;
  assert.deepEqual(publish.needs, ['docker', 'release-set']);
  assert.equal(publish.if, "github.event_name == 'push' && github.ref == 'refs/heads/main' && " +
    "github.repository == 'markus-barta/joedesk' && needs.docker.outputs.release_version != ''");
  const build = docker.steps.find(step => step.run?.includes('docker buildx build'));
  assert.equal(build.env.RELEASE_VERSION, docker.outputs.release_version);
  assert.ok(build.run.includes('--label "org.opencontainers.image.version=$RELEASE_VERSION"'));
  assert.ok(build.run.includes('--label "org.opencontainers.image.revision=$GITHUB_SHA"'));
  const [, download, login, push] = publish.steps;
  assert.equal(download.with.name, 'joedesk-oci-image');
  assert.match(login.uses, /^docker\/login-action@/);
  assert.deepEqual(login.with, { registry: 'ghcr.io', username: '${{ github.actor }}', password: '${{ secrets.GITHUB_TOKEN }}' });
  assert.equal(push.env.VERSION, '${{ needs.docker.outputs.release_version }}');
  assert.ok(push.run.includes('ghcr.io/markus-barta/joedesk:$VERSION'));
  assert.ok(push.run.includes('oci-archive:first.oci.tar'));
  assert.ok(push.run.includes('--preserve-digests'));
  assert.ok(push.run.includes('container-version put joe-board'));
});

test('browser is one required job and a server-only skip gates the suite without renaming the check', () => {
  assert.deepEqual(Object.keys(ci.jobs), ['package', 'browser', 'docker', 'release-set', 'publish']);
  assert.equal(browser.needs, undefined);
  assert.equal(browser.if, undefined);
  assert.equal(browser.strategy, undefined);
  assert.equal(ci.jobs['browser-plan'], undefined);
  assert.equal(ci.jobs['browser-shard'], undefined);
  assert.equal(ci.jobs['browser-final'], undefined);
  assert.equal(browser['timeout-minutes'], 60 + 70 + 5 + 15);
  const fallback = browser.steps.find(step => step.name === 'Check out the commit when the pull request parents are unavailable');
  assert.equal(fallback.if, "github.event_name != 'pull_request' || steps.checkout.outcome != 'success'");
  assert.equal(browser.steps.filter(step => step.shell?.includes('with-browser-lock.sh')).length, 1);
  const locked = browser.steps.find(step => step.shell?.includes('with-browser-lock.sh'));
  assert.equal(locked.shell, 'bash scripts/with-browser-lock.sh {0}');
  assert.equal(locked.if, runBrowser);
  assert.equal(locked['continue-on-error'], undefined);
  assert.equal(browser['continue-on-error'], undefined);
  assert.equal(browser.steps.find(step => step.uses?.startsWith('actions/setup-node@')).if, runBrowser);
  assert.equal(browser.steps.find(step => step.name === 'Resolve browser path').if, runBrowser);
  assert.equal(browser.steps.find(step => step.name === 'Install Google Chrome').if,
    `${runBrowser} && runner.environment == 'github-hosted'`);
  for (const name of ['joedesk-p3-screenshots', 'joedesk-p4-screenshots', 'joedesk-p5-screenshots', 'joedesk-p6a-screenshots']) {
    assert.equal(browser.steps.find(step => step.with?.name === name).if, `always() && ${runBrowser}`);
  }
  assert.equal(browser.steps.find(step => step.with?.name === 'joedesk-preview-capture').if,
    `always() && ${runBrowser} && steps.browser_phases.outputs.preview_ready == 'true'`);
  assert.equal(browser.steps.some(step => step.with?.name === 'joedesk-render-budgets'), false);
});

async function simulateBrowserStep(t, step, { event = 'push', fail = '' } = {}) {
  const dir = scratch('joed-workflow-phases-');
  t.after(() => discard(dir, 'workflow browser phases test'));
  const output = join(dir, 'commands');
  // Run the real workflow shell with only node/npm stubbed.
  const fake = `#!/bin/sh
printf '%s|%s|%s\\n' "$*" "$JOED_QA_DIR" "$TZ" >> "$JOED_PHASE_COMMANDS"
case "$*" in
  *"$JOED_FAIL_PHASE"*) if [ -n "$JOED_FAIL_PHASE" ]; then exit 7; fi ;;
esac
case "$1" in scripts/preview-capture.mjs) exit 2 ;; esac
`;
  for (const command of ['node', 'npm']) writeFileSync(join(dir, command), fake, { mode: 0o700 });
  const result = await workflowShell(step.run, {
    ...process.env, PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: dir, JOED_QA_ROOT: join(dir, 'qa'),
    GITHUB_EVENT_NAME: event, JOED_PHASE_COMMANDS: output, GITHUB_OUTPUT: join(dir, 'outputs'), JOED_FAIL_PHASE: fail,
  });
  return { result, dir, outputs: existsSync(join(dir, 'outputs')) ? readFileSync(join(dir, 'outputs'), 'utf8') : '',
    commands: readFileSync(output, 'utf8').trim().split('\n').map(line => line.split('|')) };
}

test('JOED-180 budget: CI retains every run and sizes all seven locked phases for push and dispatch work', () => {
  assert.equal(ci.concurrency, undefined, 'workflow concurrency must not replace pending PR runs');
  for (const job of Object.values(ci.jobs)) assert.equal(job.concurrency, undefined);
  const steps = browser.steps.filter(step => /scripts\/(?:browser-p[3456]|browser\/signed-out-pages|preview-capture(?:-ci)?)\.mjs|npm run test:results/.test(step.run ?? ''));
  assert.equal(steps.length, 1, 'no browser execution outside the combined step');
  assert.equal(steps[0].shell, 'bash scripts/with-browser-lock.sh {0}');
  assert.equal(browser.steps.filter(step => step.shell?.includes('with-browser-lock.sh')).length, 1);
  for (const script of ['browser-p3', 'browser/signed-out-pages', 'browser-p5', 'browser-p6', 'preview-capture', 'preview-capture-ci']) {
    assert.ok(steps[0].run.includes(`scripts/${script}.mjs`));
  }
  assert.equal(browser['timeout-minutes'], 60 + 70 + 5 + 15);
});

test('combined browser step preserves all phase arguments, Results zone plans and QA directories for each event', async t => {
  const step = browser.steps.find(step => step.shell?.includes('with-browser-lock.sh'));
  assert.equal(step.env.JOED_QA_ROOT, '${{ runner.temp }}/joedesk-qa');
  const artifact = browser.steps.find(step => step.with?.name === 'joedesk-p4-screenshots');
  assert.equal(artifact.if, `always() && ${runBrowser}`);
  assert.equal(artifact.with.path, '${{ runner.temp }}/joedesk-qa/p4');
  await checkCases(['push', 'pull_request', 'workflow_dispatch'], async event => {
    const { result, dir, commands } = await simulateBrowserStep(t, step, { event });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(commands.length, 7, 'all browser phases execute inside the one shell');
    assert.equal(commands[0][0], `scripts/browser-p3.mjs ${event === 'pull_request' ? '--subset' : '--full'}`);
    assert.equal(commands[0][1], join(dir, 'qa/p3'));
    assert.deepEqual(commands[1], [`scripts/browser/signed-out-pages.mjs ${event === 'pull_request' ? '--subset' : '--full --parallel 4'}`, '', 'UTC']);
    assert.equal(commands[2][1], join(dir, 'qa/p4'));
    assert.ok(commands[2][0].startsWith('run test:results -- '));
    assert.deepEqual(parseResultsGateArgs(commands[2][0].split(' ').slice(3)),
      [{ timeZone: 'Europe/Vienna', mode: 'full' }, { timeZone: 'UTC', mode: 'subset' }, { timeZone: 'America/New_York', mode: 'subset' }],
      `${event}: JOED-192 one Results plan for every event`);
    assert.deepEqual(commands[3], ['scripts/browser-p5.mjs', join(dir, 'qa/p5'), 'UTC']);
    assert.match(commands[4][0], /^scripts\/preview-capture.mjs --base-url http:\/\/127.0.0.1:1\/joe\/ --out /);
    assert.deepEqual(commands[5], [`scripts/preview-capture-ci.mjs ${dir}/joedesk-preview-capture/proxy ${dir}/joedesk-preview-capture/actor`, '', 'UTC']);
    assert.deepEqual(commands[6], ['scripts/browser-p6.mjs', join(dir, 'qa/p6a'), 'UTC']);
  });
});

test('JOED-179 signed-out: empty and unknown events default to --full', async t => {
  await checkCases(['', 'unknown_event'], async event => {
    const { result, commands } = await simulateBrowserStep(t, browser.steps.find(step => step.shell?.includes('with-browser-lock.sh')), { event });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(commands[0][0], 'scripts/browser-p3.mjs --full');
    assert.equal(commands[1][0], 'scripts/browser/signed-out-pages.mjs --full --parallel 4');
    assert.deepEqual(parseResultsGateArgs(commands[2][0].split(' ').slice(3)),
      [{ timeZone: 'Europe/Vienna', mode: 'full' }, { timeZone: 'UTC', mode: 'subset' }, { timeZone: 'America/New_York', mode: 'subset' }],
      `${event || 'empty'} event: JOED-192 Results plan`);
  });
});

test('combined step retains failures, runs Results/Settings after earlier failures and gates previews/carry-overs', async t => {
  const step = browser.steps.find(step => step.id === 'browser_phases');
  await checkCases([['browser-p3.mjs', 4], ['browser/signed-out-pages.mjs', 4], ['run test:results', 4], ['browser-p5.mjs', 4],
    ['preview-capture.mjs', 5], ['preview-capture-ci.mjs', 6], ['browser-p6.mjs', 7]], async ([fail, count]) => {
    const { result, commands, outputs } = await simulateBrowserStep(t, step, { fail });
    assert.notEqual(result.status, 0, fail);
    assert.equal(commands.length, count, `${fail}: subsequent phases follow the previous failure policy`);
    assert.equal(outputs, fail === 'browser-p6.mjs' ? 'preview_ready=true\n' : '', 'completed previews survive carry-over failure');
  });
});

test('CI preserves push/PR triggers, offers manual dispatch and keeps host package installation hosted-only', t => {
  assert.deepEqual(ci.on, { push: { branches: ['main'] }, pull_request: null, workflow_dispatch: null });
  const dir = scratch('joed-workflow-env-');
  t.after(() => discard(dir, 'workflow environment test'));
  for (const [id, job] of Object.entries(ci.jobs)) {
    const first = job.steps[0], output = join(dir, id);
    assert.equal(first.name, 'Keep temporary files under RUNNER_TEMP');
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', first.run], {
      encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: dir, GITHUB_ENV: output },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(output, 'utf8'), `TMPDIR=${dir}\nTMP=${dir}\nTEMP=${dir}\nNPM_CONFIG_CACHE=${dir}/npm-cache\n`);
    const checkouts = job.steps.filter(step => step.uses?.startsWith('actions/checkout@'));
    if (id === 'publish') assert.equal(checkouts.length, 0, 'the publisher only needs the verified artifact');
    else assert.ok(checkouts.length, `${id}: checkout required`);
    for (const step of checkouts) {
      assert.equal(step.with.clean, true, `${id}: clean checkout required`);
      assert.equal(step.with['persist-credentials'], false, `${id}: checkout must not persist credentials`);
    }
    for (const step of job.steps) {
      if (/\bsudo\b|\bapt(?:-get)?\b/.test(step.run ?? '')) {
        assert.equal(step.if, "steps.paths.outputs.skip != 'true' && runner.environment == 'github-hosted'", `${id}: host package installation must be hosted-only`);
      }
      assert.doesNotMatch(step.run ?? '', /\bnpm\s+(?:i|install)\b[^\n]*(?:--global\b|(?:^|\s)-g\b)/);
      assert.doesNotMatch(step.run ?? '', /\/tmp\//, `${id}: use RUNNER_TEMP for temporary files`);
      assert.equal(step.env?.BROWSER_PATH, undefined, `${id}: browser path must be inherited from GITHUB_ENV`);
    }
  }
});

const browserStep = browser.steps.find(step => step.name === 'Resolve browser path');
test('browser resolution prefers executable BROWSER_PATH, falls back to PATH and keeps the hosted path without launching it', t => {
  assert.ok(browserStep, 'early browser resolution step required');
  assert.equal(browserStep.env.RUNNER_KIND, '${{ runner.environment }}');
  assert.ok(browser.steps.indexOf(browserStep) < browser.steps.findIndex(step => step.run?.includes('scripts/browser-p3.mjs')));
  const bash = spawnSync('bash', ['--noprofile', '--norc', '-c', 'command -v bash'], { encoding: 'utf8' });
  assert.equal(bash.status, 0, bash.stderr);
  const root = scratch('joed-workflow-browser-');
  t.after(() => discard(root, 'workflow browser resolution test'));
  let index = 0;
  for (const [kind, installed, expected, configuredMode] of [
    ['github-hosted', ['chromium'], '/usr/bin/google-chrome'],
    ['github-hosted', ['chromium'], '/usr/bin/google-chrome', 0o700],
    ['self-hosted', ['chromium', 'chromium-browser', 'google-chrome'], 'chromium'],
    ['self-hosted', ['chromium-browser', 'google-chrome'], 'chromium-browser'],
    ['self-hosted', ['google-chrome'], 'google-chrome'],
    ['self-hosted', [], null],
    ['self-hosted', ['chromium'], 'configured browser', 0o700],
    ['self-hosted', [], 'configured browser', 0o700],
    ['self-hosted', ['chromium'], 'chromium', 0o600],
    ['self-hosted', [], null, 0o600],
  ]) {
    const dir = join(root, String(++index));
    mkdirSync(dir);
    const output = join(dir, 'github-output');
    // Keep lookup isolated from host browsers while resolving bash from PATH.
    symlinkSync(bash.stdout.trim(), join(dir, 'bash'));
    for (const binary of installed) writeFileSync(join(dir, binary), '#!/bin/sh\nexit 99\n', { mode: 0o700 });
    const configuredPath = configuredMode === undefined ? '' : join(dir, 'configured browser');
    if (configuredPath) writeFileSync(configuredPath, '#!/bin/sh\nexit 99\n', { mode: configuredMode });
    const result = spawnSync('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', browserStep.run], {
      encoding: 'utf8', env: { ...process.env, PATH: dir, BROWSER_PATH: configuredPath, RUNNER_KIND: kind, GITHUB_ENV: output },
    });
    assert.equal(result.status, expected ? 0 : 1, result.stderr);
    if (expected) assert.equal(readFileSync(output, 'utf8'), `BROWSER_PATH=${kind === 'github-hosted' ? expected : join(dir, expected)}\n`);
    else {
      assert.match(result.stdout, /::error::No browser found/);
      assert.ok(!existsSync(output), 'a missing browser must not export an empty path');
    }
  }
});

test('docker independently builds both OCI exports and verifies the evidence before upload', () => {
  const job = ci.jobs.docker;
  assert.equal(job.needs, undefined);
  assert.equal(job.if, undefined);
  assert.equal(job['continue-on-error'], undefined);
  const build = job.steps.find(step => step.run?.includes('docker buildx build'));
  const verify = job.steps.find(step => step.run?.includes('node scripts/release-set.mjs image-evidence'));
  const upload = job.steps.find(step => step.uses?.startsWith('actions/upload-artifact@'));
  for (const step of [build, verify, upload]) {
    assert.equal(step.if, undefined);
    assert.equal(step['continue-on-error'], undefined);
  }
  assert.ok(job.steps.indexOf(build) < job.steps.indexOf(verify) && job.steps.indexOf(verify) < job.steps.indexOf(upload));
  assert.ok(build.run.includes('for build in first repeat'));
  for (const flag of ['--platform linux/amd64', '--no-cache', '--push=false', '--sbom=true', '--provenance=mode=max', 'type=oci', 'rewrite-timestamp=true']) {
    assert.ok(build.run.includes(flag), flag);
  }
  assert.ok(verify.run.includes('"$RUNNER_TEMP/first.oci" "$RUNNER_TEMP/repeat.oci" "$RUNNER_TEMP/image-evidence.json"'));
  assert.equal(upload.with.name, 'joedesk-oci-image');
  assert.equal(upload.with['if-no-files-found'], 'error');
  assert.equal(upload.with['retention-days'], 90);
});

test('Docker commands avoid privileged builds and host networking; self-hosted builder setup requires a rootless daemon', t => {
  const steps = ci.jobs.docker.steps;
  const preflight = steps.find(step => step.name === 'Require rootless Docker on the self-hosted runner');
  assert.ok(preflight);
  assert.equal(preflight.if, "runner.environment == 'self-hosted'");
  assert.ok(steps.indexOf(preflight) < steps.findIndex(step => step.uses?.startsWith('docker/setup-buildx-action@')));
  for (const step of steps) assert.doesNotMatch(step.run ?? '', /--privileged\b|--network(?:=|\s+)host\b|--allow(?:=|\s+)(?:security\.insecure|network\.host)/);
  const dir = scratch('joed-workflow-docker-');
  t.after(() => discard(dir, 'workflow Docker preflight test'));
  // Fake only `docker info`; no daemon or container is started by this test.
  const docker = join(dir, 'docker');
  for (const [security, expected] of [[['name=rootless', 'name=seccomp,profile=builtin'], 0], [['name=seccomp,profile=builtin'], 1]]) {
    writeFileSync(docker, `#!/bin/sh\nprintf '%s\\n' '${JSON.stringify(security)}'\n`, { mode: 0o700 });
    const result = spawnSync('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', preflight.run], {
      encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
    });
    assert.equal(result.status, expected, result.stderr);
    if (expected) assert.match(result.stderr, /requires a rootless Docker daemon/);
  }
});

test('JOED-192 nightly: the full 3-timezone Results suite runs once a night on agm2 only, locked, keeping its screenshots', () => {
  assert.deepEqual(Object.keys(nightly.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.equal(nightly.on.schedule.length, 1, 'exactly one nightly run');
  const [minute, hour, ...rest] = nightly.on.schedule[0].cron.split(' ');
  assert.match(minute, /^(?:[0-5]?\d)$/);
  assert.match(hour, /^(?:[01]?\d|2[0-3])$/);
  assert.ok(Number.isSafeInteger(nightly.jobs.results['timeout-minutes']) && nightly.jobs.results['timeout-minutes'] > 0);
  assert.deepEqual(rest, ['*', '*', '*'], 'daily');
  // The only recurring agm2 constraint is the HNET-433 quiet window, 02:10-04:45
  // UTC. Both the start and the worst-case end (start + timeout) stay outside it.
  const start = Number(hour) * 60 + Number(minute), end = start + nightly.jobs.results['timeout-minutes'];
  const quiet = [2 * 60 + 10, 4 * 60 + 45];
  const inQuiet = t => { const m = ((t % 1440) + 1440) % 1440; return m >= quiet[0] && m < quiet[1]; };
  for (let t = start; t <= end; t++) assert.ok(!inQuiet(t), `minute ${t % 1440} UTC of the run lies in the agm2 quiet window`);
  assert.deepEqual(nightly.permissions, { contents: 'read' });
  assert.equal(Object.keys(nightly.jobs).length, 1);
  const job = nightly.jobs.results;
  assert.equal(job.if, "vars.JOEDESK_AGM2 == 'on'", 'never falls back to a GitHub-hosted runner');
  // The hold check runs first, fails closed when the hold state is unreadable,
  // and every later step (artifact included) runs only when it found no hold.
  const [hold, ...later] = job.steps;
  assert.equal(hold.id, 'hold');
  assert.match(hold.run, /exit 1/);
  assert.match(hold.run, /skipped: quiet window/);
  assert.equal(hold.env.HOLD_DIR, '/run/agm-hold', 'the DEVOPS runner-readable mirror of HOLD-ALL (AGM-303)');
  for (const step of later) assert.match(step.if ?? '', /steps\.hold\.outputs\.skip == 'false'/, `${step.name ?? step.uses}: gated on the hold check`);
  const locked = job.steps.filter(step => step.shell === 'bash scripts/with-browser-lock.sh {0}');
  assert.equal(locked.length, 1);
  assert.equal(locked[0].run.trim(), 'JOED_QA_DIR="$JOED_QA_ROOT/p4" npm run test:results -- UTC Europe/Vienna America/New_York');
  assert.deepEqual(parseResultsGateArgs(['UTC', 'Europe/Vienna', 'America/New_York']),
    ['UTC', 'Europe/Vienna', 'America/New_York'].map(timeZone => ({ timeZone, mode: 'full' })));
  assert.equal(locked[0].env.JOED_QA_ROOT, '${{ runner.temp }}/joedesk-qa');
  const keep = job.steps.find(step => step.with?.name === 'joedesk-results-nightly-screenshots');
  assert.equal(keep.if, "always() && steps.hold.outputs.skip == 'false'");
  assert.equal(keep.with.path, '${{ runner.temp }}/joedesk-qa/p4');
  assert.ok(job.steps.every(step => !/\bsudo\b|\bapt(?:-get)?\b/.test(step.run ?? '')), 'no host package installation');
});

test('JOED-192 hold contract (AGM-303): held unless SYNCED is fresh and HOLD-ALL absent; HOLD-ALL skips, unconfirmed fails', async t => {
  const hold = nightly.jobs.results.steps[0];
  const root = scratch('joed192-hold-');
  t.after(() => discard(root, 'JOED-192 hold contract test'));
  // Portable stand-ins for the GNU forms the step uses on the Linux runner
  // (`date -u +%s`, `date -u -d STAMP +%s`, `stat -c %s|%Y FILE`), so the test
  // runs the YAML shell unchanged on macOS too. A fixed clock makes the 30 s /
  // -5 s bounds exact; FAKE_HOLD_ON_DATE creates HOLD-ALL while SYNCED is read.
  const bin = join(root, 'bin'); mkdirSync(bin);
  const node = JSON.stringify(process.execPath);
  const gnuDate = spawnSync('date', ['--version'], { encoding: 'utf8' }).stdout?.includes('GNU coreutils');
  writeFileSync(join(bin, 'date'), `#!/bin/sh
if [ -n "$FAKE_HOLD_ON_DATE" ]; then : > "$FAKE_HOLD_ON_DATE"; fi
if [ "$*" = "-u +%s" ]; then echo "$FAKE_NOW"; exit 0; fi
if [ "$1" = "-u" ] && [ "$2" = "-d" ] && [ "$4" = "+%s" ] && [ $# -eq 4 ]; then
  if [ -n "$DATE_PATH" ]; then PATH="$DATE_PATH" exec date "$@"; fi
  exec ${node} -e 'const t = Date.parse(process.argv[1]); if (!Number.isFinite(t)) process.exit(1); console.log(Math.floor(t / 1000))' "$3"
fi
echo "unexpected date $*" >&2; exit 2
`, { mode: 0o700 });
  // Use the runner's real stat on Linux. Only other hosts need a Node
  // process for each GNU stat call to read the fixture's size and mtime.
  if (process.platform !== 'linux') writeFileSync(join(bin, 'stat'), `#!/bin/sh
if [ "$1" = "-c" ] && [ $# -eq 3 ]; then
  exec ${node} -e 'const s = require("fs").statSync(process.argv[2]); console.log(process.argv[1] === "%s" ? s.size : process.argv[1] === "%Y" ? Math.floor(s.mtimeMs / 1000) : (process.exit(2), 0))' "$2" "$3"
fi
echo "unexpected stat $*" >&2; exit 2
`, { mode: 0o700 });
  const NOW = Date.parse('2026-10-19T16:00:00Z') / 1000;
  const iso = (offset, zone = 'Z') => new Date((NOW + offset) * 1000).toISOString().replace(/\.\d+Z$/, zone);
  let n = 0;
  const run = async ({ holdAll, synced, mtime = 0, holdOnDate = false }) => {
    const dir = join(root, `case-${++n}`), files = join(root, `out-${n}`);
    mkdirSync(dir); mkdirSync(files);
    if (holdAll !== undefined) writeFileSync(join(dir, 'HOLD-ALL'), holdAll);
    if (synced !== undefined) {
      writeFileSync(join(dir, 'SYNCED'), synced);
      utimesSync(join(dir, 'SYNCED'), NOW + mtime, NOW + mtime);
    }
    writeFileSync(join(files, 'output'), ''); writeFileSync(join(files, 'summary'), '');
    const result = await workflowShell(hold.run, {
      PATH: `${bin}:${process.env.PATH}`, FAKE_NOW: String(NOW), HOLD_DIR: dir,
      ...(gnuDate ? { DATE_PATH: process.env.PATH } : {}),
      ...(holdOnDate ? { FAKE_HOLD_ON_DATE: join(dir, 'HOLD-ALL') } : {}),
      GITHUB_OUTPUT: join(files, 'output'), GITHUB_STEP_SUMMARY: join(files, 'summary'),
    });
    return { status: result.status, output: readFileSync(join(files, 'output'), 'utf8'), log: result.stdout + result.stderr };
  };
  const cases = [];
  const add = (args, status, output, name) => cases.push({ args, status, output, name });
  // Not held: fresh SYNCED (content and mtime, Z or +00:00, newline or not), no HOLD-ALL.
  for (const [name, args] of Object.entries({
    'fresh Z': { synced: `${iso(-3)}\n`, mtime: -3 },
    'fresh +00:00': { synced: `${iso(-3, '+00:00')}\n`, mtime: -3 },
    'fresh with fraction, no newline': { synced: new Date((NOW - 3) * 1000).toISOString(), mtime: -3 },
    'age 29 s (inside)': { synced: `${iso(-29)}\n`, mtime: -29 },
    'skew -5 s (inside)': { synced: `${iso(5)}\n`, mtime: 5 },
  })) add(args, 0, 'skip=false\n', name);
  // HOLD-ALL present is always held, with or without a reason, fresh or not.
  for (const holdAll of ['', 'quiet window HNET-433\n', '::error::forged\nsecond line\n']) {
    for (const synced of [`${iso(-3)}\n`, undefined]) {
      add({ holdAll, synced, mtime: -3 }, 0, 'skip=true\n', `HOLD-ALL ${JSON.stringify(holdAll)}`);
    }
  }
  // HOLD-ALL set while SYNCED is read: the second check still skips.
  add({ synced: `${iso(-3)}\n`, mtime: -3, holdOnDate: true }, 0, 'skip=true\n', 'HOLD-ALL appears mid-step');
  // Unconfirmed hold state fails red and never reports skip=false.
  for (const [name, args] of Object.entries({
    'SYNCED missing': {},
    'age 30 s (boundary)': { synced: `${iso(-30)}\n`, mtime: -30 },
    'mtime stale': { synced: `${iso(-3)}\n`, mtime: -45 },
    'mtime in the future': { synced: `${iso(-3)}\n`, mtime: 60 },
    'skew -6 s (outside)': { synced: `${iso(6)}\n`, mtime: 6 },
    'content stale': { synced: `${iso(-120)}\n`, mtime: -3 },
    'content in the future': { synced: `${iso(120)}\n`, mtime: -3 },
    'garbled': { synced: 'yesterday\n', mtime: -3 },
    'empty': { synced: '', mtime: -3 },
    'non-UTC offset': { synced: `${iso(-3, '+01:00')}\n`, mtime: -3 },
    'fresh line then garbage': { synced: `${iso(-3)}\ngarbage\n`, mtime: -3 },
    'two newlines': { synced: `${iso(-3)}\n\n`, mtime: -3 },
    'embedded carriage return': { synced: `${iso(-3)}\r\n`, mtime: -3 },
    'oversized': { synced: `${iso(-3)}${' '.repeat(80)}\n`, mtime: -3 },
    'embedded NUL': { synced: `${iso(-3).slice(0, 10)}\0${iso(-3).slice(10)}\n`, mtime: -3 },
    'trailing NUL': { synced: `${iso(-3)}\0\n`, mtime: -3 },
  })) add(args, 1, '', name);
  await checkCases(cases, async ({ args, status, output, name }) => {
    const r = await run(args);
    assert.equal(r.status, status, `${name}: exit`); assert.equal(r.output, output, `${name}: step output`);
    if (status === 1) assert.match(r.log, /::error::agm2 hold state not confirmed/, name);
    else assert.doesNotMatch(r.log, /^::error::/m, 'a reason cannot start a workflow command');
  });
});
