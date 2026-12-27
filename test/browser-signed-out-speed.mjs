import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

// Exercise the real check and its injected capture code with controlled
// documents. Count work at the CDP boundary instead of timing a CI host.
const script = readFileSync(new URL('../scripts/browser/signed-out-pages.mjs', import.meta.url), 'utf8');
const waits = script.slice(script.indexOf('  const settle ='), script.indexOf('  const frozenVisuals ='));
const driver = script.slice(script.indexOf('  // A case reads the whole body'), script.indexOf('  const prepareWidth ='));

async function runCase(fault, crossShape = false) {
  const bodies = [], settlements = [], checks = [], tags = [], reads = [], paintedReads = [], expiry = [];
  let tab, refreshes = 0;
  function load(source, generation) {
    let snapshots = 0;
    const document = {
      dom: `document ${generation}`, marked: false,
      readBody() {
        if (++snapshots === fault) this.dom += ' changed';
        return this.dom;
      },
      getElementById(id) { return id === 'app' ? { hasAttribute: () => document.marked } : null; },
      querySelectorAll() {
        if (fault === 'late mutation') document.dom += ' changed';
        return [];
      },
    };
    const window = {
      __pageGeneration: generation, __boardTime: 0, __boardIntervals: new Map(),
      __joedesk: { renders: 0, async refresh(kind) {
        if (kind) {
          await Promise.resolve();
          expiry.push(kind);
          document.marked = true;
          return;
        }
        assert.deepEqual(expiry, ['state'], 'await the first expired read before the rest of the feeds');
        refreshes++;
        if (generation === 1) return;
        if (fault === 'still marked') document.marked = true;
        if (fault === 'late reload' && refreshes === 4) window.__pageGeneration++;
        if (fault !== 'no render') window.__joedesk.renders++;
      } },
      __probeTimers: new Map([[1, () => load(source, generation + (fault === 'double reload' ? 2 : 1))]]),
    };
    tab = {
      document, window, location: {}, setTimeout: fn => fn(),
      requestAnimationFrame(fn) {
        assert.equal(reads.length, 2 * refreshes, 'both additional feeds resolved before paint');
        settlements.push(generation); fn();
      },
      async readModule(path) {
        const read = async () => { await Promise.resolve(); reads.push(path); };
        return { refreshBoardSettings: read, refreshAccountHistory: read };
      },
    };
    runInNewContext(source, tab);
  }
  const page = {
    s(method, { source }) {
      assert.equal(method, 'Page.addScriptToEvaluateOnNewDocument');
      load(source, 1);
    },
    async evaluate(expression, options) {
      if (expression.includes('__probeTimers')) assert.equal(options.awaitPromise, false);
      if (expression.includes('refresh("state")')) {
        assert.match(expression, /await window\.__joedesk\.refresh\("state"\); await Promise\.all.*return window\.__captureRetained\(\)/,
          'expire, refresh siblings and take the frozen snapshot in a single trip');
      }
      if (expression.includes('window.__recoveryState()')) assert.match(expression, /await Promise\.all/, 'measure and start refresh in one page task');
      if (expression.includes('Promise.all')) paintedReads.push(expression.includes('requestAnimationFrame'));
      const result = structuredClone(await runInNewContext(expression.replaceAll('import(', 'readModule('), tab));
      if (result && Object.hasOwn(result, 'dom')) bodies.push(result.dom);
      return result;
    },
  };
  const context = {
    assert, page, tags, only: 'state.json',
    compareFrozen: crossShape ? frozen => assert.equal(frozen.dom, 'document 1') : undefined,
    retainedDocument: document => ({ dom: document.readBody(), marked: document.marked }),
    waitFor(_, expression) {
      if (fault === 'reload timeout' && expression.includes('__pageGeneration')) throw new Error('reload stalled');
    },
    interact() {}, frozenVisuals() {},
    assertSignedOutPage(after, before, tag) {
      if (after.dom !== before.dom) {
        assert.equal(before.dom, 'document 1');
        assert.equal(after.dom, 'document 1 changed');
        assert.fail(`${tag}: both bodies available for the first differing byte`);
      }
      assert.deepEqual(after, { ...before, marked: true });
      checks.push(tag);
    },
  };
  const capture = await runInNewContext(`(async () => {
    let checked = 0, expired = false, fail503 = false, stage = '';
    const failures = [];
    page.errors = [];
    page.routing = { errors: 0 };
    ${waits}
    ${driver}
    await check('settings', 'case', compareFrozen);
    return capture;
  })()`, context);
  return { bodies, settlements, refreshes, reads, paintedReads, checks, tags, capture, expiry };
}

