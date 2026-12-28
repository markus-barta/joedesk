import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import * as filesystem from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { budgetAttemptLine, waitForQuietHost, machineLoadTable, quietWaitCells } from '../scripts/browser/machine-load.mjs';
import { createQuietWaitBudget } from '../scripts/browser/quiet-wait-budget.mjs';

// These synthetic files belong only to this test. Clean them up even on
// workstations without a Trash command, including deliberately broken locks.
function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'joed-quiet-host-'));
  t.after(() => filesystem.rm(dir, { recursive: true }));
  return dir;
}

test('period timing statistics load without the browser fixtures and keep finite samples finite', async t => {
  const dir = temporary(t);
  const file = join(dir, 'benchmark-period-base.mjs');
  await filesystem.copyFile(new URL('../scripts/benchmark-period-base.mjs', import.meta.url), file);
  const { stats } = await import(pathToFileURL(file));
  const ms = Number.MAX_VALUE;
  assert.deepEqual(stats([{ ms }, { ms }], 'ms'), { median: ms, p95: ms, max: ms });
  assert.throws(() => stats([{ ms }, { ms: Infinity }], 'ms'), /invalid_timing_sample/);
});

function host(samples, parallelism = () => 26) {
  let elapsed = 0, reads = 0;
  const sleeps = [];
  return { sleeps, get reads() { return reads; }, options: {
    load: () => [samples[Math.min(reads++, samples.length - 1)], 0, 0],
    parallelism, cpuList: () => Array(32), now: () => elapsed, budget: createQuietWaitBudget(),
    sleep: async ms => { sleeps.push(ms); elapsed += ms; },
  } };
}

test('budget attempt log shows only the measured phase and applied limits on both attempts', () => {
  const sample = {
    viewport: '1024', limitMs: { patchMs: 38.5, historyMs: 131.25, taskMs: 120 },
    longTasks: [62, 123.75, 53], startupLongTasks: [800], setupLongTasks: [900],
    workerRead: 701, workerWorst: 702, accountWorst: 703,
    offendingTasks: [{ duration: 999, attribution: [{ containerId: 'private-id' }], events: ['private-event'] }],
    page: 'private-page|\n', runSource: { host: 'private-host' },
    probeMs: 200, probe: { layoutMedianMs: 110, jsMedianMs: 90, minMs: 180, maxMs: 220, reps: 7 },
    machineLoad: { cpuCount: 8, availableParallelism: 6, cpusAllowed: '0-5', cgroup: '/job', cpuMax: 'max 100000', loadavg: [35.66] },
  };
  const wait = { waitedSeconds: 300, quiet: false, threshold: 3, startLoad1: 40.82, endLoad1: 3.00001,
    budgetBeforeSeconds: 300, budgetAfterSeconds: 0, skipped: false, budgetState: 'existing', refundBudgetState: 'existing' };
  const waitText = 'waitedSeconds=300.0, quiet=no, threshold=3, startLoad1=40.82, budgetBeforeSeconds=300.0, budgetAfterSeconds=0.0, skipped=no, '
    + 'skipReason=none, budgetState=existing, refundBudgetState=existing, refundReason=none, endLoad1=3.00001';
  for (const [name, phase, measurements, render] of [
    ['Board', 'cold 9000 points', { renderWorst: 132.5 }, 'historyRender=132.5/131.25'],
    ['Board', 'live', { deskWorst: 42, historyWorst: 103 }, 'deskPatch=42/38.5, historyRender=103/131.25'],
    ['Results', 'results', { switchWorst: 31 }, 'switch=31/38.5'],
  ]) {
    for (const attempt of [1, 2]) {
      const row = { ...sample, phase, ...measurements, attempt, quietWait: attempt === 2 ? wait : null };
      const before = structuredClone(row);
      const line = budgetAttemptLine(name, row);
      assert.deepEqual(row, before);
      assert.equal(line, `Budget attempt: ${name} 1024px; phase: ${phase}; attempt: ${attempt}; `
        + `worst/limit (ms): ${render}, longTask=123.75/120; `
        + 'reference probe: layout/JS=110.0 / 90.0 ms, median=200.0 ms, min=180.0 ms, max=220.0 ms, reps=7; '
        + 'CPU: logical=8, availableParallelism=6, cpusAllowed=0-5, cgroup=/job, cpuMax=max 100000; '
        + `load1=35.66; quietWait: ${attempt === 1 ? 'not needed' : waitText}`);
    }
  }
});

