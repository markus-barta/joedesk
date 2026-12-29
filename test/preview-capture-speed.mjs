import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { runPreviewCaptures } from '../scripts/browser/preview-pair.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { waitFor, waitForBoard } from '../scripts/browser/shots.mjs';
import { assertValueFree, capture, parseArgs } from '../scripts/preview-capture.mjs';

test('all nine injected captures run once, with two CPUs per browser and at most three browsers', async () => {
  for (const [cpus, limit] of [[1, 1], [3, 1], [4, 2], [5, 2], [6, 3], [64, 3]]) {
    let active = 0, peak = 0, output = '';
    const cases = Array.from({ length: 9 }, (_, i) => async write => {
      peak = Math.max(peak, ++active);
      write(`start ${i}\n`);
      await new Promise(resolve => setImmediate(resolve));
      write(`done ${i}\n`);
      active--;
    });
    await runPreviewCaptures(cases, { cpus, write: text => { output += text; } });
    assert.equal(peak, limit);
    assert.equal(active, 0);
    assert.equal(output, cases.map((_, i) => `start ${i}\ndone ${i}\n`).join(''));
  }
});

test('a failed batch joins every running browser, reports in case order and stops before the next batch', async () => {
  const events = [], first = new Error('first'), third = new Error('third');
  await assert.rejects(runPreviewCaptures([
    async write => {
      await new Promise(resolve => setImmediate(resolve));
      events.push('closed');
      write('one');
      throw first;
    },
    async write => { write('two'); },
    write => { write('three'); throw third; },
    () => events.push('unexpected fourth browser'),
  ], { cpus: 6, write: text => events.push(text) }), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [first, third]);
    return true;
  });
  assert.deepEqual(events, ['closed', 'one', 'two', 'three']);
});

