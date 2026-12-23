import assert from 'node:assert/strict';
import { test } from 'node:test';
import { htmlDocument } from './fixtures/preview-dom.mjs';
import { TERMS, termLabel } from '../public/joe/terms.js';

const { createBoardSession } = await import('../public/joe/transport.js');
const { createBoardFreeze } = await import('../public/joe/presentation.js');

function browserGlobals(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => { if (old) Object.defineProperty(globalThis, key, old); else delete globalThis[key]; });
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
}
const denied = () => { throw new DOMException('Denied', 'SecurityError'); };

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
    const events = new EventTarget();
    node.addEventListener = events.addEventListener.bind(events);
    node.removeEventListener = events.removeEventListener.bind(events);
    node.click = () => events.dispatchEvent(new Event('click'));
    node.append = child => { child.parentElement = node; node.children.push(child); };
    node.replaceChildren = () => { node.children = []; };
    return node;
  }
  [doc, ...doc.querySelectorAll('*')].forEach(prepare);
  doc.createElement = tag => prepare(htmlDocument(`<${tag}></${tag}>`).querySelector(tag));
  browserGlobals(t, { document: doc, matchMedia, getComputedStyle: () => ({ getPropertyValue: () => '#aa9900' }),
    MutationObserver: class { observe() {} } });
  return doc;
}

test('versions: a page with no version markup needs no style or media APIs', async t => {
  browserGlobals(t, { document: htmlDocument(''), matchMedia: undefined, getComputedStyle: undefined, MutationObserver: undefined });
  const versions = await import('../public/joe/version-display.js?empty');
  t.after(versions.initVersionDisplay());
});

test('versions: missing metadata keeps static text, unsupported schemes and impossible dates stay plain', async t => {
  const doc = versionPage(t, `
    <span data-product-version="">fallback</span>
    <span data-product-version="261030154842.0.0"></span>
    <span data-product-version="v1.2.3" data-version-scheme="other"></span>
    <span data-product-version="260229000000.0.0" data-version-scheme="inspr-calver-3"></span>
    <span data-product-version="240229000000.0.0" data-version-scheme="inspr-calendar-v2"></span>`, () => ({ matches: false }));
  const versions = await import('../public/joe/version-display.js?metadata');
  t.after(versions.initVersionDisplay());
  const hosts = doc.querySelectorAll('[data-product-version]');
  assert.deepEqual(hosts.slice(0, 4).map(n => n.textContent), ['fallback', '261030154842.0.0', 'v1.2.3', '260229000000.0.0']);
  for (const host of hosts.slice(0, 4)) assert.equal(host.getAttribute('role'), null);
  assert.equal(hosts[4].title, '240229000000.0.0 · 2024-02-29 00:00:00 UTC');
});

test('versions: Pretty, SemVer and copy agree on the canonical coordinate even with media queries blocked', async t => {
  const doc = versionPage(t, '<button id="versionMode"></button><span data-product-version="v261030154842.0.0" data-version-scheme="inspr-calver-3"></span>', denied);
  const copies = [];
  browserGlobals(t, { navigator: { clipboard: { writeText: value => copies.push(value) } } });
  const versions = await import('../public/joe/version-display.js?canonical');
  t.after(versions.initVersionDisplay());
  const host = doc.querySelector('span'), canonical = '261030154842.0.0';
  assert.equal(host.dataset.canonical, canonical);
  assert.equal(host.getAttribute('aria-label'), `${canonical} · 2026-10-30 15:48:42 UTC — Copy version`);
  host.click();
  await Promise.resolve();
  assert.deepEqual(copies, [canonical]);
  doc.getElementById('versionMode').click();
  assert.equal(host.textContent, canonical);
  assert.equal(host.title, `${canonical} · 2026-10-30 15:48:42 UTC`);
  host.dataset.productVersion = 'not a version';
  versions.paintVersions();
  assert.equal(host.textContent, 'not a version');
  assert.equal(host.getAttribute('role'), null);
  host.click();
  await Promise.resolve();
  assert.deepEqual(copies, [canonical]);
});
