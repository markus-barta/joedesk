import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { parseResultsGateArgs } from '../scripts/results-gate-plan.mjs';
// Both lightweight suites join the existing contracts/CI path.
import './results-gate.mjs';
import './browser-lock.mjs';

const GUARDED_RUNNER = '${{ (vars.JOEDESK_AGM2 == \'on\' && (github.event_name != \'pull_request\' || github.event.pull_request.head.repo.full_name == github.repository)) && fromJSON(\'["self-hosted","agm2"]\') || \'ubuntu-latest\' }}';
const directory = new URL('../.github/workflows/', import.meta.url);
const files = readdirSync(directory).filter(name => /\.ya?ml$/i.test(name)).sort();
assert.ok(files.length, 'At least one workflow must be checked');

function runnerPolicy(source, name) {
  const workflow = parse(source, { version: '1.2', uniqueKeys: true });
  assert.ok(workflow && typeof workflow === 'object' && !Array.isArray(workflow), `${name}: workflow mapping required`);
  const triggers = typeof workflow.on === 'string' ? [workflow.on] :
    Array.isArray(workflow.on) ? workflow.on : Object.keys(workflow.on ?? {});
  assert.ok(!triggers.includes('pull_request_target'), `${name}: pull_request_target is forbidden`);
  assert.ok(workflow.jobs && Object.keys(workflow.jobs).length, `${name}: jobs required`);
  for (const [id, job] of Object.entries(workflow.jobs)) {
    assert.equal(job['runs-on'], GUARDED_RUNNER, `${name}/${id}: exact fork-safe, opt-in runner expression required`);
    const labels = Array.isArray(job['runs-on']) ? job['runs-on'] : [job['runs-on']];
    assert.ok(!labels.includes('self-hosted'), `${name}/${id}: unguarded self-hosted label is forbidden`);
  }
  return workflow;
}

