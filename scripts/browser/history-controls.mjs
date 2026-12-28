// History's window controls in the real page (JOED-145): the overview strip
// (drag the window, resize its edges, click beside it, keys on its sliders),
// the presets and Follow, the chart's own input (⌘/Ctrl-wheel zoom at the
// pointer, a plain wheel scrolls the page, also right after a sideways pan,
// sideways wheel and drag pan, double-click fits, Shift with the arrows) and,
// on a phone, touch, the narrow Day window on the strip, 320 to 390 px widths
// and 44 px targets. No preset or desk switch moves anything, in Change or
// in Money. Follow with newer history arriving through the server is
// historyFollowGrowthChecks; the approved design (JOED-154: Change | Money,
// the address, Controls with the vertical axis, the first-visit hint, label
// spacing and the phone's one row) is historyDesignChecks.
// Reduced motion disables glides. Input can still schedule a later draw.
import { NOW, at, startBoard } from './board.mjs';
import { closeBoardRun } from './board-run.mjs';
import { launch } from './cdp.mjs';
import { waitFor, load, runBoth, withCleanup } from './shots.mjs';
import { clickAndPaint, readAfterPaint } from './gate.mjs';

// One board and Chrome per standalone test, shared by its themes and widths.
// Wait for both starts even on failure so teardown sees every live resource.
export async function startHistoryRun(t, { history, snapshot }) {
  let board, browser;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  await runBoth(async () => {
    browser = await launch({ commandTimeout: 30000 });
  }, async () => {
    board = await startBoard({ history });
    board.setNow(NOW);
    if (snapshot) {
      const { body } = await board.push(snapshot);
      if (body.historyReason) throw new Error(`History fixture failed: ${body.historyReason}`);
      board.setNow(at(NOW, 9));
    }
  });
  return { board, browser };
}

const MOD = { Alt: 1, Ctrl: 2, Meta: 4, Shift: 8 };
const CODE = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, PageUp: 33, PageDown: 34, Tab: 9, Escape: 27, '+': 187, '-': 189, 0: 48 };
const KEY_CODE = { '+': 'Equal', '-': 'Minus', 0: 'Digit0' };
export async function press(page, key, modifiers = 0) {
  const text = key.length === 1 ? { text: key } : {};
  const base = { key, code: KEY_CODE[key] ?? key, windowsVirtualKeyCode: CODE[key], modifiers };
  await withCleanup(() => page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...text }),
    () => page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...base }), 'History key press and release failed');
}

// Desk, measure and range clicks render in the handler. Let the text
// observer run before reading innerText. Slider keys queue a frame first.
async function readSummary({ id, selector, key, shiftKey }) {
  const control = document.querySelector(selector);
  if (!control) throw new Error('Missing History control: ' + selector);
  if (key !== undefined) {
    control.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key }));
    await new Promise(requestAnimationFrame);
  } else {
    control.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey }));
    await Promise.resolve();
  }
  const summary = document.getElementById(id);
  if (!summary && id === 'histDailyMoves') return ''; // Removed for a single day.
  return summary.innerText.replace(/\s+/g, ' ').trim();
}

export function historySummaryControls(page, id) {
  const act = input => page.evaluate(`(${readSummary})(${JSON.stringify({ id, ...input })})`);
  return {
    click: (selector, shiftKey = false) => act({ selector, shiftKey }),
    key: (selector, key) => act({ selector, key }),
  };
}

// The drawn window, the kept range, the controls' state and the strip's boxes.
const STATE = `(() => {
  const svg = document.querySelector('#histChart > svg'), mini = document.getElementById('histMini'), win = document.getElementById('histWin');
  const chart = document.getElementById('histChart'), from = mini.querySelector('[data-edge="from"]'), to = mini.querySelector('[data-edge="to"]');
  const box = el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height }; };
  return { x0: Number(svg.dataset.x0), x1: Number(svg.dataset.x1), k0: Number(mini.dataset.k0), k1: Number(mini.dataset.k1),
    label: svg.getAttribute('aria-label'), lines: svg.querySelectorAll('path[stroke^="var(--desk-"]').length,
    estimates: svg.querySelectorAll('[data-estimate]').length, gaps: svg.querySelectorAll('[data-gap]').length,
    follow: document.getElementById('histFollow').getAttribute('aria-pressed'),
    pressed: [...document.querySelectorAll('#histRange [aria-pressed="true"]')].map(b => b.dataset.range),
    chart: box(chart), panning: chart.matches('.pannable, .panning'),
    track: box(document.getElementById('histTrack')), win: box(win),
    from: box(from), to: box(to),
    slider: { role: win.getAttribute('role'), min: Number(win.getAttribute('aria-valuemin')), max: Number(win.getAttribute('aria-valuemax')),
      now: Number(win.getAttribute('aria-valuenow')), text: win.getAttribute('aria-valuetext') ?? '',
      from: Number(from.getAttribute('aria-valuenow')), to: Number(to.getAttribute('aria-valuenow')) },
    focused: document.activeElement?.id || document.activeElement?.dataset?.edge || null, live: document.getElementById('histLive').textContent,
    scrollY, scrollWidth: document.documentElement.scrollWidth, innerWidth };
})()`;
const MIN = 60e3, HOUR = 3600e3, DAY = 864e5;
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;

