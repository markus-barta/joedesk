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
    const local = fresh();
    return async change => change(local, 'per-process');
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
          if (Date.now() - (await io.stat(lock)).mtimeMs > 10_000) {
            error.staleLock = true;
            throw error;
          }
        } catch (statError) {
          if (statError.code === 'ENOENT') continue; // already released, retry now
          throw statError;
        }
        await setTimeout(delay);
        delay = Math.min(10, delay * 2);
      }
    }
    try {
      let state, before, source = 'existing';
      try {
        before = await io.readFile(file, 'utf8');
        state = JSON.parse(before);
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
      const result = change(state, source);
      const updated = JSON.stringify(state);
      if (source === 'existing' && updated === before) return result;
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
