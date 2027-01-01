import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, at } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { openIsolatedPage } from '../scripts/browser/settings-checks.mjs';
import { startSettingsTest } from '../scripts/browser/settings-run.mjs';
import { configure, navigate, waitFor, waitForBoard } from '../scripts/browser/shots.mjs';

const screens = [{ width: 360, height: 800, mobile: true }, { width: 1440, height: 900, mobile: false }];
const boundary = ['2025-12-31T22:59:59.000Z', '2025-12-31T23:00:00.000Z', '2026-01-01T22:59:59.000Z'];
const changes = Array.from({ length: 83 }, (_, i) => ({
  snapshotAt: boundary[i] ?? at('2026-01-01T23:00Z', i - 3), deskId: 'j', kind: 'action',
  sourceLabel: 'Paper book', summary: `Watching ALP ${i + 1}.`,
}));
const summaries = rows => rows.slice().reverse().map(e => e.summary);

async function restore(page, events) {
  await page.evaluate(`localStorage.setItem('joe-board-observed-events-v1',
    JSON.stringify({ schema: 'inspr.joe.observed-events.v1', events: ${JSON.stringify(events)} }))`);
  await page.s('Page.reload', { ignoreCache: true });
  await waitFor(page, `document.querySelector('#events li')?.textContent.includes(${JSON.stringify(events.at(-1).summary)}) &&
    document.getElementById('histCompare').innerText.includes('Change')`);
  await page.evaluate(`(() => {
    const url = location.href, stored = JSON.stringify([localStorage, sessionStorage]);
    let written = false;
    for (const method of ['setItem', 'removeItem', 'clear']) {
      const original = Storage.prototype[method];
      Storage.prototype[method] = function (...args) {
        written = true;
        return original.apply(this, args);
      };
    }
    window.deskLogUnchanged = () => url === location.href && stored === JSON.stringify([localStorage, sessionStorage]) && !written;
  })()`);
}

async function press(page, key) {
  const digit = /^\d$/.test(key);
  const input = {
    key, code: digit ? 'Digit' + key : key, windowsVirtualKeyCode: digit ? key.charCodeAt(0) : key === 'Tab' ? 9 : 13,
  };
  await page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...input, text: digit ? key : key === 'Enter' ? '\r' : '' });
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

// Inspect the real controls and rendered rows between the two navigation bars.
function inspect() {
  const list = document.getElementById('events'), controls = list.previousElementSibling;
  const heading = list.parentElement.querySelector('h2'), status = controls.querySelector('[role="status"]');
  const day = controls.querySelector('#eventsDay'), all = controls.querySelector('button[aria-controls="eventsDay"]');
  const targets = [...controls.querySelectorAll('input, button, select')], focus = document.activeElement;
  const rows = list.hidden ? [] : [...list.querySelectorAll('li')];
  const top = document.querySelector('header.top').getBoundingClientRect().bottom;
  const bottom = document.querySelector('.bottom-nav')?.getBoundingClientRect().top || innerHeight;
  const fits = [heading, controls, status, ...controls.querySelectorAll('label'), ...targets, ...rows.slice(0, 1)].every(node => {
    const r = node.getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth && r.top >= top && r.bottom <= bottom &&
      node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight;
  });
  return {
    screen: [innerWidth, innerHeight], heading: heading.innerText,
    fits: fits && document.documentElement.scrollWidth <= innerWidth,
    reachable: targets.every(node => {
      const r = node.getBoundingClientRect();
      return r.width >= 44 && r.height >= (innerWidth <= 700 ? 44 : 34) &&
        document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === node;
    }),
    label: day?.labels[0]?.innerText, type: day?.type, day: day?.value, all: all?.innerText, disabled: all?.disabled,
    query: controls.querySelector('#eventsQuery')?.value, filters: [...controls.querySelectorAll('select')].map(n => n.value),
    entries: rows.map(n => n.querySelector('div > div').textContent), text: status.innerText.replace(/\s+/g, ' '),
    range: controls.querySelector('nav span')?.innerText,
    unchanged: window.deskLogUnchanged(),
    active: focus.id || focus.getAttribute('aria-label') || (focus.matches('button') && focus.innerText),
    outlined: focus.matches(':focus-visible') && parseFloat(getComputedStyle(focus).outlineWidth) >= 2,
  };
}

