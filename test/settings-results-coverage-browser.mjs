// Loopback Chrome, run separately with node --test.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { periodHintResults } from '../scripts/browser/results.mjs';
import { configure, functionalWaits, load, waitFor } from '../scripts/browser/shots.mjs';

const now = '2026-10-16T12:00:00.000Z';
const resultsRow = `[...document.querySelectorAll('#freshnessRows dt')]
  .find(dt => dt.innerText === 'Results')?.nextElementSibling`;
const summary = "document.querySelector('#freshnessSummary .st')";

async function readCoverage(page, view, theme, tone, age = 'Fresh') {
  const result = await readAfterPaint(page,
    "document.getElementById('resultsCoverage').closest('section').scrollIntoView({ block: 'center', behavior: 'instant' })", `(() => {
    const node = document.getElementById('resultsCoverage'), history = document.getElementById('historyCoverage');
    const rows = document.getElementById('freshnessRows'), group = node.closest('[role="group"]');
    const heading = document.getElementById(group.getAttribute('aria-labelledby')), row = ${resultsRow};
    const labelBox = heading.getBoundingClientRect();
    const text = el => el.innerText.replace(/\\s+/g, ' ').trim();
    const icons = el => [...el.querySelectorAll('.st use')].map(use => use.getAttribute('href'));
    const range = document.createRange();
    function fits(el) {
      const box = el.getBoundingClientRect();
      range.selectNodeContents(el);
      return box.height > 0 && box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth &&
        el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight &&
        [...range.getClientRects()].every(r => r.left >= box.left - 1 && r.right <= box.right + 1 &&
          r.top >= box.top - 1 && r.bottom <= box.bottom + 1);
    }
    return {
      text: text(node), tone: node.querySelector('.st').className, icons: icons(node),
      history: [text(history), history.querySelector('.st').className, icons(history)],
      heading: text(heading),
      grouped: group.contains(history) && group.contains(heading) && !group.contains(rows) &&
        rows.closest('section') === group.closest('section') && rows.getBoundingClientRect().bottom < labelBox.top &&
        [history, node].every(el => labelBox.bottom < el.getBoundingClientRect().top) &&
        !group.hasAttribute('aria-live') && !group.querySelector('[aria-live], [role="status"], [role="alert"]'),
      summary: [rows.querySelectorAll('dt').length, text(${summary})],
      age: [text(row.querySelector('.st')), icons(row)],
      viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
      visible: [heading, ...group.querySelectorAll('svg, strong, .sub')].every(el =>
        el.checkVisibility({ opacityProperty: true, visibilityProperty: true })),
      fits: document.documentElement.scrollWidth <= innerWidth && [heading, history, node].every(fits),
      wraps: [...node.querySelectorAll('strong, .sub')].some(el => {
        range.selectNodeContents(el);
        return new Set([...range.getClientRects()].map(r => r.top)).size > 1;
      }),
    };
  })()`);
  assert.deepEqual(result.viewport, [view.width, view.height, theme]);
  assert.equal(result.heading, 'Record coverage');
  assert.ok(result.grouped && result.visible && result.fits, JSON.stringify(result));
  assert.deepEqual(result.age, [age, [age === 'Fresh' ? '#i-ok' : '#i-half']]);
  assert.deepEqual(result.summary, [5, age === 'Fresh' ? 'All 5 checks current.' : '1 of 5 checks current.']);
  assert.deepEqual(result.history, ['History · 10 days · 1 gap 7 Oct 2026 – 16 Oct 2026', 'st warn', ['#i-half']]);
  assert.equal(result.tone, `st ${tone}`);
  assert.deepEqual(result.icons, [tone === 'warn' ? '#i-half' : '#i-ok']);
  if (view.mobile && tone === 'warn') assert.ok(result.wraps, JSON.stringify(result));
  return result.text;
}

test('Settings discloses gaps even with no recorded closes and clears the warning on a complete Results read', async t => {
  const browser = await launchDeskBrowser();
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  const { history, snapshot } = scenario(now);
  board = await startBoard({ history });
  board.setNow(now);
  await board.push(snapshot);
  const { empty, partial, baseline } = periodHintResults(now);
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  functionalWaits(page);
  let seq = empty.seq;
  const push = record => board.pushResults({ ...record, seq: seq++ });
  const phone = { width: 390, height: 844, mobile: true }, desktop = { width: 1440, height: 900, mobile: false };
  const views = [
    { width: 360, height: 844, mobile: true }, phone, { width: 430, height: 932, mobile: true },
    { width: 1024, height: 768, mobile: false }, desktop,
  ];
  const range = '3 desks · 10 Sep 2026 – 15 Oct 2026';
  const expected = [
    'Results incomplete No closed paper trades recorded. Some may be missing.',
    `Results incomplete · 119 closed paper trades recorded ${range}`,
    `Results · 119 closed paper trades ${range}`,
  ];
  for (const theme of ['light', 'dark']) {
    const labels = {};
    for (const view of views) {
      await configure(page, view, theme);
      await push(empty);
      await withFixtureClock(page, () => load(page, board.url, 'settings', { direct: true }));
      await waitFor(page, `${resultsRow}?.innerText.includes('Fresh') && ${summary}?.innerText === 'All 5 checks current.'`);
      const readings = [await readCoverage(page, view, theme, 'warn')];
      // Both updates have identical closes. Only the coverage changes on the last read.
      for (const [record, tone] of [[partial, 'warn'], [baseline, 'ok']]) {
        await push(record);
        await page.evaluate('window.__joedesk.refresh("results")');
        readings.push(await readCoverage(page, view, theme, tone));
      }
      labels[view.width] = readings;
    }
    assert.deepEqual(labels, { 360: expected, 390: expected, 430: expected, 1024: expected, 1440: expected });
  }
  // Let the same complete record age without changing the coverage.
  board.setNow('2026-10-16T12:01:05.000Z');
  for (const [view, theme] of [[phone, 'light'], [desktop, 'dark']]) {
    await configure(page, view, theme);
    await withFixtureClock(page, () => load(page, board.url, 'settings', { direct: true }));
    await waitFor(page, `${resultsRow}?.innerText.includes('Late') && ${summary}?.innerText === '1 of 5 checks current.'
      && document.querySelector('#historyCoverage .st.warn')`);
    assert.equal(await readCoverage(page, view, theme, 'ok', 'Late'), expected[2]);
  }
  assert.deepEqual(page.errors, []);
  assert.ok(page.requests.some(r => r.url === board.url + 'results.json'));
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET'), []);
});
