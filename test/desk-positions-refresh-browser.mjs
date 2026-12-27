import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, advance, at, scenario, startBoard, wideSnapshot } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { configure, functionalWaits, load, VIEWPORTS } from '../scripts/browser/shots.mjs';
import './fixtures/preview-dom.mjs';

const { positionsHtml } = await import('../public/joe/desk.js');
const { boardStates } = await import('../public/joe/board-state.js');

test('paper pushes match a fresh Positions render without replacing stable wide rows', async t => {
  const browser = await launchDeskBrowser();
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -30), outage: [] });
  board = await startBoard({ history });
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await configure(page, VIEWPORTS[0], 'light');

  // Compare the entire parsed tree, including hidden phone copies, SVG arrows,
  // bar data and styles, time titles, accessible names and the whole summary.
  let feeds, pinned = false;
  async function check(now, expanded = false) {
    const { html, sub } = positionsHtml({ feeds, states: boardStates(feeds, now), now });
    const diff = await page.evaluate(`(() => {
      const actual = document.getElementById('positions'), fresh = document.createElement('div');
      fresh.innerHTML = ${JSON.stringify(html)};
      if (${expanded}) fresh.querySelector('details').open = true;
      if (${pinned}) {
        const term = fresh.querySelector('[data-term="lastprice"]');
        term.setAttribute('aria-expanded', 'true');
        term.setAttribute('aria-describedby', 'tip');
        if (document.activeElement !== actual.querySelector('[data-term="lastprice"]') ||
            !document.querySelector('#tip.on.pinned')) return 'lost the focused price tip';
      }
      if (document.getElementById('posSub').textContent !== ${JSON.stringify(sub)}) return 'count';
      if (actual.innerHTML === fresh.innerHTML) return null;
      const i = [...fresh.children].findIndex((child, i) => !child.isEqualNode(actual.children[i]));
      return { i, expected: fresh.children[i]?.outerHTML, actual: actual.children[i]?.outerHTML };
    })()`);
    assert.equal(diff, null, `fresh render at ${now}`);
    assert.deepEqual(page.errors, []);
  }
  async function push(next, expanded = false) {
    const now = next.generatedAt;
    board.setNow(now);
    await board.push(next);
    if (!feeds) await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));
    else await page.evaluate('window.__joedesk.refresh("state")');
    feeds = { data: { value: { ...next, receivedAt: now } } };
    await check(now, expanded);
  }

  const wide = shift => wideSnapshot(snapshot, at(NOW, shift), snapshot.seq + shift, shift);
  await push(wide(30));
  const saved = await page.evaluate(`(() => {
    const toggle = document.querySelector('#positionBreakdown summary');
    toggle.focus();
    toggle.click();
    window.stable = [...document.querySelectorAll('#positions .prow[data-desk]')].map(row =>
      [row, ...row.querySelectorAll('.sym, .name, .position-mobile, .c-px, .c-worth .num, .vbar i, .c-open, .c-opened time')]);
    return stable.length;
  })()`);
  assert.equal(saved, 254);
  for (const shift of [60, 90, 120]) {
    await push(wide(shift), true);
    assert.ok(await page.evaluate('document.activeElement === document.querySelector("#positionBreakdown summary")'));
    assert.equal(await page.evaluate('stable.filter(nodes => nodes.every(node => node.isConnected)).length'), 254);
  }

  const [a, b, c] = wide(120).positions.rows;
  const repeated = { ...b, symbol: a.symbol, company: 'A & B "<em>holdings</em>"' };
  const next = (seconds, rows) => {
    const data = advance(snapshot, at(NOW, seconds), snapshot.seq + seconds);
    data.positions.rows = rows;
    return data;
  };
  await push(next(130, [repeated, c, a]), true);
  assert.ok(await page.evaluate('document.activeElement === document.querySelector("#positionBreakdown summary")'));
  await push(next(140, [c, a, { ...repeated, mark: c.mark, marketValue: c.marketValue, openPnl: c.openPnl }]), true);
  assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('#positions .prow[data-desk]')].map(row =>
    [row.dataset.desk, row.querySelector('b').textContent])`), [['j', 'P000'], ['joe', 'P000'], ['joel', 'P002']]);
  assert.equal(await page.evaluate("document.querySelector('#positions em')"), null);
  // Return to the first full render's values, even its observation time.
  const back = next(141, [a, repeated, c]);
  back.positions.observedAt = at(NOW, 127);
  await push(back, true);
  const eur = amount => ({ currency: 'EUR', amount });
  const converted = { ...a, mark: eur('25'), marketValue: eur('25'), dayPnl: eur('1'), openPnl: eur('1') };
  await push(next(142, [converted, c, repeated]), true);
  await push(next(143, [{ ...converted, marketValue: eur('25.00000001') }, c, repeated]), true);
  await push(next(150, [c, a]), true);
  await push(next(160, [c, repeated]), true);
  const old = { ...repeated, openedAt: at(NOW, -172800), updatedAt: at(NOW, -86400) };
  await push(next(170, [c, old, a]), true);
  await push(next(180, [a, { ...old, updatedAt: NOW }, c]), true);

  const missing = { ...a, mark: null, marketValue: null, openPnl: null,
    reasons: { mark: 'position_stale', marketValue: 'position_stale', openPnl: 'open_pnl_unavailable' } };
  await push(next(190, [c, missing]), true);
  const unknownSize = { ...a, quantity: null, reasons: { quantity: 'position_stale' } };
  await push(next(191, [unknownSize, c]), true);
  await push(next(192, [{ ...unknownSize, mark: b.mark }, c]), true);
  await push(next(200, [c, a]), true);
  const stale = at(NOW, 280);
  board.setNow(stale);
  await page.evaluate('window.__joedesk.refresh("state")');
  await check(stale);
  assert.equal(await page.evaluate("document.querySelector('#positions .pstate').dataset.state"), 'stale');
  await push(next(290, [a, c]));
  await push(next(300, [{ ...a, quantity: '0' }]));
  await push(next(310, [a, c]));

  // Keep the same header tip through both a price-only update and a rebuild.
  await page.evaluate(`(() => {
    const term = document.querySelector('#positions [data-term="lastprice"]');
    term.focus({ preventScroll: true });
    term.click();
  })()`);
  pinned = true;
  const usd = amount => ({ currency: 'USD', amount });
  const changed = { ...a, mark: usd('990.234'), marketValue: usd('990.234'), openPnl: usd('-0.004') };
  await push(next(320, [changed, c]));
  await push(next(330, [{ ...changed, side: 'short', quantity: '-3' }, c]));
});
