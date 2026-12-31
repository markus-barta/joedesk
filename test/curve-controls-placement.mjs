import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { htmlDocument } from './fixtures/preview-dom.mjs';

const { initHistoryControls } = await import('../public/joe/history.js');
const { boardSession } = await import('../public/joe/transport.js');

// Drive the real open/close handler, with independently movable layout and
// visual viewports. Only the browser test needs a chart or real text metrics.
function controls(t, { layer = true, visual = true } = {}) {
  const document = htmlDocument(`<header class="top"></header><div class="hist-foot">
    <button id="histCtl" aria-expanded="false"></button><div id="histControls" hidden><dl></dl></div>
    </div><nav class="bottom-nav"></nav>`);
  const button = document.getElementById('histCtl'), pop = document.getElementById('histControls');
  const foot = { top: 160, bottom: 204, left: 26, right: 364, width: 338 };
  const nav = { top: 775, height: 69 };
  document.documentElement = { clientHeight: 844 };
  document.querySelector('header.top').getBoundingClientRect = () => ({ bottom: 54 });
  document.querySelector('.bottom-nav').getBoundingClientRect = () => nav;
  pop.parentElement.getBoundingClientRect = t.mock.fn(() => foot);
  const closest = button.closest.bind(button);
  button.closest = selectors => selectors.split(',').map(s => closest(s.trim())).find(Boolean);
  button.getClientRects = () => [foot];
  if (layer) pop.showPopover = () => pop.setAttribute('popover', pop.popover);
  pop.clientHeight = pop.scrollHeight = 515;
  pop.getBoundingClientRect = () => ({ left: foot.left, right: foot.right, bottom: foot.top - 6,
    top: foot.top - 6 - pop.clientHeight, width: parseFloat(pop.style.maxWidth) || foot.width });

  const view = Object.assign(new EventTarget(), { width: 390, height: 844, offsetTop: 0, offsetLeft: 0 });
  const window = Object.assign(new EventTarget(), { visualViewport: visual ? view : undefined });
  const events = new EventTarget(), focus = new EventTarget();
  document.addEventListener = events.addEventListener.bind(events);
  pop.addEventListener = focus.addEventListener.bind(focus);
  let click;
  button.addEventListener = (name, fn) => { if (name === 'click') click = fn; };
  const frames = new Map(), observers = new Map();
  let next = 0;
  const observer = kind => class {
    constructor(fn) { observers.set(kind, fn); }
    observe() {}
    disconnect() { observers.delete(kind); }
  };
  const globals = { document, window, innerWidth: 390, innerHeight: 844,
    ResizeObserver: observer('size'), MutationObserver: observer('hidden'),
    requestAnimationFrame(fn) { frames.set(++next, fn); return next; }, cancelAnimationFrame(id) { frames.delete(id); } };
  const previous = Object.keys(globals).map(key => [key, globalThis[key]]);
  t.after(() => {
    window.dispatchEvent(new Event('pagehide'));
    for (const [key, value] of previous) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  Object.assign(globalThis, globals);
  initHistoryControls({ schedule: assert.fail });
  function paint() {
    assert.equal(frames.size, 1);
    const [frame] = frames.values();
    frames.clear();
    frame();
    assert.equal(frames.size, 0);
  }
  return { button, click, events, focus, foot, frames, nav, observers, paint, pop, view };
}

test('Curve prefers an exact fit above and keeps its side until scroll or resize', t => {
  const { click, foot, observers, paint, pop, view } = controls(t);
  Object.assign(foot, { top: 198, bottom: 242 });
  pop.clientHeight = pop.scrollHeight = 130; // 198 - 6 - (54 + 8). There is much more room below.
  click();
  const bounds = () => [pop.style.top, pop.style.bottom, pop.style.maxHeight];
  assert.deepEqual(pop.style, {}, 'the default CSS fits');
  assert.ok(!pop.hasAttribute('popover'));
  pop.scrollHeight = 730;
  observers.get('size')();
  paint();
  assert.deepEqual(bounds(), ['auto', '652px', '130px'], 'growing content stays above');
  view.dispatchEvent(new Event('scroll'));
  paint();
  assert.deepEqual(bounds(), ['248px', 'auto', '519px']);
  pop.scrollHeight = 129;
  observers.get('size')();
  paint();
  assert.deepEqual(bounds(), ['248px', 'auto', '519px'], 'shrinking content stays below');
  window.dispatchEvent(new Event('resize'));
  paint();
  assert.deepEqual(bounds(), ['auto', '652px', '130px']);
  Object.assign(foot, { top: 392.5, bottom: 436.5 });
  pop.scrollHeight = 515;
  window.dispatchEvent(new Event('scroll'));
  paint();
  assert.deepEqual(bounds(), ['auto', '457.5px', '324px'], 'prefer above on a tie, round available height down');
});

test('Curve intersects the visual viewport with both bars, even as the keyboard pans past the trigger', t => {
  const { click, paint, pop, view } = controls(t);
  click();
  assert.equal(pop.style.maxHeight, '557px');
  Object.assign(view, { width: 310, height: 350, offsetLeft: 38, offsetTop: 120 });
  view.dispatchEvent(new Event('resize'));
  view.dispatchEvent(new Event('scroll'));
  paint();
  assert.deepEqual([pop.style.left, pop.style.maxWidth, pop.style.top, pop.style.maxHeight], ['46px', '294px', '210px', '252px']);
  view.offsetTop = 300;
  view.dispatchEvent(new Event('scroll'));
  paint();
  assert.deepEqual([pop.style.top, pop.style.maxHeight], ['308px', '334px']);
  Object.assign(view, { offsetTop: 0, height: 150 });
  view.dispatchEvent(new Event('resize'));
  paint();
  assert.deepEqual([pop.style.bottom, pop.style.maxHeight], ['702px', '80px']);
});

test('Curve falls back to the footer and layout viewport with no visible bottom bar', t => {
  const { click, nav, pop } = controls(t, { layer: false, visual: false });
  Object.assign(nav, { top: 0, height: 0 });
  click();
  assert.deepEqual([pop.style.left, pop.style.top, pop.style.maxHeight], ['0px', '50px', '626px']);
});

test('inactive Controls do no placement work, and every dismissal cancels pending work before reopening', t => {
  const { button, click, events, focus, frames, observers, pop, view } = controls(t);
  const reads = pop.parentElement.getBoundingClientRect.mock;
  const signedOut = t.mock.method(boardSession, 'signedOut', () => true);
  click();
  signedOut.mock.restore();
  document.hidden = true;
  click();
  document.hidden = false;
  button.parentElement.setAttribute('inert', '');
  click();
  button.parentElement.removeAttribute('inert');
  assert.ok(pop.hidden);
  assert.equal(reads.callCount(), 0);
  const targets = [[window, 'scroll'], [window, 'resize'], [window, 'pagehide'], [view, 'scroll'], [view, 'resize'],
    [events, 'keydown'], [events, 'pointerdown'], [events, 'visibilitychange'], [focus, 'focusin']];
  for (const dismiss of [
    click,
    () => events.dispatchEvent(new Event('pointerdown')),
    () => events.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })),
    () => { pop.hidden = true; observers.get('hidden')(); },
    () => { document.hidden = true; events.dispatchEvent(new Event('visibilitychange')); document.hidden = false; },
    () => window.dispatchEvent(new Event('pagehide')),
  ]) {
    pop.scrollTop = 90;
    click();
    assert.equal(pop.scrollTop, 0);
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    for (const [target, name] of targets) assert.equal(getEventListeners(target, name).length, 1, name);
    const before = reads.callCount();
    window.dispatchEvent(new Event('resize'));
    assert.equal(frames.size, 1);
    dismiss();
    assert.ok(pop.hidden && !pop.hasAttribute('popover'));
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(observers.size, 0);
    for (const [target, name] of targets) assert.equal(getEventListeners(target, name).length, 0, name);
    view.dispatchEvent(new Event('scroll'));
    assert.equal(frames.size, 0);
    assert.equal(reads.callCount(), before);
  }
});
