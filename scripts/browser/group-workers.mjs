// Parallelize only whole functional groups within one gate and one host lock.
// Each worker runs the same entry point (including its CLI arguments), owns
// its server(s), Chrome and network audit, and returns after teardown. The
// original thread keeps all unassigned groups, including future additions.
import { availableParallelism } from 'node:os';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { groupTimingTable, reportedGroups, validGroupName } from './group-timing.mjs';

// These run independently in each browser, outside the selected groups.
const shared = new Set(['setup', 'cleanup', 'network', 'host-timezone']);

export function workerPlan(batches, cpus = availableParallelism()) {
  // Reserve two logical CPUs per browser and never exceed three browsers.
  // A filtered-out batch should neither launch Chrome nor occupy a slot.
  const slots = Number.isSafeInteger(cpus) ? Math.min(3, Math.floor(cpus / 2)) - 1 : 0;
  const plan = [], names = new Set();
  if (!Array.isArray(batches)) throw new Error('Invalid functional browser groups');
  for (const batch of batches) {
    if (!Array.isArray(batch)) throw new Error('Invalid functional browser groups');
    for (const name of batch) {
      if (!validGroupName(name) || names.has(name) || shared.has(name) || name === 'budget' || name === 'wait for workers') {
        throw new Error('Invalid functional browser groups');
      }
      names.add(name);
    }
    // Validate the report against the same snapshot passed to the thread.
    if (batch.length && plan.length < slots) plan.push(batch.slice());
  }
  return plan;
}

async function runWorker(script, groups) {
  const report = await new Promise((resolve, reject) => {
    const child = new Worker(new URL(script), { argv: process.argv.slice(2), workerData: { groups } });
    let message, failure, received = false;
    child.on('message', data => {
      if (received) failure = new Error(`Duplicate browser worker report: ${groups}`);
      received = true;
      message = data;
    });
    child.once('messageerror', error => { failure = error; });
    child.once('error', error => { failure = error; });
    child.once('exit', code => {
      if (failure) return reject(failure);
      if (code || !message) return reject(new Error(`Browser groups ${groups} exited ${code} without a complete report`));
      resolve(message);
    });
  });
  // Validate outside the event callback. Bad messages reject join() after
  // sibling teardown instead of throwing an uncaught exception on exit.
  const names = reportedGroups(report);
  for (const name of groups) if (!names.has(name)) throw new Error(`Missing browser group: ${name}`);
  if (names.has('budget')) throw new Error('Browser worker ran an isolated budget');
  for (const { name, checks } of report.timing.groups) {
    if (shared.has(name)) continue;
    if (!groups.includes(name)) throw new Error(`Unassigned browser group: ${name}`);
    if (checks === 0) throw new Error(`Delegated browser group has no checks: ${name}`);
  }
  const { results, passedNames = [] } = report;
  if (!Array.isArray(passedNames)) throw new Error('Invalid browser check names');
  let passed = 0;
  for (let i = 0; i < results.length; i++) {
    const row = results[i];
    if (typeof row === 'string' && typeof passedNames[passed] === 'string') {
      results[i] = { ac: row, name: passedNames[passed++], ok: true };
    } else if (typeof row?.ok !== 'boolean') throw new Error(`Invalid browser check: ${groups}`);
  }
  if (passed !== passedNames.length) throw new Error('Invalid browser check names');
  delete report.passedNames;
  return report;
}

export function startGroupWorkers(script, batches, { timing, results, shots, cpus }) {
  const assigned = workerData?.groups;
  const plan = assigned ? [] : workerPlan(batches, cpus);
  const groups = new Set(assigned ?? plan.flat());
  const done = Promise.allSettled(plan.map(groups => runWorker(script, groups)));
  let reports, joining, finished = false;

  // Join on both the normal path before measurements and the exceptional
  // path through finally. Even a failed worker must not leave a sibling
  // contending with the next gate or a calibrated measurement.
  async function collect() {
    let outcomes;
    try { if (plan.length) timing.enter('wait for workers'); }
    finally { outcomes = await done; }
    const failure = outcomes.find(r => r.status === 'rejected');
    if (failure) throw failure.reason;
    reports = outcomes.map(r => r.value);
  }

  return {
    worker: Boolean(assigned),
    owns: name => assigned ? groups.has(name) : !groups.has(name),
    join: () => joining ??= collect(),
    finish(extra, merge) {
      if (!reports) throw new Error('Browser workers must join successfully before finish');
      if (finished) throw new Error('Browser workers already finished');
      finished = true;
      const local = timing.finish();
      if (assigned) {
        // Compaction would hide malformed records and inherited entries.
        reportedGroups({ timing: local, results, shots });
        // Avoid cloning a separate object per passing sweep check. Send its
        // AC in place and the names in order. Keep failed rows intact.
        const passedNames = [];
        for (let i = 0; i < results.length; i++) {
          const r = results[i];
          if (r.ok === true) {
            if (typeof r.ac !== 'string' || typeof r.name !== 'string') throw new Error('Invalid browser check');
            results[i] = r.ac;
            passedNames.push(r.name);
          }
        }
        parentPort.postMessage({ results, passedNames, shots, timing: local, extra });
        process.exit(0);
      }
      const localNames = reportedGroups({ timing: local, results, shots });
      for (const name of groups) {
        if (localNames.has(name)) throw new Error(`Parent ran delegated browser group: ${name}`);
      }
      const tables = [groupTimingTable(local)];
      const files = new Set();
      for (const captures of [shots, ...reports.map(r => r.shots)]) {
        for (const shot of captures) {
          if (typeof shot?.file !== 'string' || !shot.file) throw new Error('Missing browser screenshot name');
          if (files.has(shot.file)) throw new Error(`Duplicate browser screenshot: ${shot.file}`);
          files.add(shot.file);
        }
      }
      for (const report of reports) {
        // Full sweeps can exceed the JS argument limit for push(...rows).
        for (const result of report.results) results.push(result);
        for (const shot of report.shots) shots.push(shot);
        merge?.(report.extra);
        tables.push(groupTimingTable(report.timing));
      }
      if (!reports.length) return tables[0];
      return `Gate wall time: ${(local.totalMs / 1000).toFixed(3)} s. Browser times overlap. Each table counts only its own checks and screenshots.\n\n` +
        tables.map((table, i) => `## Browser ${i + 1}\n\n${table.replace('## Time per group', '### Time per group')}`).join('\n');
    },
  };
}
