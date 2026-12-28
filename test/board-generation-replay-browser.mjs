import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, advance, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { configure, functionalWaits, load, settle } from '../scripts/browser/shots.mjs';

// Run in the loaded tab. Advance the pinned clock by the interval between
// receipts and substitute the independent store's response for one GET.
async function replayOnce(body) {
  const now = performance.now() + 10000;
  Object.defineProperty(performance, 'now', { value: () => now, configurable: true });
  const original = window.fetch, state = new URL('state.json', location.href).href;
  let used = false;
  window.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : new URL(input, location.href).href;
    if (!used && url === state && (init?.method ?? input.method ?? 'GET') === 'GET') {
      used = true;
      return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'application/json' } }));
    }
    return original(input, init);
  };
  try {
    await window.__joedesk.refresh('state');
    return used;
  } finally { window.fetch = original; }
}

const plain = text => text.replace(/\s+/g, ' ').trim();
async function reading(page) {
  const selector = '[data-cell="hero.day"] .display';
  const { root } = await page.s('DOM.getDocument', { depth: 0 });
  const { nodeId } = await page.s('DOM.querySelector', { nodeId: root.nodeId, selector });
  const { nodes } = await page.s('Accessibility.queryAXTree', { nodeId, role: 'link' });
  const links = nodes.filter(node => !node.ignored).map(node => plain(node.name.value));
  const desk = await page.evaluate(`(() => {
    const display = document.querySelector('${selector}'), button = document.getElementById('hdrHealth');
    const figure = display.querySelector('.bn');
    return {
      width: innerWidth, today: figure.checkVisibility({ visibilityProperty: true }) && figure.innerText.replace(/\\s/g, ''),
      href: display.querySelector('a')?.getAttribute('href') ?? null,
      dash: figure.getAttribute('aria-label'),
      j: document.querySelector('.desk-detail a[href="#results?period=day&date=2026-10-14&desk=j"]').textContent,
      reason: button.dataset.reason, label: button.getAttribute('aria-label'),
      announcement: document.getElementById('statusAnnouncement').textContent,
    };
  })()`);
  const toggle = "document.getElementById('hdrHealth').click()";
  await settle(page, toggle);
  const dialog = await page.evaluate(`(() => {
    const pop = document.querySelector('#healthPop.on[role="dialog"]');
    return {
      headline: pop.querySelector('.status-sentence').innerText,
      data: pop.querySelector('[data-age="pop.data"]').closest('dd').innerText,
      problems: pop.querySelector('.health-facts + p').innerText,
    };
  })()`);
  await settle(page, toggle);
  const problems = plain(dialog.problems);
  const advisory = 'The last update was not used (last update repeated an old one); the board shows the last good numbers.';
  return { ...desk, links, headline: plain(dialog.headline), data: plain(dialog.data),
    advisory: problems.includes(advisory), clear: problems === 'No current problems.' };
}

function current(width, today, j, time) {
  return {
    width, today, j, href: '#results?period=day&date=2026-10-14&desk=all', dash: null,
    links: [`Today · Wed 14 Oct: ${today.replace('€', '€ ')}. Opens Results for that day.`],
    reason: 'board_ok', label: 'Numbers are up to date. Open status details.', announcement: 'Numbers are up to date.',
    headline: 'Updated 0 s ago', data: `14 Oct 2026, ${time} · 0 s old · refreshes every 15 s`,
    advisory: false, clear: true,
  };
}

test('Board generation replay with a newer receipt warns on phone and desktop until recovery', async t => {
  const browser = await launchDeskBrowser(), boards = [];
  t.after(() => closeBoardRun(browser, boards));
  const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -60), outage: [] });
  const board = await startBoard({ history });
  boards.push(board);
  board.setNow(at(NOW, 30));
  await board.push(advance(snapshot, at(NOW, 30), 1002));

  // Same-store ingress rejects this generation. Both served documents must
  // be real, individually valid responses to exercise the tab's own guard.
  const other = await startBoard({ history });
  boards.push(other);
  other.setNow(at(NOW, 40));
  await other.push({ ...snapshot, seq: 1003 });
  const headers = { 'x-auth-request-user': ACTOR };
  const response = await fetch(new URL('state.json', other.url), { headers });
  assert.equal(response.status, 200);
  const body = await response.text(), { value, reason } = JSON.parse(body).feeds.data;
  assert.deepEqual([reason, value.seq, value.generatedAt, value.receivedAt], [null, 1003, NOW, at(NOW, 40)]);

  const views = [{ width: 360, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }];
  const actual = [], expected = [];
  for (const view of views) {
    const page = await openPage(browser, { headers, timeZone: 'Europe/Vienna' });
    view.page = page;
    functionalWaits(page);
    await configure(page, view, 'light');
    await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));
    actual.push(await reading(page));
    expected.push(current(view.width, '+€0,30', '+€0,37', '19:42:52'));
    assert.ok(await page.evaluate(`(${replayOnce})(${JSON.stringify(body)})`));
    actual.push(await reading(page));
    expected.push({
      width: view.width, today: '—', j: '+€0,37', href: null, dash: 'Today: last update repeated an old one', links: [],
      reason: 'retained_values', label: 'Numbers a bit old. Open status details.',
      announcement: 'Numbers a bit old. Carrying the last good values', headline: 'Numbers a bit old',
      data: '14 Oct 2026, 19:42:52 · 10 s old · refreshes every 15 s', advisory: true, clear: false,
    });
  }
  board.setNow(at(NOW, 50));
  await board.push(advance(snapshot, at(NOW, 50), 1004, { cents: [80, 30, 10] }));
  for (const { page, width } of views) {
    await page.s('Page.bringToFront');
    await page.evaluate("window.__joedesk.refresh('state')");
    actual.push(await reading(page));
    expected.push(current(width, '+€1,20', '+€0,80', '19:43:12'));
    assert.deepEqual(page.requests.filter(request => request.method !== 'GET'), []);
    assert.deepEqual(page.errors, []);
  }
  assert.deepEqual(actual, expected);
});
