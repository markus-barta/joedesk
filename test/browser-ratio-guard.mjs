import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { CI_GUARD, REFERENCE_BUDGET, TIMING_GUARDS, validateCalibration, attemptGuard, guardCheck,
  calibrationSummary, calibrationEvidence, reportCalibration, ratioCells } from '../scripts/browser/ratio-guard.mjs';
import { calibrateProbe, analyzeProbeCalibration, readProbeEvidence, readProbeFiles } from '../scripts/probe-calibrate.mjs';

// Each CLI input has a distinct name. Keep one private directory until
// all subprocesses and the summary writer have finished.
let dir;
before(() => { dir = mkdtempSync(join(tmpdir(), 'joed-ratio-guard-')); });
after(() => rm(dir, { recursive: true }));
const cli = fileURLToPath(new URL('../scripts/probe-calibrate.mjs', import.meta.url));
function runNode(...args) {
  return new Promise(resolve => execFile(process.execPath, args, { encoding: 'utf8', timeout: 15000 },
    (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr })));
}

const fixtureURL = new URL('./fixtures/probe-quiet.json', import.meta.url);
const fixture = readFileSync(fixtureURL, 'utf8');
const evidence = () => JSON.parse(fixture);
const baseline = calibrateProbe([evidence()]);
const calibrated = () => structuredClone(baseline);
const captured = medianMs => ({ probe: { medianMs } });

test('calibration overlaps bounded reads, drains failures and keeps file and error order', async () => {
  const files = Array.from({ length: 9 }, (_, i) => String(i + 1));
  const pending = new Set(), completed = [];
  let peak = 0;
  const read = async file => {
    pending.add(file);
    peak = Math.max(peak, pending.size);
    if (file === '1') await new Promise(resolve => setImmediate(resolve));
    else await Promise.resolve();
    pending.delete(file);
    completed.push(file);
    return Buffer.from(JSON.stringify({ source: { runId: file }, traces: [] }));
  };
  const records = await readProbeFiles(files, read);
  assert.deepEqual(records.map(r => r.source.runId), files);
  assert.equal(peak, 4);
  assert.notEqual(completed[0], '1');
  completed.length = 0;
  await assert.rejects(readProbeFiles(files, async file => {
    await read(file);
    throw Object.assign(new Error('private contents'), { code: file === '1' ? 'ENOENT' : 'EACCES' });
  }), { message: 'Evidence file 1: read failed (ENOENT)' });
  assert.deepEqual(completed.sort(), files.slice(0, 4));
  assert.equal(pending.size, 0);
});

test('even probe medians remain finite at the upper numeric boundary', () => {
  const first = evidence(), second = evidence();
  second.source.runId = '2';
  for (const record of [first, second]) {
    Object.assign(record.traces[0].probe, { medianMs: Number.MAX_VALUE, maxMs: Number.MAX_VALUE });
  }
  assert.equal(calibrateProbe([first, second]).quiet['1440']['board-live'].medianMs, Number.MAX_VALUE);
});

test('calibration refuses empty, malformed and non-UTF-8 inputs alongside a complete grid', async () => {
  await assert.rejects(readProbeFiles([], assert.fail), /No quiet run evidence/);
  for (const [invalid, message] of [
    [Buffer.from(' \r\n'), 'No quiet run evidence'],
    [Buffer.from('[]'), 'No quiet run evidence'],
    [Buffer.from('```json\n{"private":\n```'), 'Invalid JSON in quiet-probe evidence block'],
    [Buffer.from([255]), 'Invalid UTF-8'],
  ]) {
    await assert.rejects(readProbeFiles(['complete', 'bad'], file => file === 'bad' ? invalid : Buffer.from(fixture)),
      { message: `Evidence file 2: ${message}` });
  }
  assert.throws(() => calibrateProbe([null]), /Missing run source or traces/);
  const broken = evidence();
  broken.traces.push(null);
  assert.throws(() => calibrateProbe([broken]), /Invalid probe trace in 41276169961\/2/);
  const markdown = ['```json', fixture, '```', '```json', '{"traces":[]}', '```'].join('\r\n');
  assert.throws(() => calibrateProbe(readProbeEvidence(markdown)), /Missing run source or traces/);
  assert.throws(() => readProbeEvidence(markdown.slice(0, -3)), /Unterminated quiet-probe evidence block/);
});

test('fenced arrays contribute all runs and cannot hide damaged evidence behind a complete grid', async () => {
  const second = evidence();
  second.source.runId = '123';
  const block = value => ['```json', JSON.stringify(value), '```'].join('\r\n');
  const markdown = [block({ other: 42 }), block(evidence()), block([second])].join('\n');
  const inputs = await readProbeFiles(['index'], () => new TextEncoder().encode(markdown));
  assert.deepEqual(inputs, [evidence(), second]);
  assert.deepEqual(calibrateProbe(inputs), calibrateProbe([second, evidence()]));
  second.traces[2].load1 = 5;
  assert.throws(() => readProbeEvidence(markdown + '\n  ```json'), /Unterminated/);
  assert.throws(() => calibrateProbe(readProbeEvidence(block(evidence()) + '\n' + block([second]))), /load1/);
  assert.throws(() => calibrateProbe(readProbeEvidence(block([evidence(), null]))), /Missing run source/);
  assert.throws(() => readProbeEvidence(markdown + '\n```json\n{}\n```trailing'), /Unterminated/);
});