export async function drag(page, from, to, { steps = 6, modifiers = 0 } = {}) {
  await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y, modifiers });
  let at = from;
  await withCleanup(async () => {
    await page.s('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', clickCount: 1, modifiers });
    for (let i = 1; i <= steps; i++) {
      const next = { x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps };
      await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', ...next, button: 'left', buttons: 1, modifiers });
      at = next;
    }
  }, () => page.s('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', clickCount: 1, modifiers }),
  'History drag and mouse release failed');
}
async function wheel(page, at, { deltaX = 0, deltaY = 0, modifiers = 0 } = {}) {
  await page.s('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX, deltaY, modifiers });
}
async function swipe(page, from, to, steps = 8) {
  try {
    await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
    for (let i = 1; i <= steps; i++) {
      await page.s('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps }] });
    }
    await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } catch (error) {
    try { await page.s('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }); }
    catch (cleanup) { throw new AggregateError([error, cleanup], `History swipe and cancellation failed: ${error?.message ?? error}`); }
    throw error;
  }
}

// A compositor fling can outlast touchEnd by many frames. Arm before the
// first contact so a short scroll that ends before touchEnd also counts.
export async function scrollHistoryPage(page, from, to) {
  return withCleanup(async () => {
    await page.evaluate(`(() => {
      const swipe = {};
      swipe.done = new Promise(resolve => { swipe.end = resolve; });
      window.__historySwipe = swipe;
      document.addEventListener('scrollend', swipe.end, { once: true });
    })()`);
    await swipe(page, from, to);
    return readAfterPaint(page, `
      let timer;
      try {
        await Promise.race([window.__historySwipe.done, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('History swipe timed out waiting for scrollend at scrollY=' + scrollY)), 15000);
        })]);
      } finally { clearTimeout(timer); }`, STATE);
  }, () => page.evaluate(`
    if (window.__historySwipe) {
      try { document.removeEventListener('scrollend', window.__historySwipe.end); }
      finally { delete window.__historySwipe; }
    }`), 'History scroll and listener cleanup failed');
}

// Serialized into the page. These buttons render synchronously with reduced
// motion. Give each click its own frame for text fixes and layout, and record
// the address and boxes together before the next click can change either.
export async function readHistorySwitches(selectors) {
  const readings = [];
  for (const [step, expected, shiftKey = false] of [
    ['[data-range="1d"]'], ['[data-range="all"]'], ['[data-range="1m"]'], ['[data-range="ytd"]'],
    ['[data-hdesk="j"]', 'j'], ['[data-hdesk="joel"]', 'joel'], ['[data-hdesk="j"]', 'j,joel', true],
    ['[data-hdesk="all"]', 'all'], ['[data-hdesk="joe"]', 'joe'], ['[data-hdesk="joe"]', 'none', true],
    ['[data-hdesk="all"]', 'all'], ['[data-hdesk="all"]', 'all'], ['[data-range="1w"]'],
  ]) {
    document.querySelector(`.hist-tools ${step}`).dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey }));
    await new Promise(requestAnimationFrame);
    const [route, query] = location.hash.split('?'), params = new URLSearchParams(query);
    if (route !== '#results' || params.get('view') !== 'curve' || params.getAll('desk').length !== 1) {
      throw new Error(`Invalid History route after ${step}: ${location.hash}`);
    }
    const desk = params.get('desk');
    readings.push({ step, expected, shiftKey, desk, boxes: __audit.rects(selectors) });
  }
  return readings;
}

// The design board's server time is fixed. The page advances from that time
// until each 15 s state poll resets it. A poll between Fit and Right used
// to move the newest time backwards even though Right only inspected it.
// Keep the same clock for both sides of each desktop input comparison.
export async function historyControlChecks(options) {
  const { page, viewport } = options;
  if (viewport.mobile) return exerciseControls(options);
  return withCleanup(async () => {
    await page.evaluate(`(() => {
      const now = performance.now();
      const saved = Object.getOwnPropertyDescriptor(performance, 'now');
      window.__restoreHistoryClock = () => {
        if (saved) Object.defineProperty(performance, 'now', saved);
        else delete performance.now;
      };
      Object.defineProperty(performance, 'now', { configurable: true, value: () => now });
    })()`);
    await page.evaluate("window.__joedesk.refresh('state')");
    return exerciseControls(options);
  }, () => page.evaluate(`
    try { window.__restoreHistoryClock?.(); }
    finally { delete window.__restoreHistoryClock; }`), 'History controls and clock restoration failed');
}

// The input handler queues a chart draw. Read after that frame and its
// paint in one CDP call, retrying only the snapshot if the draw arrives late.
// Use the host clock because desktop comparisons freeze the page clock.
const PAINTED_STATE = `(async () => {
  await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  return ${STATE};
})()`;
export async function readHistoryState(page, ready, onTimeout, afterInput = false) {
  const until = performance.now() + 2000;
  let source = afterInput ? PAINTED_STATE : STATE;
  for (;;) {
    const seen = await page.evaluate(source);
    if (!ready || ready(seen)) return seen;
    if (performance.now() >= until) {
      onTimeout(ready, seen);
      return seen;
    }
    source = PAINTED_STATE;
  }
}

const rangeClick = range => `document.querySelector('#histRange [data-range="${range}"]').click()`;

// Presets draw synchronously with reduced motion. If the draw is late, keep
// the full host deadline and retry painted readings without another click.
export async function readHistoryPreset(page, range, timeout) {
  const ready = s => s.pressed.join() === range && s.follow === 'true' && near(s.x1, s.k1, 1000);
  const seen = await page.evaluate(`${rangeClick(range)}; ${STATE}`);
  return ready(seen) ? seen : readHistoryState(page, ready, timeout, true);
}

async function exerciseControls({ page, viewport, theme, check, settle, configure, rects, moves }) {
  const tag = `${viewport.name} ${theme} history controls`;
  const timeout = (ready, seen) => check('JOED-145', `${tag}: timed out waiting for ${ready}`, false, seen);
  const state = ready => readHistoryState(page, ready, timeout);
  const afterInput = ready => readHistoryState(page, ready, timeout, true);
  const preset = range => readHistoryPreset(page, range, timeout);
  const plot = (s, fraction) => ({ x: s.chart.left + 64 + (s.chart.width - 78) * fraction, y: s.chart.top + s.chart.height / 2 });
  const strip = (s, fraction) => ({ x: s.track.left + s.track.width * fraction, y: s.track.top + s.track.height / 2 });
  const away = async () => { await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 3, y: 3 }); await settle(page, 'document.activeElement?.blur()'); };

  // Presets: Fit all is everything kept; Day and Week end at the newest time;
  // a Month longer than the kept history shows all of it, Month pressed.
  const all = await preset('all');
  const kept = all.k1 - all.k0;
  check('JOED-145', `${tag}: Fit all shows everything kept, following the newest`, near(all.x0, all.k0, 1000) && near(all.x1, all.k1, 1000) &&
    all.pressed.join() === 'all' && all.follow === 'true' && all.lines >= 3 && kept > 7 * DAY, all);
  const day = await preset('1d');
  check('JOED-145', `${tag}: Day shows the last day, following`, near(day.x1 - day.x0, DAY, 1000) && near(day.x1, day.k1, 1000) && day.pressed.join() === '1d' && day.follow === 'true' && day.lines >= 3, day);
  const month = await preset('1m');
  check('JOED-145', `${tag}: Month longer than the kept history shows all of it, Month pressed`, near(month.x0, month.k0, 1000) && near(month.x1, month.k1, 1000) &&
    month.pressed.join() === '1m' && /all kept history/.test(month.label), month);
  const week = await preset('1w');
  check('JOED-145', `${tag}: Week shows the last 7 days with the outage dashed and hatched once`, near(week.x1 - week.x0, 7 * DAY, 1000) && near(week.x1, week.k1, 1000) &&
    week.pressed.join() === '1w' && week.follow === 'true' && week.estimates >= 3 && week.gaps >= 1, week);
  check('JOED-145', `${tag}: the strip's window is a slider in step with the chart`, week.slider.role === 'slider' && near(week.slider.now, Math.round(week.x0 / MIN), 1) &&
    near(week.slider.min, Math.round(week.k0 / MIN), 1) && near(week.slider.max, Math.round((week.k1 - (week.x1 - week.x0)) / MIN), 1) &&
    near(week.slider.from, Math.round(week.x0 / MIN), 1) && near(week.slider.to, Math.round(week.x1 / MIN), 1) && /Vienna time.*of .* kept/.test(week.slider.text) &&
    near(week.win.left - week.track.left, (week.x0 - week.k0) / kept * week.track.width, 2) && near(week.win.width, (week.x1 - week.x0) / kept * week.track.width, 2), week);

  // Both measures share the same space, including when a filter leaves
  // just one desk or no desks to compare.
  const SHIFT = ['.hist-tools', '#histMeasure', '#histRange', '#histFollow', '.hcard', '#histChart', '#histCompare', '#histMini', '.hist-foot', '#histCtl', '.hist-help', '.hist-cols', 'footer.foot'];
  const before = await rects(SHIFT);
  for (const measure of ['change', 'money']) {
    await clickAndPaint(page, `#histMeasure [data-measure="${measure}"]`);
    const shifts = moves(before, await rects(SHIFT));
    const readings = await page.evaluate(`(${readHistorySwitches})(${JSON.stringify(SHIFT)})`);
    for (const { step, expected, shiftKey, desk, boxes } of readings) {
      if (expected) {
        check('JOED-145', `${tag}: ${measure} ${shiftKey ? 'Shift+' : ''}${step} selects ${expected}`, desk === expected, desk);
      }
      shifts.push(...moves(before, boxes).map(m => ({ step, ...m })));
    }
    check('no-shift', `${tag}: switching to ${measure}, presets and desks moves nothing`, !shifts.length, shifts.slice(0, 6));
  }
  await clickAndPaint(page, '#histMeasure [data-measure="change"]');
  // One desk, all, none and all again: the checks below draw every desk.
  check('JOED-145', `${tag}: all three desks are chosen again`, await page.evaluate(`document.querySelector('.hist-tools [data-hdesk="all"]').getAttribute('aria-pressed')`) === 'true');

  if (!viewport.mobile) {
    // The chart: ⌘-wheel and Ctrl-wheel zoom around the pointer; a plain
    // vertical wheel scrolls the page; a sideways wheel and a drag pan.
    let s = await preset('1w'), t;
    for (const [name, modifiers] of [['⌘', MOD.Meta], ['Ctrl', MOD.Ctrl]]) {
      const at = plot(s, 0.3), anchor = s.x0 + 0.3 * (s.x1 - s.x0);
      await wheel(page, at, { deltaY: -100, modifiers });
      t = await afterInput(v => v.x1 - v.x0 < (s.x1 - s.x0) * 0.8 && v.follow === 'false');
      const kept30 = t.x0 + 0.3 * (t.x1 - t.x0);
      check('JOED-145', `${tag}: ${name}-wheel zooms in around the pointer`, t.x1 - t.x0 < (s.x1 - s.x0) * 0.8 && near(kept30, anchor, (s.x1 - s.x0) / (s.chart.width - 78) * 2) &&
        t.follow === 'false' && /zoomed/.test(t.label), { s, t, anchor });
      s = await preset('1w');
    }
    await page.evaluate('window.scrollTo(0, 0)');
    s = await state(v => v.scrollY === 0);
    await wheel(page, plot(s, 0.5), { deltaY: 240 });
    t = await afterInput(v => v.scrollY > s.scrollY);
    check('JOED-145', `${tag}: a plain vertical wheel over the chart scrolls the page and leaves the window alone`, t.scrollY > s.scrollY && t.x0 === s.x0 && t.x1 === s.x1, { before: s.scrollY, after: t.scrollY });

    // Give the wheel its 200 ms quiet interval plus the usual 60 ms
    // margin while testing the strip, which only uses mouse buttons.
    const wheelReady = performance.now() + 260;
    await settle(page, 'window.scrollTo(0, 0)');
    s = await state(v => v.scrollY === 0);

    // The strip: drag the window, drag each edge, click beside it to centre.
    const perPx = kept / s.track.width;
    // The week sits about 80 px from the strip's start at 1024 px, so 60 px stays inside.
    await drag(page, { x: s.win.left + s.win.width / 2, y: s.track.top + s.track.height / 2 }, { x: s.win.left + s.win.width / 2 - 60, y: s.track.top + s.track.height / 2 });
    t = await afterInput(v => near(s.x0 - v.x0, 60 * perPx, 3 * perPx) && v.follow === 'false');
    check('JOED-145', `${tag}: dragging the strip's window 60 px left pans by 60 px of strip time, same width, Follow off`, near(s.x0 - t.x0, 60 * perPx, 3 * perPx) &&
      near(t.x1 - t.x0, s.x1 - s.x0, 1000) && t.follow === 'false' && /zoomed/.test(t.label), { s, t, perPx });
    s = t;
    await drag(page, { x: s.from.left + s.from.width / 2, y: s.track.top + s.track.height / 2 }, { x: s.from.left + s.from.width / 2 + 60, y: s.track.top + s.track.height / 2 });
    t = await afterInput(v => near(v.x0 - s.x0, 60 * perPx, 3 * perPx));
    check('JOED-145', `${tag}: dragging the start edge 60 px right narrows from the start only`, near(t.x0 - s.x0, 60 * perPx, 3 * perPx) && near(t.x1, s.x1, 1000), { s, t });
    s = t;
    await drag(page, { x: s.to.left + s.to.width / 2, y: s.track.top + s.track.height / 2 }, { x: s.to.left + s.to.width / 2 - 40, y: s.track.top + s.track.height / 2 });
    t = await afterInput(v => near(s.x1 - v.x1, 40 * perPx, 3 * perPx));
    check('JOED-145', `${tag}: dragging the end edge 40 px left narrows from the end only`, near(s.x1 - t.x1, 40 * perPx, 3 * perPx) && near(t.x0, s.x0, 1000), { s, t });
    s = t;
    const target = strip(s, 0.92);
    await drag(page, target, target, { steps: 1 });
    const centre = s.k0 + (target.x - s.track.left) / s.track.width * kept, width = s.x1 - s.x0;
    const centred = Math.min(s.k1 - width / 2, Math.max(s.k0 + width / 2, centre));
    t = await afterInput(v => near((v.x0 + v.x1) / 2, centred, 2 * perPx));
    check('JOED-145', `${tag}: a click beside the window centres it there`, near((t.x0 + t.x1) / 2, centred, 2 * perPx) && near(t.x1 - t.x0, width, 1000), { s, t, centred });

    // Centring near the right edge clamps onto the newest time and already
    // turns Follow on. Park the window first: otherwise a click toggles it off.
    s = t;
    await drag(page, { x: s.win.left + s.win.width / 2, y: s.track.top + s.track.height / 2 }, { x: s.win.left + s.win.width / 2 - 60, y: s.track.top + s.track.height / 2 });
    s = await afterInput(v => v.follow === 'false' && v.x1 < v.k1);
    check('JOED-145', `${tag}: before resuming Follow, the window is parked earlier at the same width`, s.follow === 'false' && s.x1 < s.k1 && near(s.x1 - s.x0, width, 1000), s);
    // Follow: one click returns to the newest time with the same width.
    await clickAndPaint(page, '#histFollow');
    t = await state(v => v.follow === 'true' && near(v.x1, v.k1, 1000));
    check('JOED-145', `${tag}: Follow returns the window to the newest time, same width, pressed`, t.follow === 'true' && near(t.x1, t.k1, 1000) && near(t.x1 - t.x0, width, 1000), { s, t });

    await page.evaluate(rangeClick('1d'));
    s = await afterInput(v => v.scrollY === 0 && v.pressed.join() === '1d');
    const chartPerPx = (s.x1 - s.x0) / (s.chart.width - 78);
    const remaining = wheelReady - performance.now();
    if (remaining > 0) await new Promise(resolve => setTimeout(resolve, Math.ceil(remaining)));
    await wheel(page, plot(s, 0.5), { deltaX: -200 });
    t = await afterInput(v => near(s.x0 - v.x0, 200 * chartPerPx, 3 * chartPerPx));
    check('JOED-145', `${tag}: a sideways wheel (two-finger swipe) pans earlier by its distance, same width`, near(s.x0 - t.x0, 200 * chartPerPx, 3 * chartPerPx) && near(t.x1 - t.x0, s.x1 - s.x0, 1000) && t.follow === 'false', { s, t });
    // A plain vertical wheel straight after a sideways one, well inside the
    // 200 ms a gesture keeps its meaning, still belongs to the page.
    s = t;
    await wheel(page, plot(s, 0.5), { deltaX: -40 });
    await wheel(page, plot(s, 0.5), { deltaY: 240 });
    t = await afterInput(v => v.scrollY > s.scrollY && near(s.x0 - v.x0, 40 * chartPerPx, 3 * chartPerPx));
    check('JOED-145', `${tag}: a plain vertical wheel right after a sideways pan scrolls the page; the window moved only by the pan`, t.scrollY > s.scrollY &&
      near(s.x0 - t.x0, 40 * chartPerPx, 3 * chartPerPx) && near(t.x1 - t.x0, s.x1 - s.x0, 1000), { s, t, before: s.scrollY, after: t.scrollY });
    await page.evaluate('window.scrollTo(0, 0)');
    s = await afterInput(v => v.scrollY === 0);
    await drag(page, plot(s, 0.5), { x: plot(s, 0.5).x + 120, y: plot(s, 0.5).y });
    t = await afterInput(v => near(s.x0 - v.x0, 120 * chartPerPx, 3 * chartPerPx));
    check('JOED-145', `${tag}: dragging the chart 120 px right pans earlier by 120 px of time, no Shift needed`, near(s.x0 - t.x0, 120 * chartPerPx, 3 * chartPerPx) && near(t.x1 - t.x0, s.x1 - s.x0, 1000), { s, t });
    await page.s('Input.dispatchMouseEvent', { type: 'mousePressed', x: plot(t, 0.5).x, y: plot(t, 0.5).y, button: 'left', clickCount: 1 });
    await page.s('Input.dispatchMouseEvent', { type: 'mouseReleased', x: plot(t, 0.5).x, y: plot(t, 0.5).y, button: 'left', clickCount: 1 });
    await page.s('Input.dispatchMouseEvent', { type: 'mousePressed', x: plot(t, 0.5).x, y: plot(t, 0.5).y, button: 'left', clickCount: 2 });
    await page.s('Input.dispatchMouseEvent', { type: 'mouseReleased', x: plot(t, 0.5).x, y: plot(t, 0.5).y, button: 'left', clickCount: 2 });
    t = await afterInput(v => v.pressed.join() === 'all' && v.follow === 'true' && near(v.x0, v.k0, 1000) && near(v.x1, v.k1, 1000));
    check('JOED-145', `${tag}: double-click shows everything kept`, near(t.x0, t.k0, 1000) && near(t.x1, t.k1, 1000) && t.pressed.join() === 'all' && t.follow === 'true', t);
    await drag(page, plot(t, 0.5), { x: plot(t, 0.5).x + 120, y: plot(t, 0.5).y });
    s = await readAfterPaint(page, '', STATE);
    check('JOED-145', `${tag}: with everything kept in view a drag moves nothing and leaves the cursor plain`, near(s.x0, t.x0, 1000) && near(s.x1, t.x1, 1000) && s.follow === 'true' && !s.panning, s);
    await away();

    // Keys on the strip: the window and both edges are sliders.
    s = await preset('1w');
    await page.evaluate(`document.getElementById('histWin').focus()`);
    await press(page, 'ArrowLeft');
    const w = s.x1 - s.x0;
    t = await afterInput(v => v.focused === 'histWin' && near(s.x0 - v.x0, w * 0.1, 1000) && v.follow === 'false');
    check('JOED-145', `${tag}: Left on the strip's window moves it a tenth earlier and turns Follow off`, t.focused === 'histWin' && near(s.x0 - t.x0, w * 0.1, 1000) && near(t.x1 - t.x0, w, 1000) &&
      t.follow === 'false' && near(t.slider.now, Math.round(t.x0 / MIN), 1), { s, t });
    await press(page, 'ArrowLeft', MOD.Shift);
    const narrower = await afterInput(v => near(v.x1 - v.x0, w / 1.5, 1000));
    check('JOED-145', `${tag}: Shift with Left makes the window narrower`, near(narrower.x1 - narrower.x0, w / 1.5, 1000), narrower);
    await press(page, 'End');
    t = await afterInput(v => near(v.x1, v.k1, 1000) && v.follow === 'true');
    check('JOED-145', `${tag}: End on the window goes to the newest time and follows again`, near(t.x1, t.k1, 1000) && t.follow === 'true', t);
    await press(page, 'Home');
    t = await afterInput(v => near(v.x0, v.k0, 1000) && v.follow === 'false');
    check('JOED-145', `${tag}: Home on the window goes to the oldest kept time`, near(t.x0, t.k0, 1000) && t.follow === 'false', t);
    await page.evaluate(`document.querySelector('#histMini [data-edge="from"]').focus()`);
    s = await state(v => v.focused === 'from');
    await press(page, 'ArrowRight');
    t = await afterInput(v => near(v.x0 - s.x0, (s.x1 - s.x0) * 0.1, 1000));
    check('JOED-145', `${tag}: Right on the start edge moves only the start a tenth later`, t.focused === 'from' && near(t.x0 - s.x0, (s.x1 - s.x0) * 0.1, 1000) && near(t.x1, s.x1, 1000) &&
      near(t.slider.from, Math.round(t.x0 / MIN), 1), { s, t });

    // Keys on the chart: Left and Right still inspect; Shift moves the
    // window, plus and minus zoom, 0 shows everything.
    s = await preset('1w');
    await page.evaluate(`document.getElementById('histChart').focus()`);
    await press(page, 'ArrowLeft', MOD.Shift);
    const tenth = (s.x1 - s.x0) * 0.1;
    t = await afterInput(v => near(s.x0 - v.x0, tenth, 1000));
    check('JOED-145', `${tag}: Shift with Left on the chart moves the window a tenth earlier and says so`, near(s.x0 - t.x0, tenth, 1000) &&
      near(s.x1 - t.x1, tenth, 1000) && t.focused === 'histChart' && t.follow === 'false' &&
      /^Showing .* Vienna time$/.test(t.live) && `Showing ${t.slider.text}`.startsWith(`${t.live}, `), { s, t });
    await press(page, '+');
    const zoomedIn = await afterInput(v => near(v.x1 - v.x0, (t.x1 - t.x0) / 1.5, 1000));
    await press(page, '-');
    const zoomedOut = await afterInput(v => near(v.x1 - v.x0, t.x1 - t.x0, 1000));
    await press(page, '0');
    const fitted = await afterInput(v => near(v.x0, v.k0, 1000) && near(v.x1, v.k1, 1000));
    check('JOED-145', `${tag}: plus and minus zoom the chart, 0 shows everything kept`, near(zoomedIn.x1 - zoomedIn.x0, (t.x1 - t.x0) / 1.5, 1000) &&
      near(zoomedOut.x1 - zoomedOut.x0, t.x1 - t.x0, 1000) && near(fitted.x0, fitted.k0, 1000) && near(fitted.x1, fitted.k1, 1000), { t, zoomedIn, zoomedOut, fitted });
    await press(page, 'ArrowRight');
    t = await afterInput(v => /Vienna time/.test(v.live) && /observed|estimated|no value here/.test(v.live));
    check('JOED-145', `${tag}: Right still inspects history points while the window keys are in use`, /Vienna time/.test(t.live) && /observed|estimated|no value here/.test(t.live) &&
      near(t.x0, fitted.x0, 1000) && near(t.x1, fitted.x1, 1000), { fitted, t });
    await press(page, 'Escape');
    await away();
    await page.evaluate(rangeClick('1w'));
    return;
  }

  // Phone: a sideways swipe pans, a vertical one scrolls the page, a pinch
  // zooms; the strip and presets fit 320 to 390 px with 44 px targets.
  // Centre before reading coordinates. At scrollY=0 the lower pinch
  // contact can land on the phone nav and lift outside the viewport.
  const centred = range => readAfterPaint(page, `
    document.getElementById('histChart').scrollIntoView({ block: 'center', behavior: 'instant' });
    ${rangeClick(range)}`, STATE);
  let s = await centred('1d');
  const mid = plot(s, 0.5);
  await swipe(page, { x: mid.x - 60, y: mid.y }, { x: mid.x + 60, y: mid.y });
  let t = await readAfterPaint(page, '', STATE);
  check('JOED-145', `${tag}: a sideways swipe on the chart pans earlier, same width`, t.x0 < s.x0 - (s.x1 - s.x0) * 0.05 && near(t.x1 - t.x0, s.x1 - s.x0, 1000) && t.follow === 'false', { s, t });
  s = t;
  t = await scrollHistoryPage(page, { x: mid.x, y: mid.y + 60 }, { x: mid.x + 4, y: mid.y - 120 });
  check('JOED-145', `${tag}: a vertical swipe on the chart scrolls the page and leaves the window alone`, t.scrollY > s.scrollY && t.x0 === s.x0 && t.x1 === s.x1, { before: s.scrollY, after: t.scrollY });
  s = await centred('1w');
  await page.s('Input.synthesizePinchGesture', { ...plot(s, 0.5), scaleFactor: 2, relativeSpeed: 600, gestureSourceType: 'touch' });
  t = await readAfterPaint(page, '', STATE);
  check('JOED-145', `${tag}: a pinch zooms the chart in`, t.x1 - t.x0 < (s.x1 - s.x0) * 0.8 && t.lines >= 3 && t.scrollY === s.scrollY, { s, t });
  // The pinch's fingers lift beyond the chart (they spread past its top and
  // bottom): the chart still ends that gesture, so the next swipe pans.
  s = t;
  const after = plot(s, 0.5);
  await swipe(page, { x: after.x - 60, y: after.y }, { x: after.x + 60, y: after.y });
  t = await readAfterPaint(page, '', STATE);
  check('JOED-145', `${tag}: after a pinch whose fingers lift beyond the chart, a sideways swipe still pans`, t.x0 < s.x0 - (s.x1 - s.x0) * 0.05 &&
    near(t.x1 - t.x0, s.x1 - s.x0, 1000) && t.follow === 'false', { s, t });
  // Day on the strip is narrower than a finger: the point at the window's
  // centre is the window itself, not an edge handle, and dragging it pans.
  // The strip comes on screen first, as a reader scrolls to it: at the top
  // of the page it lies under the bottom bar or past the screen's edge.
  s = await readAfterPaint(page, `${rangeClick('1d')};
    document.getElementById('histMini').scrollIntoView({ block: 'center', behavior: 'instant' })`, STATE);
  const centre = { x: s.win.left + s.win.width / 2, y: s.track.top + s.track.height / 2 };
  const hit = await page.evaluate(`(() => { const el = document.elementFromPoint(${centre.x}, ${centre.y}); return { id: el?.id ?? null, edge: el?.closest('[data-edge]')?.dataset.edge ?? null }; })()`);
  await swipe(page, centre, { x: centre.x - 40, y: centre.y });
  t = await readAfterPaint(page, '', STATE);
  const stripPerPx = (s.k1 - s.k0) / s.track.width;
  check('JOED-145', `${tag}: on Day the strip's narrow window is the target at its centre, and dragging it 40 px pans by 40 px of strip time`, s.win.width < 44 &&
    hit.id === 'histWin' && hit.edge === null && near(s.x0 - t.x0, 40 * stripPerPx, 4 * stripPerPx) && near(t.x1 - t.x0, s.x1 - s.x0, 1000) && t.follow === 'false', { s, t, hit, centre });
  await page.evaluate(rangeClick('1w'));
  const widths = [320, 360, 390];
  let restored = false;
  await withCleanup(async () => {
    for (const width of widths) {
      await configure(page, { ...viewport, name: String(width), width }, theme);
      const fit = await readAfterPaint(page, '', `(${readPhoneTargets})()`);
      check('JOED-145', `${tag} at ${width} px: no horizontal page scroll; Change | Money, presets, Follow, Controls and the strip fit with 44 px targets`, fit.scroll <= fit.client && fit.strip &&
        fit.targets.every(x => x.inside && x.w >= 43.5 && x.h >= 43.5) && fit.win.w >= 43.5 && fit.win.h >= 43.5, fit);
    }
    restored = widths.at(-1) === viewport.width;
  }, async () => {
    if (restored) return;
    await configure(page, viewport, theme);
    await settle(page);
  }, 'History phone checks and viewport restoration failed');
}

