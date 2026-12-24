import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at, ingress, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { designResults } from '../scripts/browser/results.mjs';
import { openSettingsCases, signOutSettings, waitForSettingsTick } from '../scripts/browser/settings-checks.mjs';
import { waitFor } from '../scripts/browser/shots.mjs';

async function readCard(page) {
  return readAfterPaint(page,
    "document.getElementById('freshnessRows').closest('section').scrollIntoView({ block: 'center' })", `(() => {
    const list = document.getElementById('freshnessRows'), card = list.closest('section');
    const ages = [...list.querySelectorAll('[data-age]')];
    const text = node => node.textContent.replace(/\\s+/g, ' ').trim();
    const fits = node => {
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.left >= 0 && box.right <= innerWidth &&
        (!node.clientWidth || node.scrollWidth <= node.clientWidth + 1) &&
        (!node.clientHeight || node.scrollHeight <= node.clientHeight + 1) &&
        getComputedStyle(node).textOverflow !== 'ellipsis';
    };
    return {
      heading: text(card.querySelector('h2')),
      rows: [...list.querySelectorAll('dt')].map(dt => [text(dt), text(dt.nextElementSibling)]),
      fits: document.documentElement.scrollWidth <= innerWidth &&
        [...card.querySelectorAll('h2, p, dt, dd, dd span')].every(fits),
      stale: getComputedStyle(card.querySelector('.sec-head'), '::before').content.includes('not updating'),
      lastKnown: ages.length === 5 && ages.every(n => getComputedStyle(n, '::after').content.includes('last known')),
    };
  })()`);
}

test('Settings shows live feed ages and preserves last-known readings on sign-out', { concurrency: 4 }, async t => {
  const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -240) });
  const board = await startBoard({ history });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(at(NOW, -75));
  await board.pushResults(ingress(designResults(board.clock())));
  board.setNow(NOW);
  await board.push(snapshot);
  browser = await launch({ commandTimeout: 30000 });
  const cases = await openSettingsCases(browser, board.url, { 'x-auth-request-user': ACTOR }, [
    { width: 360, height: 900, mobile: true }, { width: 1440, height: 900, mobile: false },
  ]);
  await Promise.all(cases.map(({ page, name }) => t.test(name, async () => {
    const first = await readCard(page);
    assert.equal(first.heading, 'Feed & broker freshness');
    assert.ok(first.fits && !first.stale);
    assert.deepEqual(first.rows, [
      ['Board data', 'Fresh · 0 s ago'], ['History', 'Fresh · 0 s ago'],
      ['Results', 'Late · 1 min ago · no recent update'], ['Fleet config', 'Current · 0 s ago'],
      ['Broker check', 'OK · 9 s ago'],
    ]);
    await waitForSettingsTick(page, 11000, '#freshnessRows .age', '11 s ago');
    const ticking = await readCard(page);
    assert.equal(ticking.rows[4][1], 'OK · 20 s ago');
    await waitForSettingsTick(page, 8280000, '#freshnessRows dd .st', 'Stopped');
    const later = await readCard(page);
    assert.ok(later.fits);
    assert.equal(later.rows[0][1], 'Stopped · 2 h 18 min ago · no recent update');
    assert.equal(later.rows[1][1], 'Stopped · 2 h 18 min ago · no recent update');
    assert.equal(later.rows[2][1], 'Stopped · 2 h 19 min ago · no recent update');
    assert.equal(later.rows[3][1], 'Current · 2 h 18 min ago');
    assert.equal(later.rows[4][1], 'Unsure · 2 h 18 min ago');

    await signOutSettings(browser, page);
    await waitFor(page, "document.querySelector('#app[inert]') && document.querySelector('#signedOutBanner:not([hidden])').innerText.includes('Signed out')");
    await page.evaluate("window.elapsedMs += 60000; window.dispatchEvent(new Event('resize'))");
    const expired = await readCard(page);
    assert.ok(expired.fits && expired.stale && expired.lastKnown);
    assert.deepEqual(expired.rows, later.rows);
    assert.deepEqual(page.errors, []);
  })));
  for (const { page } of cases) assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || new URL(r.url).pathname.endsWith('/healthz')), []);
});
