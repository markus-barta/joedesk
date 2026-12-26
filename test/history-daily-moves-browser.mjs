// Loopback board, real History worker and Chrome. Run with node --test.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { CONTRACTS, validateContract } from '../contracts/index.mjs';
import { ACTOR, NOW, at, measureHistory } from '../scripts/browser/board.mjs';
import { fixedBoardWidths } from '../scripts/browser/board-run.mjs';
import { openIsolatedPage } from '../scripts/browser/settings-checks.mjs';
import { historySummaryControls, startHistoryRun } from '../scripts/browser/history-controls.mjs';
import { load, screenshot, THEMES, VIEWPORTS } from '../scripts/browser/shots.mjs';

const money = amount => ({ equity: { amount: String(amount), currency: 'EUR' } });
function point(minutes, j, joe) {
  return { t: at(NOW, minutes * 60), desks: {
    j: { money: money(j) }, joe: { money: money(joe) }, joel: { money: money(5000) },
  }, totals: money(j + joe + 5000) };
}

test('daily moves follow History’s window and selection alongside comparison and recovery in both themes', { concurrency: 2 }, async t => {
  const points = [point(-5760, 5000, 5000), point(-4320, 5300, 5000), point(-2880, 5200, 5100),
    point(-1430, 5200, 4950), point(-8, 5300, 4950), point(-4, 5000, 4950), point(0, 5300, 4950)];
  const history = { schema: CONTRACTS.contracts.history, generatedAt: NOW, receivedAt: NOW, seq: points.length, points };
  measureHistory(history);
  assert.equal(validateContract('history', history).ok, true);
  const { board, browser } = await startHistoryRun(t, { history });
  await Promise.all(THEMES.map(theme => t.test(theme, () => checkTheme(board, browser, theme))));
});

