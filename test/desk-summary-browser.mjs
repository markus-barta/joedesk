// Loopback board, real feed transitions and Chrome layout. Run with node --test.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACTOR, NOW, at, ingress, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { designResults, withTradeSummaries } from '../scripts/browser/results.mjs';
import { configure, functionalWaits, load, settle, waitFor } from '../scripts/browser/shots.mjs';

test('each expanded desk keeps the whole summary at 360px and on desktop through feed changes', async t => {
  // Let Chrome start while the board builds and validates the week of history.
  const browser = await launchDeskBrowser();
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  const { snapshot, history } = scenario();
  board = await startBoard({ history });
  board.setNow(NOW);
  await board.push(snapshot);
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  const phone = { width: 360, height: 844, mobile: true };
  const desktop = { width: 1440, height: 900, mobile: false };
  await configure(page, phone, 'light');
  await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));

  async function checkLayout(view, theme, action = '') {
    const { viewport, fits, expanded, lines } = await readAfterPaint(page, action, `({
      viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
      fits: document.documentElement.scrollWidth <= innerWidth,
      expanded: [...document.querySelectorAll('.desk-row')].map(b => b.getAttribute('aria-expanded')),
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
    assert.deepEqual(lines.map(line => line.id).sort(), ['desk-j', 'desk-joe', 'desk-joel']);
    assert.ok(lines.every(line => line.fits && line.text), JSON.stringify(lines));
    assert.ok(fits);
    return lines;
  }
  const initial = await checkLayout(phone, 'light', `document.querySelectorAll('.desk-row').forEach(button => button.click())`);
  assert.ok(initial.every(line => line.text.includes('Trade history is unavailable')));
  const record = ingress(designResults(NOW, { history }));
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
    assert.match(j.text, /T closed.*after fees.*BAC/);
    assert.equal(j.wrapped, viewport.mobile);
    assert.match(lines.find(line => line.id === 'desk-joe').text, /NIO closed.*No open positions/);
    if (process.env.JOED_QA_DIR) {
      await settle(page, `document.querySelector('#desk-j').scrollIntoView({ block: 'center', behavior: 'instant' })`);
      const { data } = await page.s('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
      assert.ok(data, 'nonempty PNG');
      mkdirSync(process.env.JOED_QA_DIR, { recursive: true });
      writeFileSync(join(process.env.JOED_QA_DIR, `summary-${viewport.width}.png`), Buffer.from(data, 'base64'));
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
  const recovered = ingress(designResults(at(NOW, 75), { history, seq: record.seq + 1 }));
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
