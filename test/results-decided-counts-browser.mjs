// Standalone synthetic loopback check. Run with node --test test/results-decided-counts-browser.mjs.
import assert from 'node:assert/strict';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { NOW, at, ingress, valid } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { startResultsTest, withTradeSummaries } from '../scripts/browser/results.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { configure, screenshotBytes, waitFor } from '../scripts/browser/shots.mjs';

const phone = { width: 360, height: 844, mobile: true }, desktop = { width: 1440, height: 900, mobile: false };
const one = '3 trades · 2 flat · won 1 of 1 (100%)', three = '3 trades · 100 % won';
const eur = amount => ({ amount: String(amount), currency: 'EUR' });
function report(seq, swapped) {
  const record = ingress(valid.results), base = record.trades[0];
  const desks = swapped ? ['joe', 'j'] : ['j', 'joe'];
  const trades = [3, 0, 0, 1, 1, 1].map((net, i) => {
    const closedAt = at(NOW, i - 60);
    return { ...base, id: `rt-decided-${i}`, desk: desks[i < 3 ? 0 : 1], symbol: 'ALP', quantity: '1',
      closedAt, openedAt: at(closedAt, -600), entryPrice: { amount: '20', currency: 'USD' },
      exitPrice: { amount: String(20 + net), currency: 'USD' }, fx: { ...base.fx, rate: '1', observedAt: closedAt },
      grossEur: eur(net), feesEur: eur(0), netEur: eur(net) };
  });
  return withTradeSummaries({ ...record, seq, trades });
}

// Measure the painted lines of each visible caption, including the nested euro amounts.
function readRows(selector) {
  const group = document.querySelector(selector), byDesk = selector === '#breakdown';
  const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const text = el => el.innerText.replace(/\s+/g, ' ').trim();
  const cells = [...group.querySelectorAll(byDesk ? '.facts, .phone-only' : 'p')].filter(visible);
  const rows = [], clipped = [];
  for (const cell of cells) {
    const previous = cell.previousElementSibling;
    const row = byDesk && (cell.closest('.brow') ?? previous);
    rows.push(row ? `${text(row.querySelector('.who'))} · ${text(cell)}` : text(cell));
    const range = document.createRange();
    range.selectNodeContents(cell);
    const lines = [...range.getClientRects()].filter(r => r.width && r.height);
    const lineHeight = parseFloat(getComputedStyle(cell).lineHeight);
    const fits = [cell, cell.parentElement, group].every(el => {
      const box = el.getBoundingClientRect();
      return el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight &&
        getComputedStyle(el).textOverflow !== 'ellipsis' && lines.every(r =>
          r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1);
    });
    const readable = lines.length && cell.clientHeight <= 2 * lineHeight + 1 && [...cell.querySelectorAll('span, strong')].every(visible) &&
      lines.every(r => r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight &&
        cell.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)));
    const overlaps = innerWidth <= 390 && previous && previous.getBoundingClientRect().bottom > cell.getBoundingClientRect().top;
    if (!fits || !readable || overlaps) clipped.push(text(cell));
  }
  return { rows, clipped, overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    size: [innerWidth, innerHeight], origin: performance.timeOrigin, open: document.querySelector('#tradeProfile').open };
}