test('budget attempt log keeps close crossings, empty task lists and measured zero distinct', () => {
  for (const [switchWorst, patchMs, longTasks, expected] of [
    [35, 40, [], 'switch=35/40, longTask=none/125'],
    [35, 30, [], 'switch=35/30, longTask=none/125'],
    [40.00000000000001, 40, [], 'switch=40.00000000000001/40, longTask=none/125'],
    [40, 40.00000000000001, [125.00001], 'switch=40/40.00000000000001, longTask=125.00001/125'],
    [0, 40, [0], 'switch=0/40, longTask=0/125'],
  ]) {
    const line = budgetAttemptLine('Results', { viewport: '1024', phase: 'results', attempt: 1,
      switchWorst, longTasks, limitMs: { patchMs, taskMs: 125 } });
    assert.ok(line.includes(`worst/limit (ms): ${expected};`), line);
    assert.match(line, /quietWait: not needed$/);
  }
});

test('budget attempt log marks missing or invalid evidence unavailable without coercion or partial maxima', () => {
  const row = { viewport: '390', phase: 'live', attempt: 2, deskWorst: 0, quietWait: { endLoad1: 0 } };
  for (const longTasks of [undefined, null, {}, '12', 0, Array(1)]) {
    const line = budgetAttemptLine('Board', { ...row, longTasks });
    assert.ok(line.includes('deskPatch=0/unavailable, historyRender=unavailable/unavailable, longTask=unavailable/unavailable;'));
    assert.match(line, /endLoad1=0\.00$/);
  }
  for (const bad of [undefined, null, NaN, Infinity, -1, false, '42', { duration: 99, id: 'private' }]) {
    const line = budgetAttemptLine('Board', { ...row, historyWorst: bad, longTasks: [57, bad, 80],
      limitMs: { patchMs: bad, historyMs: 50, taskMs: bad }, quietWait: { endLoad1: bad, skipReason: 'a|b\r\nc' } });
    assert.ok(line.includes('deskPatch=0/unavailable, historyRender=unavailable/50, longTask=unavailable/unavailable;'));
    assert.match(line, /endLoad1=unavailable$/);
    assert.doesNotMatch(line, /[\r\n|]|private|NaN|Infinity|\[object Object\]/);
  }
});

test('budget attempt log finds the maximum in a large measured trace without printing the trace', () => {
  const longTasks = Array(200_000).fill(60);
  longTasks[190_000] = 231;
  const row = { viewport: '1440', phase: 'results', attempt: 1, switchWorst: 35, limitMs: { patchMs: 40, taskMs: 125 } };
  const line = budgetAttemptLine('Results', { ...row, longTasks: Object.freeze(longTasks) });
  assert.ok(line.includes('switch=35/40, longTask=231/125;'));
  assert.equal(line, budgetAttemptLine('Results', { ...row, longTasks: [231] }));
});

test('JOED-180 (a): busy then quiet returns at the first quiet sample with waited seconds', async () => {
  const h = host([43, 18, 13, 2]);
  const result = await waitForQuietHost(h.options);
  assert.deepEqual(result, { waitedSeconds: 10, quiet: true, threshold: 13, startLoad1: 43, endLoad1: 13,
    budgetBeforeSeconds: 300, budgetAfterSeconds: 290, skipped: false, skipReason: null, budgetState: 'per-process', refundBudgetState: 'per-process' });
  assert.deepEqual(h.sleeps, [5000, 5000]);
  assert.equal(h.reads, 3, 'the inclusive threshold ends polling immediately');
  assert.match(machineLoadTable([{ viewport: '390', phase: 'live', attempt: 2, attempts: 2, quietWait: result }]),
    /2\/2 \| 10\.0 \| yes \| 13 \| 43\.00 \|/);
});

