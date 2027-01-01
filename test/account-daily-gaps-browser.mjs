import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { scratch, discard } from '../scripts/browser/scratch.mjs';

const url = new URL('../docs/account-daily-gaps/account-daily-gaps.html', import.meta.url).href;

async function key(page, key, code, windowsVirtualKeyCode) {
  const params = { key, code, windowsVirtualKeyCode };
  const down = key === 'Enter' ? { type: 'keyDown', text: '\r' } : { type: 'rawKeyDown' };
  await page.s('Input.dispatchKeyEvent', { ...params, ...down });
  await page.s('Input.dispatchKeyEvent', { ...params, type: 'keyUp' });
}

async function keyboard(page, selector, space) {
  const target = `document.querySelector('${selector}') === document.activeElement`;
  for (let i = 0; i < 13 && !(await page.evaluate(target)); i++) await key(page, 'Tab', 'Tab', 9);
  assert.ok(await page.evaluate(target), 'Tab to ' + selector);
  assert.ok(await page.evaluate(`(() => {
    const button = document.activeElement, style = getComputedStyle(button);
    return button.matches(':focus-visible') && style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2;
  })()`), 'visible keyboard focus on ' + selector);
  if (space) await key(page, ' ', 'Space', 32);
  else await key(page, 'Enter', 'Enter', 13);
  assert.ok(await page.evaluate(target), 'focus stays on ' + selector);
}

