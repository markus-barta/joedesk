// One synthetic paper board, one Chrome session.
import assert from 'node:assert/strict';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ingress, valid } from '../scripts/browser/board.mjs';
import { startResultsTest, withTradeSummaries } from '../scripts/browser/results.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { configure, screenshotBytes, settle, waitFor } from '../scripts/browser/shots.mjs';

const views = [[360, 844], [390, 844], [430, 932], [1024, 768], [1440, 900]]
  .map(([width, height]) => ({ width, height, mobile: width < 700 }));
const symbols = [...Array.from({ length: 40 }, (_, i) => 'SYM' + String(i).padStart(2, '0')), 'ZED'];
const eur = amount => ({ amount, currency: 'EUR' });
function example() {
  const record = ingress(valid.results);
  record.days = ['12', '13', '14'].map(day => ({ ...structuredClone(record.days[0]), date: '2026-10-' + day }));
  record.trades = symbols.map((symbol, i) => ({
    ...record.trades[0], id: 'rt-pager-' + i, symbol, desk: i < 33 ? 'j' : 'joe',
    grossEur: eur('0'), feesEur: eur('1'), netEur: eur('-1'),
  }));
  return record;
}

// Runs in Chrome. Measure the text itself, including on the heading and total.
function measure() {
  const $ = s => document.querySelector(s), words = el => el.textContent.replace(/\s+/g, ' ').trim();
  const box = el => el.getBoundingClientRect();
  const bounds = el => {
    const { top, bottom } = box(el);
    return [top, bottom];
  };
  const table = $('#feeReport table'), rows = [...table.tBodies[0].rows], hit = $('#feeMatch');
  const range = document.createRange();
  function textBox(el) {
    range.selectNodeContents(el);
    return range.getBoundingClientRect();
  }
  const geometry = [...table.rows].map(row => {
    const r = box(row), left = textBox(row.cells[0].firstChild).left, right = textBox(row.cells[3]).right;
    return [r.left, r.width, r.height, left, right];
  });
  const style = hit && getComputedStyle(hit), offset = style && parseFloat(style.outlineOffset);
  const active = document.activeElement;
  return {
    view: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
    top: box($('header.top')).bottom, bottom: innerHeight - $('.bottom-nav').offsetHeight, scroll: scrollY,
    focus: active.id || active.tagName, ring: active.matches(':focus-visible') && getComputedStyle(active).outlineWidth,
    first: bounds(rows[0]), last: bounds(rows.at(-1)), total: bounds(table.tFoot),
    pages: bounds($('#feePages')), range: bounds($('#feeRange')), prev: bounds($('#prevFees')), next: bounds($('#nextFees')),
    geometry, gaps: hit && [textBox(hit.cells[0].firstChild).left - box(hit).left + offset,
      box(hit).right - textBox(hit.cells[3]).right + offset],
    marker: hit && [...hit.cells].map(words), marked: hit && bounds(hit),
    frame: hit && [style.outlineWidth, style.outlineOffset, style.backgroundColor !== 'rgba(0, 0, 0, 0)'],
    symbols: rows.map(row => row.cells[0].firstChild.textContent.trim()), totals: [...table.tFoot.rows[0].cells].map(words),
    pager: [words($('#feeRange')), $('#prevFees').disabled, $('#nextFees').disabled],
    announcement: $('#feeRange').getAttribute('aria-live'),
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth ||
      [...document.querySelectorAll('#symbolFees :is(th,td,button,input,#feeRange)')].some(el => {
        if (el.closest('[hidden]')) return false;
        const r = box(el), text = textBox(el);
        return r.left < 0 || r.right > innerWidth || el.scrollWidth > el.clientWidth + 1 ||
          (text.width && (text.left < r.left - 1 || text.right > r.right + 1)) ||
          (innerWidth <= 700 && el.matches('button,input') && Math.min(r.width, r.height) < 44);
      }),
  };
}

