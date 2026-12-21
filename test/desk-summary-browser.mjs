// Loopback board, real feed transitions and Chrome layout. Run with node --test.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACTOR, NOW, at, ingress, scenario, startBoard } from '../scripts/browser/board.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { deskScopeText } from '../scripts/browser/desk-disclosures.mjs';
import { designResults, withTradeSummaries } from '../scripts/browser/results.mjs';
import { configure, load, settle, waitFor } from '../scripts/browser/shots.mjs';

test('each expanded desk keeps the whole summary at 360px and on desktop through feed changes', async t => {
  const { snapshot, history } = scenario();
  const board = await startBoard({ history });
  t.after(() => board.close());
  board.setNow(NOW);
  await board.push(snapshot);
  const browser = await launch();
  t.after(() => browser.close());
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  const phone = { width: 360, height: 844, mobile: true };
  const desktop = { width: 1440, height: 900, mobile: false };
  await configure(page, phone, 'light');
  await load(page, board.url);
  await page.evaluate(`document.querySelectorAll('.desk-row').forEach(button => button.click())`);

  async function checkLayout() {
    await settle(page);
    const lines = await page.evaluate(`[...document.querySelectorAll('#desks .desk-summary')].map(el => {
      const css = getComputedStyle(el), box = el.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      return { id: el.closest('.dcard').id, text: el.innerText, quiet: !!el.closest('.drow'),
        wrapped: range.getBoundingClientRect().height > parseFloat(css.lineHeight),
        fits: box.height > 0 && box.left >= 0 && box.right <= innerWidth &&
          el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight &&
          css.textOverflow !== 'ellipsis' && css.whiteSpace === 'normal' };
    })`);
    assert.deepEqual(lines.map(line => line.id).sort(), ['desk-j', 'desk-joe', 'desk-joel']);
    assert.ok(lines.every(line => line.fits && line.text), JSON.stringify(lines));
    assert.ok(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'));
    return lines;
  }
  assert.ok((await checkLayout()).every(line => line.text.includes('Trade history is unavailable')));
  const record = ingress(designResults());
  record.trades = record.trades.filter(trade => trade.desk !== 'joel');
  await board.pushResults(withTradeSummaries(record));
  await page.evaluate('window.__joedesk.refresh()');
  await waitFor(page, `document.querySelector('#desk-joel .drow .desk-summary')`);
  for (const viewport of [phone, desktop]) {
    await configure(page, viewport, viewport.mobile ? 'light' : 'dark');
    const lines = await checkLayout();
    assert.match(lines.find(line => line.quiet).text, /No closed trades recorded.*KO/);
    const j = lines.find(line => line.id === 'desk-j');
    assert.match(j.text, /T closed.*\+€\s0,11.*BAC/);
    assert.doesNotMatch(await page.evaluate("document.querySelector('#desks').innerText"), /after fees/i);
    assert.match(await deskScopeText(page), /Results are after fees/);
    assert.equal(j.wrapped, viewport.mobile);
    assert.match(lines.find(line => line.id === 'desk-joe').text, /NIO closed.*No open positions/);
    if (process.env.JOED_QA_DIR) {
      await page.evaluate(`document.querySelector('#desk-j').scrollIntoView({ block: 'center', behavior: 'instant' })`);
      await settle(page);
      const { data } = await page.s('Page.captureScreenshot', { format: 'png' });
      mkdirSync(process.env.JOED_QA_DIR, { recursive: true });
      writeFileSync(join(process.env.JOED_QA_DIR, `summary-${viewport.width}.png`), Buffer.from(data, 'base64'));
    }
  }

  board.setNow(at(NOW, 75));
  await page.evaluate('window.__joedesk.refresh()');
  await waitFor(page, `document.querySelector('#desk-j .desk-summary').innerText.includes('stale')`);
  for (const viewport of [desktop, phone]) {
    await configure(page, viewport, 'dark');
    const lines = await checkLayout();
    assert.ok(lines.every(line => line.text.includes('stale') && !/€|BAC|NIO|KO/.test(line.text)));
  }
  // Only Results recovers. A full-length symbol must wrap without reviving an old position.
  const recovered = ingress(designResults(at(NOW, 75), { seq: record.seq + 1 }));
  for (const trade of recovered.trades) if (trade.desk === 'j') trade.symbol = 'ABCDEFGHIJKLMNOP';
  await board.pushResults(recovered);
  await page.evaluate('window.__joedesk.refresh()');
  await waitFor(page, `document.querySelector('#desk-j .desk-summary').innerText.includes('ABCDEFGHIJKLMNOP')`);
  const line = (await checkLayout()).find(item => item.id === 'desk-j');
  assert.match(line.text, /ABCDEFGHIJKLMNOP closed.*Positions are stale/);
  assert.doesNotMatch(line.text, /BAC/);
  assert.deepEqual(page.errors, []);
});
