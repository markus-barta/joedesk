import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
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
