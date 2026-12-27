// Render complete page entry points into the real index.html preview DOM.
// Assertions consume only the resulting document, never presentation helpers.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { once } from 'node:events';
import { availableParallelism } from 'node:os';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { builders, findId, htmlDocument } from './fixtures/preview-dom.mjs';
import { reasons, authShapes, widths, screens, pageFixture, dirtyPreview, authResponse, renderedSnapshot, assertSignedOutPage, retainedDocument, blame } from './fixtures/signed-out-cases.mjs';
import { freshPageSession } from './fixtures/board-session.mjs';
const { boardSession } = await import('../public/joe/transport.js');
const { createBoardFreeze } = await import('../public/joe/presentation.js');
const { history: accountHistory } = await import('./fixtures/account-fixtures.mjs');
const { createFeed } = await import('../public/joe/feed.js');
const { createObservedEvents } = await import('../public/joe/events.js');
const D = await builders('desk.js', []);
const A = await builders('account.js', ['store', 'last']);
A.store.next = Infinity;
const H = await builders('history.js', []);
const R = await import('../public/joe/results.js');
const { boardHealthPresentation } = await import('../public/joe/health.js');
const { addTerms } = await import('../public/joe/ui.js');
const M = await import('../public/joe/settings-model.js');
const { forgetChartMemory } = await import('../public/joe/chart.js');
const { refreshBoardSettings } = await import('../public/joe/board-settings.js');

