import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ACTOR, NOW, advance, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { designResults, withTradeSummaries } from '../scripts/browser/results.mjs';
import { THEMES, configure, copyText, functionalWaits, load, screenshotBytes, settle, waitFor } from '../scripts/browser/shots.mjs';

const phone = { width: 390, height: 844, mobile: true };
const desktop = { width: 1440, height: 900, mobile: false };

async function capture(page, name) {
  if (!process.env.JOED_QA_DIR) return;
  await mkdir(process.env.JOED_QA_DIR, { recursive: true });
  const { data } = await page.s('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
  await writeFile(join(process.env.JOED_QA_DIR, name + '.png'), screenshotBytes(data));
}

async function press(page, code) {
  const key = code === 'Space' ? ' ' : code;
  const event = { key, code, windowsVirtualKeyCode: { Tab: 9, Enter: 13, Space: 32 }[code] };
  await page.s('Input.dispatchKeyEvent', { ...event, type: 'keyDown', text: { Enter: '\r', Space: ' ' }[code] });
  await page.s('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
}

// Run in the real document. The original summary stays one selectable text
// node, including both phrases checked by the existing phone wrapping test.
function layout() {
  const lines = [...document.querySelectorAll('#desks .desk-summary')].map(el => {
    const box = el.getBoundingClientRect(), css = getComputedStyle(el), range = document.createRange();
    range.selectNodeContents(el);
    const wrapped = range.getBoundingClientRect().height > parseFloat(css.lineHeight);
    const phrases = ['(+€ 0,11)', 'BAC position.'].map(phrase => {
      const start = el.firstChild.data.indexOf(phrase);
      if (start < 0) return 0;
      range.setStart(el.firstChild, start);
      range.setEnd(el.firstChild, start + phrase.length);
      return range.getClientRects().length;
    });
    return { desk: el.closest('.dcard').id, text: el.firstChild.data, wrapped, phrases,
      jump: el.matches('button[data-position-jump]'), width: box.width, height: box.height,
      fits: box.height > 0 && box.left >= 0 && box.right <= innerWidth && css.whiteSpace === 'normal' &&
        el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight };
  });
  return { lines, fits: document.documentElement.scrollWidth <= innerWidth,
    viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme] };
}

function boardState() {
  const list = selector => [...document.querySelectorAll(selector)];
  return {
    address: [location.href, history.length],
    disclosures: list('[data-desk-disclosure]:not([data-desk-disclosure="positions"])')
      .map(el => [el.dataset.deskDisclosure, el.getAttribute('aria-expanded')]),
    results: list('#desks .card-go').map(el => el.href),
    rows: list('#positions .prow[data-desk]').map(row => [row.dataset.desk, row.textContent]),
    breakdown: document.querySelector('#positionBreakdown')?.open,
  };
}

async function jump(page, desk, symbol, input, picture) {
  const control = `document.querySelector('#desk-${desk} [data-position-jump]')`;
  const before = await readAfterPaint(page, `${control}.scrollIntoView({ block: 'center' })`, `(${boardState})()`);
  if (input === 'Enter' || input === 'Space') {
    await page.evaluate(`document.querySelector('#desk-${desk} .card-go').focus({ preventScroll: true })`);
    await press(page, 'Tab');
    assert.ok(await page.evaluate(`document.activeElement === ${control} && ${control}.matches(':focus-visible') && getComputedStyle(${control}).outlineStyle === 'solid'`));
    if (picture) await capture(page, picture + '-summary');
    await press(page, input);
  } else {
    if (picture) await capture(page, picture + '-summary');
    const point = await page.evaluate(`(() => {
      const r = ${control}.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (input === 'tap') {
      await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      for (const type of ['mousePressed', 'mouseReleased'])
        await page.s('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
  }
  const result = await readAfterPaint(page, '', `(() => {
    const row = document.activeElement, box = row.getBoundingClientRect(), css = getComputedStyle(row);
    const bottom = document.querySelector('.bottom-nav').getBoundingClientRect().top || innerHeight;
    return { state: (${boardState})(), desk: row.dataset.desk, symbol: row.querySelector('.name b')?.textContent,
      open: !document.querySelector('#positionsDetail').hidden && document.querySelector('[data-desk-disclosure="positions"]').getAttribute('aria-expanded') === 'true',
      visible: box.height > 0 && box.top > document.querySelector('.top').getBoundingClientRect().bottom + 2 && box.bottom < bottom - 2,
      outline: css.outlineStyle, width: parseFloat(css.outlineWidth), tabIndex: row.tabIndex,
      fits: document.documentElement.scrollWidth <= innerWidth };
  })()`);
  if (picture) await capture(page, picture + '-row');
  assert.deepEqual(result.state, before, 'preserve other disclosures, rows, links and history');
  assert.deepEqual([result.desk, result.symbol, result.tabIndex], [desk, symbol, -1], input);
  assert.ok(result.open && result.visible && result.fits, JSON.stringify(result));
  assert.ok(result.outline === 'solid' && result.width >= 2, `${input} row focus: ${result.outline} ${result.width}`);
}

test('expanded Desk guidance opens and focuses the current matching paper row once', async t => {
  const browser = await launchDeskBrowser();
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  const { snapshot, history } = scenario();
  board = await startBoard({ history });
  board.setNow(NOW);
  await board.push(snapshot);
  const record = designResults(NOW, { history });
  delete record.receivedAt;
  await board.pushResults(record);
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await configure(page, phone, 'light');
  await load(page, board.url, 'desk', { direct: true });
  await waitFor(page, `document.querySelector('#desk-j .desk-summary')?.textContent.includes('BAC position.')`);
  const toggle = `document.querySelector('[data-desk-disclosure="positions"]').click()`;
  const cards = `document.querySelectorAll('.desk-row').forEach(el => el.click())`;
  const views = [phone, { ...phone, width: 430, height: 932 }, { ...desktop, width: 1024, height: 768 }, desktop];
  for (const view of views) for (const theme of THEMES) {
    await configure(page, view, theme);
    await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
    await settle(page, 'window.scrollTo(0, 0)');
    const compact = `[...document.querySelectorAll('.compact-row')].map(el => [el.innerText, el.offsetHeight])`;
    const initial = await page.evaluate(compact);
    assert.equal(initial.length, 3);
    assert.ok(await page.evaluate(`[...document.querySelectorAll('#desks .desk-summary')].every(el => !el.getClientRects().length) && !document.querySelector('.compact-row [data-position-jump]')`));
    const picture = view === phone || view === desktop ? `${view.width}-${theme}` : '';
    if (picture) await capture(page, picture + '-collapsed');
    const info = await readAfterPaint(page, `${cards}; ${toggle}`, `(${layout})()`);
    assert.deepEqual(info.viewport, [view.width, view.height, theme]);
    assert.ok(info.fits && info.lines.every(line => line.fits), JSON.stringify(info));
    assert.deepEqual(info.lines.filter(line => line.jump).map(line => line.desk).sort(), ['desk-j', 'desk-joel']);
    assert.match(info.lines.find(line => line.desk === 'desk-joe').text, /No open positions/);
    const j = info.lines.find(line => line.desk === 'desk-j');
    assert.equal(j.wrapped, view.mobile);
    if (view.mobile) {
      assert.deepEqual(j.phrases, [1, 1]);
      assert.ok(info.lines.every(line => !line.jump || (line.height >= 44 && line.width >= 44)));
    }
    assert.ok(await page.evaluate(`document.querySelector('#positionsDetail').hidden`));
    await jump(page, 'joel', 'KO', view.mobile ? 'tap' : 'click', picture && picture + '-joel');
    await jump(page, 'j', 'BAC', view.mobile ? 'Enter' : 'Space', picture && picture + '-j');
    await press(page, 'Tab');
    assert.equal(await page.evaluate('document.activeElement.id'), 'acctDetailsBtn', 'Tab skips read-only position rows');
    await settle(page, `document.activeElement.blur(); ${cards}`);
    assert.deepEqual(copyText(await page.evaluate(compact)), copyText(initial));
  }

  // Put KO on both desks, with J's BAC after KO in the input. Joel now
  // has no recorded closes, so its shortcut moves into the quiet layout.
  const next = advance(snapshot, at(NOW, 4), snapshot.seq + 1);
  next.positions.rows.unshift({ ...next.positions.rows.find(r => r.desk === 'joel'), desk: 'j' });
  board.setNow(next.generatedAt);
  await board.push(next);
  const quiet = designResults(next.generatedAt, { history, seq: record.seq + 1 });
  delete quiet.receivedAt;
  quiet.trades = quiet.trades.filter(trade => trade.desk !== 'joel');
  await board.pushResults(withTradeSummaries(quiet));
  await settle(page, `await window.__joedesk.refresh('state'); await window.__joedesk.refresh('results'); ${cards}`);
  assert.ok(await page.evaluate(`!!document.querySelector('#desk-joel .drow [data-position-jump]')`));
  assert.match(await page.evaluate(`document.querySelector('#desk-j .desk-summary').innerText`), /2\sopen positions/);
  for (const view of [phone, desktop]) {
    await configure(page, view, 'dark');
    await jump(page, 'joel', 'KO', 'Enter', 'quiet-' + view.width);
    await settle(page, toggle);
    await jump(page, 'j', 'BAC', view.mobile ? 'tap' : 'click');
  }

  // A price tick keeps the focused node and the reader's new scroll
  // position. Losing BAC must not refocus even the next row of the same desk.
  const price = advance(next, at(NOW, 8), next.seq + 1);
  price.positions.rows.find(r => r.symbol === 'BAC').mark.amount = '49.01';
  const scroll = await readAfterPaint(page, 'window.focusedRow = document.activeElement; window.scrollBy(0, -180)', 'scrollY');
  board.setNow(price.generatedAt);
  await board.push(price);
  await settle(page, `await window.__joedesk.refresh('state')`);
  assert.ok(await page.evaluate(`document.activeElement === window.focusedRow && window.focusedRow.querySelector('.c-px').textContent.includes('49,01')`));
  assert.equal(await page.evaluate('scrollY'), scroll);
  const reordered = advance(price, at(NOW, 10), price.seq + 1);
  reordered.positions.rows.push({ ...price.positions.rows.find(r => r.symbol === 'BAC'), symbol: 'AAA', company: 'Example' });
  board.setNow(reordered.generatedAt);
  await board.push(reordered);
  await settle(page, `await window.__joedesk.refresh('state')`);
  assert.ok(await page.evaluate(`!window.focusedRow.isConnected && document.activeElement.id === window.focusedRow.id`));
  assert.equal(await page.evaluate('scrollY'), scroll);
  const gone = advance(reordered, at(NOW, 12), reordered.seq + 1);
  gone.positions.rows = gone.positions.rows.filter(r => !['AAA', 'BAC'].includes(r.symbol));
  board.setNow(gone.generatedAt);
  await board.push(gone);
  await settle(page, `await window.__joedesk.refresh('state')`);
  assert.ok(await page.evaluate(`!document.activeElement.closest('.prow')`));
  await jump(page, 'j', 'KO', 'Space');
  board.setNow(at(NOW, 90));
  await settle(page, `await window.__joedesk.refresh('state')`);
  assert.equal(await page.evaluate(`document.querySelectorAll('[data-position-jump]').length`), 0);
  assert.match(await page.evaluate(`document.querySelector('#desk-j .desk-summary').innerText`), /stale/);
  assert.deepEqual(page.errors, []);
  assert.deepEqual(page.requests.filter(r => !['GET', 'HEAD'].includes(r.method)).map(r => r.method), []);
});
