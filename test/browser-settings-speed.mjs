import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { workerPlan } from '../scripts/browser/group-workers.mjs';
import { designFleet, designSnapshot, longFleet } from '../scripts/browser/settings-fixtures.mjs';
import { controlCentre, createSettingsFixtures, createSettingsSweep, settingsBatches, settingsPng } from '../scripts/browser/settings-run.mjs';
import { functionalWaits, MOUSE, TOUCH } from '../scripts/browser/shots.mjs';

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
  let reads = 0, week;
  const fixtures = createSettingsFixtures(() => {
    const totals = { equity: { amount: '10' } };
    return {
      snapshot: { totals },
      get history() { reads++; return week = { points: [{ totals }] }; },
    };
  });
  fixtures.snapshot().totals.equity.amount = '20';
  assert.equal(reads, 0);
  const first = fixtures.board();
  assert.equal(first.history, week, 'the first board needs no deserialization');
  assert.equal(first.snapshot.totals, first.history.points[0].totals);
  assert.equal(first.snapshot.totals.equity.amount, '10');
  first.snapshot.totals.equity.amount = '30';
  first.history.points.pop();
  const next = fixtures.board();
  assert.notEqual(next.history, week);
  assert.equal(reads, 1);
  assert.equal(next.snapshot.totals, next.history.points[0].totals);
  assert.equal(next.snapshot.totals.equity.amount, '10');
  assert.equal(fixtures.snapshot().totals.equity.amount, '10');
});

test('Settings rejects malformed designs without poisoning retries or forcing snapshot-only reads', () => {
  const valid = { snapshot: { seq: 1 }, history: { points: [{ t: 'one' }] } };
  for (const snapshot of [null, [], 'invalid', undefined]) {
    const builds = [{ snapshot }, valid];
    const fixtures = createSettingsFixtures(() => builds.shift());
    assert.throws(() => fixtures.snapshot(), /Settings snapshot/);
    assert.deepEqual(fixtures.board(), valid);
  }
  for (const history of [null, {}, { points: [] }, { points: 'bad' }]) {
    const builds = [{ snapshot: valid.snapshot, history }, valid];
    const fixtures = createSettingsFixtures(() => builds.shift());
    assert.deepEqual(fixtures.snapshot(), valid.snapshot);
    assert.throws(() => fixtures.board(), /Settings board history/);
    assert.deepEqual(fixtures.board(), valid);
  }
});

test('Settings rebuilds after a lazy read or copy fails and isolates failed overrides', () => {
  const valid = { snapshot: { seq: 1 }, history: { points: [{ t: 'one' }] } };
  for (const broken of [
    { get snapshot() { throw Error('snapshot read'); } },
    { snapshot: { bad() {} } },
  ]) {
    const builds = [broken, valid];
    const fixtures = createSettingsFixtures(() => builds.shift());
    assert.throws(() => fixtures.snapshot(), /snapshot read|could not be cloned/);
    assert.deepEqual(fixtures.board(), valid);
  }
  const builds = [
    { snapshot: valid.snapshot, get history() { throw Error('history read'); } },
    { snapshot: null },
    valid,
  ];
  const fixtures = createSettingsFixtures(() => builds.shift());
  assert.deepEqual(fixtures.snapshot(), valid.snapshot);
  assert.throws(() => fixtures.board({ executor: false }), /Settings snapshot/);
  assert.throws(() => fixtures.board(), /history read/);
  assert.deepEqual(fixtures.board(), valid);
});

test('Settings rejects unmasked hints without echoing them and refuses ambiguous executor overrides', () => {
  const hint = 'DU1234567';
  assert.throws(() => designSnapshot(undefined, { hint }), error => {
    assert.match(error.message, /masked Settings account hint/);
    assert.ok(!error.message.includes(hint));
    return true;
  });
  assert.throws(() => designSnapshot(undefined, { executor: 'false' }), /boolean Settings executor/);
});

test('Settings keeps the cached design isolated across real boards, snapshots and long-form edits', () => {
  const fleet = designFleet();
  fleet.cadence.wakeWindows[0].days.pop();
  fleet.quota.codex.reservePct = 99;
  const long = longFleet();
  assert.equal(long.cadence.wakeWindows[0].days.length, 5);
  assert.equal(long.quota.codex.reservePct, 15);
  assert.notEqual(long.cadence.deskWatch, designFleet().cadence.deskWatch);

  const fixtures = createSettingsFixtures();
  const original = fixtures.snapshot();
  const first = fixtures.board();
  assert.equal(first.snapshot.totals, first.history.points.at(-1).totals);
  first.snapshot.totals.equity.amount = '0.00';
  first.history.points.pop();
  const next = fixtures.board();
  assert.deepEqual(next.snapshot, original);
  assert.equal(next.snapshot.totals, next.history.points.at(-1).totals);
  assert.equal(next.history.points.length, first.history.points.length + 1);
  next.snapshot.desks.pop();
  assert.deepEqual(fixtures.snapshot(), original);
  assert.equal(fixtures.board({ hint: null, executor: false }).snapshot.brokerAccount.accountHint, undefined);
});