test('JOED-180 (b): never quiet returns at 300 seconds with quiet false', async () => {
  const h = host([43]);
  const result = await waitForQuietHost(h.options);
  assert.deepEqual(result, { waitedSeconds: 300, quiet: false, threshold: 13, startLoad1: 43, endLoad1: 43,
    budgetBeforeSeconds: 300, budgetAfterSeconds: 0, skipped: false, skipReason: null, budgetState: 'per-process', refundBudgetState: 'per-process' });
  assert.equal(h.sleeps.length, 60);
  assert.ok(h.sleeps.every(ms => ms === 5000));
  assert.equal(h.reads, 61);
  assert.match(machineLoadTable([{ viewport: '390', phase: 'live', quietWait: result }]),
    /300\.0 \| no \| 13 \| 43\.00/);
});

test('a fractional deadline samples the noisy host exactly once at expiry and persists the verdict', async t => {
  const root = temporary(t);
  const budget = createQuietWaitBudget(root);
  await budget(state => { state.remainingSeconds = 8.002; });
  const h = host([9, 4.50001, 7, 0], () => 9);
  // Node truncates fractional timer delays and enforces a 1 ms minimum.
  const result = await waitForQuietHost({ ...h.options, budget, sleep: ms => h.options.sleep(Math.max(1, Math.trunc(ms))) });
  assert.deepEqual(h.sleeps, [5000, 3002]);
  assert.equal(h.reads, 3, 'a later quiet sample cannot change the final verdict');
  assert.equal(result.threshold, 4.5);
  assert.equal(result.endLoad1, 7);
  assert.equal(result.quiet, false);
  assert.equal(result.waitedSeconds, 8.002);
  assert.equal(result.budgetAfterSeconds, 0);
  const next = await waitForQuietHost({ ...h.options, budget: createQuietWaitBudget(root), sleep: assert.fail });
  assert.equal(next.skipReason, 'an earlier wait never reached a quiet host');
  assert.equal(next.quiet, true);
  assert.equal(next.startLoad1, 0);
});

test('the first quiet sample wins even at expiry, and a late timer cannot refund extra time', async () => {
  for (const delay of [0, 125]) {
    const h = host([8, 12, 4.5, 9], () => 9);
    await h.options.budget(state => { state.remainingSeconds = 5.25; });
    const result = await waitForQuietHost({ ...h.options, sleep: ms => h.options.sleep(ms + delay) });
    assert.deepEqual(h.sleeps, [5000 + delay, 250]);
    assert.equal(h.reads, 3);
    assert.equal(result.quiet, true);
    assert.equal(result.endLoad1, 4.5);
    assert.equal(result.waitedSeconds, 5.25 + delay / 1000);
    assert.equal(result.budgetAfterSeconds, 0);
    assert.deepEqual(await h.options.budget(state => state), { remainingSeconds: 0, failed: false });
  }
});

test('an interrupted poll refunds only unused time and propagates the timer failure', async () => {
  const h = host([8], () => 9);
  const error = new Error('timer interrupted');
  await assert.rejects(waitForQuietHost({ ...h.options, sleep: async () => {
    await h.options.sleep(1250);
    throw error;
  } }), error);
  assert.equal(h.reads, 1);
  assert.deepEqual(await h.options.budget(state => state), { remainingSeconds: 298.75, failed: false });
});

test('clock failures cannot strand a reservation, loop forever or mark an interrupted wait as failed', async () => {
  const broken = () => { throw new Error('clock failed'); };
  for (const now of [broken, () => NaN, () => Infinity, () => '0']) {
    const h = host([43]);
    await assert.rejects(waitForQuietHost({ ...h.options, now }), /clock/);
    assert.deepEqual(h.sleeps, []);
    assert.deepEqual(await h.options.budget(state => state), { remainingSeconds: 300, failed: false });
  }
  for (const failedClock of [broken, () => NaN, () => 0, () => 1]) {
    const h = host([43, 42, 0]);
    const now = () => h.sleeps.length ? failedClock() : 1;
    await assert.rejects(waitForQuietHost({ ...h.options, now }), /clock/);
    assert.deepEqual(h.sleeps, [5000]);
    assert.deepEqual(await h.options.budget(state => state), { remainingSeconds: 295, failed: false });
  }
});

