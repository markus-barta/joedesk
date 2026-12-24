import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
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
