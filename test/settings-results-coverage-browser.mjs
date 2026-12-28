// Loopback Chrome, run separately with node --test.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { periodHintResults } from '../scripts/browser/results.mjs';
import { configure, functionalWaits, load, waitFor } from '../scripts/browser/shots.mjs';

const now = '2026-10-16T12:00:00.000Z';
const fresh = `[...document.querySelectorAll('#freshnessRows dt')].some(dt =>
  dt.innerText === 'Results' && dt.nextElementSibling.innerText.includes('Fresh'))`;

async function readCoverage(page, view, tone) {
  const result = await readAfterPaint(page,
    "document.getElementById('resultsCoverage').scrollIntoView({ block: 'center', behavior: 'instant' })", `(() => {
    const node = document.getElementById('resultsCoverage'), box = node.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(node);
    return {
      text: node.innerText.replace(/\\s+/g, ' ').trim(),
      viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
      fresh: ${fresh}, tone: node.querySelector('.st').className,
      visible: box.height > 0 && box.top >= 0 && box.bottom <= innerHeight &&
        [...node.querySelectorAll('strong, .sub')].every(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })),
      fits: document.documentElement.scrollWidth <= innerWidth && box.left >= 0 && box.right <= innerWidth &&
        node.scrollWidth <= node.clientWidth && [...range.getClientRects()].every(r => r.left >= box.left - 1 && r.right <= box.right + 1),
    };
  })()`);
  assert.deepEqual(result.viewport, [view.width, view.height, 'light']);
  assert.ok(result.visible && result.fits && result.fresh, JSON.stringify(result));
  assert.equal(result.tone, `st ${tone}`);
  return result.text;
}

test('Settings discloses gaps even with no recorded closes and clears the warning on a complete Results read', async t => {
  const browser = await launchDeskBrowser();
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  board = await startBoard();
  board.setNow(now);
  await board.push(scenario(now).snapshot);
  const { empty, partial, baseline } = periodHintResults(now);
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  functionalWaits(page);
  let seq = empty.seq;
  const push = record => board.pushResults({ ...record, seq: seq++ });
  const labels = {};
  for (const view of [{ width: 360, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }]) {
    await configure(page, view, 'light');
    await push(empty);
    await withFixtureClock(page, () => load(page, board.url, 'settings', { direct: true }));
    await waitFor(page, fresh);
    const readings = [await readCoverage(page, view, 'none')];
    // Both updates have identical closes. Only the coverage changes on the last read.
    for (const record of [partial, baseline]) {
      await push(record);
      await page.evaluate('window.__joedesk.refresh("results")');
      readings.push(await readCoverage(page, view, 'ok'));
    }
    labels[view.width] = readings;
  }
  assert.deepEqual(page.errors, []);
  assert.ok(page.requests.some(r => r.url === board.url + 'results.json'));
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET'), []);
  const range = '3 desks · 10 Sep 2026 – 15 Oct 2026';
  const expected = [
    'Results incomplete No closed paper trades recorded. Some may be missing.',
    `Results incomplete · 119 closed paper trades recorded ${range}`,
    `Results · 119 closed paper trades ${range}`,
  ];
  assert.deepEqual(labels, { 360: expected, 1440: expected });
});
