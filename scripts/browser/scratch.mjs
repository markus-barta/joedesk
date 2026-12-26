// Test scratch directories (browser profile, board store), made under the
// system temp folder and removed when done. A workstation sends them to the
// Trash. CI and disposable fixtures use direct removal. Only a directory
// this run made is ever removed.
import { lstatSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const made = new Map();
export function scratch(prefix, parent = tmpdir(), { removeOnDiscard = false } = {}) {
  // join() would normalize an empty prefix or '..' outside the chosen parent.
  if (typeof prefix !== 'string' || !prefix || prefix === '.' || prefix === '..' || /[/\\\0]/.test(prefix)) {
    throw new TypeError('Invalid scratch directory prefix');
  }
  const dir = mkdtempSync(join(resolve(parent), prefix));
  const { dev, ino } = lstatSync(dir, { bigint: true });
  made.set(dir, { dev, ino, removeOnDiscard });
  return dir;
}

async function remove(dir, owned) {
  const current = lstatSync(dir, { bigint: true, throwIfNoEntry: false });
  if (!current) return true;
  if (!current.isDirectory() || current.dev !== owned.dev || current.ino !== owned.ino) {
    throw new Error('Scratch directory changed before cleanup');
  }
  if (owned.removeOnDiscard || process.env.CI === 'true') {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    if (lstatSync(dir, { throwIfNoEntry: false })) throw new Error('Scratch directory still present after cleanup');
    return true;
  }
  try {
    // A hung desktop helper must not hold the browser lock indefinitely.
    // Wait for close even on timeout so a retry never races the old helper.
    const child = spawn('trash', [dir], { stdio: 'ignore', timeout: 10000, killSignal: 'SIGKILL' });
    const [status] = await once(child, 'close');
    return status === 0 && !lstatSync(dir, { throwIfNoEntry: false });
  } catch { return false; }
}

export async function discard(dir, what, { strict = false } = {}) {
  const owned = made.get(dir);
  if (!owned) return; // already discarded, or not made here: never removed
  // Share an in-flight removal, but leave failures retryable. Each caller
  // still decides whether a failed move to Trash must fail its run.
  owned.pending ??= remove(dir, owned).then(removed => {
    if (removed && made.get(dir) === owned) made.delete(dir);
    return removed;
  }).finally(() => { delete owned.pending; });
  if (!await owned.pending) {
    if (strict) throw new Error('Private browser profile cleanup failed');
    console.error(`${what} kept at ${dir}: trash failed`);
  }
}
