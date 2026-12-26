import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { openSettingsCases, readSettingsCases, waitForSettingsTick } from '../scripts/browser/settings-checks.mjs';
import { startSettingsTest } from '../scripts/browser/settings-run.mjs';

async function readCard(page, theme, refresh = false) {
  const card = await readAfterPaint(page, `
    ${refresh ? "await window.__joedesk.refresh('state');" : ''}
    document.getElementById('deskStatusRows').closest('section').scrollIntoView({ block: 'center' })`, `(() => {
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
      layout: [...list.children].map(node => {
        const box = node.getBoundingClientRect();
        return [box.x, box.y + scrollY, box.width, box.height];
      }),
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

test('Settings refreshes each paper desk and ages its check-in independently of the feed', { concurrency: 4 }, async t => {
  const { browser, board, snapshot } = await startSettingsTest(t);
  let seq = snapshot.seq;
  const push = value => board.push({ ...value, seq: seq++ });
  const quiet = structuredClone(snapshot);
  for (const d of quiet.desks) delete d.heartbeatAt;
  delete quiet.positions;
  const mixed = structuredClone(snapshot);
  mixed.desks[0].heartbeatAt = at(NOW, -59);
  Object.assign(mixed.desks[1], { label: 'WWWWWWWWWWWWWWWW', heartbeatAt: at(NOW, -179) });
  Object.assign(mixed.desks[2], { label: '<b>Joel</b>', state: 'stuck' });
  delete mixed.desks[2].heartbeatAt;

  await push(snapshot);
  const cases = await openSettingsCases(browser, board.url, { 'x-auth-request-user': ACTOR }, [
    { width: 1440, height: 1000, mobile: false }, { width: 390, height: 844, mobile: true },
  ]);
  const initial = await readSettingsCases(cases, ({ page, theme }) => readCard(page, theme));
  await push(quiet);
  const missing = await readSettingsCases(cases, ({ page, theme }) => readCard(page, theme, true));
  await push(mixed);
  await Promise.all(cases.map(({ page, theme, name }, i) => t.test(name, async () => {
    const first = initial[i], absent = missing[i];
    assert.equal(first.summary, '3 of 3 desks reported in the last minute.');
    assert.deepEqual(first.rows, [
      ['J Working', 'Checked in 9 s ago 1 open position'],
      ['Joe Sitting out', 'Checked in 9 s ago No open positions'],
      ['Joel Working', 'Checked in 11 s ago 1 open position'],
    ]);

    assert.equal(absent.summary, 'Check-ins not reported.');
    assert.deepEqual(absent.rows, first.rows.map(([label]) => [label, 'Positions not reported']));
    assert.deepEqual(absent.badges, ['ok', 'none', 'ok']);

    const partial = await readCard(page, theme, true);
    assert.equal(partial.summary, '1 of 3 desks reported in the last minute.');
    assert.deepEqual(partial.rows, [
      ['J Working', 'Checked in 59 s ago 1 open position'],
      ['WWWWWWWWWWWWWWWW Sitting out', 'Late check-in 2 min ago No open positions'],
      ['<b>Joel</b> Stuck', 'Check-in missing 1 open position'],
    ]);
    assert.deepEqual(partial.badges, ['ok', 'ok', 'none', 'warn', 'bad', 'bad']);

    // The real one-second tick crosses both bounds without a new snapshot.
    await waitForSettingsTick(page, 1000, '#deskStatusSummary', '0 of 3 desks reported in the last minute.');
    const later = await readCard(page, theme);
    assert.deepEqual(later.layout, partial.layout);
    assert.deepEqual(later.rows.map(([, value]) => value), [
      'Late check-in 1 min ago 1 open position', 'Stale check-in 3 min ago No open positions', 'Check-in missing 1 open position',
    ]);
    assert.deepEqual(later.badges, ['ok', 'warn', 'none', 'bad', 'bad', 'bad']);
    await waitForSettingsTick(page, 8280000, '#deskStatusRows .age', '2 h 18 min ago');
    const stale = await readCard(page, theme);
    assert.deepEqual(stale.layout, partial.layout);
    assert.equal(stale.rows[0][1], 'Stale check-in 2 h 18 min ago Positions not current');
    assert.equal(stale.rows[2][1], 'Check-in missing Positions not current');
    assert.deepEqual(page.errors, []);
  })));
  for (const { page } of cases) assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || new URL(r.url).pathname.endsWith('/healthz')), []);
});
