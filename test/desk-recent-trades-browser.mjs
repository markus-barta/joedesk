// Run separately with Chrome, like the P3 session checks. Only loopback fixtures.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { join } from 'node:path';
import { ACTOR, NOW, at, ingress, scenario, startBoard } from '../scripts/browser/board.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { designResults } from '../scripts/browser/results.mjs';
import { configure, load, settle, waitFor } from '../scripts/browser/shots.mjs';

test('recent paper trades fit a phone and desktop, refresh in place and open the correct Results day', async t => {
  const { snapshot, history } = scenario();
  const board = await startBoard({ history });
  t.after(() => board.close());
  board.setNow(NOW);
  await board.push(snapshot);
  const browser = await launch();
  t.after(() => browser.close());
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  const phone = { width: 360, height: 844, mobile: true };
  await configure(page, phone, 'light');
  await load(page, board.url);
  await page.evaluate(`document.querySelector('[data-desk-disclosure="joe"]').click()`);
  const root = '#detail-joe .recent-trades';
  await waitFor(page, `document.querySelector('${root}').innerText.includes('unavailable')`);

  await board.pushResults(ingress(designResults()));
  await page.evaluate('window.__joedesk.refresh()');
  await waitFor(page, `document.querySelectorAll('${root} a').length === 3`);
  for (const [view, theme] of [[phone, 'light'], [{ width: 1440, height: 900, mobile: false }, 'dark']]) {
    await configure(page, view, theme);
    await settle(page);
    const rows = await page.evaluate(`[...document.querySelectorAll('${root} a')].map(a => ({
      height: a.getBoundingClientRect().height,
      fits: [a, ...a.children].every(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight),
      net: a.querySelector('.num').innerText, iso: a.querySelector('time').dateTime
    }))`);
    assert.equal(rows.length, 3);
    assert.ok(rows.every(r => r.height >= 44 && r.fits), JSON.stringify(rows));
    assert.deepEqual(rows.map(r => r.iso), rows.map(r => r.iso).sort().reverse());
    assert.match(rows[1].net, /−€/);
    assert.ok(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'));
    if (process.env.JOED_QA_DIR) {
      await page.evaluate(`document.querySelector('#desk-joe').scrollIntoView({ block: 'center', behavior: 'instant' })`);
      await settle(page);
      mkdirSync(process.env.JOED_QA_DIR, { recursive: true });
      const { data } = await page.s('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(process.env.JOED_QA_DIR, `recent-${view.width}.png`), Buffer.from(data, 'base64'));
    }
  }

  await configure(page, phone, 'light');
  const focused = await page.evaluate(`(() => {
    const link = document.querySelectorAll('${root} a')[1];
    link.focus();
    return link.id;
  })()`);
  board.setNow(at(NOW, 75));
  await page.evaluate('window.__joedesk.refresh()');
  await waitFor(page, `document.querySelector('${root} .trade-note')?.innerText.includes('updates are late')`);
  assert.equal(await page.evaluate('document.activeElement.id'), focused);
  await page.evaluate('document.activeElement.click()');
  await waitFor(page, `document.body.dataset.screen === 'results' && document.querySelector('#cal [data-day="2026-10-13"][aria-pressed="true"]')`);
  assert.equal(await page.evaluate(`document.querySelector('#deskSeg [aria-pressed="true"]').dataset.desk`), 'joe');
  assert.equal(await page.evaluate(`document.querySelector('#periodSeg [aria-pressed="true"]').dataset.period`), 'day');
  assert.deepEqual(page.errors, []);
});