// Serialized into the phone page. Follow has two copies, so measure the
// visible one along with every other target at this width.
function readPhoneTargets() {
  const client = document.documentElement.clientWidth;
  const inside = r => r.left >= -0.5 && r.right <= client + 0.5;
  const controls = document.querySelectorAll('#histMeasure button, #histRange button, [data-follow], #histCtl, #histMini [data-edge]');
  const targets = [...controls].filter(el => el.getClientRects().length).map(el => {
    const r = el.getBoundingClientRect();
    return { id: el.dataset.measure ?? el.dataset.range ?? el.dataset.edge ?? el.id, w: r.width, h: r.height, inside: inside(r) };
  });
  const win = document.getElementById('histWin'), box = win.getBoundingClientRect();
  const after = getComputedStyle(win, '::after'), inset = k => parseFloat(after[k]) || 0;
  return { scroll: document.documentElement.scrollWidth, client, targets,
    win: { w: box.width - inset('left') - inset('right'), h: box.height - inset('top') - inset('bottom') },
    strip: inside(document.getElementById('histMini').getBoundingClientRect()) };
}

// Whether the strip draws an observation at `when` (ms): J's line there
// reaches `when`'s place on the strip, within a pixel and a half.
const arrived = when => `(() => { const mini = document.getElementById('histMini'), svg = document.querySelector('#histMiniPlot svg');
  const d = svg?.querySelector('path[stroke="var(--desk-j)"]')?.getAttribute('d') ?? '', end = d.match(/([\\d.]+) [\\d.-]+$/);
  const k0 = Number(mini.dataset.k0), k1 = Number(mini.dataset.k1), w = Number(svg?.getAttribute('width'));
  return Boolean(end && k1 >= ${when} && Number(end[1]) >= (${when} - k0) / (k1 - k0) * w - 1.5); })()`;

