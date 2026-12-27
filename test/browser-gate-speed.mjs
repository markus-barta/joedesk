import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createGate, createLiveGateView, proportional, shifted, tabThroughGate } from '../scripts/browser/gate.mjs';
import { functionalWaits, MOUSE, THEMES, TOUCH, VIEWPORTS } from '../scripts/browser/shots.mjs';

function auditPage() {
  const events = [];
  let scroll = 0, calls = 0;
  const label = {
    textContent: 'PAPER', querySelector: () => ({}),
    getBoundingClientRect() { events.push(['label', scroll]); return { top: 0, bottom: 20, left: 0, right: 80 }; },
  };
  const context = {
    innerWidth: 1440, innerHeight: 1000,
    document: {
      documentElement: { scrollHeight: 2000 }, body: { append() {} },
      getElementById: id => id === 'modeLabel' ? label : { hasAttribute: () => false },
      createElement: () => ({ style: {}, remove() {} }),
      querySelector: () => ({ innerText: 'PAPER' }), querySelectorAll: () => [],
    },
    getComputedStyle: () => ({ color: 'white', backgroundColor: 'white' }),
    matchMedia: () => ({ matches: false }),
    window: { scrollTo(x, y) { scroll = y; events.push(['scroll', x, y]); } },
    requestAnimationFrame(fn) { events.push('frame'); fn(); },
    setTimeout(fn, ms) { events.push(ms); fn(); },
    __audit: {
      screenScan() { return this; },
      horizontal() { events.push(['measure', scroll]); return { scroll: 1440, inner: 1440 }; },
      visible: () => true, contrast: () => [], clipping: () => [], text: () => [], charts: () => [],
      gui27: () => ({ italics: [], borders: [], pills: [], uppercase: [], cards: [], boxes: [] }),
      clamps: () => [{ ok: true }, { ok: true }],
      terms: () => [{ style: 'dotted', thickness: '1px', offset: '3px', alpha: 0.4 }],
    },
  };
  return { context, events, get calls() { return calls; },
    evaluate(source) { calls++; return runInNewContext(source, context); } };
}

test('one screen audit call checks PAPER after the end scroll and returns to the top before measuring', async () => {
  const gate = createGate('unused'), page = auditPage(), { events } = page;
  await gate.auditScreen(page, VIEWPORTS[0], 'light', 'desk');
  assert.equal(page.calls, 1);
  assert.deepEqual(events, [
    ['label', 0], ['scroll', 0, 2000], 'frame', 0, ['label', 2000],
    ['scroll', 0, 0], 'frame', 0, ['measure', 0],
  ]);
  assert.equal(gate.results.length, 17);
  assert.deepEqual(gate.results.filter(r => !r.ok), []);
});

test('a failed screen audit releases its color probe and restores scroll after a failed end measurement', async () => {
  const gate = createGate('unused'), page = auditPage(), { context, events } = page;
  const audit = () => gate.auditScreen(page, VIEWPORTS[0], 'light', 'desk');
  const style = context.getComputedStyle;
  context.document.createElement = () => ({ style: {}, remove() { events.push('removed'); } });
  context.getComputedStyle = () => { throw Error('style failed'); };
  await assert.rejects(audit(), /style failed/);
  assert.deepEqual(events.splice(0), [['label', 0], 'removed']);
  context.getComputedStyle = style;
  const label = context.document.getElementById('modeLabel');
  const measure = label.getBoundingClientRect;
  label.getBoundingClientRect = () => {
    if (events.includes('frame')) throw Error('end measurement failed');
    return measure();
  };
  await assert.rejects(audit(), /end measurement failed/);
  assert.deepEqual(events, [['label', 0], 'removed', ['scroll', 0, 2000], 'frame', 0, ['scroll', 0, 0], 'frame', 0]);
  assert.deepEqual(gate.results, []);
});

test('phone controls share one settled measurement and a thrown target read cannot taint the next audit', async t => {
  t.mock.method(console, 'error', () => {});
  const gate = createGate('unused'), page = auditPage(), { context, events } = page;
  const audit = () => gate.auditScreen(page, VIEWPORTS[2], 'light', 'desk');
  let width = 24, opacity = 1, fail = true;
  const reads = [];
  class Element {
    isConnected = true;
    className = 'term';
    tagName = 'BUTTON';
    textContent = 'Rate';
    closest() { return null; }
    matches() { return true; }
    getAttribute() { return null; }
    getBoundingClientRect() { reads.push('box'); return { width, height: 44 }; }
  }
  const button = new Element();
  context.Element = Element;
  context.document.querySelectorAll = selector => {
    if (selector === 'body *') {
      assert.deepEqual(events.slice(-3), [['scroll', 0, 0], 'frame', 0]);
      reads.push('elements');
      return [button];
    }
    return selector.startsWith('button') || selector === '.term, .learn' ? [button] : [];
  };
  const style = context.getComputedStyle;
  context.getComputedStyle = (el, part) => {
    if (el !== button) return style(el);
    reads.push(part ?? 'style');
    if (part && fail) throw Error('target read failed');
    return { opacity, content: 'none' };
  };
  runInNewContext(readFileSync(new URL('../scripts/browser/audit.js', import.meta.url), 'utf8'), context);
  const { screenScan, targets } = context.window.__audit;
  Object.assign(context.__audit, { screenScan, targets, horizontal: () => ({ inner: 390, scroll: 390, gutter: 16 }) });
  await assert.rejects(audit(), /target read failed/);
  assert.deepEqual(gate.results, []);
  assert.deepEqual(reads.splice(0), ['elements', 'box', 'style', '::after']);
  fail = false;
  width = 44;
  await audit();
  assert.deepEqual(reads.splice(0), ['elements', 'box', 'style', '::after']);
  assert.deepEqual(gate.results.filter(r => !r.ok), []);
  width = 43;
  await audit();
  assert.deepEqual(reads.splice(0), ['elements', 'box', 'style', '::after']);
  assert.deepEqual(gate.results.splice(0).filter(r => !r.ok).map(r => r.ac), ['AC-30', 'AC-43']);
  opacity = 0;
  await audit();
  assert.deepEqual(reads, ['elements', 'box', 'style']);
  assert.deepEqual(gate.results.filter(r => !r.ok), []);
  assert.match(gate.results.find(r => r.ac === 'AC-43').name, /0 term and Learn/);
});

