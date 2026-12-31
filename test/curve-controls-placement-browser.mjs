import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, at, scenario } from '../scripts/browser/board.mjs';
import { withDocumentScript, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { press, startHistoryRun } from '../scripts/browser/history-controls.mjs';
import { configure, functionalWaits, load, screenshotBytes, setViewport, THEMES, waitFor } from '../scripts/browser/shots.mjs';

const screens = [[390, 844], [430, 932], [360, 844], [1024, 768], [1440, 900]]
  .map(([width, height]) => ({ width, height, mobile: width < 700 }));
const changes = Array.from({ length: 24 }, (_, i) => ({
  snapshotAt: at(NOW, i - 24), deskId: 'j', kind: 'action', sourceLabel: 'Paper book', summary: `Watching setup ${i}.`,
}));

// Measure a single paint. A control inside a scroll box can have a perfectly
// plausible screen coordinate even when the box or a navigation bar hides it.
function measure() {
  const one = selector => document.querySelector(selector);
  const pop = one('#histControls'), button = one('#histCtl'), svg = one('#histChart > svg');
  const view = visualViewport, nav = one('.bottom-nav').getBoundingClientRect();
  const top = Math.max(view.offsetTop, one('header.top').getBoundingClientRect().bottom);
  const bottom = Math.min(view.offsetTop + view.height, nav.height ? nav.top : innerHeight);
  const rect = el => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    return { left, right, top, bottom };
  };
  const panel = rect(pop);
  const target = el => {
    if (!el || !el.getClientRects().length) return null;
    const r = rect(el), x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
    return { ...r, x, y, visible: r.top >= top && r.bottom <= bottom &&
      (el === button || (r.top >= panel.top && r.bottom <= panel.bottom)) &&
      el.contains(document.elementFromPoint(x, y)) };
  };
  const first = [...pop.querySelectorAll('dt')].find(el => el.getClientRects().length);
  // Later controls (especially the Desk changes filters) must not paint
  // through the card's stacking context anywhere inside the panel.
  const covered = [];
  for (let y = panel.top + 12; y <= panel.bottom - 8; y += 16) {
    for (const x of [panel.left + 18, (panel.left + panel.right) / 2, panel.right - 18])
      if (!pop.contains(document.elementFromPoint(x, y))) covered.push([x, y]);
  }
  const geometry = ['#histChart', '#histMini', '#histCompare', '.hist-foot', '#histHint', '#histWindowCaption',
    '#histCtl', '#histDrawdown', '.hist-cols'].map(sel => one(sel) && rect(one(sel)));
  const active = document.activeElement;
  return {
    screen: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
    top, bottom, left: view.offsetLeft, right: view.offsetLeft + view.width,
    under: { scrollX, scrollY, geometry, pageHeight: document.documentElement.scrollHeight, caption: one('#histWindowCaption')?.textContent,
      compare: one('#histCompare').textContent, domain: [svg.dataset.x0, svg.dataset.x1], hash: location.hash },
    overflow: Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, pop.scrollWidth - pop.clientWidth),
    open: !pop.hidden, expanded: button.getAttribute('aria-expanded'), trigger: target(button), covered,
    clean: !pop.hasAttribute('style') && !pop.hasAttribute('popover'),
    panel, visible: Math.min(bottom, panel.bottom) - Math.max(top, panel.top),
    height: pop.clientHeight, content: pop.scrollHeight, scroll: pop.scrollTop, overflowY: getComputedStyle(pop).overflowY,
    first: target(first), meaning: target(first?.nextElementSibling), words: first?.innerText,
    axis: target(one('#histAxis')), custom: target(one('#histAxis [data-axis=custom]')), auto: target(one('#histAxis [data-axis=auto]')),
    mode: one('#histAxis [aria-pressed=true]')?.dataset.axis, bounds: [Number(svg.dataset.ylo), Number(svg.dataset.yhi)],
    min: target(one('#histAxisMin')), max: target(one('#histAxisMax')), apply: target(one('#histAxisForm button')),
    error: target(one('#histAxisError')), message: one('#histAxisError').textContent,
    invalid: ['Min', 'Max'].map(id => one('#histAxis' + id).getAttribute('aria-invalid')),
    focus: active.id || active.dataset.axis || (active.matches('button') && active.innerText),
    saved: JSON.parse(localStorage.getItem('joe-board-chart-axes-v1') || '{}')['history.change'],
  };
}
const read = (page, action = '') => readAfterPaint(page, action, `(${measure})()`);
const position = (page, y) => read(page, `scrollBy(0, document.getElementById('histCtl').getBoundingClientRect().top - ${y})`);

