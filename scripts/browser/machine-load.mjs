// Value-free host evidence, sampled before a budget attempt, outside its
// measured page work. Process inspection reads executable names, never argv.
import { spawnSync } from 'node:child_process';
import * as os from 'node:os';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { quietWaitBudget, QUIET_WAIT_SECONDS } from './quiet-wait-budget.mjs';
import { probeCell } from './reference-probe.mjs';
import { guardCheck, ratioCells } from './ratio-guard.mjs';

// A missing load reading is neither a quiet host nor evidence of overload.
// In particular, it cannot excuse a timing failure on the final attempt.
function readLoad(load, count = 3) {
  try {
    const values = load();
    if (!(Array.isArray(values) || ArrayBuffer.isView(values)) || !values.length) return null;
    // Read only the requested intervals. A typed array's own map would
    // coerce missing observations to zero.
    const readings = [];
    for (let i = 0; i < count && i < values.length; i++) {
      const n = values[i];
      readings.push(Number.isFinite(n) && n >= 0 ? n : null);
    }
    return readings;
  } catch { return null; }
}
const quietCell = quiet => quiet == null ? 'unavailable' : quiet ? 'yes' : 'no';

// Only the runners' timing-only CI retry branch calls this helper. Load
// polling stays outside measured page work and never inspects process argv.
export async function waitForQuietHost({ load = os.loadavg, parallelism = os.availableParallelism,
  cpuList = os.cpus, now = () => performance.now(), sleep = setTimeout, budget = quietWaitBudget } = {}) {
  let threshold = null;
  try {
    const count = typeof parallelism === 'function' ? parallelism() : cpuList().length;
    if (Number.isSafeInteger(count) && count > 0) threshold = count / 2;
  } catch {}
  const sample = () => readLoad(load, 1)?.[0] ?? null;
  const isQuiet = value => value === null || threshold === null ? null : value <= threshold;
  let reservation;
  try {
    reservation = await budget((state, budgetState) => {
      const skipReason = state.failed ? 'an earlier wait never reached a quiet host'
        : state.remainingSeconds <= 0 ? 'budget exhausted' : null;
      const budgetBeforeSeconds = state.remainingSeconds;
      if (!skipReason) state.remainingSeconds = 0;
      return { budgetBeforeSeconds, budgetState, skipped: !!skipReason, skipReason };
    });
  } catch (error) {
    const startLoad1 = sample();
    return { waitedSeconds: 0, quiet: isQuiet(startLoad1), threshold, startLoad1, endLoad1: startLoad1,
      budgetBeforeSeconds: null, budgetAfterSeconds: null, skipped: true,
      skipReason: error?.staleLock ? 'abandoned quiet-wait budget lock (>10 s)' : 'quiet-wait budget unavailable',
      budgetState: `unavailable (${error?.code ?? 'unknown'})` };
  }
  const { budgetBeforeSeconds, skipped } = reservation;
  if (skipped) {
    const startLoad1 = sample();
    return { waitedSeconds: 0, quiet: isQuiet(startLoad1), threshold, startLoad1,
      endLoad1: startLoad1, ...reservation, budgetAfterSeconds: budgetBeforeSeconds };
  }

  // Use integer nanoseconds for the deadline and refund. For example,
  // 8.002 * 1000 slightly exceeds 8002 and can cause an extra timer and poll.
  const allowanceNs = Math.round(budgetBeforeSeconds * 1e9);
  let spentNs = 0, startLoad1, load1, quiet, budgetAfterSeconds, refundBudgetState, refundReason;
  try {
    const started = now();
    if (!Number.isFinite(started)) throw new Error('Invalid quiet-wait clock');
    const elapsedNs = () => {
      const stamp = now();
      if (!Number.isFinite(stamp) || stamp < started) throw new Error('Invalid quiet-wait clock');
      return Math.round((stamp - started) * 1e6);
    };
    startLoad1 = load1 = sample();
    spentNs = elapsedNs();
    while (isQuiet(load1) === false && spentNs < allowanceNs) {
      const before = spentNs, delay = Math.min(5e9, allowanceNs - before);
      // If the clock breaks after a sleep, do not credit that interval
      // twice. A working clock always supplies the actual duration.
      spentNs += delay;
      try { await sleep(delay / 1e6); }
      catch (error) {
        try { spentNs = Math.max(before, elapsedNs()); } catch {}
        throw error;
      }
      load1 = sample();
      const elapsed = elapsedNs();
      if (elapsed <= before) throw new Error('Quiet-wait clock did not advance');
      spentNs = elapsed;
    }
    quiet = isQuiet(load1);
  } finally {
    // An interrupted timer still owes the job its unused reservation. Only
    // a completed busy wait sets the persistent failed flag.
    try {
      budgetAfterSeconds = await budget((state, source) => {
        refundBudgetState = source;
        // A reset during refund must not replenish already-spent time.
        const remaining = source === 'existing' || source === 'per-process' ? state.remainingSeconds : 0;
        state.remainingSeconds = Math.min(QUIET_WAIT_SECONDS,
          remaining + Math.max(0, allowanceNs - spentNs) / 1e9);
        state.failed ||= quiet === false;
        return state.remainingSeconds;
      });
    } catch (error) {
      refundBudgetState = `unavailable (${error?.code ?? 'unknown'})`;
      budgetAfterSeconds = null;
      if (error?.staleLock) refundReason = 'abandoned quiet-wait budget lock (>10 s) during refund';
    }
  }
  return { waitedSeconds: spentNs / 1e9, quiet, threshold, startLoad1, endLoad1: load1, ...reservation, budgetAfterSeconds,
    refundBudgetState, ...(refundReason ? { refundReason } : {}) };
}

