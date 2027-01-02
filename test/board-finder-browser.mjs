import assert from 'node:assert/strict';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { parseRoute } from '../public/joe/route.js';
import { ACTOR, NOW, accountScenario, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch } from '../scripts/browser/cdp.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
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
const expected = [
  ...boardLinks.map(([name, hash]) => [name, root + hash, '_blank', 'noopener noreferrer', 'no-referrer']),
  ...tools.map(([name, path]) => [name, path, '', '', '']),
];
const headings = { Appearance: 'h-app', 'Change log': 'h-log', About: 'h-about' };

// Reproduce a download using only the listed files, with no server or repository assets.
async function savedCopy(t) {
  const dir = scratch('joed-finder-', process.env.JOED_QA_DIR, { removeOnDiscard: true });
  t.after(() => discard(dir, 'saved finder', { strict: true }));
  for (const path of ['index.html', ...tools.map(([, path]) => path)]) {
    const target = join(dir, path);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(new URL(path, file), target);
  }
  return pathToFileURL(join(dir, 'index.html')).href;
}

// Inspect the literal and resolved addresses. No board link is activated.
async function destinations(page, base = file) {
  const links = await page.evaluate(`[...document.links].map(a =>
    [a.querySelector('.name').textContent, a.getAttribute('href'), a.href, a.target, a.rel, a.referrerPolicy])`);
  assert.deepEqual(links, expected.map(([name, path, ...attrs]) => [name, path, new URL(path, base).href, ...attrs]));
  return links.filter(([name]) => Object.hasOwn(headings, name)).map(([name, , href]) => [name, new URL(href).hash]);
}

function layout() {
  const search = document.querySelector('input');
  const controls = [...document.querySelectorAll('input, button, a')].filter(el => el.checkVisibility());
  const bad = controls.filter(el => {
    const box = el.getBoundingClientRect();
    const description = el.querySelector('#tools small');
    return box.width < 44 || box.height < 44 || box.left < 0 || box.right > innerWidth ||
      (description && (!description.checkVisibility() || parseFloat(getComputedStyle(description).fontSize) < 14)) ||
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

async function finder(page, view, copy) {
  await navigate(page, 'about:blank');
  await waitFor(page, "location.href === 'about:blank'");
  await configure(page, view, 'light');
  const offline = value => page.s('Network.emulateNetworkConditions', {
    offline: value, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
  });
  await offline(true);
  const fit = async (count, status) => assert.deepEqual(await page.evaluate(`(${layout})()`), {
    size: [view.width, view.height], overflow: false, count, bad: [], label: 'Search links', aligned: true, status,
  });
  const savedStart = page.requests.length;
  const disableScripts = value => page.s('Emulation.setScriptExecutionDisabled', { value });
  await disableScripts(true);
  await withCleanup(async () => {
    await navigate(page, copy);
    await waitFor(page, `location.href === ${JSON.stringify(copy)} && document.readyState === 'complete'`);
    assert.deepEqual(await page.evaluate(`[navigator.onLine, document.querySelector('#filter').hidden]`), [false, true]);
    await fit(21, '');
    await destinations(page, copy);
    for (const [name] of expected) await key(page, 'Tab', name);
  }, () => disableScripts(false), 'Checking the saved copy and restoring scripts failed');
  assert.deepEqual(page.requests.slice(savedStart).map(r => [r.method, r.url]), [['GET', copy]]);

  const start = page.requests.length;
  const url = view.mobile ? file : file + '?search=theme#system/set-about';
  await navigate(page, url);
  await waitFor(page, `location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`);
  await settle(page);
  const entries = await page.evaluate('history.length');
  assert.equal(await page.evaluate('navigator.onLine'), false);
  await fit(23, '21 links');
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
  async function search(text, names, groups = ['tools-title']) {
    await page.s('Input.insertText', { text });
    const status = names.length ? (names.length === 1 ? '1 link' : names.length + ' links')
      : 'No matches. Try “theme” or clear the search.';
    await fit(names.length + 2, status);
    assert.deepEqual(await page.evaluate(`[
      document.querySelector('#search').value,
      [...document.links].filter(a => a.checkVisibility()).map(a => a.querySelector('.name').textContent),
      [...document.querySelectorAll('section, nav')].filter(el => el.checkVisibility()).map(el => el.getAttribute('aria-labelledby')),
      location.href, history.length, localStorage.length, sessionStorage.length,
    ]`), [text, names, groups, url, entries, 0, 0], text);
    await destinations(page);
    await key(page, 'Tab', 'clear');
    if (names.length) {
      await key(page, 'Tab', names[0]);
      await key(page, 'Tab', 'clear', 8); // Shift+Tab
    }
    await key(page, 'Enter', 'search');
    await fit(23, '21 links');
  }
  await search('theme', ['Appearance'], ['board-title', 'sections']);
  await search('<b>theme</b>', [], []);
  await search('Curve', ['Results → Curve', 'Curve change example', 'Curve keyboard practice', 'Curve link builder'],
    ['board-title', 'pages', 'tools-title']);
  await search('drawdown', ['Account drawdown']);
  await search('daily gaps', ['Account daily changes']);
  await search('exposure', ['Desk exposure']);
  await search('starting readings', ['Curve change example']);
  await search('Curve keyboard', ['Curve keyboard practice']);
  await search('  CoMp   dEsK  ', ['Curve link builder']);
  await search('compare desks', ['Curve link builder']);
  await search('week', ['Results week']);
  await search('symbol', ['Results by symbol']);
  await search('fees', ['Results by symbol']);
  await search('calendar closes', ['Calendar and Result']);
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
  const copy = await savedCopy(t);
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
    const bookmarks = await finder(page, view, copy);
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
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || !(r.url === copy || r.url.startsWith(file) || r.url.startsWith(local))), []);
});
