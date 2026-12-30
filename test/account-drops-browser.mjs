import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { configure, functionalWaits, waitFor } from '../scripts/browser/shots.mjs';

const file = new URL('../docs/account-drops/account-drops.html?start=10:20&end=11:00#metric=from', import.meta.url);
const desktop = { width: 1440, height: 900, mobile: false };
const phone = { width: 360, height: 844, mobile: true };
const opening = ['−50,00 % · −€ 50,00', '−€ 60,00 · −20,00 %', '−€ 10,00 · −2,50 %'];
const recovered = [...opening.slice(0, 2), 'At high · 0 %'];

async function check(page, bounds, figures, selected, pair) {
  const actual = await page.evaluate(`(() => {
    const text = selector => [...document.querySelectorAll(selector)].map(e => e.innerText.trim());
    return {
      bounds: [...document.querySelectorAll('select')].map(e => e.value),
      figures: text('.amount'),
      selected: document.querySelector('.metric[aria-pressed="true"]').id,
      chart: text('.tick.marked span'), table: text('tbody .marked th'),
    };
  })()`);
  assert.deepEqual(actual, { bounds, figures, selected, chart: pair, table: pair });
}

async function layout(page, view) {
  const problems = await page.evaluate(`(() => {
    const issues = [];
    if (innerWidth !== ${view.width} || innerHeight !== ${view.height} ||
        document.documentElement.scrollWidth > innerWidth) issues.push('viewport ' + innerWidth + '×' + innerHeight);
    for (const e of document.querySelectorAll('select, button, .amount, .times, .tick span, th, td, #math, #lesson')) {
      const box = e.getBoundingClientRect();
      if (box.left < 0 || box.right > innerWidth || e.scrollWidth > e.clientWidth + 1 ||
          e.scrollHeight > e.clientHeight + 1 || (e.matches('select, button') && box.height < 44)) issues.push(e.outerHTML);
    }
    const ticks = [...document.querySelectorAll('.tick span')].map(e => e.getBoundingClientRect());
    const step = document.querySelector('.plot').clientWidth / 6;
    for (let i = 1; i < ticks.length; i++) {
      const a = ticks[i - 1], b = ticks[i];
      if (a.right >= b.left || Math.abs((b.left + b.right - a.left - a.right) / 2 - step) > 1) issues.push('time ' + i);
    }
    const first = document.querySelector('.tick b').getBoundingClientRect();
    for (const label of document.querySelectorAll('.grid b')) {
      const box = label.getBoundingClientRect();
      if (box.left < 0 || box.right + 3 > first.left) issues.push('equity label ' + label.innerText);
    }
    return issues;
  })()`);
  assert.deepEqual(problems, []);
}

async function key(page, code) {
  const windowsVirtualKeyCode = { Tab: 9, Enter: 13, Space: 32, ArrowUp: 38, ArrowDown: 40 }[code];
  const params = { code, key: code === 'Space' ? ' ' : code, windowsVirtualKeyCode };
  const text = { Enter: '\r', Space: ' ' }[code];
  await page.s('Input.dispatchKeyEvent', { ...params, type: 'keyDown', text });
  await page.s('Input.dispatchKeyEvent', { ...params, type: 'keyUp' });
}

async function tab(page, id) {
  await key(page, 'Tab');
  assert.equal(await page.evaluate(`(() => {
    const el = document.activeElement, style = getComputedStyle(el);
    return el.matches(':focus-visible') && style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2 && el.id;
  })()`), id);
}

async function tap(page, id) {
  const target = await page.evaluate(`(() => {
    const el = document.getElementById('${id}');
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [target] });
  await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('offline Account drops follow keyboard and touch at 1440×900 and 360×844', async t => {
  const browser = await launch({ commandTimeout: 30000, hostRules: 'MAP * ~NOTFOUND', profileParent: process.env.JOED_QA_ROOT });
  t.after(() => browser.close());
  const page = await openPage(browser, { timeZone: 'America/New_York' });
  functionalWaits(page);
  await page.s('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await configure(page, desktop, 'light');
  await page.s('Page.navigate', { url: file.href });
  await waitFor(page, 'document.querySelector("#controls")?.hidden === false');
  assert.equal(await page.evaluate('navigator.onLine'), false);

  const initial = () => check(page, ['10:00', '10:50'], opening, 'max', ['10:00', '10:10']);
  await initial();
  await layout(page, desktop);
  await tab(page, 'start');
  await key(page, 'ArrowDown');
  await key(page, 'ArrowDown');
  await check(page, ['10:20', '10:50'], ['−20,00 % · −€ 60,00', ...opening.slice(1)], 'max', ['10:20', '10:30']);
  await tab(page, 'end');
  await key(page, 'ArrowUp');
  await check(page, ['10:20', '10:40'], ['−20,00 % · −€ 60,00', opening[1], 'At high · 0 %'], 'max', ['10:20', '10:30']);
  await tab(page, 'extend');
  await key(page, 'Enter');
  assert.equal(await page.evaluate('document.activeElement.id'), 'extend');
  assert.equal(await page.evaluate('document.getElementById("end").value'), '11:00');
  await tab(page, 'reset');
  await key(page, 'Space');
  await initial();
  await tab(page, 'max');
  await tab(page, 'biggest');
  await key(page, 'Space');
  await check(page, ['10:00', '10:50'], opening, 'biggest', ['10:20', '10:30']);
  await tab(page, 'from');
  await key(page, 'Enter');
  await check(page, ['10:00', '10:50'], opening, 'from', ['10:40', '10:50']);
  assert.match(await page.evaluate('document.querySelector("[role=status]").textContent'), /From high, 10:40 → 10:50.*−€ 10,00/);

  await configure(page, phone, 'light');
  await tap(page, 'reset');
  await waitFor(page, 'document.querySelector("#max").ariaPressed === "true"');
  await initial();
  await layout(page, phone);
  await tap(page, 'from');
  await waitFor(page, 'document.querySelector("#from").ariaPressed === "true"');
  await check(page, ['10:00', '10:50'], opening, 'from', ['10:40', '10:50']);
  await tap(page, 'extend');
  await waitFor(page, 'document.getElementById("end").value === "11:00"');
  await check(page, ['10:00', '11:00'], recovered, 'from', ['10:40', '11:00']);
  assert.match(await page.evaluate('document.getElementById("lesson").innerText'), /€400.*10:40.*zero/);
  await layout(page, phone);
  const setStart = time => page.evaluate(`(() => {
    const start = document.getElementById('start');
    start.value = '${time}';
    start.dispatchEvent(new Event('change'));
  })()`);
  await setStart('10:50');
  await check(page, ['10:50', '11:00'], ['0,00 % · € 0,00', 'None · 0 %', 'At high · 0 %'], 'from', ['11:00']);
  await layout(page, phone);
  await setStart('11:00');
  await check(page, ['11:00', '11:00'], ['—', '—', '—'], 'from', []);
  assert.equal(await page.evaluate('document.getElementById("window").innerText'), '11:00 · 1 snapshot · Drops need 2 values');
  await layout(page, phone);
  await tap(page, 'reset');
  await waitFor(page, 'document.getElementById("start").value === "10:00"');
  await initial();
  assert.deepEqual(page.requests.map(r => [r.method, r.url.split('#')[0]]), [['GET', file.href.split('#')[0]]]);
  assert.deepEqual(page.errors, []);
});