// Follow while newer history arrives (JOED-145 r1). `grow` pushes a later
// observation through the real server and returns its time; the page then
// reads it. Following, the Day window moves to the new newest time; parked,
// it stays exactly where it is while the kept range and the strip grow.
export async function historyFollowGrowthChecks({ page, viewport, theme, check, settle, grow }) {
  const tag = `${viewport.name} ${theme} history follow`;
  const state = () => page.evaluate(STATE);
  const arrive = async () => {
    const when = await grow();
    await page.evaluate('window.__joedesk.refresh()');
    await waitFor(page, arrived(when));
    await settle(page);
    return when;
  };
  await clickAndPaint(page, '#histRange [data-range="1d"]');
  let s = await state(), when = await arrive(), t = await state();
  check('JOED-145', `${tag}: following, a later observation moves the Day window to the new newest time, same width`, s.follow === 'true' && t.follow === 'true' &&
    t.k1 >= when && t.x1 > s.x1 + HOUR && near(t.x1, t.k1, 1000) && near(t.x1 - t.x0, s.x1 - s.x0, 1000) && t.pressed.join() === '1d', { s, t, when });
  await clickAndPaint(page, '#histFollow');
  s = await state();
  when = await arrive();
  t = await state();
  const scale = (s.k1 - s.k0) / (t.k1 - t.k0);
  check('JOED-145', `${tag}: parked, the window stays where it is while the kept range and the strip grow`, s.follow === 'false' && t.follow === 'false' &&
    t.x0 === s.x0 && t.x1 === s.x1 && t.k1 >= when && t.k1 > s.k1 + HOUR && t.win.left < s.win.left - 1 && near(t.win.width, s.win.width * scale, 1), { s, t, when });
  await clickAndPaint(page, '#histFollow');
  t = await state();
  check('JOED-145', `${tag}: Follow on again takes the window to the new newest time, same width`, t.follow === 'true' && near(t.x1, t.k1, 1000) && near(t.x1 - t.x0, s.x1 - s.x0, 1000), t);
}

