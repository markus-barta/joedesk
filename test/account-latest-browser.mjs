// One loopback Desk, one tab, real keyboard, mouse and touch input.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, accountScenario, advance, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { press } from '../scripts/browser/history-controls.mjs';
import { configure, functionalWaits, load, screenshot, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const MIN = 60000, SHIFT = 8;
const centre = "document.getElementById('acctHero').scrollIntoView({block:'center', behavior:'instant'})";

// Serialized into Chrome. Measure the drawing and its neighbours together.
function inspect() {
  const $ = id => document.getElementById(id);
  const latest = $('acctLatest'), chart = $('acctChart'), svg = chart.querySelector(':scope > svg');
  const { x0, x1, source, range, axis, ylo, yhi } = svg.dataset;
  const text = el => el.innerText.replace(/\s+/g, ' ').trim();
  const box = el => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return height ? [left, top + scrollY, width, height] : null;
  };
  const button = latest.getBoundingClientRect(), note = $('acctNote'), room = note.getBoundingClientRect();
  const plot = chart.getBoundingClientRect(), factsEnd = $('acctWindow').getBoundingClientRect().bottom;
  const notice = document.createRange();
  notice.selectNodeContents(note);
  const visible = latest.checkVisibility(), focus = document.activeElement;
  const strip = $('acctStrip').checkVisibility(), ctl = $('acctCtl');
  const hit = (x, y) => latest.contains(document.elementFromPoint(x, y));
  return {
    drawn: {
      x0: +x0, x1: +x1, span: +x1 - x0, source, range, axis, ylo, yhi,
      pressed: [...document.querySelectorAll('#acctRanges [aria-pressed=true]')].map(b => b.dataset.acctRange),
      change: text($('acctChange')), figures: text($('acctWindow')), now: !!svg.querySelector('[data-now]'),
      strip: strip ? [+$('acctStrip').dataset.k1, $('acctWin').getAttribute('aria-valuetext'), box($('acctWin'))] : null,
    },
    geometry: [...document.querySelectorAll('#acctHero, #acctTitle, #acctChange, #acctMaxDrawdown, #acctRanges, #acctRanges button, #acctChart, #acctStrip, #acctWindow, .acct-foot, #acctCtl, footer.foot'),
      $('acctHero').nextElementSibling].map(box),
    visible, focus: focus.id, ring: focus.matches(':focus-visible') && parseFloat(getComputedStyle(focus).outlineWidth) >= 2,
    name: latest.getAttribute('aria-label'), live: $('acctLive').textContent, tip: $('acctTip').classList.contains('on'),
    target: { x: button.left + button.width / 2, y: button.top + button.height / 2 },
    plot: { x: plot.left + plot.width / 2, y: plot.top + plot.height / 2 },
    touchable: button.width >= 44 && button.height >= 44 && [-21.5, 0, 21.5].every(dx =>
      [-21.5, 0, 21.5].every(dy => hit(button.left + button.width / 2 + dx, button.top + button.height / 2 + dy))),
    separate: !visible || (button.left >= room.right && button.right <= ctl.getBoundingClientRect().left && button.top >= factsEnd),
    note: text(note), fits: room.top >= factsEnd && room.bottom <= $('acctHero').getBoundingClientRect().bottom &&
      [...notice.getClientRects()].every(r => r.left >= room.left - 1 && r.right <= room.right + 1 &&
        r.top >= room.top - 1 && r.bottom <= room.bottom + 1),
    overflow: document.documentElement.scrollWidth > innerWidth, scrollY,
    theme: getComputedStyle(document.documentElement).colorScheme, saved: localStorage.getItem('joe-board-chart-axes-v1'),
  };
}

async function touch(page, point, swipe = false) {
  const send = (type, touchPoints) => page.s('Input.dispatchTouchEvent', { type, touchPoints });
  await withCleanup(async () => {
    await send('touchStart', [point]);
    if (swipe) await send('touchMove', [{ ...point, x: point.x + 64 }]);
  }, () => send('touchEnd', []), 'Account touch and release failed');
}