test('Manual fee paging keeps the rows and enabled controls in view without moving a visible match', async t => {
  // Keep Chrome's temporary downloads beside its disposable profile.
  const dir = scratch('joed-'), previous = process.env.TMPDIR;
  let setup;
  try {
    process.env.TMPDIR = dir;
    setup = startResultsTest(t, views[0]);
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
  }
  const { board, page, toggle } = await setup.finally(() => t.after(() => {
    if (!readdirSync(dir).some(name => name.startsWith('joed-p3-browser-'))) return discard(dir, 'Results browser temporary files');
  }));
  let seq = valid.results.seq;
  async function update(record, condition) {
    await board.pushResults(withTradeSummaries({ ...record, seq: ++seq, generatedAt: board.clock() }));
    await page.evaluate('window.__joedesk.refresh("results")');
    await waitFor(page, condition);
    await settle(page);
  }
  async function read() {
    const data = await page.evaluate(`(${measure})()`);
    assert.equal(data.overflow, false, 'no spills or small touch targets at ' + data.view);
    const [, , , left, right] = data.geometry[0];
    for (const [x, width, , symbol, net] of data.geometry) {
      assert.equal(symbol, left, 'Symbol column alignment');
      assert.equal(net, right, 'Net column alignment');
      assert.ok(symbol - x >= 4 && x + width - net >= 4, 'outer cell padding');
    }
    if (data.marker) {
      assert.deepEqual(data.frame, ['2px', '2px', true]);
      assert.ok(data.gaps.every(gap => gap >= 6), 'inner frame gaps ' + data.gaps);
    }
    return data;
  }
  async function shot(name) {
    if (!process.env.JOED_QA_DIR) return;
    const png = await page.s('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, optimizeForSpeed: true });
    writeFileSync(join(process.env.JOED_QA_DIR, `pager-${name}.png`), screenshotBytes(png.data));
  }
  async function press(key) {
    const info = { key, code: key, windowsVirtualKeyCode: key === 'Tab' ? 9 : 13 };
    await page.s('Input.dispatchKeyEvent', { ...info, type: 'keyDown', text: key === 'Enter' ? '\r' : '' });
    await page.s('Input.dispatchKeyEvent', { ...info, type: 'keyUp' });
  }
  async function target(selector) {
    const point = await page.evaluate(`(() => {
      const el = document.querySelector('${selector}'), r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      return !el.disabled && document.elementFromPoint(x, y) === el ? { x, y } : null;
    })()`);
    assert.ok(point, 'unobstructed ' + selector);
    return point;
  }
  async function tap(selector) {
    await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [await target(selector)] });
    await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await settle(page);
  }
  async function type(text, mobile) {
    await settle(page, "document.querySelector('#symbolFees').scrollIntoView({ block: 'start' })");
    if (mobile) await tap('#feeSymbol');
    else await page.evaluate("document.querySelector('#feeSymbol').focus()");
    await page.evaluate("document.querySelector('#feeSymbol').select()");
    await page.s('Input.insertText', { text });
    await settle(page);
  }
  async function submit(mobile) {
    if (mobile) await tap('#feeFind button');
    else { await press('Enter'); await settle(page); }
  }
  async function activate(selector, mobile) {
    if (mobile) await tap(selector);
    else {
      await target(selector);
      assert.ok(await page.evaluate(`document.activeElement.matches('${selector}:focus-visible')`), selector);
      await press('Enter');
      await settle(page);
    }
    return read();
  }
  function visible(data, keys) {
    for (const key of keys) {
      const [top, bottom] = data[key];
      assert.ok(top >= data.top && bottom > top && bottom <= data.bottom,
        `${data.view} ${key} ${top}–${bottom} outside ${data.top}–${data.bottom}`);
    }
  }
  async function paged(data, start, focus, { names = symbols, tall = false } = {}) {
    assert.deepEqual(data.pager, [`${start + 1}–${Math.min(start + 8, 41)} of 41`, start === 0, start === 40]);
    assert.equal(data.announcement, 'polite');
    assert.deepEqual(data.symbols, names.slice(start, start + 8));
    assert.deepEqual(data.totals, ['Total 41 trades', '€ 0,00', '−€ 41,00', '−€ 41,00']);
    assert.equal(data.marker, null);
    assert.equal(data.focus, focus);
    if (data.view[0] >= 700) assert.equal(data.ring, '2px');
    visible(data, ['last', 'total', 'pages', 'range', 'prev', 'next']);
    if (tall) assert.ok(data.pages[1] - data.first[0] > data.bottom - data.top);
    else visible(data, ['first']);
    if (start > 0) await target('#prevFees');
    if (start < 40) await target('#nextFees');
  }

  await toggle('#symbolFees');
  await update(example(), "document.querySelector('#feeRange').textContent === '1–8 of 41'");
  const state = () => page.evaluate('[location.href, history.length, JSON.stringify(localStorage), JSON.stringify(sessionStorage)]');
  const initial = await state();
  for (const view of views) for (const theme of ['light', 'dark']) {
    const name = view.width + '-' + theme, { mobile } = view;
    await configure(page, view, theme);
    await settle(page);
    // Find across pages, then clear and restore the marker on that same page.
    await type('sym38', mobile);
    await submit(mobile);
    const found = await read();
    assert.deepEqual(found.pager, ['33–40 of 41', false, false]);
    assert.equal(found.focus, 'feeMatch');
    await type('SYM38', mobile);
    const plain = await read();
    assert.deepEqual(plain.geometry, found.geometry);
    await shot(name + '-plain');
    await submit(mobile);
    const marked = await read();
    await shot(name + '-marked');
    assert.deepEqual(marked.view, [view.width, view.height, theme]);
    assert.equal(plain.marker, null);
    assert.deepEqual(marked.pager, ['33–40 of 41', false, false]);
    assert.equal(marked.marker[0], 'SYM38 1 trade');
    assert.equal(marked.focus, 'feeMatch');
    visible(marked, ['marked']);
    assert.deepEqual(marked.geometry, plain.geometry);
    assert.equal(marked.scroll, plain.scroll, 'Find moved an already visible hit');
    if (!mobile) {
      await press('Tab');
      assert.equal((await read()).focus, 'prevFees');
      await press('Tab');
    }
    await settle(page, "document.querySelector('#nextFees').scrollIntoView({ block: 'center' })");
    const centered = await read();
    assert.ok(Math.abs(centered.next[0] + centered.next[1] - view.height) <= 1);
    const last = await activate('#nextFees', mobile);
    await shot(name + '-last');
    await paged(last, 40, 'prevFees');
    if (centered.first[0] >= centered.top) assert.equal(last.scroll, centered.scroll);
    // Return immediately, or center Previous first so the extra seven rows
    // would put the pager behind the phone navigation.
    if (theme === 'dark') await settle(page, "document.querySelector('#prevFees').scrollIntoView({ block: 'center' })");
    const full = await activate('#prevFees', mobile);
    await paged(full, 32, 'prevFees');
    await shot(name + '-back');
    assert.deepEqual(full.geometry, plain.geometry);
    if (theme === 'light') assert.equal(full.scroll, last.scroll);
    t.diagnostic(`${name} gaps ${marked.gaps}, ZED ${last.first}, Previous ${last.prev}, back ${full.first} to ${full.last}, pager ${full.pages}`);
    const middle = await activate('#prevFees', mobile);
    await paged(middle, 24, 'prevFees');
    assert.equal(middle.scroll, full.scroll);
    if (!mobile) await press('Tab');
    const next = await activate('#nextFees', mobile);
    await paged(next, 32, 'nextFees');
    assert.equal(next.scroll, middle.scroll);

    await type('SYM10', mobile);
    await submit(mobile);
    if (!mobile) await press('Tab');
    await settle(page, "document.querySelector('#prevFees').scrollIntoView({ block: 'center' })");
    const first = await activate('#prevFees', mobile);
    await paged(first, 0, 'nextFees');
    await shot(name + '-first');
    const second = await activate('#nextFees', mobile);
    await paged(second, 8, 'nextFees');
    assert.equal(second.scroll, first.scroll);
    assert.deepEqual(await state(), initial);
  }

  // Replace the first eight symbols while the reader edits on page two.
  await configure(page, views[0], 'light');
  await settle(page);
  const wide = example();
  Object.assign(wide.days.at(-1), { coverage: 'partial', partialReasons: ['history_gap'] });
  for (const [i, trade] of wide.trades.slice(0, 8).entries()) {
    trade.symbol = 'LONG.SYMBOL-000' + i;
    trade.grossEur = eur(i % 2 ? '-123456789012345678901.25' : '123456789012345678901.25');
    trade.netEur = eur(i % 2 ? '-123456789012345678902.25' : '123456789012345678900.25');
  }
  await type('SYM00', true);
  await page.evaluate("document.querySelector('#feeSymbol').setSelectionRange(2, 4)");
  const edit = () => page.evaluate(`(() => {
    const el = document.querySelector('#feeSymbol');
    return [document.activeElement.id, el.value, el.selectionStart, el.selectionEnd, scrollY];
  })()`);
  const before = await edit();
  assert.deepEqual(before.slice(0, 4), ['feeSymbol', 'SYM00', 2, 4]);
  await update(wide, "document.querySelector('#feeGap')");
  assert.deepEqual(await edit(), before);
  assert.match(await page.evaluate("document.querySelector('#feeGap').textContent"), /Some trades may be missing/);
  await submit(true);
  assert.deepEqual(await edit(), ['feeSymbol', 'SYM00', 0, 5, before[4]]);
  assert.equal(await page.evaluate("document.querySelector('#feeFindStatus').textContent"), 'No exact match in this report.');
  assert.deepEqual((await read()).pager, ['9–16 of 41', false, false]);
  await settle(page, "document.querySelector('#prevFees').scrollIntoView({ block: 'center' })");
  const tall = await activate('#prevFees', true);
  await paged(tall, 0, 'nextFees', { names: wide.trades.map(trade => trade.symbol), tall: true });
  await shot('360-tall');
  await type('LONG.SYMBOL-0000', true);
  await submit(true);
  const long = await read();
  assert.deepEqual(long.marker, ['LONG.SYMBOL-0000 1 trade', '+€ 123.456.789.012.345.678.901,25', '−€ 1,00', '+€ 123.456.789.012.345.678.900,25']);
  assert.deepEqual(long.geometry, tall.geometry);
  visible(long, ['marked']);
  await shot('360-long');

  const short = example();
  short.trades.length = 2;
  await update(short, "document.querySelector('#feePages').hidden");
  assert.deepEqual((await read()).symbols, ['SYM00', 'SYM01']);
  assert.ok(await page.evaluate("!document.querySelector('#feeFind, #feeMatch, #feeGap')"));
  assert.deepEqual(await state(), initial);
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || /SYM38|SYM10|SYM00|LONG\.SYMBOL/i.test(r.url)), []);
  assert.deepEqual(page.errors, []);
});
