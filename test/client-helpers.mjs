import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { htmlDocument } from './fixtures/preview-dom.mjs';
import { TERMS, termLabel } from '../public/joe/terms.js';

const { boardSession, createBoardSession } = await import('../public/joe/transport.js');
const { createBoardFreeze } = await import('../public/joe/presentation.js');

function browserGlobals(t, values) {
  const saved = new Map();
  t.after(() => {
    for (const [key, old] of saved) {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    }
  });
  for (const [key, value] of Object.entries(values)) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
}
const denied = () => { throw new DOMException('Denied', 'SecurityError'); };

test('theme: an explicit root wins over conflicting, cleared, invalid or blocked storage without writing', async t => {
  const document = htmlDocument('<html></html>');
  document.documentElement = document.querySelector('html');
  const writes = [];
  const localStorage = { getItem: () => 'dark', setItem: (...args) => writes.push(args) };
  browserGlobals(t, { document, localStorage, matchMedia: () => ({ matches: false }) });
  const theme = await import('../public/joe/theme.js?applied-root');
  assert.equal(theme.storedTheme(), 'dark', 'before a root choice the helper reads the saved preference');
  for (const mode of ['light', 'dark']) {
    // The launch script can apply a preference before this module runs.
    document.documentElement.dataset.theme = mode;
    for (const saved of [mode === 'light' ? 'dark' : 'light', 'system', null, 'sepia']) {
      localStorage.getItem = () => saved;
      assert.equal(theme.storedTheme(), mode, `applied ${mode}, stored ${saved}`);
      assert.equal(theme.resolvedTheme(), mode);
    }
    localStorage.getItem = denied;
    assert.equal(theme.storedTheme(), mode);
  }
  assert.deepEqual(writes, []);
});

test('theme: System follows the OS across failed saves, recovery and another tab’s edits', async t => {
  const document = htmlDocument('<html><button id="themeBtn"></button></html>');
  document.documentElement = document.querySelector('html');
  let saved = 'light', dark = false;
  const localStorage = { getItem: () => saved, setItem: denied };
  browserGlobals(t, { document, localStorage, matchMedia: () => ({ matches: dark }) });
  const theme = await import('../public/joe/theme.js?system-choice');
  theme.setTheme('system');
  assert.equal(theme.storedTheme(), 'system');
  assert.equal(saved, 'light');
  const writes = [];
  localStorage.setItem = (key, value) => { writes.push([key, value]); saved = value; };
  assert.equal(theme.storedTheme(), 'system');
  assert.deepEqual(writes, [], 'reads must not retry a refused save');
  theme.toggleTheme();
  assert.equal(theme.storedTheme(), 'dark');
  assert.equal(saved, 'dark');
  theme.setTheme('system');
  assert.equal(saved, 'system');
  saved = 'dark';
  assert.equal(theme.storedTheme(), 'system');
  assert.equal(theme.resolvedTheme(), 'light');
  dark = true;
  theme.syncThemeButton();
  assert.equal(theme.storedTheme(), 'system');
  assert.equal(document.documentElement.dataset.theme, undefined);
  assert.equal(theme.resolvedTheme(), 'dark');
  assert.equal(document.getElementById('themeBtn').getAttribute('aria-label'), 'Switch to light theme');
  assert.deepEqual(writes, [['joe-board-theme-v1', 'dark'], ['joe-board-theme-v1', 'system']]);
});