async function activate(page, method, point) {
  if (method === 'tap') return touch(page, point);
  if (method === 'click') {
    const mouse = type => page.s('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    return withCleanup(() => mouse('mousePressed'), () => mouse('mouseReleased'), 'Account click and release failed');
  }
  const key = method === 'Enter' ? { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }
    : { key: ' ', code: 'Space', windowsVirtualKeyCode: 32 };
  const send = type => page.s('Input.dispatchKeyEvent', { type, ...key, text: type === 'keyUp' ? '' : method === 'Enter' ? '\r' : ' ' });
  await withCleanup(() => send('keyDown'), () => send('keyUp'), 'Account key and release failed');
}

// Exercise the longest store notice on the compact phone, through the
// normal account worker. Keep the same recorded points and daily closes.
async function warnOfRestart(browser, page, url, { short, daily }) {
  const body = { ...short, schema: 'inspr.joe.account-history.v1', dailyCloses: daily,
    discontinuity: { at: short.points[0].t, reason: 'contract_invalid' } };
  const reply = ({ method, sessionId, params }) => {
    if (method !== 'Fetch.requestPaused' || !page.owns(sessionId)) return;
    browser.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(JSON.stringify(body)).toString('base64') }, sessionId).catch(error => page.errors.push(error.message));
  };
  browser.on(reply);
  await withCleanup(async () => {
    await page.setFetch([{ urlPattern: url + 'account-history.json' }], { strict: true });
    await page.evaluate('window.__joedesk.refreshAccount()');
  }, async () => {
    try { await page.setFetch(null, { strict: true }); }
    finally { browser.off(reply); }
  }, 'Account warning and route cleanup failed');
}

