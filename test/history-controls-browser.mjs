import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ACTOR, NOW, accountScenario, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { readAfterPaint, shifted } from '../scripts/browser/gate.mjs';
import { historyControlChecks } from '../scripts/browser/history-controls.mjs';
import { THEMES, VIEWPORTS, configure, functionalWaits, load, settle, waitFor } from '../scripts/browser/shots.mjs';

for (const theme of THEMES) test(`JOED-145 1440 ${theme}: redraws preserve the window announcement and point inspection`, async t => {
  const { snapshot, history } = scenario(NOW);
  const board = await startBoard({ history, accountHistory: accountScenario(NOW) });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  await board.push(snapshot);
  board.setNow(at(NOW, 9));
  browser = await launch();
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await page.s('Page.addScriptToEvaluateOnNewDocument', {
    source: readFileSync(new URL('../scripts/browser/audit.js', import.meta.url), 'utf8'),
  });
  const viewport = VIEWPORTS.find(v => v.width === 1440);
  await configure(page, viewport, theme);
  await load(page, board.url, 'history', { direct: true });
  await waitFor(page, 'document.querySelector("#histChart > svg")');
  await page.s('Emulation.setFocusEmulationEnabled', { enabled: true });
  await settle(page, "document.querySelector('#howCounted summary').click()");

  // Force a redraw after the pan has painted, before the controls read it.
  // A transient window announcement would pass an observer on the first draw.
  const send = page.s, polls = [], failures = [];
  t.mock.method(page, 's', async (method, params) => {
    const result = await send(method, params);
    if (method === 'Input.dispatchKeyEvent' && params.type === 'keyUp' &&
        ['ArrowLeft', 'ArrowRight'].includes(params.key) && await page.evaluate('document.activeElement.id === "histChart"')) {
      if (params.key === 'ArrowLeft') {
        const live = "document.getElementById('histLive').textContent";
        const announcement = await readAfterPaint(page, '', live);
        assert.match(announcement, /^Showing .* Vienna time/);
        await page.evaluate("window.__joedesk.refresh('history')");
        assert.equal(await page.evaluate(live), announcement);
      } else {
        await settle(page);
        await page.evaluate("window.__joedesk.refresh('state')");
      }
      polls.push(params.key);
    }
    return result;
  });
  const rects = selectors => page.evaluate(`__audit.rects(${JSON.stringify(selectors)})`);
  const moves = (a, b) => shifted(a, b, ['top', 'left', 'height']);
  const check = (ac, name, ok, detail) => { if (!ok) failures.push({ ac, name, detail }); };
  await historyControlChecks({ page, viewport, theme, check, settle, configure, rects, moves });
  assert.deepEqual(polls, ['ArrowLeft', 'ArrowRight']);
  assert.deepEqual(failures, []);
  assert.deepEqual(page.errors, []);
  assert.equal(await page.evaluate('performance.now === Performance.prototype.now'), true);
});
