import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { discard, scratch } from '../scripts/browser/scratch.mjs';

// Translate only the host lock path. Each probe runs in its own empty directory.
const source = readFileSync(new URL('../scripts/with-browser-lock.sh', import.meta.url), 'utf8');
const hostLock = '/run/joedesk-browser/browser.lock';
const wrapper = source.replace(`lock_path=${hostLock}`, 'lock_path=./browser.lock');
assert.ok(wrapper !== source && !wrapper.includes(hostLock));

// NixOS may have neither tool in /bin. Resolve both before isolating PATH.
const binaries = spawnSync('bash', ['--noprofile', '--norc', '-ec', 'command -v bash; command -v date'],
  { encoding: 'utf8' });
assert.ifError(binaries.error);
assert.equal(binaries.status, 0, binaries.stderr);
const [bash, date] = binaries.stdout.trim().split('\n');

const active = { JOED_P3_ONLY: 'design', JOED_P4_ONLY: 'vienna', JOED_P5_ONLY: 'missing', JOED_DEFER_BUDGET: '1' };
const empty = { JOED_P3_ONLY: '', JOED_P4_ONLY: '', JOED_P5_ONLY: '', JOED_DEFER_BUDGET: '' };
const step = `printf '%s\\0' "$JOED_BROWSER_LOCK_STATE" "$0" "$@" >> phase
printf '%s\\0' "$JOED_P3_ONLY" "$JOED_P4_ONLY" "$JOED_P5_ONLY" "$JOED_DEFER_BUDGET" >> phase
exit "$STEP_EXIT"
`;
const argv = ['step with spaces', 'two words', '', '*', '--shared', 'line one\nline two'];
const forms = [argv, ['--shared', '-c', step, ...argv]];

function probe(t, env, args) {
  const dir = scratch('joed-browser-ci-selection-');
  t.after(() => discard(dir, 'browser CI selection test', { strict: true }));
  symlinkSync(bash, join(dir, 'bash'));
  symlinkSync(date, join(dir, 'date'));
  writeFileSync(join(dir, 'wrapper.sh'), wrapper);
  writeFileSync(join(dir, 'flock'), '#!/bin/sh\nprintf "%s\\0" "$@" >> queued\n', { mode: 0o700 });
  writeFileSync(join(dir, argv[0]), step);
  const result = spawnSync(bash, ['wrapper.sh', ...args], {
    cwd: dir, encoding: 'utf8', timeout: 5000,
    env: { CI: 'true', PATH: dir, JOED_QA_ROOT: dir, JOED_QA_DIR: dir,
      GITHUB_STEP_SUMMARY: 'summary', STEP_EXIT: '0', ...env },
  });
  assert.ifError(result.error);
  return { dir, status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function refused({ dir, status, stdout, stderr }, errors) {
  const touched = ['browser.lock', 'queued', 'phase', 'summary'].filter(file => existsSync(join(dir, file)));
  assert.deepEqual({ status, touched, silent: stdout === '' }, { status: 2, touched: [], silent: true });
  assert.ok(errors.includes(stderr), 'expected a single value-free error');
}

function launched(t, env) {
  const self = env.RUNNER_ENVIRONMENT === 'self-hosted';
  for (const args of forms) {
    const mode = args[0] === '--shared' ? '--shared' : '--exclusive';
    const { dir, status, stdout, stderr } = probe(t, env, args);
    assert.equal(status, Number(env.STEP_EXIT ?? 0), stderr);
    assert.equal(stderr, '');
    assert.equal(existsSync(join(dir, 'browser.lock')), self);
    assert.equal(existsSync(join(dir, 'queued')), self);
    if (self) {
      assert.deepEqual(readFileSync(join(dir, 'queued'), 'utf8').split('\0'),
        [mode, '--wait', '3600', '--conflict-exit-code', '75', '9', '']);
    }
    for (const log of [stdout, readFileSync(join(dir, 'summary'), 'utf8')]) {
      assert.equal(log.match(/waiting since/g)?.length ?? 0, self ? 1 : 0);
    }
    const selection = Object.keys(active).map(key => env[key] ?? '');
    assert.deepEqual(readFileSync(join(dir, 'phase'), 'utf8').split('\0'),
      [self ? 'held' : 'bypassed', ...argv, ...selection, '']);
  }
}

const errorFor = name => `::error::Required browser job cannot use ${name}.\n`;
for (const runner of ['self-hosted', 'github-hosted']) {
  for (const [workflow, job, blocked] of [
    ['ci', 'browser', Object.keys(active)],
    ['results-nightly', 'results', ['JOED_P4_ONLY', 'JOED_DEFER_BUDGET']],
  ]) {
    const env = { RUNNER_ENVIRONMENT: runner, GITHUB_ACTIONS: 'true', GITHUB_WORKFLOW: workflow, GITHUB_JOB: job };
    const label = `${workflow}/${job} on ${runner}`;
    for (const name of blocked) {
      test(`${label} refuses ${name} before the lock or step`, t => {
        const values = name === 'JOED_DEFER_BUDGET' ? ['1'] : [active[name], 'budget', '0', ' \t ', ' *\n::warning::private\n'];
        for (const value of values) {
          for (const args of forms) refused(probe(t, { ...env, [name]: value }, args), [errorFor(name)]);
        }
      });
    }

    test(`${label} rejects combined overrides but reports a missing command first`, t => {
      const combined = { ...env, ...active };
      for (const args of forms) refused(probe(t, combined, args), blocked.map(errorFor));
      for (const args of [[], ['--shared'], ['-c'], ['--shared', '-c', '']]) {
        refused(probe(t, combined, args), ['::error::Browser host lock requires a step script or -c command.\n']);
      }
    });

    test(`${label} preserves normal launches, inactive settings and step exits`, t => {
      launched(t, env);
      launched(t, { ...env, ...empty });
      for (const value of ['0', '01', 'true', ' 1 ', '1\n']) {
        launched(t, { ...env, JOED_DEFER_BUDGET: value, STEP_EXIT: '7' });
      }
      if (job === 'results') {
        launched(t, { ...env, JOED_P3_ONLY: 'design' });
        launched(t, { ...env, JOED_P5_ONLY: 'missing' });
        launched(t, { ...env, JOED_P3_ONLY: 'design', JOED_P5_ONLY: 'missing' });
      }
    });
  }

  test(`local and unrelated jobs on ${runner} keep their selection`, t => {
    const local = { RUNNER_ENVIRONMENT: runner, ...active, GITHUB_WORKFLOW: 'ci', GITHUB_JOB: 'browser' };
    launched(t, local);
    for (const flag of ['false', '1', 'TRUE', 'true ']) launched(t, { ...local, GITHUB_ACTIONS: flag });
    for (const [workflow, job] of [['ci', 'results'], ['results-nightly', 'browser'], ['other', 'browser'], ['ci', 'other']]) {
      launched(t, { ...local, GITHUB_ACTIONS: 'true', GITHUB_WORKFLOW: workflow, GITHUB_JOB: job });
    }
    launched(t, { RUNNER_ENVIRONMENT: runner, GITHUB_ACTIONS: 'true', ...active });
  });
}
