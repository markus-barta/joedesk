import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, scenario } from '../scripts/browser/board.mjs';
import { withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { press, startHistoryRun } from '../scripts/browser/history-controls.mjs';
import { controlCentre } from '../scripts/browser/settings-run.mjs';
import { configure, functionalWaits, load, screenshot, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const phone = { width: 390, height: 844, mobile: true }, desktop = { width: 1440, height: 900, mobile: false };
const labels = { j: 'J', joe: 'Joe', joel: 'Joel' };
// Week compares the continuous stretch after the Oct 8 outage in scenario().
const amounts = {
  change: { j: '+€ 7,40', joe: '−€ 4,31', joel: '+€ 16,71' },
  money: { j: '€ 4.980,02 to € 4.987,42', joe: '€ 4.987,77 to € 4.983,46', joel: '€ 5.009,59 to € 5.026,30' },
};

async function click(page, selector, touch, modifiers = 0) {
  const at = await controlCentre(page, selector);
  if (touch) {
    await withCleanup(() => page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }),
      () => page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }), 'Legend tap failed');
    // Chrome can retain the segmented control's half-pixel :active press after touchEnd.
    await waitFor(page, "!document.querySelector('.seg button:active')");
  } else {
    const mouse = type => page.s('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1, modifiers });
    await withCleanup(() => mouse('mousePressed'), () => mouse('mouseReleased'), 'Legend click failed');
  }
}

async function activate(page, code) {
  const key = code === 'Space' ? { key: ' ', code, windowsVirtualKeyCode: 32 } : { key: 'Enter', code, windowsVirtualKeyCode: 13 };
  await withCleanup(() => page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...key, text: code === 'Space' ? ' ' : '\r' }),
    () => page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...key }), 'Legend key failed');
}

// Read each painted state together, including the terms' extended hit areas.
function curveState() {
  const one = selector => document.querySelector(selector), all = selector => [...document.querySelectorAll(selector)];
  const pressed = (selector, key) => all(selector + ' [aria-pressed=true]').map(b => b.dataset[key]);
  const boxes = all('#histLegend button').map(el => {
    const r = el.getBoundingClientRect(), after = getComputedStyle(el, '::after');
    const inset = k => parseFloat(after[k]) || 0;
    return { left: r.left + inset('left'), right: r.right - inset('right'), top: r.top + inset('top'), bottom: r.bottom - inset('bottom') };
  });
  const fits = boxes.every((r, i) => r.left >= 0 && r.right <= innerWidth && r.bottom <= one('#histCompare').getBoundingClientRect().top &&
    (innerWidth > 700 || (r.right - r.left >= 44 && r.bottom - r.top >= 44)) &&
    boxes.slice(i + 1).every(b => b.top >= r.bottom || b.bottom <= r.top || b.left >= r.right || b.right <= r.left));
  const geometry = all('#histDesks button, #histRange button, #histLegend button, #histCompare, #histChart, #histMini').map(el => {
    const r = el.getBoundingClientRect();
    return [r.left, r.top + scrollY, r.width, r.height];
  });
  const svg = one('#histChart > svg'), chart = one('#histChart');
  const paths = [...svg.querySelectorAll('path[stroke^="var(--desk-"]')];
  const keys = all('#histLegend button[aria-pressed]').map(b => {
    const swatch = b.querySelector('line'), cue = b.querySelector('use');
    return [b.innerText.trim(), b.getAttribute('aria-pressed'), cue.getAttribute('href'),
      swatch.getAttribute('stroke'), b.checkVisibility() && cue.getBBox().width > 0 && swatch.getBBox().width > 0];
  });
  return {
    hash: location.hash, entries: history.length, view: pressed('#resultsViews', 'view'), desks: pressed('#histDesks', 'hdesk'),
    legend: keys, range: pressed('#histRange', 'range'), measure: pressed('#histMeasure', 'measure'), drawn: svg.dataset.measure,
    follow: one('#histFollow').getAttribute('aria-pressed'), bounds: [svg.dataset.x0, svg.dataset.x1],
    label: chart.getAttribute('aria-label'), lines: [...new Set(paths.map(p => p.getAttribute('stroke')))],
    drawnLines: paths.every(p => {
      const style = getComputedStyle(p);
      return p.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && p.getTotalLength() > 0 &&
        style.stroke !== 'none' && parseFloat(style.strokeWidth) > 0 && Number(style.strokeOpacity) > 0;
    }),
    gaps: svg.querySelectorAll('[data-gap]').length, estimates: svg.querySelectorAll('[data-estimate]').length,
    compare: one('#histCompare').textContent.replace(/\s+/g, ' ').trim(),
    size: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
    fits: fits && document.documentElement.scrollWidth <= document.documentElement.clientWidth, boxes, geometry,
    live: one('#histLive').textContent, tip: one('#histTip.on')?.innerText ?? '',
  };
}

