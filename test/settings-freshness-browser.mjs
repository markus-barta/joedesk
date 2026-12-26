import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at, ingress, valid } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { openSettingsCases, signOutSettings, waitForSettingsTick } from '../scripts/browser/settings-checks.mjs';
import { startSettingsTest } from '../scripts/browser/settings-run.mjs';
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
      layout: [...card.querySelectorAll('dt, dd, #historyCoverage, #resultsCoverage'), document.getElementById('set-account')].map(node => {
        const box = node.getBoundingClientRect();
        return [box.x, box.y + scrollY, box.width, box.height];
      }),
      rows: [...list.querySelectorAll('dt')].map(dt => [text(dt), text(dt.nextElementSibling)]),
      fits: document.documentElement.scrollWidth <= innerWidth &&
        [...card.querySelectorAll('h2, p, dt, dd, dd span, #historyCoverage, #resultsCoverage')].every(fits),
      stale: getComputedStyle(card.querySelector('.sec-head'), '::before').content.includes('not updating'),
      lastKnown: ages.length === 5 && ages.every(n => getComputedStyle(n, '::after').content.includes('last known')),
    };
  })()`);
}

test('Settings shows live feed ages and preserves last-known readings on sign-out', { concurrency: 4 }, async t => {
  const { browser, board, snapshot } = await startSettingsTest(t);
  // Only the age of this accepted record matters. Avoid generating a week
  // of intraday history and an unrelated month of trades for its receipt.
  board.setNow(at(NOW, -75));
  await board.pushResults({ ...ingress(valid.results), generatedAt: at(board.clock(), -20) });
  board.setNow(NOW);
  await board.push(snapshot);
  const cases = await openSettingsCases(browser, board.url, { 'x-auth-request-user': ACTOR }, [
    { width: 360, height: 900, mobile: true }, { width: 390, height: 844, mobile: true },
    { width: 1440, height: 900, mobile: false },
  ]);
  await Promise.all(cases.map(({ page, name }) => t.test(name, async () => {
    const first = await readCard(page);
    assert.equal(first.heading, 'Data & broker checks');
    assert.ok(first.fits && !first.stale);
    assert.deepEqual(first.rows, [
      ['Board data', 'Fresh 0 s ago'], ['History', 'Fresh 0 s ago'],
      ['Results', 'Late 1 min ago'], ['Fleet settings', 'Current 0 s ago'],
      ['Broker check', 'OK 9 s ago'],
    ]);
    await waitForSettingsTick(page, 11000, '#freshnessRows .age', '11 s ago');
    const ticking = await readCard(page);
    assert.deepEqual(ticking.layout, first.layout);
    assert.equal(ticking.rows[4][1], 'OK 20 s ago');
    await waitForSettingsTick(page, 8280000, '#freshnessRows dd .st', 'Stopped');
    const later = await readCard(page);
    assert.ok(later.fits);
    assert.deepEqual(later.layout, first.layout, 'aging checks keep coverage and the next setting still');
    assert.equal(later.rows[0][1], 'Stopped 2 h 18 min ago');
    assert.equal(later.rows[1][1], 'Stopped 2 h 18 min ago');
    assert.equal(later.rows[2][1], 'Stopped 2 h 19 min ago');
    assert.equal(later.rows[3][1], 'Current 2 h 18 min ago');
    assert.equal(later.rows[4][1], 'Unsure 2 h 18 min ago');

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

test('System keeps its runtime rows still when the checks age', { concurrency: 4 }, async t => {
  const { browser, board, snapshot } = await startSettingsTest(t);
  await board.push(snapshot);
  const cases = await openSettingsCases(browser, board.url, { 'x-auth-request-user': ACTOR }, [
    { width: 390, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false },
  ]);
  await Promise.all(cases.map(({ page, name }) => t.test(name, async () => {
    const layout = () => readAfterPaint(page, '', `[...document.querySelectorAll('#rtRows .rt-row, #set-tools')].map(node => {
      const box = node.getBoundingClientRect();
      return [box.x, box.y + scrollY, box.width, box.height];
    })`);
    const age = `document.querySelector('[data-age="rt.data"]')?.innerText.replace(/\\s+/g, ' ')`;
    await page.evaluate("location.hash = '#system'");
    await waitFor(page, `document.querySelector('#rtRows .rt-row')?.offsetHeight && ${age} === '0 s old'`);
    const first = await layout();
    assert.equal(first.length, 8);
    await page.evaluate('window.elapsedMs = 86340000');
    await waitFor(page, `${age} === '23 h 59 min old'`);
    assert.deepEqual(await layout(), first);
    assert.ok(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'));
    assert.deepEqual(page.errors, []);
  })));
});
