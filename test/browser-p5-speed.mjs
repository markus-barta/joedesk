import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createContext, runInContext, runInNewContext } from 'node:vm';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { createGate, WIDE_FONT } from '../scripts/browser/gate.mjs';
import { createGroupTiming } from '../scripts/browser/group-timing.mjs';
import { workerPlan } from '../scripts/browser/group-workers.mjs';
import { designSnapshot, NOW } from '../scripts/browser/settings-fixtures.mjs';
import { controlCentre, createSettingsFixtures, createSettingsSweep, settingsBatches, settingsPng } from '../scripts/browser/settings-run.mjs';
import { functionalWaits, MOUSE, THEMES, TOUCH, VIEWPORTS } from '../scripts/browser/shots.mjs';
import { P5_GROUPS, verifySettingsGroups, verifySettingsSweep } from '../scripts/settings-sweep-plan.mjs';

const source = readFileSync(new URL('../scripts/browser-p5.mjs', import.meta.url), 'utf8');
function setupRun(context, cli = source) {
  const start = cli.indexOf('const runErrors', cli.indexOf('const workers = startGroupWorkers('));
  const run = cli.slice(start).replaceAll('import.meta.url', 'moduleUrl');
  return runInNewContext(`(async () => { let browser, page, reference; ${run} })()`, {
    cpus: () => [], process: {}, ACTOR: 'fixture', closeBoardRun, boards: [], entered: [], ...context,
  });
}

test('P5 joins its workers and closes Chrome even if page setup fails', async () => {
  const events = [];
  const browser = {
    async send() { return { product: 'Chrome' }; },
    async close() { await Promise.resolve(); events.push('closed'); },
  };
  await assert.rejects(setupRun({
    workers: { async join() { events.push('joined'); } },
    launch: async () => browser,
    openPage: async () => { throw Error('page setup failed'); },
    timing: { enter: name => events.push(name) },
  }), /page setup failed/);
  assert.deepEqual(events, ['cleanup', 'closed', 'joined']);
});

test('P5 reports the setup failure together with every independent cleanup failure', async () => {
  const failures = ['setup', 'browser', 'store', 'worker'].map(name => Error(name));
  await assert.rejects(setupRun({
    launch: async () => ({ send() { throw failures[0]; }, close() { throw failures[1]; } }),
    boards: [{ close() { throw failures[2]; } }],
    workers: { join() { throw failures[3]; } }, timing: { enter() {} },
  }), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, failures);
    return true;
  });
});

test('P5 drains routing and removes its listener even when both the check and Fetch cleanup fail', async () => {
  const events = [], run = Error('check failed'), disable = Error('disable failed');
  const handleRequest = () => {};
  const browser = {
    send: () => ({}), on(fn) { assert.equal(fn, handleRequest); events.push('on'); },
    off(fn) { assert.equal(fn, handleRequest); events.push('off'); },
    close() { events.push('close'); },
  };
  await assert.rejects(setupRun({
    launch: () => browser, openPage: () => ({ s() {} }), functionalWaits, handleRequest,
    AUDIT: '', route: {}, run() { throw run; },
    async intercept(next) { assert.equal(next, null); events.push('disable'); throw disable; },
    workers: { join() { events.push('join'); } }, timing: { enter() {} },
  }), { errors: [run, disable] });
  assert.deepEqual(events, ['on', 'disable', 'off', 'close', 'join']);
});

test('P5 propagates active fixture failures to the CDP listener with their route and cause', async () => {
  const code = source.slice(source.indexOf('function handleRequest('), source.indexOf('const intercept ='));
  const failure = Error('inbox unavailable');
  let owned = true;
  const handle = runInNewContext(code + 'handleRequest', {
    page: { owns: () => owned }, route: { match: 'propagate', async answer() { throw failure; } },
  });
  const event = { method: 'Fetch.requestPaused', params: { request: { url: 'http://fixture/joe/fleet-config/propagate' } } };
  assert.equal(handle({ method: 'Runtime.consoleAPICalled' }), undefined);
  await assert.rejects(handle(event), { message: /propagate/, cause: failure });
  const detached = handle(event);
  owned = false;
  await detached;
  assert.equal(handle(event), undefined);
});

