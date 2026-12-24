import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { openPage } from '../scripts/browser/cdp.mjs';
import { clickAndPaint, readAfterPaint } from '../scripts/browser/gate.mjs';
import { functionalWaits, settle } from '../scripts/browser/shots.mjs';

const collected = 'Runtime.evaluate: Promise was collected';
const value = data => ({ result: { value: data } });

async function fixture(handle) {
  const calls = [], listeners = new Set();
  const browser = {
    on: fn => listeners.add(fn), off: fn => listeners.delete(fn),
    async send(method, params, session) {
      if (method === 'Target.createTarget') return { targetId: 'target' };
      if (method === 'Target.attachToTarget') return { sessionId: 'page' };
      if (method !== 'Runtime.evaluate') return;
      assert.equal(session, 'page');
      calls.push(params);
      return handle(params, calls.length);
    },
  };
  const page = await openPage(browser);
  const detach = () => {
    for (const fn of listeners) fn({ method: 'Target.detachedFromTarget', params: { sessionId: 'page' } });
  };
  return { page, calls, detach };
}

test('a collected promise and a missing navigation context recover on the same session with bounded backoff', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { page, calls } = await fixture((params, attempt) => {
    if (attempt === 1) throw Error(collected);
    if (attempt === 2) throw Error('Runtime.evaluate: Cannot find context with specified id');
    return value(false);
  });
  const expression = 'document.readyState === "complete"';
  const reading = page.evaluate(expression);
  const turn = () => new Promise(resolve => setImmediate(resolve));
  await turn();
  const first = { expression, returnByValue: true, awaitPromise: true, userGesture: true };
  const retry = { ...first, throwOnSideEffect: true };
  assert.deepEqual(calls, [first]);
  t.mock.timers.tick(10);
  await turn();
  assert.deepEqual(calls, [first, retry]);
  t.mock.timers.tick(19);
  await turn();
  assert.equal(calls.length, 2);
  t.mock.timers.tick(1);
  assert.equal(await reading, false);
  assert.deepEqual(calls, [first, retry, retry]);
  assert.equal(await page.evaluate(expression), false);
  assert.deepEqual(calls[3], first, 'the next call starts normally');
});

test('font, frame, resize and post-paint reads can repeat the entire wait', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  const waits = [
    page => page.evaluate('document.fonts.ready.then(() => true)'),
    page => settle(page),
    page => settle(page, 'await document.fonts.ready'),
    page => settle(page, '', { width: 390, height: 844 }),
    page => readAfterPaint(page, '', 'document.title'),
  ];
  for (const fast of [true, false]) for (const wait of waits) {
    const { page, calls } = await fixture((params, attempt) => {
      if (attempt === 1) throw Error(collected);
      return value('painted');
    });
    functionalWaits(page, fast);
    assert.equal(await wait(page), 'painted');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].awaitPromise, true);
    assert.deepEqual(calls[1], calls[0]);
  }
});

test('signed-out freeze checks repeat only the empty paint and timer waits, never the reload trigger', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  const source = readFileSync(new URL('../scripts/browser/signed-out-pages.mjs', import.meta.url), 'utf8');
  const settleSource = source.slice(source.indexOf('  const settle ='), source.indexOf('  const reads ='));
  const { page, calls } = await fixture(({ throwOnSideEffect }, attempt) => {
    if (attempt % 2) throw Error(collected);
    if (throwOnSideEffect) return { exceptionDetails: { text: 'blocked replay' } };
    return value(true);
  });
  const paint = runInNewContext(`${settleSource} settle`, { page });
  assert.equal(await paint(), true);
  for (const ms of [450, 2100]) assert.equal(await page.evaluate(`new Promise(done => setTimeout(done, ${ms}))`), true);
  await assert.rejects(paint('window.__boardTime += 125000'), /blocked replay/);
  await assert.rejects(page.evaluate('setTimeout(() => location.reload(), 0)', { awaitPromise: false }), { message: collected });
  assert.equal(calls.length, 9);
});

test('actions that could already have run cannot repeat without the V8 side-effect check', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  const click = 'document.querySelector("button").click()';
  for (const perform of [page => clickAndPaint(page, 'button'), page => readAfterPaint(page, click, 'true'),
    page => settle(page, click), page => settle(page, click, { width: 390, height: 844 })]) {
    const { page, calls } = await fixture((params, attempt) => {
      if (attempt === 1) throw Error('Runtime.evaluate: Inspected target navigated or closed');
      assert.equal(params.throwOnSideEffect, true);
      return { exceptionDetails: { text: 'EvalError: Possible side-effect in debug-evaluate' } };
    });
    await assert.rejects(perform(page), error => {
      assert.match(error.message, /Possible side-effect/);
      assert.equal(error.cause.message, 'Runtime.evaluate: Inspected target navigated or closed');
      return true;
    });
    assert.equal(calls.length, 2);
  }
});

test('exhaustion identifies the last protocol failure and attempt count without leaking page source', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  const last = Error(collected);
  const { page, calls } = await fixture((params, attempt) => {
    if (attempt === 1) throw Error('Runtime.evaluate: Execution context was destroyed.');
    throw last;
  });
  await assert.rejects(page.evaluate('privateExpression'), error => {
    assert.equal(error.message, collected + ' after 3 attempts');
    assert.equal(error.cause, last);
    return true;
  });
  assert.equal(calls.length, 3);
});

test('non-awaited calls, unrelated protocol errors and page assertions are never retried', async () => {
  for (const message of [collected, 'Runtime.evaluate: Promise was collected by application code',
    'Runtime.evaluate: browser session detached', 'Browser disconnected', 'Browser command timed out',
    'Invalid browser pipe message', 'Browser event handler failed',
    'Runtime.evaluate: Target closed', 'Runtime.callFunctionOn: Promise was collected']) {
    const failure = Error(message);
    const { page, calls } = await fixture(() => { throw failure; });
    const awaitPromise = message !== collected;
    await assert.rejects(page.evaluate('action()', { awaitPromise }), error => error === failure);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].awaitPromise, awaitPromise);
  }
  for (const failure of [{ exception: { description: collected } }, { text: 'Assertion failed' }]) {
    const { page, calls } = await fixture(() => ({ exceptionDetails: failure }));
    await assert.rejects(page.evaluate('check()'), { message: 'evaluate: ' + (failure.exception?.description ?? failure.text) });
    assert.equal(calls.length, 1);
  }
});

test('a real failure on retry propagates immediately and a detach during backoff stops all sends', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { page, calls } = await fixture((params, attempt) => {
    if (attempt === 1) throw Error(collected);
    return { exceptionDetails: { text: 'Assertion failed' } };
  });
  const failed = assert.rejects(page.evaluate('check()'), /evaluate: Assertion failed/);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(10);
  await failed;
  assert.equal(calls.length, 2);
  const lost = await fixture(() => { throw Error(collected); });
  const reading = assert.rejects(lost.page.evaluate('document.title'), /Runtime.evaluate: browser session detached/);
  await new Promise(resolve => setImmediate(resolve));
  lost.detach();
  t.mock.timers.tick(10);
  await reading;
  assert.equal(lost.calls.length, 1);
});
