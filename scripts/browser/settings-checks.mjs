import assert from 'node:assert/strict';
import { openPage } from './cdp.mjs';
import { THEMES, configure, functionalWaits, load } from './shots.mjs';

// The old section ids stay valid on both pages.
export const SETTINGS_SECTION_IDS = Object.freeze([
  'set-mode', 'set-account', 'set-desks', 'set-quota', 'set-cadence', 'set-amy', 'set-appearance',
]);
export const SYSTEM_SECTION_IDS = Object.freeze([
  'set-runtime', 'set-tools', 'set-secrets', 'set-mac', 'set-how', 'set-source', 'set-log', 'set-about',
]);

export const PHONE_SETTINGS_NOTE = 'Account start and appearance can be changed here. Change fleet settings on a larger screen.';

// Serialized into the browser. A Fleet Config outage must leave no fleet
// editing controls, even hidden ones. Account start has independent storage
// and its own reviewed form, so those controls are outside this assertion.
export function fleetSettingsControls(root) {
  return [...root.querySelectorAll('input, select, textarea, [role="switch"], [data-bump], .tog, [data-wwdel], #wwAdd')]
    .filter(control => !control.closest('#set-account'));
}

// All readers must finish the current snapshot before the next push or
// teardown, including when a sibling page fails during setup or refresh.
export async function readSettingsCases(cases, read) {
  const results = await Promise.allSettled(cases.map(async entry => read(entry)));
  const failures = results.flatMap((result, i) => result.status === 'rejected'
    ? [new Error(`${cases[i].name}: ${result.reason?.message ?? result.reason}`, { cause: result.reason })] : []);
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, 'Settings reads failed');
  return results.map(result => result.value);
}

// One private context per concurrent reader keeps storage independent and
// gives each page a foreground window. Chrome throttles background frames
// even with focus emulation. The suite's browser owns all of the contexts.
export async function openIsolatedPage(browser, options) {
  const { browserContextId } = await browser.send('Target.createBrowserContext');
  const page = await openPage({
    ...browser,
    send(method, params, session) {
      return browser.send(method, method === 'Target.createTarget' ? { ...params, browserContextId } : params, session);
    },
  }, options);
  functionalWaits(page);
  return page;
}

// Each page keeps the real one-second feed interval on the same frozen board.
export function openSettingsCases(browser, url, headers, viewports) {
  const cases = viewports.flatMap(viewport => THEMES.map(theme => ({
    viewport, theme, name: `${viewport.width}px ${theme}`,
  })));
  return readSettingsCases(cases, async entry => {
    const { viewport, theme } = entry;
    const page = await openIsolatedPage(browser, { headers });
    await page.s('Page.addScriptToEvaluateOnNewDocument', {
      source: 'window.elapsedMs = 0; performance.now = () => window.elapsedMs;',
    });
    await configure(page, viewport, theme);
    await load(page, url, 'settings', { direct: true });
    const measured = await page.evaluate(`[innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme, document.visibilityState]`);
    assert.deepEqual(measured, [viewport.width, viewport.height, theme, 'visible']);
    return { ...entry, page };
  });
}

// Advance only the elapsed feed time. Watch the real interval repaint the
// card in the page, without polling over CDP or advancing network timers.
export function waitForSettingsTick(page, elapsedMs, selector, expected) {
  return page.evaluate(`(async () => {
    const selector = ${JSON.stringify(selector)}, expected = ${JSON.stringify(expected)};
    const value = () => document.querySelector(selector)?.textContent.replace(/\\s+/g, ' ').trim();
    if (value() === expected) throw Error('Settings already showed ' + expected + ' before the tick');
    let timer, observer;
    try {
      await new Promise((resolve, reject) => {
        observer = new MutationObserver(() => { if (value() === expected) resolve(); });
        observer.observe(document.getElementById('scr-settings'), { childList: true, characterData: true, subtree: true });
        timer = setTimeout(() => reject(Error('Timed out waiting for ' + selector + ' to show ' + expected)), 15000);
        window.elapsedMs = ${JSON.stringify(elapsedMs)};
      });
    } finally {
      observer?.disconnect();
      clearTimeout(timer);
    }
  })()`);
}

// A failed reply can leave the refresh waiting forever. Watch for that
// failure from the moment routing is enabled and always undo interception.
export async function signOutSettings(browser, page) {
  const failed = Promise.withResolvers(), replies = [], errors = [];
  const signIn = message => {
    if (message.method !== 'Fetch.requestPaused' || !page.owns(message.sessionId)) return;
    const reply = browser.send('Fetch.fulfillRequest', { requestId: message.params.requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'text/html' }],
      body: Buffer.from('<html>Sign in</html>').toString('base64') }, message.sessionId);
    replies.push(reply);
    reply.catch(failed.reject);
  };
  browser.on(signIn);
  try {
    await Promise.race([page.setFetch([{ urlPattern: '*/joe/state.json' }], { strict: true }), failed.promise]);
    await Promise.race([page.evaluate("window.__joedesk.refresh('state')"), failed.promise]);
    assert.ok(replies.length, 'Settings refresh did not request state');
  } catch (error) { errors.push(error); }
  finally {
    try { await page.setFetch(null, { strict: true }); }
    catch (error) { errors.push(error); }
    finally { browser.off(signIn); }
  }
  for (const result of await Promise.allSettled(replies)) {
    if (result.status === 'rejected' && !errors.includes(result.reason)) errors.push(result.reason);
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'Settings sign-out or cleanup failed');
}
