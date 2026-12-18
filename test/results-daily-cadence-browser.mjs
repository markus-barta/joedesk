// Run separately with node --test test/results-daily-cadence-browser.mjs.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, at, ingress, scenario, startBoard, valid } from '../scripts/browser/board.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { designResults, withTradeSummaries } from '../scripts/browser/results.mjs';
import { configure, load, screenshot, settle, THEMES, waitFor } from '../scripts/browser/shots.mjs';

const phone = { width: 390, height: 844, mobile: true }, desktop = { width: 1440, height: 900, mobile: false };
const panel = "document.querySelector('#tradeProfile')";
const cadence = "document.querySelector('#dailyCadence')";

async function checkLayout(page, viewport, theme, name) {
  const tag = `${name}-${viewport.width}-${theme}`;
  const layout = await page.evaluate(`(() => {
    const bad = [...document.querySelectorAll('#dailyCadence, #dailyCadence :is(div, h4, p)')].filter(el => {
      const box = el.getBoundingClientRect(), range = document.createRange();
      range.selectNodeContents(el);
      return !box.height || box.left < 0 || box.right > innerWidth || el.scrollWidth > el.clientWidth ||
        getComputedStyle(el).textOverflow === 'ellipsis' || [...range.getClientRects()].some(r =>
          r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1);
    }).map(el => el.outerHTML);
    return { theme: getComputedStyle(document.documentElement).colorScheme, width: innerWidth,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth, bad };
  })()`);
  assert.deepEqual(layout, { theme, width: viewport.width, overflow: false, bad: [] }, tag);
  if (process.env.JOED_QA_DIR) await screenshot(page, viewport, join(process.env.JOED_QA_DIR, `${tag}.png`), { selector: '#tradeProfile' });
}

test('trading days follow the period, desk and report in light and dark at 390 and 1440 px', async t => {
  const { snapshot, history } = scenario(), board = await startBoard({ history });
  t.after(() => board.close());
  board.setNow(NOW);
  await board.push(snapshot);
  const record = ingress(designResults());
  await board.pushResults(record);
  const browser = await launch();
  t.after(() => browser.close());
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  const click = async selector => {
    await page.evaluate(`document.querySelector('${selector}').click()`);
    await settle(page);
  };
  const refresh = async condition => {
    await page.evaluate('window.__joedesk.refresh()');
    await waitFor(page, condition);
    await settle(page);
  };
  const rows = () => page.evaluate(`[...document.querySelectorAll('#dailyCadence h4, #dailyCadence p')]
    .map(el => el.textContent.replace(/\\s+/g, ' ').trim())`);
  const absent = async () => assert.equal(await page.evaluate(`${cadence} === null`), true);

  await configure(page, phone, 'light');
  await load(page, board.url, 'results');
  await waitFor(page, panel);
  await absent();
  await click('#tradeProfile summary');
  for (const viewport of [phone, desktop]) for (const theme of THEMES) {
    await configure(page, viewport, theme);
    await settle(page);
    assert.deepEqual(await rows(), ['3 trading days · 3 up · 0 down', 'Average net per active day +€ 2,95',
      'Best day · Mon 12 Oct 2026 · +€ 4,34 · 7 trades', 'Worst day · Wed 14 Oct 2026 · +€ 1,29 · 2 trades']);
    await checkLayout(page, viewport, theme, 'week');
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

  await click('#tradeProfile summary');
  await click('#periodSeg [data-period="month"]');
  await absent();
  await click('#tradeProfile summary');
  assert.equal((await rows())[0], '9 trading days · 6 up · 3 down');
  await click('#symbolFees summary');
  assert.ok(await page.evaluate("document.querySelector('#feeReport tfoot') !== null"));
  assert.equal(await page.evaluate("document.querySelectorAll('#tiles .tile').length"), 8);
  await click('#symbolFees summary');

  board.setNow(at(NOW, 75));
  await refresh(`${panel}.innerText.includes('stale')`);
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
  await refresh(`${panel}.querySelector('.warn') && ${cadence}`);
  assert.deepEqual(await rows(), ['3 trading days · 1 up · 1 down · 1 flat', 'Average net per active day € 0,00',
    'Best day · Mon 12 Oct 2026 · +€ 123.456.789.012.345.678.901,25 · 1 trade',
    'Worst day · Tue 13 Oct 2026 · −€ 123.456.789.012.345.678.901,25 · 1 trade']);
  for (const viewport of [desktop, phone]) for (const theme of THEMES) {
    await configure(page, viewport, theme);
    await settle(page);
    await checkLayout(page, viewport, theme, 'partial');
    await click('#deskSeg [data-desk="joe"]');
    await absent();
    await click('#deskSeg [data-desk="all"]');
    assert.equal(await page.evaluate("document.querySelectorAll('#dailyCadence').length"), 1);
  }
  assert.deepEqual(page.errors, []);
});
