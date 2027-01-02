import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { openIsolatedPage } from '../scripts/browser/settings-checks.mjs';
import { designActions, designFleet } from '../scripts/browser/settings-fixtures.mjs';
import { configure, load, waitFor } from '../scripts/browser/shots.mjs';

const timeZone = 'America/New_York';
const [, sent, conflict] = designActions();
// The 16 successful sends end one second before Vienna New Year. Filtering
// to Sent hides both the new year and the latest (unsuccessful) attempt.
const fleetActions = [
  { ...conflict, at: '2025-01-01T00:17:12.000Z' },
  ...Array.from({ length: 16 }, (_, i) => ({ ...sent, at: `2025-12-31T22:59:${44 + i}.000Z` })),
  { ...conflict, at: '2025-12-31T23:00:00.000Z' },
  { ...conflict, at: '2026-01-01T00:17:12.000Z' },
  { ...conflict, at: '2026-10-25T00:30:12.000Z' },
  { ...conflict, at: '2026-10-25T01:30:12.000Z' },
].map((entry, i) => ({ ...entry, id: `fa-${i}-aaaaaaaa` }));
const sentTimes = Array.from({ length: 16 }, (_, i) => `31 Dec 2025, 23:59:${59 - i}`);
const allTimes = ['25 Oct 2026, 02:30:12 CET', '25 Oct 2026, 02:30:12 CEST', '1 Jan 2026, 01:17:12',
  '1 Jan 2026, 00:00:00', ...sentTimes, '1 Jan 2025, 01:17:12'];

// Run in Chrome. Check the actual time and suffix occupy one line inside
// their cell even when the date wraps above them in the desktop grid.
function inspect() {
  const $ = selector => document.querySelector(selector);
  const text = el => el.innerText.replace(/\s+/g, ' ').trim();
  const fits = el => {
    const box = el.getBoundingClientRect();
    return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && box.width > 0 && box.height > 0 &&
      box.left >= 0 && box.right <= innerWidth && el.scrollWidth <= el.clientWidth + 1 &&
      el.scrollHeight <= el.clientHeight + 1 && getComputedStyle(el).textOverflow !== 'ellipsis';
  };
  const clockFits = el => {
    const clock = el.textContent.match(/\d\d:\d\d(?::\d\d)?(?:\sCES?T)?/), range = document.createRange();
    if (!clock) return false;
    range.setStart(el.firstChild, clock.index);
    range.setEnd(el.firstChild, clock.index + clock[0].length);
    const box = el.getBoundingClientRect(), time = range.getBoundingClientRect();
    return range.getClientRects().length === 1 && time.left >= box.left && time.right <= box.right + 1 &&
      time.top >= box.top && time.bottom <= box.bottom + 1;
  };
  const rows = [...$('#log').children], last = $('#srcFacts dd:last-child');
  return {
    screen: [innerWidth, innerHeight, Intl.DateTimeFormat().resolvedOptions().timeZone],
    fits: document.documentElement.scrollWidth <= innerWidth && [$('#log'), $('#logFilter'), last].every(fits) &&
      clockFits(last) && rows.every(row => row.children.length === 4 && fits(row) &&
        [...row.children].every(fits) && clockFits(row.children[1])),
    times: rows.map(row => text(row.children[1])), last: text(last), count: text($('#logCount')),
    outcome: $('[data-log-outcome][aria-pressed="true"]').dataset.logOutcome,
    focus: document.activeElement.dataset.logOutcome,
    unchanged: JSON.stringify([location.href, localStorage, sessionStorage, $('#srcFacts').innerHTML]),
  };
}

test('System log time stays readable on phone and desktop when filtering to one Vienna year', async t => {
  const now = '2026-10-26T17:42:22.000Z';
  const { snapshot, history } = scenario(now, { historyFrom: at(now, -240) });
  const board = await startBoard({ history, fleetConfig: designFleet(), fleetActions });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(now);
  await board.push(snapshot);
  board.setNow(at(now, 9));
  browser = await launch({ commandTimeout: 30000 });
  const page = await openIsolatedPage(browser, { timeZone, headers: { 'x-auth-request-user': ACTOR } });
  for (const [width, height] of [[360, 800], [1440, 900]]) {
    await configure(page, { width, height, mobile: width === 360 }, 'light');
    await load(page, board.url, 'system/set-log');
    await waitFor(page, "document.querySelectorAll('#log li[data-outcome]').length === 21");
    const requests = page.requests.length;
    let before;
    for (const choice of [null, 'success', 'all']) {
      const action = choice ? `const b = document.querySelector('[data-log-outcome="${choice}"]'); b.focus(); b.click()` : '';
      const view = await readAfterPaint(page, action, `(${inspect})()`);
      assert.deepEqual(view.screen, [width, height, timeZone]);
      assert.ok(view.fits, `page, Last sent and all four cells fit at ${width} px (${view.outcome})`);
      assert.equal(view.outcome, choice ?? 'all');
      if (choice) assert.equal(view.focus, choice);
      assert.equal(view.count, choice === 'success' ? 'Showing 16 of 21. Choose All to clear.' : 'Showing 21 of 21.');
      assert.deepEqual(view.times, choice === 'success' ? sentTimes : allTimes);
      assert.equal(view.last, 'Not sent · 25 Oct 2026, 02:30 CET Vienna · version 11');
      before ??= view.unchanged;
      assert.equal(view.unchanged, before);
    }
    assert.deepEqual(page.requests.slice(requests), []);
  }
  assert.ok(page.requests.some(r => new URL(r.url).pathname === '/joe/fleet-config/actions.json'));
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || new URL(r.url).origin !== new URL(board.url).origin), []);
  assert.equal(page.routing.errors, 0);
  assert.deepEqual(page.errors, []);
});
