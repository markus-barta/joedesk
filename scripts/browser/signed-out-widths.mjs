// Each width's cross-shape comparisons need a single, private reference map.
// Full runs have their own process shards and must never nest workers.
import assert from 'node:assert/strict';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { signedOutCaseTags } from '../signed-out-plan.mjs';

export function parallelWidths(plan, cpus = availableParallelism()) {
  return plan.mode === 'subset' && plan.views.length === 2 && plan.views[0].width !== plan.views[1].width &&
    Number.isInteger(cpus) && cpus >= 4;
}

export function widthPlan(plan, width, part = 'all') {
  const views = plan.views.filter(view => view.width === width);
  if (plan.mode !== 'subset' || views.length !== 1) throw new Error(`Invalid signed-out subset width: ${width}`);
  let [view] = views;
  if (part === 'matrix') view = { ...view, preamble: false, opaque: [], invariant: [] };
  else if (part === 'comparisons') view = { ...view, matrix: [] };
  else if (part !== 'all') throw new Error(`Invalid signed-out subset part: ${part}`);
  const matrixCases = view.matrix.reduce((n, item) => n + item.reasons.length * plan.screens.length, 0);
  const opaqueCases = view.opaque.length, invariantCases = view.invariant.length;
  return { ...plan, views: [view], matrixCases, opaqueCases, invariantCases, caseCount: matrixCases + opaqueCases + invariantCases };
}

export function runWidth(width, part, script = new URL('./signed-out-pages.mjs', import.meta.url)) {
  return new Promise((resolve, reject) => {
    const child = new Worker(script, {
      argv: ['--subset'], workerData: { width, part },
    });
    let tags, failure, received = false;
    child.on('message', report => {
      if (received) failure = new Error(`Signed-out ${width}px ${part} worker sent duplicate reports`);
      received = true;
      tags = report;
    });
    child.once('messageerror', error => { failure = error; });
    child.once('error', error => { failure = error; });
    child.once('exit', code => {
      if (failure) reject(failure);
      else if (code || !Array.isArray(tags)) reject(new Error(`Signed-out ${width}px ${part} worker exited ${code} without a complete report`));
      else resolve(tags);
    });
  });
}

// Reserve two CPUs per browser. On six CPUs, the two 260-case matrices
// overlap a third browser slot running the two 80-case comparisons in turn.
// Run each width's preamble once. Both parts verify all shapes and transports.
export async function runSignedOutWidths(plan, run = runWidth, cpus = 4) {
  if (!parallelWidths(plan, cpus)) throw new Error('Parallel signed-out widths require two distinct subset widths and at least four CPUs');
  const expected = signedOutCaseTags(plan);
  assert.equal(expected.length, plan.caseCount);
  async function check(width, part) {
    const planned = signedOutCaseTags(widthPlan(plan, width, part));
    const tags = await run(width, part);
    assert.deepEqual(tags, planned, `${width}px ${part}: incomplete or reordered signed-out cases`);
    return tags;
  }

  let comparisons = Promise.resolve();
  const tasks = plan.views.flatMap(({ width }) => {
    if (cpus < 6) return [check(width, 'all')];
    // Queue the next width after teardown, even if the previous one failed.
    // Keep both promises in plan order so neither failure can be swallowed.
    const compare = () => check(width, 'comparisons');
    comparisons = comparisons.then(compare, compare);
    return [check(width, 'matrix'), comparisons];
  });
  const results = await Promise.allSettled(tasks);
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
  const tags = results.flatMap(result => result.value);
  assert.equal(tags.length, plan.caseCount);
  assert.deepEqual(tags, expected, 'widths must cover the original signed-out plan exactly');
  return tags.length;
}