const loadCell = n => Number.isFinite(n) && n >= 0 ? n.toFixed(2) : 'unavailable';
const secondsCell = n => Number.isFinite(n) && n >= 0 ? n.toFixed(1) : 'unavailable';
export function quietWaitCells(wait) {
  return wait ? ` ${secondsCell(wait.waitedSeconds)} | ${quietCell(wait.quiet)} | ${wait.threshold ?? 'unavailable'} | ${loadCell(wait.startLoad1)} | ${secondsCell(wait.budgetBeforeSeconds)} | ${secondsCell(wait.budgetAfterSeconds)} | ${wait.skipped ? 'yes' : 'no'} | ${wait.skipReason ?? '—'} | ${wait.budgetState ?? 'unavailable'}${wait.refundBudgetState ? `; refund: ${wait.refundBudgetState}${wait.refundReason ? ` (${wait.refundReason})` : ''}` : ''} |`
    : ' — | — | — | — | — | — | — | — | — |';
}

// Independent, best-effort reads: missing Linux evidence must never stop a run.
// Keep the full cgroup path for lookup, even when its displayed value is capped.
function cpuEvidence({ platform, parallelism, readFile }) {
  const evidence = { availableParallelism: 'unavailable', cpusAllowed: 'unavailable', cgroup: 'unavailable', cpuMax: 'unavailable' };
  if (platform !== 'linux') return evidence;
  const cell = value => value.trim().replace(/[|\r\n]/g, ' ').slice(0, 80) || 'unavailable';
  try {
    const count = parallelism();
    if (Number.isSafeInteger(count) && count > 0) evidence.availableParallelism = count;
  } catch {}
  try { evidence.cpusAllowed = cell(readFile('/proc/self/status', 'utf8').match(/^Cpus_allowed_list:([^\r\n]*)$/m)?.[1] ?? ''); } catch {}
  try {
    const cgroup = readFile('/proc/self/cgroup', 'utf8').match(/^0::(\/[^\r\n]*)$/m)?.[1];
    if (cgroup && !cgroup.split('/').includes('..')) {
      evidence.cgroup = cell(cgroup);
      try { evidence.cpuMax = cell(readFile(`/sys/fs/cgroup${cgroup === '/' ? '' : cgroup}/cpu.max`, 'utf8')); } catch {}
    }
  } catch {}
  return evidence;
}

export function captureMachineLoad({ clock = () => new Date(), cpuList = os.cpus, load = os.loadavg, ps = spawnSync,
  platform = process.platform, parallelism = os.availableParallelism, readFile = readFileSync } = {}) {
  let processes, cpuCount = null, sampledAt = null;
  try { processes = ps('ps', ['-A', '-o', 'comm='], { encoding: 'utf8', timeout: 2000, maxBuffer: 4 * 1024 * 1024 }); } catch {}
  try {
    const count = cpuList().length;
    if (Number.isSafeInteger(count) && count > 0) cpuCount = count;
  } catch {}
  const known = processes?.status === 0 && !processes.error && typeof processes.stdout === 'string' && /\S/.test(processes.stdout);
  try { sampledAt = clock().toISOString(); } catch {}
  return { sampledAt, loadavg: readLoad(load), cpuCount,
    ...cpuEvidence({ platform, parallelism, readFile }),
    browserProcesses: known ? processes.stdout.split('\n').filter(line =>
      /^(?:chrome(?:[-_].*)?|chromium(?:[-_].*)?|headless_shell|Google Chrome(?: Helper.*)?|Chromium(?: Helper.*)?)$/i.test(basename(line.trim()))).length : null };
}

