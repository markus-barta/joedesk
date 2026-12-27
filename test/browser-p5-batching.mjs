import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { shifted } from '../scripts/browser/gate.mjs';
import { workerPlan } from '../scripts/browser/group-workers.mjs';
import { afterStableLayout } from '../scripts/browser/settled-layout.mjs';
import { settingsBatches } from '../scripts/browser/settings-run.mjs';
import { runBoth, VIEWPORTS } from '../scripts/browser/shots.mjs';
import { P5_GROUPS, verifySettingsGroups } from '../scripts/settings-sweep-plan.mjs';

// Exercise the CLI's actual helpers without starting Chrome or group workers.
const source = readFileSync(new URL('../scripts/browser-p5.mjs', import.meta.url), 'utf8');
function section(start, end) {
  const from = source.indexOf(start), to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, start);
  return source.slice(from, to);
}

test('cash drains only a poll started before the fixture change, without retrying failed reads', async () => {
  const reads = [];
  let timings = [{ startTime: 9 }], failure;
  const refresh = runInNewContext(section('async function refreshCashState(', 'const fixtures =') + 'refreshCashState', {
    URL, location: { href: 'http://board/joe/#desk' },
    Performance: { prototype: { now: () => 10 } },
    performance: { now: () => 0, getEntriesByName(url, type) {
      assert.equal(url, 'http://board/joe/state.json');
      assert.equal(type, 'resource');
      return timings;
    } },
    window: { __joedesk: { async refresh(kind) { reads.push(kind); if (failure) throw failure; } } },
  });
  await refresh();
  assert.deepEqual(reads.splice(0), ['state', 'state'], 'one new poll after joining an older one');
  for (timings of [[{ startTime: 9 }, { startTime: 10 }], [{ startTime: 11 }], []]) {
    await refresh();
    assert.deepEqual(reads.splice(0), ['state']);
  }
  failure = Error('state read failed');
  await assert.rejects(refresh(), failure);
  assert.deepEqual(reads, ['state']);
});

test('executor views reset through ingress with a fresh healthy observation and a strictly increasing sequence', async () => {
  const executorFeed = runInNewContext(section('function executorFeed(', 'const served =') + 'executorFeed');
  const snapshot = { seq: 10, generatedAt: 'fixed', safety: { halt: false, executor: { status: 'running', brakes: false } } };
  const initial = structuredClone(snapshot);
  const sent = [];
  let status = 200;
  const feed = executorFeed({ push(value) { sent.push(value); return { status }; } }, snapshot);
  await feed.reset();
  assert.equal(sent.length, 0, 'designBoard seeded the first document');
  await feed.push({ status: 'degraded', ledgerBytes: 123, reason: 'results_capture_failed' });
  await feed.push({ status: 'degraded' });
  await feed.reset();
  await feed.push({ ledgerCapBytes: 456 });
  assert.deepEqual(sent.map(s => s.seq), [11, 12, 13, 14]);
  assert.deepEqual(structuredClone(sent[0].safety.executor),
    { status: 'degraded', brakes: false, ledgerBytes: 123, reason: 'results_capture_failed' });
  assert.deepEqual(structuredClone(sent[1].safety.executor), { status: 'degraded', brakes: false });
  assert.deepEqual(structuredClone(sent[2]), { ...initial, seq: 13 });
  assert.deepEqual(snapshot, initial);
  status = 422;
  await assert.rejects(feed.reset(), /executor reset failed: 422/);
});

test('one draft read compares the page and the first visible edit bar, retaining 0.5 px tolerance and missing rows', async () => {
  let left = 10, top = 100, height = 0, missing = false, calls = 0;
  const context = {
    window: {},
    __audit: { rects(selectors) {
      assert.equal(selectors.join(), '.field');
      return missing ? [] : [{ key: 'field', top, left: 0, height: 20, width: 90 }];
    } },
    document: { querySelectorAll: () => [{ id: 'editbar', getBoundingClientRect: () => ({ top: 0, left, height, width: 90 }) }] },
  };
  const page = { evaluate(script) { calls++; return structuredClone(runInNewContext(script, context)); } };
  const start = runInNewContext(section('function watchDraft(', 'const note =') + 'measureDraft',
    { page, J: JSON.stringify, SHIFT: ['.field'], shifted });
  const moves = await start();
  assert.deepEqual(await moves(), []);
  height = 20;
  left = 30;
  assert.deepEqual(await moves(), []);
  left += 0.5;
  top += 0.5;
  assert.deepEqual(await moves(), []);
  left += 0.25;
  top += 0.25;
  assert.deepEqual(await moves(), [
    { key: 'field', k: 'top', from: 100, to: 100.75 },
    { key: 'editbar#0', k: 'left', from: 30, to: 30.75 },
  ]);
  missing = true;
  height = 0;
  assert.deepEqual(await moves(), [{ key: 'field', gone: true }, { count: [1, 0] }]);
  assert.equal(calls, 6, 'one baseline and one call per observation');
});

