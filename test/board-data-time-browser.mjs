import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { configure, functionalWaits, load, settle, waitFor } from '../scripts/browser/shots.mjs';

const observations = [
  ['2026-10-25T00:30:15.000Z', '02:30:15 CEST'],
  ['2026-10-25T01:30:15.000Z', '02:30:15 CET'],
  ['2026-10-25T02:30:15.000Z', '03:30:15'],
];

async function press(page, key) {
  const input = { key, code: key, windowsVirtualKeyCode: key === 'Enter' ? 13 : 27 };
  await page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...input, text: key === 'Enter' ? '\r' : '' });
  await page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...input });
}

const term = '#healthPop.on dt:has(+ dd [data-age="pop.data"])';
const row = `${term}, ${term} + dd`;
const normalize = text => text.replace(/\s+/g, ' ').trim();

async function readData(page, width) {
  await waitFor(page, `document.querySelector('#hdrHealth[aria-expanded="true"]') &&
    document.querySelector('${term}')?.offsetHeight`);
  await settle(page);
  const { visible, fits } = await page.evaluate(`(() => {
    const cells = [...document.querySelectorAll('${row}')];
    const fits = node => {
      const box = node.getBoundingClientRect();
      return node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        box.width > 0 && box.height > 0 && box.left >= 0 && box.right <= innerWidth &&
        box.top >= 0 && box.bottom <= innerHeight && node.scrollWidth <= node.clientWidth;
    };
    return { visible: cells.map(node => node.innerText).join(' '),
      fits: innerWidth === ${width} && document.documentElement.scrollWidth <= innerWidth &&
        [document.getElementById('healthPop'), ...cells].every(fits) };
  })()`);
  assert.ok(fits, `Data row fits at ${width}px`);

  // Read Chrome's exposed text for the same term and definition, including the age span.
  const { root } = await page.s('DOM.getDocument', { depth: 0 });
  const { nodeIds } = await page.s('DOM.querySelectorAll', { nodeId: root.nodeId, selector: row });
  assert.equal(nodeIds.length, 2);
  const spoken = [];
  for (const nodeId of nodeIds) {
    const { nodes } = await page.s('Accessibility.queryAXTree', { nodeId, role: 'StaticText' });
    for (const node of nodes) if (!node.ignored) spoken.push(node.name.value);
  }
  return { visible: normalize(visible), accessible: normalize(spoken.join(' ')) };
}

test('Board status details keep the two Vienna Data readings distinct through live Desk refreshes', async t => {
  const browser = await launchDeskBrowser();
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  board = await startBoard();
  const views = [
    { width: 360, height: 844, mobile: true },
    { width: 1440, height: 900, mobile: false },
  ];
  for (const view of views) {
    const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
    functionalWaits(page);
    await configure(page, view, 'light');
    view.page = page;
  }
  const actual = [], expected = [];
  for (const [i, [when, clock]] of observations.entries()) {
    const { snapshot } = scenario(when, { historyFrom: at(when, -30), outage: [] });
    board.setNow(when);
    assert.equal((await board.push({ ...snapshot, seq: 1001 + i })).status, 200);
    for (const { page, width } of views) {
      await page.s('Page.bringToFront');
      if (i === 0) {
        await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));
        await page.evaluate("document.getElementById('hdrHealth').focus()");
        await press(page, 'Enter');
      } else await page.evaluate('window.__joedesk.refresh("state")');
      const text = `Data 25 Oct 2026, ${clock} · 0 s old · refreshes every 15 s`;
      actual.push({ width, ...await readData(page, width) });
      expected.push({ width, visible: text, accessible: text });
    }
  }
  for (const { page } of views) {
    await page.s('Page.bringToFront');
    await press(page, 'Escape');
    await waitFor(page, `!document.querySelector('#healthPop.on') &&
      document.activeElement.matches('#hdrHealth[aria-expanded="false"]')`);
    assert.deepEqual(page.errors, []);
    assert.ok(page.requests.length > 0);
    assert.deepEqual(page.requests.filter(r => r.method !== 'GET'), []);
  }
  assert.deepEqual(actual, expected);
});
