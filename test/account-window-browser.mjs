// Run separately with node --test against the loopback paper board in Chrome.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, advance, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { configure, load, screenshot, settle, waitFor } from '../scripts/browser/shots.mjs';
import { emptyAccountCloses, emptyAccountHistory } from '../server/account-history.mjs';
import { HOUR, close, point } from './fixtures/account-fixtures.mjs';

function recorded() {
  const short = emptyAccountHistory(), daily = emptyAccountCloses();
  short.generatedAt = short.receivedAt = NOW;
  // The value exactly 24h ago falls just outside the chart, which ends at
  // the end of the current minute. There is also a gap before the trough.
  short.points = [[72, '37000'], [71, '29600'], [24, '36000'], [23, '30000'], [21, '32000'],
    [20, null], [19, '30400'], [15, '30500'], [10, '30700'], [6, '30900'], [3, '31000']]
    .map(([hours, amount]) => point(Date.parse(NOW) - hours * HOUR, amount));
  daily.days = [['2024-12-20', '45000'], ['2025-11-18', '41500'], ['2026-02-01', '40200'],
    ['2026-06-01', '35600'], ['2026-09-24', '28500'], ['2026-10-01', '30000'],
    ['2026-10-07', '28800'], ['2026-10-09', '30500']].map(([day, amount]) => close(day, day + 'T20:00:00.000Z', amount));
  return { short, daily };
}

const phone = { width: 360, height: 844, mobile: true }, desktop = { width: 1440, height: 1000, mobile: false };
async function openAccount(t, board) {
  const browser = await launch();
  t.after(() => browser.close());
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  const show = async (view, theme) => {
    await configure(page, view, theme);
    await load(page, board.url);
    await page.evaluate(`document.querySelector('[data-desk-disclosure="whole"]').click()`);
  };
  return { page, show };
}