const { version } = JSON.parse(readFileSync(new URL('../release.json', import.meta.url)));
const health = { version, schemaVersion: 'joedesk.contracts.v2' };
function mockBrowser(readHealth, {
  shots = [], waits = [], crops = [], sameOrigin, collapsed, lateMetrics, scrollHeight = 1400, fault,
} = {}) {
  const cases = [];
  let mobile = false, metrics, sizing, applyingMetrics = false;
  let current, route, refresh, pending, evaluations = 0;
  const painted = before => assert.equal(pending, undefined, `unpainted ${pending} before ${before}`);
  function beforeMeasurement(where) {
    painted(where);
    current.lastPaint = current.paints.at(-1);
  }
  const leaf = { textContent: 'synthetic', getAttribute: () => null };
  const document = { querySelector: () => ({ ...leaf, querySelectorAll: () => [leaf] }) };
  // Keep the browser's two mock documents isolated. Reuse their realms
  // across evaluations, but reset the paint observations for every settle.
  const sections = createContext({ document });
  let frames, scrolled, expanded;
  const disclosure = {
    getAttribute: () => String(expanded),
    click() { expanded = true; pending = 'disclosure'; },
  };
  const paint = createContext({
    scrollX: 2, scrollY: 400, URLSearchParams,
    window: { __joedesk: {
      route() {
        painted('route guard');
        current.guard = route;
        if (fault === 'guard' && route === 'desk') return { screen: 'settings' };
        return route === 'history' ? { screen: 'results', query: 'view=curve' } : { screen: route };
      },
    } },
    document: {
      fonts: { get ready() { current.setup.push('fonts'); return Promise.resolve(); } },
      querySelectorAll: () => [disclosure],
      querySelector: selector => ({
        scrollIntoView({ block }) {
          beforeMeasurement('scroll');
          pending = 'scroll';
          scrolled = true;
          crops.push([selector, block, frames]);
        },
        getBoundingClientRect() {
          painted('clip measurement');
          assert.ok(scrolled, 'scroll and measurement share one CDP call');
          crops.push('measure');
          return { left: 3, top: -390, width: 350, height: 300 };
        },
      }),
    },
    // Let an unawaited evaluation race ahead of the frames or the task.
    requestAnimationFrame(fn) {
      assert.ok(!applyingMetrics, 'frames must start on the requested layout');
      if (pending && pending === fault) {
        fault = undefined;
        pending = undefined;
        throw new Error('paint failed');
      }
      setImmediate(() => { frames++; fn(); });
    },
    setTimeout(fn, delay) {
      const completedFrames = frames;
      setImmediate(() => {
        if (scrolled) crops.push(frames);
        waits.push([completedFrames, delay]);
        current.paints.push(pending ?? 'idle');
        pending = undefined;
        fn();
      });
    },
  });
  return {
    cases, get evaluations() { return evaluations; },
    on() {}, off() {}, close() { painted('close'); assert.equal(refresh, undefined); },
    async send(method, params) {
      if (method === 'Emulation.setDeviceMetricsOverride') {
        painted('metrics change');
        if (sizing) {
          if (sizing === 'restore') assert.deepEqual(params, current.viewport);
          pending = sizing;
          sizing = params.height > metrics.height ? 'restore' : undefined;
          if (lateMetrics) {
            applyingMetrics = true;
            await new Promise(resolve => setImmediate(resolve));
            applyingMetrics = false;
          }
        } else {
          current = { viewport: params, setup: [], clicks: [], inspections: [], paints: [], stale: 0 };
          cases.push(current);
        }
        metrics = params;
      }
      if (method === 'Emulation.setEmulatedMedia') current.theme = params.features.find(f => f.name === 'prefers-color-scheme').value;
      if (method === 'Emulation.setTouchEmulationEnabled') mobile = params.enabled;
      if (method === 'Page.navigate' && params.url === 'about:blank') current.blank = true;
      else if (method === 'Page.navigate') {
        route = new URL(params.url).hash.slice(1);
        current.setup.push(`load ${route}`);
        expanded = !collapsed;
        pending = 'load';
      }
      if (method === 'Runtime.awaitPromise') {
        assert.equal(params.promiseObjectId, refresh.objectId);
        assert.equal(params.returnByValue, true);
        current.setup.push('await');
        if (fault === 'refresh') return { exceptionDetails: { text: 'refresh failed' } };
        return { result: { type: 'boolean', value: true } };
      }
      if (method === 'Runtime.releaseObjectGroup') {
        assert.equal(params.objectGroup, refresh.objectGroup);
        current.setup.push('release');
        refresh = undefined;
      }
      if (method === 'Page.captureScreenshot') {
        painted('PNG');
        if (params.clip?.width === 350) crops.push('capture');
        if (params.clip?.width !== 1) { // Ignore the pointer reset.
          current.shot = params.clip ? 'positions' : route;
          shots.push(params);
        }
        return { data: 'iVBORw0KGgo=' };
      }
      if (method !== 'Runtime.evaluate') return {};
      evaluations++;
      const source = params.expression;
      let value = true;
      if (source === "window.__joedesk.refresh('state')") {
        assert.equal(refresh, undefined);
        assert.ok(params.objectGroup);
        assert.equal(params.awaitPromise, false);
        assert.equal(params.returnByValue, false);
        current.setup.push('refresh');
        refresh = { objectGroup: params.objectGroup, objectId: `promise-${cases.length}` };
        return { result: { type: 'object', subtype: 'promise', objectId: refresh.objectId } };
      }
      if (source.startsWith('location.origin ===')) value = sameOrigin || Boolean(route);
      else if (source.includes('inspectSections(')) {
        painted('section inspection');
        current.inspections.push(route);
        value = runInContext(source, sections);
      } else if (source.includes('const response = await fetch')) {
        painted('health');
        current.setup.push('health');
        value = readHealth();
      } else if (source.includes('matchMedia')) {
        current.setup.push('pointer');
        value = mobile ? 'no hover, coarse' : 'hover, fine';
      } else if (source.includes('document.documentElement.dataset.ready')) current.setup.push('ready');
      else if (source.includes('window.__joedesk.route()')) value = runInContext(source, paint);
      else if (source.includes('scrollHeight')) {
        beforeMeasurement('document height');
        sizing = 'resize';
        value = scrollHeight;
      } else if (source.includes('.click()') && !source.includes('clickDeskDisclosures')) {
        assert.doesNotMatch(source, /requestAnimationFrame/, 'navigation clicks stay separate from paint');
        const [, click] = source.match(/(?:data-go|data-view|href)="#?(\w+)"/);
        current.clicks.push(click);
        if (click !== 'results') { // Results navigation finishes with the pane click.
          const next = click === 'curve' ? 'history' : click === 'summary' ? 'results' : click;
          pending = `${route}->${next}`;
          route = next;
        }
      } else if (source.includes('requestAnimationFrame') || source.includes('document.fonts.ready')) {
        frames = 0;
        scrolled = false;
        Object.assign(paint, { innerWidth: metrics.width, innerHeight: metrics.height, devicePixelRatio: metrics.deviceScaleFactor });
        value = await runInContext(source, paint);
        if (value === false) current.stale++;
      }
      return { result: { value } };
    },
  };
}

