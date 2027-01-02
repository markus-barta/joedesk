// One loopback board and tab, with the real History worker.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONTRACTS, validateContract } from '../contracts/index.mjs';
import { ACTOR, NOW, at, measureHistory } from '../scripts/browser/board.mjs';
import { historySummaryControls, startHistoryRun } from '../scripts/browser/history-controls.mjs';
import { openIsolatedPage } from '../scripts/browser/settings-checks.mjs';
import { configure, load } from '../scripts/browser/shots.mjs';

const money = amount => ({ equity: { amount: String(amount), currency: 'EUR' } });
const desk = amount => ({ money: money(amount) });

const j = {
  text: 'Change between observations · J 1 up · 0 down 11 Oct to 14 Oct +€ 100,00 (+2,00 %)',
  label: 'Changes between observations on Vienna dates in the shown window, including gaps',
};
const joe = {
  text: 'Daily moves · Joe 1 up · 0 down Average daily move +€ 100,00 ' +
    'Best day · 14 Oct +€ 100,00 (+2,00 %) Worst day · 14 Oct +€ 100,00 (+2,00 %)',
  label: 'Daily moves from the last observed value on each Vienna day in the shown window',
};

async function checkSummary(page, expected, width) {
  const state = await page.evaluate(`(() => {
    const group = document.getElementById('histDailyMoves'), box = group.getBoundingClientRect();
    const fits = [...group.children].every(el => {
      const cell = el.getBoundingClientRect(), range = document.createRange();
      range.selectNodeContents(el);
      return cell.height > 0 && [...range.getClientRects()].every(r => r.left >= cell.left - 1 &&
        r.right <= cell.right + 1 && r.top >= cell.top - 1 && r.bottom <= cell.bottom + 1);
    });
    return { text: group.innerText, label: group.getAttribute('aria-label'), role: group.getAttribute('role'),
      fits: fits && getComputedStyle(group).visibility === 'visible' && group.scrollWidth <= group.clientWidth &&
        document.documentElement.scrollWidth <= innerWidth && box.left >= 0 && box.right <= innerWidth &&
        document.getElementById('histDrawdown').getBoundingClientRect().bottom <= box.top &&
        box.bottom <= document.querySelector('.hist-help').getBoundingClientRect().top };
  })()`);
  state.text = state.text.replace(/\s+/g, ' ').trim();
  assert.deepEqual(state, { ...expected, role: 'group', fits: true }, `Curve summary at ${width}px`);
}

test('Curve observed dates follow J → Joe → J and the visible range in one New York tab', async t => {
  const history = { schema: CONTRACTS.contracts.history, generatedAt: NOW, receivedAt: NOW, seq: 3, points: [
    { t: at(NOW, -3 * 86400), desks: { j: desk(5000), joel: desk(5000) }, totals: {} },
    { t: at(NOW, -86400), desks: { joe: desk(5000), joel: desk(5000) }, totals: {} },
    { t: NOW, desks: { j: desk(5100), joe: desk(5100), joel: desk(5000) }, totals: money(15200) },
  ] };
  measureHistory(history);
  assert.equal(validateContract('history', history).ok, true);
  const { board, browser } = await startHistoryRun(t, { history });
  const timeZone = 'America/New_York';
  const page = await openIsolatedPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone });
  const { click } = historySummaryControls(page, 'histDailyMoves');
  for (const viewport of [{ width: 390, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }]) {
    await configure(page, viewport, 'light');
    await load(page, board.url, 'results?view=curve&range=fit&desk=j&mode=change', { direct: true });
    assert.deepEqual(await page.evaluate(`[window.__joedesk.worker(), Intl.DateTimeFormat().resolvedOptions().timeZone,
      innerWidth, innerHeight]`), [true, timeZone, viewport.width, viewport.height]);
    await checkSummary(page, j, viewport.width);
    await click('[data-hdesk=joe]');
    await checkSummary(page, joe, viewport.width);
    await click('[data-hdesk=j]');
    await checkSummary(page, j, viewport.width);
    assert.equal(await click('#histRange [data-range="1d"]'), '');
    assert.equal(await page.evaluate("document.getElementById('histDailyMoves') === null"), true);
    await click('#histRange [data-range=all]');
    await checkSummary(page, j, viewport.width);
  }
  assert.deepEqual(page.errors, []);
});