// Run the CLI through its real labels, audit payload, network check, teardown,
// inventory, index and exit. Only the browser and fixture I/O are synthetic.
async function sweepRun({ measure, omit, events = [], cli = source } = {}) {
  const { results, shots, check } = createGate('unused');
  const output = { errors: [], widths: [] };
  const workers = {
    owns: () => true, join() { events.push('join'); },
    finish(report) { events.push('finish'); output.sweep = structuredClone(report.sweep); return 'timings'; },
  };
  const process = { env: { JOED_P5_ONLY: 'sweep' }, exit(code) { output.exit = code; } };
  const clock = createGroupTiming({ results, shots, now: () => 0 });
  const timing = { ...clock, enter(name) { events.push(name); clock.enter(name); } };
  const selection = cli.slice(cli.indexOf('const ONLY ='), cli.indexOf('const QA_DIR ='));
  const { run, verifySelection, entered } = runInNewContext(selection + '({ run, verifySelection, entered })',
    { process, timing, workers, P5_GROUPS, verifySettingsGroups, availableParallelism: () => 8 });
  const node = { childNodes: [], replaceChildren() {}, querySelectorAll: () => [],
    getBoundingClientRect: () => ({ top: 0, bottom: 1, left: 0, right: 1 }) };
  let dark, font;
  const body = { dataset: {} };
  const page = createContext({
    innerHeight: 900, devicePixelRatio: 1, matchMedia: () => ({ matches: dark }),
    document: { body, documentElement: { dataset: {}, style: { getPropertyValue: () => font } },
      querySelector: () => node, getElementById: () => node, createRange: () => ({ ...node, selectNodeContents() {} }) },
    getComputedStyle: () => ({ display: 'none' }),
    __audit: { sweep() {
      measure?.(page, output.widths.length);
      output.widths.push(page.innerWidth);
      return { inner: page.innerWidth, scroll: page.innerWidth, past: [], header: [], nav: true, targets: [], overlaps: [] };
    } },
  });
  await setupRun({
    run, verifySelection, verifySettingsSweep, entered, timing, workers, process,
    launch: () => ({ send: () => ({}), on() {}, off() { events.push('off'); }, close() { events.push('close'); } }),
    openPage: () => ({ s() {}, requests: [] }), functionalWaits, handleRequest() {}, route: null,
    boards: [{ close() { events.push('store'); } }], designBoard() {}, AUDIT: '', sends: 0, PROPAGATE: '/fixture',
    VIEWPORTS, THEMES, WIDE_FONT, MOUSE, TOUCH, J: JSON.stringify, LEAVES: [],
    openSettings(_, viewport, theme, options) {
      dark = theme === 'dark';
      font = options?.font ?? '';
      body.dataset.screen = 'settings';
    },
    onSystem: async read => { body.dataset.screen = 'system'; await read(); body.dataset.screen = 'settings'; },
    createSettingsSweep: () => async width => { page.innerWidth = width; return width <= 700 ? TOUCH : MOUSE; },
    ev: script => runInContext(script, page), configure() {}, click() {}, mouse() {},
    results, shots, check(ac, ...args) { if (ac !== omit && (omit !== 'sweep' || ac === 'AC-5')) check(ac, ...args); },
    viewShot(name) { if (omit !== 'shot') shots.push({ file: name + '.png' }); },
    QA_DIR: 'unused', join: () => 'index.md', writeFileSync(_, text) { output.index = text; },
    console: { log() {}, error(message) { output.errors.push(message); } },
  }, cli);
  return output;
}

