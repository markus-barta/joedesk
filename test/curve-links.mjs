import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Script } from 'node:vm';
import { htmlDocument } from './fixtures/preview-dom.mjs';
import { curveQuery, parseRoute, routeHash } from '../public/joe/route.js';

// preview-dom installs the board's import mappings before History loads.
const { DESK_IDS, HISTORY_MEASURES, historyRouteQuery, parseHistoryRoute } = await import('../public/joe/history-model.js');
const { HS, historyQuery, readHistoryRoute } = await import('../public/joe/history.js');
const file = new URL('../docs/curve-links/curve-links.html', import.meta.url);
const html = readFileSync(file, 'utf8');
const script = new Script(html.match(/<script>([\s\S]*?)<\/script>/)[1], { filename: file.pathname });
const root = 'https://cs0.barta.cm/joe/';
const names = { j: 'J', joe: 'Joe', joel: 'Joel' };
const ranges = { day: ['1d', '24 hours'], week: ['1w', '7 days'], month: ['1m', '30 days'],
  ytd: ['ytd', 'This year'], fit: ['all', 'All history'] };
const measures = { change: 'Change', money: 'Money' };

// Run the whole script against the saved markup. Supply the native checked
// properties, radio grouping and events that the Node DOM doesn't implement.
function openPage() {
  const document = htmlDocument(html);
  document.querySelector('noscript').remove();
  const byId = id => document.getElementById(id);
  const inputs = document.querySelectorAll('input');
  for (const control of [...inputs, byId('reset')]) {
    const events = new EventTarget();
    control.addEventListener = events.addEventListener.bind(events);
    control.dispatchEvent = events.dispatchEvent.bind(events);
  }
  for (const input of inputs) {
    input.name = input.getAttribute('name');
    input.value = input.getAttribute('value');
    input.checked = input.defaultChecked = input.hasAttribute('checked');
  }
  script.runInNewContext({ document, window: new EventTarget() });
  assert.equal(byId('builder').hidden, false);
  const controls = Object.fromEntries(inputs.map(input => [input.value, input]));
  function choose(...values) {
    for (const value of values) {
      const input = controls[value];
      if (input.getAttribute('type') === 'radio') {
        for (const other of inputs) if (other.name === input.name) other.checked = other === input;
      } else input.checked = !input.checked;
      input.dispatchEvent(new Event('change'));
    }
  }
  return { document, byId, inputs, controls, choose, reset: () => byId('reset').dispatchEvent(new Event('click')) };
}

function checkLink(link, expected) {
  const href = link.getAttribute('href');
  const query = curveQuery(historyRouteQuery(expected));
  assert.equal(href, root + routeHash({ screen: 'results', query }));
  assert.equal(link.getAttribute('target'), '_blank');
  assert.equal(link.getAttribute('referrerpolicy'), 'no-referrer');
  assert.deepEqual(link.getAttribute('rel').split(/\s+/).sort(), ['noopener', 'noreferrer']);
  const route = parseRoute(new URL(href).hash);
  assert.deepEqual(route, { screen: 'results', query, anchor: null, known: true });
  assert.deepEqual(parseHistoryRoute(route.query), expected);
  return href;
}

function selection(page, desks, range = 'week', measure = 'change') {
  const { byId, document } = page;
  assert.equal(byId('destination').hidden, false);
  assert.deepEqual(document.querySelectorAll('a[href]'), [byId('open')]);
  const who = desks.length === 3 ? 'All desks' : desks.map(id => names[id]).join(' and ');
  const [preset, period] = ranges[range];
  const details = period + ' · ' + measures[measure];
  assert.equal(byId('who').textContent, who);
  assert.equal(byId('details').textContent, details);
  assert.equal(byId('open').getAttribute('aria-label'), 'Open Results → Curve for ' + who + ', ' + details + ' (new tab)');
  const href = checkLink(byId('open'), { desks, preset, measure });
  assert.equal(byId('address').textContent, href);
  return href;
}

function noLink({ byId, document }, message) {
  assert.equal(byId('who').textContent, message);
  assert.equal(byId('destination').hidden, true);
  assert.equal(byId('address').textContent, '');
  assert.equal(byId('open').getAttribute('aria-label'), null);
  assert.equal(document.querySelectorAll('a[href]').length, 0);
}

