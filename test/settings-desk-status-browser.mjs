import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { configure, functionalWaits, load, waitFor } from '../scripts/browser/shots.mjs';

async function readCard(page, theme) {
  const card = await readAfterPaint(page,
    "document.getElementById('deskStatusRows').closest('section').scrollIntoView({ block: 'center' })", `(() => {
    const list = document.getElementById('deskStatusRows'), section = list.closest('section');
    const text = node => node.textContent.replace(/\\s+/g, ' ').trim();
    const fits = node => {
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.left >= 0 && box.right <= innerWidth &&
        (!node.clientWidth || node.scrollWidth <= node.clientWidth + 1) &&
        (!node.clientHeight || node.scrollHeight <= node.clientHeight + 1) &&
        getComputedStyle(node).textOverflow !== 'ellipsis';
    };
    return {
      theme: getComputedStyle(document.documentElement).colorScheme,
      heading: text(section.querySelector('h2')),
      summary: text(section.querySelector('p')),
      adjacent: !!section.previousElementSibling.querySelector('#freshnessRows'),
      rows: [...list.querySelectorAll('dt')].map(dt => [text(dt), text(dt.nextElementSibling)]),
      badges: [...list.querySelectorAll('.st')].map(node => node.classList[1]),
      fits: document.documentElement.scrollWidth <= innerWidth &&
        [...section.querySelectorAll('h2, p, dt, dd, strong, span')].every(fits),
      controls: section.querySelectorAll('a, button, input, select, textarea').length,
    };
  })()`);
  assert.equal(card.theme, theme);
  assert.equal(card.heading, 'Paper desks');
  assert.ok(card.adjacent && card.fits, JSON.stringify(card));
  assert.equal(card.controls, 0);
  assert.doesNotMatch(JSON.stringify(card.rows), /NaN|undefined/);
  return card;
}

test('Settings refreshes each paper desk and ages its check-in independently of the feed', async t => {
  const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -240) });
  const board = await startBoard({ history });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  let seq = snapshot.seq;
  const push = value => board.push({ ...value, seq: seq++ });
  browser = await launch();
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await page.s('Page.addScriptToEvaluateOnNewDocument', { source: 'window.elapsedMs = 0; performance.now = () => window.elapsedMs;' });

  for (const width of [1440, 390]) for (const theme of ['light', 'dark']) await t.test(`${width}px ${theme}`, async () => {
    await configure(page, { width, height: width === 390 ? 844 : 1000, mobile: width === 390 }, theme);
    await push(snapshot);
    await load(page, board.url, 'settings', { direct: true });
    const first = await readCard(page, theme);
    assert.equal(first.summary, '3 of 3 checked in within the last minute.');
    assert.deepEqual(first.rows, [
      ['J · Working', 'Checked in 9 s ago · 1 open position'],
      ['Joe · Sitting out', 'Checked in 9 s ago · No open positions'],
      ['Joel · Working', 'Checked in 11 s ago · 1 open position'],
    ]);

    const quiet = structuredClone(snapshot);
    for (const d of quiet.desks) delete d.heartbeatAt;
    delete quiet.positions;
    await push(quiet);
    await page.evaluate("window.__joedesk.refresh('state')");
    const absent = await readCard(page, theme);
    assert.equal(absent.summary, 'Desk check-ins are not reported.');
    assert.deepEqual(absent.rows, first.rows.map(([label]) => [label, 'Positions not reported']));
    assert.deepEqual(absent.badges, ['ok', 'none', 'ok']);

    const mixed = structuredClone(snapshot);
    mixed.desks[0].heartbeatAt = at(NOW, -59);
    Object.assign(mixed.desks[1], { label: 'WWWWWWWWWWWWWWWW', heartbeatAt: at(NOW, -179) });
    Object.assign(mixed.desks[2], { label: '<b>Joel</b>', state: 'stuck' });
    delete mixed.desks[2].heartbeatAt;
    await push(mixed);
    await page.evaluate("window.__joedesk.refresh('state')");
    const partial = await readCard(page, theme);
    assert.equal(partial.summary, '1 of 3 checked in within the last minute.');
    assert.deepEqual(partial.rows, [
      ['J · Working', 'Checked in 59 s ago · 1 open position'],
      ['WWWWWWWWWWWWWWWW · Sitting out', 'Late check-in 2 min ago · No open positions'],
      ['<b>Joel</b> · Stuck', 'Check-in missing · 1 open position'],
    ]);
    assert.deepEqual(partial.badges, ['ok', 'ok', 'none', 'warn', 'bad', 'bad']);

    // The real one-second tick crosses both bounds without a new snapshot.
    await page.evaluate('window.elapsedMs = 1000');
    await waitFor(page, "document.getElementById('deskStatusSummary').textContent.startsWith('0 of 3')");
    const later = await readCard(page, theme);
    assert.deepEqual(later.rows.map(([, value]) => value), [
      'Late check-in 1 min ago · 1 open position', 'Stale check-in 3 min ago · No open positions', 'Check-in missing · 1 open position',
    ]);
    assert.deepEqual(later.badges, ['ok', 'warn', 'none', 'bad', 'bad', 'bad']);
    await page.evaluate('window.elapsedMs = 8280000');
    await waitFor(page, "document.querySelector('#deskStatusRows .age').textContent.startsWith('2')");
    const stale = await readCard(page, theme);
    assert.equal(stale.rows[0][1], 'Stale check-in 2 h 18 min ago · Positions not current');
    assert.equal(stale.rows[2][1], 'Check-in missing · Positions not current');
    assert.deepEqual(page.errors, []);
  });
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || new URL(r.url).pathname.endsWith('/healthz')), []);
});
