import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { createPlaces, parseRoute, routeHash } from '../public/joe/route.js';

// Keep delivery under the test's control, including a callback already queued
// when its observer disconnects or its timer is cleared.
function board(hash = '#system/set-about', { observer = true } = {}) {
  const observers = new Set(), timers = new Map(), writes = [], scrolls = [];
  let time = 0, seq = 0;
  const layout = { y: 1200, max: 3000, header: 60, inert: false };
  const heading = Object.assign(new EventTarget(), {
    isConnected: true,
    closest: selector => selector.includes('[inert]') && layout.inert ? section : null,
    getBoundingClientRect() {
      const top = layout.y + 20 - win.scrollY;
      return { top, bottom: top + 32, height: 32 };
    },
  });
  const section = {
    id: 'set-about',
    matches: selector => selector === '.set-sec',
    querySelector: selector => selector === 'h2[tabindex="-1"]' ? heading : null,
    scrollIntoView(options) {
      assert.equal(options.block, 'start');
      scrolls.push(this.id);
      win.scrollTo(0, layout.y - 72);
    },
  };
  const header = { getBoundingClientRect: () => ({ bottom: layout.header }) };
  const document = {
    documentElement: {}, body: { dataset: {} }, activeElement: null,
    getElementById: id => id === section.id ? section : null,
    querySelector: selector => selector === 'header.top' ? header : null,
  };
  const win = {
    document, location: { hash }, innerHeight: 844, scrollY: 0,
    history: {
      state: null,
      replaceState(state, _, url) {
        writes.push('replace');
        this.state = state;
        if (url) win.location.hash = new URL(url, 'https://board.test/').hash;
      },
      pushState(state, _, url) {
        writes.push('push');
        this.state = state;
        win.location.hash = new URL(url, 'https://board.test/').hash;
      },
    },
    scrollTo(_x, y) { win.scrollY = Math.min(layout.max, Math.max(0, y)); },
    performance: { now: () => time },
    setTimeout(fn, delay) { timers.set(++seq, { fn, at: time + delay }); return seq; },
    clearTimeout(id) { timers.delete(id); },
    ResizeObserver: observer ? class {
      constructor(callback) { this.callback = callback; }
      observe(node) { if (node === document.documentElement) observers.add(this); }
      disconnect() { observers.delete(this); }
    } : undefined,
  };
  const places = createPlaces(win, { wait: 150 });
  return {
    places, win, layout, heading, section, observers, timers, writes, scrolls,
    // The ordering in app.js is significant. The canonical URL has lost the
    // anchor by the time showSection scrolls and focuses. Await open() to
    // let that turn's microtasks run before delivering any resize.
    async open(focus = heading) {
      assert.equal(places.step(), true);
      const route = parseRoute(win.location.hash);
      places.replace('/joe/' + routeHash(route));
      document.body.dataset.screen = route.screen;
      places.abandon();
      section.scrollIntoView({ block: 'start' });
      document.activeElement = focus;
    },
    grow(by) {
      layout.y += by;
      for (const o of [...observers]) o.callback([]);
    },
    tick(ms, deliver = true) {
      time += ms;
      if (deliver) for (const [id, timer] of timers) if (timer.at <= time) { timers.delete(id); timer.fn(); }
    },
    idle() {
      assert.equal(observers.size, 0);
      assert.equal(timers.size, 0);
      assert.equal(getEventListeners(heading, 'blur').length, 0);
    },
  };
}

test('only an obscured heading needs another scroll, including after a second late render', async () => {
  for (const hash of ['#system/set-about', '#settings/set-%61bout?from=link', '#settings/set-appearance']) {
    const b = board(hash);
    if (hash.endsWith('appearance')) b.section.id = 'set-appearance';
    await b.open();
    assert.equal(b.win.location.hash, routeHash(parseRoute(hash)));
    assert.equal(b.places.step(), false, 'the second event takes up no new entry');
    b.grow(0);
    b.grow(200);
    assert.equal(b.scrolls.length, 1, 'visible during the first change');
    b.grow(700);
    assert.equal(b.scrolls.length, 2, 'pushed past the viewport');
    assert.equal(b.heading.getBoundingClientRect().top, 92);
    b.grow(-50);
    assert.equal(b.scrolls.length, 3, 'now underneath the sticky header');
    b.layout.max = b.win.scrollY + 500;
    b.grow(800);
    b.grow(0);
    assert.equal(b.win.scrollY, b.layout.max);
    assert.equal(b.scrolls.length, 4, 'a visible clamped arrival stays put');
    assert.equal(b.win.document.activeElement, b.heading);
    assert.deepEqual(b.writes, ['replace', 'replace']);
    b.places.abandon();
    b.idle();
  }
});

