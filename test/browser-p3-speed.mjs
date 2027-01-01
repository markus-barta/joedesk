import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { dragAccountStrip, readAccountRanges } from '../scripts/browser/account-hero.mjs';
import { checkBoardPrivacy, checkBoardRequests } from '../scripts/browser/board-requests.mjs';
import { boardBatches, closeBoardRun, configure, deskVisits, fixedBoardWidths, hoverTerm, probeStateLines, readBoardRefresh, readSweepLayout } from '../scripts/browser/board-run.mjs';
import { workerPlan } from '../scripts/browser/group-workers.mjs';
import { clickDeskDisclosures } from '../scripts/browser/desk-disclosures.mjs';
import { openResultsBoard } from '../scripts/browser/results.mjs';
import { functionalWaits, load as loadPage, MOUSE, pointerMedia, runBoth, settle, TOUCH, withCleanup } from '../scripts/browser/shots.mjs';
// The package job runs this entry point. Include the independent route and method cases too.
import './browser-p3-requests.mjs';
import './browser-board-speed.mjs';
import './browser-term-focus.mjs';

const p3 = readFileSync(new URL('../scripts/browser-p3.mjs', import.meta.url), 'utf8');
const filter = p3.slice(p3.indexOf('const ONLY ='), p3.indexOf('const joeDirectory ='));

