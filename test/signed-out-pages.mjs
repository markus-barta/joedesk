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
  const ids = new Map(), dialogs = [], frozen = [];
  // Only retainedDocument's motion and header selectors need class lists.
  const classes = new Map([
    ['dot-live', []], ['live-dot', []], ['draw-in', []], ['fade-in', []],
    ['sec-h', []], ['sec-head', []], ['scr-h', []], ['desk-disclosure', []],
  ]);
  // Match whole tokens using the preview selector engine's /\s+/ boundaries.
  const tokens = new RegExp('(?<!\\S)(?:' + [...classes.keys()].join('|') + ')(?!\\S)', 'g');
  for (const node of elements) {
    const attrs = node.attributes;
    if (node.tagName === 'dialog' && attrs.open != null) dialogs.push(node);
    if (attrs['data-frozen'] != null) frozen.push(node);
    const id = attrs.id;
    if (id && !ids.has(id)) ids.set(id, node);
    const names = attrs.class?.match(tokens);
    if (names) for (const name of names) classes.get(name).push(node);
  }
  return {
    body: doc.body,
    getElementById: id => ids.get(id) ?? null,
    querySelectorAll(selector) {
      if (selector === '*') return elements;
      if (selector === 'dialog[open]') return dialogs;
      if (selector === '[data-frozen]') return frozen;
      // Preserve the preview DOM's selector-list order and deduplication.
      const matches = new Set(), prefix = '#app .';
      for (const part of selector.split(', ')) {
        const nodes = part.startsWith(prefix) && classes.get(part.slice(prefix.length));
        if (!nodes) return doc.querySelectorAll(selector);
        for (const node of nodes) matches.add(node);
      }
      return [...matches].filter(node => node.parentElement?.closest('#app'));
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

// Keep only the unchanged shell's read-only description in this isolate.
// Even the first preview needs its own nodes and element-bound class lists.
function createDocumentBuilder(parse) {
  let shell;
  function describeNode(node) {
    if (typeof node === 'string') return node;
    return Object.freeze({
      Element: node.constructor, tagName: node.tagName,
      attributes: Object.freeze(node.attributes),
      children: Object.freeze(node.children.map(describeNode)),
    });
  }
  function instantiate(source, parent) {
    const node = new source.Element(source.tagName, { ...source.attributes }, parent);
    for (const child of source.children) node.children.push(typeof child === 'string' ? child : instantiate(child, node));
    return node;
  }
  return html => {
    if (html !== indexHtml) return parse(html);
    shell ??= describeNode(parse(html));
    const doc = instantiate(shell, null);
    // Match htmlDocument without invoking the parsing innerHTML setter.
    doc.html = html;
    doc.activeElement = null;
    return doc;
  };
}
const previewDocument = createDocumentBuilder(htmlDocument);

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

async function preview(t, width, shape = '401', populated = true, options = {}) {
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
  try { return { ...await openPreview(width, shape, populated, options, cleanup), close }; }
  catch (error) {
    try { close(); }
    catch (failure) { throw new AggregateError([error, failure], 'Signed-out preview setup and cleanup failed'); }
    throw error;
  }
}

async function openPreview(width, shape, populated, { html = indexHtml, stringify = JSON.stringify }, cleanup) {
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
  const doc = previewDocument(html);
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
  // Only the serializer's own arrays can belong to a snapshot. In particular,
  // even a plain array in a live form or attribute slot belongs to the caller.
  const scalar = value => value == null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);
  function safeNode(node) {
    if (typeof node === 'string') return true;
    if (node.length === 2) return (node[0] === 3 || node[0] === 8) && typeof node[1] === 'string';
    return node.length === 6 && typeof node[0] === 'string' &&
      node[1].every(pair => typeof pair[0] === 'string' && scalar(pair[1])) &&
      scalar(node[2]) && scalar(node[3]) && scalar(node[4]) && node[5].every(safeNode);
  }
  function sameTree(saved, current) {
    if (saved.length !== current.length) return false;
    for (let i = 0; i < saved.length; i++) {
      if (Object.is(saved[i], current[i])) continue;
      // Descend only where the validated snapshot has structural arrays.
      if (!Array.isArray(saved[i]) || !Array.isArray(current[i]) || !sameTree(saved[i], current[i])) return false;
    }
    return true;
  }
  let previous;
  function encode(tree, ownedArrays) {
    const plain = ownedArrays && Array.isArray(tree) && !('toJSON' in Array.prototype);
    if (plain && previous && sameTree(previous.tree, tree)) return previous.json;
    const safe = plain && safeNode(tree);
    const json = stringify(tree);
    previous = safe ? { tree, json } : undefined;
    return json;
  }
  return { doc, render, context, settings: S, renders: () => renders,
    deferPost() { let resolve; pendingPost = new Promise(done => { resolve = done; }); return resolve; },
    capture: () => retainedDocument(snapshotDocument(doc), { encode }),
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

  test('preview shell parses once and sends every changed or malformed input to the parser', t => {
    const parse = t.mock.fn(htmlDocument);
    const build = createDocumentBuilder(parse);
    const first = build(indexHtml);
    assert.notEqual(first, parse.mock.calls[0].result);
    const version = first.getElementById('appVersion').dataset.productVersion;
    const changed = indexHtml.replaceAll(version, '261031052151.0.0');
    const custom = [changed, '<body><i title="A &amp; B">unclosed', changed];
    for (const html of custom) {
      const doc = build(html);
      assert.equal(doc, parse.mock.calls.at(-1).result);
      assert.equal(doc.innerHTML, html);
    }
    assert.notEqual(build(indexHtml), first);
    assert.deepEqual(parse.mock.calls.map(call => call.arguments[0]), [indexHtml, ...custom]);
  });

  test('preview shell matches a fresh parse and isolates deep edits from sibling and later copies', () => {
    const fresh = htmlDocument(indexHtml), seen = new Set();
    function tree(node, parent = null) {
      if (typeof node === 'string') return node;
      const { parentElement, attributes, children, classList, ...state } = node;
      assert.equal(parentElement, parent);
      assert.equal(node.constructor, fresh.constructor);
      for (const part of [node, attributes, children, classList, node.style, node.dataset]) {
        assert.ok(!seen.has(part), `shared state on ${node.tagName}`);
        seen.add(part);
      }
      return { ...state, hidden: node.hidden, attributes: Object.entries(attributes), children: children.map(child => tree(child, node)) };
    }
    const expected = tree(fresh);
    const check = doc => {
      assert.deepEqual(tree(doc), expected);
      assert.equal(doc.innerHTML, indexHtml);
      assert.equal(doc.textContent, fresh.textContent);
    };
    const first = previewDocument(indexHtml), sibling = previewDocument(indexHtml);
    check(first);
    const input = first.getElementById('histAxisMin');
    first.activeElement = input;
    Object.assign(input, { hidden: true, value: 'draft', checked: true, clientWidth: 42, clientHeight: 17 });
    input.style.color = 'red';
    input.dataset.draft = 'yes';
    input.classList.add('edited');
    assert.equal(first.querySelector('.edited'), input);
    input.parentElement.insertAdjacentHTML('afterbegin', '<input id="histAxisMin">');
    const duplicate = first.getElementById('histAxisMin');
    assert.notEqual(duplicate, input);
    duplicate.remove();
    assert.equal(first.getElementById('histAxisMin'), input);
    first.getElementById('appVersion').textContent = 'changed';
    check(sibling);
    check(previewDocument(indexHtml));
  });

  test('preview shell recovers after custom setup fails with the document installed', async t => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const html = indexHtml.replace('id="acctHero"', 'id="missingHero"');
    await assert.rejects(preview(null, 390, '401', true, { html }), /innerHTML/);
    assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, 'document'), previous);
    const p = await preview(t, 390);
    assert.equal(p.doc.innerHTML, indexHtml);
    assert.ok(p.doc.getElementById('acctHero').firstElementChild);
  });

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

  async function countedPreview(t) {
    let encodings = 0;
    const p = await preview(t, 390, '401', true, {
      stringify(tree) { encodings++; return JSON.stringify(tree); },
    });
    p.render(p.context(null), 'settings');
    function check(expected) {
      const current = p.capture();
      assert.deepEqual(current, retainedDocument(p.doc));
      assert.equal(encodings, expected, 'full preview encodings');
      return current;
    }
    return { ...p, check };
  }

  test('Preview retained JSON reuses only the body across expiry and starts fresh in each preview', async t => {
    const p = await countedPreview(t);
    const before = p.check(1);
    assert.deepEqual(p.check(1), before);
    await p.signOut();
    const frozen = p.check(1);
    assertSignedOutPage(frozen, before, 'expiry');
    p.render(p.context('refresh_failed'), 'settings');
    assert.deepEqual(p.check(1), frozen);
    await p.fail503();
    assert.deepEqual(p.check(1), frozen);
    await p.recover();
    assert.deepEqual(p.check(1), frozen);
    p.doc.getElementById('signedOutBanner').querySelector('strong').textContent = 'New headline';
    assert.deepEqual(p.check(1), { ...frozen, headline: 'New headline' });
    p.close();

    const next = await countedPreview(t);
    assert.equal(next.check(1).dom, before.dom);
    assert.equal(next.check(1).dom, before.dom);
  });

  test('Preview retained JSON detects late hidden edits, ordered replacements and live form changes', async t => {
    const p = await countedPreview(t);
    const tail = htmlDocument('<div hidden><i a="1" b="2">tail-A</i><input><option></option></div>').firstElementChild;
    p.doc.body.insertBefore(tail, null);
    const before = p.check(1);
    await p.signOut();
    assertSignedOutPage(p.check(1), before, 'hidden');
    const [label, input, option] = tail.children;
    label.textContent = 'tail-B';
    const edited = p.check(2);
    assert.equal(edited.dom.length, before.dom.length);
    const at = before.dom.lastIndexOf('tail-A') + 'tail-'.length;
    assert.throws(() => assertSignedOutPage(edited, before, 'hidden'),
      error => error.message.startsWith(`hidden: retained DOM differs at byte ${at};`) &&
        error.message.includes('tail-A') && error.message.includes('tail-B'));
    label.removeAttribute('a');
    label.setAttribute('a', '1');
    p.check(3);
    tail.children.reverse();
    p.check(4);
    input.value = 'draft';
    p.check(5);
    input.checked = true;
    p.check(6);
    option.selected = true;
    p.check(7);
    label.innerHTML = '<b>tail-B</b>';
    p.check(8);
    label.innerHTML = '<b>tail-B</b>';
    p.check(8);
    label.innerHTML = '<u>tail-B</u>';
    p.check(9);
  });

  test('Preview retained JSON reads getters, text and comments again after hits and failed reads', async t => {
    const p = await countedPreview(t), input = p.doc.querySelector('input');
    const text = { nodeType: 3, nodeValue: 'text' }, comment = { nodeType: 8, nodeValue: 'note' };
    p.doc.body.children.push(text, comment);
    const reads = [], failure = new Error('interrupted value');
    let fail = false;
    Object.defineProperty(input.attributes, 'extra', { enumerable: true, get() { reads.push('attribute'); return ''; } });
    Object.defineProperty(input, 'value', { get() {
      reads.push('value');
      if (fail) throw failure;
      return 'live';
    } });
    p.check(1);
    reads.length = 0;
    p.check(1);
    assert.deepEqual(reads, ['attribute', 'value', 'attribute', 'value']);
    fail = true;
    assert.throws(() => p.capture(), error => error === failure);
    assert.deepEqual(retainedDocument(p.doc, { markOnly: true, encode: assert.fail }), { marked: false });
    fail = false;
    comment.nodeValue = 'edit';
    p.check(2);
    text.nodeValue = 'more';
    p.check(3);
    p.check(3);
  });

  test('Preview retained JSON serializes mutable leaves and custom JSON every time and preserves errors', async t => {
    const p = await countedPreview(t), input = p.doc.querySelector('input');
    const values = ['one'];
    input.value = values;
    const first = p.check(1);
    values[0] = 'two';
    assert.notEqual(p.check(2).dom, first.dom);
    input.value = 'safe';
    const attr = { value: 'old' };
    input.attributes.extra = attr;
    p.check(3);
    attr.value = 'new';
    p.check(4);
    input.attributes.extra = values;
    p.check(5);
    let result = 'custom';
    values.toJSON = () => result;
    p.check(6);
    result = 'changed';
    p.check(7);
    delete input.attributes.extra;
    p.check(8);
    input.value = 1n;
    assert.throws(() => p.capture(), TypeError);
    assert.throws(() => p.capture(), TypeError);
    input.value = 'recovered';
    p.check(11);
    p.check(11);
  });

  test('Preview retained JSON distinguishes equal encodings and never keeps borrowed attribute arrays', async t => {
    const p = await countedPreview(t), input = p.doc.querySelector('input');
    input.value = undefined;
    const missing = p.check(1);
    input.value = null;
    assert.equal(p.check(2).dom, missing.dom);
    input.value = undefined;
    assert.equal(p.check(3).dom, missing.dom, 'only the previous tree is eligible');

    const names = [];
    input.getAttributeNames = () => names;
    const borrowed = p.check(4);
    p.check(5);
    names.toJSON = () => [['late', 'change']];
    assert.notEqual(p.check(6).dom, borrowed.dom);
  });

  test('preview snapshot index retains the complete live document across edits and expiry', async () => {
    for (const width of widths) for (const screen of screens) {
      const p = await preview(null, width);
      try {
        const tag = `${width}/${screen}`;
        const check = () => {
          const capture = p.capture();
          assert.deepEqual(capture, retainedDocument(p.doc), tag);
          return capture;
        };
        p.render(p.context(null), screen);
        const before = check();
        const input = p.doc.querySelector('input');
        input.hidden = true;
        input.value = 'hidden draft';
        input.checked = true;
        const edited = check();
        assert.notEqual(edited.dom, before.dom, tag);
        await p.signOut();
        const frozen = check();
        assertSignedOutPage(frozen, edited, tag);
        input.value = 'later edit';
        assert.notEqual(check().dom, frozen.dom, tag);
      } finally { p.close(); }
    }
  });

  test('preview snapshot index preserves selector order, scope and fallback after replacements', () => {
    const doc = htmlDocument(`<body>
      <div id="signedOutBanner"><strong>Banner</strong></div><b id="lastKnownLabel">Label</b>
      <i class="sec-h dot-live">outside</i>
      <div id="app" class="sec-head live-dot"><main id="main">
        <b id="same" class="sec-h\tdot-live sec-h">first</b>
        <dialog id="same" class="other" open data-frozen>second</dialog>
        <i hidden class="live-dot\nsec-head\fsec-h\rdraw-in&nbsp;fade-in">both</i>
        <i open class="x-sec-h sec-head-extra live-dotty">misleading</i>
      </main></div></body>`);
    doc.body = doc.querySelector('body');
    const check = () => {
      const index = snapshotDocument(doc);
      assert.deepEqual(retainedDocument(index), retainedDocument(doc));
      assert.equal(index.getElementById('same'), doc.getElementById('same'));
      for (const selector of [
        '#app .sec-head, #app .sec-h, #app .sec-head', '#app .sec-h, #app .sec-head',
        '#app .draw-in', '#app .fade-in', '#app .other', '#app .sec-h, #app .other', '#app .other, #app .sec-h',
        '.sec-h', 'dialog[open]', '[data-frozen]',
      ]) {
        const live = doc.querySelectorAll(selector), indexed = index.querySelectorAll(selector);
        assert.equal(indexed.length, live.length, selector);
        live.forEach((node, i) => assert.equal(indexed[i], node, selector));
      }
      assert.throws(() => index.querySelectorAll('#app .sec-h, #app .other:unknown'), /Unsupported test DOM selector/);
    };
    const [first, dialog] = doc.querySelectorAll('#same');
    check();
    dialog.removeAttribute('open');
    dialog.removeAttribute('data-frozen');
    first.setAttribute('class', 'other scr-h');
    check();
    first.remove();
    check();
    doc.getElementById('main').innerHTML = '<div id="same" class="desk-disclosure sec-head" data-frozen>replacement</div>';
    check();
  });

  test('preview snapshot index extracts only requested tokens on a class-heavy tree', () => {
    const names = ['dot-live', 'live-dot', 'draw-in', 'fade-in', 'sec-h', 'sec-head', 'scr-h', 'desk-disclosure'];
    const noise = Array.from({ length: 256 }, (_, i) => `<i class="row-${i} card padded x-dot-live sec-head-${i}"></i>`).join('');
    const hits = names.map(name => `<b class="before ${name} after"></b>`).join('');
    const doc = htmlDocument(`<main id="app">${noise}${hits}</main>`);
    // Count tokens materialized by this tree alone, including any full splits or live rescans.
    let tokens = 0;
    class CountedClasses extends String {
      match(pattern) { const result = super.match(pattern); tokens += result?.length ?? 0; return result; }
      split(pattern) { const result = super.split(pattern); tokens += result.length; return result; }
    }
    for (const node of doc.querySelectorAll('[class]')) node.attributes.class = new CountedClasses(node.attributes.class);
    const index = snapshotDocument(doc);
    assert.deepEqual(index.querySelectorAll(names.map(name => `#app .${name}`).join(', ')), doc.querySelectorAll('b'));
    assert.equal(tokens, names.length, 'only the eight matches out of 1,304 tokens need indexing');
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
