// Each width's cross-shape comparisons need a single, private reference map.
// Full runs have their own process shards and must never nest workers.
import assert from 'node:assert/strict';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { nativeAuthPaths, signedOutCaseTags } from '../signed-out-plan.mjs';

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

function validLabels(values) {
  if (!Array.isArray(values) || !values.length) return false;
  for (const value of values) if (typeof value !== 'string' || !value || value !== value.trim()) return false;
  return true;
}

function assertScreenBlocks(rows, key, values, screens, label) {
  assert.equal(rows.length, values.length * screens.length, `${label}: incomplete screen blocks`);
  let index = 0;
  for (const value of values) for (const screen of screens) {
    const row = rows[index++];
    assert.ok(row[key] === value && row.screen === screen, `${label}: expected ${value}/${screen} at #${index}`);
  }
}

// JOED-179 selects the first declared shape on each path, in path priority
// order. Matching reports alone cannot prove that the right work was selected.
function assertSubsetCoverage(plan) {
  const { shapes, screens, views } = plan;
  assert.ok(validLabels(shapes) && shapes.every(shape => Object.hasOwn(nativeAuthPaths, shape)),
    'signed-out subset requires classified native shapes');
  assert.ok(validLabels(screens), 'signed-out subset requires screens');
  const fullShapes = ['redirect', 'status', 'html-content-type', 'html-body']
    .map(path => shapes.find(shape => nativeAuthPaths[shape] === path)).filter(Boolean);
  assert.ok(fullShapes.length >= views.length, 'signed-out subset requires distinct full auth paths');
  const samples = ['refresh_failed', 'feed_not_received'];

  // Only the views carry the full reasons and endpoint order. Check the
  // first width's dimensions, then require both widths to cover them exactly.
  const sweep = views[0].matrix[shapes.indexOf(fullShapes[0])]?.reasons;
  assert.ok(Array.isArray(sweep) && sweep[0] === null && validLabels(sweep.slice(1)) &&
    samples.every(sample => sweep.includes(sample)),
    `${views[0].width}px: full sweep requires a warm entry and both sampled reasons`);
  const endpoints = [...new Set(views[0].opaque.map(row => row.endpoint))];
  assert.ok(validLabels(endpoints), 'signed-out subset requires opaque endpoints');

  for (const [i, view] of views.entries()) {
    const { width, matrix } = view;
    assert.equal(view.fullShape, fullShapes[i], `${width}px: wrong full signed-out shape`);
    assert.equal(view.sampledReason, samples[i], `${width}px: wrong sampled reason`);
    assert.equal(matrix.length, shapes.length, `${width}px: incomplete signed-out matrix`);
    for (const [j, shape] of shapes.entries()) {
      assert.equal(matrix[j].shape, shape, `${width}px: expected matrix shape ${shape} at #${j + 1}`);
      assert.deepEqual(matrix[j].reasons, shape === fullShapes[i] ? sweep : [null, samples[i]],
        `${width}px ${shape}: incomplete or reordered signed-out reasons`);
    }
    assertScreenBlocks(view.opaque, 'endpoint', endpoints, screens, `${width}px opaque`);
    assertScreenBlocks(view.invariant, 'shape', shapes, screens, `${width}px invariant`);
  }

  const screenCases = views.length * screens.length;
  const matrixCases = (sweep.length + 2 * (shapes.length - 1)) * screenCases;
  const opaqueCases = endpoints.length * screenCases;
  const invariantCases = shapes.length * screenCases;
  assert.equal(plan.matrixCases, matrixCases, 'signed-out matrix count');
  assert.equal(plan.opaqueCases, opaqueCases, 'signed-out opaque count');
  assert.equal(plan.invariantCases, invariantCases, 'signed-out invariant count');
  assert.equal(plan.caseCount, matrixCases + opaqueCases + invariantCases, 'signed-out subset total');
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
  const jobs = [];
  for (const { width, preamble } of plan.views) {
    assert.notEqual(preamble, false, `${width}px: disabled signed-out preamble`);
    let preambles = 0;
    for (const part of parts) {
      const slice = widthPlan(plan, width, part);
      const enabled = slice.views[0].preamble !== false;
      assert.equal(enabled, part !== 'matrix', `${width}px ${part}: wrong signed-out preamble`);
      if (enabled) preambles++;
      const planned = signedOutCaseTags(slice);
      assert.ok(planned.length && planned.every((tag, i) => tag === expected[position + i]),
        `${width}px ${part}: empty or reordered signed-out plan`);
      position += planned.length;
      jobs.push({ width, part, planned });
    }
    assert.equal(preambles, 1, `${width}px: expected one signed-out preamble`);
  }
  assert.equal(position, plan.caseCount, 'widths must cover the original signed-out plan exactly');
  assertSubsetCoverage(plan);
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
