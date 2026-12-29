import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { pngColours } from '../scripts/browser/pixels.mjs';
import { settingsPng } from '../scripts/browser/settings-run.mjs';
import {
  MOUSE, TOUCH, VIEWPORTS, configure, load, pointerMedia, screenshotBytes, setPointer, settle, waitFor,
} from '../scripts/browser/shots.mjs';

const header = 'header.top', fourth = '#rtRows .rt-row:nth-child(4)', last = '#rtRows .rt-row:last-child';

async function readPointer(page, mobile) {
  assert.deepEqual(await page.evaluate('[scrollX, scrollY, navigator.maxTouchPoints]'), [0, 0, mobile ? 5 : 0]);
  return pointerMedia(page);
}

async function compare(page, viewport, selector, beyond) {
  const label = `${viewport.width}×${viewport.height} ${selector}`;
  assert.equal(await readPointer(page, viewport.mobile), viewport.mobile ? TOUCH : MOUSE);
  const clip = await page.evaluate(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height, scale: 1 };
  })()`);
  if (viewport.width === 1024 && selector === last) assert.ok(clip.y >= viewport.height, label);
  const options = { format: 'png', optimizeForSpeed: true, captureBeyondViewport: true, clip };
  const method = 'Page.captureScreenshot';
  const original = screenshotBytes((await page.s(method, options)).data);
  const pointer = await readPointer(page, viewport.mobile);
  if (viewport.mobile) {
    // Chrome can reapply its launch mouse preferences on a beyond-viewport
    // shot. Start both captures on touch, then compare the resulting media.
    await setPointer(page, true);
    await settle(page);
    assert.equal(await readPointer(page, true), TOUCH);
  } else assert.equal(pointer, MOUSE);
  const calls = [];
  const actual = await settingsPng({
    evaluate: page.evaluate,
    s(command, params) {
      calls.push([command, params]);
      return page.s(command, params);
    },
  }, selector);
  assert.deepEqual(calls, [[method, { ...options, captureBeyondViewport: beyond }]], label);
  assert.ok(actual.equals(original), `${label} PNG differs`);
  const { width, height } = pngColours(actual);
  assert.deepEqual([width, height], [Math.round(clip.width), Math.round(clip.height)], label);
  assert.equal(await readPointer(page, viewport.mobile), pointer, label);
}

test('Settings crops match the original PNG and pointer on desktop, offscreen and on a phone', async t => {
  const browser = await launch({ commandTimeout: 30000, hostRules: 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1' });
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -300) });
  board = await startBoard({ history });
  board.setNow(NOW);
  await board.push(snapshot);
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  for (const viewport of VIEWPORTS) {
    const { width, mobile } = viewport;
    await configure(page, viewport, 'light');
    await withFixtureClock(page, () => load(page, board.url, mobile ? 'desk' : 'system', { direct: true }));
    if (!mobile) {
      await waitFor(page, `document.querySelector('#rtRows .rt-row:nth-child(7)')?.offsetHeight`);
      await settle(page);
    }
    await compare(page, viewport, header, mobile);
    if (!mobile) {
      await compare(page, viewport, fourth, false);
      await compare(page, viewport, last, width === 1024);
    }
  }
  assert.deepEqual(page.errors, []);
  const origin = new URL(board.url).origin;
  assert.ok(page.requests.length);
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || new URL(r.url).origin !== origin), []);
});
