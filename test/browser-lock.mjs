import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createQuietWaitBudget } from '../scripts/browser/quiet-wait-budget.mjs';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import './browser-quiet-wait-budget.mjs';
import './browser-budget-evidence.mjs';

const wrapper = fileURLToPath(new URL('../scripts/with-browser-lock.sh', import.meta.url));
const source = readFileSync(wrapper, 'utf8');
const binaries = spawnSync('bash', ['-ec', 'command -v bash; command -v date; command -v flock || :'], { encoding: 'utf8' });
assert.equal(binaries.status, 0, binaries.stderr);
const [bash, date, flock] = binaries.stdout.trim().split('\n');

test('local quiet-wait changes serialize reservations and roll back rejected updates', async () => {
  const budget = createQuietWaitBudget(), release = Promise.withResolvers();
  const first = budget(async state => {
    const remaining = state.remainingSeconds;
    await release.promise;
    state.remainingSeconds = remaining - 20;
  });
  const next = budget(state => state.remainingSeconds);
  release.resolve();
  await first;
  assert.equal(await next, 280);
  await assert.rejects(budget(state => {
    state.remainingSeconds = 0;
    throw Error('reservation failed');
  }), /reservation failed/);
  assert.equal(await budget(state => state.remainingSeconds), 280);
});

test('a busy quiet-wait lock costs no extra sleep once inspection consumes the deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0, attempts = 0;
  t.mock.method(performance, 'now', () => now);
  const busy = Object.assign(Error('busy'), { code: 'EEXIST' });
  const budget = createQuietWaitBudget('fixture', {
    async mkdir() { attempts++; throw busy; },
    async stat() { now = 2000; return { isDirectory: () => true, mtimeMs: Date.now() }; },
  });
  await assert.rejects(budget(assert.fail), error => error === busy);
  assert.equal(attempts, 1);
});

test('a stale quiet-wait lock is left alone and a released one is retried without sleeping', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let attempts = 0, releases = 0;
  const busy = Object.assign(Error('busy'), { code: 'EEXIST' });
  const budget = createQuietWaitBudget('fixture', {
    async mkdir() { if (++attempts < 3) throw busy; },
    async stat() {
      if (attempts === 1) return { isDirectory: () => true, mtimeMs: Date.now() - 11000 };
      throw Object.assign(Error('gone'), { code: 'ENOENT' });
    },
    async readFile() { return '{"remainingSeconds":42,"failed":false}'; },
    async rmdir() { releases++; },
  });
  await assert.rejects(budget(assert.fail), error => error === busy && error.staleLock);
  assert.equal(attempts, 1);
  assert.equal(releases, 0);
  assert.equal(await budget(state => state.remainingSeconds), 42);
  assert.equal(attempts, 3);
  assert.equal(releases, 1);
});

function hostWrapper(dir) {
  // Exercise the production fd lifetime; translate only the Linux host path
  // into owned scratch space for macOS. No configurable production lock path.
  assert.ok(source.includes('lock_path=/run/joedesk-browser/browser.lock'));
  assert.ok(source.includes('exec 9>> "$lock_path"'));
  const local = join(dir, 'wrapper.sh');
  writeFileSync(local, source.replaceAll('"$lock_path"', '"$JOED_TEST_LOCK"'));
  symlinkSync(bash, join(dir, 'bash'));
  symlinkSync(date, join(dir, 'date'));
  return local;
}

test('browser lock defines only the group-shared host path once and never uses /dev/shm', () => {
  assert.equal(source.match(/\/run\/joedesk-browser\/browser\.lock/g)?.length, 1);
  assert.match(source, /^lock_path=\/run\/joedesk-browser\/browser\.lock$/m);
  assert.doesNotMatch(source, /\/dev\/shm/);
});

test('browser lock cannot-open hint names group access', () => {
  assert.ok(source.includes('shared directory or group access may be missing'));
});

