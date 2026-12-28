// JOED-187: validated, reviewable quiet-host calibration. Never infer a
// baseline from another width/kind, or learn one during a CI run.
import { readFileSync, appendFileSync } from 'node:fs';

// Keep the guard identities independent of the Board server and fixtures.
export const REFERENCE_BUDGET = Object.freeze({ name: 'reference budget', patchMs: 16, historyMs: 50, taskMs: 50, atMost: false });
export const CI_GUARD = Object.freeze({ name: 'CI guard, 2.5 × the reference budget', patchMs: 2.5 * REFERENCE_BUDGET.patchMs,
  historyMs: 2.5 * REFERENCE_BUDGET.historyMs, taskMs: 2.5 * REFERENCE_BUDGET.taskMs, atMost: true });
// renderBudget covers a cold History draw or a Results switch.
// historyBudget covers a live History update.
export const TIMING_GUARDS = Object.freeze(['patchBudget', 'historyBudget', 'renderBudget', 'taskBudget']);

// A trace can exceed the engine's argument limit for Math.max(...list).
export function worstTiming(list) {
  let worst = -Infinity;
  for (let i = 0; i < list.length; i++) worst = Math.max(worst, list[i]);
  return list.length ? worst : NaN;
}

export const PROBE_WIDTHS = Object.freeze(['1440', '1024', '390']);
export const PROBE_KINDS = Object.freeze(['board-live', 'results']);
const medians = ['layoutMedianMs', 'jsMedianMs', 'medianMs'];
const fail = message => { throw new Error(`Invalid probe calibration: ${message}`); };
function keys(value, expected, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    Object.keys(value).length !== expected.length || expected.some(key => !Object.hasOwn(value, key))) fail(path);
}
export function validateCalibration(record) {
  if (!['uncalibrated', 'calibrated'].includes(record?.status)) fail('status');
  keys(record, record.status === 'calibrated' ? ['status', 'quiet', 'source', 'cap', ...(Object.hasOwn(record, 'sources') ? ['sources'] : [])] : ['status', 'cap'], 'record fields');
  if (!Number.isFinite(record.cap) || record.cap <= 1 || record.cap > 3) fail('cap must be finite and 1 < cap <= 3');
  if (record.status === 'uncalibrated') return record;
  keys(record.quiet, PROBE_WIDTHS, 'quiet widths');
  for (const width of PROBE_WIDTHS) {
    keys(record.quiet[width], PROBE_KINDS, `quiet.${width} kinds`);
    for (const kind of PROBE_KINDS) {
      const value = record.quiet[width][kind];
      keys(value, medians, `quiet.${width}.${kind} fields`);
      for (const field of medians) if (!Number.isFinite(value[field]) || value[field] <= 0) fail(`quiet.${width}.${kind}.${field}`);
      if (value.layoutMedianMs > value.medianMs || value.jsMedianMs > value.medianMs) fail(`quiet.${width}.${kind} inconsistent medians`);
    }
  }
  validateCalibrationSource(record.source);
  if (Object.hasOwn(record, 'sources')) {
    if (!Array.isArray(record.sources) || record.sources.length < 2 || record.sources.length > 5) fail('sources must contain 2–5 quiet runs');
    const identities = new Set();
    const latest = Date.parse(record.source.capturedAt);
    for (const source of record.sources) {
      validateCalibrationSource(source);
      if (source.host !== record.source.host || source.chrome !== record.source.chrome) fail('sources must share host and Chrome');
      if (Date.parse(source.capturedAt) > latest) fail('source must identify the latest probe');
      identities.add(`${source.runId}/${source.attempt}`);
    }
    if (identities.size !== record.sources.length || !record.sources.some(s => Object.keys(record.source).every(key => s[key] === record.source[key]))) fail('sources provenance');
  }
  return record;
}
export function validateCalibrationSource(source) {
  keys(source, ['runId', 'attempt', 'capturedAt', 'host', 'chrome'], 'source fields');
  if (typeof source.runId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(source.runId)) fail('source.runId must be a GitHub Actions run id');
  for (const field of ['host', 'chrome']) {
    if (typeof source[field] !== 'string' || !source[field].trim() || /[\x00-\x1f|`]/.test(source[field])) fail(`source.${field}`);
  }
  if (!Number.isSafeInteger(source.attempt) || source.attempt < 1) fail('source.attempt');
  probeTimestampMs(source.capturedAt);
  return source;
}
export function probeTimestampMs(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) fail('source.capturedAt');
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value.replace(/Z$/, value.includes('.') ? 'Z' : '.000Z')) fail('source.capturedAt');
  return ms;
}
// Import-time validation fails loudly before a runner can open its browser.
export const PROBE_CALIBRATION = validateCalibration(JSON.parse(readFileSync(new URL('./probe-calibration.json', import.meta.url), 'utf8')));

export function attemptGuard(limits, enabled, calibration, width, kind, captured, runSource = {}) {
  let k = 1;
  let ratioReason = !enabled ? 'reference budget: absolute guards'
    : calibration.status === 'uncalibrated' ? 'uncalibrated: absolute guards' : 'same-width, same-kind quiet probe';
  if (enabled && calibration.status === 'calibrated') {
    if (!PROBE_WIDTHS.includes(width) || !PROBE_KINDS.includes(kind)) fail('attempt width/kind');
    if (runSource?.host !== calibration.source.host || runSource?.chrome !== calibration.source.chrome) {
      ratioReason = `calibration is for ${calibration.source.host}/${calibration.source.chrome}, this run is ${runSource?.host ?? 'unknown'}/${runSource?.chrome ?? 'unknown'}: absolute guards`;
    } else {
      const quiet = calibration.quiet?.[width]?.[kind]?.medianMs;
      if (!Number.isFinite(quiet) || quiet <= 0) fail(`quiet.${width}.${kind}.medianMs`);
      const current = captured?.probe?.medianMs;
      if (!Number.isFinite(current) || current <= 0) ratioReason = 'probe unavailable: k = 1, absolute guards';
      else {
        const ratio = current / quiet;
        if (Number.isFinite(ratio)) k = Math.max(1, ratio);
        else ratioReason = 'probe ratio overflow: k = 1, absolute guards';
      }
    }
  } else if (enabled && !captured?.probe) ratioReason += '; probe unavailable: k = 1';
  const hostTooSlowToJudge = enabled && k > calibration.cap;
  const scale = hostTooSlowToJudge ? 1 : k;
  return { k, ratioReason, kind, calibration: calibrationSummary(calibration), hostTooSlowToJudge,
    cap: calibration.cap, limitMs: { patchMs: limits.patchMs * scale, historyMs: limits.historyMs * scale, taskMs: limits.taskMs * scale } };
}

// Over-cap attempts use absolute limits and keep the existing decision path.
export function applyAttemptGuard(result, guard) {
  result.row = { ...result.row, ...guard };
  return result;
}
export function guardCheck(name, conditions, row, timingKeys) {
  if (!conditions || typeof conditions !== 'object' || Array.isArray(conditions)) throw new Error('Invalid budget conditions');
  const keys = Object.keys(conditions);
  if (!keys.length) throw new Error('Missing budget conditions');
  const failed = [];
  let timingOnly = true;
  for (const key of keys) {
    const value = conditions[key];
    if (value === true) continue;
    failed.push(key);
    if (value !== false || !TIMING_GUARDS.includes(key) || !timingKeys.includes(key)) timingOnly = false;
  }
  const check = { name, conditions, failed, ok: !failed.length, inconclusive: false };
  if (!failed.length || !timingOnly) return check;
  const label = row.hostTooSlowToJudge ? `${name}; k = ${row.k.toFixed(2)}× (cap ${row.cap}×)` : name;
  const wait = row.quietWait;
  // Only the single allowed retry can be inconclusive. Missing attempt
  // counters (undefined === undefined) must never turn a breach green.
  if (row.remeasured === true && row.attempt === 2 && row.attempts === 2 &&
    wait && Object.hasOwn(wait, 'quiet') && wait.quiet === false &&
    Object.hasOwn(wait, 'endLoad1') && Object.hasOwn(wait, 'threshold')) {
    // The start and per-attempt samples describe different instants.
    const { endLoad1, threshold } = wait;
    if (Number.isFinite(threshold) && threshold > 0 && Number.isFinite(endLoad1) && endLoad1 > threshold) {
      const status = wait.skipped ? `skipped${wait.skipReason ? `: ${wait.skipReason}` : ''}` : 'expired';
      const reason = `host too busy to judge (quiet wait ${status} at load1=${endLoad1.toFixed(2)}, threshold ${threshold})`;
      return { ...check, name: `${label}; ${reason}: inconclusive`, ok: true, inconclusive: true, inconclusiveReason: reason };
    }
  }
  if (!row.hostTooSlowToJudge) return check;
  return { ...check, name: `${label}; host too slow to judge (absolute guards applied)` };
}
export function calibrationSummary(record = PROBE_CALIBRATION) {
  if (record.status === 'uncalibrated') return 'uncalibrated: absolute guards';
  const s = record.source;
  return `calibrated: run ${s.runId}, attempt ${s.attempt}, ${s.capturedAt}, host ${s.host}, Chrome ${s.chrome}; cap ${record.cap}×${record.sources ? `; quiet runs ${record.sources.map(r => `${r.runId}/${r.attempt} at ${r.capturedAt}`).join(', ')}` : ''}`;
}
function writeStepSummary(summary) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
}
// Called once per budget process (P3, and each P4 zone), including on error.
// Retain the worst over-cap attempt per width/kind, even if a retry passed.
export function reportCalibration(record, traces = [], writeSummary = writeStepSummary, { phase, zone } = {}) {
  const slow = new Map();
  for (const row of traces) {
    if (!row.hostTooSlowToJudge) continue;
    const key = `${row.viewport}/${row.kind}`;
    if (!slow.has(key) || row.k > slow.get(key).k) slow.set(key, row);
  }
  const context = [phase, zone].filter(Boolean).join(' ');
  const ordered = [...slow.values()].sort((a, b) => PROBE_WIDTHS.indexOf(a.viewport) - PROBE_WIDTHS.indexOf(b.viewport)
    || PROBE_KINDS.indexOf(a.kind) - PROBE_KINDS.indexOf(b.kind));
  const lines = ordered.map(row => `Host too slow to judge: ${context ? `${context} ` : ''}${row.viewport} ${row.kind}, k = ${row.k.toFixed(2)}× (cap ${row.cap}×); absolute guards applied`);
  const ms = value => Number.isFinite(value) ? value.toFixed(1) : 'unavailable';
  for (const row of traces) {
    if (!row.inconclusiveChecks?.length) continue;
    const timings = {
      patchBudget: [row.deskWorst, row.limitMs?.patchMs],
      historyBudget: [row.historyWorst, row.limitMs?.historyMs],
      renderBudget: [row.switchWorst ?? row.renderWorst, row.limitMs?.[row.kind === 'results' ? 'patchMs' : 'historyMs']],
      taskBudget: [row.longTasks?.length ? worstTiming(row.longTasks) : undefined, row.limitMs?.taskMs],
    };
    for (const check of row.inconclusiveChecks) {
      const measurements = (check.failed ?? []).map(key => {
        const [worst, limit] = timings[key];
        return `${key.replace('Budget', '')} worst ${ms(worst)} ms (applied limit ${ms(limit)} ms)`;
      });
      lines.push(`**Inconclusive:** ${context ? `${context} ` : ''}${check.name}${measurements.length ? `; ${measurements.join('; ')}` : ''}`);
    }
    lines.push(`Top load owners by summed pcpu (lifetime-average CPU, names only): ${Array.isArray(row.loadOwners) && row.loadOwners.length ? row.loadOwners.join(', ') : 'unavailable'}`);
  }
  writeSummary(`Probe calibration: ${calibrationSummary(record)}\n\n${lines.length ? `${lines.join('\n\n')}\n\n` : ''}`);
}
export function ratioCells(row, limits) {
  const l = row.limitMs ?? limits;
  const display = value => Number.isFinite(value) ? value.toFixed(1) : value ?? '—';
  return ` ${(row.k ?? 1).toFixed(2)} | ${display(l.patchMs)} / ${display(l.historyMs)} / ${display(l.taskMs)} | ${row.ratioReason ?? 'absolute guards'}${row.hostTooSlowToJudge ? '; host too slow to judge: absolute guards' : ''} |`;
}

// A compact, lossless block for the calibration tool; human tables may round.
export function calibrationEvidence(traces, source) {
  if (!source) return '';
  let capturedAt, latest = -Infinity;
  for (const row of traces) {
    if (!row.probeCapturedAt) continue;
    const ms = Date.parse(row.probeCapturedAt);
    if (ms >= latest) { capturedAt = row.probeCapturedAt; latest = ms; }
  }
  const evidence = { source: { ...source, capturedAt }, traces: traces.map(r => ({ viewport: r.viewport, phase: r.phase, kind: r.kind,
    attempt: r.attempt, load1: r.machineLoad?.loadavg?.[0] ?? null, probeCapturedAt: r.probeCapturedAt, probe: r.probe,
    ...(r.inconclusiveChecks?.length ? { inconclusiveChecks: r.inconclusiveChecks, loadOwners: r.loadOwners } : {}) })) };
  return `Quiet-probe candidate evidence (JOED-187):\n\n\`\`\`json\n${JSON.stringify(evidence, null, 2)}\n\`\`\`\n`;
}
