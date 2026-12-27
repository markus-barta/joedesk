import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, at } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { openSettingsCases, readSettingsCases, signOutSettings } from '../scripts/browser/settings-checks.mjs';
import { designActions } from '../scripts/browser/settings-fixtures.mjs';
import { controlCentre, startSettingsTest } from '../scripts/browser/settings-run.mjs';
import { waitFor } from '../scripts/browser/shots.mjs';

async function key(page, name, shift = false) {
  const input = { key: name, code: name, windowsVirtualKeyCode: name === 'Tab' ? 9 : 13, modifiers: shift ? 8 : 0 };
  await page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...input, text: name === 'Enter' ? '\r' : '' });
  await page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...input });
}

async function readLog(page, action = '') {
  const view = await readAfterPaint(page, action, `(() => {
    const list = document.getElementById('log'), filter = list.previousElementSibling;
    const group = filter.querySelector('[role="group"]'), buttons = [...group.querySelectorAll('button')];
    const active = document.activeElement;
    const fits = node => {
      const box = node.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && node.scrollWidth <= node.clientWidth + 1;
    };
    return {
      label: document.getElementById(group.getAttribute('aria-labelledby')).innerText,
      buttons: buttons.map(b => b.innerText),
      pressed: buttons.filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.innerText),
      count: filter.querySelector('[role="status"]').innerText,
      rows: [...list.querySelectorAll('li')].map(li => [li.dataset.outcome, li.querySelector('.keys').textContent.split(/\\s/)[0]]),
      conflict: list.querySelector('[data-outcome="failure"]')?.innerText.replace(/\\s+/g, ' '),
      focus: active.id || active.innerText, ring: getComputedStyle(active).outlineStyle !== 'none',
      fits: document.documentElement.scrollWidth <= innerWidth && [filter, group, ...filter.querySelectorAll('strong, span, button'),
        list, ...list.querySelectorAll('li')].every(fits),
      targets: buttons.every(b => {
        const r = b.getBoundingClientRect();
        return b.type === 'button' && b.getAttribute('aria-controls') === 'log' && r.width >= 44 && r.height >= 44 &&
          document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b;
      }),
    };
  })()`);
  assert.equal(view.label, 'Send outcome');
  assert.deepEqual(view.buttons, ['All', 'Sent', 'Not sent', 'Pending']);
  assert.ok(view.fits && view.targets, 'log fits and every button has a reachable 44 px target');
  return view;
}

