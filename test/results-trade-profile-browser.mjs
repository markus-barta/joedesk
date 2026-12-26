// Run separately with node --test test/results-trade-profile-browser.mjs.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { NOW, at, ingress, valid } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { startResultsTest, withTradeSummaries } from '../scripts/browser/results.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { configure, screenshot, THEMES, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const phone = { width: 360, height: 844, mobile: true }, desktop = { width: 1440, height: 900, mobile: false };
const panel = "document.querySelector('#tradeProfile')";
async function checkLayout(page, name) {
  for (const viewport of [phone, desktop]) for (const theme of THEMES) {
    await configure(page, viewport, theme);
    const tag = `${name}-${viewport.width}-${theme}`;
    const layout = await readAfterPaint(page, '', `(() => {
      const bad = [...document.querySelectorAll('#tradeProfile, #tradeProfile :is(summary, .card, p, dt, dd, small)')].filter(el => {
        const box = el.getBoundingClientRect(), style = getComputedStyle(el);
        const range = document.createRange();
        range.selectNodeContents(el);
        // The term's invisible touch target intentionally extends above and
        // below its label. Measure the rendered contents on both axes.
        return !box.height || box.left < 0 || box.right > innerWidth || el.scrollWidth > el.clientWidth ||
          style.textOverflow === 'ellipsis' || [...range.getClientRects()].some(r =>
            r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1);
      }).map(el => el.outerHTML);
      return { theme: getComputedStyle(document.documentElement).colorScheme, width: innerWidth, height: innerHeight,
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth, bad };
    })()`);
    assert.deepEqual(layout, { theme, width: viewport.width, height: viewport.height, overflow: false, bad: [] }, tag);
    if (process.env.JOED_QA_DIR) await screenshot(page, viewport, join(process.env.JOED_QA_DIR, `${tag}.png`), { selector: '#tradeProfile' });
  }
}

