// Paper Results, a loopback board and the real History worker in Chrome.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { CONTRACTS, validateContract } from '../contracts/index.mjs';
import { ACTOR, NOW, at, measureHistory, scenario } from '../scripts/browser/board.mjs';
import { withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { clickAndPaint } from '../scripts/browser/gate.mjs';
import { press, startHistoryRun } from '../scripts/browser/history-controls.mjs';
import { configure, functionalWaits, load, screenshotBytes, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const zone = 'America/New_York';
const absent = 'estimated (assumed start, no readings)';
const carried = 'estimated (last reading carried forward)';
const initial = 'estimated (assumed start to first reading)';
const warning = 'Thinned or not reported: coverage unknown';
const phone = { width: 360, height: 844, mobile: true };

function record(rows, compactedThrough) {
  const points = rows.map(([minutes, values]) => ({
    t: at(NOW, minutes * 60), totals: {},
    desks: Object.fromEntries(Object.entries(values).map(([id, amount]) =>
      [id, { money: { equity: { amount: String(amount), currency: 'EUR' } } }])),
  }));
  const history = { schema: CONTRACTS.contracts.history, generatedAt: NOW, receivedAt: NOW, seq: points.length, points };
  if (compactedThrough) history.compactedThrough = compactedThrough;
  measureHistory(history);
  assert.equal(validateContract('history', history).ok, true);
  return history;
}

async function curve(t, history) {
  const { board, browser } = await startHistoryRun(t, { history });
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: zone });
  functionalWaits(page);
  async function show(view, theme) {
    await configure(page, view, theme);
    await withFixtureClock(page, () => load(page, board.url, 'results?view=curve&range=fit&desk=all&mode=money', { direct: true }));
    await settle(page, "document.getElementById('histChart').scrollIntoView({ block: 'center' })");
    assert.deepEqual(await page.evaluate(`[innerWidth, getComputedStyle(document.documentElement).colorScheme,
      Intl.DateTimeFormat().resolvedOptions().timeZone, window.__joedesk.worker(),
      document.getElementById('histLive').getAttribute('aria-live')]`), [view.width, theme, zone, true, 'polite']);
  }
  return { page, board, show };
}

// Inspect the rendered text rectangles as well as the tooltip box. Soft
// wrapping may change the height but must preserve every announced word.
async function reading(page, { pointer = false } = {}) {
  const r = await page.evaluate(`(() => {
    const chart = document.getElementById('histChart'), tip = document.getElementById('histTip');
    const box = tip.getBoundingClientRect(), plot = chart.getBoundingClientRect(), style = getComputedStyle(tip);
    const range = document.createRange();
    range.selectNodeContents(tip);
    const hair = chart.querySelector('.xh'), status = document.getElementById('histStatus').getBoundingClientRect();
    return { text: tip.innerText, live: document.getElementById('histLive').textContent,
      x: Number(hair.getAttribute('x1')), dots: chart.querySelectorAll('.xd[visibility=visible]').length,
      visible: style.visibility === 'visible' && style.opacity === '1' && hair.getAttribute('visibility') === 'visible',
      fits: box.width > 0 && box.height > 0 && box.left >= plot.left && box.right <= plot.right + 1 &&
        box.top >= status.bottom && box.bottom <= plot.bottom + 1 && box.left >= 0 && box.right <= innerWidth &&
        box.top >= 0 && box.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth &&
        tip.scrollWidth <= tip.clientWidth && tip.scrollHeight <= tip.clientHeight &&
        [...range.getClientRects()].every(r => r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom) };
  })()`);
  assert.ok(r.visible && r.fits, JSON.stringify(r));
  assert.equal(r.live, pointer ? '' : r.text);
  return { lines: r.text.replaceAll('\u00a0', ' ').split('\n'), x: Math.round(r.x), dots: r.dots };
}

async function key(page, command) {
  await page.evaluate("document.getElementById('histChart').focus()");
  await press(page, command);
  return reading(page);
}

async function pointAt(page, x, touch) {
  await press(page, 'Escape');
  const box = await page.evaluate("document.getElementById('histChart').getBoundingClientRect().toJSON()");
  const point = { x: box.left + x, y: box.top + box.height / 2 };
  if (touch) {
    await withCleanup(() => page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] }),
      () => page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }), 'Curve tap and release failed');
  } else await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await settle(page);
  return reading(page, { pointer: true });
}