async function checkTheme(board, browser, theme) {
  const page = await openIsolatedPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  const clean = value => value.replace(/\s+/g, ' ').trim();
  const text = id => `document.getElementById('${id}')?.innerText ?? ''`;
  const { click, key } = historySummaryControls(page, 'histDailyMoves');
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
      return { fits, width: innerWidth, height: innerHeight, columns: new Set(cells.map(c => c.left)).size,
        inside: document.documentElement.scrollWidth <= innerWidth && box.left >= 0 && box.right <= innerWidth &&
          document.getElementById('histDrawdown').getBoundingClientRect().bottom <= box.top &&
          box.bottom <= document.querySelector('.hist-help').getBoundingClientRect().top };
    })()`);
    assert.deepEqual(layout, { fits: true, width: viewport.width, height: viewport.height, columns: viewport.mobile ? 2 : 4, inside: true });
  }
  const show = fixedBoardWidths(page, theme, () =>
    load(page, board.url, 'results?view=curve&range=fit&desk=all&mode=change', { direct: true }));
  const positions = () => page.evaluate(`['histChart', 'histMini', 'histCtl'].map(id => {
    const r = document.getElementById(id).getBoundingClientRect();
    return [r.left, r.top + scrollY, r.width, r.height];
  })`);
  for (const viewport of [...VIEWPORTS, { ...VIEWPORTS[2], name: '430', width: 430 }]) {
    // At the end of the last width all desks and Fit are already selected.
    if (await show(viewport)) await click('[data-measure=change]');
    const initial = await page.evaluate(`({ theme: getComputedStyle(document.documentElement).colorScheme, worker: window.__joedesk.worker(),
      total: ${text('histDailyMoves')}, drawdown: ${text('histDrawdown')}, compare: ${text('histCompare')} })`);
    assert.equal(initial.theme, theme);
    assert.equal(initial.worker, true);
    const total = clean(initial.total);
    assert.equal(total, 'Daily moves · Total 2 up · 1 down · 1 flat Average daily move +€ 62,50 ' +
      'Best day · 11 Oct +€ 300,00 (+2,00 %) Worst day · 13 Oct −€ 150,00 (−0,98 %)');
    assert.match(clean(initial.drawdown), /Max drawdown · Total −€ 300,00 \(−1,97 %\).*Recovered 14 Oct 19:42/);
    assert.match(clean(initial.compare), /Change .*J € 0,00 · Joe € 0,00 · Joel € 0,00/);
    await checkLayout(viewport);
    if (process.env.JOED_QA_DIR) await screenshot(page, viewport,
      join(process.env.JOED_QA_DIR, `daily-moves-${viewport.width}-${theme}.png`), { selector: '.hcard' });
    const before = await positions();
    assert.equal(await click('[data-measure=money]'), total);
    assert.deepEqual(await positions(), before, 'Money keeps the chart and controls in place');
    const money = await page.evaluate(`(() => {
      const line = document.getElementById('histCompare');
      const desks = [...line.querySelectorAll('.cmp-to')].map(arrow => arrow.parentElement.parentElement);
      // Measure the visible amounts, not the gap between grid tracks.
      const gaps = desks.slice(1).map((desk, i) =>
        desk.firstElementChild.getBoundingClientRect().left - desks[i].lastElementChild.getBoundingClientRect().right);
      return { fits: line.scrollWidth <= line.clientWidth, gaps, widths: desks.map(d => d.getBoundingClientRect().width) };
    })()`);
    assert.ok(money.fits);
    assert.equal(money.widths.length, 3);
    if (viewport.mobile) assert.ok(Math.max(...money.widths) - Math.min(...money.widths) < 0.1, 'equal phone columns');
    else assert.deepEqual(money.gaps, [12, 12], 'one fixed gap between each desk’s amounts');
    assert.match(clean(await page.evaluate(text('histCompare'))), /J € 5\.300,00.*Joe € 4\.950,00/);
    assert.match(await click('[data-hdesk=j]'), /Daily moves · J .*Average daily move \+€ 75,00 .*Worst day · 12 Oct −€ 100,00 \(−1,89 %\)/);
    assert.equal(await page.evaluate(text('histCompare')), 'Showing J only. Choose All desks to compare.');
    assert.match(await click('[data-hdesk=joe]', true), /Daily moves · J \+ Joe .*Best day · 11 Oct \+€ 300,00 \(\+3,00 %\)/);
    assert.deepEqual(await positions(), before, 'comparing two desks keeps the chart and controls in place');
    await click('[data-hdesk=joe]');
    const height = await page.evaluate("document.querySelector('.hcard').offsetHeight");
    assert.equal(await click('[data-hdesk=joe]', true), '');
    assert.equal(await page.evaluate(text('histCompare')), 'No desks selected. Choose All desks to compare.');
    assert.deepEqual(await positions(), before, 'clearing the filter leaves the controls in place');
    assert.equal(await page.evaluate("document.querySelector('.hcard').offsetHeight"), height);
    assert.equal(await click('[data-hdesk=all]'), total);
    const day = await click('#histRange [data-range="1d"]');
    assert.deepEqual(await positions(), before, 'changing the range keeps the chart and controls in place');
    assert.equal(day, 'Daily moves · Total 1 up · 0 down Average daily move +€ 100,00 ' +
      'Best day · 14 Oct +€ 100,00 (+0,66 %) Worst day · 14 Oct +€ 100,00 (+0,66 %)');
    assert.equal(await key('#histTrack [data-edge=from]', 'End'), '', 'two points on one date');
    assert.match(clean(await page.evaluate(text('histDrawdown'))), /No drop observed/);
    assert.equal(await key('#histWin', 'Home'), '', 'only one observation');
    assert.equal(await key('#histWin', 'PageUp'), '', 'no observations');
    assert.equal(await click('#histRange [data-range=all]'), total);
    await checkLayout(viewport);
  }
  assert.deepEqual(page.errors, []);
}