test('theme: a refused write keeps Settings and the header on the same choice until storage recovers', async t => {
  const document = htmlDocument('<html><button id="themeBtn"></button></html>');
  document.documentElement = document.querySelector('html');
  const localStorage = { getItem: () => 'light', setItem: denied };
  browserGlobals(t, { document, localStorage, matchMedia: denied });
  const theme = await import('../public/joe/theme.js?refused-write');
  assert.equal(theme.storedTheme(), 'light');
  theme.setTheme('dark');
  assert.equal(theme.storedTheme(), 'dark');
  assert.equal(document.documentElement.dataset.theme, 'dark');
  assert.equal(document.getElementById('themeBtn').getAttribute('aria-label'), 'Switch to light theme');
  const writes = [];
  localStorage.setItem = (...args) => writes.push(args);
  theme.setTheme('sepia');
  assert.equal(theme.resolvedTheme(), 'dark');
  theme.toggleTheme();
  assert.deepEqual(writes, [[theme.THEME_KEY, 'light']]);
  assert.equal(theme.storedTheme(), 'light');
});

test('theme: system mode survives unavailable storage and missing or blocked media queries', async t => {
  const document = htmlDocument('<html></html>');
  document.documentElement = document.querySelector('html');
  browserGlobals(t, { document, localStorage: { getItem: () => 'sepia' }, matchMedia: undefined });
  const theme = await import('../public/joe/theme.js?blocked-access');
  assert.equal(theme.storedTheme(), 'system');
  Object.defineProperty(globalThis, 'localStorage', { get: denied });
  assert.equal(theme.storedTheme(), 'system');
  assert.equal(theme.resolvedTheme(), 'light');
  Object.defineProperty(globalThis, 'matchMedia', { value: denied });
  theme.toggleTheme();
  assert.equal(theme.storedTheme(), 'dark');
  theme.setTheme('system');
  assert.equal(document.documentElement.dataset.theme, undefined);
  assert.equal(theme.resolvedTheme(), 'light');
  Object.defineProperty(globalThis, 'matchMedia', { value: () => ({ matches: true }) });
  assert.equal(theme.resolvedTheme(), 'dark');
});

test('terms: only declared names resolve to definitions, missing labels stay empty', () => {
  assert.equal(termLabel('open'), 'Open result');
  for (const name of ['unknown', '__proto__', 'constructor', 'toString']) {
    assert.equal(TERMS[name], undefined);
    assert.equal(termLabel(name), name);
  }
  for (const key of [null, undefined, ['open'], Object.create(null)]) assert.equal(termLabel(key), '');
});

test('freeze: malformed render times cannot invent a Vienna time or interrupt expiry', () => {
  for (const at of [null, 1, '0', '2026-02-30T12:00:00.000Z', Object.create(null)]) {
    const doc = htmlDocument('<div id="app"><main id="main"></main></div><div id="signedOutBanner" hidden><strong></strong></div>');
    const session = createBoardSession(), freeze = createBoardFreeze(doc, session);
    freeze.rendered(at);
    session.observe('expired', { auth: true });
    assert.equal(doc.getElementById('app').hasAttribute('inert'), true);
    assert.equal(doc.getElementById('signedOutBanner').hidden, false);
    assert.equal(doc.querySelector('strong').textContent, 'Signed out — data as of unknown (Vienna), not updating — reload to sign in');
    freeze.stop();
  }
});

test('freeze: a partial page still marks available regions and exposes the reload control', () => {
  const doc = htmlDocument('<div id="app"><section id="positions"></section></div><div id="signedOutBanner" hidden><button>Reload</button></div>');
  const session = createBoardSession(), freeze = createBoardFreeze(doc, session);
  session.observe('expired', { auth: true });
  assert.equal(doc.getElementById('app').hasAttribute('inert'), true);
  assert.equal(doc.getElementById('positions').hasAttribute('data-frozen'), true);
  assert.equal(doc.getElementById('signedOutBanner').hidden, false);
  assert.equal(doc.querySelector('button').textContent, 'Reload');
  freeze.stop();
});

test('freeze: a standalone main remains inert without adding a reference to a missing label', () => {
  const doc = htmlDocument('<main id="main" aria-describedby="description"></main>');
  const session = createBoardSession();
  session.observe('expired', { auth: true });
  const freeze = createBoardFreeze(doc, session);
  const main = doc.getElementById('main');
  assert.equal(main.hasAttribute('inert'), true);
  assert.equal(main.getAttribute('aria-describedby'), 'description');
  freeze.stop();
});