test('tied probe instants sort by exact numeric run ID and attempt, with stable timestamp spelling', () => {
  const runs = [['9', 1], ['10', 1], ['99999999999999999998', 3], ['99999999999999999999', 1], ['99999999999999999999', 2]]
    .map(([runId, attempt]) => {
      const record = evidence();
      Object.assign(record.source, { runId, attempt });
      record.traces[0].probeCapturedAt = '2026-11-04T10:00:00Z';
      return record;
    });
  const record = calibrateProbe(runs.toReversed());
  assert.deepEqual(record.sources, runs.map(r => r.source));
  assert.deepEqual(record.source, runs.at(-1).source);
  for (const run of runs) run.traces.reverse();
  assert.deepEqual(calibrateProbe(runs), record);
  record.sources[0].capturedAt = '2026-11-04T10:00:00.001Z';
  assert.throws(() => validateCalibration(record), /latest probe/);
});

test('one damaged probe invalidates a complete grid even if the aggregate medians look valid', () => {
  const good = evidence().traces[0].probe;
  const damaged = [{ jsMedianMs: 12 }, { layoutMedianMs: 11 }, { minMs: 11 }, { maxMs: 9 },
    { minMs: 0 }, { reps: 6 }, { reps: null }, { maxMs: undefined }].map(change => ({ ...good, ...change }));
  for (const phase of ['live', 'cold 9000 points']) {
    for (const probe of [undefined, null, {}, ...damaged]) {
      const record = evidence(), row = record.traces[0];
      record.traces.push({ ...row, phase, probe, probeCapturedAt: '2026-11-04T10:00:01Z' });
      assert.throws(() => calibrateProbe([record]), /probe unavailable or invalid/);
    }
  }
  const record = evidence(), row = record.traces[0];
  row.machineLoad = { loadavg: [1, 2, 3] };
  row.load1 = null;
  assert.throws(() => calibrateProbe([record]), /load1/);
  delete row.load1;
  assert.deepEqual(calibrateProbe([record]), calibrated());
});

const busyFinalAttempt = () => ({ attempt: 2, attempts: 2, remeasured: true,
  quietWait: { waitedSeconds: 300, quiet: false, skipped: false, startLoad1: 43, endLoad1: 51, threshold: 3 } });

test('empty checks and malformed conditions cannot pass or earn a busy-host exception', () => {
  const check = conditions => guardCheck('Board', conditions, busyFinalAttempt(), [...TIMING_GUARDS, 'worker']);
  for (const invalid of [null, [], {}, '', Object.create({ worker: true })]) {
    assert.throws(() => check(invalid), /budget conditions/);
  }
  for (const values of [{ worker: false }, { worker: 'false' }, ...[null, undefined, 0, 'true', NaN].map(taskBudget => ({ taskBudget }))]) {
    const verdict = check(values);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.inconclusive, false);
    assert.deepEqual(verdict.failed, Object.keys(values));
  }
  let reads = 0;
  assert.equal(check({ get taskBudget() { return ++reads === 1 ? null : false; } }).ok, false);
  assert.equal(reads, 1);
});

test('JOED-197: every timing-only failure after an unsatisfied final quiet wait is inconclusive and not failed', () => {
  for (const skipped of [false, true]) {
    for (let mask = 1; mask < 1 << TIMING_GUARDS.length; mask++) {
      const conditions = Object.freeze({ worker: true,
        ...Object.fromEntries(TIMING_GUARDS.map((key, i) => [key, !(mask & 1 << i)])) });
      const row = busyFinalAttempt();
      Object.assign(row.quietWait, { skipped, ...(skipped ? { skipReason: 'budget exhausted' } : {}) });
      const before = JSON.stringify({ row, conditions });
      const verdict = guardCheck('1024: render budget', conditions, row, TIMING_GUARDS);
      assert.equal(verdict.ok, true);
      assert.equal(verdict.inconclusive, true);
      assert.ok(verdict.failed.length > 0 && verdict.failed.every(key => TIMING_GUARDS.includes(key)));
      assert.ok(verdict.name.endsWith(`${verdict.inconclusiveReason}: inconclusive`));
      assert.ok(verdict.inconclusiveReason.includes(`quiet wait ${skipped ? 'skipped: budget exhausted' : 'expired'} at load1=51.00, threshold 3`));
      assert.equal(JSON.stringify({ row, conditions }), before);
    }
  }
});

