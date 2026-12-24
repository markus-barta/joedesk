import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

// Exercise the real check and its injected capture code with controlled
// documents. Count work at the CDP boundary instead of timing a CI host.
const script = readFileSync(new URL('../scripts/browser/signed-out-pages.mjs', import.meta.url), 'utf8');
const waits = script.slice(script.indexOf('  const settle ='), script.indexOf('  const frozenVisuals ='));
const driver = script.slice(script.indexOf('  // A case reads the whole body'), script.indexOf('  const prepareWidth ='));

async function runCase(fault) {
  const bodies = [], settlements = [], checks = [], tags = [], reads = [], paintedReads = [];
  let tab, refreshes = 0;
  function load(source, generation) {
    const document = {
      dom: `document ${generation}`, marked: false,
      querySelectorAll() {
        if (fault === 'late mutation') document.dom += ' changed';
        return [];
      },
    };
    const window = {
      __pageGeneration: generation, __boardTime: 0, __boardIntervals: new Map(),
      __joedesk: { renders: 0, refresh(kind) {
        if (kind) { document.marked = true; return; }
        refreshes++;
        if (generation === 1) return;
        if (fault === 'still marked') document.marked = true;
        if (fault === 'late reload' && refreshes === 5) window.__pageGeneration++;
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
      if (expression.includes('window.__recoveryState()')) assert.match(expression, /await Promise\.all/, 'measure and start refresh in one page task');
      if (expression.includes('Promise.all')) paintedReads.push(expression.includes('requestAnimationFrame'));
      const result = structuredClone(await runInNewContext(expression.replaceAll('import(', 'readModule('), tab));
      if (result && Object.hasOwn(result, 'dom')) bodies.push(result.dom);
      return result;
    },
  };
  const context = {
    assert, page, tags, only: 'state.json',
    retainedDocument: document => ({ dom: document.dom, marked: document.marked }),
    waitFor() {}, interact() {}, frozenVisuals() {},
    assertSignedOutPage(after, before, tag) {
      assert.deepEqual(after, { ...before, marked: true });
      checks.push(tag);
    },
  };
  const capture = await runInNewContext(`(async () => {
    let checked = 0, expired = false, fail503 = false, stage = '';
    const failures = [];
    page.errors = [];
    ${waits}
    ${driver}
    await check('settings', 'case');
    return capture;
  })()`, context);
  return { bodies, settlements, refreshes, reads, paintedReads, checks, tags, capture };
}

test('one case retains every frozen comparison and probe, without duplicate snapshots or post-render waits', async () => {
  const { bodies, settlements, refreshes, reads, paintedReads, checks, tags, capture } = await runCase();
  assert.deepEqual(tags, ['case']);
  assert.deepEqual(checks, ['case', 'case/interactions', 'case/503 and paused timers']);
  assert.equal(refreshes, 5);
  assert.deepEqual(reads, Array(5).fill(['/joe/board-settings.js', '/joe/account.js']).flat());
  assert.deepEqual(paintedReads, [false, true, true, false, false], 'two paint waits share the refresh call');
  assert.deepEqual(settlements, [1, 1, 1, 1, 1, 1], 'two frames each for screen, paused timers and successful reads on the frozen page');
  assert.deepEqual(bodies, ['document 1', null, null, null, null]);
  assert.equal((await capture()).dom, 'document 2');
  assert.equal(bodies.at(-1), 'document 2', 'reading the recovery mark must not prime the next body comparison');
});

test('a late DOM change, extra reload, stale mark or stalled render still fails recovery', async () => {
  await assert.rejects(runCase('late mutation'), /leave the old page frozen/);
  await assert.rejects(runCase('double reload'), /exactly one fresh page load/);
  await assert.rejects(runCase('late reload'), /exactly one fresh page load/);
  await assert.rejects(runCase('still marked'), /authenticated responses recover/);
  await assert.rejects(runCase('no render'), /recovery resumes renders/);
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