test('Latest returns the same window as Shift+End on touch and desktop, follows updates and releases on pan', async t => {
  const fixture = scenario(NOW, { historyFrom: at(NOW, -30), outage: [] });
  const accountHistory = accountScenario(NOW);
  const board = await startBoard({ history: fixture.history, accountHistory });
  let browser, snapshot = fixture.snapshot;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  await board.push(snapshot);
  browser = await launch({ commandTimeout: 30000 });
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  functionalWaits(page);
  await page.s('Emulation.setFocusEmulationEnabled', { enabled: true });
  const read = (action = '') => readAfterPaint(page, action, `(${inspect})()`);
  const key = async (k, modifiers = SHIFT) => { await press(page, k, modifiers); return read(); };
  const refresh = async () => {
    board.setNow(at(board.clock(), 120));
    snapshot = advance(snapshot, board.clock(), snapshot.seq + 1);
    snapshot.brokerAccount.equity.amount = String(Number(snapshot.brokerAccount.equity.amount) + 10);
    await board.push(snapshot);
    await page.evaluate("window.__joedesk.refresh('state')");
    return read();
  };
  let first = true;
  for (const theme of ['light', 'dark']) for (const [width, range] of [[1440, '1D'], [390, '1D'], [1024, '1M'], [430, '1M'], [360, '5D']]) {
    const mobile = width <= 480, view = { width, height: mobile ? 844 : 900, mobile };
    const method = mobile ? 'tap' : width === 1024 ? 'Space' : theme === 'light' ? 'Enter' : 'click';
    const keyboard = method === 'Enter' || method === 'Space';
    const tag = `${width}-${theme}-${range}-${method}`;
    await configure(page, view, theme);
    if (first) {
      first = false;
      await load(page, board.url, 'desk', { direct: true });
      assert.ok(await page.evaluate("document.getElementById('wholeDetail').hidden && document.getElementById('acctLatest').hidden"));
      await page.evaluate(`document.querySelector('[data-desk-disclosure="whole"]').click()`);
      await waitFor(page, `document.querySelector('#acctChart > svg')?.dataset.range === '1M'`);
      await page.evaluate(`document.getElementById('acctCtl').click();
        document.querySelector('#acctAxis [data-axis="max"]').click(); document.getElementById('acctCtl').click()`);
    }
    if (width === 360 && theme === 'dark') await warnOfRestart(browser, page, board.url, accountHistory);
    const before = await read(`document.querySelector('[data-acct-range="${range}"]').click(); ${centre};
      document.getElementById('acctChart').focus({preventScroll:true})`);
    assert.equal(before.theme, theme);
    assert.deepEqual(before.drawn.pressed, [range]);
    assert.equal(before.visible, false);
    assert.equal(before.drawn.source, range === '1M' ? 'daily' : 'short');
    assert.equal(before.drawn.axis, 'max');
    assert.equal(JSON.parse(before.saved).account.mode, 'max');
    const zoom = await key('+', 0);
    assert.equal(zoom.visible, false);
    const past = await key('Home');
    assert.ok(past.visible && past.drawn.x1 < zoom.drawn.x1, tag);
    assert.deepEqual(past.drawn.pressed, []);
    if (range === '1D') {
      assert.equal(before.drawn.span, 1440 * MIN);
      assert.equal(past.drawn.span, 960 * MIN);
      assert.equal(past.drawn.x0, Date.parse(accountHistory.short.points[0].t));
      assert.equal(past.drawn.x1, Date.parse('2026-10-12T09:41:22Z'));
      const now = Date.parse(board.clock());
      assert.equal(zoom.drawn.x1, mobile ? Math.ceil(now / MIN) * MIN : now);
    }
    const keyed = await key('End');
    assert.deepEqual(keyed.drawn, zoom.drawn);
    assert.equal(keyed.visible, false);
    await key('Home');
    if (keyboard) {
      await page.evaluate("document.getElementById('acctCtl').focus({preventScroll:true})");
      await press(page, 'Tab', SHIFT);
    } else await page.evaluate('document.activeElement.blur()');
    const ready = await read(centre);
    assert.deepEqual(ready.drawn, past.drawn);
    if (keyboard) assert.ok(ready.focus === 'acctLatest' && ready.ring, tag);
    assert.match(ready.name, /Latest.*account chart.*window.*zoom/);
    assert.deepEqual(ready.geometry, before.geometry, tag);
    assert.ok(ready.touchable && ready.separate && ready.fits && !ready.overflow, JSON.stringify(ready));
    if (range === '5D') assert.match(ready.note, theme === 'dark' ? /^Recording restarted .* after history was damaged$/ : /^History starts/);
    const capture = async state => {
      if (!process.env.JOED_QA_DIR) return;
      await screenshot(page, view, join(process.env.JOED_QA_DIR, `${tag}-${state}.png`), { selector: '#acctHero' });
      await read(centre);
    };
    await capture('past');
    if (mobile && range === '1D') {
      await touch(page, ready.plot);
      assert.ok((await read()).tip, 'tap pins an inspection before returning');
    }
    await activate(page, method, ready.target);
    const returned = await read();
    assert.deepEqual(returned.drawn, keyed.drawn, tag);
    assert.ok(Math.abs(returned.drawn.span - past.drawn.span) <= 1);
    assert.ok(returned.drawn.now && !returned.visible && !returned.tip && returned.fits && !returned.overflow);
    assert.equal(returned.saved, before.saved);
    assert.equal(returned.note, ready.note);
    assert.equal(returned.scrollY, ready.scrollY);
    assert.deepEqual(returned.geometry, ready.geometry, tag);
    assert.match(returned.live, /latest chart window, .* Vienna time/);
    if (keyboard) assert.ok(returned.focus === 'acctCtl' && returned.ring);
    if (mobile) assert.equal(returned.drawn.strip, null);
    else assert.equal(returned.drawn.strip[0], returned.drawn.x1);
    await capture('returned');
    if (range === '1D' && theme === 'dark') {
      const updated = await refresh();
      assert.equal(updated.drawn.x1, returned.drawn.x1 + 2 * MIN);
      assert.equal(updated.drawn.span, returned.drawn.span);
      assert.equal(updated.visible, false);
      assert.equal(updated.focus, returned.focus);
      if (mobile) await touch(page, updated.plot, true);
      else {
        await page.evaluate("document.getElementById('acctChart').focus({preventScroll:true})");
        await press(page, 'ArrowLeft', SHIFT);
      }
      const parked = await read();
      assert.ok(parked.visible && parked.drawn.x1 < updated.drawn.x1);
      const again = await refresh();
      assert.deepEqual([again.drawn.x0, again.drawn.x1], [parked.drawn.x0, parked.drawn.x1]);
    }
  }
  await page.evaluate("document.getElementById('acctChart').focus()");
  const frozen = await key('Home');
  assert.ok(frozen.visible);
  await page.setHeaders({});
  await page.evaluate("window.__joedesk.refresh('state')");
  await waitFor(page, 'document.getElementById("app").inert');
  const signedOut = await read("document.getElementById('acctLatest').click()");
  assert.equal(signedOut.visible, false);
  assert.equal(signedOut.drawn.x1, frozen.drawn.x1);
  assert.equal(page.routing.errors, 0);
  assert.deepEqual(page.errors, []);
  assert.ok(page.requests.some(r => r.url === board.url + 'account-history.json'));
  const favicon = new URL('/favicon.ico', board.url).href;
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || !(r.url.startsWith(board.url) || r.url === favicon)), []);
});
