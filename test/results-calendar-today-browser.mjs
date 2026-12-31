// One synthetic board and one New York browser. Only the fixture writer posts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { press } from '../scripts/browser/history-controls.mjs';
import { designResults, startResultsTest } from '../scripts/browser/results.mjs';
import { controlCentre } from '../scripts/browser/settings-run.mjs';
import { configure, load, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const viewport = width => ({ width, height: width < 700 ? 844 : 900, mobile: width < 700 });
const today = '2026-10-14', january = '2026-01-12', yesterday = '2026-10-13';
const route = (date, period = 'week', desk = 'joe') => `#results?period=${period}&date=${date}&desk=${desk}`;
const selected = `document.querySelector('#cal [aria-pressed="true"]')?.dataset.day`;
const field = `document.querySelector('#viennaDate')`, dialog = `document.querySelector('#dateJumpDialog')`;
const storage = page => page.evaluate('[localStorage.length, sessionStorage.length]');
const address = page => page.evaluate(`[location.hash, history.length, ${selected}]`);

async function tap(page, selector, mobile) {
  const point = await controlCentre(page, selector);
  if (mobile) {
    await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await page.s('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
  }
  await settle(page);
}

async function enter(page) {
  const key = { code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13 };
  await withCleanup(() => page.s('Input.dispatchKeyEvent', { ...key, type: 'keyDown', text: '\r' }),
    () => page.s('Input.dispatchKeyEvent', { ...key, type: 'keyUp' }), 'Enter press and release failed');
}

async function focused(page, selector, keyboard = false) {
  assert.ok(await page.evaluate(`(() => {
    const el = document.activeElement, r = el.getBoundingClientRect();
    return el.matches('${selector}') && (!${keyboard} || (el.matches(':focus-visible') && getComputedStyle(el).outlineStyle === 'solid')) &&
      [r.top + 1, r.bottom - 1].every(y => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
  })()`), `unobscured focus on ${selector}`);
}

// Compare page coordinates across navigation and viewport coordinates in the modal.
function geometry(mobile) {
  const root = document.documentElement, dialog = document.querySelector('#dateJumpDialog');
  const heading = document.querySelector('#calToday').closest('.sec-h');
  const controls = dialog.open ? ['#dateJumpDialog', '#viennaDate', '#dateJumpError', '#dateJumpDialog .quiet', '#dateJumpDialog .primary']
    : ['#calToday', '#dateJump', '#prevMonth', '#nextMonth', '#cal'];
  const boxes = {}, faults = [];
  for (const selector of controls) {
    const r = document.querySelector(selector).getBoundingClientRect();
    boxes[selector] = [r.left, r.top + (dialog.open ? 0 : scrollY), r.width, r.height];
  }
  if (root.scrollWidth > root.clientWidth) faults.push('page overflow');
  if (dialog.open) {
    const error = document.querySelector('#dateJumpError');
    if (error.clientHeight !== parseFloat(getComputedStyle(error).lineHeight)) faults.push('expected one alert line');
  } else {
    const h = heading.querySelector('h2').getBoundingClientRect(), [x, y, w] = boxes['#calToday'];
    if (h.right > x || x + w > boxes['#dateJump'][0] || y !== boxes['#dateJump'][1] || h.top + scrollY < y) faults.push('heading overlap');
  }
  const nodes = dialog.open ? [dialog, ...dialog.querySelectorAll('h2,label,span,input,button,p,.dlg-b')]
    : [...heading.querySelectorAll('h2,.sub,button'), ...document.querySelectorAll('#prevMonth,#nextMonth,#calTitle,#cal button')];
  for (const el of nodes) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.left < 0 || r.right > innerWidth || el.scrollWidth > el.clientWidth + 1 ||
        el.scrollHeight > el.clientHeight + 1 || (dialog.open && (r.top < 0 || r.bottom > innerHeight)) ||
        (mobile && el.matches('button,input') && (r.width < 44 || r.height < 44))) {
      faults.push([el.id || el.outerHTML.slice(0, 60), r.width, r.height, el.scrollWidth, el.scrollHeight]);
    }
  }
  return { boxes, faults };
}

async function layout(page, view) {
  const { boxes, faults } = await page.evaluate(`(${geometry})(${view.mobile})`);
  assert.deepEqual(faults, [], `${view.width}px targets, heading and clipping`);
  return boxes;
}

async function selection(page, date, entries, period = 'week', desk = 'joe', boardDay = today) {
  await waitFor(page, `${selected} === '${date}'`);
  assert.deepEqual(await address(page), [route(date, period, desk), entries, date]);
  assert.deepEqual(await page.evaluate(`[
    document.querySelector('#periodSeg [aria-pressed="true"]').dataset.period,
    document.querySelector('#deskSeg [aria-pressed="true"]').dataset.desk,
    [...document.querySelectorAll('#cal button:enabled')].filter(el => el.tabIndex >= 0).map(el => el.dataset.day),
    !!document.querySelector('dialog[open]'), document.querySelector('#calToday').disabled,
    getComputedStyle(document.querySelector('#calToday')).visibility]`),
  [period === 'year' ? 'ytd' : period, desk, [date], false, date === boardDay, date === boardDay ? 'hidden' : 'visible']);
}

