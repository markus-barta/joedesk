import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { configure, functionalWaits, load, settle } from '../scripts/browser/shots.mjs';
import { assertSignedOutPage, retainedDocument } from './fixtures/signed-out-cases.mjs';

const zone = 'America/New_York';
const cases = [
  [360, 'light', '2026-10-25T00:30:00.000Z', '02:30:00', 'Sun 25 Oct 2026 CEST'],
  [360, 'dark', '2026-10-25T01:30:00.000Z', '02:30:00', 'Sun 25 Oct 2026 CET'],
  [390, 'light', '2026-10-26T01:30:00.000Z', '02:30:00', 'Mon 26 Oct 2026'],
  [390, 'dark', '2026-12-31T23:30:00.000Z', '00:30:00', 'Fri 1 Jan 2027'],
  [1440, 'light', '2027-01-01T23:30:00.000Z', '00:30:00', 'Sat 2 Jan 2027'],
  [1440, 'dark', '2027-07-14T11:04:05.000Z', '13:04:05', 'Wed 14 Jul 2027'],
];

const capture = page => page.evaluate(`(${retainedDocument})(document)`);
const bannerHTML = page => page.evaluate("document.getElementById('signedOutBanner').outerHTML");

async function checkBanner(page, instant, date, headline, tag) {
  for (const type of ['keyDown', 'keyUp']) {
    await page.s('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  }
  const view = await page.evaluate(`(() => {
    const banner = document.getElementById('signedOutBanner'), stamp = banner.querySelector('time');
    const button = banner.querySelector('[data-sign-in-reload]'), box = button.getBoundingClientRect();
    const fits = node => {
      const r = node.getBoundingClientRect();
      return node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth &&
        node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight;
    };
    return {
      role: banner.getAttribute('role'), date: stamp.innerText.replaceAll('\u00a0', ' '), instant: stamp.dateTime,
      fits: document.documentElement.scrollWidth <= innerWidth &&
        [banner, banner.querySelector('strong'), stamp, button, banner.querySelector('#lastKnownLabel')].every(fits),
      reloads: document.querySelectorAll('[data-sign-in-reload]').length,
      reachable: document.activeElement === button && !button.disabled && !button.closest('#app, [inert]') &&
        button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
    };
  })()`);
  assert.deepEqual(view, { role: 'status', date, instant, fits: true, reloads: 1, reachable: true }, tag);

  const { nodes } = await page.s('Accessibility.getFullAXTree');
  const names = role => nodes.filter(n => !n.ignored && n.role.value === role).map(n => n.name.value.replaceAll('\u00a0', ' '));
  const text = names('StaticText');
  for (const expected of [headline, date, 'Last known — signed out']) {
    assert.ok(text.includes(expected), `${tag} missing "${expected}" in the accessibility tree`);
  }
  assert.deepEqual(names('button'), ['Reload'], tag);
}

test('signed-out date and Reload stay readable on the frozen paper board', async t => {
  const board = await startBoard();
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  browser = await launch({ commandTimeout: 30000 });
  const page = await openPage(browser, { timeZone: zone });
  functionalWaits(page);
  for (const [index, [width, theme, instant, clock, date]] of cases.entries()) {
    const tag = `${width} ${theme} ${instant}`;
    const { snapshot } = scenario(instant, { historyFrom: at(instant, -30), outage: [] });
    snapshot.seq += index;
    board.setNow(at(instant, 45)); // Receipt and expiry differ from the rendered generation time.
    await board.push(snapshot);
    await page.setHeaders({ 'x-auth-request-user': ACTOR });
    await configure(page, { width, height: 844, mobile: width < 500 }, theme);
    await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));
    assert.deepEqual(await page.evaluate(`[innerWidth, getComputedStyle(document.documentElement).colorScheme,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      !!document.querySelector('#signedOutBanner[hidden] time[hidden]:empty:not([datetime])'),
      document.getElementById('signedOutBanner').getClientRects().length]`), [width, theme, zone, true, 0], tag);
    const before = await capture(page);
    assert.equal(before.inert, false, tag);
    await page.setHeaders({});
    await page.evaluate("window.__joedesk.refresh('state')");
    await settle(page);
    const frozen = await capture(page), banner = await bannerHTML(page);
    assertSignedOutPage(frozen, before, tag);
    assert.equal(frozen.headline, `Signed out — data as of ${clock} (Vienna), not updating — reload to sign in`, tag);
    await checkBanner(page, instant, date, frozen.headline, tag);
    await page.evaluate("window.__joedesk.refresh('state')");
    await settle(page, "window.dispatchEvent(new Event('resize'))");
    assert.equal(await bannerHTML(page), banner, tag);
    assertSignedOutPage(await capture(page), before, tag);
    assert.deepEqual(page.errors, [], tag);
  }
});