test('JOED-197: inherited wait fields cannot substitute for explicit measurements', () => {
  const conditions = { worker: true, taskBudget: false };
  const row = busyFinalAttempt();
  for (const key of ['quiet', 'endLoad1', 'threshold']) {
    const quietWait = Object.assign(Object.create(row.quietWait), row.quietWait);
    delete quietWait[key];
    const verdict = guardCheck('Board', conditions, { ...row, quietWait }, TIMING_GUARDS);
    assert.deepEqual(verdict, { name: 'Board', conditions, failed: ['taskBudget'], ok: false, inconclusive: false }, key);
  }
});

test('JOED-197: missing end load keeps the over-cap failure without consulting other samples', () => {
  const row = { ...busyFinalAttempt(), hostTooSlowToJudge: true, k: 3.5, cap: 3,
    quietWait: { quiet: false, threshold: 3, get startLoad1() { assert.fail('start load'); } },
    get machineLoad() { assert.fail('attempt load'); } };
  const conditions = { renderBudget: false };
  const verdict = guardCheck('Results', conditions, row, TIMING_GUARDS);
  assert.deepEqual(verdict, { name: 'Results; k = 3.50× (cap 3×); host too slow to judge (absolute guards applied)',
    conditions, failed: ['renderBudget'], ok: false, inconclusive: false });
});

test('JOED-197: neither a busy start nor another machine sample can rescue invalid final wait evidence', () => {
  const conditions = { worker: true, taskBudget: false };
  const failure = { name: 'timing', conditions, failed: ['taskBudget'], ok: false, inconclusive: false };
  for (const skipped of [false, true]) {
    const row = busyFinalAttempt();
    const wait = { ...row.quietWait, skipped };
    const check = quietWait => guardCheck('timing', conditions, { ...row, quietWait }, TIMING_GUARDS);
    assert.deepEqual(check({ quiet: false, skipped, startLoad1: 43, threshold: 3 }), failure);
    row.machineLoad = { loadavg: [42] };
    assert.deepEqual(check({ quiet: false, skipped, threshold: 3 }), failure);
    assert.deepEqual(check({ quiet: false, skipped, endLoad1: 51 }), failure);
    for (const quiet of [true, null, undefined, 0, 'false']) {
      assert.deepEqual(check({ ...wait, quiet }), failure);
    }
    for (const value of [undefined, null, 0, -1, NaN, Infinity, -Infinity, '9', true, [9], {}]) {
      assert.deepEqual(check({ ...wait, endLoad1: value }), failure, `endLoad1=${value}, skipped=${skipped}`);
      assert.deepEqual(check({ ...wait, threshold: value }), failure, `threshold=${value}, skipped=${skipped}`);
    }
    Object.assign(row, { hostTooSlowToJudge: true, k: 3.5, cap: 3 });
    assert.deepEqual(check({ ...wait, endLoad1: 3 }), { ...failure,
      name: 'timing; k = 3.50× (cap 3×); host too slow to judge (absolute guards applied)' });
  }
});

test('JOED-197: the decision and reason share one unrounded final load and threshold', () => {
  for (const endLoad1 of [3, 3.0000000000000004]) {
    let loads = 0, thresholds = 0;
    const quietWait = { quiet: false, startLoad1: 43,
      get endLoad1() { return ++loads === 1 ? endLoad1 : 1; },
      get threshold() { return ++thresholds === 1 ? 3 : 5; },
    };
    const row = { ...busyFinalAttempt(), quietWait, machineLoad: { loadavg: [1] } };
    const verdict = guardCheck('timing', { taskBudget: false }, row, TIMING_GUARDS);
    assert.deepEqual([loads, thresholds], [1, 1]);
    assert.equal(verdict.ok, endLoad1 > 3);
    assert.equal(verdict.inconclusive, endLoad1 > 3);
    assert.equal(verdict.inconclusiveReason, endLoad1 > 3
      ? 'host too busy to judge (quiet wait expired at load1=3.00, threshold 3)' : undefined);
  }
});

test('JOED-197: functional failures remain hard failures after an unsatisfied quiet wait', () => {
  for (const functional of ['worker', 'measured', 'switchRenders', 'finite', 'unknownBudget']) {
    for (const timingOK of [false, true]) {
      const conditions = { [functional]: false, renderBudget: timingOK };
      const verdict = guardCheck('functional check', conditions, busyFinalAttempt(), TIMING_GUARDS);
      assert.equal(verdict.ok, false);
      assert.equal(verdict.inconclusive, false);
      assert.equal(verdict.name, 'functional check');
    }
  }
});

test('JOED-197: over-cap inconclusive names retain the measured ratio and cap', () => {
  for (const skipped of [false, true]) {
    const row = { ...busyFinalAttempt(), hostTooSlowToJudge: true, k: 3.5, cap: 3 };
    row.quietWait.skipped = skipped;
    const verdict = guardCheck('render budget', { renderBudget: false }, row, TIMING_GUARDS);
    assert.equal(verdict.ok, true);
    assert.equal(verdict.inconclusive, true);
    assert.match(verdict.name, /; k = 3\.50× \(cap 3×\); host too busy to judge.*: inconclusive$/);
  }
});

