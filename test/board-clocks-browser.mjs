import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { configure, navigate, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const file = new URL('../docs/board-clocks.html', import.meta.url).href;
const timeZone = 'America/New_York';
const views = [{ width: 1440, height: 900, mobile: false }, { width: 360, height: 844, mobile: true }];

async function key(page, key) {
  const windowsVirtualKeyCode = { Tab: 9, ArrowUp: 38, Backspace: 8, Enter: 13 }[key];
  const send = type => page.s('Input.dispatchKeyEvent', {
    type, key, code: key, windowsVirtualKeyCode, text: key === 'Enter' && type === 'keyDown' ? '\r' : ''
  });
  await withCleanup(() => send('keyDown'), () => send('keyUp'), 'Key press and release failed');
}

async function focused(page, id) {
  assert.deepEqual(await page.evaluate(`(() => {
    const el = document.activeElement, style = getComputedStyle(el);
    return [el.id, el.matches(':focus-visible'), style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2];
  })()`), [id, true, true]);
}

async function tabTo(page, id) {
  // Native date and time controls can each have several internal tab stops.
  const current = () => page.evaluate('document.activeElement.id');
  const from = await current();
  for (let i = 0; i < 6 && await current() === from; i++) await key(page, 'Tab');
  await focused(page, id);
}

async function edit(page, id, value) {
  await page.evaluate(`(() => {
    const input = document.getElementById('${id}');
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
}

function layout() {
  const controls = [...document.querySelectorAll('input, button')];
  const bad = controls.filter(el => {
    const box = el.getBoundingClientRect();
    return box.width < 44 || box.height < 44 || box.left < 0 || box.right > innerWidth ||
      el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
  });
  const pairs = [...document.querySelectorAll('.clocks')].map(row => {
    const [a, b] = Array.from(row.children, el => el.getBoundingClientRect());
    if (b.top >= a.bottom) return 'stacked';
    if (b.left >= a.right && a.top === b.top) return 'beside';
    return 'overlap';
  });
  return {
    size: [innerWidth, innerHeight], overflow: document.documentElement.scrollWidth > innerWidth,
    labels: [...document.querySelectorAll('label')].map(l => [l.control.id, l.innerText]),
    controls: controls.map(el => el.id), bad: bad.map(el => el.id), pairs
  };
}

function report() {
  const text = el => el.innerText.replace(/\s+/g, ' ').trim();
  const byId = id => document.getElementById(id);
  const pairs = [...document.querySelectorAll('.pair')].map(pair => [
    ...[...pair.querySelectorAll('h3, .city, .utc')].filter(el => el.checkVisibility()).map(text),
    pair.querySelector('.utc time').dateTime
  ]);
  return {
    input: [byId('date').value, byId('time').value],
    invalid: [...document.querySelectorAll('[aria-invalid=true]')].map(el => el.id),
    problem: text(byId('problem')), summary: document.querySelector('.summary h2')?.innerText,
    observed: byId('observed').checkVisibility() ? text(byId('observed')) : '', pairs
  };
}

async function exercise(page, view) {
  await configure(page, view, 'light');
  await navigate(page, file);
  await waitFor(page, `location.href === ${JSON.stringify(file)} && document.readyState === 'complete'`);
  await settle(page);
  assert.deepEqual(await page.evaluate(`(() => {
    const live = document.getElementById('report');
    return [Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.onLine, document.links.length,
      live.getAttribute('role'), live.getAttribute('aria-live'), live.getAttribute('aria-atomic')];
  })()`), [timeZone, false, 0, 'status', 'polite', 'true']);

  const fit = async count => assert.deepEqual(await page.evaluate(`(${layout})()`), {
    size: [view.width, view.height], overflow: false, labels: [['date', 'Vienna date'], ['time', 'Vienna time']],
    controls: ['date', 'time', 'now', 'early', 'morning'], bad: [],
    pairs: Array(count).fill(view.mobile ? 'stacked' : 'beside')
  });
  const read = () => page.evaluate(`(${report})()`);
  const first = await read();
  assert.equal(first.summary, 'Different dates');
  assert.deepEqual(first.input, ['2026-10-15', '00:30']);
  assert.deepEqual(first.pairs, [[
    'Vienna reporting date Thu 15 Oct 2026 00:30 UTC+02:00', 'New York accounting date Wed 14 Oct 2026 18:30 UTC−04:00',
    'UTC instant Wed 14 Oct 2026 · 22:30 UTC', '2026-10-14T22:30:00.000Z'
  ]]);
  assert.match(first.observed, /Wed 14 Oct · session closed.*Today · Thu 15 Oct/);
  await fit(1);

  await tabTo(page, 'date');
  await key(page, 'ArrowUp');
  assert.notEqual((await read()).input[0], first.input[0]);
  await key(page, 'Backspace');
  const partial = await read();
  assert.deepEqual(partial.invalid, ['date']);
  assert.match(partial.problem, /valid Vienna date/);
  assert.deepEqual(partial.pairs, []);
  assert.equal(partial.observed, '');
  await focused(page, 'date');
  await edit(page, 'date', '2026-10-25');
  await tabTo(page, 'time');
  await key(page, 'ArrowUp');
  assert.notEqual((await read()).input[1], first.input[1]);
  await edit(page, 'time', '02:30');
  const repeated = await read();
  assert.match(repeated.summary, /02:30 occurs twice in Vienna/);
  assert.deepEqual(repeated.pairs, [
    ['Earlier occurrence', 'Vienna reporting date Sun 25 Oct 2026 02:30 UTC+02:00',
      'New York accounting date Sat 24 Oct 2026 20:30 UTC−04:00', 'UTC instant Sun 25 Oct 2026 · 00:30 UTC', '2026-10-25T00:30:00.000Z'],
    ['Later occurrence', 'Vienna reporting date Sun 25 Oct 2026 02:30 UTC+01:00',
      'New York accounting date Sat 24 Oct 2026 21:30 UTC−04:00', 'UTC instant Sun 25 Oct 2026 · 01:30 UTC', '2026-10-25T01:30:00.000Z']
  ]);
  await fit(2);
  await focused(page, 'time');

  await edit(page, 'date', '2026-03-29');
  const gap = await read();
  assert.match(gap.problem, /02:30 does not exist in Vienna/);
  assert.deepEqual(gap.invalid, ['time']);
  assert.deepEqual(gap.pairs, []);
  assert.equal(gap.summary, undefined);
  assert.equal(gap.observed, '');
  await fit(0);
  await focused(page, 'time');
  // 02:30 is missing in the host zone on this date, but valid in Vienna.
  await edit(page, 'date', '2026-03-08');
  const recovered = await read();
  assert.deepEqual(recovered.invalid, []);
  assert.equal(recovered.problem, '');
  assert.equal(recovered.pairs[0].at(-1), '2026-03-08T01:30:00.000Z');
  await focused(page, 'time');

  await tabTo(page, 'now');
  await page.evaluate('Date.now = () => Date.UTC(2026, 9, 29, 23, 30, 47)');
  await key(page, 'Enter');
  const now = await read();
  assert.deepEqual(now.input, ['2026-10-30', '00:30']);
  assert.deepEqual(now.pairs, [[
    'Vienna reporting date Fri 30 Oct 2026 00:30 UTC+01:00', 'New York accounting date Thu 29 Oct 2026 19:30 UTC−04:00',
    'UTC instant Thu 29 Oct 2026 · 23:30 UTC', '2026-10-29T23:30:00.000Z'
  ]]);
  await page.evaluate('Date.now = () => Date.UTC(2026, 9, 25, 1, 30, 12)');
  await key(page, 'Enter');
  assert.deepEqual((await read()).pairs.map(pair => pair[0]), ['Earlier occurrence', 'Later occurrence · Device clock']);
  await focused(page, 'now');

  await tabTo(page, 'early');
  await key(page, 'Enter');
  assert.deepEqual(await read(), first);
  await focused(page, 'early');
  await tabTo(page, 'morning');
  await key(page, 'Enter');
  const second = await read();
  assert.equal(second.summary, 'Same date');
  assert.deepEqual(second.pairs, [[
    'Vienna reporting date Thu 15 Oct 2026 06:30 UTC+02:00', 'New York accounting date Thu 15 Oct 2026 00:30 UTC−04:00',
    'UTC instant Thu 15 Oct 2026 · 04:30 UTC', '2026-10-15T04:30:00.000Z'
  ]]);
  assert.match(second.observed, /Last session · Wed 14 Oct.*Today · Thu 15 Oct/);
  await focused(page, 'morning');
  await fit(1);
  await settle(page);
  assert.equal(await page.evaluate('location.href'), file);
  assert.deepEqual(await page.evaluate("performance.getEntriesByType('resource').map(e => e.name)"), []);
  await navigate(page, 'about:blank');
  await waitFor(page, "location.href === 'about:blank'");
}

test('board clocks: offline local file works by keyboard on desktop and phone in New York', async t => {
  const browser = await launch({ profileParent: process.env.JOED_QA_DIR, commandTimeout: 30000, hostRules: 'MAP * ~NOTFOUND' });
  t.after(() => browser.close());
  const page = await openPage(browser, { timeZone });
  await page.s('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  for (const view of views) await exercise(page, view);
  // Chrome's built-in date and time picker icons appear only in CDP.
  const picker = r => r.method === 'GET' && r.url.startsWith('data:image/svg+xml;base64,');
  assert.deepEqual(page.requests.filter(r => !picker(r)).map(r => [r.method, r.url]), views.map(() => ['GET', file]));
  assert.deepEqual(page.errors, []);
});
