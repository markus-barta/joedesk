import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext, runInNewContext } from 'node:vm';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { createP6View, prepareP6Page, refreshP6Status, waitForTouchConfirmation } from '../scripts/browser/p6-viewports.mjs';
import { MOUSE, screenshot, screenshotBytes, TOUCH, VIEWPORTS } from '../scripts/browser/shots.mjs';
import './browser-preview-negatives.mjs';

test('P6 opens Details and measures the correct Results pane and layout after two frames in one call', async () => {
  const script = readFileSync(new URL('../scripts/browser-p6.mjs', import.meta.url), 'utf8');
  const source = script.slice(script.indexOf('      const expectedScreen ='), script.indexOf('      // Focus handlers'));
  const events = [];
  let expanded = false;
  const button = {
    focus() { events.push('focus'); },
    click() { events.push('click'); queueMicrotask(() => { expanded = true; }); },
    getAttribute(key) { assert.equal(key, 'aria-expanded'); return String(expanded); },
  };
  const page = { evaluate(expression, options) {
    assert.equal(options.retrySafe, false);
    events.push('evaluate');
    return runInNewContext(expression, {
      document: { body: { dataset: { screen: 'results' } }, getElementById(id) {
        if (id === 'hdrHealth') return button;
        if (id === 'healthPop') return { classList: { contains: name => name === 'on' && expanded } };
        assert.equal(id, 'resultsCurve');
        return { hidden: false };
      } },
      requestAnimationFrame(fn) { queueMicrotask(() => { events.push('frame'); fn(); }); },
      setTimeout(fn, delay) { events.push(delay); fn(); },
      measure() { events.push('layout'); return [1, 2]; },
    });
  } };
  await runInNewContext(`(async () => { ${source} })()`, { page, readAfterPaint, screen: 'history', tag: 'phone',
    before: [1, 2], rectangles: 'measure()', test(name, ok) { assert.equal(ok, true, name); events.push('checked'); } });
  assert.deepEqual(events, ['evaluate', 'focus', 'click', 'frame', 'frame', 0, 'layout', 'checked']);
});

test('direct P4 crops and P6 viewport shots refuse empty bytes before recording a file', async () => {
  for (const phase of ['p4', 'p6']) {
    const script = readFileSync(new URL(`../scripts/browser-${phase}.mjs`, import.meta.url), 'utf8');
    const source = phase === 'p4' ? script.slice(script.indexOf('const viewShot ='), script.indexOf('const key = async'))
      : script.slice(script.indexOf('  const capture ='), script.indexOf('  const test ='));
    const shots = [], files = [];
    let data = '';
    const page = { s(method, options) {
      assert.equal(method, 'Page.captureScreenshot');
      assert.equal(options.format, 'png');
      assert.equal(options.optimizeForSpeed, true);
      return { data };
    } };
    const capture = runInNewContext(`${source}\n${phase === 'p4' ? '() => viewShot(page, "test", "crop")' : '() => capture("test.png")'}`,
      { page, shots, screenshotBytes, QA_DIR: '.', output: '.', join: (_, name) => name, writeFileSync: (...args) => files.push(args) });
    await assert.rejects(capture(), /Empty screenshot/);
    assert.deepEqual([files, shots], [[], []]);
    data = 'AQID';
    await capture();
    assert.deepEqual(files, [['test.png', Buffer.from([1, 2, 3])]]);
    assert.equal(shots.length, 1);
  }
});

