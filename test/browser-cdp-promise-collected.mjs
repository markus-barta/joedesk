import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { reloadSignedOut } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { clickAndPaint, readAfterPaint } from '../scripts/browser/gate.mjs';
import { functionalWaits, settle, waitFor } from '../scripts/browser/shots.mjs';
// Run the pipe and worker protection regressions through browser-group-timing too.
import './browser-cdp-speed.mjs';

const collected = 'Runtime.evaluate: Promise was collected';
const value = data => ({ result: { value: data } });

async function fixture(handle, other = () => {}) {
  const calls = [], listeners = new Set();
  const browser = {
    on: fn => listeners.add(fn), off: fn => listeners.delete(fn),
    async send(method, params, session) {
      if (method === 'Target.createTarget') return { targetId: 'target' };
      if (method === 'Target.attachToTarget') return { sessionId: 'page' };
      if (method !== 'Runtime.evaluate') return other(method, params, session);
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

test('P3 refresh starts once and recovers a collected await on its own remote promise', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  const expression = 'window.__joedesk.refresh()';
  const events = [];
  const { page, calls } = await fixture(() => ({ result: { subtype: 'promise', objectId: 'original' } }),
    (method, params, session) => {
      if (!method.startsWith('Runtime.') || method === 'Runtime.enable') return;
      events.push([method, params, session]);
      if (events.length === 1) throw Error('Runtime.awaitPromise: Promise was collected');
      return value({ rendered: true });
    });
  assert.deepEqual(await page.evaluate(expression), { rendered: true });
  const { objectGroup } = calls[0];
  assert.ok(objectGroup);
  assert.deepEqual(calls, [{ expression, objectGroup, userGesture: true, awaitPromise: false, returnByValue: false }]);
  const wait = ['Runtime.awaitPromise', { promiseObjectId: 'original', returnByValue: true }, 'page'];
  assert.deepEqual(events, [wait, wait, ['Runtime.releaseObjectGroup', { objectGroup }, 'page']]);
});

test('refresh cannot restart after a lost dispatch, missing handle, page exception or failed await', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  for (const [failure, expected, waits] of [
    ['dispatch', collected, 0],
    ['missing', 'Missing browser refresh promise', 0],
    ['throw', 'evaluate: Error: before render', 0],
    ['reject', 'evaluate: Runtime.awaitPromise: Promise was collected', 1],
    ['context', 'Runtime.awaitPromise: Execution context was destroyed', 1],
    ['lost', 'Runtime.awaitPromise: Promise was collected after 3 attempts', 3],
  ]) {
    const released = [];
    let attempts = 0;
    const { page, calls } = await fixture(() => {
      if (failure === 'dispatch') throw Error(collected);
      if (failure === 'missing') return { result: { subtype: 'promise' } };
      if (failure === 'throw') return { exceptionDetails: { exception: { description: 'Error: before render' } } };
      return { result: { subtype: 'promise', objectId: 'original' } };
    }, (method, params) => {
      if (method === 'Runtime.releaseObjectGroup') released.push(params.objectGroup);
      if (method !== 'Runtime.awaitPromise') return;
      attempts++;
      assert.equal(params.promiseObjectId, 'original');
      if (failure === 'reject') return { exceptionDetails: { text: 'Runtime.awaitPromise: Promise was collected' } };
      if (failure === 'context') throw Error(expected);
      throw Error('Runtime.awaitPromise: Promise was collected');
    });
    await assert.rejects(page.evaluate("window.__joedesk.refresh('state')"), { message: expected });
    assert.equal(calls.length, 1);
    assert.equal(attempts, waits);
    assert.deepEqual(released, [calls[0].objectGroup]);
  }
});

test('concurrent refreshes release independently and preserve a rejection if cleanup fails too', async () => {
  const pending = Promise.withResolvers(), released = [], cleanup = Error('release failed');
  const { page, calls } = await fixture((params, n) => ({ result: { subtype: 'promise', objectId: String(n) } }),
    (method, params) => {
      if (method === 'Runtime.awaitPromise') return params.promiseObjectId === '1' ? pending.promise : value(false);
      if (method === 'Runtime.releaseObjectGroup') {
        released.push(params.objectGroup);
        if (released.length === 2) throw cleanup;
      }
    });
  const first = page.evaluate('window.__joedesk.refresh()');
  assert.equal(await page.evaluate('window.__joedesk.refreshAccount()'), false);
  assert.notEqual(calls[0].objectGroup, calls[1].objectGroup);
  assert.deepEqual(released, [calls[1].objectGroup]);
  pending.resolve({ exceptionDetails: { text: 'render failed' } });
  await assert.rejects(first, error => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.errors[0].message, 'evaluate: render failed');
    assert.equal(error.errors[1], cleanup);
    return true;
  });
  assert.deepEqual(released, [calls[1].objectGroup, calls[0].objectGroup]);
});