const workflows = new Map(files.map(name => [name, readFileSync(new URL(name, directory), 'utf8')]));
for (const [name, source] of workflows) test(`workflow ${name}: every job uses the opt-in same-repository guard`, () => {
  runnerPolicy(source, name);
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

const ci = parse(workflows.get('ci.yml'));
const plan = ci.jobs['browser-plan'];
const shards = ci.jobs['browser-shard'];
const final = ci.jobs['browser-final'];
const exclusive = 'bash scripts/with-browser-lock.sh {0}';
const shared = 'bash scripts/with-browser-lock.sh --shared {0}';

test('browser plan skips only verified server-only merge diffs, including both sides of renames', t => {
  const checkout = plan.steps.find(step => step.id === 'checkout');
  assert.equal(checkout.with['fetch-depth'], 2);
  assert.equal(checkout['continue-on-error'], true);
  assert.equal(plan.outputs.skip, "${{ steps.paths.outputs.skip || 'false' }}");
  const step = plan.steps.find(step => step.id === 'paths');
  const dir = scratch('joed-browser-paths-');
  t.after(() => discard(dir, 'browser plan test'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=CI', '-c', 'user.email=ci@example.test', ...args],
    { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q');
  const commit = (...parents) => git('commit-tree', git('write-tree'), '-m', 'fixture', ...parents.flatMap(p => ['-p', p]));
  const add = name => {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), 'same contents');
    git('add', '--', name);
  };
  add('public/joe/app.js');
  const base = commit();
  const output = join(dir, 'outputs');
  function skipped(changes, overrides = {}) {
    git('read-tree', base);
    for (const path of changes) {
      if (path === '-public/joe/app.js') git('update-index', '--force-remove', path.slice(1));
      else add(path);
    }
    const head = commit(base);
    const merge = commit(base, head);
    writeFileSync(output, '');
    const result = spawnSync('bash', ['-eo', 'pipefail', '-c', step.run], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: dir, GITHUB_OUTPUT: output, CHECKOUT: 'success',
        GITHUB_EVENT_NAME: 'pull_request', BASE: base, HEAD_SHA: head, GITHUB_SHA: merge, ...overrides },
    });
    assert.equal(result.status, 0, result.stderr);
    return readFileSync(output, 'utf8') === 'skip=true\n';
  }
  const server = ['server/storage.mjs', 'server/health.mjs'];
  assert.equal(skipped(server), true);
  assert.equal(skipped([]), false);
  for (const overrides of [{ CHECKOUT: 'failure' }, { BASE: '' }, { HEAD_SHA: base }, { GITHUB_SHA: '0'.repeat(40) },
    { GITHUB_EVENT_NAME: 'push' }, { GITHUB_EVENT_NAME: 'workflow_dispatch' }]) {
    assert.equal(skipped(server, overrides), false);
  }
  for (const path of ['-public/joe/app.js', 'public/joe/app.css', 'server.mjs', 'server/new.mjs', 'server/read-model.mjs',
    'server/storage.mjs\nunknown', 'package.json', 'test/package-lock.json', '.github/workflows/ci.yml', 'time.mjs',
    'scripts/browser-p3.mjs', 'scripts/browser/board.mjs', 'scripts/with-browser-lock.sh', 'test/fixtures/some.mjs',
    'fixtures/valid.json', 'contracts/index.mjs', 'unknown']) {
    assert.equal(skipped([...server, path]), false, path);
  }
});

test('browser aggregate accepts exactly the planned skip or all green checks', () => {
  const job = ci.jobs.browser;
  assert.equal(job.if, 'always()');
  assert.deepEqual(job.needs, ['browser-plan', 'browser-shard', 'browser-final']);
  assert.deepEqual(ci.jobs['release-set'].needs, ['package', 'browser', 'docker']);
  assert.equal(shards.needs, 'browser-plan');
  assert.equal(shards.if, "needs.browser-plan.outputs.skip != 'true'");
  assert.deepEqual(final.needs, ['browser-plan', 'browser-shard']);
  assert.match(final.if, /!cancelled\(\).*needs\.browser-plan\.outputs\.skip != 'true'/);
  const step = job.steps.at(-1);
  for (const [PLAN, SKIP, SHARDS, FINAL, pass] of [
    ['success', 'false', 'success', 'success', true], ['success', 'true', 'skipped', 'skipped', true],
    ['success', 'true', 'failure', 'skipped'], ['failure', 'true', 'skipped', 'skipped'],
    ['success', 'false', 'skipped', 'skipped'], ['success', 'false', 'cancelled', 'success'],
    ['success', 'false', 'failure', 'success'], ['success', 'false', 'success', 'failure'],
    ['success', 'false', 'success', 'skipped'], ['cancelled', '', 'skipped', 'skipped'],
  ]) {
    const { status } = spawnSync('bash', ['-ec', step.run], { env: { PLAN, SKIP, SHARDS, FINAL } });
    assert.equal(status, pass ? 0 : 1, [PLAN, SKIP, SHARDS, FINAL].join('/'));
  }
});

function simulateBrowserStep(t, step, { event = 'push', fail = '', shardResult = 'success' } = {}) {
  const dir = scratch('joed-workflow-phases-');
  t.after(() => discard(dir, 'workflow browser phases test'));
  const output = join(dir, 'commands');
  // Run the real workflow shell with only node/npm stubbed.
  const fake = `#!/bin/sh
printf '%s|%s|%s|%s|%s\\n' "$*" "$JOED_QA_DIR" "$TZ" "$JOED_P3_ONLY" "$JOED_P4_ONLY" >> "$JOED_PHASE_COMMANDS"
case "$*" in
  *"$JOED_FAIL_PHASE"*) if [ -n "$JOED_FAIL_PHASE" ]; then exit 7; fi ;;
esac
case "$1" in scripts/preview-capture.mjs) exit 2 ;; esac
`;
  for (const command of ['node', 'npm']) writeFileSync(join(dir, command), fake, { mode: 0o700 });
  const result = spawnSync('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', step.run], {
    encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: dir,
      JOED_QA_ROOT: join(dir, 'joedesk-qa'), GITHUB_EVENT_NAME: event, JOED_PHASE_COMMANDS: output, GITHUB_OUTPUT: join(dir, 'outputs'),
      SHARDS: shardResult, JOED_FAIL_PHASE: fail, JOED_P3_ONLY: '', JOED_P4_ONLY: '' },
  });
  return { result, dir, outputs: existsSync(join(dir, 'outputs')) ? readFileSync(join(dir, 'outputs'), 'utf8') : '',
    commands: readFileSync(output, 'utf8').trim().split('\n').map(line => line.split('|')) };
}

