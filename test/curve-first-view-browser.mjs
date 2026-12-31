import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, scenario } from '../scripts/browser/board.mjs';
import { withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { press, startHistoryRun } from '../scripts/browser/history-controls.mjs';
import { controlCentre } from '../scripts/browser/settings-run.mjs';
import { configure, functionalWaits, load, screenshotBytes, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const route = 'results?view=curve&range=week&desk=all&mode=change';
const phone = { width: 390, height: 844, mobile: true }, desktop = { width: 1440, height: 900, mobile: false };
const views = [phone, { ...phone, width: 360 }, { ...phone, width: 430, height: 932 },
  { ...desktop, width: 1024, height: 768 }, desktop];
const amounts = {
  change: 'J +€ 7,40 · Joe −€ 4,31 · Joel +€ 16,71',
  money: 'J € 4.980,02 to € 4.987,42 · Joe € 4.987,77 to € 4.983,46 · Joel € 5.009,59 to € 5.026,30',
};

// Read one painted frame, including the glossary buttons' extended hit areas.
function measure() {
  const one = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const rect = el => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    return { left, right, top, bottom };
  };
  const hit = el => {
    const box = rect(el), after = getComputedStyle(el, '::after');
    const inset = key => parseFloat(after[key]) || 0;
    return { id: el.dataset.lineDesk || el.dataset.term || el.dataset.edge || el.id || el.innerText,
      left: box.left + inset('left'), right: box.right - inset('right'),
      top: box.top + inset('top'), bottom: box.bottom - inset('bottom') };
  };
  const svg = one('#histChart > svg'), nav = one('.bottom-nav');
  // A clipPath has no client rect. Project its plot bounds into the labels' CSS pixels.
  const clip = svg.querySelector('#cl-histChart rect')?.getBBox();
  const at = (x, y) => new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
  const start = clip && at(clip.x, clip.y), end = clip && at(clip.x + clip.width, clip.y + clip.height);
  const labels = all('#histChart > svg text').filter(visible).map(t => ({
    text: t.textContent, size: parseFloat(getComputedStyle(t).fontSize), ...rect(t),
  }));
  const paths = all('#histChart path[stroke^="var(--desk-"]').filter(visible);
  const compare = one('#histCompare'), reserve = one('#histCompareSize');
  return {
    viewport: [innerWidth, innerHeight, scrollY, getComputedStyle(document.documentElement).colorScheme],
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    bar: visible(nav) ? { ...rect(nav), position: getComputedStyle(nav).position } : null,
    layout: {
      tools: all('.hist-tools button').map(hit), legend: rect(one('#histLegend')), keys: all('#histLegend button').map(hit),
      chart: rect(one('#histChart')), mini: rect(one('#histMini')), comparison: rect(compare), controls: hit(one('#histCtl')),
    },
    svg: rect(svg), plot: clip && { left: start.x, right: end.x, top: start.y, bottom: end.y }, labels,
    measure: svg.dataset.measure, range: one('#histRange [aria-pressed=true]')?.dataset.range,
    lines: [...new Set(paths.filter(p => p.getTotalLength() > 0).map(p => p.getAttribute('stroke')))],
    sliders: all('#histMini [role=slider]').filter(visible).map(hit),
    text: compare.innerText.replace(/\s+/g, ' ').trim(),
    readable: visible(compare) && parseFloat(getComputedStyle(compare).fontSize) >= 13.5 &&
      compare.scrollWidth <= compare.clientWidth && compare.scrollHeight <= compare.clientHeight,
    reserve: reserve.textContent && !visible(reserve) && rect(reserve),
    status: one('#histStatus').innerText, retry: one('#histRetry') && hit(one('#histRetry')),
  };
}

const read = (page, action = '') => readAfterPaint(page, action, `(${measure})()`);
const inside = (a, b) => a.top >= b.top && a.bottom <= b.bottom && a.left >= b.left && a.right <= b.right;
const apart = (a, b) => a.top >= b.bottom || a.bottom <= b.top || a.left >= b.right || a.right <= b.left;
const dateLabels = s => s.labels.filter(t => t.top >= s.plot.bottom);
const moneyLabels = s => s.labels.filter(t => t.right <= s.plot.left);

function checkWeek(s, view, theme, mode) {
  const { width, height, mobile } = view;
  const { tools, legend, keys, chart, mini, comparison, controls } = s.layout;
  const bottom = s.bar?.top ?? height;
  const tag = `${width}×${height} ${theme} ${mode}`;
  assert.deepEqual(s.viewport, [width, height, 0, theme]);
  assert.equal(s.bar?.position, mobile ? 'fixed' : undefined);
  if (mobile) assert.equal(s.bar.bottom, height);
  assert.ok(s.overflow <= 0);
  assert.equal(s.range, '1w');
  assert.equal(s.measure, mode);
  assert.deepEqual(s.lines, ['var(--desk-j)', 'var(--desk-joe)', 'var(--desk-joel)']);
  assert.deepEqual(keys.map(k => k.id), ['j', 'joe', 'joel', 'estimate', 'nodata']);
  assert.equal(chart.top - legend.bottom, 8);
  assert.ok(keys.every(k => k.bottom + 4 <= chart.top), tag);
  assert.deepEqual(s.svg, chart);
  assert.ok(inside(chart, { left: 0, top: 0, right: width, bottom: bottom - 4 }), tag);
  assert.ok(mobile ? chart.bottom - chart.top >= 220 : chart.bottom - chart.top === 340);
  assert.ok(inside(s.plot, chart) && s.plot.bottom - s.plot.top >= 180);
  assert.equal(s.plot.left - chart.left, 64);
  assert.equal(chart.right - s.plot.right, 14);
  const dates = dateLabels(s), money = moneyLabels(s);
  assert.ok(dates.filter(t => /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+$/.test(t.text)).length >= 2 && money.length >= 2, tag);
  assert.ok(dates.every(t => t.left >= s.plot.left && t.right <= s.plot.right && t.bottom < bottom), tag);
  assert.ok(s.labels.every(t => inside(t, chart) && t.bottom > t.top && t.right > t.left && t.size >= 10.5), tag);
  for (const [ticks, axis] of [[dates, 'left'], [money, 'top']]) {
    const coords = ticks.map(t => t[axis]).sort((a, b) => a - b);
    assert.ok(coords.slice(1).every((v, i) => v - coords[i] >= 55.8), tag);
  }
  assert.equal(mini.top - chart.bottom, 8);
  assert.equal(comparison.top - mini.bottom, 4);
  assert.ok(s.readable && controls.top >= comparison.bottom, tag);
  assert.deepEqual(s.reserve, comparison);
  assert.match(s.text, /5 days with continuous data, from Thu 8 Oct, 20:00:/);
  assert.equal(s.text.split(': ').at(-1), amounts[mode]);
  if (mobile) {
    // The grips sit above the strip. Only the exposed middle counts for the window.
    const [win, from, to] = s.sliders;
    const middle = { ...win, left: Math.max(win.left, from.right), right: Math.min(win.right, to.left) };
    const targets = [...tools, ...keys, from, middle, to, controls];
    for (const [i, r] of targets.entries()) {
      assert.ok(r.left >= 0 && r.right <= width && r.right - r.left >= 44 && r.bottom - r.top >= 44, JSON.stringify(r));
      assert.ok(targets.slice(i + 1).every(b => apart(r, b)), JSON.stringify(r));
    }
  }
}

async function activate(page, selector, mobile) {
  const at = await controlCentre(page, selector, false);
  if (mobile) {
    await withCleanup(() => page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }),
      () => page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }), 'Curve tap failed');
    await waitFor(page, "!document.querySelector('.seg button:active')");
  } else {
    const mouse = type => page.s('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    await withCleanup(() => mouse('mousePressed'), () => mouse('mouseReleased'), 'Curve click failed');
  }
}