// Sum lifetime-average pcpu by command name for ranking. Never request argv,
// users or env, and keep only command names in evidence and the step summary.
export function captureLoadOwners({ ps = spawnSync, platform = process.platform } = {}) {
  if (platform !== 'linux') return 'unavailable';
  try {
    const result = ps('ps', ['-eo', 'comm=,pcpu='], { encoding: 'utf8', timeout: 2000, maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, LC_ALL: 'C' } });
    if (result.error || result.status !== 0 || typeof result.stdout !== 'string') return 'unavailable';
    const totals = new Map();
    for (const line of result.stdout.split('\n')) {
      const match = line.match(/^\s*(\S+)\s+(\d+(?:\.\d+)?)\s*$/);
      if (!match) continue;
      // Absolute executable paths lose their directories; kernel-thread
      // command names such as kworker/u64:2 keep their slash and suffix.
      const name = match[1].startsWith('/') ? basename(match[1]) : match[1];
      // ps prints tenths of a percent. Sum in those units so 0.1 + 0.2
      // ranks exactly alongside 0.3, independent of process order.
      const total = (totals.get(name) ?? 0) + Number(match[2]) * 10;
      if (/^[A-Za-z0-9_.+():\[\]/-]+$/.test(name) && Number.isFinite(total)) totals.set(name, total);
    }
    // ps order varies with PID allocation. Resolve equal totals by name
    // before applying the cutoff, independent of the runner's locale.
    const owners = [...totals].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0)).slice(0, 5).map(([name]) => name);
    return owners.length ? owners : 'unavailable';
  } catch { return 'unavailable'; }
}

// Record each check separately: a functional failure must not inherit another
// check's inconclusive outcome. Sample owners once, when the verdict is made.
export function assessBudgetCheck(name, conditions, row, timingKeys, { sampleLoadOwners = captureLoadOwners } = {}) {
  const verdict = guardCheck(name, conditions, row, timingKeys);
  if (verdict.inconclusive) {
    if (row.loadOwners === undefined) {
      try { row.loadOwners = sampleLoadOwners(); }
      catch { row.loadOwners = 'unavailable'; }
    }
    (row.inconclusiveChecks ??= []).push({ name: verdict.name, failed: verdict.failed, inconclusive: true, inconclusiveReason: verdict.inconclusiveReason });
    verdict.loadOwners = row.loadOwners;
  }
  return verdict;
}

// Keep the full precision of both sides of a timing boundary.
const validDuration = ms => Number.isFinite(ms) && ms >= 0;
const durationCell = ms => validDuration(ms) ? String(ms) : 'unavailable';

function longTaskCell(tasks) {
  if (!Array.isArray(tasks)) return 'unavailable';
  if (!tasks.length) return 'none';
  let worst = 0;
  for (const ms of tasks) {
    if (!validDuration(ms)) return 'unavailable';
    worst = Math.max(worst, ms);
  }
  return String(worst);
}

function attemptTimings(name, row) {
  const limits = row.limitMs;
  const pair = (worst, limit) => `${durationCell(worst)}/${durationCell(limit)}`;
  const render = name === 'Results' ? `switch=${pair(row.switchWorst, limits?.patchMs)}`
    : row.phase === 'live' ? `deskPatch=${pair(row.deskWorst, limits?.patchMs)}, historyRender=${pair(row.historyWorst, limits?.historyMs)}`
    : `historyRender=${pair(row.renderWorst, limits?.historyMs)}`;
  return `worst/limit (ms): ${render}, longTask=${longTaskCell(row.longTasks)}/${durationCell(limits?.taskMs)}`;
}

// Keep the usual two decimal places unless rounding could hide a threshold crossing.
function endLoadCell(load) {
  const cell = loadCell(load);
  return cell === 'unavailable' || Number(cell) === load ? cell : String(load);
}

