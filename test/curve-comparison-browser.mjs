import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { configure, navigate, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const file = new URL('../docs/examples/curve-comparison.html', import.meta.url).href;
const views = [
  { width: 1440, height: 900, mobile: false, url: file },
  { width: 360, height: 844, mobile: true, url: file + '?set=omit&measure=money#add' },
];

async function press(page, key, expected, shift = false) {
  const windowsVirtualKeyCode = { Tab: 9, ArrowLeft: 37, ArrowRight: 39 }[key];
  const send = type => page.s('Input.dispatchKeyEvent', {
    type, key, code: key, windowsVirtualKeyCode, modifiers: shift ? 8 : 0,
  });
  await withCleanup(() => send('keyDown'), () => send('keyUp'), 'Key press and release failed');
  assert.deepEqual(await page.evaluate(`(() => {
    const radio = document.activeElement;
    const style = getComputedStyle(radio.nextElementSibling);
    return [radio.value, radio.checked, radio.matches(':focus-visible'),
      style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2];
  })()`), [expected, true, true, true], key + ' should leave visible focus on ' + expected);
}

function layout() {
  const all = selector => [...document.querySelectorAll(selector)];
  const box = el => el.getBoundingClientRect();
  const bad = all('label, label span, h1, h2, p, .value, .point b, .tick, .bracket b, th, td').filter(el => {
    const rect = box(el);
    return rect.left < 0 || rect.right > innerWidth || el.scrollWidth > el.clientWidth + 1 ||
      (el.matches('label') && (rect.width < 44 || rect.height < 44));
  });
  const collide = selector => all(selector).some((el, i, elements) => {
    const a = box(el);
    return elements.slice(i + 1).some(other => {
      const b = box(other);
      return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    });
  });
  const [results, notes] = all('#results, .notes').map(box);
  const plot = box(document.querySelector('.plot'));
  const ticks = all('.tick');
  const scaled = ticks.every((tick, i) => {
    const m = tick.innerText === '11:00' ? 60 : Number(tick.innerText.slice(3));
    const x = plot.left + plot.width * m / 60;
    return [tick, all('.point')[i]].every(el => Math.abs(box(el).left + box(el).width / 2 - x) < 1);
  });
  const comparison = document.querySelector('.compared');
  const coversStart = comparison?.matches('.short') && box(comparison.querySelector('b')).right > box(comparison).left;
  return {
    size: [innerWidth, innerHeight], overflow: document.documentElement.scrollWidth > innerWidth,
    layout: notes.left >= results.right ? 'beside' : 'stacked',
    bad: bad.map(el => el.innerText), overlap: coversStart || collide('label') || collide('.tick, .point, .point b, .gap b, .bracket b'),
    scaled, minutes: comparison && Math.round(box(comparison).width / plot.width * 60),
  };
}

function report() {
  const all = selector => [...document.querySelectorAll(selector)];
  const read = el => el.innerText.replace(/\s+/g, ' ').trim();
  return {
    selection: all('input:checked').map(el => el.value),
    result: read(document.getElementById('results')),
    explanation: read(document.getElementById('explanation')),
    rows: all('tbody th').map(read), dots: all('.point').map(read),
    gap: all('.gap').map(read), compared: all('.compared').map(read),
    highlights: all('.available, #shared .value, #shared .range, #shared .detail').length,
  };
}

async function accessibility(page) {
  const { nodes } = await page.s('Accessibility.getFullAXTree');
  const names = role => nodes.filter(n => n.role.value === role).map(n => n.name.value.replace(/\s+/g, ' ').trim());
  assert.deepEqual(names('group'), ['Observations', 'Measure']);
  assert.deepEqual(names('radio'), ['40 min gap 4 readings', 'Add 10:30 5 readings', 'Omit 10:50 3 readings', 'Change', 'Money']);
  assert.deepEqual(names('columnheader'), ['Vienna', 'J', 'Joe', 'Joel']);
  assert.deepEqual(names('table'), ['Observed balances (EUR)']);
  assert.deepEqual(await page.evaluate(`(() => {
    const el = document.getElementById('results');
    return [navigator.onLine, document.links.length, el.getAttribute('role'),
      el.getAttribute('aria-live'), el.getAttribute('aria-atomic'), document.querySelector('#diagram').getAttribute('aria-hidden')];
  })()`), [false, 0, 'status', 'polite', 'true', 'true']);
}

// Optional visual inspection stays in this one offline tab and the private QA directory.
async function capture(page, view, name) {
  if (process.env.JOED_CURVE_SHOTS !== '1' || !process.env.JOED_QA_DIR) return;
  const height = await page.evaluate('document.documentElement.scrollHeight');
  const { data } = await page.s('Page.captureScreenshot', {
    captureBeyondViewport: true, clip: { x: 0, y: 0, width: view.width, height, scale: 1 },
  });
  await writeFile(join(process.env.JOED_QA_DIR, `curve-${view.width}-${name}.png`), Buffer.from(data, 'base64'), { flag: 'wx' });
}

async function exercise(page, view) {
  await configure(page, view, 'light');
  await navigate(page, view.url);
  await waitFor(page, `location.href === ${JSON.stringify(view.url)} && document.readyState === 'complete'`);
  await settle(page);
  await accessibility(page);
  const check = async (set, measure) => {
    const state = await page.evaluate(`(${report})()`);
    assert.deepEqual(state.selection, [set, measure]);
    const gap = set === 'gap', omit = set === 'omit', change = measure === 'change';
    const minutes = omit ? null : gap ? 10 : 60;
    assert.deepEqual(await page.evaluate(`(${layout})()`), {
      size: [view.width, view.height], overflow: false, layout: view.mobile ? 'stacked' : 'beside',
      bad: [], overlap: false, scaled: true, minutes,
    });
    const chart = change ? '+€110 10:00 to 11:00 €5,010 − €4,900' : '€5,010 At 11:00 Window from 10:00';
    const range = gap ? '10:50 to 11:00' : '10:00 to 11:00';
    const base = gap ? '€5,000' : '€4,900';
    const shared = omit ? 'Comparison needs two readings in a row after the gap.'
      : change ? (gap ? '+€10' : '+€110') + ' ' + range + ' €5,010 − ' + base
        : base + ' to €5,010 ' + range;
    assert.equal(state.result, `J at chart end ${chart} J in comparison ${shared}`);
    assert.deepEqual(state.gap, omit ? ['50 min gap'] : gap ? ['40 min gap'] : []);
    assert.deepEqual(state.compared, omit ? [] : ['Comparison · ' + minutes + ' min']);
    assert.equal(state.highlights, omit ? 0 : change ? 4 : 3);
    assert.match(state.explanation, omit ? /50-minute gap leaves only one reading/ : gap ? /doesn’t mean the balance stayed flat/ : /two 20-minute intervals/);
    assert.deepEqual(state.rows, ['10:00', '10:10', ...(set === 'add' ? ['10:30'] : []), ...(omit ? [] : ['10:50']), '11:00']);
    assert.deepEqual(state.dots, ['€4,900', '€4,910', ...(set === 'add' ? ['€4,955'] : []), ...(omit ? [] : ['€5,000']), '€5,010']);
    return state;
  };

  const first = await check('gap', 'change');
  await capture(page, view, 'initial');
  await press(page, 'Tab', 'gap');
  await press(page, 'ArrowRight', 'add');
  await check('add', 'change');
  await press(page, 'ArrowRight', 'omit');
  await check('omit', 'change');
  await press(page, 'Tab', 'change');
  await press(page, 'ArrowRight', 'money');
  await check('omit', 'money');
  await press(page, 'Tab', 'omit', true);
  await press(page, 'ArrowLeft', 'add');
  await check('add', 'money');
  await capture(page, view, 'continuous');
  await press(page, 'ArrowLeft', 'gap');
  await check('gap', 'money');
  await press(page, 'ArrowRight', 'add');
  await press(page, 'ArrowRight', 'omit');
  await check('omit', 'money');
  await capture(page, view, 'missing');
  await press(page, 'ArrowLeft', 'add');
  await press(page, 'ArrowLeft', 'gap');
  await press(page, 'Tab', 'money');
  await press(page, 'ArrowLeft', 'change');
  assert.deepEqual(await check('gap', 'change'), first);

  if (view.mobile) {
    await page.s('Emulation.setTouchEmulationEnabled', { enabled: true });
    for (const value of ['add', 'gap']) {
      const target = `document.querySelector('input[value="${value}"]')`;
      const point = await page.evaluate(`(() => {
        const r = ${target}.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      await withCleanup(() => page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] }),
        () => page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }), 'Touch press and release failed');
      await waitFor(page, target + '.checked');
      await check(value, 'change');
    }
  }
  await settle(page);
  assert.equal(await page.evaluate('location.href'), view.url);
  assert.deepEqual(await page.evaluate("performance.getEntriesByType('resource').map(e => e.name)"), []);
  await navigate(page, 'about:blank');
  await waitFor(page, "location.href === 'about:blank'");
}

test('Curve comparison works offline from disk by keyboard on desktop and phone', async t => {
  const browser = await launch({ profileParent: process.env.JOED_QA_DIR, commandTimeout: 30000, hostRules: 'MAP * ~NOTFOUND' });
  t.after(() => browser.close());
  const page = await openPage(browser);
  await page.s('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  for (const view of views) await exercise(page, view);
  assert.deepEqual(page.requests.map(r => [r.method, r.url.split('#')[0]]), views.map(v => ['GET', v.url.split('#')[0]]));
  assert.deepEqual(page.errors, []);
});
