// Real loopback feed and Chrome. Run with node --test alongside desk-open-exposure.mjs.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, advance, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { configure, functionalWaits, load, screenshotBytes, settle, THEMES } from '../scripts/browser/shots.mjs';

const eur = amount => ({ amount, currency: 'EUR' });
const position = (desk, symbol, value, result) => ({
  scope: 'stage0', desk, symbol, quantity: '1', side: 'long', updatedAt: NOW,
  mark: eur(value), marketValue: eur(value), openPnl: eur(result),
});
const views = [360, 390, 430, 1024, 1440].map(width => ({ width, height: width < 700 ? 844 : 900, mobile: width < 700 }));
const strip = 'document.querySelector("#positions [data-open-exposure]")';

test('Open exposure fits both themes on phone and desktop and follows the paper feed', async t => {
  const browser = await launchDeskBrowser();
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  // Only live positions drive this panel. Seed one observation before the first push.
  const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -30), outage: [] });
  const kept = snapshot.positions.rows.filter(row => row.scope === 'keep');
  snapshot.positions.rows = [position('j', 'BAC', '200', '1'), position('joel', 'KO', '330', '-1'),
    position('joe', 'BAC', '200', '0'), position('joe', 'T', '270', '2'), ...kept];
  board = await startBoard({ history });
  board.setNow(NOW);
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  if (process.env.JOED_QA_DIR) mkdirSync(process.env.JOED_QA_DIR, { recursive: true });
  const refresh = () => page.evaluate('window.__joedesk.refresh("state")');
  const text = async () => (await page.evaluate(`${strip}?.textContent ?? ''`)).replace(/\s+/g, ' ').trim();
  await configure(page, views[0], 'light');
  await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));
  assert.equal(await text(), '', 'no snapshot');
  assert.equal(await page.evaluate(strip), null);
  await board.push(snapshot);
  await refresh();

  async function checkLayout(view, theme) {
    await configure(page, view, theme);
    const { label, warning, ...layout } = await readAfterPaint(page, '', `(() => {
      const el = ${strip}, box = el.getBoundingClientRect(), details = el.closest('details');
      const toggle = details.querySelector('summary').getBoundingClientRect();
      const clipped = [el, ...el.children].filter(node => {
        const r = node.getBoundingClientRect(), style = getComputedStyle(node);
        return !r.height || r.left < box.left || r.right > box.right || r.bottom > box.bottom ||
          node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth ||
          style.textOverflow === 'ellipsis' || style.whiteSpace === 'nowrap';
      });
      return { width: innerWidth, height: innerHeight, theme: getComputedStyle(document.documentElement).colorScheme,
        label: el.textContent.replace(/\\s+/g, ' ').trim(), warning: Boolean(el.querySelector('.tone-warn')),
        fits: box.left >= toggle.left && box.right <= toggle.right && box.top >= toggle.top && box.bottom <= toggle.bottom &&
          toggle.height >= 44 && toggle.left >= 0 && toggle.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth,
        compact: !details.open && details.getBoundingClientRect().height === toggle.height &&
          !details.querySelector('[data-open-composition]').getClientRects().length,
        clipped: clipped.map(node => node.textContent),
        wrapped: el.firstElementChild.offsetTop !== el.lastElementChild.offsetTop };
    })()`);
    assert.deepEqual(layout, { width: view.width, height: view.height, theme, fits: true, compact: true, clipped: [], wrapped: view.mobile });
    assert.deepEqual(page.errors, []);
    return { label, warning };
  }
  assert.deepEqual(THEMES.toSorted(), ['dark', 'light']);
  for (const view of views) for (const theme of THEMES) {
    const { label, warning } = await checkLayout(view, theme);
    assert.equal(label, 'Gross value € 1.000,00 Concentrated Open result 2 up · 1 down · 1 flat');
    assert.ok(warning);
    if (process.env.JOED_QA_DIR) {
      await settle(page, `${strip}.scrollIntoView({ block: 'center', behavior: 'instant' })`);
      const { data } = await page.s('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
      writeFileSync(join(process.env.JOED_QA_DIR, `exposure-${view.width}-${theme}.png`), screenshotBytes(data));
    }
  }
  board.setNow(at(NOW, 75));
  await refresh();
  assert.equal(await text(), '', 'old rows no longer supply a current summary');
  assert.equal(await page.evaluate('document.querySelector("#positions .pstate").dataset.state'), 'stale');

  async function update(seconds, rows) {
    const when = at(NOW, seconds);
    const next = advance(snapshot, when, snapshot.seq + seconds);
    next.positions.rows = [...rows, ...kept];
    board.setNow(when);
    await board.push(next);
    await refresh();
  }
  const missing = { ...snapshot.positions.rows[0], mark: null, marketValue: null, openPnl: null,
    reasons: { mark: 'position_stale', marketValue: 'position_stale', openPnl: 'open_pnl_unavailable' } };
  await update(80, [missing, snapshot.positions.rows[1]]);
  const partial = await text();
  assert.match(partial, /Total unavailable · missing values.*1 down · 1 unknown/);
  assert.doesNotMatch(partial, /Largest|€|%|Concentrated/);
  assert.equal((await checkLayout(views[0], 'dark')).label, partial);

  await update(85, [{ ...snapshot.positions.rows[0], quantity: '0' }]);
  assert.equal(await text(), '');
  assert.match(await page.evaluate('document.querySelector("#positions").innerText'), /No open positions/);

  await update(90, [position('j', 'ABCDEFGHIJKLMNOP', '123456789.99', '0')]);
  const { label: last } = await checkLayout(views[0], 'light');
  assert.equal(last, 'Gross value € 123.456.789,99 Open result 1 flat');
  const composition = () => page.evaluate(`document.querySelector('[data-open-composition]').innerText.replace(/\\s+/g, ' ').trim()`);
  await settle(page, `document.querySelector('#positionBreakdown summary').focus(); document.querySelector('#positionBreakdown summary').click()`);
  assert.match(await composition(), /Largest ABCDEFGHIJKLMNOP € 123\.456\.789,99 \(100 %\)/);
  await update(91, [position('j', 'BAC', '100', '0')]);
  assert.equal(await page.evaluate(`document.querySelector('#positionBreakdown').open &&
    document.activeElement === document.querySelector('#positionBreakdown summary')`), true, 'feed refresh preserves the open breakdown and focus');
  assert.equal(await composition(), '1 open Largest BAC € 100,00 (100 %)');
  const updated = await text();
  await page.setHeaders({});
  await refresh();
  assert.ok(await page.evaluate(`${strip}.closest('#positions[data-frozen]') && document.querySelector('#app').inert`));
  assert.equal(await text(), updated, 'sign-out freezes the last known figures in place');
  assert.deepEqual(page.errors, []);
});
