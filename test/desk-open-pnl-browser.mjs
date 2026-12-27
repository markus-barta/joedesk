// Exercise the open positions disclosure with real loopback snapshots and Chrome.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, advance, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { configure, functionalWaits, load, screenshotBytes, settle, THEMES, VIEWPORTS } from '../scripts/browser/shots.mjs';

const eur = amount => ({ amount, currency: 'EUR' });
const position = (desk, symbol, value, pnl) => ({
  desk, symbol, quantity: '1', side: 'long', scope: 'stage0', updatedAt: NOW,
  mark: eur(value), marketValue: eur(value), openPnl: eur(pnl),
});

test('open results follow the paper feed and fit desktop and 390px phone in both themes', async t => {
  const browser = await launchDeskBrowser();
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  // Only live positions drive this panel. Seed one observation before the first push.
  const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -30), outage: [] });
  const kept = snapshot.positions.rows.filter(row => row.scope === 'keep');
  board = await startBoard({ history });
  board.setNow(NOW);
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  if (process.env.JOED_QA_DIR) mkdirSync(process.env.JOED_QA_DIR, { recursive: true });
  const refresh = () => page.evaluate('window.__joedesk.refresh("state")');
  const views = VIEWPORTS.filter(view => [390, 1440].includes(view.width)).sort((a, b) => b.width - a.width);
  assert.deepEqual(views.map(v => [v.width, v.mobile]), [[1440, false], [390, true]]);
  assert.deepEqual(THEMES.toSorted(), ['dark', 'light']);
  await configure(page, views[0], 'light');
  await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));

  async function update(seconds, rows) {
    const when = at(NOW, seconds);
    const next = advance(snapshot, when, snapshot.seq + seconds);
    next.positions.rows = [...rows, ...kept];
    board.setNow(when);
    await board.push(next);
    await refresh();
  }

  async function check(name, count, breadth, movers) {
    for (const view of views) for (const theme of THEMES) {
      await configure(page, view, theme);
      // A resize can move the scroll target. A theme-only change needs
      // just the paint wait below, after centering the same row.
      if (theme === THEMES[0]) await settle(page);
      const layout = await readAfterPaint(page, `document.querySelector('#positionBreakdown:not([open]) summary')?.click();
        document.querySelector('#positions .position-summary, #positions .empty-line')
        .scrollIntoView({ block: 'center', behavior: 'instant' })`, `(() => {
        const panel = document.querySelector('#positionsDetail #positions');
        const summary = panel.querySelector('.position-summary');
        const box = (summary ?? panel.querySelector('.empty-line')).getBoundingClientRect();
        const top = document.querySelector('header.top').getBoundingClientRect().bottom;
        const nav = document.querySelector('.bottom-nav').getBoundingClientRect();
        const text = selector => panel.querySelector(selector)?.textContent.replace(/\\s+/g, ' ').trim() ?? '';
        const clipped = [...panel.querySelectorAll('.position-summary, .position-summary *')].filter(el => {
          const r = el.getBoundingClientRect();
          return !r.height || r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom ||
            el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight || getComputedStyle(el).textOverflow === 'ellipsis';
        });
        const badges = [...panel.querySelectorAll('.prow .sym')];
        return { width: innerWidth, height: innerHeight, theme: getComputedStyle(document.documentElement).colorScheme,
          fits: box.height > 0 && box.top >= top && box.bottom <= (nav.height ? nav.top : innerHeight) &&
            box.left >= 0 && box.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth,
          overflowing: badges.filter(el => el.scrollWidth > el.clientWidth).map(el => el.textContent),
          holding: text('.prow .name b'), summary: Boolean(summary),
          clipped: clipped.map(el => el.outerHTML), exposure: text('[data-open-exposure]'),
          composition: text('[data-open-composition]'), movers: text('[data-open-pnl]'),
          empty: text('.empty-line'), rows: panel.querySelectorAll('.prow:not(.hd)').length };
      })()`);
      assert.equal(layout.width, view.width);
      assert.equal(layout.height, view.height);
      assert.equal(layout.theme, theme);
      assert.ok(layout.fits);
      assert.deepEqual(layout.clipped, []);
      assert.deepEqual(layout.overflowing, []);
      assert.equal(layout.summary, count > 0);
      assert.equal(layout.movers, movers);
      assert.equal(layout.rows, count);
      if (!count) {
        assert.equal(layout.exposure, '');
        assert.equal(layout.empty, 'No open positions.');
      } else {
        assert.ok(layout.exposure.endsWith(`Open result ${breadth}`));
        if (name === 'many') {
          assert.match(layout.exposure, /Concentrated/);
          assert.equal(layout.composition, '4 open across 3 symbols Largest BAC € 400,00 (40 %)');
        }
        if (name === 'partial') assert.equal(layout.composition, '2 open across 2 symbols Largest KO € 330,00 (62 %)');
        if (name === 'single') assert.equal(layout.holding, 'ABCDEFGHIJKLMNOP');
      }
      if (process.env.JOED_QA_DIR) {
        const { data } = await page.s('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
        writeFileSync(join(process.env.JOED_QA_DIR, `open-pnl-${name}-${view.width}-${theme}.png`), screenshotBytes(data));
      }
    }
  }

  const rows = [position('j', 'BAC', '200', '1'), position('joel', 'KO', '330', '-7.005'),
    position('joe', 'BAC', '200', '0'), position('joe', 'T', '270', '12.3')];
  await update(1, rows);
  await check('many', 4, '2 up · 1 down · 1 flat', 'Best T +€ 12,30 Worst KO −€ 7,01');
  const toggle = () => page.evaluate(`document.querySelector('[data-desk-disclosure="positions"]').click()`);
  await toggle();
  assert.ok(await page.evaluate('document.getElementById("positionsDetail").hidden'));
  await update(2, [{ ...rows[0], quantity: '0' }]);
  assert.ok(await page.evaluate('document.getElementById("positionsDetail").hidden'), 'refresh keeps the disclosure closed');
  await toggle();
  await check('empty', 0, '', '');
  await update(3, [{ ...rows[0], openPnl: null, reasons: { openPnl: 'open_pnl_unavailable' } }, rows[1]]);
  await check('partial', 2, '1 down · 1 unknown', '');
  await update(4, [position('joe', 'ABCDEFGHIJKLMNOP', '12345', '-1234.56')]);
  await check('single', 1, '1 down', 'ABCDEFGHIJKLMNOP −€ 1.234,56');
  board.setNow(at(NOW, 80));
  await refresh();
  assert.equal(await page.evaluate('document.querySelector("#positions .pstate").dataset.state'), 'stale');
  assert.equal(await page.evaluate('document.querySelector("#positions [data-open-pnl]")'), null);
  assert.deepEqual(page.errors, []);
});
