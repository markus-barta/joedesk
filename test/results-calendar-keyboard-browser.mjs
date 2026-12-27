// Real Chrome input against the synthetic loopback Results board.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { press } from '../scripts/browser/history-controls.mjs';
import { startResultsTest } from '../scripts/browser/results.mjs';
import { controlCentre } from '../scripts/browser/settings-run.mjs';
import { configure, load, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const viewport = width => ({ width, height: width === 1440 ? 1000 : 844, mobile: width < 700 });
const tabStops = `[...document.querySelectorAll('#cal button')].filter(b => !b.disabled && b.tabIndex >= 0).map(b => b.dataset.day)`;
const selected = `document.querySelector('#cal [aria-pressed="true"]')?.dataset.day`;
const active = 'document.activeElement.dataset.day';
const route = date => `#results?period=week&date=${date}&desk=all`;

// Enter needs a character event and Space activates on release.
async function activate(page, key) {
  const input = key === 'Enter' ? { key, code: key, windowsVirtualKeyCode: 13 } : { key: ' ', code: 'Space', windowsVirtualKeyCode: 32 };
  await withCleanup(() => page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...input, text: key === 'Enter' ? '\r' : ' ' }),
    () => page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...input }), 'Calendar key press and release failed');
}

async function focused(page, date) {
  assert.deepEqual(await page.evaluate(`[${active}, ${tabStops}, document.activeElement.matches(':focus-visible'),
    getComputedStyle(document.activeElement).outlineStyle]`), [date, [date], true, 'solid']);
}

async function walk(page, moves) {
  const read = () => page.evaluate(`({
    url: location.href, entries: history.length, sheet: document.querySelector('#daySheet').open,
    values: [...document.querySelectorAll('#perLabel, #rheroL .display, #calTitle, #calSum, #cal .wk, #daypanel')].map(e => e.textContent),
    dates: [...document.querySelectorAll('#cal button')].map(b => [b.dataset.day, b.ariaLabel, b.ariaPressed])
  })`);
  const before = await read();
  await page.evaluate("window.originalDay = document.querySelector('#cal button'); void 0");
  for (const [key, date, modifiers] of moves) {
    await press(page, key, modifiers);
    await focused(page, date);
    assert.ok(await page.evaluate(`(() => {
      const day = document.activeElement, box = day.getBoundingClientRect();
      return [box.top + 1, box.bottom - 1].every(y => day.contains(document.elementFromPoint(box.x + box.width / 2, y)));
    })()`), `${key} keeps ${date} clear of the header and bottom navigation`);
  }
  assert.equal(await page.evaluate('window.originalDay.isConnected'), true, 'focus movement keeps the buttons');
  assert.deepEqual(await read(), before, 'movement leaves the link, history, period, totals, labels and selection intact');
}

async function escapeSheet(page, date) {
  assert.ok(await page.evaluate("document.activeElement.matches('#daySheet[open] [data-close]')"));
  await press(page, 'Escape');
  await waitFor(page, `!document.querySelector('#daySheet').open && ${active} === '${date}'`);
  await focused(page, date);
}

