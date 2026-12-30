import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseRoute } from '../public/joe/route.js';
import { ACTOR, NOW, accountScenario, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch } from '../scripts/browser/cdp.mjs';
import { openIsolatedPage } from '../scripts/browser/settings-checks.mjs';
import { designFleet } from '../scripts/browser/settings-fixtures.mjs';
import { configure, load, navigate, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const file = new URL('../docs/index.html', import.meta.url).href;
const views = [{ width: 360, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }];
const root = 'https://cs0.barta.cm/joe/';
const boardLinks = [
  ['Desk', '#desk'], ['Results', '#results'], ['Results → Curve', '#results?view=curve'],
  ['Settings', '#settings'], ['System', '#system'],
  ['Appearance', '#settings/set-appearance'], ['Account start', '#settings/set-account'],
  ['Change log', '#system/set-log'], ['About', '#system/set-about'],
];
const tools = [
  ['Results shortcuts', 'results-shortcuts.html'], ['Board clocks', 'board-clocks.html'], ['Board reading', 'board-reading.html'],
];
const expected = [
  ...boardLinks.map(([name, hash]) => [name, root + hash, root + hash, 'noopener noreferrer', 'no-referrer']),
  ...tools.map(([name, path]) => [name, path, new URL(path, file).href, '', '']),
];
const headings = { Appearance: 'h-app', 'Change log': 'h-log', About: 'h-about' };

// Inspect the literal and resolved addresses. No board link is activated.
async function destinations(page) {
  const links = await page.evaluate(`[...document.links].map(a =>
    [a.querySelector('.name').textContent, a.getAttribute('href'), a.href, a.rel, a.referrerPolicy])`);
  assert.deepEqual(links, expected);
  return links.filter(([name]) => Object.hasOwn(headings, name)).map(([name, , href]) => [name, new URL(href).hash]);
}

function layout() {
  const search = document.querySelector('input');
  const controls = [...document.querySelectorAll('input, button, a')].filter(el => el.checkVisibility());
  const bad = controls.filter(el => {
    const box = el.getBoundingClientRect();
    return box.width < 44 || box.height < 44 || box.left < 0 || box.right > innerWidth ||
      el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
  });
  return {
    size: [innerWidth, innerHeight], overflow: document.documentElement.scrollWidth > innerWidth,
    count: controls.length, bad: bad.map(el => el.id || el.innerText),
    label: search.labels[0].innerText, aligned: search.offsetHeight === document.querySelector('button').offsetHeight,
    status: document.querySelector('[role="status"][aria-live="polite"]').innerText,
  };
}

async function key(page, key, focus, modifiers = 0) {
  const send = type => page.s('Input.dispatchKeyEvent', {
    type, key, code: key, modifiers, windowsVirtualKeyCode: key === 'Tab' ? 9 : 13,
    text: key === 'Enter' && type === 'keyDown' ? '\r' : '',
  });
  await withCleanup(() => send('keyDown'), () => send('keyUp'), 'Key press and release failed');
  assert.deepEqual(await page.evaluate(`(() => {
    const el = document.activeElement, style = getComputedStyle(el);
    return [el.id || el.querySelector('.name')?.textContent, el.matches(':focus-visible'),
      style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2];
  })()`), [focus, true, true]);
}

async function finder(page, view) {
  await navigate(page, 'about:blank');
  await waitFor(page, "location.href === 'about:blank'");
  await configure(page, view, 'light');
  const offline = value => page.s('Network.emulateNetworkConditions', {
    offline: value, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
  });
  await offline(true);
  const start = page.requests.length;
  const url = view.mobile ? file : file + '?search=theme#system/set-about';
  await navigate(page, url);
  await waitFor(page, `location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`);
  await settle(page);
  const entries = await page.evaluate('history.length');
  const fit = async (count, status) => assert.deepEqual(await page.evaluate(`(${layout})()`), {
    size: [view.width, view.height], overflow: false, count, bad: [], label: 'Search links', aligned: true, status,
  });
  assert.equal(await page.evaluate('navigator.onLine'), false);
  await fit(14, '12 links');
  const bookmarks = await destinations(page);

  // Keep optional visual inspection in the same offline tab and private run directory.
  if (process.env.JOED_FINDER_SHOTS === '1' && process.env.JOED_QA_DIR) {
    const height = await page.evaluate('document.documentElement.scrollHeight');
    const { data } = await page.s('Page.captureScreenshot', {
      captureBeyondViewport: true, clip: { x: 0, y: 0, width: view.width, height, scale: 1 },
    });
    await writeFile(join(process.env.JOED_QA_DIR, 'finder-' + view.width + '.png'), Buffer.from(data, 'base64'), { flag: 'wx' });
  }

  await key(page, 'Tab', 'search');
  await page.s('Input.insertText', { text: 'theme' });
  await fit(3, '1 link');
  await destinations(page);
  await key(page, 'Tab', 'clear');
  await key(page, 'Tab', 'Appearance');
  await key(page, 'Tab', 'clear', 8); // Shift+Tab
  await key(page, 'Enter', 'search');
  await fit(14, '12 links');
  await page.s('Input.insertText', { text: '<b>theme</b>' });
  await fit(2, 'No matches. Try “theme” or clear the search.');
  await destinations(page);
  await key(page, 'Tab', 'clear');
  await key(page, 'Enter', 'search');
  await fit(14, '12 links');
  await key(page, 'Tab', 'clear');
  for (const [name] of expected) await key(page, 'Tab', name);
  await destinations(page);
  await settle(page);
  assert.deepEqual(await page.evaluate(`[location.href, history.length, localStorage.length, sessionStorage.length,
    performance.getEntriesByType('resource').map(e => e.name)]`), [url, entries, 0, 0, []]);
  await navigate(page, 'about:blank');
  await waitFor(page, "location.href === 'about:blank'");
  assert.deepEqual(page.requests.slice(start).map(r => [r.method, r.url]), [['GET', url.split('#')[0]]]);
  await offline(false);
  return bookmarks;
}

async function arrival(page, url, view, name, hash) {
  const { screen, anchor } = parseRoute(hash);
  await load(page, url, hash.slice(1));
  await waitFor(page, screen === 'settings' ? 'document.querySelector("#setMain input[data-field]")'
    : 'document.querySelector("#log .log-empty")?.textContent === "Nothing has been sent to the desks yet."');
  await settle(page, 'await document.fonts.ready');
  assert.deepEqual(await page.evaluate(`(() => {
    const heading = document.getElementById('${anchor}').querySelector('h2[tabindex="-1"]');
    const box = heading.getBoundingClientRect();
    const header = document.querySelector('header.top').getBoundingClientRect().bottom;
    return {
      size: [innerWidth, innerHeight], href: location.href, screen: document.body.dataset.screen,
      heading: heading.id, label: heading.textContent, focused: document.activeElement === heading,
      visible: heading.checkVisibility() && box.height > 0 && box.top >= header && box.bottom <= innerHeight,
    };
  })()`), {
    size: [view.width, view.height], href: url + '#' + screen, screen,
    heading: headings[name], label: name, focused: true, visible: true,
  });
}

test('offline board finder supports keyboard search and section bookmarks on a cold loopback board', async t => {
  const { snapshot, history } = scenario(NOW);
  const board = await startBoard({ history, accountHistory: accountScenario(NOW), fleetConfig: designFleet(), fleetActions: [] });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  assert.match(board.url, /^http:\/\/127\.0\.0\.1:\d+\/joe\/$/);
  board.setNow(NOW);
  assert.equal((await board.push(snapshot)).status, 200);
  board.setNow(at(NOW, 9));
  browser = await launch({ commandTimeout: 30000, hostRules: 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1' });
  const page = await openIsolatedPage(browser, { timeZone: 'America/New_York' });
  for (const view of views) {
    const bookmarks = await finder(page, view);
    assert.equal(bookmarks.length, 3);
    await page.setHeaders({ 'x-auth-request-user': ACTOR });
    for (const [name, hash] of bookmarks) {
      await arrival(page, board.url, view, name, hash);
      t.diagnostic(`${view.width}px ${hash} focused ${name} in view at #${parseRoute(hash).screen}`);
    }
    await page.setHeaders({});
  }
  assert.deepEqual(page.errors, []);
  assert.equal(page.routing.errors, 0);
  const local = new URL(board.url).origin + '/';
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || !(r.url.startsWith(file) || r.url.startsWith(local))), []);
});
