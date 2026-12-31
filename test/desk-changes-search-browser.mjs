import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { openIsolatedPage } from '../scripts/browser/settings-checks.mjs';
import { startSettingsTest } from '../scripts/browser/settings-run.mjs';
import { configure, navigate, THEMES, waitFor, waitForBoard } from '../scripts/browser/shots.mjs';

const screens = [[360, 800], [390, 844], [430, 932], [1024, 768], [1440, 900]]
  .map(([width, height]) => ({ width, height, mobile: width < 700 }));
const changes = Array.from({ length: 101 }, (_, i) => ({
  snapshotAt: at(NOW, i - 101), deskId: 'j', kind: 'action', sourceLabel: 'Paper book',
  summary: i === 0 ? 'Checking ALP after close.' : `Watching setup ${i}.`,
}));

async function restore(page, events) {
  await page.evaluate(`localStorage.setItem('joe-board-observed-events-v1',
    JSON.stringify({ schema: 'inspr.joe.observed-events.v1', events: ${JSON.stringify(events)} }))`);
  await page.s('Page.reload', { ignoreCache: true });
  await waitFor(page, `document.querySelector('#events li')?.textContent.includes(${JSON.stringify(events.at(-1).summary)}) &&
    document.getElementById('histCompare').innerText.includes('Change')`);
}

async function press(page, key, shift = false) {
  const input = { key, code: key, windowsVirtualKeyCode: key === 'Tab' ? 9 : 13, modifiers: shift ? 8 : 0 };
  await page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...input, text: key === 'Enter' ? '\r' : '' });
  await page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...input });
}