test('a detached refresh cannot await again or release into a different session', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const methods = [];
  const { page, calls, detach } = await fixture(() => ({ result: { subtype: 'promise', objectId: 'original' } }),
    method => {
      if (method === 'Runtime.awaitPromise' || method === 'Runtime.releaseObjectGroup') {
        methods.push(method);
        throw Error('Runtime.awaitPromise: Promise was collected');
      }
    });
  const pending = assert.rejects(page.evaluate('window.__joedesk.refresh("history")'), /browser session detached/);
  await new Promise(resolve => setImmediate(resolve));
  detach();
  t.mock.timers.tick(10);
  await pending;
  assert.equal(calls.length, 1);
  assert.deepEqual(methods, ['Runtime.awaitPromise']);
});

test('a reload can report its navigation before the parser has created the sign-out banner', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  const reads = [];
  const { page, calls } = await fixture(({ expression }, attempt) => {
    const readyState = attempt === 1 ? 'loading' : 'interactive';
    const document = { readyState, getElementById(id) {
      reads.push([readyState, id]);
      return attempt === 1 ? null : { hidden: false };
    } };
    return value(runInNewContext(expression, { document, performance: { getEntriesByType: () => [{ type: 'reload' }] } }));
  });
  await waitFor(page, `performance.getEntriesByType('navigation')[0]?.type === 'reload' && !document.getElementById('signedOutBanner').hidden`);
  assert.deepEqual(reads, [['interactive', 'signedOutBanner']]);
  assert.equal(calls.length, 2);
});

test('a fresh readiness poll cannot hide a page exception or bypass the side-effect guard', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  for (const lost of [false, true]) {
    const text = lost ? 'EvalError: Possible side-effect in debug-evaluate' : 'Error: Assertion failed';
    const { page, calls } = await fixture((params, n) => {
      if (lost && n === 1) throw Error(collected);
      if (n === (lost ? 2 : 1)) return { exceptionDetails: { text } };
      return value(true);
    });
    await assert.rejects(waitFor(page, 'probe()'), { message: 'evaluate: ' + text });
    assert.equal(calls.length, lost ? 2 : 1);
    if (lost) assert.equal(calls[1].throwOnSideEffect, true);
  }
});

const navigated = 'Runtime.evaluate: Inspected target navigated or closed';
const blocked = 'EvalError: Possible side-effect in debug-evaluate';
const generationReady = n => `window.__pageGeneration > ${n} && document.documentElement.dataset.ready === '1'`;
const lastKnown = "document.getElementById('app').hasAttribute('data-last-known')";
const wrapped = predicate => `Boolean(globalThis.document?.readyState !== 'loading' && (${predicate}))`;

function assertEvaluations(calls, expression, count, guarded = false) {
  assert.equal(calls.length, count);
  for (const [i, { expression: actual, ...options }] of calls.entries()) {
    assert.ok(actual === expression, 'the entire readiness expression must be unchanged');
    const expected = { returnByValue: true, awaitPromise: true, userGesture: true };
    if (guarded && i > 0) expected.throwOnSideEffect = true;
    assert.deepEqual(options, expected);
  }
}

