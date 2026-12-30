import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { runSignedOutWidths, widthPlan } from '../scripts/browser/signed-out-widths.mjs';
import { planSignedOutMatrix, signedOutCaseTags } from '../scripts/signed-out-plan.mjs';
import { nativeAuthShapes, reasons, screens, widths } from './fixtures/signed-out-cases.mjs';

const endpoints = ['state.json', 'history.json', 'history-continuity.json', 'results.json',
  'fleet-config.json', 'fleet-config/actions.json', 'board-settings.json', 'account-history.json'];
const subset = planSignedOutMatrix({ mode: 'subset', shapes: nativeAuthShapes, widths, reasons, screens, endpoints });

// Build the control from the input dimensions, independently of the planner and splitter.
function expectedTags(width, fullShape, sample) {
  const matrix = nativeAuthShapes.flatMap(shape =>
    (shape === fullShape ? [null, ...reasons] : [null, sample]).flatMap(reason =>
      screens.map(screen => `${width}/${shape}/${reason}/${screen}`)));
  const comparisons = [
    ...endpoints.flatMap(endpoint => screens.map(screen => `${width}/opaque-only/${endpoint}/${screen}`)),
    ...nativeAuthShapes.flatMap(shape => screens.map(screen =>
      `${width}/${shape}/${sample}/${screen}: cross-shape DOM invariant`)),
  ];
  return { matrix, comparisons, all: [...matrix, ...comparisons] };
}

test('both widths retain every ordered case and one preamble at either CPU tier', async () => {
  const expected = {
    390: expectedTags(390, '302 to SSO', 'refresh_failed'),
    1440: expectedTags(1440, '401', 'feed_not_received'),
  };
  assert.deepEqual([subset.matrixCases, subset.opaqueCases, subset.invariantCases], [520, 80, 80]);
  assert.deepEqual(signedOutCaseTags(subset), [...expected[390].all, ...expected[1440].all]);
  for (const cpus of [4, 5, 6, 32]) {
    const plan = structuredClone(subset), calls = [];
    const total = await runSignedOutWidths(plan, (width, part) => {
      const slice = widthPlan(plan, width, part);
      const tags = signedOutCaseTags(slice);
      calls.push([width, part, tags.length, slice.views[0].preamble !== false]);
      assert.deepEqual(tags, expected[width][part]);
      return tags;
    }, cpus);
    assert.equal(total, 680);
    assert.deepEqual(calls, cpus < 6 ? [[390, 'all', 340, true], [1440, 'all', 340, true]] : [
      [390, 'matrix', 260, false], [1440, 'matrix', 260, false],
      [390, 'comparisons', 80, true], [1440, 'comparisons', 80, true],
    ]);
    assert.deepEqual(plan, subset);
  }
});

test('smaller subsets keep input order and select the first shape of each available path in priority order', async () => {
  for (const shapes of [['HTML fragment', 'HTML body', 'HTML content type'], ['403', '401', '303 to SSO']]) {
    const plan = planSignedOutMatrix({ mode: 'subset', widths: [900, 320], shapes,
      reasons: ['feed_not_received', 'refresh_failed'], screens: ['desk'], endpoints: ['nested/state.json'] });
    plan.views[0].preamble = true;
    assert.deepEqual(plan.views.map(view => view.fullShape), [shapes[2], shapes[0]]);
    for (const cpus of [4, 6]) {
      const started = [];
      const total = await runSignedOutWidths(plan, (width, part) => {
        started.push(width);
        return signedOutCaseTags(widthPlan(plan, width, part));
      }, cpus);
      assert.equal(total, 22);
      assert.deepEqual(started, cpus === 4 ? [900, 320] : [900, 320, 900, 320]);
    }
  }
});

function swapSweep(view, target) {
  const index = view.matrix.findIndex(row => row.shape === view.fullShape);
  const full = view.matrix[index];
  const other = target ? view.matrix.find(row => row.shape === target) : view.matrix[index + 1];
  [full.reasons, other.reasons] = [other.reasons, full.reasons];
  return other.shape;
}