async function read(page, action = '') {
  const state = await readAfterPaint(page, action, `(${inspect})()`);
  assert.ok(state.fits && state.reachable, JSON.stringify(state));
  assert.equal(state.heading, 'Desk changes');
  assert.ok(state.unchanged, 'Filtering must leave the URL and storage alone');
  return state;
}

const center = `await document.fonts.ready;
  document.querySelector('[aria-label="Filter events by desk"]').scrollIntoView({ block: 'center' })`;
const search = query => `const input = document.getElementById('eventsQuery');
  input.value = ${JSON.stringify(query)}; input.dispatchEvent(new Event('input', { bubbles: true }))`;
const date = value => `const day = document.getElementById('eventsDay');
  day.value = '${value}'; day.dispatchEvent(new Event('input', { bubbles: true }));
  day.dispatchEvent(new Event('change', { bubbles: true }))`;
const filters = (desk, kind) => `const [desk, kind] = document.getElementById('events').previousElementSibling.querySelectorAll('select');
  desk.value = '${desk}'; kind.value = '${kind}'; kind.dispatchEvent(new Event('change', { bubbles: true }))`;
const older = `document.querySelector('nav[aria-label="Desk changes pages"] button:last-child').click()`;

async function selectJanuary(page, mobile) {
  if (mobile) await tap(page, '#eventsDay');
  else {
    await page.evaluate("document.getElementById('eventsQuery').focus({ preventScroll: true })");
    await press(page, 'Tab');
    assert.equal((await read(page)).active, 'Clear search');
    await press(page, 'Tab');
  }
  const focused = await read(page);
  assert.equal(focused.active, 'eventsDay');
  if (!mobile) {
    assert.ok(focused.outlined);
    for (const digit of '01012026') await press(page, digit);
  }
  // The phone's native picker lives outside the page. Deliver its input and change.
  const selected = await read(page, mobile ? date('2026-01-01') : '');
  assert.equal(selected.day, '2026-01-01');
  assert.deepEqual(selected.entries, ['Watching ALP 3.', 'Watching ALP 2.']);
  assert.equal(selected.text, '2 desk updates 2 decisions · 0 issues · 0 learning items');
  assert.equal(selected.range, undefined);
  assert.equal(selected.disabled, false);
  assert.equal(selected.active, 'eventsDay');
  const tick = await page.evaluate(`window.field = document.activeElement;
    window.hit = document.querySelector('#events li'); window.__joedesk.renders`);
  await waitFor(page, `window.__joedesk.renders > ${tick}`);
  assert.ok(await page.evaluate(`document.activeElement === field && field.value === '2026-01-01' &&
    document.querySelector('#events li') === hit`));
}

async function clearDate(page, mobile) {
  if (mobile) await tap(page, 'button[aria-controls="eventsDay"]');
  else {
    // Tab through the native date segments to the next control.
    for (let i = 0; i < 4 && await page.evaluate("document.activeElement.id === 'eventsDay'"); i++) await press(page, 'Tab');
    const button = await read(page);
    assert.equal(button.active, 'All dates');
    assert.ok(button.outlined);
    await press(page, 'Enter');
  }
  const cleared = await read(page);
  assert.equal(cleared.active, 'eventsDay');
  assert.equal(cleared.day, '');
  assert.ok(cleared.disabled);
  assert.equal(cleared.query, 'alp');
  assert.deepEqual(cleared.filters, ['j', 'decisions']);
  assert.equal(cleared.range, 'Entries 1–20 of 83');
  assert.deepEqual(cleared.entries, summaries(changes.slice(-20)));
}