test('P5 accounts for every completed width, assertion and tablet capture in the actual sweep', async () => {
  const events = [];
  const { exit, errors, widths, sweep, index } = await sweepRun({ events });
  assert.equal(exit, 0);
  assert.deepEqual(errors, []);
  assert.match(index, /848 rounds, 52 checks, 1 screenshot/);
  assert.deepEqual(events, ['sweep', 'network', 'cleanup', 'off', 'close', 'store', 'join', 'finish']);
  const grid = Array.from({ length: 106 }, (_, i) => 390 + 10 * i);
  assert.deepEqual(widths, Array(8).fill(grid).flat());
  const { rounds, results, shots } = sweep;
  assert.deepEqual(rounds, ['light', 'dark'].flatMap(theme => ['normal', 'wide'].flatMap(font =>
    ['system', 'settings'].flatMap(screen => grid.map(width => `${theme}/${font}/${screen}/${width}`)))));
  assert.equal(results.length, 52);
  assert.deepEqual(shots, [{ file: '820-light-settings-tablet-editbar.png' }]);
  const verify = overrides => verifySettingsSweep({ ...sweep, ...overrides });
  verify({});
  assert.throws(() => verifySettingsSweep(), /missing sweep rounds/);
  assert.throws(() => verify({ rounds: rounds.toSpliced(1, 1) }), /round 2 expected light\/normal\/system\/400/);
  assert.throws(() => verify({ rounds: rounds.with(106, rounds[0]) }), /round 107 expected light\/normal\/settings\/390/);
  assert.throws(() => verify({ rounds: rounds.with(212, rounds[0]) }), /round 213 expected light\/wide\/system\/390/);
  assert.throws(() => verify({ rounds: rounds.with(424, rounds[0]) }), /round 425 expected dark\/normal\/system\/390/);
  assert.throws(() => verify({ rounds: rounds.with(1, rounds[2]).with(2, rounds[1]) }), /round 2 expected/);
  assert.throws(() => verify({ rounds: rounds.slice(0, -1) }), /round 848 expected dark\/wide\/settings\/1440/);
  assert.throws(() => verify({ rounds: [...rounds, rounds[0]] }), /unexpected sweep round 849/);
  assert.throws(() => verify({ results: results.with(1, results[0]) }), /check 2 expected .*AC-28 nothing reaches past/);
  assert.throws(() => verify({ results: results.with(0, { ...results[0], name: results[0].name.replace('106', '105') }) }), /check 1 expected/);
  assert.throws(() => verify({ results: results.with(6, results[0]) }), /check 7 expected light\/normal\/settings/);
  assert.throws(() => verify({ results: [...results, results[0]] }), /unexpected sweep check 53/);
  assert.throws(() => verify({ shots: [{ file: 'private value' }] }), { message: 'expected sweep tablet screenshot' });
  assert.throws(() => verify({ shots: [...shots, ...shots] }), /unexpected sweep screenshot 2/);
});

test('P5 rejects skipped and repeated measurements even with all 52 original labels', async () => {
  for (const [walk, count] of [['widths.toSpliced(1, 1)', 840], ['widths.with(1, widths[0])', 848]]) {
    const cli = source.replace('for (const width of widths)', `for (const width of ${walk})`);
    const { exit, errors, widths, sweep } = await sweepRun({ cli });
    assert.equal(widths.length, count);
    assert.equal(sweep.results.length, 52);
    assert.equal(exit, 1);
    assert.deepEqual(errors, ['P5 inventory failed: sweep round 2 expected light/normal/system/400']);
  }
});

test('P5 uses live page identities and real logs and preserves the QA index on inventory failure', async () => {
  for (const [options, expected] of [
    [{ measure(page, i) { if (i === 1) page.document.body.dataset.screen = 'private value'; } }, 'sweep round 2 expected light/normal/system/400'],
    [{ measure(page, i) { if (i === 2) page.document.documentElement.dataset.theme = 'dark'; } }, 'sweep round 3 expected light/normal/system/410'],
    [{ measure(page, i) { if (i === 3) page.document.documentElement.style.getPropertyValue = () => 'other'; } }, 'sweep round 4 expected light/normal/system/420'],
    [{ omit: 'no-shift' }, 'sweep check 12 expected light/normal/settings no-shift from 710 px'],
    [{ omit: 'shot' }, 'expected sweep tablet screenshot'],
    [{ omit: 'sweep' }, 'browser 1 no checks for sweep'],
    [{ omit: 'AC-5' }, 'browser 1 expected one network check'],
  ]) {
    const { errors, exit, index } = await sweepRun(options);
    assert.deepEqual(errors, ['P5 inventory failed: ' + expected]);
    assert.equal(exit, 1);
    assert.ok(index.includes(errors[0]));
    assert.doesNotMatch(index, /All checks passed|private value/);
  }
  const events = [], failure = Error('layout read failed');
  await assert.rejects(sweepRun({ events, measure() { throw failure; } }), failure);
  assert.deepEqual(events, ['sweep', 'cleanup', 'off', 'close', 'store', 'join']);
});

