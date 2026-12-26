// Run separately with node --test test/results-daily-cadence-browser.mjs.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { NOW, at, ingress, valid } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { startResultsTest, withTradeSummaries } from '../scripts/browser/results.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { configure, screenshot, THEMES, waitFor } from '../scripts/browser/shots.mjs';

const phone = { width: 390, height: 844, mobile: true }, desktop = { width: 1440, height: 900, mobile: false };
const panel = "document.querySelector('#tradeProfile')";
const cadence = "document.querySelector('#dailyCadence')";

async function checkLayout(page, viewport, theme, name) {
  const tag = `cadence-${name}-${viewport.width}-${theme}`;
  const layout = await readAfterPaint(page, '', `(() => {
    const bad = [...document.querySelectorAll('#dailyCadence, #dailyCadence :is(div, h4, p)')].filter(el => {
      const box = el.getBoundingClientRect(), range = document.createRange();
      range.selectNodeContents(el);
      return !box.height || box.left < 0 || box.right > innerWidth || el.scrollWidth > el.clientWidth ||
        getComputedStyle(el).textOverflow === 'ellipsis' || [...range.getClientRects()].some(r =>
          r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1);
    }).map(el => el.outerHTML);
    return { theme: getComputedStyle(document.documentElement).colorScheme, width: innerWidth, height: innerHeight,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth, bad };
  })()`);
  assert.deepEqual(layout, { theme, width: viewport.width, height: viewport.height, overflow: false, bad: [] }, tag);
  if (process.env.JOED_QA_DIR) await screenshot(page, viewport, join(process.env.JOED_QA_DIR, `${tag}.png`), { selector: '#tradeProfile' });
}

test('trading days follow the period, desk and report in light and dark at 390 and 1440 px', async t => {
  // Chrome can leave downloads beside its profile. Limit TMPDIR to the spawn.
  const dir = scratch('joed-'), previous = process.env.TMPDIR;
  let setup;
  try {
    process.env.TMPDIR = dir;
    setup = startResultsTest(t, phone, { preload: true });
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
  }
  const { board, page, record, click, toggle } = await setup.finally(() => t.after(() => {
    // Run after startResultsTest's teardown, preserving any still-active profile.
    if (!readdirSync(dir).some(name => name.startsWith('joed-p3-browser-'))) return discard(dir, 'Results browser temporary files');
  }));
  const rows = () => page.evaluate(`[...document.querySelectorAll('#dailyCadence h4, #dailyCadence p')]
    .map(el => el.textContent.replace(/\\s+/g, ' ').trim())`);
  const absent = async () => assert.equal(await page.evaluate(`${cadence} === null`), true);

  await waitFor(page, panel);
  await absent();
  await toggle('#tradeProfile');
  for (const viewport of [phone, desktop]) for (const theme of THEMES) {
    await configure(page, viewport, theme);
    await checkLayout(page, viewport, theme, 'week');
    assert.deepEqual(await rows(), ['3 trading days · 3 up · 0 down', 'Average net per active day +€ 2,95',
      'Best day · Mon 12 Oct 2026 · +€ 4,34 · 7 trades', 'Worst day · Wed 14 Oct 2026 · +€ 1,29 · 2 trades']);
    await click('#periodSeg [data-period="day"]');
    await absent();
    assert.equal(await page.evaluate(`${panel}.querySelectorAll('dd').length`), 6, 'two closes on one day still have a trade profile');
    await click('#deskSeg [data-desk="joe"]');
    await absent();
    assert.match(await page.evaluate(`${panel}.innerText`), /No closed trades recorded/);
    await click('#periodSeg [data-period="week"]');
    assert.deepEqual(await rows(), ['2 trading days · 0 up · 2 down', 'Average net per active day −€ 0,96',
      'Best day · Tue 13 Oct 2026 · −€ 0,33 · 2 trades', 'Worst day · Mon 12 Oct 2026 · −€ 1,59 · 2 trades']);
    await click('#deskSeg [data-desk="all"]');
  }

  await toggle('#tradeProfile');
  await click('#periodSeg [data-period="month"]');
  await absent();
  await toggle('#tradeProfile');
  assert.equal((await rows())[0], '9 trading days · 6 up · 3 down');
  await toggle('#symbolFees');
  assert.ok(await page.evaluate("document.querySelector('#feeReport tfoot') !== null"));
  assert.equal(await page.evaluate("document.querySelectorAll('#tiles .tile').length"), 8);
  await toggle('#symbolFees');

  board.setNow(at(NOW, 75));
  await page.evaluate('window.__joedesk.refresh("state")');
  await waitFor(page, `${panel}.innerText.includes('stale')`);
  await absent();
  // A partial report with offsetting large amounts and a zero day. Joe
  // has just one active date even with the whole month selected.
  const next = { ...ingress(valid.results), seq: record.seq + 1, generatedAt: board.clock() };
  Object.assign(next.days[0], { coverage: 'partial', partialReasons: ['history_gap'] });
  next.trades = ['123456789012345678901.25', '-123456789012345678901.25', '0'].map((amount, i) => {
    const closedAt = at(NOW, (i - 2) * 86400);
    return { ...next.trades[0], id: `rt-cadence-${i}`, desk: i === 2 ? 'joe' : 'j', closedAt, openedAt: at(closedAt, -600),
      grossEur: { amount, currency: 'EUR' }, feesEur: { amount: '0', currency: 'EUR' }, netEur: { amount, currency: 'EUR' } };
  });
  await board.pushResults(withTradeSummaries(next));
  await page.evaluate('window.__joedesk.refresh("results")');
  await waitFor(page, `${panel}.querySelector('.warn') && ${cadence}`);
  assert.deepEqual(await rows(), ['3 trading days · 1 up · 1 down · 1 flat', 'Average net per active day € 0,00',
    'Best day · Mon 12 Oct 2026 · +€ 123.456.789.012.345.678.901,25 · 1 trade',
    'Worst day · Tue 13 Oct 2026 · −€ 123.456.789.012.345.678.901,25 · 1 trade']);
  for (const viewport of [desktop, phone]) for (const theme of THEMES) {
    await configure(page, viewport, theme);
    await checkLayout(page, viewport, theme, 'partial');
    await click('#deskSeg [data-desk="joe"]');
    await absent();
    await click('#deskSeg [data-desk="all"]');
    assert.equal(await page.evaluate("document.querySelectorAll('#dailyCadence').length"), 1);
  }
  assert.deepEqual(page.errors, []);
});
