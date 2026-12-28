import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONTRACTS, validateContract } from '../contracts/index.mjs';
import { ACTOR, NOW, at, measureHistory, scenario } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { press, startHistoryRun } from '../scripts/browser/history-controls.mjs';
import { openIsolatedPage } from '../scripts/browser/settings-checks.mjs';
import { configure, load, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

test('Results Curve on a phone keeps the last good keyboard reading through a failed History refresh without a worker', async t => {
  const points = [[-52, '5000'], [-12, '4980'], [0, '4981.2']].map(([minutes, amount]) => ({
    t: at(NOW, minutes * 60), desks: { j: { money: { equity: { amount, currency: 'EUR' } } } }, totals: {},
  }));
  const history = { schema: CONTRACTS.contracts.history, seq: 3, generatedAt: NOW, receivedAt: NOW,
    compactedThrough: points[1].t, points };
  measureHistory(history);
  assert.equal(validateContract('history', history).ok, true);
  const sidecar = { schema: 'joedesk.history-continuity.v1', historySeq: 3, intervals: [[points[0].t, points[1].t]] };
  const { board, browser } = await startHistoryRun(t, {});
  await board.push(scenario(NOW, { historyFrom: at(NOW, -30), outage: [] }).snapshot);
  const page = await openIsolatedPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  await configure(page, { width: 360, height: 844, mobile: true }, 'light');
  await page.s('Page.addScriptToEvaluateOnNewDocument', { source: 'window.Worker = undefined' });

  let response = { failed: false, proof: true };
  const replies = [];
  const respond = ({ method, params, sessionId }) => {
    if (method !== 'Fetch.requestPaused' || !page.owns(sessionId)) return;
    const main = params.request.url === board.url + 'history.json';
    const body = main ? history : response.proof ? sidecar : null;
    const headers = [{ name: 'Content-Type', value: 'application/json' }, { name: 'X-Joe-Server-Now', value: NOW }];
    if (main && response.failed) headers.push({ name: 'X-Joe-Feed-Reason', value: 'refresh_failed' });
    replies.push(browser.send('Fetch.fulfillRequest', { requestId: params.requestId, responseHeaders: headers,
      responseCode: body ? 200 : 404, body: Buffer.from(JSON.stringify(body)).toString('base64'),
    }, sessionId).catch(error => page.errors.push(error.message)));
  };
  browser.on(respond);
  await withCleanup(async () => {
    await page.setFetch(['history.json', 'history-continuity.json'].map(path => ({ urlPattern: board.url + path })), { strict: true });
    await load(page, board.url, 'results?view=curve&range=fit&desk=j&mode=money', { direct: true });
    await waitFor(page, 'document.querySelector("#histChart > svg")');

    async function inspect(next) {
      if (next) {
        response = next;
        await page.evaluate("window.__joedesk.refresh('history')");
        await waitFor(page, `Boolean(document.getElementById('histRetry')) === ${response.failed}`);
      }
      await page.evaluate("document.getElementById('histChart').focus()");
      await press(page, 'Home');
      await waitFor(page, "document.getElementById('histLive').textContent.includes('18:50')");
      await press(page, 'ArrowRight');
      const { tip, live, status, state, retry, ...view } = await readAfterPaint(page, '', `(() => {
        const tip = document.getElementById('histTip'), live = document.getElementById('histLive');
        const retry = document.getElementById('histRetry');
        return { width: innerWidth, height: innerHeight, overflow: document.documentElement.scrollWidth > innerWidth,
          worker: window.__joedesk.worker(), measure: document.querySelector('#histChart > svg').dataset.measure,
          focus: document.activeElement.id, visible: tip.classList.contains('on') && tip.checkVisibility(), ariaLive: live.getAttribute('aria-live'),
          tip: tip.innerText, live: live.textContent, status: document.querySelector('#histStatus .st')?.innerText ?? '',
          state: document.querySelector('#histStatus .hist-state')?.dataset.state ?? 'fresh', retry: retry?.checkVisibility() ? retry.innerText : '' };
      })()`);
      assert.deepEqual(view, { width: 360, height: 844, overflow: false, worker: false, measure: 'money',
        focus: 'histChart', visible: true, ariaLive: 'polite' });
      if (response.failed) {
        assert.deepEqual([state, retry], ['broken', 'Retry']);
        assert.match(status, /^History refresh failed: update failed\. Showing the last good history from \d+\ss ago\.$/);
      } else assert.deepEqual([state, status, retry], ['fresh', '', '']);
      return { tip, live };
    }
    const observed = 'Wed 14\u00a0Oct, 19:30 Vienna time\nJ €\u00a04.980,00 observed';
    const estimated = 'Wed 14\u00a0Oct, 19:10 Vienna time\nJ €\u00a04.990,00 estimated between readings\nThinned or not reported: coverage unknown';
    assert.deepEqual([
      await inspect(),
      await inspect({ failed: true, proof: false }),
      await inspect({ failed: false, proof: false }),
      await inspect({ failed: true, proof: true }),
      await inspect({ failed: false, proof: true }),
    ], [observed, observed, estimated, estimated, observed].map(text => ({ tip: text, live: text })));
  }, async () => {
    try { await page.setFetch(null, { strict: true }); }
    finally { browser.off(respond); await Promise.all(replies); }
  }, 'History check and request interception cleanup failed');
  assert.deepEqual(page.errors, []);
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET'), []);
});
