import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { configure, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const url = new URL('../docs/results-symbols/results-symbols.html', import.meta.url).href;
const viewports = [{ width: 1440, height: 900, mobile: false }, { width: 360, height: 844, mobile: true }];

async function key(page, code, backwards = false) {
  const keys = { Tab: [9, 'Tab'], Enter: [13, 'Enter', '\r'], Space: [32, ' ', ' '] };
  const [windowsVirtualKeyCode, key, text] = keys[code];
  const base = { code, key, windowsVirtualKeyCode, modifiers: backwards ? 8 : 0 };
  await withCleanup(() => page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text }),
    () => page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...base }), 'Press and release failed');
}

async function focus(page, selector) {
  const focused = await page.evaluate(`(() => {
    const el = document.activeElement, style = getComputedStyle(el);
    const { left, top, width, height } = el.getBoundingClientRect();
    return el.matches(${JSON.stringify(selector)}) && el.matches(':focus-visible') &&
      style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2 &&
      el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  })()`);
  assert.ok(focused, 'Visible keyboard focus on ' + selector);
}

async function tap(page, selector) {
  const point = await page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    el.scrollIntoView({ block: 'center' });
    const { left, top, width, height } = el.getBoundingClientRect();
    const x = left + width / 2, y = top + height / 2;
    if (!el.contains(document.elementFromPoint(x, y))) throw new Error('Unreachable touch target');
    return { x, y };
  })()`);
  await withCleanup(() => page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] }),
    () => page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }), 'Touch and release failed');
}

function inspect() {
  const all = selector => [...document.querySelectorAll(selector)];
  const words = selector => all(selector).map(el => el.innerText.replace(/\s+/g, ' ').trim());
  const problems = [];
  for (const el of all('button, summary, .math, .line, table, .ranks p, h1, #answer, .date, .caption')) {
    if (!el.getClientRects().length && el.closest('details:not([open])')) continue;
    if (el.hidden) continue;
    const { left, right, width, height } = el.getBoundingClientRect();
    if (left < 0 || right > innerWidth || el.scrollWidth > el.clientWidth + 1 ||
        (el.matches('button, summary') && (width < 44 || height < 44))) {
      problems.push([el.tagName, el.innerText, left, right, width, height, el.scrollWidth, el.clientWidth]);
    }
  }
  return {
    size: [innerWidth, innerHeight, document.documentElement.scrollWidth], problems,
    buttons: words('button[aria-pressed=true]'), times: words('.marked time'),
    trace: words('#tracing, #rank, #sum, .math'), status: words('#status')[0],
    trades: words('#trades p'), symbols: words('#symbols p'), fees: words('#fees .marked b'),
    total: words('#total strong'), panels: words('details[open] summary'), copy: document.body.innerText,
  };
}

test('offline Results example supports keyboard and touch without overflow or stale results', async t => {
  const browser = await launch({ hostRules: 'MAP * ~NOTFOUND', profileParent: process.env.JOED_QA_DIR, commandTimeout: 15000 });
  t.after(() => browser.close());
  for (const viewport of viewports) {
    const page = await openPage(browser);
    await configure(page, viewport, 'light');
    await page.s('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await page.s('Page.navigate', { url });
    await waitFor(page, `location.href === ${JSON.stringify(url)} && !document.querySelector('#controls').hidden`);
    const snapshot = async () => {
      const state = await page.evaluate(`(${inspect})()`);
      assert.deepEqual(state.size, [viewport.width, viewport.height, viewport.width]);
      assert.deepEqual(state.problems, []);
      assert.deepEqual(state.fees, [state.buttons[1]]);
      return state;
    };
    const opening = await snapshot();
    assert.deepEqual(opening.times, ['15:00', '16:00', '17:00']);
    assert.deepEqual(opening.total, ['−€1.00']);
    assert.deepEqual(opening.panels, ['Trade profile', 'Best and worst symbols', 'Gross, fees and net by symbol']);
    assert.match(opening.copy, /How can ALP be my best trade and my worst symbol\?/);
    await key(page, 'Tab');
    await focus(page, '[data-desk="All desks"]');
    await key(page, 'Tab');
    await focus(page, '[data-desk="J"]');

    // Keep the keyboard in the real tab order, including after a scope removes buttons.
    const choose = async (selector, code = 'Enter', backwards = false) => {
      if (viewport.mobile) await tap(page, selector);
      else {
        for (let n = 0; n < 18; n++) {
          if (await page.evaluate(`document.activeElement.matches(${JSON.stringify(selector)})`)) break;
          await key(page, 'Tab', backwards);
        }
        await focus(page, selector);
        await key(page, code);
        await focus(page, selector);
      }
      return snapshot();
    };

    let state = await choose('[data-desk="J"]');
    assert.deepEqual(state.total, ['+€15.00']);
    assert.deepEqual(state.trades, ['Best trade ALP J · 15:00 +€12.00', 'Worst trade BIR J · 18:00 +€3.00']);
    assert.deepEqual(state.symbols, ['Best ALP 1 close +€12.00', 'No losing symbols.']);
    assert.doesNotMatch(state.copy, /CED|−€5\.00|my worst symbol/i);
    state = await choose('[data-symbol="BIR"]', 'Space');
    assert.deepEqual(state.times, ['18:00']);
    assert.deepEqual(state.buttons.slice(0, 2), ['J', 'BIR']);
    assert.match(state.trace.join(' '), /BIR · 1 close.*18:00 ranks 2 of 2/);

    state = await choose('[data-desk="Joe"]', 'Enter', true);
    assert.deepEqual(state.buttons.slice(0, 2), ['Joe', 'ALP']);
    assert.deepEqual(state.times, ['16:00']);
    assert.deepEqual(state.symbols, ['Best CED 1 close +€1.00', 'Worst ALP 1 close −€9.00']);
    assert.deepEqual(state.total, ['−€8.00']);
    assert.doesNotMatch(state.copy, /BIR|18:00|no losing symbols|\+€15\.00/i);
    assert.match(state.status, /Joe, −€8\.00 net.*16:00.*ALP/);

    state = await choose('[data-desk="Joel"]');
    assert.deepEqual(state.times, ['17:00']);
    assert.deepEqual(state.symbols, ['No winning symbols.', 'Worst ALP 1 close −€8.00']);
    assert.match(state.trades.join(' '), /at least two closes/);
    assert.deepEqual(state.total, ['−€8.00']);
    assert.doesNotMatch(state.copy, /best trade|worst trade|CED|BIR|16:00|−€9\.00/i);

    assert.deepEqual(await choose('#reset'), opening);
    state = await choose('.close[data-gross="-700"]', 'Space');
    assert.deepEqual(state.times, opening.times);
    assert.match(state.buttons[2], /16:00.*Joe.*ALP/);
    assert.match(state.trace[1], /Joe at 16:00 ranks 5 of 5/);
    assert.equal(await page.evaluate(`document.querySelector('#trades .marked span').innerText`), 'Worst trade');
    state = await choose('.close[data-gross="150"]');
    assert.deepEqual(state.times, ['19:00']);
    assert.doesNotMatch(state.copy, /my worst symbol|lowest symbol net/);
    assert.equal(await page.evaluate(`document.querySelectorAll('.ranks .marked').length`), 0);
    state = await choose('summary', 'Space');
    assert.equal(state.panels.length, 2);
    assert.deepEqual(await choose('#reset', 'Enter', true), opening);

    assert.deepEqual(page.errors, []);
    assert.deepEqual(page.requests.map(r => [r.method, r.url]), [['GET', url]]);
  }
});
