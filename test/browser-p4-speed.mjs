import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workerPlan } from '../scripts/browser/group-workers.mjs';
import { createP4Views, p4WorkerBatches, selectP4Views } from '../scripts/results-gate-plan.mjs';
import { realResultsFixtures } from '../scripts/results-fixtures.mjs';

const allViews = createP4Views(realResultsFixtures().map(f => f.name));
const groups = views => new Set(views.map(view => view.group));

for (const zoneSubset of [false, true]) {
  const mode = zoneSubset ? 'subset' : 'full';
  test(`P4 ${mode} keeps low-CPU and focused runs sequential`, () => {
    const selected = groups(selectP4Views({ zoneSubset }, allViews));
    for (const cpus of [1, 2, 3]) assert.deepEqual(p4WorkerBatches({ cpus, zoneSubset }, selected), []);
    for (const cpus of [4, 6, 32]) assert.deepEqual(p4WorkerBatches({ cpus, zoneSubset, focused: true }, selected), []);
  });

  test(`P4 ${mode} assigns each selected view once and keeps measurements on the parent`, () => {
    for (const deferBudget of [false, true]) {
      const views = selectP4Views({ zoneSubset, deferBudget }, allViews);
      const selected = groups(views);
      for (const [cpus, count] of [[3, 0], [4, 1], [5, 1], [6, 2], [8, 2], [64, 2]]) {
        const batches = p4WorkerBatches({ cpus, zoneSubset }, selected);
        assert.equal(batches.length, count);
        assert.deepEqual(workerPlan(batches, cpus), batches);
        const delegated = batches.flat();
        for (const batch of batches) assert.ok(batch.length && batch.every(name => selected.has(name)));
        for (const name of ['budget', 'phone-calendar', 'host-timezone']) assert.ok(!delegated.includes(name));
        const parent = [...selected].filter(name => !delegated.includes(name));
        const scheduled = [parent, ...batches].flatMap(batch => views.filter(v => batch.includes(v.group)));
        assert.deepEqual(scheduled.map(v => v.name).sort(), views.map(v => v.name).sort());
      }
    }
  });
}

test('P4 balances the measured functional work for both CPU tiers and both zone modes', () => {
  // Local group seconds from the original three-browser gate. Replay the
  // profile without depending on CI load, budget retries or wall-clock sleeps.
  const full = { design: 52.0, fixtures: 26.0, states: 19.9, vienna: 5.3, cards: 6.1, r1: 27.8,
    'trade-amount': 7.7, 'phone-calendar': 6.0, ingress: 18.7, 'period-hint': 32.1, 'partial-days': 80.7, 'missing-days': 15.0 };
  const subset = { design: 10.9, fixtures: 2.9, states: 4.9, vienna: 3.1, r1: 11.1,
    'trade-amount': 1.8, ingress: 9.4, 'period-hint': 3.6, 'partial-days': 12.8, 'missing-days': 2.5 };
  for (const [zoneSubset, seconds] of [[false, full], [true, subset]]) {
    const names = Object.keys(seconds);
    for (const cpus of [4, 6]) {
      const batches = p4WorkerBatches({ cpus, zoneSubset }, new Set(names));
      const delegated = batches.flat();
      const parent = names.filter(name => !delegated.includes(name));
      const loads = [parent, ...batches].map(batch => batch.reduce((sum, name) => sum + seconds[name], 0));
      const average = loads.reduce((a, b) => a + b) / loads.length;
      assert.ok(Math.max(...loads) <= 1.05 * average, `cpus=${cpus} subset=${zoneSubset} seconds=${loads}`);
    }
  }
});