const p3Ready = `!window.__p3Reloading && performance.getEntriesByType('navigation')[0]?.type === 'reload' &&
    document.documentElement.dataset.ready === '1' && typeof window.__joedesk?.refresh === 'function' &&
    !document.getElementById('signedOutBanner').hidden`;

function p3Document({ readyState = 'interactive', type = 'reload', ready = '1', installed = true, hidden = false } = {}) {
  return {
    window: { __joedesk: installed ? { refresh() { assert.fail('unexpected refresh'); } } : {} },
    performance: { getEntriesByType: key => key === 'navigation' ? [{ type }] : [] },
    document: {
      readyState, documentElement: { dataset: { ready } },
      getElementById: id => id === 'signedOutBanner' ? { hidden } : null,
    },
  };
}

async function p3Fixture(read, lostClick) {
  let clicks = 0, clickExpression;
  const previous = p3Document();
  previous.setTimeout = (fn, delay) => { assert.equal(delay, 0); fn(); };
  previous.document.querySelector = selector => {
    assert.equal(selector, '#signedOutBanner [data-sign-in-reload]');
    return { click() { clicks++; } };
  };
  const { page, calls, detach } = await fixture(({ expression, throwOnSideEffect }, n) => {
    if (throwOnSideEffect) return { exceptionDetails: { text: blocked } };
    if (n === 1) clickExpression = expression;
    if (expression !== clickExpression) return read(expression, n - 1, previous);
    const result = runInNewContext(expression, previous);
    if (lostClick && n === 1) throw lostClick;
    return value(result);
  });
  const check = count => {
    assert.equal(clicks, 1);
    assert.equal(previous.window.__p3Reloading, true);
    const clickAttempts = lostClick ? 2 : 1;
    assertEvaluations(calls.slice(0, clickAttempts), clickExpression, clickAttempts, Boolean(lostClick));
    assertEvaluations(calls.slice(clickAttempts), wrapped(p3Ready), count);
  };
  return { page, detach, check };
}

for (const lost of [false, true]) {
  const name = lost ? 'only the read repeats after navigation' : 'one click and one read on success';
  test(`P3 reload readiness: ${name}`, async t => {
    t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
    const { page, check } = await p3Fixture((expression, attempt) => {
      const ready = runInNewContext(expression, p3Document());
      if (lost && attempt === 1) throw Error(navigated);
      return value(ready);
    });
    await reloadSignedOut(page);
    check(lost ? 2 : 1);
  });
}

test('P3 reload readiness: recovery still requires a fresh, parsed and fully started signed-out reload', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  const documents = [
    p3Document({ readyState: 'loading' }), p3Document({ type: 'navigate' }), p3Document({ ready: '0' }),
    p3Document({ installed: false }), p3Document({ hidden: true }), p3Document(),
  ];
  const results = [];
  const { page, check } = await p3Fixture((expression, attempt, previous) => {
    if (attempt === 1) throw Error(navigated);
    const current = attempt === 2 ? previous : documents[attempt - 3];
    if (!current) return { exceptionDetails: { text: 'unexpected extra poll' } };
    const ready = runInNewContext(expression, current);
    results.push(ready);
    return value(ready);
  });
  await reloadSignedOut(page);
  assert.deepEqual(results, [false, false, false, false, false, false, true]);
  check(2 + documents.length);
});

test('P3 reload readiness: permanent loss keeps three attempts, backoff and the last cause at the deadline', async t => {
  let now = 0;
  const delays = [], last = Error(navigated);
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { delays.push(ms); now += ms; queueMicrotask(fn); });
  const { page, check } = await p3Fixture((expression, attempt) => {
    if (attempt === 3) { now = 15000; throw last; }
    throw Error(navigated);
  });
  await assert.rejects(reloadSignedOut(page), error => error.message === `timed out waiting for ${p3Ready}` &&
    error.cause?.message === navigated + ' after 3 attempts' && error.cause.cause === last);
  check(3);
  assert.deepEqual(delays, [10, 20]);
});

