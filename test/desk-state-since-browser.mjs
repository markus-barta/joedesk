import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, readBoardRefresh, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { configure, functionalWaits, load, settle } from '../scripts/browser/shots.mjs';

const timeZone = 'America/New_York';
const cases = [
  ['2026-10-14T14:02:00.000Z', 'Sitting out since 16:02'],
  ['2026-10-13T14:02:00.000Z', 'Sitting out since 13 Oct, 16:02'],
  ['2026-10-15T14:02:00.000Z', 'Sitting out'],
  ['2025-10-14T14:02:00.000Z', 'Sitting out since 14 Oct 2025, 16:02'],
  ['2025-10-26T00:15:00.000Z', 'Sitting out since 26 Oct 2025, 02:15 CEST'],
  ['2025-10-26T01:15:00.000Z', 'Sitting out since 26 Oct 2025, 02:15 CET'],
  ['2026-10-13T14:02:00.000Z', 'Stuck since 13 Oct, 16:02', 'stuck'],
  // The clock passes the claimed start on the resend. Only the next
  // generation can establish it.
  [at(NOW, 75), 'Stuck', 'stuck'],
  [at(NOW, 75), 'Stuck', 'stuck', 'resend'],
  [at(NOW, 75), 'Stuck since 19:43', 'stuck'],
];

// Measure the day and month in the actual one-line header. Leave room for
// the ellipsis when the rest of the text extends beyond the status box.
function readHeader() {
  const card = document.querySelector('#desk-joe');
  const header = card.querySelector('.desk-detail header');
  const status = header.querySelector('.state > span');
  const link = header.querySelector('.card-go');
  const style = getComputedStyle(status), box = header.getBoundingClientRect(), go = link.getBoundingClientRect();
  const visible = el => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const clipped = status.scrollWidth > status.clientWidth;
  const date = status.textContent.match(/^.*? since \d{1,2}\s[A-Z][a-z]{2}/);
  let dateFits = null;
  if (date) {
    const range = document.createRange();
    range.setStart(status.firstChild, 0);
    range.setEnd(status.firstChild, date[0].length);
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const reserve = clipped ? ctx.measureText('…').width : 0;
    dateFits = range.getBoundingClientRect().right + reserve <= status.getBoundingClientRect().right;
  }
  return {
    viewport: [innerWidth, innerHeight, Intl.DateTimeFormat().resolvedOptions().timeZone],
    open: card.querySelector('[data-desk-disclosure="joe"]').ariaExpanded,
    visible: visible(status) && visible(link) && !status.closest('[aria-hidden="true"]'),
    text: status.textContent, title: status.title, dateFits, clipped,
    clipping: [style.whiteSpace, style.overflowX, style.textOverflow],
    geometry: [box.width, box.height, go.left - box.left, go.top - box.top, go.width, go.height],
    results: [link.innerText.trim(), link.getAttribute('href'), link.getAttribute('aria-label')],
    overflow: document.documentElement.scrollWidth > innerWidth || box.left < 0 || go.right > box.right || box.right > innerWidth,
  };
}

test('Desk state since follows accepted refreshes on the open phone and desktop card', async t => {
  const browser = await launchDeskBrowser(), boards = [];
  t.after(() => closeBoardRun(browser, boards));
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone });
  functionalWaits(page);
  const read = `(${readHeader})()`;
  const actual = [], expected = [];
  for (const view of [{ width: 360, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }]) {
    const board = await startBoard();
    boards.push(board);
    await configure(page, view, 'light');
    let geometry, previous;
    for (const [step, [stateSince, label, state = 'sit-out', resend]] of cases.entries()) {
      const now = at(NOW, step * 10);
      const snapshot = resend ? structuredClone(previous) : scenario(now, { historyFrom: at(now, -60), outage: [] }).snapshot;
      if (previous) snapshot.seq = previous.seq + 1;
      Object.assign(snapshot.desks.find(d => d.id === 'joe'), { state, stateSince });
      previous = snapshot;
      const before = step && await page.evaluate('window.__joedesk.renders');
      board.setNow(now);
      assert.equal((await board.push(snapshot)).status, 200);
      if (!step) {
        await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));
        await settle(page, `document.querySelector('[data-desk-disclosure="joe"][aria-expanded="false"]').click()`);
      }
      const row = step ? await readBoardRefresh(page, `window.__joedesk.renders > ${before}`, read, 'state')
        : await page.evaluate(read);
      geometry ??= row.geometry;
      assert.deepEqual(row.viewport, [view.width, view.height, timeZone]);
      assert.equal(row.open, 'true');
      assert.ok(row.visible);
      assert.deepEqual(row.clipping, ['nowrap', 'hidden', 'ellipsis']);
      assert.deepEqual(row.geometry, geometry);
      assert.deepEqual(row.results, ['Results', '#results?period=week&date=2026-10-14&desk=joe', 'Results for Joe']);
      assert.equal(row.overflow, false);
      assert.equal(row.title, row.text);
      if (view.mobile && label.includes(' Oct')) assert.ok(row.clipped, label);
      actual.push([row.text.replace(/\s+/g, ' '), row.dateFits]);
      const detail = state === 'stuck' ? 'its trading activity can’t be confirmed' : 'no positions';
      expected.push([`${label} · ${detail}`, label.includes(' Oct') ? true : null]);
    }
  }
  assert.deepEqual(page.errors, []);
  assert.deepEqual(page.requests.filter(r => !['GET', 'HEAD'].includes(r.method)), []);
  assert.deepEqual(actual, expected);
});
