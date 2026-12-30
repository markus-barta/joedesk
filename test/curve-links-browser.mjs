import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, scenario } from '../scripts/browser/board.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { press, startHistoryRun } from '../scripts/browser/history-controls.mjs';
import { configure, functionalWaits, load, navigate, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const desktop = { width: 1440, height: 900, mobile: false };
const phone = { width: 360, height: 844, mobile: true };
const file = new URL('../docs/curve-links/curve-links.html', import.meta.url).href;
const root = 'https://cs0.barta.cm/joe/';
const start = '#results?view=curve&range=week&desk=j,joel&mode=change';

function layout() {
  const targets = [...document.querySelectorAll('label, button, a[href]')];
  const bad = targets.filter(el => {
    const r = el.getBoundingClientRect();
    return !el.checkVisibility() || (el.matches('label') && !el.control) ||
      r.width < 44 || r.height < 44 || r.left < 0 || r.right > innerWidth ||
      el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
  });
  return {
    width: innerWidth, height: innerHeight, overflow: document.documentElement.scrollWidth > innerWidth,
    count: targets.length, bad: bad.map(el => el.innerText),
    linkInView: document.getElementById('open').getBoundingClientRect().bottom <= innerHeight
  };
}

async function checkLayout(page, { width, height }, count = 12) {
  assert.deepEqual(await page.evaluate(`(${layout})()`), {
    width, height, overflow: false, count, bad: [], linkInView: true
  });
}

// Inspect the exact address without activating it. Only a verified fragment
// can leave the offline document for use on the synthetic board.
async function destination(page, fragment, who, details) {
  const result = await page.evaluate(`(() => {
    const [a] = document.links;
    return {
      count: document.links.length, visible: a.checkVisibility(), href: a.getAttribute('href'),
      label: a.getAttribute('aria-label'), target: a.target, policy: a.referrerPolicy, rel: [...a.relList].sort(),
      address: document.getElementById('address').textContent,
      who: document.getElementById('who').innerText, details: document.getElementById('details').innerText
    };
  })()`);
  assert.deepEqual(result, {
    count: 1, visible: true, href: root + fragment, address: root + fragment,
    label: `Open Results → Curve for ${who}, ${details} (new tab)`, target: '_blank',
    policy: 'no-referrer', rel: ['noopener', 'noreferrer'], who, details
  });
  return result.href.slice(root.length);
}

async function empty(page) {
  assert.deepEqual(await page.evaluate(`(() => {
    const status = document.querySelector('[role=status]');
    return [status.checkVisibility(), status.querySelector('strong').innerText, document.links.length,
      document.getElementById('open').checkVisibility(), document.getElementById('address').textContent];
  })()`), [true, 'Choose at least one desk.', 0, false, '']);
}

async function focusAfter(page, key, expected, modifiers = 0) {
  await press(page, key, modifiers);
  assert.deepEqual(await page.evaluate(`(() => {
    const el = document.activeElement, ring = getComputedStyle(el.closest('label') || el);
    return [el.id || el.value, el.matches(':focus-visible'), ring.outlineStyle, parseFloat(ring.outlineWidth)];
  })()`), [expected, true, 'solid', 3]);
}

async function space(page) {
  const key = { code: 'Space', key: ' ', windowsVirtualKeyCode: 32 };
  await withCleanup(() => page.s('Input.dispatchKeyEvent', { ...key, type: 'keyDown', text: ' ' }),
    () => page.s('Input.dispatchKeyEvent', { ...key, type: 'keyUp' }), 'Space press and release failed');
}

async function keyboard(page) {
  await focusAfter(page, 'Tab', 'j');
  await space(page);
  await destination(page, '#results?view=curve&range=week&desk=joel&mode=change', 'Joel', '7 days · Change');
  await focusAfter(page, 'Tab', 'joe');
  await space(page);
  await focusAfter(page, 'Tab', 'joel');
  await focusAfter(page, 'Tab', 'week');
  await focusAfter(page, 'ArrowLeft', 'day');
  await focusAfter(page, 'Tab', 'change');
  await focusAfter(page, 'ArrowRight', 'money');
  const hash = await destination(page, '#results?view=curve&range=day&desk=joe,joel&mode=money', 'Joe and Joel', '24 hours · Money');
  await checkLayout(page, desktop);
  await focusAfter(page, 'Tab', 'reset');
  await focusAfter(page, 'Tab', 'open');
  await focusAfter(page, 'Tab', 'reset', 8);
  await space(page);
  return [hash, ['joe', 'joel'], '1d', 'money'];
}

async function tap(page, value) {
  // Hit the label outside the small native box, with no keyboard modifiers.
  const point = await page.evaluate(`(() => {
    const control = document.querySelector('input[value="${value}"]')?.closest('label') || document.getElementById('${value}');
    const r = control.getBoundingClientRect();
    return { x: r.left + r.width * 0.75, y: r.top + r.height / 2 };
  })()`);
  await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await settle(page);
}

async function touch(page) {
  await tap(page, 'joel');
  await destination(page, '#results?view=curve&range=week&desk=j&mode=change', 'J', '7 days · Change');
  await tap(page, 'j');
  await empty(page);
  await checkLayout(page, phone, 11);
  await tap(page, 'month');
  await tap(page, 'money');
  await empty(page);
  await tap(page, 'joe');
  await destination(page, '#results?view=curve&range=month&desk=joe&mode=money', 'Joe', '30 days · Money');
  await tap(page, 'j');
  const hash = await destination(page, '#results?view=curve&range=month&desk=j,joe&mode=money', 'J and Joe', '30 days · Money');
  await checkLayout(page, phone);
  await tap(page, 'reset');
  return [hash, ['j', 'joe'], '1m', 'money'];
}

async function offlineChoices(page, view) {
  await navigate(page, 'about:blank');
  await waitFor(page, "location.href === 'about:blank'");
  await configure(page, view, 'light');
  const offline = value => page.s('Network.emulateNetworkConditions', {
    offline: value, latency: 0, downloadThroughput: -1, uploadThroughput: -1
  });
  await offline(true);
  const before = page.requests.length;
  const url = view.mobile ? file : file + '?host=127.0.0.1&desk=joe#results?view=curve&range=day&desk=joe&mode=money';
  await navigate(page, url);
  await waitFor(page, `location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`);
  await settle(page);
  await checkLayout(page, view);
  const initial = await destination(page, start, 'J and Joel', '7 days · Change');
  const changed = await (view.mobile ? touch(page) : keyboard(page));
  await destination(page, start, 'J and Joel', '7 days · Change');
  assert.equal(await page.evaluate('location.href'), url);
  assert.deepEqual(await page.evaluate("performance.getEntriesByType('resource').map(e => e.name)"), []);
  await navigate(page, 'about:blank');
  await waitFor(page, "location.href === 'about:blank'");
  assert.deepEqual(page.requests.slice(before).map(r => [r.method, r.url]), [['GET', url.split('#')[0]]]);
  assert.deepEqual(page.errors, []);
  await offline(false);
  return [[initial, ['j', 'joel'], '1w', 'change'], changed];
}

function boardSelection() {
  const pressed = (group, key) => [...document.querySelectorAll(group + ' button[aria-pressed="true"]')]
    .map(button => button.checkVisibility() && button.dataset[key]);
  return {
    hash: location.hash, screen: document.body.dataset.screen, view: pressed('#resultsViews', 'view'),
    desks: pressed('#histDesks', 'hdesk'), range: pressed('#histRange', 'range'),
    measure: pressed('#histMeasure', 'measure'), follow: document.querySelector('#histFollow[aria-pressed="true"]')?.checkVisibility()
  };
}

test('offline Curve links work by keyboard and touch and select the intended controls on loopback', async t => {
  // The harness registers disposal of the browser and board before either starts.
  const { browser, board } = await startHistoryRun(t, scenario());
  assert.match(board.url, /^http:\/\/127\.0\.0\.1:\d+\/joe\/$/);
  const favicon = new URL('/favicon.ico', board.url).href;
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  for (const view of [desktop, phone]) {
    const choices = await offlineChoices(page, view);
    const before = page.requests.length;
    for (const [hash, desks, range, measure] of choices) {
      await load(page, board.url, hash.slice(1), { direct: true });
      await waitFor(page, "document.querySelector('#histChart > svg')?.checkVisibility()");
      assert.deepEqual(await page.evaluate(`(${boardSelection})()`), {
        hash, screen: 'results', view: ['curve'], desks, range: [range], measure: [measure], follow: true
      });
    }
    assert.deepEqual(page.errors, []);
    assert.deepEqual(page.requests.slice(before).filter(r => r.method !== 'GET' ||
      !(r.url.startsWith(board.url) || r.url === favicon)), []);
  }
});
