import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { configure, functionalWaits, load, waitFor } from '../scripts/browser/shots.mjs';

const zone = 'America/New_York';
const views = [{ width: 360, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }];
const warning = 'History refresh failed: last update had a clock behind. Showing the last good history from an unknown time.';

test('Curve keeps the last good line undated while the History worker reads behind its receipt', async t => {
  const { snapshot, history } = scenario(NOW);
  const board = await startBoard({ history });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  await board.push(snapshot);
  browser = await launchDeskBrowser();
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: zone });
  functionalWaits(page);

  const observed = [];
  for (const viewport of views) {
    const { width, height } = viewport;
    await configure(page, viewport, 'light');
    board.setNow(at(NOW, 45));
    try {
      await withFixtureClock(page, () => load(page, board.url, 'results?view=curve&range=fit&desk=j&mode=money', { direct: true }));
      await waitFor(page, 'document.querySelector("#histChart > svg")');
      const inspect = async () => {
        const { status, ...view } = await readAfterPaint(page, '', `(() => {
          const svg = document.querySelector('#histChart > svg'), line = svg.querySelector('path[stroke="var(--desk-j)"]');
          const box = document.getElementById('histStatus'), text = box.querySelector('.st'), retry = box.querySelector('#histRetry');
          return { width: innerWidth, height: innerHeight, theme: getComputedStyle(document.documentElement).colorScheme,
            zone: Intl.DateTimeFormat().resolvedOptions().timeZone, worker: window.__joedesk.worker(),
            measure: svg.dataset.measure, drawn: line?.checkVisibility() && line.getTotalLength() > 0,
            status: [box.querySelector('.hist-state')?.dataset.state ?? 'fresh', text?.checkVisibility() ? text.innerText : '',
              retry && [retry.innerText, retry.checkVisibility()]] };
        })()`);
        assert.deepEqual(view, { width, height, theme: 'light', zone, worker: true, measure: 'money', drawn: true });
        return status;
      };
      const readings = [await inspect()];
      for (const now of [at(NOW, -80), at(NOW, -0.001), at(NOW, -0.001), NOW]) {
        const start = page.requests.length;
        board.setNow(now);
        await page.evaluate("window.__joedesk.refresh('history')");
        readings.push(await inspect());
        assert.ok(page.requests.slice(start).some(r => r.worker && r.url === board.url + 'history.json'));
      }
      observed.push({ width, readings });
    } finally {
      board.setNow(NOW);
      assert.equal(await page.evaluate('delete performance.now && performance.now === Performance.prototype.now'), true);
    }
  }
  assert.deepEqual(page.errors, []);
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET'), []);
  const clean = ['fresh', '', null], behind = ['broken', warning, ['Retry', true]];
  assert.deepEqual(observed, views.map(({ width }) => ({ width, readings: [clean, behind, behind, behind, clean] })));
});
