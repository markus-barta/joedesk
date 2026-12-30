import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { press } from '../scripts/browser/history-controls.mjs';
import { configure, navigate, screenshot, settle, waitFor } from '../scripts/browser/shots.mjs';

const file = new URL('../docs/curve-keys/curve-keys.html', import.meta.url).href;
const desktop = { width: 1440, height: 900, mobile: false };
const phone = { width: 360, height: 844, mobile: true };

async function checkLayout(page, viewport) {
  const layout = await page.evaluate(`(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const card = rect('.practice'), reference = rect('.reference');
    return {
      size: [innerWidth, innerHeight],
      overflow: document.documentElement.scrollWidth > innerWidth,
      stacked: reference.top >= card.bottom, beside: reference.left >= card.right,
      targets: [...document.querySelectorAll('button')].every(button => {
        const r = button.getBoundingClientRect();
        return r.height >= 44 && r.width >= 44 && r.left >= 0 && r.right <= innerWidth && button.scrollWidth <= button.clientWidth;
      })
    };
  })()`);
  assert.deepEqual(layout, { size: [viewport.width, viewport.height], overflow: false,
    stacked: viewport.mobile, beside: !viewport.mobile, targets: true });
  if (process.env.JOED_QA_DIR && process.env.JOED_CURVE_SHOTS === '1') {
    await screenshot(page, viewport, join(process.env.JOED_QA_DIR, 'curve-' + viewport.width + '.png'));
  }
}

// Read the rendered point as a fraction of the plot, and the band in minutes
// from the start of the full track. Round only after measuring in CSS pixels.
const state = page => page.evaluate(`(() => {
  const get = selector => document.querySelector(selector);
  const rect = selector => get(selector).getBoundingClientRect();
  const plot = rect('.graph'), dot = rect('.point'), full = rect('.track'), band = rect('.band');
  return {
    reading: get('.reading').textContent, interval: get('.interval').textContent, follow: get('.follow').textContent,
    point: dot.width ? Math.round(100 * ((dot.left + dot.right) / 2 - plot.left) / plot.width) : null,
    band: [band.left, band.right].map(x => Math.round(90 * (x - full.left) / full.width))
  };
})()`);

async function tap(page, selector) {
  const point = await page.evaluate(`(() => {
    const button = document.querySelector(${JSON.stringify(selector)});
    button.scrollIntoView({ block: 'nearest' });
    const r = button.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await settle(page);
}

test('Curve keys works as one offline file with keyboard and touch', async t => {
  const browser = await launch({ profileParent: process.env.JOED_QA_DIR, commandTimeout: 15000 });
  t.after(() => browser.close());
  const page = await openPage(browser);
  await page.s('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await page.s('Accessibility.enable');
  await configure(page, desktop, 'light');
  await navigate(page, file + '?target=slider&key=End#slider');
  await waitFor(page, 'document.readyState === "complete" && document.querySelector(".interactive")?.hidden === false');
  const start = { reading: '10:45 · €4,945', interval: '10:30–11:00', follow: 'Follow off', point: 50, band: [30, 60] };
  const slider = { ...start, reading: 'No point selected', point: null };
  const newest = { ...slider, interval: '11:00–11:30', follow: 'Follow on', band: [60, 90] };
  assert.deepEqual(await state(page), start);
  await checkLayout(page, desktop);
  const { nodes } = await page.s('Accessibility.getFullAXTree');
  const names = nodes.filter(node => /button/i.test(node.role.value)).map(node => node.name.value);
  for (const label of ['Main plot', 'Shown window', 'Page Up', 'Page Down', 'Home', 'End', 'Shift + Left', 'Reset']) {
    assert.ok(names.some(name => name.startsWith(label)), label + ' missing from ' + names.join(', '));
  }

  for (const target of ['plot', 'slider']) {
    await press(page, 'Tab');
    assert.ok(await page.evaluate(`document.activeElement.matches('.${target}[aria-pressed="true"]:focus-visible') &&
      parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2`));
    assert.deepEqual(await state(page), target === 'plot' ? start : slider);
    await press(page, 'PageUp');
    assert.deepEqual(await state(page), target === 'plot' ? { ...start, reading: '10:35 · €4,935', point: 17 } : newest);
  }
  await press(page, 'ArrowLeft', 8);
  assert.deepEqual(await state(page), { ...slider, interval: '10:35–10:55', band: [35, 55] });
  await press(page, 'Tab');
  assert.equal(await page.evaluate('document.activeElement.dataset.key'), 'PageUp');
  assert.ok(await page.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',
    { key: 'PageDown', bubbles: true, cancelable: true }))`));

  await configure(page, phone, 'light');
  await tap(page, '.reset');
  assert.deepEqual(await state(page), start);
  await tap(page, '[data-key="Shift+ArrowLeft"]');
  assert.deepEqual(await state(page), { ...start, interval: '10:27–10:57', point: 60, band: [27, 57] });
  await tap(page, '.slider');
  assert.deepEqual(await state(page), slider);
  await tap(page, '[data-key="End"]');
  assert.deepEqual(await state(page), newest);
  assert.match(await page.evaluate('document.querySelector("[role=status]").textContent'), /newest window.*Follow on/);
  await checkLayout(page, phone);
  await tap(page, '.plot');
  assert.deepEqual(await state(page), start);
  await tap(page, '[data-key="PageDown"]');
  assert.deepEqual(await state(page), { ...start, reading: '10:55 · €4,955', point: 83 });
  assert.deepEqual(page.requests.map(request => request.url.split(/[?#]/)[0]), [file]);
  assert.deepEqual(page.errors, []);
});
