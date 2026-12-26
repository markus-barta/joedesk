// Run separately with node --test against the loopback paper board in Chrome.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ACTOR, NOW, advance, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { configure, functionalWaits, load, screenshot, waitFor } from '../scripts/browser/shots.mjs';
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
// A fresh tab and board isolate the signed-out and empty-history cases.
const boards = [];
let browser, fixture;
after(() => closeBoardRun(browser, boards));
async function openAccount(t, accountHistory) {
  // The window uses the account stores. One household point is enough
  // for the inbox snapshot, including the case with no account history.
  fixture ??= scenario(NOW, { historyFrom: at(NOW, -30), outage: [] });
  const snapshot = structuredClone(fixture.snapshot);
  const board = await startBoard({ history: fixture.history, accountHistory });
  boards.push(board);
  board.setNow(NOW);
  browser ??= await launch({ commandTimeout: 30000 });
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  t.after(() => browser.send('Target.closeTarget', { targetId: page.targetId }));
  functionalWaits(page);
  const show = async (view, theme) => {
    await configure(page, view, theme);
    await load(page, board.url, 'desk', { direct: true });
    await page.evaluate(`document.querySelector('[data-desk-disclosure="whole"]').click()`);
  };
  return { page, show, board, snapshot };
}

const figureText = `[...document.querySelectorAll('#acctWindow .acct-item')].map(e => e.innerText.replace(/\\s+/g, ' ').trim())`;
const figures = page => page.evaluate(figureText);
const clickRange = (page, range) => readAfterPaint(page, `document.querySelector('[data-acct-range="${range}"]').click()`, figureText);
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
  const { page, show, board, snapshot } = await openAccount(t, recorded());
  snapshot.brokerAccount.equity.amount = '31500';
  await board.push(snapshot);
  const click = range => clickRange(page, range);
  const key = (name, shift = false) => readAfterPaint(page,
    `document.getElementById('acctChart').dispatchEvent(new KeyboardEvent('keydown', {key:"${name}", shiftKey:${shift}, bubbles:true}))`, figureText);
  for (const view of [desktop, phone]) for (const theme of ['light', 'dark']) {
    if (theme === 'light') await show(view, theme);
    else {
      // Reuse the loaded account and reset the zoom through its own UI.
      await configure(page, view, theme);
      await click('1M');
    }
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
    assert.deepEqual(await key('ArrowRight', true), ['High —', 'Low —', 'Biggest drop —']);
    assert.match(await page.evaluate('document.getElementById("acctWindow").innerText'), /0 snapshots\s+· Vienna time\s· Drops need 2 values/);
    assert.equal(await page.evaluate('document.querySelector("#acctHero").offsetHeight'), height);
    await key('End', true);
    for (let i = 0; i < 5; i++) await key('+');
    assert.deepEqual(await figures(page), ['High € 31.500,00 14 Oct, 19:42', 'Low € 31.500,00 14 Oct, 19:42', 'Biggest drop —']);
    assert.match(await page.evaluate('document.getElementById("acctWindow").innerText'), /1 snapshot\s+· Vienna time\s· Drops need 2 values/);
    assert.equal(await page.evaluate('document.querySelector("#acctHero").offsetHeight'), height);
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
  await layout(page);
  const frozen = await page.evaluate(`(() => {
    const banner = document.getElementById('signedOutBanner'), reload = banner.querySelector('[data-sign-in-reload]');
    const box = reload.getBoundingClientRect(), hero = document.getElementById('acctHero');
    const label = getComputedStyle(hero, '::before');
    return {
      marked: hero.matches('#app[data-last-known][inert] [data-frozen]') && label.content.includes('Stale · not updating') && label.display !== 'none',
      reachable: !reload.closest('[inert]') && !reload.disabled && box.width > 0 && box.height > 0 &&
        box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
      described: document.getElementById('main').getAttribute('aria-describedby').split(/\\s+/).includes('lastKnownLabel'),
    };
  })()`);
  assert.deepEqual(frozen, { marked: true, reachable: true, described: true });
  assert.deepEqual(page.errors, []);
});

test('Account waits for recorded history and distinguishes a tiny live fall from a single point', async t => {
  const { page, show, board, snapshot } = await openAccount(t);
  // Pause only the account read so the loading state is deterministic.
  try {
    await page.setFetch([{ urlPattern: '*/joe/account-history.json' }], { strict: true });
    await show(phone, 'light');
    await waitFor(page, `document.querySelector('#acctChart svg')?.textContent.includes('Loading the account history')`);
    assert.deepEqual(await figures(page), []);
  } finally { await page.setFetch(null, { strict: true }); }
  assert.equal(page.routing.errors, 0);
  await waitFor(page, `document.querySelector('#acctChart svg')?.textContent.includes('Nothing recorded yet')`);
  assert.deepEqual(await figures(page), []);
  assert.equal(await page.evaluate('document.getElementById("acctNote").innerText'), 'This range uses the last value of each Vienna day.');

  await board.push(snapshot);
  await page.evaluate(`window.__joedesk.refresh('state')`);
  assert.deepEqual(await figures(page), [], 'a live headline alone does not populate the chart');
  await page.evaluate('window.__joedesk.refreshAccount()');
  assert.equal((await clickRange(page, '1D'))[2], 'Biggest drop —');
  assert.match(await page.evaluate('document.getElementById("acctWindow").innerText'), /Drops need 2 values/);
  board.setNow(at(NOW, 5));
  const next = advance(snapshot, board.clock(), snapshot.seq + 1);
  next.brokerAccount.equity.amount = '31482.74999999';
  await board.push(next);
  await page.evaluate(`window.__joedesk.refresh('state')`);
  assert.equal((await figures(page))[2], 'Biggest drop −€ 0,00000001 <0,01 %');
  await layout(page);
  assert.deepEqual(page.errors, []);
});