async function runMock(t, { ci = 'true', flag, screens, ...simulation }) {
  const dir = scratch('joed-preview-speed-', undefined, { removeOnDiscard: true });
  t.after(() => discard(dir, 'preview speed test'));
  const args = screens ? ['--screens', screens, '--widths', '390', '--themes', 'light'] : [];
  const options = parseArgs(['--base-url', 'http://127.0.0.1:8080/joe/', '--out', dir, ...args]);
  const shots = [], waits = [], crops = [], errors = [];
  let reads = 0, status;
  const browser = mockBrowser(() => { reads++; return health; }, { shots, waits, crops, ...simulation });
  const previous = { CI: process.env.CI, JOED_PREVIEW_FROZEN_BOARD: process.env.JOED_PREVIEW_FROZEN_BOARD };
  const setEnv = env => {
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  };
  try {
    setEnv({ CI: ci, JOED_PREVIEW_FROZEN_BOARD: flag });
    status = await capture(options, { launchBrowser: async () => browser, log: line => {
      if (line.includes('exception=')) errors.push(line);
    } });
  } finally { setEnv(previous); }
  assert.ok(waits.every(([frames, delay]) => frames === 2 && delay === (ci === 'true' ? 0 : 30)));
  const summary = JSON.parse(readFileSync(join(dir, 'summary.json')));
  assertValueFree(summary);
  return { dir, status, errors, reads, shots, waits, crops, summary, cases: browser.cases, evaluations: browser.evaluations };
}

function checkVisit(visit, screen, { frozen = true, refresh = false } = {}) {
  const target = screen === 'positions' ? 'desk' : screen;
  const inspections = screen === 'desk' ? ['desk', 'history'] : screen === 'settings' ? ['settings', 'system'] : [target];
  const guard = frozen && inspections.at(-1) === target;
  const routes = guard ? inspections : [...inspections, target];
  const start = refresh ? ['refresh', 'await', 'release'] : [`load ${target}`];
  assert.deepEqual(visit.setup, ['pointer', ...start, 'ready', 'fonts', 'health']);
  assert.deepEqual(visit.inspections, inspections);
  assert.equal(visit.guard, guard ? target : undefined);
  assert.deepEqual(visit.clicks, routes.flatMap(route =>
    route === 'history' ? ['results', 'curve'] : route === 'results' ? ['results', 'summary'] : [route]));
  assert.equal(visit.shot, screen);
}