// Print independently of the report tables, including clean first attempts.
export function budgetAttemptLine(name, row) {
  const m = row.machineLoad, p = row.probe, w = row.quietWait;
  const ms = n => Number.isFinite(n) ? n.toFixed(1) : 'unavailable';
  const quiet = w ? [
    `waitedSeconds=${ms(w.waitedSeconds)}, quiet=${quietCell(w.quiet)}, threshold=${w.threshold ?? 'unavailable'}, startLoad1=${loadCell(w.startLoad1)}`,
    `budgetBeforeSeconds=${ms(w.budgetBeforeSeconds)}, budgetAfterSeconds=${ms(w.budgetAfterSeconds)}, skipped=${w.skipped ? 'yes' : 'no'}`,
    `skipReason=${w.skipReason ?? 'none'}, budgetState=${w.budgetState ?? 'unavailable'}`,
    `refundBudgetState=${w.refundBudgetState ?? 'unavailable'}, refundReason=${w.refundReason ?? 'none'}`,
    `endLoad1=${endLoadCell(w.endLoad1)}`,
  ].join(', ') : 'not needed';
  return [
    `Budget attempt: ${name} ${row.viewport}px`, `phase: ${row.phase}`, `attempt: ${row.attempt}`,
    attemptTimings(name, row),
    `reference probe: layout/JS=${probeCell(row)} ms, median=${ms(row.probeMs)} ms, min=${ms(p?.minMs)} ms, max=${ms(p?.maxMs)} ms, reps=${p?.reps ?? 'unavailable'}`,
    `CPU: logical=${m?.cpuCount ?? 'unavailable'}, availableParallelism=${m?.availableParallelism ?? 'unavailable'}, cpusAllowed=${m?.cpusAllowed ?? 'unavailable'}, cgroup=${m?.cgroup ?? 'unavailable'}, cpuMax=${m?.cpuMax ?? 'unavailable'}`,
    `load1=${loadCell(m?.loadavg?.[0])}`, `quietWait: ${quiet}`,
  ].join('; ').replace(/[\r\n|]/g, ' ');
}

export function machineLoadTable(traces, lock = process.env) {
  return `Browser host lock for the render budgets:

| State | Wait started (UTC) | Acquired (UTC) | Waited seconds | Reason |
| --- | --- | --- | --- | --- |
| ${lock.JOED_BROWSER_LOCK_STATE ?? 'unavailable (outside CI wrapper)'} | ${lock.JOED_BROWSER_LOCK_WAIT_STARTED_AT ?? 'unavailable'} | ${lock.JOED_BROWSER_LOCK_ACQUIRED_AT ?? 'unavailable'} | ${lock.JOED_BROWSER_LOCK_WAIT_SECONDS ?? 'unavailable'} | ${lock.JOED_BROWSER_LOCK_REASON || 'none recorded'} |

Machine load before each attempt (host-wide browser processes include this browser and its helpers; unavailable counts are not zero):

| Width | Phase | Probe layout / JS (ms) | k | Applied limits patch / history / task (ms) | Ratio evidence | Attempt | Quiet wait seconds | Quiet reached | Quiet threshold (load1) | Wait start load1 | Job wait budget before (s) | Job wait budget after (s) | Wait skipped | Skip reason | Budget state | Sampled (UTC) | Loadavg 1 / 5 / 15 min | Logical CPUs | availableParallelism | cpusAllowed | cgroup | cpuMax | Browser processes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
${traces.map(r => {
    const m = r.machineLoad;
    return `| ${r.viewport} | ${r.phase} | ${probeCell(r)} |${ratioCells(r, { patchMs: 'unavailable', historyMs: 'unavailable', taskMs: 'unavailable' })} ${r.attempt ?? 1}/${r.attempts ?? 1} |${quietWaitCells(r.quietWait)} ${m?.sampledAt ?? 'unavailable'} | ${m?.loadavg?.map(loadCell).join(' / ') ?? 'unavailable'} | ${m?.cpuCount ?? 'unavailable'} | ${m?.availableParallelism ?? 'unavailable'} | ${m?.cpusAllowed ?? 'unavailable'} | ${m?.cgroup ?? 'unavailable'} | ${m?.cpuMax ?? 'unavailable'} | ${m?.browserProcesses ?? 'unavailable'} |`;
  }).join('\n')}
`;
}