test('P3 reload readiness: detach during navigation backoff stops all sends', async t => {
  const { page, check, detach } = await p3Fixture(() => { throw Error(navigated); });
  t.mock.method(globalThis, 'setTimeout', fn => { detach(); queueMicrotask(fn); });
  await assert.rejects(reloadSignedOut(page), { message: 'Runtime.evaluate: browser session detached' });
  check(1);
});

test('P3 reload readiness: page exceptions stay terminal even when they resemble navigation', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  for (const description of ['Error: Assertion failed', navigated, blocked]) for (const cause of [undefined, Error(navigated)]) {
    const { page, check } = await p3Fixture((expression, attempt) => {
      if (cause && attempt === 1) throw cause;
      return { exceptionDetails: { exception: { description } } };
    });
    await assert.rejects(reloadSignedOut(page), error => error.message === 'evaluate: ' + description && error.cause === cause);
    check(cause ? 2 : 1);
  }
});

test('P3 reload readiness: a lost click reply cannot schedule a second click', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  const lost = Error(navigated);
  const { page, check } = await p3Fixture(() => value(true), lost);
  await assert.rejects(reloadSignedOut(page), error => error.message === 'evaluate: ' + blocked && error.cause === lost);
  check(0);
});

test('P3 reload readiness: fragments, changed reads and extra actions stay guarded', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  for (const expression of [
    p3Ready, wrapped('!window.__p3Reloading'), wrapped(p3Ready.replace('!window.__p3Reloading && ', '')),
    wrapped(p3Ready.replace('signedOutBanner', 'otherBanner')), wrapped(p3Ready + ' || true'),
    wrapped(p3Ready + ' && window.__joedesk.refresh()'), wrapped(p3Ready + ' && document.querySelector("button").click()'),
    `location.reload(); ${wrapped(p3Ready)}`, `${wrapped(p3Ready)}; window.__p3Reloading = true`, `${wrapped(p3Ready)} `,
  ]) {
    const lost = Error(navigated);
    const { page, calls } = await fixture(({ throwOnSideEffect }, attempt) => {
      if (attempt === 1) throw lost;
      return throwOnSideEffect ? { exceptionDetails: { text: blocked } } : value(true);
    });
    await assert.rejects(page.evaluate(expression), error => error.message === 'evaluate: ' + blocked && error.cause === lost);
    assertEvaluations(calls, expression, 2, true);
  }
});

for (const [name, previous, marked] of [
  ['probe recovery', 350, false], ['cross-shape reload', 351], ['manual Reload', 12, true], ['initial navigation', 0],
]) {
  test(`signed-out generation wait survives navigation during ${name} and still requires a fresh document`, async t => {
    t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
    const predicate = generationReady(previous) + (marked === undefined ? '' : ` && ${marked ? '' : '!'}${lastKnown}`);
    const fresh = { generation: previous + 1, readyState: 'interactive', ready: '1', marked };
    const documents = [{ ...fresh, generation: previous }, { ...fresh, readyState: 'loading' }, { ...fresh, ready: '0' }];
    if (marked !== undefined) documents.push({ ...fresh, marked: !marked });
    documents.push(fresh);
    const { page, calls } = await fixture(({ expression, throwOnSideEffect }, attempt) => {
      if (attempt === 1) throw Error(navigated);
      if (throwOnSideEffect) return { exceptionDetails: { text: blocked } };
      const current = documents[attempt - 2];
      if (!current) return { exceptionDetails: { text: 'unexpected extra poll' } };
      const window = { __pageGeneration: current.generation };
      const document = {
        readyState: current.readyState, documentElement: { dataset: { ready: current.ready } },
        getElementById: id => id === 'app' ? { hasAttribute: key => key === 'data-last-known' && current.marked } : null,
      };
      return value(runInNewContext(expression, { window, document }));
    });
    await waitFor(page, predicate);
    assertEvaluations(calls, wrapped(predicate), 1 + documents.length);
  });
}