test('a budget rejection without an error object still allows the retry and reports unknown state', async () => {
  for (const failure of [1, 2]) {
    const h = host([43, 2]);
    let calls = 0;
    const budget = change => ++calls === failure ? Promise.reject(null) : h.options.budget(change);
    const wait = await waitForQuietHost({ ...h.options, budget });
    assert.equal(wait.skipped, failure === 1);
    assert.equal(wait.budgetAfterSeconds, null);
    assert.equal(failure === 1 ? wait.budgetState : wait.refundBudgetState, 'unavailable (unknown)');
    assert.equal(wait.waitedSeconds, failure === 1 ? 0 : 5);
  }
});

test('JOED-180 (e): threshold uses availableParallelism before the injectable CPU-list fallback', async () => {
  const affinity = host([15, 13]);
  affinity.options.cpuList = () => { assert.fail('availableParallelism must take precedence'); };
  assert.equal((await waitForQuietHost(affinity.options)).waitedSeconds, 5);
  const fallback = host([15]);
  fallback.options.parallelism = null;
  assert.deepEqual(await waitForQuietHost(fallback.options),
    { waitedSeconds: 0, quiet: true, threshold: 16, startLoad1: 15, endLoad1: 15,
      budgetBeforeSeconds: 300, budgetAfterSeconds: 300, skipped: false, skipReason: null, budgetState: 'per-process', refundBudgetState: 'per-process' });
});

test('JOED-180: an initially quiet host needs no sleep, and timer delays reduce the remaining polling time', async () => {
  const quiet = host([2]);
  assert.equal((await waitForQuietHost(quiet.options)).waitedSeconds, 0);
  assert.deepEqual(quiet.sleeps, []);
  const delayed = host([40]);
  let elapsed = 0;
  delayed.options.now = () => elapsed;
  delayed.options.sleep = async ms => { delayed.sleeps.push(ms); elapsed += ms + 1200; };
  const result = await waitForQuietHost(delayed.options);
  assert.equal(delayed.sleeps.at(-1), 2400, 'the last sleep uses only the remaining deadline');
  assert.equal(result.quiet, false);
  assert.equal(delayed.sleeps.length, 49);
});

test('JOED-180 (g): separate runner processes share only the remaining file-backed budget', async t => {
  const dir = temporary(t);
  const root = join(dir, 'job-temp');
  const module = new URL('../scripts/browser/machine-load.mjs', import.meta.url).href;
  const run = (quietAt, qaRoot = '', after) => {
    const source = `import { waitForQuietHost } from ${JSON.stringify(module)};
      ${after ? "await new Promise(resolve => process.stdin.once('end', resolve).resume());" : ''}
      let elapsed = 0;
      const result = await waitForQuietHost({ load: () => [elapsed >= ${quietAt} ? 2 : 43],
        parallelism: () => 26, now: () => elapsed, sleep: async ms => { elapsed += ms; } });
      console.log(JSON.stringify(result));`;
    return new Promise(resolve => {
      const child = execFile(process.execPath, ['--input-type=module', '-e', source], {
        encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: root, JOED_QA_ROOT: qaRoot }, timeout: 5000,
      }, (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr }));
      if (after) after.then(() => child.stdin.end());
    });
  };
  const result = child => {
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout);
  };
  // Overlap Node startup and imports. EOF releases the second reservation
  // only after the first process exits. Drain all three before assertions.
  const initial = run(12_000);
  const [returned, spent, independent] = await Promise.all([initial, run(Infinity, '', initial), run(0, join(dir, 'qa-root'))]);
  const first = result(returned); // Three 5 s polls; the unused allowance is returned.
  assert.equal(first.waitedSeconds, 15);
  assert.equal(first.budgetBeforeSeconds, 300);
  assert.equal(first.budgetAfterSeconds, 285);
  assert.equal(first.budgetState, 'created');
  const second = result(spent);
  assert.equal(second.waitedSeconds, 285);
  assert.equal(second.budgetBeforeSeconds, 285);
  assert.equal(second.budgetAfterSeconds, 0);
  assert.equal(second.quiet, false);
  assert.equal(second.budgetState, 'existing');
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'joedesk-quiet-wait-budget.json'))),
    { remainingSeconds: 0, failed: true });
  const qa = result(independent);
  assert.equal(qa.budgetBeforeSeconds, 300, 'JOED_QA_ROOT takes precedence over RUNNER_TEMP');
  assert.equal(qa.budgetState, 'created');
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'qa-root', 'joedesk-quiet-wait-budget.json'))),
    { remainingSeconds: 300, failed: false });
});