test('Desk changes Vienna day on Curve works by touch and keyboard outside the Vienna time zone', async t => {
  const { browser, board, snapshot } = await startSettingsTest(t);
  await board.push(snapshot);
  const page = await openIsolatedPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  await configure(page, screens[0], 'light');
  await navigate(page, board.url + '#history');
  await waitForBoard(page, board.url, 'history');
  assert.equal(await page.evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone'), 'America/New_York');

  for (const log of [changes.slice(0, 3), changes.slice(3, 24)]) {
    await restore(page, log);
    for (const screen of screens) {
      await configure(page, screen, screen.mobile ? 'light' : 'dark');
      const state = await read(page, center);
      assert.deepEqual(state.screen, [screen.width, screen.height]);
      assert.equal(state.day, undefined);
      assert.equal(state.all, undefined);
      assert.equal(state.query, log.length > 20 ? '' : undefined);
      assert.equal(state.range, log.length > 20 ? 'Entries 1–20 of 21' : undefined);
      assert.deepEqual(state.filters, ['all', 'all']);
      assert.deepEqual(state.entries, summaries(log.slice(-20)));
    }
  }

  await restore(page, changes);
  for (const screen of screens) {
    await configure(page, screen, screen.mobile ? 'light' : 'dark');
    const miss = await read(page, `${center}; ${filters('all', 'all')}; ${search('2026-01-01')}`);
    assert.deepEqual(miss.screen, [screen.width, screen.height]);
    assert.match(miss.text, /No matching changes.*clear the search/);
    const first = await read(page, search('alp'));
    assert.equal(first.range, 'Entries 1–20 of 83');
    assert.deepEqual(first.entries, summaries(changes.slice(-20)));
    const oldest = await read(page, `for (let i = 0; i < 4; i++) ${older}`);
    assert.equal(oldest.range, 'Entries 81–83 of 83');
    assert.deepEqual(oldest.entries, summaries(changes.slice(0, 3)));
    assert.equal(oldest.label, 'Vienna date');
    assert.equal(oldest.type, 'date');
    assert.equal(oldest.all, 'All dates');
    assert.ok(oldest.disabled);
    await selectJanuary(page, screen.mobile);
    assert.deepEqual((await read(page, filters('joe', 'decisions'))).entries, []);
    assert.deepEqual((await read(page, filters('j', 'issues'))).entries, []);
    const combined = await read(page, `${filters('j', 'decisions')}; ${search('ALP 2.')}`);
    assert.deepEqual(combined.entries, ['Watching ALP 2.']);
    assert.equal(combined.text, '1 desk update 1 decision · 0 issues · 0 learning items');
    const many = await read(page, `${search('alp')}; ${date('2026-01-02')}`);
    assert.equal(many.range, 'Entries 1–20 of 80');
    assert.equal(many.text, '80 desk updates · Newest 20 entries shown 80 decisions · 0 issues · 0 learning items');
    const next = await read(page, older);
    assert.equal(next.range, 'Entries 21–40 of 80');
    assert.deepEqual(next.entries, summaries(changes.slice(-40, -20)));
    const empty = await read(page, date('2026-01-03'));
    assert.deepEqual(empty.entries, []);
    assert.match(empty.text, /No matching changes.*Vienna date.*All dates/);
    assert.equal(empty.range, undefined);
    await clearDate(page, screen.mobile);

    await read(page, date('2026-01-01'));
    if (screen.mobile) await tap(page, '[aria-label="Clear search"]');
    else {
      await page.evaluate("document.getElementById('eventsQuery').focus({ preventScroll: true })");
      await press(page, 'Tab');
      await press(page, 'Enter');
    }
    const cleared = await read(page);
    assert.equal(cleared.query, '');
    assert.equal(cleared.active, 'eventsQuery');
    assert.equal(cleared.day, '2026-01-01');
    assert.deepEqual(cleared.filters, ['j', 'decisions']);
    assert.deepEqual(cleared.entries, ['Watching ALP 3.', 'Watching ALP 2.']);
    await read(page, date(''));
  }
  assert.deepEqual(page.requests.filter(r => !['GET', 'HEAD'].includes(r.method)), []);
  assert.ok(page.requests.every(r => !/alp|2026-01-0[123]/i.test(r.url)));
  assert.deepEqual(page.errors, []);
});
