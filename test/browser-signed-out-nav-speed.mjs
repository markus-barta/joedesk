import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { accountState } from '../scripts/browser/account-hero.mjs';
import { focusTermTips } from '../scripts/browser/term-focus.mjs';
import { parseArgs, previewCases } from '../scripts/preview-capture.mjs';

test('only successful static imports get private browser caching across signed-out reloads', async () => {
  // Exercise the real routing callback without starting the executable.
  const source = readFileSync(new URL('../scripts/browser/signed-out-pages.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('  const assets ='), end = source.indexOf('  await page.setFetch(', start);
  assert.ok(start >= 0 && end > start, 'exercise the actual signed-out asset routing callback');
  const board = { url: 'http://fixture/joe/' }, failures = [], calls = [];
  let handler, bodyReads = 0, failRead = false;
  const browser = {
    on(fn) { handler = fn; },
    send(method, params) {
      calls.push({ method, ...structuredClone(params) });
      if (method === 'Fetch.getResponseBody') {
        bodyReads++;
        if (failRead) throw new Error('interrupted body');
        return { body: 'module', base64Encoded: false };
      }
    },
  };
  runInNewContext(source.slice(start, end), {
    board, browser, page: { owns: id => id === 'page' }, URL, Buffer, failures, endpoints: ['state.json'], nonAuthOnly: null, only: null,
    f: { data: { receivedAt: 'now' } }, reason: null, fail503: true,
  });
  assert.equal(typeof handler, 'function');
  await handler({ method: 'Fetch.requestPaused', sessionId: 'detached' });
  assert.deepEqual(calls, [], 'detached sessions cannot populate the cache');
  const request = async (path, response = {}, method = 'GET') => {
    await handler({ method: 'Fetch.requestPaused', sessionId: 'page', params: {
      requestId: 'request', request: { url: new URL(path, board.url).href, method }, ...response } });
    return calls.splice(0).at(-1);
  };
  const headers = [{ name: 'Cache-Control', value: 'no-store' }, { name: 'X-Content-Type-Options', value: 'nosniff' }];
  for (const path of ['app.js?v=1', 'app.css', 'v/1/time.mjs', 'v/1/market-calendar.json', 'contracts/data.schema.json', 'vendor/calver/display.json']) {
    const before = bodyReads;
    assert.equal((await request(path)).interceptResponse, true);
    await request(path, { responseStatusCode: 503, responseHeaders: headers });
    assert.equal((await request(path)).interceptResponse, true);
    await request(path, { responseStatusCode: 200, responseHeaders: headers, responseErrorReason: 'Aborted' });
    assert.equal((await request(path)).interceptResponse, true);
    assert.equal(bodyReads, before, 'failed and aborted responses have no cacheable body');
    await request(path, { responseStatusCode: 200, responseHeaders: headers });
    const cached = await request(path);
    assert.equal(bodyReads, before + 1);
    assert.equal(cached.method, 'Fetch.fulfillRequest');
    assert.equal(cached.body, Buffer.from('module').toString('base64'));
    assert.deepEqual(cached.responseHeaders, [{ name: 'Cache-Control', value: 'private, max-age=3600, immutable' }, headers[1]]);
  }
  assert.equal(headers[0].value, 'no-store');
  assert.equal((await request('app.js?v=2')).interceptResponse, true);
  for (const path of ['', 'healthz', 'unknown.json']) {
    assert.deepEqual(await request(path), { method: 'Fetch.continueRequest', requestId: 'request' });
  }
  assert.equal((await request('state.json')).responseCode, 503);
  assert.equal((await request('https://outside.invalid/joe/app.css')).method, 'Fetch.failRequest');
  assert.equal((await request('app.css', {}, 'POST')).method, 'Fetch.failRequest');
  assert.equal(failures.length, 2);
  failRead = true;
  assert.deepEqual(await request('new.js', { responseStatusCode: 200, responseHeaders: headers }),
    { method: 'Fetch.failRequest', requestId: 'request', errorReason: 'Failed' });
  assert.equal(failures.at(-1), 'interception: interrupted body');
  assert.equal((await request('new.js')).interceptResponse, true, 'failed reads release the request without caching it');
  await handler({ method: 'Fetch.requestPaused', sessionId: 'page', params: {
    requestId: 'bad', request: { url: 'invalid URL', method: 'GET' },
  } });
  assert.deepEqual(calls, [{ method: 'Fetch.failRequest', requestId: 'bad', errorReason: 'Failed' }]);
  assert.match(failures.at(-1), /interception: Invalid URL/);
});

test('term lookup measures only matching candidates up to the live visible ordinal', async () => {
  const reads = [], focus = [];
  const term = (id, name, visible = true) => ({
    id, dataset: { term: name }, isConnected: true, visible,
    getAttribute: key => key === 'aria-expanded' ? 'true' : 'hint tip',
    focus() { document.activeElement = this; focus.push(id); },
    blur() {
      document.activeElement = null;
      if (id === 'first') nodes[3] = term('replacement', 'a');
    },
  });
  const nodes = [term('hidden', 'a', false), term('first', 'a'), term('other', 'b'), term('second', 'a')];
  const heading = { get textContent() { return document.activeElement.dataset.term.toUpperCase(); } };
  const tip = { id: 'tip', classList: { contains: () => true }, querySelector: () => heading };
  const document = {
    hasFocus: () => true, querySelectorAll: selector => { assert.equal(selector, '#scope [data-term]'); return nodes; },
    getElementById: () => tip,
  };
  const seen = await runInNewContext(`(${focusTermTips})('#scope', {a:'A', b:'B'})`, {
    document, __audit: { visible(node) {
      if (node === tip || node === heading) return true;
      reads.push(node.id);
      return node.visible;
    } },
  });
  assert.deepEqual(focus, ['first', 'other', 'replacement']);
  assert.deepEqual(Array.from(seen, t => t.index), [0, 0, 1]);
  assert.ok(seen.every(t => !t.failed.length));
  assert.deepEqual(reads, ['hidden', 'first', 'other', 'second', 'other', 'hidden', 'first', 'replacement'],
    'reuse the initial visible term once, then recheck visibility through each live ordinal');
});

test('term focus cannot pass on two missing headings or lose its frame deadline when the board clock is frozen', async () => {
  const timeline = { currentTime: 0 };
  const node = {
    dataset: { term: 'unknown' }, isConnected: true,
    getAttribute: name => name === 'aria-expanded' ? 'true' : 'tip',
    focus() { document.activeElement = node; }, blur() { document.activeElement = null; },
  };
  const document = { timeline, hasFocus: () => true, querySelectorAll: () => [node],
    getElementById: () => ({ id: 'tip', classList: { contains: () => true }, querySelector: () => null }) };
  const seen = await runInNewContext(`(${focusTermTips})('', {})`, {
    document, __audit: { visible: () => true }, performance: { now: () => 0 }, Date: { now: () => 0 },
    requestAnimationFrame(fn) {
      timeline.currentTime += 500;
      assert.ok(timeline.currentTime <= 2000, 'unbounded wait');
      fn();
    },
  });
  assert.deepEqual(Array.from(seen[0].failed), ['ownHead']);
  assert.equal(timeline.currentTime, 2000);
  assert.equal(document.activeElement, null);
});

test('account initial read reports live details, pointer, storage and worker failures without repeating them for gestures', () => {
  const node = {
    dataset: {}, scrollIntoView() {}, getBoundingClientRect: () => ({}), getAttribute: () => 'false',
    hasAttribute: () => false, querySelector: () => null, querySelectorAll: () => [],
  };
  const document = { getElementById: () => node, querySelector: () => null, querySelectorAll: () => [] };
  let reads = 0;
  const context = {
    document, scrollY: 0, innerHeight: 844, getComputedStyle: () => ({ fontSize: '16px' }),
    __audit: { visible: Boolean }, localStorage: { getItem() { reads++; return '1'; } },
    matchMedia: () => ({ matches: true }), window: { __joedesk: { accountWorker: () => true, timings: [] } },
  };
  const inspect = runInNewContext(`(${accountState})`, context);
  const read = view => structuredClone(inspect(view));
  const initial = read('initial');
  assert.deepEqual(initial.pointer, { coarse: true, fine: false, touch: false });
  assert.equal(initial.hintStored, '1');
  assert.ok(initial.detailsClosed && initial.worker);
  for (const view of ['range', 'paged', 'chart']) assert.equal(read(view).hintStored, undefined);
  assert.equal(reads, 1);
  node.querySelector = selector => ['.acct-details', '.hint-touch'].includes(selector) ? node : null;
  context.window.__joedesk.timings.push({ reason: 'account-accept' });
  context.localStorage.getItem = () => { throw new Error('unavailable'); };
  const changed = read('initial');
  assert.equal(changed.hintStored, 'unavailable');
  assert.equal(changed.detailsClosed, false);
  assert.equal(changed.worker, false);
  assert.equal(changed.pointer.touch, true);
});

test('synthetic previews reuse only within a width and theme while private captures stay independent', () => {
  const options = parseArgs(['--base-url', 'http://localhost/joe/', '--out', '/private']);
  for (const [screens, loads] of [[options.screens, 8], [['settings', 'history'], 8], [['positions'], 4], [['settings'], 4]]) {
    const plan = { ...options, screens };
    const cold = [...previewCases(plan, false)], warm = [...previewCases(plan, true)];
    const key = row => [row.screen, row.width, row.theme].join('/');
    const expected = screens.flatMap(s => options.widths.flatMap(w => options.themes.map(t => [s, w, t].join('/'))));
    assert.deepEqual(cold.map(key), expected);
    assert.ok(cold.every(row => !row.reuse));
    assert.deepEqual(warm.map(key).sort(), expected.sort());
    if (screens === options.screens) assert.deepEqual(warm.slice(0, 4).map(row => row.screen), ['desk', 'positions', 'results', 'settings']);
    assert.equal(warm.filter(row => !row.reuse).length, loads);
    for (const [i, row] of warm.entries()) {
      assert.equal(row.reuse, row.screen !== 'settings' && row.width === warm[i - 1]?.width && row.theme === warm[i - 1]?.theme);
    }
  }
});
