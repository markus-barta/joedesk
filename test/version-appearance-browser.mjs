import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun, withDocumentScript } from '../scripts/browser/board-run.mjs';
import { launch } from '../scripts/browser/cdp.mjs';
import { openIsolatedPage } from '../scripts/browser/settings-checks.mjs';
import { configure, load, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

function blockClipboard() {
  const attempts = { writes: [], commands: [] };
  Object.defineProperty(navigator, 'clipboard', { value: {
    async writeText(value) { attempts.writes.push(value); throw new Error('Clipboard blocked'); },
  } });
  Object.defineProperty(document, 'execCommand', { value(command) { attempts.commands.push(command); return false; } });
  window.copyAttempts = attempts;
}

async function press(page, key, modifiers = 0) {
  const input = { key, code: key, windowsVirtualKeyCode: key === 'Tab' ? 9 : 13, modifiers };
  await withCleanup(
    () => page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...input, text: key === 'Enter' ? '\r' : '' }),
    () => page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...input }), 'Version key press and release failed');
}

async function focusVersion(page) {
  await settle(page, `
    const host = document.getElementById('appVersion');
    host.scrollIntoView({ block: 'center' });
    document.getElementById('versionMode').focus({ preventScroll: true });
    window.versionNodes = { host, seconds: host.querySelector('.ss'), status: host.querySelector('[role="status"]') };
  `);
  assert.equal(await page.evaluate('document.activeElement.id'), 'versionMode');
  await press(page, 'Tab', 8); // Shift+Tab
  await waitFor(page, "document.activeElement === window.versionNodes.host && document.activeElement.matches(':focus-visible')");
}

async function changeOS(page, scheme) {
  await page.evaluate(`
    window.osDark = null;
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', event => { window.osDark = event.matches; }, { once: true });
  `);
  await page.s('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' },
  ] });
  await waitFor(page, `window.osDark === ${scheme === 'dark'}`);
  await settle(page);
}

function readVersion(page) {
  return page.evaluate(`(() => {
    const root = document.documentElement, host = document.getElementById('appVersion');
    const seconds = host.querySelector('.ss'), status = host.querySelector('[role="status"]');
    const field = status.querySelector('input'), original = window.versionNodes;
    return {
      theme: root.dataset.theme, palette: getComputedStyle(root).colorScheme, canonical: host.dataset.canonical,
      sameControl: host === original.host && seconds === original.seconds && status === original.status,
      focusVisible: document.activeElement.matches(':focus-visible'),
      focus: document.activeElement === host ? 'appVersion' : document.activeElement === field ? 'field' : document.activeElement.tagName,
      view: host.dataset.versionView, seconds: seconds.textContent, width: seconds.getBoundingClientRect().width,
      state: host.dataset.copyState, message: status.hidden ? null : status.textContent, attempts: window.copyAttempts,
      field: field && { same: field === original.field, value: field.value, start: field.selectionStart, end: field.selectionEnd },
    };
  })()`);
}

test('Settings keeps keyboard reveal and manual copy through OS changes with explicit Light', async t => {
  const { snapshot, history } = scenario(NOW);
  const board = await startBoard({ history });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  await board.push(snapshot);
  board.setNow(at(NOW, 9));
  browser = await launch({ commandTimeout: 30000 });
  for (const viewport of [{ width: 390, height: 844, mobile: true }, { width: 1440, height: 1000, mobile: false }]) {
    await t.test(`${viewport.width}×${viewport.height}`, async () => {
      const page = await openIsolatedPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
      await page.s('Emulation.setFocusEmulationEnabled', { enabled: true });
      await configure(page, viewport, 'light');
      await withDocumentScript(page, `(${blockClipboard})()`, () => load(page, board.url, 'settings', { direct: true }));
      assert.deepEqual(await page.evaluate('[innerWidth, innerHeight]'), [viewport.width, viewport.height]);
      await settle(page, `document.querySelector('#set-appearance [data-themeopt="light"]').click()`);
      await focusVersion(page);
      const canonical = await page.evaluate("window.versionNodes.host.dataset.productVersion.replace(/^v/, '')");
      assert.match(canonical, /^\d{12}\.0\.0$/);
      const revealed = await readVersion(page);
      assert.equal(revealed.theme, 'light');
      assert.equal(revealed.palette, 'light');
      assert.equal(revealed.canonical, canonical);
      assert.ok(revealed.sameControl && revealed.focusVisible);
      assert.equal(revealed.focus, 'appVersion');
      assert.equal(revealed.view, 'revealed');
      assert.equal(revealed.seconds, canonical.slice(10, 12));
      assert.ok(revealed.width > 0);
      assert.deepEqual(revealed.attempts, { writes: [], commands: [] });
      await changeOS(page, 'dark');
      const afterDark = await readVersion(page);

      // Start a separate keyboard interaction so both failures are observable on the old adapter.
      await focusVersion(page);
      await press(page, 'Enter');
      await waitFor(page, `document.querySelector('#appVersion [role="status"] input')`);
      await page.evaluate("window.versionNodes.field = document.querySelector('#appVersion input'); void 0");
      const fallback = await readVersion(page);
      assert.ok(fallback.sameControl);
      assert.equal(fallback.focus, 'field');
      assert.equal(fallback.state, 'error');
      assert.match(fallback.message, /Copy is unavailable.*selected.*keyboard/);
      assert.deepEqual(fallback.field, { same: true, value: canonical, start: 0, end: canonical.length });
      assert.deepEqual(fallback.attempts, { writes: [canonical], commands: ['copy'] });
      await changeOS(page, 'light');
      const afterLight = await readVersion(page);
      assert.deepEqual(page.errors, []);
      assert.deepEqual(page.requests.filter(request => request.method !== 'GET'), []);
      assert.deepEqual({ revealed: afterDark, fallback: afterLight }, { revealed, fallback });
    });
  }
});
