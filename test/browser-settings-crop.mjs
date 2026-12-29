import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { settingsPng } from '../scripts/browser/settings-run.mjs';

const header = 'header.top', fourth = '#rtRows .rt-row:nth-child(4)', last = '#rtRows .rt-row:last-child';
const png = { format: 'png', optimizeForSpeed: true };
const capture = 'Page.captureScreenshot';
const bytes = Buffer.from([1, 2, 255]);

// Execute exactly the expression sent to Chrome. Each screenshot gets one
// query and one rectangle, even when the viewport evidence is incomplete.
function probe(width = 1440, height = 1000) {
  const calls = [], child = {};
  const box = { left: 10.25, top: 20.125, width: 63.5, height: 41.75 };
  const section = {
    currentCSSZoom: 1, contains: node => node === child,
    getBoundingClientRect() { calls.push('rect'); return box; },
  };
  const document = {
    documentElement: { clientWidth: width, clientHeight: height },
    body: { dataset: { screen: 'system' } }, visibilityState: 'visible', readyState: 'complete',
    fonts: { status: 'loaded' }, getAnimations: () => [], elementFromPoint: () => child,
    querySelector(selector) { calls.push(selector); return section; },
  };
  const view = { width, height, scale: 1, offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0 };
  const window = {
    document, innerWidth: width, innerHeight: height, visualViewport: view,
    scrollX: 0, scrollY: 0, devicePixelRatio: 1, navigator: { maxTouchPoints: 0 },
    matchMedia: query => ({ matches: query === '(hover: hover) and (pointer: fine)' }),
  };
  const page = {
    evaluate(source) { calls.push('evaluate'); return runInNewContext(source, window); },
    s(method, options) {
      calls.push([method, structuredClone(options)]);
      return { data: bytes.toString('base64') };
    },
  };
  async function check(selector, captureBeyondViewport, why) {
    const clip = { x: box.left + window.scrollX, y: box.top + window.scrollY, width: box.width, height: box.height, scale: 1 };
    assert.deepEqual(await settingsPng(page, selector), bytes);
    assert.deepEqual(calls.splice(0), ['evaluate', selector, 'rect', [capture, { ...png, clip, captureBeyondViewport }]], why);
  }
  return { page, calls, window, document, view, section, box, check };
}

test('Settings uses the viewport only for the five demonstrated System crops', async () => {
  for (const selector of [header, fourth, last]) {
    await probe().check(selector, false);
    await probe(1024, 768).check(selector, selector === last);
    for (const [w, h] of [[1440, 999], [1441, 1000], [1024, 769], [1023, 768], [1440, 768], [390, 844]]) {
      await probe(w, h).check(selector, true, `${w}×${h} ${selector}`);
    }
  }
  for (const selector of ['header.top ', '#rtRows .rt-row:nth-child(3)', '#acctHero', '[data-joedesk-header-crop]',
    '#a[data-text="quotes\'\\\\`\${b}"]\n/* ) */']) {
    await probe().check(selector, true);
  }
  const clone = probe();
  clone.box.top = 2000;
  await clone.check('[data-joedesk-header-crop]', true);
});

test('Settings keeps fractional coordinates and includes each exact boundary, never a partial pixel outside', async () => {
  for (const [bounds, beyond] of [
    [{ left: 0, top: 0, width: 1440, height: 1000 }, false],
    [{ left: 1376.5, top: 958.25 }, false],
    [{ left: -0.125 }, true], [{ top: -0.125 }, true],
    [{ left: 1376.625 }, true], [{ top: 958.375 }, true],
    [{ width: 1440 }, true], [{ height: 1000 }, true],
  ]) {
    const { box, check } = probe();
    Object.assign(box, bounds);
    await check(fourth, beyond, JSON.stringify(bounds));
  }
  for (const [scrollX, scrollY] of [[1, 0], [0, 0.25], [-0.5, 0], [0, -1], [32.25, 400]]) {
    const { window, box, check } = probe();
    Object.assign(window, { scrollX, scrollY });
    if (scrollY === 400) box.top = -40;
    await check(header, true, `scroll ${scrollX},${scrollY}`);
  }
});

