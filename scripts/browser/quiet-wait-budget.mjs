// One allowance for all Board/Results processes in a browser job. Transactions
// reserve time before polling, so even overlapping callers cannot spend it twice.
import * as filesystem from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';

export const QUIET_WAIT_SECONDS = 300;
const fresh = () => ({ remainingSeconds: QUIET_WAIT_SECONDS, failed: false });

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
        local = state;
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
          if (statError.code === 'ENOENT') continue; // already released, retry now
          throw statError;
        }
        const remaining = deadline - performance.now();
        if (remaining <= 0) throw error;
        await setTimeout(Math.min(delay, remaining));
        delay = Math.min(10, delay * 2);
      }
    }
    try {
      let state, source = 'existing';
      try {
        state = JSON.parse(await io.readFile(file, 'utf8'));
        if (!state || !Number.isFinite(state.remainingSeconds) || state.remainingSeconds < 0
          || state.remainingSeconds > QUIET_WAIT_SECONDS || typeof state.failed !== 'boolean') {
          throw new SyntaxError('invalid quiet-wait budget');
        }
      } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
        state = fresh();
        source = error.code === 'ENOENT' ? 'created' : 'corrupt (reset to 300 s)';
      }
      // Skipping an exhausted or failed allowance leaves it unchanged.
      // Missing and corrupt budgets must still be written on first use.
      // Compare parsed state so whitespace in an existing file cannot
      // turn a read-only skip into a disk write.
      const before = source === 'existing' ? JSON.stringify(state) : null;
      const result = await change(state, source);
      const updated = JSON.stringify(state);
      if (updated === before) return result;
      const temporary = `${file}.${randomUUID()}.tmp`;
      let written = false;
      try {
        await io.writeFile(temporary, updated, { flag: 'wx', mode: 0o600 });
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
    } finally { await io.rmdir(lock); }
  };
}

export const quietWaitBudget = createQuietWaitBudget(process.env.JOED_QA_ROOT || process.env.RUNNER_TEMP);
