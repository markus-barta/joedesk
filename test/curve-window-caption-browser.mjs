import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, scenario } from '../scripts/browser/board.mjs';
import { withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { press, startHistoryRun } from '../scripts/browser/history-controls.mjs';
import { configure, functionalWaits, load, screenshotBytes, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const route = 'results?view=curve&range=day&desk=j&mode=money';
const views = [[390, 844], [430, 932], [360, 844], [1024, 768], [1440, 900]]
  .map(([width, height]) => ({ width, height, mobile: width < 700 }));
const narrow = views.find(view => view.width === 360), desktop = views.at(-1);
const chart = '#histChart', day = '#histRange [data-range="1d"]', follow = '#histFollow';
const j = '#histDesks [data-hdesk=j]', all = '#histDesks [data-hdesk=all]', joe = '#histLegend [data-line-desk=joe]';
const retired = [true, 'hidden', '1'];
const click = selector => `document.querySelector('${selector}').click()`;
const focus = selector => `document.querySelector('${selector}').focus({ preventScroll: true })`;

// Read the chart and its controls in the same paint, in document coordinates.
function measure() {
  const one = selector => document.querySelector(selector);
  const box = el => {
    const r = el.getBoundingClientRect();
    return [r.left, r.top + scrollY, r.width, r.height];
  };
  const geometry = Object.fromEntries(['#histChart', '#histMini', '#histCompare', '.hist-foot', '#histHint',
    '#histCtl'].map(sel => [sel, box(one(sel))]));
  const hint = one('#histHint'), svg = one('#histChart > svg'), caption = one('#histWindowCaption');
  const plain = text => text.replace(/\s+/g, ' ').trim();
  // Composite the CSS colours over the card, segment and button backgrounds.
  const rgba = value => value.match(/[\d.]+/g).map(Number);
  const over = ([r, g, b, a = 1], bg) => [r, g, b].map((c, i) => c * a + bg[i] * (1 - a));
  const background = el => el ? over(rgba(getComputedStyle(el).backgroundColor), background(el.parentElement)) : [0, 0, 0];
  const luminance = rgb => rgb.map(c => c / 255).reduce((sum, c, i) =>
    sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), 0);
  const contrast = (el, color, opacity = 1) => {
    const bg = background(el), a = luminance(bg), b = luminance(over([...rgba(color), opacity], bg));
    return +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2);
  };
  const samples = [...document.querySelectorAll('#histLegend [data-line-desk]')].map(button => {
    const line = button.querySelector('line'), style = getComputedStyle(line), label = getComputedStyle(button.querySelector('.lg'));
    return { id: button.dataset.lineDesk, pressed: button.getAttribute('aria-pressed'), cue: button.querySelector('use').getAttribute('href'),
      ink: line.getAttribute('stroke'), opacity: Number(style.strokeOpacity), width: parseFloat(style.strokeWidth),
      size: box(button).slice(2), labelOpacity: Number(label.opacity) * Number(getComputedStyle(button).opacity),
      ratio: contrast(button, style.stroke, Number(style.strokeOpacity)), label: contrast(button, label.color) };
  });
  let lines = 0, fits = false;
  if (caption?.textContent) {
    const range = document.createRange();
    range.selectNodeContents(caption);
    const rects = [...range.getClientRects()], area = hint.getBoundingClientRect(), foot = one('.hist-foot').getBoundingClientRect();
    const style = getComputedStyle(caption);
    lines = rects.length;
    fits = caption.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && caption.tabIndex === -1 &&
      !caption.closest('[aria-live], button, #histHint') && parseFloat(style.fontSize) >= 13.5 && contrast(caption, style.color) >= 4.5 &&
      rects.every(r => r.left >= area.left && r.right <= area.right && r.top >= foot.top && r.bottom <= foot.bottom);
  }
  const paths = [...svg.querySelectorAll('path[stroke^="var(--desk-"]')];
  return {
    viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, geometry, samples,
    below: ['#histDrawdown', '.hist-help', '.hist-cols'].map(sel => box(one(sel))[1]),
    hint: [hint.hasAttribute('data-seen'), getComputedStyle(hint).visibility, localStorage.getItem('joe-board-chart-hint-v1')],
    words: plain(hint.innerText), compare: plain(one('#histCompare').innerText),
    caption: plain(caption?.textContent ?? ''), lines, fits,
    bounds: [+svg.dataset.x0, +svg.dataset.x1], mode: svg.dataset.measure, gaps: svg.querySelectorAll('[data-gap]').length,
    plotted: [...new Set(paths.map(p => p.getAttribute('stroke')))],
    fullInk: paths.every(p => getComputedStyle(p).strokeOpacity === '1' && getComputedStyle(p).opacity === '1'),
    slider: plain(one('#histWin').getAttribute('aria-valuetext') ?? ''), follow: one('#histFollow').getAttribute('aria-pressed'),
    live: plain(one('#histLive').textContent), label: plain(one('#histChart').getAttribute('aria-label')),
    tip: plain(one('#histTip.on')?.innerText ?? ''), nav: one('.bottom-nav').getBoundingClientRect().top || innerHeight,
  };
}
const read = (page, action = '') => readAfterPaint(page, action, `(${measure})()`);
const center = "document.getElementById('histChart').scrollIntoView({ block: 'center', behavior: 'instant' })";
const capture = async (page, view, theme, name) => {
  if (!process.env.JOED_QA_DIR) return;
  await settle(page, center);
  const { data } = await page.s('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(process.env.JOED_QA_DIR, `window-${view.width}-${theme}-${name}.png`), screenshotBytes(data));
};

async function swipe(page, [left, top, width, height]) {
  const x = left + width / 2, y = top + height / 2;
  const touch = (type, dx) => page.s('Input.dispatchTouchEvent', { type, touchPoints: dx == null ? [] : [{ x: x + dx, y }] });
  await withCleanup(async () => {
    await touch('touchStart', 0);
    for (const dx of [15, 30, 45]) await touch('touchMove', dx);
  }, () => touch('touchEnd'), 'Curve swipe failed');
}

// Derive the expected local labels independently from the SVG domain in milliseconds.
const vienna = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', weekday: 'short',
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function checkWindow(s, zones = ['', '']) {
  const [a, b] = s.bounds.map((ms, i) => {
    const p = Object.fromEntries(vienna.formatToParts(ms).map(({ type, value }) => [type, value]));
    const clock = p.hour + ':' + p.minute + zones[i], date = p.day + ' ' + p.month;
    return { date, year: p.year, clock, slider: `${p.weekday} ${date}, ${clock}` };
  });
  const full = p => p.date + (a.year === b.year ? '' : ' ' + p.year) + ' ' + p.clock;
  assert.equal(s.caption, `Vienna · ${full(a)} to ${a.date === b.date && a.year === b.year ? b.clock : full(b)}`);
  assert.ok(s.slider.startsWith(`${a.slider} to ${b.slider} Vienna time,`), s.slider);
  assert.deepEqual(s.hint, retired);
  assert.ok(s.overflow <= 0 && s.fits && s.lines >= 1 && s.lines <= 2, `${s.viewport} ${s.caption} (${s.lines} lines)`);
}

function checkKeys(s, selected) {
  assert.deepEqual(s.samples.map(k => k.id), ['j', 'joe', 'joel']);
  for (const k of s.samples) {
    const on = selected.includes(k.id);
    assert.deepEqual([k.pressed, k.cue, k.ink], [String(on), on ? '#i-ok' : '#i-ring', `var(--desk-${k.id})`]);
    assert.ok(on ? k.opacity === 1 && k.width === 2.4 : k.opacity < 1 && k.width < 2.4);
    assert.ok(k.ratio >= 3 && k.label >= 4.5 && k.labelOpacity === 1, JSON.stringify(k));
    if (s.viewport[0] < 700) assert.ok(k.size.every(v => v >= 44));
  }
  assert.deepEqual(s.plotted, selected.map(id => `var(--desk-${id})`));
  assert.ok(s.fullInk);
}

async function exercise(page, view, theme, firstVisit) {
  await configure(page, view, theme);
  const first = await read(page, `${click(day)}; window.scrollTo(0, 0)`);
  assert.deepEqual(first.viewport, [view.width, view.height, theme]);
  assert.deepEqual(first.hint, firstVisit ? [false, 'visible', null] : retired);
  if (firstVisit) assert.equal(first.words, 'Pinch to zoom');
  assert.equal(first.caption, '');
  assert.equal(first.mode, 'money');
  checkKeys(first, ['j']);
  const plot = first.geometry[chart];
  assert.ok(plot[1] + plot[3] < first.nav);
  if (view.mobile) await swipe(page, plot);
  else {
    await page.evaluate(focus(chart));
    await press(page, 'ArrowLeft', 8);
  }
  const pan = await read(page);
  checkWindow(pan);
  assert.equal(pan.follow, 'false');
  assert.equal(pan.compare, 'Showing J only. Choose All desks to compare.');
  assert.equal(pan.bounds[1] - pan.bounds[0], 86400000);
  assert.ok(pan.bounds[0] < first.bounds[0]);
  assert.deepEqual(pan.geometry, first.geometry);
  assert.deepEqual(pan.below, first.below);
  if (!view.mobile) {
    assert.equal(pan.caption, 'Vienna · 13 Oct 17:18 to 14 Oct 17:18');
    const range = pan.slider.split(' Vienna time,')[0] + ' Vienna time';
    assert.equal(pan.live, 'Showing ' + range);
    assert.equal(pan.label, `Each desk’s money, zoomed: ${range}. Showing J.`);
    await press(page, 'Escape');
  }
  await capture(page, view, theme, 'pan');
  if (view.mobile) {
    await settle(page, center);
    await page.s('Input.synthesizePinchGesture', { x: view.width / 2 + 25, y: view.height / 2,
      scaleFactor: 1.5, relativeSpeed: 600, gestureSourceType: 'touch' });
  } else await press(page, '+');
  const zoom = await read(page);
  checkWindow(zoom);
  assert.ok(zoom.bounds[1] - zoom.bounds[0] < 86400000);
  assert.deepEqual(zoom.geometry, first.geometry);

  const select = async (selector, desks) => {
    const state = await read(page, click(selector));
    assert.deepEqual(state.geometry, first.geometry, selector);
    assert.deepEqual(state.bounds, zoom.bounds);
    assert.deepEqual(state.hint, retired);
    if (desks.length) checkWindow(state);
    else assert.equal(state.caption, '');
    checkKeys(state, desks);
    return state;
  };
  assert.equal((await select('#histMeasure [data-measure=change]', ['j'])).mode, 'change');
  const three = await select(all, ['j', 'joe', 'joel']);
  assert.equal(three.gaps, 1);
  assert.match(three.compare, /with continuous data, from Wed 14 Oct, 08:00/);
  await select(joe, ['j', 'joel']);
  await capture(page, view, theme, 'gap');
  assert.deepEqual((await select(joe, ['j', 'joe', 'joel'])).samples, three.samples);
  await select(j, ['j']);
  const empty = await select('#histLegend [data-line-desk=j]', []);
  assert.match(empty.compare, /^No desks selected/);
  await select(j, ['j']);
  await select('#histMeasure [data-measure=money]', ['j']);
  const latest = await read(page, click(follow));
  checkWindow(latest);
  assert.equal(latest.follow, 'true');
  assert.equal(latest.bounds[1], first.bounds[1]);
  assert.deepEqual(latest.geometry, first.geometry);
  if (view === narrow || view === desktop) {
    const open = await read(page, `${focus('#histCtl')}; ${click('#histCtl')}`);
    checkWindow(open);
    assert.deepEqual(open.geometry, first.geometry);
    assert.ok(await page.evaluate(`(() => {
      const pop = document.querySelector('#histControls'), r = pop.getBoundingClientRect();
      return !pop.hidden && r.left >= 0 && r.right <= innerWidth && pop.scrollWidth <= pop.clientWidth &&
        r.bottom <= document.querySelector('#histCtl').getBoundingClientRect().top;
    })()`));
    await press(page, 'Escape');
    assert.ok(await page.evaluate("document.getElementById('histControls').hidden && document.activeElement.id === 'histCtl'"));
  }
  const reset = await read(page, click(day));
  assert.deepEqual(reset.hint, retired);
  assert.equal(reset.caption, '');
  assert.deepEqual(reset.bounds, first.bounds);
  assert.deepEqual(reset.geometry, first.geometry);
  return pan;
}

async function keyboard(page) {
  await page.evaluate(focus('#histRange [data-range=all]'));
  for (const id of ['j', 'joe', 'joel', 'estimate', 'nodata', 'histChart']) {
    await press(page, 'Tab');
    const active = await page.evaluate(`(() => {
      const el = document.activeElement, style = getComputedStyle(el);
      return [el.dataset.lineDesk || el.dataset.term || el.id, el.matches(':focus-visible'), style.outlineStyle, style.outlineWidth];
    })()`);
    assert.deepEqual(active, [id, true, 'solid', '2px']);
  }
  await press(page, 'End');
  const point = await read(page);
  assert.ok(point.tip && point.tip === point.live);
  assert.equal(point.caption, '', 'inspection alone leaves the preset quiet');
  await press(page, 'Escape');
}

async function refreshAndGlide(page, board) {
  // Reload after retirement with the normal page clock so Follow can animate.
  await load(page, board.url, route, { direct: true });
  const first = await read(page, focus(chart));
  assert.deepEqual(first.hint, retired);
  assert.equal(first.caption, '');
  await press(page, '+');
  await press(page, 'ArrowLeft', 8);
  const parked = await read(page);
  checkWindow(parked);
  const before = page.requests.length;
  await page.evaluate("window.__joedesk.refresh('history')");
  const refreshed = await read(page);
  assert.ok(page.requests.slice(before).some(r => r.url === board.url + 'history.json'));
  assert.deepEqual(refreshed.bounds, parked.bounds);
  checkWindow(refreshed);

  await page.s('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'no-preference' },
  ] });
  const start = await page.evaluate(`${click(follow)}; (${measure})()`);
  assert.equal(start.follow, 'true');
  assert.ok(start.bounds[1] < first.bounds[1], 'read the moving window before it lands');
  checkWindow(start);
  await waitFor(page, "document.querySelector('#histChart > svg').dataset.x1 === document.querySelector('#histMini').dataset.k1");
  const landed = await read(page);
  checkWindow(landed);
  assert.ok(landed.bounds[1] >= first.bounds[1]);
  board.setNow('2026-10-14T18:44:00.000Z');
  await page.evaluate('window.__joedesk.refresh()');
  const advanced = await read(page);
  assert.ok(advanced.bounds[1] > landed.bounds[1] + 3600000);
  checkWindow(advanced);
  assert.match(advanced.caption, /20:44$/);
}