async function tap(page, selector) {
  const point = await page.evaluate(`(() => {
    const r = document.querySelector('${selector}').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

// Serialized into the board. Include the first result and the touch targets
// between both navigation bars, even as the last panel shrinks to zero hits.
function inspect() {
  const list = document.getElementById('events'), controls = list.previousElementSibling;
  const input = controls.querySelector('input'), clear = controls.querySelector('[aria-label="Clear search"]');
  const status = controls.querySelector('[role="status"]'), selects = [...controls.querySelectorAll('select')];
  const heading = list.parentElement.querySelector('h2'), focus = document.activeElement;
  const top = document.querySelector('header.top').getBoundingClientRect().bottom;
  const bottom = document.querySelector('.bottom-nav')?.getBoundingClientRect().top || innerHeight;
  const targets = [...controls.querySelectorAll('input, button, select')];
  const entries = list.hidden ? [] : [...list.querySelectorAll('li > div > div:first-child')];
  const fits = [heading, status, controls, ...targets, ...entries.slice(0, 1)].every(node => {
    const r = node.getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth && r.top >= top && r.bottom <= bottom && node.scrollWidth <= node.clientWidth;
  });
  return {
    screen: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
    fits: fits && document.documentElement.scrollWidth <= innerWidth,
    reachable: targets.every(node => {
      const r = node.getBoundingClientRect();
      return r.width >= 44 && r.height >= (innerWidth <= 700 ? 44 : 34) &&
        document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === node;
    }),
    heading: heading.innerText, label: input?.labels[0]?.innerText, query: input?.value, clear: clear?.disabled,
    filters: selects.map(node => node.value), entries: entries.map(node => node.textContent),
    text: status.innerText.replace(/\s+/g, ' '), range: controls.querySelector('nav span')?.innerText,
    active: focus.id || focus.getAttribute('aria-label') || (focus.matches('button') && focus.innerText),
    outlined: focus.matches(':focus-visible') && parseFloat(getComputedStyle(focus).outlineWidth) >= 2,
    rects: [heading, ...targets.filter(node => !node.closest('nav')), status].map(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return [x, y, width, height];
    }),
  };
}

async function read(page, action = '') {
  const state = await readAfterPaint(page, action, `(${inspect})()`);
  assert.ok(state.fits && state.reachable, JSON.stringify(state));
  assert.equal(state.heading, 'Desk changes');
  return state;
}

function filters(desk, kind) {
  return `const [desk, kind] = document.getElementById('events').previousElementSibling.querySelectorAll('select');
    desk.value = '${desk}'; kind.value = '${kind}';
    kind.dispatchEvent(new Event('change', { bubbles: true }))`;
}

test('local Desk changes search on Curve keeps touch, keyboard, filters and live refresh usable', async t => {
  const { browser, board, snapshot } = await startSettingsTest(t);
  await board.push(snapshot);
  const page = await openIsolatedPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  await configure(page, screens[1], 'light');
  await navigate(page, board.url + '#history');
  await waitForBoard(page, board.url, 'history');
  await restore(page, changes.slice(0, 3));
  for (const [screen, theme] of [[screens[1], 'light'], [screens.at(-1), 'dark']]) {
    await configure(page, screen, theme);
    const short = await read(page, `document.getElementById('events').scrollIntoView({ block: 'center' })`);
    assert.equal(short.query, undefined);
    assert.equal(short.range, undefined);
    assert.deepEqual(short.filters, ['all', 'all']);
    assert.deepEqual(short.entries, changes.slice(0, 3).reverse().map(e => e.summary));
  }

  await restore(page, changes);
  const url = await page.evaluate(`
    window.searchWrites = [];
    for (const method of ['setItem', 'removeItem', 'clear']) {
      const original = Storage.prototype[method];
      Storage.prototype[method] = function (...args) {
        window.searchWrites.push(method);
        return original.apply(this, args);
      };
    }
    location.href`);
  for (const screen of screens) for (const theme of THEMES) {
    const { width, height, mobile } = screen;
    await configure(page, screen, theme);
    const first = await read(page, `
      await document.fonts.ready;
      ${filters('all', 'all')};
      desk.scrollIntoView({ block: 'center' });
      desk.focus({ preventScroll: true })`);
    assert.deepEqual(first.screen, [width, height, theme]);
    assert.match(first.label, /Search changes recorded in this browser/);
    assert.equal(first.query, '');
    assert.equal(first.clear, true);
    assert.deepEqual(first.entries, changes.slice(-20).reverse().map(e => e.summary));
    assert.equal(first.range, 'Entries 1–20 of 101');
    if (!mobile) {
      await press(page, 'Tab');
      assert.equal((await read(page)).active, 'Filter events by kind');
      await press(page, 'Tab');
      assert.equal((await read(page)).active, 'Older');
    }
    if (theme === 'light' && (width === 390 || width === 1440)) {
      // Reproduce the original five Older presses, then page the matches.
      const older = () => mobile ? tap(page, '#resultsCurve nav[aria-label="Desk changes pages"] button:last-child') : press(page, 'Enter');
      for (let i = 0; i < 5; i++) await older();
      const oldest = await read(page);
      assert.equal(oldest.range, 'Entry 101 of 101');
      assert.deepEqual(oldest.entries, [changes[0].summary]);
      await page.evaluate("document.getElementById('eventsQuery').focus()");
      await page.s('Input.insertText', { text: 'setup' });
      assert.equal((await read(page)).range, 'Entries 1–20 of 100');
      if (!mobile) for (let i = 0; i < 4; i++) await press(page, 'Tab');
      await older();
      const next = await read(page);
      assert.equal(next.range, 'Entries 21–40 of 100');
      assert.deepEqual(next.entries, changes.slice(61, 81).reverse().map(e => e.summary));
      await page.evaluate("document.getElementById('eventsQuery').select()");
    } else if (mobile) await tap(page, '#eventsQuery');
    else for (let i = 0; i < 3; i++) await press(page, 'Tab', true);
    await page.s('Input.insertText', { text: 'alp' });
    const hit = await read(page);
    assert.deepEqual(hit.entries, [changes[0].summary]);
    assert.equal(hit.text, '1 desk update 1 decision · 0 issues · 0 learning items');
    assert.equal(hit.range, undefined);
    assert.equal(hit.active, 'eventsQuery');
    assert.ok(hit.outlined);
    assert.deepEqual(hit.rects, first.rects);
    const combined = await read(page, filters('j', 'decisions'));
    assert.deepEqual(combined.entries, hit.entries);
    if (theme === 'dark' && (width === 390 || width === 1440)) {
      const tick = await page.evaluate(`
        window.editor = document.activeElement;
        window.firstHit = document.querySelector('#events li');
        window.editor.setSelectionRange(1, 2);
        window.__joedesk.renders`);
      await waitFor(page, `window.__joedesk.renders > ${tick}`);
      assert.ok(await page.evaluate(`document.activeElement === editor && editor.value === 'alp' &&
        editor.selectionStart === 1 && editor.selectionEnd === 2 && document.querySelector('#events li') === firstHit`));
    }
    await page.s('Input.insertText', { text: '?!' });
    const miss = await read(page);
    assert.deepEqual(miss.entries, []);
    assert.match(miss.text, /No matching changes.*clear the search/);
    assert.deepEqual(miss.rects, first.rects);
    if (mobile) await tap(page, '[aria-label="Clear search"]');
    else {
      await press(page, 'Tab');
      assert.equal((await read(page)).active, 'Clear search');
      await press(page, 'Enter');
    }
    const cleared = await read(page);
    assert.deepEqual(cleared.filters, ['j', 'decisions']);
    assert.equal(cleared.active, 'eventsQuery');
    assert.equal(cleared.query, '');
    assert.equal(cleared.range, first.range);
    assert.deepEqual(cleared.entries, first.entries);
    assert.deepEqual(cleared.rects, first.rects);
    assert.equal(await page.evaluate('location.href'), url);
    assert.deepEqual(await page.evaluate('window.searchWrites'), []);
  }
  assert.deepEqual(page.requests.filter(r => !['GET', 'HEAD'].includes(r.method)), []);
  assert.ok(page.requests.every(r => !r.url.toLowerCase().includes('alp')));
  assert.deepEqual(page.errors, []);
});
