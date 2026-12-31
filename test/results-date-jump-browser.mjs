// One Chrome session on an isolated paper board. Only the fixture writer
// posts records. The browser uses its ordinary Summary links and reads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { press } from '../scripts/browser/history-controls.mjs';
import { designResults, startResultsTest } from '../scripts/browser/results.mjs';
import { controlCentre } from '../scripts/browser/settings-run.mjs';
import { configure, load, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const viewport = width => ({ width, height: width < 700 ? 844 : 900, mobile: width < 700 });
const today = '2026-10-14', january = '2026-01-12';
const route = (date, period = 'week', desk = 'joe') => `#results?period=${period}&date=${date}&desk=${desk}`;
const field = 'document.querySelector("#viennaDate")', dialog = 'document.querySelector("#dateJumpDialog")';
const selected = `document.querySelector('#cal [aria-pressed="true"]')?.dataset.day`;
const go = '#dateJumpDialog [type="submit"]', cancel = '#dateJumpDialog [type="button"]';

async function enter(page) {
  const key = { code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13 };
  await withCleanup(() => page.s('Input.dispatchKeyEvent', { ...key, type: 'keyDown', text: '\r' }),
    () => page.s('Input.dispatchKeyEvent', { ...key, type: 'keyUp' }), 'Enter press and release failed');
}

async function tap(page, selector, mobile) {
  const point = await controlCentre(page, selector);
  if (mobile) {
    await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    for (const type of ['mousePressed', 'mouseReleased']) await page.s('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
  }
  await settle(page);
}

const edit = (page, value) => page.evaluate(`(() => {
  const input = ${field};
  input.value = ${JSON.stringify(value)};
  for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }));
})()`);
const reading = page => page.evaluate(`({
  href: location.href, entries: history.length, day: ${selected},
  numbers: [...document.querySelectorAll('#perLabel .cur, #rheroL .display, .tile .tval, #breakdown .val, #calTitle .cur, #calSum, #daypanel')].map(e => e.textContent)
})`);

async function focused(page, selector, keyboard = true) {
  assert.ok(await page.evaluate(`(() => {
    const el = document.activeElement, r = el.getBoundingClientRect();
    return el.matches('${selector}') && (!${keyboard} || (el.matches(':focus-visible') && getComputedStyle(el).outlineStyle === 'solid')) &&
      [r.top + 1, r.bottom - 1].every(y => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
  })()`), `visible focus on ${selector}`);
}

// Serialized into Chrome. Include the label, bounds and error in clipping
// checks, and all real days in the touch-target check in both grid layouts.
function geometry(mobile) {
  const root = document.documentElement, dialog = document.querySelector('#dateJumpDialog');
  const selector = dialog.open ? '#dateJumpDialog, #dateJumpDialog :is(h2,label,span,input,button,p)'
    : '#dateJump, #prevMonth, #nextMonth, #cal button';
  const faults = [];
  if (root.scrollWidth > root.clientWidth) faults.push('page overflow');
  for (const node of document.querySelectorAll(selector)) {
    if (!node.getClientRects().length && node.id === 'dateJumpError' && !node.textContent) continue;
    const r = node.getBoundingClientRect();
    if (!r.width || !r.height || r.left < 0 || r.right > innerWidth || node.scrollWidth > node.clientWidth + 1 ||
        node.scrollHeight > node.clientHeight + 1 || (dialog.open && (r.top < 0 || r.bottom > innerHeight)) ||
        (mobile && node.matches('button,input') && (r.width < 44 || r.height < 44))) {
      faults.push([node.id || node.outerHTML.slice(0, 60), r.width, r.height, node.scrollWidth, node.scrollHeight]);
    }
  }
  return faults;
}

async function checkLayout(page, view) {
  assert.deepEqual(await page.evaluate(`(${geometry})(${view.mobile})`), [], `${view.width}px targets and clipping`);
}

async function destination(page, date, entries, keyboard, period = 'week', desk = 'joe') {
  await waitFor(page, `${selected} === '${date}' && !${dialog}.open`);
  assert.deepEqual(await page.evaluate(`[location.hash, history.length, document.querySelector('#daySheet').open,
    document.querySelector('#periodSeg [aria-pressed="true"]').dataset.period,
    document.querySelector('#deskSeg [aria-pressed="true"]').dataset.desk,
    [...document.querySelectorAll('#cal button[tabindex="0"]')].map(el => el.dataset.day)]`),
  [route(date, period, desk), entries, false, period === 'year' ? 'ytd' : period, desk, [date]]);
  await focused(page, `[data-day="${date}"]`, keyboard);
}

async function reject(page, mobile, before, explanation) {
  await tap(page, go, mobile);
  assert.ok(await page.evaluate(`${dialog}.open && ${field}.getAttribute('aria-invalid') === 'true' &&
    ${field}.getAttribute('aria-describedby').split(' ').includes('dateJumpError')`));
  assert.match(await page.evaluate("document.querySelector('#dateJumpError').innerText"), explanation);
  await focused(page, '#viennaDate', false);
  assert.deepEqual(await reading(page), before);
}

test('Summary date jump on the agenda and seven-day calendar, with one browser history step', async t => {
  const { page, board, record, click } = await startResultsTest(t, viewport(390));
  const full = designResults(board.clock(), { trackingStart: '2025-12-01' });
  delete full.receivedAt;
  let seq = full.seq;
  const refresh = async payload => {
    await board.pushResults({ ...payload, seq: ++seq });
    await settle(page, 'await window.__joedesk.refresh("results")');
  };
  const positions = () => page.evaluate(`['#dateJump', '#prevMonth', '#nextMonth', '#cal', '#viennaDate'].map(s => {
    const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top, r.width, r.height];
  })`);
  for (const width of [390, 360, 430, 1024, 1440]) for (const theme of ['light', 'dark']) {
    const view = viewport(width), { mobile } = view, name = `${width}-${theme}`;
    await configure(page, view, theme);
    await load(page, board.url, route(today).slice(1));
    // Isolate this document's Back/Forward checks from Chrome's 50-entry cap.
    await page.s('Page.resetNavigationHistory');
    if (width === 390 && theme === 'light') {
      assert.deepEqual(await page.evaluate(`[location.hash, document.querySelector('#dateJump').disabled, ${dialog}.open]`),
        [route(today), true, false], 'wait for the cold link before offering a date');
      await refresh(full);
    }
    assert.deepEqual(await page.evaluate(`[innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme,
      location.hash, ${selected}, document.querySelectorAll('#dateJump:enabled').length, ${dialog}.open,
      getComputedStyle(document.querySelector('#cal')).gridTemplateColumns.split(' ').length]`),
    [width, view.height, theme, route(today), today, 1, false, width === 360 ? 3 : mobile ? 7 : 8], name);
    await checkLayout(page, view);
    await controlCentre(page, '#dateJump');
    const before = await reading(page);
    const storage = await page.evaluate('[localStorage.length, sessionStorage.length]');
    if (mobile) await tap(page, '#dateJump', true);
    else {
      await page.evaluate("document.querySelector('#prevMonth').focus()");
      await press(page, 'Tab', 8);
      await focused(page, '#dateJump');
      await enter(page);
    }
    await focused(page, '#viennaDate', !mobile);
    assert.deepEqual(await page.evaluate(`[${dialog}.open, ${field}.type, ${field}.labels[0].innerText, ${field}.autocomplete,
      ${field}.min, ${field}.max, ${field}.value]`), [true, 'date', 'Vienna date', 'off', '2025-08-01', today, today]);
    await checkLayout(page, view);
    if (width === 390 || width === 1440) {
      await press(page, 'ArrowDown');
      assert.notEqual(await page.evaluate(`${field}.value`), today);
      assert.deepEqual(await reading(page), before);
      for (const [bad, explanation] of [['', /complete/], ['2026-02-29', /valid date/],
        ['2025-07-31', /1\sAug 2025 or later/], ['2026-10-15', /14\sOct 2026 or earlier/]]) {
        await edit(page, bad);
        assert.deepEqual(await reading(page), before);
        await reject(page, mobile, before, explanation);
      }
      await checkLayout(page, view);
      await press(page, 'Escape');
      await focused(page, '#dateJump');
      await tap(page, '#dateJump', mobile);
      assert.equal(await page.evaluate(`${field}.value`), today);
      await edit(page, january);
      await tap(page, cancel, mobile);
      await focused(page, '#dateJump', false);
      assert.equal(await page.evaluate(`${field}.value`), '');
      assert.deepEqual(await reading(page), before);
      await tap(page, '#dateJump', mobile);
    }
    await edit(page, january);
    if (width === 390 && theme === 'light') {
      const fixed = await positions();
      await refresh(full);
      assert.deepEqual(await positions(), fixed);
      assert.deepEqual(await reading(page), before);
      await refresh(record);
      assert.deepEqual(await page.evaluate(`[${field}.value, ${field}.min]`), [january, '2026-08-01']);
      await reject(page, mobile, await reading(page), /1\sAug 2026 or later/);
      await refresh(full);
      assert.deepEqual(await page.evaluate(`[${field}.value, ${field}.min, ${field}.hasAttribute('aria-invalid')]`), [january, '2025-08-01', false]);
    }
    assert.deepEqual(await reading(page), before);
    if (mobile) await tap(page, go, true);
    else await enter(page);
    const entries = before.entries + 1;
    await destination(page, january, entries, !mobile);
    assert.ok(await page.evaluate(`document.querySelector('#dateJump').getBoundingClientRect().top >
      document.querySelector('header.top').getBoundingClientRect().bottom`), 'Calendar heading clears the sticky header');
    await checkLayout(page, view);
    const after = await reading(page);
    assert.notDeepEqual(after.numbers, before.numbers);
    assert.deepEqual(await page.evaluate(`['#perLabel .cur', '#calTitle .cur', '#daypanel h3'].map(s =>
      document.querySelector(s).textContent.replaceAll('\\u00a0', ' '))`), ['12–18 Jan', 'January 2026', 'Trades on Mon 12 Jan']);
    for (const [direction, expected] of [['back', before], ['forward', after]]) {
      await page.evaluate(`history.${direction}()`);
      await waitFor(page, `${selected} === '${expected.day}'`);
      assert.deepEqual(await reading(page), { ...expected, entries });
    }

    await click('#prevMonth');
    assert.deepEqual(await page.evaluate(`[location.hash, document.querySelector('#calTitle .cur').innerText]`),
      [route(january), 'December 2025']);
    await tap(page, '#dateJump', mobile);
    assert.equal(await page.evaluate(`${field}.value`), january);
    await enter(page);
    await destination(page, january, entries, true);
    await page.evaluate("document.querySelector('#nextMonth').focus()");
    await press(page, 'Tab');
    await focused(page, `[data-day="${january}"]`);
    await tap(page, '#cal [data-day="2026-01-14"]', mobile);
    if (mobile) {
      await waitFor(page, "document.activeElement.matches('#daySheet[open] #sheetTitle')");
      assert.ok(await page.evaluate("document.querySelector('#sheetBody .trow').getClientRects().length"));
      await press(page, 'Escape');
      await waitFor(page, "document.activeElement.dataset.day === '2026-01-14'");
    } else {
      assert.match(await page.evaluate("document.querySelector('#daypanel h3').innerText"), /Wed 14\sJan/);
      assert.ok(await page.evaluate("document.querySelector('#daypanel .trow').getClientRects().length"));
    }
    await destination(page, '2026-01-14', entries + 1, false);

    await click('#deskSeg [data-desk="joel"]');
    await click('#periodSeg [data-period="ytd"]');
    await tap(page, '#dateJump', mobile);
    await edit(page, '2025-12-31');
    await tap(page, go, mobile);
    await destination(page, '2025-12-31', entries + 4, false, 'year', 'joel');
    assert.deepEqual(await page.evaluate('[localStorage.length, sessionStorage.length]'), storage);
  }

  await click('#resultsViews [data-view="curve"]');
  assert.ok(await page.evaluate("!document.querySelector('#dateJump').getClientRects().length"));
  await click('#resultsViews [data-view="summary"]');
  await click('#dateJump');
  assert.equal(await page.evaluate(`${dialog}.open`), true);
  await edit(page, january);
  const before = await reading(page);
  await settle(page, `const { boardSession } = await import('/joe/transport.js');
    boardSession.observe('/joe/results.json', { status: 401 });
    document.querySelector('#dateJump').click();
    ${field}.form.requestSubmit();`);
  assert.ok(await page.evaluate(`document.querySelector('#app').inert && !${dialog}.open`));
  assert.deepEqual(await reading(page), before);
  assert.deepEqual(page.errors, []);
  assert.deepEqual([...new Set(page.requests.map(r => r.method))], ['GET']);
  // Chrome reports the native date field's inline calendar icon as a read.
  const origin = new URL(board.url).origin;
  assert.deepEqual(page.requests.filter(r => !r.url.startsWith('data:image/svg+xml;base64,') && new URL(r.url).origin !== origin), []);
});