test('all 70 Curve links, including 30 pairs, replace a parked window and round-trip through History', t => {
  const saved = { ...HS };
  t.after(() => Object.assign(HS, saved));
  const page = openPage();
  assert.deepEqual(page.inputs.map(input => [input.name, input.getAttribute('type'), input.value, input.parentElement.textContent.trim()]), [
    ...DESK_IDS.map(id => ['desk', 'checkbox', id, names[id]]),
    ...Object.entries(ranges).map(([range, [, label]]) => ['range', 'radio', range, label]),
    ...HISTORY_MEASURES.map(mode => ['mode', 'radio', mode, measures[mode]])
  ]);
  const links = new Set(), pairs = new Set();
  for (let mask = 1; mask < 1 << DESK_IDS.length; mask++) {
    const desks = DESK_IDS.filter((_, i) => mask & (1 << i));
    for (const id of DESK_IDS.toReversed()) {
      if (page.controls[id].checked !== desks.includes(id)) page.choose(id);
    }
    for (const [range, [preset]] of Object.entries(ranges)) {
      page.choose(range);
      for (const measure of HISTORY_MEASURES) {
        page.choose(measure);
        const href = selection(page, desks, range, measure);
        links.add(href);
        if (desks.length === 2) pairs.add(href);

        Object.assign(HS, { desks: [], preset: '1w', measure: 'change', view: [1000, 61000], follow: false });
        const route = parseRoute(new URL(href).hash);
        readHistoryRoute(new URLSearchParams(route.query));
        assert.deepEqual([HS.desks, HS.preset, HS.measure, HS.view, HS.follow], [desks, preset, measure, null, true]);
        assert.equal(root + routeHash({ screen: route.screen, query: curveQuery(historyQuery()) }), href);
      }
    }
  }
  assert.equal(links.size, 70);
  assert.equal(pairs.size, 30);
});

test('one tap adds or removes a desk, including in reverse order, and Reset restores the starting link', () => {
  const page = openPage();
  const initial = selection(page, ['j', 'joel']);
  assert.equal(initial, root + '#results?view=curve&range=week&desk=j,joel&mode=change');
  assert.equal(page.byId('selection').getAttribute('role'), 'status');
  page.choose('joe');
  selection(page, DESK_IDS);
  page.choose('j', 'fit', 'money');
  selection(page, ['joe', 'joel'], 'fit', 'money');
  page.choose('joel');
  selection(page, ['joe'], 'fit', 'money');
  page.choose('joe');
  noLink(page, 'Choose at least one desk.');
  page.choose('month');
  noLink(page, 'Choose at least one desk.');
  page.choose('joel', 'j');
  selection(page, ['j', 'joel'], 'month', 'money');
  page.reset();
  assert.equal(selection(page, ['j', 'joel']), initial);
  assert.deepEqual(page.inputs.filter(input => input.checked).map(input => input.value), ['j', 'joel', 'week', 'change']);
});

test('invalid choices clear the previous destination until the controls are valid again', () => {
  const page = openPage();
  const initial = selection(page, ['j', 'joel']);
  for (const [key, property, bad] of [
    ['j', 'value', 'joel'], ['joel', 'value', 'joe&mode=money'], ['week', 'value', '__proto__'],
    ['change', 'value', 'toString'], ['week', 'checked', false], ['money', 'checked', true]
  ]) {
    const input = page.controls[key], original = input[property];
    input[property] = bad;
    input.dispatchEvent(new Event('change'));
    noLink(page, 'Check your choices.');
    input[property] = original;
    input.dispatchEvent(new Event('change'));
    assert.equal(selection(page, ['j', 'joel']), initial);
  }
});

test('without script only the three static week comparisons are offered', () => {
  const document = htmlDocument(html);
  assert.ok(document.getElementById('builder').hidden);
  assert.equal(document.getElementById('open').getAttribute('href'), null);
  const links = document.querySelectorAll('noscript a[href]');
  assert.equal(links.length, 3);
  assert.equal(document.querySelectorAll('a[href]').length, links.length);
  for (const [i, desks] of [['j', 'joel'], ['j', 'joe'], ['joe', 'joel']].entries()) {
    assert.equal(links[i].textContent, 'Compare ' + desks.map(id => names[id]).join(' and '));
    checkLink(links[i], { desks, preset: '1w', measure: 'change' });
  }
});

test('the README opens the standalone file and the page has no external inputs or automatic actions', () => {
  const readme = new URL('README.md', file);
  const instructions = readFileSync(readme, 'utf8');
  const [, relative] = instructions.match(/\]\((\.\/curve-links\.html)\)/);
  assert.equal(new URL(relative, readme).href, file.href);
  assert.match(instructions, /Download raw file/);
  assert.match(instructions, /open the saved .* in a browser/i);
  assert.match(html, /default-src 'none'.*base-uri 'none'.*form-action 'none'/);
  assert.doesNotMatch(html, /<(?:base|link|form|iframe|img|object)\b|\bsrc=|@import|url\(|http-equiv="refresh"/i);
  assert.doesNotMatch(html, /fetch\(|XMLHttpRequest|sendBeacon|WebSocket|clipboard|Storage|indexedDB|cookie|location|window\.open|\.click\(/i);
});
