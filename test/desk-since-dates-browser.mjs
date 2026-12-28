// Follow the same Desk document through each accepted accounting update.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser, setDeskDisclosures } from '../scripts/browser/desk-disclosures.mjs';
import { configure, functionalWaits, load, waitFor } from '../scripts/browser/shots.mjs';

const ids = ['j', 'joe', 'joel'];

// Read each card by ID because the grid orders desks by performance.
function readSince(ids, open) {
  const text = el => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    ? el.innerText.replace(/\s+/g, ' ').trim() : null;
  const card = id => document.getElementById('desk-' + id);
  if (!open) return ids.map(id => text(card(id).querySelector(
    '[aria-expanded="false"] [data-compact-value="totalPnl"] .compact-label')));
  const figure = root => {
    const link = root.querySelector('.fig-link[href^="#results?period=all"]');
    return {
      label: text(root.querySelector('.term[data-term="since"]')),
      amount: text(link)?.replaceAll(' ', ''),
      name: link.getAttribute('aria-label').replace(/\s+/g, ' '),
    };
  };
  return {
    viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
    hero: figure(document.querySelector('[data-cell="hero.since"]')),
    money: text(document.querySelector('[data-cell="hero.equity"] .account-caption').firstElementChild),
    cards: ids.map(id => figure(card(id).querySelector('.dnums'))),
  };
}

test('Desk withholds future Since dates and restores supported labels on live phone and desktop refreshes', async t => {
  const browser = await launchDeskBrowser(), boards = [];
  t.after(() => closeBoardRun(browser, boards));
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'Europe/Vienna' });
  functionalWaits(page);
  const read = open => page.evaluate(`(${readSince})(${JSON.stringify(ids)}, ${open})`);
  const figure = (label, amount, desk = '') => ({
    label, amount: amount.replace(' ', ''), name: `${desk}${label}: ${amount}. Opens Results for all time.`,
  });

  const actual = [], expected = [];
  for (const view of [{ width: 360, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }]) {
    const board = await startBoard();
    boards.push(board);
    await configure(page, view, 'light');
    for (const [step, future] of [[], ids, ['j'], []].entries()) {
      const now = at(NOW, step * 10);
      const { snapshot } = scenario(now, { historyFrom: at(now, -60), outage: [] });
      snapshot.seq += step;
      for (const desk of snapshot.desks) desk.accounting = {
        method: 'execution-fifo-net-current-fx', detail: 'Synthetic accounting period',
        periodStart: future.includes(desk.id) ? '2026-10-15T04:00:00.000Z' : '2026-10-14T04:00:00.000Z',
      };
      const before = step && await page.evaluate('window.__joedesk.renders');
      board.setNow(now);
      assert.equal((await board.push(snapshot)).status, 200);
      if (!step) await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));
      else {
        await page.evaluate("window.__joedesk.refresh('state')");
        await waitFor(page, `window.__joedesk.renders > ${before}`);
      }
      const rows = await read(false);
      await setDeskDisclosures(page, true);
      actual.push({ collapsed: rows, ...await read(true) });
      await setDeskDisclosures(page, false);

      const label = future.length ? 'Since start' : 'Since 14 Oct';
      const collapsed = ids.map(id => future.includes(id) ? 'Since start' : 'Since 14 Oct');
      expected.push({
        viewport: [view.width, view.height, 'light'], collapsed,
        hero: figure(label, '−€ 2,82'),
        money: future.length ? 'started with € 15.000' : 'started with € 15.000 on 14 Oct',
        cards: [figure(collapsed[0], '−€ 12,58', 'J · '), figure(collapsed[1], '−€ 16,54', 'Joe · '),
          figure(collapsed[2], '+€ 26,30', 'Joel · ')],
      });
    }
  }
  assert.deepEqual(page.errors, []);
  assert.deepEqual(page.requests.filter(r => !['GET', 'HEAD'].includes(r.method)), []);
  assert.deepEqual(actual, expected);
});