test('Trade profile follows the active Results view, explains gaps and fits 360 and 1440 px in both themes', async t => {
  // Chrome can leave downloads beside its profile. Limit TMPDIR to the spawn.
  const dir = scratch('joed-'), previous = process.env.TMPDIR;
  let setup;
  try {
    process.env.TMPDIR = dir;
    setup = startResultsTest(t, phone);
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
  }
  const { board, browser, page, record, click, toggle } = await setup.finally(() => t.after(() => {
    // Run after startResultsTest's teardown, preserving any still-active profile.
    if (!readdirSync(dir).some(name => name.startsWith('joed-p3-browser-'))) return discard(dir, 'Results browser temporary files');
  }));
  const copy = () => page.evaluate(`${panel}.innerText.replace(/\\s+/g, ' ')`);
  const values = () => page.evaluate(`[...${panel}.querySelectorAll('dd')].map(el => el.textContent.replace(/\\s+/g, ' ').trim())`);

  assert.equal(await page.evaluate("document.querySelector('#tradeProfile dd')"), null);
  await board.pushResults(record);
  await page.evaluate('window.__joedesk.refresh("results")');
  await waitFor(page, panel);
  await toggle('#tradeProfile');
  assert.match(await copy(), /Trade profile All desks · This week .*17 closed paper trades · small sample/);
  assert.deepEqual(await page.evaluate(`[...${panel}.querySelectorAll('dt')].map(el => el.textContent)`),
    ['Profit factor', 'Median hold', 'Largest win', 'Largest loss', 'Longest win streak', 'Longest loss streak']);
  assert.deepEqual(await values(), ['3,88×', '1 h 8 min', '+€ 4,88 UBER (Joel)', '−€ 1,04 UBER (Joe)', '5', '2']);
  await click('#tradeProfile [data-term="pf"]');
  assert.match(await page.evaluate("document.querySelector('#tip').innerText"), /All gains divided by all losses/);
  await page.s('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await waitFor(page, "!document.querySelector('#tip').classList.contains('on')");
  await checkLayout(page, 'profile');

  await click('#periodSeg [data-period="all"]');
  assert.doesNotMatch(await copy(), /small sample/);
  assert.deepEqual(await values(), ['0,97×', '1 h 29 min', '+€ 4,88 UBER (Joel)', '−€ 3,29 SOFI (J)', '5', '6']);
  await click('#periodSeg [data-period="day"]');
  await click('#deskSeg [data-desk="joe"]');
  assert.match(await copy(), /Joe · Today .*No closed trades recorded/);
  assert.deepEqual(await values(), []);
  await click('#deskSeg [data-desk="j"]');
  assert.deepEqual(await values(), ['No losses', '1 h 19 min', '+€ 1,18 INTC (J)', '—', '2', '—']);
  await toggle('#tradeProfile');
  await click('#deskSeg [data-desk="joe"]');
  await click('#periodSeg [data-period="week"]');
  assert.deepEqual(await values(), [], 'previous scope is cleared while collapsed');
  await toggle('#tradeProfile');
  assert.deepEqual(await values(), ['<0,01×', '2 h 5 min', '+€ 0,01 NIO (Joe)', '−€ 1,04 UBER (Joe)', '1', '3']);

  board.setNow(at(NOW, 75));
  await page.evaluate('window.__joedesk.refresh("state")');
  await waitFor(page, `${panel}.innerText.includes('stale')`);
  assert.deepEqual(await values(), []);
  const next = { ...ingress(valid.results), seq: record.seq + 1, generatedAt: board.clock() };
  Object.assign(next.days[0], { coverage: 'partial', partialReasons: ['history_gap'] });
  next.trades = ['123456789012345678901.25', '-123456789012345678901.25'].map((amount, i) => ({
    ...next.trades[0], id: `rt-profile-${i}`, symbol: `LONG.SYMBOL-000${i}`,
    grossEur: { amount, currency: 'EUR' }, feesEur: { amount: '0', currency: 'EUR' }, netEur: { amount, currency: 'EUR' },
  }));
  await board.pushResults(withTradeSummaries(next));
  await page.evaluate('window.__joedesk.refresh("results")');
  await waitFor(page, `${panel}.querySelector('.warn')`);
  assert.match(await copy(), /Some trades may be missing.*No closed trades recorded/);
  await click('#deskSeg [data-desk="j"]');
  assert.match(await copy(), /Only recorded trades are shown/);
  assert.deepEqual((await values()).slice(2, 4), [
    '+€ 123.456.789.012.345.678.901,25 LONG.SYMBOL-0000 (J)', '−€ 123.456.789.012.345.678.901,25 LONG.SYMBOL-0001 (J)']);
  await checkLayout(page, 'partial');
  await click('#prevPer');
  assert.doesNotMatch(await copy(), /missing/);
  await click('#nextPer');
  assert.equal(await page.evaluate("document.querySelectorAll('#tradeProfile').length"), 1);

  // The shell freezes the last good view when sign-in expires.
  const before = await copy();
  const replies = [];
  const unauthorized = m => {
    if (m.method === 'Fetch.requestPaused' && page.owns(m.sessionId)) {
      replies.push(browser.send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 401 }, m.sessionId)
        .catch(error => page.errors.push(error.message)));
    }
  };
  browser.on(unauthorized);
  await withCleanup(async () => {
    await page.setFetch([{ urlPattern: '*state.json*' }], { strict: true });
    await page.evaluate("window.__joedesk.refresh('state')");
    await waitFor(page, "!document.querySelector('#signedOutBanner').hidden");
    assert.equal(await copy(), before);
  }, async () => {
    try { await page.setFetch(null, { strict: true }); }
    finally {
      browser.off(unauthorized);
      await Promise.all(replies);
    }
  }, 'Sign-out check and request interception cleanup failed');
  assert.ok(replies.length > 0, 'the state refresh received a 401');
  assert.deepEqual(page.errors, []);
});
