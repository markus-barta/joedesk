import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at, ingress, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { designResults } from '../scripts/browser/results.mjs';
import { configure, functionalWaits, load, waitFor } from '../scripts/browser/shots.mjs';

async function readCard(page) {
  return readAfterPaint(page,
    "document.getElementById('freshnessRows').closest('section').scrollIntoView({ block: 'center' })", `(() => {
    const list = document.getElementById('freshnessRows'), card = list.closest('section');
    const text = node => node.textContent.replace(/\\s+/g, ' ').trim();
    const fits = node => {
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.left >= 0 && box.right <= innerWidth &&
        (!node.clientWidth || node.scrollWidth <= node.clientWidth + 1) &&
        (!node.clientHeight || node.scrollHeight <= node.clientHeight + 1) &&
        getComputedStyle(node).textOverflow !== 'ellipsis';
    };
    return {
      heading: text(card.querySelector('h2')),
      rows: [...list.querySelectorAll('dt')].map(dt => [text(dt), text(dt.nextElementSibling)]),
      fits: document.documentElement.scrollWidth <= innerWidth &&
        [...card.querySelectorAll('h2, p, dt, dd, dd span')].every(fits),
      stale: getComputedStyle(card.querySelector('.sec-head'), '::before').content.includes('not updating'),
      lastKnown: [...list.querySelectorAll('[data-age]')].every(n => getComputedStyle(n, '::after').content.includes('last known')),
    };
  })()`);
}

// A failed reply can leave the refresh waiting forever. Watch for that
// failure from the moment routing is enabled and always undo interception.
async function signOut(browser, page) {
  const failed = Promise.withResolvers();
  const signIn = message => {
    if (message.method !== 'Fetch.requestPaused' || !page.owns(message.sessionId)) return;
    browser.send('Fetch.fulfillRequest', { requestId: message.params.requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'text/html' }],
      body: Buffer.from('<html>Sign in</html>').toString('base64') }, message.sessionId).catch(failed.reject);
  };
  browser.on(signIn);
  try {
    await Promise.race([page.setFetch([{ urlPattern: '*/joe/state.json' }], { strict: true }), failed.promise]);
    await Promise.race([page.evaluate("window.__joedesk.refresh('state')"), failed.promise]);
  } finally {
    try { await page.setFetch(null, { strict: true }); }
    finally { browser.off(signIn); }
  }
}

test('Settings shows live feed ages and preserves last-known readings on sign-out', async t => {
  const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -240) });
  const board = await startBoard({ history });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(at(NOW, -75));
  await board.pushResults(ingress(designResults(board.clock())));
  board.setNow(NOW);
  await board.push(snapshot);
  browser = await launch();
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  // Advance only the monotonic timer. The real one-second tick repaints the card.
  await page.s('Page.addScriptToEvaluateOnNewDocument', { source: 'window.elapsedMs = 0; performance.now = () => window.elapsedMs;' });

  for (const width of [360, 1440]) for (const theme of ['light', 'dark']) await t.test(`${width}px ${theme}`, async () => {
    await configure(page, { width, height: 900, mobile: width === 360 }, theme);
    await load(page, board.url, 'settings', { direct: true });
    const first = await readCard(page);
    assert.equal(first.heading, 'Feed & broker freshness');
    assert.ok(first.fits && !first.stale);
    assert.deepEqual(first.rows, [
      ['Board data', 'Fresh · 0 s ago'], ['History', 'Fresh · 0 s ago'],
      ['Results', 'Late · 1 min ago · no recent update'], ['Fleet config', 'Current · 0 s ago'],
      ['Broker check', 'OK · 9 s ago'],
    ]);
    await page.evaluate('window.elapsedMs = 11000');
    await waitFor(page, "document.querySelector('#freshnessRows .age').textContent.startsWith('11')");
    const ticking = await readCard(page);
    assert.equal(ticking.rows[4][1], 'OK · 20 s ago');
    await page.evaluate('window.elapsedMs = 8280000');
    await waitFor(page, "document.querySelector('#freshnessRows dd .st').textContent === 'Stopped'");
    const later = await readCard(page);
    assert.ok(later.fits);
    assert.equal(later.rows[0][1], 'Stopped · 2 h 18 min ago · no recent update');
    assert.equal(later.rows[2][1], 'Stopped · 2 h 19 min ago · no recent update');
    assert.equal(later.rows[3][1], 'Current · 2 h 18 min ago');
    assert.equal(later.rows[4][1], 'Unsure · 2 h 18 min ago');

    await signOut(browser, page);
    await waitFor(page, "document.querySelector('#app[inert]') && document.querySelector('#signedOutBanner:not([hidden])').innerText.includes('Signed out')");
    await page.evaluate("window.elapsedMs += 60000; window.dispatchEvent(new Event('resize'))");
    const expired = await readCard(page);
    assert.ok(expired.fits && expired.stale && expired.lastKnown);
    assert.deepEqual(expired.rows, later.rows);
    assert.deepEqual(page.errors, []);
  });
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || new URL(r.url).pathname.endsWith('/healthz')), []);
});