for (const crossShape of [true, false]) test(`${crossShape ? 'cross-shape' : 'same-document'} case retains every frozen comparison and probe without duplicate snapshots or post-render waits`, async () => {
  const { bodies, settlements, refreshes, reads, paintedReads, checks, tags, capture, expiry } = await runCase(null, crossShape);
  assert.deepEqual(expiry, ['state']);
  assert.deepEqual(tags, ['case']);
  assert.deepEqual(checks, ['case', 'case/interactions', 'case/503 and paused timers']);
  assert.equal(refreshes, 4, 'one refresh after reload both reads the feeds and proves rendering resumes');
  assert.deepEqual(reads, Array(4).fill(['/joe/board-settings.js', '/joe/account.js']).flat());
  assert.deepEqual(paintedReads, [false, true, true, false], 'two paint waits share the refresh call');
  assert.deepEqual(settlements, [1, 1, 1, 1, 1, 1], 'two frames each for screen, paused timers and successful reads on the frozen page');
  assert.deepEqual(bodies, [crossShape ? 'document 1' : null, null, null, null, null]);
  assert.equal((await capture()).dom, 'document 2');
  assert.equal(bodies.at(-1), 'document 2', 'reading the recovery mark must not prime the next body comparison');
});

test('a late DOM change, extra reload, stale mark or stalled render still fails recovery', async () => {
  for (const [i, tag] of ['case', 'case/interactions', 'case/503 and paused timers'].entries()) {
    await assert.rejects(runCase(i + 2), { message: `${tag}: both bodies available for the first differing byte` });
  }
  await assert.rejects(runCase('late mutation'), /leave the old page frozen/);
  await assert.rejects(runCase('double reload'), /exactly one fresh page load/);
  await assert.rejects(runCase('late reload'), /exactly one fresh page load/);
  await assert.rejects(runCase('still marked'), /authenticated responses recover/);
  await assert.rejects(runCase('no render'), /recovery resumes renders/);
  await assert.rejects(runCase('reload timeout'), error => {
    assert.equal(error.cause.message, 'reload stalled');
    assert.match(error.message, /last page: .*"generation":2.*"renders":0.*"routingErrors":0.*"pageErrors":\[\]/);
    return true;
  });
});

test('clipboard and touch probes distinguish cancellation from a missed, pending or fired timeout', () => {
  const timers = script.slice(script.indexOf('    window.__probeTimers ='), script.indexOf('    window.__boardTime ='));
  for (const delay of [350, 2000]) {
    let serial = 0, calls = 0;
    const callbacks = new Map();
    const window = {
      setTimeout(fn) { callbacks.set(++serial, fn); return serial; },
      clearTimeout(id) { callbacks.delete(id); },
    };
    runInNewContext(timers, { window });
    const state = () => structuredClone(window.__timeoutState());
    window.__watchTimeout(delay);
    const probe = window.setTimeout(() => {}, 30000);
    const other = window.setTimeout(() => {}, 1);
    assert.deepEqual(state(), { scheduled: 0, pending: 0, fired: 0 });
    const first = window.setTimeout(() => {}, delay);
    assert.deepEqual(state(), { scheduled: 1, pending: 1, fired: 0 });
    window.clearTimeout(first);
    assert.deepEqual(state(), { scheduled: 1, pending: 0, fired: 0 });
    assert.ok(!callbacks.has(first) && callbacks.has(other) && window.__probeTimers.has(probe));
    const late = window.setTimeout(function (value) { assert.equal(this, window); calls += value; }, delay, 1);
    callbacks.get(late)();
    window.clearTimeout(late);
    assert.equal(calls, 1);
    assert.deepEqual(state(), { scheduled: 2, pending: 0, fired: 1 });
  }
});

