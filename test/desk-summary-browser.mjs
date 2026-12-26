// Loopback board, real feed transitions and Chrome layout. Run with node --test.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACTOR, NOW, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { deskScopeText, launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { designResults, withTradeSummaries } from '../scripts/browser/results.mjs';
import { configure, functionalWaits, load, screenshotBytes, settle, waitFor } from '../scripts/browser/shots.mjs';

test('each expanded desk keeps the whole summary at 360px and on desktop through feed changes', async t => {
  const browser = await launchDeskBrowser();
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  const { snapshot, history } = scenario();
  // Use the week for the trade generator. The snapshot seeds the live board.
  board = await startBoard();
  board.setNow(NOW);
  await board.push(snapshot);
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  const phone = { width: 360, height: 844, mobile: true };
  const desktop = { width: 1440, height: 900, mobile: false };
  await configure(page, phone, 'light');
  await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));

  async function checkLayout(view, theme, action = '') {
    const { viewport, fits, expanded, deskText, lines } = await readAfterPaint(page, action, `({
      viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
      fits: document.documentElement.scrollWidth <= innerWidth,
      expanded: [...document.querySelectorAll('.desk-row')].map(b => b.getAttribute('aria-expanded')),
      deskText: document.querySelector('#desks').innerText,
      lines: [...document.querySelectorAll('#desks .desk-summary')].map(el => {
        const css = getComputedStyle(el), box = el.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        return { id: el.closest('.dcard').id, text: el.innerText, quiet: !!el.closest('.drow'),
          wrapped: range.getBoundingClientRect().height > parseFloat(css.lineHeight),
          fits: box.height > 0 && box.left >= 0 && box.right <= innerWidth &&
            el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight &&
            css.textOverflow !== 'ellipsis' && css.whiteSpace === 'normal' };
      })
    })`);
    assert.deepEqual(viewport, [view.width, view.height, theme]);
    assert.deepEqual(expanded, ['true', 'true', 'true']);
    assert.doesNotMatch(deskText, /after fees/i);
    assert.deepEqual(lines.map(line => line.id).sort(), ['desk-j', 'desk-joe', 'desk-joel']);
    assert.ok(lines.every(line => line.fits && line.text), JSON.stringify(lines));
    assert.ok(fits);
    return lines;
  }
  const initial = await checkLayout(phone, 'light', `document.querySelectorAll('.desk-row').forEach(button => button.click())`);
  assert.ok(initial.every(line => line.text.includes('Trade history is unavailable')));
  const record = designResults(NOW, { history });
  delete record.receivedAt;
  record.trades = record.trades.filter(trade => trade.desk !== 'joel');
  await board.pushResults(withTradeSummaries(record));
  await page.evaluate('window.__joedesk.refresh("results")');
  await waitFor(page, `document.querySelector('#desk-joel .drow .desk-summary')`);
  for (const viewport of [phone, desktop]) {
    const theme = viewport.mobile ? 'light' : 'dark';
    await configure(page, viewport, theme);
    const lines = await checkLayout(viewport, theme);
    assert.deepEqual(lines.filter(line => line.quiet).map(line => line.id), ['desk-joel']);
    assert.match(lines.find(line => line.quiet).text, /No closed trades recorded.*KO/);
    const j = lines.find(line => line.id === 'desk-j');
    assert.match(j.text, /T closed.*\+€\s0,11.*BAC/);
    assert.match(await deskScopeText(page), /Results are after fees/);
    assert.equal(j.wrapped, viewport.mobile);
    assert.match(lines.find(line => line.id === 'desk-joe').text, /NIO closed.*No open positions/);
    if (process.env.JOED_QA_DIR) {
      await settle(page, `document.querySelector('#desk-j').scrollIntoView({ block: 'center', behavior: 'instant' })`);
      const { data } = await page.s('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
      mkdirSync(process.env.JOED_QA_DIR, { recursive: true });
      writeFileSync(join(process.env.JOED_QA_DIR, `summary-${viewport.width}.png`), screenshotBytes(data));
    }
  }

  board.setNow(at(NOW, 75));
  await page.evaluate('window.__joedesk.refresh("state")');
  await waitFor(page, `document.querySelector('#desk-j .desk-summary').innerText.includes('stale')`);
  for (const viewport of [desktop, phone]) {
    await configure(page, viewport, 'dark');
    const lines = await checkLayout(viewport, 'dark');
    assert.ok(lines.every(line => line.text.includes('stale') && !/€|BAC|NIO|KO/.test(line.text)));
  }
  // Only Results recovers. A full-length symbol must wrap without reviving an old position.
  const recovered = designResults(at(NOW, 75), { history, seq: record.seq + 1 });
  delete recovered.receivedAt;
  for (const trade of recovered.trades) if (trade.desk === 'j') trade.symbol = 'ABCDEFGHIJKLMNOP';
  await board.pushResults(recovered);
  await page.evaluate('window.__joedesk.refresh("results")');
  await waitFor(page, `document.querySelector('#desk-j .desk-summary').innerText.includes('ABCDEFGHIJKLMNOP')`);
  const line = (await checkLayout(phone, 'dark')).find(item => item.id === 'desk-j');
  assert.ok(line.wrapped, 'the full-length symbol wraps at 360px');
  assert.match(line.text, /ABCDEFGHIJKLMNOP closed.*Positions are stale/);
  assert.doesNotMatch(line.text, /BAC/);
  assert.deepEqual(page.errors, []);
});
