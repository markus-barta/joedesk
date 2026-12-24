import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createHeaderView, probeHeaderFits, reloadHeaderRoute } from '../scripts/browser/header-nav.mjs';
import { functionalWaits, MOUSE, TOUCH } from '../scripts/browser/shots.mjs';

test('header walks refresh Desk in place but isolate captures, pointer changes and new walks', async () => {
  const url = 'http://fixture/joe/', events = [], body = { dataset: {} };
  let mobile;
  const nav = {
    visible: true,
    click() { events.push('desk'); body.dataset.screen = 'desk'; },
  };
  const page = {
    async s(method, params) {
      if (method === 'Emulation.setDeviceMetricsOverride') {
        mobile = params.mobile;
        events.push(params.width);
      }
      if (method === 'Emulation.setEmulatedMedia') events.push(params.features[0].value);
      if (method === 'Page.navigate') events.push(params.url);
    },
    async evaluate(source) {
      if (source.includes('matchMedia')) { events.push('pointer'); return mobile ? TOUCH : MOUSE; }
      if (source.includes('--font')) assert.ok(source.includes('requestAnimationFrame'), 'reuse and paint in one call');
      if (source.startsWith('Boolean(')) return true;
      return runInNewContext(source, {
        document: {
          body, documentElement: { style: { removeProperty: key => events.push(key) } },
          querySelectorAll: () => [{ visible: false }, nav],
          fonts: { get ready() { events.push('fonts'); return Promise.resolve(); } },
        },
        __audit: { visible: button => button.visible },
        scrollTo: (x, y) => events.push([x, y]),
        window: { __joedesk: { refresh: kind => events.push(kind) } },
        requestAnimationFrame(fn) { events.push('frame'); fn(); },
        setTimeout(fn) { events.push('settled'); fn(); },
      });
    },
  };
  const show = createHeaderView(page, url);
  const load = ['about:blank', url + '#desk', 'fonts', 'frame', 'frame', 'settled'];
  const refresh = [[0, 0], 'state', 'fonts', 'frame', 'frame', 'settled'];
  const reuse = ['--font', 'desk', ...refresh];
  for (const [width, theme, capture, expected, screen = 'settings'] of [
    [320, 'light', true, load], [320, 'dark', false, reuse], [360, 'light', false, reuse],
    [390, 'dark', true, load], [390, 'light', false, reuse],
    [820, 'dark', false, load], [1024, 'light', false, reuse],
    [820, 'light', false, ['--font', ...refresh], 'desk'], [390, 'light', false, load],
  ]) {
    body.dataset.screen = screen;
    await show({ width, height: 900, mobile: width <= 700 }, theme, { capture });
    assert.deepEqual(events.splice(0), [width, theme, 'pointer', ...expected]);
  }
  // The tablet Settings edit must not leak into the following layout walk.
  await createHeaderView(page, url)({ width: 481, height: 900, mobile: true }, 'light');
  assert.deepEqual(events, [481, 'light', 'pointer', ...load]);
});

test('Results reload ignores a ready old document and waits for the new page to grow to the saved place', async () => {
  const view = query => ({ __joedesk: { route: () => ({ query }) } });
  const tab = {
    history: { state: { joeScrollY: 700 }, length: 2 }, scrollY: 700, location: { hash: '#results' },
    document: { documentElement: { dataset: { ready: '1' } }, readyState: 'complete',
      body: { dataset: { screen: 'results' } }, querySelectorAll: () => [] },
    window: view('old'),
  };
  let reload = false;
  const polls = [];
  const page = {
    s(method) { assert.equal(method, 'Page.reload'); reload = true; },
    evaluate(source) {
      const result = runInNewContext(source, tab);
      if (reload && source.startsWith('Boolean(')) {
        polls.push(result);
        if (polls.length === 1) {
          tab.window = view('new');
          tab.scrollY = 0;
          tab.document.readyState = 'loading';
        } else if (polls.length === 2) tab.document.readyState = 'complete';
        else if (polls.length === 4) tab.scrollY = 700;
      }
      return result;
    },
  };
  functionalWaits(page);
  const { reloading, reloaded } = await reloadHeaderRoute(page);
  assert.deepEqual(polls, [false, false, true, false, true]);
  assert.equal(reloading.query, 'old');
  assert.equal(reloaded.query, 'new');
  assert.equal(reloaded.scroll, 700);
});

test('PAPER grows in 8 px steps and audits each new fit after two frames', async () => {
  const widths = [], audits = [], header = { dataset: { fit: '' } };
  const fits = ['', '', 'word', 'word', 'word labels', 'word labels tight', 'word labels tight icons', 'word labels tight icons squeeze'];
  let frames = 0, pending, width;
  const style = {
    set textContent(css) {
      width = Number(/width: ([\d.]+)px/.exec(css)[1]);
      widths.push(width);
    },
    remove() { width = undefined; },
  };
  const context = {
    document: {
      createElement: () => style, head: { append() {} },
      getElementById: () => ({ getBoundingClientRect: () => ({ width: 80 }) }),
      querySelector: () => header, querySelectorAll: () => [],
    },
    requestAnimationFrame(done) {
      // Deliver the previous resize's fit, then queue this width for the next frame.
      frames++;
      if (pending !== undefined) header.dataset.fit = pending;
      pending = width === undefined ? '' : fits[(width - 80) / 8];
      done();
    },
    __audit: { visible: () => true, hits() { audits.push(width); return []; } },
  };
  const steps = structuredClone(await runInNewContext(`(${probeHeaderFits})()`, context));
  assert.deepEqual(widths, [80, 88, 96, 104, 112, 120, 128, 136]);
  assert.deepEqual(audits, [80, 96, 112, 120, 128, 136]);
  assert.deepEqual(steps.map(s => s.fit), [...new Set(fits)]);
  assert.equal(header.dataset.fit, '', 'cleanup waits for the original fit');
  assert.equal(frames, 1 + 2 * widths.length + 2, 'align once, then two frames per width and for cleanup');
});
