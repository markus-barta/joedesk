import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at, measureHistory, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { openIsolatedPage } from '../scripts/browser/settings-checks.mjs';
import { configure, load } from '../scripts/browser/shots.mjs';

const views = [{ width: 360, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }];
const current = ['History · 1 day · no gaps 14 Oct 2026', 'Fresh 0 s ago'];
const withheld = ['History Dates unavailable', 'Unsure — last update had a clock ahead'];

async function settings(page, url, view) {
  const start = page.requests.length;
  await configure(page, view, 'light');
  await withFixtureClock(page, () => load(page, url, 'settings', { direct: true }));
  const result = await readAfterPaint(page,
    "document.getElementById('historyCoverage').scrollIntoView({ block: 'center', behavior: 'instant' })", `(() => {
    const coverage = document.getElementById('historyCoverage');
    const row = [...document.querySelectorAll('#freshnessRows dt')].find(dt => dt.innerText === 'History').nextElementSibling;
    const labels = [coverage, row].map(node => {
      const box = node.getBoundingClientRect();
      if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || !box.height ||
          box.top < 0 || box.bottom > innerHeight || box.left < 0 || box.right > innerWidth) return null;
      return node.innerText.replace(/\\s+/g, ' ').trim();
    });
    return { width: innerWidth, height: innerHeight, worker: window.__joedesk.worker(), labels };
  })()`);
  assert.equal(result.width, view.width);
  assert.equal(result.height, view.height);
  assert.equal(result.worker, true);
  const reads = page.requests.slice(start).filter(r => r.url === url + 'history.json');
  assert.ok(reads.length && reads.every(r => r.worker), 'History was read by the worker');
  return result.labels;
}

test('anonymous History health agrees with visible Settings at the receipt limit, beyond it and after correction', async t => {
  const browser = await launchDeskBrowser();
  const boards = [], reports = [];
  t.after(() => closeBoardRun(browser, boards));
  const page = await openIsolatedPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'Europe/Vienna' });
  for (const [ms, labels] of [[5000, current], [5001, withheld], [0, current]]) {
    const { history } = scenario(NOW, { historyFrom: at(NOW, -300) });
    history.seq += boards.length + 1;
    history.generatedAt = history.receivedAt = NOW;
    history.points.at(-1).t = at(NOW, ms / 1000);
    measureHistory(history);
    const board = await startBoard({ history });
    boards.push(board);
    board.setNow(NOW);
    const response = await fetch(board.url + 'healthz');
    assert.equal(response.status, 200);
    reports.push((await response.json()).feeds.history);
    for (const view of views) assert.deepEqual(await settings(page, board.url, view), labels, `${view.width}px, +${ms} ms`);
  }
  assert.deepEqual(page.errors, []);
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET'), []);
  const fresh = { state: 'fresh', ageSeconds: 0, reason: null };
  assert.deepEqual(reports, [fresh, { state: 'broken', ageSeconds: null, reason: 'clock_ahead' }, fresh]);
});