test('JOED-197: quiet final waits, first attempts, absent waits and passing checks keep their outcomes', () => {
  for (const row of [
    { ...busyFinalAttempt(), quietWait: { quiet: true } },
    { ...busyFinalAttempt(), quietWait: { quiet: true, skipped: true } },
    { ...busyFinalAttempt(), quietWait: undefined },
    { ...busyFinalAttempt(), attempt: 1 },
    { ...busyFinalAttempt(), remeasured: false },
  ]) {
    const verdict = guardCheck('render budget', { renderBudget: false }, row, TIMING_GUARDS);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.inconclusive, false);
    assert.equal(verdict.name, 'render budget');
  }
  const passing = guardCheck('render budget', { renderBudget: true }, busyFinalAttempt(), TIMING_GUARDS);
  assert.equal(passing.ok, true);
  assert.equal(passing.inconclusive, false);
  const overCap = guardCheck('render budget', { renderBudget: false }, {
    ...busyFinalAttempt(), quietWait: { quiet: true }, hostTooSlowToJudge: true, k: 3.5, cap: 3,
  }, TIMING_GUARDS);
  assert.equal(overCap.ok, false);
  assert.match(overCap.name, /host too slow to judge \(absolute guards applied\)$/);
});

test('JOED-197: the default summary writer appends visible inconclusive checks to GITHUB_STEP_SUMMARY', () => {
  const path = join(dir, 'summary.md');
  writeFileSync(path, 'Existing summary\n\n');
  const verdict = guardCheck('1024: Results render budget', { renderBudget: false }, busyFinalAttempt(), TIMING_GUARDS);
  const previous = process.env.GITHUB_STEP_SUMMARY;
  try {
    process.env.GITHUB_STEP_SUMMARY = path;
    reportCalibration({ status: 'uncalibrated', cap: 3 }, [{ inconclusiveChecks: [verdict], loadOwners: ['chrome', 'node'] }]);
  } finally {
    if (previous === undefined) delete process.env.GITHUB_STEP_SUMMARY;
    else process.env.GITHUB_STEP_SUMMARY = previous;
  }
  const summary = readFileSync(path, 'utf8');
  assert.match(summary, /^Existing summary/);
  assert.match(summary, /\*\*Inconclusive:\*\* 1024: Results render budget; host too busy to judge/);
  assert.match(summary, /Top load owners by summed pcpu \(lifetime-average CPU, names only\): chrome, node/);
});

test('JOED-187 (d/f): ratios floor at one and use only the same width and kind', () => {
  const calibration = calibrated();
  for (const [width, kind, quiet] of [['1440', 'board-live', 10], ['1024', 'board-live', 20], ['390', 'board-live', 40], ['1440', 'results', 20]]) {
    for (const [now, k] of [[quiet / 2, 1], [quiet, 1], [quiet * 1.6, 1.6]]) {
      const guard = attemptGuard(CI_GUARD, true, calibration, width, kind, captured(now), calibration.source);
      assert.equal(guard.k, k);
      assert.deepEqual(guard.limitMs, { patchMs: 40 * k, historyMs: 125 * k, taskMs: 125 * k });
    }
  }
  assert.equal(attemptGuard(REFERENCE_BUDGET, false, calibration, '1440', 'results', captured(700), calibration.source).k, 1);
});

test('absent and zero probes keep absolute limits, and invalid baselines cannot be divisors', () => {
  const calibration = calibrated();
  const guard = sample => attemptGuard(CI_GUARD, true, calibration, '1440', 'board-live', sample, calibration.source);
  for (const sample of [undefined, null, {}, { probe: null }, { probe: {} },
    ...[0, -1, null, '20', NaN, Infinity].map(captured)]) {
    const result = guard(sample);
    assert.equal(result.k, 1);
    assert.equal(result.hostTooSlowToJudge, false);
    assert.match(result.ratioReason, /probe unavailable/);
    assert.deepEqual(result.limitMs, { patchMs: 40, historyMs: 125, taskMs: 125 });
  }
  for (const value of [0, -1, NaN, Infinity, undefined]) {
    calibration.quiet['1440']['board-live'].medianMs = value;
    assert.throws(() => guard(captured(20)), /Invalid probe calibration.*medianMs/);
  }
});

test('the ratio uses one reading and the exact cap, even when both sides display identically', () => {
  const calibration = calibrated();
  const guard = probe => attemptGuard(CI_GUARD, true, calibration, '1440', 'board-live', { probe }, calibration.source);
  let reads = 0;
  const atCap = guard({ get medianMs() { reads++; return reads === 1 ? 30 : 0; } });
  assert.equal(reads, 1);
  assert.equal(atCap.k, 3);
  assert.equal(atCap.hostTooSlowToJudge, false);
  assert.deepEqual(atCap.limitMs, { patchMs: 120, historyMs: 375, taskMs: 375 });
  const above = guard({ medianMs: 30.000000000000004 });
  assert.ok(above.k > 3);
  assert.equal(above.hostTooSlowToJudge, true);
  assert.deepEqual(above.limitMs, { patchMs: 40, historyMs: 125, taskMs: 125 });
  for (const result of [atCap, above]) assert.match(ratioCells(result, CI_GUARD), /^ 3\.00 \|/);
  calibration.quiet['1440']['board-live'] = { layoutMedianMs: 0.1, jsMedianMs: 0.1, medianMs: 0.2 };
  const overflow = guard({ medianMs: Number.MAX_VALUE });
  assert.equal(overflow.k, 1);
  assert.match(overflow.ratioReason, /overflow/);
  assert.deepEqual(overflow.limitMs, above.limitMs);
});

