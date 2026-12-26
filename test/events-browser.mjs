import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { openSettingsCases } from '../scripts/browser/settings-checks.mjs';
import { startSettingsTest } from '../scripts/browser/settings-run.mjs';
import { waitFor } from '../scripts/browser/shots.mjs';

// The timeline is the last panel on the page. A much shorter result can
// move the focused select even if the height of the filters never changes.
function measure(page, change) {
  return readAfterPaint(page, change, `(() => {
    const list = document.getElementById('events');
    const controls = list.previousElementSibling;
    const status = controls.querySelector('[role="status"]');
    const heading = list.parentElement.querySelector('.sec-h h2');
    const rects = [...controls.querySelectorAll('select'), status, heading, list.parentElement.querySelector('.sec-h .sub')].map(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return [x, y, width, height];
    });
    return {
      rects, heading: heading.innerText, focused: document.activeElement.getAttribute('aria-label'),
      fits: document.documentElement.scrollWidth <= innerWidth && status.scrollWidth <= status.clientWidth,
      count: list.hidden ? 0 : list.children.length, text: status.innerText.replace(/\\s+/g, ' '),
    };
  })()`);
}

test('Filtering a full timeline down to one or zero entries keeps the heading, controls and focus in place', { concurrency: 4 }, async t => {
  const { browser, board, snapshot } = await startSettingsTest(t);
  await board.push(snapshot);
  const events = Array.from({ length: 24 }, (_, i) => ({
    snapshotAt: at(NOW, i - 24), deskId: i ? 'j' : 'joe', kind: 'action',
    sourceLabel: 'Paper book', summary: `Watching setup ${i}.`,
  }));
  const cases = await openSettingsCases(browser, board.url, { 'x-auth-request-user': ACTOR }, [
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
    if (viewport.mobile) assert.ok(first.rects.slice(0, 2).every(rect => rect[3] >= 44));
    for (const [filter, value, count, text] of [
      ['desk', 'joel', 0, 'No changes for Joel. Try All desks.'],
      ['kind', 'learning', 0, 'No learning updates for Joel. Try All desks or All events.'],
      ['kind', 'all', 0, 'No changes for Joel. Try All desks.'],
      ['desk', 'joe', 1, '1 desk update 1 decision · 0 issues · 0 learning items'],
      ['desk', 'all', 20, first.text],
    ]) {
      const next = await measure(page, `
        const select = document.querySelector('[aria-label="Filter events by ${filter}"]');
        select.focus({ preventScroll: true });
        select.value = '${value}';
        select.dispatchEvent(new Event('change', { bubbles: true }))`);
      assert.equal(next.focused, `Filter events by ${filter}`);
      assert.equal(next.heading, first.heading);
      assert.deepEqual(next.rects, first.rects);
      assert.ok(next.fits);
      assert.equal(next.count, count);
      assert.equal(next.text, text);
    }
    assert.deepEqual(page.errors, []);
  })));
});
