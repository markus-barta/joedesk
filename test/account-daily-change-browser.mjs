// Run separately with node --test against the loopback paper board in Chrome.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ACTOR, NOW, advance, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { THEMES, VIEWPORTS, configure, functionalWaits, load, screenshot, settle, waitFor } from '../scripts/browser/shots.mjs';
import { emptyAccountCloses, emptyAccountHistory } from '../server/account-history.mjs';
import { HOUR, close, point } from './fixtures/account-fixtures.mjs';

function recorded() {
  const short = emptyAccountHistory(), daily = emptyAccountCloses();
  short.generatedAt = short.receivedAt = NOW;
  // The biggest moves are outside 1M. The September to October gap is
  // inside it but the €6,000 drop across it is not a one-day loss.
  daily.days = [['2026-09-12', '10000'], ['2026-09-13', '50000'], ['2026-09-14', '35000'], ['2026-09-15', '36000'],
    ['2026-10-08', '30000'], ['2026-10-09', '31500'], ['2026-10-10', '31500'], ['2026-10-11', '30240'],
    ['2026-10-12', '30240'], ['2026-10-13', '30000']].map(([day, amount]) => close(day, day + 'T20:00:00.000Z', amount));
  short.points = daily.days.slice(4).map(d => point(Date.parse(d.t), d.equity.amount));
  for (const [hours, amount] of [[15, '27000'], [12, null], [8, '33000'], [2, '31000']])
    short.points.push(point(Date.parse(NOW) - hours * HOUR, amount));
  return { short, daily };
}

// Share only Chrome and the input history. Keep each store, origin and tab
// separate, and drain both boards after Chrome has stopped polling.
const boards = [];
let browser, fixture;
after(() => closeBoardRun(browser, boards));
async function openAccount(t, accountHistory, amount, timeZone) {
  // Only the account series drives these checks. A single household point
  // supplies the real inbox snapshot without seeding a second week of data.
  fixture ??= scenario(NOW, { historyFrom: at(NOW, -30), outage: [] });
  const snapshot = structuredClone(fixture.snapshot);
  snapshot.brokerAccount.equity.amount = amount;
  const board = await startBoard({ history: fixture.history, accountHistory });
  boards.push(board);
  board.setNow(NOW);
  await board.push(snapshot);
  browser ??= await launch({ commandTimeout: 30000 });
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone });
  t.after(() => browser.send('Target.closeTarget', { targetId: page.targetId }));
  functionalWaits(page);
  return { page, board, snapshot };
}

