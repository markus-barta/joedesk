// Loopback Chrome, run separately with node --test.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateContract } from '../contracts/index.mjs';
import { ACTOR, NOW, at, measureHistory, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { openIsolatedPage } from '../scripts/browser/settings-checks.mjs';
import { configure, go, load, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

async function readSettings(page, view) {
  const result = await readAfterPaint(page,
    "document.getElementById('historyCoverage').scrollIntoView({ block: 'center', behavior: 'instant' })", `(() => {
    const coverage = document.getElementById('historyCoverage');
    const row = [...document.querySelectorAll('#freshnessRows dt')].find(dt => dt.innerText === 'History').nextElementSibling;
    const visible = node => {
      const box = node.getBoundingClientRect();
      return node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && box.height > 0 &&
        box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth && node.scrollWidth <= node.clientWidth;
    };
    return {
      viewport: [innerWidth, innerHeight], worker: window.__joedesk.worker(),
      fits: document.documentElement.scrollWidth <= innerWidth && visible(coverage) && visible(row),
      labels: [coverage, row].map(node => node.innerText.replace(/\\s+/g, ' ').trim()),
    };
  })()`);
  assert.deepEqual(result.viewport, [view.width, view.height]);
  assert.ok(result.worker && result.fits, JSON.stringify(result));
  return result.labels;
}

async function checkCurve(page) {
  await go(page, 'history');
  await waitFor(page, 'document.querySelector("#histChart > svg")');
  const curve = await readAfterPaint(page,
    "document.getElementById('histStatus').scrollIntoView({ block: 'center', behavior: 'instant' })", `(() => {
    const retry = document.getElementById('histRetry');
    return {
      state: document.querySelector('#histStatus .hist-state')?.dataset.state,
      message: document.querySelector('#histStatus .st')?.innerText,
      retry: retry?.checkVisibility() && retry.innerText,
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  })()`);
  assert.deepEqual(curve, {
    state: 'broken', message: 'History refresh failed: last update had a clock ahead. Nothing to show yet.',
    retry: 'Retry', overflow: false,
  });
}

test('Settings withholds History beyond the receipt tolerance and recovers on Curve retry', async t => {
  const browser = await launchDeskBrowser();
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -300) });
  board = await startBoard();
  board.setNow(NOW);
  const { body } = await board.push(snapshot);
  assert.ok(!body.historyReason);
  const page = await openIsolatedPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });

  // Advance the sequence for each correction, keeping the receipt fixed.
  history.generatedAt = history.receivedAt = NOW;
  function serve(offset) {
    history.seq++;
    history.points.at(-1).t = at(NOW, offset);
    measureHistory(history);
    assert.equal(validateContract('history', history).ok, true);
  }
  const url = board.url + 'history.json', replies = [];
  const respond = ({ method, params, sessionId }) => {
    if (method !== 'Fetch.requestPaused' || !page.owns(sessionId)) return;
    replies.push(browser.send('Fetch.fulfillRequest', {
      requestId: params.requestId, responseCode: 200, body: Buffer.from(JSON.stringify(history)).toString('base64'),
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'X-Joe-Server-Now', value: NOW }],
    }, sessionId).catch(error => page.errors.push(error.message)));
  };
  const labels = {};
  browser.on(respond);
  await withCleanup(async () => {
    await page.setFetch([{ urlPattern: url }], { strict: true });
    for (const view of [{ width: 360, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }]) {
      await configure(page, view, 'light');
      serve(0);
      await withFixtureClock(page, () => load(page, board.url, 'settings', { direct: true }));
      const readings = [await readSettings(page, view)];
      for (const offset of [5, 5.001, 86400]) {
        serve(offset);
        await page.evaluate("window.__joedesk.refresh('history')");
        readings.push(await readSettings(page, view));
      }
      await checkCurve(page);
      serve(0);
      await page.evaluate("document.getElementById('histRetry').click()");
      await waitFor(page, "!document.getElementById('histStatus').innerText.trim()");
      await go(page, 'settings');
      readings.push(await readSettings(page, view));
      labels[view.width] = readings;
    }
  }, async () => {
    try { await page.setFetch(null, { strict: true }); }
    finally { browser.off(respond); await Promise.all(replies); }
  }, 'History clock check and request interception cleanup failed');
  assert.deepEqual(page.errors, []);
  assert.equal(page.routing.errors, 0);
  const reads = page.requests.filter(r => r.url === url);
  assert.ok(reads.length >= 10 && reads.every(r => r.worker));
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET'), []);
  const good = ['History · 1 day · no gaps 14 Oct 2026', 'Fresh 0 s ago'];
  const bad = ['History Dates unavailable', 'Unsure — last update had a clock ahead'];
  const expected = [good, good, bad, bad, good];
  assert.deepEqual(labels, { 360: expected, 1440: expected });
});
