import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { NOW, at } from '../scripts/browser/board.mjs';
import { createResultsView, openResultsBoard } from '../scripts/browser/results.mjs';
import { serveResults } from '../scripts/browser/results-budget.mjs';
import { controlCentre, createSettingsSweep } from '../scripts/browser/settings-run.mjs';
import { functionalWaits, MOUSE, VIEWPORTS } from '../scripts/browser/shots.mjs';

test('only same-board loads need a blank, and a ready previous board cannot satisfy the wait', async t => {
  const url = 'http://fixture/joe/', events = [];
  let now = 0;
  const polls = [];
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (fn, delay) => {
    assert.ok(polls.length < 3, 'no extra poll after the target is ready');
    polls.push(delay);
    now += delay;
    fn();
  });
  const context = {
    location: new URL('http://previous/joe/#results'),
    document: {
      readyState: 'complete', documentElement: { dataset: { ready: '1' } }, body: { dataset: { screen: 'results' } },
      fonts: { get ready() { events.push('fonts'); return Promise.resolve(); } },
    },
  };
  const page = {
    async s(method, params) {
      if (method === 'Input.dispatchMouseEvent') {
        assert.deepEqual(params, { type: 'mouseMoved', x: 0, y: 0 });
        events.push('mouse');
        return;
      }
      assert.equal(method, 'Page.navigate');
      events.push(params.url);
      if (params.url === 'about:blank') context.location = new URL(params.url);
    },
    async evaluate(source) {
      const result = await runInNewContext(source, context);
      if (source.includes('dataset.ready') && !result) {
        events.push('pending');
        if (context.location.origin !== new URL(url).origin) {
          context.location = new URL(url + '#results?period=week&desk=all');
        } else context.document.body.dataset.screen = 'desk';
      }
      return result;
    },
  };
  functionalWaits(page);
  await openResultsBoard(page, url, 'results');
  assert.deepEqual(events.splice(0), ['mouse', url + '#results', 'pending', 'fonts']);
  await openResultsBoard(page, url, 'desk');
  assert.deepEqual(events, ['mouse', 'about:blank', url + '#desk', 'pending', 'pending', 'fonts']);
  assert.equal(polls.length, 3);
  assert.ok(polls.every(delay => delay > 0 && delay <= 16), 'each pending document retries within one frame');
});

test('a reused Results view awaits the state render, fonts and header paint in one browser call', async () => {
  const events = [];
  let reuse = false;
  const page = {
    async s() {},
    async evaluate(source) {
      if (source.includes('matchMedia')) return MOUSE;
      if (!reuse) return true;
      events.push('evaluate');
      return runInNewContext(source, {
        window: {
          scrollTo: (x, y) => events.push([x, y]),
          __joedesk: { refresh(kind) {
            events.push(kind);
            return Promise.resolve().then(() => events.push('render'));
          } },
        },
        document: { fonts: { get ready() { return Promise.resolve().then(() => events.push('fonts')); } } },
        requestAnimationFrame(fn) { events.push('fit'); fn(); },
        setTimeout(fn, ms) { events.push(ms); fn(); },
      });
    },
  };
  const show = createResultsView(page, 'http://fixture/joe/');
  assert.equal(await show(VIEWPORTS[0], 'light'), true);
  reuse = true;
  assert.equal(await show(VIEWPORTS[1], 'dark'), false);
  assert.deepEqual(events, ['evaluate', [0, 0], 'state', 'render', 'fonts', 'fit', 0]);
});

test('the Results budget reuses encoded bytes only while the board clock stays fixed', async () => {
  let handler, now = NOW, encodes = 0;
  const responses = [], patterns = [];
  const browser = {
    on(fn) { handler = fn; },
    off(fn) { assert.equal(handler, fn); handler = null; },
    async send(method, params, session) { responses.push({ method, params, session }); },
  };
  const page = { owns: id => id !== 'other', setFetch: value => patterns.push(value) };
  const stop = await serveResults(browser, page, { clock: () => now }, {
    get trades() { encodes++; return [{ id: 'one' }]; },
  });
  const read = sessionId => handler({ method: 'Fetch.requestPaused', sessionId,
    params: { requestId: sessionId, request: { url: 'http://fixture/joe/results.json' } } });
  read('other');
  read('first');
  read('second');
  assert.equal(encodes, 1);
  now = at(now, 10);
  read('third');
  assert.equal(encodes, 2);
  assert.deepEqual(responses.map(r => r.session), ['first', 'second', 'third']);
  for (const { method, params, session } of responses) {
    const clock = session === 'third' ? now : NOW;
    assert.equal(method, 'Fetch.fulfillRequest');
    assert.equal(params.requestId, session);
    assert.equal(params.responseCode, 200);
    assert.equal(params.responseHeaders.find(h => h.name === 'X-Joe-Server-Now').value, clock);
    assert.deepEqual(JSON.parse(Buffer.from(params.body, 'base64')), { trades: [{ id: 'one' }], receivedAt: at(clock, -18) });
  }
  await stop();
  assert.deepEqual(patterns, [[{ urlPattern: '*results.json*' }], null]);
  assert.equal(handler, null);
});

test('Settings starts the resize wait while the second pointer reply is pending and awaits both', async () => {
  const events = [];
  const reply = Promise.withResolvers();
  let reads = 0;
  const page = {
    async s() {},
    async evaluate(source) {
      if (source.includes('matchMedia')) {
        events.push(++reads);
        return reads === 4 ? reply.promise : MOUSE;
      }
      if (source.includes('window.__settleSweep(820, 900)')) events.push('paint');
    },
  };
  const resize = await createSettingsSweep(page, 'light');
  await resize(810);
  const pending = resize(820).then(media => events.push(media));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, [1, 2, 3, 4, 'paint']);
  reply.resolve('changed');
  await pending;
  assert.equal(events.at(-1), 'changed');
});

test('Settings scrolls and re-queries the current control after two frames in one browser call', async () => {
  const events = [];
  let moved = false;
  const page = {
    evaluate(source) {
      events.push('evaluate');
      return runInNewContext(source, {
        innerHeight: 900,
        document: { querySelector(selector) {
          events.push(selector);
          const top = moved ? 430 : 1100;
          return {
            getBoundingClientRect: () => ({ top, bottom: top + 40, height: 40, left: 20, width: 60 }),
            scrollIntoView: ({ block }) => events.push(block),
          };
        } },
        requestAnimationFrame(fn) { events.push('frame'); fn(); },
        setTimeout(fn, ms) { events.push(ms); moved = true; fn(); },
      });
    },
  };
  assert.deepEqual({ ...await controlCentre(page, '#action') }, { x: 50, y: 450 });
  assert.deepEqual(events, ['evaluate', '#action', 'center', 'frame', 'frame', 0, '#action']);
});
