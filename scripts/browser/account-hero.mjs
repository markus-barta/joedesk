// The whole account on Desk (JOED-156) in the real page, fed by the board
// server's own account stores (board.mjs accountScenario): first on wider
// screens, after the desks on phones; the value, its change for the range, Since start, Cash and the
// kept holdings each in its own currency; the seven ranges on their own
// stores; an honest note where a range is longer than the record; the
// tooltip and the keyboard reading; History's natural input; Controls with
// the vertical axis (Auto · Max · Custom); the
// first-visit hint, remembered; on wider screens the overview strip, on a
// phone Account details and no strip. A range change moves nothing.
// The page runs with reduced motion (configure), so every jump lands at once.
import { accountScenario, NOW } from './board.mjs';
import { returnToDesk } from './board-run.mjs';
import { clickAndPaint, readAfterPaint } from './gate.mjs';
import { waitFor } from './shots.mjs';
import { phoneAccountInView } from './desk-disclosures.mjs';

const DAY = 864e5;
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
const MOD = { Ctrl: 2, Shift: 8 };

// Check each visit, including the first 1M drawing before the return to 1M.
// Several daily ranges can share the same endpoints on a short record.
const RANGE_VISITS = ['1D', '5D', '1M', '6M', 'YTD', '1Y', 'All', '1M'];
function matchesAccountRange(r, state) {
  const source = r === '1D' || r === '5D' ? 'short' : 'daily';
  return state?.range === r && state.source === source && Array.isArray(state.pressed) &&
    state.pressed.length === 1 && state.pressed[0] === r &&
    Number.isFinite(state.x0) && Number.isFinite(state.x1) && state.x0 < state.x1;
}

export function matchesAccountRanges(readings) {
  return Array.isArray(readings) && readings.length === RANGE_VISITS.length &&
    RANGE_VISITS.every((r, i) => readings[i]?.r === r && matchesAccountRange(r, readings[i].state));
}

// Cache the design fixture's bounds across themes and viewports. Every drawing
// covers the last snapshot, but its rounded end can advance between clicks.
let designBounds;
function designAccountWindow(visit, r, state) {
  if (!designBounds) {
    const { short, daily } = accountScenario(NOW);
    designBounds = {
      short: Date.parse(short.points[0].t), daily: Date.parse(daily.days[0].t),
      lastSnapshot: Date.parse(short.points.at(-1).t),
    };
  }
  const { x0, x1, source, range, pressed, gaps } = state;
  const end = Number.isFinite(x1) ? Math.max(x1, designBounds.lastSnapshot) : designBounds.lastSnapshot;
  // The daily record covers a full month but starts later than 6M, YTD and 1Y.
  const start = r === '1D' ? end - DAY
    : r === '5D' ? Math.max(designBounds.short, end - 5 * DAY)
    : r === '1M' ? end - 30 * DAY
    : designBounds.daily;
  const ok = matchesAccountRange(r, state) && x1 === end && near(x0, start, 1000) && (r !== '5D' || gaps >= 1);
  return { visit, range: r, expected: { x0: start, x1: end }, observed: { x0, x1, source, range, pressed, gaps }, ok };
}