async function checkMatrix(t, { ci, flag, frozen = false }) {
  // Keep the original double's same-origin blank hop for comparable evaluation counts.
  const run = await runMock(t, { ci, flag, sameOrigin: true });
  const { dir, status, errors, reads, shots, waits, crops, summary, cases, evaluations } = run;
  assert.equal(status, 0, errors.join('\n'));
  assert.equal(reads, 16);
  assert.ok(waits.length >= 16);
  assert.equal(shots.length, 16);
  assert.equal(shots.filter(s => !s.clip).length, 12);
  assert.deepEqual(shots.filter(s => s.clip).map(s => structuredClone(s.clip)),
    Array(4).fill({ x: 5, y: 10, width: 350, height: 300, scale: 1 }));
  assert.deepEqual(crops, Array(4).fill([['#positions', 'start', 0], 2, 'measure', 'capture']).flat());
  assert.ok(shots.every(s => s.format === 'png' && s.optimizeForSpeed === (ci === 'true' ? true : undefined)));

  const views = [[1440, 'light'], [1440, 'dark'], [390, 'light'], [390, 'dark']];
  const requested = ['desk', 'positions', 'settings', 'results'].flatMap(s => views.map(view => [s, ...view]));
  const order = frozen ? views.flatMap(view => ['desk', 'positions', 'results', 'settings'].map(s => [s, ...view])) : requested;
  assert.deepEqual(cases.map(c => [c.shot, c.viewport.width, c.theme]), order);
  for (const visit of cases) {
    const refresh = frozen && ['positions', 'results'].includes(visit.shot);
    checkVisit(visit, visit.shot, { frozen, refresh });
    if (frozen) assert.ok(visit.lastPaint.endsWith(`->${visit.shot === 'positions' ? 'desk' : visit.shot}`));
    else assert.equal(visit.lastPaint, 'idle');
  }
  assert.equal(cases.flatMap(c => c.inspections).length, 24);
  // The old frozen matrix completed 84 waits in 256 evaluations.
  assert.deepEqual([waits.length, evaluations], frozen ? [84 - shots.length, 256 - shots.length] : [100, 260]);
  assert.equal(summary.checks.length, 16);
  assert.equal(summary.checks.flatMap(c => c.sections).length, 112);
  assert.deepEqual(summary.checks.map(c => [c.screen, c.width, c.theme]), requested);
  const names = summary.checks.map(c => `${c.screen}-${c.width}-${c.theme}.png`);
  assert.deepEqual(readdirSync(dir).sort(), [...names, 'summary.json'].sort());
  return { summary, settles: waits.length, clips: structuredClone(shots.map(s => s.clip)) };
}

test('CI keeps both paint frames, every health read and all full-page and clipped PNGs', async t => {
  const captures = [];
  for (const ci of ['false', 'true']) captures.push(await checkMatrix(t, { ci }));
  assert.deepEqual(captures[1], captures[0]);
});

test('only frozen CI drops one idle wait per image and keeps the same projected summary', async t => {
  const ordinary = await checkMatrix(t, { ci: 'false', flag: '1' });
  assert.deepEqual(await checkMatrix(t, { ci: 'true', flag: '0' }), ordinary);
  const frozen = await checkMatrix(t, { ci: 'true', flag: '1', frozen: true });
  assert.deepEqual(frozen.summary, ordinary.summary);
});

test('frozen History and Positions wait for late resizes, disclosure changes and scrolling before measurement', async t => {
  const { status, errors, cases, crops, summary } = await runMock(t, {
    flag: '1', screens: 'history,positions', lateMetrics: true, collapsed: true,
  });
  assert.equal(status, 0, errors.join('\n'));
  const [history, positions] = cases;
  checkVisit(history, 'history');
  assert.equal(history.blank, undefined);
  assert.equal(history.stale, 2, 'both speculative metric checks saw the previous layout');
  assert.deepEqual(history.paints, ['load', 'history->history', 'resize', 'restore']);
  checkVisit(positions, 'positions', { refresh: true });
  assert.equal(positions.lastPaint, 'disclosure');
  assert.deepEqual(positions.paints, ['history->desk', 'disclosure', 'scroll']);
  assert.deepEqual(crops, [['#positions', 'start', 0], 2, 'measure', 'capture']);
  assert.deepEqual(summary.checks.map(c => c.sections.length), [3, 2]);
});

