import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { prepareP6Page, waitForTouchConfirmation } from '../scripts/browser/p6-viewports.mjs';
import { screenshot } from '../scripts/browser/shots.mjs';

test('P6 keeps both paint frames and fast lossless capture on each fresh page', async () => {
  const events = [];
  const viewport = { width: 390, height: 844, mobile: true };
  const page = {
    s(method, params) {
      if (method === 'Page.addScriptToEvaluateOnNewDocument') return;
      if (method === 'Emulation.setDeviceMetricsOverride') return events.push(params.height);
      assert.equal(method, 'Page.captureScreenshot');
      events.push(params);
      return { data: 'AQID' };
    },
    evaluate: source => runInNewContext(source, {
      document: { documentElement: { scrollHeight: 1700 } },
      requestAnimationFrame(fn) { events.push('frame'); fn(); },
      setTimeout(fn, ms) { events.push(ms); fn(); },
    }),
  };
  await prepareP6Page(page);
  assert.deepEqual(await screenshot(page, viewport), Buffer.from([1, 2, 3]));
  assert.deepEqual(events, [
    1700, 'frame', 'frame', 0,
    { format: 'png', optimizeForSpeed: true, captureBeyondViewport: false },
    844, 'frame', 'frame', 0,
  ]);
});

// Simulate the remaining confirmation time after the revealed screenshot.
// Keep the browser's frame callbacks separate from the host's polling clock.
function confirmation(t, remaining) {
  let now = 0;
  const frames = [];
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { now += ms; fn(); });
  const page = {
    s() {},
    evaluate: source => runInNewContext(source, {
      document: { getElementById: id => id === 'appVersion' && {
        dataset: now < remaining ? { copyState: 'copied' } : {},
      } },
      requestAnimationFrame(fn) { frames.push(now); fn(); },
      setTimeout(fn) { fn(); },
    }),
  };
  return { page, frames, get elapsed() { return now; } };
}

test('keyboard reveal needs no confirmation delay before blur and hover', async t => {
  const clock = confirmation(t, Infinity);
  await prepareP6Page(clock.page);
  await waitForTouchConfirmation(clock.page, { mobile: false });
  assert.equal(clock.elapsed, 0);
  assert.deepEqual(clock.frames, []);
});

test('touch waits only for outstanding feedback and settles after it clears', async t => {
  const clock = confirmation(t, 350);
  await prepareP6Page(clock.page);
  await waitForTouchConfirmation(clock.page, { mobile: true });
  assert.ok(clock.elapsed >= 350 && clock.elapsed < 366);
  assert.deepEqual(clock.frames, [clock.elapsed, clock.elapsed]);
});

test('stuck touch confirmation still fails at the original deadline', async t => {
  const clock = confirmation(t, Infinity);
  await prepareP6Page(clock.page);
  await assert.rejects(waitForTouchConfirmation(clock.page, { mobile: true }), /timed out waiting/);
  assert.ok(clock.elapsed >= 2150 && clock.elapsed <= 2250);
  assert.deepEqual(clock.frames, []);
});