for (const width of [360, 390, 1440]) {
  test(`Results ${width}px: one Tab stop, row navigation, native activation and history`, async t => {
    const view = viewport(width), agenda = width === 360;
    const { page } = await startResultsTest(t, view, { preload: true });
    assert.deepEqual(await page.evaluate('[innerWidth, innerHeight]'), [view.width, view.height]);
    await page.evaluate(`
      window.dayClicks = [];
      document.querySelector('#cal').addEventListener('click', e => dayClicks.push([e.target.closest('[data-day]').dataset.day, e.isTrusted]), true);
      document.addEventListener('keydown', e => { window.consumed = e.defaultPrevented; });
      document.querySelector('#prevMonth').focus()`);
    const month = async (count, date) => {
      assert.deepEqual(await page.evaluate(`[document.querySelectorAll('#cal button:enabled').length, ${tabStops},
        document.querySelectorAll('#cal button:disabled[tabindex="0"], #cal .out[tabindex], #cal .wk[tabindex]').length]`),
        [count, [date], 0]);
    };
    await month(14, '2026-10-14');
    await press(page, 'ArrowRight');
    assert.deepEqual(await page.evaluate('[document.activeElement.id, consumed]'), ['prevMonth', false]);
    await press(page, 'Tab');
    await focused(page, '2026-10-14');
    await walk(page, [
      ['ArrowRight', '2026-10-14'], ['ArrowDown', '2026-10-14'],
      ['Home', agenda ? '2026-10-13' : '2026-10-12'], ['End', '2026-10-14'],
      ['ArrowUp', agenda ? '2026-10-11' : '2026-10-07'], ['ArrowDown', '2026-10-14'],
      ['ArrowLeft', '2026-10-13'], ['ArrowLeft', '2026-10-13', 8],
    ]);
    assert.equal(await page.evaluate('consumed'), false, 'Shift+Left stays native');
    await press(page, 'Tab');
    assert.ok(await page.evaluate("!consumed && !document.activeElement.closest('#cal') && document.activeElement !== document.body"));
    await press(page, 'Tab', 8);
    await focused(page, '2026-10-13');
    await press(page, 'Tab', 8);
    assert.deepEqual(await page.evaluate('[document.activeElement.id, consumed]'), ['prevMonth', false]);
    await press(page, 'Tab');
    await focused(page, '2026-10-13');

    const clicks = [];
    for (const [key, date] of [['Enter', '2026-10-13'], ['Space', '2026-10-12']]) {
      if (key === 'Space') await walk(page, [['ArrowLeft', date]]);
      const entries = await page.evaluate('history.length');
      await activate(page, key);
      clicks.push([date, true]);
      assert.deepEqual(await page.evaluate(`[dayClicks, history.length, location.hash, ${selected}, document.querySelector('#daySheet').open]`),
        [clicks, entries + 1, route(date), date, view.mobile], key);
      if (view.mobile) await escapeSheet(page, date);
      else await focused(page, date);
    }
    for (const [direction, date] of [['back', '2026-10-13'], ['forward', '2026-10-12']]) {
      await page.evaluate(`history.${direction}()`);
      await waitFor(page, `location.hash === '${route(date)}' && ${selected} === '${date}'`);
      await focused(page, date);
    }

    // A real tap opens on the heading. A mouse click keeps the desktop panel.
    const point = await controlCentre(page, '#cal [data-day="2026-10-09"]');
    if (view.mobile) {
      await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await waitFor(page, "document.activeElement.matches('#daySheet[open] #sheetTitle')");
      await press(page, 'Escape');
      await waitFor(page, `${active} === '2026-10-09'`);
    } else {
      for (const type of ['mousePressed', 'mouseReleased']) await page.s('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
    assert.deepEqual(await page.evaluate(`[dayClicks, ${selected}, ${tabStops}, location.hash, document.querySelector('#daySheet').open]`),
      [[...clicks, ['2026-10-09', true]], '2026-10-09', ['2026-10-09'], route('2026-10-09'), false]);

    await page.evaluate("document.querySelector('#prevMonth').focus()");
    await activate(page, 'Enter');
    await month(30, '2026-09-01');
    assert.equal(await page.evaluate('document.activeElement.id'), 'prevMonth');
    await activate(page, 'Enter');
    await month(31, '2026-08-01');
    await page.evaluate("document.querySelector('#nextMonth').focus()");
    await press(page, 'Tab');
    await focused(page, '2026-08-01');
    if (agenda) {
      const column = Array.from({ length: 11 }, (_, i) => '2026-08-' + String(1 + i * 3).padStart(2, '0'));
      await walk(page, [
        ...column.slice(1).map(day => ['ArrowDown', day]),
        ['ArrowRight', '2026-08-31'], ['ArrowDown', '2026-08-31'],
        ...column.slice(0, -1).reverse().map(day => ['ArrowUp', day]),
      ]);
    }
    await walk(page, [
      ['ArrowLeft', '2026-08-01'], ['ArrowUp', '2026-08-01'], ['End', agenda ? '2026-08-01' : '2026-08-02'],
      ['Home', '2026-08-01'], ['ArrowDown', agenda ? '2026-08-04' : '2026-08-08'], ['ArrowUp', '2026-08-01'],
      ['ArrowRight', '2026-08-02'],
    ]);
    await press(page, 'Tab');
    assert.equal(await page.evaluate("document.activeElement.closest('#cal') === null"), true);
    await press(page, 'Tab', 8);
    await focused(page, '2026-08-02');
    await press(page, 'Tab', 8);
    assert.equal(await page.evaluate('document.activeElement.id'), 'nextMonth');
    await activate(page, 'Space');
    await month(30, '2026-09-01');
    assert.equal(await page.evaluate('location.hash'), route('2026-10-09'));
    assert.deepEqual(page.errors, []);
  });
}

test('Results waits for the deep link, keeps focus through replacement and resize, then releases the keys', async t => {
  const { page, board, record, click } = await startResultsTest(t, viewport(360));
  const link = '#results?period=day&date=2026-10-12&desk=j';
  await load(page, board.url, link.slice(1));
  assert.deepEqual(await page.evaluate(`[location.hash, ${tabStops}]`), [link, ['2026-10-14']]);
  await page.evaluate("document.querySelector('#prevMonth').focus()");
  const refresh = async snapshot => {
    await board.pushResults(snapshot);
    await page.evaluate('window.__joedesk.refresh("results")');
    assert.equal(await page.evaluate('location.hash'), link);
  };
  await refresh(record);
  assert.deepEqual(await page.evaluate(`[document.activeElement.id, ${selected}, ${tabStops}]`),
    ['prevMonth', '2026-10-12', ['2026-10-12']]);
  await press(page, 'Tab');
  await walk(page, [['ArrowLeft', '2026-10-11']]);
  await refresh({ ...record, seq: record.seq + 1, days: [], trades: [] });
  assert.equal(await page.evaluate('window.originalDay.isConnected'), false, 'the refresh really replaced the calendar');
  await focused(page, '2026-10-11');
  for (const [width, down] of [[383, '2026-10-11'], [382, '2026-10-14']]) {
    await configure(page, viewport(width), 'light');
    await settle(page);
    assert.equal(await page.evaluate('innerWidth'), width);
    await focused(page, '2026-10-11');
    await walk(page, [['ArrowDown', down]]);
  }
  await press(page, 'Tab', 8);
  await refresh({ ...record, seq: record.seq + 2, trackingStart: '2025-12-01' });
  assert.equal(await page.evaluate('document.activeElement.id'), 'prevMonth');
  await press(page, 'Tab');
  await focused(page, '2026-10-14');
  await click('#resultsViews [data-view="curve"]');
  await click('#resultsViews [data-view="summary"]');
  await page.evaluate("document.querySelector('#prevMonth').focus()");
  await press(page, 'Tab');
  await walk(page, [['ArrowLeft', '2026-10-13']]);

  await page.evaluate(`location.hash = '${route('2025-12-31')}'`);
  await waitFor(page, `${selected} === '2025-12-31'`);
  await page.evaluate("document.querySelector('#nextMonth').focus()");
  await press(page, 'Tab');
  await walk(page, [['ArrowRight', '2025-12-31'], ['ArrowDown', '2025-12-31']]);
  await press(page, 'Tab', 8);
  await activate(page, 'Enter');
  await press(page, 'Tab');
  await walk(page, [['ArrowLeft', '2026-01-01'], ['ArrowUp', '2026-01-01']]);
  assert.equal(await page.evaluate('location.hash'), route('2025-12-31'));

  await page.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))");
  await press(page, 'ArrowRight');
  await focused(page, '2026-01-01');
  await page.evaluate("document.querySelector('#cal [data-day=\"2026-01-02\"]').focus()");
  assert.deepEqual(await page.evaluate(tabStops), ['2026-01-01'], 'the focus listener was disposed too');
  assert.deepEqual(page.errors, []);
});

