// Run separately with node --test against the loopback paper board in Chrome.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, accountScenario, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { configure, functionalWaits, load, settle, waitFor } from '../scripts/browser/shots.mjs';

const MIN = 60000;
const vienna = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit' });

async function shiftKey(page, key, code, windowsVirtualKeyCode) {
  for (const type of ['keyDown', 'keyUp']) {
    await page.s('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode, modifiers: 8 });
  }
  await settle(page);
}

// Read the actual plot clip and painted text in the same CSS pixels.
function readAxis() {
  const svg = document.querySelector('#acctChart > svg'), clip = svg.querySelector('clipPath rect');
  const box = svg.getBoundingClientRect(), scale = box.width / svg.viewBox.baseVal.width;
  const left = box.left + clip.x.baseVal.value * scale, width = clip.width.baseVal.value * scale;
  const bottom = box.top + (clip.y.baseVal.value + clip.height.baseVal.value) * scale;
  const labels = [...svg.querySelectorAll('text[text-anchor="start"]')].map(node => {
    const r = node.getBoundingClientRect();
    return { text: node.textContent, left: r.left, right: r.right,
      visible: node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && r.width > 0 && r.height > 0 &&
        r.top >= Math.max(0, bottom) && r.bottom <= Math.min(innerHeight, box.bottom) && r.left >= 0 && r.right <= innerWidth };
  });
  return { left, width, labels, x0: Number(svg.dataset.x0), x1: Number(svg.dataset.x1), points: Number(svg.dataset.points),
    focus: document.activeElement?.id, live: document.getElementById('acctLive').textContent.replace(/\s+/g, ' ').trim() };
}

function checkAxis({ left, width, labels, x0, x1, points, focus, live }, pans, gap) {
  const end = Date.parse(NOW) - pans * MIN / 2;
  assert.deepEqual([x0, x1], [end - 5 * MIN, end]);
  assert.equal(points, 3);
  assert.equal(focus, 'acctChart');
  assert.equal(live, `Showing 14 Oct, ${vienna.format(x0)} – ${pans ? vienna.format(x1) : 'now'} Vienna time`);

  const expected = new Map();
  for (let t = Math.ceil(x0 / MIN) * MIN; t <= x1; t += MIN) {
    expected.set(vienna.format(t), left + width * (t - x0) / (x1 - x0));
  }
  const times = labels.map(l => l.text);
  assert.ok(new Set(times).size >= 2, `${live} at ${width}px has ${times.length} labels ${JSON.stringify(times)}`);
  labels.forEach((label, i) => {
    assert.ok(label.visible && label.left >= left && label.right <= left + width, `${label.text} fits inside the plot width`);
    assert.ok(Math.abs(label.left - expected.get(label.text)) < 1, `${label.text} is at its Vienna minute in ${live}`);
    if (i) assert.ok(label.left >= labels[i - 1].right && label.left - labels[i - 1].left >= gap, `${label.text} has room`);
  });
}

test('Account keeps Vienna ticks when panning a five-minute phone chart and resizing to desktop', async t => {
  const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -30), outage: [] });
  const board = await startBoard({ history, accountHistory: accountScenario(NOW) });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  assert.equal((await board.push(snapshot)).status, 200);
  browser = await launchDeskBrowser();
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  functionalWaits(page);
  await configure(page, { width: 360, height: 844, mobile: true }, 'light');
  await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));
  await settle(page, `document.querySelector('[data-desk-disclosure="whole"]').click()`);
  await waitFor(page, `document.querySelector('#acctChart > svg')?.dataset.points > 0`);
  await settle(page, `document.querySelector('[data-acct-range="1D"]').click()`);
  await waitFor(page, `document.querySelector('#acctChart > svg')?.dataset.range === '1D'`);
  await settle(page, `
    const chart = document.getElementById('acctChart');
    chart.focus();
    chart.scrollIntoView({ block: 'center', behavior: 'instant' });
  `);
  for (let i = 0; i < 14; i++) await shiftKey(page, '+', 'Equal', 187);
  const read = () => page.evaluate(`(${readAxis})()`);
  const initial = await read();
  for (let i = 0; i < 3; i++) await shiftKey(page, 'ArrowLeft', 'ArrowLeft', 37);
  const before = await read();
  await shiftKey(page, 'ArrowLeft', 'ArrowLeft', 37);
  checkAxis(await read(), 4, 50);
  checkAxis(before, 3, 50);
  checkAxis(initial, 0, 50);

  // Keep the same panned window in the same tab at desktop spacing.
  await configure(page, { width: 1440, height: 1000, mobile: false }, 'light');
  await settle(page, `document.getElementById('acctChart').scrollIntoView({ block: 'center', behavior: 'instant' })`);
  checkAxis(await read(), 4, 56);
  assert.deepEqual(page.errors, []);
  assert.deepEqual([...new Set(page.requests.map(r => r.method))], ['GET']);
});