const figures = page => page.evaluate(`[...document.querySelectorAll('#acctWindow .acct-item')].map(e => e.innerText.replace(/\\s+/g, ' ').trim())`);
async function layout(page) {
  const problems = await page.evaluate(`[...document.querySelectorAll('#acctWindow, #acctWindow *')].filter(el => {
    const box = el.getBoundingClientRect();
    if (el.tagName === 'BR') return false;
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = [...range.getClientRects()];
    return !box.height || box.left < 0 || box.right > innerWidth || el.scrollWidth > el.clientWidth ||
      el.scrollHeight > el.clientHeight || getComputedStyle(el).textOverflow === 'ellipsis' ||
      (el.matches('.acct-fig') && rects.some(r => r.top !== rects[0].top)) ||
      (el.matches('.acct-item') && rects.some(r => r.left < box.left - 1 || r.right > box.right + 1));
  }).map(e => e.outerHTML)`);
  assert.deepEqual(problems, []);
  assert.ok(await page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'));
}

test('Account window follows all ranges, zoom, pan and live equity in both themes at 360 and 1440 px', async t => {
  const { snapshot, history } = scenario();
  snapshot.brokerAccount.equity.amount = '31500';
  const board = await startBoard({ history, accountHistory: recorded() });
  t.after(() => board.close());
  board.setNow(NOW);
  await board.push(snapshot);
  const { page, show } = await openAccount(t, board);
  const click = async range => {
    await page.evaluate(`document.querySelector('[data-acct-range="${range}"]').click()`);
    await settle(page);
    return figures(page);
  };
  const key = async (name, shift = false) => {
    await page.evaluate(`document.getElementById('acctChart').dispatchEvent(new KeyboardEvent('keydown', {key:"${name}", shiftKey:${shift}, bubbles:true}))`);
    await settle(page);
    return figures(page);
  };
  for (const view of [desktop, phone]) for (const theme of ['light', 'dark']) {
    await show(view, theme);
    await waitFor(page, `document.querySelector('#acctWindowTitle')?.innerText === 'Visible window'`);
    assert.equal(await page.evaluate('getComputedStyle(document.documentElement).colorScheme'), theme);
    assert.deepEqual(await figures(page), ['High € 31.500,00 14 Oct 2026', 'Low € 28.500,00 24 Sep 2026', 'Biggest drop −€ 1.200,00 −4,00 %']);
    await layout(page);
    const height = await page.evaluate('document.querySelector("#acctHero").offsetHeight');
    if (view.mobile) assert.ok(height <= 440);
    for (const [range, high] of [['6M', '35.600,00 1 Jun 2026'], ['YTD', '40.200,00 1 Feb 2026'],
      ['1Y', '41.500,00 18 Nov 2025'], ['All', '45.000,00 20 Dec 2024']]) {
      assert.equal((await click(range))[0], 'High € ' + high, range);
    }
    const older = ['High € 37.000,00 11 Oct, 19:42', 'Low € 29.600,00 11 Oct, 20:42', 'Biggest drop −€ 7.400,00 −20,00 %'];
    assert.deepEqual(await click('5D'), older);
    assert.deepEqual(await click('1D'), ['High € 32.000,00 13 Oct, 22:42', 'Low € 30.000,00 13 Oct, 20:42', 'Biggest drop −€ 1.600,00 −5,00 %']);
    assert.equal(await page.evaluate('document.querySelector("#acctHero").offsetHeight'), height);
    await layout(page);
    if (process.env.JOED_QA_DIR) await screenshot(page, view, join(process.env.JOED_QA_DIR, `window-${view.width}-${theme}.png`), { selector: '#acctHero' });
    assert.deepEqual(await key('+'), ['High € 31.500,00 14 Oct, 19:42', 'Low € 30.500,00 14 Oct, 04:42', 'Biggest drop None 0 %']);
    assert.deepEqual(await key('Home', true), older);
    assert.deepEqual(await key('ArrowRight', true), ['High —', 'Low —', 'Biggest drop — Need 2 points']);
    await key('End', true);
    for (let i = 0; i < 5; i++) await key('+');
    assert.deepEqual(await figures(page), ['High € 31.500,00 14 Oct, 19:42', 'Low € 31.500,00 14 Oct, 19:42', 'Biggest drop — Need 2 points']);
  }

  // Refresh only the headline. Today's previous daily value must disappear.
  await click('1M');
  board.setNow(at(NOW, 10));
  const next = advance(snapshot, board.clock(), snapshot.seq + 1);
  next.brokerAccount.equity.amount = '27499.99999999';
  await board.push(next);
  await page.evaluate(`window.__joedesk.refresh('state')`);
  assert.deepEqual(await figures(page), ['High € 30.500,00 9 Oct 2026', 'Low € 27.499,99999999 14 Oct 2026', 'Biggest drop −€ 3.000,00000001 −9,84 %']);
  await layout(page);
  const retained = await figures(page);
  await page.setHeaders({});
  await page.evaluate(`window.__joedesk.refresh('state')`);
  await waitFor(page, 'document.getElementById("app").inert');
  await click('1D');
  assert.deepEqual(await figures(page), retained);
  assert.deepEqual(page.errors, []);
});

test('Account waits for recorded history and distinguishes a tiny live fall from a single point', async t => {
  const { snapshot, history } = scenario();
  const board = await startBoard({ history });
  t.after(() => board.close());
  board.setNow(NOW);
  const { page, show } = await openAccount(t, board);
  // Pause only the account read so the loading state is deterministic.
  await page.setFetch([{ urlPattern: '*/joe/account-history.json' }]);
  await show(phone, 'light');
  await waitFor(page, `document.querySelector('#acctChart svg')?.textContent.includes('Loading the account history')`);
  assert.deepEqual(await figures(page), []);
  await page.setFetch(null);
  await waitFor(page, `document.querySelector('#acctChart svg')?.textContent.includes('Nothing recorded yet')`);
  assert.deepEqual(await figures(page), []);

  await board.push(snapshot);
  await page.evaluate(`window.__joedesk.refresh('state')`);
  assert.deepEqual(await figures(page), [], 'a live headline alone does not populate the chart');
  await page.evaluate('window.__joedesk.refreshAccount()');
  await page.evaluate(`document.querySelector('[data-acct-range="1D"]').click()`);
  await settle(page);
  assert.equal((await figures(page))[2], 'Biggest drop — Need 2 points');
  board.setNow(at(NOW, 5));
  const next = advance(snapshot, board.clock(), snapshot.seq + 1);
  next.brokerAccount.equity.amount = '31482.74999999';
  await board.push(next);
  await page.evaluate(`window.__joedesk.refresh('state')`);
  assert.equal((await figures(page))[2], 'Biggest drop −€ 0,00000001 <0,01 %');
  await layout(page);
  assert.deepEqual(page.errors, []);
});
