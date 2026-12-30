import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { Script } from 'node:vm';
import { htmlDocument } from './fixtures/preview-dom.mjs';
import { parseRoute, routeHash } from '../public/joe/route.js';

// preview-dom registers the board's import mappings before Settings loads.
const { SECTIONS } = await import('../public/joe/settings.js');
const file = new URL('../docs/index.html', import.meta.url);
const html = readFileSync(file, 'utf8');
const script = new Script(html.match(/<script>([\s\S]*?)<\/script>/)[1], { filename: file.pathname });
const root = 'https://cs0.barta.cm/joe/';
const board = [
  ['Desk', '#desk'], ['Results', '#results'], ['Results → Curve', '#results?view=curve'],
  ['Settings', '#settings'], ['System', '#system'],
  ['Appearance', '#settings/set-appearance'], ['Account start', '#settings/set-account'],
  ['Change log', '#system/set-log'], ['About', '#system/set-about'],
];
const tools = [
  ['Results shortcuts', 'results-shortcuts.html'],
  ['Board clocks', 'board-clocks.html'],
  ['Board reading', 'board-reading.html'],
];
const inventory = [...board.map(([name, hash]) => [name, root + hash]), ...tools];
const label = link => link.querySelector('.name').textContent;
const links = doc => doc.querySelectorAll('a').map(link => [label(link), link.getAttribute('href')]);
const visible = doc => doc.querySelectorAll('a').filter(link => !link.closest('[hidden]')).map(label);

test('the docs entry links directly to the four files to save together', () => {
  const readme = new URL('README.md', file);
  const text = readFileSync(readme, 'utf8');
  const files = [...text.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].map(([, name, path]) => [name, path]);
  assert.deepEqual(files, [['Board bookmarks', 'index.html'], ...tools]);
  for (const [, path] of files) assert.ok(statSync(new URL(path, readme)).isFile(), path);
  assert.match(text, /together in one folder/i);
  assert.ok(text.includes('Open `index.html` directly'));
});

test('without JavaScript every bookmark and local tool is a visible, literal link', () => {
  const doc = htmlDocument(html);
  assert.equal(doc.querySelector('html').getAttribute('lang'), 'en');
  assert.ok(doc.querySelector('#filter').hidden);
  assert.deepEqual(links(doc), inventory);
  assert.deepEqual(visible(doc), inventory.map(([name]) => name));
  assert.deepEqual(links(doc.querySelector('#tools')), tools);
  assert.match(doc.querySelector('aside').textContent, /before opening[\s\S]*copy the link address[\s\S]*address bar/i);
  assert.equal(doc.querySelector('meta[name="referrer"]').getAttribute('content'), 'no-referrer');
  assert.equal(doc.querySelector('meta[http-equiv="x-dns-prefetch-control"]').getAttribute('content'), 'off');
  assert.match(doc.querySelector('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'), /default-src 'none'/);
  assert.doesNotMatch(html, /<(?:base|link|form|iframe|img|object)\b|\b(?:src|ping|on\w+)=|url\(|@import|http-equiv="refresh"/i);
  assert.doesNotMatch(html, /\b(?:location|history|fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|clipboard|localStorage|sessionStorage|indexedDB|cookie|serviceWorker|window\.open|innerHTML)\b/i);
});

test('board links use current section owners and keep only the page or view after arrival', () => {
  const anchors = htmlDocument(html).querySelectorAll('#board a');
  assert.equal(anchors.length, board.length);
  for (const [i, link] of anchors.entries()) {
    const [name, hash] = board[i];
    assert.equal(link.getAttribute('href'), root + hash);
    assert.equal(link.getAttribute('referrerpolicy'), 'no-referrer');
    assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
    const route = parseRoute(new URL(link.getAttribute('href')).hash);
    assert.equal(route.known, true);
    const section = SECTIONS.find(s => s.nav === name);
    if (section) {
      assert.equal(link.querySelector('.owner').textContent.toLowerCase(), section.screen);
      assert.equal(hash, '#' + section.screen + '/' + section.id);
      assert.deepEqual(route, { screen: section.screen, anchor: section.id, query: '', known: true });
      assert.equal(routeHash(route), '#' + section.screen);
    } else {
      assert.equal(route.anchor, null);
      assert.equal(routeHash(route), hash);
    }
  }
});

// Use the original controls and inline script. Supply the events and focus
// missing from the test DOM, without recreating the search or its index.
function openFinder() {
  const doc = htmlDocument(html);
  const input = doc.querySelector('#search');
  const clear = doc.querySelector('#clear');
  for (const control of [input, clear]) {
    const events = new EventTarget();
    control.addEventListener = events.addEventListener.bind(events);
    control.dispatchEvent = events.dispatchEvent.bind(events);
  }
  input.value = '';
  input.focus = () => { doc.activeElement = input; };
  script.runInNewContext({ document: doc });
  return {
    doc, input, status: doc.querySelector('#status'),
    type(value) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
      return visible(doc);
    },
    clear() { clear.dispatchEvent(new Event('click')); },
  };
}

test('search combines words across labels, section owners and reader synonyms', () => {
  const { doc, status, type } = openFinder();
  assert.equal(doc.querySelector('#filter').hidden, false);
  assert.equal(status.getAttribute('role'), 'status');
  assert.equal(status.textContent, '12 links');
  for (const [term, expected] of [
    ['results', ['Results', 'Results → Curve', 'Results shortcuts']],
    ['  CURVE  results  ', ['Results → Curve']],
    ['settings', ['Settings', 'Appearance', 'Account start']],
    ['settings sections', ['Appearance', 'Account start']],
    ['start account', ['Account start']],
    ['ThEmE', ['Appearance']],
    ['updates', ['Change log']],
    ['log ch', ['Change log']],
    ['version', ['About']],
    ['system version', ['About']],
    ['date', ['Results shortcuts']],
    ['date period', ['Results shortcuts']],
    ['local tools', ['Results shortcuts', 'Board clocks', 'Board reading']],
    ['board', ['Board clocks', 'Board reading']],
    ['Vienna', ['Board clocks']],
    ['data checks', ['Board reading']],
    ['coverage', ['Board reading']],
  ]) {
    assert.deepEqual(type(term), expected, term);
    assert.equal(status.textContent, expected.length === 1 ? '1 link' : expected.length + ' links');
  }
  assert.ok(doc.querySelector('#board').hidden);
  assert.equal(doc.querySelector('#tools').hidden, false);
  assert.deepEqual(type('   '), inventory.map(([name]) => name));
});

test('unmatched and markup-like input stays plain text, and Clear restores every original link', () => {
  const { doc, input, status, type, clear } = openFinder();
  for (const term of ['nothing here', 'cs0.barta.cm', 'set-appearance', '.*', '[', '"><em>theme</em>', '#system?name=About']) {
    assert.deepEqual(type(term), []);
    assert.equal(input.value, term);
    assert.equal(status.textContent, 'No matches. Try “theme” or clear the search.');
    assert.equal(status.firstElementChild, null);
    assert.ok(doc.querySelectorAll('section, nav').every(group => group.hidden));
    assert.deepEqual(links(doc), inventory);
  }
  clear();
  assert.equal(input.value, '');
  assert.equal(doc.activeElement, input);
  assert.equal(status.textContent, '12 links');
  assert.deepEqual(visible(doc), inventory.map(([name]) => name));
  assert.deepEqual(links(doc), inventory);
});