// Serialized into the page. Read the range from the drawing itself. Only
// gestures need the strip geometry, and only the initial view needs fonts.
export function accountState(view) {
  const hero = document.getElementById('acctHero'), svg = document.querySelector('#acctChart > svg'), note = document.getElementById('acctNote');
  if (view !== 'paged') hero.scrollIntoView({ block: 'center', behavior: 'instant' });
  const text = el => (el?.innerText ?? '').replace(/\s+/g, ' ').trim();
  const time = value => value?.trim() ? Number(value) : null;
  const range = {
    chip: document.querySelector('#acctChange .acct-rng')?.innerText ?? null, note: text(note), noteKind: note.dataset.kind,
    pressed: [...document.querySelectorAll('#acctRanges [aria-pressed="true"]')].map(b => b.dataset.acctRange),
    x0: time(svg?.dataset.x0), x1: time(svg?.dataset.x1), source: svg?.dataset.source ?? null, range: svg?.dataset.range ?? null,
    gaps: svg?.querySelectorAll('[data-gap]').length ?? 0, scrollY,
  };
  if (view === 'range' || view === 'paged') return range;
  const strip = document.getElementById('acctStrip');
  const box = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top + scrollY, bottom: r.bottom + scrollY, width: r.width, height: r.height }; };
  const chart = { ...range, k0: Number(strip.dataset.k0), k1: Number(strip.dataset.k1), stripOn: !strip.hasAttribute('data-off') && __audit.visible(strip),
    chart: box(document.getElementById('acctChart')), track: box(document.getElementById('acctTrack')), win: box(document.getElementById('acctWin')) };
  if (view !== 'initial') return chart;
  const sub = __audit.visible(document.getElementById('acctSub')) ? document.getElementById('acctSub') : document.getElementById('acctSubN');
  return { ...chart, history: hero.dataset.history, value: text(document.getElementById('acctValue')), valueSize: parseFloat(getComputedStyle(document.getElementById('acctValue')).fontSize),
    detailsClosed: document.getElementById('acctDetailsBtn').getAttribute('aria-expanded') === 'false' && !hero.querySelector('.acct-details'),
    hintStored: (() => { try { return localStorage.getItem('joe-board-chart-hint-v1'); } catch { return 'unavailable'; } })(),
    pointer: { coarse: matchMedia('(pointer: coarse)').matches, fine: __audit.visible(note.querySelector('.hint-fine')), touch: __audit.visible(note.querySelector('.hint-touch')) },
    worker: window.__joedesk.accountWorker?.() === true && !window.__joedesk.timings.some(t => t.reason === 'account-accept'),
    eyebrow: text(hero.querySelector('.acct-eyebrow')), change: text(document.getElementById('acctChange')),
    state: document.querySelector('#acctChange [data-clamp]')?.innerText ?? null,
    sub: text(sub), keptActions: sub.querySelectorAll('b.nowrap button, b.nowrap a, b.nowrap [tabindex]').length,
    points: Number(svg?.dataset.points ?? 0), label: svg?.getAttribute('aria-label') ?? '', now: Boolean(svg?.querySelector('[data-now]')),
    hero: box(hero), desk: box(document.querySelector('.hero-primary')), desks: box(document.getElementById('desks')),
    others: [...document.querySelectorAll('#heroL .display, .dcard .dnums .v')].filter(__audit.visible).map(e => parseFloat(getComputedStyle(e).fontSize)),
    innerHeight };
}

// Each click queues its draw on the next frame. Keep the second frame for
// resize observers, then record the range and its boxes before switching.
export async function readAccountRanges(selectors, read) {
  const readings = [];
  for (const r of ['1D', '5D', '1M', '6M', 'YTD', '1Y', 'All', '1M']) {
    const button = document.querySelector(`#acctRanges [data-acct-range="${r}"]`);
    if (!button) throw new Error('Missing account range control: ' + r);
    button.click();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    readings.push({ r, state: read('range'), boxes: __audit.rects(selectors) });
  }
  return readings;
}

