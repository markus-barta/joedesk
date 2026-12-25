// Real board, fixture data and the rendered SVG and calendar slots in Chrome.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at, measureHistory, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser, setDeskDisclosures } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { designResults } from '../scripts/browser/results.mjs';
import { checkPointer, configure, functionalWaits, load, setPointer, setViewport, waitFor } from '../scripts/browser/shots.mjs';

test('Desk sparklines leave real time for outages and weekends at 360px and on desktop', async t => {
  const open = '2026-10-14T13:30:00.000Z';
  const browser = await launchDeskBrowser();
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  const { snapshot, history } = scenario(NOW, { historyFrom: open, stepMinutes: 2 });
  // An uneven run, an outage, then reporting resumes.
  history.points = history.points.filter((_, i) => [0, 2, 10].includes(i) || i >= 55);
  measureHistory(history);
  board = await startBoard({ history });
  board.setNow(NOW);
  await board.push(snapshot);
  // The session bars use daily closes. Only the live chart needs intraday points.
  const record = designResults(NOW, { history: scenario(NOW, { stepMinutes: 1440 }).history });
  delete record.receivedAt;
  await board.pushResults(record);
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  for (const width of [360, 1440]) {
    const viewport = { width, height: 900, mobile: width === 360 };
    if (width === 360) {
      await configure(page, viewport, 'light');
      await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));
      await setDeskDisclosures(page, true);
    } else {
      // Enable motion before resizing the expanded board. The chart caches
      // the live halo by size, so a later media change needn't redraw it.
      await page.s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' },
        { name: 'prefers-reduced-motion', value: 'no-preference' }] });
      await setViewport(page, viewport);
      await setPointer(page, false);
      await checkPointer(page, viewport, 'dark');
    }
    await waitFor(page, `document.querySelector('#heroChart svg') && document.querySelectorAll('.desk-sessions .bars a.b').length === 30`);
    const view = await readAfterPaint(page, '', `(() => {
      const svg = document.querySelector('#heroChart svg');
      const chart = svg.getBoundingClientRect();
      const bounds = node => { const r = node.getBoundingClientRect(); return [r.left, r.right]; };
      const bars = [...document.querySelectorAll('.desk-sessions .bars')].map(box =>
        [...box.querySelectorAll('a.b')].map(bar => {
          const [l, r] = bounds(bar.querySelector('i'));
          return { day: bar.dataset.day, x: (l + r) / 2 };
        }));
      return {
        viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
        bars, chart: [chart.left, chart.right], scroll: document.documentElement.scrollWidth,
        axis: [...document.querySelectorAll('#sessAxis span')].map(bounds),
        paths: [...svg.querySelectorAll('g path[fill="none"]')].map(path => path.getAttribute('d')),
        fills: svg.querySelectorAll('g path:not([fill="none"])').length,
        gaps: [...svg.querySelectorAll('[data-gap]')].map(bounds),
        label: svg.getAttribute('aria-label')
      };
    })()`);
    assert.deepEqual(view.viewport, [width, 900, width === 360 ? 'light' : 'dark']);
    assert.equal(view.paths.length, 2, 'the outage must break the stroke');
    assert.equal(view.fills, 2, 'the outage must also break the fill');
    assert.equal(view.gaps.length, 1);
    assert.match(view.label, /gap/i);
    const xs = Array.from(view.paths[0].matchAll(/[ML]([\d.]+)/g), match => Number(match[1]));
    assert.equal(xs.length, 3);
    assert.ok(Math.abs((xs[2] - xs[1]) - 4 * (xs[1] - xs[0])) < 0.6, '16 minutes take four times the width of 4 minutes');
    const [left, right] = view.chart, [[start, end]] = view.gaps;
    assert.ok(Math.abs((end - start) - (right - left - 5) * 90 / 390) < 0.2, '90 minutes of a 390-minute session');
    assert.equal(view.bars.length, 3);
    for (const bars of view.bars) {
      assert.equal(bars.length, 10);
      assert.equal(new Set(bars.map(bar => bar.day)).size, 10);
      const unit = bars[1].x - bars[0].x;
      assert.ok(unit > 0);
      for (const bar of bars) {
        const days = (Date.parse(bar.day) - Date.parse(bars[0].day)) / 864e5;
        assert.ok(Math.abs(bar.x - bars[0].x - unit * days) < 0.5, bar.day);
      }
    }
    assert.ok(view.scroll <= width && left >= 0 && right <= width);
    assert.equal(view.axis.length, 3);
    assert.ok(view.axis.every(([a, b], i) => a >= (i ? view.axis[i - 1][1] : left) && a < b && b <= right));
    if (width === 360) {
      assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('.desk-sessions .bars a.b')].filter(a => {
        a.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = a.querySelector('i').getBoundingClientRect();
        return [r.left + 1, r.right - 1].some(x => document.elementFromPoint(x, r.top + r.height / 2)?.closest('a') !== a);
      }).map(a => a.dataset.day)`), [], 'both sides of every bar open its own session');
    }
  }
  assert.equal(await page.evaluate(`document.querySelectorAll('#heroChart .dot-live').length`), 1);
  board.setNow(at(NOW, 75));
  await page.evaluate('window.__joedesk.refresh("state")');
  await waitFor(page, `document.querySelector('#chartSummary').textContent.toLowerCase().includes('stale')`);
  assert.equal(await page.evaluate(`document.querySelectorAll('#heroChart .dot-live, .desk-sessions .today .bl').length`), 0);
  assert.deepEqual(page.errors, []);
});