test('a failed browser check keeps both teardown failures and publishes no success report', async () => {
  const teardown = script.slice(script.lastIndexOf('} catch (error) {\n  console.error(`Failed at'));
  const original = new Error('check'), chrome = new Error('browser'), server = new Error('board');
  const calls = [];
  await assert.rejects(runInNewContext(`(async () => { try { throw original; ${teardown} })()`, {
    original, stage: 'test', failures: [], errors: [], parentPort: null, sharedURL: null, console: { error() {}, log() {} },
    browser: { async close() { calls.push('browser'); throw chrome; } },
    board: { close() { calls.push('board'); throw server; } },
    options: { shard: { index: 1, count: 2 } }, writeFileSync() { calls.push('report'); },
  }), error => {
    assert.equal(error.name, 'AggregateError');
    assert.deepEqual([...error.errors], [original, chrome, server]);
    return true;
  });
  assert.deepEqual(calls, ['browser', 'board']);
});

test('only the successful account body is encoded once, including across reason changes and 503s', async () => {
  const account = { points: [{ value: '€ 12' }] };
  let handler, encodes = 0;
  const context = {
    URL, accountHistory: () => account, Buffer: { from(value) { encodes++; return Buffer.from(value); } },
    board: { url: 'http://fixture/joe/' }, f: { data: { receivedAt: 'now' } }, failures: [],
    endpoints: ['account-history.json'], expired: false, fail503: false, only: null, reason: null, nonAuthOnly: null,
    page: { owns: () => true },
    browser: { on(fn) { handler = fn; }, send(method, response) { assert.equal(method, 'Fetch.fulfillRequest'); context.response = response; } },
  };
  const encode = script.slice(script.indexOf('const accountBody ='), script.indexOf('const board ='));
  const router = script.slice(script.indexOf('  const assets ='), script.indexOf('  await page.setFetch('));
  runInNewContext(encode + router, context);
  for (const [reason, fail503] of [[null, false], ['refresh_failed', false], [null, true], ['feed_not_received', true], [null, false]]) {
    Object.assign(context, { reason, fail503 });
    await handler({ method: 'Fetch.requestPaused', params: { requestId: 'id', request: {
      url: 'http://fixture/joe/account-history.json', method: 'GET',
    } } });
    const { responseCode, responseHeaders, body } = context.response;
    assert.equal(responseCode, fail503 ? 503 : 200);
    assert.equal(responseHeaders.find(h => h.name === 'X-Joe-Feed-Reason')?.value ?? null, reason);
    assert.deepEqual(JSON.parse(Buffer.from(body, 'base64')), fail503 ? {} : account);
  }
  assert.deepEqual(context.failures, []);
  assert.equal(encodes, 2, 'one account body, one shared 503 body with live headers');
});

test('the signed-out POST wait handles an immediate interception and disarms on timeout or click failure', async () => {
  const timers = new Set(), reply = () => {};
  const page = {};
  const setup = script.slice(script.indexOf('  let pendingPost ='), script.indexOf('  const staticJSON ='));
  const { clickForPost, pending } = runInNewContext(`${setup} ({ clickForPost, pending: () => pendingPost })`, {
    page, setTimeout(fn, ms) { assert.equal(ms, 10000); timers.add(fn); return fn; }, clearTimeout: fn => timers.delete(fn),
  });
  const click = () => clickForPost('sendBtn', '/joe/fleet-config/propagate');
  page.evaluate = () => pending().resolve(reply);
  assert.equal(await click(), reply);
  assert.equal(pending(), null);
  assert.equal(timers.size, 0);
  for (const intercepted of [false, true]) {
    const acknowledgement = Promise.withResolvers();
    page.evaluate = () => {
      if (intercepted) pending().resolve(reply);
      return acknowledgement.promise;
    };
    const stalled = click();
    assert.equal(timers.size, 1, 'deadline starts before the click acknowledges');
    const first = pending();
    await assert.rejects(click(), /Another POST is pending/);
    assert.equal(pending(), first);
    for (const timeout of timers) timeout();
    await assert.rejects(stalled, /POST .*propagate did not reach interception/);
    assert.equal(pending(), null);
    assert.equal(timers.size, 0);
    acknowledgement.reject(new Error('late click failure'));
  }
  page.evaluate = () => {};
  const waiting = click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(timers.size, 1);
  for (const timeout of timers) timeout();
  await assert.rejects(waiting, /POST .*propagate did not reach interception/);
  assert.equal(pending(), null);
  assert.equal(timers.size, 0);
  page.evaluate = () => { throw new Error('click failed'); };
  await assert.rejects(click(), /click failed/);
  assert.equal(pending(), null);
  assert.equal(timers.size, 0);
});