test('CI shards keep every run, execute each functional suite once and retain their own screenshots on failure', t => {
  assert.equal(ci.concurrency, undefined);
  for (const job of Object.values(ci.jobs)) assert.equal(job.concurrency, undefined);
  assert.equal(shards.strategy['fail-fast'], false);
  assert.equal(shards.strategy['max-parallel'], 3);
  assert.deepEqual(shards.strategy.matrix.shard, ['signed-out', 'board', 'results', 'settings']);
  const phases = shards.steps.filter(step => step.shell?.includes('with-browser-lock.sh'));
  assert.equal(phases.length, 5);
  for (const event of ['push', 'pull_request', 'workflow_dispatch', '', 'unknown_event']) {
    for (const shard of shards.strategy.matrix.shard) {
      const subset = event === 'pull_request';
      const condition = `matrix.shard == '${shard}'` + (shard === 'signed-out'
        ? ` && github.event_name ${subset ? '==' : '!='} 'pull_request'` : '');
      const selected = phases.filter(step => step.if === condition);
      assert.equal(selected.length, 1, `${event} / ${shard}`);
      const [step] = selected;
      assert.equal(step.shell, shard === 'signed-out' && !subset ? exclusive : shared);
      const { result, dir, commands } = simulateBrowserStep(t, step, { event });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(commands.length, 1);
      const [[command, qa, zone]] = commands;
      if (shard === 'signed-out') {
        assert.equal(command, `scripts/browser/signed-out-pages.mjs ${subset ? '--subset' : '--full --parallel 4'}`);
        assert.equal(zone, 'UTC');
        continue;
      }
      const subdir = { board: 'p3', results: 'p4', settings: 'p5' }[shard];
      assert.equal(qa, join(dir, 'joedesk-qa', subdir));
      if (shard === 'settings') {
        assert.equal(command, 'scripts/browser-p5.mjs');
        assert.equal(zone, 'UTC');
      } else {
        assert.equal(step.env.JOED_QA_ROOT, '${{ runner.temp }}/joedesk-qa');
        assert.equal(step.env.JOED_DEFER_BUDGET, '1');
        if (shard === 'board') assert.equal(command, `scripts/browser-p3.mjs ${subset ? '--subset' : '--full'}`);
        else {
          assert.ok(command.startsWith('run test:results -- '));
          assert.deepEqual(parseResultsGateArgs(command.split(' ').slice(3)),
            [{ timeZone: 'Europe/Vienna', mode: 'full' }, { timeZone: 'UTC', mode: 'subset' }, { timeZone: 'America/New_York', mode: 'subset' }]);
        }
      }
      const artifact = shards.steps.find(step => step.with?.name === `joedesk-${subdir}-screenshots`);
      assert.equal(artifact.if, `always() && matrix.shard == '${shard}'`);
      assert.equal(artifact.with.path, '${{ runner.temp }}/joedesk-qa/' + subdir);
    }
  }
});