// ---------- JOED-154: the approved History design ----------
const AXES_KEY = 'joe-board-chart-axes-v1', HINT_KEY = 'joe-board-chart-hint-v1';
const DESIGN = `(() => {
  const svg = document.querySelector('#histChart > svg'), pressed = sel => [...document.querySelectorAll(sel)].filter(b => b.getAttribute('aria-pressed') === 'true');
  const pop = document.getElementById('histControls'), hint = document.getElementById('histHint');
  const bound = value => value?.trim() && Number.isFinite(Number(value)) ? Number(value) : null;
  return { measure: svg?.dataset.measure ?? null, axis: svg?.dataset.axis ?? null, zero: Boolean(svg?.hasAttribute('data-zero')), ylo: bound(svg?.dataset.ylo), yhi: bound(svg?.dataset.yhi),
    x0: Number(svg?.dataset.x0), x1: Number(svg?.dataset.x1), hash: location.hash, compare: document.getElementById('histCompare').textContent.trim(),
    arrows: document.querySelectorAll('#histCompare use[href="#i-arrow"]').length, sub: document.getElementById('histSub').textContent,
    pressedMeasure: pressed('#histMeasure [data-measure]').map(b => b.dataset.measure), pressedRange: pressed('#histRange [data-range]').map(b => b.dataset.range),
    pressedDesks: pressed('#histDesks [data-hdesk]').map(b => b.dataset.hdesk), pressedAxis: pressed('#histAxis [data-axis]').map(b => b.dataset.axis),
    open: !pop.hidden, expanded: document.getElementById('histCtl').getAttribute('aria-expanded'), focused: document.activeElement?.id ?? null,
    form: !document.getElementById('histAxisForm').hidden, min: document.getElementById('histAxisMin').value, max: document.getElementById('histAxisMax').value,
    error: document.getElementById('histAxisError').textContent, invalid: document.getElementById('histAxisMin').getAttribute('aria-invalid'),
    hint: { seen: hint.hasAttribute('data-seen'), visibility: getComputedStyle(hint).visibility, text: hint.innerText.trim() },
    saved: (() => { try { return localStorage.getItem('${AXES_KEY}'); } catch { return 'unavailable'; } })(), scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth };
})()`;

