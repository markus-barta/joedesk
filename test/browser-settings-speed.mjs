import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { workerPlan } from '../scripts/browser/group-workers.mjs';
import { controlCentre, createSettingsFixtures, settingsBatches } from '../scripts/browser/settings-run.mjs';
import { functionalWaits } from '../scripts/browser/shots.mjs';

test('Settings balances the measured two- and three-browser workloads within five seconds', () => {
  // Rounded group seconds on four and eight CPUs before rebalancing.
  // Replay the costs without making a wall-clock assertion in CI.
  const seconds = {
    design: [30, 33], 'phase-b': [26, 29], 'not-exact': [14, 16], cash: [33, 38], positions: [9, 10],
    executor: [57, 59], 'review-focus': [2, 3], edit: [24, 25], stale: [21, 23], failure: [16, 18],
    long: [10, 11], draft: [8, 10], missing: [11, 16], gate: [9, 11], appearance: [5, 6], focus: [3, 3], sweep: [63, 83],
  };
  for (const [i, cpus] of [4, 8].entries()) {
    const workers = workerPlan(settingsBatches(cpus), cpus);
    const assigned = new Set(workers.flat());
    const parent = Object.keys(seconds).filter(name => !assigned.has(name));
    const loads = [parent, ...workers].map(batch => batch.reduce((sum, name) => sum + seconds[name][i], 0));
    assert.equal(loads.length, i + 2);
    assert.ok(Math.max(...loads) - Math.min(...loads) <= 5, `${cpus} CPUs: ${loads}`);
  }
});

test('Settings reads the week once across boards and preserves shared money only within each board', () => {
  let reads = 0;
  const fixtures = createSettingsFixtures(() => {
    const totals = { equity: { amount: '10' } };
    return {
      snapshot: { totals },
      get history() { reads++; return { points: [{ totals }] }; },
    };
  });
  fixtures.snapshot().totals.equity.amount = '20';
  assert.equal(reads, 0);
  const first = fixtures.board();
  assert.equal(first.snapshot.totals, first.history.points[0].totals);
  assert.equal(first.snapshot.totals.equity.amount, '10');
  first.snapshot.totals.equity.amount = '30';
  first.history.points.pop();
  const next = fixtures.board();
  assert.equal(reads, 1);
  assert.equal(next.snapshot.totals, next.history.points[0].totals);
  assert.equal(next.snapshot.totals.equity.amount, '10');
  assert.equal(fixtures.snapshot().totals.equity.amount, '10');
});

test('Settings skips scrolling only for fully visible, hittable fixed controls outside the scrolling dialog body', async () => {
  const icon = {};
  async function measure({ top = 710, hit = icon, position = 'fixed', body = false, panel = true } = {}) {
    const events = [];
    const button = {
      parentElement: { closest: selector => panel && selector === '#editbar, dialog[open]' ? {} : null },
      closest: selector => body && selector === '.dlg-b' ? {} : null,
      contains: node => node === icon,
      getBoundingClientRect() {
        events.push('read');
        return { top, bottom: top + 40, height: 40, left: 10, right: 70, width: 60 };
      },
      scrollIntoView({ block }) { events.push(block); },
    };
    const page = { evaluate: source => runInNewContext(source, {
      innerWidth: 1024, innerHeight: 768,
      document: {
        querySelector: () => button,
        elementFromPoint: (x, y) => { assert.deepEqual([x, y], [40, top + 20]); return hit; },
      },
      getComputedStyle: () => ({ position }),
      requestAnimationFrame(fn) { events.push('frame'); fn(); },
      setTimeout(fn, ms) { events.push(ms); top = 360; fn(); },
    }) };
    functionalWaits(page);
    return { ...await controlCentre(page, '#reviewBtn'), events };
  }
  assert.deepEqual(await measure(), { x: 40, y: 730, events: ['read'] });
  for (const options of [{ hit: {} }, { panel: false }, { position: 'static' }, { body: true }, { top: 740 }]) {
    assert.deepEqual(await measure(options), {
      x: 40, y: 380, events: ['read', 'center', 'frame', 'frame', 0, 'read'],
    });
  }
});