test('JOED-180 (i): absent and corrupt budget files are safely initialised and the reset is recorded', async t => {
  const dir = temporary(t);
  const file = join(dir, 'joedesk-quiet-wait-budget.json');
  for (const invalid of [undefined, '', '{', 'null', '{}', '{"remainingSeconds":301,"failed":false}',
    '{"remainingSeconds":-1,"failed":false}', '{"remainingSeconds":"300","failed":false}',
    '{"remainingSeconds":10,"failed":"false"}']) {
    if (invalid !== undefined) writeFileSync(file, invalid);
    const h = host([43, 2]);
    const result = await waitForQuietHost({ ...h.options, budget: createQuietWaitBudget(dir) });
    assert.equal(result.budgetBeforeSeconds, 300);
    assert.equal(result.budgetAfterSeconds, 295);
    assert.equal(result.budgetState, invalid === undefined ? 'created' : 'corrupt (reset to 300 s)');
    assert.ok(quietWaitCells(result).includes(result.budgetState));
    assert.deepEqual(JSON.parse(readFileSync(file)), { remainingSeconds: 295, failed: false });
    assert.deepEqual(readdirSync(dir), ['joedesk-quiet-wait-budget.json'], 'atomic writes leave no temporary file or lock');
  }
});

test('JOED-180: exhausted budgets skip without sleeping, and local calls share a per-process allowance', async () => {
  const budget = createQuietWaitBudget();
  const h = host([43, 2]);
  const first = await waitForQuietHost({ ...h.options, budget });
  assert.equal(first.budgetAfterSeconds, 295);
  await budget(state => { state.remainingSeconds = 0; });
  const next = host([43]);
  const skipped = await waitForQuietHost({ ...next.options, budget });
  assert.deepEqual(next.sleeps, []);
  assert.equal(skipped.waitedSeconds, 0);
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.skipReason, 'budget exhausted');
  assert.equal(skipped.budgetBeforeSeconds, 0);
  assert.equal(skipped.budgetAfterSeconds, 0);
});

test('a formatted exhausted allowance stays byte-identical without staging, including a failed wait', async t => {
  const root = temporary(t);
  const file = join(root, 'joedesk-quiet-wait-budget.json');
  const budget = createQuietWaitBudget(root, { ...filesystem, writeFile: assert.fail });
  for (const failed of [false, true]) {
    const bytes = JSON.stringify({ remainingSeconds: 0, failed }, null, 2) + '\n';
    writeFileSync(file, bytes);
    const h = host([43]);
    const result = await waitForQuietHost({ ...h.options, budget });
    assert.equal(result.skipReason, failed ? 'an earlier wait never reached a quiet host' : 'budget exhausted');
    assert.equal(result.budgetState, 'existing');
    assert.deepEqual(h.sleeps, []);
    assert.equal(readFileSync(file, 'utf8'), bytes);
    assert.deepEqual(readdirSync(root), ['joedesk-quiet-wait-budget.json']);
  }
});

test('a file blocking the quiet-wait lock fails on first inspection without deleting it', async t => {
  const root = temporary(t);
  const lock = join(root, 'joedesk-quiet-wait-budget.json.lock');
  writeFileSync(lock, 'unowned');
  let attempts = 0;
  const budget = createQuietWaitBudget(root, { ...filesystem, mkdir(path) {
    assert.equal(++attempts, 1);
    return filesystem.mkdir(path);
  } });
  await assert.rejects(budget(assert.fail), { code: 'EEXIST' });
  assert.equal(attempts, 1);
  assert.equal(readFileSync(lock, 'utf8'), 'unowned');
});

test('the file lock covers the complete change and a rejected change cannot publish partial state', async t => {
  const root = temporary(t);
  const budget = createQuietWaitBudget(root);
  const file = join(root, 'joedesk-quiet-wait-budget.json');
  await budget(async state => {
    await new Promise(resolve => setImmediate(resolve));
    state.remainingSeconds = 120;
  });
  await assert.rejects(budget(async state => {
    state.remainingSeconds = 0;
    assert.ok((await filesystem.stat(file + '.lock')).isDirectory());
    throw new Error('transaction failed');
  }), /transaction failed/);
  assert.deepEqual(JSON.parse(readFileSync(file)), { remainingSeconds: 120, failed: false });
  assert.deepEqual(readdirSync(root), ['joedesk-quiet-wait-budget.json']);
});