test('P6 resets the phone between themes and isolates desktop drafts and viewport changes', async () => {
  const [desktop, , phone] = VIEWPORTS;
  const url = 'http://fixture/joe/';
  const events = [];
  let mobile, width, height, copies, refreshes = 0, fail = false, missing = false;
  const page = {
    s(method, params) {
      if (method === 'Emulation.setDeviceMetricsOverride') {
        ({ mobile, width, height } = params);
        events.push(params.width);
      }
      if (method === 'Emulation.setEmulatedMedia') events.push(params.features[0].value);
      if (method === 'Input.dispatchMouseEvent') events.push([params.x, params.y]);
      if (method === 'Page.navigate') { events.push(params.url); copies = []; }
    },
    evaluate(source) {
      if (source.includes('(pointer:')) { events.push('pointer'); return mobile ? TOUCH : MOUSE; }
      if (source.includes('refresh(')) {
        refreshes++;
        let frames = 0;
        return runInNewContext(source, {
          innerWidth: width, innerHeight: height, devicePixelRatio: 1,
          window: { __copies: copies, scrollTo: (x, y) => events.push([x, y]), __joedesk: {
            async refresh(kind) {
              await Promise.resolve();
              if (fail) throw new Error('render failed');
              events.push(kind);
            },
          } },
          document: {
            fonts: { get ready() { events.push('fonts'); return Promise.resolve(); } },
            body: { dataset: { screen: 'settings' } },
            querySelector(selector) {
              assert.equal(selector, '#grp-amy [data-row]');
              events.push('settings');
              return !missing;
            },
          },
          requestAnimationFrame(fn) { frames++; fn(); },
          setTimeout(fn, delay) {
            assert.deepEqual([frames, delay], [2, 0]);
            events.push('settled'); fn();
          },
          matchMedia(query) { return { matches: query === '(prefers-color-scheme: dark)' }; },
        });
      }
      if (source.includes('document.fonts.ready')) events.push('fonts');
      if (source.includes('requestAnimationFrame')) events.push('settled');
      if (source.includes('#grp-amy [data-row]')) events.push('settings');
      return true;
    },
  };
  const show = createP6View(page, url);
  for (const viewport of [desktop, phone, desktop]) {
    for (const theme of ['light', 'dark']) {
      await show(viewport, theme);
      assert.deepEqual(events.splice(0), [viewport.width, theme, 'pointer', [0, 0],
        ...(viewport.mobile && theme === 'dark' ? [[0, 0], 'state'] : ['about:blank', url + '#settings']),
        'fonts', 'settled', 'settings']);
      assert.deepEqual(copies, []);
      copies.push('previous version');
    }
  }
  assert.equal(refreshes, 1);
  await show(phone, 'light');
  events.length = 0;
  missing = true;
  await show(phone, 'dark');
  assert.deepEqual(events.slice(-3), ['settled', 'settings', 'settings'], 'poll if the first painted read is early');
  fail = true;
  await assert.rejects(show(phone, 'dark'), /render failed/);
  events.length = 0;
  await show(phone, 'dark');
  assert.deepEqual(events.slice(4, 6), ['about:blank', url + '#settings'], 'failed refresh invalidates reuse');
  fail = missing = false;
  const resized = { ...phone };
  events.length = 0;
  await show(resized, 'dark');
  assert.ok(events.includes('state'), 'equal dimensions can reuse a fresh phone document');
  for (const field of ['width', 'height']) {
    events.length = 0;
    resized[field]++;
    await show(resized, 'dark');
    assert.deepEqual(events.slice(4, 6), ['about:blank', url + '#settings'], `a changed ${field} requires a new document`);
  }
});

test('P6 clock, halt and recovery wait for the state render before settling both frames', async () => {
  const events = [], render = Promise.withResolvers();
  const page = { evaluate: source => runInNewContext(source, {
    window: { __joedesk: { refresh(kind) { events.push(kind); return render.promise; } } },
    requestAnimationFrame(fn) { events.push('frame'); fn(); },
    setTimeout(fn) { fn(); },
  }) };
  const pending = refreshP6Status(page);
  assert.deepEqual(events, ['state']);
  render.resolve();
  await pending;
  assert.deepEqual(events, ['state', 'frame', 'frame']);
});

test('P6 keeps both paint frames and fast lossless capture on each fresh page', async () => {
  const events = [];
  const viewport = { width: 390, height: 844, mobile: true };
  const page = {
    s(method, params) {
      if (method === 'Page.addScriptToEvaluateOnNewDocument') return;
      if (method === 'Emulation.setDeviceMetricsOverride') return events.push(params.height);
      assert.equal(method, 'Page.captureScreenshot');
      events.push(params);
      return { data: 'AQID' };
    },
    evaluate: source => runInNewContext(source, {
      document: { documentElement: { scrollHeight: 1700 } },
      requestAnimationFrame(fn) { events.push('frame'); fn(); },
      setTimeout(fn, ms) { events.push(ms); fn(); },
    }),
  };
  await prepareP6Page(page);
  assert.deepEqual(await screenshot(page, viewport), Buffer.from([1, 2, 3]));
  assert.deepEqual(events, [
    1700, 'frame', 'frame', 0,
    { format: 'png', optimizeForSpeed: true, captureBeyondViewport: false },
    844, 'frame', 'frame', 0,
  ]);
});

// Simulate the remaining confirmation time after the revealed screenshot.
// Keep the browser's frame callbacks separate from the host's polling clock.
function confirmation(t, remaining) {
  let now = 0;
  const frames = [];
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { now += ms; fn(); });
  const context = createContext({
    document: { getElementById: id => id === 'appVersion' && {
      dataset: now < remaining ? { copyState: 'copied' } : {},
    } },
    requestAnimationFrame(fn) { frames.push(now); fn(); },
    setTimeout(fn) { fn(); },
  });
  const page = { s() {}, evaluate: source => runInContext(source, context) };
  return { page, frames, get elapsed() { return now; } };
}

