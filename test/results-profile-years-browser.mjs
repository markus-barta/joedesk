// Standalone loopback check. Run with node --test test/results-profile-years-browser.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NOW, at, ingress, valid } from '../scripts/browser/board.mjs';
import { startResultsTest, withTradeSummaries } from '../scripts/browser/results.mjs';
import { configure, settle } from '../scripts/browser/shots.mjs';

const phone = { width: 360, height: 844, mobile: true }, desktop = { width: 1440, height: 900, mobile: false };
const eur = amount => ({ amount, currency: 'EUR' });
function close(id, closedAt, amount) {
  return { ...valid.results.trades[0], id: `rt-profile-years-${id}`, desk: 'j', symbol: 'ALP',
    closedAt, openedAt: at(closedAt, -600), grossEur: eur(amount), netEur: eur(amount), feesEur: eur('0') };
}

// Measure the rendered lines inside their own boxes. Page width alone misses clipped text.
function readReports() {
  const text = el => el.innerText.replace(/\s+/g, ' ').trim();
  const scope = document.querySelector('#tradeProfile .card p'), symbols = document.querySelector('#symbolMovers .card p');
  const fees = document.querySelector('#feeScope'), rows = [...document.querySelectorAll('#tradeExtremes p')];
  const root = document.documentElement;
  const clipped = [scope, symbols, fees, ...rows].filter(el => {
    const box = el.getBoundingClientRect(), range = document.createRange();
    range.selectNodeContents(el);
    return !box.height || box.left < 0 || box.right > root.clientWidth || el.scrollWidth > el.clientWidth ||
      el.closest('[aria-hidden="true"]') || getComputedStyle(el).textOverflow === 'ellipsis' ||
      [...range.getClientRects()].some(r => r.left < box.left - 1 || r.right > box.right + 1 ||
        r.top < box.top - 1 || r.bottom > box.bottom + 1);
  }).map(text);
  return { width: innerWidth, height: innerHeight, zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    overflow: root.scrollWidth > root.clientWidth, clipped, scope: text(scope), symbols: text(symbols),
    fees: text(fees.querySelector('span')), closes: rows.map(text) };
}

test('Vienna years follow the open paper reports at phone and desktop widths in New York', async t => {
  const { board, page, click, toggle, refresh } = await startResultsTest(t, phone);
  const record = { ...ingress(valid.results), generatedAt: NOW, trackingStart: '2025-10-01',
    trades: [close(1, '2025-10-14T17:42:22.000Z', '5'), close(2, NOW, '-2')] };
  assert.equal((await board.pushResults(withTradeSummaries(record))).status, 200);
  await refresh('document.querySelector("#tradeProfile")');
  await click('#periodSeg [data-period="all"]');
  assert.equal(await page.evaluate('document.querySelector("#tradeProfile .card").childElementCount'), 0);
  for (const selector of ['#tradeProfile', '#symbolMovers', '#symbolFees']) await toggle(selector);

  const all = 'All desks · All time · since 1 Oct 2025', year = 'All desks · This year · since 1 Jan';
  const dated = ['Best trade · ALP (J) · +€ 5,00 · 14 Oct 2025 19:42', 'Worst trade · ALP (J) · −€ 2,00 · 14 Oct 2026 19:42'];
  async function check({ width, height }, scope, count, closes) {
    assert.deepEqual(await page.evaluate(`(${readReports})()`), {
      width, height, zone: 'America/New_York', overflow: false, clipped: [],
      scope: `${scope} · ${count} closed paper trade${count === 1 ? '' : 's'} · small sample`,
      symbols: `${scope} · 1 symbol`, fees: scope, closes,
    });
  }
  async function checkPeriods(view, count, compact) {
    await configure(page, view, 'light');
    await settle(page);
    await check(view, all, count, dated);
    await click('#periodSeg [data-period="ytd"]');
    await check(view, year, count - 1, compact);
    await click('#periodSeg [data-period="all"]');
    await check(view, all, count, dated);
  }
  for (const view of [phone, desktop]) await checkPeriods(view, 2, []);

  // Give This year two closes so we can also check its compact dates in the same session.
  board.setNow(at(NOW, 1));
  const next = { ...structuredClone(record), seq: record.seq + 1, generatedAt: board.clock() };
  next.trades.push(close(3, at(NOW, -600), '1'));
  await board.pushResults(withTradeSummaries(next));
  await refresh('/3\\s+closed paper trades/.test(document.querySelector("#tradeProfile .card p").innerText)');
  await click('#deskSeg [data-desk="j"]');
  await check(desktop, 'J · All time · since 1 Oct 2025', 3, dated);
  await click('#deskSeg [data-desk="all"]');
  const compact = ['Best trade · ALP (J) · +€ 1,00 · 14 Oct 19:32', 'Worst trade · ALP (J) · −€ 2,00 · 14 Oct 19:42'];
  for (const view of [desktop, phone]) await checkPeriods(view, 3, compact);
  assert.deepEqual(page.errors, []);
});