test('signed-out generation wait keeps page exceptions terminal even when they resemble protocol failures', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  const predicate = `${generationReady(350)} && !${lastKnown}`;
  for (const description of ['Error: Assertion failed', navigated, blocked]) for (const cause of [undefined, Error(navigated)]) {
    const { page, calls } = await fixture((params, attempt) => {
      if (cause && attempt === 1) throw cause;
      return { exceptionDetails: { exception: { description } } };
    });
    await assert.rejects(waitFor(page, predicate), error => error.message === 'evaluate: ' + description && error.cause === cause);
    assertEvaluations(calls, wrapped(predicate), cause ? 2 : 1);
  }
});

test('signed-out generation wait preserves the three attempts, backoff and last cause at the deadline', async t => {
  const delays = [], last = Error(navigated), predicate = generationReady(351);
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { delays.push(ms); queueMicrotask(fn); });
  const { page, calls } = await fixture((params, attempt) => { throw attempt === 3 ? last : Error(navigated); });
  await assert.rejects(waitFor(page, predicate, 0), error =>
    error.cause?.message === navigated + ' after 3 attempts' && error.cause.cause === last);
  assertEvaluations(calls, wrapped(predicate), 3);
  assert.deepEqual(delays, [10, 20]);
});

test('signed-out generation wait stops on detach during navigation backoff', async t => {
  const predicate = generationReady(351);
  const { page, calls, detach } = await fixture(() => { throw Error(navigated); });
  t.mock.method(globalThis, 'setTimeout', fn => { detach(); queueMicrotask(fn); });
  await assert.rejects(waitFor(page, predicate), { message: 'Runtime.evaluate: browser session detached' });
  assertEvaluations(calls, wrapped(predicate), 1);
});

test('signed-out generation wait keeps fragments, actions and near matches guarded', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  const ready = generationReady(351);
  const checkGuard = async (expression, run) => {
    const lost = Error(navigated);
    const { page, calls } = await fixture(({ throwOnSideEffect }, attempt) => {
      if (attempt === 1) throw lost;
      return throwOnSideEffect ? { exceptionDetails: { text: blocked } } : value(true);
    });
    await assert.rejects(run(page), error => error.message === 'evaluate: ' + blocked && error.cause === lost);
    assertEvaluations(calls, expression, 2, true);
  };
  for (const predicate of [
    'window.__pageGeneration > 351', `${ready} && document.hidden`, `${ready} && !${lastKnown} && location.reload()`,
    `${ready} && ${lastKnown} && document.querySelector('button').click()`, `${ready} && setTimeout(() => location.reload(), 0)`,
    `${ready} && window.__joedesk.refresh()`, `${ready} || true`, `${ready} /* extra */`,
    `${ready} && document.getElementById('app').hasAttribute('data-other')`,
    ...['(location.reload(), 351)', '0351', '-1', '3.51e2', '1.5', '9007199254740992', '12345678901234567'].map(generationReady),
  ]) {
    await checkGuard(wrapped(predicate), page => waitFor(page, predicate));
  }
  for (const expression of [ready, `location.reload(); ${wrapped(ready)}`, `${wrapped(ready)}; action()`]) {
    await checkGuard(expression, page => page.evaluate(expression));
  }
});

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
    page => settle(page, 'await document.fonts.ready', { width: 390, height: 844 }),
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
    page => settle(page, click), page => settle(page, click, { width: 390, height: 844 }),
    page => settle(page, `await document.fonts.ready; ${click}`, { width: 390, height: 844 })]) {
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