async function capture(page, name) {
  if (!process.env.JOED_QA_DIR) return;
  // Capture the current viewport so the fixed bar stays in the picture.
  const { data } = await page.s('Page.captureScreenshot', { format: 'png' });
  await mkdir(process.env.JOED_QA_DIR, { recursive: true });
  await writeFile(join(process.env.JOED_QA_DIR, name + '.png'), screenshotBytes(data));
}

async function switches(page, view, theme) {
  const first = await read(page);
  checkWeek(first, view, theme, 'change');
  await capture(page, `curve-${view.width}-${theme}`);
  const change = async selector => {
    await activate(page, '#resultsCurve ' + selector, view.mobile);
    const next = await read(page);
    assert.deepEqual(next.layout, first.layout, `${view.width} ${theme} after ${selector}`);
    assert.ok(next.viewport[2] === 0 && next.overflow <= 0 && next.readable);
    return next;
  };
  checkWeek(await change('[data-measure="money"]'), view, theme, 'money');
  const single = await change('[data-hdesk="j"]');
  assert.deepEqual(single.lines, ['var(--desk-j)']);
  assert.equal(single.text, 'Showing J only. Choose All desks to compare.');
  const none = await change('[data-line-desk="j"]');
  assert.deepEqual(none.lines, []);
  assert.equal(none.text, 'No desks selected. Choose All desks to compare.');
  const emptyChange = await change('[data-measure="change"]');
  assert.equal(emptyChange.measure, 'change');
  assert.equal(emptyChange.text, none.text);
  await change('[data-hdesk="all"]');
  await change('[data-measure="money"]');
  for (const range of ['1d', '1m', 'ytd', 'all', '1w']) {
    assert.equal((await change(`[data-range="${range}"]`)).range, range);
  }
  checkWeek(await change('[data-measure="change"]'), view, theme, 'change');
}

