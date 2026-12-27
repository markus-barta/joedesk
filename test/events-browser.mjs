import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { openSettingsCases } from '../scripts/browser/settings-checks.mjs';
import { startSettingsTest } from '../scripts/browser/settings-run.mjs';
import { waitFor } from '../scripts/browser/shots.mjs';

// The timeline is the last panel on the page. A much shorter result can
// move the focused select even if the height of the filters never changes.
function measure(page, change = '') {
  return readAfterPaint(page, change, `(() => {
    const list = document.getElementById('events');
    const controls = list.previousElementSibling;
    const status = controls.querySelector('[role="status"]');
    const pages = controls.querySelector('nav[aria-label="Desk changes pages"]');
    const buttons = [...controls.querySelectorAll('button[aria-controls="events"]')];
    const heading = list.parentElement.querySelector('.sec-h h2');
    const rects = [...controls.querySelectorAll('select'), status, heading, list.parentElement.querySelector('.sec-h .sub')].map(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return [x, y, width, height];
    });
    return {
      rects, heading: heading.innerText, focused: document.activeElement.getAttribute('aria-label'),
      fits: document.documentElement.scrollWidth <= innerWidth && status.scrollWidth <= status.clientWidth,
      count: list.hidden ? 0 : list.children.length, text: status.innerText.replace(/\\s+/g, ' '),
      entries: [...list.querySelectorAll('li > div > div:first-child')].map(node => node.textContent),
      range: pages?.querySelector('[aria-live="polite"]').innerText ?? null,
      buttons: buttons.map(b => [b.innerText, b.disabled]),
      targets: buttons.every(b => {
        const r = b.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight &&
          r.width >= 44 && r.height >= (innerWidth <= 700 ? 44 : 34) && b.scrollWidth <= b.clientWidth &&
          document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b;
      }),
      active: pages?.contains(document.activeElement) ? document.activeElement.innerText : null,
      renders: window.__joedesk.renders,
    };
  })()`);
}

function choose(page, filter, value) {
  return measure(page, `
    const select = document.querySelector('[aria-label="Filter events by ${filter}"]');
    select.focus({ preventScroll: true });
    select.value = '${value}';
    select.dispatchEvent(new Event('change', { bubbles: true }))`);
}

async function press(page, key, shift = false) {
  const input = { key, code: key, windowsVirtualKeyCode: key === 'Tab' ? 9 : 13, modifiers: shift ? 8 : 0 };
  await page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...input, text: key === 'Enter' ? '\r' : '' });
  await page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...input });
}

