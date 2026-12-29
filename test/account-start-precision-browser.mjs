// Standalone Chrome regression on a private loopback paper board.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR } from '../scripts/browser/board.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { startSettingsTest } from '../scripts/browser/settings-run.mjs';
import { configure, functionalWaits, load, waitFor } from '../scripts/browser/shots.mjs';

const views = [{ width: 360, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }];

async function visibleText(page, selector, expected) {
  const node = `document.querySelector('${selector}')`;
  const text = `${node}.innerText.replace(/\\s+/g, ' ').trim()`;
  await waitFor(page, `${node}?.offsetHeight && ${expected}.test(${text})`);
  return page.evaluate(text);
}

async function deskLine(page, view, expected) {
  await page.evaluate("location.hash = '#desk'");
  await waitFor(page, `document.querySelector('[data-desk-disclosure="whole"]')?.offsetHeight`);
  await page.evaluate(`document.querySelector('[data-desk-disclosure="whole"][aria-expanded="false"]')?.click()`);
  return visibleText(page, view.mobile ? '#acctSubN' : '#acctSub', expected);
}

test('a lossy stored Account start hides the whole-account comparison until a valid refresh', async t => {
  const { browser, board, snapshot } = await startSettingsTest(t);
  await board.push(snapshot);
  const file = join(board.dataDir, 'board-settings.json');
  const seed = amount => writeFileSync(file, `{"accountStart":{"amountEur":${amount},"date":"2026-10-12"}}`);
  for (const view of views) await t.test(`${view.width} × ${view.height}`, async t => {
    seed('70368744177664.01');
    const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
    t.after(() => browser.send('Target.closeTarget', { targetId: page.targetId }));
    functionalWaits(page);
    await configure(page, view, 'light');
    await load(page, board.url, 'settings', { direct: true });
    assert.deepEqual(await page.evaluate('[innerWidth, innerHeight]'), [view.width, view.height]);
    const timeOrigin = await page.evaluate('performance.timeOrigin');

    const settings = await visibleText(page, '#set-account', /saved account start is invalid|Account start: €/);
    const desk = await deskLine(page, view, /Account start unreadable|Since start/);
    assert.match(settings, /Not set: the whole account's 'Since start' stays hidden until you set it\./);
    assert.match(settings, /The saved account start is invalid\. Set it again\./);
    assert.doesNotMatch(settings, /Account start: €|2026-10-12/);
    assert.match(desk, /Account start unreadable · set in Settings/);
    assert.doesNotMatch(desk, /Since start/);
    assert.doesNotMatch(settings + desk, /70\.368\.744\.(?:177\.664,02|146\.181,27)/);

    await page.evaluate("location.hash = '#settings/set-account'");
    await waitFor(page, "document.querySelector('#accountStartRetry:enabled')?.offsetHeight");
    const reads = () => page.requests.filter(r => new URL(r.url).pathname === '/joe/board-settings.json').length;
    const before = reads();
    seed('15000.05');
    await page.evaluate("document.getElementById('accountStartRetry').click()");
    const refreshed = await visibleText(page, '#set-account', /Account start: €/);
    assert.ok(reads() > before, 'Refresh account start fetched the setting again');
    assert.match(refreshed, /Account start: € 15\.000,05 on 2026-10-12/);
    assert.doesNotMatch(refreshed, /Not set|invalid/);
    assert.match(await deskLine(page, view, /Since start/), view.mobile
      ? /^Since start \+€ 16\.482,70/
      : /^Since start \(€ 15\.000,05 on 12 Oct 2026\): \+€ 16\.482,70/);
    assert.equal(await page.evaluate('performance.timeOrigin'), timeOrigin, 'same document after refresh');
    assert.ok(page.requests.every(r => r.method === 'GET'), 'only browser reads');
    assert.equal(page.errors.length, 0);
  });
});