const faults = {
  'disabled source preamble': view => { view.preamble = false; },
  'missing final invariant': (view, plan) => { view.invariant.pop(); plan.invariantCases--; plan.caseCount--; },
  'missing final opaque row': (view, plan) => { view.opaque.pop(); plan.opaqueCases--; plan.caseCount--; },
  'foreign invariant screen': view => { view.invariant.at(-1).screen = 'foreign'; },
  'duplicate invariant': view => { view.invariant[1] = view.invariant[0]; },
  'swapped invariants': ({ invariant }) => { [invariant[0], invariant[1]] = [invariant[1], invariant[0]]; },
  'swapped opaque screens': ({ opaque }) => { [opaque[0], opaque[1]] = [opaque[1], opaque[0]]; },
  'reordered endpoint blocks': ({ opaque }) => { opaque.push(...opaque.splice(0, screens.length)); },
  'wrong sampled reason': view => { view.sampledReason = 'other'; },
  'swapped reason arrays': view => swapSweep(view),
  'shifted sweep and full shape together': view => { view.fullShape = swapSweep(view); },
  'same full path as the other width': (view, plan) => {
    const peer = plan.views.find(other => other !== view);
    view.fullShape = swapSweep(view, peer.fullShape);
  },
  'reordered full reasons': view => {
    const { reasons } = view.matrix.find(row => row.shape === view.fullShape);
    [reasons[1], reasons[2]] = [reasons[2], reasons[1]];
  },
  'missing warm entry': view => { view.matrix.at(-1).reasons[0] = 'cold'; },
  'wrong sample on one shape': view => { view.matrix.at(-1).reasons[1] = 'other'; },
  'swapped matrix shapes': ({ matrix }) => { [matrix[0], matrix[1]] = [matrix[1], matrix[0]]; },
};

async function assertRefused(plan, cpus) {
  const before = structuredClone(plan);
  let starts = 0;
  await assert.rejects(runSignedOutWidths(plan, (width, part) => {
    starts++;
    return signedOutCaseTags(widthPlan(plan, width, part));
  }, cpus), assert.AssertionError);
  assert.equal(starts, 0);
  assert.deepEqual(plan, before);
}

for (const [name, damage] of Object.entries(faults)) {
  test(`subset refuses ${name} before the first launch`, async () => {
    for (const cpus of [4, 6]) for (const index of [0, 1]) {
      const plan = structuredClone(subset);
      damage(plan.views[index], plan);
      await assertRefused(plan, cpus);
    }
  });
}

test('a shape present throughout the plan still needs a native path', async () => {
  for (const cpus of [4, 6]) {
    const plan = structuredClone(subset);
    const original = plan.shapes.pop();
    plan.shapes.push('unclassified');
    for (const view of plan.views) {
      view.matrix.at(-1).shape = 'unclassified';
      for (const row of view.invariant) if (row.shape === original) row.shape = 'unclassified';
    }
    await assertRefused(plan, cpus);
  }
});

test('matching widths cannot omit the warm entry, either required reason or all opaque work', async () => {
  for (const cpus of [4, 6]) {
    for (const missing of [null, 'refresh_failed', 'feed_not_received']) {
      const plan = structuredClone(subset);
      for (const view of plan.views) {
        const sweep = view.matrix.find(row => row.shape === view.fullShape).reasons;
        sweep[sweep.indexOf(missing)] = 'other';
      }
      await assertRefused(plan, cpus);
    }
    const empty = structuredClone(subset);
    for (const view of empty.views) view.opaque = [];
    empty.caseCount -= empty.opaqueCases;
    empty.opaqueCases = 0;
    await assertRefused(empty, cpus);
  }
});

test('each category and the aggregate are checked even when the tags are unchanged', async () => {
  for (const cpus of [4, 6]) {
    for (const key of ['matrixCases', 'opaqueCases', 'invariantCases', 'caseCount']) {
      await assertRefused({ ...structuredClone(subset), [key]: subset[key] - 1 }, cpus);
    }
    const plan = structuredClone(subset);
    plan.opaqueCases--;
    plan.matrixCases++;
    await assertRefused(plan, cpus);
  }
});

test('a reordered first report fails only after every launched child finishes', async () => {
  const plan = structuredClone(subset), finished = [];
  await assert.rejects(runSignedOutWidths(plan, async (width, part) => {
    const tags = signedOutCaseTags(widthPlan(plan, width, part));
    if (width === 390 && part === 'matrix') [tags[0], tags[1]] = [tags[1], tags[0]];
    else await setImmediate();
    finished.push([width, part]);
    return tags;
  }, 6), /390px matrix: incomplete or reordered signed-out cases/);
  assert.deepEqual(finished, [[390, 'matrix'], [1440, 'matrix'], [390, 'comparisons'], [1440, 'comparisons']]);
  assert.deepEqual(plan, subset);
});
