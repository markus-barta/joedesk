// Real loopback feed and Chrome. Run with node --test alongside desk-open-exposure.mjs.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, advance, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { configure, load, settle, THEMES } from '../scripts/browser/shots.mjs';

const eur = amount => ({ amount, currency: 'EUR' });
const position = (desk, symbol, value, result) => ({
  scope: 'stage0', desk, symbol, quantity: '1', side: 'long', updatedAt: NOW,
  mark: eur(value), marketValue: eur(value), openPnl: eur(result),
});
const views = [{ width: 360, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }];
const strip = 'document.querySelector("#positions [data-open-exposure]")';

test('Open exposure fits both themes on phone and desktop and follows the paper feed', async t => {
  const { snapshot, history } = scenario();
  const kept = snapshot.positions.rows.filter(row => row.scope === 'keep');
  snapshot.positions.rows = [position('j', 'BAC', '200', '1'), position('joel', 'KO', '330', '-1'),
    position('joe', 'BAC', '200', '0'), position('joe', 'T', '270', '2'), ...kept];
  const board = await startBoard({ history });
  t.after(() => board.close());
  board.setNow(NOW);
  const browser = await launch();
  t.after(() => browser.close());
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  const refresh = () => page.evaluate('window.__joedesk.refresh("state")');
  const text = async () => (await page.evaluate(`${strip}?.textContent ?? ''`)).replace(/\s+/g, ' ').trim();
  await configure(page, views[0], 'light');
  await load(page, board.url);
  assert.equal(await text(), '', 'no snapshot');
  await board.push(snapshot);
  await refresh();

  async function checkLayout(view, theme) {
    await configure(page, view, theme);
    await settle(page);
    const layout = await page.evaluate(`(() => {
      const el = ${strip}, box = el.getBoundingClientRect();
      const clipped = [el, ...el.children].filter(node => {
        const r = node.getBoundingClientRect(), style = getComputedStyle(node);
        return !r.height || r.left < box.left || r.right > box.right || r.bottom > box.bottom ||
          node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth ||
          style.textOverflow === 'ellipsis' || style.whiteSpace === 'nowrap';
      });
      return { width: innerWidth, theme: getComputedStyle(document.documentElement).colorScheme,
        fits: box.left >= 0 && box.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth,
        clipped: clipped.map(node => node.textContent),
        wrapped: el.firstElementChild.offsetTop !== el.lastElementChild.offsetTop };
    })()`);
    assert.deepEqual(layout, { width: view.width, theme, fits: true, clipped: [], wrapped: view.mobile });
    assert.deepEqual(page.errors, []);
  }
  for (const view of views) for (const theme of THEMES) {
    await checkLayout(view, theme);
    assert.equal(await text(), 'Open exposure 4 open across 3 symbols Gross value € 1.000,00 Largest BAC € 400,00 (40 %) Concentrated Open result 2 up · 1 down · 1 flat');
    assert.ok(await page.evaluate(`Boolean(${strip}.querySelector('.tone-warn'))`));
    if (process.env.JOED_QA_DIR) {
      await page.evaluate(`${strip}.scrollIntoView({ block: 'center', behavior: 'instant' })`);
      await settle(page);
      const { data } = await page.s('Page.captureScreenshot', { format: 'png' });
      mkdirSync(process.env.JOED_QA_DIR, { recursive: true });
      writeFileSync(join(process.env.JOED_QA_DIR, `exposure-${view.width}-${theme}.png`), Buffer.from(data, 'base64'));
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
  assert.match(await text(), /2 open across 2 symbols.*Total unavailable.*1 down · 1 unknown/);
  assert.doesNotMatch(await text(), /Largest|€|%|Concentrated/);
  await checkLayout(views[0], 'dark');

  await update(85, [{ ...snapshot.positions.rows[0], quantity: '0' }]);
  assert.equal(await text(), '');
  assert.match(await page.evaluate('document.querySelector("#positions").innerText'), /No open positions/);

  await update(90, [position('j', 'ABCDEFGHIJKLMNOP', '123456789.99', '0')]);
  await checkLayout(views[0], 'light');
  assert.match(await text(), /Largest ABCDEFGHIJKLMNOP € 123\.456\.789,99 \(100 %\).*1 flat/);
  const last = await text();
  await page.setHeaders({});
  await refresh();
  assert.ok(await page.evaluate(`${strip}.closest('#positions[data-frozen]') && document.querySelector('#app').inert`));
  assert.equal(await text(), last, 'sign-out freezes the last known figures in place');
  assert.deepEqual(page.errors, []);
});
