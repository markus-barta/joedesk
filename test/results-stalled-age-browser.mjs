// One loopback Chrome session, run separately with node --test.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, at, ingress, NOW, scenario, startBoard, valid } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { configure, functionalWaits, go, load, waitFor } from '../scripts/browser/shots.mjs';

const status = "document.querySelector('#resStatus')";
const row = "[...document.querySelectorAll('#freshnessRows dt')].find(dt => dt.innerText === 'Results')?.nextElementSibling";

async function read(page, view, target, ready) {
  await waitFor(page, `(${target})?.innerText.includes(${JSON.stringify(ready)})`);
  const result = await readAfterPaint(page, `(${target}).scrollIntoView({ block: 'center', behavior: 'instant' })`, `(() => {
    const node = ${target}, box = node.getBoundingClientRect();
    return {
      text: node.innerText.replace(/\\s+/g, ' ').trim(),
      visible: node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        box.width > 0 && box.height > 0 && box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth,
      viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
      worker: window.__joedesk.timings.some(t => t.reason === 'results-worker'),
    };
  })()`);
  assert.deepEqual(result.viewport, [view.width, view.height, 'light']);
  assert.ok(result.visible && result.worker, JSON.stringify(result));
  return result.text;
}

test('A rejected Results refresh keeps the stalled age on Results and Settings until generation advances', async t => {
  const browser = await launchDeskBrowser();
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  board = await startBoard();
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  functionalWaits(page);
  const open = screen => withFixtureClock(page, () => load(page, board.url, screen, { direct: true }));
  const refresh = () => page.evaluate("window.__joedesk.refresh('results')");
  const record = ingress(valid.results);
  let seq = record.seq;
  const push = (generatedAt, expected) => board.pushResults({ ...record, seq: seq++, generatedAt }, expected);
  const views = [{ width: 360, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }];
  const readings = {};
  for (const [i, view] of views.entries()) {
    // Start the next window beyond even the rejected future timestamp.
    const now = at(NOW, (i + 1) * 900), original = at(now, -180);
    const reject = () => push(at(now, 600), { status: 422, reason: 'clock_ahead' });
    await configure(page, view, 'light');
    board.setNow(original);
    await push(original);
    board.setNow(at(now, -5));
    await push(original);
    board.setNow(now);
    const { snapshot } = scenario(now);
    await board.push({ ...snapshot, seq: snapshot.seq + i });

    await open('results');
    const results = await read(page, view, status, 'updates are stuck');
    await reject();
    await refresh();
    const failed = await read(page, view, status, 'clock ahead');
    await push(original);
    await refresh();
    const resent = await read(page, view, status, 'updates are stuck');

    await open('settings');
    const settings = await read(page, view, row, 'updates are stuck');
    await reject();
    await refresh();
    const rejected = await read(page, view, row, 'clock ahead');
    await push(now);
    await refresh();
    const fresh = await read(page, view, row, 'Fresh');
    await go(page, 'results');
    await waitFor(page, `document.body.dataset.screen === 'results' && !document.querySelector('#resultsSummary').hidden &&
      document.querySelector('#rheroL').innerText.trim().length > 0`);
    const recovered = await page.evaluate(`${status}.innerText`);
    readings[view.width] = { results, failed, resent, settings, rejected, fresh, recovered };
  }
  assert.deepEqual(page.errors, []);
  assert.ok(page.requests.some(r => r.worker && r.url === board.url + 'results.json'));
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET'), []);
  const results = 'Stale · Results as of 3 min ago · updates are stuck.';
  const expected = {
    results, failed: 'Stale · Results refresh failed: last update had a clock ahead. Showing the last good results from 3 min ago.',
    resent: results, settings: 'Stopped 3 min ago updates are stuck',
    rejected: 'Stopped 3 min ago last update had a clock ahead', fresh: 'Fresh 0 s ago', recovered: '',
  };
  assert.deepEqual(readings, { 360: expected, 1440: expected });
});