test('exclusive final phase collects both budgets and gates previews and carry-overs on all preceding checks', t => {
  const step = final.steps.find(step => step.id === 'browser_phases');
  assert.equal(step.shell, exclusive);
  assert.equal(step.env.JOED_QA_ROOT, '${{ runner.temp }}/joedesk-qa');
  assert.equal(step.env.JOED_DEFER_BUDGET, '0');
  assert.equal(step.env.SHARDS, '${{ needs.browser-shard.result }}');
  const { result, dir, commands } = simulateBrowserStep(t, step);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(commands.length, 5);
  assert.deepEqual(commands[0].slice(0, 2), ['scripts/browser-p3.mjs', join(dir, 'joedesk-qa/budgets/p3')]);
  assert.deepEqual(commands[0].slice(3), ['budget', '']);
  assert.deepEqual(commands[1], ['scripts/browser-p4.mjs', join(dir, 'joedesk-qa/budgets/p4'), 'Europe/Vienna', '', 'budget']);
  assert.match(commands[2][0], /^scripts\/preview-capture.mjs --base-url http:\/\/127.0.0.1:1\/joe\/ --out /);
  assert.deepEqual(commands[3].slice(0, 3), [`scripts/preview-capture-ci.mjs ${dir}/joedesk-preview-capture/proxy ${dir}/joedesk-preview-capture/actor`, '', 'UTC']);
  assert.deepEqual(commands[4].slice(0, 3), ['scripts/browser-p6.mjs', join(dir, 'joedesk-qa/p6a'), 'UTC']);
  for (const [fail, count, shardResult] of [['', 2, 'failure'], ['browser-p3.mjs', 2], ['browser-p4.mjs', 2],
    ['preview-capture.mjs', 3], ['preview-capture-ci.mjs', 4], ['browser-p6.mjs', 5]]) {
    const run = simulateBrowserStep(t, step, { fail, shardResult });
    assert.notEqual(run.result.status, 0, fail);
    assert.equal(run.commands.length, count);
    assert.equal(run.outputs, fail === 'browser-p6.mjs' ? 'preview_ready=true\n' : '');
  }
  const preview = final.steps.find(step => step.with?.name === 'joedesk-preview-capture');
  assert.equal(preview.if, "always() && steps.browser_phases.outputs.preview_ready == 'true'");
  for (const name of ['joedesk-render-budgets', 'joedesk-p6a-screenshots']) {
    assert.equal(final.steps.find(step => step.with?.name === name).if, 'always()');
  }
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
    if (id === 'browser') assert.equal(checkouts.length, 0, 'aggregate only reads job results');
    else assert.ok(checkouts.length, `${id}: checkout required`);
    for (const step of checkouts) {
      assert.equal(step.with.clean, true, `${id}: clean checkout required`);
      assert.equal(step.with['persist-credentials'], false, `${id}: checkout must not persist credentials`);
    }
    for (const step of job.steps) {
      if (/\bsudo\b|\bapt(?:-get)?\b/.test(step.run ?? '')) {
        assert.equal(step.if, "runner.environment == 'github-hosted'", `${id}: host package installation must be hosted-only`);
      }
      assert.doesNotMatch(step.run ?? '', /\bnpm\s+(?:i|install)\b[^\n]*(?:--global\b|(?:^|\s)-g\b)/);
      assert.doesNotMatch(step.run ?? '', /\/tmp\//, `${id}: use RUNNER_TEMP for temporary files`);
      assert.equal(step.env?.BROWSER_PATH, undefined, `${id}: browser path must be inherited from GITHUB_ENV`);
    }
  }
});