test('System facts and geometry share one visible, ready System visit and always return to Settings', async () => {
  const events = [];
  const facts = runInNewContext(section('async function onSystem(', '// ---------- Checks shared') + 'systemFacts', {
    page: {}, go: async (_, name) => events.push(name), waitFor: async (_, expected) => events.push(expected),
    click: async selector => events.push(selector),
    ev(script) {
      events.push('read');
      return structuredClone(runInNewContext(script, {
        document: { querySelectorAll(selector) {
          if (selector === '#srcFacts dt') return [{ innerText: 'Version', nextElementSibling: { innerText: '13' } }];
          assert.equal(selector, '#log li');
          return [{ innerText: ' Sent\n version 13 ' }];
        } },
        __audit: { rects: () => [{ top: 3 }] },
      }));
    },
  });
  const back = '#scr-system a[href="#settings"]';
  assert.deepEqual(await facts('log updated', '{ systemBoxes: __audit.rects() }'),
    { where: { Version: '13' }, log: ['Sent version 13'], systemBoxes: [{ top: 3 }] });
  assert.deepEqual(events.splice(0), ['system', 'log updated', 'read', back]);
  await assert.rejects(facts(null, '{ keys: missing() }'), /missing is not defined/);
  assert.deepEqual(events, ['system', 'read', back]);
});

