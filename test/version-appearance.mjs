import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { htmlDocument } from './fixtures/preview-dom.mjs';
import { freshPageSession } from './fixtures/board-session.mjs';

const { boardSession } = await import('../public/joe/transport.js');
const { initVersionDisplay, paintVersions } = await import('../public/joe/version-display.js');
const canonical = '261030154842.0.0';
const accents = { light: '#aa4400', dark: '#ffbb77' };

// Supply the preview DOM operations used by the pinned renderer and copy control.
function versionPage(t, theme) {
  const doc = htmlDocument(`<html><button id="versionMode"></button>
    <span id="appVersion" data-product-version="v${canonical}" data-version-scheme="inspr-calver-3"></span>
    <span id="static" data-product-version="">offline</span></html>`);
  const root = doc.documentElement = doc.querySelector('html');
  if (theme) root.dataset.theme = theme;
  const host = doc.getElementById('appVersion');
  function prepare(node) {
    const events = new EventTarget();
    node.addEventListener = events.addEventListener.bind(events);
    node.removeEventListener = events.removeEventListener.bind(events);
    node.fire = type => events.dispatchEvent(new Event(type));
    node.focus = () => { doc.activeElement = node; node.fire('focus'); };
    node.select = () => { node.selectionStart = 0; node.selectionEnd = node.value.length; };
    node.append = child => { child.parentElement = node; node.children.push(child); };
    node.replaceChildren = () => { node.children = []; };
    return node;
  }
  [doc, ...doc.querySelectorAll('*')].forEach(prepare);
  doc.createElement = tag => prepare(new doc.constructor(tag));
  // The signed-out snapshot enumerates the host's attributes.
  host.attributes[Symbol.iterator] = function* () {
    for (const [name, value] of Object.entries(this)) yield { name, value };
  };
  const scheme = new EventTarget();
  scheme.matches = theme === 'dark';
  const storage = { getItem: t.mock.fn(() => theme ? 'system' : 'dark'), setItem: t.mock.fn() };
  const clipboard = Promise.withResolvers();
  const writeText = t.mock.fn(() => clipboard.promise);
  doc.execCommand = t.mock.fn(() => false);
  let themeChanged;
  const globals = {
    document: doc, localStorage: storage, navigator: { clipboard: { writeText } },
    matchMedia: query => query === '(prefers-color-scheme: dark)' ? scheme : null,
    getComputedStyle: () => ({ getPropertyValue: key => key === '--accent'
      ? accents[root.dataset.theme ?? (scheme.matches ? 'dark' : 'light')] : '' }),
    MutationObserver: class {
      constructor(callback) { themeChanged = callback; }
      observe(target, options) {
        assert.equal(target, root);
        assert.deepEqual(options.attributeFilter, ['data-theme']);
      }
    },
  };
  const saved = new Map(), restore = freshPageSession();
  let stop;
  t.after(() => {
    stop?.();
    restore();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  for (const [name, value] of Object.entries(globals)) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  stop = initVersionDisplay();
  function changeOS() {
    scheme.matches = !scheme.matches;
    scheme.dispatchEvent(new Event('change'));
  }
  return { doc, root, host, scheme, changeOS, themeChanged, storage, clipboard, writeText };
}

for (const theme of ['light', 'dark']) test(`explicit ${theme} ignores OS changes even when storage says System`, async t => {
  const { host, scheme, changeOS, storage, writeText, clipboard, doc } = versionPage(t, theme);
  const seconds = host.children.find(node => node.className === 'ss');
  const status = host.querySelector('[role="status"]');
  seconds.scrollWidth = 14;
  host.focus();
  assert.equal(seconds.style.maxWidth, '14px');
  changeOS();
  assert.equal(host.dataset.versionView, 'revealed');
  assert.ok(host.contains(seconds));
  assert.equal(seconds.style.maxWidth, '14px');

  host.fire('click');
  await nextTurn();
  changeOS();
  assert.equal(host.dataset.copyState, 'copying');
  clipboard.reject(new Error('blocked'));
  await nextTurn();
  const field = status.querySelector('input');
  assert.equal(field.value, canonical);
  changeOS();
  assert.ok(host.contains(status) && host.contains(field));
  assert.equal(doc.activeElement, field);
  assert.deepEqual([field.selectionStart, field.selectionEnd], [0, canonical.length]);
  assert.equal(host.dataset.copyState, 'error');
  assert.deepEqual(writeText.mock.calls.map(call => call.arguments), [[canonical]]);
  assert.equal(doc.execCommand.mock.callCount(), 1);
  assert.equal(getEventListeners(scheme, 'change').length, 1);
  assert.equal(storage.getItem.mock.callCount(), 0);
  assert.equal(storage.setItem.mock.callCount(), 0);
});

test('switching to SemVer still cancels a late clipboard failure under an explicit theme', async t => {
  const { host, doc, clipboard } = versionPage(t, 'dark');
  host.fire('click');
  await nextTurn();
  assert.equal(host.dataset.copyState, 'copying');
  doc.getElementById('versionMode').fire('click');
  clipboard.reject(new Error('late rejection'));
  await nextTurn();
  assert.equal(doc.execCommand.mock.callCount(), 0);
  assert.equal(host.dataset.copyState, undefined);
  assert.equal(host.textContent, canonical);
  doc.getElementById('versionMode').fire('click');
  assert.ok(host.firstElementChild.style.color.includes(accents.dark));
});

test('System follows the OS despite a saved Dark choice, and theme and metadata paints stay live', t => {
  const { host, doc, root, changeOS, themeChanged } = versionPage(t);
  const accent = theme => assert.ok(host.firstElementChild.style.color.includes(accents[theme]));
  accent('light');
  changeOS();
  accent('dark');
  changeOS();
  accent('light');
  root.dataset.theme = 'dark';
  themeChanged();
  accent('dark');
  const digit = host.firstElementChild;
  changeOS();
  assert.ok(host.firstElementChild === digit);
  host.dataset.productVersion = 'v261030154859.0.0';
  paintVersions();
  assert.equal(host.dataset.canonical, '261030154859.0.0');
  assert.equal(doc.getElementById('static').textContent, 'offline');
  delete root.dataset.theme;
  themeChanged();
  changeOS();
  accent('light');
});

test('a frozen System page ignores OS changes and late clipboard failure', async t => {
  const { host, doc, changeOS, clipboard, writeText } = versionPage(t);
  host.fire('click');
  await nextTurn();
  assert.equal(writeText.mock.callCount(), 1);
  boardSession.observe('version', { auth: true });
  const digit = host.firstElementChild;
  changeOS();
  clipboard.reject(new Error('expired'));
  await nextTurn();
  assert.ok(host.firstElementChild === digit);
  assert.equal(doc.execCommand.mock.callCount(), 0);
  assert.equal(host.dataset.copyState, undefined);
  assert.ok(host.querySelector('[role="status"]').hidden);
});
