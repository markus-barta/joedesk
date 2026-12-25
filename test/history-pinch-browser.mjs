// Repeat the real P3 controls with JOED_PINCH_RUNS=30 node --test test/history-pinch-browser.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ACTOR, NOW, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { shifted } from '../scripts/browser/gate.mjs';
import { historyControlChecks } from '../scripts/browser/history-controls.mjs';
import { VIEWPORTS, configure, functionalWaits, load, settle, waitFor } from '../scripts/browser/shots.mjs';

test('JOED-145 390 light: both pinch contacts start on a stationary chart and lift beyond its edges', async t => {
  const runs = Number(process.env.JOED_PINCH_RUNS ?? 1);
  assert.ok(Number.isSafeInteger(runs) && runs > 0);
  // Match the desktop controls fixture, including its outage and full week.
  const { snapshot, history } = scenario(NOW, { stepMinutes: 15 });
  const board = await startBoard({ history });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  await board.push(snapshot);
  board.setNow(at(NOW, 9));
  browser = await launch({ commandTimeout: 30000 });
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await page.s('Page.addScriptToEvaluateOnNewDocument', {
    source: readFileSync(new URL('../scripts/browser/audit.js', import.meta.url), 'utf8'),
  });
  const viewport = VIEWPORTS.find(v => v.width === 390), theme = 'light';
  assert.equal(viewport.mobile, true);
  const send = page.s;
  t.mock.method(page, 's', async (method, params) => {
    if (method === 'Input.synthesizePinchGesture') await page.evaluate('window.pinchStart = contacts.length');
    return send(method, params);
  });
  const rects = selectors => page.evaluate(`__audit.rects(${JSON.stringify(selectors)})`);
  const moves = (a, b) => shifted(a, b, ['top', 'left', 'height']);
  for (let run = 1; run <= runs; run++) {
    await configure(page, viewport, theme);
    await load(page, board.url, 'history', { direct: true });
    await waitFor(page, 'document.querySelector("#histChart > svg")');
    await page.evaluate(`document.querySelector('#howCounted summary').click();
      window.contacts = [];
      for (const type of ['pointerdown', 'pointerup']) document.addEventListener(type, e => {
        if (e.pointerType === 'touch') contacts.push({ type, id: e.pointerId, x: e.clientX, y: e.clientY, scrollY,
          width: innerWidth, height: innerHeight,
          chart: document.getElementById('histChart').contains(e.target) });
      }, true)`);
    const pinches = [];
    const check = (ac, name, ok, detail) => {
      assert.ok(ok, `run ${run} ${ac} ${name}: ${JSON.stringify(detail)}`);
      if (name.endsWith('a pinch zooms the chart in')) pinches.push(detail);
    };
    await historyControlChecks({ page, viewport, theme, check, settle, configure, rects, moves });
    assert.equal(pinches.length, 1);
    const [{ s, t: zoom }] = pinches;
    assert.equal(zoom.scrollY, s.scrollY);
    const { contacts, pinchStart } = await page.evaluate('({ contacts, pinchStart })');
    // Capture the pair at the actual gesture boundary. Later swipes may
    // reuse a pointer id, so only consider releases before the next press.
    assert.ok(contacts.slice(0, pinchStart).filter(e => e.type === 'pointerdown').length >= 2);
    const down = contacts.slice(pinchStart, pinchStart + 2);
    assert.equal(down.length, 2);
    assert.ok(down.every(e => e.type === 'pointerdown'));
    assert.notEqual(down[0].id, down[1].id);
    const up = contacts.slice(pinchStart + 2, pinchStart + 4);
    assert.equal(up.length, 2);
    assert.ok(up.every(e => e.type === 'pointerup'));
    assert.deepEqual(new Set(up.map(e => e.id)), new Set(down.map(e => e.id)));
    assert.ok([...down, ...up].every(e => e.chart && e.scrollY === s.scrollY &&
      e.width === viewport.width && e.height === viewport.height &&
      e.x >= 0 && e.x < viewport.width && e.y >= 0 && e.y < viewport.height), JSON.stringify(contacts));
    assert.ok(up.some(e => e.y < s.chart.top) && up.some(e => e.y > s.chart.top + s.chart.height));
    assert.deepEqual(page.errors, []);
    t.diagnostic(`run ${run} passed`);
  }
});