// The preview DOM has no layout engine: model the shell's CSS visibility;
// Chrome repeats the same oracle with getComputedStyle/getClientRects.
function visible(node, width) {
  if (!node) return false;
  {
    const n = node;
    // The preview classList reparses the attribute on every contains().
    const c = new Set((n.getAttribute('class') ?? '').match(/[^\t\n\f\r ]+/g));
    if (n.hidden || ['head', 'style', 'script', 'symbol', 'noscript'].includes(n.tagName) || n.tagName === 'dialog' && !n.hasAttribute('open')) return false;
    if (c.has('editbar') && n.closest('body').dataset.screen === 'system') return false;
    if (c.has('screen') && !c.has('on') || c.has('pop') && !c.has('on')) return false;
    if (c.has('cash-sizing') || c.has('rt-sizing') || c.has('vh') || c.has('f-saved') && !c.has('on')) return false;
    if (width <= 700 && c.has('dsk') || width > 700 && c.has('phone-only')) return false;
    if (width <= 480 && (c.has('c-px') || c.has('market-suffix'))) return false;
    if (width > 480 && c.has('phone-primary-note')) return false;
    if (width <= 480 && c.has('primary-caption') && n.closest('.since-primary')) return false;
    if (['say-size', 'cmp-size', 'bt', 'ctip', 'tip'].some(name => c.has(name))) return false;
    if (n.hasAttribute('aria-hidden') && (n.parentElement?.classList.contains('step-label') || n.parentElement?.id === 'calTitle')) return false;
    if (width <= 480 && c.has('acct-wide') || width > 480 && c.has('acct-narrow')) return false;
    if (width > 1100 && c.has('bottom-nav')) return false;
  }
  return true;
}
// Build a short-lived index for one synchronous, read-only snapshot. The
// preview DOM otherwise walks the whole tree once per ID and once per class
// in each selector list. Rebuild after every interaction, even when frozen.
function snapshotDocument(doc, elements = doc.querySelectorAll('*')) {
  const ids = new Map(), classes = new Map(), dialogs = [], frozen = [];
  for (const node of elements) {
    if (node.tagName === 'dialog' && node.hasAttribute('open')) dialogs.push(node);
    if (node.hasAttribute('data-frozen')) frozen.push(node);
    const id = node.id;
    if (id && !ids.has(id)) ids.set(id, node);
    const names = node.getAttribute('class');
    if (!names) continue;
    for (const name of names.split(/\s+/)) {
      if (!classes.has(name)) classes.set(name, []);
      classes.get(name).push(node);
    }
  }
  return {
    body: doc.body,
    getElementById: id => ids.get(id) ?? null,
    querySelectorAll(selector) {
      if (selector === '*') return elements;
      if (selector === 'dialog[open]') return dialogs;
      if (selector === '[data-frozen]') return frozen;
      // Preserve the preview DOM's selector-list order and deduplication.
      if (!/^#app \.[\w-]+(?:, #app \.[\w-]+)*$/.test(selector)) return doc.querySelectorAll(selector);
      const matches = selector.split(', ').flatMap(part => classes.get(part.slice('#app .'.length)) ?? []);
      return [...new Set(matches)].filter(node => node.parentElement?.closest('#app'));
    },
  };
}

function snapshot(doc, width) {
  const visibility = new Map(), texts = new Map();
  const shown = n => { if (!visibility.has(n)) visibility.set(n, Boolean(n) && (!n.parentElement || shown(n.parentElement)) && visible(n, width)); return visibility.get(n); };
  const text = node => {
    if (!texts.has(node)) texts.set(node, !shown(node) ? '' : node.children.map(n => typeof n === 'string' ? n.replace(/&nbsp;/g, '\u00a0') : text(n)).join(' '));
    return texts.get(node);
  };
  text(doc);
  const elements = doc.querySelectorAll('*');
  for (const n of elements) Object.defineProperty(n, 'innerText', { configurable: true, value: texts.get(n) ?? '' });
  return renderedSnapshot(snapshotDocument(doc, elements), shown);
}
const indexHtml = readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8');
const hashesURL = new URL('./fixtures/presentation-pages-non-auth.json', import.meta.url);
let settings, hashes;
const expectedHashes = () => hashes ??= JSON.parse(readFileSync(hashesURL));

// Each isolate has the same wire inputs throughout. Every read still gets a
// new Response, and every preview owns its feed, event log and live document.
const f = pageFixture(), history = accountHistory();
const bodies = new Map(Object.entries({
  'board-settings.json': { accountStart: { amountEur: 100000, date: '2026-01-01' }, reason: null },
  'state.json': { serverNow: f.data.receivedAt, feeds: { data: { value: f.data } }, panels: {} },
  'fleet-config/actions.json': { schema: 'inspr.joe.fleet-config.actions.v1', entries: [] },
  'fleet-config.json': f['fleet-config'], 'account-history.json': history,
  'history.json': f.history, 'history-continuity.json': f.history, 'results.json': f.results,
}).map(([path, value]) => [path, JSON.stringify(value)]));
const prior = structuredClone(f.data), observed = structuredClone(f.data);
prior.generatedAt = new Date(Date.parse(f.data.generatedAt) - 1000).toISOString();
for (const desk of prior.desks) { desk.action = 'Working'; desk.issues = []; desk.learning = null; }
observed.desks[0].issues = [blame];

async function preview(t, width, shape = '401', populated = true, { html = indexHtml } = {}) {
  // Thousands of in-memory page cases otherwise chain only microtasks. Give
  // the test runner's reporter and pipe backpressure a turn between cases.
  await nextTurn();
  const cleanup = [];
  const close = () => {
    const failures = [];
    while (cleanup.length) {
      try { cleanup.pop()(); } catch (error) { failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures, 'Signed-out preview cleanup failed');
  };
  t?.after(close);
  try { return { ...await openPreview(width, shape, populated, html, cleanup), close }; }
  catch (error) {
    try { close(); }
    catch (failure) { throw new AggregateError([error, failure], 'Signed-out preview setup and cleanup failed'); }
    throw error;
  }
}

async function openPreview(width, shape, populated, html, cleanup) {
  cleanup.push(freshPageSession());
  const controls = { ...R.RS };
  cleanup.push(() => { Object.assign(R.RS, controls); R.forgetResults(); });
  Object.assign(R.RS, { period: 'week', anchor: null, sel: null, desk: 'all', cal: null, moved: false });
  R.forgetResults();
  const old = Object.fromEntries(['document', 'matchMedia', 'localStorage', 'innerHeight', 'scrollY', 'CSS', 'window', 'navigator', 'fetch', 'addEventListener', 'removeEventListener'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  cleanup.push(() => {
    for (const [key, descriptor] of Object.entries(old)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const doc = htmlDocument(html);
  doc.getElementById = id => findId(doc, String(id));
  if (!populated) {
    // The historical oracle includes the Mac chart hint (⌘ rather than Ctrl).
    // Fix its platform input too; every word remains in the exact comparison.
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { platform: 'MacIntel' } });
    // The non-auth oracle was captured from a941776, including this footer.
    // Fix release metadata as a harness input, like the feed timestamps:
    // JOED-174's later coordinate changed every hash, regardless of TZ.
    // Keep the version element and all of its surrounding copy in the oracle.
    const version = doc.getElementById('appVersion');
    version.textContent = '261030154842.0.0';
    version.setAttribute('data-product-version', '261030154842.0.0');
  }
  doc.documentElement = doc.querySelector('html'); doc.body = doc.querySelector('body');
  globalThis.document = doc;
  globalThis.CSS = { escape: text => text };
  globalThis.innerHeight = 900; globalThis.scrollY = 0;
  // Settings listens for the page being left while it holds a draft.
  globalThis.addEventListener = globalThis.removeEventListener = () => {};
  globalThis.matchMedia = query => ({ matches: /prefers-reduced-motion/.test(query) || [...query.matchAll(/max-width: (\d+)px/g)].some(m => width <= Number(m[1])) });
  globalThis.localStorage = { getItem: key => key.includes('preview') ? dirtyPreview(f['fleet-config']) : null, setItem() {}, removeItem() {} };
  globalThis.window = { localStorage: globalThis.localStorage };
  forgetChartMemory(); cleanup.push(forgetChartMemory);
  let refused = false, failed503 = false, pendingPost = null;
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST' && pendingPost) return pendingPost;
    const path = String(url).replace(/^(?:\.\/|\/joe\/)/, '');
    if (failed503) return new Response('{}', { status: 503 });
    if (refused) return authResponse(shape);
    if (!bodies.has(path)) throw new Error(`Unknown preview request: ${path}`);
    return new Response(bodies.get(path), { headers: { 'X-Joe-Received-At': f.data.receivedAt } });
  };
  // Load Settings after the first document is installed. Reuse the same
  // module without rebuilding its data URL, resetting it for each document.
  const S = settings ??= await builders('settings.js', ['buildSkeleton', 'reviewAccountStart', 'saveAccountStart'], 'signed-out-pages', `
export function resetPreview() {
  state = M.editState(); restored = false; fieldsKey = lastCtx = pinnedSec = lastNote = null;
  gateStep = 1; accountReview = null; accountBusy = false;
  accountSaveGeneration = 0; accountSaveAbandoned = false;
  clearTimeout(toast.timer);
}`);
  S.resetPreview();
  addTerms(M.FIELD_TERMS);
  S.buildSkeleton();
  doc.getElementById('acctHero').innerHTML = A.accountSkeleton();
  const feed = createFeed(() => {}, () => {}, '', { actionsWanted: () => true, session: boardSession });
  cleanup.push(feed.stop);
  const freeze = createBoardFreeze(doc, boardSession);
  cleanup.push(freeze.stop, () => { A.forgetAccountHistory(); A.store.next = Infinity; });
  A.forgetAccountHistory(); A.store.next = Infinity;
  Object.assign(A.AS, { range: '1M', view: null, follow: true, full: null, shown: null });
  Object.assign(A.last, { key: null, ctx: null, series: null, drawn: null });
  if (populated) {
    assert.ok(A.useAccountHistory(history));
    Object.assign(doc.getElementById('acctChart'), { clientWidth: width === 390 ? 330 : 900, clientHeight: 230 });
  }
  await feed.refresh(); await refreshBoardSettings();
  // Non-auth snapshots reuse this preview for every reason and screen. Keep
  // the initial selection so a slow run cannot age the feed past 60 seconds.
  const snapshotSelection = populated ? null : feed.select();
  const events = createObservedEvents(null);
  events.observe(prior); events.observe(observed);
  // Positions start open. Include all the other disclosures at both widths.
  for (const id of ['j', 'joe', 'joel', 'account', 'whole', 'kept', 'chart']) {
    D.toggleDeskDisclosure(id);
    cleanup.push(() => D.toggleDeskDisclosure(id));
  }
  let renders = 0;
  const render = (ctx, screen) => {
    if (freeze.sync()) return;
    renders++;
    const page = screen === 'history' ? 'results' : screen;
    for (const n of doc.querySelectorAll('.screen')) n.classList.toggle('on', n.id === `scr-${page}`);
    doc.body.dataset.screen = page;
    if (page === 'results') R.showResultsView(screen === 'history');
    const health = boardHealthPresentation(ctx.states, ctx.feeds, ctx.now), head = D.headerHealth(ctx, health);
    doc.getElementById('hdrHealth').innerHTML = head.html;
    doc.getElementById('hdrHealth').setAttribute('aria-label', head.label);
    doc.getElementById('hdrHealth').title = head.title ?? '';
    doc.getElementById('statusAlertText').textContent = head.alert;
    doc.getElementById('statusAlert').setAttribute('aria-hidden', 'false');
    if (screen === 'desk') {
      // The preview parser retains whitespace text nodes; browser .children
      // contains only elements (the renderer uses it to preserve card order).
      const grid = doc.querySelector('.desk-grid'); grid.children = grid.children.filter(n => typeof n !== 'string');
      A.renderAccount(ctx); D.renderDesk(ctx);
    } else if (screen === 'history') H.renderHistory(ctx);
    else if (screen === 'results') { R.forgetResults(); R.renderResults(ctx); }
    else S.renderSettings(ctx);
    freeze.rendered(ctx.now);
    return populated ? undefined : snapshot(doc, width);
  };
  const context = reason => {
    const selected = snapshotSelection ?? feed.select();
    const ctx = { ...selected, now: new Date(Date.parse(f.data.receivedAt) + 75000).toISOString(), feeds: structuredClone(selected.feeds), states: structuredClone(selected.states), events };
    for (const cell of Object.values(ctx.states)) if (cell && typeof cell === 'object') Object.assign(cell, reason ? { reason, state: 'broken', ageSeconds: 125 } : {});
    for (const item of Object.values(ctx.feeds)) if (item) item.reason = reason;
    for (const key of ['positions', 'kept']) for (const row of ctx.states[key]?.value ?? []) row.reasons = Object.fromEntries(['quantity', 'mark', 'marketValue', 'openPnl', 'dayPnl'].map(k => [k, reason]));
    ctx.actions = { entries: [], reason };
    return ctx;
  };
  return { doc, render, context, settings: S, renders: () => renders,
    deferPost() { let resolve; pendingPost = new Promise(done => { resolve = done; }); return resolve; },
    capture: () => retainedDocument(snapshotDocument(doc)),
    async signOut() { refused = true; await feed.refresh(); await refreshBoardSettings(); },
    async fail503() { failed503 = true; await feed.refresh(); await refreshBoardSettings(); },
    async recover() { refused = failed503 = false; await feed.refresh(); await refreshBoardSettings(); } };
}

async function runPageMatrix(width, shape, reasonCases = [null, ...reasons], pageScreens = screens, afterCase = () => {}) {
  let completed = 0;
  for (const reason of reasonCases) for (const screen of pageScreens) {
    const p = await preview(null, width, shape);
    try {
      p.render(p.context(reason), screen);
      const before = p.capture(), count = p.renders(), tag = `${width}/${shape}/${reason}/${screen}`;
      if (shape === 'followed cross-origin redirect') {
        // A followed response is outside the requested origin. Fix14 requires
        // NO_EVIDENCE: it neither expires a signed-in board nor proves re-sign-in.
        await p.signOut();
        assert.equal(boardSession.signedOut(), false, `${tag}: an untrusted origin supplies no auth refusal`);
        assert.equal(p.capture().marked, false);
        boardSession.observe('/joe/state.json', { auth: true });
        await p.signOut();
        assertSignedOutPage(p.capture(), before, `${tag}: redirects alone cannot prove sign-in`);
        await p.fail503();
        assertSignedOutPage(p.capture(), before, `${tag}: 503 alone cannot prove sign-in`);
        await p.recover();
        assertSignedOutPage(p.capture(), before, `${tag}: even valid responses cannot reopen this document`);
      } else {
        await p.signOut();
        const after = p.capture();
        assertSignedOutPage(after, before, tag);
        const changed = p.context('refresh_failed');
        changed.now = new Date(Date.parse(changed.now) + 125000).toISOString();
        p.render(changed, screen);
        assert.deepEqual(p.capture(), after, `${tag}: time and changed state cannot re-render`);
        await p.fail503();
        assertSignedOutPage(p.capture(), before, `${tag}/503`);
        assert.equal(p.renders(), count, `${tag}: no failed render`);
        await p.recover();
        assertSignedOutPage(p.capture(), before, `${tag}: all-200 never unfreezes`);
        assert.equal(p.renders(), count, `${tag}: successful responses cannot render in place`);
      }
    } finally { p.close(); }
    afterCase();
    completed++;
  }
  return completed;
}

// Each group mutates browser globals and module singletons. Give it its own
// isolate when running concurrently, leaving a CPU for the other UI file.
const concurrency = Math.max(1, Math.min(4, availableParallelism() - 1));
async function runGroup(width, shape) {
  if (concurrency === 1) return runPageMatrix(width, shape);
  const worker = new Worker(new URL(import.meta.url), { workerData: { pageMatrix: { width, shape } } });
  let completed;
  worker.once('message', count => { completed = count; });
  const [code] = await once(worker, 'exit');
  assert.equal(code, 0, 'page matrix worker failed');
  return completed;
}

if (workerData?.pageMatrix) {
  const { width, shape } = workerData.pageMatrix;
  parentPort.postMessage(await runPageMatrix(width, shape));
} else {
  await import('./preview-dom-speed.mjs');

  test('a failed preview setup restores the session, globals and Results selection immediately', async () => {
    const session = boardSession.signedOut, selection = { ...R.RS };
    const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    await assert.rejects(preview(null, 390, '401', false, { html: '<body></body>' }), /textContent/);
    assert.equal(boardSession.signedOut, session);
    assert.deepEqual(R.RS, selection);
    assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, 'navigator'), navigator);
  });

  test('indexed preview captures agree with live queries across renders, expiry and replacement', async t => {
    const p = await preview(t, 390);
    const check = () => assert.deepEqual(p.capture(), retainedDocument(p.doc));
    p.render(p.context(null), 'desk');
    check();
    await p.signOut();
    check();
    const host = p.doc.getElementById('acctHero');
    host.innerHTML = '<div id="inserted" class="live-dot sec-head sec-h">late</div>';
    const inserted = p.doc.getElementById('inserted');
    check();
    host.innerHTML = '<span id="inserted" class="sec-head sec-head">changed</span>';
    assert.notEqual(p.doc.getElementById('inserted'), inserted);
    check();
    host.insertAdjacentHTML('afterbegin', '<dialog id="inserted" open data-frozen></dialog><div open></div>');
    const dialog = p.doc.getElementById('inserted');
    assert.equal(dialog.tagName, 'dialog');
    check();
    dialog.removeAttribute('open');
    dialog.removeAttribute('data-frozen');
    check();
  });

  test('JOED-181: signed-out matrix loop gives progress callbacks a turn for every case', async t => {
    // Execute a small slice of the actual exhaustive loop, including all of its
    // retained-document assertions. Check between cases, not just in preview().
    let turns = 0, previous = 0, cases = 0, report;
    const progress = () => { turns++; report = setImmediate(progress); };
    report = setImmediate(progress);
    t.after(() => clearImmediate(report));
    const afterCase = () => {
      cases++;
      assert.ok(turns > previous, `matrix case ${cases}: matrix must yield to the event loop, not just to promises`);
      previous = turns;
    };
    await runPageMatrix(390, '401', [null], ['desk', 'settings'], afterCase);
    await runPageMatrix(1440, 'followed cross-origin redirect', [null], ['desk', 'settings'], afterCase);
    assert.equal(cases, 4, 'both matrix branches must execute their two-case slice');
  });

  // Every earlier reproducer now exercises the same structural invariant; these
  // names retain the review history, with populated account history and dirty fields.
  const reproducers = [
    ['fix1 hero caption age', 'desk'], ['fix1 missing cells and shared hero copy', 'desk'],
    ['fix1 retained card captions', 'desk'], ['fix2 Positions and kept gateway-dead', 'desk'],
    ['fix2 Check-in and Results compact warnings', 'desk'], ['fix2 account-start auth failure', 'settings'],
    ['fix2 whole-account and Cash accessible names', 'desk'], ['fix2 row-only diagnostics', 'desk'],
    ['fix2 cold History size-limit before 401', 'history'], ['fix2 memoized views', 'results'],
    ['fix3 displayed Cash amount', 'desk'], ['fix3 derived Desk amounts and Since start', 'desk'],
    ['fix3 retained holdings in account strip', 'desk'], ['fix3 System Cash', 'system'],
    ['fix3 dirty Settings caption and saved control descriptions', 'settings'],
    ['fix3 desk action', 'desk'], ['fix3 desk learning', 'desk'], ['fix3 observed History issues', 'history'],
    ['fix3 review retained session bars including amounts and CSS off state', 'desk'],
    ['fix3 review retained position count', 'desk'], ['fix3 review populated account range amount percentage and 1M', 'desk'],
    ['fix3 review 503 after 401 retains account-start comparison', 'desk'],
    ['fix3 review phone blocked-learning disclosure retains content', 'desk'],
    ['fix3 review kept-holdings aggregate worth', 'desk'],
    ['fix3 review Vienna minute and market countdown boundary', 'desk'],
    ['fix3 review independent opaque redirects on all transports', 'history'],
  ];
  for (const [name, screen] of reproducers) test(`JOED-173 fix4 reproducer: ${name}`, async t => {
    const p = await preview(t, name.includes('phone') ? 390 : 1440, name.includes('opaque') ? 'opaqueredirect' : '401');
    const ctx = p.context(name.includes('cold') ? 'history_size_limit' : name.includes('gateway-dead') ? 'gateway_down' : null);
    if (name.includes('cold')) { ctx.states.history.value = null; ctx.feeds.history.value = null; }
    ctx.now = '2026-10-14T17:43:59.000Z';
    p.render(ctx, screen);
    const before = p.capture(), count = p.renders();
    if (name.includes('range')) {
      const text = p.doc.getElementById('acctChange').textContent;
      assert.match(text, /1M/); assert.match(text, /1.800,00/); assert.match(text, /6,87.*%/);
    }
    if (name.includes('session bars')) {
      assert.ok(p.doc.querySelector('#desk-j .bars .today .bl'), 'the retained Today bar starts with its amount');
      assert.ok(!p.doc.querySelector('#desk-j .sessions')?.classList.contains('off'), 'session bars start visible');
    }
    if (name.includes('position count')) assert.match(p.doc.getElementById('desk-j').textContent, /1\sposition/);
    if (name.includes('aggregate worth')) assert.match(p.doc.getElementById('kept').textContent, /600,00.*200,00/);
    if (name.includes('account-start comparison')) assert.match(p.doc.getElementById('acctSub').textContent, /72.000,00.*72,00/);
    await p.signOut();
    p.render({ ...ctx, now: '2026-10-14T17:44:01.000Z' }, screen);
    assertSignedOutPage(p.capture(), before, name);
    await p.fail503();
    p.render(p.context('refresh_failed'), screen);
    assertSignedOutPage(p.capture(), before, `${name}/503 after 401`);
    assert.equal(p.renders(), count, 'no renderer runs on auth failure or subsequent 503');
  });

  describe('Signed-out pages', { concurrency }, () => {
    for (const width of widths) for (const shape of authShapes) test(`JOED-173 fix4 entire document: ${width}px / ${shape} / every reason and page`, async () => {
      assert.equal(await runGroup(width, shape), (1 + reasons.length) * screens.length, 'every reason and screen completed');
    });
  });

  test('JOED-173 fix4 pending account-start save cannot change the frozen draft or comparison', async t => {
    const p = await preview(t, 1440);
    p.render(p.context(null), 'settings');
    p.doc.getElementById('accountStartAmount').value = '100001';
    p.doc.getElementById('accountStartDate').value = '2026-01-01';
    p.doc.getElementById('accountStartClear').checked = false;
    p.doc.getElementById('accountStartConfirmed').focus = () => {};
    p.settings.reviewAccountStart();
    p.doc.getElementById('accountStartConfirmed').checked = true;
    const complete = p.deferPost();
    const save = p.settings.saveAccountStart({ preventDefault() {} });
    const before = p.capture();
    await p.signOut(); complete(authResponse('401')); await save;
    assertSignedOutPage(p.capture(), before, 'pending save receives auth failure');
  });

  test('JOED-173 fix4 a toast timeout cannot erase retained visible text while signed out', async t => {
    const p = await preview(t, 1440);
    p.render(p.context(null), 'settings');
    t.mock.timers.enable({ apis: ['setTimeout'] });
    p.settings.toast('Synthetic saved draft notice'); const before = p.capture();
    await p.signOut(); t.mock.timers.tick(10000);
    assertSignedOutPage(p.capture(), before, 'toast timer');
    await p.recover();
    assertSignedOutPage(p.capture(), before, 'successful feed responses cannot dismiss the frozen toast');
  });

  test('JOED-173 fix4 oracle rejects arbitrary added copy and every dropped element or form value', async t => {
    const p = await preview(t, 1440);
    p.render(p.context(null), 'settings'); const before = p.capture(); await p.signOut();
    for (const copy of ['not exact', 'updates are stuck', 'Learning blocked', 'totally new leak']) {
      const node = p.doc.getElementById('setSub'), children = node.children;
      node.textContent += copy;
      assert.throws(() => assertSignedOutPage(p.capture(), before, copy));
      node.children = children;
    }
    const input = p.doc.querySelector('input'), value = input.value;
    input.value = 'changed'; assert.throws(() => assertSignedOutPage(p.capture(), before, 'input value')); input.value = value;
    const valueNode = p.doc.getElementById('accountStartSummary'), children = valueNode.children;
    valueNode.textContent = ''; assert.throws(() => assertSignedOutPage(p.capture(), before, 'lost comparison')); valueNode.children = children;
    assertSignedOutPage(p.capture(), before, 'restored');
  });

  test('JOED-173 fix11 snapshot: release coordinates are fixed inputs, with footer copy still compared', async t => {
    const version = htmlDocument(indexHtml).getElementById('appVersion').getAttribute('data-product-version');
    const before = await preview(t, 390, '401', false);
    const expected = before.render(before.context('gateway_down'), 'desk');
    before.close();
    const released = await preview(t, 390, '401', false, { html: indexHtml.replaceAll(version, '261031052151.0.0') });
    const actual = released.render(released.context('gateway_down'), 'desk');
    assert.deepEqual(actual, expected, 'a release coordinate cannot change the historical page oracle');
    assert.match(actual.copy, /Version 261030154842\.0\.0/);
    assert.equal(createHash('sha256').update(JSON.stringify(actual)).digest('hex'), expectedHashes()['390/gateway_down/desk']);
    released.doc.getElementById('versionMode').setAttribute('aria-label', 'Changed footer copy');
    assert.notDeepEqual(snapshot(released.doc, 390), expected, 'footer labels remain part of the exact comparison');
  });

  test('JOED-173 fix12 snapshot: host platform is a fixed input, with chart modifier copy still compared', async t => {
    const old = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    t.after(() => { if (old) Object.defineProperty(globalThis, 'navigator', old); else delete globalThis.navigator; });
    for (const platform of ['Linux x86_64', 'MacIntel']) {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { platform } });
      const p = await preview(t, 390, '401', false);
      const rendered = p.render(p.context('gateway_down'), 'desk');
      assert.match(rendered.regions.acctHero, /⌘ \+ scroll to zoom/);
      const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
      assert.equal(hash(rendered), expectedHashes()['390/gateway_down/desk'], platform);
      p.doc.querySelector('#acctNote .mod-key').textContent = 'Ctrl';
      assert.notEqual(hash(snapshot(p.doc, 390)), hash(rendered), 'the chart modifier remains part of the oracle');
      p.close();
      assert.equal(globalThis.navigator.platform, platform, 'the historical fixture restores its host input');
    }
  });

  test('JOED-173 snapshot: a slow render cannot age the non-auth feed', async t => {
    let elapsed = 0;
    t.mock.method(performance, 'now', () => elapsed);
    const p = await preview(t, 390, '401', false);
    elapsed = 60_000;
    const rendered = p.render(p.context('gateway_down'), 'desk');
    assert.equal(createHash('sha256').update(JSON.stringify(rendered)).digest('hex'), expectedHashes()['390/gateway_down/desk']);
  });

  test('JOED-173 fix3 snapshot: complete non-auth pages keep exact text, labels and titles', async t => {
    const output = {};
    for (const width of widths) {
      const p = await preview(t, width, '401', false);
      for (const reason of reasons.filter(r => r !== 'auth_required')) for (const screen of screens) {
        const rendered = p.render(p.context(reason), screen);
        output[`${width}/${reason}/${screen}`] = createHash('sha256').update(JSON.stringify(rendered)).digest('hex');
      }
      p.close();
    }
    if (process.argv.includes('--capture-pages-non-auth')) writeFileSync(hashesURL, JSON.stringify(output, null, 2) + '\n');
    else assert.deepEqual(output, expectedHashes(), 'exact rendered pages including the Settings and System split');
  });
}
