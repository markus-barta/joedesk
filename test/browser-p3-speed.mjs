import assert from 'node:assert/strict';
import test from 'node:test';
import { boardBatches, configure } from '../scripts/browser/board-run.mjs';
import { workerPlan } from '../scripts/browser/group-workers.mjs';
import { MOUSE, TOUCH } from '../scripts/browser/shots.mjs';

// Rounded local baseline group seconds. Exercise the actual worker cap
// without relying on the speed or load of the machine running the test.
for (const [mode, sweep] of [['subset', 105], ['full', 163]]) {
  test(`P3 ${mode} balances whole groups across the available browsers`, () => {
    const seconds = { design: 111, 'phase-b': 20, sessions: 32, fixtures: 31, nodata: 5, cold: 10,
      'signed-out': 13, passthrough: 3, journey: 41, lines: 12, nav: 21, sweep, history: 7, basis: 9 };
    for (const [cpus, browsers] of [[1, 1], [3, 1], [4, 2], [5, 2], [6, 3], [64, 3]]) {
      const workers = workerPlan(boardBatches(mode, cpus), cpus);
      const delegated = workers.flat();
      const parent = Object.keys(seconds).filter(name => !delegated.includes(name));
      const batches = [parent, ...workers];
      assert.equal(batches.length, browsers);
      assert.deepEqual(batches.flat().sort(), Object.keys(seconds).sort());
      assert.ok(parent.includes('design'));
      const loads = batches.map(batch => batch.reduce((sum, group) => sum + seconds[group], 0));
      assert.ok(Math.max(...loads) <= 1.10 * Math.min(...loads), `${cpus} CPUs: ${loads}`);
    }
  });
}

test('P3 resizes and verifies every width, configuring media on entry and pointer changes', async () => {
  const metrics = [], themes = [], touch = [], pointers = [];
  let pointer = MOUSE;
  const page = {
    async s(method, params) {
      if (method === 'Emulation.setDeviceMetricsOverride') metrics.push(params);
      if (method === 'Emulation.setEmulatedMedia') themes.push(params.features[0].value);
      if (method === 'Emulation.setTouchEmulationEnabled') {
        touch.push(params.enabled);
        pointer = params.enabled ? TOUCH : MOUSE;
      }
    },
    async evaluate() { pointers.push(pointer); return pointer; },
  };
  const viewport = width => ({ width, height: 900, mobile: width <= 700 });
  const widths = [360, 700, 701, 1440];
  for (const theme of ['light', 'dark']) {
    let previous;
    for (const width of widths) {
      const next = viewport(width);
      await configure(page, next, theme, { sweepFrom: previous });
      previous = next;
    }
  }
  assert.deepEqual(metrics, [...widths, ...widths].map(w => ({ ...viewport(w), deviceScaleFactor: 1 })));
  assert.deepEqual(themes, ['light', 'light', 'dark', 'dark']);
  assert.deepEqual(touch, [true, false, true, false]);
  assert.deepEqual(pointers, [TOUCH, TOUCH, MOUSE, MOUSE, TOUCH, TOUCH, MOUSE, MOUSE]);
  pointer = TOUCH;
  await assert.rejects(configure(page, viewport(1100), 'dark', { sweepFrom: viewport(1090) }), /pointer/);

  // Ordinary captures, including the 3× account controls, still configure in full.
  await configure(page, viewport(390), 'light', { scale: 3 });
  assert.deepEqual(metrics.at(-1), { ...viewport(390), deviceScaleFactor: 3 });
  assert.equal(themes.at(-1), 'light');
});
