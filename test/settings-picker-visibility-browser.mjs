import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, at } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { fleetSettingsControls, openIsolatedPage } from '../scripts/browser/settings-checks.mjs';
import { designActions } from '../scripts/browser/settings-fixtures.mjs';
import { controlCentre, settingsPng, startSettingsTest } from '../scripts/browser/settings-run.mjs';
import { configure, navigate, setViewport, waitFor, waitForBoard } from '../scripts/browser/shots.mjs';

const wake = 'cadence.wakeWindows', busy = 'desks.maxBusyDesks';
const extra = 'mac.knobs.syncMode';
const keys = [
  busy, 'desks.stage0.capEur', 'quota.grok.reservePct', 'quota.codex.reservePct',
  'quota.behavior.green', 'quota.behavior.amber', 'quota.behavior.red', 'cadence.timeZone',
  'cadence.usOpenArm', 'cadence.deskWatch', 'cadence.darwin', 'cadence.quotaGovernor',
  'mac.shared.configPath', 'mac.shared.docsPath', 'amy.routines.morning', 'amy.routines.review',
  'amy.routines.close', wake,
];
const refresh = "await window.__joedesk.refresh('actions')";
const storage = 'JSON.stringify([localStorage, sessionStorage])';

async function key(page, name) {
  const params = { key: name, code: name, windowsVirtualKeyCode: { Tab: 9, Enter: 13, Escape: 27 }[name] };
  await page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...params, text: name === 'Enter' ? '\r' : '' });
  await page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
}

async function tap(page, selector) {
  const point = await controlCentre(page, selector, false);
  await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function sections(page, screen, shot) {
  const trigger = '.screen.on .set-jump';
  await tap(page, trigger);
  const covered = await readAfterPaint(page, '', `(() => {
    const nav = document.querySelector('.screen.on .set-nav'), list = nav.querySelector('.set-links');
    const r = list.getBoundingClientRect(), backing = getComputedStyle(nav, '::before');
    return r.height > 0 && r.top === nav.getBoundingClientRect().bottom && list.scrollWidth <= list.clientWidth &&
      backing.backgroundColor === getComputedStyle(nav).backgroundColor && !(${fleetSettingsControls})(nav).length &&
      [r.left + 1, r.right - 1].every(x => nav.contains(document.elementFromPoint(x, r.top + 1)));
  })()`);
  assert.ok(covered, `${screen} corners and links`);
  await shot(screen);
  await tap(page, screen === 'settings' ? '.screen.on h1' : '#logCount');
  assert.ok(await page.evaluate("document.querySelector('.screen.on .set-links').hidden"));
  await tap(page, trigger);
  await key(page, 'Tab');
  assert.ok(await page.evaluate(`(() => {
    const a = document.activeElement, r = a.getBoundingClientRect(), box = a.parentElement.getBoundingClientRect();
    return a.matches('.set-links a:focus-visible') && r.height >= 44 && r.top - 4 >= box.top &&
      r.bottom + 4 <= box.bottom && r.left - 4 >= box.left && r.right + 4 <= box.right;
  })()`));
  await key(page, 'Escape');
  assert.ok(await page.evaluate(`document.activeElement.matches('${trigger}[aria-expanded="false"]')`));
}

// Measure the real clip, including partial rows in multi-column grids.
function measure(controls) {
  const $ = sel => document.querySelector(sel);
  const options = $('#logSettings'), toggle = $('#logSetting'), focus = document.activeElement;
  const buttons = [...options.children], box = options.getBoundingClientRect();
  const rect = el => el.getBoundingClientRect();
  const visible = el => Math.max(0, Math.min(rect(el).bottom, box.bottom) - Math.max(rect(el).top, box.top));
  const rows = buttons.filter((b, i) => !i || rect(b).top !== rect(buttons[i - 1]).top);
  const current = options.querySelector('[aria-current=true]');
  const fits = el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1;
  const r = rect(focus), style = getComputedStyle(focus);
  const ring = style.outlineStyle === 'none' ? 0 : parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
  const nav = $('.screen.on .set-nav'), bar = rect($('.bottom-nav'));
  const top = !nav.contains(focus) && rect(nav.querySelector('button')).height ? rect(nav).bottom : rect($('header.top')).bottom;
  return {
    viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
    safe: !controls($('#scr-system')).length && !$('#scr-system form, #scr-system [contenteditable]'),
    fits: document.documentElement.scrollWidth <= innerWidth && options.scrollWidth <= options.clientWidth &&
      (options.hidden || (box.top >= top && box.bottom <= (bar.height ? bar.top : innerHeight))) &&
      [toggle, ...buttons].every(b => fits(b) && b.type === 'button' && rect(b).width >= 44 && rect(b).height >= 44),
    focus: focus.dataset.logSetting ?? focus.id, ring, y: scrollY,
    clear: r.top - ring >= top && r.bottom + ring <= (bar.height ? bar.top : innerHeight) &&
      focus.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) &&
      (!options.contains(focus) || (r.top - ring >= box.top && r.bottom + ring <= box.bottom &&
        r.left - ring >= box.left && r.right + ring <= box.left + options.clientWidth + 0.5)),
    open: toggle.getAttribute('aria-expanded'), shown: box.height > 0,
    label: $('#logSettingLabel').innerText, setting: $('#logSettingName').innerText, count: $('#logCount').innerText,
    closed: [toggle.offsetLeft, toggle.offsetTop, $('#log').offsetTop],
    keys: buttons.map(b => b.dataset.logSetting), columns: buttons.filter(b => rect(b).top === rect(buttons[0]).top).length,
    height: box.height, content: options.scrollHeight, scroll: options.scrollTop,
    rows: rows.map(b => [visible(b), rect(b).height]),
    active: current && [current.dataset.logSetting, visible(current), rect(current).height, current.classList.contains('primary') &&
      getComputedStyle(current).backgroundColor !== getComputedStyle(toggle).backgroundColor],
  };
}

