// The actual app, native page/worker transports, one owned headless browser per worker.
import assert from 'node:assert/strict';
import { availableParallelism } from 'node:os';
import { parentPort, workerData } from 'node:worker_threads';
import { writeFileSync } from 'node:fs';
import { nativeAuthShapes, reasons, widths, screens, pageFixture, dirtyPreview, retainedDocument, assertSignedOutPage, blame } from '../../test/fixtures/signed-out-cases.mjs';
import { nativeAuthPaths, parseSignedOutOptions, planSignedOutMatrix, shardSignedOutPlan, signedOutCaseTags, assertSignedOutTransportCoverage } from '../signed-out-plan.mjs';
import { parallelWidths, runSignedOutWidths, runWidth, sharedBoardURL, widthPlan } from './signed-out-widths.mjs';
import { runSignedOutShards } from './signed-out-shards.mjs';
import { history as accountHistory } from '../../test/fixtures/account-fixtures.mjs';
import { launch, openPage } from './cdp.mjs';
import { configure, waitFor, functionalWaits, withCleanup } from './shots.mjs';
import { startBoard, ACTOR } from './board.mjs';

const nativeShapes = nativeAuthShapes;
const endpoints = ['state.json', 'history.json', 'history-continuity.json', 'results.json', 'fleet-config.json', 'fleet-config/actions.json', 'board-settings.json', 'account-history.json'];
const options = parseSignedOutOptions(process.argv.slice(2));
const fullPlan = planSignedOutMatrix({ mode: options.mode, widths, shapes: nativeShapes, reasons, screens, endpoints });
let plan = options.shard ? shardSignedOutPlan(fullPlan, options.shard.index, options.shard.count) : fullPlan;
const fanOut = !parentPort && parallelWidths(plan);
if (options.parallel) process.exit(await runSignedOutShards({ count: options.parallel, plan: fullPlan, shapes: nativeShapes, endpoints }));
if (parentPort) plan = widthPlan(plan, workerData.width, workerData.part);
const f = pageFixture();
console.log(`Signed-out matrix: ${plan.mode}${options.shard ? ` shard ${options.shard.index}/${options.shard.count}` : ''}; ${plan.caseCount} planned cases (${plan.matrixCases} matrix, ${plan.opaqueCases} opaque-only, ${plan.invariantCases} cross-shape DOM); full shapes: ${plan.views.map(view => `${view.width}px=${view.fullShape ?? 'all'}`).join(', ')}`);
if (fanOut) {
  const started = performance.now();
  // Only immutable assets and navigations reach the server. Each browser
  // still intercepts its own feed reads, auth failures and writes.
  const shared = await startBoard({ fleetConfig: f['fleet-config'], history: f.history });
  const total = await withCleanup(async () => {
    shared.setNow(f.data.receivedAt);
    const run = (width, part) => runWidth(width, part, undefined, shared.port);
    return runSignedOutWidths(plan, run, availableParallelism());
  }, () => shared.close(), 'Signed-out width checks and board shutdown failed');
  console.log(`${total} signed-out browser cases passed across both widths in ${((performance.now() - started) / 1000).toFixed(1)} s; all native auth shapes exercised on every transport per width`);
  process.exit(0);
}
const sharedURL = parentPort && sharedBoardURL(workerData.port);
// Account history is the largest fixed JSON response. Its status and reason
// headers still come from the current case on every intercepted read.
const accountBody = Buffer.from(JSON.stringify(accountHistory())).toString('base64');
const board = sharedURL ? { url: sharedURL } : await startBoard({ fleetConfig: f['fleet-config'], history: f.history });
let browser, checked = 0, stage = 'launch';
const failures = [], visited = new Set(), tags = [], errors = [];
try {
  if (!sharedURL) board.setNow(f.data.receivedAt);
  browser = await launch({ commandTimeout: 30000 });
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  let expired = false, fail503 = false, shape = '401', reason = null, only = null, nonAuthOnly = null;
  let settingsValue = { accountStart: { amountEur: 100000, date: '2026-01-01' }, reason: null };
  const panels = () => Object.fromEntries(f.data.desks.flatMap(desk => ['equity', 'dayPnl', 'openPnl', 'totalPnl'].map(key =>
    [`desks.${desk.id}.${key}`, { value: desk.money[key], state: 'broken', reason, retained: false, ageSeconds: 125 }])));
  // Every recovery still loads a new document and workers. Let Chrome
  // reuse immutable modules, styles and their static JSON imports between
  // documents instead of resending their bodies on every probe reload.
  const assets = new Map(), boardOrigin = new URL(board.url).origin;
  const encodedText = new Map();
  const encode = payload => {
    if (typeof payload !== 'string') return Buffer.from(JSON.stringify(payload)).toString('base64');
    // The same HTML refusals, empty redirects and JSON errors recur across
    // workers. Only share the bytes, never a request's status or headers.
    if (!encodedText.has(payload)) encodedText.set(payload, Buffer.from(payload).toString('base64'));
    return encodedText.get(payload);
  };
  // The state fixture changes only when the preamble advances its sequence
  // or a new reason selects different panels. Never cache response headers.
  const states = new Map();
  let stateSeq;
  const stateBody = () => {
    if (stateSeq !== f.data.seq) {
      stateSeq = f.data.seq;
      states.clear();
    }
    if (!states.has(reason)) {
      const value = { serverNow: f.data.receivedAt, feeds: { data: { value: f.data, reason } }, panels: reason ? panels() : {} };
      states.set(reason, encode(value));
    }
    return states.get(reason);
  };
  // Arm before the click. Both writes must reach the interceptor, and a
  // failed click or timeout must never authorize a later request.
  let pendingPost = null;
  const clickForPost = async (id, path) => {
    if (pendingPost) throw new Error(`Another POST is pending while arming ${path}`);
    const posted = Promise.withResolvers();
    pendingPost = { path, resolve: posted.resolve };
    let timer;
    try {
      // Bound the click acknowledgement too, even if the request arrived first.
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`POST ${path} did not reach interception or finish clicking`)), 10000);
      });
      const clicked = page.evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
      const [, reply] = await Promise.race([Promise.all([clicked, posted.promise]), deadline]);
      return reply;
    } finally {
      clearTimeout(timer);
      pendingPost = null;
    }
  };
  const staticJSON = /^(?:v\/[^/]+\/)?(?:market-calendar|(?:contracts|vendor\/calver)\/[^/]+)\.json$/;
  let reloadReads = null;
  async function serveAsset({ params, sessionId }) {
    const { requestId, request, responseStatusCode, responseHeaders, responseErrorReason } = params;
    if (responseStatusCode === undefined && !responseErrorReason) {
      const cached = assets.get(request.url);
      return cached
        ? browser.send('Fetch.fulfillRequest', { requestId, ...cached }, sessionId)
        : browser.send('Fetch.continueRequest', { requestId, interceptResponse: true }, sessionId);
    }
    if (responseStatusCode === 200 && !responseErrorReason) {
      const { body, base64Encoded } = await browser.send('Fetch.getResponseBody', { requestId }, sessionId);
      assets.set(request.url, { responseCode: 200,
        responseHeaders: responseHeaders.map(header => header.name.toLowerCase() === 'cache-control'
          ? { ...header, value: 'private, max-age=3600, immutable' } : header),
        body: base64Encoded ? body : Buffer.from(body).toString('base64') });
    }
    return browser.send('Fetch.continueRequest', { requestId }, sessionId);
  }
  browser.on(async m => {
    if (m.method !== 'Fetch.requestPaused' || !page.owns(m.sessionId)) return;
    const { requestId, request } = m.params;
    const fulfill = (code, body, headers = []) => browser.send('Fetch.fulfillRequest', { requestId, responseCode: code,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'X-Joe-Received-At', value: f.data.receivedAt },
        ...(reason ? [{ name: 'X-Joe-Feed-Reason', value: reason }] : []), ...headers], body }, m.sessionId);
    const send = (code, payload, headers) => fulfill(code, encode(payload), headers);
    try {
      const url = new URL(request.url);
      const local = url.origin === boardOrigin;
      if (local && request.method === 'POST' && url.pathname === pendingPost?.path) {
        if (url.pathname === '/joe/board-settings.json') settingsValue = { ...JSON.parse(request.postData), reason: null };
        pendingPost.path = null;
        pendingPost.resolve(send); return;
      }
      if (!local || request.method !== 'GET') {
        failures.push('unexpected external request or write');
        await browser.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, m.sessionId); return;
      }
      const path = url.pathname.slice('/joe/'.length);
      if (!endpoints.includes(path)) {
        if (/\.(?:m?js|css)$/.test(path) || staticJSON.test(path)) await serveAsset(m);
        else await browser.send('Fetch.continueRequest', { requestId }, m.sessionId);
        return;
      }
      if (path === nonAuthOnly) { await send(503, path === 'results.json' ? { reason: 'feed_not_received' } : {}); return; }
      if (fail503 && (!only || path !== only)) { await send(503, '{}'); return; }
      if (expired && (!only || only === path)) {
        if (reloadReads) {
          // Keep the worker reads paused until the page's 401 cancels them.
          // Chrome invalidates their interception IDs as soon as they abort.
          if (reloadReads.waiting.delete(path)) {
            assert.ok(m.params.networkId, `${path}: missing network ID`);
            reloadReads.pending.set(m.params.networkId, path);
            if (!reloadReads.waiting.size) reloadReads.ready.resolve();
            return;
          }
          await reloadReads.ready.promise;
        }
        visited.add(`${shape}/${path}`);
        // Manual 302/303 redirects are native opaqueredirect responses on
        // both page and worker fetches, independently for each endpoint.
        const authPath = nativeAuthPaths[shape];
        if (authPath === 'redirect')
          await send(shape === '303 to SSO' ? 303 : 302, '', [{ name: 'Location', value: 'https://sso.example.invalid/sign_in' }]);
        else if (authPath === 'html-content-type' || authPath === 'html-body')
          await send(200, shape === 'HTML fragment' ? '<form>Sign in</form>' : '<!doctype html><html><body>Sign in</body></html>',
            authPath === 'html-content-type' ? [{ name: 'Content-Type', value: 'text/html' }] : []);
        else if (authPath === 'status') {
          const status = Number(shape);
          assert.ok([401, 403].includes(status), `Invalid status auth shape: ${shape}`);
          await send(status, '{}');
        } else throw new Error(`Unclassified native auth shape: ${shape}`);
        return;
      }
      if (path === 'account-history.json') { await fulfill(200, accountBody); return; }
      if (path === 'state.json') { await fulfill(200, stateBody()); return; }
      if (path === 'board-settings.json') { await send(200, settingsValue); return; }
      // These successful fixture bodies are constant across all documents.
      const bodies = f.encoded ??= new Map();
      if (!bodies.has(path)) {
        const value = path === 'history.json' ? f.history : path === 'results.json' ? f.results : path === 'fleet-config.json' ? f['fleet-config']
          : path === 'fleet-config/actions.json' ? { schema: 'inspr.joe.fleet-config.actions.v1', entries: [] } : {};
        bodies.set(path, Buffer.from(JSON.stringify(value)).toString('base64'));
      }
      await fulfill(200, bodies.get(path));
    } catch (error) {
      failures.push(`interception: ${error.message}`);
      // A failed body read can leave Chrome paused until navigation times out.
      try { await browser.send('Fetch.failRequest', { requestId, errorReason: 'Failed' }, m.sessionId); }
      catch { /* The target may already be gone. Keep the original error. */ }
    }
  });
  await page.setFetch([{ urlPattern: '*' }], { strict: true });
  await page.s('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.origin === ${JSON.stringify(boardOrigin)}) {
    // A controlled monotonic clock lets the real registered timer callbacks
    // cross minute boundaries without suspending native worker event loops.
    window.__pageGeneration = Number(sessionStorage.getItem('test-page-generation') ?? 0) + 1;
    sessionStorage.setItem('test-page-generation', window.__pageGeneration);
    sessionStorage.removeItem('joe-auth-probe-reloads-v1');
    window.__probeTimers = new Map();
    const nativeTimeout = window.setTimeout.bind(window), nativeClear = window.clearTimeout.bind(window);
    let probeId = -1;
    // Observe the actual confirmation/long-press timeout in its own document.
    // Test cancellation directly, before a release or reload can clear it.
    const pending = new Set();
    let watched, scheduled = 0, fired = 0;
    window.__watchTimeout = delay => { watched = delay; };
    window.__timeoutState = () => ({ scheduled, pending: pending.size, fired });
    window.setTimeout = (fn, ms, ...args) => {
      if (ms >= 30000) {
        const id = probeId--;
        window.__probeTimers.set(id, () => { window.__probeTimers.delete(id); return fn(...args); });
        return id;
      }
      if (!watched || ms !== watched) return nativeTimeout(fn, ms, ...args);
      scheduled++;
      const id = nativeTimeout(() => { fired++; pending.delete(id); fn.apply(window, args); }, ms);
      pending.add(id);
      return id;
    };
    window.clearTimeout = id => { pending.delete(id); window.__probeTimers.delete(id); nativeClear(id); };
    window.__boardTime = 0; window.__boardIntervals = new Map();
    Object.defineProperty(performance, 'now', { value: () => window.__boardTime });
    let intervalId = 0;
    window.setInterval = (fn, ms, ...args) => { const id = ++intervalId; window.__boardIntervals.set(id, () => fn(...args)); return id; };
    window.clearInterval = id => window.__boardIntervals.delete(id);
    localStorage.clear(); localStorage.setItem('joe-fleet-config-preview-v1', ${JSON.stringify(dirtyPreview(f['fleet-config']))});
    localStorage.setItem('joe-board-observed-events-v1', JSON.stringify({ schema: 'inspr.joe.observed-events.v1', events: [{ deskId: 'j', kind: 'issues', summary: ${JSON.stringify(blame)}, snapshotAt: ${JSON.stringify(f.data.generatedAt)}, sourceLabel: ${JSON.stringify(blame)} }] })); }` });
  const settle = (action = '') => page.evaluate(`(async () => {
    ${action};
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  })()`);
  const reads = `Promise.all([window.__joedesk.refresh(), import('/joe/board-settings.js').then(m => m.refreshBoardSettings()), import('/joe/account.js').then(m => m.refreshAccountHistory())])`;
  const refresh = ({ paint = false } = {}) => paint ? settle(`await ${reads}`) : page.evaluate(reads);
  const frozenVisuals = async tag => {
    const view = await page.evaluate(`(() => {
      const app = document.getElementById('app');
      const sections = [...app.querySelectorAll('[data-frozen]')].filter(n => n.getClientRects().length);
      const values = [...app.querySelectorAll('.bn, .acct-value, .v, .chart, .num, .cash-amount')].filter(n => n.getClientRects().length);
      const button = document.querySelector('[data-sign-in-reload]');
      button.focus(); const r = button.getBoundingClientRect();
      // JOED-206: a label counts where it is drawn, on a line of its own. A
      // phone desk row leaves it to its card: as one more cell of the row's
      // grid it pushed Since out of its column. In every other grid it spans
      // the row: as a cell it moved each tile and calendar day one place on.
      // A Settings section head gives it the line above its icon and words.
      const drawn = n => { const label = getComputedStyle(n, '::before'); return label.content.includes('Stale') && label.display !== 'none'; };
      const marked = n => drawn(n) || (n.matches('.desk-row') && getComputedStyle(n, '::before').display === 'none' && drawn(n.closest('.dcard[data-frozen]')));
      const contentWidth = n => { const s = getComputedStyle(n); return n.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); };
      const sideBySide = row => { const box = row.getBoundingClientRect(), figures = [...row.querySelectorAll('.compact-figure')].map(n => n.getBoundingClientRect());
        return figures.length === 2 && Math.abs(figures[0].top - figures[1].top) < 1 && figures.every(f => f.width >= 60 && f.left >= box.left - 1 && f.right <= box.right + 1 && f.bottom <= box.bottom + 1); };
      return { sections: sections.length, labels: sections.every(marked),
        labelRows: sections.filter(n => n.matches('.sec-head') || (getComputedStyle(n).display === 'grid' && !n.matches('.desk-disclosure'))).every(n => Math.abs(parseFloat(getComputedStyle(n, '::before').width) - contentWidth(n)) < 1),
        deskRows: [...app.querySelectorAll('.desk-row')].filter(n => n.getClientRects().length).every(sideBySide),
        muted: values.every(n => Number(getComputedStyle(n).opacity) < 1 || Boolean(n.closest('.chart, .acct-value, .acct-change, .bars'))),
        headers: [...app.querySelectorAll('.sec-h, .sec-head, .scr-h, .desk-disclosure')].filter(n => n.getClientRects().length).every(n => n.closest('[data-frozen]') && marked(n)),
        collapsed: [...app.querySelectorAll('[data-desk-disclosure="positions"], [data-desk-disclosure="kept"]')].filter(n => n.getClientRects().length && n.getAttribute('aria-expanded') === 'false').every(n => n.hasAttribute('data-frozen') && drawn(n)),
        desaturated: getComputedStyle(app).filter.includes('grayscale(1)'),
        animations: [...app.querySelectorAll('*')].some(n => getComputedStyle(n).animationName !== 'none'),
        reload: document.activeElement === button && button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) };
    })()`);
    assert.ok(view.sections && view.labels && view.labelRows && view.deskRows && view.headers && view.collapsed && view.muted && view.desaturated && !view.animations && view.reload, `${tag}: frozen visual guard ${JSON.stringify(view)}`);
  };
  const interact = () => page.evaluate(`(() => {
    for (const node of document.querySelectorAll('#acctChart, #histChart, #heroChart, #curve')) {
      node.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 150 })); node.focus();
      node.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
      node.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: 80 }));
      for (const type of ['gesturestart', 'gesturechange', 'gestureend']) node.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
    }
    document.getElementById('healthPop').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    document.getElementById('acctCtl').dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.querySelector('[data-sign-in-reload]') }));
  })()`);
  // A case reads the whole body repeatedly. For same-document checks keep
  // the exact baseline in Chrome. Send both strings on a difference so the
  // assertion can still locate the first differing byte. Cross-shape checks
  // and standalone regressions always get the first body of each document.
  await page.s('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const snapshot = ${retainedDocument.toString()};
    // Recovery needs only the mark and render count. Leave previous untouched
    // so the next full comparison still sends this document's first body.
    window.__recoveryState = () => ({ marked: snapshot(document, { markOnly: true }).marked, renders: window.__joedesk.renders });
    let previous, baseline;
    window.__captureRetained = (start = false) => {
      const current = snapshot(document);
      if (start) baseline = current.dom;
      if (baseline !== undefined) {
        if (current.dom === baseline) current.dom = null;
        else current.original = baseline;
      } else if (current.dom === previous) current.dom = null;
      else previous = current.dom;
      return current;
    };
  })()` });
  let lastBody;
  const restoreBody = current => {
    if (current.dom === null) current.dom = lastBody;
    else lastBody = current.dom;
    return current;
  };
  const capture = async (action = '', local = false) => {
    const snapshot = local ? 'window.__captureRetained(true)' : 'window.__captureRetained()';
    const current = await page.evaluate(action
      ? `(async () => { ${action}; return ${snapshot}; })()`
      : snapshot);
    if (local) lastBody = null;
    return restoreBody(current);
  };
  const recover = async () => {
    // Standalone regressions need their own baseline and a settled page for
    // the next interaction. Matrix cases already have the frozen snapshot.
    await probeReload(await capture());
    await refresh({ paint: true });
  };
  const requireGeneration = generation => {
    assert.ok(Number.isSafeInteger(generation) && generation > 0, `${stage}: invalid pre-reload page generation ${generation}`);
    return generation;
  };
  const probeReload = async (before, priorGeneration) => {
    expired = fail503 = false;
    const generation = priorGeneration ?? requireGeneration(await page.evaluate('window.__pageGeneration'));
    await refresh({ paint: true });
    assert.deepEqual(await capture(), before, 'all successful feed responses leave the old page frozen');
    // Return before the timer can replace this execution context. Only
    // synchronous readiness polls may span the document change.
    await page.evaluate(`setTimeout(() => { for (const tick of [...window.__probeTimers.values()]) tick(); }, 0)`, { awaitPromise: false });
    try {
      await waitFor(page, `window.__pageGeneration > ${generation} && document.documentElement.dataset.ready === '1' && !document.getElementById('app').hasAttribute('data-last-known')`);
    } catch (error) {
      const last = await page.evaluate(`({ generation: window.__pageGeneration, ready: document.documentElement?.dataset.ready,
        marked: document.getElementById('app')?.hasAttribute('data-last-known'), renders: window.__joedesk?.renders,
        worker: window.__joedesk?.worker?.(), timings: window.__joedesk?.timings?.slice(-10).map(t => t.reason) })`).catch(() => null);
      const diagnostics = { ...last, routingErrors: page.routing?.errors, pageErrors: page.errors?.slice(-3) };
      throw new Error(`${error.message}; last page: ${JSON.stringify(diagnostics)}`, { cause: error });
    }
    assert.equal(await page.evaluate('window.__pageGeneration'), generation + 1, 'validated probe causes exactly one fresh page load');
    return generation + 1;
  };
  const go = async screen => {
    await page.evaluate(`location.hash = '#${screen}'`, { awaitPromise: false });
    const target = screen === 'history' ? 'results' : screen;
    const view = target === 'results' ? ` && !document.getElementById('${screen === 'history' ? 'resultsCurve' : 'resultsSummary'}').hidden` : '';
    await waitFor(page, `document.body.dataset.screen === ${JSON.stringify(target)}${view}`);
    // Disclosures persist in the frozen document. The shared term tip closes.
    if (screen === 'system') return settle("await window.__joedesk.refresh('actions')");
    if (screen === 'desk') return settle(`for (const button of document.querySelectorAll('[data-desk-disclosure][aria-expanded="false"]')) button.click()`);
    if (screen === 'history') return settle("document.getElementById('howCounted').open = true");
    await settle();
  };
  const advance = (ms = 125000) => settle(`
    window.__boardTime += ${ms};
    for (const tick of window.__boardIntervals.values()) tick();
    await ${reads}`);
  const check = async (screen, tag, compareFrozen) => {
    stage = `${tag}: baseline`;
    await go(screen);
    // Clock time is stable until advance() invokes the real page timers.
    const before = await capture('', !compareFrozen);
    const compare = (current, label) => assertSignedOutPage(current,
      current.original === undefined ? before : { ...before, dom: current.original }, label);
    expired = true; stage = `${tag}: expire`;
    // Expire one actual protected read first. Successful sibling reads must
    // not create a newer good render between the baseline and the failure.
    const endpoint = only ?? 'board-settings.json';
    const readName = { 'state.json': 'state', 'history.json': 'history', 'history-continuity.json': 'history', 'results.json': 'results', 'fleet-config.json': 'fleet', 'fleet-config/actions.json': 'actions' }[endpoint];
    const first = readName ? `window.__joedesk.refresh(${JSON.stringify(readName)})`
      : endpoint === 'account-history.json' ? 'window.__joedesk.refreshAccount()'
      : `import('/joe/board-settings.js').then(m => m.refreshBoardSettings())`;
    const frozen = await capture(`await ${first}; await ${reads}`);
    compare(frozen, tag);
    compareFrozen?.(frozen);
    await frozenVisuals(tag);
    await interact();
    compare(await capture(), `${tag}/interactions`);
    fail503 = true; stage = `${tag}: 503 and timers`;
    await advance();
    // Capture before inspecting the labels so the next comparison also
    // catches a mutation during inspection. Only the snapshot is comparable.
    const sample = await page.evaluate(`({
      snapshot: window.__captureRetained(),
      timers: Array.from(document.querySelectorAll('[data-age]')).filter(n => n.getClientRects().length).every(n => getComputedStyle(n, '::after').content.includes('last known')),
      generation: window.__pageGeneration
    })`);
    const paused = restoreBody(sample.snapshot);
    compare(paused, `${tag}/503 and paused timers`);
    assert.equal(sample.timers, true, `${tag}: paused ages show their frozen value plus last known`);
    const priorGeneration = requireGeneration(sample.generation);
    stage = `${tag}: recovery`;
    // The timer inspection is read-only. Compare across it and the successful
    // reads, then verify the new document using the app's own render barrier:
    // __joedesk.refresh() waits for the scheduled render before it resolves.
    const generation = await probeReload(paused, priorGeneration);
    // The new document is already ready. Use its first explicit refresh to
    // prove renders resume. Sample and start the reads in the same page task.
    const recovery = await page.evaluate(`(async () => {
      const { marked, renders } = window.__recoveryState();
      await ${reads};
      const after = window.__recoveryState();
      return { marked: marked || after.marked, resumed: after.renders > renders, generation: window.__pageGeneration };
    })()`);
    assert.equal(recovery.generation, generation, `${tag}: recovery stayed on exactly one fresh page load`);
    assert.equal(recovery.marked, false, `${tag}: authenticated responses recover even with the feed's own failure reason`);
    assert.ok(recovery.resumed, `${tag}: recovery resumes renders`);
    assert.deepEqual(page.errors, [], `${tag}: no render errors`);
    assert.deepEqual(failures, [], 'no routing errors');
    checked++; tags.push(tag);
    if (checked % 100 === 0) console.log(`${checked} complete DOM comparisons passed`);
  };
  const prepareWidth = async view => {
    const { width } = view;
    // The preceding width's invariant leaves its sampled reason/auth shape
    // behind. Start each width with neutral responses, including no reason
    // header that could override fix13's cold feed_not_received body.
    expired = fail503 = false; shape = '401'; reason = only = nonAuthOnly = null;
    await configure(page, { name: String(width), width, height: 1000, mobile: width === 390 }, 'light');
    stage = `${width}: initial navigation`;
    const generation = await page.evaluate('window.__pageGeneration ?? 0');
    const navigation = await page.s('Page.navigate', { url: board.url });
    if (navigation?.errorText) throw new Error(`Page.navigate failed: ${navigation.errorText}`);
    await waitFor(page, `window.__pageGeneration > ${generation} && document.documentElement.dataset.ready === '1'`);
    await refresh({ paint: true });
    await page.evaluate('document.fonts.ready.then(() => true)');
    // Matrix rows start with an explicit refresh. The comparisons worker
    // owns this width's standalone regressions when the subset is split.
    if (view.preamble === false) return;
    stage = `${width}: every feed gates recovery`;
    await go('desk');
    if (width === 390) {
      await page.evaluate(`for (const b of document.querySelectorAll('[data-desk-disclosure="positions"], [data-desk-disclosure="kept"]')) if (b.getAttribute('aria-expanded') === 'true') b.click();`);
      assert.deepEqual(await page.evaluate(`['positions', 'kept'].map(id => document.querySelector('[data-desk-disclosure="' + id + '"]').getAttribute('aria-expanded'))`), ['false', 'false']);
    }
    for (const endpoint of endpoints) {
      stage = `${width}: one feed still 401: ${endpoint}`;
      only = null; expired = true;
      await page.evaluate(`import('/joe/board-settings.js').then(m => m.refreshBoardSettings())`);
      only = endpoint;
      await refresh({ paint: true });
      assert.equal((await capture()).marked, true, `${endpoint} still 401 must keep all frozen marks`);
      await frozenVisuals(stage);
      await recover(); only = null;
    }
    console.log(`fix6: ${width}px collapsed headers and all eight endpoint freezes/probe reloads passed`);
    stage = `${width}: fix13 Results 503 after re-sign-in`;
    await go('desk');
    await page.evaluate(`document.getElementById('acctDetailsBtn').click()`);
    assert.ok(await page.evaluate(`document.querySelector('#tip.on.pinned .acct-details') !== null`));
    expired = true; only = 'state.json';
    await page.evaluate(`window.__joedesk.refresh('state')`);
    assert.equal((await capture()).marked, true, 'state 401 freezes the populated board');
    assert.ok(await page.evaluate(`!document.querySelector('#tip.on') && document.getElementById('acctDetailsBtn').getAttribute('aria-expanded') === 'false'`), 'expiry closes the account tip');
    const priorEquity = f.data.brokerAccount.equity.amount;
    f.data.seq++; f.data.brokerAccount.equity.amount = '29001';
    // recover() asserts exactly one new page generation. Install this before
    // its reload so Results fails from that generation's very first fetch.
    nonAuthOnly = 'results.json';
    await recover();
    assert.deepEqual(await page.evaluate(`({
      signedOut: !document.getElementById('signedOutBanner').hidden,
      inert: document.getElementById('app').hasAttribute('inert'),
      marked: document.getElementById('app').hasAttribute('data-last-known'),
      frozen: document.querySelectorAll('[data-frozen]').length
    })`), { signedOut: false, inert: false, marked: false, frozen: 0 });
    assert.match(await page.evaluate(`document.getElementById('acctValue').textContent`), /29.001/);
    const expanded = await page.evaluate(`document.getElementById('acctDetailsBtn').getAttribute('aria-expanded')`);
    await page.evaluate(`document.getElementById('acctDetailsBtn').click()`); await settle();
    assert.notEqual(await page.evaluate(`document.getElementById('acctDetailsBtn').getAttribute('aria-expanded')`), expanded, 'recovered controls respond to a real click');
    await go('results'); await refresh({ paint: true });
    const resultsFailure = await page.evaluate(`document.querySelector('#rheroL .say').textContent`);
    assert.equal(resultsFailure, 'Results are unavailable: no data received yet.');
    assert.doesNotMatch(resultsFailure, /sign.in/i);
    nonAuthOnly = only = null; f.data.seq++; f.data.brokerAccount.equity.amount = priorEquity;
    await refresh(); await go('desk');
    console.log(`fix13: ${width}px probe reload shows 29001, restores interactions and explains cold Results 503`);
    console.log(`probe reload: ${width}px Results 503 checked; account-history and callback regressions next`);
    stage = `${width}: later non-auth account-history failure shows its honest reason`;
    only = null; expired = true;
    await page.evaluate(`import('/joe/board-settings.js').then(m => m.refreshBoardSettings())`);
    only = 'state.json'; await refresh();
    nonAuthOnly = 'account-history.json';
    await recover();
    assert.match(await page.evaluate(`document.getElementById('acctNote').textContent`), /could not|refresh|failed|update/i);
    nonAuthOnly = only = null; await refresh({ paint: true });
    for (const pendingCopy of [false, true]) {
      stage = `${width}: version copy at freeze, pending=${pendingCopy}`;
      await settle(`window.__watchTimeout(2000);
        window.__clipboardBefore = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => ${pendingCopy ? "new Promise((_, reject) => { window.__lateClipboard = reject; })" : "Promise.resolve()"} } });
        document.querySelector('[data-product-version]').click()`);
      assert.equal(await page.evaluate(`document.querySelector('[data-product-version]').dataset.copyState`), pendingCopy ? 'copying' : 'copied');
      expired = true; await page.evaluate(`import('/joe/board-settings.js').then(m => m.refreshBoardSettings())`);
      const copyFrozen = await capture();
      await settle(pendingCopy ? "window.__lateClipboard(new Error('clipboard failed after sign-out'))" : '');
      assert.deepEqual(await page.evaluate('window.__timeoutState()'), { scheduled: pendingCopy ? 0 : 1, pending: 0, fired: 0 }, stage);
      assert.deepEqual(await capture(), copyFrozen, 'version confirmation timers and clipboard promises cannot mutate the freeze');
      assert.equal(await page.evaluate(`document.querySelector('[data-product-version]').hasAttribute('data-copy-state')`), false);
      await page.evaluate(`if (window.__clipboardBefore) Object.defineProperty(navigator, 'clipboard', window.__clipboardBefore); else delete navigator.clipboard; delete window.__clipboardBefore;`);
      await recover();
    }
    console.log(`probe reload: ${width}px clipboard regressions passed`);
    stage = `${width}: abandoned account-start save refetches before delayed POST`;
    await go('settings');
    await page.evaluate(`document.getElementById('accountStartEdit').click(); document.getElementById('accountStartAmount').value = '200000'; document.getElementById('accountStartDate').value = '2026-01-01'; document.getElementById('accountStartReview').click(); document.getElementById('accountStartConfirmed').click();`);
    const completeSave = await clickForPost('accountStartSave', '/joe/board-settings.json');
    expired = true; await page.evaluate(`window.__joedesk.refresh('state')`);
    const frozenSave = await capture();
    await completeSave(200, { ok: true, ...settingsValue }); await settle();
    assert.deepEqual(await capture(), frozenSave, 'abandoned save cannot update the signed-out document');
    await recover();
    assert.match(await page.evaluate(`document.getElementById('accountStartSummary').textContent`), /200[.]000/);
    settingsValue = { accountStart: { amountEur: 100000, date: '2026-01-01' }, reason: null };
    await refresh({ paint: true });
    // Confirm the native modal/top-layer and long-press reproducers before
    // the matrix; snapshots after expiry retain every data/form property.
    if (width === 390) {
      stage = 'phone: pre-expiry account long press'; await go('desk');
      const touch = await page.evaluate(`(() => { window.__watchTimeout(350); const chart = document.getElementById('acctChart'); chart.scrollIntoView({ block: 'center' }); const r = chart.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...touch, id: 7 }] });
      expired = true; await page.evaluate(`import('/joe/board-settings.js').then(m => m.refreshBoardSettings())`);
      const pending = await capture();
      assert.deepEqual(await page.evaluate('window.__timeoutState()'), { scheduled: 1, pending: 0, fired: 0 }, stage);
      await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      assert.deepEqual(await capture(), pending, 'pre-expiry touch timer and release cannot mutate the frozen chart');
      await recover();
    }
    stage = `${width}: native modal and controls`;
    await go('desk');
    await page.evaluate(`document.getElementById('acctCtl').click(); document.getElementById('diffDlg').showModal();`);
    expired = true; await page.evaluate(`import('/joe/board-settings.js').then(m => m.refreshBoardSettings())`);
    await frozenVisuals(stage);
    const closed = await capture(); await interact(); await settle();
    assert.deepEqual(await capture(), closed, 'closing a native modal/Controls once leaves an inert document');
    await recover();
    stage = `${width}: account-only expiry requires a probe reload`;
    only = 'account-history.json'; expired = true;
    await page.evaluate('window.__joedesk.refreshAccount()');
    assert.equal((await capture()).inert, true);
    await recover(); only = null;
    stage = `${width}: probe reload displays the new account value`;
    await go('desk'); expired = true;
    await page.evaluate(`import('/joe/board-settings.js').then(m => m.refreshBoardSettings())`);
    const amount = f.data.brokerAccount.equity.amount;
    f.data.brokerAccount.equity.amount = '29001'; f.data.seq++;
    await recover();
    assert.match(await page.evaluate(`document.getElementById('acctValue').textContent`), /29.001/);
    f.data.brokerAccount.equity.amount = amount; f.data.seq++;
    await refresh({ paint: true });
    stage = `${width}: latest frozen address`;
    expired = true; await page.evaluate(`import('/joe/board-settings.js').then(m => m.refreshBoardSettings())`);
    await page.evaluate(`location.hash = '#history';`); await settle();
    await page.evaluate(`location.hash = '#results';`); await settle();
    await recover();
    assert.equal(await page.evaluate('document.body.dataset.screen'), 'results');
    assert.equal(await page.evaluate("document.getElementById('resultsSummary').hidden"), false);
    if (width > 700) for (const auth of ['401', 'opaque redirect', 'HTML']) {
      stage = `fleet submission/${auth}`; await go('settings');
      await page.evaluate(`document.getElementById('reviewBtn').click(); document.getElementById('diffReviewed').click(); document.getElementById('diffConfirm').click();`);
      assert.equal(await page.evaluate('document.getElementById("sendBtn").disabled'), false);
      const send = await clickForPost('sendBtn', '/joe/fleet-config/propagate'), sending = await capture();
      if (auth === '401') await send(401, '{}');
      else if (auth === 'HTML') await send(200, '<form>Sign in</form>');
      else await send(302, '', [{ name: 'Location', value: 'https://sso.example.invalid/sign_in' }]);
      await waitFor(page, "document.getElementById('app').hasAttribute('data-last-known')");
      assertSignedOutPage(await capture(), sending, stage);
      await recover();
    }
    stage = `${width}: manual Reload control`;
    expired = true; only = null;
    await page.evaluate(`window.__joedesk.refresh('state')`);
    const manualGeneration = await page.evaluate('window.__pageGeneration');
    // On a cold, still-expired reload, make sign-out race all three worker
    // reads deterministically. Require Chrome to confirm each cancellation.
    const waiting = new Set(['history.json', 'history-continuity.json', 'results.json']);
    const pending = new Map(), aborted = Promise.withResolvers();
    reloadReads = { waiting, pending, ready: Promise.withResolvers() };
    const onCancel = m => {
      if (m.method !== 'Network.loadingFailed' || !page.owns(m.sessionId) || !m.params.canceled || m.params.errorText !== 'net::ERR_ABORTED') return;
      if (pending.delete(m.params.requestId) && !waiting.size && !pending.size) aborted.resolve();
    };
    browser.on(onCancel);
    let timeout;
    try {
      await page.evaluate(`setTimeout(() => document.querySelector('[data-sign-in-reload]').click(), 0)`, { awaitPromise: false });
      await waitFor(page, `window.__pageGeneration > ${manualGeneration} && document.documentElement.dataset.ready === '1' && document.getElementById('app').hasAttribute('data-last-known')`);
      assert.equal(await page.evaluate('window.__pageGeneration'), manualGeneration + 1, 'manual Reload causes exactly one fresh page load');
      await Promise.race([aborted.promise, new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`Worker reads not canceled: ${[...pending.values()]}`)), 5000);
      })]);
    } finally {
      clearTimeout(timeout);
      browser.off(onCancel);
      reloadReads = null;
    }
    await recover();
    assert.deepEqual(failures, [], `${stage}: no routing errors`);
  };
  for (const view of plan.views) {
    const { width } = view;
    await prepareWidth(view);
    for (const { shape: auth, reasons: plannedReasons } of view.matrix) {
      shape = auth; only = null;
      for (const failureReason of plannedReasons) {
        // check() goes to the target screen and settles before its baseline.
        reason = failureReason; await refresh();
        for (const screen of plan.screens) await check(screen, `${width}/${auth}/${failureReason}/${screen}`);
      }
      console.log(`signed-out DOM: ${width}px / ${auth}: ${plannedReasons.length} reason/warm variants, all pages, 503, timer freeze, minute-boundary checks and recovery`);
    }
    // Opaque redirects in isolation on every transport (including real
    // history/results/account workers and the continuity sidecar).
    shape = 'opaqueredirect'; reason = null;
    for (const { endpoint, screen } of view.opaque) { only = endpoint; await check(screen, `${width}/opaque-only/${endpoint}/${screen}`); }
    const reference = new Map();
    for (const sample of view.invariant) {
      shape = sample.shape; reason = view.sampledReason; only = null;
      stage = `${width}/${shape}/${reason}/${sample.screen}: cross-shape DOM invariant`;
      await go('desk');
      const generation = await page.evaluate('window.__pageGeneration');
      await page.s('Page.reload');
      await waitFor(page, `window.__pageGeneration > ${generation} && document.documentElement.dataset.ready === '1'`);
      await refresh({ paint: true });
      await page.evaluate('document.fonts.ready.then(() => true)');
      await check(sample.screen, stage, frozen => {
        if (reference.has(sample.screen)) assert.deepEqual(frozen, reference.get(sample.screen), `${width}/${reason}/${sample.screen}: signed-out DOM must be identical across native auth shapes (${shape})`);
        else reference.set(sample.screen, frozen);
      });
    }
  }
  assert.equal(checked, plan.caseCount, `${plan.mode}: executed every planned signed-out case`);
  assert.equal(page.routing.errors, 0, 'all page and worker request interception was installed');
  assert.deepEqual(tags, signedOutCaseTags(plan), `${plan.mode}: executed exactly the planned signed-out cases in order`);
  // A shard sees only its own auth shapes; the parallel runner checks the union.
  if (!options.shard) assertSignedOutTransportCoverage(visited, nativeShapes, endpoints);
} catch (error) {
  console.error(`Failed at ${stage}${parentPort ? ` (${workerData.width}px ${workerData.part})` : ''}: ${error?.message ?? error}`);
  if (failures.length) console.error('Signed-out interception errors:', failures);
  errors.push(error);
} finally {
  for (const resource of [browser, sharedURL ? null : board]) {
    try { await resource?.close(); } catch (error) { errors.push(error); }
  }
}
if (errors.length === 1) throw errors[0];
if (errors.length) throw new AggregateError(errors, `Signed-out browser failures at ${stage}`);
console.log(sharedURL ? 'Owned browser closed' : 'Owned browser and synthetic fixture server closed');
if (options.shard) writeFileSync(options.report, JSON.stringify({ schema: 'joedesk.signed-out-shard.v1',
  shard: `${options.shard.index}/${options.shard.count}`, caseCount: checked, tags, visited: [...visited].sort() }), { mode: 0o600, flag: 'wx' });
console.log(`${checked} signed-out browser cases passed; ${options.shard ? `shard ${options.shard.index}/${options.shard.count}, transport coverage merged across shards` : 'all native auth shapes exercised on every transport'}`);
if (parentPort) parentPort.postMessage(tags);
