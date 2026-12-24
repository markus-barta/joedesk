// Parallelize only whole functional groups within one gate and one host lock.
// Each worker runs the same entry point (including its CLI arguments), owns
// its server(s), Chrome and network audit, and returns after teardown. The
// original thread keeps all unassigned groups, including future additions.
import { availableParallelism } from 'node:os';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { groupTimingTable, reportedGroups } from './group-timing.mjs';

// These run independently in each browser, outside the selected groups.
const shared = new Set(['setup', 'cleanup', 'network', 'host-timezone']);

export function workerPlan(batches, cpus = availableParallelism()) {
  const names = batches.flat();
  if (!batches.every(Array.isArray) || new Set(names).size !== names.length ||
      names.some(name => typeof name !== 'string' || !name || name !== name.trim() ||
        shared.has(name) || name === 'budget' || name === 'wait for workers')) throw new Error('Invalid functional browser groups');
  // Reserve two logical CPUs per browser and never exceed three browsers.
  // A filtered-out batch should neither launch Chrome nor occupy a slot.
  return batches.filter(batch => batch.length).slice(0, Math.max(0, Math.min(3, Math.floor(cpus / 2)) - 1));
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
  for (const name of names) {
    if (!shared.has(name) && !groups.includes(name)) throw new Error(`Unassigned browser group: ${name}`);
  }
  for (const result of report.results) {
    if (typeof result?.ok !== 'boolean') throw new Error(`Invalid browser check: ${groups}`);
  }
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
    if (plan.length) timing.enter('wait for workers');
    const outcomes = await done;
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
        // This thread exits after posting. Release passed snapshots in
        // place instead of retaining two copies of the entire sweep log.
        for (let i = 0; i < results.length; i++) {
          const r = results[i];
          if (r.ok === true) results[i] = { ac: r.ac, name: r.name, ok: true };
        }
        parentPort.postMessage({ results, shots, timing: local, extra });
        process.exit(0);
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
