// Loopback Chrome with accepted paper results. Run with node --test test/results-fit-browser.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { partialDaysResults, startResultsTest, withTradeSummaries } from '../scripts/browser/results.mjs';
import { configure, settle, THEMES } from '../scripts/browser/shots.mjs';

const viewport = width => ({ width, height: width < 700 ? 844 : 900, mobile: width < 700 });

// Document width alone misses text that runs into a neighbouring tile or row.
function fit() {
  const root = document.documentElement;
  const detail = document.querySelector('#daySheet[open] #sheetBody') ?? document.querySelector('#daypanel');
  const boxes = [...document.querySelectorAll('.res-tools, #perLabel, .tile, .tile h3, .tval, .tmean, #symbolMovers p'),
    ...detail.querySelectorAll('.dp-sum, .dp-reason, .trow, .sym, .name, .trade-net')];
  const spills = boxes.filter(el => {
    const box = el.getBoundingClientRect();
    return !box.width || box.left < 0 || box.right > root.clientWidth ||
      el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
  }).map(el => el.className || el.tagName);
  const amounts = (parent, selector) => [...parent.querySelectorAll(selector)].map(el => el.textContent);
  const movers = document.querySelector('#symbolMovers');
  const best = document.querySelector('[data-tile="besttrade"] .tval');
  return { theme: getComputedStyle(root).colorScheme, width: innerWidth, overflow: root.scrollWidth > root.clientWidth,
    tiles: document.querySelectorAll('.tile').length, readable: parseFloat(getComputedStyle(best).fontSize) >= 12,
    best: amounts(best, '.gain, .loss'), movers: amounts(movers, '.gain, .loss'), net: amounts(detail, '.trade-net'),
    symbols: [...detail.querySelectorAll('.name b')].map(el => el.textContent), spills };
}

test('long symbols and offsetting amounts fit the tiles, movers and day details in both themes', async t => {
  const { board, page, click, toggle, refresh } = await startResultsTest(t, viewport(360));
  const { dates, reasons } = partialDaysResults();
  board.setNow(reasons.generatedAt);
  const trade = reasons.trades.find(t => t.closedAt.startsWith(dates.partial));
  const symbols = ['WWWWWWWWWWWWWWW1', 'WWWWWWWWWWWWWWW2'];
  const net = ['+€ 123.456.789.012.345.678.901,25', '−€ 123.456.789.012.345.678.901,25'];
  reasons.trades = symbols.map((symbol, i) => {
    const amount = { amount: i ? '-123456789012345678901.25' : '123456789012345678901.25', currency: 'EUR' };
    return { ...trade, id: `rt-fit-${i}`, symbol, grossEur: amount, netEur: amount, feesEur: { amount: '0', currency: 'EUR' } };
  });
  await board.pushResults(withTradeSummaries(reasons));
  await refresh('document.querySelector("#symbolMovers")');
  await toggle('.more-stats');
  await toggle('#symbolMovers');
  await click('#deskSeg [data-desk="j"]');
  for (const width of [360, 390, 430, 1024, 1440]) for (const theme of THEMES) {
    const view = viewport(width);
    await configure(page, view, theme);
    await settle(page);
    await click(`#cal [data-day="${dates.partial}"]`);
    if (view.mobile) await click('#sheetBody .dp-reasons-more');
    const layout = await page.evaluate(`(${fit})()`);
    assert.deepEqual(layout, { theme, width, overflow: false, tiles: 8, readable: true, best: net, movers: net, net, symbols, spills: [] });
    if (view.mobile) await click('#daySheet [data-close]');
  }
  assert.deepEqual(page.errors, []);
});