for (const code of ['EEXIST', 'EACCES', 'ENOSPC', 'EISDIR']) {
  test(`JOED-180 budget I/O ${code}: reservation and refund failures are recorded without rejecting`, async t => {
    // Keep the real lock, retry and deadline checks. Advance the monotonic
    // clock by one second per inspection instead of waiting two seconds.
    let elapsed = 0;
    if (code === 'EEXIST') t.mock.method(performance, 'now', () => elapsed);
    for (const failingTransaction of [1, 2]) {
      const start = elapsed;
      const root = temporary(t);
      const file = join(root, 'joedesk-quiet-wait-budget.json');
      let transactions = 0;
      // Permission/disk-full failures are injected at the real I/O boundary,
      // independent of host privileges or the workstation's free disk space.
      const io = { ...filesystem,
        stat: async (...args) => {
          const info = await filesystem.stat(...args);
          elapsed += 1000;
          return info;
        },
        readFile: async (...args) => {
          if (code === 'EACCES' && transactions === failingTransaction) throw Object.assign(new Error(code), { code });
          return filesystem.readFile(...args);
        },
        writeFile: async (...args) => {
          if (code === 'ENOSPC' && transactions === failingTransaction) throw Object.assign(new Error(code), { code });
          return filesystem.writeFile(...args);
        },
      };
      const store = createQuietWaitBudget(root, io);
      const budget = async change => {
        if (++transactions === failingTransaction) {
          if (code === 'EEXIST') await filesystem.mkdir(`${file}.lock`);
          if (code === 'EISDIR') {
            if (failingTransaction === 2) await filesystem.rename(file, `${file}.saved`);
            await filesystem.mkdir(file);
          }
        }
        return store(change);
      };
      const h = host([43, 2]);
      const result = await waitForQuietHost({ ...h.options, budget });
      if (code === 'EEXIST') assert.equal(elapsed - start, 2000, 'the fresh lock is retried up to the deadline');
      assert.equal(result.budgetState, failingTransaction === 1 ? `unavailable (${code})` : 'created');
      assert.equal(result.budgetAfterSeconds, null, 'failed persistence leaves the allowance unknown');
      assert.ok(quietWaitCells(result).includes(`unavailable (${code})`));
      if (failingTransaction === 1) {
        assert.equal(result.skipped, true);
        assert.equal(result.skipReason, 'quiet-wait budget unavailable');
        assert.equal(result.budgetBeforeSeconds, null);
        assert.equal(result.waitedSeconds, 0);
        assert.deepEqual(h.sleeps, []);
        assert.equal(transactions, 1, 'an unavailable reservation never attempts a refund');
      } else {
        assert.equal(result.refundBudgetState, `unavailable (${code})`);
        assert.equal(result.budgetBeforeSeconds, 300);
        assert.equal(result.waitedSeconds, 5);
        assert.equal(result.quiet, true);
        assert.equal(transactions, 2);
      }
      if (code !== 'EEXIST') assert.ok(!readdirSync(root).includes('joedesk-quiet-wait-budget.json.lock'), 'the owned transaction lock is released');
      assert.ok(!readdirSync(root).some(name => name.endsWith('.tmp')), 'failed atomic writes leave no temporary files');
    }
  });
}