// These windows lie in the estimated tail. Only the board clock advances.
async function dates(page, board) {
  for (const [clock, zooms, text, zones] of [
    ['2026-10-25T01:30:00.000Z', 8, 'Vienna · 25 Oct 02:33 CEST to 02:30 CET', [' CEST', ' CET']],
    ['2026-12-31T23:30:00.000Z', 1, 'Vienna · 31 Dec 2026 08:30 to 1 Jan 2027 00:30'],
  ]) {
    board.setNow(clock);
    await configure(page, narrow, 'light');
    await withFixtureClock(page, () => load(page, board.url, route, { direct: true }));
    const first = await read(page, focus(chart));
    assert.deepEqual(first.hint, retired);
    assert.equal(first.caption, '');
    for (let n = 0; n < zooms; n++) await press(page, '+');
    const zoom = await read(page);
    assert.deepEqual(zoom.geometry, first.geometry);
    assert.equal(zoom.caption, text);
    checkWindow(zoom, zones);
    await press(page, 'Escape');
    for (const view of views) for (const theme of ['light', 'dark']) {
      await configure(page, view, theme);
      const state = await read(page);
      assert.equal(state.caption, text);
      checkWindow(state, zones);
      await capture(page, view, theme, zones ? 'fallback' : 'year');
    }
  }
}

