// Loopback board, real History worker and Chrome. Run with node --test.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { CONTRACTS, validateContract } from '../contracts/index.mjs';
import { ACTOR, NOW, at, measureHistory, startBoard } from '../scripts/browser/board.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { configure, load, screenshot, settle, THEMES, VIEWPORTS } from '../scripts/browser/shots.mjs';

const money = amount => ({ equity: { amount: String(amount), currency: 'EUR' } });
function point(minutes, j, joe) {
  return { t: at(NOW, minutes * 60), desks: {
    j: { money: money(j) }, joe: { money: money(joe) }, joel: { money: money(5000) },
  }, totals: money(j + joe + 5000) };
}

test('daily moves follow History’s window and selection alongside comparison and recovery in both themes', async t => {
  const points = [point(-5760, 5000, 5000), point(-4320, 5300, 5000), point(-2880, 5200, 5100),
    point(-1430, 5200, 4950), point(-8, 5300, 4950), point(-4, 5000, 4950), point(0, 5300, 4950)];
  const history = { schema: CONTRACTS.contracts.history, generatedAt: NOW, receivedAt: NOW, seq: points.length, points };
  measureHistory(history);
  assert.equal(validateContract('history', history).ok, true);
  const board = await startBoard({ history });
  t.after(() => board.close());
  board.setNow(NOW);
  const browser = await launch();
  t.after(() => browser.close());
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  const text = async (id = 'histDailyMoves') =>
    (await page.evaluate(`document.getElementById('${id}')?.innerText ?? ''`)).replace(/\s+/g, ' ').trim();
  const click = async (selector, shiftKey = false) => {
    await page.evaluate(`document.querySelector('${selector}').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: ${shiftKey} }))`);
    await settle(page);
    return text();
  };
  const key = async (selector, key) => {
    await page.evaluate(`document.querySelector('${selector}').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: '${key}' }))`);
    await settle(page);
    return text();
  };
  async function checkLayout(viewport) {
    const layout = await page.evaluate(`(() => {
      const group = document.getElementById('histDailyMoves'), box = group.getBoundingClientRect();
      const cells = [...group.children].map(el => el.getBoundingClientRect());
      const fits = [...group.children].every((el, i) => {
        const cell = cells[i], range = document.createRange();
        range.selectNodeContents(el);
        return cell.height > 0 && [...range.getClientRects()].every(r => r.left >= cell.left - 1 &&
          r.right <= cell.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1);
      });
      return { fits, columns: new Set(cells.map(c => c.left)).size,
        inside: document.documentElement.scrollWidth <= innerWidth && box.left >= 0 && box.right <= innerWidth &&
          document.getElementById('histDrawdown').getBoundingClientRect().bottom <= box.top &&
          box.bottom <= document.querySelector('.hist-help').getBoundingClientRect().top };
    })()`);
    assert.deepEqual(layout, { fits: true, columns: viewport.mobile ? 2 : 4, inside: true });
  }
  for (const viewport of VIEWPORTS) for (const theme of THEMES) {
    await configure(page, viewport, theme);
    await load(page, board.url, 'results?view=curve&range=fit&desk=all&mode=change');
    assert.equal(await page.evaluate('getComputedStyle(document.documentElement).colorScheme'), theme);
    const total = await text();
    assert.equal(total, 'Daily moves · Total 2 up · 1 down · 1 flat Average daily move +€ 62,50 ' +
      'Best day · 11 Oct +€ 300,00 (+2,00 %) Worst day · 13 Oct −€ 150,00 (−0,98 %)');
    assert.match(await text('histDrawdown'), /Max drawdown · Total −€ 300,00 \(−1,97 %\).*Recovered 14 Oct 19:42/);
    assert.match(await text('histCompare'), /Change .*J € 0,00 · Joe € 0,00 · Joel € 0,00/);
    await checkLayout(viewport);
    if (process.env.JOED_QA_DIR) await screenshot(page, viewport,
      join(process.env.JOED_QA_DIR, `daily-moves-${viewport.width}-${theme}.png`), { selector: '.hcard' });
    assert.equal(await click('[data-measure=money]'), total);
    assert.match(await text('histCompare'), /J € 5\.300,00.*Joe € 4\.950,00/);
    assert.match(await click('[data-hdesk=j]'), /Daily moves · J .*Average daily move \+€ 75,00 .*Worst day · 12 Oct −€ 100,00 \(−1,89 %\)/);
    assert.match(await click('[data-hdesk=joe]', true), /Daily moves · J \+ Joe .*Best day · 11 Oct \+€ 300,00 \(\+3,00 %\)/);
    await click('[data-hdesk=joe]');
    const height = await page.evaluate("document.querySelector('.hcard').offsetHeight");
    assert.equal(await click('[data-hdesk=joe]', true), '');
    assert.equal(await page.evaluate("document.querySelector('.hcard').offsetHeight"), height);
    assert.equal(await click('[data-hdesk=all]'), total);
    const day = await click('#histRange [data-range="1d"]');
    assert.equal(day, 'Daily moves · Total 1 up · 0 down Average daily move +€ 100,00 ' +
      'Best day · 14 Oct +€ 100,00 (+0,66 %) Worst day · 14 Oct +€ 100,00 (+0,66 %)');
    assert.equal(await key('#histTrack [data-edge=from]', 'End'), '', 'two points on one date');
    assert.match(await text('histDrawdown'), /No drop observed/);
    assert.equal(await key('#histWin', 'Home'), '', 'only one observation');
    assert.equal(await key('#histWin', 'PageUp'), '', 'no observations');
    assert.equal(await click('#histRange [data-range=all]'), total);
    await checkLayout(viewport);
  }
  assert.deepEqual(page.errors, []);
});