test('JOED-187 M2: calibration applies only to its exact host and Chrome, including hosted fallback', () => {
  const calibration = calibrated();
  for (const runSource of [{ ...calibration.source, host: 'ubuntu-latest' }, { ...calibration.source, chrome: 'HeadlessChrome upgraded' }, {}]) {
    const guard = attemptGuard(CI_GUARD, true, calibration, '1440', 'board-live', captured(16), runSource);
    assert.equal(guard.k, 1);
    assert.deepEqual(guard.limitMs, { patchMs: 40, historyMs: 125, taskMs: 125 });
    assert.equal(guard.hostTooSlowToJudge, false);
    assert.equal(guard.ratioReason, `calibration is for quiet-fixture/HeadlessChrome fixture, this run is ${runSource.host ?? 'unknown'}/${runSource.chrome ?? 'unknown'}: absolute guards`);
  }
  assert.equal(attemptGuard(CI_GUARD, true, calibration, '1440', 'board-live', captured(16), calibration.source).k, 1.6);
});

test('JOED-187 L3: tables round only display values and keep exact ratio and limits in evidence', () => {
  const calibration = calibrated();
  const guard = attemptGuard(CI_GUARD, true, calibration, '1440', 'board-live', captured(13.740000000000002), calibration.source);
  const before = JSON.stringify(guard);
  assert.match(ratioCells(guard, CI_GUARD), /1\.37 \| 55\.0 \/ 171\.8 \/ 171\.8/);
  assert.equal(JSON.stringify(guard), before);
  assert.equal(guard.limitMs.patchMs, 40 * guard.k);
});

test('JOED-187 (g): strict calibration validator rejects malformed records and accepts the shipped calibrated record', () => {
  const shipped = JSON.parse(readFileSync(new URL('../scripts/browser/probe-calibration.json', import.meta.url)));
  assert.deepEqual(validateCalibration(shipped), shipped);
  assert.equal(shipped.status, 'calibrated');
  assert.equal(shipped.cap, 3);
  assert.deepEqual(shipped.sources.map(s => [s.runId, s.host, s.chrome]), [['42538794854', 'agm2', 'Chrome/151.0.7922.75'], ['42543351170', 'agm2', 'Chrome/151.0.7922.75']]);
  const mutations = [
    r => { delete r.quiet['390']; },
    r => { r.quiet['1440']['board-live'].medianMs = Infinity; },
    r => { r.quiet['1440']['board-live'].layoutMedianMs = NaN; },
    r => { r.quiet['1440']['board-live'].jsMedianMs = '4'; },
    r => { r.quiet['1440']['board-live'].medianMs = 0; },
    ...[1000, 3.01, 1, 0, -1, Infinity, '3'].map(cap => r => { r.cap = cap; }),
    r => { r.quiet['1440'].unknown = r.quiet['1440'].results; },
    r => { delete r.quiet['1024'].results; },
    r => { r.source.capturedAt = '2026-02-31T12:00:00Z'; },
    r => { r.source.host = ''; },
    r => { r.source.attempt = 0; },
    r => { r.source.attempt = Number.MAX_SAFE_INTEGER + 1; },
    r => { r.source.runId = 'run|bad'; },
    r => { r.source.runId = 'local-12345'; },
    r => { r.sources = null; },
    r => { r.extra = true; },
  ];
  for (const mutate of mutations) { const record = calibrated(); mutate(record); assert.throws(() => validateCalibration(record), /Invalid probe calibration/); }
  for (const record of [null, [], {}, { status: 'unknown', cap: 3 }, { status: 'uncalibrated' }, { status: 'uncalibrated', cap: 3, quiet: {} }]) {
    assert.throws(() => validateCalibration(record), /Invalid probe calibration/);
  }
});

test('JOED-187 L1: calibration evidence and records require GitHub run ids', () => {
  const record = calibrated();
  for (const runId of ['123 ', '12\u00a03', '12\u200b3', 'abc', 'local-42', '0', '012', '123456789012345678901', '', 41276169961, null]) {
    const invalid = evidence(); invalid.source.runId = runId;
    assert.throws(() => calibrateProbe([invalid]), /source.runId/);
    assert.throws(() => validateCalibration({ ...record, source: { ...record.source, runId } }), /source.runId/);
    assert.throws(() => validateCalibration({ ...record, sources: [{ ...record.source, runId }, record.source] }), /source.runId/);
  }
  for (const runId of ['41276169961', '1', '12345678901234567890']) {
    const valid = evidence(); valid.source.runId = runId;
    assert.equal(calibrateProbe([valid]).source.runId, runId);
    assert.equal(validateCalibration({ ...record, source: { ...record.source, runId } }).source.runId, runId);
  }
});

