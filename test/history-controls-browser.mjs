import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ACTOR, NOW, accountScenario, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { shifted } from '../scripts/browser/gate.mjs';
import { historyControlChecks } from '../scripts/browser/history-controls.mjs';
import { VIEWPORTS, configure, functionalWaits, load, settle, waitFor } from '../scripts/browser/shots.mjs';

test('JOED-145 1440 light: state polls during chart keyboard checks preserve the inspected window', async t => {
  const { snapshot, history } = scenario(NOW);
  const board = await startBoard({ history, accountHistory: accountScenario(NOW) });
  t.after(() => board.close());
  board.setNow(NOW);
  await board.push(snapshot);
  board.setNow(at(NOW, 9));
  const browser = await launch();
  t.after(() => browser.close());
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await page.s('Page.addScriptToEvaluateOnNewDocument', {
    source: readFileSync(new URL('../scripts/browser/audit.js', import.meta.url), 'utf8'),
  });
  const viewport = VIEWPORTS.find(v => v.width === 1440), theme = 'light';
  await configure(page, viewport, theme);
  await load(page, board.url, 'history');
  await waitFor(page, 'document.querySelector("#histChart > svg")');
  await page.s('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.evaluate("document.querySelector('#howCounted summary').click()");
  await settle(page);

  // Exercise a History redraw and the 15 s state poll, deliberately between
  // the chart's key handler and the original post-settle assertion.
  const send = page.s, polls = [], failures = [];
  t.mock.method(page, 's', async (method, params) => {
    const result = await send(method, params);
    if (method === 'Input.dispatchKeyEvent' && params.type === 'keyUp' &&
        ['ArrowLeft', 'ArrowRight'].includes(params.key) && await page.evaluate('document.activeElement.id === "histChart"')) {
      await settle(page);
      await page.evaluate(params.key === 'ArrowLeft' ? "window.__joedesk.refresh('history')" : "window.__joedesk.refresh('state')");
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