async function selection(page, desk, mode, before) {
  const s = await readAfterPaint(page, '', `(${curveState})()`);
  const ids = desk === 'all' ? Object.keys(labels) : desk === 'none' ? [] : desk.split(',');
  assert.equal(s.hash, `#results?view=curve&range=week&desk=${desk}&mode=${mode}`);
  assert.deepEqual(s.view, ['curve']);
  assert.deepEqual(s.desks, desk === 'all' ? ['all'] : ids);
  assert.deepEqual(s.legend, Object.entries(labels).map(([id, name]) =>
    [name, String(ids.includes(id)), ids.includes(id) ? '#i-ok' : '#i-ring', `var(--desk-${id})`, true]));
  assert.deepEqual(s.range, ['1w']);
  assert.deepEqual(s.measure, [mode]);
  assert.equal(s.drawn, mode);
  assert.equal(s.follow, 'true');
  assert.deepEqual(s.lines, ids.map(id => `var(--desk-${id})`));
  assert.ok(s.drawnLines);
  assert.equal(s.gaps, ids.length ? 1 : 0);
  assert.equal(s.estimates, ids.length);
  assert.ok(s.label.endsWith(ids.length ? `Showing ${ids.map(id => labels[id]).join(', ')}.` : 'No desks selected.'), s.label);
  if (ids.length > 1) {
    assert.equal(s.compare.split(': ').at(-1), ids.map(id => labels[id] + ' ' + amounts[mode][id]).join(' · '));
  } else assert.equal(s.compare, (ids.length ? `Showing ${labels[desk]} only.` : 'No desks selected.') + ' Choose All desks to compare.');
  assert.ok(s.fits, JSON.stringify(s.boxes));
  assert.equal(s.live, '');
  assert.equal(s.tip, '');
  if (before) {
    assert.equal(s.entries, before.entries, 'replace the address in place');
    assert.deepEqual(s.bounds, before.bounds);
    assert.deepEqual(s.geometry, before.geometry, 'steady controls, legend, comparison and chart');
  }
  return s;
}

async function focus(page, target) {
  const state = await page.evaluate(`(() => {
    const el = document.activeElement, style = getComputedStyle(el);
    return [el.dataset.lineDesk || el.dataset.term || el.id, el.matches(':focus-visible'), style.outlineStyle, parseFloat(style.outlineWidth)];
  })()`);
  assert.deepEqual(state, [target, true, 'solid', 2]);
}

async function tabToChart(page, mode) {
  for (const [id, title] of [['estimate', 'Estimated gap'], ['nodata', 'No data']]) {
    await press(page, 'Tab');
    await focus(page, id);
    assert.equal(await page.evaluate("document.querySelector('#tip.on b')?.textContent"), title);
  }
  await press(page, 'Tab');
  await focus(page, 'histChart');
  await press(page, 'End');
  const { live, tip } = await readAfterPaint(page, '', `(${curveState})()`);
  assert.equal(tip, live);
  assert.deepEqual(live.match(/^(?:J|Joe|Joel)\b/gm), ['J', 'Joel']);
  assert.equal(live.includes('Change since'), mode === 'change');
}

// Only the view, desk and range buttons are shared between the two layouts.
async function switchViews(page, tap) {
  const positions = () => readAfterPaint(page, '', `[...document.querySelectorAll(
    '#resultsViews button, #deskSeg button, #periodSeg button, #histDesks button, #histRange button'
  )].filter(b => b.checkVisibility()).map(b => {
    const r = b.getBoundingClientRect();
    return [b.innerText, r.left, r.top + scrollY, r.width, r.height];
  })`);
  const before = await positions();
  await tap('#resultsViews [data-view=summary]');
  assert.deepEqual(await positions(), before);
  assert.equal(await page.evaluate("document.querySelector('#resultsSummary').hidden"), false);
  await tap('#resultsViews [data-view=curve]');
  assert.deepEqual(await positions(), before);
}

