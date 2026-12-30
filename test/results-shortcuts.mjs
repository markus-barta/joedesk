import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Script } from 'node:vm';
import { htmlDocument } from './fixtures/preview-dom.mjs';
import { parseRoute } from '../public/joe/route.js';

// preview-dom registers the same read-only import mappings used by the board.
const { parseResultsRoute, resultsRoute } = await import('../public/joe/results-model.js');
const file = new URL('../docs/results-shortcuts.html', import.meta.url);
const html = readFileSync(file, 'utf8');
const script = new Script(html.match(/<script>([\s\S]*?)<\/script>/)[1], { filename: file.pathname });
const root = 'https://cs0.barta.cm/joe/';
const desks = { all: 'All desks', j: 'J', joe: 'Joe', joel: 'Joel' };

// Run the entire inline script on its own markup. Supply just the clock and
// the native control events missing from the test DOM, including raw bad values
// that a browser's date field would normally turn into an empty string.
function openShortcuts(now = '2026-12-30T12:00:00Z') {
  const document = htmlDocument(html);
  const date = document.querySelector('#date');
  const period = document.querySelector('#period');
  period.value = period.querySelector('option').getAttribute('value');
  for (const control of [date, period]) {
    const events = new EventTarget();
    control.addEventListener = events.addEventListener.bind(events);
    control.set = (value, type = 'input') => {
      control.value = value;
      events.dispatchEvent(new Event(type));
    };
  }
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
  }
  script.runInNewContext({ document, window: new EventTarget(), Date: Clock });
  return { document, date, period, status: document.querySelector('#status'),
    links: document.querySelectorAll('a'), setTime(time) { now = time; } };
}

function checkLinks(page, value, date) {
  const period = value === 'year' ? 'ytd' : value;
  assert.equal(page.links.length, 4);
  for (const [i, desk] of Object.keys(desks).entries()) {
    const link = page.links[i];
    assert.equal(link.textContent, desks[desk]);
    const literal = link.getAttribute('href');
    const query = `period=${value}&date=${date}&desk=${desk}`;
    assert.equal(literal, root + '#results?' + query);
    const route = parseRoute(literal.slice(root.length));
    assert.deepEqual(route, { screen: 'results', anchor: null, query, known: true });
    const selection = parseResultsRoute(route.query);
    assert.deepEqual(selection, { period, date, desk });
    assert.equal(resultsRoute(selection), route.query);
  }
}

test('all five periods and four named desk links round-trip through the board', () => {
  const page = openShortcuts();
  const options = page.period.querySelectorAll('option').map(o => [o.getAttribute('value'), o.textContent]);
  assert.deepEqual(options, [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['all', 'All time']]);
  for (const date of ['2026-01-12', '2000-02-29', '2024-02-29', '2026-03-29', '2026-10-25']) {
    page.date.set(date);
    for (const [value] of options) {
      page.period.set(value, 'change');
      checkLinks(page, value, date);
    }
  }
});

test('the default and latest allowed day cross Vienna midnight in every host zone', t => {
  const original = process.env.TZ;
  t.after(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });
  for (const zone of ['UTC', 'America/New_York', 'Asia/Tokyo']) {
    process.env.TZ = zone;
    for (const [instant, today] of [
      ['2026-01-11T22:59:59Z', '2026-01-11'], ['2026-01-11T23:00:00Z', '2026-01-12'],
      ['2026-03-28T23:00:00Z', '2026-03-29'], ['2026-03-29T21:59:59Z', '2026-03-29'],
      ['2026-03-29T22:00:00Z', '2026-03-30'], ['2026-10-24T22:00:00Z', '2026-10-25'],
      ['2026-10-25T00:30:00Z', '2026-10-25'], ['2026-10-25T01:30:00Z', '2026-10-25'],
      ['2026-10-25T22:59:59Z', '2026-10-25'], ['2026-10-25T23:00:00Z', '2026-10-26']
    ]) {
      const page = openShortcuts(instant);
      assert.equal(page.date.value, today, zone + ' ' + instant);
      assert.equal(page.date.max, today);
      checkLinks(page, 'day', today);
    }
    const page = openShortcuts('2026-03-29T21:59:59Z');
    page.date.set('2026-03-30');
    assert.equal(page.document.querySelectorAll('a[href]').length, 0);
    page.setTime('2026-03-29T22:00:00Z');
    page.date.set('2026-03-30', 'change');
    checkLinks(page, 'day', '2026-03-30');
    page.date.set('2024-02-29');
    checkLinks(page, 'day', '2024-02-29');
  }
});

test('invalid edits remove every destination immediately and correction restores the latest choice', () => {
  const page = openShortcuts();
  const { date, period, status, document } = page;
  assert.equal(date.getAttribute('aria-describedby'), status.id);
  assert.equal(status.getAttribute('role'), 'status');
  function unavailable(control, message) {
    assert.equal(control.getAttribute('aria-invalid'), 'true');
    assert.match(status.textContent, message);
    assert.equal(document.querySelectorAll('a[href]').length, 0);
  }
  for (const value of ['', '0000-01-01', '1900-02-29', '2026-02-29', '2026-02-30', '2026-04-31', '2026-13-01',
    '2026-00-01', '2026-01-00', '2026-1-2', '2026-01-12T00:00Z', '2026-01-12&desk=j', ' 2026-01-12']) {
    date.set(value);
    unavailable(date, /valid Vienna date/i);
    date.set('2024-02-29', 'change');
    assert.equal(date.getAttribute('aria-invalid'), 'false');
    checkLinks(page, 'day', '2024-02-29');
  }
  date.set('2026-12-31');
  period.set('year');
  unavailable(date, /today or earlier/i);
  date.set('2026-12-30');
  checkLinks(page, 'year', '2026-12-30');
  for (const value of ['', 'ytd', 'constructor', 'day&date=2001-01-01', 'https://invalid.example/']) {
    period.set(value);
    unavailable(period, /period/i);
    period.set('week');
    checkLinks(page, 'week', '2026-12-30');
  }
});

test('the guide points to the local page and the only destinations are private, reader-activated links', () => {
  const guide = new URL('../docs/joe-data-contract.md', import.meta.url);
  const text = readFileSync(guide, 'utf8');
  const section = text.split(/^## Results\b/m)[1].split(/^## /m)[0];
  assert.match(section, /\[Results shortcuts\]\(results-shortcuts\.html\)/);
  assert.ok(text.includes(root));
  const { document, links } = openShortcuts();
  assert.equal(document.querySelector('html').getAttribute('lang'), 'en');
  for (const link of links) {
    assert.match(link.getAttribute('rel'), /\bnoreferrer\b/);
    assert.equal(link.getAttribute('referrerpolicy'), 'no-referrer');
  }
  assert.match(document.querySelector('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'), /default-src 'none'/);
  assert.equal(document.querySelector('meta[http-equiv="x-dns-prefetch-control"]').getAttribute('content'), 'off');
  assert.doesNotMatch(html, /<(?:base|link|form|iframe|img|object)\b|\b(?:src|ping|on\w+)=|url\(|@import|http-equiv="refresh"/i);
  assert.doesNotMatch(html, /\b(?:location|history|fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|clipboard|localStorage|sessionStorage|indexedDB|cookie|window\.open)\b/i);
  assert.deepEqual(html.match(/https?:\/\/[^#"'\s]+/g), [root]);
});
