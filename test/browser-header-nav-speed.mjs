import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { captureHeaderCrop } from '../scripts/browser/header-crop.mjs';
import { createHeaderView, probeHeaderFits, reloadHeaderRoute, walkHeaderScreens } from '../scripts/browser/header-nav.mjs';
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

  nav.click = () => { throw new Error('Desk click failed'); };
  await assert.rejects(show({ width: 360, height: 900, mobile: true }, 'dark'), /Desk click failed/);
  events.length = 0;
  await show({ width: 360, height: 900, mobile: true }, 'dark');
  assert.deepEqual(events, [360, 'dark', 'pointer', ...load], 'a failed walk cannot be reused');
});

test('one header walk reads every layout after its own click, frame and task and detects a missed Curve switch', async () => {
  const events = [];
  let screen = 'desk', curve = false;
  const context = {
    innerWidth: 390, location: { hash: '#results' },
    document: {
      querySelector: selector => ({ click() {
        events.push(selector);
        screen = selector === '#settingsBtn' ? 'settings' : 'results';
        curve = selector.includes('curve');
      } }),
      getElementById: id => ({ hidden: (id === 'resultsCurve') !== curve }),
    },
    measure() { events.push('measure'); return { screen }; },
    requestAnimationFrame(fn) { events.push('frame'); fn(); },
    setTimeout(fn, delay) { events.push(delay); fn(); },
  };
  const source = `(${walkHeaderScreens})(['desk', 'results', 'history', 'settings'], measure)`;
  const layouts = await runInNewContext(source, context);
  assert.deepEqual(Array.from(layouts, l => l.screen), ['desk', 'results', 'results', 'settings']);
  assert.deepEqual(events, ['measure', '.bottom-nav [data-go="results"]', 'frame', 0, 'measure',
    '#resultsViews [data-view="curve"]', 'frame', 0, 'measure', '#settingsBtn', 'frame', 0, 'measure']);
  screen = 'desk';
  context.document.getElementById = id => ({ hidden: id === 'resultsCurve' });
  await assert.rejects(runInNewContext(source, context), /expected history at 390px/);
  screen = 'desk';
  await assert.rejects(runInNewContext(`(${walkHeaderScreens})(['desk'], () => ({ screen: 'desk', inner: 390, innerHeight: 843 }), { width: 390, height: 844 })`, context),
    /expected 390×844 on desk, got 390×843/);
  context.document.querySelector = () => null;
  await assert.rejects(runInNewContext(source, context), /Missing header walk control: .bottom-nav/);
});

test('header crop cleanup preserves both failures and runs even when mounting fails', async () => {
  const capture = new Error('PNG failed'), cleanup = new Error('remove failed');
  for (const failedCapture of [false, true]) {
    const page = { evaluate(source) { if (source.includes('?.remove()')) throw cleanup; } };
    await assert.rejects(captureHeaderCrop(page, {}, () => {
      if (failedCapture) throw capture;
    }), error => {
      if (!failedCapture) return error === cleanup;
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(error.errors, [capture, cleanup]);
      return true;
    });
  }
  const selectors = [];
  const page = { evaluate: source => runInNewContext(source, {
    document: { querySelector(selector) { selectors.push(selector); return null; } },
  }) };
  await assert.rejects(captureHeaderCrop(page, {}, () => assert.fail('captured a missing header')), /missing header.top/);
  assert.deepEqual(selectors, ['header.top', '[data-joedesk-header-crop]']);
});

test('Results reload ignores a ready old document and waits for the new page to grow to the saved place', async t => {
  const delays = [];
  t.mock.method(globalThis, 'setTimeout', (fn, delay) => { delays.push(delay); setImmediate(fn); });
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
  assert.deepEqual(delays, [10, 16, 10]);
  assert.equal(reloading.query, 'old');
  assert.equal(reloaded.query, 'new');
  assert.equal(reloaded.scroll, 700);
});

test('Results reload cannot swallow a disconnected session during scroll restoration', async () => {
  const failure = Error('Browser disconnected');
  const page = {
    s() {},
    evaluate(source) {
      if (source.includes('Math.abs(scrollY')) throw failure;
      return source.startsWith('Boolean(') ? true : { scroll: 400, hash: '#results' };
    },
  };
  await assert.rejects(reloadHeaderRoute(page), error => error === failure);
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
