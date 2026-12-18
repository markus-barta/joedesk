import assert from 'node:assert/strict';
import { availableParallelism } from 'node:os';
import { THEMES, VIEWPORTS } from './shots.mjs';

// Keep both themes on the same page. Reserve two CPUs per browser and
// split only at the first viewport boundary, even if more views are added.
export async function runP6Viewports(run, cpus = availableParallelism()) {
  const views = VIEWPORTS.filter(v => v.name !== '1024')
    .flatMap(viewport => THEMES.map(theme => ({ viewport, theme })));
  const split = THEMES.length;
  const batches = cpus >= 4 && views.length > split
    ? [views.slice(0, split), views.slice(split)] : [views];

  // Keep the host lock through both teardowns on failure. Reports stay in
  // the original viewport/theme order regardless of which browser finishes first.
  const outcomes = await Promise.allSettled(batches.map(async (batch, i) => run(batch, i * split)));
  const failures = outcomes.filter(r => r.status === 'rejected').map(r => r.reason);
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, 'P6 browsers failed');

  const reports = outcomes.map(r => r.value);
  const checks = reports.flatMap(r => r.checks);
  const shots = reports.flatMap(r => r.shots);
  assert.equal(new Set(shots).size, shots.length, 'duplicate P6 screenshot');
  assert.ok(reports.every(r => !r.errors.length), 'no browser errors');
  checks.push('no browser errors');
  return { checks, shots, browsers: reports.length };
}
