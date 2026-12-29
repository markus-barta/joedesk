import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import timers from 'node:timers/promises';
import { waitForQuietHost } from '../scripts/browser/machine-load.mjs';
import { createQuietWaitBudget } from '../scripts/browser/quiet-wait-budget.mjs';

async function fixture(t) {
  const root = await fs.mkdtemp(join(tmpdir(), 'joed-quiet-wait-'));
  t.after(() => fs.rm(root, { recursive: true }));
  const events = [], io = { ...fs };
  for (const op of ['readFile', 'writeFile', 'rename', 'unlink', 'rmdir']) {
    io[op] = (...args) => { events.push(op); return fs[op](...args); };
  }
  return { root, events, io, budget: createQuietWaitBudget(root, io) };
}

test('a queued local reservation sees the last committed balance after an interrupted transaction', async () => {
  const budget = createQuietWaitBudget();
  await budget(state => { state.remainingSeconds = 12.5; });
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const interrupted = budget(async state => {
    state.remainingSeconds = 0;
    state.failed = true;
    entered.resolve();
    await release.promise;
    throw new Error('transaction interrupted');
  });
  await entered.promise;
  let started = false;
  const next = budget((state, source) => {
    started = true;
    assert.equal(source, 'per-process');
    assert.deepEqual(state, { remainingSeconds: 12.5, failed: false });
    state.remainingSeconds -= 5;
  });
  try {
    await Promise.resolve();
    assert.equal(started, false);
  } finally { release.resolve(); }
  await Promise.all([assert.rejects(interrupted, /transaction interrupted/), next]);
  assert.equal(await budget(state => state.remainingSeconds), 7.5);
});

test('only valid snapshots commit, and retained callback objects cannot mutate the allowance', async t => {
  const { budget: shared, events, root } = await fixture(t);
  for (const budget of [createQuietWaitBudget(), shared]) {
    const retained = await budget(state => { state.remainingSeconds = 12.5; return state; });
    retained.remainingSeconds = 300;
    retained.failed = true;
    events.length = 0;
    for (const invalid of [{ remainingSeconds: -1 }, { remainingSeconds: NaN }, { remainingSeconds: 301 }, { failed: 1 }]) {
      await assert.rejects(budget(state => Object.assign(state, invalid)), /invalid quiet-wait budget/);
    }
    assert.deepEqual(await budget(state => state), { remainingSeconds: 12.5, failed: false });
    assert.ok(!events.includes('writeFile'));
  }
  assert.deepEqual(await fs.readdir(root), ['joedesk-quiet-wait-budget.json']);
});

test('same-process lock waiters time out or wake on rollback, reacquire the disk lock and cancel their deadline', async t => {
  const { budget, io, root } = await fixture(t);
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const waiting = [Promise.withResolvers(), Promise.withResolvers()];
  const owner = budget(async state => {
    state.remainingSeconds = 1;
    entered.resolve();
    await release.promise;
    throw new Error('owner interrupted');
  });
  await entered.promise;
  const timers = new Set();
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => {
    assert.ok(ms > 0 && ms <= 2000);
    timers.add(callback);
    waiting[attempts - 1].resolve(callback);
    return callback;
  });
  t.mock.method(globalThis, 'clearTimeout', callback => timers.delete(callback));
  let attempts = 0;
  io.mkdir = path => { attempts++; return fs.mkdir(path); };
  const store = createQuietWaitBudget(root, io);
  let queued;
  try {
    const timedOut = assert.rejects(store(assert.fail), { code: 'EEXIST' });
    const expire = await waiting[0].promise;
    timers.delete(expire);
    expire();
    await timedOut;
    assert.ok((await fs.stat(join(root, 'joedesk-quiet-wait-budget.json.lock'))).isDirectory());
    queued = store(state => state.remainingSeconds);
    await waiting[1].promise;
    assert.equal(attempts, 2);
    assert.equal(timers.size, 1);
  } finally { release.resolve(); }
  await assert.rejects(owner, /owner interrupted/);
  assert.equal(await queued, 300);
  assert.equal(attempts, 3);
  assert.equal(timers.size, 0);
});

test('published reservations need no unlink and exhausted budgets need no rewrite under lock', async t => {
  const { root, budget, events } = await fixture(t);
  await budget(state => { state.remainingSeconds = 0; });
  assert.deepEqual(events.splice(0), ['readFile', 'writeFile', 'rename', 'rmdir']);
  assert.equal(await budget(state => state.remainingSeconds), 0);
  assert.deepEqual(events.splice(0), ['readFile', 'rmdir']);
  await budget(state => { state.failed = true; });
  assert.deepEqual(events, ['readFile', 'writeFile', 'rename', 'rmdir']);
  assert.equal(await createQuietWaitBudget(root)(state => state.failed), true);
});