test('screen controls share visibility checks while retaining separate icon and action exemptions', async t => {
  t.mock.method(console, 'error', () => {});
  const gate = createGate('unused'), page = auditPage(), measured = [];
  const button = (textContent, aria, exempt = false) => ({
    textContent, outerHTML: '<button></button>', getAttribute: () => aria, closest: () => null,
    matches: selector => selector === 'button' || exempt,
  });
  const controls = [button('', null, true), button('Buy', null, true), button('', 'Sell'), button('Pause', null)];
  page.context.document.querySelectorAll = selector => selector.startsWith('button') ? controls : [];
  page.context.__audit.visible = el => { measured.push(el); return el !== controls[3]; };
  page.context.__audit.charts = () => [{ lo: NaN, hi: 1, base: null, zero: false }];
  await gate.auditScreen(page, VIEWPORTS[0], 'light', 'desk');
  assert.deepEqual(measured, controls);
  const failures = gate.results.filter(r => !r.ok);
  assert.deepEqual(failures.map(r => r.ac), ['AC-42', 'AC-33', 'AC-5']);
  assert.deepEqual([...failures[1].detail], ['<button></button>']);
  assert.deepEqual([...failures[2].detail], ['Sell']);
});

test('one phone audit retains target, clamp, text, chart and action failures in check order', async t => {
  t.mock.method(console, 'error', () => {});
  const gate = createGate('unused'), page = auditPage(), { context } = page;
  const button = { textContent: 'Buy', closest: () => null, matches: () => false, getAttribute: () => null };
  context.document.querySelectorAll = selector => selector === '.term, .learn' ? [{}, {}]
    : selector.startsWith('button') ? [button] : [];
  Object.assign(context.__audit, {
    horizontal: () => ({ inner: 390, scroll: 390, gutter: 16 }),
    targets: () => [{ el: 'a.term' }], clamps: () => [{ ok: true }, { ok: false }],
    text: () => [{ text: 'Gateway' }, { text: 'TODO' }], charts: () => [{ zero: true, lo: 1, hi: 2 }],
  });
  await gate.auditScreen(page, VIEWPORTS[2], 'dark', 'desk');
  assert.equal(page.calls, 1);
  assert.equal(gate.results.length, 19);
  assert.match(gate.results.find(r => r.ac === 'AC-43').name, /2 term and Learn/);
  assert.deepEqual(gate.results.filter(r => !r.ok).map(r => r.ac),
    ['AC-30', 'AC-43', 'clamp', 'AC-38', 'AC-32', 'AC-42', 'AC-5']);
});

test('screen text checks return only matches and preserve node boundaries and exemptions', async t => {
  t.mock.method(console, 'error', () => {});
  const gate = createGate('unused'), page = auditPage();
  const parts = Array(2000).fill({ text: 'Reference text', term: false, sourcePath: false });
  parts.push({ text: 'Gateway', term: true }, { text: '/build/JOED-123', sourcePath: true });
  page.context.__audit.text = () => parts;
  const evaluate = page.evaluate;
  page.evaluate = async source => {
    const report = await evaluate(source);
    assert.ok(JSON.stringify(report).length < 2000, 'no text array or joined copy crosses the pipe');
    return report;
  };
  const audit = async () => {
    await gate.auditScreen(page, VIEWPORTS[0], 'light', 'desk');
    return gate.results.splice(0).filter(r => !r.ok).map(r => [r.ac, r.detail]);
  };
  assert.deepEqual(await audit(), []);
  parts.push({ text: 'Wk' }, { text: '3' }, { text: '✓ →' }, { text: '12 ' }, { text: 'min.' },
    { text: 'heute', sourcePath: true });
  assert.deepEqual(await audit(), [['AC-38', 'Wk 3'], ['AC-40', '✓'], ['AC-47', '2 min'], ['AC-32', 'heute']]);
  parts.push({ text: 'TODO', term: true });
  assert.deepEqual((await audit()).at(-1), ['AC-32', 'TODO']);
});

