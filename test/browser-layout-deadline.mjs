import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createContext, Script } from 'node:vm';
import { afterStableLayout } from '../scripts/browser/settled-layout.mjs';

const probe = new Script(`(${afterStableLayout})(['header.top'], read)`);

function layoutPage({ timed = true } = {}) {
  const frames = new Map(), timers = new Map();
  let frameId = 0, timerId = 0;
  const page = {
    time: 0, reads: [], measured: [], delays: [], frames, timers,
    fonts: { ready: Promise.resolve(), status: 'loaded' },
    box: { key: 'private label', top: 0, left: 0, height: 40, width: 120 },
  };
  const context = createContext({
    performance: { now: () => 0 }, Performance: { prototype: { now: () => page.time } },
    document: { fonts: page.fonts, documentElement: { clientWidth: 1024, scrollWidth: 1024 } },
    __audit: { rects() { page.reads.push(page.time); return [{ ...page.box }]; } },
    read(layout) { page.measured.push(page.time); return layout; },
    requestAnimationFrame(fn) { frames.set(frameId, fn); return frameId++; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  if (timed) {
    context.setTimeout = (fn, delay) => {
      page.delays.push(delay);
      timers.set(timerId, fn);
      return timerId++;
    };
    context.clearTimeout = id => timers.delete(id);
  }
  // Drain promise continuations between deliveries. Only the test advances time.
  async function start() {
    const outcome = {};
    probe.runInContext(context).then(value => { outcome.value = value; }, error => { outcome.error = error; });
    await setImmediate();
    return outcome;
  }
  function deliver(queue, at) {
    assert.equal(queue.size, 1, queue === timers ? 'expected one deadline timer' : 'expected one frame');
    const [[id, fn]] = queue;
    queue.delete(id);
    page.time = at;
    fn(0);
    return setImmediate();
  }
  function idle() {
    assert.equal(frames.size, 0, 'pending frame');
    assert.equal(timers.size, 0, 'pending timer');
  }
  return Object.assign(page, { context, start, idle, frame: at => deliver(frames, at), timer: at => deliver(timers, at) });
}

test('layout deadline accepts two matching frames at equal times or exactly 2000 ms and rejects 2001 ms', async () => {
  for (const timed of [false, true]) for (const end of [500, 2000, 2001]) {
    const page = layoutPage({ timed });
    const outcome = await page.start();
    await page.frame(500);
    assert.deepEqual(page.measured, []);
    await page.frame(end);
    if (end === 2001) {
      assert.match(outcome.error.message, /layout did not settle: .*"previous".*"current"/);
      assert.deepEqual(page.measured, []);
    } else {
      assert.equal(outcome.value.boxes[0].width, 120);
      assert.deepEqual(page.reads, [500, end]);
      assert.deepEqual(page.measured, [end]);
    }
    page.idle();
  }
});

for (const sampled of [false, true]) {
  test(`layout deadline wakes a stalled ${sampled ? 'second' : 'first'} frame and isolates the next probe`, async () => {
    const page = layoutPage();
    const outcome = await page.start();
    if (sampled) await page.frame(700);
    assert.equal(page.frames.size, 1);
    const [lateFrame] = page.frames.values();
    await page.timer(2000);
    assert.match(outcome.error.message, /layout did not settle: .*animation frame/);
    assert.doesNotMatch(outcome.error.message, /private|header|boxes/);
    assert.deepEqual(page.delays, [2000]);
    page.idle();

    page.time = 60000;
    const next = await page.start();
    lateFrame();
    await setImmediate();
    assert.deepEqual(page.reads, sampled ? [700] : []);
    assert.deepEqual(page.measured, []);
    await page.frame(60100);
    await page.frame(60200);
    assert.equal(next.value.clientWidth, 1024);
    assert.deepEqual(page.measured, [60200]);
    page.idle();
  });
}

test('layout deadline ignores a cancelled timer during the next probe and keeps font timeout diagnostics', async () => {
  const page = layoutPage();
  const first = await page.start();
  const [lateTimer] = page.timers.values();
  await page.frame(100);
  await page.frame(200);
  assert.equal(first.value.clientWidth, 1024);
  page.idle();

  const next = await page.start();
  await page.frame(300);
  lateTimer();
  assert.deepEqual(page.delays, [2000, 2000], 'the old timer cannot re-arm');
  page.fonts.status = 'loading';
  await page.frame(2200);
  assert.match(next.error.message, /layout did not settle: .*"previous".*"fonts":"loading"/);
  assert.deepEqual(page.reads, [100, 200, 300]);
  assert.deepEqual(page.measured, [200]);
  page.idle();
});

test('layout deadline starts after ready fonts and re-arms only the remainder across font changes', async () => {
  const page = layoutPage();
  const ready = Promise.withResolvers();
  page.fonts.ready = ready.promise;
  const outcome = await page.start();
  page.idle();
  page.time = 4000;
  ready.resolve();
  await setImmediate();
  await page.frame(4100);
  page.fonts.status = 'loading';
  await page.frame(4200);
  page.fonts.status = 'loaded';
  await page.frame(4300);
  page.fonts.ready = Promise.resolve();
  await page.frame(4400);
  await page.timer(5750);
  assert.deepEqual(page.delays, [2000, 250]);
  assert.deepEqual(page.measured, []);
  await page.frame(6000);
  assert.equal(outcome.value.scrollWidth, 1024);
  assert.deepEqual(page.reads, [4100, 4300, 4400, 6000]);
  assert.deepEqual(page.measured, [6000]);
  page.idle();
});

test('layout deadline rejects a nonfinite initial clock before scheduling work', async () => {
  for (const timed of [false, true]) {
    for (const time of [NaN, Infinity, -Infinity]) {
      const page = layoutPage({ timed });
      page.time = time;
      const outcome = await page.start();
      assert.match(outcome.error?.message ?? 'pending', /clock/);
      page.idle();
    }
  }
});

test('layout deadline rejects regressing and nonfinite frame times even without timers', async () => {
  for (const timed of [false, true]) {
    for (const time of [200, -1, NaN, Infinity, -Infinity]) {
      const page = layoutPage({ timed });
      const outcome = await page.start();
      await page.frame(500);
      await page.frame(time);
      assert.deepEqual(page.measured, []);
      assert.match(outcome.error?.message ?? 'pending', /clock/);
      page.idle();
    }
  }
});

test('layout deadline checks the same clock on early timers, loading frames and stalled waits', async () => {
  for (const source of ['nonfinite timer', 'regressing timer', 'loading', 'frame']) {
    const page = layoutPage();
    const outcome = await page.start();
    await page.frame(500);
    if (source === 'nonfinite timer') await page.timer(NaN);
    else if (source === 'regressing timer') await page.timer(499);
    else {
      await page.timer(1000);
      if (source === 'loading') page.fonts.status = 'loading';
      await page.frame(900);
    }
    assert.match(outcome.error.message, /clock/);
    assert.deepEqual(page.measured, []);
    page.idle();
  }
});

test('layout deadline handles both delivery orders at 2000 ms even without cancellation', async () => {
  for (const frameFirst of [true, false]) {
    const page = layoutPage();
    delete page.context.clearTimeout;
    delete page.context.cancelAnimationFrame;
    const outcome = await page.start();
    await page.frame(500);
    // Both callbacks are already queued. Do not yield between them.
    const first = frameFirst ? page.frame : page.timer;
    const second = frameFirst ? page.timer : page.frame;
    const turn = first(2000);
    assert.deepEqual(page.measured, frameFirst ? [2000] : []);
    await second(2000);
    await turn;
    if (frameFirst) assert.equal(outcome.value.scrollWidth, 1024);
    else assert.match(outcome.error.message, /animation frame/);
    assert.deepEqual(page.reads, frameFirst ? [500, 2000] : [500]);
    assert.deepEqual(page.measured, frameFirst ? [2000] : []);
    page.idle();
  }
});

test('layout deadline preserves scheduling, geometry and measurement errors despite failed cleanup', async () => {
  for (const source of ['request', 'rects', 'read', 'rejected read', 'rearm']) {
    const page = layoutPage();
    const failure = new Error(source);
    const fail = () => { throw failure; };
    const cleanup = () => { throw new Error('cleanup'); };
    page.context.clearTimeout = page.context.cancelAnimationFrame = cleanup;
    if (source === 'request') page.context.requestAnimationFrame = fail;
    if (source === 'rects') page.context.__audit.rects = fail;
    if (source === 'read') page.context.read = fail;
    if (source === 'rejected read') page.context.read = () => Promise.reject(failure);
    const outcome = await page.start();
    if (source === 'rearm') {
      page.context.setTimeout = fail;
      await page.timer(100);
    } else if (source !== 'request') {
      await page.frame(100);
      if (source !== 'rects') await page.frame(200);
    }
    assert.equal(outcome.error, failure);
    const reads = page.reads.length;
    if (page.timers.size) await page.timer(2000);
    if (page.frames.size) await page.frame(2001);
    assert.equal(page.reads.length, reads);
    assert.deepEqual(page.measured, []);
    page.idle();
  }
});