test('JOED-187 L1: local run sources keep absolute guards and lossless evidence without calibration validation', () => {
  const local = evidence(); local.source.runId = 'local-42';
  const runSource = local.source;
  const uncalibrated = validateCalibration({ status: 'uncalibrated', cap: 3 });
  const guard = attemptGuard(CI_GUARD, true, uncalibrated, '1440', 'board-live', captured(16), runSource);
  assert.equal(guard.k, 1);
  assert.deepEqual(guard.limitMs, { patchMs: 40, historyMs: 125, taskMs: 125 });
  assert.equal(guard.ratioReason, 'uncalibrated: absolute guards');
  assert.equal(attemptGuard(CI_GUARD, true, calibrated(), '1440', 'board-live', captured(16), runSource).k, 1.6);
  const [written] = readProbeEvidence(calibrationEvidence(local.traces, runSource));
  assert.deepEqual(written.source, runSource);
  assert.throws(() => calibrateProbe([written]), /source.runId/);
});

async function checkMultipleRuns() {
  const records = [1, 2, 4].map((scale, i) => {
    const r = evidence(); r.source.runId = `4127616996${i}`;
    // A launch timestamp deliberately later than the probe must be ignored.
    r.source.capturedAt = '2026-11-04T12:00:00.000Z';
    for (const row of r.traces) {
      row.probeCapturedAt = `2026-11-04T10:0${i}:00.000Z`;
      for (const field of ['layoutMedianMs', 'jsMedianMs', 'medianMs', 'minMs', 'maxMs']) row.probe[field] *= scale;
    }
    for (const width of ['1440', '1024', '390']) {
      const live = r.traces.find(row => row.viewport === width && row.kind === 'board-live');
      const medianMs = live.probe.medianMs * 1.5;
      r.traces.push({ ...live, phase: 'cold 9000 points', probe: { ...live.probe, medianMs, minMs: medianMs - 1, maxMs: medianMs + 1 } });
    }
    return r;
  });
  const { record, spread, coldLiveRatio } = analyzeProbeCalibration(records);
  assert.deepEqual(record.quiet['1440']['board-live'], { layoutMedianMs: 8, jsMedianMs: 12, medianMs: 20 });
  assert.deepEqual(record.quiet['390'].results, { layoutMedianMs: 64, jsMedianMs: 96, medianMs: 160 });
  assert.deepEqual(spread['1440']['board-live'].medianMs, { min: 10, max: 40 });
  assert.deepEqual(coldLiveRatio, { 1440: 1.5, 1024: 1.5, 390: 1.5 });
  assert.equal(record.sources.length, 3);
  assert.deepEqual(record.sources.map(s => s.runId), ['41276169960', '41276169961', '41276169962']);
  assert.equal(record.source.capturedAt, '2026-11-04T10:02:00.000Z');
  assert.ok(calibrationSummary(record).includes('41276169960/2 at 2026-11-04T10:00:00.000Z'));
  assert.equal(calibrateProbe(records.slice(0, 2)).quiet['1440']['board-live'].medianMs, 15, 'even run counts use the middle pair');
  const repeated = structuredClone(records);
  repeated[0].traces.push({ ...repeated[0].traces[0], probe: { layoutMedianMs: 400, jsMedianMs: 600, medianMs: 1000 } });
  assert.throws(() => analyzeProbeCalibration(repeated), /duplicate probe evidence/);
  repeated[0].traces.at(-1).probeCapturedAt = '2026-11-04T10:00:01.000Z';
  const repeatedAnalysis = analyzeProbeCalibration(repeated);
  assert.equal(repeatedAnalysis.record.quiet['1440']['board-live'].medianMs, 30, 'all recorded sample medians contribute within their cell');
  assert.deepEqual(repeatedAnalysis.spread['1440']['board-live'].medianMs, { min: 10, max: 1000 });
  const paths = records.map((r, i) => { const path = join(dir, `run-${i}.json`); writeFileSync(path, JSON.stringify(r)); return path; });
  const splitPaths = records.slice(0, 2).flatMap((r, i) => {
    const bundles = [r.traces.filter(row => row.kind === 'board-live'),
      ...['1440', '1024', '390'].map(width => r.traces.filter(row => row.kind === 'results' && row.viewport === width))];
    return bundles.map((traces, j) => {
      const path = join(dir, `run-${i}-phase-${j}.json`);
      writeFileSync(path, JSON.stringify({ source: r.source, traces }));
      return path;
    });
  });
  const [run, duplicate, split] = await Promise.all([
    runNode(cli, ...paths), runNode(cli, paths[0], paths[0]), runNode(cli, ...splitPaths),
  ]);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), record);
  assert.match(run.stderr, /1440\/board-live spread \(ms\): layoutMedianMs 4\.0–16\.0, jsMedianMs 6\.0–24\.0, medianMs 10\.0–40\.0/);
  for (const width of ['1440', '1024', '390']) assert.ok(run.stderr.includes(`${width} cold/live ratio: 1.50`));
  assert.equal(duplicate.status, 1, duplicate.stderr);
  assert.equal(duplicate.stdout, '');
  assert.match(duplicate.stderr, /duplicate probe evidence/);
  assert.equal(split.status, 0, split.stderr);
  assert.deepEqual(JSON.parse(split.stdout), calibrateProbe(records.slice(0, 2)));
  assert.throws(() => calibrateProbe(Array.from({ length: 6 }, (_, i) => ({ ...evidence(), source: { ...evidence().source, runId: `4127616996${i}` } }))), /1–5/);
  for (const mutate of [r => { r.source.runId = 'local-42'; }, r => { delete r.traces[0].probeCapturedAt; }]) {
    const invalid = evidence(); mutate(invalid); assert.throws(() => calibrateProbe([invalid]));
  }
  const missing = structuredClone(records); missing[1].traces = missing[1].traces.filter(r => r.kind !== 'results');
  assert.throws(() => calibrateProbe(missing), /Missing quiet probe/);
  for (const change of [r => { r.sources[0].host = 'other'; }, r => { r.sources.push(r.sources[0]); }]) {
    const invalid = structuredClone(record); change(invalid); assert.throws(() => validateCalibration(invalid));
  }
}