// Supply the DOM operations used by the pinned renderer and its copy control.
function versionPage(t, markup, matchMedia) {
  const doc = htmlDocument(`<html>${markup}</html>`);
  doc.documentElement = doc.querySelector('html');
  function prepare(node) {
    let events;
    node.addEventListener = (...args) => (events ??= new EventTarget()).addEventListener(...args);
    node.removeEventListener = (...args) => events?.removeEventListener(...args);
    node.click = () => events?.dispatchEvent(new Event('click'));
    node.append = child => { child.parentElement = node; node.children.push(child); };
    node.replaceChildren = () => { node.children = []; };
    return node;
  }
  [doc, ...doc.querySelectorAll('*')].forEach(prepare);
  // Create detached preview elements without parsing a document per digit.
  doc.createElement = tag => prepare(new doc.constructor(tag));
  browserGlobals(t, { document: doc, matchMedia, getComputedStyle: () => ({ getPropertyValue: () => '#aa9900' }),
    MutationObserver: class { observe() {} } });
  return doc;
}

test('versions: a page with no version markup needs no style or media APIs', async t => {
  browserGlobals(t, { document: htmlDocument(''), matchMedia: undefined, getComputedStyle: undefined, MutationObserver: undefined });
  const versions = await import('../public/joe/version-display.js?read-only');
  t.after(versions.initVersionDisplay());
});

test('versions: missing metadata keeps static text, unsupported schemes and impossible dates stay plain', async t => {
  const doc = versionPage(t, `
    <span data-product-version="">fallback</span>
    <span data-product-version="261030154842.0.0"></span>
    <span data-product-version="v1.2.3" data-version-scheme="other"></span>
    <span data-product-version="260229000000.0.0" data-version-scheme="inspr-calver-3"></span>
    <span data-product-version="240229000000.0.0" data-version-scheme="inspr-calendar-v2"></span>`, () => ({ matches: false }));
  const versions = await import('../public/joe/version-display.js?read-only');
  t.after(versions.initVersionDisplay());
  const hosts = doc.querySelectorAll('[data-product-version]');
  assert.deepEqual(hosts.slice(0, 4).map(n => n.textContent), ['fallback', '261030154842.0.0', 'v1.2.3', '260229000000.0.0']);
  for (const host of hosts.slice(0, 4)) assert.equal(host.getAttribute('role'), null);
  assert.equal(hosts[4].title, '240229000000.0.0 · 2024-02-29 00:00:00 UTC');
});

test('versions: Pretty, SemVer and copy agree on the canonical coordinate even with media queries blocked', async t => {
  const doc = versionPage(t, '<button id="versionMode"></button><span data-product-version="v261030154842.0.0" data-version-scheme="inspr-calver-3"></span>', denied);
  const copies = [], started = Promise.withResolvers(), clipboard = Promise.withResolvers();
  const writeText = value => {
    copies.push(value);
    started.resolve();
    return clipboard.promise;
  };
  browserGlobals(t, { navigator: { clipboard: { writeText } } });
  const versions = await import('../public/joe/version-display.js?canonical');
  t.after(versions.initVersionDisplay());
  const host = doc.querySelector('span'), canonical = '261030154842.0.0';
  assert.equal(host.dataset.canonical, canonical);
  assert.equal(host.getAttribute('aria-label'), `${canonical} · 2026-10-30 15:48:42 UTC — Copy version`);
  host.click();
  await started.promise;
  assert.deepEqual(copies, [canonical]);
  assert.equal(host.dataset.copyState, 'copying');
  doc.getElementById('versionMode').click();
  clipboard.resolve();
  await nextTurn();
  assert.equal(host.dataset.copyState, undefined, 'late copy feedback cannot reach the replacement display');
  assert.equal(host.textContent, canonical);
  assert.equal(host.title, `${canonical} · 2026-10-30 15:48:42 UTC`);
  host.dataset.productVersion = 'not a version';
  versions.paintVersions();
  assert.equal(host.textContent, 'not a version');
  assert.equal(host.getAttribute('role'), null);
  host.click();
  await nextTurn();
  assert.deepEqual(copies, [canonical]);
});

