import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, at } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { fleetSettingsControls, openIsolatedPage, signOutSettings } from '../scripts/browser/settings-checks.mjs';
import { designActions } from '../scripts/browser/settings-fixtures.mjs';
import { controlCentre, settingsPng, startSettingsTest } from '../scripts/browser/settings-run.mjs';
import { configure, navigate, waitFor, waitForBoard } from '../scripts/browser/shots.mjs';

const busy = 'desks.maxBusyDesks', wake = 'cadence.wakeWindows', long = 'quota.behavior.green';
const refresh = "await window.__joedesk.refresh('actions')";
const contents = "document.getElementById('set-log').innerHTML";
const unchanged = `JSON.stringify([location.href, localStorage, sessionStorage,
  document.getElementById('srcFacts').innerHTML, document.getElementById('editbar').innerHTML])`;

async function key(page, name, shift = false) {
  const input = { key: name, code: name, windowsVirtualKeyCode: { Tab: 9, Enter: 13, Escape: 27 }[name], modifiers: shift ? 8 : 0 };
  await page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...input, text: name === 'Enter' ? '\r' : '' });
  await page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...input });
}

async function activate(page, mobile, selector, tabs) {
  if (mobile) {
    const point = await controlCentre(page, selector, false);
    await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    for (let i = 0; i < Math.abs(tabs); i++) await key(page, 'Tab', tabs < 0);
    assert.ok(await page.evaluate(`document.activeElement.matches(${JSON.stringify(selector)}) &&
      getComputedStyle(document.activeElement).outlineStyle !== 'none'`), `visible keyboard focus on ${selector}`);
    await key(page, 'Enter');
  }
}

async function inspect(page, action = '') {
  const view = await readAfterPaint(page, action, `(() => {
    const $ = sel => document.querySelector(sel);
    const list = $('#log'), toggle = $('#logSetting'), options = $('#logSettings');
    const rows = [...list.querySelectorAll('li[data-outcome]')];
    const controls = [...document.querySelectorAll('#logFilter button')].filter(b => b.getClientRects().length);
    const targets = controls.every(b => {
      const r = b.getBoundingClientRect();
      return b.type === 'button' && r.width >= 44 && r.height >= 44 &&
        b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    });
    const fits = node => {
      const box = node.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && node.scrollWidth <= node.clientWidth + 1 &&
        node.scrollHeight <= node.clientHeight + 1;
    };
    const box = list.getBoundingClientRect(), wanted = list.querySelector('[data-log-key="${wake}"]');
    return {
      safe: !(${fleetSettingsControls})(document.querySelector('#scr-system')).length &&
        !$('#scr-system form, #scr-system [contenteditable]'),
      targets, fits: document.documentElement.scrollWidth <= innerWidth &&
        [list, ...rows, ...controls, ...document.querySelectorAll('#logFilter, #logCount, #logSettingName, #log .keys')].every(fits),
      viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
      buttonPosition: toggle && [toggle.offsetLeft, toggle.offsetTop], listTop: list.offsetTop,
      open: toggle?.getAttribute('aria-expanded'), visible: !!options?.getClientRects().length,
      setting: $('#logSettingName')?.innerText, label: $('#logSettingLabel')?.innerText,
      names: controls.filter(b => b.hasAttribute('data-log-setting')).map(b => b.innerText),
      outcome: $('[data-log-outcome][aria-pressed="true"]')?.innerText,
      count: $('#logCount')?.innerText, notice: $('#log .log-empty')?.innerText,
      focus: document.activeElement.id, scroll: scrollY, rows: rows.length,
      height: box.height, offset: wanted && wanted.getBoundingClientRect().top - box.top,
      last: rows.at(-1)?.innerText.replace(/\\s+/g, ' '), firstVisible: rows[0]?.getBoundingClientRect().bottom <= innerHeight,
    };
  })()`);
  assert.ok(view.safe && view.fits && view.targets, JSON.stringify(view));
  assert.equal(view.visible, view.open === 'true');
  return view;
}

