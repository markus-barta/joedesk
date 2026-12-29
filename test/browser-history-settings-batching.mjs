import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { withPendingHistory } from '../scripts/browser/board-run.mjs';
import { historySummaryControls } from '../scripts/browser/history-controls.mjs';
import { openIsolatedPage, openSettingsCases, readSettingsCases, signOutSettings, waitForSettingsTick } from '../scripts/browser/settings-checks.mjs';

for (const [name, id] of [['history-daily-moves', 'histDailyMoves'], ['history-drawdown', 'histDrawdown']]) {
  test(`${name} reads clicks after the observer and slider keys after one frame in one call`, async () => {
    const events = [];
    class Event {
      constructor(type, options) { Object.assign(this, { type }, options); }
    }
    const page = { evaluate(script) {
      events.push('evaluate');
      return runInNewContext(script, {
        MouseEvent: Event, KeyboardEvent: Event,
        document: {
          querySelector: selector => ({ dispatchEvent(e) {
            events.push([selector, e.type, e.bubbles, e.shiftKey, e.key]);
            if (e.type === 'click') queueMicrotask(() => events.push('observer'));
          } }),
          getElementById(node) { events.push(node); return { innerText: ' new\n value ' }; },
        },
        requestAnimationFrame(fn) { events.push('frame'); fn(); },
      });
    } };
    const { click, key } = historySummaryControls(page, id);
    assert.equal(await click('[data-hdesk=joe]', true), 'new value');
    assert.equal(await key('#histWin', 'Home'), 'new value');
    assert.deepEqual(events, [
      'evaluate', ['[data-hdesk=joe]', 'click', true, true, undefined], 'observer', id,
      'evaluate', ['#histWin', 'keydown', true, undefined, 'Home'], 'frame', id,
    ]);
  });
}

function historyRoute(events, remove) {
  let rule;
  return {
    route([entry]) {
      assert.equal(entry.path, 'history.json');
      rule = entry;
      return () => { events.push('release'); return remove?.(); };
    },
    pause(id, next, url = '/joe/history.json') {
      if (!url.includes(rule.path)) return;
      events.push(`hold ${id}`);
      rule.hold(() => {
        events.push(`resume ${id}`);
        return next?.();
      });
    },
  };
}

test('slow History waits for both early matches and reports a failure in the second continuation', async () => {
  const events = [], second = Promise.withResolvers(), failure = Error('second request');
  const { route, pause } = historyRoute(events);
  const pending = withPendingHistory(route, () => {
    pause(1, undefined, '/joe/account-history.json');
    pause(2, () => second.promise);
  }, () => { events.push('observe'); return 'observed'; });
  await nextTurn();
  assert.deepEqual(events, ['hold 1', 'hold 2', 'observe', 'resume 1', 'resume 2']);
  second.reject(failure);
  await assert.rejects(pending, error => error === failure);
  assert.deepEqual(events, ['hold 1', 'hold 2', 'observe', 'resume 1', 'resume 2', 'release']);
});

test('slow History holds a late first read and a second read throughout observation', async () => {
  const events = [], observation = Promise.withResolvers(), sample = { ready: false };
  const { route, pause } = historyRoute(events);
  const pending = withPendingHistory(route, () => events.push('navigate'), async () => {
    events.push('observe');
    pause(2, undefined, '/joe/account-history.json');
    const result = await observation.promise;
    events.push('observed');
    return result;
  });
  await nextTurn();
  assert.deepEqual(events, ['navigate']);
  pause(1);
  await nextTurn();
  assert.deepEqual(events, ['navigate', 'hold 1', 'observe', 'hold 2']);
  observation.resolve(sample);
  assert.equal(await pending, sample);
  assert.deepEqual(events, ['navigate', 'hold 1', 'observe', 'hold 2', 'observed', 'resume 1', 'resume 2', 'release']);
});

