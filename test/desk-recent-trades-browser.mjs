// Run separately with Chrome, like the P3 session checks. Only loopback fixtures.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { join } from 'node:path';
import { ACTOR, NOW, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { designResults } from '../scripts/browser/results.mjs';
import { configure, functionalWaits, load, screenshotBytes, settle, waitFor } from '../scripts/browser/shots.mjs';

test('recent paper trades fit a phone and desktop, refresh in place and open the correct Results day', async t => {
  const browser = await launchDeskBrowser();
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  const { snapshot, history } = scenario();
  // Use the week for the trade generator. The snapshot seeds the live board.
  board = await startBoard();
  board.setNow(NOW);
  await board.push(snapshot);
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  functionalWaits(page);
  if (process.env.JOED_QA_DIR) mkdirSync(process.env.JOED_QA_DIR, { recursive: true });
  const phone = { width: 360, height: 844, mobile: true };
  await configure(page, phone, 'light');
  await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));
  await page.evaluate(`document.querySelector('[data-desk-disclosure="joe"]').click()`);
  const root = '#detail-joe .recent-trades';
  await waitFor(page, `document.querySelector('${root}').innerText.includes('unavailable')`);
  assert.equal(await page.evaluate(`document.querySelectorAll('${root} a').length`), 0);

  const record = designResults(NOW, { history });
  delete record.receivedAt;
  const expected = record.trades.filter(t => t.desk === 'joe').map(t => t.closedAt).sort().reverse().slice(0, 3);
  await board.pushResults(record);
  await page.evaluate('window.__joedesk.refresh("results")');
  await waitFor(page, `document.querySelectorAll('${root} a').length === 3`);
  for (const [view, theme] of [[phone, 'light'], [{ width: 1440, height: 900, mobile: false }, 'dark']]) {
    await configure(page, view, theme);
    const { rows, viewport, fits } = await readAfterPaint(page, '', `({
      viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
      fits: document.documentElement.scrollWidth <= innerWidth,
      rows: [...document.querySelectorAll('${root} a')].map(a => ({
        height: a.getBoundingClientRect().height,
        fits: [a, ...a.children].every(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight),
        net: a.querySelector('.num').innerText, iso: a.querySelector('time').dateTime
      }))
    })`);
    assert.deepEqual(viewport, [view.width, view.height, theme]);
    assert.equal(rows.length, 3);
    assert.ok(rows.every(r => r.height >= 44 && r.fits), JSON.stringify(rows));
    assert.deepEqual(rows.map(r => r.iso), rows.map(r => r.iso).sort().reverse());
    assert.deepEqual(rows.map(r => r.iso), expected);
    assert.match(rows[1].net, /−€/);
    assert.ok(fits);
    if (process.env.JOED_QA_DIR) {
      await settle(page, `document.querySelector('#desk-joe').scrollIntoView({ block: 'center', behavior: 'instant' })`);
      const { data } = await page.s('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
      writeFileSync(join(process.env.JOED_QA_DIR, `recent-${view.width}.png`), screenshotBytes(data));
    }
  }

  await configure(page, phone, 'light');
  await settle(page);
  const focused = await page.evaluate(`(() => {
    const link = document.querySelectorAll('${root} a')[1];
    link.focus();
    return link.id;
  })()`);
  assert.ok(focused, 'the selected close has a stable focus target');
  board.setNow(at(NOW, 75));
  await page.evaluate('window.__joedesk.refresh("state")');
  await waitFor(page, `document.querySelector('${root} .trade-note')?.innerText.includes('updates are late')`);
  assert.equal(await page.evaluate('document.activeElement.id'), focused);
  await page.evaluate('document.activeElement.click()');
  await waitFor(page, `document.body.dataset.screen === 'results' && document.querySelector('#cal [data-day="2026-10-13"][aria-pressed="true"]')`);
  assert.equal(await page.evaluate(`document.querySelector('#deskSeg [aria-pressed="true"]').dataset.desk`), 'joe');
  assert.equal(await page.evaluate(`document.querySelector('#periodSeg [aria-pressed="true"]').dataset.period`), 'day');
  assert.deepEqual(page.errors, []);
});