test('P5 configures each sweep and pointer change, then verifies the pointer twice at every width', async () => {
  const widths = [], themes = [], touch = [], reads = [];
  let pointer = MOUSE;
  const page = {
    async s(method, params) {
      if (method === 'Emulation.setDeviceMetricsOverride') widths.push(params.width);
      if (method === 'Emulation.setEmulatedMedia') themes.push(params.features[0].value);
      if (method === 'Emulation.setTouchEmulationEnabled') {
        touch.push(params.enabled);
        pointer = params.enabled ? TOUCH : MOUSE;
      }
    },
    async evaluate(source) {
      if (source.includes('matchMedia')) { reads.push(widths.at(-1)); return pointer; }
    },
  };
  const sample = [390, 400, 700, 710, 720, 1440];
  for (const theme of ['light', 'dark']) {
    const resize = await createSettingsSweep(page, theme);
    for (const width of sample) assert.equal(await resize(width), width <= 700 ? TOUCH : MOUSE);
    pointer = TOUCH;
    await assert.rejects(resize(1430), /pointer/);
  }
  const pass = [...sample, 1430];
  assert.deepEqual(widths, [...pass, ...pass]);
  assert.deepEqual(themes, ['light', 'light', 'dark', 'dark']);
  assert.deepEqual(touch, [true, false, true, false]);
  assert.deepEqual(reads, widths.flatMap(width => width === 1430 ? [width] : [width, width]));
});

