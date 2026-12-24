// Loopback board, real History worker and Chrome. Run with node --test.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { CONTRACTS, validateContract } from '../contracts/index.mjs';
import { ACTOR, NOW, at, measureHistory, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { checkPointer, configure, functionalWaits, load, screenshot, settle, waitFor } from '../scripts/browser/shots.mjs';

const money = amount => ({ equity: { amount: String(amount), currency: 'EUR' } });
function point(minutes, j, joe) {
  return { t: at(NOW, minutes * 60), desks: {
    j: { money: money(j), historyBasis: minutes < -1440 ? 'j.paper.v1' : 'j.paper.v2' },
    joe: { money: money(joe) }, joel: { money: money(5000) },
  }, totals: money(j + joe + 5000) };
}

test('History follows the selection and window, preserves breaks and fits 360 and 1440 in both themes', async t => {
  const points = [point(-1480, 10000, 5000), point(-1476, 3000, 4000), point(-16, 5000, 5000),
    point(-12, 5100, 4900), point(-8, 4800, 4900), point(-4, 4900, 4900), point(0, 5100, 4850)];
  const history = { schema: CONTRACTS.contracts.history, generatedAt: NOW, receivedAt: NOW, seq: points.length, points };
  measureHistory(history);
  assert.equal(validateContract('history', history).ok, true);
  const board = await startBoard({ history });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  browser = await launch({ commandTimeout: 30000 });
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  functionalWaits(page);
  const clean = value => value.replace(/\s+/g, ' ').trim();
  const drawdown = "document.getElementById('histDrawdown').innerText";
  const text = async () => clean(await page.evaluate(drawdown));
  const act = async action => clean(await readAfterPaint(page, action, drawdown));
  const click = (selector, shiftKey = false) => act(
    `document.querySelector('${selector}').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: ${shiftKey} }))`);
  const key = (selector, key) => act(
    `document.querySelector('${selector}').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: '${key}' }))`);
  const phone = { width: 360, height: 844, mobile: true }, desktop = { width: 1440, height: 900, mobile: false };
  async function checkLayout(viewport, theme) {
    const { scheme, size, fits, problems } = await page.evaluate(`({
      scheme: getComputedStyle(document.documentElement).colorScheme,
      size: [innerWidth, innerHeight],
      fits: document.documentElement.scrollWidth <= innerWidth,
      problems: [...document.querySelectorAll('#histDrawdown, #histDrawdown *')].filter(el => {
        if (!el.getClientRects().length || !el.textContent) return false;
        const box = el.getBoundingClientRect(), style = getComputedStyle(el);
        // Measure rendered text independently of the term's enlarged touch target.
        const range = document.createRange();
        range.selectNodeContents(el);
        return !box.height || box.left < 0 || box.right > innerWidth || style.textOverflow === 'ellipsis'
          || [...range.getClientRects()].some(r => r.left < box.left - 1 || r.right > box.right + 1
            || r.top < box.top - 1 || r.bottom > box.bottom + 1);
      }).map(el => el.outerHTML) })`);
    assert.equal(scheme, theme);
    assert.deepEqual(size, [viewport.width, viewport.height]);
    assert.deepEqual(problems, []);
    assert.ok(fits);
  }
  await configure(page, phone, 'light');
  await withFixtureClock(page, () => load(page, board.url, 'results?view=curve&range=fit&desk=all', { direct: true }));
  assert.equal(await page.evaluate('window.__joedesk.worker()'), true);
  const total = await text();
  assert.match(total, /Max drawdown · Total −€ 300,00 \(−2,00 %\).*Peak 14 Oct 19:30.*Trough 14 Oct 19:34.*Still below peak at 14 Oct 19:42.*Since basis reset/);
  for (const viewport of [phone, desktop]) for (const theme of ['light', 'dark']) {
    // The initial phone load already waited for fonts and both frames.
    if (viewport === phone && theme === 'light') await checkPointer(page, viewport, theme);
    else {
      await configure(page, viewport, theme);
      await settle(page);
    }
    await checkLayout(viewport, theme);
    if (process.env.JOED_QA_DIR) await screenshot(page, viewport,
      join(process.env.JOED_QA_DIR, `drawdown-${viewport.width}-${theme}.png`), { selector: '.hcard' });
  }
  const single = await click('[data-hdesk=j]');
  assert.match(single, /· J −€ 300,00 \(−5,88 %\).*Recovered 14 Oct 19:42/);
  assert.equal(await click('[data-measure=money]'), single);
  assert.match(await click('[data-hdesk=joe]', true), /· J \+ Joe −€ 300,00 \(−3,00 %\).*Still below peak/);
  assert.match(await click('[data-hdesk=joe]'), /−€ 1\.000,00 \(−20,00 %\).*Recovery unknown after a gap.*Gaps excluded/);
  assert.match(await click('#histRange [data-range="1d"]'), /−€ 150,00 \(−3,00 %\).*Still below peak/);
  assert.match(await key('#histTrack [data-edge=from]', 'End'), /−€ 50,00 \(−1,02 %\)/);
  assert.match(await key('#histWin', 'Home'), /−€ 1\.000,00 \(−20,00 %\)/);
  assert.match(await click('[data-hdesk=j]'), /Need two consecutive values after the bookkeeping reset/);
  assert.match(await click('[data-hdesk=joel]'), /No drop observed/);
  assert.match(await click('[data-hdesk=joel]', true), /Choose a desk/);
  await click('[data-hdesk=all]');
  await click('#histRange [data-range=all]');
  await configure(page, phone, 'dark');
  assert.equal(await text(), total);
  board.setNow(at(NOW, 75));
  await page.evaluate('window.__joedesk.refresh()');
  await waitFor(page, "document.getElementById('histDrawdown').innerText.includes('Stale history')");
  assert.match(await text(), /Still below peak at 14 Oct 19:42.*Stale history/);
  await checkLayout(phone, 'dark');
  assert.deepEqual(page.errors, []);
});
