import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { configure, navigate, waitFor } from '../scripts/browser/shots.mjs';

const file = new URL('../docs/results-week/results-week.html', import.meta.url).href;
const september = '[data-month="September"]', october = '[data-month="October"]';
const j = '[data-desk="J"]', joe = '[data-desk="Joe"]', joel = '[data-desk="Joel"]';

async function key(page, code, backwards = false) {
  const values = { Tab: [9, 'Tab', ''], Enter: [13, 'Enter', '\r'], Space: [32, ' ', ' '] };
  const [windowsVirtualKeyCode, key, text] = values[code];
  const event = { code, key, windowsVirtualKeyCode, modifiers: backwards ? 8 : 0 };
  await page.s('Input.dispatchKeyEvent', { ...event, type: 'keyDown', text });
  await page.s('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
}

async function focus(page, selector, activate, backwards = false) {
  await key(page, 'Tab', backwards);
  const focused = `(() => {
    const el = document.activeElement, style = getComputedStyle(el), box = el.getBoundingClientRect();
    return el.matches(${JSON.stringify(selector)} + ':focus-visible') && style.outlineStyle === 'solid' &&
      parseFloat(style.outlineWidth) >= 2 && box.top >= 0 && box.bottom <= innerHeight;
  })()`;
  assert.ok(await page.evaluate(focused), `visible keyboard focus on ${selector}`);
  if (activate) {
    await key(page, activate);
    assert.ok(await page.evaluate(focused), `focus retained on ${selector}`);
  }
}

async function tap(page, selector, expected) {
  const point = await page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    el.scrollIntoView({block: 'nearest'});
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    return el.contains(document.elementFromPoint(x, y)) && {x, y};
  })()`);
  assert.ok(point, `unobstructed ${selector}`);
  await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await waitFor(page, expected);
}

// Read visible amounts and geometry together so a clipped or overlapping control fails in that state.
async function check(page, width, expected) {
  const state = await page.evaluate(`(() => {
    const one = selector => document.querySelector(selector);
    const all = selector => Array.from(document.querySelectorAll(selector));
    const text = selector => one(selector).innerText.trim();
    const controls = all('button, summary').map(el => el.getBoundingClientRect());
    const boxes = all('.tile').map(el => el.getBoundingClientRect());
    const overlap = rects => rects.some((a, i) => rects.slice(i + 1).some(b =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
    return {
      width: [innerWidth, document.documentElement.scrollWidth],
      overflow: all('button, summary, .panel, .tile, .row, details, .scale').filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.innerText),
      touch: controls.every(r => r.width >= 44 && r.height >= 44),
      overlap: overlap(boxes) || overlap(controls),
      lines: new Set(boxes.map(r => r.top)).size,
      balance: text('#balance'),
      shown: one('#reveal').getAttribute('aria-expanded'),
      active: all('[data-desk][aria-pressed="true"]').map(el => el.dataset.desk).join(' '),
      values: [text('#title'), text('.week strong'), text('.week span'), text('#month-math .total strong'),
        text('#month-math .total span'), all('.out:empty[aria-hidden="true"]').length],
      status: text('#status'),
    };
  })()`);
  assert.deepEqual(state.width, [width, width]);
  assert.deepEqual(state.overflow, []);
  assert.ok(state.touch, 'every target is at least 44 × 44');
  assert.equal(state.overlap, false);
  assert.equal(state.lines, width === 360 ? 3 : 1);
  assert.equal(state.balance, expected[3] === '—' ? 'No trades this month' : `${expected[3]} over ${expected[4]}`);
  assert.equal(state.shown, String(expected.at(-1) === 0));
  assert.deepEqual(state.values, expected);
  return state;
}

test('Offline Results week opens directly, with keyboard at 1440 × 900 and touch at 360 × 844', async t => {
  const browser = await launch({ hostRules: 'MAP * ~NOTFOUND', profileParent: process.env.JOED_QA_DIR, commandTimeout: 15000 });
  t.after(() => browser.close());
  const page = await openPage(browser);
  await page.s('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  const start = ['October 2026', '−€20', '5 days', '+€29', '3 days', 3];
  const end = ['September 2026', '−€20', '5 days', '−€40', '4 days', 4];
  const onlyJ = ['October 2026', '+€60', '3 days', '+€16', '2 days', 3];
  const revealed = values => [...values.slice(0, -1), 0];

  await configure(page, { width: 1440, height: 900, mobile: false }, 'light');
  await navigate(page, file + '?month=September&desk=Joel#show');
  await waitFor(page, 'document.querySelector("#reveal")?.hidden === false');
  assert.equal((await check(page, 1440, start)).active, 'J Joe Joel');
  await focus(page, september, 'Enter');
  await check(page, 1440, end);
  await focus(page, october, 'Space');
  await focus(page, j);
  await focus(page, joe, 'Space');
  await focus(page, joel, 'Enter');
  assert.equal((await check(page, 1440, onlyJ)).active, 'J');
  assert.equal(await page.evaluate('document.querySelector(".tile.g3 strong").innerText'), '+€20');
  await focus(page, '#reset');
  await focus(page, '#reveal', 'Enter');
  assert.match((await check(page, 1440, revealed(onlyJ))).status, /September dates revealed/);
  await focus(page, '#reset', 'Space', true);
  await check(page, 1440, start);

  await configure(page, { width: 360, height: 844, mobile: true }, 'light');
  await navigate(page, file);
  await waitFor(page, `location.href === ${JSON.stringify(file)} && document.querySelector("#reveal")?.hidden === false`);
  await check(page, 360, start);
  await tap(page, '#reveal', 'document.querySelector(".neighbor.flat")');
  await check(page, 360, revealed(start));
  assert.deepEqual(await page.evaluate('Array.from(document.querySelectorAll(".flat strong, .we strong"), el => el.innerText)'), ['€0', '—', '—']);
  await tap(page, september, 'document.querySelector("#title").innerText === "September 2026"');
  await check(page, 360, revealed(end));
  await tap(page, '#reveal', 'document.querySelectorAll(".out").length === 4');
  await check(page, 360, end);
  await tap(page, j, 'document.querySelectorAll("[data-desk][aria-pressed=true]").length === 2');
  await tap(page, joe, 'document.querySelector("#other").innerText.includes("No trades this month")');
  const onlyJoel = ['September 2026', '+€5', '1 day', '—', '0 days', 4];
  assert.equal((await check(page, 360, onlyJoel)).active, 'Joel');
  await tap(page, joel, 'document.querySelector("#status.notice")');
  assert.match((await check(page, 360, onlyJoel)).status, /at least one desk/);
  await tap(page, '#reveal', 'document.querySelector(".neighbor.g4")');
  await check(page, 360, revealed(onlyJoel));
  await tap(page, '#reset', 'document.querySelectorAll(".out").length === 3');
  await tap(page, 'summary', 'document.querySelector("details").open');
  await check(page, 360, start);

  await page.s('Emulation.setScriptExecutionDisabled', { value: true });
  await navigate(page, file + '?scripts=off');
  await waitFor(page, 'document.querySelector("#controls")?.hidden && document.querySelector("noscript p")');
  assert.match(await page.evaluate('document.body.innerText'), /28 Sep .*−€80.*29 Sep .*\+€30.*30 Sep .*−€10/);
  assert.equal(await page.evaluate('document.documentElement.scrollWidth'), 360);
  assert.deepEqual(page.errors, []);
  assert.deepEqual(page.requests.map(r => r.url.split('#')[0]), [file + '?month=September&desk=Joel', file, file + '?scripts=off']);
});
