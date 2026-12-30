import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NOW } from '../scripts/browser/board.mjs';
import { press } from '../scripts/browser/history-controls.mjs';
import { designResults, startResultsTest } from '../scripts/browser/results.mjs';
import { configure, load, navigate, settle, waitFor } from '../scripts/browser/shots.mjs';

const phone = { width: 360, height: 844, mobile: true };
const desktop = { width: 1440, height: 900, mobile: false };
const file = new URL('../docs/results-shortcuts.html', import.meta.url).href;
const root = 'https://cs0.barta.cm/joe/';
const desks = { all: 'All desks', j: 'J', joe: 'Joe', joel: 'Joel' };

// Chrome reports the native date picker's built-in icon to CDP as a data URL.
// The document itself has no image sources and must have no resource entries.
const pickerIcon = r => r.method === 'GET' && r.url.startsWith('data:image/svg+xml;base64,');

// Read the attributes without activating a link. Only return fragments after
// checking every character of all four destinations, including their origin.
async function hashes(page, period, date) {
  const links = await page.evaluate(`[...document.links].map(a =>
    [a.textContent, a.getAttribute('href'), a.referrerPolicy, a.relList.contains('noreferrer')])`);
  assert.deepEqual(links, Object.entries(desks).map(([desk, name]) =>
    [name, root + `#results?period=${period}&date=${date}&desk=${desk}`, 'no-referrer', true]));
  return Object.fromEntries(links.map(([name, href]) => [name, href.slice(root.length)]));
}

function layout() {
  const controls = [...document.querySelectorAll('input, select, a')];
  const bad = controls.filter(el => {
    const box = el.getBoundingClientRect();
    return box.width < 44 || box.height < 44 || box.left < 0 || box.right > innerWidth ||
      el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
  });
  return {
    width: innerWidth, overflow: document.documentElement.scrollWidth > innerWidth,
    labels: [...document.querySelectorAll('label')].map(l => [l.control.id, l.firstChild.textContent.trim()]),
    controls: controls.length, bad: bad.map(el => el.id)
  };
}

async function focused(page, id) {
  assert.deepEqual(await page.evaluate(`(() => {
    const el = document.activeElement, style = getComputedStyle(el);
    return [el.id, el.matches(':focus-visible'), style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2];
  })()`), [id, true, true]);
}

async function editDate(page, value) {
  await page.evaluate(`(() => {
    const input = document.querySelector('input[type=date]');
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await focused(page, 'date');
}

async function shortcuts(page, view) {
  await navigate(page, 'about:blank');
  await waitFor(page, "location.href === 'about:blank'");
  await configure(page, view, 'light');
  const offline = value => page.s('Network.emulateNetworkConditions', {
    offline: value, latency: 0, downloadThroughput: -1, uploadThroughput: -1
  });
  await offline(true);
  const start = page.requests.length;
  const url = view.mobile ? file : file + '?period=year&date=2001-01-01#results?desk=j';
  await navigate(page, url);
  await waitFor(page, `location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`);
  await settle(page);
  const fit = async () => assert.deepEqual(await page.evaluate(`(${layout})()`), {
    width: view.width, overflow: false, labels: [['date', 'Vienna date'], ['period', 'Period']], controls: 6, bad: []
  });
  await fit();
  const today = await page.evaluate("document.getElementById('date').max");
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
  await hashes(page, 'day', today);

  await press(page, 'Tab');
  await focused(page, 'date');
  await editDate(page, '2024-01-12');
  await press(page, 'ArrowUp');
  const edited = await page.evaluate("document.getElementById('date').value");
  assert.notEqual(edited, '2024-01-12');
  await hashes(page, 'day', edited);
  await editDate(page, '2026-01-12');
  const day = await hashes(page, 'day', '2026-01-12');
  for (const invalid of ['', '2026-02-30', '9999-12-31']) {
    await editDate(page, invalid);
    const error = await page.evaluate(`(() => {
      const input = document.getElementById('date');
      const status = document.getElementById(input.getAttribute('aria-describedby'));
      return [document.links.length, input.getAttribute('aria-invalid'), status.getAttribute('role'), status.innerText];
    })()`);
    assert.deepEqual(error.slice(0, 3), [0, 'true', 'status']);
    assert.match(error[3], invalid === '9999-12-31' ? /today or earlier/i : /valid Vienna date/i);
    await fit();
    await editDate(page, '2024-02-29');
    await hashes(page, 'day', '2024-02-29');
  }
  await editDate(page, '2026-03-29');
  await hashes(page, 'day', '2026-03-29');
  // A native date input can have several internal tab stops.
  for (let i = 0; i < 5 && await page.evaluate("document.activeElement.id === 'date'"); i++) await press(page, 'Tab');
  await focused(page, 'period');
  await press(page, 'ArrowDown');
  await hashes(page, 'week', '2026-03-29');
  await press(page, 'ArrowDown');
  await focused(page, 'period');
  const month = await hashes(page, 'month', '2026-03-29');
  for (const desk of Object.keys(desks)) {
    await press(page, 'Tab');
    await focused(page, desk);
  }
  await settle(page);
  assert.equal(await page.evaluate('location.href'), url);
  assert.deepEqual(await page.evaluate("performance.getEntriesByType('resource').map(e => e.name)"), []);
  await navigate(page, 'about:blank');
  await waitFor(page, "location.href === 'about:blank'");
  assert.deepEqual(page.requests.slice(start).filter(r => !pickerIcon(r)).map(r => [r.method, r.url]),
    [['GET', url.split('#')[0]]]);
  await offline(false);
  return [day.Joe, month.Joel];
}

function boardSelection() {
  function selected(selector, key) {
    const button = document.querySelector(selector + ' button[aria-pressed="true"]');
    return button?.checkVisibility() && button.dataset[key];
  }
  return [selected('#cal', 'day'), selected('#periodSeg', 'period'), selected('#deskSeg', 'desk'),
    document.querySelector('#perLabel .cur').innerText.replace(/\s+/g, ' ')];
}

test('offline Results links work by keyboard and open the selected view on a cold loopback board', async t => {
  // The helper registers teardown for its single Chrome profile and store before loading the board.
  const { page, board } = await startResultsTest(t, phone);
  assert.match(board.url, /^http:\/\/127\.0\.0\.1:\d+\/joe\/$/);
  const record = designResults(NOW, { trackingStart: '2026-01-02' });
  delete record.receivedAt;
  await board.pushResults(record);
  for (const view of [phone, desktop]) {
    const [day, month] = await shortcuts(page, view);
    for (const [validatedHash, expected] of [
      [day, ['2026-01-12', 'day', 'joe', 'Mon 12 Jan 2026']],
      [month, ['2026-03-29', 'month', 'joel', 'March 2026']]
    ]) {
      await load(page, board.url, validatedHash.slice(1));
      await waitFor(page, `document.querySelector('#headlineTiles [data-tile="trades"] .num') &&
        document.querySelector('#cal [data-day="${expected[0]}"][aria-pressed="true"]')`);
      assert.deepEqual(await page.evaluate(`(${boardSelection})()`), expected);
    }
    assert.deepEqual(page.errors, []);
    const local = new URL(board.url).origin + '/';
    assert.deepEqual(page.requests.filter(r => r.method !== 'GET' ||
      !(r.url.startsWith(file) || r.url.startsWith(local) || pickerIcon(r))), []);
  }
});