test('Filtering a full timeline down to one or zero entries keeps the heading, controls and focus in place', { concurrency: 4 }, async t => {
  const { browser, board, snapshot } = await startSettingsTest(t);
  await board.push(snapshot);
  const events = Array.from({ length: 24 }, (_, i) => ({
    snapshotAt: at(NOW, i - 24), deskId: i ? 'j' : 'joe', kind: 'action',
    sourceLabel: 'Paper book', summary: `Watching setup ${i}.`,
  }));
  const cases = await openSettingsCases(browser, board.url, { 'x-auth-request-user': ACTOR }, [
    { width: 360, height: 800, mobile: true },
    { width: 390, height: 844, mobile: true }, { width: 430, height: 932, mobile: true },
    { width: 1440, height: 900, mobile: false },
  ]);
  await Promise.all(cases.map(({ page, name, viewport }) => t.test(name, async () => {
    await page.evaluate(`localStorage.setItem('joe-board-observed-events-v1',
      JSON.stringify({ schema: 'inspr.joe.observed-events.v1', events: ${JSON.stringify(events)} }));
      location.hash = '#history'`);
    await page.s('Page.reload', { ignoreCache: true });
    await waitFor(page, `document.querySelector('[aria-controls="events"]')?.offsetHeight &&
      document.getElementById('histCompare').innerText.includes('Change')`);
    const first = await measure(page, `
      await document.fonts.ready;
      const desk = document.querySelector('[aria-label="Filter events by desk"]');
      desk.scrollIntoView({ block: 'center' });
      desk.focus({ preventScroll: true })`);
    assert.ok(first.fits);
    assert.equal(first.heading, 'Desk changes');
    assert.equal(first.count, 20);
    assert.match(first.text, /^24 desk updates · Newest 20 entries shown/);
    assert.equal(first.range, 'Entries 1–20 of 24');
    assert.deepEqual(first.buttons, [['Newest', true], ['Newer', true], ['Older', false]]);
    assert.ok(first.targets);
    const summaries = events.map(e => e.summary).reverse();
    assert.deepEqual(first.entries, summaries.slice(0, 20));
    if (viewport.mobile) assert.ok(first.rects.slice(0, 2).every(rect => rect[3] >= 44));
    for (const [filter, value, count, text] of [
      ['desk', 'joel', 0, 'No changes for Joel. Try All desks.'],
      ['kind', 'learning', 0, 'No learning updates for Joel. Try All desks or All events.'],
      ['kind', 'all', 0, 'No changes for Joel. Try All desks.'],
      ['desk', 'joe', 1, '1 desk update 1 decision · 0 issues · 0 learning items'],
      ['desk', 'all', 20, first.text],
    ]) {
      const next = await choose(page, filter, value);
      assert.equal(next.focused, `Filter events by ${filter}`);
      assert.equal(next.heading, first.heading);
      assert.deepEqual(next.rects, first.rects);
      assert.ok(next.fits);
      assert.equal(next.count, count);
      assert.equal(next.text, text);
      if (count < 20) {
        assert.equal(next.range, null);
        assert.deepEqual(next.buttons, []);
      }
    }
    // Tab from All desks through All events to the only enabled button.
    await press(page, 'Tab');
    await press(page, 'Tab');
    assert.equal((await measure(page)).active, 'Older');
    await press(page, 'Enter');
    const older = await measure(page);
    assert.equal(older.active, 'Newer');
    assert.deepEqual(older.buttons, [['Newest', false], ['Newer', false], ['Older', true]]);
    assert.equal(older.range, 'Entries 21–24 of 24');
    assert.equal(older.text, '24 desk updates 24 decisions · 0 issues · 0 learning items');
    assert.deepEqual(older.entries, summaries.slice(20));
    assert.deepEqual(older.rects, first.rects);
    assert.ok(older.fits && older.targets);
    await waitFor(page, `window.__joedesk.renders > ${older.renders}`);
    const tick = await measure(page);
    assert.deepEqual(tick.entries, older.entries);
    assert.equal(tick.active, 'Newer');
    await press(page, 'Enter');
    const newer = await measure(page);
    assert.equal(newer.active, 'Older');
    assert.deepEqual(newer.entries, first.entries);
    assert.equal(newer.text, first.text);

    await press(page, 'Enter');
    assert.equal((await measure(page)).range, older.range);
    const filtered = await choose(page, 'desk', 'j');
    assert.equal(filtered.focused, 'Filter events by desk');
    assert.equal(filtered.range, 'Entries 1–20 of 23');
    assert.deepEqual(filtered.entries, first.entries);
    assert.deepEqual(filtered.rects, first.rects);
    await press(page, 'Tab');
    await press(page, 'Tab');
    await press(page, 'Enter');
    const last = await measure(page);
    assert.equal(last.range, 'Entries 21–23 of 23');
    assert.deepEqual(last.entries, summaries.slice(20, 23));
    assert.ok(last.fits && last.targets);
    await press(page, 'Tab', true);
    assert.equal((await measure(page)).active, 'Newest');
    await press(page, 'Enter');
    const newest = await measure(page);
    assert.equal(newest.active, 'Older');
    assert.equal(newest.range, filtered.range);
    assert.deepEqual(newest.entries, filtered.entries);
    assert.deepEqual(newest.rects, first.rects);
    assert.deepEqual(page.errors, []);
  })));
});
