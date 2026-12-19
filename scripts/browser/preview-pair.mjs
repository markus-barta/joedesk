import { availableParallelism } from 'node:os';

export function runPreviewPair(proxy, actor, options) {
  return runPreviewCaptures([proxy, actor], options);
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

  const limit = Math.min(3, Math.floor(cpus / 2));
  for (let i = 0; i < captures.length; i += limit) {
    const batch = captures.slice(i, i + limit);
    const logs = batch.map(() => '');
    const outcomes = await Promise.allSettled(batch.map(async (capture, index) => {
      await capture(text => { logs[index] += text; });
    }));
    for (const log of logs) write(log);
    const errors = outcomes.filter(r => r.status === 'rejected').map(r => r.reason);
    if (errors.length === 1) throw errors[0];
    if (errors.length) throw new AggregateError(errors, 'Multiple preview captures failed');
  }
}
