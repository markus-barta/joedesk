import { availableParallelism } from 'node:os';

// Only the two read-only captures share the frozen fixture. Keep two logical
// CPUs per browser, as in the functional gates, and report in proxy/actor order.
export async function runPreviewPair(proxy, actor, {
  cpus = availableParallelism(),
  write = text => process.stdout.write(text),
} = {}) {
  if (cpus < 4) {
    await proxy(write);
    await actor(write);
    return;
  }

  // The next checks mutate the proxy, and the caller closes the fixture on
  // failure. Neither may happen while a sibling is still capturing.
  const logs = ['', ''];
  const outcomes = await Promise.allSettled([proxy, actor].map(async (capture, i) => {
    await capture(text => { logs[i] += text; });
  }));
  for (const log of logs) write(log);
  const errors = outcomes.filter(r => r.status === 'rejected').map(r => r.reason);
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'Both preview captures failed');
}
