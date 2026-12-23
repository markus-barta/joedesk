import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createGate, createLiveGateView, tabThroughGate } from '../scripts/browser/gate.mjs';
import { functionalWaits, MOUSE, THEMES, TOUCH, VIEWPORTS } from '../scripts/browser/shots.mjs';

test('the screen audit checks PAPER after the end scroll and returns to the top before measuring', async () => {
  const events = [];
  let scroll = 0;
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
      horizontal() { events.push(['measure', scroll]); return { scroll: 1440, inner: 1440 }; },
      visible: () => true, contrast: () => [], clipping: () => [], text: () => [], charts: () => [],
      gui27: () => ({ italics: [], borders: [], pills: [], uppercase: [], cards: [], boxes: [] }),
      clamps: () => [{ ok: true }, { ok: true }],
      terms: () => [{ style: 'dotted', thickness: '1px', offset: '3px', alpha: 0.4 }],
    },
  };
  const gate = createGate('unused');
  await gate.auditScreen({ evaluate: source => runInNewContext(source, context) }, VIEWPORTS[0], 'light', 'desk');
  assert.deepEqual(events, [
    ['label', 0], ['scroll', 0, 2000], 'frame', 0, ['label', 2000],
    ['scroll', 0, 0], 'frame', 0, ['measure', 0],
  ]);
  assert.equal(gate.results.length, 17);
  assert.deepEqual(gate.results.filter(r => !r.ok), []);
});

test('LIVE gate keeps wide shots and phone startup fresh and settles every reused view', async () => {
  const events = [];
  let pointer = MOUSE, mismatch = false;
  const page = {
    async s(method, params) {
      if (method === 'Emulation.setDeviceMetricsOverride') events.push(params.width);
      if (method === 'Emulation.setEmulatedMedia') events.push(params.features[0].value);
      if (method === 'Emulation.setTouchEmulationEnabled') pointer = params.enabled ? TOUCH : MOUSE;
      if (method === 'Input.dispatchMouseEvent') events.push([params.type, params.x, params.y]);
    },
    async evaluate(source) {
      if (source.includes('matchMedia')) { events.push('pointer'); return mismatch ? TOUCH : pointer; }
      return runInNewContext(source, {
        document: {
          activeElement: { blur() { events.push('blur'); } },
          fonts: { get ready() { events.push('fonts'); return Promise.resolve(); } },
          querySelector: selector => { events.push(selector); return {}; },
          getElementById: id => { events.push(id); return { dataset: { state: 'clean' } }; },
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
  await show(VIEWPORTS[1], 'light');
  assert.deepEqual(events.splice(0), [['load', 1024, 'light']]);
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
