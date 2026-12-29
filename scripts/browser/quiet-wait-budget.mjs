// One allowance for all Board/Results processes in a browser job. Transactions
// reserve time before polling, so even overlapping callers cannot spend it twice.
import * as filesystem from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export const QUIET_WAIT_SECONDS = 300;
const fresh = () => ({ remainingSeconds: QUIET_WAIT_SECONDS, failed: false });

function snapshot(state) {
  const { remainingSeconds, failed } = state ?? {};
  if (!Number.isFinite(remainingSeconds) || remainingSeconds < 0 ||
      remainingSeconds > QUIET_WAIT_SECONDS || typeof failed !== 'boolean') {
    throw new SyntaxError('invalid quiet-wait budget');
  }
  return { remainingSeconds, failed };
}

// Other processes still synchronize on mkdir. In the same process, wake
// contenders when the owner releases the lock, without a backoff delay.
const localWaiters = new Map();

// Constructing a store performs no I/O; reference measurements never call it.
export function createQuietWaitBudget(root = null, io = filesystem) {
  if (!root) {
    // Give overlapping local reservations the same transaction boundary
    // as the file lock. A rejected change cannot spend the allowance.
    let local = fresh(), pending = Promise.resolve();
    return change => {
      const transaction = pending.then(async () => {
        const state = { ...local };
        const result = await change(state, 'per-process');
        // A callback may keep or return its copy. Commit an independent
        // snapshot only after the new balance has been checked.
        local = snapshot(state);
        return result;
      });
      pending = transaction.then(() => {}, () => {});
      return transaction;
    };
  }
  const file = join(root, 'joedesk-quiet-wait-budget.json');
  const lock = `${file}.lock`;
  return async change => {
    const deadline = performance.now() + 2000;
    let createdRoot = false, delay = 1;
    for (;;) {
      try { await io.mkdir(lock); break; }
      catch (error) {
        // The QA directory normally exists. Create it lazily, then retry
        // the exclusive lock even if another caller created it first.
        if (error.code === 'ENOENT' && !createdRoot) {
          await io.mkdir(root, { recursive: true });
          createdRoot = true;
          continue;
        }
        if (error.code !== 'EEXIST' || performance.now() >= deadline) throw error;
        // Transactions take milliseconds. Do not remove another process's
        // lock: record an abandoned one and let this re-measure skip waiting.
        try {
          const info = await io.stat(lock);
          if (Date.now() - info.mtimeMs > 10_000) {
            error.staleLock = true;
            throw error;
          }
          // A regular file cannot be a transaction lock. Leave it alone
          // and skip the polling deadline for this unavailable store.
          if (!info.isDirectory()) throw error;
        } catch (statError) {
          if (statError.code !== 'ENOENT') throw statError;
          if (performance.now() >= deadline) throw error;
          continue; // already released, retry without polling
        }
        const remaining = deadline - performance.now();
        if (remaining <= 0) throw error;
        const waiters = localWaiters.get(lock);
        if (waiters) {
          await new Promise((resolve, reject) => {
            const resume = () => { clearTimeout(timer); resolve(); };
            const timer = setTimeout(() => { waiters.delete(resume); reject(error); }, Math.ceil(remaining));
            waiters.add(resume);
          });
        } else {
          await sleep(Math.min(delay, remaining));
          delay = Math.min(10, delay * 2);
        }
        if (performance.now() >= deadline) throw error;
      }
    }
    const waiters = new Set();
    localWaiters.set(lock, waiters);
    try {
      let state, source = 'existing';
      try {
        state = snapshot(JSON.parse(await io.readFile(file, 'utf8')));
      } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
        state = fresh();
        source = error.code === 'ENOENT' ? 'created' : 'corrupt (reset to 300 s)';
      }
      // Skipping an exhausted or failed allowance leaves it unchanged.
      // Missing and corrupt budgets must still be written on first use.
      // Compare parsed state so whitespace in an existing file cannot
      // turn a read-only skip into a disk write.
      const { remainingSeconds, failed } = state;
      const result = await change(state, source);
      const next = snapshot(state);
      if (source === 'existing' && next.remainingSeconds === remainingSeconds && next.failed === failed) return result;
      const temporary = `${file}.${randomUUID()}.tmp`;
      let written = false;
      try {
        await io.writeFile(temporary, JSON.stringify(next), { flag: 'wx', mode: 0o600 });
        written = true;
        await io.rename(temporary, file);
      } catch (error) {
        // A successful rename already consumed the temporary file. On
        // exclusive-create failure the existing file belongs to someone else.
        if (written || error.code !== 'EEXIST') {
          await io.unlink(temporary).catch(e => { if (e.code !== 'ENOENT') throw e; });
        }
        throw error;
      }
      return result;
    } finally {
      try { await io.rmdir(lock); }
      finally {
        if (localWaiters.get(lock) === waiters) localWaiters.delete(lock);
        for (const resume of waiters) resume();
      }
    }
  };
}

export const quietWaitBudget = createQuietWaitBudget(process.env.JOED_QA_ROOT || process.env.RUNNER_TEMP);