test('browser lock rejects a missing step before taking the lock or reading stdin', () => {
  for (const args of [[], ['--shared'], ['--shared', '--shared'], ['-c'], ['-c', '']]) {
    const result = spawnSync(bash, [wrapper, ...args], { encoding: 'utf8', input: 'echo PHASE_STARTED\n',
      env: { ...process.env, RUNNER_ENVIRONMENT: 'github-hosted' } });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /requires a step script/);
    assert.equal(result.stdout, '');
  }
});

test('unavailable browser summaries cannot stall lock acquisition or replace the step or timeout status', t => {
  const dir = scratch('joed-browser-lock-summary-');
  t.after(() => discard(dir, 'browser lock summary test'));
  const local = hostWrapper(dir), pipe = join(dir, 'pipe');
  const fifo = spawnSync('mkfifo', [pipe]);
  assert.equal(fifo.status, 0, fifo.stderr?.toString());
  for (const [summary, status] of [[pipe, 0], [join(dir, 'missing', 'summary'), 75]]) {
    writeFileSync(join(dir, 'flock'), `#!/bin/sh\nexit ${status}\n`, { mode: 0o700 });
    const result = spawnSync(bash, [local, '-c', 'echo "PHASE_STARTED $JOED_BROWSER_LOCK_STATE"; exit 7'], {
      encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL', env: { ...process.env, PATH: dir,
        RUNNER_ENVIRONMENT: 'self-hosted', GITHUB_STEP_SUMMARY: summary, JOED_TEST_LOCK: join(dir, 'lock') },
    });
    assert.ifError(result.error);
    assert.equal(result.status, status || 7, result.stderr);
    assert.equal(result.stderr.match(/::warning::Cannot write browser lock step summary/g)?.length, 1);
    if (status) {
      assert.match(result.stderr, /acquisition failed.*exit 75/);
      assert.doesNotMatch(result.stdout, /PHASE_STARTED/);
    } else assert.match(result.stdout, /PHASE_STARTED held/);
  }
});

