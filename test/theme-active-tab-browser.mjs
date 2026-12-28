import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR } from '../scripts/browser/board.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { startSettingsTest } from '../scripts/browser/settings-run.mjs';
import { configure, functionalWaits, go, load, waitFor, waitForBoard, withCleanup } from '../scripts/browser/shots.mjs';

const phoneView = { width: 390, height: 844, mobile: true };
const desktopView = { width: 1440, height: 844, mobile: false };

async function openSettings(browser, url, view) {
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await configure(page, view, 'light');
  await load(page, url, 'settings', { direct: true });
  assert.deepEqual(await page.evaluate('[innerWidth, innerHeight]'), [view.width, view.height]);
  return page;
}

async function activate(page, selector) {
  await page.s('Page.bringToFront');
  assert.ok(await page.evaluate(`(() => {
    const button = document.querySelector(${JSON.stringify(selector)});
    button.focus();
    return document.activeElement === button;
  })()`), selector);
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  await withCleanup(
    () => page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...enter, text: '\r' }),
    () => page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...enter }), 'Enter press and release failed');
}

async function reopenSettings(page) {
  await page.s('Page.bringToFront');
  await go(page, 'desk');
  assert.equal(await page.evaluate('document.body.dataset.screen'), 'desk');
  await go(page, 'settings');
}

async function checkAppearance(page, mode, { scheme = mode, saved = mode } = {}) {
  const actual = await readAfterPaint(page, "document.getElementById('set-appearance').scrollIntoView({ block: 'center' })", `(() => {
    const root = document.documentElement;
    const buttons = [...document.querySelectorAll('#set-appearance [data-themeopt]')];
    const highlighted = buttons.filter(button => {
      const r = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) &&
        getComputedStyle(button).backgroundColor !== 'rgba(0, 0, 0, 0)';
    });
    return {
      highlighted: highlighted.map(b => b.innerText.trim()),
      pressed: buttons.filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.themeopt),
      applied: root.getAttribute('data-theme'),
      scheme: getComputedStyle(root).colorScheme,
      label: document.getElementById('themeBtn').getAttribute('aria-label'),
      saved: localStorage.getItem('joe-board-theme-v1'),
    };
  })()`);
  assert.deepEqual(actual, {
    highlighted: [mode[0].toUpperCase() + mode.slice(1)], pressed: [mode],
    applied: mode === 'system' ? null : mode, scheme,
    label: `Switch to ${scheme === 'light' ? 'dark' : 'light'} theme`, saved,
  });
}

const boardReads = new Set(['', 'board-settings.json', 'fleet-config.json', 'state.json', 'history.json',
  'history-continuity.json', 'results.json', 'account-history.json', 'market-calendar.json', 'vendor/calver/display.json']);

function expectedRead({ method, url }, origin) {
  const target = new URL(url);
  if (method !== 'GET' || target.origin !== origin) return false;
  if (target.pathname === '/favicon.ico') return true;
  if (!target.pathname.startsWith('/joe/')) return false;
  const file = target.pathname.slice(5).replace(/^v\/[\d.]+\//, '');
  return boardReads.has(file) || /\.(m?js|css)$/.test(file) || /^contracts\/(manifest|[\w-]+\.schema)\.json$/.test(file);
}

test('theme: returning to Appearance keeps this tab’s theme when a second tab saves another choice', async t => {
  const { browser, board, snapshot } = await startSettingsTest(t);
  assert.equal((await board.push(snapshot)).status, 200);
  // Two targets in the same disposable profile share the board's localStorage.
  const phone = await openSettings(browser, board.url, phoneView);
  const desktop = await openSettings(browser, board.url, desktopView);

  await activate(phone, '[data-themeopt="light"]');
  await checkAppearance(phone, 'light');
  await activate(desktop, '[data-themeopt="dark"]');
  await checkAppearance(desktop, 'dark');
  await reopenSettings(phone);
  await checkAppearance(phone, 'light', { saved: 'dark' });
  assert.equal(await desktop.evaluate("localStorage.getItem('joe-board-theme-v1')"), 'dark',
    'rendering Appearance on the phone leaves the desktop preference intact');

  await activate(desktop, '[data-themeopt="system"]');
  await checkAppearance(desktop, 'system', { scheme: 'light' });
  await reopenSettings(phone);
  await checkAppearance(phone, 'light', { saved: 'system' });

  await activate(phone, '#themeBtn');
  await checkAppearance(phone, 'dark');
  await reopenSettings(desktop);
  await checkAppearance(desktop, 'system', { scheme: 'light', saved: 'dark' });
  await configure(desktop, desktopView, 'dark');
  await checkAppearance(desktop, 'system', { scheme: 'dark', saved: 'dark' });
  await activate(desktop, '#themeBtn');
  await checkAppearance(desktop, 'light');
  await reopenSettings(phone);
  await checkAppearance(phone, 'dark', { saved: 'light' });

  // Match the explicit choice to the OS, then reload with a different saved preference.
  await configure(phone, phoneView, 'dark');
  await checkAppearance(phone, 'dark', { saved: 'light' });
  await phone.s('Page.reload');
  await waitFor(phone, "performance.getEntriesByType('navigation')[0]?.type === 'reload'");
  await waitForBoard(phone, board.url, 'settings');
  await checkAppearance(phone, 'light');

  const { origin } = new URL(board.url);
  for (const page of [phone, desktop]) {
    assert.deepEqual(page.errors, []);
    assert.deepEqual(page.leavePrompts, []);
    assert.ok(page.requests.some(r => r.url === board.url + 'state.json'));
    assert.deepEqual(page.requests.filter(r => !expectedRead(r, origin)), []);
  }
});
