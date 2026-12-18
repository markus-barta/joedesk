// The subset compares all auth shapes within a width. Keep that whole view,
// including its preamble, opaque cases and cross-shape references, together.
import assert from 'node:assert/strict';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { signedOutCaseTags } from '../signed-out-plan.mjs';

export function parallelWidths(plan, cpus = availableParallelism()) {
  // At most two browsers under the existing lock. Full runs already have
  // their own process shards and must never acquire nested workers.
  return plan.mode === 'subset' && plan.views.length === 2 && cpus >= 4;
}

export function widthPlan(plan, width) {
  const views = plan.views.filter(view => view.width === width);
  if (plan.mode !== 'subset' || views.length !== 1) throw new Error(`Invalid signed-out subset width: ${width}`);
  const [view] = views;
  const matrixCases = view.matrix.reduce((n, item) => n + item.reasons.length * plan.screens.length, 0);
  const opaqueCases = view.opaque.length, invariantCases = view.invariant.length;
  return { ...plan, views, matrixCases, opaqueCases, invariantCases, caseCount: matrixCases + opaqueCases + invariantCases };
}

function runWidth(width) {
  return new Promise((resolve, reject) => {
    const child = new Worker(new URL('./signed-out-pages.mjs', import.meta.url), {
      argv: ['--subset'], workerData: { width },
    });
    let tags, failure;
    child.once('message', report => { tags = report; });
    child.once('error', error => { failure = error; });
    child.once('exit', code => {
      if (failure) reject(failure);
      else if (code || !Array.isArray(tags)) reject(new Error(`Signed-out ${width}px worker exited ${code} without a complete report`));
      else resolve(tags);
    });
  });
}

export async function runSignedOutWidths(plan, run = runWidth) {
  // Even on failure, finish both teardowns before Results measures timings.
  const results = await Promise.allSettled(plan.views.map(async ({ width }) => {
    const tags = await run(width);
    assert.deepEqual(tags, signedOutCaseTags(widthPlan(plan, width)), `${width}px: incomplete or reordered signed-out cases`);
    return tags;
  }));
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
  const tags = results.flatMap(result => result.value);
  assert.equal(tags.length, plan.caseCount);
  assert.deepEqual(tags, signedOutCaseTags(plan), 'widths must cover the original signed-out plan exactly');
  return tags.length;
}