test('Phone sheet focus survives refresh, respects later focus and stops on sign-out', async t => {
  const { page, board, record } = await startResultsTest(t, viewport(390), { preload: true });
  // The dialog's explicit preventScroll must also hold when its opener
  // was off screen. Wait for close, including the queued focus fallback.
  await settle(page, `scrollTo(0, 0); document.querySelector('#cal [data-day="2026-10-14"]').click()`);
  const top = await page.evaluate('scrollY');
  await escapeSheet(page, '2026-10-14');
  await settle(page);
  assert.equal(await page.evaluate('scrollY'), top);
  await page.evaluate("document.querySelector('#prevMonth').focus()");
  await press(page, 'Tab');
  await press(page, 'ArrowLeft');
  await activate(page, 'Enter');
  await board.pushResults({ ...record, seq: record.seq + 1, days: [], trades: [] });
  await page.evaluate('window.__joedesk.refresh("results")');
  await escapeSheet(page, '2026-10-13');

  // Model an immediate focus change before the browser delivers close.
  await activate(page, 'Enter');
  await settle(page, `document.querySelector('#daySheet').close();
    document.querySelector('#cal [data-day="2026-10-12"]').focus()`);
  await focused(page, '2026-10-12');
  await activate(page, 'Enter');
  assert.ok(await page.evaluate("document.querySelector('#daySheet').open"));
  const state = () => page.evaluate(`[location.href, history.length, document.querySelector('#cal').innerHTML]`);
  const before = await state();
  await settle(page, `const { boardSession } = await import('/joe/transport.js');
    boardSession.observe('/joe/results.json', { status: 401 });`);
  assert.ok(await page.evaluate(`document.querySelector('#app').inert && document.querySelector('#cal').hasAttribute('data-frozen')
    && !document.querySelector('#signedOutBanner').hidden && !document.querySelector('#daySheet').open`));
  await page.evaluate("document.querySelector('#cal button').focus()");
  await press(page, 'ArrowRight');
  await activate(page, 'Enter');
  await activate(page, 'Space');
  await page.evaluate("document.querySelector('#cal button').click()");
  assert.ok(await page.evaluate("!document.activeElement.closest('#cal') && !document.querySelector('#daySheet').open"));
  assert.deepEqual(await state(), before);
  assert.deepEqual(page.errors, []);
});
