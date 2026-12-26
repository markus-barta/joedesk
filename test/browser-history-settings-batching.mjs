import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { openIsolatedPage, openSettingsCases, readSettingsCases, signOutSettings, waitForSettingsTick } from '../scripts/browser/settings-checks.mjs';

const suite = name => readFileSync(new URL(`./${name}-browser.mjs`, import.meta.url), 'utf8');

for (const [name, id] of [['history-daily-moves', 'histDailyMoves'], ['history-drawdown', 'histDrawdown']]) {
  test(`${name} waits for both frames and the task before reading each dispatched action in one call`, async () => {
    const source = suite(name), events = [];
    class Event {
      constructor(type, options) { Object.assign(this, { type }, options); }
    }
    const page = { evaluate(script) {
      events.push('evaluate');
      return runInNewContext(script, {
        MouseEvent: Event, KeyboardEvent: Event,
        document: {
          querySelector: selector => ({ dispatchEvent: e => events.push([selector, e.type, e.bubbles, e.shiftKey, e.key]) }),
          getElementById(node) { events.push(node); return { innerText: ' new\n value ' }; },
        },
        requestAnimationFrame(fn) { events.push('frame'); fn(); },
        setTimeout(fn, ms) { events.push(ms); fn(); },
      });
    } };
    const actions = source.slice(source.indexOf('  const clean ='), source.indexOf('  async function checkLayout'));
    const { click, key } = runInNewContext(actions + '({ click, key })', { page, readAfterPaint });
    assert.equal(await click('[data-hdesk=joe]', true), 'new value');
    assert.equal(await key('#histWin', 'Home'), 'new value');
    assert.deepEqual(events, [
      'evaluate', ['[data-hdesk=joe]', 'click', true, true, undefined], 'frame', 'frame', 0, id,
      'evaluate', ['#histWin', 'keydown', true, undefined, 'Home'], 'frame', 'frame', 0, id,
    ]);
  });
}

test('Settings awaits every reader before reporting failures in viewport order', async () => {
  const held = Promise.withResolvers(), cases = [{ name: 'phone' }, { name: 'desktop' }];
  const failures = [Error('navigation'), Error('paint')];
  const pending = readSettingsCases(cases, entry => {
    if (entry === cases[0]) return held.promise;
    throw failures[1];
  });
  const checked = assert.rejects(pending, error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors.map(e => e.cause), failures);
    assert.deepEqual(error.errors.map(e => e.message), ['phone: navigation', 'desktop: paint']);
    return true;
  });
  held.reject(failures[0]);
  await checked;
});

test('Settings rejects a missing context ID before a page can fall back to shared storage', async () => {
  const browser = { send(method) {
    assert.equal(method, 'Target.createBrowserContext');
    return {};
  } };
  await assert.rejects(openIsolatedPage(browser), /Missing browser context ID/);
});

