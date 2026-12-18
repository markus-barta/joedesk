// Loopback Chrome check, run separately with node --test.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, at, ingress, scenario, startBoard, valid } from '../scripts/browser/board.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { designResults, withTradeSummaries } from '../scripts/browser/results.mjs';
import { configure, load, settle, waitFor } from '../scripts/browser/shots.mjs';

test('expanded desk comparisons fit phone and desktop and follow Results freshness independently', async t => {
  const { snapshot, history } = scenario();
  const board = await startBoard({ history });
  t.after(() => board.close());
  board.setNow(NOW);
  await board.push(snapshot);
  const browser = await launch();
  t.after(() => browser.close());
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'Asia/Tokyo' });
  const phone = { width: 360, height: 844, mobile: true }, desktop = { width: 1440, height: 900, mobile: false };
  await configure(page, phone, 'light');
  await load(page, board.url);
  await page.evaluate(`document.querySelectorAll('.desk-row').forEach(button => button.click())`);
  const count = "document.querySelectorAll('#desks .trade-comparison table').length";
  assert.equal(await page.evaluate(count), 0);

  async function checkLayout(view) {
    await configure(page, view, view.mobile ? 'light' : 'dark');
    await settle(page);
    const problems = await page.evaluate(`[...document.querySelectorAll('.trade-comparison, .trade-comparison :is(.trade-head, th, td, p), .recent-trades a')]
      .filter(el => {
        const box = el.getBoundingClientRect(), style = getComputedStyle(el);
        return !box.height || box.left < 0 || box.right > innerWidth || el.scrollWidth > el.clientWidth ||
          el.scrollHeight > el.clientHeight || style.textOverflow === 'ellipsis' || style.whiteSpace === 'nowrap';
      }).map(el => el.outerHTML)`);
    assert.deepEqual(problems, []);
    assert.ok(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'));
  }
  const record = ingress(designResults());
  await board.pushResults(record);
  await page.evaluate('window.__joedesk.refresh()');
  await waitFor(page, `${count} === 3`);
  const cells = await page.evaluate(`[...document.querySelectorAll('#desk-j .trade-comparison tbody tr')].map(row =>
    [...row.cells].map(cell => cell.textContent.replace(/\\s+/g, ' ').trim()))`);
  assert.deepEqual(cells, [['Today', '2', '100 % 2 of 2', '+€ 0,64'], ['This week', '10', '80 % 8 of 10', '+€ 0,51']]);
  for (const view of [phone, desktop]) {
    await checkLayout(view);
    if (process.env.JOED_QA_DIR) {
      await page.evaluate(`document.querySelector('#desk-j .trade-comparison').scrollIntoView({ block: 'center', behavior: 'instant' })`);
      await settle(page);
      const { data } = await page.s('Page.captureScreenshot', { format: 'png' });
      mkdirSync(process.env.JOED_QA_DIR, { recursive: true });
      writeFileSync(join(process.env.JOED_QA_DIR, `comparison-${view.width}.png`), Buffer.from(data, 'base64'));
    }
  }

  board.setNow(at(NOW, 75));
  await page.evaluate('window.__joedesk.refresh()');
  await waitFor(page, `${count} === 0 && document.querySelector('#desk-j .desk-summary').innerText.includes('stale')`);

  // Only the trade record recovers. Stress the narrow cells with an exact
  // large amount, an incomplete report and a desk with no closes today.
  const next = ingress(designResults(at(NOW, 75), { seq: record.seq + 1 }));
  next.days.push({ date: '2026-10-14', coverage: 'partial', partialReasons: ['history_gap'], desks: {} });
  next.trades = next.trades.filter(trade => trade.closedAt < '2026-10-13T22:00:00.000Z');
  const large = { amount: '123456789012345678901.25', currency: 'EUR' };
  next.trades.push({ ...valid.results.trades[0], grossEur: large, feesEur: { amount: '0', currency: 'EUR' }, netEur: large });
  await board.pushResults(withTradeSummaries(next));
  await page.evaluate('window.__joedesk.refresh()');
  await waitFor(page, `${count} === 3`);
  assert.match(await page.evaluate(`document.querySelector('#desk-j .trade-comparison').innerText`), /Today and this week may be incomplete/);
  assert.match(await page.evaluate(`document.querySelector('#desk-joe .trade-comparison').innerText`), /No trades recorded/);
  for (const view of [desktop, phone]) await checkLayout(view);
  assert.equal(await page.evaluate(`document.querySelector('#desk-j .trade-comparison .num').textContent`), '+€ 123.456.789.012.345.678.901,25');
  assert.deepEqual(page.errors, []);
});