const browserStep = shards.steps.find(step => step.name === 'Resolve browser path');
test('browser resolution prefers executable BROWSER_PATH, falls back to PATH and keeps the hosted path without launching it', t => {
  assert.ok(browserStep, 'early browser resolution step required');
  assert.equal(browserStep.env.RUNNER_KIND, '${{ runner.environment }}');
  assert.ok(shards.steps.indexOf(browserStep) < shards.steps.findIndex(step => step.run?.includes('scripts/browser-p3.mjs')));
  const bash = spawnSync('bash', ['--noprofile', '--norc', '-c', 'command -v bash'], { encoding: 'utf8' });
  assert.equal(bash.status, 0, bash.stderr);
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
    const dir = scratch('joed-workflow-browser-');
    t.after(() => discard(dir, 'workflow browser resolution test'));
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
  const nightly = parse(workflows.get('results-nightly.yml'), { version: '1.2', uniqueKeys: true });
  assert.deepEqual(Object.keys(nightly.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.equal(nightly.on.schedule.length, 1, 'exactly one nightly run');
  const [minute, hour, ...rest] = nightly.on.schedule[0].cron.split(' ');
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

test('JOED-192 hold contract (AGM-303): held unless SYNCED is fresh and HOLD-ALL absent; HOLD-ALL skips, unconfirmed fails', t => {
  const nightly = parse(workflows.get('results-nightly.yml'), { version: '1.2', uniqueKeys: true });
  const hold = nightly.jobs.results.steps[0];
  const root = scratch('joed192-hold-');
  t.after(() => discard(root, 'JOED-192 hold contract test'));
  // Portable stand-ins for the GNU forms the step uses on the Linux runner
  // (`date -u +%s`, `date -u -d STAMP +%s`, `stat -c %s|%Y FILE`), so the test
  // runs the YAML shell unchanged on macOS too. A fixed clock makes the 30 s /
  // -5 s bounds exact; FAKE_HOLD_ON_DATE creates HOLD-ALL while SYNCED is read.
  const bin = join(root, 'bin'); mkdirSync(bin);
  const node = JSON.stringify(process.execPath);
  writeFileSync(join(bin, 'date'), `#!/bin/sh
if [ -n "$FAKE_HOLD_ON_DATE" ]; then : > "$FAKE_HOLD_ON_DATE"; fi
if [ "$*" = "-u +%s" ]; then echo "$FAKE_NOW"; exit 0; fi
if [ "$1" = "-u" ] && [ "$2" = "-d" ] && [ "$4" = "+%s" ] && [ $# -eq 4 ]; then
  exec ${node} -e 'const t = Date.parse(process.argv[1]); if (!Number.isFinite(t)) process.exit(1); console.log(Math.floor(t / 1000))' "$3"
fi
echo "unexpected date $*" >&2; exit 2
`, { mode: 0o700 });
  writeFileSync(join(bin, 'stat'), `#!/bin/sh
if [ "$1" = "-c" ] && [ $# -eq 3 ]; then
  exec ${node} -e 'const s = require("fs").statSync(process.argv[2]); console.log(process.argv[1] === "%s" ? s.size : process.argv[1] === "%Y" ? Math.floor(s.mtimeMs / 1000) : (process.exit(2), 0))' "$2" "$3"
fi
echo "unexpected stat $*" >&2; exit 2
`, { mode: 0o700 });
  const NOW = Math.floor(Date.now() / 1000);
  const iso = (offset, zone = 'Z') => new Date((NOW + offset) * 1000).toISOString().replace(/\.\d+Z$/, zone);
  let n = 0;
  const run = ({ holdAll, synced, mtime = 0, holdOnDate = false }) => {
    const dir = join(root, `case-${++n}`), files = join(root, `out-${n}`);
    mkdirSync(dir); mkdirSync(files);
    if (holdAll !== undefined) writeFileSync(join(dir, 'HOLD-ALL'), holdAll);
    if (synced !== undefined) {
      writeFileSync(join(dir, 'SYNCED'), synced);
      utimesSync(join(dir, 'SYNCED'), NOW + mtime, NOW + mtime);
    }
    writeFileSync(join(files, 'output'), ''); writeFileSync(join(files, 'summary'), '');
    const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', hold.run], { encoding: 'utf8',
      env: { PATH: `${bin}:${process.env.PATH}`, FAKE_NOW: String(NOW), HOLD_DIR: dir,
        ...(holdOnDate ? { FAKE_HOLD_ON_DATE: join(dir, 'HOLD-ALL') } : {}),
        GITHUB_OUTPUT: join(files, 'output'), GITHUB_STEP_SUMMARY: join(files, 'summary') } });
    return { status: result.status, output: readFileSync(join(files, 'output'), 'utf8'), log: result.stdout + result.stderr };
  };
  const runs = (args, status, output, name) => {
    const r = run(args);
    assert.equal(r.status, status, `${name}: exit`); assert.equal(r.output, output, `${name}: step output`);
    if (status === 1) assert.match(r.log, /::error::agm2 hold state not confirmed/, name);
    return r;
  };
  // Not held: fresh SYNCED (content and mtime, Z or +00:00, newline or not), no HOLD-ALL.
  for (const [name, args] of Object.entries({
    'fresh Z': { synced: `${iso(-3)}\n`, mtime: -3 },
    'fresh +00:00': { synced: `${iso(-3, '+00:00')}\n`, mtime: -3 },
    'fresh with fraction, no newline': { synced: new Date((NOW - 3) * 1000).toISOString(), mtime: -3 },
    'age 29 s (inside)': { synced: `${iso(-29)}\n`, mtime: -29 },
    'skew -5 s (inside)': { synced: `${iso(5)}\n`, mtime: 5 },
  })) runs(args, 0, 'skip=false\n', name);
  // HOLD-ALL present is always held, with or without a reason, fresh or not.
  for (const holdAll of ['', 'quiet window HNET-433\n', '::error::forged\nsecond line\n']) {
    for (const synced of [`${iso(-3)}\n`, undefined]) {
      const r = runs({ holdAll, synced, mtime: -3 }, 0, 'skip=true\n', `HOLD-ALL ${JSON.stringify(holdAll)}`);
      assert.doesNotMatch(r.log, /^::error::/m, 'a reason cannot start a workflow command');
    }
  }
  // HOLD-ALL set while SYNCED is read: the second check still skips.
  runs({ synced: `${iso(-3)}\n`, mtime: -3, holdOnDate: true }, 0, 'skip=true\n', 'HOLD-ALL appears mid-step');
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
  })) runs(args, 1, '', name);
});