test('keyboard reveal needs no confirmation delay before blur and hover', async t => {
  const clock = confirmation(t, Infinity);
  await prepareP6Page(clock.page);
  await waitForTouchConfirmation(clock.page, { mobile: false });
  assert.equal(clock.elapsed, 0);
  assert.deepEqual(clock.frames, []);
});

test('touch waits only for outstanding feedback and settles after it clears', async t => {
  const clock = confirmation(t, 350);
  await prepareP6Page(clock.page);
  await waitForTouchConfirmation(clock.page, { mobile: true });
  assert.ok(clock.elapsed >= 350 && clock.elapsed < 366);
  assert.deepEqual(clock.frames, [clock.elapsed, clock.elapsed]);
});

test('stuck touch confirmation still fails at the original deadline', async t => {
  const clock = confirmation(t, Infinity);
  await prepareP6Page(clock.page);
  await assert.rejects(waitForTouchConfirmation(clock.page, { mobile: true }), /timed out waiting/);
  assert.ok(clock.elapsed >= 2150 && clock.elapsed <= 2250);
  assert.deepEqual(clock.frames, []);
});

test('signed-out reloads reuse successful local assets while documents, auth and write guards stay live', async () => {
  const script = readFileSync(new URL('../scripts/browser/signed-out-pages.mjs', import.meta.url), 'utf8');
  const interceptor = script.slice(script.indexOf('  const assets ='), script.indexOf('  await page.setFetch('));
  const board = { url: 'http://fixture/joe/' }, wire = [], failures = [], visited = new Set();
  let handler, payload = { body: '/* € */', base64Encoded: false };
  const browser = {
    on(fn) { handler = fn; },
    send(method, params, session) {
      wire.push([method, structuredClone(params), session]);
      if (method === 'Fetch.getResponseBody') return payload;
    },
  };
  runInNewContext(interceptor, { URL, Buffer, assert, board, browser, page: { owns: () => true },
    failures, visited, endpoints: ['state.json'], nativeAuthPaths: { 401: 'status' },
    f: { data: { receivedAt: 'now' } }, expired: true, reason: null, only: null, fail503: false, nonAuthOnly: null, shape: '401' });
  const pause = async (path, response = {}, method = 'GET') => {
    await handler({ method: 'Fetch.requestPaused', sessionId: 'page', params: {
      requestId: 'id', request: { url: new URL(path, board.url).href, method }, ...response } });
    return wire.splice(0);
  };
  const miss = [['Fetch.continueRequest', { requestId: 'id', interceptResponse: true }, 'page']];
  const pass = [['Fetch.continueRequest', { requestId: 'id' }, 'page']];
  const headers = [{ name: 'Content-Type', value: 'text/javascript' }];
  assert.deepEqual(await pause('app.js'), miss);
  assert.deepEqual(await pause('app.js', { responseStatusCode: 404 }), pass);
  assert.deepEqual(await pause('app.js'), miss);
  assert.deepEqual(await pause('app.js', { responseStatusCode: 200, responseHeaders: headers }),
    [['Fetch.getResponseBody', { requestId: 'id' }, 'page'], ...pass]);
  assert.deepEqual(await pause('app.js'), [['Fetch.fulfillRequest', { requestId: 'id',
    responseCode: 200, responseHeaders: headers, body: Buffer.from('/* € */').toString('base64') }, 'page']]);
  assert.deepEqual(await pause('v/other/app.js'), miss);
  payload = { body: 'YWJj', base64Encoded: true };
  assert.deepEqual(await pause('app.css'), miss);
  assert.deepEqual(await pause('app.css', { responseErrorReason: 'Aborted' }), pass);
  assert.deepEqual(await pause('app.css'), miss);
  await pause('app.css', { responseStatusCode: 200, responseHeaders: [] });
  assert.equal((await pause('app.css'))[0][1].body, payload.body);
  assert.deepEqual(await pause(''), pass);
  assert.deepEqual(await pause(''), pass);
  assert.equal((await pause('state.json'))[0][1].responseCode, 401);
  assert.deepEqual([...visited], ['401/state.json']);
  assert.deepEqual(failures, []);
  assert.equal((await pause('app.js', {}, 'POST'))[0][0], 'Fetch.failRequest');
  assert.equal((await pause('https://outside.invalid/joe/app.js'))[0][0], 'Fetch.failRequest');
  assert.equal(failures.length, 2);
});
