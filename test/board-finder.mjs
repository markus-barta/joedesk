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
const originals = [
  ['Results shortcuts', 'results-shortcuts.html'],
  ['Board clocks', 'board-clocks.html'],
  ['Board reading', 'board-reading.html'],
];
const optional = [
  ['Account drawdown', 'account-drops/account-drops.html'],
  ['Account daily changes', 'account-daily-gaps/account-daily-gaps.html'],
  ['Desk exposure', 'desk-exposure/desk-exposure.html'],
  ['Curve change example', 'examples/curve-comparison.html'],
  ['Curve keyboard practice', 'curve-keys/curve-keys.html'],
  ['Curve link builder', 'curve-links/curve-links.html'],
  ['Results week', 'results-week/results-week.html'],
  ['Results by symbol', 'results-symbols/results-symbols.html'],
  ['Calendar and Result', 'results-reconciliation/results-reconciliation.html'],
];
const tools = [...originals, ...optional];
const inventory = [...board.map(([name, hash]) => [name, root + hash]), ...tools];
const label = link => link.querySelector('.name').textContent;
const links = doc => doc.querySelectorAll('a').map(link => [label(link), link.getAttribute('href')]);
const visible = doc => doc.querySelectorAll('a').filter(link => !link.closest('[hidden]')).map(label);

test('the docs entry links to the four files to save together and nine optional pages in subfolders', () => {
  const readme = new URL('README.md', file);
  const text = readFileSync(readme, 'utf8');
  const files = [...text.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].map(([, name, path]) => [name, path]);
  assert.deepEqual(files, [['Board bookmarks', 'index.html'], ...tools]);
  for (const [, path] of files) assert.ok(statSync(new URL(path, readme)).isFile(), path);
  for (const [name, path] of optional) {
    assert.ok(text.includes(`\`${path.split('/')[0]}/\` | [${name}](${path})`), path);
  }
  assert.match(text, /together in one folder/i);
  assert.ok(text.includes('Open `index.html` directly'));
  assert.match(text, /offline\. Opening a board link requires board access/i);
});

test('without JavaScript every bookmark and local tool is a visible, literal link', () => {
  const doc = htmlDocument(html);
  assert.equal(doc.querySelector('html').getAttribute('lang'), 'en');
  assert.ok(doc.querySelector('#filter').hidden);
  assert.deepEqual(links(doc), inventory);
  assert.deepEqual(visible(doc), inventory.map(([name]) => name));
  assert.deepEqual(links(doc.querySelector('#tools')), tools);
  assert.equal(doc.querySelectorAll('#tools a').length, 12);
  for (const link of doc.querySelectorAll('#tools a')) {
    assert.ok(link.querySelector('small').textContent.trim(), label(link));
    assert.ok(link.dataset.terms.trim(), label(link));
  }
  assert.match(doc.querySelector('#tools p').textContent, /raw HTML[\s\S]*subfolder[\s\S]*offline/i);
  assert.match(doc.querySelector('#board p').textContent, /need board access and open in a new tab/i);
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
    assert.equal(link.getAttribute('target'), '_blank');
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
  assert.equal(status.textContent, '21 links');
  for (const [term, expected] of [
    ['results', ['Results', 'Results → Curve', 'Results shortcuts', 'Results week', 'Results by symbol', 'Calendar and Result']],
    ['Curve', ['Results → Curve', 'Curve change example', 'Curve keyboard practice', 'Curve link builder']],
    ['  CURVE  results  ', ['Results → Curve']],
    ['comparison', ['Curve change example', 'Curve link builder']],
    ['account', ['Account start', 'Account drawdown', 'Account daily changes']],
    ['desk', ['Desk', 'Desk exposure', 'Curve link builder']],
    ['gaps', ['Board reading', 'Account daily changes']],
    ['calendar', ['Results shortcuts', 'Results week', 'Calendar and Result']],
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
    ['local tools', tools.map(([name]) => name)],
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

test('specific searches isolate each optional guide or tool and hide empty groups', () => {
  const { doc, status, type } = openFinder();
  for (const [name, ...queries] of [
    ['Account drawdown', 'drawdown', 'max draw', 'biggest drop', 'from high', 'distance from the high'],
    ['Account daily changes', 'daily gaps', 'account missing', 'Sunday'],
    ['Desk exposure', 'exposure', 'gross net', 'concentration'],
    ['Curve change example', 'Curve change', 'chart comparison', 'starting readings'],
    ['Curve keyboard practice', 'Curve keyboard', 'keys curve', 'page up', 'slider plot'],
    ['Curve link builder', 'compare desks', 'two desks', 'two-desk comparison', 'curve link', '  DeSkS   CoMp  '],
    ['Results week', 'week', 'two months', 'September October'],
    ['Results by symbol', 'symbol', 'fees', 'trades sym'],
    ['Calendar and Result', 'calendar closes', 'day result', 'open positions', 'reconciliation'],
  ]) {
    for (const query of queries) {
      assert.deepEqual(type(query), [name], query);
      assert.equal(status.textContent, '1 link');
      assert.ok(doc.querySelectorAll('#board, nav').every(group => group.hidden));
      assert.equal(doc.querySelector('#tools').hidden, false);
    }
  }
  assert.deepEqual(type('theme'), ['Appearance']);
  assert.ok(doc.querySelector('#tools').hidden);
  assert.ok(doc.querySelector('#pages').closest('nav').hidden);
  assert.equal(doc.querySelector('#sections').closest('nav').hidden, false);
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
  assert.equal(status.textContent, '21 links');
  assert.deepEqual(visible(doc), inventory.map(([name]) => name));
  assert.deepEqual(links(doc), inventory);
});