test('P3 validates the complete group inventory before opening Chrome and rejects empty deferred runs', () => {
  const select = (only, defer) => runInNewContext(filter + '[...groups]', {
    process: { env: { JOED_P3_ONLY: only, JOED_DEFER_BUDGET: defer } },
  });
  const inventory = [...new Set([...p3.matchAll(/if \(run\('([^']+)'\)\)/g)].map(match => match[1]))].sort();
  assert.deepEqual([...select('design, budget', '1')].sort(), inventory);
  assert.throws(() => select('fixtures, typo'), /Unknown JOED_P3_ONLY groups: typo/);
  assert.throws(() => select('budget', '1'), /deferred budget/);
});

// Run the real selector and the entire tail (privacy, join, budget, final
// checks). Stand in for earlier workloads with their actual group selections.
const privacyStart = p3.lastIndexOf("if (run('design'))", p3.indexOf('await workers.join()'));
const earlierGroups = [...p3.slice(0, privacyStart).matchAll(/if \(run\('([^']+)'\)\)/g)].map(m => m[1]);
const requestChecks = `(async () => {
  ${filter}
  ${p3.slice(p3.indexOf('const pendingGroups'), p3.indexOf('let browser, page'))}
  for (const name of earlierGroups) run(name);
  ${p3.slice(privacyStart, p3.indexOf('\n} catch (error)', privacyStart))}
})()`;
const stateRead = { url: 'http://127.0.0.1:8080/joe/state.json', method: 'GET' };
const workerPost = { ...stateRead, method: 'POST', worker: true };

async function runRequestChecks({ only, defer, worker, before = [], navigation = [], capture = [], budget = [stateRead] }) {
  const checks = [], groups = [], shots = [], requests = before.slice();
  const document = {
    documentElement: { dataset: { ready: 'private' } },
    getElementById: id => ({ privateGate: { hidden: false, innerText: 'Joe lives at home.' }, app: { hidden: true } })[id],
  };
  await runInNewContext(requestChecks, {
    process: { env: { JOED_P3_ONLY: only, JOED_DEFER_BUDGET: defer ? '1' : '0', TZ: 'UTC' } },
    earlierGroups, timing: { enter: name => groups.push(name) },
    workers: { worker: Boolean(worker), owns: name => !worker || name === worker, join() { groups.push('join'); } },
    checkBoardPrivacy, checkBoardRequests,
    check(ac, name, ok) { checks.push([groups.at(-1), ac, ok]); },
    page: { requests, evaluate: code => runInNewContext(code, { document }) },
    board: { port: 8080 }, VIEWPORTS: [null, null, { width: 390 }],
    configure() { requests.push(stateRead); }, // A poll from the previous board.
    navigate(_, url) {
      assert.ok(url === 'http://joedesk.example.test:8080/joe/');
      requests.push({ method: 'GET', url }, ...navigation);
    },
    waitFor(_, expression) { assert.ok(runInNewContext(expression, { document })); },
    async shot(_, viewport, name) {
      await Promise.resolve();
      requests.push(...capture);
      shots.push([viewport.width, name]);
    },
    budgetTrace: null, functionalWaits() {}, newBoard() {}, CI_GUARD: {}, probeSource: {},
    runBudget() { requests.push(...budget); }, reportCalibration() {}, PROBE_CALIBRATION: {},
    ACTOR: 'fixture', fetch() { return { status: 404 }; },
  });
  return { checks, groups, shots };
}

test('P3 privacy includes attempted reads on navigation and during capture, excluding earlier polls and later budget reads', async () => {
  assert.ok(p3.includes("hostRules: 'MAP joedesk.example.test 127.0.0.1'"));
  const design = { only: 'design,budget', before: Array(101).fill(stateRead) };
  const good = await runRequestChecks(design);
  assert.deepEqual(good.groups, ['design', 'design', 'join', 'budget', 'design']);
  assert.deepEqual(good.shots, [[390, '390-light-privacy']]);
  assert.deepEqual(good.checks, ['privacy', 'AC-5', 'AC-34', 'AC-34', 'AC-34'].map(ac => ['design', ac, true]));
  for (const path of ['results.json', 'history-continuity.json', 'fleet-config/actions.json', 'board-settings.json']) {
    const url = `http://joedesk.example.test:8080/joe/${path}?attempt=1`;
    for (const phase of ['navigation', 'capture']) {
      const { checks, shots } = await runRequestChecks({ ...design, [phase]: [{ method: 'GET', url, worker: phase === 'capture' }] });
      assert.deepEqual(checks, [['design', 'privacy', false], ...good.checks.slice(1)], path);
      assert.deepEqual(shots, good.shots);
    }
  }
  for (const mutation of [{ before: [workerPost, ...design.before] }, { budget: [workerPost] }]) {
    const { checks } = await runRequestChecks({ ...design, ...mutation });
    assert.deepEqual(checks.filter(row => !row[2]), [['design', 'AC-5', false]]);
  }
});

test('the design owner keeps its higher AC-5 minimum even when budget is deferred', async () => {
  for (const total of [100, 101]) {
    // The final poll and the privacy navigation add two more requests.
    const before = Array(total - 2).fill(stateRead);
    const { checks } = await runRequestChecks({ only: 'design,budget', defer: true, before });
    assert.deepEqual(checks.filter(([, ac]) => ac === 'AC-5'), [['design', 'AC-5', total > 100]]);
  }
});

test('each filtered parent, functional worker and isolated budget has one network AC-5 over its own traffic', async () => {
  for (const selection of [{ only: 'sweep' }, { only: 'fixtures' }, { only: 'history' },
    { only: 'sweep,budget', defer: true }, { worker: 'sweep' }, { only: 'budget' }]) {
    for (const [traffic, ok] of [[[stateRead], true], [[stateRead, workerPost], false], [[], false]]) {
      const run = await runRequestChecks({ ...selection, [selection.only === 'budget' ? 'budget' : 'before']: traffic });
      assert.deepEqual(run.checks, [['network', 'AC-5', ok]]);
      assert.deepEqual(run.shots, []);
      assert.deepEqual(run.groups, selection.only === 'budget' ? ['join', 'budget', 'network']
        : [selection.worker ?? selection.only.split(',')[0], 'join', 'network']);
    }
  }
});

test('account strip drag always releases at the last confirmed point and retains both failures', async () => {
  const from = { x: 70, y: 30 }, to = { x: 10, y: 30 };
  const move = Error('move'), release = Error('release');
  for (const fail of [false, true]) {
    const events = [];
    const pending = dragAccountStrip({ s(method, input) {
      assert.equal(method, 'Input.dispatchMouseEvent');
      events.push([input.type, input.x]);
      if (fail && input.x === 50) throw move;
      if (fail && input.type === 'mouseReleased') throw release;
    } }, from, to);
    if (fail) await assert.rejects(pending, { errors: [move, release] });
    else await pending;
    assert.deepEqual(events.at(-1), ['mouseReleased', fail ? 60 : 10]);
    assert.equal(events.length, fail ? 5 : 9);
  }
});

test('P3 refresh reads every feed once, then samples after two frames even on a late render', async () => {
  for (const late of [false, true]) {
    const events = [];
    let ready = !late;
    const page = { evaluate(source) {
      events.push('call');
      return runInNewContext(source, {
        window: { __joedesk: { async refresh(...args) {
          assert.deepEqual(args, []);
          await Promise.resolve();
          events.push('refresh');
        } } },
        ready() { events.push('ready'); const value = ready; ready = true; return value; },
        requestAnimationFrame(fn) { events.push('frame'); fn(); },
        setTimeout(fn, delay) { events.push(delay); fn(); },
        probe() { events.push('probe'); return null; },
      });
    } };
    assert.equal(await readBoardRefresh(page, 'ready()', 'probe()'), null);
    assert.deepEqual(events, ['call', 'refresh', 'ready', ...(late ? ['call', 'ready', 'call'] : []),
      'frame', 'frame', 0, 'probe']);
  }
});

test('expanded Desk opens the real controls before its paint, while first screens stay collapsed', async () => {
  const source = readFileSync(new URL('../scripts/browser-p3.mjs', import.meta.url), 'utf8');
  const load = runInNewContext(source.slice(source.indexOf('async function load('), source.indexOf('async function go(')) + 'load',
    { loadPage, openResultsBoard, settle, clickDeskDisclosures });
  const events = [], url = 'http://fixture/joe/';
  const context = {
    location: new URL('about:blank'),
    document: {
      readyState: 'complete', documentElement: { dataset: { ready: '1' } }, body: { dataset: { screen: 'desk' } },
      fonts: { get ready() { events.push('fonts'); return Promise.resolve(); } },
      querySelectorAll: () => [{ getAttribute: () => 'false', click() { events.push('open'); } }],
    },
    requestAnimationFrame(fn) { events.push('frame'); fn(); },
    setTimeout(fn, delay) { events.push(delay); fn(); },
  };
  const page = {
    s(method, params) {
      if (method === 'Page.navigate') {
        context.location = new URL(params.url);
        events.push(params.url);
      }
    },
    evaluate: source => runInNewContext(source, context),
  };
  functionalWaits(page);
  await load(page, url, 'desk', { details: false });
  assert.deepEqual(events.splice(0), [url + '#desk', 'fonts', 'frame', 'frame', 0]);
  await load(page, url);
  assert.deepEqual(events, ['about:blank', url + '#desk', 'fonts', 'open', 'frame', 'frame', 0]);
});

test('term hover stops at the current visible ordinal and never reuses a stale node or style', () => {
  const seen = [], caches = new Set();
  const term = (name, left) => ({
    dataset: { term: name }, scrollIntoView({ block }) { assert.equal(block, 'center'); seen.push('scroll ' + name); },
    getBoundingClientRect: () => ({ left, top: 20, width: 10, height: 6 }),
  });
  const terms = [term('same', 0), term('hidden', 10), term('same', 20), term('last', 30)];
  const context = {
    Map, document: { querySelectorAll: () => terms },
    __audit: { visible(t, styles) {
      assert.ok(styles instanceof Map);
      caches.add(styles);
      seen.push(t.dataset.term);
      return t.dataset.term !== 'hidden';
    } },
  };
  const hover = index => structuredClone(runInNewContext(`(${hoverTerm})('[data-term]', ${index})`, context));
  assert.deepEqual(hover(1), { term: 'same', x: 25, y: 23 });
  assert.deepEqual(seen.splice(0), ['same', 'hidden', 'same', 'scroll same']);
  terms[2] = term('new', 40);
  assert.deepEqual(hover(1), { term: 'new', x: 45, y: 23 });
  assert.equal(caches.size, 2);
  assert.throws(() => hover(3), /Missing visible term/);
});

test('account range failures name the missing control without spending frames on later ranges', async () => {
  let frames = 0;
  await assert.rejects(runInNewContext(`(${readAccountRanges})([], () => ({}))`, {
    document: { querySelector: selector => selector.includes('5D') ? null : { click() {} } },
    __audit: { rects: () => [] }, requestAnimationFrame(fn) { frames++; fn(); },
  }), /Missing account range control: 5D/);
  assert.equal(frames, 2);
});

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

test('P3 closes Chrome first, then drains independent board stores even if one fails', async () => {
  const events = [], last = Promise.withResolvers();
  const browser = { async close() { await Promise.resolve(); events.push('chrome'); } };
  const boards = [
    { async close() { events.push('first'); throw Error('store failed'); } },
    { async close() { events.push('second'); await last.promise; events.push('done'); } },
  ];
  const closing = assert.rejects(closeBoardRun(browser, boards), /store failed/).then(() => events.push('reported'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['chrome', 'first', 'second']);
  last.resolve();
  await closing;
  assert.deepEqual(events, ['chrome', 'first', 'second', 'done', 'reported']);
  await assert.rejects(closeBoardRun({ async close() { throw Error('browser failed'); } }, [boards[1]]), /browser failed/);
  assert.deepEqual(events.slice(-2), ['second', 'done']);
});

test('a synchronous store failure cannot skip siblings or mask other teardown failures', async () => {
  const errors = ['browser', 'first', 'second'].map(name => Error(name));
  let closed = false;
  await assert.rejects(closeBoardRun({ close() { throw errors[0]; } }, [
    { close() { throw errors[1]; } },
    { async close() { throw errors[2]; } },
    { async close() { await Promise.resolve(); closed = true; } },
  ]), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, errors);
    return true;
  });
  assert.equal(closed, true);
});

test('P3 overlaps both frames with resize only at the new size and still reads each pointer twice', async () => {
  const source = readFileSync(new URL('../scripts/browser-p3.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('let previous;', source.indexOf("if (run('sweep'))"));
  const loop = source.slice(start, source.indexOf('const r = await page.evaluate(probe)', start));
  const events = [], fail = { pointer: [] };
  let pointer = MOUSE;
  const context = {
    innerHeight: 900, devicePixelRatio: 1,
    requestAnimationFrame(fn) { events.push('frame'); fn(); },
    setTimeout(fn, ms) { events.push(ms); fn(); },
  };
  const page = {
    async s(method, params) {
      if (method === 'Emulation.setTouchEmulationEnabled') pointer = params.enabled ? TOUCH : MOUSE;
      if (method !== 'Emulation.setDeviceMetricsOverride') return;
      const { width } = params;
      if (width !== 410) context.innerWidth = width;
      await new Promise(resolve => setImmediate(resolve));
      context.innerWidth = width;
      events.push(width);
    },
    evaluate(source) {
      if (source.includes('matchMedia')) { events.push(pointer); return pointer; }
      return runInNewContext(source, context);
    },
  };
  functionalWaits(page);
  await runInNewContext(`(async () => { ${loop} events.push('audit'); } })()`, {
    page, events, configure, pointerMedia, runBoth, settle, TOUCH, MOUSE, fail, theme: 'light', widths: [390, 400, 410, 701, 710],
  });
  const paint = ['frame', 'frame', 0];
  assert.deepEqual(events, [
    390, TOUCH, TOUCH, ...paint, 'audit',
    ...paint, 400, TOUCH, TOUCH, 'audit',
    410, TOUCH, TOUCH, ...paint, 'audit',
    701, MOUSE, MOUSE, ...paint, 'audit',
    ...paint, 710, MOUSE, MOUSE, 'audit',
  ]);
  assert.deepEqual(fail.pointer, []);
  const resize = Error('metrics'), paintFailure = Error('paint');
  await assert.rejects(runInNewContext(`(async () => { ${loop} } })()`, {
    page, configure: async (_, { width }) => { if (width === 400) throw resize; },
    settle: async (_, action, viewport) => { if (viewport) throw paintFailure; },
    pointerMedia: () => TOUCH, runBoth, TOUCH, MOUSE, fail, theme: 'light', widths: [390, 400],
  }), { errors: [resize, paintFailure] });
});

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

test('every sweep reads the current view and measures again, waiting for any disclosure changes', async () => {
  const events = [], light = { labels: ['test'] };
  let font = '', dark = false, open = false, curve = false;
  const document = {
    body: { dataset: { screen: 'desk' } },
    documentElement: { dataset: {}, style: { getPropertyValue: key => key === '--font' && font } },
    getElementById: id => ({ hidden: id === 'resultsSummary' ? curve : !curve }),
  };
  const read = screen => runInNewContext(`(${readSweepLayout})(480, 'light', null, screen, light, disclose)`, {
    document, innerWidth: 390, light, screen,
    disclose(value) { assert.equal(value, true); events.push('disclose'); const changed = !open; open = true; return changed; },
    matchMedia: () => ({ matches: dark }),
    requestAnimationFrame(fn) { events.push('frame'); fn(); },
    setTimeout(fn, ms) { events.push(ms); fn(); },
    __audit: { sweep(compact, data) {
      assert.equal(compact, 480);
      assert.equal(data, light);
      events.push('audit');
      return events.length;
    } },
  });
  assert.equal(await read('desk'), 5);
  assert.equal(await read('desk'), 7);
  assert.deepEqual(events.splice(0), ['disclose', 'frame', 'frame', 0, 'audit', 'disclose', 'audit']);
  document.body.dataset.screen = 'results';
  await read('results');
  await assert.rejects(read('history'), /Unexpected sweep view/);
  curve = true;
  await read('history');
  await assert.rejects(read('results'), /Unexpected sweep view/);
  await assert.rejects(read('settings'), /Unexpected sweep view/);
  dark = true;
  await assert.rejects(read('history'), /Unexpected sweep view/);
  dark = false;
  font = 'wide';
  await assert.rejects(read('history'), /Unexpected sweep view/);
  assert.deepEqual(events, ['audit', 'audit']);
});

test('fixed P3 boards reload at pointer and theme boundaries and settle every live resize', async () => {
  const events = [];
  let pointer = MOUSE;
  const page = {
    async s(method, params) {
      if (method === 'Emulation.setDeviceMetricsOverride') events.push(params.width);
      if (method === 'Emulation.setTouchEmulationEnabled') pointer = params.enabled ? TOUCH : MOUSE;
      if (method === 'Emulation.setEmulatedMedia') events.push(params.features[0].value);
    },
    async evaluate(source) {
      if (source.includes('matchMedia')) { events.push(pointer); return pointer; }
      return runInNewContext(source, {
        document: { fonts: { get ready() { events.push('fonts'); return Promise.resolve(); } } },
        requestAnimationFrame(done) { events.push('frame'); done(); },
        setTimeout(done, delay) { events.push(delay); done(); },
      });
    },
  };
  functionalWaits(page);
  for (const theme of ['light', 'dark']) {
    const show = fixedBoardWidths(page, theme, () => events.push('load'));
    for (const width of [320, 480, 768, 1440, 390]) {
      assert.equal(await show({ width, height: 900, mobile: width <= 700 }), [480, 1440].includes(width));
    }
    assert.deepEqual(events.splice(0), [
      320, theme, TOUCH, 'load', 480, TOUCH, 'fonts', 'frame', 'frame', 0,
      768, theme, MOUSE, 'load', 1440, MOUSE, 'fonts', 'frame', 'frame', 0,
      390, theme, TOUCH, 'load',
    ]);
  }
});

test('a failed live resize cannot reuse an unconfirmed viewport on retry', async () => {
  const phone = width => ({ width, height: 844, mobile: true });
  let pointer = TOUCH, loads = 0, themes = 0;
  const page = {
    s(method) { if (method === 'Emulation.setEmulatedMedia') themes++; },
    evaluate: () => pointer,
  };
  const show = fixedBoardWidths(page, 'dark', () => { loads++; });
  assert.equal(await show(phone(390)), false);
  pointer = MOUSE;
  await assert.rejects(show(phone(400)), /pointer/);
  pointer = TOUCH;
  assert.equal(await show(phone(390)), false);
  assert.deepEqual([loads, themes], [2, 2]);
  await assert.rejects(show(phone(0)), /Invalid viewport/);
  assert.equal(await show(phone(400)), false);
  assert.deepEqual([loads, themes], [3, 3]);
});

test('Desk revisits restore the live board and reload at the phone boundary or after a failed handoff', async () => {
  const url = 'http://fixture/joe/', location = new URL(url + '#desk'), events = [];
  let frozen = false;
  const document = {
    body: { dataset: { screen: 'desk' } },
    getElementById: () => ({ hasAttribute: () => frozen }),
    fonts: { get ready() { events.push('fonts'); return Promise.resolve(); } },
    querySelectorAll(selector) {
      if (selector === '[data-go="desk"]') return [{ click() {
        events.push('desk'); location.hash = 'desk'; document.body.dataset.screen = 'desk';
      } }];
      assert.equal(selector, '[data-desk-disclosure]');
      return [{ getAttribute: () => 'false', click() { events.push('open'); } }];
    },
  };
  let pointer = MOUSE;
  const page = {
    s(method, params) {
      if (method === 'Emulation.setTouchEmulationEnabled') pointer = params.enabled ? TOUCH : MOUSE;
      if (method === 'Input.dispatchMouseEvent') events.push('mouse');
    },
    evaluate(source) {
      if (source.includes('matchMedia')) { events.push(pointer); return pointer; }
      return runInNewContext(source, {
        location, document, __audit: { visible: () => true },
        window: { scrollTo: () => events.push('top'), __joedesk: { refresh: kind => events.push(kind) } },
        requestAnimationFrame(fn) { events.push('frame'); fn(); },
        setTimeout(fn, delay) { events.push(delay); fn(); },
      });
    },
  };
  functionalWaits(page);
  const visit = deskVisits(page, url, (p, target, screen) => {
    assert.equal(p, page);
    assert.equal(target, url);
    events.push('load ' + screen);
    location.href = url + '#desk';
  });
  const desktop = { width: 1440, height: 900, mobile: false }, phone = { width: 390, height: 844, mobile: true };
  await visit(desktop, 'light');
  document.body.dataset.screen = 'results';
  location.hash = 'results';
  await visit({ ...desktop, width: 1024 }, 'dark');
  await visit(phone, 'light');
  await visit(phone, 'dark');
  const repaint = ['top', 'state', 'fonts', 'open', 'frame', 'frame', 0];
  assert.deepEqual(events.splice(0), [MOUSE, 'load desk', MOUSE, 'mouse', 'desk', ...repaint,
    TOUCH, 'load desk', TOUCH, 'mouse', ...repaint]);
  for (const reason of ['signed out', 'wrong board']) {
    frozen = reason === 'signed out';
    if (!frozen) location.href = 'http://other/joe/#desk';
    await assert.rejects(visit(phone, 'dark'), /Desk did not reopen|Unexpected board/);
    await visit(phone, 'dark');
    assert.deepEqual(events.splice(0), [TOUCH, 'mouse', TOUCH, 'load desk']);
  }
});

test('a P3 route never leaves the Fetch handler attached after setup or teardown fails', async () => {
  const source = readFileSync(new URL('../scripts/browser-p3.mjs', import.meta.url), 'utf8');
  const code = source.slice(source.indexOf('async function route('), source.indexOf('const STATE_BOXES'));
  const handlers = new Set();
  for (const failSetup of [true, false]) {
    const route = runInNewContext(code + 'route', {
      withCleanup,
      browser: { on: handler => handlers.add(handler), off: handler => handlers.delete(handler) },
      page: { setFetch(patterns) { if (Boolean(patterns) === failSetup) throw Error('fetch failed'); } },
    });
    const install = route([{ path: 'state.json' }]);
    if (failSetup) await assert.rejects(install, /fetch failed/);
    else {
      const release = await install;
      assert.equal(handlers.size, 1);
      await assert.rejects(release(), /fetch failed/);
    }
    assert.equal(handlers.size, 0);
  }
});

test('P3 rolls back a partially enabled route and shares one teardown across repeated callers', async () => {
  const source = readFileSync(new URL('../scripts/browser-p3.mjs', import.meta.url), 'utf8');
  const code = source.slice(source.indexOf('async function route('), source.indexOf('const STATE_BOXES'));
  const enable = Error('enable'), disable = Error('disable');
  for (const partial of [true, false]) {
    const events = [];
    const { route, activeRoutes } = runInNewContext(code + '({ route, activeRoutes })', {
      withCleanup, AggregateError,
      browser: { on() { events.push('on'); }, off() { events.push('off'); } },
      page: { async setFetch(patterns) {
        events.push(patterns ? 'enable' : 'disable');
        if (patterns && partial) throw enable;
        if (!patterns) throw disable;
      } },
    });
    const install = route([{ path: 'state.json' }]);
    if (partial) await assert.rejects(install, { errors: [enable, disable] });
    else {
      const release = await install;
      const first = release();
      assert.equal(first, release());
      await assert.rejects(first, error => error === disable);
    }
    assert.deepEqual(events, ['on', 'enable', 'disable', 'off']);
    assert.equal(activeRoutes.size, 0);
  }
});

test('a failed P3 fixture releases its active interception before closing the browser and stores', async () => {
  const source = readFileSync(new URL('../scripts/browser-p3.mjs', import.meta.url), 'utf8');
  const routes = source.slice(source.indexOf('async function route('), source.indexOf('const STATE_BOXES'));
  const teardown = source.slice(source.lastIndexOf("  timing.enter('cleanup');"), source.indexOf('\n}\nconst timePerGroup'));
  const failure = Error('check'), cleanup = Error('release'), events = [];
  const browser = { on() {}, off() { events.push('off'); }, close() { events.push('close'); } };
  await assert.rejects(runInNewContext(`(async () => {
    ${routes}
    await route([{path:'history.json'}]);
    ${teardown}
  })()`, {
    browser, withCleanup, page: { setFetch(patterns) { if (!patterns) throw cleanup; } },
    boards: [{ close() { events.push('board'); } }], workers: { join() { events.push('join'); } },
    timing: { enter() {} }, runErrors: [failure], closeBoardRun,
  }), { errors: [failure, cleanup] });
  assert.deepEqual(events, ['off', 'close', 'board', 'join']);
});

test('P3 probes all lines and restores both status labels, nested amounts and titles even on failure', () => {
  const labels = [{ textContent: 'full' }, { textContent: 'short' }];
  const why = { title: 'initial', querySelectorAll: () => labels };
  const button = { title: null, getAttribute() { return this.title; }, removeAttribute() { this.title = null; } };
  const amount = { textContent: '€5' };
  const say = {
    childNodes: [amount], closest: () => button,
    get textContent() { return this.childNodes[0].textContent; },
    set textContent(textContent) { this.childNodes = [{ textContent }]; },
    replaceChildren(...nodes) { this.childNodes = nodes; },
  };
  const context = {
    document: {
      getElementById: () => ({ getBoundingClientRect: () => ({ right: 100 }), children: [], clientWidth: 100, scrollWidth: 100 }),
      querySelector: selector => selector === '#hdrHealth b' ? why : say,
    },
    __audit: {
      rects: () => [why.title, ...labels.map(e => e.textContent), say.textContent, button.title],
      clamps: () => [{ ok: say.textContent !== 'middle' }],
    },
  };
  const probe = () => runInNewContext(`(${probeStateLines})([], ['one', 'two'], ['first', 'middle', 'last'])`, context);
  for (const hint of [null, 'original hint']) {
    button.title = hint;
    const initial = context.__audit.rects();
    const { base, out } = structuredClone(probe());
    assert.deepEqual(base, initial);
    assert.deepEqual(out.map(o => o.what), ['one', 'two', 'first', 'middle', 'last']);
    assert.deepEqual(out[0].rects, ['one', 'one', 'one', '€5', '€5']);
    assert.deepEqual(out.filter(o => !o.clamps[0].ok).map(o => o.what), ['middle']);
    assert.deepEqual(context.__audit.rects(), initial);
    assert.equal(say.childNodes[0], amount);
  }
  const initial = context.__audit.rects();
  context.__audit.clamps = () => { if (say.textContent === 'middle') throw Error('failed audit'); };
  assert.throws(probe, /failed audit/);
  assert.deepEqual(context.__audit.rects(), initial);
  assert.equal(say.childNodes[0], amount);
});

test('P3 scans the page edge once per width and measures the header for every label', () => {
  const window = {}, measured = [];
  let scans = 0;
  class Element {
    constructor(left, width = 40) { this.left = left; this.width = width; }
    isConnected = true;
    children = [];
    querySelectorAll() { return []; }
    querySelector() { return this; }
    closest() { return null; }
    get innerText() { return this.children[0].textContent; }
    getBoundingClientRect() {
      return { left: this.left, top: 0, right: this.left + this.width, bottom: 20, width: this.width, height: 20 };
    }
  }
  const row = new Element(0, 1024), health = new Element(100, 300), label = new Element(120, 280);
  label.title = 'initial';
  label.children = [{ textContent: 'initial' }];
  health.querySelector = selector => selector === ':scope > svg' ? new Element(100, 20) : label;
  const brand = new Element(0);
  brand.firstElementChild = new Element(0);
  const items = { '.brand': brand, '.brand .word': brand, '.nav': new Element(500),
    '#modeLabel': Object.assign(new Element(50), { textContent: 'PAPER' }),
    '#hdrHealth': health, '#settingsBtn': new Element(800), '#themeBtn': new Element(900) };
  row.querySelector = selector => items[selector];
  // The page always overflows. Only the middle label wraps onto a second line.
  const overhang = Object.assign(new Element(1000), { id: 'outside' });
  const document = {
    body: { clientWidth: 1024, dataset: { screen: 'desk' } }, documentElement: { scrollWidth: 1040, clientWidth: 1024 },
    getElementById: id => items['#' + id] ?? row,
    querySelector: () => row,
    querySelectorAll(selector) {
      if (selector !== 'body *') return [];
      scans++;
      return [overhang];
    },
    createTreeWalker: () => ({ nextNode: () => null }),
    createRange: () => ({
      selectNodeContents(node) { assert.equal(node, label); },
      getClientRects() {
        measured.push(label.innerText);
        const lines = [label.getBoundingClientRect()];
        if (label.innerText === 'long') lines.push({ top: 20, bottom: 40, width: 10 });
        return lines;
      },
    }),
  };
  runInNewContext(readFileSync(new URL('../scripts/browser/audit.js', import.meta.url), 'utf8'), {
    window, document, Element, NodeFilter: {}, innerWidth: 1024, getComputedStyle: () => ({
      paddingLeft: '0', paddingRight: '0', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', lineHeight: '20px',
    }),
  });
  const audit = window.__audit;
  audit.clamps = () => [{ text: label.innerText, ok: label.title === label.innerText }];
  const result = audit.sweep(480, { cards: [], labels: ['short', 'long', 'short'] });
  assert.equal(scans, 1);
  assert.equal(result.inner, 1024);
  assert.equal(result.scroll, 1040);
  assert.deepEqual([...result.past], ['outside 1040 > 1025']);
  assert.deepEqual([...result.header], []);
  assert.deepEqual(measured, ['initial', 'short', 'long', 'short']);
  assert.deepEqual(structuredClone(result.labels), [{ light: 'long', faults: ['status is not exactly one line box'] }]);
  assert.equal(label.innerText, 'initial');
  assert.equal(label.title, 'initial');
  assert.deepEqual([...audit.sweep(480, null).past], [...result.past], 'screens without label variants still check the edge');
  assert.equal(scans, 2);
  assert.equal(audit.headerLayout().horizontal.scroll, 1040, 'standalone callers still get the full page report');
  assert.equal(scans, 3);
});