async function click(page, at) {
  await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
  await page.s('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 });
  await page.s('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 });
}
export async function dragAccountStrip(page, from, to, steps = 6) {
  await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y });
  await page.s('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', clickCount: 1 });
  let x = from.x;
  const failures = [];
  try {
    for (let i = 1; i <= steps; i++) {
      const next = from.x + (to.x - from.x) * i / steps;
      await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: next, y: from.y, button: 'left', buttons: 1 });
      x = next;
    }
  } catch (error) { failures.push(error); }
  // Release at the last confirmed position even if a movement failed.
  try { await page.s('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y: failures.length ? from.y : to.y, button: 'left', clickCount: 1 }); }
  catch (error) { failures.push(error); }
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, 'Account strip drag and release failed');
}
const wheel = (page, at, { deltaX = 0, deltaY = 0, modifiers = 0 } = {}) => page.s('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX, deltaY, modifiers });
// Keys with their virtual key codes: Chrome moves focus on Tab only with one.
const CODES = { Tab: 9, Escape: 27, End: 35, Home: 36, ArrowLeft: 37, ArrowRight: 39 };
async function press(page, key, modifiers = 0) {
  const base = { key, code: key, windowsVirtualKeyCode: CODES[key], modifiers };
  await page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...base });
  await page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

