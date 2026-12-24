import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributeBudgetTasks } from '../scripts/browser/budget-tasks.mjs';
import { captureMachineLoad, waitForQuietHost } from '../scripts/browser/machine-load.mjs';
import { createQuietWaitBudget } from '../scripts/browser/quiet-wait-budget.mjs';
import { PROBE_CALIBRATION, validateCalibration, calibrationEvidence } from '../scripts/browser/ratio-guard.mjs';
import { captureReferenceProbe } from '../scripts/browser/reference-probe.mjs';

test('adjacent tasks share a boundary receipt, but only overlapping renders and frames', () => {
  const tasks = [0, 60].map(startTime => ({ startTime, duration: 60 }));
  const frame = { startTime: 60, duration: 60 };
  const render = { reason: 'data', at: 20, ms: 40 };
  let reads = 0;
  const receipt = { get reason() { reads++; return 'history-worker'; }, at: 60, ms: 30 };
  const details = attributeBudgetTasks({ tasks, frames: [frame] }, [render, receipt], [{ name: 'live', start: 60, end: 70 }]);
  assert.equal(reads, 1);
  assert.deepEqual(details.map(d => d.events), [[render, receipt], [receipt]]);
  assert.deepEqual(details.map(d => d.frames), [[], [frame]]);
  assert.deepEqual(details.map(d => d.phases), [[], ['live']]);
  for (const bad of [{ duration: NaN }, { duration: -1 }, { duration: 0 }, { startTime: null }, { startTime: -1 },
    { startTime: Number.MAX_VALUE }, { startTime: Number.MAX_VALUE, duration: Number.MAX_VALUE }]) {
    assert.throws(() => attributeBudgetTasks({ tasks: [{ ...frame, ...bad }], frames: [] }, [], []), /Invalid budget task/);
  }
});

test('bad load readings and missing process lists are unavailable, never evidence of a quiet host', async () => {
  const load = () => Float64Array.of(NaN, -1, 0);
  const sample = captureMachineLoad({ load, platform: 'linux', parallelism: () => -1, cpuList: () => [],
    readFile: () => '', ps: () => ({ status: 0, stdout: '  \n' }) });
  assert.equal(sample.cpuCount, null);
  assert.equal(sample.browserProcesses, null);
  assert.equal(sample.availableParallelism, 'unavailable');
  assert.deepEqual(sample.loadavg, [null, null, 0]);
  const wait = await waitForQuietHost({ load, parallelism: () => 4, sleep: assert.fail, budget: createQuietWaitBudget() });
  assert.equal(wait.quiet, null);
});

test('probe evidence retains exactly the validated measurements and the most recent timestamp', async () => {
  let reads = 0;
  const sample = { layoutMedianMs: 4, jsMedianMs: 6, get medianMs() { reads++; return 10; },
    minMs: 9, maxMs: 12, reps: 7, extra: 'private' };
  const captured = await captureReferenceProbe({ s() {} }, () => sample, () => {}, () => new Date(2000));
  sample.layoutMedianMs = 20;
  assert.equal(reads, 1);
  assert.deepEqual(captured.probe, { layoutMedianMs: 4, jsMedianMs: 6, medianMs: 10, minMs: 9, maxMs: 12, reps: 7 });
  const md = calibrationEvidence([captured, {}, { probeCapturedAt: new Date(1000).toISOString() }], {});
  assert.doesNotMatch(md, /private/);
  assert.equal(JSON.parse(md.split('```json\n')[1].split('\n```')[0]).source.capturedAt, new Date(2000).toISOString());
  for (const field of ['layoutMedianMs', 'jsMedianMs']) {
    const record = structuredClone(PROBE_CALIBRATION);
    const cell = record.quiet['390'].results;
    cell[field] = cell.medianMs + 1;
    assert.throws(() => validateCalibration(record), /inconsistent medians/);
  }
});