// Serialized with the Day click. Only this All desks fixture promises one
// observed path per desk. Other windows can split a line or start in a gap.
function readHistoryStarts() {
  const svg = document.querySelector('#histChart > svg');
  if (!svg) return null;
  const coordinates = (el, names) => Object.fromEntries(names.map(name => {
    const raw = el?.getAttribute(name)?.trim();
    const n = /^-?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : null;
    return [name, Number.isFinite(n) ? n : null];
  }));
  const clip = coordinates(svg.querySelector('#cl-histChart > rect'), ['x', 'y', 'width', 'height']);
  const box = svg.getBoundingClientRect();
  // The chart can be below the fold. A horizontal stroke also has a
  // zero-height bounding box, so inspect its paint and the ancestor chain.
  function strokeIssue(el) {
    if (!(box.width > 0 && box.height > 0)) return 'empty chart';
    for (let node = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (node.hidden || style.display === 'none' || style.visibility !== 'visible' || style.contentVisibility === 'hidden') return 'hidden';
      if (!(Number(style.opacity) > 0)) return 'transparent';
    }
    const { stroke, strokeWidth, strokeOpacity, strokeDasharray } = getComputedStyle(el);
    if (!(parseFloat(strokeWidth) > 0 && Number(strokeOpacity) > 0) || stroke === 'none' ||
      stroke === 'transparent' || /^(?:rgba\(.*,|.*\/)\s*0%?\)$/.test(stroke)) return 'no stroke';
    return strokeDasharray === 'none' ? null : 'dashed';
  }
  // drawChart emits explicit absolute M/L pairs. Consume the entire string
  // so a malformed command cannot silently join two otherwise valid points.
  function crossing(d) {
    if (!Number.isFinite(clip.x) || !d?.startsWith('M')) return null;
    const point = /([ML])\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*/y;
    let px, py, start = null, crossed = false;
    while (point.lastIndex < d.length) {
      const match = point.exec(d);
      if (!match) return null;
      const x = Number(match[2]), y = Number(match[3]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      if (match[1] === 'M') crossed = false;
      else if (!crossed && px < x && px <= clip.x && clip.x <= x) {
        // Adjacent segments can share the endpoint. Two subpaths cannot
        // both supply the start of the same desk in this fixture.
        if (start !== null) return null;
        start = py + (y - py) * (clip.x - px) / (x - px);
        crossed = true;
      }
      px = x;
      py = y;
    }
    return Number.isFinite(start) ? start : null;
  }
  const marked = svg.querySelectorAll('line[data-zero-line="1"]');
  const zero = marked.length === 1 ? { ...coordinates(marked[0], ['x1', 'x2', 'y1', 'y2']), issue: strokeIssue(marked[0]) } : { count: marked.length };
  const paths = [...svg.querySelectorAll('path:not([data-estimate])')];
  const desks = ['j', 'joe', 'joel'].map(desk => {
    const matches = paths.filter(p => p.getAttribute('stroke') === `var(--desk-${desk})`);
    if (matches.length !== 1) return { desk, count: matches.length };
    const [path] = matches;
    const issue = path.closest('g[clip-path="url(#cl-histChart)"]') ? strokeIssue(path) : 'unclipped';
    return { desk, issue, y: crossing(path.getAttribute('d')?.trim()) };
  });
  return { clip, zero, paths: paths.length, desks };
}

function historyStartsOk({ clip, zero, paths, desks }) {
  const inside = y => Number.isFinite(y) && y >= clip.y && y <= clip.y + clip.height;
  return Object.values(clip).every(Number.isFinite) && clip.x === 64 && clip.width > 0 && clip.height > 0 &&
    zero.issue === null && Number.isFinite(zero.x1) && Number.isFinite(zero.x2) && zero.x1 <= clip.x && zero.x2 > clip.x &&
    inside(zero.y1) && zero.y1 === zero.y2 && paths === 3 &&
    desks.every(d => d.issue === null && inside(d.y) && near(d.y, zero.y1, 1));
}

// Serialized into the page. Each range click replaces the SVG synchronously.
// Read all three sets of label positions before the next click replaces them.
export function readHistorySpacing() {
  const apart = list => { const sorted = list.slice().sort((a, b) => a - b); return sorted.slice(1).map((v, i) => v - sorted[i]); };
  return ['1d', '1w', '1m', 'ytd', 'all'].map(range => {
    document.querySelector(`#histRange [data-range="${range}"]`).click();
    const svg = document.querySelector('#histChart > svg'), H = svg.viewBox.baseVal.height;
    const y = [...svg.querySelectorAll('text[text-anchor="end"]')].filter(t => Number(t.getAttribute('x')) < 64).map(t => Number(t.getAttribute('y')));
    const x = [...svg.querySelectorAll('text[text-anchor="start"]')].filter(t => Math.abs(Number(t.getAttribute('y')) - (H - 6)) < 0.5).map(t => Number(t.getAttribute('x')));
    const strip = [...document.querySelectorAll('#histMiniPlot text')].map(t => Number(t.getAttribute('x')));
    return { range, y: apart(y), x: apart(x), strip: apart(strip), counts: [y.length, x.length, strip.length] };
  });
}
const ROWS = `(() => { const r = id => document.getElementById(id).getBoundingClientRect(); return { desks: r('histDesks').top, follow: r('histFollow').top, measure: r('histMeasure').top, range: r('histRange').top, chart: r('histChart').top }; })()`;
// The History tools as the eye reads them (row by row, then left to right)
// and the one Tab is on; the key names a control by what it does.
const TOOL_KEY = `el => !el ? null : el.dataset.hdesk ? 'desk:' + el.dataset.hdesk : el.dataset.measure ? 'show:' + el.dataset.measure : el.dataset.range ? 'range:' + el.dataset.range : el.id`;
const TOOLS = `(() => {
  const key = ${TOOL_KEY}, list = [...document.querySelectorAll('.hist-tools button')].filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
  const boxes = list.map(el => { const { top, left } = el.getBoundingClientRect(); return { key: key(el), top, left }; }).sort((a, b) => a.top - b.top);
  let row = 0, rowTop = boxes[0]?.top ?? 0;
  for (const b of boxes) { if (b.top - rowTop > 12) { row++; rowTop = b.top; } b.row = row; }
  return { visual: boxes.sort((a, b) => a.row - b.row || a.left - b.left).map(b => b.key), rows: row + 1, first: key(list[0]) };
})()`;
const FOCUSED_TOOL = `(${TOOL_KEY})(document.activeElement?.closest('.hist-tools') ? document.activeElement : null)`;

export async function historyDesignChecks({ page, viewport, theme, check, settle, rects, moves }) {
  const tag = `${viewport.name} ${theme} history design`;
  const state = () => page.evaluate(DESIGN), view = () => page.evaluate(STATE);
  // Ranges, measures and the popover update in the click handler. Axis
  // changes schedule a chart draw, so wait for that draw before inspecting it.
  const click = selector => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const axis = mode => readAfterPaint(page, `document.querySelector('#histAxis [data-axis="${mode}"]').click()`, DESIGN);
  const plot = (s, fraction) => ({ x: s.chart.left + 64 + (s.chart.width - 78) * fraction, y: s.chart.top + s.chart.height / 2 });
  const pan = async s => {
    const at = plot(s, 0.5);
    if (viewport.mobile) await swipe(page, { x: at.x - 50, y: at.y }, { x: at.x + 50, y: at.y });
    else await wheel(page, at, { deltaX: -160 });
    return readAfterPaint(page, '', DESIGN);
  };
  // Change is the default: every desk starts at 0 on the zero line at the
  // left edge, the comparison is in euros of change, the address says so.
  const { base, design, starts } = await page.evaluate(`window.scrollTo(0, 0); ${rangeClick('1d')};
    ({ base: location.origin + location.pathname, design: ${DESIGN}, starts: (${readHistoryStarts})() })`);
  let s = design;
  check('JOED-154', `${tag}: History opens in Change; every desk's line starts at 0 on the zero line at the left edge`, s.measure === 'change' && s.pressedMeasure.join() === 'change' && s.zero &&
    s.pressedDesks.join() === 'all' && s.pressedRange.join() === '1d' && Number.isFinite(s.ylo) && Number.isFinite(s.yhi) &&
    s.ylo <= 0 && s.yhi >= 0 && historyStartsOk(starts) &&
    s.sub === 'Change from the start of the range · Paper desks in EUR · Excludes kept holdings', { s, starts });
  check('JOED-154', `${tag}: Change compares in signed euros and the address names the view`, /^Change (from|in the last) .*: J [+−]?€\s?\d/.test(s.compare) && !s.arrows &&
    s.hash === '#results?view=curve&range=day&desk=all&mode=change', s);
  // Money: the money as observed, no zero line, the comparison from one amount to the next.
  s = await page.evaluate(`document.querySelector('#histMeasure [data-measure="money"]').click(); ${DESIGN}`);
  check('JOED-154', `${tag}: Money draws the money, compares start and end with an arrow, and the address follows`, s.measure === 'money' && s.pressedMeasure.join() === 'money' && !s.zero &&
    s.ylo > 1000 && /^(From|Last) .*: J €\s?[\d.]+,\d\d to €\s?[\d.]+,\d\d/.test(s.compare) && s.arrows >= 3 && s.hash === '#results?view=curve&range=day&desk=all&mode=money' &&
    s.sub === 'Recorded balances · Paper desks in EUR · Excludes kept holdings', s);
  await click('#histMeasure [data-measure="change"]');

  // Labels keep at least 56 px apart on every axis, at this width, for every preset.
  const spacing = await page.evaluate(`(${readHistorySpacing})()`);
  check('JOED-154', `${tag}: money, time and strip labels stay at least 56 px apart across all five ranges`, spacing.every(l => l.counts[0] >= 2 && l.counts[1] >= 1 &&
    [...l.y, ...l.x, ...l.strip].every(d => d >= 55.8)), spacing);

  // The phone: Curve uses the same desk and range rows as Summary.
  if (viewport.mobile) {
    const rows = await page.evaluate(ROWS);
    check('JOED-154', `${tag}: Follow and Change | Money share the row between desks and ranges`,
      rows.measure > rows.desks + 20 && Math.abs(rows.follow - rows.measure) <= 8 &&
      rows.range > rows.measure + 20 && rows.chart > rows.range, rows);
  }
  // Tab walks the tools in the order the eye reads them, row by row.
  const tools = await page.evaluate(TOOLS), walked = [];
  walked.push(await page.evaluate(`document.querySelector('.hist-tools button').focus(); ${FOCUSED_TOOL}`));
  for (let i = 1; i < tools.visual.length; i++) { await press(page, 'Tab'); walked.push(await page.evaluate(FOCUSED_TOOL)); }
  check('JOED-154', `${tag}: Tab walks Desks, Follow, Change | Money and the presets in the order they are seen`, walked.join() === tools.visual.join() &&
    tools.visual.join() === 'desk:all,desk:j,desk:joe,desk:joel,histFollow,show:change,show:money,range:1d,range:1w,range:1m,range:ytd,range:all', { walked, visual: tools.visual, rows: tools.rows });
  // Controls: the button opens the keys and the axis; Escape closes and
  // gives focus back, so does a click outside; nothing widens the page.
  s = await page.evaluate(`document.activeElement?.blur(); ${rangeClick('1d')};
    document.getElementById('histCtl').focus(); document.getElementById('histCtl').click(); ${DESIGN}`);
  check('JOED-154', `${tag}: Controls opens its list and the vertical axis, inside the page`, s.open && s.expanded === 'true' && s.pressedAxis.join() === 'auto' && !s.form && s.scrollWidth <= s.clientWidth, s);
  await press(page, 'Escape');
  s = await readAfterPaint(page, '', DESIGN);
  check('JOED-154', `${tag}: Escape closes Controls and returns focus to its button`, !s.open && s.expanded === 'false' && s.focused === 'histCtl', s);
  await click('#histCtl');
  await page.s('Input.dispatchMouseEvent', { type: 'mousePressed', x: 4, y: 4, button: 'left', clickCount: 1 });
  await page.s('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 4, y: 4, button: 'left', clickCount: 1 });
  s = await readAfterPaint(page, '', DESIGN);
  check('JOED-154', `${tag}: a click outside closes Controls`, !s.open && s.expanded === 'false', s);

  // The vertical axis. Max holds all kept history, so moving never rescales
  // (Controls closed first: on a phone it covers the chart).
  await click('#histCtl');
  s = await axis('max');
  await press(page, 'Escape');
  const held = await readAfterPaint(page, '', STATE);
  const moved = await pan(held);
  check('JOED-154', `${tag}: Max holds the axis while the window moves`, s.axis === 'max' && s.pressedAxis.join() === 'max' && moved.axis === 'max' && moved.x0 < held.x0 &&
    moved.ylo === s.ylo && moved.yhi === s.yhi, { s, moved });
  // Custom starts from the axis on screen and takes the reader's bounds; a
  // bound that cannot be read is refused with a reason and changes nothing.
  await click('#histCtl');
  s = await axis('custom');
  check('JOED-154', `${tag}: Custom starts from the axis on screen`, s.axis === 'custom' && s.form && s.min !== '' && s.max !== '' && s.ylo === Number(s.min.replace('−', '-').replace(',', '.')) &&
    s.yhi === Number(s.max.replace('−', '-').replace(',', '.')), s);
  const submit = (min, max) => readAfterPaint(page, `
    document.getElementById('histAxisMin').value = ${JSON.stringify(min)};
    document.getElementById('histAxisMax').value = ${JSON.stringify(max)};
    document.getElementById('histAxisForm').requestSubmit()`, DESIGN);
  s = await submit('−12', '30,5');
  check('JOED-154', `${tag}: Custom draws exactly the reader's bottom and top, in euros of change`, s.axis === 'custom' && s.ylo === -12 && s.yhi === 30.5 && !s.error &&
    JSON.parse(s.saved ?? '{}')['history.change']?.max === 30.5, s);
  s = await submit('4.950', '30');
  check('JOED-154', `${tag}: an unreadable bound is refused with a reason, the axis unchanged`, s.ylo === -12 && s.yhi === 30.5 && s.invalid === 'true' && /without grouping/.test(s.error), s);
  await press(page, 'Escape');
  await settle(page);

  if (theme === 'light') {
    // One fresh History load exercises both storage keys. Keep the custom
    // axis and start with the first-visit hint unseen.
    await page.evaluate(`localStorage.removeItem('${HINT_KEY}')`);
    await load(page, base, 'history', { direct: true });
    s = await state();
    check('JOED-154', `${tag}: the vertical axis is remembered in this browser`, s.measure === 'change' && s.axis === 'custom' && s.ylo === -12 && s.yhi === 30.5, s);
    const words = viewport.mobile ? /^Pinch to zoom$/ : /^(Ctrl|⌘) \+ scroll to zoom$/;
    check('JOED-154', `${tag}: the first visit shows the hint`, !s.hint.seen && s.hint.visibility === 'visible' && words.test(s.hint.text.replace(/\u00a0/g, ' ')), s.hint);
    const FOOT = ['.hist-foot', '#histCtl', '.hist-help', '.hist-cols'];
    await click('#histRange [data-range="1d"]');
    const before = await rects(FOOT);
    s = await pan(await view());
    const footMoves = moves(before, await rects(FOOT));
    check('JOED-154', `${tag}: the first drag or swipe retires the hint, and nothing moves`, s.hint.seen && s.hint.visibility === 'hidden' && !footMoves.length, { hint: s.hint, moved: footMoves });
    // Reload through a deep link so both the retired hint and the incoming
    // filters are checked on a fresh document before changing the hash live.
    await load(page, base, 'history?range=day&desk=j,joel&mode=money', { direct: true });
    s = await state();
    check('JOED-154', `${tag}: once retired the hint stays away after a reload`, s.hint.seen && s.hint.visibility === 'hidden', s.hint);
    check('JOED-154', `${tag}: #history?range=day&desk=j,joel&mode=money opens that view`, s.pressedRange.join() === '1d' && s.pressedDesks.join() === 'j,joel' && s.measure === 'money' &&
      s.axis === 'auto' && s.hash === '#results?view=curve&range=day&desk=j,joel&mode=money', s);
    await page.evaluate(`location.hash = '#history?range=week&desk=all&mode=change'`);
    await waitFor(page, `document.querySelector('#histChart > svg')?.dataset.measure === 'change'`);
    s = await readAfterPaint(page, '', DESIGN);
    check('JOED-154', `${tag}: a new address on History applies at once`, s.pressedRange.join() === '1w' && s.pressedDesks.join() === 'all' && s.measure === 'change' && s.axis === 'custom', s);
  }
  // Back to Auto: the default is not stored.
  await click('#histCtl');
  s = await axis('auto');
  check('JOED-154', `${tag}: Auto again re-fits and forgets the stored choice`, s.axis === 'auto' && !JSON.parse(s.saved ?? '{}')['history.change'], s);
  await press(page, 'Escape');
  await settle(page, `${rangeClick('1w')}; document.activeElement?.blur(); window.scrollTo(0, 0)`);
}