test('Settings validates sweep widths before resizing and restores emulation after a failed pointer change', async () => {
  const widths = [], themes = [];
  let pointer = TOUCH;
  const page = {
    s(method, params) {
      if (method === 'Emulation.setDeviceMetricsOverride') widths.push(params.width);
      if (method === 'Emulation.setEmulatedMedia') themes.push(params.features[0].value);
    },
    evaluate(source) { if (source.includes('matchMedia')) return pointer; },
  };
  const resize = await createSettingsSweep(page, 'dark');
  for (const width of [0, -1, 1.5, '390', Infinity, NaN]) await assert.rejects(resize(width), /sweep width/);
  assert.equal(await resize(390), TOUCH);
  await assert.rejects(resize(820), /pointer/);
  assert.equal(await resize(400), TOUCH);
  pointer = MOUSE;
  assert.equal(await resize(810), MOUSE);
  assert.deepEqual(widths, [390, 820, 400, 810]);
  assert.deepEqual(themes, ['dark', 'dark', 'dark', 'dark']);
});

test('Settings rejects a missing or empty crop before requesting a screenshot', async () => {
  for (const selector of ['', ' ', false, 1, []]) await assert.rejects(settingsPng({}, selector), /screenshot selector/);
  for (const box of [null, { width: 0, height: 44 }, { width: 390, height: 0 }]) {
    const page = {
      evaluate: source => runInNewContext(source, {
        document: { querySelector: () => box && { getBoundingClientRect: () => box } },
      }),
      s() { assert.fail('requested an invalid crop'); },
    };
    await assert.rejects(settingsPng(page, '#probe'), /missing or empty: #probe/);
  }
});

test('Settings refuses empty PNGs and unusable control centres', async () => {
  for (const data of ['', undefined, '!!!']) await assert.rejects(settingsPng({ s: () => ({ data }) }), /Empty screenshot/);
  for (const fields of [{ left: NaN }, { width: 0 }, { height: Infinity }]) {
    const box = { top: 200, bottom: 240, height: 40, left: 10, width: 60, ...fields };
    const page = { evaluate: source => runInNewContext(source, {
      innerHeight: 768, document: { querySelector: () => ({ getBoundingClientRect: () => box }) },
    }) };
    await assert.rejects(controlCentre(page, '#submit'), /Invalid control bounds: #submit/);
  }
});

test('Settings drains a pending resize after a failed second pointer read and reconfigures on retry', async () => {
  const paint = Promise.withResolvers();
  let reads = 0, themes = 0, finished = false;
  const page = {
    s(method) { if (method === 'Emulation.setEmulatedMedia') themes++; },
    async evaluate(source) {
      if (source.includes('matchMedia')) {
        if (++reads === 4) throw new Error('pointer disconnected');
        return MOUSE;
      }
      if (source.includes('window.__settleSweep(820, 900)')) return paint.promise;
    },
  };
  const resize = await createSettingsSweep(page, 'light');
  await resize(810);
  const failure = assert.rejects(resize(820), /pointer disconnected/).then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 4);
  assert.equal(finished, false);
  paint.resolve();
  await failure;
  assert.equal(await resize(830), MOUSE);
  assert.equal(themes, 2);
});

test('Settings reports the selector for invalid crop geometry or a control lost while scrolling', async () => {
  let removed = false;
  const page = {
    evaluate: source => runInNewContext(source, {
      innerHeight: 900, scrollX: 0, scrollY: 0,
      document: { querySelector: () => removed ? null : {
        getBoundingClientRect: () => ({ top: 1000, bottom: 1040, left: NaN, width: 100, height: 40 }),
        scrollIntoView() { removed = true; },
      } },
      requestAnimationFrame(fn) { fn(); },
      setTimeout(fn) { fn(); },
    }),
    s() { assert.fail('requested an invalid crop'); },
  };
  await assert.rejects(settingsPng(page, '#section'), /bounds: #section/);
  await assert.rejects(controlCentre(page, '#submit'), /Missing control: #submit/);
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