test('System finds a single buried conflict by keyboard and keeps the selected outcome through reads', { concurrency: 6 }, async t => {
  const { browser, board, snapshot } = await startSettingsTest(t);
  const [sent, , conflict] = designActions();
  const action = (entry, i) => ({ ...entry, id: `fa-${i}-aaaaaaaa`, actor: `reader${i}`, at: at(NOW, i - 200) });
  const entries = Array.from({ length: 200 }, (_, i) => action(i === 77 ? conflict : sent, i));
  // Only the test changes this disposable loopback store. All six pages
  // finish reading each version before the next synthetic entry arrives.
  const seed = entries => writeFileSync(join(board.dataDir, 'fleet-config-actions.json'),
    JSON.stringify({ schema: 'inspr.joe.fleet-config.actions.v1', entries }));
  seed(entries);
  await board.push(snapshot);
  const cases = await openSettingsCases(browser, board.url, { 'x-auth-request-user': ACTOR }, [
    { width: 360, height: 800, mobile: true }, { width: 390, height: 844, mobile: true },
    { width: 1440, height: 900, mobile: false },
  ]);
  const ordered = entries.toReversed().map(e => [e.outcome, e.actor]);
  const unchanged = page => page.evaluate(`JSON.stringify([location.href, localStorage, sessionStorage,
    document.getElementById('srcFacts').innerHTML, document.getElementById('editbar').innerHTML])`);
  await readSettingsCases(cases, async ({ page }) => {
    await page.evaluate("location.hash = '#system/set-log'");
    await waitFor(page, "document.querySelectorAll('#log li').length === 200");
    const all = await readLog(page);
    assert.equal(all.focus, 'h-log');
    assert.deepEqual(all.pressed, ['All']);
    assert.equal(all.count, 'Showing 200 of 200.');
    assert.deepEqual(all.rows, ordered);
    assert.deepEqual(all.rows[122], ['failure', 'reader77']);
    const before = await unchanged(page), requests = page.requests.length;
    await key(page, 'Tab');
    await key(page, 'Tab');
    await key(page, 'Enter');
    const sentOnly = await readLog(page);
    assert.deepEqual(sentOnly.pressed, ['Sent']);
    assert.equal(sentOnly.count, 'Showing 199 of 200. Choose All to clear.');
    assert.deepEqual(sentOnly.rows, ordered.filter(([outcome]) => outcome === 'success'));
    await key(page, 'Tab');
    await key(page, 'Enter');
    const only = await readLog(page);
    assert.deepEqual(only.pressed, ['Not sent']);
    assert.equal(only.focus, 'Not sent');
    assert.ok(only.ring);
    assert.equal(only.count, 'Showing 1 of 200. Choose All to clear.');
    assert.deepEqual(only.rows, [all.rows[122]]);
    assert.equal(only.conflict, all.conflict);
    assert.match(only.conflict, /Version 11 · not changed reader77 · the version had changed · Busy desks at once/);
    await page.evaluate('window.logButton = document.activeElement; window.elapsedMs = 11000');
    await waitFor(page, `document.querySelector('[data-age="rt.data"]').innerText.replace(/\\s+/g, ' ') === '11 s old'`);
    assert.deepEqual(await readLog(page), only);
    assert.equal(await unchanged(page), before);
    assert.deepEqual(page.requests.slice(requests), []);
  });

  const refresh = "await window.__joedesk.refresh('actions')";
  seed([...entries.slice(1), action(conflict, 200)]);
  await readSettingsCases(cases, async ({ page }) => {
    const next = await readLog(page, refresh);
    assert.ok(await page.evaluate('window.logButton === document.activeElement'));
    assert.deepEqual(next.rows, [['failure', 'reader200'], ['failure', 'reader77']]);
    assert.equal(next.count, 'Showing 2 of 200. Choose All to clear.');
    const requests = page.requests.length;
    await key(page, 'Tab');
    await key(page, 'Enter');
    const empty = await readLog(page);
    assert.deepEqual(empty.pressed, ['Pending']);
    assert.deepEqual(empty.rows, []);
    assert.equal(empty.count, 'Showing 0 of 200. No matches. Choose All to clear.');
    assert.deepEqual(page.requests.slice(requests), []);
  });

  seed(entries.slice(70, 90));
  await readSettingsCases(cases, async ({ page, viewport }) => {
    const short = await readLog(page, refresh);
    assert.equal(short.focus, 'Pending');
    assert.equal(short.count, 'Showing 0 of 20. No matches. Choose All to clear.');
    const requests = page.requests.length;
    if (viewport.mobile) {
      const point = await controlCentre(page, '[data-log-outcome="all"]');
      await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      for (let i = 0; i < 3; i++) await key(page, 'Tab', true);
      await key(page, 'Enter');
    }
    await waitFor(page, "document.querySelectorAll('#log li').length === 20 && !document.getElementById('logFilter')");
    assert.equal(await page.evaluate('document.activeElement.id'), 'h-log');
    assert.deepEqual(page.requests.slice(requests), []);
  });

  seed(entries);
  await Promise.all(cases.map(({ page, name }) => t.test(name, async () => {
    const restored = await readLog(page, refresh);
    assert.deepEqual(restored.rows, ordered);
    assert.deepEqual(restored.pressed, ['All']);
    await page.evaluate("document.querySelector('[data-log-outcome=failure]').click(); location.hash = '#settings'");
    await waitFor(page, "document.body.dataset.screen === 'settings'");
    await page.evaluate("document.querySelector('[data-log-outcome=all]').click(); location.hash = '#system/set-log'");
    await waitFor(page, "document.activeElement.id === 'h-log'");
    const back = await readLog(page);
    assert.deepEqual(back.rows, [['failure', 'reader77']]);
    assert.deepEqual(back.pressed, ['Not sent']);

    const contents = "document.getElementById('logFilter').outerHTML + document.getElementById('log').outerHTML";
    const last = await page.evaluate(contents);
    await signOutSettings(browser, page);
    await waitFor(page, "document.querySelector('#app[inert] #set-log .sec-head[data-frozen]') && !document.getElementById('signedOutBanner').hidden");
    assert.equal(await readAfterPaint(page, `
      document.querySelector('[data-log-outcome=all]').click();
      window.elapsedMs += 60000; window.dispatchEvent(new Event('resize'))`, contents), last);

    await page.s('Page.reload', { ignoreCache: true });
    await waitFor(page, "document.querySelectorAll('#log li').length === 200 && document.documentElement.dataset.ready === '1'");
    const fresh = await readLog(page, "await document.fonts.ready; document.getElementById('set-log').scrollIntoView()");
    assert.deepEqual(fresh.pressed, ['All']);
    assert.deepEqual(fresh.rows, ordered);
    assert.deepEqual(page.errors, []);
    assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || new URL(r.url).origin !== new URL(board.url).origin), []);
  })));
});
