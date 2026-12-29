import assert from 'node:assert/strict';
import test from 'node:test';
import { ACTOR, NOW, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { checkBoardPrivacy, checkBoardRequests } from '../scripts/browser/board-requests.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { press } from '../scripts/browser/history-controls.mjs';
import { configure, load, navigate, settle, waitFor } from '../scripts/browser/shots.mjs';

const primary = 'https://cs0.barta.cm/joe/';
const home = 'http://hsb1.lan/joe/';
const names = ['Open the primary board (HTTPS)', 'Open on the home network'];
const views = [{ width: 1440, height: 900, mobile: false }, { width: 360, height: 844, mobile: true }];

function check(id, name, ok, detail) {
  assert.ok(ok, `${id} ${name} ${JSON.stringify(detail)}`);
}

function traffic(page, from, navigation) {
  assert.deepEqual(page.errors, []);
  const requests = page.requests.slice(from);
  checkBoardRequests(check, requests);
  const { origin } = new URL(navigation);
  for (const { url } of requests) assert.equal(new URL(url).origin, origin);
  return requests;
}

async function checkCard(page, view, navigation, t) {
  await configure(page, view, 'light');
  const from = page.requests.length;
  const url = navigation + '#results';
  await navigate(page, url);
  await waitFor(page, `location.href === ${JSON.stringify(url)} && document.readyState === 'complete' &&
    document.documentElement.dataset.ready === 'private'`);
  await settle(page, 'await document.fonts.ready');
  const card = await page.evaluate(`(() => {
    const gate = document.getElementById('privateGate'), app = document.getElementById('app');
    const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    return {
      gate: !gate.hidden && visible(gate), app: app.hidden && !visible(app), text: gate.innerText,
      heading: gate.querySelector('h1').innerText, explanation: gate.querySelector('p').innerText,
      viewport: [innerWidth, innerHeight], overflow: document.documentElement.scrollWidth > innerWidth,
      focusedBody: document.activeElement === document.body,
      links: [...gate.querySelectorAll('a')].map(a => {
        const box = a.getBoundingClientRect();
        return {
          href: a.href, name: a.innerText, box: box.toJSON(),
          usable: visible(a) && a.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
          noReferrer: a.relList.contains('noreferrer') && a.referrerPolicy === 'no-referrer',
          ping: a.hasAttribute('ping')
        };
      })
    };
  })()`);
  assert.deepEqual(card.viewport, [view.width, view.height]);
  assert.equal(card.overflow, false);
  assert.equal(card.focusedBody, true);
  assert.equal(card.heading, 'Joe lives at home.');
  assert.equal(card.explanation, 'This address does not publish the household paper board or its results.');
  assert.deepEqual(card.links.map(a => a.href), [primary, home]);
  assert.deepEqual(card.links.map(a => a.name), names);
  const { nodes } = await page.s('Accessibility.getFullAXTree');
  assert.deepEqual(nodes.filter(n => !n.ignored && n.role.value === 'link').map(n => n.name.value), names);
  for (const { box, usable, noReferrer, ping } of card.links) {
    assert.ok(usable && noReferrer && !ping);
    assert.ok(box.width >= 44 && box.height >= (view.mobile ? 44 : 34));
    assert.ok(box.left >= 0 && box.right <= view.width && box.top >= 0 && box.bottom <= view.height);
  }
  assert.ok(card.links[0].box.bottom <= card.links[1].box.top);

  for (const [modifiers, href] of [[0, primary], [0, home], [8, primary]]) {
    await press(page, 'Tab', modifiers);
    assert.equal(await page.evaluate('document.activeElement.href'), href);
  }
  await settle(page);
  assert.equal(await page.evaluate('location.href'), url);
  const requests = traffic(page, from, navigation);
  checkBoardPrivacy(check, requests, navigation, card);
  const sizes = card.links.map(({ box }) => `${Math.round(box.width)}×${box.height}`);
  t.diagnostic(`${view.width}×${view.height} · links ${sizes.join(', ')} px · ${requests.length} local GETs, zero board reads`);
}

test('privacy card offers both routes without navigation or board reads and the loopback desk still loads', async t => {
  const board = await startBoard();
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  await board.push(scenario(NOW, { historyFrom: at(NOW, -30), outage: [] }).snapshot);
  browser = await launch({
    hostRules: 'MAP joedesk.example.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    profileParent: process.env.JOED_QA_ROOT || undefined, commandTimeout: 30000,
  });
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  for (const view of views) {
    await checkCard(page, view, `http://joedesk.example.test:${board.port}/joe/?draft=sample-${view.width}&identity=test`, t);
  }

  const from = page.requests.length;
  await load(page, board.url, 'desk', { direct: true });
  assert.ok(await page.evaluate(`document.getElementById('app').checkVisibility() &&
    document.getElementById('privateGate').hidden && document.querySelectorAll('#privateGate a').length === 1`));
  const requests = traffic(page, from, board.url);
  assert.ok(requests.some(r => r.url === board.url + 'state.json'));
});