test('Settings drains page setup before disposing the whole failed batch and reports cleanup errors', async () => {
  const held = Promise.withResolvers(), disposed = [], cleanup = Error('cannot dispose');
  let count = 0;
  const browser = { async send(method, params) {
    if (method === 'Target.createBrowserContext') return { browserContextId: String(++count) };
    const id = params.browserContextId;
    if (method === 'Target.createTarget') {
      if (id === '2') return held.promise;
      throw Error('failed first target');
    }
    assert.equal(method, 'Target.disposeBrowserContext');
    disposed.push(id);
    if (id === '1') throw cleanup;
  } };
  const pending = openSettingsCases(browser, 'http://fixture/', {}, [{ width: 390, height: 844, mobile: true }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(disposed, []);
  held.reject(Error('failed second target'));
  await assert.rejects(pending, error => {
    const [setup, failure] = error.errors;
    assert.deepEqual(setup.errors.map(e => e.message), ['390px light: failed first target', '390px dark: failed second target']);
    assert.equal(failure, cleanup);
    return true;
  });
  assert.deepEqual(disposed, ['1', '2']);
});

test('Settings observes the complete tick value and releases both timeout and observer on either outcome', async () => {
  for (const timeout of [false, true]) {
    const window = {}, events = [];
    let update, expire, textContent = '0 s ago';
    const page = { evaluate: source => runInNewContext(source, {
      window,
      document: { querySelector: () => ({ textContent }), getElementById: () => ({}) },
      MutationObserver: class {
        constructor(fn) { update = fn; }
        observe() { events.push('observe'); }
        disconnect() { events.push('disconnect'); }
      },
      setTimeout(fn, ms) { expire = fn; events.push(ms); return 7; },
      clearTimeout(id) { events.push(['clear', id]); },
    }) };
    const tick = waitForSettingsTick(page, 11000, '#card .age', '11 s ago');
    assert.equal(window.elapsedMs, 11000);
    textContent = '110 s ago';
    update();
    if (timeout) {
      expire();
      await assert.rejects(tick, /Timed out waiting for #card .age/);
    } else {
      textContent = '11\u00a0s ago';
      update();
      await tick;
    }
    assert.deepEqual(events, ['observe', 15000, 'disconnect', ['clear', 7]]);
  }
});

test('Settings sign-out restores the route and removes its listener even on a failed reply or refresh', async () => {
  for (const fault of ['setup', 'reply', 'refresh', 'disable', null]) {
    const events = [];
    let listener;
    const browser = {
      on(fn) { listener = fn; },
      off(fn) { assert.equal(fn, listener); events.push('off'); },
      async send(method, params, session) {
        events.push([method, params.requestId, session]);
        if (fault === 'reply') throw Error(fault);
      },
    };
    const page = {
      owns: session => session === 'page',
      async setFetch(patterns, { strict }) {
        assert.equal(strict, true);
        const step = patterns ? 'setup' : 'disable';
        events.push(step);
        if (fault === step) throw Error(fault);
      },
      async evaluate() {
        if (fault === 'refresh') throw Error(fault);
        for (const sessionId of ['other', 'page']) listener({ method: 'Fetch.requestPaused', sessionId, params: { requestId: 'state' } });
        if (fault === 'reply') await new Promise(() => {});
      },
    };
    if (fault) await assert.rejects(signOutSettings(browser, page), { message: fault });
    else await signOutSettings(browser, page);
    const replies = ['setup', 'refresh'].includes(fault) ? [] : [['Fetch.fulfillRequest', 'state', 'page']];
    assert.deepEqual(events, ['setup', ...replies, 'disable', 'off']);
  }
});

test('Settings sign-out preserves a late reply failure alongside a failed route reset', async () => {
  const reply = Promise.withResolvers(), reset = Error('reset'), late = Error('reply');
  const listeners = new Set();
  const browser = { on: fn => listeners.add(fn), off: fn => listeners.delete(fn), send: () => reply.promise };
  const page = {
    owns: () => true,
    async setFetch(patterns) { if (!patterns) throw reset; },
    async evaluate() {
      for (const listener of listeners) listener({ method: 'Fetch.requestPaused', params: { requestId: 'state' } });
    },
  };
  const checked = assert.rejects(signOutSettings(browser, page), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [reset, late]);
    return true;
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(listeners.size, 0);
  reply.reject(late);
  await checked;
});

test('a synchronous sign-out reply failure cannot escape the listener or hide teardown failures', async () => {
  const reply = Error('reply'), reset = Error('reset'), off = Error('off');
  let listener;
  const browser = { on(fn) { listener = fn; }, off() { throw off; }, send() { throw reply; } };
  const page = {
    owns: () => true,
    setFetch(patterns) { if (!patterns) throw reset; },
    evaluate() {
      assert.doesNotThrow(() => listener({ method: 'Fetch.requestPaused', params: { requestId: 'state' } }));
      return new Promise(() => {});
    },
  };
  await assert.rejects(signOutSettings(browser, page), error => {
    assert.deepEqual(error.errors, [reply, reset, off]);
    return true;
  });
});

test('browser contracts resolve for the UI transport and leave non-UI imports alone', async () => {
  // Transport also imports the read and schema validators. Use the same
  // browser URL mapping as the other UI tests for all three entry points.
  await import('./fixtures/preview-dom.mjs');
  const { classifyResponse, AUTHENTICATED, NO_EVIDENCE } = await import('../public/joe/transport.js');
  const classify = reason => classifyResponse('/joe/state.json', { status: 200, payload: { feeds: { data: { value: null, reason } } } });
  assert.equal(classify('feed_not_received'), AUTHENTICATED);
  assert.equal(classify('not-a-reason'), NO_EVIDENCE);
  await assert.rejects(import('../public/joe/contracts/index.mjs'), { code: 'ERR_MODULE_NOT_FOUND' });
});
