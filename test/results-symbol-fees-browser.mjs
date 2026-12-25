// Loopback Chrome, run separately with node --test.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { NOW, at, ingress, valid } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { startResultsTest, withTradeSummaries } from '../scripts/browser/results.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { configure, screenshot, waitFor } from '../scripts/browser/shots.mjs';

test('Results fees follow the report and filters, page without changing totals, and fit both phone and desktop', async t => {
  const phone = { width: 360, height: 844, mobile: true }, desktop = { width: 1440, height: 900, mobile: false };
  // Chrome can leave downloads beside its profile. Limit TMPDIR to the spawn.
  const dir = scratch('joed-'), previous = process.env.TMPDIR;
  let setup;
  try {
    process.env.TMPDIR = dir;
    setup = startResultsTest(t, phone);
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
  }
  const { board, page, record, click, toggle } = await setup.finally(() => t.after(() => {
    // Run after startResultsTest's teardown, preserving any still-active profile.
    if (!readdirSync(dir).some(name => name.startsWith('joed-p3-browser-'))) return discard(dir, 'Results browser temporary files');
  }));
  const report = "document.querySelector('#feeReport')";
  const row = selector => page.evaluate(`[...${report}.querySelector('${selector}').cells].map(cell => cell.textContent.replace(/\\s+/g, ' ').trim())`);
  async function checkLayout(view) {
    const theme = view.mobile ? 'light' : 'dark';
    await configure(page, view, theme);
    const layout = await readAfterPaint(page, '', `({
      theme: getComputedStyle(document.documentElement).colorScheme, width: innerWidth, height: innerHeight,
      fits: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      problems: [...document.querySelectorAll('#symbolFees, #symbolFees :is(summary, th, td, p, button, #feeRange)')]
      .filter(el => {
        const box = el.getBoundingClientRect(), style = getComputedStyle(el);
        if (el.closest('[hidden]')) return false;
        const range = document.createRange();
        range.selectNodeContents(el);
        const spills = [...range.getClientRects()].some(r => r.left < box.left - 1 || r.right > box.right + 1);
        return !box.height || box.left < 0 || box.right > innerWidth || el.scrollWidth > el.clientWidth ||
          el.scrollHeight > el.clientHeight || spills || style.textOverflow === 'ellipsis';
      }).map(el => el.outerHTML)
    })`);
    assert.deepEqual(layout, { theme, width: view.width, height: view.height, fits: true, problems: [] });
  }
  await toggle('#symbolFees');
  assert.match(await page.evaluate(`${report}.innerText`), /Closed trades unavailable/);
  await board.pushResults(record);
  await page.evaluate('window.__joedesk.refresh("results")');
  await waitFor(page, `${report}.querySelectorAll('tbody tr').length === 8`);
  assert.deepEqual(await row('tbody tr'), ['UBER 3 trades', '+€ 6,85', '−€ 1,79', '+€ 5,06']);
  const total = ['Total 17 trades', '+€ 18,34', '−€ 9,48', '+€ 8,86'];
  assert.deepEqual(await row('tfoot tr'), total);
  for (const view of [phone, desktop]) {
    await checkLayout(view);
    if (process.env.JOED_QA_DIR) await screenshot(page, view, join(process.env.JOED_QA_DIR, `fees-${view.width}.png`), { selector: '#symbolFees' });
  }
  assert.ok(await page.evaluate("document.querySelector('#prevFees').disabled"));
  await click('#nextFees');
  await checkLayout(phone);
  assert.equal(await page.evaluate(`${report}.querySelectorAll('tbody tr').length`), 2);
  assert.equal(await page.evaluate("document.querySelector('#feeRange').textContent"), '9–10 of 10');
  assert.ok(await page.evaluate("document.querySelector('#nextFees').disabled"));
  assert.deepEqual(await row('tfoot tr'), total);
  await click('#nextFees');
  assert.equal(await page.evaluate("document.querySelector('#feeRange').textContent"), '9–10 of 10');
  await click('#prevFees');
  assert.match((await row('tbody tr'))[0], /UBER/);
  await click('#nextFees');
  await click('#periodSeg [data-period="all"]');
  assert.equal(await page.evaluate("document.querySelector('#feeRange').textContent"), '1–8 of 15');
  assert.deepEqual(await row('tfoot tr'), ['Total 117 trades', '+€ 56,95', '−€ 58,90', '−€ 1,95']);
  await click('#periodSeg [data-period="day"]');
  await click('#deskSeg [data-desk="joe"]');
  assert.match(await page.evaluate(`${report}.innerText`), /Joe\s+· Today[\s\S]*No closed trades recorded/);
  assert.ok(await page.evaluate("document.querySelector('#feePages').hidden"));
  await click('#deskSeg [data-desk="j"]');
  assert.deepEqual(await row('tfoot tr'), ['Total 2 trades', '+€ 2,48', '−€ 1,19', '+€ 1,29']);

  board.setNow(at(NOW, 75));
  await page.evaluate('window.__joedesk.refresh("state")');
  await waitFor(page, `${report}.innerText.includes('stale') && !${report}.querySelector('table')`);
  // Only Results recovers. Stress the cells with full-length symbols and
  // large offsetting values so even a small period result needs wide rows.
  const next = { ...ingress(valid.results), seq: record.seq + 1, generatedAt: board.clock() };
  Object.assign(next.days[0], { coverage: 'partial', partialReasons: ['history_gap'] });
  next.trades = ['123456789012345678901.25', '-123456789012345678901.25'].map((amount, i) => ({
    ...next.trades[0], id: `rt-long-${i}`, symbol: `LONG.SYMBOL-000${i}`,
    grossEur: { amount, currency: 'EUR' }, feesEur: { amount: '0', currency: 'EUR' }, netEur: { amount, currency: 'EUR' },
  }));
  await board.pushResults(withTradeSummaries(next));
  await page.evaluate('window.__joedesk.refresh("results")');
  await waitFor(page, `${report}.querySelector('#feeGap')`);
  assert.deepEqual(await row('tbody tr'), ['LONG.SYMBOL-0000 1 trade', '+€ 123.456.789.012.345.678.901,25', '€ 0,00', '+€ 123.456.789.012.345.678.901,25']);
  for (const view of [desktop, phone]) await checkLayout(view);
  await click('#prevPer');
  assert.ok(await page.evaluate(`!${report}.querySelector('#feeGap')`), 'the warning belongs to the affected day');
  await click('#nextPer');
  assert.ok(await page.evaluate(`Boolean(${report}.querySelector('#feeGap'))`));

  // A fresh receipt just after Vienna midnight can still describe yesterday.
  board.setNow('2026-10-14T22:00:01.000Z');
  await board.pushResults({ ...next, seq: next.seq + 1, generatedAt: '2026-10-14T21:59:59.000Z' });
  await page.evaluate('window.__joedesk.refresh("state")');
  await page.evaluate('window.__joedesk.refresh("results")');
  await waitFor(page, `${report}.innerText.includes('Yesterday') && !document.querySelector('#nextPer').disabled`);
  await click('#nextPer');
  assert.match(await page.evaluate(`${report}.innerText`), /Waiting for today/);
  await board.pushResults({ ...next, seq: next.seq + 2, generatedAt: board.clock(), trackingStart: '2026-10-16', trades: [], days: [] });
  await page.evaluate('window.__joedesk.refresh("results")');
  await waitFor(page, `${report}.innerText.includes('Trade tracking starts') && !${report}.querySelector('table')`);
  await toggle('#symbolFees');
  assert.equal(await page.evaluate(`${report}.querySelectorAll('tr').length`), 0);
  assert.deepEqual(page.errors, []);
});