test('a lock released before stat is retried immediately, without a polling sleep', async t => {
  const { budget, io } = await fixture(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let attempts = 0;
  io.mkdir = async (path, options) => {
    if (path.endsWith('.lock') && ++attempts === 1) throw Object.assign(new Error('busy'), { code: 'EEXIST' });
    return fs.mkdir(path, options);
  };
  assert.equal(await budget(state => state.remainingSeconds), 300);
  assert.equal(attempts, 2);
});

function contendedBudget(t, path, elapsed) {
  const events = [], busy = Object.assign(new Error('busy'), { code: 'EEXIST' });
  let now = 0, attempts = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(Date, 'now', () => now);
  const poll = t.mock.method(timers, 'setTimeout', async ms => {
    events.push(`poll ${ms}`);
    now = elapsed;
  });
  // The store imports the promise timer by name. Restore that binding too.
  t.after(() => { poll.mock.restore(); syncBuiltinESMExports(); });
  syncBuiltinESMExports();
  const io = {
    async mkdir() {
      events.push('mkdir');
      if (++attempts === 1) throw busy;
      now = 2500; // A retry started in time still owns the lock if mkdir finishes late.
    },
    async stat() {
      events.push('stat');
      now = path === 'delayed poll' ? 1998 : elapsed;
      if (path === 'vanished lock') throw Object.assign(new Error('gone'), { code: 'ENOENT' });
      return { isDirectory: () => true, mtimeMs: now };
    },
    async readFile() {
      events.push('readFile');
      return '{"remainingSeconds":300,"failed":false}';
    },
  };
  for (const op of ['writeFile', 'rename', 'unlink', 'rmdir']) io[op] = async () => { events.push(op); };
  const store = createQuietWaitBudget(join(tmpdir(), randomUUID()), io);
  const budget = change => store((state, source) => {
    events.push('change');
    return change(state, source);
  });
  const contention = ['mkdir', 'stat'];
  if (path === 'delayed poll') contention.push('poll 1');
  return { budget, events, busy, contention };
}

for (const path of ['vanished lock', 'delayed poll', 'present lock']) {
  for (const elapsed of [2000, 2500]) {
    test(`quiet-wait retry after a ${path} at ${elapsed} ms rejects the original EEXIST without touching the store`, async t => {
      const { budget, events, busy, contention } = contendedBudget(t, path, elapsed);
      await assert.rejects(budget(state => state.remainingSeconds), error => error === busy);
      assert.deepEqual(events, contention);
    });
  }
}

for (const path of ['vanished lock', 'delayed poll']) {
  test(`quiet-wait retry after a ${path} at 1999 ms acquires and releases once even if mkdir finishes late`, async t => {
    const { budget, events, contention } = contendedBudget(t, path, 1999);
    assert.equal(await budget(state => state.remainingSeconds), 300);
    assert.deepEqual(events, [...contention, 'mkdir', 'readFile', 'change', 'rmdir']);
  });

  test(`quiet-wait retry after a ${path} rolls back a rejected reservation and releases the lock`, async t => {
    const { budget, events, contention } = contendedBudget(t, path, 1999);
    const interrupted = new Error('interrupted');
    await assert.rejects(budget(state => {
      state.remainingSeconds = 0;
      throw interrupted;
    }), error => error === interrupted);
    assert.deepEqual(events, [...contention, 'mkdir', 'readFile', 'change', 'rmdir']);
  });

  test(`quiet-wait retry after a ${path} at expiry reports an unavailable budget without reserving or waiting`, async t => {
    const { budget, events, contention } = contendedBudget(t, path, 2000);
    const wait = await waitForQuietHost({ budget, load: () => [9], parallelism: () => 4, sleep: assert.fail });
    assert.deepEqual(wait, {
      waitedSeconds: 0, quiet: false, threshold: 2, startLoad1: 9, endLoad1: 9,
      budgetBeforeSeconds: null, budgetAfterSeconds: null, skipped: true,
      skipReason: 'quiet-wait budget unavailable', budgetState: 'unavailable (EEXIST)',
    });
    assert.deepEqual(events, contention);
  });
}

test('only a missing QA root needs a recursive mkdir, and the lock is still exclusive after creation', async t => {
  const { root, io } = await fixture(t);
  const calls = [];
  io.mkdir = (path, options) => {
    calls.push(options?.recursive ? 'root' : 'lock');
    return fs.mkdir(path, options);
  };
  const dir = join(root, 'nested', 'qa');
  const budget = createQuietWaitBudget(dir, io);
  assert.deepEqual(calls, []);
  await budget(state => { state.remainingSeconds = 12; });
  assert.deepEqual(calls.splice(0), ['lock', 'root', 'lock']);
  assert.equal(await budget(state => state.remainingSeconds), 12);
  assert.deepEqual(calls, ['lock']);
});

test('rename failure cleans the temporary file, an exclusive-create collision leaves it alone', async t => {
  const { root, budget, events, io } = await fixture(t);
  io.rename = async () => { throw Object.assign(new Error('rename failed'), { code: 'EEXIST' }); };
  await assert.rejects(budget(() => {}), /rename failed/);
  assert.deepEqual(events.splice(0), ['readFile', 'writeFile', 'unlink', 'rmdir']);
  assert.deepEqual(await fs.readdir(root), []);
  io.writeFile = async (path, data, options) => {
    await fs.writeFile(path, 'unowned');
    return fs.writeFile(path, data, options);
  };
  await assert.rejects(budget(() => {}), { code: 'EEXIST' });
  assert.deepEqual(events, ['readFile', 'rmdir']);
  const [file] = await fs.readdir(root);
  assert.equal(await fs.readFile(join(root, file), 'utf8'), 'unowned');
});