const edit = (page, value) => page.evaluate(`(() => {
  const input = ${field};
  input.value = '${value}';
  input.dispatchEvent(new Event('input', { bubbles: true }));
})()`);

test('Summary Today restores the board day in one step and date errors keep the controls still', async t => {
  const { page, board, record, click } = await startResultsTest(t, viewport(390));
  const full = designResults(board.clock(), { trackingStart: '2025-12-01' });
  delete full.receivedAt;
  let seq = full.seq;
  const refresh = async payload => {
    await board.pushResults({ ...payload, seq: ++seq });
    await settle(page, 'await window.__joedesk.refresh("results")');
  };
  for (const width of [390, 360, 430, 1024, 1440]) for (const theme of ['light', 'dark']) {
    const view = viewport(width), { mobile } = view, name = `${width}-${theme}`;
    await configure(page, view, theme);
    await load(page, board.url, route(january).slice(1));
    await page.s('Page.resetNavigationHistory');
    const entries = await page.evaluate('history.length'), saved = await storage(page);
    if (name === '390-light') {
      await page.evaluate("document.querySelector('#calToday').click()");
      assert.deepEqual(await page.evaluate(`[location.hash, history.length, document.querySelector('#calToday').disabled,
        document.querySelector('#dateJump').disabled, ${selected}]`), [route(january), entries, true, true, today]);
      await refresh(full);
    }
    await selection(page, january, entries);
    assert.deepEqual(await page.evaluate(`[innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme,
      getComputedStyle(document.querySelector('#cal')).gridTemplateColumns.split(' ').length,
      document.querySelector('#calTitle .cur').innerText, document.querySelector('#calToday').innerText]`),
    [width, view.height, theme, width === 360 ? 3 : mobile ? 7 : 8, 'January 2026', 'Today'], name);
    const positions = await layout(page, view);
    await tap(page, '#calToday', mobile);
    await selection(page, today, entries + 1);
    await focused(page, '.today[data-day="2026-10-14"]');
    assert.equal(await page.evaluate("document.querySelector('#calTitle .cur').innerText"), 'October 2026');
    assert.deepEqual(await layout(page, view), positions, `${name} hidden Today preserves positions`);
    for (const [direction, date] of [['back', january], ['forward', today]]) {
      await page.evaluate(`history.${direction}()`);
      await selection(page, date, entries + 1);
    }

    await tap(page, '#prevMonth', mobile);
    assert.deepEqual(await page.evaluate(`[location.hash, history.length, document.querySelector('#calTitle .cur').innerText,
      !!document.querySelector('#calToday:enabled'), !!${selected}]`), [route(today), entries + 1, 'September 2026', true, false]);
    assert.deepEqual(await layout(page, view), positions);
    await page.evaluate("document.querySelector('#prevMonth').focus()");
    await press(page, 'Tab', 8);
    await focused(page, '#dateJump', true);
    await press(page, 'Tab', 8);
    await focused(page, '#calToday', true);
    await enter(page);
    await selection(page, today, entries + 1);
    await focused(page, '.today[data-day="2026-10-14"]', true);

    await tap(page, '#dateJump', mobile);
    await focused(page, '#viennaDate');
    const before = await layout(page, view);
    await edit(page, '2025-07-31');
    await tap(page, '#dateJumpDialog [type="submit"]', mobile);
    await focused(page, '#viennaDate');
    assert.deepEqual(await page.evaluate(`[${field}.value, ${field}.getAttribute('aria-invalid'),
      ${field}.getAttribute('aria-describedby'), document.querySelector('#dateJumpError[role="alert"]').innerText.replaceAll('\\u00a0',' ')]`),
    ['2025-07-31', 'true', 'dateJumpRange dateJumpError', 'Choose 1 Aug 2025 or later.']);
    assert.deepEqual(await layout(page, view), before, `${name} one-line validation`);
    if (name === '390-light') {
      await refresh(record);
      assert.deepEqual(await page.evaluate(`[${field}.min, ${field}.value]`), ['2026-08-01', '2025-07-31']);
      assert.match(await page.evaluate("document.querySelector('#dateJumpError').innerText"), /Aug 2026/);
      assert.deepEqual(await layout(page, view), before);
      await edit(page, january);
      await enter(page);
      await refresh(full);
      assert.deepEqual(await page.evaluate(`[${field}.value, ${field}.min, ${field}.hasAttribute('aria-invalid')]`), [january, '2025-08-01', false]);
    }
    if (name === '360-light') {
      assert.ok(await page.evaluate(`(() => {
        const body = ${dialog}.querySelector('.dlg-b'), error = document.querySelector('#dateJumpError');
        error.textContent = error.textContent.repeat(100);
        body.scrollTop = body.scrollHeight;
        return body.scrollTop > 0 && body.scrollWidth === body.clientWidth &&
          error.getBoundingClientRect().bottom <= body.getBoundingClientRect().bottom;
      })()`), 'a longer alert can wrap and scroll');
    }
    if (theme === 'light') await press(page, 'Escape');
    else await tap(page, '#dateJumpDialog [type="button"]', mobile);
    await focused(page, '#dateJump');
    await selection(page, today, entries + 1);

    await tap(page, `#cal [data-day="${yesterday}"]`, mobile);
    if (mobile) {
      await waitFor(page, "document.activeElement.matches('#daySheet[open] #sheetTitle')");
      await press(page, 'Escape');
      await waitFor(page, `document.activeElement.dataset.day === '${yesterday}'`);
    } else assert.match(await page.evaluate("document.querySelector('#daypanel h3').innerText"), /Tue 13\sOct/);
    await selection(page, yesterday, entries + 2);
    assert.deepEqual(await storage(page), saved);
  }

  // Model an address change before the shell receives hashchange. Setting
  // location.hash directly would let Chrome deliver popstate synchronously.
  const year = route('2025-12-31', 'year', 'joel');
  const entries = await page.evaluate('history.length'), saved = await storage(page);
  await page.evaluate(`history.replaceState(history.state, '', '${year}'); document.querySelector('#calToday').click()`);
  assert.deepEqual(await address(page), [year, entries, yesterday]);
  await settle(page, "dispatchEvent(new HashChangeEvent('hashchange'))");
  await selection(page, '2025-12-31', entries, 'year', 'joel');
  await tap(page, '#calToday', false);
  await selection(page, today, entries + 1, 'year', 'joel');
  await click('#periodSeg [data-period="all"]');
  await tap(page, '#dateJump', false);
  await edit(page, january);
  await enter(page);
  await selection(page, january, entries + 3, 'all', 'joel');
  await focused(page, `[data-day="${january}"]`, true);
  await page.evaluate(`document.querySelector('#resultsSummary').inert = true;
    document.querySelector('#calToday').click();
    document.querySelector('#resultsSummary').inert = false`);
  assert.deepEqual(await address(page), [route(january, 'all', 'joel'), entries + 3, january]);
  await click('#resultsViews [data-view="curve"]');
  const curve = await address(page);
  await page.evaluate("document.querySelector('#calToday').click()");
  assert.deepEqual(await address(page), curve);
  await click('#resultsViews [data-view="summary"]');
  await tap(page, '#calToday', false);
  await selection(page, today, entries + 6, 'all', 'joel');
  board.setNow('2026-10-14T22:05:00.000Z');
  await settle(page, 'await window.__joedesk.refresh("state")');
  await selection(page, '2026-10-15', entries + 6, 'all', 'joel', '2026-10-15');

  // Browsing pauses following. Return after another clock change, with the
  // last row of the agenda below the fold and New York still a day behind.
  await click('#prevMonth');
  await configure(page, viewport(360), 'dark');
  board.setNow('2026-10-30T23:05:00.000Z');
  await settle(page, 'await window.__joedesk.refresh("state")');
  assert.deepEqual(await page.evaluate(`[Intl.DateTimeFormat().resolvedOptions().timeZone,
    new Date('${board.clock()}').getDate(), location.hash, document.querySelector('#calTitle .cur').innerText]`),
  ['America/New_York', 30, route('2026-10-15', 'all', 'joel'), 'September 2026']);
  await tap(page, '#calToday', true);
  await selection(page, '2026-10-31', entries + 7, 'all', 'joel', '2026-10-31');
  await focused(page, '.today[data-day="2026-10-31"]');
  assert.deepEqual(await storage(page), saved);

  await click('#prevMonth');
  const frozen = await address(page);
  await settle(page, `const { boardSession } = await import('/joe/transport.js');
    boardSession.observe('/joe/results.json', { status: 401 });
    document.querySelector('#calToday').click()`);
  assert.ok(await page.evaluate("document.querySelector('#app').inert && !document.querySelector('dialog[open]')"));
  assert.deepEqual(await address(page), frozen);
  assert.deepEqual(page.errors, []);
  assert.deepEqual([...new Set(page.requests.map(r => r.method))], ['GET']);
  const origin = new URL(board.url).origin;
  assert.deepEqual(page.requests.filter(r => !r.url.startsWith('data:image/svg+xml;base64,') && new URL(r.url).origin !== origin), []);
});
