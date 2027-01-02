// Standalone loopback check. Run with node --test test/results-fee-outcomes-browser.mjs.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { NOW, at, ingress, valid } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { startResultsTest, withTradeSummaries } from '../scripts/browser/results.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { configure, waitFor } from '../scripts/browser/shots.mjs';

const phone = { width: 360, height: 844, mobile: true }, desktop = { width: 1440, height: 900, mobile: false };
const panel = "document.querySelector('#tradeProfile')";
const line = "document.querySelector('#tradeProfile #feesOnWins')";
const a = '3 recorded wins before fees. After fees, 1 stayed profitable, 1 finished flat and 1 became a loss.';
const b = '1 recorded win before fees. After fees, 1 stayed profitable, 0 finished flat and 0 became losses.';
const eur = amount => ({ amount, currency: 'EUR' });
function report(seq, gross, fees) {
  const record = ingress(valid.results), base = record.trades[0];
  const trades = ['2', '0', '-1'].map((net, i) => {
    const closedAt = at(NOW, i - 60);
    return { ...base, id: `rt-fees-${i}`, desk: 'j', symbol: 'ALP', quantity: '1', closedAt, openedAt: at(closedAt, -600),
      exitPrice: { amount: String(20 + gross[i]), currency: 'USD' }, fx: { ...base.fx, rate: '1', observedAt: closedAt },
      grossEur: eur(String(gross[i])), feesEur: eur(String(fees[i])), netEur: eur(net) };
  });
  return withTradeSummaries({ ...record, seq, trades });
}

// Read the actual wrapped text in Chrome, including the last line on a phone.
function readProfile() {
  const profile = document.querySelector('#tradeProfile'), sentence = profile.querySelector('#feesOnWins');
  const text = el => el.innerText.replace(/\s+/g, ' ').trim();
  const range = document.createRange();
  range.selectNodeContents(sentence);
  const lines = [...range.getClientRects()], box = sentence.getBoundingClientRect();
  const containers = [sentence, sentence.parentElement, profile];
  const fits = containers.every(el => {
    const bounds = el.getBoundingClientRect();
    return lines.every(r => r.width && r.height && r.left >= bounds.left - 1 && r.right <= bounds.right + 1 &&
      r.top >= bounds.top - 1 && r.bottom <= bounds.bottom + 1);
  });
  const overflow = [document.documentElement, ...containers].some(el => el.scrollWidth > el.clientWidth);
  return {
    origin: performance.timeOrigin, size: [innerWidth, innerHeight], open: profile.open,
    visible: sentence.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
    lines: lines.length, overflow, fits: fits && sentence.scrollHeight <= sentence.clientHeight &&
      getComputedStyle(sentence).textOverflow !== 'ellipsis',
    split: text(sentence), rest: text(profile).replace(text(sentence), ''), fees: text(document.querySelector('#symbolFees')),
  };
}

test('Results fees on wins update in the open Trade profile at phone and desktop widths', async t => {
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
    if (!readdirSync(dir).some(name => name.startsWith('joed-p3-browser-'))) return discard(dir, 'Results browser temporary files');
  }));
  const origin = await page.evaluate('performance.timeOrigin');
  const noFigures = async () => assert.equal(await page.evaluate("document.querySelectorAll('#feesOnWins').length"), 0);
  async function push(record) {
    await board.pushResults(record);
    await page.evaluate('window.__joedesk.refresh("results")');
  }
  async function check(viewport, expected) {
    await waitFor(page, `${line}?.textContent.replace(/\\s+/g, ' ') === ${JSON.stringify(expected)}`);
    const state = await readAfterPaint(page, `${line}.scrollIntoView({ block: 'center' })`, `(${readProfile})()`);
    assert.equal(state.origin, origin, 'same document after refresh');
    assert.deepEqual(state.size, [viewport.width, viewport.height]);
    assert.equal(state.split, expected);
    assert.ok(state.open && state.visible && state.fits && !state.overflow, JSON.stringify(state));
    assert.ok(state.lines >= (viewport.mobile ? 2 : 1), 'text wraps on the phone');
    assert.match(state.rest, /3 closed paper trades · small sample/);
    assert.doesNotMatch(state.rest, /before fees/);
    assert.match(state.fees, /ALP 3 trades \+€ 5,00 −€ 4,00 \+€ 1,00/);
    return [state.rest, state.fees];
  }
  await noFigures();
  let seq = 11;
  for (const viewport of [phone, desktop]) {
    await configure(page, viewport, 'light');
    await push(report(seq++, [3, 1, 1], [1, 1, 2]));
    if (viewport === phone) {
      await waitFor(page, panel);
      await noFigures();
      await toggle('#tradeProfile');
      await toggle('#symbolFees');
    }
    const before = await check(viewport, a);
    await push(report(seq++, [6, 0, -1], [4, 0, 0]));
    assert.deepEqual(await check(viewport, b), before, 'all other profile and symbol totals stay identical');

    await click('#deskSeg [data-desk="joe"]');
    assert.match(await page.evaluate(`${panel}.innerText`), /No closed trades recorded/);
    await noFigures();
    await click('#deskSeg [data-desk="j"]');
    await check(viewport, b);
    await toggle('#tradeProfile');
    await noFigures();
    await click('#prevPer');
    await noFigures();
    await toggle('#tradeProfile');
    assert.match(await page.evaluate(`${panel}.innerText`), /No closed trades recorded/);
    await noFigures();
    await click('#nextPer');
    await check(viewport, b);
  }
  board.setNow(at(NOW, 75));
  await page.evaluate('window.__joedesk.refresh("state")');
  await waitFor(page, `${panel}.innerText.includes('stale')`);
  await noFigures();
  assert.deepEqual(page.errors, []);
});
