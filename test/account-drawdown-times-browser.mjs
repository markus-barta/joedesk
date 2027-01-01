// Standalone loopback check. Keep one Account, tab and history read across both widths.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, advance, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { press } from '../scripts/browser/history-controls.mjs';
import { configure, functionalWaits, load, waitFor } from '../scripts/browser/shots.mjs';
import { emptyAccountCloses, emptyAccountHistory } from '../server/account-history.mjs';
import { MIN, close, point } from './fixtures/account-fixtures.mjs';

function recorded() {
  const short = emptyAccountHistory(), daily = emptyAccountCloses();
  short.generatedAt = short.receivedAt = NOW;
  short.points = ['100', '50', '300', '240', '400', '390'].map((amount, i) =>
    point(Date.parse('2026-10-14T08:00:00Z') + i * 10 * MIN, amount));
  daily.days = [close('2026-10-12', '2026-10-12T20:00:00.000Z', '600'),
    close('2026-10-13', '2026-10-13T20:00:00.000Z', '450')];
  return { short, daily };
}

const trigger = '#acctMaxDrawdown .term';
const centre = `document.getElementById('acctHero').scrollIntoView({ block: 'center', behavior: 'instant' })`;
const range = (page, name) => readAfterPaint(page, `document.querySelector('[data-acct-range="${name}"]').click()`, 'true');
async function tap(page) {
  const target = await page.evaluate(`(() => {
    const r = document.querySelector('${trigger}').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [target] });
  await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function enter(page) {
  const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  await page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...key, text: '\r' });
  await page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
}
async function checkReading(page, dates) {
  const { root } = await page.s('DOM.getDocument', { depth: 0 });
  const { nodeId } = await page.s('DOM.querySelector', { nodeId: root.nodeId, selector: trigger });
  const { nodes: [button] } = await page.s('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
  assert.equal(button.role.value, 'button');
  assert.equal(button.name.value, 'Max drawdown');
  assert.match(button.description.value.replace(/\s+/g, ' '), dates);
}

// Serialized into Chrome. Read the actual figure text and the visible tip, including wrapped lines.
function inspect() {
  const get = selector => document.querySelector(selector);
  const text = el => el.innerText.replace(/\s+/g, ' ').trim();
  const button = get('#acctMaxDrawdown .term'), tip = get('#tip');
  const box = tip.getBoundingClientRect(), contents = document.createRange();
  contents.selectNodeContents(tip);
  return {
    figures: [get('#acctDrawdownValue'), ...document.querySelectorAll('#acctWindow .acct-item, #acctFromHigh')].map(text),
    headline: [get('#acctValue'), get('#acctChange')].map(text),
    height: get('#acctHero').offsetHeight,
    overflow: document.documentElement.scrollWidth > innerWidth,
    focused: document.activeElement === button,
    expanded: button.getAttribute('aria-expanded'), described: button.getAttribute('aria-describedby'),
    open: tip.classList.contains('on'), pinned: tip.classList.contains('pinned'),
    role: tip.role, tip: text(tip),
    fits: tip.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && box.width > 0 && box.height > 0 &&
      box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
      tip.scrollWidth <= tip.clientWidth && tip.scrollHeight <= tip.clientHeight &&
      [...contents.getClientRects()].every(r => r.left >= box.left - 1 && r.right <= box.right + 1 &&
        r.top >= box.top - 1 && r.bottom <= box.bottom + 1),
  };
}

const example = ['−50,00 % · −€ 50,00', 'High € 400,00 14 Oct, 10:40', 'Low € 50,00 14 Oct, 10:10',
  'Biggest drop −€ 60,00 −20,00 %', 'From high −€ 10,00 −2,50 %'];
const intervals = /Vienna time\) Max drawdown 14 Oct 2026, 10:00 to 10:10 Biggest drop 14 Oct 2026, 10:20 to 10:30/;
function checkTip(state, figures, dates, pinned = true) {
  assert.deepEqual(state.figures, figures);
  assert.equal(state.open, true);
  assert.equal(state.pinned, pinned);
  assert.equal(state.role, 'tooltip');
  assert.equal(state.expanded, 'true');
  assert.equal(state.described, 'tip');
  assert.match(state.tip, dates);
  assert.equal(state.overflow, false);
  assert.equal(state.fits, true);
}
function checkClosed(state) {
  assert.equal(state.open, false);
  assert.equal(state.pinned, false);
  assert.equal(state.expanded, 'false');
  assert.equal(state.described, null);
}

test('Account drawdown times follow the visible window and live equity on touch and keyboard', async t => {
  const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -30), outage: [] });
  const board = await startBoard({ history, accountHistory: recorded() });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  snapshot.brokerAccount.equity.amount = '390';
  await board.push(snapshot);
  browser = await launch({ commandTimeout: 30000 });
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  functionalWaits(page);
  await page.s('Emulation.setFocusEmulationEnabled', { enabled: true });
  const read = (action = '') => readAfterPaint(page, action, `(${inspect})()`);
  await configure(page, { width: 360, height: 844, mobile: true }, 'light');
  await load(page, board.url, 'desk', { direct: true });
  await page.evaluate(`document.querySelector('[data-desk-disclosure="whole"]').click()`);
  await waitFor(page, `document.getElementById('acctWindowTitle')?.innerText === 'Visible window'`);
  await range(page, '1D');
  const before = await read(centre);
  assert.deepEqual(before.figures, example);
  assert.match(before.headline[0], /390,00/);
  assert.ok(before.height <= 440);
  assert.match(await page.evaluate(`document.getElementById('acctWindow').innerText`), /7 snapshots/);
  const requests = page.requests.length;
  await tap(page);
  const phone = await read();
  assert.deepEqual(page.errors, []);
  checkTip(phone, example, intervals);
  await checkReading(page, intervals);
  assert.deepEqual(phone.headline, before.headline);
  assert.equal(phone.height, before.height);
  await tap(page);
  checkClosed(await read());
  assert.equal(page.requests.length, requests);

  await range(page, '1M');
  await tap(page);
  const daily = await read();
  checkTip(daily, ['−35,00 % · −€ 210,00', 'High € 600,00 12 Oct 2026', 'Low € 390,00 14 Oct 2026',
    'Biggest drop −€ 210,00 −35,00 %', 'From high −€ 210,00 −35,00 %'],
    /Vienna dates\) Max drawdown 12 Oct 2026 to 14 Oct 2026 Biggest drop 12 Oct 2026 to 14 Oct 2026/);
  assert.doesNotMatch(daily.tip, /\d\d:\d\d/);
  await range(page, '1D');
  checkClosed(await read());

  await configure(page, { width: 1440, height: 1000, mobile: false }, 'light');
  const desktop = await read(centre);
  const reads = page.requests.length;
  await page.evaluate(`document.querySelector('[data-desk-disclosure="whole"]').focus({ preventScroll: true })`);
  await press(page, 'Tab');
  const focused = await read();
  assert.ok(focused.focused);
  checkTip(focused, example, intervals, false);
  await checkReading(page, intervals);
  await enter(page);
  const pinned = await read();
  checkTip(pinned, example, intervals);
  assert.deepEqual(pinned.headline, desktop.headline);
  assert.equal(pinned.height, desktop.height);
  assert.equal(page.requests.length, reads);

  board.setNow(at(NOW, 10));
  const next = advance(snapshot, board.clock(), snapshot.seq + 1);
  next.brokerAccount.equity.amount = '120';
  await board.push(next);
  await page.evaluate("window.__joedesk.refresh('state')");
  const updated = await read();
  const live = ['−70,00 % · −€ 280,00', example[1], example[2], 'Biggest drop −€ 280,00 −70,00 %', 'From high −€ 280,00 −70,00 %'];
  const shared = /Max drawdown 14 Oct 2026, 10:40 to 19:42 Biggest drop 14 Oct 2026, 10:40 to 19:42/;
  checkTip(updated, live, shared);
  assert.match(updated.headline[0], /120,00/);
  await checkReading(page, shared);
  assert.doesNotMatch(updated.tip, /10:00|10:10|10:20|10:30/);
  assert.equal(updated.height, desktop.height);

  // Keep the tip pinned while the keyboard moves the chart through the gap.
  await page.evaluate(`document.getElementById('acctChart').focus({ preventScroll: true })`);
  const move = async (key, modifiers) => { await press(page, key, modifiers); return read(); };
  const recent = await move('+');
  checkTip(recent, ['−69,23 % · −€ 270,00', 'High € 390,00 14 Oct, 19:42', 'Low € 120,00 14 Oct, 19:42',
    'Biggest drop −€ 270,00 −69,23 %', 'From high −€ 270,00 −69,23 %'],
    /Max drawdown 14 Oct 2026, 19:42:22 to 19:42:32 Biggest drop 14 Oct 2026, 19:42:22 to 19:42:32/);
  checkTip(await move('Home', 8), example, intervals);
  const clipped = await move('ArrowRight', 8);
  checkTip(clipped, ['−2,50 % · −€ 10,00', example[1], 'Low € 390,00 14 Oct, 10:50', 'Biggest drop −€ 10,00 −2,50 %', example[4]],
    /Max drawdown 14 Oct 2026, 10:40 to 10:50 Biggest drop 14 Oct 2026, 10:40 to 10:50/);
  const empty = await move('ArrowRight', 8);
  checkTip(empty, ['—', 'High —', 'Low —', 'Biggest drop —', 'From high —'], /Both drops need two exact values/);
  assert.doesNotMatch(empty.tip, /2026|\d\d:\d\d/);
  checkTip(await move('0'), live, shared);
  await press(page, 'Escape');
  const closed = await read();
  checkClosed(closed);
  assert.ok(closed.focused);
  await enter(page);
  checkTip(await read(), live, shared);
  await page.setHeaders({});
  await page.evaluate("window.__joedesk.refresh('state')");
  await waitFor(page, 'document.getElementById("app").inert');
  const signedOut = await read();
  checkClosed(signedOut);
  assert.deepEqual(signedOut.figures, live);
  assert.equal(page.requests.filter(r => r.url === board.url + 'account-history.json').length, 1);
  assert.deepEqual(page.errors, []);
});