test('Settings falls back on missing, stale, shifted or zoomed viewport metrics', async () => {
  const resized = probe();
  await resized.check(header, false);
  Object.assign(resized.window, { innerWidth: 1024, innerHeight: 768 });
  await resized.check(header, true, 'the previous visual and client sizes are stale');
  Object.assign(resized.view, { width: 1024, height: 768 });
  Object.assign(resized.document.documentElement, { clientWidth: 1024, clientHeight: 768 });
  await resized.check(header, false);
  resized.window.navigator.maxTouchPoints = 5;
  await resized.check(header, true, 'touch after mouse at the same width');

  for (const changes of [
    { width: 1024 }, { height: 768 }, { width: 1439.875 }, { height: NaN }, { scale: 1.25 },
    { offsetLeft: -0.5 }, { offsetTop: 0.5 }, { pageLeft: 1 }, { pageTop: -1 },
  ]) {
    const { view, check } = probe();
    Object.assign(view, changes);
    await check(header, true, JSON.stringify(changes));
  }
  for (const key of Object.keys(probe().view)) {
    const { view, check } = probe();
    delete view[key];
    await check(header, true, key);
  }
  for (const changes of [
    { innerWidth: undefined }, { innerHeight: undefined },
    { visualViewport: null }, { devicePixelRatio: undefined }, { devicePixelRatio: 2 },
    { navigator: undefined }, { navigator: { maxTouchPoints: 1 } }, { matchMedia: undefined },
    { matchMedia: () => ({ matches: false }) }, { matchMedia: () => ({ matches: true }) }, { matchMedia: () => ({}) },
  ]) {
    const { window, check } = probe();
    Object.assign(window, changes);
    await check(header, true, Object.keys(changes).join(', '));
  }
});

test('Settings requires a settled, unobstructed System layout with matching client dimensions', async () => {
  for (const changes of [
    { documentElement: null }, { documentElement: { clientWidth: 1425, clientHeight: 1000 } },
    { documentElement: { clientWidth: 1440, clientHeight: 985 } }, { body: { dataset: { screen: 'desk' } } },
    { visibilityState: 'hidden' }, { readyState: 'loading' }, { fonts: { status: 'loading' } },
    { getAnimations: undefined }, { getAnimations: () => [{}] }, { elementFromPoint: () => ({}) },
    { elementFromPoint: () => null }, { elementFromPoint: undefined },
  ]) {
    const { document, check } = probe();
    Object.assign(document, changes);
    await check(header, true, Object.keys(changes)[0]);
  }
  const { section, check } = probe();
  section.currentCSSZoom = 0.9;
  await check(header, true);
});

test('Settings leaves an uncropped shot alone and rejects invalid selectors and targets before capture', async () => {
  for (const selector of [undefined, null]) {
    const { page, calls } = probe();
    assert.deepEqual(await settingsPng(page, selector), bytes);
    assert.deepEqual(calls, [[capture, png]]);
  }
  for (const selector of ['', ' \t', false, 0, {}, []]) {
    const { page, calls } = probe();
    await assert.rejects(settingsPng(page, selector), /Invalid Settings screenshot selector/);
    assert.deepEqual(calls, []);
  }
  const missing = probe();
  missing.document.querySelector = () => null;
  await assert.rejects(settingsPng(missing.page, header), /missing or empty: header\.top/);
  assert.deepEqual(missing.calls, ['evaluate']);
  for (const bounds of [{ width: 0 }, { height: -1 }, { width: Infinity }, { height: NaN }, { top: Infinity }, { left: NaN }]) {
    const { box, page, calls } = probe();
    Object.assign(box, bounds);
    await assert.rejects(settingsPng(page, header), /(?:missing or empty|bounds): header\.top/);
    assert.deepEqual(calls, ['evaluate', header, 'rect']);
  }
});

test('Settings propagates evaluation and screenshot failures and rejects empty or malformed replies without retries', async () => {
  const failure = new Error('CDP failed');
  const evaluation = probe();
  evaluation.page.evaluate = async () => { throw failure; };
  await assert.rejects(settingsPng(evaluation.page, header), error => error === failure);
  assert.deepEqual(evaluation.calls, []);
  for (const selector of [header, '#other', undefined]) {
    for (const [data, expected] of [[null, error => error === failure], [undefined, /Empty screenshot/],
      ['', /Empty screenshot/], ['!!!', /Empty screenshot/], ['AQI', /Invalid screenshot encoding/]]) {
      const { page, calls } = probe();
      page.s = async method => {
        calls.push(method);
        if (data === null) throw failure;
        return { data };
      };
      await assert.rejects(settingsPng(page, selector), expected);
      assert.deepEqual(calls, selector ? ['evaluate', selector, 'rect', capture] : [capture]);
    }
  }
});