test('reader intent cancels even before the first delivery, with or without a subsequent scroll', async () => {
  for (const type of ['wheel', 'touchstart', 'mousedown', 'keydown']) {
    for (const immediate of [true, false]) {
      const b = board();
      const opening = b.open();
      if (!immediate) await opening;
      b.places.abandon(new Event(type));
      await opening;
      if (type !== 'keydown') b.win.scrollTo(0, 0);
      b.grow(1500);
      assert.equal(b.scrolls.length, 1, type);
      b.idle();
    }
  }
});

test('leaving the heading, changing route, expiry and teardown end the wait permanently', async () => {
  for (const stop of [
    b => b.heading.dispatchEvent(new Event('blur')),
    b => { b.win.document.activeElement = null; },
    b => { b.heading.isConnected = false; },
    b => { b.layout.inert = true; },
    b => { b.win.document.body.dataset.screen = 'desk'; },
    b => { b.win.location.hash = '#system?other'; },
    b => { b.win.history.state = { joeEntry: 'next' }; },
    b => b.places.replace('/joe/#desk'),
    b => b.places.push('/joe/#results'),
    b => b.places.arrive(0),
    b => b.tick(150),
    b => b.tick(150, false), // background timer not delivered yet
    b => b.places.abandon(),
    b => b.places.flush(new Event('pagehide')),
  ]) {
    const b = board();
    await b.open();
    assert.equal(b.observers.size, 1);
    const [queued] = b.observers;
    stop(b);
    b.grow(1000);
    b.win.document.activeElement = b.heading;
    queued.callback([]);
    assert.equal(b.scrolls.length, 1, String(stop));
    b.idle();
  }
});

test('a stale resize, blur or deadline cannot act on a later arrival or a saved numeric place', async () => {
  const b = board();
  await b.open();
  assert.equal(b.observers.size, 1);
  const [resize] = b.observers, [expiry] = b.timers.values();
  const [blur] = getEventListeners(b.heading, 'blur');
  b.win.location.hash = '#settings/set-about';
  b.win.history.state = null;
  await b.open();
  b.layout.y += 1000;
  resize.callback([]);
  expiry.fn();
  blur();
  assert.equal(b.scrolls.length, 2);
  b.grow(0);
  assert.equal(b.scrolls.length, 3, 'the newer arrival is still observed');
  b.places.arrive(4200);
  b.layout.max = 5000;
  expiry.fn();
  resize.callback([]);
  assert.equal(b.win.scrollY, 3000, 'old delivery does not restore the pending number');
  b.grow(0);
  assert.equal(b.win.scrollY, 4200);
  b.idle();
});

test('Back to a canonical entry restores the reader’s place even if the old heading still has focus', async () => {
  const b = board();
  await b.open();
  b.grow(900);
  b.places.abandon(new Event('wheel'));
  b.win.scrollTo(0, 1700);
  b.places.flush();
  const saved = b.win.history.state;
  assert.equal(saved.joeScrollY, 1700);
  b.places.push('/joe/#desk');
  b.places.arrive(0);
  b.win.location.hash = '#system';
  b.win.history.state = saved;
  assert.equal(b.places.step(), true);
  b.layout.max = 800;
  b.places.arrive(b.places.saved());
  await Promise.resolve();
  b.layout.max = 5000;
  b.grow(1200);
  assert.equal(b.win.scrollY, 1700);
  assert.deepEqual(b.writes, ['replace', 'replace', 'replace', 'push']);
  b.idle();
});

test('ordinary arrivals, unrelated focus, frozen content and browsers without observation stay alone', async () => {
  for (const hash of ['#system', '#settings', '#desk/set-about', '#results/set-about', '#system/unknown', '#settings/set-log']) {
    const b = board(hash);
    await b.open();
    b.grow(1000);
    assert.equal(b.scrolls.length, 1, hash);
    b.idle();
  }
  const frozen = board();
  frozen.layout.inert = true;
  for (const b of [frozen, board(undefined, { observer: false })]) {
    await b.open();
    b.grow(1000);
    assert.equal(b.scrolls.length, 1);
    b.idle();
  }
  const b = board();
  await b.open(new EventTarget());
  b.win.document.activeElement = b.heading;
  b.grow(1000);
  b.idle();
  assert.equal(b.scrolls.length, 1, 'later focus cannot start a missed bookmark');
});
