import { availableParallelism } from 'node:os';

export function runPreviewPair(proxy, actor, { negatives = [], ...options } = {}) {
  return runPreviewCaptures([proxy, actor, ...negatives], options);
}

// As in the functional gates, reserve two logical CPUs per browser and cap
// at three. Join every started capture before fixture cleanup, even on failure.
export async function runPreviewCaptures(captures, {
  cpus = availableParallelism(),
  write = text => process.stdout.write(text),
} = {}) {
  if (cpus < 4) {
    for (const capture of captures) await capture(write);
    return;
  }

  // The two full previews take much longer than a single injected case.
  // Refill each free slot until the first failure, then drain the others.
  const limit = Math.min(3, Math.floor(cpus / 2), captures.length);
  const logs = [], failures = [];
  let next = limit;
  async function worker(first) {
    for (let i = first; i < captures.length; i = next++) {
      logs[i] = '';
      try { await captures[i](text => { logs[i] += text; }); }
      catch (error) { failures.push({ i, error }); }
      if (failures.length) return;
    }
  }
  await Promise.all(Array.from({ length: limit }, (_, i) => worker(i)));
  for (const log of logs) write(log);
  const errors = failures.sort((a, b) => a.i - b.i).map(f => f.error);
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'Multiple preview captures failed');
}