test('Results keeps the decided counts visible in By desk and the open Trade profile across refreshes', async t => {
  // Keep Chrome's temporary downloads beside its disposable profile.
  const dir = scratch('joed-'), previous = process.env.TMPDIR;
  let setup;
  try {
    process.env.TMPDIR = dir;
    setup = startResultsTest(t, phone);
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
  }
  const { board, page, click, toggle } = await setup.finally(() => t.after(() => {
    assert.ok(!readdirSync(dir).some(name => name.startsWith('joed-p3-browser-')), 'Chrome profile removed');
    return discard(dir, 'Results browser temporary files', { strict: true });
  }));
  const origin = await page.evaluate('performance.timeOrigin');
  assert.equal(await page.evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone'), 'America/New_York');
  async function checkRows(view, selector, rows) {
    const state = await readAfterPaint(page, `document.querySelector('${selector}').scrollIntoView({ block: 'center', behavior: 'instant' })`,
      `(${readRows})('${selector}')`);
    assert.deepEqual(state, { rows, clipped: [], overflow: false, size: [view.width, view.height], origin, open: true }, selector);
  }
  async function checkHeadline(desk, outcomes, wins) {
    assert.deepEqual(await page.evaluate(`[
      document.querySelector('#deskSeg [aria-pressed="true"]').dataset.desk,
      document.querySelector('#periodSeg [aria-pressed="true"]').dataset.period,
      ...[...document.querySelectorAll('#headlineTiles [data-tile="trades"] .tmean, #headlineTiles [data-tile="won"] .tmean')]
        .map(el => el.innerText.replace(/\\s+/g, ' ').trim())
    ]`), [desk, 'week', outcomes, wins + ' · small sample']);
  }
  // The open profile above the card changes height with the report. Measure
  // from the card so we catch any movement caused by the desk facts alone.
  const layout = () => page.evaluate(`(() => {
    const top = document.querySelector('#breakdown').getBoundingClientRect().top;
    return [...document.querySelectorAll('#breakdown .brow, #breakdown .track, #calTitle, #cal')].map(el => {
      const box = el.getBoundingClientRect();
      return [box.top - top, box.left, box.width, box.height];
    });
  })()`);
  let seq = 11;
  for (const view of [phone, { ...phone, width: 320 }, { ...phone, width: 390 }, desktop]) {
    await configure(page, view, 'light');
    let baseline;
    for (const swapped of [false, true]) {
      assert.equal((await board.pushResults(report(seq++, swapped))).status, 200);
      await page.evaluate('window.__joedesk.refresh("results")');
      if (view === phone && !swapped) {
        await waitFor(page, "document.querySelector('#tradeProfile')");
        await toggle('#tradeProfile');
      }
      const [j, joe] = swapped ? [three, one] : [one, three];
      const facts = [`J · ${j} · fees € 0,00`, `Joe · ${joe} · fees € 0,00`, ...(view.mobile ? [] : ['Joel · No trades']),
        'All desks · 6 trades · 2 flat · won 4 of 4 (100%) · fees € 0,00'];
      const profile = [`J · ${j} · +€ 3,00 net`, `Joe · ${joe} · +€ 3,00 net`];
      await checkHeadline('all', '4 won · 0 lost · 2 flat', '4 of 4');
      await checkRows(view, '#breakdown', facts);
      if (!swapped) baseline = await layout();
      else assert.deepEqual(await layout(), baseline, 'swapping the desks keeps the rows and calendar in place');
      if (process.env.JOED_QA_DIR) {
        const shot = await page.s('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(process.env.JOED_QA_DIR, `decided-${view.width}-${swapped ? 'B' : 'A'}.png`), screenshotBytes(shot.data));
      }
      await checkRows(view, '#deskBreakdown', profile);

      await click('#deskSeg [data-desk="j"]');
      await checkHeadline('j', swapped ? '3 won · 0 lost' : '1 won · 0 lost · 2 flat', swapped ? '3 of 3' : '1 of 1');
      assert.equal(await page.evaluate("document.querySelector('#deskBreakdown')"), null);
      await checkRows(view, '#breakdown', facts);
      await click('#deskSeg [data-desk="all"]');
      await checkHeadline('all', '4 won · 0 lost · 2 flat', '4 of 4');
      await checkRows(view, '#deskBreakdown', profile);
      await checkRows(view, '#breakdown', facts);

      await click('#prevPer');
      assert.match(await page.evaluate("document.querySelector('#tradeProfile').innerText"), /No closed trades recorded/);
      assert.equal(await page.evaluate("document.querySelectorAll('#deskBreakdown, #breakdown .phone-only').length"), 0);
      assert.deepEqual(await page.evaluate("[...document.querySelectorAll('#breakdown .facts')].map(el => el.textContent)"), Array(4).fill('No trades'));
      assert.deepEqual(await layout(), baseline, 'empty desks keep the rows and calendar in place');
      await click('#nextPer');
      await checkRows(view, '#deskBreakdown', profile);
      await checkRows(view, '#breakdown', facts);
      assert.deepEqual(await layout(), baseline, 'restoring trades keeps the rows and calendar in place');
    }
  }
  assert.deepEqual(page.errors, []);
});