test('a short frozen Results page still paints at the original height before its PNG', async t => {
  const { status, errors, cases } = await runMock(t, { flag: '1', screens: 'results', scrollHeight: 600 });
  assert.equal(status, 0, errors.join('\n'));
  checkVisit(cases[0], 'results');
  assert.deepEqual(cases[0].paints, ['load', 'results->results', 'resize']);
});

test('a failed frozen refresh, guard or paint skips that PNG and forces a fresh document for the next shot', async t => {
  for (const [fault, step, failed] of [
    ['refresh', 'refresh', 'positions'],
    ['guard', 'capture-navigate', 'positions'],
    ['disclosure', 'capture-navigate', 'positions'],
    ['scroll', 'screenshot', 'positions'],
    ['history->desk', 'capture-navigate', 'desk'],
    ['resize', 'screenshot', 'desk'],
  ]) {
    const first = failed === 'desk' ? 'positions' : 'desk';
    const { status, errors, dir, cases, summary } = await runMock(t, {
      flag: '1', screens: `${first},${failed},history`, collapsed: true, fault,
    });
    assert.equal(status, 1, fault);
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.ok(errors[0].includes(`step=${step} `), errors[0]);
    const reason = fault === 'refresh' ? 'refresh failed' : fault === 'guard' ? 'unexpected capture route' : 'paint failed';
    assert.ok(errors[0].includes(reason), errors[0]);
    assert.equal(summary.counts.checkErrors, 1);
    assert.deepEqual(summary.checks.map(c => c.checkErrors), [0, 1, 0]);
    checkVisit(cases[0], first);
    assert.deepEqual(cases[1].setup.slice(0, 4), ['pointer', 'refresh', 'await', 'release']);
    assert.equal(cases[1].shot, undefined);
    if (fault === 'resize') assert.equal(cases[1].paints.at(-1), 'restore');
    checkVisit(cases[2], 'history');
    assert.deepEqual(readdirSync(dir).sort(), [`${first}-390-light.png`, 'history-390-light.png', 'summary.json'].sort());
  }
});

test('a later successful health read cannot hide bad metadata on an earlier screenshot', async t => {
  const dir = scratch('joed-preview-health-', undefined, { removeOnDiscard: true });
  t.after(() => discard(dir, 'preview health test'));
  const options = parseArgs(['--base-url', 'http://localhost/joe/', '--out', dir, '--screens', 'desk', '--widths', '1440']);
  const lines = [];
  let reads = 0;
  const browser = mockBrowser(() => reads++ ? health : { ...health, version: 'PRIVATE' });
  assert.equal(await capture(options, { launchBrowser: async () => browser, log: line => lines.push(line) }), 1);
  const text = readFileSync(join(dir, 'summary.json'), 'utf8'), summary = JSON.parse(text);
  assertValueFree(summary);
  assert.equal(reads, 2);
  assert.equal(summary.health.version, health.version);
  assert.equal(summary.counts.checkErrors, 1);
  assert.deepEqual(summary.checks.map(check => check.checkErrors), [1, 0]);
  assert.ok(lines.some(line => line.includes('step=health')));
  assert.doesNotMatch(text + lines.join('\n'), /PRIVATE/);
});

test('invalid deadlines and failed browser commands cannot start another readiness poll or diagnostic', async () => {
  for (const timeout of [NaN, Infinity, -1, '100']) {
    await assert.rejects(waitFor({ evaluate: assert.fail }, 'ready', timeout), /wait timeout/);
  }
  for (const message of ['Browser event handler failed', 'Browser command timed out', 'Runtime.evaluate: browser session detached']) {
    const failure = Error(message);
    let calls = 0;
    const page = { evaluate() { if (++calls === 1) throw failure; return true; } };
    await assert.rejects(waitForBoard(page, 'http://fixture/joe/', 'desk'), error => error === failure);
    assert.equal(calls, 1);
  }
});