const text = selector => `[...document.querySelectorAll('${selector}')].map(e => e.innerText.replace(/\\s+/g, ' ').trim())`;
const read = (page, selector) => page.evaluate(text(selector));
const dailyText = text('#acctDaily > .account-line:first-child, #acctDaily p');
const changes = page => page.evaluate(dailyText);
async function layout(page, view) {
  const problems = await page.evaluate(`[...document.querySelectorAll('#acctWindow, #acctWindow *')].filter(el => {
    if (el.tagName === 'BR') return false;
    const box = el.getBoundingClientRect(), range = document.createRange();
    range.selectNodeContents(el);
    const rects = [...range.getClientRects()];
    return !box.height || box.left < 0 || box.right > innerWidth || el.scrollWidth > el.clientWidth ||
      el.scrollHeight > el.clientHeight || getComputedStyle(el).textOverflow === 'ellipsis' ||
      (el.matches('.acct-fig') && rects.some(r => r.top !== rects[0].top)) ||
      (el.matches('p, .acct-item') && rects.some(r => r.left < box.left - 1 || r.right > box.right + 1));
  }).map(e => e.outerHTML)`);
  assert.deepEqual(problems, []);
  assert.ok(await page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'));
  const [facts, daily] = await page.evaluate(`['#acctWindowTitle', '#acctDailyTitle'].map(s => document.querySelector(s).getBoundingClientRect().top)`);
  assert.ok(view.mobile ? daily > facts : daily === facts, 'side by side on desktop, stacked on a phone');
}

test('Account daily changes follow the visible window and keep the hero height stable in both themes', async t => {
  const { page, board, snapshot } = await openAccount(t, recorded(), '30900', 'America/New_York');
  const click = range => readAfterPaint(page, `document.querySelector('[data-acct-range="${range}"]').click()`, dailyText);
  const key = (name, shift = false) => readAfterPaint(page,
    `document.getElementById('acctChart').dispatchEvent(new KeyboardEvent('keydown', {key:"${name}", shiftKey:${shift}, bubbles:true}))`, dailyText);
  const best = 'Best day · 9 Oct 2026 +€ 1.500,00 +5,00 %', worst = 'Worst day · 11 Oct 2026 −€ 1.260,00 −4,00 %';
  const counts = 'Daily changes · 3 up · 2 down · 2 flat';
  const reveal = async () => {
    assert.ok(await readAfterPaint(page, `document.getElementById('acctDaysToggle').click()`, 'document.getElementById("acctDays").open'));
  };
  const checkHeight = async (view, theme) => {
    // Each reduced-motion click queues one draw. Read layout in that frame
    // after the draw, before sending the next click.
    const [initial, heights] = await page.evaluate(`(async () => {
      const height = () => document.getElementById('acctHero').getBoundingClientRect().height;
      const initial = height(), heights = [];
      for (const range of ['1D', '5D', '6M', 'YTD', '1Y', 'All', '1M']) {
        const button = document.querySelector('[data-acct-range="' + range + '"]');
        button.click();
        await new Promise(requestAnimationFrame);
        if (button.getAttribute('aria-pressed') !== 'true') throw new Error('Account range did not render: ' + range);
        heights.push([range, height()]);
      }
      return [initial, heights];
    })()`);
    for (const [range, height] of heights) assert.equal(height, initial, `${view.width} ${theme} ${range}`);
  };
  for (const view of [...VIEWPORTS, { ...VIEWPORTS[2], name: '430', width: 430 }, { ...VIEWPORTS[2], name: '360', width: 360 }]) for (const theme of THEMES) {
    await configure(page, view, theme);
    if (theme === THEMES[0]) {
      await load(page, board.url, 'desk', { direct: true });
      await page.evaluate(`document.querySelector('[data-desk-disclosure="whole"]').click()`);
    } else {
      // The preceding walk ended on 1M with details open. Exercise a live
      // theme change from the same compact starting state on the phone.
      await settle(page, view.mobile ? "document.getElementById('acctDaysToggle').click()" : '');
    }
    await waitFor(page, `document.querySelector('#acctDailyTitle')?.textContent === 'Daily changes'`);
    assert.equal(await page.evaluate('getComputedStyle(document.documentElement).colorScheme'), theme);
    if (view.mobile) {
      assert.ok(await page.evaluate('document.getElementById("acctHero").offsetHeight <= 440'));
      assert.ok(await page.evaluate('document.getElementById("acctDaysToggle").offsetHeight >= 44 && !document.getElementById("acctDays").open'));
      if (process.env.JOED_QA_DIR) await screenshot(page, view, join(process.env.JOED_QA_DIR, `compact-${view.width}-${theme}.png`), { selector: '#acctHero' });
      await checkHeight(view, theme);
      await reveal();
    }
    assert.deepEqual(await changes(page), [counts, best, worst]);
    // Keep details open on phones too. The averages and streak can each
    // disappear as the window shrinks, without moving the controls below.
    await checkHeight(view, theme);
    assert.deepEqual(await read(page, '#acctAverages'), ['Average up day +€ 1.133,33 · Average down day −€ 750,00']);
    assert.deepEqual(await read(page, '#acctWindow .acct-item'),
      ['High € 36.000,00 15 Sep 2026', 'Low € 30.000,00 8 Oct 2026', 'Biggest drop −€ 6.000,00 −16,67 %']);
    await layout(page, view);
    if (process.env.JOED_QA_DIR) await screenshot(page, view, join(process.env.JOED_QA_DIR, `daily-${view.width}-${theme}.png`), { selector: '#acctHero' });
    assert.deepEqual(await key('+'), ['Daily changes · 2 up · 2 down · 2 flat', best, worst]);
    assert.deepEqual(await key('Home', true), ['Daily changes · 2 up · 1 down',
      'Best day · 13 Sep 2026 +€ 40.000,00 +400,00 %', 'Worst day · 14 Sep 2026 −€ 15.000,00 −30,00 %']);
    await layout(page, view);
    assert.deepEqual(await click('5D'), ['Daily changes · 1 up · 2 down · 2 flat', 'Best day · 14 Oct 2026 +€ 900,00 +3,00 %', worst]);
    assert.deepEqual(await click('1D'), ['Daily changes · 1 up · 0 down', 'Best and worst day · 14 Oct 2026 +€ 900,00 +3,00 %']);
    assert.deepEqual(await key('+'), [], 'several intraday snapshots still give just one day');
    assert.equal((await read(page, '#acctWindow .acct-item'))[2], 'Biggest drop −€ 2.100,00 −6,36 %');
    await click('1M');
    if (view.mobile) await reveal();
    assert.deepEqual(await changes(page), [counts, best, worst]);
  }

  // A new headline within the minute updates today's close without another
  // history read or counting today's previous value as a separate day.
  board.setNow(at(NOW, 10));
  const next = advance(snapshot, board.clock(), snapshot.seq + 1);
  next.brokerAccount.equity.amount = '32100';
  await board.push(next);
  await page.evaluate(`window.__joedesk.refresh('state')`);
  assert.deepEqual(await changes(page), [counts, 'Best day · 14 Oct 2026 +€ 2.100,00 +7,00 %', worst]);
  assert.deepEqual(page.errors, []);
});

test('a missing Vienna day keeps the observed drop but gives no daily result or empty disclosure', async t => {
  const short = emptyAccountHistory(), daily = emptyAccountCloses();
  short.generatedAt = short.receivedAt = '2026-10-12T20:00:00.000Z';
  short.points = [point(Date.parse(short.generatedAt), '32000')];
  daily.days = [close('2026-10-12', short.generatedAt, '32000')];
  const { page, board } = await openAccount(t, { short, daily }, '31000');
  await configure(page, VIEWPORTS.find(v => v.width === 390), 'light');
  await load(page, board.url, 'desk', { direct: true });
  await page.evaluate(`document.querySelector('[data-desk-disclosure="whole"]').click()`);
  await waitFor(page, `document.querySelector('#acctWindow')?.innerText.includes('2 daily values')`);
  assert.equal((await read(page, '#acctWindow .acct-item'))[2], 'Biggest drop −€ 1.000,00 −3,13 %');
  assert.deepEqual(await read(page, '#acctDaily, #acctDaysToggle'), []);
  await page.evaluate(`document.querySelector('[data-acct-range="1D"]').click()`);
  await waitFor(page, `document.querySelector('#acctWindow')?.innerText.includes('1 snapshot')`);
  assert.equal((await read(page, '#acctWindow .acct-item'))[2], 'Biggest drop —');
  assert.equal((await read(page, '#acctWindow'))[0].match(/Drops need 2 values/g)?.length, 1);
  assert.deepEqual(await read(page, '#acctDaily, #acctDaysToggle'), []);
  assert.deepEqual(page.errors, []);
});
