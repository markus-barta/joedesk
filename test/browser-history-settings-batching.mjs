import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { readAfterPaint } from '../scripts/browser/gate.mjs';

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

test('Settings sign-out restores the route and removes its listener even on a failed reply or refresh', async () => {
  const source = suite('settings-freshness');
  const signOut = runInNewContext(source.slice(source.indexOf('async function signOut('), source.indexOf("test('Settings")) + 'signOut', { Buffer });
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
    if (fault) await assert.rejects(signOut(browser, page), { message: fault });
    else await signOut(browser, page);
    const replies = ['setup', 'refresh'].includes(fault) ? [] : [['Fetch.fulfillRequest', 'state', 'page']];
    assert.deepEqual(events, ['setup', ...replies, 'disable', 'off']);
  }
});

test('browser contracts resolve for the UI transport and leave non-UI imports alone', async () => {
  await import('./register-browser-contracts.mjs');
  const { classifyResponse, AUTHENTICATED, NO_EVIDENCE } = await import('../public/joe/transport.js');
  const classify = reason => classifyResponse('/joe/state.json', { status: 200, payload: { feeds: { data: { value: null, reason } } } });
  assert.equal(classify('feed_not_received'), AUTHENTICATED);
  assert.equal(classify('not-a-reason'), NO_EVIDENCE);
  await assert.rejects(import('../public/joe/contracts/index.mjs'), { code: 'ERR_MODULE_NOT_FOUND' });
});
