import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { configure, navigate, waitFor } from '../scripts/browser/shots.mjs';

const file = new URL('../docs/desk-exposure/desk-exposure.html', import.meta.url).href;
const desktop = { width: 1440, height: 900, mobile: false };
const phone = { width: 360, height: 844, mobile: true };

async function key(page, key, windowsVirtualKeyCode) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page.s('Input.dispatchKeyEvent', { type, key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode });
  }
}

async function tap(page, selector) {
  const point = await page.evaluate(`(() => {
    const target = document.querySelector('${selector}');
    const { x, y, width, height } = target.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  })()`);
  assert.ok(point.y > 0 && point.y < phone.height, selector);
  await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

// Evaluate the visible page, including its actual control targets and focus ring.
function snapshot() {
  const one = selector => document.querySelector(selector);
  const text = selector => one(selector).innerText.replace(/\s+/g, ' ').trim();
  const active = document.activeElement;
  const ring = active.type === 'radio' ? active.nextElementSibling : active.closest('label') || active;
  const style = getComputedStyle(ring);
  const focus = active.matches(':focus-visible') && parseFloat(style.outlineWidth) >= 2 && style.outlineStyle !== 'none';
  const targets = [...document.querySelectorAll('label, button')].map(el => el.getBoundingClientRect());
  const overflow = [...document.querySelectorAll('main *:not(.sr), header, footer')].filter(el => {
    const box = el.getBoundingClientRect();
    return box.width && (box.left < -1 || box.right > innerWidth + 1 || el.clientWidth && el.scrollWidth > el.clientWidth + 1);
  }).map(el => el.outerHTML.slice(0, 100));
  return {
    viewport: [innerWidth, innerHeight, document.documentElement.scrollWidth], overflow,
    touchTargets: targets.filter(box => box.width >= 44 && box.height >= 44).length,
    focus: focus && (active.type === 'radio' ? active.value : active.type),
    example: one('input:checked').value, legacy: one('.toggle input').checked,
    warning: one('.warning').hidden ? '' : text('.warning'), total: text('[data-total]'),
    rank: text('[data-largest]'), net: text('[data-net]'), rows: document.querySelectorAll('tbody tr').length,
    hasAmounts: text('.compare').includes('€'), oldest: text('[data-oldest]'), status: text('[role="status"]'),
  };
}

async function check(page, viewport, example, legacy, focus) {
  // The tap acknowledgement can precede the synthesized click.
  if (viewport.mobile) await waitFor(page, `document.querySelector('[value="${example}"]').checked &&
    document.querySelector('.toggle input').checked === ${legacy}`);
  const state = await page.evaluate(`(${snapshot})()`);
  assert.deepEqual(state.viewport, [viewport.width, viewport.height, viewport.width]);
  assert.deepEqual(state.overflow, []);
  assert.equal(state.touchTargets, 5);
  if (focus) assert.equal(state.focus, focus);
  assert.equal(state.example, example);
  assert.equal(state.legacy, legacy);
  assert.equal(state.rows, legacy ? 6 : 5);
  assert.equal(state.oldest, 'Oldest BIR (Joel) · 3 days');
  assert.equal(state.warning, example === 'over' ? legacy ? 'First stage concentrated' : 'Concentrated' : '');
  if (example === 'missing') {
    assert.equal(state.hasAmounts, false);
    assert.equal(state.rank, '');
    assert.equal(state.net, 'unavailable');
    assert.match(state.status, /ranking unavailable/);
  } else {
    assert.equal(state.total, legacy ? '€ 1.000,00' : '€ 100,00');
    assert.equal(state.rank, example === 'exact' ? 'Largest ALP € 35,00 (35 %)' : 'Largest ALP € 35,01 (>35 %)');
    assert.ok(state.net.endsWith(legacy ? '= +€ 900,00' : '= € 0,00'));
    assert.ok(state.status.includes(state.warning || 'No warning'));
  }
}

test('offline Desk exposure works by keyboard and touch, with no external requests', async t => {
  const browser = await launch({ profileParent: process.env.JOED_QA_DIR, hostRules: 'MAP * ~NOTFOUND', commandTimeout: 15000 });
  t.after(() => browser.close());
  const page = await openPage(browser);
  const errors = [];
  browser.on(({ method, params }) => {
    if (method === 'Log.entryAdded' && params.entry.level === 'error') errors.push(params.entry.text);
  });
  await page.s('Log.enable');
  await page.s('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  const open = async url => {
    await navigate(page, url);
    await waitFor(page, `location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`);
  };

  await configure(page, desktop, 'light');
  await page.s('Emulation.setScriptExecutionDisabled', { value: true });
  await open(file);
  assert.equal(await page.evaluate("document.querySelector('.tools').hidden"), true);
  assert.match(await page.evaluate("document.querySelector('main').innerText.replace(/\\s+/g, ' ')"),
    /First stage concentrated.*€ 1\.000,00.*€ 35,01 ÷ € 100,00 = 35,01 %.*Exactly 35 % gives no warning/);

  await page.s('Emulation.setScriptExecutionDisabled', { value: false });
  const query = file + '?example=missing&legacy=off';
  await open(query + '#exact');
  await key(page, 'Tab', 9);
  await check(page, desktop, 'over', true, 'over');
  await key(page, 'ArrowLeft', 37);
  await check(page, desktop, 'exact', true, 'exact');
  await key(page, 'ArrowRight', 39);
  await key(page, 'ArrowRight', 39);
  await check(page, desktop, 'missing', true, 'missing');
  await key(page, 'Tab', 9);
  await key(page, ' ', 32);
  await check(page, desktop, 'missing', false, 'checkbox');
  await key(page, 'Tab', 9);
  await key(page, ' ', 32);
  await check(page, desktop, 'over', true, 'button');

  await configure(page, phone, 'light');
  await open(file);
  await check(page, phone, 'over', true);
  await tap(page, '.toggle');
  await check(page, phone, 'over', false);
  await tap(page, '[value="exact"] + span');
  await check(page, phone, 'exact', false);
  await tap(page, '[value="missing"] + span');
  await check(page, phone, 'missing', false);
  await tap(page, '.toggle');
  await check(page, phone, 'missing', true);
  await tap(page, '[value="over"] + span');
  await check(page, phone, 'over', true);
  await tap(page, '[value="exact"] + span');
  await check(page, phone, 'exact', true);
  await tap(page, '.toggle');
  await check(page, phone, 'exact', false);
  await tap(page, 'button');
  await check(page, phone, 'over', true);

  assert.deepEqual([...page.errors, ...errors], []);
  assert.deepEqual(page.requests.map(({ url }) => url), [file, query, file]);
});
