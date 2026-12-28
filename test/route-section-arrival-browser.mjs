import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, accountScenario, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch } from '../scripts/browser/cdp.mjs';
import { openIsolatedPage } from '../scripts/browser/settings-checks.mjs';
import { designActions, designFleet } from '../scripts/browser/settings-fixtures.mjs';
import { configure, load, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const views = [{ width: 360, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }];
const about = { section: 'set-about', heading: 'h-about', screen: 'system' };
const appearance = { section: 'set-appearance', heading: 'h-app', screen: 'settings' };

async function position(page, url, view, { section, heading, screen }) {
  const result = await page.evaluate(`(() => {
    const section = document.getElementById('${section}');
    const heading = section.querySelector('h2[tabindex="-1"]');
    const box = heading.getBoundingClientRect();
    const header = document.querySelector('header.top').getBoundingClientRect().bottom;
    return { top: section.getBoundingClientRect().top, heading: document.activeElement === heading ? heading.id : null,
      visible: box.height > 0 && box.top >= header && box.bottom <= innerHeight,
      href: location.href, screen: document.body.dataset.screen, entries: history.length,
      width: innerWidth, height: innerHeight, y: scrollY };
  })()`);
  assert.deepEqual([result.width, result.height], [view.width, view.height]);
  assert.equal(result.href, url + '#' + screen);
  assert.equal(result.screen, screen);
  assert.equal(result.heading, heading);
  return result;
}

async function filled(page, target) {
  await waitFor(page, target.screen === 'system' ? 'document.querySelectorAll("#log li").length === 200'
    : 'document.querySelector("#setMain input[data-field]")');
  await settle(page, 'await document.fonts.ready');
}

test('Cold section bookmarks keep their focused heading in view through late paper board data', async t => {
  const { snapshot, history } = scenario(NOW);
  const [action] = designActions();
  const fleetActions = Array.from({ length: 200 }, (_, i) => ({
    ...action, id: `fa-${i}-aaaaaaaa`, actor: `reader${i}`, at: at(NOW, i - 200),
  }));
  const board = await startBoard({ history, accountHistory: accountScenario(NOW), fleetConfig: designFleet(), fleetActions });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  await board.push(snapshot);
  board.setNow(at(NOW, 9));
  browser = await launch({ commandTimeout: 30000 });
  const page = await openIsolatedPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });

  for (const view of views) {
    await configure(page, view, 'light');
    for (const [link, target] of [['system/set-about', about], ['settings/set-about', about], ['settings/set-appearance', appearance]]) {
      await t.test(`${view.width} #${link}`, async t => {
        await load(page, board.url, link);
        await filled(page, target);
        const cold = await position(page, board.url, view, target);
        // Only after the untouched arrival, follow the same bookmark on the full page.
        await page.evaluate(`location.hash = '#${link}'`);
        await waitFor(page, `location.hash === '#${target.screen}'`);
        await settle(page);
        const warm = await position(page, board.url, view, target);
        t.diagnostic(`${cold.heading} #${cold.screen} section top: cold ${cold.top}px, warm ${warm.top}px`);
        assert.equal(warm.entries, cold.entries + 1);
        assert.ok(warm.visible, 'warm heading in view below the header');
        assert.ok(cold.visible, 'cold heading in view below the header');
      });
    }

    await t.test(`${view.width} wheel before the log arrives`, async t => {
      // The board can be ready with its log still pending. Disabling Fetch releases the real response.
      const reader = await withCleanup(async () => {
        await page.setFetch([{ urlPattern: '*/joe/fleet-config/actions.json' }], { strict: true });
        await load(page, board.url, 'system/set-about');
        assert.equal(await page.evaluate('document.querySelector("#log .log-empty")?.textContent'), 'Loading the change log…');
        const initial = await position(page, board.url, view, about);
        assert.ok(initial.y > 0);
        await page.s('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 180, y: 400, deltaX: 0, deltaY: -20000 });
        await waitFor(page, 'scrollY === 0');
        return position(page, board.url, view, about);
      }, () => page.setFetch(null, { strict: true }), 'Wheel check and log release failed');
      await filled(page, about);
      const final = await position(page, board.url, view, about);
      t.diagnostic(`${final.heading} #${final.screen} scrollY: after wheel ${reader.y}, after 200 rows ${final.y}`);
      assert.equal(reader.y, 0);
      assert.equal(final.entries, reader.entries);
      assert.equal(final.y, reader.y);
    });
  }
  assert.equal(page.routing.errors, 0);
  assert.deepEqual(page.errors, []);
  assert.deepEqual(page.requests.filter(r => !['GET', 'HEAD'].includes(r.method)), []);
});
