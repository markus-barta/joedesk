import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { configure, navigate, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const file = new URL('../docs/board-reading.html', import.meta.url).href;
const views = [{ width: 1440, height: 900, mobile: false }, { width: 360, height: 844, mobile: true }];

async function key(page, key) {
  const windowsVirtualKeyCode = { Tab: 9, Enter: 13, ArrowUp: 38, ArrowDown: 40 }[key];
  const send = type => page.s('Input.dispatchKeyEvent', {
    type, key, code: key, windowsVirtualKeyCode, text: key === 'Enter' && type === 'keyDown' ? '\r' : '',
  });
  await withCleanup(() => send('keyDown'), () => send('keyUp'), 'Key press and release failed');
}

async function press(page, keyName, focus) {
  await key(page, keyName);
  assert.deepEqual(await page.evaluate(`(() => {
    const el = document.activeElement, style = getComputedStyle(el);
    return [el.id || el.value, el.matches(':focus-visible'), style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2];
  })()`), [focus, true, true], keyName + ' should leave visible focus on ' + focus);
}

function layout() {
  const visible = selector => [...document.querySelectorAll(selector)].filter(el => el.checkVisibility());
  const targets = visible('button, select, label.option');
  const bad = targets.filter(el => {
    const box = el.getBoundingClientRect();
    return box.width < 44 || box.height < 44 || box.left < 0 || box.right > innerWidth ||
      el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
  });
  const pairs = visible('.choice').map(row => {
    const [a, b] = Array.from(row.children, el => el.getBoundingClientRect());
    if (b.top >= a.bottom) return 'stacked';
    if (b.left >= a.right) return 'beside';
    return 'overlap';
  });
  return {
    size: [innerWidth, innerHeight], overflow: document.documentElement.scrollWidth > innerWidth,
    count: targets.length, bad: bad.map(el => el.id || el.innerText), pairs,
  };
}

function report() {
  const el = id => document.getElementById(id);
  const text = id => el(id).innerText.replace(/\s+/g, ' ').trim();
  return {
    example: document.querySelector('[aria-pressed="true"]')?.id ?? null,
    values: [el('update').value, el('history').value, document.querySelector(':checked[type="radio"]')?.value ?? null],
    summary: text('summary'), meaning: text('meaning'), source: text('source'),
    dates: [text('historyDates'), text('resultsDates')], intervals: text('intervals'), closes: text('closes'),
  };
}

async function exercise(page, view) {
  await configure(page, view, 'light');
  await navigate(page, file);
  await waitFor(page, `location.href === ${JSON.stringify(file)} && document.readyState === 'complete'`);
  await settle(page);
  assert.deepEqual(await page.evaluate(`(() => {
    const live = document.getElementById('report');
    return [navigator.onLine, document.links.length, live.getAttribute('role'), live.getAttribute('aria-live'),
      live.getAttribute('aria-atomic'), [...document.querySelectorAll('select')].map(el => el.labels[0].innerText),
      document.querySelector('legend').innerText, [...document.querySelectorAll('input')].every(el => el.labels[0]?.innerText.trim()),
      [...document.querySelectorAll('button')].every(el => el.innerText.trim())];
  })()`), [false, 0, 'status', 'polite', 'true', ['Update row', 'History coverage'], 'Results coverage', true, true]);

  const fit = async (out = false) => assert.deepEqual(await page.evaluate(`(${layout})()`), {
    size: [view.width, view.height], overflow: false, count: out ? 2 : 14, bad: [],
    pairs: out ? [] : Array(3).fill(view.mobile ? 'stacked' : 'beside'),
  });
  const read = () => page.evaluate(`(${report})()`);
  const first = await read();
  assert.equal(first.summary, 'All 5 checks current.');
  assert.deepEqual(first.values, ['history-fresh', 'gap', 'partial']);
  assert.match(first.meaning, /recent, yet History has a gap.*missing others/);
  assert.deepEqual(first.dates, ['13 Oct 2026 – 14 Oct 2026', '1 desk · 14 Oct 2026']);
  await fit();

  // Optional local inspection uses this same offline tab and private run directory.
  if (process.env.JOED_READING_SHOTS === '1' && process.env.JOED_QA_DIR) {
    const height = await page.evaluate('document.documentElement.scrollHeight');
    const { data } = await page.s('Page.captureScreenshot', {
      captureBeyondViewport: true, clip: { x: 0, y: 0, width: view.width, height, scale: 1 },
    });
    await writeFile(join(process.env.JOED_QA_DIR, 'reading-' + view.width + '.png'), Buffer.from(data, 'base64'), { flag: 'wx' });
  }

  for (const [id, row, history, results] of [
    ['gap', 'history-fresh', 'gap', 'partial'],
    ['continuous', 'history-fresh', 'continuous', 'close'],
    ['empty', 'results-fresh', 'gap', 'missing'],
    ['late', 'history-late', 'continuous', 'close'],
    ['stopped', 'results-stopped', 'gap', 'partial'],
  ]) {
    await press(page, 'Tab', id);
    await press(page, 'Enter', id);
    const example = await read();
    assert.equal(example.example, id);
    assert.deepEqual(example.values, [row, history, results]);
    await fit();
  }

  await press(page, 'Tab', 'out');
  await press(page, 'Enter', 'out');
  const out = await read();
  assert.equal(out.summary, 'Signed out');
  assert.deepEqual(out.values, ['', '', null]);
  assert.deepEqual(out.dates, ['', '']);
  assert.equal(out.closes + out.intervals, '');
  const visible = await page.evaluate('document.body.innerText');
  assert.doesNotMatch(visible, /\d|fresh|current|history|results|late|stopped|gap|close|incomplete|Vienna|unknown/i);
  assert.match(visible, /hides both coverage lines/);
  await fit(true);

  await press(page, 'Tab', 'reset');
  await press(page, 'Enter', 'reset');
  assert.deepEqual(await read(), first);
  await press(page, 'Tab', 'update');
  await press(page, 'ArrowDown', 'update');
  const changed = await read();
  assert.equal(changed.example, null);
  assert.equal(changed.summary, 'History · Late');
  assert.match(changed.source, /total unknown/i);
  assert.deepEqual(changed.dates, ['', '']);
  await press(page, 'Tab', 'history');
  await press(page, 'ArrowDown', 'history');
  assert.match((await read()).meaning, /overdue, even though History reports no gaps/);
  await press(page, 'ArrowDown', 'history');
  assert.match((await read()).intervals, /takes two readings/);
  await press(page, 'ArrowDown', 'history');
  assert.match((await read()).intervals, /dates and continuity are unknown/);

  await press(page, 'Tab', 'partial');
  await press(page, 'ArrowUp', 'none');
  assert.match((await read()).closes, /zero closes with no incomplete warning/);
  await press(page, 'ArrowDown', 'partial');
  await press(page, 'ArrowDown', 'missing');
  assert.match((await read()).closes, /zero closes.*hide activity/);
  await press(page, 'ArrowDown', 'unknown');
  assert.match((await read()).closes, /missing count is different from zero/);
  await fit();
  await settle(page);
  assert.equal(await page.evaluate('location.href'), file);
  assert.deepEqual(await page.evaluate("performance.getEntriesByType('resource').map(e => e.name)"), []);
  await navigate(page, 'about:blank');
  await waitFor(page, "location.href === 'about:blank'");
}

test('Board reading guide works offline from disk by keyboard on desktop and phone', async t => {
  const browser = await launch({ profileParent: process.env.JOED_QA_DIR, commandTimeout: 30000, hostRules: 'MAP * ~NOTFOUND' });
  t.after(() => browser.close());
  const page = await openPage(browser);
  await page.s('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  for (const view of views) await exercise(page, view);
  assert.deepEqual(page.requests.map(r => [r.method, r.url]), views.map(() => ['GET', file]));
  assert.deepEqual(page.errors, []);
});