test('canonical hosts match exact labels and reject malformed or coerced names', async () => {
  const { isCanonicalJoeHost } = await import('../public/joe/host.js');
  for (const host of ['CS0', 'hsb1.ts.net', 'HSB1.tail-123.ts.net', 'desk.hsb1.ts.net', '100.64.1.1', '[::1]'])
    assert.equal(isCanonicalJoeHost(host), true, host);
  for (const host of ['[localhost]', '[100.64.1.1]', 'not-hsb1.ts.net', 'hsb10.ts.net', 'hsb1..ts.net',
    'hsb1.-test.ts.net', 'hsb1@test.ts.net', 'hsb1.ts.net/path', 'hsb1.ts.net:443', ' hsb1.ts.net',
    `hsb1.${'a'.repeat(64)}.ts.net`, ['localhost'], null, Object.create(null)])
    assert.equal(isCanonicalJoeHost(host), false);
});

const { sendFleetDraft } = await import('../public/joe/fleet-write.js');
const { freshPageSession } = await import('./fixtures/board-session.mjs');
const draft = { mode: 'paper', rev: 'fc-000012' };

test('fleet sends share identical in-flight requests, reject competing changes and recover after failure', async t => {
  t.after(freshPageSession());
  let release, calls = 0;
  t.mock.method(globalThis, 'fetch', () => {
    calls++;
    return new Promise(resolve => { release = resolve; });
  });
  const first = sendFleetDraft(draft.rev, draft);
  const duplicate = sendFleetDraft(draft.rev, { ...draft });
  const busy = await sendFleetDraft(draft.rev, { ...draft, label: 'Different' });
  assert.equal(busy.status, 409);
  assert.match(busy.body.error, /being sent/);
  assert.equal(calls, 1);
  release(Response.json({ currentRev: 'fc-000013' }, { status: 500 }));
  const outcome = await first;
  assert.deepEqual(outcome, { status: 500, body: { currentRev: 'fc-000013' } });
  assert.deepEqual(await duplicate, outcome);
  const retry = sendFleetDraft(draft.rev, draft);
  assert.equal(calls, 2);
  release(Response.json({ ok: true }));
  assert.deepEqual(await retry, { status: 200, body: { ok: true } });
});

test('fleet sends check the encoded paper draft and release a failed transport for retry', async t => {
  t.after(freshPageSession());
  const fetcher = t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  await assert.rejects(sendFleetDraft('', { ...draft, rev: '' }), /refused/);
  await assert.rejects(sendFleetDraft(draft.rev, { ...draft, toJSON: () => ({ ...draft, rev: 'fc-999999' }) }), /refused/);
  const circular = { ...draft };
  circular.other = circular;
  assert.equal((await sendFleetDraft(draft.rev, circular)).status, 400);
  assert.equal(fetcher.mock.callCount(), 0);
  assert.deepEqual(await sendFleetDraft(draft.rev, draft), { status: 0, body: null });
  fetcher.mock.mockImplementation(async () => new Response('{broken'));
  assert.deepEqual(await sendFleetDraft(draft.rev, draft), { status: 200, body: null });
});