async function tap(page, selector) {
  const point = await page.evaluate(`(async () => {
    const button = document.querySelector('${selector}');
    button.scrollIntoView({block: 'center'});
    await new Promise(requestAnimationFrame);
    const rect = button.getBoundingClientRect();
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    return button.contains(document.elementFromPoint(x, y)) && {x, y};
  })()`);
  assert.ok(point, 'unobstructed tap on ' + selector);
  await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

// Read the visible page, including its non-colour markers, after each native input.
function snapshot() {
  const all = selector => [...document.querySelectorAll(selector)];
  const read = selector => document.querySelector(selector).innerText.replace(/\s+/g, ' ').trim();
  const bad = all('button, section, th, td, .line').filter(node => {
    const box = node.getBoundingClientRect();
    return box.x < 0 || box.right > innerWidth || node.scrollWidth > node.clientWidth + 1 ||
      (node.matches('button') && (box.width < 44 || box.height < 44));
  });
  return {
    size: [innerWidth, innerHeight, document.documentElement.scrollWidth],
    bad: bad.map(node => node.outerHTML.slice(0, 100)),
    choice: all('.choices [aria-pressed=true]').map(node => node.innerText.replace(/\s+/g, ' ')),
    dates: read('#dates'), amount: read('#result'), math: read('#equation'), total: read('#balance'),
    counts: read('#counts'), extremes: read('#extremes'), sunday: read('#sunday'),
    averages: document.querySelector('#averages').hidden ? null : read('#averages'),
    cadence: document.querySelector('#cadence').hidden ? null : read('#cadence'),
    pairs: all('.pair').map(node => node.dataset.state),
    edges: all('.edge').map(row => [row.querySelector('time').innerText, row.querySelector('.mark').innerText]),
    detail: read('#pair-title') + '. ' + read('#pair-math'), status: read('[role=status]'),
  };
}

async function exercise(browser, width, height, mobile) {
  const page = await openPage(browser, { timeZone: 'America/Los_Angeles' });
  await page.s('Emulation.setDeviceMetricsOverride', { width, height, mobile, deviceScaleFactor: 1 });
  await page.s('Emulation.setTouchEmulationEnabled', { enabled: mobile });
  await page.s('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  const result = await page.s('Page.navigate', { url });
  assert.ifError(result.errorText);
  const deadline = Date.now() + 10000;
  while (!await page.evaluate(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`)) {
    assert.ok(Date.now() < deadline, 'local file loaded');
    await delay(20);
  }
  async function state(selector, space = false) {
    if (selector) {
      if (mobile) await tap(page, selector);
      else await keyboard(page, selector, space);
    }
    const view = await page.evaluate(`(${snapshot})()`);
    assert.deepEqual(view.size, [width, height, width]);
    assert.deepEqual(view.bad, []);
    for (const value of [view.dates, view.amount, view.counts, view.detail]) {
      assert.ok(view.status.includes(value), `${value} missing from ${view.status}`);
    }
    return view;
  }

  const opening = await state();
  assert.deepEqual(opening.choice, ['23–27 Oct', 'No reading']);
  assert.equal(opening.amount, '−€40,00 −4,00 %');
  assert.equal(opening.math, '€ 960,00 − € 1.000,00 = −€ 40,00');
  assert.equal(opening.total, 'Measured days +€ 30,00 Gap · 24–26 Oct −€ 70,00');
  assert.equal(opening.counts, '2 up · 0 down');
  assert.match(opening.extremes, /Best day 24 Oct 2026 \+€ 20,00.*Worst day 27 Oct 2026 \+€ 10,00/);
  assert.deepEqual(opening.pairs, ['counted', 'gap', 'gap', 'counted']);
  assert.deepEqual(opening.edges, [['Mon 26 Oct', 'From'], ['Tue 27 Oct', 'To']]);

  const one = await state('[data-window="23-26"]', true);
  assert.equal(one.amount, '−€50,00 −5,00 %');
  assert.equal(one.dates, '23 Oct – 26 Oct');
  assert.equal(one.extremes, 'Best and worst day 24 Oct 2026 +€ 20,00 +2,00 %');
  assert.equal(one.averages, null);
  assert.equal(one.cadence, null);
  assert.deepEqual(one.edges, [['Fri 23 Oct', 'From'], ['Sat 24 Oct', 'To']]);

  const cash = await state('[data-reading="cash"]');
  assert.equal(cash.sunday, 'Cash only');
  assert.match(cash.status, /€42 cash only, no equity close/);
  assert.deepEqual(cash.pairs, ['counted', 'gap', 'gap', 'outside']);
  const exact = await state('[data-reading="exact"]', true);
  assert.equal(exact.cadence, 'Up 1 of 3 days · 2 down in a row');
  assert.equal(exact.averages, 'Average up day +€ 20,00 · Average down day −€ 35,00');
  assert.match(exact.extremes, /Worst day 26 Oct 2026 −€ 50,00 −5,00 %/);
  assert.doesNotMatch(exact.total, /Gap/);

  const sunday = await state('#day25 button');
  assert.deepEqual(sunday.edges, [['Sat 24 Oct', 'From'], ['Sun 25 Oct', 'To']]);
  assert.equal(sunday.detail, '24–25 Oct · Counted. € 1.000,00 − € 1.020,00 = −€ 20,00 (−1,96 %)');
  const full = await state('[data-window="23-27"]');
  assert.equal(full.counts, '2 up · 2 down');
  assert.equal(full.averages, 'Average up day +€ 15,00 · Average down day −€ 35,00');
  const late = await state('[data-window="24-27"]');
  assert.equal(late.amount, '−€60,00 −5,88 %');
  assert.deepEqual(late.pairs, ['outside', 'counted', 'counted', 'counted']);
  assert.equal(late.detail, sunday.detail);
  assert.match(late.extremes, /Best day 27 Oct 2026 \+€ 10,00/);

  const gap = await state('[data-reading="cash"]');
  assert.match(gap.detail, /24–25 Oct · Not counted.*€42 cash/);
  assert.equal(gap.counts, '1 up · 0 down');
  assert.equal(gap.averages, null);
  const otherSide = await state('#day26 button', true);
  assert.match(otherSide.detail, /25–26 Oct · Not counted/);
  assert.deepEqual(otherSide.edges, [['Sun 25 Oct', 'From'], ['Mon 26 Oct', 'To']]);
  const missing = await state('[data-reading="missing"]');
  assert.match(missing.detail, /no reading/);
  assert.doesNotMatch(missing.status, /€42|−€ 20,00/);
  assert.deepEqual(await state('#reset'), opening);
  assert.deepEqual(page.requests.map(r => r.url), [url]);
  assert.deepEqual(page.errors, []);
  await browser.send('Target.closeTarget', { targetId: page.targetId });
}

test('offline paper Account traces daily gaps with a keyboard at 1440 × 900 and touch at 360 × 844', async t => {
  const parent = scratch('joed-account-daily-gaps-', process.env.JOED_QA_DIR, { removeOnDiscard: true });
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
      assert.deepEqual(readdirSync(parent), []);
    } finally {
      await discard(parent, 'offline Account test', { strict: true });
    }
  });
  browser = await launch({ profileParent: parent, hostRules: 'MAP * ~NOTFOUND', commandTimeout: 10000 });
  await exercise(browser, 1440, 900, false);
  await exercise(browser, 360, 844, true);
});