test('System narrows 200 sends by setting on touch and keyboard without writes or edits', async t => {
  const { browser, board, snapshot } = await startSettingsTest(t);
  const [sent] = designActions();
  const entries = Array.from({ length: 200 }, (_, i) => ({
    ...sent, id: `fa-${i}-aaaaaaaa`, actor: `reader${i}`, at: at(NOW, i - 200), changedKeys: [i ? busy : wake],
  }));
  // Only this test process changes the disposable actions file.
  const seed = rows => writeFileSync(join(board.dataDir, 'fleet-config-actions.json'),
    JSON.stringify({ schema: 'inspr.joe.fleet-config.actions.v1', entries: rows }));
  await board.push(snapshot);
  const page = await openIsolatedPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  await page.s('Page.addScriptToEvaluateOnNewDocument', { source: 'window.elapsedMs = 0; performance.now = () => window.elapsedMs;' });
  for (const [width, height] of [[390, 844], [360, 800], [430, 932], [900, 768], [1024, 768], [1440, 900]]) {
    const mobile = width < 500;
    const press = (selector, tabs) => activate(page, mobile, selector, tabs);
    const setting = (key, tabs) => press(`[data-log-setting="${key}"]`, tabs);
    const outcome = (name, tabs) => press(`[data-log-outcome="${name}"]`, tabs);
    for (const theme of ['light', 'dark']) {
      const shot = async name => {
        if (process.env.JOED_QA_DIR) writeFileSync(join(process.env.JOED_QA_DIR, `log-${width}-${theme}-${name}.png`), await settingsPng(page));
      };
      seed(entries);
      await configure(page, { width, height, mobile }, theme);
      await navigate(page, board.url + '#settings');
      await waitForBoard(page, board.url, 'settings');
      await page.evaluate("location.hash = '#system/set-log'");
      await waitFor(page, "document.querySelectorAll('#log li').length === 200 && document.activeElement.id === 'h-log'");
      const initial = await inspect(page, 'await document.fonts.ready');
      assert.deepEqual(initial.viewport, [width, height, theme]);
      assert.deepEqual([initial.label, initial.setting, initial.open, initial.count], ['Setting', 'All settings', 'false', 'Showing 200 of 200.']);
      const before = await page.evaluate(unchanged), requests = page.requests.length;
      await outcome('success', 2);
      const sentOnly = await inspect(page);
      assert.equal(sentOnly.count, 'Showing 200 of 200. Choose All to clear.');
      assert.equal(sentOnly.rows, 200);
      assert.match(sentOnly.last, /reader0 .*When desks may wake/);
      assert.ok(sentOnly.offset > height);
      await shot('sent');
      await press('#logSetting', 3);
      const options = await inspect(page);
      assert.deepEqual(options.names, ['All settings', 'Busy desks at once', 'When desks may wake']);
      if (!mobile) {
        await key(page, 'Tab');
        await key(page, 'Escape');
        assert.equal((await inspect(page)).open, 'false');
        await press('#logSetting', 0);
      }
      await setting(wake, 3);
      const one = await inspect(page);
      assert.deepEqual([one.outcome, one.setting, one.open, one.focus], ['Sent', 'When desks may wake', 'false', 'logSetting']);
      assert.equal(one.rows, 1);
      assert.equal(one.last, sentOnly.last);
      assert.match(one.count, /^Showing 1 of 200\./);
      assert.ok(one.firstVisible && one.scroll === sentOnly.scroll);
      t.diagnostic(`${width}×${height} ${theme} · rows ${sentOnly.height} → ${one.height} px · name offset ${sentOnly.offset} → ${one.offset} px`);
      await shot('one');
      await outcome('failure', -2);
      const miss = await inspect(page);
      assert.equal(miss.rows, 0);
      assert.match(miss.count, /Showing 0 of 200\. No matches\..*All .*All settings/);
      await shot('miss');
      await outcome('all', -2);
      assert.equal((await inspect(page)).rows, 1);
      await press('#logSetting', 4);
      assert.equal((await inspect(page)).names[0], 'All settings');
      await setting('', 1);
      const reset = await inspect(page);
      assert.deepEqual([reset.rows, reset.setting, reset.focus], [200, 'All settings', 'logSetting']);
      await press('#logSetting', 0);
      assert.deepEqual((await inspect(page)).names, options.names);
      await setting(wake, 3);
      assert.equal((await inspect(page)).rows, 1);
      assert.equal(await page.evaluate(unchanged), before);
      assert.deepEqual(page.requests.slice(requests), []);

      await page.evaluate('window.logFocus = document.activeElement');
      await page.s('Network.setBlockedURLs', { urls: ['*actions*'] });
      try {
        const stale = await inspect(page, refresh);
        assert.match(stale.notice, /showing the last good log/);
        assert.equal(stale.rows, 1);
      } finally {
        await page.s('Network.setBlockedURLs', { urls: [] });
      }
      await shot('stale');
      await press('#logSetting', 0);
      if (!mobile) {
        for (let i = 0; i < 3; i++) await key(page, 'Tab');
        seed([{ ...entries[0], changedKeys: [wake, long] }, ...entries.slice(1)]);
        const recovered = await inspect(page, refresh);
        assert.equal(recovered.rows, 1);
        assert.equal(recovered.notice, undefined);
        assert.equal(await page.evaluate('document.activeElement.dataset.logSetting'), wake);
      }
      seed([...entries.slice(1), { ...entries[0], changedKeys: [long, 'mac.shared.docsPath'] }]);
      const changed = await inspect(page, refresh);
      assert.ok(await page.evaluate('window.logFocus === document.activeElement'));
      assert.equal(changed.notice, undefined);
      assert.equal(changed.setting, 'When desks may wake');
      assert.match(changed.count, /Showing 0 of 200\. No matches/);
      assert.deepEqual(changed.names, ['All settings', 'Busy desks at once', 'Old documentation folder', 'When capacity is plentiful']);
      await shot('options');
      await setting(long, 4);
      const picked = await inspect(page);
      assert.equal(picked.setting, 'When capacity is plentiful');
      assert.deepEqual(picked.buttonPosition, initial.buttonPosition);
      assert.equal(picked.listTop, initial.listTop);
      assert.match(picked.last, /When capacity is plentiful, Old documentation folder/);
      await shot('long');
      seed(entries.slice(1, 21));
      const short = await inspect(page, refresh);
      assert.equal(short.focus, 'logSetting');
      assert.match(short.count, /Showing 0 of 20\. No matches/);
      await press('#logSetting', 0);
      assert.deepEqual((await inspect(page)).names, ['All settings', 'Busy desks at once']);
      await setting('', 1);
      const plain = await inspect(page);
      assert.deepEqual([plain.focus, plain.rows], ['h-log', 20]);
      assert.ok(await page.evaluate("!document.getElementById('logFilter')"));
      await shot('short');

      seed(entries);
      await inspect(page, refresh);
      await press('#logSetting', 5);
      await inspect(page);
      await signOutSettings(browser, page);
      await waitFor(page, "document.querySelector('#app[inert] #set-log .sec-head[data-frozen]') && !document.getElementById('signedOutBanner').hidden");
      const frozen = await page.evaluate(contents);
      assert.equal(await readAfterPaint(page, `
        document.querySelector('[data-log-setting="${wake}"]').click();
        document.getElementById('logSetting').click();
        document.getElementById('logSetting').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`, contents), frozen);
      assert.deepEqual(page.errors, []);
      assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || new URL(r.url).origin !== new URL(board.url).origin), []);
      await navigate(page, 'about:blank');
    }
  }
});