async function keyboard(page, view) {
  await page.evaluate("document.querySelector('#histRange [data-range=all]').focus()");
  for (const id of ['j', 'joe', 'joel', 'estimate', 'nodata', 'histChart', 'histWin', 'from', 'to', 'histCtl']) {
    await press(page, 'Tab');
    const focus = await readAfterPaint(page, '', `(() => {
      const el = document.activeElement, r = el.getBoundingClientRect(), style = getComputedStyle(el);
      const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      const bar = document.querySelector('.bottom-nav').getBoundingClientRect();
      return { id: el.dataset.lineDesk || el.dataset.term || el.dataset.edge || el.id,
        visible: el.matches(':focus-visible') && style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 2 &&
          r.top - ring >= document.querySelector('.top').getBoundingClientRect().bottom && r.bottom + ring <= (bar.top || innerHeight) &&
          r.left >= ring && r.right + ring <= innerWidth && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
        help: document.querySelector('#tip.on b')?.textContent };
    })()`);
    assert.equal(focus.id, id);
    assert.ok(focus.visible, id);
    if (id === 'estimate' || id === 'nodata') assert.equal(focus.help, id === 'estimate' ? 'Estimated gap' : 'No data');
    if (id === 'histChart') {
      await press(page, 'End');
      const [tip, live] = await readAfterPaint(page, '', `[
        document.querySelector('#histTip.on')?.innerText, document.querySelector('#histLive').textContent
      ]`);
      assert.ok(tip && tip === live);
      await capture(page, 'inspect-' + view.width);
      await press(page, 'Escape');
    }
    if (id === 'histWin') await capture(page, 'overview-' + view.width);
  }
  await activate(page, '#histCtl', view.mobile);
  assert.ok(await readAfterPaint(page, '', `(() => {
    const pop = document.querySelector('#histControls'), r = pop.getBoundingClientRect();
    return !pop.hidden && r.left >= 0 && r.right <= innerWidth && pop.scrollWidth <= pop.clientWidth &&
      r.top >= document.querySelector('.top').getBoundingClientRect().bottom && r.bottom <= document.querySelector('#histCtl').getBoundingClientRect().top;
  })()`));
  await capture(page, 'controls-' + view.width);
  await press(page, 'Escape');
  assert.ok(await page.evaluate("document.querySelector('#histControls').hidden && document.activeElement.id === 'histCtl'"));
  await capture(page, 'comparison-' + view.width);
}

