// One loopback board and Chrome session. All closes here are synthetic.
import assert from 'node:assert/strict';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { NOW, at, ingress, valid } from '../scripts/browser/board.mjs';
import { startResultsTest, withTradeSummaries } from '../scripts/browser/results.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { configure, screenshotBytes, settle, waitFor } from '../scripts/browser/shots.mjs';

const views = [[390, 844], [430, 932], [360, 844], [1024, 768], [1440, 900]]
  .map(([width, height]) => ({ width, height, mobile: width < 700 }));
const symbols = [...Array.from({ length: 40 }, (_, i) => 'SYM' + String(i).padStart(2, '0')), 'ZED'];
const eur = amount => ({ amount, currency: 'EUR' });
function example() {
  const record = ingress(valid.results);
  record.days = ['12', '13', '14'].map(day => ({ ...structuredClone(record.days[0]), date: '2026-10-' + day }));
  record.trades = symbols.map((symbol, i) => ({
    ...record.trades[0], id: 'rt-find-' + i, symbol, desk: i < 33 ? 'j' : 'joe',
    grossEur: eur('0'), feesEur: eur('1'), netEur: eur('-1'),
  }));
  return record;
}

test('Find symbol reveals a fee page without changing the report or writing to the board', async t => {
  // Keep even Chrome's temporary downloads inside this run's scratch.
  const dir = scratch('joed-'), previous = process.env.TMPDIR;
  let setup;
  try {
    process.env.TMPDIR = dir;
    setup = startResultsTest(t, views[0]);
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
  }
  const { board, page, click, toggle } = await setup.finally(() => t.after(() => {
    if (!readdirSync(dir).some(name => name.startsWith('joed-p3-browser-'))) return discard(dir, 'Results browser temporary files');
  }));
  const read = expression => page.evaluate(`(() => {
    const $ = s => document.querySelector(s), words = el => el.textContent.replace(/\\s+/g, ' ').trim();
    return (${expression});
  })()`);
  const table = () => read(`({
    range: words($('#feeRange')), prev: $('#prevFees').disabled, next: $('#nextFees').disabled,
    rows: [...$('#feeReport tbody').rows].map(row => row.cells[0].firstChild.textContent.trim()),
    total: [...$('#feeReport tfoot tr').cells].map(words)
  })`);
  const expected = start => ({
    range: `${start + 1}–${Math.min(start + 8, 41)} of 41`, prev: start === 0, next: start === 40,
    rows: symbols.slice(start, start + 8), total: ['Total 41 trades', '€ 0,00', '−€ 41,00', '−€ 41,00'],
  });
  async function shot(view, name) {
    if (!process.env.JOED_QA_DIR) return;
    const png = await page.s('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, optimizeForSpeed: true });
    writeFileSync(join(process.env.JOED_QA_DIR, `find-${view.width}-${name}.png`), screenshotBytes(png.data));
  }
  async function press(key, shift = false) {
    const info = { key, code: key, windowsVirtualKeyCode: key === 'Tab' ? 9 : 13, modifiers: shift ? 8 : 0 };
    await page.s('Input.dispatchKeyEvent', { ...info, type: 'keyDown', text: key === 'Enter' ? '\r' : '' });
    await page.s('Input.dispatchKeyEvent', { ...info, type: 'keyUp' });
  }
  async function tap(selector) {
    const point = await read(`(() => {
      const el = $(${JSON.stringify(selector)}), r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      return document.elementFromPoint(x, y) === el ? { x, y } : null;
    })()`);
    assert.ok(point, 'unobstructed ' + selector);
    await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await settle(page);
  }
  async function focus(selector) {
    assert.ok(await read(`document.activeElement.matches('${selector}:focus-visible') &&
      parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2 &&
      document.activeElement.getBoundingClientRect().top >= $('header.top').getBoundingClientRect().bottom + 4 &&
      document.activeElement.getBoundingClientRect().bottom <= innerHeight - $('.bottom-nav').offsetHeight - 4`),
    'visible focus ring on ' + selector);
  }
  async function type(text, touch = false) {
    await settle(page, "document.querySelector('#symbolFees').scrollIntoView({ block: 'start' })");
    if (touch) await tap('#feeSymbol');
    else {
      await page.evaluate("document.querySelector('#symbolFees summary').focus()");
      await press('Tab');
      await focus('#feeSymbol');
    }
    assert.ok(await read("document.activeElement === $('#feeSymbol')"));
    await page.evaluate("document.querySelector('#feeSymbol').select()");
    await page.s('Input.insertText', { text });
    assert.ok(await read("!$('#feeMatch') && !$('#feeSymbol').hasAttribute('aria-invalid')"));
  }
  async function submit(touch = false) {
    if (touch) await tap('#feeFind button');
    else { await press('Enter'); await settle(page); }
  }
  async function lookup(text, touch = false) {
    await type(text, touch);
    await submit(touch);
  }
  async function marked(symbol, number, count = 41) {
    assert.deepEqual(await read(`(() => {
      const row = $('#feeMatch'), box = row?.getBoundingClientRect();
      return {
        marker: document.querySelectorAll('#feeReport tbody tr[aria-current="true"]').length,
        symbol: row?.cells[0].firstChild.textContent.trim(), focused: document.activeElement === row,
        visible: box && box.top >= $('header.top').getBoundingClientRect().bottom + 4 &&
          box.bottom <= innerHeight - $('.bottom-nav').offsetHeight - 4,
        outline: row && getComputedStyle(row).outlineWidth, status: words($('#feeFindStatus'))
      };
    })()`), { marker: 1, symbol, focused: true, visible: true, outline: '2px', status: `Found ${symbol} · ${number} of ${count}` });
  }
  async function layout(view, theme) {
    const result = await read(`({
      theme: getComputedStyle(document.documentElement).colorScheme, width: innerWidth, height: innerHeight,
      fits: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      problems: [...document.querySelectorAll('#symbolFees, #symbolFees :is(summary, th, td, p, button, input, label, #feeRange, #feeFindStatus)')]
        .filter(el => {
          if (el.closest('[hidden]')) return false;
          const box = el.getBoundingClientRect(), range = document.createRange();
          range.selectNodeContents(el);
          const spills = [...range.getClientRects()].some(r => r.left < box.left - 1 || r.right > box.right + 1);
          return !box.height || box.left < 0 || box.right > innerWidth || el.scrollWidth > el.clientWidth + 1 ||
            el.scrollHeight > el.clientHeight + 1 || spills || getComputedStyle(el).textOverflow === 'ellipsis' ||
            (innerWidth <= 700 && el.matches('input, button') && Math.min(box.width, box.height) < 44);
        }).map(el => el.id || el.tagName)
    })`);
    assert.deepEqual(result, { theme, width: view.width, height: view.height, fits: true, problems: [] });
  }
  const state = () => read(`[location.href, history.length, JSON.stringify(localStorage), JSON.stringify(sessionStorage),
    ...['.more-stats', '#symbolMovers', '#tradeProfile'].map(s => $(s).open)]`);
  const clean = () => read(`!$('#feeMatch') && $('#feeSymbol').value === '' &&
    !$('#feeSymbol').hasAttribute('aria-invalid') && words($('#feeFindStatus')) === 'Full symbol · all pages'`);

  await toggle('#symbolFees');
  assert.match(await read("words($('#feeReport'))"), /Closed trades unavailable/);
  assert.ok(await read("!$('#symbolFees input')"));
  let seq = valid.results.seq;
  async function update(record, condition) {
    await board.pushResults(withTradeSummaries({ ...record, seq: ++seq, generatedAt: board.clock() }));
    await page.evaluate('window.__joedesk.refresh("results")');
    await waitFor(page, condition);
    await settle(page);
  }
  await update(example(), "document.querySelector('#feeRange').textContent === '1–8 of 41'");
  assert.deepEqual(await table(), expected(0));
  assert.deepEqual(await read(`[...$('#feeSymbol').labels].map(words).concat(
    $('#feeSymbol').getAttribute('aria-describedby'), $('#feeFindStatus').role, words($('#feeFind button')))`),
    ['Find symbol', 'feeFindStatus', 'status', 'Find']);
  await toggle('.more-stats');
  await toggle('#symbolMovers');
  const initial = await state();

  // The five ordinary Next presses still visit the same six pages.
  for (let start = 8; start <= 40; start += 8) {
    await click('#nextFees');
    assert.deepEqual(await table(), expected(start));
  }
  await toggle('#symbolFees');
  assert.ok(await read("!$('#symbolFees input') && !$('#feeReport table')"));
  await toggle('#symbolFees');
  assert.deepEqual(await table(), expected(0));

  // With the first row already in view, tapping Find should leave the controls in place.
  await type('SYM00', true);
  await settle(page, 'window.scrollBy(0, -100)');
  const beforeFind = await read('scrollY');
  await submit(true);
  await marked('SYM00', 1);
  assert.equal(await read('scrollY'), beforeFind, 'Find scrolled an already visible row');

  for (const view of views) for (const theme of ['light', 'dark']) {
    await configure(page, view, theme);
    await settle(page);
    if (view.mobile && theme === 'light') {
      await lookup('SYM.7', true);
      assert.equal(await read("words($('#feeFindStatus'))"), 'No exact match in this report.');
      await focus('#feeSymbol');
      await layout(view, theme);
      await shot(view, 'miss');
    }
    await lookup('  zed  ', view.mobile);
    await marked('ZED', 41);
    assert.deepEqual(await table(), expected(40));
    await layout(view, theme);
    await shot(view, 'zed-' + theme);
    if (theme === 'light') {
      const sizes = await read(`['#feeSymbol', '#feeFind button', '#feeMatch'].map(s => [$(s).offsetWidth, $(s).offsetHeight])`);
      t.diagnostic(`${view.width}×${view.height} field, Find and ZED row: ${sizes.map(s => s.join('×')).join(', ')}`);
    }
    if (view.mobile) await lookup('sym23', true);
    else {
      await focus('#feeMatch');
      await press('Tab', true);
      await focus('#feeFind button');
      await press('Tab', true);
      await focus('#feeSymbol');
      await page.s('Input.insertText', { text: 'sym23' });
      assert.ok(await read("!$('#feeMatch')"));
      await submit();
    }
    await marked('SYM23', 24);
    assert.deepEqual(await table(), expected(16));
    await layout(view, theme);
    await shot(view, 'middle-' + theme);
    assert.deepEqual(await state(), initial);
  }
  await lookup('SYM17');
  await marked('SYM17', 18);
  assert.deepEqual(await table(), expected(16));
  for (const query of ['   ', 'SYM1', 'SYM.7', '"><img id=feeInjection>']) {
    await lookup(query);
    assert.deepEqual(await table(), expected(16));
    assert.equal(await read("words($('#feeFindStatus'))"), query.trim() ? 'No exact match in this report.' : 'Enter a symbol.');
    assert.ok(await read(`$('#feeSymbol').getAttribute('aria-invalid') === 'true' && !$('#feeInjection') && !$('#feeMatch')`));
    await focus('#feeSymbol');
  }
  await lookup('ZED');
  await click('#prevFees');
  assert.deepEqual(await table(), expected(32));
  assert.ok(await read("!$('#feeMatch') && !$('#feeFindStatus').textContent.includes('ZED')"));
  await lookup('SYM38');
  await click('#nextFees');
  assert.deepEqual(await table(), expected(40));
  assert.ok(await read("!$('#feeMatch')"));
  assert.deepEqual(await state(), initial);

  await lookup('SYM20');
  await toggle('#symbolFees');
  assert.ok(await read("!$('#symbolFees input') && !$('#feeMatch')"));
  await toggle('#symbolFees');
  assert.ok(await clean());
  assert.deepEqual(await table(), expected(0));
  await lookup('ZED');
  await click('#periodSeg [data-period="day"]');
  assert.ok(await clean());
  assert.deepEqual(await table(), expected(0));
  await lookup('ZED');
  await click('#deskSeg [data-desk="j"]');
  assert.ok(await clean());
  assert.equal((await table()).range, '1–8 of 33');
  await lookup('ZED');
  assert.match(await read("words($('#feeFindStatus'))"), /No exact match/);
  await click('#deskSeg [data-desk="joe"]');
  assert.ok(await read("!$('#symbolFees input') && $('#feePages').hidden"));
  assert.equal((await table()).rows.length, 8);
  await click('#deskSeg [data-desk="joel"]');
  assert.ok(await read("!$('#symbolFees input') && !$('#feeReport table')"));
  assert.match(await read("words($('#feeReport'))"), /No closed trades recorded/);
  await click('#deskSeg [data-desk="all"]');
  await click('#periodSeg [data-period="week"]');
  assert.ok(await clean());

  // A routine refresh must not steal focus or scroll, even when a new
  // ranking arrives mid-edit. Do not follow a moved hit onto another page.
  await type('sym19');
  await page.evaluate("document.querySelector('#feeSymbol').setSelectionRange(2, 4)");
  const edit = () => read(`[document.activeElement.id, $('#feeSymbol').value, $('#feeSymbol').selectionStart,
    $('#feeSymbol').selectionEnd, scrollY]`);
  const before = await edit();
  const moved = example();
  Object.assign(moved.trades.at(-1), { feesEur: eur('2'), netEur: eur('-2') });
  await update(moved, "document.querySelector('#feeReport tbody th').textContent.startsWith('ZED')");
  assert.deepEqual(await edit(), before);
  await submit();
  await marked('SYM19', 21);
  await press('Tab');
  await focus('#prevFees');
  const reading = await edit();
  await update(example(), "document.querySelector('#feeReport tbody th').textContent.startsWith('SYM16')");
  assert.deepEqual(await edit(), reading);
  assert.deepEqual(await table(), expected(16));
  assert.ok(await read("!$('#feeMatch')"));
  await lookup('ZED');
  const lost = example();
  lost.trades.pop();
  await update(lost, "document.querySelector('#feeRange').textContent === '33–40 of 40'");
  assert.ok(await read("!$('#feeMatch') && !$('#feeFindStatus').textContent.includes('ZED')"));
  await lookup('ZED');
  assert.match(await read("words($('#feeFindStatus'))"), /No exact match/);

  const wide = example(), long = 'LONG.SYMBOL-0000';
  Object.assign(wide.days.at(-1), { coverage: 'partial', partialReasons: ['history_gap'] });
  for (const trade of wide.trades.slice(0, 15)) trade.symbol = 'A' + trade.symbol;
  Object.assign(wide.trades[15], { symbol: long, grossEur: eur('123456789012345678901.25'), netEur: eur('123456789012345678900.25') });
  Object.assign(wide.trades[16], { symbol: 'LONG.SYMBOL-0001', grossEur: eur('-123456789012345678901.25'), netEur: eur('-123456789012345678902.25') });
  await update(wide, "document.querySelector('#feeGap')");
  const wideState = await state();
  for (const view of views) for (const theme of ['light', 'dark']) {
    await configure(page, view, theme);
    await settle(page);
    await lookup(long.toLowerCase(), view.mobile);
    await marked(long, 16);
    assert.deepEqual(await read("[...$('#feeMatch').cells].map(words)"), [
      long + ' 1 trade', '+€ 123.456.789.012.345.678.901,25', '−€ 1,00', '+€ 123.456.789.012.345.678.900,25',
    ]);
    assert.deepEqual((await table()).total, expected(0).total);
    assert.match(await read("words($('#feeGap'))"), /Some trades may be missing/);
    assert.equal(await read("$('#feeReport table').getAttribute('aria-describedby')"), 'feeOrder feeGap');
    await layout(view, theme);
    await shot(view, 'long-' + theme);
    assert.deepEqual(await state(), wideState);
  }
  await lookup('LONGXSYMBOL-0000');
  assert.match(await read("words($('#feeFindStatus'))"), /No exact match/);
  assert.equal((await table()).range, '9–16 of 41');

  // Submit with a reduced phone viewport, as when a keyboard occupies
  // the lower part of the screen. The marked row takes focus.
  const phone = views[0];
  await configure(page, phone, 'light');
  await type(long, true);
  await configure(page, { ...phone, height: 480 }, 'light');
  await settle(page);
  await submit();
  await marked(long, 16);
  await configure(page, phone, 'light');
  await settle(page);
  await marked(long, 16);

  await click('#resultsViews [data-view="curve"]');
  const inactive = await state();
  await page.evaluate("document.querySelector('#feeFind').requestSubmit()");
  await click('#nextFees');
  assert.equal((await table()).range, '9–16 of 41');
  assert.deepEqual(await state(), inactive);
  await click('#resultsViews [data-view="summary"]');
  board.setNow(at(NOW, 75));
  await page.evaluate('window.__joedesk.refresh("state")');
  await waitFor(page, "document.querySelector('#feeReport').innerText.includes('stale')");
  assert.ok(await read("!$('#symbolFees input') && !$('#feeReport table') && $('#feePages').hidden"));
  await update(example(), "document.querySelector('#feeSymbol')");
  assert.ok(await clean());
  assert.deepEqual(await table(), expected(0));

  // End this one synthetic session with an expired read.
  await type('ZED', true);
  await page.setHeaders({});
  await page.evaluate('window.__joedesk.refresh("state")');
  await waitFor(page, "document.querySelector('#app').inert");
  await page.evaluate("document.querySelector('#feeFind').requestSubmit()");
  await click('#nextFees');
  assert.deepEqual(await table(), expected(0));
  assert.ok(await read("!$('#feeMatch')"));
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || /feeInjection|sym23|long\.symbol/i.test(r.url)), []);
  assert.deepEqual(page.errors, []);
});