export async function accountHeroChecks({ page, viewport, theme, check, rects, moves, snapshot, load, url }) {
  const tag = `${viewport.name} ${theme} whole account`;
  const readState = view => `(${accountState})(${JSON.stringify(view)})`;
  const state = (view = 'chart') => page.evaluate(readState(view));
  const paintedState = (view = 'chart') => readAfterPaint(page, '', readState(view));
  // These gesture setups change only the drawing on an already sized
  // chart. The layout sweep above still measures two frames per range.
  const range = async r => { await clickAndPaint(page, `#acctRanges [data-acct-range="${r}"]`); return state(); };
  // Desk has already settled after the theme check. Only a late worker
  // response can require another wait before reading the initial view.
  const historyReady = "document.getElementById('acctHero').dataset.history === 'ok'";
  let s = await page.evaluate(`${historyReady} ? ${readState('initial')} : null`);
  if (!s) {
    await waitFor(page, historyReady, 5000);
    s = await paintedState('initial');
  }
  const equity = snapshot.brokerAccount.equity.amount, digits = text => text.replace(/[^\d,]/g, '');
  check('JOED-156', `${tag}: the whole account incl. kept holdings in EUR follows the desks at every width, with its value from the feed`,
    s.history === 'ok' && s.hero.top > s.desks.bottom && /^€/.test(s.value) && digits(s.value) === equity.replace('.', ',') &&
    s.eyebrow.startsWith('Paper account') && s.eyebrow.includes('· incl. SXR8, TSLA') && s.detailsClosed, s);
  if (!viewport.mobile) check('JOED-156', `${tag}: Today is more prominent than the paper account`, s.others[0] > s.valueSize, { valueSize: s.valueSize, others: s.others });
  else check('JOED-156', `${tag}: on a phone the account, value to chart, fits above the bottom navigation after scrolling`, await phoneAccountInView(page), s);
  // 1M, recorded a month back: the change from the close standing at its start to now.
  const initial = designAccountWindow('initial', '1M', s);
  check('JOED-156', `${tag}: 1M shows the daily closes and the change for the month, ending now`,
    initial.ok && s.chip === '1M' && /^[+−]€[\d.]+,\d\d[+−][\d,]+%1M$/.test(s.change.replace(/\s+/g, '')) && !s.state && s.now && s.points >= 25,
    initial.ok ? s : initial);
  // The hint until the first drag, zoom or key press on any chart (one memory
  // for every chart, chart.js), remembered in this browser.
  const { hintStored, pointer } = s;
  check('JOED-156', `${tag}: the first-visit hint shows until the first move, then stays gone, in this pointer's words only`,
    hintStored === '1' ? s.noteKind !== 'hint' : s.noteKind === 'hint' && pointer.coarse === viewport.mobile && pointer.fine === !viewport.mobile && pointer.touch === viewport.mobile &&
      (viewport.mobile ? s.note === 'Pinch to zoom' : /^(Ctrl|⌘) \+ scroll to zoom$/.test(s.note)), { hintStored, noteKind: s.noteKind, note: s.note, pointer });
  check('JOED-156', `${tag}: the account history is read and converted in a worker`, s.worker);
  check('JOED-156', `${tag}: Since start asks for the account start in Settings; Cash; kept holdings each in its own currency, never actionable`,
    /No account start · set in Settings/.test(s.sub) && /Cash/.test(s.sub) && s.keptActions === 0 &&
    (viewport.mobile || /Kept holdings SXR8 € 12\.248,00 · TSLA \$ 441,20/.test(s.sub)), s);
  check('JOED-156', `${tag}: the Settings link leaves Max drawdown help tappable`, await page.evaluate(`(() => {
    const help = document.querySelector('#acctMaxDrawdown .term');
    const { left, top, width, height } = help.getBoundingClientRect();
    return [0.1, 0.5, 0.9].every(x => help.contains(document.elementFromPoint(left + width * x, top + height / 2)));
  })()`));
  // The Since start · Cash line keeps the lines reserved for the block's
  // content width, read as the container query reads it (app.css bands from
  // 240 px, proved in test/account-hero.mjs: below `below` px, the rule's
  // max-width below − 0.02 px), its text within them.
  const line = await page.evaluate(`(() => { const hero = document.getElementById('acctHero'), cs = getComputedStyle(hero);
    const box = [...hero.querySelectorAll('.acct-sub')].find(__audit.visible), lineHeight = parseFloat(getComputedStyle(box).lineHeight);
    const range = document.createRange(); range.selectNodeContents(box);
    const inset = ['borderLeftWidth', 'borderRightWidth', 'paddingLeft', 'paddingRight'].reduce((sum, k) => sum + parseFloat(cs[k]), 0);
    return { width: hero.getBoundingClientRect().width - inset, narrow: box.classList.contains('acct-narrow'),
      height: box.getBoundingClientRect().height, lineHeight, used: Math.round(range.getBoundingClientRect().height / lineHeight) }; })()`);
  const reserved = (line.narrow ? [[291, 4], [408, 3], [Infinity, 2]] : [[242, 10], [251, 9], [307, 8], [348, 7], [389, 6], [489, 5], [612, 4], [864, 3], [Infinity, 2]])
    .find(([below]) => line.width <= below - 0.02)[1];
  check('no-shift', `${tag}: the Since start · Cash line keeps the ${reserved} lines reserved at ${Math.round(line.width)} px of block, its text within them`,
    Math.abs(line.height - reserved * line.lineHeight) <= 0.5 && line.used <= reserved, { ...line, reserved });

  // Each range on its own store; a range longer than the record says since when it records.
  const SHIFT = ['#acctHero', '#acctValue', '#acctChange', '#acctSub', '#acctSubN', '#acctRanges', '#acctChart', '#acctStrip', '#acctNote', '#deskHero', '.hero-primary', '#desks', 'footer.foot'];
  const before = await rects(SHIFT), shifts = [];
  const seen = {};
  const readings = await page.evaluate(`(${readAccountRanges})(${JSON.stringify(SHIFT)}, ${accountState})`);
  for (const { r, state, boxes } of readings) {
    seen[r] = state;
    shifts.push(...moves(before, boxes).map(m => ({ r, ...m })));
  }
  check('no-shift', `${tag}: switching the seven ranges moves nothing`, !shifts.length, shifts.slice(0, 6));
  const windows = readings.map(({ state }, i) => designAccountWindow(i, RANGE_VISITS[i], state));
  const wrong = windows.filter(w => !w.ok);
  check('JOED-156', `${tag}: 1D and 5D draw the snapshots, the longer ranges the daily closes`,
    matchesAccountRanges(readings) && !wrong.length, wrong.length ? wrong : windows);
  check('JOED-156', `${tag}: a range longer than the record says since when it records and what the change covers`,
    /^History starts \d{1,2}\s\w{3}, \d\d:\d\d · 3\sdays ago$/.test(seen['5D'].note) && /^since /.test(seen['5D'].chip) &&
    /^\d+\sdays recorded since \d{1,2}\s\w{3}$/.test(seen['6M'].note) && /^since /.test(seen['6M'].chip) &&
    seen['1M'].noteKind !== 'note' && seen.All.noteKind !== 'note' && seen.All.chip === 'All', { '5D': [seen['5D'].note, seen['5D'].chip], '6M': [seen['6M'].note, seen['6M'].chip], All: seen.All.chip });

  // The tooltip and the keyboard reading: the same words, time and value.
  await page.s('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.evaluate(`document.querySelector('#acctRanges [data-acct-range="All"]').focus()`);
  await press(page, 'Tab');
  await press(page, 'ArrowLeft');
  const reading = await readAfterPaint(page, '', `(() => { const tip = document.getElementById('acctTip'), live = document.getElementById('acctLive');
    return { focused: document.activeElement?.id, on: tip.classList.contains('on'), tip: tip.innerText.replace(/\\s+/g, ' ').trim(), live: live.textContent.replace(/\\s+/g, ' ').trim(),
      name: document.getElementById('acctChart').getAttribute('aria-label'), help: document.getElementById(document.getElementById('acctChart').getAttribute('aria-describedby'))?.textContent ?? '' }; })()`);
  check('JOED-156', `${tag}: Tab reaches the chart; Left reads a recorded value aloud with the tooltip's own words`,
    reading.focused === 'acctChart' && reading.on && /Vienna time/.test(reading.live) && /€\s[\d.]+,\d\d/.test(reading.live) && reading.tip === reading.live &&
    /kept holdings included/.test(reading.name) && /Left and Right/.test(reading.help), reading);
  await press(page, 'Escape');
  // Controls opens and restores focus on Escape in the event handlers.
  const pop = await page.evaluate(`document.activeElement?.blur(); document.getElementById('acctCtl').click();
    ({ open: __audit.visible(document.getElementById('acctPop')), expanded: document.getElementById('acctCtl').getAttribute('aria-expanded'),
    text: [...document.querySelectorAll('#acctPop dl')].filter(__audit.visible).map(d => d.innerText).join(' '),
    fine: __audit.visible(document.querySelector('#acctPop .acct-keys.hint-fine')), touch: __audit.visible(document.querySelector('#acctPop .acct-keys.hint-touch')) })`);
  await page.evaluate(`document.getElementById('acctCtl').focus()`);
  await press(page, 'Escape');
  const closed = await page.evaluate(`({ open: __audit.visible(document.getElementById('acctPop')), focused: document.activeElement?.id })`);
  // Exactly one list shows: the finger's with touch, the mouse's with a mouse.
  check('JOED-156', `${tag}: Controls shows only this pointer's list (${viewport.mobile ? 'touch' : 'mouse'}) and closes on Escape, keeping focus`,
    pop.open && pop.expanded === 'true' && pop.fine === !viewport.mobile && pop.touch === viewport.mobile &&
    (viewport.mobile ? /Swipe sideways/.test(pop.text) && !/scroll sideways/.test(pop.text) : /scroll sideways/.test(pop.text) && /(Ctrl|⌘) \+ scroll/.test(pop.text) && !/Swipe sideways/.test(pop.text)) &&
    !closed.open && closed.focused === 'acctCtl', { pop, closed });
  await page.evaluate('document.activeElement?.blur()');

  // The vertical axis in Controls, JOED-154's (one choice for this chart, 'account'):
  // Max holds everything loaded while the window changes, Custom starts from
  // the axis on screen and takes the viewer's bounds (an unreadable one is
  // refused with its reason), Auto re-fits and forgets the stored choice.
  // With reduced motion, requestDraw updates the axis in one frame. Queue
  // the read after the action so it runs after that frame's draw callback.
  const axisAfter = action => page.evaluate(`(async () => {
    ${action};
    await new Promise(requestAnimationFrame);
    const svg = document.querySelector('#acctChart > svg'), field = id => document.getElementById(id);
    return { axis: svg?.dataset.axis ?? null, ylo: Number(svg?.dataset.ylo), yhi: Number(svg?.dataset.yhi), note: Boolean(svg?.querySelector('[data-axis-note]')),
      pressed: [...document.querySelectorAll('#acctAxis [data-axis]')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.axis),
      form: Boolean(field('acctAxisForm')) && !field('acctAxisForm').hidden, min: field('acctAxisMin')?.value ?? null, max: field('acctAxisMax')?.value ?? null,
      error: field('acctAxisError')?.textContent ?? '', invalid: field('acctAxisMin')?.getAttribute('aria-invalid') ?? null,
      saved: (() => { try { return JSON.parse(localStorage.getItem('joe-board-chart-axes-v1') ?? '{}').account ?? null; } catch { return 'unavailable'; } })() }; })()`);
  const axisChoose = mode => axisAfter(`document.querySelector('#acctAxis [data-axis="${mode}"]').click()`);
  const axisSubmit = (lo, hi) => axisAfter(`
    document.getElementById('acctAxisMin').value = ${JSON.stringify(lo)};
    document.getElementById('acctAxisMax').value = ${JSON.stringify(hi)};
    document.getElementById('acctAxisForm').requestSubmit()`);
  const bound = text => Number(String(text).replace('−', '-').replace(',', '.'));
  await page.evaluate(`document.getElementById('acctCtl').click()`);
  const held = await axisChoose('max');
  const wider = await axisAfter(`document.querySelector('#acctRanges [data-acct-range="6M"]').click()`);
  await clickAndPaint(page, '#acctRanges [data-acct-range="1M"]');
  check('JOED-156', `${tag}: Max holds everything loaded while the window changes, remembered for this chart`, held.axis === 'max' && held.pressed.join() === 'max' &&
    wider.axis === 'max' && wider.ylo === held.ylo && wider.yhi === held.yhi && held.saved?.mode === 'max', { held, wider });
  let axis = await axisChoose('custom');
  check('JOED-156', `${tag}: Custom starts from the axis on screen`, axis.axis === 'custom' && axis.form && axis.ylo === bound(axis.min) && axis.yhi === bound(axis.max) && axis.note, axis);
  axis = await axisSubmit('30000', '33000,5');
  check('JOED-156', `${tag}: Custom draws exactly the viewer's bottom and top, in euros`, axis.axis === 'custom' && axis.ylo === 30000 && axis.yhi === 33000.5 && !axis.error &&
    axis.saved?.min === 30000 && axis.saved?.max === 33000.5, axis);
  axis = await axisSubmit('30.000', '33000');
  check('JOED-156', `${tag}: an unreadable bound is refused with its reason, the axis unchanged`, axis.ylo === 30000 && axis.yhi === 33000.5 && axis.invalid === 'true' && /without grouping/.test(axis.error), axis);
  axis = await axisChoose('auto');
  check('JOED-156', `${tag}: Auto again re-fits and forgets the stored choice`, axis.axis === 'auto' && !axis.form && axis.saved === null, axis);
  await page.evaluate(`document.getElementById('acctCtl').focus()`);
  await press(page, 'Escape');
  await page.evaluate('document.activeElement?.blur()');

  if (!viewport.mobile) {
    // Natural input as on History: a plain wheel scrolls the page, ⌘/Ctrl zooms at the pointer,
    // a sideways wheel pans, double-click fits; the hint goes after the first move, remembered.
    s = await range('5D');
    const at = { x: s.chart.left + 58 + (s.chart.width - 72) * 0.5, y: s.chart.top + s.chart.height / 2 - s.scrollY };
    await wheel(page, at, { deltaY: -120 });
    const paged = await paintedState('paged');
    check('JOED-156', `${tag}: a plain vertical wheel scrolls the page, the window stays`, paged.scrollY < s.scrollY && paged.x0 === s.x0 && paged.x1 === s.x1, { scrollY: paged.scrollY });
    s = await state();
    const centre = s.chart.left + 58 + (s.chart.width - 72) * 0.5;
    await wheel(page, { x: centre, y: s.chart.top + s.chart.height / 2 - s.scrollY }, { deltaY: -100, modifiers: MOD.Ctrl });
    const zoomed = await paintedState();
    const anchor = (s.x0 + s.x1) / 2;
    check('JOED-156', `${tag}: Ctrl-wheel zooms in around the pointer; a zoomed window is no range`,
      zoomed.x1 - zoomed.x0 < (s.x1 - s.x0) * 0.9 && near((anchor - zoomed.x0) / (zoomed.x1 - zoomed.x0), 0.5, 0.03) && !zoomed.pressed.length && zoomed.noteKind !== 'hint' &&
      await page.evaluate(`(() => { try { return localStorage.getItem('joe-board-chart-hint-v1') === '1'; } catch { return true; } })()`), { s, zoomed });
    await wheel(page, { x: centre, y: zoomed.chart.top + zoomed.chart.height / 2 - zoomed.scrollY }, { deltaX: -60 });
    const panned = await paintedState();
    check('JOED-156', `${tag}: a sideways wheel moves back in time, same width`, panned.x1 < zoomed.x1 && near(panned.x1 - panned.x0, zoomed.x1 - zoomed.x0, 1000), { zoomed, panned });
    // The strip: its window drags; End on it returns to the newest value.
    check('JOED-156', `${tag}: the overview strip shows everything loaded and the window`, panned.stripOn && near(panned.k1 - panned.k0, 3 * DAY, 10 * 60e3) &&
      near(panned.win.left - panned.track.left, (panned.x0 - panned.k0) / (panned.k1 - panned.k0) * panned.track.width, 3), panned);
    const mid = { x: panned.win.left + panned.win.width / 2, y: panned.track.top + panned.track.height / 2 - panned.scrollY };
    await dragAccountStrip(page, mid, { x: mid.x - 40, y: mid.y });
    const dragged = await paintedState();
    const perPx = (dragged.k1 - dragged.k0) / dragged.track.width;
    check('JOED-156', `${tag}: dragging the strip's window 40 px moves the chart by 40 px of strip time`, near(panned.x0 - dragged.x0, 40 * perPx, 4 * perPx) && near(dragged.x1 - dragged.x0, panned.x1 - panned.x0, 1000), { panned, dragged, perPx });
    await page.evaluate(`document.getElementById('acctWin').focus()`);
    await press(page, 'End');
    const end = await paintedState();
    check('JOED-156', `${tag}: End on the strip's window returns to the newest value`, near(end.x1, end.k1, 1000), end);
    await page.evaluate('document.activeElement?.blur()');
    await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: centre, y: end.chart.top + end.chart.height / 2 - end.scrollY });
    const tip = await readAfterPaint(page, '', `(() => { const t = document.getElementById('acctTip'); return { on: t.classList.contains('on'), ...__audit.opaque(t), text: t.innerText }; })()`);
    check('AC-41', `${tag}: the account chart's tip is opaque and names the time and value`, tip.on && tip.bgAlpha === 1 && tip.opacity === 1 && /Vienna time/.test(tip.text) && /€/.test(tip.text), tip);
    await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: centre, y: end.chart.top + end.chart.height / 2 - end.scrollY });
    await page.s('Input.dispatchMouseEvent', { type: 'mousePressed', x: centre, y: end.chart.top + end.chart.height / 2 - end.scrollY, button: 'left', clickCount: 2 });
    await page.s('Input.dispatchMouseEvent', { type: 'mouseReleased', x: centre, y: end.chart.top + end.chart.height / 2 - end.scrollY, button: 'left', clickCount: 2 });
    const fit = await paintedState();
    check('JOED-156', `${tag}: double-click shows everything loaded`, near(fit.x0, fit.k0, 1000) && near(fit.x1, fit.k1, 1000), fit);
    await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
    // The strip's end edge dragged far left on 1M: the closes keep three days.
    s = await range('1M');
    await dragAccountStrip(page, { x: s.track.left + s.track.width - 2, y: s.track.top + s.track.height / 2 - s.scrollY }, { x: s.track.left + 4, y: s.track.top + s.track.height / 2 - s.scrollY }, 10);
    const narrow = await paintedState();
    check('JOED-156', `${tag}: dragging the strip's end edge keeps the closes' three days`, narrow.source === 'daily' && near(narrow.x1 - narrow.x0, 3 * DAY, 60e3) && !narrow.pressed.length, narrow);
    // Remembered in this browser: a reload shows no hint.
    await load(page, url, 'desk');
    const again = await state('range');
    check('JOED-156', `${tag}: the first-visit hint stays gone after a reload`, again.noteKind !== 'hint', again.noteKind);
    // The Settings link, a plain link the router follows, opens the account start.
    const link = await page.evaluate(`(() => { const a = document.querySelector('#acctSub a.set-link'); a.scrollIntoView({ block: 'center' }); const r = a.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, href: a.getAttribute('href') }; })()`);
    await click(page, link);
    const opened = await readAfterPaint(page, '', `({ on: document.getElementById('scr-settings').classList.contains('on'), top: document.getElementById('set-account')?.getBoundingClientRect().top, hash: location.hash, focus: document.activeElement.id })`);
    check('JOED-156', `${tag}: "set in Settings" opens Settings at the account start, with focus on its heading`, opened.focus === 'h-account' && link.href === '#settings/set-account' && opened.on && opened.top >= 0 && opened.top < 300 && /^#settings/.test(opened.hash), { link, opened });
    await returnToDesk(page);
  }
  // The same scope button opens account details at every width.
  s = await state();
  const controls = ['#acctDetailsBtn', '#acctRanges button', '#acctChart', '#deskHero'];
  const beforeDetails = await rects(controls);
  await clickAndPaint(page, '#acctDetailsBtn');
  const details = await page.evaluate(`(() => {
    const b = document.getElementById('acctDetailsBtn'), tip = document.querySelector('#tip.on.pinned .acct-details');
    return { expanded: b.getAttribute('aria-expanded'), described: b.getAttribute('aria-describedby'), visible: __audit.visible(tip),
      text: tip?.innerText.replace(/\\s+/g, ' ').trim(), keptActions: tip?.querySelectorAll('b.nowrap :is(button, a, [tabindex])').length };
  })()`);
  check('JOED-156', `${tag}: Account details explains the base currency and lists each kept holding in its own currency`,
    details.expanded === 'true' && details.described === 'tip' && details.visible && details.keptActions === 0 &&
    /^Base currency · EUR Desk results exclude kept holdings\. Each holding is shown in its own currency\. SXR8 € 12\.248,00 · TSLA \$ 441,20/.test(details.text) && (!viewport.mobile || !s.stripOn), { details, stripOn: s.stripOn });
  const withDetails = await rects(controls);
  await press(page, 'Escape');
  const closedDetails = await readAfterPaint(page, '', `({
    closed: document.activeElement?.id === 'acctDetailsBtn' && document.activeElement.getAttribute('aria-expanded') === 'false' &&
      !document.activeElement.hasAttribute('aria-describedby') && !document.querySelector('#tip.on'),
    boxes: __audit.rects(${JSON.stringify(controls)})
  })`);
  check('AC-39', `${tag}: Escape closes account details and returns focus to the info button`,
    closedDetails.closed);
  const shift = [...moves(beforeDetails, withDetails), ...moves(beforeDetails, closedDetails.boxes)];
  check('no-shift', `${tag}: account details leaves the range pills and chart in place`, !shift.length, shift);
}
