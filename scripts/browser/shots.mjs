// Viewports, themes, waiting and full-page screenshots for the P3 browser run.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export const VIEWPORTS = [
  { name: '1440', width: 1440, height: 1000, mobile: false },
  { name: '1024', width: 1024, height: 768, mobile: false },
  { name: '390', width: 390, height: 844, mobile: true },
];
export const THEMES = ['light', 'dark'];

// Word comparisons accept the product's phone NBSP before a middle dot.
// Preserve unit/date whitespace. P6 checks the raw DOM's separator characters.
export function copyText(value) {
  if (typeof value === 'string') return value.replace(/\u00a0(?=·)/g, ' ');
  if (Array.isArray(value)) return value.map(copyText);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, copyText(v)]));
  return value;
}

export async function configure(page, viewport, theme, { scale = 1 } = {}) {
  await page.s('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: scale, mobile: viewport.mobile });
  await setPointer(page, viewport.mobile);
  await page.s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await checkPointer(page, viewport, theme);
}

export async function checkPointer(page, viewport, theme) {
  // Every case of every suite gets the pointer it asked for, or stops here.
  const media = await pointerMedia(page), want = viewport.mobile ? TOUCH : MOUSE;
  if (media !== want) throw new Error(`configure ${viewport.width}×${viewport.height} ${theme}: the page's pointer is "${media}", not "${want}"`);
}

// The pointer is the test's, not the host's. A phone is a touch screen
// ((hover: none), (pointer: coarse)); any other viewport has the mouse the
// browser was launched with ((hover: hover), (pointer: fine); cdp.mjs).
// Touch emulation makes the touch screen, whatever the host. Turning it off
// hands the live document the host's pointer (a Linux runner has none) until
// Chrome sends the page its preferences again, which applies the launch
// flag once more: a new document does, and so does a screenshot beyond the
// viewport (Chrome swaps the preferences for it and puts them back). So
// touch is turned off only when a desktop case follows a phone, and then a
// 1×1 screenshot gives the same document its mouse again, resized live as
// before. Emulation.setEmulatedMedia cannot do it: it overrides no hover or
// pointer feature (Chrome 151 Linux, 153 macOS).
const touching = new WeakSet();
export async function setPointer(page, mobile) {
  if (mobile) {
    await page.s('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    touching.add(page);
    return;
  }
  if (!touching.has(page)) return;
  await page.s('Emulation.setTouchEmulationEnabled', { enabled: false });
  await page.s('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1, height: 1, scale: 1 }, captureBeyondViewport: true });
  touching.delete(page);
}

// The pointer the page's media queries see, to assert after a change.
export const MOUSE = 'hover, fine', TOUCH = 'no hover, coarse';
export const pointerMedia = page => page.evaluate(`[matchMedia('(hover: hover)').matches ? 'hover' : matchMedia('(hover: none)').matches ? 'no hover' : 'hover unknown',
  matchMedia('(pointer: fine)').matches ? 'fine' : matchMedia('(pointer: coarse)').matches ? 'coarse' : 'no pointer'].join(', ')`);

// Only the functional suites opt in. Keep the original poll and post-paint
// delays for the calibrated workloads, reference runs and preview capture.
const functional = new WeakSet();
export function functionalWaits(page, enabled = true) {
  if (enabled) functional.add(page);
  else functional.delete(page);
}

export async function waitFor(page, expression, timeout = 15000) {
  // Measure the deadline on the host's monotonic clock. A wall clock step
  // during navigation must not consume (or extend) the timeout.
  const start = performance.now(), until = start + timeout;
  const fast = functional.has(page);
  let delay = fast ? 10 : 100;
  for (;;) {
    try { if (await page.evaluate(`Boolean(${expression})`)) return; }
    catch (error) {
      // Navigation can replace a document, but a closed CDP session cannot
      // recover by polling the same page for another 15 or 30 seconds.
      if (['Browser disconnected', 'Invalid browser pipe message', 'Runtime.evaluate: browser session detached'].includes(error?.message)) throw error;
    }
    if (performance.now() > until) throw new Error(`timed out waiting for ${expression}`);
    await new Promise(r => setTimeout(r, delay));
    // Functional reloads usually settle in a few hundred ms. Check roughly
    // once per frame in that window instead of sleeping up to 100 ms past
    // readiness. Back off as before for long waits and calibrated workloads.
    delay = fast && performance.now() - start < 500 ? 16 : Math.min(100, delay * 2);
  }
}

// Start both frames in the same browser task as the action that needs
// painting. Header fitting can run one frame after the app's own render.
export async function settle(page, action = '', viewport) {
  // A concurrent resize can still be showing the old layout. Tell the
  // caller to start both frames after the metrics acknowledgement then.
  if (viewport) action = `if (globalThis.innerHeight !== ${viewport.height} || innerWidth !== ${viewport.width} || devicePixelRatio !== 1) return false; ${action}`;
  const paint = `new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, ${functional.has(page) ? 0 : 30}))))`;
  return page.evaluate(action ? `(async () => { ${action}; await ${paint}; })()` : paint);
}

// A failed navigation can resolve normally at the protocol level. Report
// the browser's reason instead of polling the old page until timeout.
export async function navigate(page, url) {
  const result = await page.s('Page.navigate', { url });
  if (result?.errorText) throw new Error(`Page.navigate failed: ${result.errorText}`);
}

export async function load(page, url, screen = 'desk', { direct = false } = {}) {
  await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  // P3/P5 boards have distinct origins. Only a return to the same board
  // can become a hash change instead of a fresh document.
  if (!direct || await page.evaluate(`location.origin === ${JSON.stringify(new URL(url).origin)}`)) {
    await navigate(page, 'about:blank');
    await waitFor(page, `location.href === 'about:blank'`);
  }
  await navigate(page, `${url}#${screen}`);
  // Results rewrites the hash. Reject the old document before starting
  // any font or paint promise that navigation could interrupt.
  const ready = `document.documentElement.dataset.ready === '1' && document.readyState === 'complete'`;
  if (direct) {
    const target = `location.href.split('#')[0] === ${JSON.stringify(url)}`;
    try { await waitFor(page, `${target} && ${ready}`); }
    catch (error) {
      const state = await page.evaluate(`({ target: ${target}, document: document.readyState,
        ready: document.documentElement?.dataset.ready, renders: window.__joedesk?.renders,
        timings: window.__joedesk?.timings.map(t => t.reason).slice(-8) })`).catch(() => null);
      throw new Error(`Loading #${screen}: ${error.message}; last board state: ${JSON.stringify(state)}`, { cause: error });
    }
    return settle(page, 'await document.fonts.ready');
  }
  await waitFor(page, ready);
  await page.evaluate('document.fonts.ready.then(() => true)');
  await settle(page);
}

// The reading screens are in the header's nav (the bottom bar's on a phone);
// Settings is the header's gear. System is linked from Settings.
export async function go(page, screen) {
  if (screen === 'system') {
    await page.evaluate(`document.querySelector('#scr-settings a[href="#system"]').click()`);
    await waitFor(page, `document.body.dataset.screen === 'system' && document.querySelector('#log li') && !document.getElementById('log').textContent.includes('Loading the change log')`);
    await settle(page);
    return;
  }
  const nav = screen === 'history' ? 'results' : screen;
  await page.evaluate(`(document.querySelector('.top-in [data-go="${nav}"]') ?? document.querySelector('.bottom-nav [data-go="${nav}"]')).click()`);
  if (nav === 'results') await page.evaluate(`document.querySelector('#resultsViews [data-view="${screen === 'history' ? 'curve' : 'summary'}"]').click()`);
  await settle(page);
}

// Chrome can apply a resize before acknowledging it over CDP. Start the
// functional paint wait as soon as the requested height is visible. If
// the old layout wins the race, start both frames after the ack as usual.
async function resizeForShot(page, { width, mobile }, height) {
  const resized = page.s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  if (functional.has(page)) {
    // Even on error, finish both calls before a restore can change metrics.
    const [ack, painted] = await Promise.allSettled([resized, settle(page, '', { width, height })]);
    if (ack.status === 'rejected') throw ack.reason;
    if (painted.status === 'rejected') throw painted.reason;
    if (painted.value !== false) return;
  } else await resized;
  await settle(page);
}

export async function screenshot(page, viewport, file, { selector = null } = {}) {
  // Chrome can spend less time compressing each lossless functional PNG.
  // Keep the normal encoding for preview assets and reference captures.
  const png = functional.has(page) ? { format: 'png', optimizeForSpeed: true } : { format: 'png' };
  let data;
  if (selector) {
    await settle(page, `document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'start' })`);
    const clip = await page.evaluate(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
      return r && { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height, scale: 1 };
    })()`);
    if (!clip || ![clip.x, clip.y, clip.width, clip.height].every(Number.isFinite) ||
        clip.width <= 0 || clip.height <= 0) throw new Error('Screenshot section is missing or empty');
    ({ data } = await page.s('Page.captureScreenshot', { ...png, clip, captureBeyondViewport: true }));
  } else {
    const height = Math.max(viewport.height, await page.evaluate('Math.ceil(document.documentElement.scrollHeight)'));
    try {
      await resizeForShot(page, viewport, height);
      ({ data } = await page.s('Page.captureScreenshot', { ...png, captureBeyondViewport: false }));
    } finally {
      // Short functional shots already used the original metrics. Restore
      // on every failure, and keep preview and reference waits unchanged.
      if (!data || height !== viewport.height || !functional.has(page)) await resizeForShot(page, viewport, viewport.height);
    }
  }
  const bytes = Buffer.from(data, 'base64');
  if (!bytes.length) throw new Error('Empty screenshot');
  // Private capture callers own their exclusive 0600 writer. Existing P-suite
  // callers keep their file-writing behavior and use the same capture code.
  if (file !== undefined) {
    // Most shots share an existing QA directory. Only create a missing
    // parent, and await the write before the gate records the file.
    try { await writeFile(file, bytes); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, bytes);
    }
  }
  return bytes;
}
