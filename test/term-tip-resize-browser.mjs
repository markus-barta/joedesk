// Exercise the shared explanation on the live DOM of a synthetic loopback Desk.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, accountScenario, advance, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { press } from '../scripts/browser/history-controls.mjs';
import { controlCentre } from '../scripts/browser/settings-run.mjs';
import { THEMES, configure, functionalWaits, load, setViewport, settle, waitFor } from '../scripts/browser/shots.mjs';
import { createBoardSettingsStore } from '../server/board-settings.mjs';

const phone = { width: 390, height: 844, mobile: true }, landscape = { width: 844, height: 390, mobile: true };
const desktop = { width: 1440, height: 900, mobile: false }, narrow = { ...phone, mobile: false };
const account = '#acctDetailsBtn', sentence = '#heroL .say[data-say="today"]', since = '#heroL [data-term="since"]';

async function activate(page, selector, touch = false) {
  const point = await controlCentre(page, selector);
  if (touch) {
    await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await page.s('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await page.s('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  }
}

// Serialized into Chrome. Measure all the text fragments, including wrapped
// lines and the link, since a fixed box can fit while its contents spill.
function inspect(selector) {
  const button = document.querySelector(selector), tip = document.querySelector('#tip');
  const root = document.documentElement, r = button.getBoundingClientRect(), box = tip.getBoundingClientRect();
  const header = document.querySelector('#hdrHealth').getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(tip);
  const text = range.getBoundingClientRect(), lines = [...range.getClientRects()];
  const bounds = rect => [rect.left, rect.top, rect.right, rect.bottom].map(Math.round);
  const words = el => el.innerText.replace(/\s+/g, ' ').trim();
  return {
    viewport: [innerWidth, innerHeight, getComputedStyle(root).colorScheme], scroll: [scrollX, scrollY],
    trigger: bounds(r), box: bounds(box), text: bounds(text),
    visible: tip.classList.contains('on') && getComputedStyle(tip).visibility === 'visible' &&
      getComputedStyle(tip).opacity === '1' && text.width > 0 && text.height > 0 && getComputedStyle(button).visibility === 'visible' &&
      r.width > 0 && r.height > 0 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight,
    pinned: tip.classList.contains('pinned'), role: tip.role, heading: tip.querySelector('b').textContent,
    focus: document.activeElement === button ? 'trigger' : tip.contains(document.activeElement) ? document.activeElement.getAttribute('href') : null,
    aria: [button.getAttribute('aria-expanded'), button.getAttribute('aria-describedby')],
    content: words(tip), sentence: button.dataset.say && words(button),
    fits: root.scrollWidth <= root.clientWidth && tip.scrollWidth <= tip.clientWidth && tip.scrollHeight <= tip.clientHeight &&
      box.left >= 9.5 && box.top >= 9.5 && box.right <= innerWidth - 9.5 && box.bottom <= innerHeight - 9.5 &&
      lines.length > 0 && lines.every(line => line.left >= box.left - 1 && line.right <= box.right + 1 &&
        line.top >= box.top - 1 && line.bottom <= box.bottom + 1),
    clear: box.right <= header.left || box.left >= header.right || box.top >= header.bottom,
    aligned: Math.abs(box.left - Math.max(10, Math.min(innerWidth - tip.offsetWidth - 10,
      button.dataset.learn ? r.right - tip.offsetWidth : r.left))) < 1 &&
      (Math.abs(box.top - r.bottom - 8) < 1 || Math.abs(box.bottom - r.top + 8) < 1 || Math.abs(box.top - header.bottom - 8) < 1),
  };
}

async function closed(page, selector, focus) {
  const state = await readAfterPaint(page, '', `(() => {
    const b = document.querySelector('${selector}');
    return [!!document.querySelector('#tip.on, #tip.pinned'), getComputedStyle(document.querySelector('#tip')).visibility, b.getAttribute('aria-expanded'),
      b.getAttribute('aria-describedby'), document.activeElement === b];
  })()`);
  assert.deepEqual(state, [false, 'hidden', 'false', null, focus]);
}

for (const theme of THEMES) test(`Desk explanations follow rotation, resizing and rebuilds in ${theme} Chrome`, async t => {
  const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -30), outage: [] });
  const board = await startBoard({ history, accountHistory: accountScenario(NOW) });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  await board.push(snapshot);
  browser = await launchDeskBrowser();
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await page.s('Emulation.setFocusEmulationEnabled', { enabled: true });

  async function open(view) {
    await configure(page, view, theme);
    await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));
    await settle(page, `document.querySelector('[data-desk-disclosure="whole"]').click()`);
    await waitFor(page, `document.querySelector('#acctHero').dataset.history === 'ok'`);
  }

  async function check(selector, view, heading, pinned, focus = 'trigger') {
    const state = await readAfterPaint(page, '', `(${inspect})(${JSON.stringify(selector)})`);
    assert.deepEqual(state.viewport, [view.width, view.height, theme]);
    assert.ok(state.visible && state.fits && state.clear && state.aligned, JSON.stringify(state));
    assert.deepEqual([state.heading, state.pinned, state.focus, ...state.aria], [heading, pinned, focus, 'true', 'tip']);
    if (selector === sentence) assert.equal(state.content, 'Today ' + state.sentence);
    return state;
  }
  async function resize(selector, before, view) {
    await setViewport(page, view);
    const after = await check(selector, view, before.heading, before.pinned, before.focus);
    assert.deepEqual(after.scroll, before.scroll);
    assert.equal(after.content, before.content);
    assert.equal(after.role, before.role);
    return after;
  }

  await open(phone);
  await activate(page, account, true);
  const portrait = await check(account, phone, 'Paper account', true);
  const turned = await resize(account, portrait, landscape);
  assert.ok(turned.box[3] < turned.trigger[1]);
  assert.deepEqual((await resize(account, turned, phone)).box, portrait.box);
  await activate(page, account, true);
  await closed(page, account, true);

  await open(desktop);
  await activate(page, account);
  const wide = await check(account, desktop, 'Paper account', true);
  const small = await resize(account, wide, narrow);
  assert.deepEqual((await resize(account, small, desktop)).box, wide.box);
  await press(page, 'Escape');
  await closed(page, account, true);
  await press(page, 'Tab');
  await press(page, 'Tab', 8);
  const keyboard = await check(account, desktop, 'Paper account', false);
  assert.deepEqual((await resize(account, keyboard, narrow)).box, small.box);
  await resize(account, keyboard, desktop);
  await press(page, 'Escape');
  await closed(page, account, true);

  // Shift+Tab reaches the term from its figure. In the short window the
  // flipped explanation would cover the sticky Details button.
  await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  await settle(page, `window.scrollTo(0, 0); document.querySelector('.since-primary .display a').focus()`);
  await press(page, 'Tab', 8);
  const focused = await check(since, desktop, 'Since start', false);
  await resize(since, focused, { ...landscape, mobile: false });
  await resize(since, focused, narrow);
  for (const width of [720, 480, 1024, 390]) await setViewport(page, { ...narrow, width });
  await resize(since, focused, { ...narrow, width: 360 });
  await resize(since, focused, desktop);
  await press(page, 'Tab');
  await closed(page, since, false);

  const broker = '#healthPop [data-term="broker"]';
  await activate(page, '#hdrHealth');
  await press(page, 'Tab');
  const details = await check(broker, desktop, 'Broker connection', false);
  await resize(broker, details, narrow);
  await press(page, 'Escape');
  await closed(page, broker, true);
  assert.equal(await page.evaluate(`document.querySelector('#healthPop').getAttribute('aria-modal')`), 'true');
  await press(page, 'Escape');
  await setViewport(page, desktop);
  await settle(page);

  const side = '#positions [data-term="side"]';
  await activate(page, side);
  await check(side, desktop, 'Side', true);
  await setViewport(page, narrow);
  await closed(page, side, false);
  assert.equal(await page.evaluate(`document.querySelector('${side}').getClientRects().length`), 0);

  await open(phone);
  await activate(page, sentence, true);
  const said = await check(sentence, phone, 'Today', true);
  await resize(sentence, said, landscape);
  await resize(sentence, said, phone);
  await page.evaluate(`window.oldSentence = document.querySelector('${sentence}'); true`);
  board.setNow(at(NOW, 10));
  await board.push(advance(snapshot, board.clock(), snapshot.seq + 1));
  await page.evaluate(`window.__joedesk.refresh('state')`);
  const rebuilt = await check(sentence, phone, 'Today', true);
  assert.notEqual(rebuilt.content, said.content);
  assert.deepEqual(await page.evaluate(`[oldSentence.isConnected, oldSentence.getAttribute('aria-expanded'),
    oldSentence.getAttribute('aria-describedby')]`), [false, 'false', null]);
  await resize(sentence, rebuilt, { ...phone, width: 360 });
  await resize(sentence, rebuilt, landscape);
  await page.evaluate('window.scrollBy(0, 40)');
  await closed(page, sentence, true);

  // Seed the disposable board with an account start so its normal tip
  // includes the Settings link. Keep keyboard focus on that same link.
  createBoardSettingsStore({ dataDir: board.dataDir }).save({ accountStart: { amountEur: 100000, date: '2026-01-01' } });
  await open(desktop);
  await waitFor(page, `document.querySelector('#acctSub').textContent.includes('Since start')`);
  await activate(page, account);
  await press(page, 'Tab');
  const link = await check(account, desktop, 'Paper account', true, '#settings/set-account');
  assert.equal(link.role, 'group');
  await resize(account, link, narrow);
  await press(page, 'Tab', 8);
  await check(account, narrow, 'Paper account', true);
  await press(page, 'Tab');
  await press(page, 'Escape');
  await closed(page, account, true);

  await activate(page, account);
  await check(account, narrow, 'Paper account', true);
  await page.setHeaders({});
  await page.evaluate(`window.__joedesk.refresh('state')`);
  await waitFor(page, `document.querySelector('#app[data-last-known][inert]')`);
  await closed(page, account, false);
  await page.evaluate(`window.mutations = 0;
    const observer = new MutationObserver(list => mutations += list.length);
    for (const el of document.querySelectorAll('#tip, #app'))
      observer.observe(el, { attributes: true, childList: true, characterData: true, subtree: true });
    true`);
  await setViewport(page, desktop);
  await settle(page);
  await setViewport(page, narrow);
  await closed(page, account, false);
  assert.equal(await page.evaluate('mutations'), 0, 'resizing must leave the frozen board and tip untouched');
  assert.deepEqual(page.errors, []);
});
