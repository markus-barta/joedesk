import assert from 'node:assert/strict';
import { openPage } from './cdp.mjs';
import { THEMES, configure, functionalWaits, navigate, runBoth, waitForBoard } from './shots.mjs';
import { readAfterPaint } from './gate.mjs';

// The old section ids stay valid on both pages.
export const SETTINGS_SECTION_IDS = Object.freeze([
  'set-mode', 'set-account', 'set-desks', 'set-quota', 'set-cadence', 'set-amy', 'set-appearance',
]);
export const SYSTEM_SECTION_IDS = Object.freeze([
  'set-runtime', 'set-tools', 'set-secrets', 'set-mac', 'set-how', 'set-source', 'set-log', 'set-about',
]);

export const PHONE_SETTINGS_NOTE = 'Account start and appearance can be changed here. Change fleet settings on a larger screen.';

// Serialized into the browser. The delegated Settings handlers identify fleet
// controls by attribute, independently of visibility, styling and switch roles.
export function fleetSettingsControls(root) {
  const markers = [
    '[role="switch"]', '.tog', '[data-field]', '[data-ww]', '[data-bump]',
    '[data-switch]', '[data-wday]', '[data-wdesk]', '[data-wwdel]', '#wwAdd',
  ];
  const controls = [...root.querySelectorAll(`input, select, textarea, ${markers.join(', ')}`)];
  if (!controls.length) return controls;

  // Only Settings has the independently stored Account start form. Ambiguous
  // owners or duplicate IDs in that form cannot identify a trusted input.
  const [section, otherSection] = root.querySelectorAll('#set-account');
  const [form, otherForm] = root.querySelectorAll('#accountStartForm');
  if (otherSection || otherForm || !section?.matches('section') || !form?.matches('form') ||
      !section.closest('#setMain') || section.closest('#scr-system') || section.closest('#systemMain') ||
      form.closest('section') !== section) return controls;

  const account = new Set();
  for (const [id, type] of [
    ['accountStartAmount', 'text'], ['accountStartDate', 'date'],
    ['accountStartClear', 'checkbox'], ['accountStartConfirmed', 'checkbox'],
  ]) {
    const [input, duplicate] = form.querySelectorAll(`#${id}`);
    if (duplicate || !input?.matches('input') || (input.getAttribute('type') ?? 'text').toLowerCase() !== type) continue;
    if (input.closest('form') !== form || input.closest('section') !== section ||
        (input.getAttribute('form') ?? form.id) !== form.id || ('form' in input && input.form !== form)) continue;
    if (!markers.some(selector => input.matches(selector))) account.add(input);
  }
  return controls.filter(control => !account.has(control));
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
// even with focus emulation. The browser owns successful batches. On a
// failed setup, release every context before a retry can start polling.
async function openBatch(browser, run) {
  const contexts = [];
  async function open(options) {
    const { browserContextId } = await browser.send('Target.createBrowserContext');
    if (typeof browserContextId !== 'string' || !browserContextId.trim()) throw Error('Missing browser context ID');
    contexts.push(browserContextId);
    const page = await openPage({
      ...browser,
      send(method, params, session) {
        return browser.send(method, method === 'Target.createTarget' ? { ...params, browserContextId } : params, session);
      },
    }, options);
    functionalWaits(page);
    return page;
  }
  try { return await run(open); }
  catch (error) {
    const closed = await Promise.allSettled(contexts.map(async browserContextId =>
      browser.send('Target.disposeBrowserContext', { browserContextId })));
    const failures = closed.filter(r => r.status === 'rejected').map(r => r.reason);
    if (failures.length) throw new AggregateError([error, ...failures], 'Browser setup and context cleanup failed');
    throw error;
  }
}

export function openIsolatedPage(browser, options) {
  return openBatch(browser, open => open(options));
}

// Each page keeps the real one-second feed interval on the same frozen board.
export function openSettingsCases(browser, url, headers, viewports) {
  const cases = viewports.flatMap(viewport => THEMES.map(theme => ({
    viewport, theme, name: `${viewport.width}px ${theme}`,
  })));
  return openBatch(browser, open => readSettingsCases(cases, async entry => {
    const { viewport, theme } = entry;
    const page = await open({ headers });
    await runBoth(
      () => page.s('Page.addScriptToEvaluateOnNewDocument', {
        source: 'window.elapsedMs = 0; performance.now = () => window.elapsedMs;',
      }),
      () => configure(page, viewport, theme));
    // A brand new target has no hover or previous origin to clear.
    await navigate(page, url + '#settings');
    await waitForBoard(page, url, 'settings');
    const measured = await readAfterPaint(page, 'await document.fonts.ready',
      '[innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme, document.visibilityState]');
    assert.deepEqual(measured, [viewport.width, viewport.height, theme, 'visible']);
    return { ...entry, page };
  }));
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
  const fulfill = async message => browser.send('Fetch.fulfillRequest', { requestId: message.params.requestId, responseCode: 200,
    responseHeaders: [{ name: 'Content-Type', value: 'text/html' }],
    body: Buffer.from('<html>Sign in</html>').toString('base64') }, message.sessionId);
  const signIn = message => {
    if (message.method !== 'Fetch.requestPaused' || !page.owns(message.sessionId)) return;
    // Convert synchronous send errors into ordinary reply failures too.
    const reply = fulfill(message);
    replies.push(reply);
    reply.catch(failed.reject);
  };
  browser.on(signIn);
  try {
    await Promise.race([Promise.resolve().then(() => page.setFetch([{ urlPattern: '*/joe/state.json' }], { strict: true })), failed.promise]);
    await Promise.race([page.evaluate("window.__joedesk.refresh('state')"), failed.promise]);
    assert.ok(replies.length, 'Settings refresh did not request state');
  } catch (error) { errors.push(error); }
  finally {
    try { await page.setFetch(null, { strict: true }); }
    catch (error) { errors.push(error); }
    try { browser.off(signIn); }
    catch (error) { errors.push(error); }
  }
  for (const result of await Promise.allSettled(replies)) {
    if (result.status === 'rejected' && !errors.includes(result.reason)) errors.push(result.reason);
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'Settings sign-out or cleanup failed');
}