test('JOED-187 L1: calibration refuses duplicate probe instants with different timestamp spelling', () => {
  const record = evidence();
  const row = structuredClone(record.traces[0]);
  row.probeCapturedAt = row.probeCapturedAt.replace('.000Z', 'Z');
  assert.equal(Date.parse(row.probeCapturedAt), Date.parse(record.traces[0].probeCapturedAt));
  record.traces.push(row);
  assert.throws(() => calibrateProbe([record]), /duplicate probe evidence/);
});

test('JOED-187 L1: calibration refuses renamed phases within the same cold/live bucket', () => {
  for (const bucket of ['results', 'cold']) {
    const record = evidence();
    let row = record.traces.find(row => row.kind === 'results');
    if (bucket === 'cold') {
      row = { ...record.traces[0], phase: 'cold 9000 points' };
      record.traces.push(row);
      assert.deepEqual(calibrateProbe([record]), calibrated(), 'cold and live probes remain distinct');
    }
    record.traces.push({ ...row, phase: `${row.phase} renamed` });
    assert.throws(() => calibrateProbe([record]), /duplicate probe evidence/, bucket);
  }
});

test('JOED-187 L1: calibration refuses unparseable probe timestamps', () => {
  for (const timestamp of ['not-a-timestamp', '2026-13-04T10:00:00.000Z']) {
    const record = evidence();
    record.traces[0].probeCapturedAt = timestamp;
    assert.throws(() => calibrateProbe([record]), /source.capturedAt/);
  }
});

test('JOED-187 L1: calibration accepts genuinely different runs with distinct probe instants', () => {
  const first = evidence(), second = evidence();
  second.source.runId = '41276169962';
  second.source.capturedAt = '2026-11-04T11:00:00.000Z';
  for (const row of second.traces) row.probeCapturedAt = second.source.capturedAt;
  const result = calibrateProbe([first, second]);
  assert.deepEqual(result.quiet, calibrated().quiet);
  assert.deepEqual(result.sources.map(source => source.runId), [first.source.runId, second.source.runId]);
});

async function checkInvalidImport() {
  writeFileSync(join(dir, 'ratio-guard.mjs'), readFileSync(new URL('../scripts/browser/ratio-guard.mjs', import.meta.url)));
  writeFileSync(join(dir, 'probe-calibration.json'), '{"status":"calibrated","cap":0}');
  const run = await runNode('--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(join(dir, 'ratio-guard.mjs')).href)})`);
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /Invalid probe calibration/);
}

async function checkFixtureCLI() {
  const before = readFileSync(fixtureURL, 'utf8');
  const paths = [5, 8, null].map(load1 => {
    const loaded = evidence();
    loaded.traces[0].load1 = load1;
    const path = join(dir, `loaded-${load1}.json`);
    writeFileSync(path, JSON.stringify(loaded));
    return path;
  });
  const [run, ...failures] = await Promise.all([fileURLToPath(fixtureURL), ...paths].map(path => runNode(cli, path)));
  assert.equal(run.status, 0, run.stderr);
  const record = JSON.parse(run.stdout);
  assert.deepEqual(record, calibrated());
  assert.deepEqual(record.source, evidence().source);
  assert.deepEqual(record.quiet['390'].results, { layoutMedianMs: 32, jsMedianMs: 48, medianMs: 80 });
  assert.deepEqual(record.quiet['1440']['board-live'], { layoutMedianMs: 4, jsMedianMs: 6, medianMs: 10 });
  assert.equal(record.cap, 3);
  assert.equal(readFileSync(fixtureURL, 'utf8'), before);
  for (const rejected of failures) {
    assert.equal(rejected.status, 1, rejected.stderr);
    assert.equal(rejected.stdout, '');
    assert.match(rejected.stderr, /load1/);
  }
}