async function pairLayouts(page, view) {
  for (const width of view.mobile ? [390, 430] : [1440, 1024]) for (const theme of ['light', 'dark']) {
    const viewport = { ...view, width };
    await configure(page, viewport, theme);
    const state = await selection(page, 'j,joel', 'money');
    assert.deepEqual(state.size, [width, view.height, theme]);
    for (const mode of ['change', 'money']) {
      await click(page, `#histMeasure [data-measure=${mode}]`, view.mobile);
      await selection(page, 'j,joel', mode, state);
      if (process.env.JOED_QA_DIR) await screenshot(page, viewport,
        join(process.env.JOED_QA_DIR, `legend-${width}-${theme}-${mode}.png`), { selector: '#scr-results' });
    }
  }
}

test('Curve line keys follow touch, mouse, keyboard, picker, address and refresh on one loopback board', async t => {
  const { browser, board } = await startHistoryRun(t, scenario());
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await page.s('Emulation.setFocusEmulationEnabled', { enabled: true });
  await configure(page, phone, 'light');
  await withFixtureClock(page, () => load(page, board.url, 'results?view=curve&range=week&desk=joel,j&mode=change', { direct: true }));
  const loaded = page.requests.length;
  for (const view of [phone, desktop]) {
    const tap = (selector, modifiers) => click(page, selector, view.mobile, modifiers);
    const mode = view.mobile ? 'change' : 'money';
    const baseline = await selection(page, 'j,joel', mode);
    const check = desk => selection(page, desk, mode, baseline);
    await tap('#histDesks [data-hdesk=all]');
    await check('all');
    await tap('#histLegend [data-line-desk=joe]');
    await check('j,joel');
    await tap('#histLegend [data-line-desk=joe]');
    await check('all');
    await tap('#histDesks [data-hdesk=j]');
    await check('j');
    await page.evaluate("document.querySelector('#histRange [data-range=all]').focus()");
    for (const id of Object.keys(labels)) {
      await press(page, 'Tab');
      await focus(page, id);
    }
    await activate(page, view.mobile ? 'Space' : 'Enter');
    await check('j,joel');
    await focus(page, 'joel');
    if (view.mobile) {
      const start = page.requests.length;
      await page.evaluate("window.__joedesk.refresh('history')");
      await check('j,joel');
      await focus(page, 'joel');
      assert.ok(page.requests.slice(start).some(r => r.url === board.url + 'history.json'));
    }
    if (process.env.JOED_QA_DIR) await screenshot(page, view,
      join(process.env.JOED_QA_DIR, `focus-${view.width}.png`), { selector: '#scr-results' });
    await tabToChart(page, mode);
    await tap('#histLegend [data-line-desk=j]');
    await check('joel');
    await tap('#histLegend [data-line-desk=joel]');
    await check('none');
    await tap('#histDesks [data-hdesk=all]');
    await check('all');
    if (view.mobile) {
      await tap('#histLegend [data-line-desk=joe]');
      await tap('#histMeasure [data-measure=money]');
      await selection(page, 'j,joel', 'money', baseline);
    } else {
      await tap('#histDesks [data-hdesk=joel]');
      await check('joel');
      await tap('#histDesks [data-hdesk=j]', 8); // Shift adds J to Joel.
      await check('j,joel');
      await tap('#histDesks [data-hdesk=joe]', 2); // Ctrl
      await check('all');
      await tap('#histDesks [data-hdesk=joe]', 4); // Meta
      await check('j,joel');
    }
    await switchViews(page, tap);
    const back = await selection(page, 'j,joel', 'money');
    assert.deepEqual(back.geometry, baseline.geometry);
    await pairLayouts(page, view);
    if (view.mobile) {
      await configure(page, desktop, 'dark');
      await settle(page);
    }
  }
  assert.deepEqual(page.errors, []);
  const favicon = new URL('/favicon.ico', board.url).href;
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || !(r.url.startsWith(board.url) || r.url === favicon)), []);
  assert.deepEqual(page.requests.slice(loaded).filter(r => !/\/(?:state|history|history-continuity|results|fleet-config|board-settings|account-history)\.json$/.test(r.url)), []);
});