test('Curve window follows the drawn domain through touch, keyboard and refresh on one loopback board', async t => {
  if (process.env.JOED_QA_DIR) await mkdir(process.env.JOED_QA_DIR, { recursive: true });
  const fixture = scenario(NOW, { historyFrom: '2026-10-12T00:00:00.000Z',
    outage: ['2026-10-14T05:30:00.000Z', '2026-10-14T06:00:00.000Z'] });
  const { browser, board } = await startHistoryRun(t, fixture);
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await page.s('Emulation.setFocusEmulationEnabled', { enabled: true });
  await configure(page, desktop, 'light');
  await withFixtureClock(page, () => load(page, board.url, route, { direct: true }));
  const fine = await read(page);
  assert.deepEqual(fine.hint, [false, 'visible', null]);
  assert.match(fine.words, /^(Ctrl|⌘) \+ scroll to zoom$/);
  assert.equal(fine.caption, '');
  for (const view of views) for (const theme of ['light', 'dark']) {
    const pan = await exercise(page, view, theme, view === views[0] && theme === 'light');
    if (process.env.JOED_QA_DIR) t.diagnostic(JSON.stringify({ width: view.width, theme, geometry: pan.geometry,
      below: pan.below, caption: pan.caption, lines: pan.lines, contrast: pan.samples.map(k => k.ratio) }));
    if (view === desktop) {
      assert.deepEqual(pan.geometry, fine.geometry);
      await keyboard(page);
    }
  }
  await refreshAndGlide(page, board);
  await dates(page, board);
  assert.deepEqual(page.errors, []);
  assert.equal(page.routing.errors, 0);
  const favicon = new URL('/favicon.ico', board.url).href;
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || !(r.url.startsWith(board.url) || r.url === favicon)), []);
});