const plan = runInNewContext(section('function p5Batches(', 'async function load(') + 'p5Batches', { settingsBatches });
const cliGroups = [...source.matchAll(/if \(run\('([^']+)'\)\)/g)].map(match => match[1]);

test('P5 balances whole groups after executor reuse and keeps the CPU cap and filtered fallback', () => {
  // Replay measured seconds without putting a machine-dependent time limit on CI.
  const costs = { design: 22.5, 'phase-b': 19.2, failure: 12.1, missing: 10.8, gate: 8.9, draft: 6.4, long: 5.8, focus: 2.5,
    sweep: 44, edit: 17.4, stale: 16.2, 'review-focus': 2.2, executor: 33.5, cash: 26.6, 'not-exact': 9.6, positions: 5.9, appearance: 5.1 };
  const names = cliGroups.slice();
  assert.deepEqual(names.sort(), Object.keys(costs).sort());
  for (const cpus of [1, 3, 4, 5, 6, 8, 64]) {
    const batches = workerPlan(structuredClone(plan([], cpus)), cpus);
    assert.deepEqual([...plan(['design', 'long'], cpus)], []);
    if (cpus < 6) assert.deepEqual(batches, workerPlan(settingsBatches(cpus), cpus));
    else {
      assert.equal(batches.length, 2);
      const parent = names.filter(name => !batches.flat().includes(name));
      const all = [parent, ...batches];
      assert.deepEqual(all.flat().sort(), names);
      const loads = all.map(batch => batch.reduce((sum, name) => sum + costs[name], 0));
      assert.ok(Math.max(...loads) - Math.min(...loads) < 2, loads.join(', '));
    }
  }
});

function selectGroups(filter, events, cpus = 1, owns = () => true) {
  const selection = section('const ONLY =', 'const QA_DIR =');
  return runInNewContext(selection + '({ run, verifySelection, groups, entered })', {
    process: { env: { JOED_P5_ONLY: filter } },
    availableParallelism: () => cpus, P5_GROUPS, verifySettingsGroups,
    workers: { owns }, timing: { enter: name => events.push(name) },
  });
}

test('filtered P5 runs cannot report success for a misspelled or skipped group', () => {
  const events = [];
  const select = filter => selectGroups(filter, events);
  assert.throws(() => select(' design, missing, typo'), /Unknown JOED_P5_ONLY groups: typo/);
  const { run, verifySelection, groups } = select(' design, missing');
  assert.deepEqual([...groups].sort(), cliGroups.toSorted());
  assert.equal(run('design'), true);
  assert.equal(run('sweep'), false);
  assert.throws(verifySelection, /Unknown JOED_P5_ONLY groups: missing/);
  assert.equal(run('missing'), true);
  verifySelection();
  assert.deepEqual(events, ['design', 'missing']);
  run('design');
  assert.throws(verifySelection, /duplicate group design/);
  assert.deepEqual(events, ['design', 'missing'], 'keep the original evidence');
});

test('unfiltered serial P5 rejects the missing sweep and a second design entry', () => {
  function replay(sequence) {
    const { run, verifySelection } = selectGroups(undefined, []);
    for (const name of sequence) run(name);
    verifySelection();
  }
  replay(cliGroups);
  assert.throws(() => replay(cliGroups.filter(name => name !== 'sweep')), /missing group sweep/);
  assert.throws(() => replay(['design', ...cliGroups]), /duplicate group design/);
  assert.throws(() => replay(cliGroups.with(-1, 'design')), /duplicate group design/);
  assert.throws(() => replay([...cliGroups, 'private value']), { message: 'browser 1 unexpected group' });
});

test('P5 reconciles actual parent and worker entries by owner, independent of browser completion order', () => {
  for (const cpus of [1, 3, 4, 5, 6, 8, 64]) {
    const batches = workerPlan(plan([], cpus), cpus);
    const assigned = new Set(batches.flat());
    const owners = [name => !assigned.has(name), ...batches.map(batch => name => batch.includes(name))];
    const browsers = owners.map(owns => selectGroups('', [], cpus, owns));
    for (const browser of browsers.toReversed()) for (const name of cliGroups) browser.run(name);
    const entries = browsers.map(browser => [...browser.entered]);
    const { verifySelection } = browsers[0];
    verifySelection(entries);
    assert.equal(entries.flat().length, 17);
    for (const [i, groups] of entries.entries()) {
      assert.throws(() => verifySelection(entries.with(i, groups.slice(1))), /missing group/);
      assert.throws(() => verifySelection(entries.with(i, [...groups, groups[0]])), /duplicate group/);
    }
    if (batches.length) {
      const swapped = structuredClone(entries);
      [swapped[0][0], swapped[1][0]] = [swapped[1][0], swapped[0][0]];
      assert.throws(() => verifySelection(swapped), /unassigned group/);
      assert.throws(() => verifySelection(entries.slice(0, -1)), /missing group report/);
    }
    if (batches.length === 2) assert.throws(() => verifySelection([entries[0], entries[2], entries[1]]), /unassigned group/);
    const filtered = selectGroups(' sweep, design, sweep ', [], cpus);
    for (const name of cliGroups) filtered.run(name);
    filtered.verifySelection();
    assert.deepEqual([...filtered.entered], ['design', 'sweep']);
  }
});

test('executor reloads for phone copy and failed resets, confirming healthy System before reuse', async () => {
  const events = [];
  let healthy = true;
  const visits = runInNewContext(section('function executorVisits(', '// ---------- Page helpers') + 'executorVisits', {
    runBoth, page: { s: method => events.push(method) },
    openSettings: (_, viewport) => events.push('load ' + viewport.name),
    go: (_, screen) => events.push(screen),
    configure: (_, viewport) => events.push('resize ' + viewport.name),
    settle: (_, action) => { assert.match(action, /refresh\('state'\)/); events.push('paint'); },
    ev: () => healthy,
  });
  const show = visits({}, { reset() { events.push('push'); } });
  await show(VIEWPORTS[0], 'light');
  await show(VIEWPORTS[1], 'dark');
  await show(VIEWPORTS[2], 'light');
  assert.deepEqual(events.splice(0), ['push', 'load 1440', 'system',
    'push', 'resize 1024', 'Input.dispatchMouseEvent', 'paint', 'push', 'load 390', 'system']);
  healthy = false;
  await assert.rejects(show(VIEWPORTS[2], 'dark'), /390 dark: executor did not reset/);
  healthy = true;
  await show(VIEWPORTS[2], 'dark');
  assert.deepEqual(events.slice(-3), ['push', 'load 390', 'system']);
});

test('executor measures all header variants after one stable layout and restores live attributes on a failed scan', async () => {
  const template = section('async function measureHeaders(', 'const measurements = await measureHeaders');
  const variants = ['first', 'second'].map(html => ({ html, title: html, label: html + ' status' }));
  for (const fail of [false, true]) {
    let frames = 0;
    const box = { top: 0, left: 16, right: 100, width: 84, height: 58 };
    const button = {
      innerHTML: 'live', 'aria-label': 'live status',
      getAttribute(key) { return this[key] ?? null; },
      setAttribute(key, value) { this[key] = value; }, removeAttribute(key) { delete this[key]; },
      querySelector() { return this; }, getBoundingClientRect: () => box,
    };
    const context = {
      Performance: { prototype: { now: () => frames } }, performance: {},
      document: { fonts: { ready: Promise.resolve() }, documentElement: { clientWidth: 100, scrollWidth: 100 },
        getElementById: () => button, querySelector: () => button },
      getComputedStyle: () => ({}), requestAnimationFrame(fn) { frames++; fn(); },
      __audit: { rects: () => [box], clamps: () => [{ text: button.innerHTML }], clipping() {
        if (fail && button.innerHTML === 'second') throw Error('scan failed');
        return [];
      } },
    };
    const measure = runInNewContext(template + 'measureHeaders', {
      ev: payload => runInNewContext(payload, context), afterStableLayout, J: JSON.stringify,
      reference: { html: 'reference' }, geometrySelectors: [], headerLayout: () => ({}),
    });
    if (fail) await assert.rejects(measure(variants), /scan failed/);
    else assert.deepEqual(Array.from(await measure(variants), row => row.clamps[0].text), ['first', 'second']);
    assert.equal(frames, 2);
    assert.equal(button.innerHTML, 'live');
    assert.equal(button.getAttribute('title'), null);
    assert.equal(button.getAttribute('aria-label'), 'live status');
  }
});
