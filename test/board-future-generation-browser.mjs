import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, advance, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { configure, functionalWaits, load, settle } from '../scripts/browser/shots.mjs';

// Run in the page. Change only generation in one fetched body, keeping its headers and receipt.
async function refreshAhead(generatedAt) {
  const original = window.fetch, substitutions = [];
  window.fetch = async (...args) => {
    const response = await original(...args);
    const url = new URL(response.url);
    if (url.origin !== location.origin || url.pathname !== '/joe/state.json' || substitutions.length) return response;
    const body = await response.json();
    const value = body.feeds.data.value;
    substitutions.push([value.seq, value.receivedAt, value.generatedAt, value.totals.dayPnl.amount]);
    value.generatedAt = generatedAt;
    return Response.json(body, response);
  };
  try {
    await window.__joedesk.refresh('state');
    return substitutions;
  } finally {
    window.fetch = original;
  }
}

function readDesk() {
  const plain = text => text.replace(/\s+/g, ' ').replace('€ ', '€').trim();
  const visible = el => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  const today = document.querySelector('#heroL [data-cell="hero.day"]');
  const figure = today.querySelector('.display');
  const header = document.querySelector('#hdrHealth');
  const dialog = document.querySelector('.status-sentence').closest('[role="dialog"], dialog');
  const data = [...dialog.querySelectorAll('dt')].find(term => term.textContent === 'Data').nextElementSibling;
  return {
    size: [innerWidth, innerHeight],
    visible: [figure, header, dialog, data].every(visible),
    amount: figure.innerText.replace(/\s/g, ''),
    state: today.dataset.state,
    links: [...today.querySelectorAll('a')].map(link =>
      [link.getAttribute('href'), plain(link.getAttribute('aria-label')), visible(link)]),
    unavailable: figure.querySelector('[role="img"]')?.getAttribute('aria-label'),
    header: header.getAttribute('aria-label'),
    details: plain(dialog.innerText),
    data: plain(data.innerText),
  };
}

test('a paper snapshot 5001 ms ahead of receipt hides Today and warns until the next good read', async t => {
  const browser = await launchDeskBrowser(), boards = [];
  t.after(() => closeBoardRun(browser, boards));
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  assert.equal(NOW, '2026-10-14T17:42:22.000Z');
  for (const viewport of [{ width: 360, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }]) {
    const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -60), outage: [] });
    const board = await startBoard({ history });
    boards.push(board);
    board.setNow(NOW);
    assert.equal(snapshot.seq, 1001);
    await board.push(snapshot);
    await configure(page, viewport, 'light');
    await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));
    await settle(page, 'document.querySelector("#hdrHealth").click()');

    async function check(amount, time) {
      const desk = await page.evaluate(`(${readDesk})()`);
      assert.deepEqual(desk.size, [viewport.width, viewport.height]);
      assert.ok(desk.visible);
      assert.equal(desk.amount, amount);
      assert.ok(desk.data.includes(time), desk.data);
      if (amount === '—') {
        assert.equal(desk.state, 'broken');
        assert.deepEqual(desk.links, []);
        assert.equal(desk.unavailable, 'Today: last update had a clock ahead');
        assert.equal(desk.header, 'Numbers a bit old. Open status details.');
        assert.match(desk.details, /last update had a clock ahead/);
        assert.doesNotMatch(desk.details, /No current problems|19:42:37/);
      } else {
        assert.equal(desk.state, 'fresh');
        assert.deepEqual(desk.links, [['#results?period=day&date=2026-10-14&desk=all',
          `Today · Wed 14 Oct: ${amount}. Opens Results for that day.`, true]]);
        assert.equal(desk.header, 'Numbers are up to date. Open status details.');
        assert.match(desk.details, /No current problems\./);
        assert.doesNotMatch(desk.details, /clock ahead/);
      }
    }

    await check('€0,00', '19:42:22');
    board.setNow(at(NOW, 10));
    await board.push(advance(snapshot, at(NOW, 10), 1002, { cents: [80, 30, 10] }));
    const changed = await page.evaluate(`(${refreshAhead})(${JSON.stringify(at(NOW, 15.001))})`);
    assert.deepEqual(changed, [[1002, at(NOW, 10), at(NOW, 10), '1.20']]);
    await check('—', '19:42:22');

    board.setNow(at(NOW, 20));
    await board.push(advance(snapshot, at(NOW, 20), 1003, { cents: [20, 20, 20] }));
    await page.evaluate("window.__joedesk.refresh('state')");
    await check('+€0,60', '19:42:42');
    assert.deepEqual(page.requests.filter(request => request.method !== 'GET'), []);
    assert.deepEqual(page.errors, []);
  }
});