test('slow History starts both continuations after failed navigation and waits for the slower one', async () => {
  const events = [], first = Promise.withResolvers(), navigation = Error('navigation');
  const { route, pause } = historyRoute(events);
  const pending = withPendingHistory(route, () => {
    pause(1, () => first.promise);
    pause(2, () => events.push('done 2'));
    throw navigation;
  }, () => events.push('observe'));
  const checked = assert.rejects(pending, error => error === navigation);
  await nextTurn();
  assert.deepEqual(events, ['hold 1', 'hold 2', 'resume 1', 'resume 2', 'done 2']);
  first.resolve();
  await checked;
  assert.deepEqual(events, ['hold 1', 'hold 2', 'resume 1', 'resume 2', 'done 2', 'release']);
});

test('slow History waits for a new read delivered as the first continuation finishes', async () => {
  const events = [], second = Promise.withResolvers();
  const { route, pause } = historyRoute(events);
  const pending = withPendingHistory(route, () => pause(1, async () => {
    await Promise.resolve();
    pause(2, async () => { await second.promise; events.push('done 2'); });
    events.push('done 1');
  }), () => events.push('observe'));
  await nextTurn();
  const started = ['hold 1', 'observe', 'resume 1', 'hold 2', 'done 1', 'resume 2'];
  assert.deepEqual(events, started);
  second.resolve();
  await pending;
  assert.deepEqual(events, [...started, 'done 2', 'release']);
});

test('slow History drains nested holds after an aborted observation and keeps failures in hold order', async () => {
  const events = [], observation = Promise.withResolvers(), first = Promise.withResolvers(), nested = Promise.withResolvers();
  const [probe, one, two, three, disable] = ['probe', 'first', 'second', 'nested', 'disable'].map(message => Error(message));
  const { route, pause } = historyRoute(events, () => { throw disable; });
  const pending = withPendingHistory(route, () => {
    pause(1, () => first.promise);
    pause(2, () => {
      pause(3, () => nested.promise);
      throw two;
    });
  }, () => { events.push('observe'); return observation.promise; });
  const checked = assert.rejects(pending, error => {
    assert.ok(error instanceof AggregateError);
    const [check, cleanup] = error.errors;
    assert.ok(check instanceof AggregateError);
    assert.deepEqual(check.errors, [probe, one, two, three]);
    assert.equal(cleanup, disable);
    return true;
  });
  await nextTurn();
  assert.deepEqual(events, ['hold 1', 'hold 2', 'observe']);
  observation.reject(probe);
  await nextTurn();
  const started = ['hold 1', 'hold 2', 'observe', 'resume 1', 'resume 2', 'hold 3', 'resume 3'];
  assert.deepEqual(events, started);
  first.reject(one);
  await nextTurn();
  assert.deepEqual(events, started);
  nested.reject(three);
  await checked;
  assert.deepEqual(events, [...started, 'release']);
});

test('slow History accounts for a late continuation even when asynchronous route removal fails', async () => {
  const events = [], removal = Promise.withResolvers(), late = Promise.withResolvers();
  const disable = Error('disable'), failure = Error('late continuation');
  const { route, pause } = historyRoute(events, () => removal.promise);
  const pending = withPendingHistory(route, () => pause(1), () => events.push('observe'))
    .finally(() => events.push('settled'));
  const checked = assert.rejects(pending, error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [failure, disable]);
    return true;
  });
  await nextTurn();
  assert.deepEqual(events, ['hold 1', 'observe', 'resume 1', 'release']);
  pause(2, () => late.promise);
  await nextTurn();
  const duringRemoval = ['hold 1', 'observe', 'resume 1', 'release', 'hold 2', 'resume 2'];
  assert.deepEqual(events, duringRemoval);
  removal.reject(disable);
  await nextTurn();
  assert.deepEqual(events, duringRemoval);
  late.reject(failure);
  await checked;
  assert.deepEqual(events, [...duringRemoval, 'settled']);
});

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