for (const reason of ['expiry', 'unload']) test(`fleet sends abort a stalled response on ${reason} and remove listeners`, async t => {
  t.after(freshPageSession());
  const listeners = new Set();
  browserGlobals(t, {
    addEventListener(type, fn) { if (type === 'pagehide') listeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'pagehide') listeners.delete(fn); },
  });
  let signal;
  const reply = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', (_, init) => {
    signal = init.signal;
    return reply.promise;
  });
  const pending = sendFleetDraft(draft.rev, draft);
  const [hide] = listeners;
  hide({ persisted: true });
  assert.equal(signal.aborted, false);
  if (reason === 'expiry') boardSession.observe('state', { status: 401 });
  else hide({ persisted: false });
  assert.equal(signal.aborted, true);
  assert.deepEqual(await pending, { abandoned: true });
  assert.equal(listeners.size, 0);
  reply.resolve(new Response('', { status: 401 }));
  await nextTurn();
  assert.equal(boardSession.signedOut(), reason === 'expiry');
  assert.equal(listeners.size, 0);
});

test('shared tips retire old listeners, pending placement and the Escape focus override', async t => {
  const { initTips, trapDialogs } = await import('../public/joe/ui.js');
  const doc = htmlDocument('<body><button data-term="today"></button><div id="tip"></div></body>');
  doc.body = doc.querySelector('body');
  const button = doc.querySelector('button'), tip = doc.getElementById('tip');
  const focus = button.focus = () => { doc.activeElement = button; };
  button.closest = selector => selector.includes('[data-term]') ? button : null;
  const listeners = new Map(), frames = new Map();
  let frameId = 0;
  doc.addEventListener = (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
  };
  doc.removeEventListener = (type, fn) => listeners.get(type)?.delete(fn);
  // A stale window listener can be removed before this fixture adds its own.
  doc.removeEventListener('scroll', focus);
  const emit = (type, key) => {
    for (const fn of listeners.get(type)) fn({ target: button, key, preventDefault() {}, stopImmediatePropagation() {} });
  };
  browserGlobals(t, { document: doc, innerWidth: 700, innerHeight: 500,
    requestAnimationFrame(fn) { frames.set(++frameId, fn); return frameId; }, cancelAnimationFrame(id) { frames.delete(id); },
    addEventListener: doc.addEventListener, removeEventListener: doc.removeEventListener });
  const stop = trapDialogs();
  t.after(stop);
  assert.equal(trapDialogs(), stop);
  const first = initTips();
  t.after(first.cancel);
  button.focus();
  emit('focus');
  assert.equal(frames.size, 1);
  const next = initTips();
  t.after(next.cancel);
  assert.equal(button.getAttribute('aria-describedby'), null);
  assert.equal(frames.size, 0);
  assert.equal(listeners.get('keydown').size, 2);
  first.cancel();
  assert.equal(listeners.get('scroll').size, 1, 'retiring the old controller leaves the new window listener intact');
  emit('click');
  assert.ok(tip.classList.contains('pinned'));
  emit('keydown', 'Escape');
  assert.notEqual(button.focus, focus);
  next.cancel();
  assert.equal(button.focus, focus);
  stop();
  assert.ok([...listeners.values()].every(group => !group.size));
  const stopAgain = trapDialogs();
  t.after(stopAgain);
  stop();
  assert.equal(listeners.get('keydown').size, 1);
  stopAgain();
  assert.ok([...listeners.values()].every(group => !group.size));
});

test('patch ticks repeated and escaped age keys in order without replacing their DOM nodes', async t => {
  const { ageSpan, patch } = await import('../public/joe/ui.js');
  const doc = htmlDocument('<div></div>'), root = doc.querySelector('div');
  browserGlobals(t, { document: doc });
  const render = value => patch(root, [value, 'other ' + value].map(text => ageSpan('x"]><img>', text)).join(''));
  assert.ok(render('first'));
  const nodes = root.querySelectorAll('span');
  assert.equal(nodes.length, 2);
  assert.equal(root.querySelector('img'), null);
  const text = 'second < " & >';
  assert.equal(render(text), false);
  assert.equal(root.querySelector('span'), nodes[0]);
  assert.deepEqual(nodes.map(n => n.textContent), [text, 'other ' + text]);
});