async function activate(page, mobile, { x, y, visible = true }) {
  assert.ok(visible, `covered target at ${x}, ${y}`);
  if (mobile) {
    await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    // Let the half-pixel :active transform finish before comparing boxes.
    await waitFor(page, `!document.querySelector('.hist-foot :active')`);
  } else {
    for (const type of ['mousePressed', 'mouseReleased'])
      await page.s('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
  return read(page);
}

async function capture(page, name) {
  if (!process.env.JOED_QA_DIR) return;
  const { data } = await page.s('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(process.env.JOED_QA_DIR, `controls-${name}.png`), screenshotBytes(data));
}

function checkPanel(s, above, before) {
  const { panel, trigger } = s;
  assert.ok(s.open && s.expanded === 'true' && s.visible > 0 && s.overflow <= 0, JSON.stringify(s));
  assert.ok(panel.left >= s.left + 4 && panel.right <= s.right - 4 &&
    panel.top >= s.top + 4 && panel.bottom <= s.bottom - 4, JSON.stringify(s));
  assert.ok(above ? panel.bottom <= trigger.top - 4 : panel.top >= trigger.bottom + 4, JSON.stringify(s));
  assert.ok(Math.abs(s.visible - s.height) <= 1);
  assert.deepEqual(s.covered, []);
  if (before) assert.deepEqual(s.under, before.under);
}

function checkOpening(s, above, before, mobile) {
  checkPanel(s, above, before);
  assert.ok(s.trigger.visible && Math.abs(s.panel.right - s.trigger.right) < 1);
  assert.equal(s.focus, 'histCtl');
  assert.equal(s.scroll, 0);
  assert.equal(s.words, mobile ? 'Swipe sideways' : 'Drag, or scroll sideways');
  assert.ok(s.first.visible && s.meaning.visible, JSON.stringify(s));
  assert.equal(s.overflowY, 'auto');
}

async function escape(page, before) {
  await press(page, 'Escape');
  const s = await read(page);
  assert.deepEqual([s.open, s.expanded, s.clean, s.focus], [false, 'false', true, 'histCtl']);
  assert.deepEqual(s.under, before.under);
}

async function typeBound(page, text) {
  await page.evaluate('document.activeElement.select()');
  await page.s('Input.insertText', { text });
}

async function invalidBounds(page, mobile, start, above = false) {
  const custom = await activate(page, mobile, start.custom);
  checkPanel(custom, above, start);
  assert.equal(custom.mode, 'custom');
  assert.equal(custom.focus, 'histAxisMin');
  assert.ok(custom.min.visible && custom.max.visible && custom.apply.visible, JSON.stringify(custom));
  await typeBound(page, '4.950');
  await press(page, 'Tab');
  assert.equal((await read(page)).focus, 'histAxisMax');
  await typeBound(page, '30,5');
  const bad = await activate(page, mobile, custom.apply);
  checkPanel(bad, above, start);
  assert.deepEqual(bad.invalid, ['true', 'false']);
  assert.match(bad.message, /without grouping/);
  assert.equal(bad.focus, 'histAxisMin');
  assert.ok(bad.min.visible && bad.max.visible && bad.apply.visible && bad.error.visible, JSON.stringify(bad));
  assert.deepEqual(bad.bounds, custom.bounds);
  assert.deepEqual(bad.saved, custom.saved);
  return bad;
}

async function correctBounds(page, mobile, bad) {
  await typeBound(page, '−12');
  const fixed = await activate(page, mobile, bad.apply);
  checkPanel(fixed, false, bad);
  assert.deepEqual(fixed.invalid, ['false', 'false']);
  assert.equal(fixed.message, '');
  assert.deepEqual(fixed.bounds, [-12, 30.5]);
  assert.deepEqual([fixed.saved.min, fixed.saved.max], fixed.bounds);
  assert.ok(fixed.apply.visible);
  return fixed;
}

async function regular(page, screen, theme) {
  const { width, height, mobile } = screen, name = `${width}-${theme}`;
  await configure(page, screen, theme);
  const before = await position(page, 160);
  assert.deepEqual(before.screen, [width, height, theme]);
  assert.ok(Math.abs(before.trigger.top - 160) <= 1 && before.under.scrollY > 0);
  const near = await activate(page, mobile, before.trigger);
  checkOpening(near, false, before, mobile);
  assert.ok(near.axis.visible && near.custom.visible && near.content === near.height);
  assert.equal(near.mode, 'auto');
  await capture(page, name + '-near');
  const bad = await invalidBounds(page, mobile, near);
  await capture(page, name + '-error');
  const fixed = await correctBounds(page, mobile, bad);
  await escape(page, fixed);
  const again = await activate(page, mobile, before.trigger);
  checkOpening(again, false, before, mobile);
  assert.deepEqual(again.bounds, fixed.bounds);
  assert.equal(again.mode, 'custom');
  const reset = await activate(page, mobile, again.auto);
  checkPanel(reset, false, before);
  assert.equal(reset.mode, 'auto');
  assert.equal(reset.saved, undefined);
  await escape(page, reset);

  const end = await position(page, before.bottom - (before.trigger.bottom - before.trigger.top) - 12);
  const above = await activate(page, mobile, end.trigger);
  checkOpening(above, true, end, mobile);
  assert.ok(above.clean, 'the normal placement needs no overrides');
  assert.equal(above.height, near.height);
  assert.ok(above.axis.visible && above.custom.visible);
  await capture(page, name + '-above');
  const moved = await position(page, 160);
  checkOpening(moved, false, before, mobile);
  const outside = await activate(page, mobile, { x: 4, y: 4 });
  assert.deepEqual([outside.open, outside.expanded, outside.clean], [false, 'false', true]);
  return { name, top: near.top, bottom: near.bottom, panel: near.panel, visible: near.visible,
    above: above.panel, customError: bad.panel, scroll: bad.scroll, content: bad.content };
}

// Auto fits above even though there is more space below. Adding the form
// and its validation error should scroll the panel on the same side.
async function growInPlace(page) {
  const before = await position(page, 450);
  const above = await activate(page, false, before.trigger);
  checkOpening(above, true, before, false);
  assert.ok(above.clean);
  const bad = await invalidBounds(page, false, above, true);
  assert.ok(bad.content > bad.height && bad.scroll > 0);
  const settled = await read(page);
  assert.deepEqual(settled.panel, bad.panel);
  assert.equal(settled.scroll, bad.scroll);
  assert.equal(settled.focus, 'histAxisMin');
  const reset = await activate(page, false, bad.auto);
  checkPanel(reset, true, before);
  assert.deepEqual(reset.panel, above.panel);
  await escape(page, reset);
}

async function shortPhone(page, theme) {
  const phone = { width: 390, height: 540, mobile: true };
  await configure(page, phone, theme);
  const before = await position(page, 160);
  const near = await activate(page, true, before.trigger);
  checkOpening(near, false, before, true);
  assert.ok(!near.axis.visible && near.content > near.height);
  await capture(page, theme + '-short');
  let state;
  for (const id of ['auto', 'max', 'custom']) {
    await press(page, 'Tab');
    state = await read(page);
    checkPanel(state, false, before);
    assert.equal(state.focus, id);
    assert.ok(state.custom.visible && state.scroll > 0);
  }
  const bad = await invalidBounds(page, true, state);
  await capture(page, theme + '-short-error');
  await setViewport(page, { ...phone, height: 440 });
  const tight = await read(page);
  checkPanel(tight, false);
  assert.ok(tight.height < bad.height && tight.min.visible && tight.focus === 'histAxisMin', JSON.stringify(tight));
  for (const [id, key] of [['histAxisMax', 'max'], ['Apply', 'apply']]) {
    await press(page, 'Tab');
    const next = await read(page);
    checkPanel(next, false, tight);
    assert.equal(next.focus, id);
    assert.ok(next[key].visible);
  }
  // Reach the very end with a finger, even when the form alone is too tall.
  const { top, bottom } = tight.panel;
  for (const [type, y] of [['touchStart', bottom - 16], ['touchMove', top + 16], ['touchEnd']])
    await page.s('Input.dispatchTouchEvent', { type, touchPoints: y ? [{ x: 180, y }] : [] });
  await waitFor(page, `(() => { const p = document.getElementById('histControls');
    return p.scrollHeight - p.clientHeight - p.scrollTop < 1 })()`);
  const last = await read(page);
  checkPanel(last, false, tight);
  assert.ok(last.error.visible && last.apply.visible);
  await capture(page, theme + '-tight');
  await escape(page, last);

  await setViewport(page, screens[0]);
  const start = await position(page, 160);
  const again = await activate(page, true, start.trigger);
  checkOpening(again, false, start, true);
  assert.ok(again.scroll === 0 && again.message === '' && again.content > again.height);
  const editing = await activate(page, true, again.custom);
  await page.s('Emulation.setPageScaleFactor', { pageScaleFactor: 1.2 });
  const zoom = await read(page);
  checkPanel(zoom, false);
  assert.ok(zoom.right - zoom.left < phone.width && zoom.height < editing.height);
  assert.ok(zoom.min.visible && zoom.apply.visible && zoom.focus === 'histAxisMin');
  await page.s('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
  const above = await position(page, 680);
  checkPanel(above, true);
  assert.ok(above.min.visible && above.apply.visible && above.focus === 'histAxisMin');
  const reset = await activate(page, true, above.auto);
  assert.equal(reset.mode, 'auto');
  const closed = await activate(page, true, reset.trigger);
  assert.deepEqual([closed.open, closed.expanded, closed.clean], [false, 'false', true]);
  return { theme, short: near.panel, shortScroll: bad.scroll, tight: tight.panel, lastScroll: last.scroll, zoom: zoom.panel };
}

test('Curve Controls fits between the bars on a scrolling paper board', async t => {
  if (process.env.JOED_QA_DIR) await mkdir(process.env.JOED_QA_DIR, { recursive: true });
  const { browser, board } = await startHistoryRun(t, scenario());
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await page.s('Emulation.setFocusEmulationEnabled', { enabled: true });
  await configure(page, screens[0], 'light');
  const seed = `localStorage.setItem('joe-board-observed-events-v1',
    JSON.stringify({ schema: 'inspr.joe.observed-events.v1', events: ${JSON.stringify(changes)} }))`;
  await withDocumentScript(page, seed, () => withFixtureClock(page, () =>
    load(page, board.url, 'results?view=curve&range=day&desk=all&mode=change', { direct: true })));
  await waitFor(page, `document.querySelector('#events li')?.textContent.includes('Watching setup 23.') &&
    document.querySelector('#histChart > svg')?.dataset.axis === 'auto'`);
  await page.evaluate("document.getElementById('histChart').focus({ preventScroll: true })");
  await press(page, 'ArrowLeft', 8);
  await waitFor(page, `document.querySelector('#histWindowCaption')?.textContent.includes('Vienna')`);
  await press(page, 'Escape');
  await page.evaluate(`window.controlWrites = [];
    for (const method of ['setItem', 'removeItem', 'clear']) {
      const original = Storage.prototype[method];
      Storage.prototype[method] = function (...args) {
        window.controlWrites.push(args[0]);
        return original.apply(this, args);
      };
    }`);
  for (const theme of THEMES) {
    const report = await shortPhone(page, theme);
    if (process.env.JOED_QA_DIR) t.diagnostic(JSON.stringify(report));
  }
  for (const screen of screens) for (const theme of THEMES) {
    const report = await regular(page, screen, theme);
    if (process.env.JOED_QA_DIR) t.diagnostic(JSON.stringify(report));
  }
  await growInPlace(page);
  // Only the existing Custom, corrected Apply and Auto choices may persist.
  const choices = THEMES.length * (2 + 3 * screens.length) + 2;
  assert.deepEqual(await page.evaluate('controlWrites'), Array(choices).fill('joe-board-chart-axes-v1'));
  assert.deepEqual(page.errors, []);
  assert.equal(page.routing.errors, 0);
  const favicon = new URL('/favicon.ico', board.url).href;
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || !(r.url.startsWith(board.url) || r.url === favicon)), []);
});