test('JOED-180 budget stale lock: abandoned reservation and refund locks skip safely and are recorded', async t => {
  for (const failingTransaction of [1, 2]) {
    const root = temporary(t);
    const lock = join(root, 'joedesk-quiet-wait-budget.json.lock');
    const store = createQuietWaitBudget(root);
    let transactions = 0;
    const budget = async change => {
      if (++transactions === failingTransaction) {
        await filesystem.mkdir(lock);
        const old = new Date(Date.now() - 20_000);
        await filesystem.utimes(lock, old, old);
      }
      return store(change);
    };
    const h = host([43, 2]);
    const result = await waitForQuietHost({ ...h.options, budget });
    assert.equal(result.budgetState, failingTransaction === 1 ? 'unavailable (EEXIST)' : 'created');
    if (failingTransaction === 1) assert.match(result.skipReason, /abandoned quiet-wait budget lock \(>10 s\)/);
    else {
      assert.equal(result.skipReason, null);
      assert.match(result.refundReason, /abandoned quiet-wait budget lock \(>10 s\) during refund/);
    }
    assert.equal(result.waitedSeconds, failingTransaction === 1 ? 0 : 5);
    assert.equal(result.skipped, failingTransaction === 1);
    if (failingTransaction === 2) assert.equal(result.refundBudgetState, 'unavailable (EEXIST)');
    assert.ok((await filesystem.stat(lock)).isDirectory(), 'an unowned lock is never deleted');
    assert.ok(quietWaitCells(result).includes('abandoned quiet-wait budget lock'));
  }
});

test('JOED-180 budget refund: absent and corrupt resets record their own source without replenishing spent time', async t => {
  for (const source of ['created', 'corrupt (reset to 300 s)']) {
    const root = temporary(t);
    const file = join(root, 'joedesk-quiet-wait-budget.json');
    const store = createQuietWaitBudget(root);
    await store(state => { state.remainingSeconds = 100; });
    const h = host([43, 2]);
    const result = await waitForQuietHost({ ...h.options, budget: store, sleep: async ms => {
      await h.options.sleep(ms);
      if (source === 'created') await filesystem.rename(file, `${file}.saved`);
      else await filesystem.writeFile(file, '{corrupt');
    } });
    assert.equal(result.budgetState, 'existing');
    assert.equal(result.refundBudgetState, source);
    assert.equal(result.budgetBeforeSeconds, 100);
    assert.equal(result.budgetAfterSeconds, 95);
    assert.ok(quietWaitCells(result).includes(`refund: ${source}`));
    assert.deepEqual(JSON.parse(readFileSync(file)), { remainingSeconds: 95, failed: false });
  }
});

test('JOED-180: overlapping waits cannot spend the same allowance twice', async t => {
  const root = temporary(t);
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  let elapsed = 0;
  const first = waitForQuietHost({ budget: createQuietWaitBudget(root), parallelism: () => 26,
    load: () => [elapsed === 0 ? 43 : 2], now: () => elapsed,
    sleep: async ms => { entered.resolve(); await release.promise; elapsed += ms; } });
  await entered.promise;
  try {
    const other = host([43]);
    const second = await waitForQuietHost({ ...other.options, budget: createQuietWaitBudget(root) });
    assert.equal(second.skipReason, 'budget exhausted');
    assert.equal(second.waitedSeconds, 0);
    assert.equal(second.budgetBeforeSeconds, 0);
    assert.deepEqual(other.sleeps, []);
  } finally { release.resolve(); }
  assert.equal((await first).budgetAfterSeconds, 295);
  const next = host([43, 2]);
  assert.equal((await waitForQuietHost({ ...next.options, budget: createQuietWaitBudget(root) })).budgetBeforeSeconds, 295);
});

test('JOED-180: simultaneous file transactions preserve every budget deduction', async t => {
  const root = temporary(t);
  const remaining = await Promise.all(Array.from({ length: 8 }, () => createQuietWaitBudget(root)(state => {
    state.remainingSeconds -= 5;
    return state.remainingSeconds;
  })));
  assert.deepEqual(remaining.sort((a, b) => b - a), [295, 290, 285, 280, 275, 270, 265, 260]);
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'joedesk-quiet-wait-budget.json'))),
    { remainingSeconds: 260, failed: false });
});

test('JOED-180: non-numeric load samples render as unavailable in both wait and load cells', () => {
  for (const startLoad1 of [undefined, null, NaN, Infinity, '43', {}]) {
    const quietWait = { waitedSeconds: 0, quiet: false, threshold: 13, startLoad1,
      budgetBeforeSeconds: 300, budgetAfterSeconds: 300, skipped: false };
    assert.match(quietWaitCells(quietWait), /0\.0 \| no \| 13 \| unavailable \|/);
    assert.match(machineLoadTable([{ quietWait, machineLoad: { loadavg: [startLoad1, 2, 3] } }]),
      /unavailable \/ 2\.00 \/ 3\.00/);
  }
});