// Fail just one feed after a good read. The warning and Retry must fit before the retained plot.
async function retry(browser, page, board, view) {
  const fresh = await read(page);
  const fail = m => {
    if (m.method === 'Fetch.requestPaused' && page.owns(m.sessionId)) {
      return browser.send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 503 }, m.sessionId);
    }
  };
  browser.on(fail);
  await withCleanup(async () => {
    await page.setFetch([{ urlPattern: board.url + 'history.json' }], { strict: true });
    await page.evaluate("window.__joedesk.refresh('history')");
    const s = await read(page);
    assert.match(s.status, /Showing the last good history/);
    assert.deepEqual(s.layout, fresh.layout, `${view.width} after a failed history refresh`);
    assert.deepEqual(dateLabels(s), dateLabels(fresh));
    assert.deepEqual(s.lines, fresh.lines);
    assert.ok(moneyLabels(s).length >= 2, 'Retry leaves room for the retained plot’s scale');
    assert.ok(inside(s.retry, s.layout.chart) && s.retry.bottom < s.plot.top);
    if (view.mobile) assert.ok(s.retry.bottom - s.retry.top >= 44 && s.retry.right - s.retry.left >= 44);
    await capture(page, 'retry-' + view.width);
  }, async () => {
    try { await page.setFetch(null, { strict: true }); }
    finally { browser.off(fail); }
  }, 'History error and route cleanup failed');
  await activate(page, '#histRetry', view.mobile);
  await waitFor(page, "document.querySelector('#histStatus:empty') && document.querySelector('#histChart > svg')");
  const recovered = await read(page);
  assert.deepEqual(recovered.layout, fresh.layout, `${view.width} after Retry`);
  checkWeek(recovered, view, 'dark', 'change');
}

test('Curve shows the Week plot and dates first and keeps controls steady on one loopback board', async t => {
  const { browser, board } = await startHistoryRun(t, scenario());
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await page.s('Emulation.setFocusEmulationEnabled', { enabled: true });
  await configure(page, phone, 'light');
  await withFixtureClock(page, () => load(page, board.url, route, { direct: true }));
  for (const view of views) for (const theme of ['light', 'dark']) {
    await configure(page, view, theme);
    await switches(page, view, theme);
  }
  // Finish the top-of-page measurements before Tab can scroll to the overview.
  for (const view of [desktop, phone]) {
    await configure(page, view, 'dark');
    await retry(browser, page, board, view);
    await keyboard(page, view);
  }
  // On a shorter phone scroll down to read the wrapped balances below the strip.
  await configure(page, { ...phone, width: 360, height: 640 }, 'light');
  const short = await read(page, `
    document.querySelector('#histMeasure [data-measure=money]').click();
    document.querySelector('#histCompare').scrollIntoView({ block: 'center', behavior: 'instant' });
  `);
  assert.ok(short.viewport[2] > 0 && short.layout.chart.bottom - short.layout.chart.top >= 220);
  assert.ok(short.layout.comparison.top > 0 && short.layout.comparison.bottom < short.bar.top);
  assert.ok(short.overflow <= 0 && short.readable);
  assert.equal(short.text.split(': ').at(-1), amounts.money);
  await capture(page, 'comparison-360');
  assert.deepEqual(page.errors, []);
  assert.equal(page.routing.errors, 0);
  const favicon = new URL('/favicon.ico', board.url).href;
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || !(r.url.startsWith(board.url) || r.url === favicon)), []);
});
