// Each width's cross-shape comparisons need a single, private reference map.
// Full runs have their own process shards and must never nest workers.
import assert from 'node:assert/strict';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { signedOutCaseTags } from '../signed-out-plan.mjs';

export function parallelWidths(plan, cpus = availableParallelism()) {
  if (plan?.mode !== 'subset' || !Array.isArray(plan.views) || plan.views.length !== 2 ||
      !Number.isSafeInteger(cpus) || cpus < 4) return false;
  const [first, second] = plan.views;
  return Number.isSafeInteger(first?.width) && first.width > 0 &&
    Number.isSafeInteger(second?.width) && second.width > 0 && first.width !== second.width;
}

export function widthPlan(plan, width, part = 'all') {
  const views = plan?.mode === 'subset' && Array.isArray(plan.views) ? plan.views.filter(view => view?.width === width) : [];
  if (!Number.isSafeInteger(width) || width < 1 || views.length !== 1) throw new Error(`Invalid signed-out subset width: ${width}`);
  let [view] = views;
  if (part === 'matrix') view = { ...view, preamble: false, opaque: [], invariant: [] };
  else if (part === 'comparisons') view = { ...view, matrix: [] };
  else if (part !== 'all') throw new Error(`Invalid signed-out subset part: ${part}`);
  const matrixCases = view.matrix.reduce((n, item) => n + item.reasons.length * plan.screens.length, 0);
  const opaqueCases = view.opaque.length, invariantCases = view.invariant.length;
  return { ...plan, views: [view], matrixCases, opaqueCases, invariantCases, caseCount: matrixCases + opaqueCases + invariantCases };
}

export function sharedBoardURL(port) {
  if (port === undefined) return null;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid signed-out board port');
  return `http://127.0.0.1:${port}/joe/`;
}

function completeReport(tags) {
  if (!Array.isArray(tags) || !tags.length) return false;
  for (const tag of tags) if (typeof tag !== 'string' || !tag.trim()) return false;
  return true;
}

export function runWidth(width, part, script = new URL('./signed-out-pages.mjs', import.meta.url), port) {
  return new Promise((resolve, reject) => {
    if (!Number.isSafeInteger(width) || width < 1 || !['all', 'matrix', 'comparisons'].includes(part)) {
      throw new Error('Invalid signed-out worker width or part');
    }
    sharedBoardURL(port);
    const child = new Worker(script, {
      argv: ['--subset'], workerData: { width, part, port },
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
      else if (code || !completeReport(tags)) reject(new Error(`Signed-out ${width}px ${part} worker exited ${code} without a complete report`));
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
  assert.equal(new Set(expected).size, expected.length, 'signed-out cases must be unique');
  // Validate the entire split before starting a worker. Each report then
  // proves its exact slice of the original order without a second merge.
  let position = 0;
  const parts = cpus < 6 ? ['all'] : ['matrix', 'comparisons'];
  const jobs = plan.views.flatMap(({ width }) => parts.map(part => {
    const planned = signedOutCaseTags(widthPlan(plan, width, part));
    assert.ok(planned.length && planned.every((tag, i) => tag === expected[position + i]),
      `${width}px ${part}: empty or reordered signed-out plan`);
    position += planned.length;
    return { width, part, planned };
  }));
  assert.equal(position, plan.caseCount, 'widths must cover the original signed-out plan exactly');
  let comparisons = Promise.resolve();
  const tasks = jobs.map(({ width, part, planned }) => {
    const check = async () => {
      const tags = await run(width, part);
      assert.deepEqual(tags, planned, `${width}px ${part}: incomplete or reordered signed-out cases`);
    };
    if (part !== 'comparisons') return check();
    // Queue the next width after teardown, even if the previous one failed.
    // Keep both promises in plan order so neither failure can be swallowed.
    comparisons = comparisons.then(check, check);
    return comparisons;
  });
  const results = await Promise.allSettled(tasks);
  const failures = results.filter(result => result.status === 'rejected').map(result => result.reason);
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, 'Signed-out width workers failed');
  return position;
}