async function capture(page, name) {
  if (!process.env.JOED_QA_DIR) return;
  await mkdir(process.env.JOED_QA_DIR, { recursive: true });
  const { data } = await page.s('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
  await writeFile(join(process.env.JOED_QA_DIR, `curve-${name}.png`), screenshotBytes(data));
}

test('Curve separates three equal estimates at 19:22 for the keyboard, mouse and touch in both themes', async t => {
  const { page, show } = await curve(t, record([[-40, { j: 5000, joe: 5000 }], [0, { j: 5000 }]]));
  const joel = 'Joel € 5.000,00 ' + absent, joe = 'Joe € 5.000,00 ' + carried;
  for (const [view, middle] of [[phone, 179], [{ ...phone, width: 390 }, 194], [{ width: 1440, height: 900, mobile: false }, 597]]) {
    for (const theme of ['light', 'dark']) {
      await show(view, theme);
      assert.deepEqual(await key(page, 'Home'), { x: 64, dots: 2, lines: [
        'Wed 14 Oct, 19:02 Vienna time', 'J € 5.000,00 observed', 'Joe € 5.000,00 observed', joel] });
      const midpoint = await key(page, 'ArrowRight');
      assert.deepEqual(midpoint, { x: middle, dots: 0, lines: [
        'Wed 14 Oct, 19:22 Vienna time', 'J € 5.000,00 estimated between readings', joe, joel] });
      await capture(page, `${view.width}-${theme}`);
      assert.deepEqual(await key(page, 'ArrowRight'), { x: 2 * middle - 64, dots: 1, lines: [
        'Wed 14 Oct, 19:42 Vienna time', 'J € 5.000,00 observed', joe, joel] });
      assert.deepEqual(await pointAt(page, middle, view.mobile), midpoint);
    }
  }
  assert.deepEqual(page.errors, []);
});

test('Curve keeps thinned coverage, first readings and signed Change distinct across desk switches and zoom', async t => {
  const { page, show } = await curve(t, record([
    [-52, { j: 5000, joe: 5000 }], [-12, { j: 4980, joel: 5050 }], [0, { j: 4981.2, joel: 5050 }],
  ], at(NOW, -720)));
  await show(phone, 'dark');
  await key(page, 'Home');
  const money = await key(page, 'ArrowRight');
  assert.deepEqual(money.lines, ['Wed 14 Oct, 19:10 Vienna time', 'J € 4.990,00 estimated between readings',
    'Joe € 5.000,00 ' + carried, 'Joel € 5.025,00 ' + initial, warning]);
  await clickAndPaint(page, '[data-measure=change]');
  await key(page, 'Home');
  const change = await key(page, 'ArrowRight');
  assert.equal(change.x, money.x);
  assert.deepEqual(change.lines, [money.lines[0], 'Change since Wed 14 Oct, 18:50',
    'J −€ 10,00 estimated between readings', 'Joe € 0,00 ' + carried,
    'Joel +€ 25,00 ' + initial + ', from an estimated start', warning]);
  await capture(page, 'change-thinned');
  assert.deepEqual((await key(page, 'ArrowRight')).lines, ['Wed 14 Oct, 19:30 Vienna time', change.lines[1],
    'J −€ 20,00 observed', 'Joe € 0,00 ' + carried, 'Joel +€ 50,00 observed, from an estimated start']);
  await clickAndPaint(page, '[data-hdesk=j]');
  await clickAndPaint(page, '[data-measure=money]');
  await key(page, 'Home');
  assert.deepEqual((await key(page, 'ArrowRight')).lines, [money.lines[0], money.lines[1], warning]);

  // A five-minute window entirely inside the final continuous twelve minutes.
  for (let i = 0; i < 6; i++) await press(page, '+');
  await press(page, 'ArrowLeft', 8);
  await settle(page);
  assert.deepEqual(await key(page, 'Home'), { x: 64, dots: 0, lines: [
    'Wed 14 Oct, 19:36 Vienna time', 'J € 4.980,65 estimated between readings'] });
  assert.deepEqual(await key(page, 'End'), { x: 294, dots: 0, lines: [
    'Wed 14 Oct, 19:41 Vienna time', 'J € 4.981,15 estimated between readings'] });
  assert.deepEqual((await pointAt(page, 179, true)).lines, [
    'Wed 14 Oct, 19:39 Vienna time', 'J € 4.980,90 estimated between readings']);
  assert.deepEqual(page.errors, []);
});

test('Curve refresh replaces an assumed amount with a real reading and sign-out freezes inspection', async t => {
  const { board, page, show } = await curve(t, null);
  await show(phone, 'light');
  assert.match(await page.evaluate("document.getElementById('histStatus').innerText"), /History has not arrived/);
  await clickAndPaint(page, '[data-measure=change]');
  const emptyChange = await key(page, 'End');
  assert.deepEqual(emptyChange.lines.slice(2), ['J', 'Joe', 'Joel'].map(d => d + ' € 0,00 ' + absent + ', from an estimated start'));
  await clickAndPaint(page, '[data-measure=money]');
  const missing = await key(page, 'End');
  assert.deepEqual(missing.lines, ['Wed 14 Oct, 19:42 Vienna time', ...['J', 'Joe', 'Joel'].map(d => d + ' € 5.000,00 ' + absent)]);
  await capture(page, 'missing');
  await page.evaluate("window.__joedesk.refresh('history')");
  assert.deepEqual(await reading(page), missing);
  const { snapshot } = scenario(NOW, { historyFrom: at(NOW, -30), outage: [] });
  assert.ok(!(await board.push(snapshot)).body.historyReason);
  await page.evaluate('window.__joedesk.refresh()');
  const fresh = await reading(page);
  assert.deepEqual(fresh.lines, [missing.lines[0], 'J € 4.987,42 observed', 'Joe € 4.983,46 observed', 'Joel € 5.026,30 observed']);
  assert.equal(fresh.dots, 3);

  board.setNow(at(NOW, 60));
  await page.evaluate("window.__joedesk.refresh('state')");
  const last = await key(page, 'End');
  assert.deepEqual(last.lines, ['Wed 14 Oct, 19:43 Vienna time', 'J € 4.987,42 ' + carried,
    'Joe € 4.983,46 ' + carried, 'Joel € 5.026,30 ' + carried]);
  await page.setHeaders({});
  await page.evaluate("window.__joedesk.refresh('state')");
  await waitFor(page, "document.querySelector('#app[inert] #histChart[data-frozen]') && !document.getElementById('signedOutBanner').hidden");
  await press(page, 'Home');
  await page.evaluate("window.__joedesk.refresh('history')");
  const frozen = await page.evaluate(`[document.getElementById('histTip').classList.contains('on'),
    document.querySelector('#histChart .xh').getAttribute('visibility'), document.getElementById('histLive').textContent]`);
  assert.deepEqual(frozen.slice(0, 2), [false, 'hidden']);
  assert.deepEqual(frozen[2].replaceAll('\u00a0', ' ').split('\n'), last.lines);
  assert.deepEqual(page.errors, []);
});