test('P5 overlaps paint with pointer reads only when the width changes and the pointer stays the same', async () => {
  const events = [];
  let onResize, touch, deliver = true, holdTask = false, finish;
  const context = {
    window: { addEventListener(type, fn) { assert.equal(type, 'resize'); onResize = fn; } },
    requestAnimationFrame(fn) { events.push('frame'); fn(); },
    setTimeout(fn, delay) {
      events.push(delay);
      if (holdTask) finish = fn;
      else fn();
    },
  };
  const page = {
    s(method, params) {
      if (method === 'Emulation.setDeviceMetricsOverride') {
        context.innerWidth = params.width;
        context.innerHeight = params.height;
        if (deliver) onResize();
      }
      if (method === 'Emulation.setTouchEmulationEnabled') touch = params.enabled;
    },
    evaluate(source) {
      if (source.includes('matchMedia')) { events.push('read'); return touch ? TOUCH : MOUSE; }
      return runInNewContext(source, context);
    },
  };
  functionalWaits(page);
  const resize = await createSettingsSweep(page, 'light');
  const frames = ['frame', 'frame', 0], reads = ['read', 'read'];
  await resize(390);
  assert.deepEqual(events.splice(0), [...frames, ...reads, ...frames], 'initial touch and theme');
  holdTask = true;
  let done = false;
  const pending = resize(400).then(() => { done = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(done, false, 'the audit still waits for the task after both frames');
  assert.deepEqual(events.splice(0), [...frames, ...reads], 'no second wait for an observed resize');
  finish();
  await pending;
  holdTask = false;
  await resize(710);
  assert.deepEqual(events.splice(0), [...frames, ...reads, ...frames], 'switch back to the mouse');
  deliver = false;
  await resize(720);
  assert.deepEqual(events.splice(0), [...reads, ...frames], 'the last resize belongs to another width');
  context.innerWidth = 730;
  context.innerHeight = 800;
  onResize();
  await resize(730);
  assert.deepEqual(events.splice(0), [...frames, ...reads, ...frames], 'a different height cannot satisfy the wait');
  await resize(740);
  assert.deepEqual(events.splice(0), [...reads, ...frames], 'no resize event yet');
});

test('P5 uses fast lossless PNGs for both the current viewport and unscrolled document crops', async () => {
  const captures = [], selectors = [];
  const page = {
    evaluate: source => runInNewContext(source, {
      scrollX: 20, scrollY: 400,
      document: { querySelector(selector) {
        selectors.push(selector);
        return { getBoundingClientRect: () => ({ left: 12.5, top: -40, width: 360, height: 44.25 }) };
      } },
    }),
    s(method, options) {
      assert.equal(method, 'Page.captureScreenshot');
      captures.push(structuredClone(options));
      return { data: 'AQID' };
    },
  };
  const selector = '#positions [data-desk=""]';
  assert.deepEqual(await settingsPng(page), Buffer.from([1, 2, 3]));
  assert.deepEqual(await settingsPng(page, selector), Buffer.from([1, 2, 3]));
  assert.deepEqual(selectors, [selector]);
  const png = { format: 'png', optimizeForSpeed: true };
  assert.deepEqual(captures, [png, {
    ...png, captureBeyondViewport: true, clip: { x: 32.5, y: 360, width: 360, height: 44.25, scale: 1 },
  }]);
});

test('P5 reads a visible control once and remeasures after both frames when scrolling', async () => {
  const events = [];
  let top = 200;
  const control = {
    getBoundingClientRect() {
      events.push('read');
      return { top, bottom: top + 40, height: 40, left: 10, width: 60 };
    },
    scrollIntoView({ block }) { events.push(block); },
  };
  const page = { evaluate: source => runInNewContext(source, {
    document: { querySelector: () => control }, innerHeight: 800,
    requestAnimationFrame(fn) { events.push('frame'); fn(); },
    setTimeout(fn, ms) { events.push(ms); top = 380; fn(); },
  }) };
  functionalWaits(page);
  assert.deepEqual({ ...await controlCentre(page, '#button') }, { x: 40, y: 220 });
  assert.deepEqual(events.splice(0), ['read']);
  top = 700;
  assert.equal((await controlCentre(page, '#button', false)).y, 720);
  assert.deepEqual(events.splice(0), ['read']);
  assert.equal((await controlCentre(page, '#button')).y, 400);
  assert.deepEqual(events, ['read', 'center', 'frame', 'frame', 0, 'read']);
});

test('P5 builds the default design once and isolates each board and mutable snapshot', () => {
  const builds = [];
  const fixtures = createSettingsFixtures((now, options) => {
    builds.push([now, options]);
    const design = designSnapshot(now, options);
    // Two real points exercise the shared accounting record without
    // serializing and deserializing a week for this isolation test.
    const points = design.history.points;
    design.history.points = [points[0], points.at(-1)];
    return design;
  });
  assert.equal(builds.length, 0);
  const original = structuredClone(fixtures.snapshot());
  const first = fixtures.board();
  assert.deepEqual(first.snapshot, original);
  const firstPoint = structuredClone(first.history.points[0]);
  first.snapshot.safety.executor.status = 'degraded';
  first.history.points[0].totals.equity.amount = '0.00';
  fixtures.snapshot().desks.pop();

  const second = fixtures.board();
  assert.deepEqual(second.snapshot, original);
  assert.deepEqual(second.history.points[0], firstPoint);
  const accounting = second.history.points[0].desks.j.accounting;
  assert.ok(accounting);
  assert.equal(accounting, second.history.points[1].desks.j.accounting);
  assert.notEqual(accounting, first.history.points[0].desks.j.accounting);
  assert.deepEqual(fixtures.snapshot(), original);
  assert.deepEqual(builds, [[NOW, undefined]]);

  const options = { hint: null, executor: false };
  const bare = fixtures.board(options);
  assert.equal(bare.snapshot.safety.executor, undefined);
  assert.equal(bare.snapshot.brokerAccount.accountHint, undefined);
  assert.deepEqual(fixtures.snapshot(), original);
  assert.deepEqual(builds, [[NOW, undefined], [NOW, options]]);
});

test('P5 keeps the serial fallback and balances whole groups across two or three browsers', () => {
  // Rounded baseline group seconds. Exercise the schedule without timing CI.
  const seconds = {
    design: 28, 'phase-b': 18, 'not-exact': 11, cash: 27, positions: 8, executor: 58,
    'review-focus': 2, edit: 22, stale: 18, failure: 16, long: 8, draft: 9, missing: 10,
    gate: 12, appearance: 5, focus: 3, sweep: 57,
  };
  for (const [cpus, browsers] of [[1, 1], [3, 1], [4, 2], [5, 2], [6, 3], [64, 3]]) {
    const workers = workerPlan(settingsBatches(cpus), cpus);
    const assigned = new Set(workers.flat());
    const local = Object.keys(seconds).filter(name => !assigned.has(name));
    const batches = [local, ...workers];
    assert.equal(batches.length, browsers);
    assert.deepEqual(batches.flat().sort(), Object.keys(seconds).sort());
    if (browsers === 1) continue;
    assert.ok(batches.every(batch => !batch.includes('sweep') || !batch.includes('executor')));
    const loads = batches.map(batch => batch.reduce((sum, name) => sum + seconds[name], 0));
    assert.ok(Math.max(...loads) <= 1.15 * Math.min(...loads), `${cpus} CPUs: ${loads}`);
  }
});