test('proportional keeps the per-currency extrema, absolute amounts and strict 3% threshold', () => {
  const bars = [{ cur: 'EUR', w: 97, v: -1 }, { cur: 'USD', w: 90, v: 1 }, { cur: 'EUR', w: 100, v: 1 },
    { cur: 'USD', w: 100, v: 0 }];
  assert.equal(proportional(bars, 'worth'), null);
  bars.push({ cur: 'USD', w: 200, v: 2 }, { cur: 'EUR', w: 60, v: 1 });
  assert.deepEqual(proportional(bars, 'worth'), { label: 'worth', cur: 'EUR', spread: 0.4 });
});

test('invalid layout measurements cannot pass a scale or movement check through numeric coercion', () => {
  const row = { key: 'label', top: 0 };
  assert.deepEqual(shifted([row], [{ ...row, top: 0.5 }], ['top']), []);
  for (const invalid of [NaN, Infinity, undefined, null, '0']) {
    for (const bar of [{ w: invalid, v: 1 }, { w: 1, v: invalid }]) {
      assert.deepEqual(proportional([{ ...bar, cur: 'EUR' }], 'worth'), { label: 'worth', cur: 'EUR', ...bar });
    }
    const broken = { ...row, top: invalid };
    for (const [from, to] of [[row, broken], [broken, row]]) {
      assert.deepEqual(shifted([from], [to], ['top']), [{ key: row.key, k: 'top', from: from.top, to: to.top }]);
    }
  }
});

test('LIVE gate keeps wide shots and phone startup fresh and settles every reused view', async () => {
  const events = [];
  let pointer = MOUSE, mismatch = false, calls = 0, missing = false;
  const page = {
    async s(method, params) {
      if (method === 'Emulation.setDeviceMetricsOverride') events.push(params.width);
      if (method === 'Emulation.setEmulatedMedia') events.push(params.features[0].value);
      if (method === 'Emulation.setTouchEmulationEnabled') pointer = params.enabled ? TOUCH : MOUSE;
      if (method === 'Input.dispatchMouseEvent') events.push([params.type, params.x, params.y]);
    },
    async evaluate(source) {
      if (source.includes('matchMedia')) { events.push('pointer'); return mismatch ? TOUCH : pointer; }
      calls++;
      return runInNewContext(source, {
        document: {
          activeElement: { blur() { events.push('blur'); } },
          fonts: { get ready() { events.push('fonts'); return Promise.resolve(); } },
          querySelector: selector => { events.push(selector); return {}; },
          getElementById: id => { events.push(id); if (missing) { missing = false; return null; } return { dataset: { state: 'clean' } }; },
        },
        window: { scrollTo(x, y) { events.push(['scroll', x, y]); } },
        requestAnimationFrame(fn) { events.push('frame'); fn(); },
        setTimeout(fn, ms) { events.push(ms); fn(); },
      });
    },
  };
  functionalWaits(page);
  const fresh = (viewport, theme) => events.push(['load', viewport.width, theme]);
  const show = createLiveGateView(page, fresh);
  const views = [];
  for (const viewport of VIEWPORTS) for (const theme of THEMES) {
    await show(viewport, theme);
    views.push(events.splice(0));
  }
  const reuse = (width, theme) => [width, theme, 'pointer', ['mouseMoved', 0, 0], 'blur', ['scroll', 0, 0],
    'fonts', 'frame', 'frame', 0, '#grp-amy [data-row]', 'editNote'];
  assert.deepEqual(views, [
    [['load', 1440, 'light']], [['load', 1440, 'dark']],
    reuse(1024, 'light'), reuse(1024, 'dark'),
    [['load', 390, 'light']], reuse(390, 'dark'),
  ]);
  assert.equal(calls, 3, 'one paint and readiness call per reused view');
  await show(VIEWPORTS[1], 'light');
  assert.deepEqual(events.splice(0), [['load', 1024, 'light']]);
  missing = true;
  await show(VIEWPORTS[1], 'dark');
  assert.deepEqual(events.splice(0), [...reuse(1024, 'dark'), '#grp-amy [data-row]', 'editNote']);
  mismatch = true;
  await assert.rejects(show(VIEWPORTS[1], 'dark'), /pointer/);
});

test('LIVE gate checks focus after each real Tab even when focus returns on the next key', async () => {
  const events = [];
  let presses = 0;
  const page = {
    async s(method, params) {
      assert.equal(method, 'Input.dispatchKeyEvent');
      const { type, ...key } = params;
      assert.deepEqual(key, { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 0 });
      events.push(type);
      if (type === 'keyUp') presses++;
    },
    async evaluate(source) {
      return runInNewContext(source, { document: { activeElement: { closest(selector) {
        events.push(selector);
        return presses === 3 ? null : {};
      } } } });
    },
  };
  assert.deepEqual(await tabThroughGate(page), [true, true, false, true, true, true, true, true]);
  assert.deepEqual(events, Array(8).fill(['rawKeyDown', 'keyUp', '#gateDlg']).flat());
});