async function inspect(page, action = '', y) {
  const s = await readAfterPaint(page, action, `(${measure})(${fleetSettingsControls})`);
  assert.ok(s.safe && s.fits && s.clear, JSON.stringify(s));
  assert.equal(s.shown, s.open === 'true');
  if (y != null) assert.equal(s.y, y, 'only the list scrolls');
  return s;
}

function cue(s) {
  assert.ok(s.content > s.height && s.scroll === 0);
  const shown = s.rows.filter(([px]) => px > 0);
  assert.ok(shown.length > 1 && shown.slice(0, -1).every(([px, h]) => px === h));
  const [px, h] = shown.at(-1);
  assert.ok(px >= 10 && px <= h * 0.6, `partial row: ${px} of ${h} px`);
  return `${shown.length - 1} full rows + ${px}/${h} px`;
}

test('System reveals long setting choices and both phone Sections pickers cover their top corners', async t => {
  const { browser, board, snapshot } = await startSettingsTest(t);
  const [sent] = designActions();
  // Only the test process updates this disposable board's actions.
  const seed = (names, length = 36) => {
    const entries = Array.from({ length }, (_, i) => ({
      ...sent, id: `fa-${i}-aaaaaaaa`, actor: `reader${i}`, at: at(NOW, i - length), changedKeys: [names[i % names.length]],
    }));
    writeFileSync(join(board.dataDir, 'fleet-config-actions.json'),
      JSON.stringify({ schema: 'inspr.joe.fleet-config.actions.v1', entries }));
  };
  await board.push(snapshot);
  const page = await openIsolatedPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  for (const [width, height] of [[390, 844], [430, 932], [360, 800], [1024, 768], [1440, 900]]) {
    for (const theme of ['light', 'dark']) {
      const mobile = width < 700;
      const shot = async name => {
        if (!process.env.JOED_QA_DIR) return;
        mkdirSync(process.env.JOED_QA_DIR, { recursive: true });
        writeFileSync(join(process.env.JOED_QA_DIR, `picker-${width}-${theme}-${name}.png`), await settingsPng(page));
      };
      const activate = sel => mobile ? tap(page, sel) : key(page, 'Enter');
      seed(keys);
      await configure(page, { width, height, mobile }, theme);
      await navigate(page, board.url + '#settings');
      await waitForBoard(page, board.url, 'settings');
      const before = await page.evaluate(storage);
      if (mobile) await sections(page, 'settings', shot);
      await page.evaluate("location.hash = '#system/set-log'");
      await waitFor(page, "document.querySelectorAll('#log li').length === 36 && document.activeElement.id === 'h-log'");
      if (mobile) await sections(page, 'system', shot);
      else for (let i = 0; i < 5; i++) await key(page, 'Tab');
      const initial = await inspect(page, 'await document.fonts.ready');
      assert.deepEqual(initial.viewport, [width, height, theme]);
      assert.deepEqual([initial.label, initial.setting, initial.open, initial.count], ['Setting', 'All settings', 'false', 'Showing 36 of 36.']);
      const view = action => inspect(page, action, initial.y);
      const open = async () => {
        await activate('#logSetting');
        const s = await view();
        assert.equal(s.focus, 'logSetting');
        assert.ok(s.shown && (mobile || s.ring));
        return s;
      };
      const tab = async expected => {
        await key(page, 'Tab');
        const s = await view();
        assert.equal(s.focus, expected);
        assert.ok(s.ring);
        return s;
      };

      const first = await open();
      assert.equal(first.columns, mobile ? 1 : 3);
      assert.equal(first.keys.length, keys.length + 1);
      assert.deepEqual([first.keys[0], first.keys.at(-1)], ['', wake]);
      assert.deepEqual(first.active, ['', 44, 44, true]);
      const preview = cue(first);
      await shot('first');
      if (mobile) {
        const { x, y } = await controlCentre(page, '#logSettings', false);
        for (const dy of [60, 30, 0, -30, -60]) {
          await page.s('Input.dispatchTouchEvent', { type: dy === 60 ? 'touchStart' : 'touchMove', touchPoints: [{ x, y: y + dy }] });
        }
        assert.ok((await view()).scroll > 0, 'swipe scrolls inside the list');
        await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.evaluate("document.getElementById('logSettings').scrollTop = document.getElementById('logSettings').scrollHeight");
      } else {
        for (const name of first.keys) await tab(name);
      }
      const end = await view();
      assert.deepEqual(end.rows.at(-1), [44, 44]);
      assert.equal(end.scroll + end.height, end.content);
      await activate(`[data-log-setting="${wake}"]`);
      const picked = await view();
      assert.deepEqual([picked.focus, picked.setting, picked.count], ['logSetting', 'When desks may wake', 'Showing 2 of 36. Choose All settings to clear.']);
      assert.deepEqual(picked.closed, initial.closed);
      const reopened = await open();
      assert.deepEqual(reopened.keys, first.keys);
      assert.deepEqual(reopened.active, [wake, 44, 44, true]);
      t.diagnostic(`${width}×${height} ${theme} · ${first.columns} col · ${preview} · reopened ${reopened.active[1]} px at ${reopened.scroll}/${end.scroll}`);
      await shot('reopen');

      // Browse away from the selection. Neither a repeat read nor a changed
      // list should take the opener's focus or undo that scroll.
      const browsing = await view("document.getElementById('logSettings').scrollTop /= 2");
      assert.ok(browsing.scroll > 0 && browsing.scroll < reopened.scroll);
      assert.equal((await view(refresh)).scroll, browsing.scroll);
      seed([...keys, extra]);
      const updated = await view(refresh);
      assert.deepEqual([updated.focus, updated.scroll], ['logSetting', browsing.scroll]);
      assert.ok(updated.keys.includes(extra), JSON.stringify(updated));
      const all = await tab('');
      assert.equal(all.scroll, 0);
      cue(all);
      if (width === 360) {
        // A larger text preference makes a real label span two lines.
        await page.evaluate(`document.querySelector('[data-log-setting="cadence.quotaGovernor"]').style.fontSize = '30px'`);
        await setViewport(page, { width, height: height + 40, mobile });
        const wrapped = await view();
        assert.ok(wrapped.rows.some(([, h]) => h > 44), 'long name wraps');
        cue(wrapped);
        await tab(busy);
        await tab('cadence.quotaGovernor');
        await shot('wrapped');
        await setViewport(page, { width, height, mobile });
      }
      await key(page, 'Escape');
      const closed = await view();
      assert.deepEqual([closed.focus, closed.shown, closed.setting], ['logSetting', false, picked.setting]);

      // Restore focus when the key moves below the fold. A missing key stays clearable.
      seed([busy, wake]);
      await view(refresh);
      const short = await open();
      assert.deepEqual(short.keys, ['', busy, wake]);
      assert.ok(short.content === short.height && short.scroll === 0 && short.rows.every(([px, h]) => px === h));
      await shot('short');
      for (const name of short.keys) await tab(name);
      seed(keys);
      const rebuilt = await view(refresh);
      assert.equal(rebuilt.focus, wake);
      assert.ok(rebuilt.ring && rebuilt.scroll > 0);
      assert.deepEqual(rebuilt.active, [wake, 44, 44, true]);
      seed([busy]);
      const gone = await view(refresh);
      assert.deepEqual([gone.focus, gone.setting, gone.active, gone.scroll], ['logSetting', picked.setting, null, 0]);
      assert.equal(gone.count, 'Showing 0 of 36. No matches. Choose All settings to clear.');
      await key(page, 'Escape');
      assert.deepEqual((await open()).keys, ['', busy]);
      await tab('');
      await activate('[data-log-setting=""]');
      const reset = await view();
      assert.deepEqual([reset.focus, reset.setting, reset.count, reset.closed], ['logSetting', 'All settings', initial.count, initial.closed]);
      await open();
      await tab('');
      seed([busy], 20);
      assert.deepEqual(await readAfterPaint(page, refresh,
        "[!!document.getElementById('logFilter'), document.activeElement.id, scrollY]"), [false, 'h-log', initial.y]);
      assert.equal(await page.evaluate(storage), before);
      assert.equal(page.routing.errors, 0);
      assert.deepEqual(page.errors, []);
      assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || new URL(r.url).origin !== new URL(board.url).origin), []);
      await navigate(page, 'about:blank');
    }
  }
});
