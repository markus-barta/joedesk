// Standalone offline check. Package discovery imports only the Node comparison.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { configure, screenshot, waitFor } from '../scripts/browser/shots.mjs';

const url = new URL('../docs/results-reconciliation/results-reconciliation.html', import.meta.url).href;
const alp = ['ALP J', '16:00', '+€14', '€2', '+€12'];
const bir = ['BIR Joe', '17:00', '−€3', '€1', '−€4'];
const cases = {
  all:  { name: 'All desks', rows: [alp, bir], gross: '+€11', fees: '€3', closed: '+€8', start: '€15,000', end: '€14,997', open: '−€11', result: '−€3' },
  j:    { name: 'J', rows: [alp], gross: '+€14', fees: '€2', closed: '+€12', start: '€5,000', end: '€4,993', open: '−€19', result: '−€7' },
  joe:  { name: 'Joe', rows: [bir], gross: '−€3', fees: '€1', closed: '−€4', start: '€5,000', end: '€5,006', open: '+€10', result: '+€6' },
  joel: { name: 'Joel', rows: [], gross: '€0', fees: '€0', closed: '€0', start: '€5,000', end: '€4,998', open: '−€2', result: '−€2' },
};

function readPage() {
  const all = selector => [...document.querySelectorAll(selector)];
  const text = el => el.textContent.replace(/\s+/g, ' ').trim();
  const get = id => document.getElementById(id);
  const ids = ['scope', 'question', 'answer', 'count', 'sum', 'notes', 'explain', 'status'];
  const targets = all('label,button');
  const badTargets = targets.filter(el => {
    const r = el.getBoundingClientRect();
    return r.width < 44 || r.height < 44 || !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
  const overflow = all('header,main,.controls,label,button,h1,h2,.card,.equation,.equation div,.amount,.split,.ledger,table,th,td,p:not(.sr)')
    .filter(el => el.getClientRects().length && (el.getBoundingClientRect().left < 0 ||
      el.getBoundingClientRect().right > innerWidth || el.scrollWidth > el.clientWidth + 1));
  return {
    ...Object.fromEntries(ids.map(id => [id, text(get(id))])),
    amounts: all('.amount').map(text),
    chosen: all('input[type="radio"]:checked').map(el => el.id),
    missing: get('missing').checked,
    gap: all('.requires-close .operator').map(el => getComputedStyle(el).visibility),
    live: ['role', 'aria-live', 'aria-atomic'].map(name => get('status').getAttribute(name)),
    rows: all('tbody tr').map(row => [...row.cells].map(text)),
    table: !!get('trades').getClientRects().length,
    date: text(document.querySelector('time')),
    layout: [innerWidth, innerHeight, document.documentElement.scrollWidth, targets.length,
      badTargets.map(text), overflow.map(text), document.querySelector('.calculations').getBoundingClientRect().bottom <= innerHeight],
  };
}

async function check(page, { width, height }, id, missing) {
  const actual = await page.evaluate(`(${readPage})()`);
  const { name, rows, gross, fees, closed, start } = cases[id];
  const gap = missing && (id === 'all' || id === 'j');
  const { end, open, result } = gap ? { end: 'Unknown', open: 'Unknown', result: 'Unknown' } : cases[id];
  const count = ['no trades', '1 trade', '2 trades'][rows.length];
  const label = `${width} · ${id} · hidden ${missing}`;
  assert.deepEqual(actual.layout, [width, height, width, 6, [], [], true], label);
  assert.deepEqual([actual.date, actual.scope, actual.chosen, actual.missing, actual.count],
    ['Tuesday 13 October 2026', name, [id], missing, count], label);
  assert.deepEqual(actual.amounts, [gross, fees, closed, end, start, result, closed, open, result], label);
  assert.deepEqual(actual.gap, Array(4).fill(gap ? 'hidden' : 'visible'), label);
  assert.deepEqual(actual.rows, rows, label);
  assert.equal(actual.table, !!rows.length);
  assert.equal(actual.sum, id === 'all' ? '+€12 − €4 = +€8' : '');
  assert.match(actual.notes, rows.length ? /deducted once/ : /Joel closed no trades.*exactly €0/);
  assert.equal(actual.question, gap ? `Why ${closed} but no Result?` :
    rows.length ? `Why ${closed} on a ${result} day?` : 'Why −€2 with no trades?');
  if (gap) {
    assert.match(actual.answer, /J’s exact equity close is missing for Tue 13 Oct/);
    assert.doesNotMatch(actual.answer, /€|loss|gain/);
    assert.match(actual.explain, /both Result and Still open are unknown/);
  } else {
    assert.doesNotMatch(actual.answer + actual.explain, /missing|unknown|without/i);
    assert.ok(actual.answer.includes({ all: '€11 loss', j: '€19 loss', joe: '€10 gain', joel: '€2 drop' }[id]));
    assert.match(actual.explain, /Subtract Closed trades from Result/);
  }
  assert.deepEqual(actual.live, ['status', 'polite', 'true']);
  const evidence = gap ? 'J’s exact equity close is missing for Tue 13 Oct. ' :
    missing ? 'J’s close is hidden and does not affect this desk. ' : '';
  assert.equal(actual.status, `${name}, Tue 13 Oct 2026, Vienna. ${evidence}Calendar ${rows.length ? closed + ' from ' : ''}${count}. ` +
    `Before fees ${gross}. Fees cost ${fees}. Closed trades ${closed}. Start equity ${start}. End equity ${end}. Still open ${open}. Result ${result}.`);
}

async function key(page, code, target, shift = false) {
  const event = { code, key: code === 'Space' ? ' ' : code, modifiers: shift ? 8 : 0,
    windowsVirtualKeyCode: { Tab: 9, Space: 32, ArrowRight: 39 }[code] };
  for (const type of ['rawKeyDown', 'keyUp']) await page.s('Input.dispatchKeyEvent', { ...event, type });
  const focus = await page.evaluate(`(() => {
    const el = document.activeElement;
    const ring = el.type === 'radio' ? el.nextElementSibling : el.type === 'checkbox' ? el.parentElement : el;
    const style = getComputedStyle(ring);
    return [el.id, el.matches(':focus-visible'), style.outlineStyle, parseFloat(style.outlineWidth) >= 2];
  })()`);
  assert.deepEqual(focus, [target, true, 'solid', true], code);
}

async function tap(page, id) {
  const point = await page.evaluate(`(() => {
    const el = document.getElementById('${id}');
    const r = (el.closest('label') || el).getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function exercise(browser, viewport) {
  const page = await openPage(browser, { timeZone: 'Europe/Vienna' });
  await configure(page, viewport, 'light');
  await page.s('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await page.s('Page.navigate', { url });
  await waitFor(page, 'document.getElementById("controls")?.hidden === false && !navigator.onLine');
  const verify = (id, missing) => check(page, viewport, id, missing);
  const capture = async state => {
    if (process.env.JOED_QA_DIR) await screenshot(page, viewport,
      join(process.env.JOED_QA_DIR, `reconciliation-${viewport.width}-${state}.png`), { selector: 'body' });
  };
  await verify('all', false);
  await capture('opening');
  await key(page, 'Tab', 'all');
  for (const missing of [false, true]) {
    if (missing) {
      await key(page, 'Tab', 'missing');
      await key(page, 'Space', 'missing');
      await verify('all', true);
      await capture('missing');
      await key(page, 'Tab', 'all', true);
    }
    for (const id of ['j', 'joe', 'joel', 'all']) {
      await key(page, 'ArrowRight', id);
      await verify(id, missing);
    }
  }
  await key(page, 'ArrowRight', 'j');
  await key(page, 'Tab', 'missing');
  await key(page, 'Space', 'missing');
  await verify('j', false);
  await key(page, 'Space', 'missing');
  await key(page, 'Tab', 'reset');
  await key(page, 'Space', 'reset');
  await verify('all', false);

  await page.s('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  for (const [target, id, missing] of [['j', 'j', false], ['missing', 'j', true], ['joe', 'joe', true],
    ['joel', 'joel', true], ['all', 'all', true], ['missing', 'all', false], ['joel', 'joel', false], ['reset', 'all', false]]) {
    await tap(page, target);
    await waitFor(page, `document.getElementById('${id}').checked && document.getElementById('missing').checked === ${missing}`);
    await verify(id, missing);
  }
  assert.deepEqual(page.errors, []);
  assert.deepEqual(page.requests.map(request => request.url), [url]);
  await browser.send('Target.closeTarget', { targetId: page.targetId });
}

test('Offline Results reconciliation supports keyboard and touch at 1440 × 900 and 360 × 844', async t => {
  const dir = scratch('joed-reconciliation-', process.env.JOED_QA_DIR, { removeOnDiscard: true });
  let browser;
  t.after(async () => {
    await browser?.close();
    await discard(dir, 'offline Results browser', { strict: true });
    assert.equal(existsSync(dir), false);
  });
  const previous = process.env.TMPDIR;
  try {
    process.env.TMPDIR = dir;
    browser = await launch({ hostRules: 'MAP * ~NOTFOUND', profileParent: dir, commandTimeout: 15000 });
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
  }
  await exercise(browser, { width: 1440, height: 900, mobile: false });
  await exercise(browser, { width: 360, height: 844, mobile: true });
});
