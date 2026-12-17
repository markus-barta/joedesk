// Parallelize only whole functional groups within one gate and one host lock.
// Each worker runs the same entry point (including its CLI arguments), owns
// its server(s), Chrome and network audit, and returns after teardown. The
// original thread keeps all unassigned groups, including future additions.
import { availableParallelism } from 'node:os';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { groupTimingTable } from './group-timing.mjs';

export function workerPlan(batches, cpus = availableParallelism()) {
  const names = batches.flat();
  if (new Set(names).size !== names.length || names.includes('budget')) throw new Error('Invalid functional browser groups');
  // Reserve two logical CPUs per browser and never exceed three browsers.
  return batches.slice(0, Math.max(0, Math.min(3, Math.floor(cpus / 2)) - 1));
}

function runWorker(script, groups) {
  return new Promise((resolve, reject) => {
    const child = new Worker(new URL(script), { argv: process.argv.slice(2), workerData: { groups } });
    let report, failure;
    child.once('message', data => { report = data; });
    child.once('error', error => { failure = error; });
    child.once('exit', code => {
      if (failure) return reject(failure);
      if (code || !report) return reject(new Error(`Browser groups ${groups} exited ${code} without a complete report`));
      for (const name of groups) {
        if (!report.timing.groups.some(row => row.name === name)) return reject(new Error(`Missing browser group: ${name}`));
      }
      resolve(report);
    });
  });
}

export function startGroupWorkers(script, batches, { timing, results, shots, cpus }) {
  const assigned = workerData?.groups;
  const plan = assigned ? [] : workerPlan(batches, cpus);
  const delegated = new Set(plan.flat());
  const done = Promise.allSettled(plan.map(groups => runWorker(script, groups)));
  let reports, joining;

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
    owns: name => assigned ? assigned.includes(name) : !delegated.has(name),
    join: () => joining ??= collect(),
    finish(extra, merge) {
      const local = timing.finish();
      if (assigned) {
        parentPort.postMessage({ results: results.map(r => r.ok ? { ac: r.ac, name: r.name, ok: true } : r),
          shots, timing: local, extra });
        process.exit(0);
      }
      const tables = [groupTimingTable(local)];
      const files = new Set(shots.map(s => s.file));
      for (const report of reports) {
        for (const shot of report.shots) {
          if (files.has(shot.file)) throw new Error(`Duplicate browser screenshot: ${shot.file}`);
          files.add(shot.file);
        }
        results.push(...report.results);
        shots.push(...report.shots);
        merge?.(report.extra);
        tables.push(groupTimingTable(report.timing));
      }
      if (!reports.length) return tables[0];
      return `Gate wall time: ${(local.totalMs / 1000).toFixed(3)} s. Browser times overlap. Each table counts only its own checks and screenshots.\n\n` +
        tables.map((table, i) => `## Browser ${i + 1}\n\n${table.replace('## Time per group', '### Time per group')}`).join('\n');
    },
  };
}
