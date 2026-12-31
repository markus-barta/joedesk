import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, accountScenario, advance, at, ingress, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { press } from '../scripts/browser/history-controls.mjs';
import { designResults, withTradeSummaries } from '../scripts/browser/results.mjs';
import { THEMES, configure, copyText, functionalWaits, load, screenshotBytes, settle, waitFor } from '../scripts/browser/shots.mjs';

const cards = "document.querySelectorAll('#desks .desk-row').forEach(el => el.click())";
const compact = "[...document.querySelectorAll('#desks .compact-row')].map(el => [el.innerText, el.offsetWidth, el.offsetHeight])";
const views = [360, 390, 420, 430, 1024, 1440].map(width => ({
  width, height: width <= 430 ? 844 : 900, mobile: width <= 430,
}));

async function capture(page, name) {
  if (!name || !process.env.JOED_QA_DIR) return;
  await mkdir(process.env.JOED_QA_DIR, { recursive: true });
  const { data } = await page.s('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
  await writeFile(join(process.env.JOED_QA_DIR, name + '.png'), screenshotBytes(data));
}

// Count text fragments by line, excluding the arrow and the reserved height.
function summaries() {
  return [...document.querySelectorAll('#desks .desk-summary')].map(el => {
    const box = el.getBoundingClientRect(), css = getComputedStyle(el), range = document.createRange();
    range.selectNodeContents(el.firstChild);
    const lines = [...range.getClientRects()], arrow = el.querySelector('svg')?.getBoundingClientRect();
    const inside = r => r.width > 0 && r.height > 0 && r.left >= box.left && r.right <= box.right &&
      r.top >= box.top && r.bottom <= box.bottom;
    return {
      desk: el.closest('.dcard').id, jump: el.matches('button[data-position-jump]'), quiet: !!el.closest('.drow'),
      text: el.firstChild.data, lines: new Set(lines.map(r => r.top)).size, width: box.width, height: box.height,
      padding: css.paddingInline, wrap: css.whiteSpace, font: css.fontSize, leading: css.lineHeight,
      arrow: arrow && inside(arrow) && lines.every(r => r.right < arrow.left),
      fits: box.left >= 0 && box.right <= innerWidth && lines.every(inside) &&
        el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth,
    };
  });
}

function checkCards(info, view, quiet = false) {
  assert.deepEqual(info.filter(s => s.jump).map(s => s.desk).sort(), ['desk-j', 'desk-joel']);
  assert.match(info.find(s => s.desk === 'desk-joe').text, /No open positions/);
  assert.equal(info.find(s => s.desk === 'desk-joel').quiet, quiet);
  for (const s of info) {
    const detail = JSON.stringify(s);
    assert.ok(s.fits && s.lines > 0, detail);
    assert.deepEqual([s.font, s.leading, s.wrap], ['13px', '19px', 'normal']);
    const reserve = s.width <= 349 ? 3 : s.width <= 639 ? 2 : 1;
    assert.equal(s.height, Math.max(s.lines, reserve) * 19 + 16, detail);
    assert.equal(s.padding, s.jump && view.mobile ? '8px' : '12px', detail);
    if (!s.jump) continue;
    assert.ok(s.arrow && s.width >= 44 && (!view.mobile || s.height >= 44), detail);
    if (!s.quiet) {
      if (view.width <= 390) assert.ok(s.lines >= 2 && s.lines <= 3, detail);
      else assert.equal(s.lines, view.mobile ? 2 : 1, detail);
    }
  }
}

// Compare the row and its grid cells in document coordinates across the jump.
function position(desk) {
  const row = document.querySelector(`#positions .prow[data-desk="${desk}"]`), r = row.getBoundingClientRect();
  const css = getComputedStyle(row), offset = parseFloat(css.outlineOffset), width = parseFloat(css.outlineWidth);
  const edge = offset + width, card = row.closest('.desk-section').getBoundingClientRect();
  const value = row.querySelector('.c-open .pl'), amount = value.getBoundingClientRect();
  const updated = row.querySelector('.c-opened time').getBoundingClientRect();
  const bottom = document.querySelector('.bottom-nav').getBoundingClientRect().top || innerHeight;
  return {
    id: row.id, focus: row.matches(':focus-visible'), outline: css.outlineStyle, color: css.outlineColor, width,
    gap: r.right + offset - Math.max(amount.right, updated.right), amountGap: r.right + offset - amount.right,
    amount: value.textContent, amountRight: amount.right, scrollY,
    visible: r.height > 0 && amount.width > 0 && row.scrollWidth <= row.clientWidth &&
      r.left - edge >= card.left && r.right + edge <= card.right &&
      r.top - edge >= document.querySelector('.top').getBoundingClientRect().bottom && r.bottom + edge <= bottom &&
      r.top - edge >= card.top && r.bottom + edge <= card.bottom && document.documentElement.scrollWidth <= innerWidth,
    geometry: [row, ...row.children].map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return height ? [x, y + scrollY, width, height] : null;
    }),
  };
}