test('JOED-187 (h): calibration rejects missing probes, incomplete grids and mixed provenance, and preserves lossless index evidence', () => {
  for (const mutate of [r => { r.traces[0].probe = null; }, r => { r.traces.pop(); }, r => { r.traces[0].kind = 'unknown'; }]) {
    const record = evidence(); mutate(record); assert.throws(() => calibrateProbe([record]));
  }
  for (const field of ['host', 'chrome']) {
    const mixed = evidence(); mixed.source[field] = 'other';
    assert.throws(() => calibrateProbe([evidence(), mixed]), /mixes hosts or Chromes/);
  }
  const first = evidence(), second = evidence();
  first.traces = first.traces.filter(r => r.kind === 'board-live');
  second.traces = second.traces.filter(r => r.kind === 'results');
  const markdown = [first, second].map(record => calibrationEvidence(record.traces.map(row => ({ ...row, machineLoad: { loadavg: [row.load1, 1, 1] } })), record.source)).join('\n');
  assert.deepEqual(calibrateProbe(readProbeEvidence(markdown)), calibrated());
  assert.deepEqual(calibrateProbe(readProbeEvidence(JSON.stringify([first, second]))), calibrated());
  const cold = evidence(); cold.traces.push({ ...cold.traces[0], phase: 'cold 9000 points', probe: { layoutMedianMs: 999, jsMedianMs: 999, medianMs: 1998 } });
  assert.deepEqual(calibrateProbe([cold]), calibrated(), 'cold evidence is checked but does not alter board-live calibration');
  cold.traces.at(-1).probe = null;
  assert.throws(() => calibrateProbe([cold]), /probe unavailable/);
});

test('JOED-187: injected step summary records exact calibration provenance or uncalibrated absolute guards', () => {
  const summaries = [];
  const write = text => summaries.push(text);
  reportCalibration({ status: 'uncalibrated', cap: 3 }, [], write);
  reportCalibration(calibrated(), [], write);
  assert.equal(summaries.length, 2);
  const summary = summaries.join('');
  assert.match(summary, /uncalibrated: absolute guards/);
  assert.ok(summary.includes(calibrationSummary(calibrated())));
  for (const value of Object.values(evidence().source)) assert.ok(summary.includes(String(value)));
  assert.doesNotMatch(summary, /Host too slow to judge:/);
});

test('JOED-187 (j): summary groups all widths and kinds and retains the worst over-cap ratio without changing evidence', () => {
  const calibration = calibrated();
  const traces = [];
  for (const width of ['1440', '1024', '390']) {
    for (const kind of ['board-live', 'results']) {
      const quiet = calibration.quiet[width][kind].medianMs;
      for (const k of [3.5, 4.234, 1.6]) {
        traces.push({ viewport: width, ...attemptGuard(CI_GUARD, true, calibration, width, kind, captured(quiet * k), calibration.source) });
      }
    }
  }
  const before = JSON.stringify(traces);
  const summaries = [];
  reportCalibration(calibration, traces, text => summaries.push(text));
  assert.equal(summaries.length, 1);
  reportCalibration(calibration, traces.toReversed(), text => assert.equal(text, summaries[0]));
  assert.deepEqual(summaries[0].split('\n').filter(line => line.startsWith('Host too slow to judge:')),
    ['1440', '1024', '390'].flatMap(width => ['board-live', 'results'].map(kind =>
      `Host too slow to judge: ${width} ${kind}, k = 4.23× (cap 3×); absolute guards applied`)));
  assert.equal(JSON.stringify(traces), before);
});

test('a busy-host exception requires the real second attempt with both counters present', () => {
  for (const change of [{ attempt: undefined, attempts: undefined }, { attempt: 1, attempts: 1 },
    { attempt: 3, attempts: 3 }, { attempt: '2', attempts: '2' }, { remeasured: 'false' }]) {
    const check = guardCheck('Results', { renderBudget: false }, { ...busyFinalAttempt(), ...change }, TIMING_GUARDS);
    assert.equal(check.ok, false);
    assert.equal(check.inconclusive, false);
  }
});

// Independent CLI groups share no files and each awaits all of its children.
describe('calibration subprocesses', { concurrency: availableParallelism() >= 4 ? 3 : 1 }, () => {
  test('JOED-187 L2/L6/L7: several quiet runs use median per cell, retain provenance, and print spread and cold/live ratios', checkMultipleRuns);
  test('JOED-187 (g): malformed committed calibration fails loudly on module import before any browser starts', checkInvalidImport);
  test('JOED-187 (h): calibration CLI prints the quiet fixture candidate and never writes its input', checkFixtureCLI);
});