test('browser lock opens under umask 007 and creates a group-readable and group-writable file', t => {
  assert.match(source, /umask 007[\s\S]*exec 9>> "\$lock_path"/);
  const dir = scratch('joed-browser-lock-mode-');
  t.after(() => discard(dir, 'browser lock permissions test'));
  const local = hostWrapper(dir), lock = join(dir, 'lock');
  writeFileSync(join(dir, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const result = spawnSync(bash, ['-c', 'umask 077; exec "$@"', 'permissions-test', bash, local,
    '-c', 'test "$JOED_BROWSER_LOCK_STATE" = held; test "$(umask)" = 0077'], {
    encoding: 'utf8', env: { ...process.env, PATH: dir, RUNNER_ENVIRONMENT: 'self-hosted',
      GITHUB_STEP_SUMMARY: join(dir, 'summary'), JOED_TEST_LOCK: lock },
  });
  assert.equal(result.status, 0, result.stderr);
  const mode = statSync(lock).mode & 0o777;
  assert.equal(mode & 0o060, 0o060, 'every runner in the shared group can read and write the lock');
  assert.equal(mode, 0o660);
});

test('browser shell retains strict failures, arguments and exit status; unknown environments fail closed', t => {
  const dir = scratch('joed-browser-lock-shell-');
  t.after(() => discard(dir, 'browser lock shell test'));
  const script = join(dir, 'step with spaces');
  writeFileSync(script, 'test "$1" = "argument with spaces"\nexit 7\n');
  const summary = join(dir, 'summary');
  const hosted = { env: { ...process.env, RUNNER_ENVIRONMENT: 'github-hosted', GITHUB_STEP_SUMMARY: summary } };
  assert.equal(spawnSync(bash, [wrapper, script, 'argument with spaces'], hosted).status, 7);
  assert.match(readFileSync(summary, 'utf8'), /bypassed.*waited 0 seconds/);
  writeFileSync(script, 'false | true\nexit 0\n');
  assert.equal(spawnSync(bash, [wrapper, script], hosted).status, 1, 'pipefail survives the custom shell');
  for (const kind of ['unknown', '']) assert.equal(spawnSync(bash, [wrapper, script], {
    env: { ...process.env, RUNNER_ENVIRONMENT: kind },
  }).status, 1);
});

test('browser lock infrastructure failures warn; cannot-open reasons name the shared path and group access', t => {
  for (const failure of ['missing', 'open-denied', 'open-directory', 'open-missing-directory', 'acquisition-error']) {
    const dir = scratch(`joed-browser-lock-${failure}-`);
    t.after(() => discard(dir, 'browser lock unavailable test'));
    const local = hostWrapper(dir), summary = join(dir, 'summary');
    const lock = join(dir, 'lock');
    if (failure === 'open-denied') writeFileSync(lock, '', { mode: 0o400 });
    if (failure !== 'missing') writeFileSync(join(dir, 'flock'), '#!/bin/sh\necho FLOCK_CALLED >&2\nexit 69\n', { mode: 0o700 });
    const reason = failure === 'missing' ? 'flock not found' : failure.startsWith('open-')
      ? 'cannot open /run/joedesk-browser/browser.lock; shared directory or group access may be missing' : 'flock failed (exit 69)';
    const result = spawnSync(bash, ['-c', 'umask 077; exec "$@"', 'unavailable-test', bash, local, '-c',
      'test "$(umask)" = 0077; printf "PHASE_STARTED state=%s reason=%s acquired=%s\\n" "$JOED_BROWSER_LOCK_STATE" "$JOED_BROWSER_LOCK_REASON" "$JOED_BROWSER_LOCK_ACQUIRED_AT"; exit 7'], {
      encoding: 'utf8', env: { ...process.env, PATH: dir, RUNNER_ENVIRONMENT: 'self-hosted',
        GITHUB_STEP_SUMMARY: summary, JOED_TEST_LOCK: failure === 'open-directory' ? dir
          : failure === 'open-missing-directory' ? join(dir, 'missing', 'lock') : lock,
        JOED_BROWSER_LOCK_STATE: 'held', JOED_BROWSER_LOCK_REASON: 'stale reason', JOED_BROWSER_LOCK_ACQUIRED_AT: 'stale time' },
    });
    assert.equal(result.status, 7, result.stderr);
    const warning = `Browser host lock unavailable (${reason}); running UNLOCKED, timing budgets may contend`;
    assert.ok(result.stderr.includes(`::warning::${warning}`), result.stderr);
    assert.ok(readFileSync(summary, 'utf8').includes(warning));
    assert.ok(result.stdout.includes(`PHASE_STARTED state=unavailable reason=${reason} acquired=unavailable`), result.stdout);
    assert.doesNotMatch(result.stderr, /::error::/);
    assert.doesNotMatch(result.stdout, /stale reason|stale time/);
    if (failure !== 'acquisition-error') assert.doesNotMatch(result.stderr, /FLOCK_CALLED/);
  }
});

test('browser lock acquisition timeout fails clearly without launching phases', t => {
  const dir = scratch('joed-browser-lock-timeout-');
  t.after(() => discard(dir, 'browser lock timeout test'));
  const local = hostWrapper(dir), summary = join(dir, 'summary');
  writeFileSync(join(dir, 'flock'), '#!/bin/sh\ntest "$*" = "--exclusive --wait 3600 --conflict-exit-code 75 9" || exit 99\nexit 75\n', { mode: 0o700 });
  const options = { encoding: 'utf8', env: { ...process.env, PATH: dir, RUNNER_ENVIRONMENT: 'self-hosted',
    GITHUB_STEP_SUMMARY: summary, JOED_TEST_LOCK: join(dir, 'lock') } };
  const result = spawnSync(bash, [local, '-c', 'echo PHASE_STARTED'], options);
  assert.equal(result.status, 75, result.stderr);
  assert.doesNotMatch(result.stdout, /PHASE_STARTED/);
  assert.match(result.stdout, /waiting since \d{4}-.*Z \(limit 3600 seconds\)/);
  assert.match(result.stderr, /::error::Browser host lock acquisition failed.*wait limit 3600 seconds.*no browser phases started/);
  assert.match(readFileSync(summary, 'utf8'), /waiting since[\s\S]*acquisition failed/);
  assert.doesNotMatch(result.stderr, /::warning::|UNLOCKED/);
});

test('a stale descriptor cannot wait on behalf of a replacement file', t => {
  const dir = scratch('joed-browser-lock-replaced-');
  t.after(() => discard(dir, 'browser lock replacement test'));
  const local = hostWrapper(dir), lock = join(dir, 'lock');
  writeFileSync(lock, 'replacement');
  // Model a rename between open and the first descriptor check.
  writeFileSync(local, readFileSync(local, 'utf8').replace('exec 9>> "$JOED_TEST_LOCK"', 'exec 9>> "$JOED_TEST_LOCK.old"'));
  writeFileSync(join(dir, 'flock'), '#!/bin/sh\necho FLOCK_CALLED >&2\nexit 0\n', { mode: 0o700 });
  const result = spawnSync(bash, [local, '-c', 'echo PHASE_STARTED'], {
    encoding: 'utf8', env: { ...process.env, RUNNER_ENVIRONMENT: 'self-hosted', PATH: dir,
      JOED_TEST_LOCK: lock, GITHUB_STEP_SUMMARY: join(dir, 'summary') },
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Lock file changed before waiting/);
  assert.doesNotMatch(result.stdout + result.stderr, /FLOCK_CALLED|PHASE_STARTED|UNLOCKED/);
  assert.equal(readFileSync(lock, 'utf8'), 'replacement');
});

test('cancelling the waiter or its wrapper cannot start unlocked phases or leave a queued child', t => {
  const dir = scratch('joed-browser-lock-signal-');
  t.after(() => discard(dir, 'browser lock signal test'));
  const local = hostWrapper(dir), summary = join(dir, 'summary'), pid = join(dir, 'pid');
  for (const target of ['$$', '$PPID']) {
    writeFileSync(join(dir, 'flock'), `#!/bin/sh
echo "$$" > "$WAITER_PID"
kill -TERM "${target}"
exec /bin/sleep 10
`, { mode: 0o700 });
    writeFileSync(summary, '');
    const result = spawnSync(bash, [local, '--shared', '-c', 'echo PHASE_STARTED'], {
      encoding: 'utf8', timeout: 5000, env: { ...process.env, PATH: dir, RUNNER_ENVIRONMENT: 'self-hosted',
        GITHUB_STEP_SUMMARY: summary, JOED_TEST_LOCK: join(dir, 'lock'), WAITER_PID: pid },
    });
    assert.ifError(result.error);
    assert.equal(result.status, 143, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /PHASE_STARTED|UNLOCKED/);
    assert.match(readFileSync(summary, 'utf8'), /acquisition failed.*exit 143.*no browser phases started/);
    const waiter = Number(readFileSync(pid, 'utf8'));
    assert.throws(() => process.kill(waiter, 0), { code: 'ESRCH' });
  }
});

test('functional shards can overlap but cannot overlap exclusive measurements on the same inode', t => {
  if (!flock) { t.skip('requires flock'); return; }
  const dir = scratch('joed-browser-lock-shared-');
  t.after(() => discard(dir, 'browser shared lock test'));
  const local = hostWrapper(dir);
  symlinkSync(flock, join(dir, 'flock'));
  const lock = join(dir, 'lock');
  writeFileSync(lock, 'previous run\n');
  const inode = statSync(lock).ino;
  for (const mode of [[], ['--shared']]) {
    // fd 8 is a second open file description, just like another runner's.
    const result = spawnSync(bash, [local, ...mode, '-c', `
      test "$JOED_BROWSER_LOCK_STATE" = held
      exec 8>> "$JOED_TEST_LOCK"
      if flock --exclusive --nonblock 8; then exit 2; fi
      status=0
      flock --shared --nonblock 8 || status=$?
      test "$status" -eq ${mode.length ? 0 : 1}
    `], { encoding: 'utf8', env: { ...process.env, RUNNER_ENVIRONMENT: 'self-hosted',
      PATH: dir, JOED_TEST_LOCK: lock, GITHUB_STEP_SUMMARY: join(dir, 'summary') } });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(statSync(lock).ino, inode);
    assert.equal(readFileSync(lock, 'utf8'), 'previous run\n');
  }
});

test('exclusive browser shell queues four whole jobs without replacement, retains one lock across phases and releases after failure', { timeout: 15000 }, async t => {
  // macOS has no util-linux flock. Exercise the real wrapper with an adapter
  // that uses the same kernel flock primitive, mapping only the host path into
  // our scratch directory. Linux utility/agm2 integration remains a CI check.
  const python = spawnSync('python3', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' });
  if (python.status !== 0) { t.skip('python3 required for the portable kernel-lock adapter'); return; }
  const dir = scratch('joed-browser-lock-race-');
  t.after(() => discard(dir, 'browser lock race test'));
  const local = hostWrapper(dir);
  const log = join(dir, 'events'), lock = join(dir, 'lock');
  writeFileSync(join(dir, 'flock'), `#!${python.stdout.trim()}
import fcntl, sys
assert sys.argv[1:] == ['--exclusive', '--wait', '3600', '--conflict-exit-code', '75', '9']
try:
    fcntl.flock(9, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    print('queued', flush=True)
    fcntl.flock(9, fcntl.LOCK_EX)
`, { mode: 0o700 });
  // The job shell and its subshell use builtins so phase boundaries need
  // no timer, filesystem polling or separate Node startup under the lock.
  const step = join(dir, 'step');
  writeFileSync(step, `test "$JOED_BROWSER_LOCK_STATE" = held
test -z "$JOED_BROWSER_LOCK_REASON"
(
  for phase in enter middle; do
    echo "$1 $phase" >> "$JOED_TEST_LOG"
    echo "$phase"
    IFS= read -r reply
    test "$reply" = continue
  done
  echo "$1 exit" >> "$JOED_TEST_LOG"
  if [ "$1" = 1 ]; then exit 7; fi
)
`);
  // Hold the first real workload until every other process has actually
  // contended for fd 9. Release subsequent phases on their own signals.
  const queued = new Set(), ready = Promise.withResolvers();
  const workers = Array.from({ length: 4 }, (_, id) => {
    const child = spawn(bash, [local, step, String(id)], {
      env: { ...process.env, PATH: dir, RUNNER_ENVIRONMENT: 'self-hosted', JOED_TEST_LOCK: lock,
        JOED_BROWSER_LOCK_REASON: 'stale reason',
        GITHUB_STEP_SUMMARY: join(dir, `summary-${id}`), JOED_TEST_LOG: log }, stdio: ['pipe', 'pipe', 'pipe'], signal: t.signal,
    });
    t.after(() => child.stdin.end());
    createInterface({ input: child.stdout }).on('line', line => {
      if (line === 'queued') {
        queued.add(id);
        if (queued.size === 3) ready.resolve();
      } else if (line === 'enter') ready.promise.then(() => child.stdin.write('continue\n'));
      else if (line === 'middle') child.stdin.end('continue\n');
    });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    return once(child, 'close').then(([code]) => {
      assert.equal(code, id === 1 ? 7 : 0, stderr);
      const summary = readFileSync(join(dir, `summary-${id}`), 'utf8');
      assert.match(summary, /held.*wait started \d{4}-.*Z; acquired \d{4}-.*Z; waited \d+ seconds/);
      assert.equal(summary.match(/Browser host lock \(held\)/g).length, 1, 'one acquisition per whole job');
    });
  });
  await Promise.all(workers);
  assert.equal(queued.size, 3, 'all other jobs waited on the first holder');
  const lines = readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(lines.length, 12, 'every waiting job executes all phases');
  const seen = new Set();
  for (let i = 0; i < lines.length; i += 3) {
    const id = lines[i].split(' ')[0];
    assert.equal(lines[i], `${id} enter`);
    assert.equal(lines[i + 1], `${id} middle`);
    assert.equal(lines[i + 2], `${id} exit`, 'no other job enters between phases');
    seen.add(id);
  }
  assert.equal(seen.size, 4);
});