function checkPosition(row, before) {
  assert.deepEqual(row.geometry, before.geometry);
  assert.equal(row.amountRight, before.amountRight);
  assert.ok(row.focus && row.visible && row.outline === 'solid' && row.width >= 2 &&
    row.color !== 'rgba(0, 0, 0, 0)' && row.gap >= 4 && row.amountGap >= 4, JSON.stringify(row));
}

async function follow(page, desk, touch, tag) {
  const selector = `#desk-${desk} [data-position-jump]`, read = `(${position})('${desk}')`;
  const before = await readAfterPaint(page, `document.querySelector('${selector}').scrollIntoView({block:'center'})`, read);
  if (!touch) {
    await page.evaluate(`document.querySelector('#desk-${desk} .card-go').focus({preventScroll:true})`);
    await press(page, 'Tab');
    assert.ok(await page.evaluate(`document.activeElement.matches('${selector}:focus-visible')`));
  }
  await capture(page, tag && tag + '-' + desk + '-summary');
  if (touch) {
    const point = await page.evaluate(`(() => {
      const r = document.querySelector('${selector}').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    const key = { code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13 };
    await page.s('Input.dispatchKeyEvent', { ...key, type: 'keyDown', text: '\r' });
    await page.s('Input.dispatchKeyEvent', { ...key, type: 'keyUp' });
  }
  const after = await readAfterPaint(page, '', read);
  await capture(page, tag && tag + '-' + desk + '-row');
  assert.equal(after.id, desk === 'j' ? 'position-j-BAC' : 'position-joel-KO');
  checkPosition(after, before);
  return after;
}

function footer() {
  const latest = document.getElementById('acctLatest'), ctl = document.getElementById('acctCtl');
  const note = document.getElementById('acctNote'), notice = document.createRange();
  notice.selectNodeContents(note);
  const b = latest.getBoundingClientRect(), c = ctl.getBoundingClientRect(), n = note.getBoundingClientRect();
  const pill = latest.firstElementChild, css = getComputedStyle(latest), radius = el => getComputedStyle(el).borderRadius;
  const hit = (el, rect, dx, dy) => el.contains(document.elementFromPoint(
    rect.x + rect.width / 2 + dx, rect.y + rect.height / 2 + dy));
  const samples = [-21.5, 0, 21.5];
  const edge = parseFloat(css.outlineOffset) + parseFloat(css.outlineWidth);
  return {
    focus: latest.matches(':focus-visible'), outline: css.outlineStyle, ring: parseFloat(css.outlineWidth),
    radii: [radius(latest), radius(pill), radius(ctl)], size: [b.width, b.height], note: note.innerText,
    target: samples.every(dx => samples.every(dy => hit(latest, b, dx, dy))) &&
      (innerWidth <= 700 ? samples : [0]).every(dy => hit(ctl, c, 0, dy)),
    clear: b.left - edge > n.right && b.right + edge < c.left && [...notice.getClientRects()].every(r => r.left >= n.left - 1 &&
      r.right <= n.right + 1 && r.top >= n.top - 1 && r.bottom <= n.bottom + 1) &&
      b.top - edge >= document.getElementById('acctWindow').getBoundingClientRect().bottom &&
      b.bottom + edge <= document.getElementById('acctHero').getBoundingClientRect().bottom && document.documentElement.scrollWidth <= innerWidth,
    geometry: [latest, pill, note, ctl].map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [x, y, width, height];
    }),
  };
}

async function latestFocus(page, tag) {
  await settle(page, `document.querySelector('[data-acct-range="1D"]').click();
    document.getElementById('acctChart').focus({preventScroll:true})`);
  const end = "Number(document.querySelector('#acctChart > svg').dataset.x1)";
  await press(page, '+');
  const newest = await readAfterPaint(page, '', end);
  await press(page, 'Home', 8);
  assert.ok(await readAfterPaint(page, '', `${end} < ${newest} && !document.getElementById('acctLatest').hidden`));
  const before = await readAfterPaint(page, "document.getElementById('acctLatest').scrollIntoView({block:'center'})", `(${footer})()`);
  await page.evaluate("document.getElementById('acctCtl').focus({preventScroll:true})");
  await press(page, 'Tab', 8);
  const after = await readAfterPaint(page, '', `(${footer})()`);
  await capture(page, tag && tag + '-latest');
  assert.deepEqual(after.geometry, before.geometry);
  assert.match(after.note, /^History starts/);
  assert.deepEqual(after.radii, ['999px', '999px', '999px']);
  assert.ok(after.size[0] >= 44 && after.size[1] === 44 && before.target && after.target && after.clear, JSON.stringify(after));
  assert.ok(after.focus && after.outline === 'solid' && after.ring >= 2, JSON.stringify(after));
  await press(page, 'Tab');
  const controls = await page.evaluate(`document.activeElement.matches('#acctCtl:focus-visible') &&
    getComputedStyle(document.activeElement).borderRadius`);
  assert.equal(controls, after.radii[0]);
  return after;
}

test('paper Desk shortcuts wrap and leave room for focus on touch and desktop', async t => {
  const { snapshot, history } = scenario(), accountHistory = accountScenario();
  // Less than a day keeps a real history notice beside Latest after panning.
  accountHistory.short.points = accountHistory.short.points.slice(-240);
  const board = await startBoard({ history, accountHistory });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  await board.push(snapshot);
  const record = ingress(designResults(NOW, { history }));
  await board.pushResults(record);
  browser = await launchDeskBrowser();
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await page.s('Emulation.setFocusEmulationEnabled', { enabled: true });
  await configure(page, views[0], 'light');
  await load(page, board.url, 'desk', { direct: true });
  assert.ok(page.requests.some(r => new URL(r.url).pathname === '/joe/app.css'));
  await waitFor(page, `document.querySelector('#desk-j [data-position-jump]')?.textContent.includes('BAC position.')`);
  await page.evaluate(`document.querySelector('[data-desk-disclosure="whole"]').click()`);
  await waitFor(page, `document.querySelector('#acctChart > svg')?.dataset.range === '1M'`);
  for (const view of views) for (const theme of THEMES) {
    await configure(page, view, theme);
    const tag = [390, 420, 1440].includes(view.width) && `${view.width}-${theme}`;
    const initial = await readAfterPaint(page, 'window.scrollTo(0,0)', compact);
    assert.equal(initial.length, 3);
    assert.ok(initial.every(([, , height]) => height === 66));
    assert.deepEqual(await page.evaluate('[innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme]'),
      [view.width, view.height, theme]);
    const info = await readAfterPaint(page, cards, `(${summaries})()`);
    checkCards(info, view);
    const j = await follow(page, 'j', view.mobile, tag);
    const joel = await follow(page, 'joel', view.mobile, tag);
    const latest = await latestFocus(page, tag);
    if (theme === 'light') {
      const measures = info.filter(s => s.jump).map(s => `${s.desk} ${s.lines}L/${s.height}px`).join(' ');
      t.diagnostic(`${view.width} ${measures} gap ${j.gap}/${joel.gap} amount ${j.amountGap} Latest ${latest.size} radius ${latest.radii}`);
    }
    assert.deepEqual(copyText(await readAfterPaint(page, `document.activeElement.blur(); ${cards}`, compact)), copyText(initial));
  }

  // With no recorded Joel closes the same shortcut lives in a quiet row.
  board.setNow(at(NOW, 4));
  const quiet = ingress(designResults(board.clock(), { history, seq: record.seq + 1 }));
  quiet.trades = quiet.trades.filter(trade => trade.desk !== 'joel');
  await board.pushResults(withTradeSummaries(quiet));
  await settle(page, `await window.__joedesk.refresh('results'); ${cards}`);
  let current = snapshot;
  for (const view of [views[0], views.at(-1)]) {
    await configure(page, view, 'dark');
    checkCards(await readAfterPaint(page, '', `(${summaries})()`), view, true);
    await follow(page, 'joel', false, 'quiet-' + view.width);
    const row = await follow(page, 'j', false);
    const next = advance(current, at(board.clock(), 4), current.seq + 1);
    next.positions.rows.find(r => r.symbol === 'BAC').openPnl.amount = view.mobile ? '12.34' : '1.56';
    board.setNow(next.generatedAt);
    await board.push(next);
    current = next;
    const fresh = await readAfterPaint(page, "await window.__joedesk.refresh('state')", `(${position})('j')`);
    assert.notEqual(fresh.amount, row.amount);
    assert.equal(fresh.scrollY, row.scrollY);
    checkPosition(fresh, row);
    await page.s('Emulation.setEmulatedMedia', { features: [
      { name: 'forced-colors', value: 'active' }, { name: 'prefers-reduced-motion', value: 'reduce' },
    ] });
    assert.ok(await page.evaluate("matchMedia('(forced-colors: active)').matches"));
    await follow(page, 'joel', view.mobile, 'forced-' + view.width);
    await latestFocus(page, 'forced-' + view.width);
  }
  board.setNow(at(NOW, 90));
  await settle(page, "await window.__joedesk.refresh('state')");
  for (const view of [views[0], views.at(-1)]) {
    await configure(page, view, 'light');
    const stale = await readAfterPaint(page, '', `(${summaries})()`);
    assert.equal(stale.length, 3);
    assert.ok(stale.every(s => !s.jump && s.padding === '12px' && s.fits && s.text.includes('stale')), JSON.stringify(stale));
  }
  assert.deepEqual(page.errors, []);
  const favicon = new URL('/favicon.ico', board.url).href;
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || !(r.url.startsWith(board.url) || r.url === favicon)), []);
});
