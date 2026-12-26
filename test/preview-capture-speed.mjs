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
function mockBrowser(readHealth, { shots = [], waits = [], crops = [] } = {}) {
  let mobile = false, metrics;
  const leaf = { textContent: 'synthetic', getAttribute: () => null };
  const document = { querySelector: () => ({ ...leaf, querySelectorAll: () => [leaf] }) };
  // Keep the browser's two mock documents isolated. Reuse their realms
  // across evaluations, but reset the paint observations for every settle.
  const sections = createContext({ document });
  let frames, scrolled;
  const paint = createContext({
    scrollX: 2, scrollY: 400,
    document: { fonts: { ready: Promise.resolve() }, querySelectorAll: () => [], querySelector: selector => ({
      scrollIntoView({ block }) { scrolled = true; crops.push([selector, block, frames]); },
      getBoundingClientRect() {
        assert.ok(scrolled, 'scroll and measurement share one CDP call');
        crops.push('measure');
        return { left: 3, top: -390, width: 350, height: 300 };
      },
    }) },
    requestAnimationFrame(fn) { frames++; fn(); },
    setTimeout(fn, delay) {
      if (scrolled) crops.push(frames);
      waits.push([frames, delay]); fn();
    },
  });
  return {
    on() {}, off() {}, close() {},
    async send(method, params) {
      if (method === 'Emulation.setDeviceMetricsOverride') metrics = params;
      if (method === 'Emulation.setTouchEmulationEnabled') mobile = params.enabled;
      if (method === 'Page.captureScreenshot') {
        if (params.clip?.width === 350) crops.push('capture');
        if (params.clip?.width !== 1) shots.push(params); // Ignore the pointer reset.
        return { data: 'iVBORw0KGgo=' };
      }
      if (method !== 'Runtime.evaluate') return {};
      const source = params.expression;
      let value = true;
      if (source.includes('inspectSections(')) value = runInContext(source, sections);
      else if (source.includes('const response = await fetch')) value = readHealth();
      else if (source.includes('matchMedia')) value = mobile ? 'no hover, coarse' : 'hover, fine';
      else if (source.includes('scrollHeight')) value = 1400;
      else if (source.includes('requestAnimationFrame')) {
        frames = 0;
        scrolled = false;
        Object.assign(paint, { innerWidth: metrics.width, innerHeight: metrics.height, devicePixelRatio: metrics.deviceScaleFactor });
        value = await runInContext(source, paint);
      }
      return { result: { value } };
    },
  };
}

test('CI keeps both paint frames, every health read and all full-page and clipped PNGs', async t => {
  const previous = process.env.CI;
  const dirs = [];
  t.after(async () => {
    if (previous === undefined) delete process.env.CI; else process.env.CI = previous;
    await Promise.all(dirs.map(dir => discard(dir, 'preview speed test')));
  });
  const captures = [];
  for (const ci of ['false', 'true']) {
    process.env.CI = ci;
    const dir = scratch('joed-preview-speed-', undefined, { removeOnDiscard: true }); dirs.push(dir);
    const options = parseArgs(['--base-url', 'http://127.0.0.1:8080/joe/', '--out', dir]);
    const shots = [], waits = [], crops = [], errors = [];
    let reads = 0;
    const browser = mockBrowser(() => { reads++; return health; }, { shots, waits, crops });
    const status = await capture(options, { launchBrowser: async () => browser, log: line => {
      if (line.includes('exception=')) errors.push(line);
    } });
    assert.equal(status, 0, errors.join('\n'));
    assert.equal(reads, 16);
    assert.ok(waits.length >= 16);
    assert.ok(waits.every(([frames, delay]) => frames === 2 && delay === (ci === 'true' ? 0 : 30)));
    assert.equal(shots.length, 16);
    assert.deepEqual(shots.filter(s => s.clip).map(s => structuredClone(s.clip)),
      Array(4).fill({ x: 5, y: 10, width: 350, height: 300, scale: 1 }));
    assert.deepEqual(crops, Array(4).fill([['#positions', 'start', 0], 2, 'measure', 'capture']).flat());
    assert.ok(shots.every(s => s.format === 'png' && s.optimizeForSpeed === (ci === 'true' ? true : undefined)));
    const summary = JSON.parse(readFileSync(join(dir, 'summary.json')));
    assertValueFree(summary);
    assert.equal(summary.checks.length, 16);
    assert.equal(summary.checks.flatMap(c => c.sections).length, 112);
    const names = summary.checks.map(c => `${c.screen}-${c.width}-${c.theme}.png`);
    assert.deepEqual(readdirSync(dir).sort(), [...names, 'summary.json'].sort());
    captures.push({ summary, settles: waits.length, clips: structuredClone(shots.map(s => s.clip)) });
  }
  assert.deepEqual(captures[1], captures[0]);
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
