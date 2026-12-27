// Viewports, themes, waiting and full-page screenshots for the P3 browser run.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export const VIEWPORTS = [
  { name: '1440', width: 1440, height: 1000, mobile: false },
  { name: '1024', width: 1024, height: 768, mobile: false },
  { name: '390', width: 390, height: 844, mobile: true },
];
export const THEMES = ['light', 'dark'];

// Neither teardown nor a retry can safely race the other operation on a
// page. Start both immediately and collect synchronous failures too.
export async function runBoth(first, second) {
  const results = await Promise.allSettled([first, second].map(async start => start()));
  const failures = results.filter(r => r.status === 'rejected').map(r => r.reason);
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, 'Both browser operations failed');
  return results.map(r => r.value);
}

// Cleanup must finish before the next operation uses the page. Preserve
// the original rejection even if it is falsy or restoration fails too.
export async function withCleanup(run, cleanup, message) {
  const failures = [];
  try { return await run(); }
  catch (error) { failures.push(error); throw error; }
  finally {
    try { await cleanup(); }
    catch (error) {
      if (failures.length) throw new AggregateError([...failures, error], message);
      throw error;
    }
  }
}

// Word comparisons accept the product's phone NBSP before a middle dot.
// Preserve unit/date whitespace. P6 checks the raw DOM's separator characters.
export function copyText(value) {
  if (typeof value === 'string') return value.replace(/\u00a0(?=·)/g, ' ');
  if (Array.isArray(value)) return value.map(copyText);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, copyText(v)]));
  return value;
}

function checkViewport({ width, height, mobile }, scale = 1) {
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0 ||
      typeof mobile !== 'boolean' || !Number.isFinite(scale) || scale <= 0) {
    throw new RangeError(`Invalid viewport ${width}×${height}, mobile=${mobile}, scale=${scale}`);
  }
}

export function setViewport(page, { width, height, mobile }, scale = 1) {
  checkViewport({ width, height, mobile }, scale);
  return page.s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
}

export async function configure(page, viewport, theme, { scale = 1 } = {}) {
  // Validate before sending either override. They are independent, but the
  // pointer reset can take a screenshot and needs both changes to be final.
  const metrics = setViewport(page, viewport, scale);
  await runBoth(() => metrics, () => page.s('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }],
  }));
  await setPointer(page, viewport.mobile);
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
    // A lost acknowledgement can still leave touch enabled.
    touching.add(page);
    await page.s('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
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

const protocolFailures = new Set(['Browser disconnected', 'Invalid browser pipe message', 'Runtime.evaluate: browser session detached',
  'Browser event handler failed', 'Browser command timed out']);
// A page exception (including a blocked replay) is never a false predicate.
// Starting a fresh poll would discard the exception and the replay guard.
const terminalFailure = error => protocolFailures.has(error?.message) || /^evaluate: /.test(error?.message);

export async function waitFor(page, expression, timeout = 15000) {
  if (!Number.isFinite(timeout) || timeout < 0) throw new RangeError('Invalid browser wait timeout');
  // Measure the deadline on the host's monotonic clock. A wall clock step
  // during navigation must not consume (or extend) the timeout.
  const start = performance.now(), until = start + timeout;
  const fast = functional.has(page);
  // A reload can already have its navigation entry while the parser has
  // yet to create the signed-out banner. Wait for the DOM in the same
  // evaluation as the predicate so navigation cannot split the two reads.
  const predicate = `Boolean(globalThis.document?.readyState !== 'loading' && (${expression}))`;
  let delay = fast ? 10 : 100, lastError;
  for (;;) {
    try {
      if (await page.evaluate(predicate)) return;
      lastError = undefined;
    }
    catch (error) {
      // Navigation can replace a document, but a closed CDP session cannot
      // recover by polling the same page for another 15 or 30 seconds.
      if (terminalFailure(error)) throw error;
      lastError = error;
    }
    if (performance.now() >= until) throw new Error(`timed out waiting for ${expression}`, { cause: lastError });
    await new Promise(r => setTimeout(r, delay));
    // Functional reloads usually settle in a few hundred ms. Check roughly
    // once per frame in that window instead of sleeping up to 100 ms past
    // readiness. Back off as before for long waits and calibrated workloads.
    delay = fast && performance.now() - start < 500 ? 16 : Math.min(100, delay * 2);
  }
}

const paintWait = page => `new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, ${functional.has(page) ? 0 : 30}))))`;

// Start both frames in the same browser task as the action that needs
// painting. Header fitting can run one frame after the app's own render.
export async function settle(page, action = '', viewport) {
  // A concurrent resize can still be showing the old layout. Tell the
  // caller to start both frames after the metrics acknowledgement then.
  if (viewport) action = `if (globalThis.innerHeight !== ${viewport.height} || innerWidth !== ${viewport.width} || devicePixelRatio !== 1) return false; ${action}`;
  const paint = paintWait(page);
  return page.evaluate(action ? `(async () => { ${action}; await ${paint}; })()` : paint);
}

// A failed navigation can resolve normally at the protocol level. Report
// the browser's reason instead of polling the old page until timeout.
export async function navigate(page, url) {
  const result = await page.s('Page.navigate', { url });
  if (result?.errorText) throw new Error(`Page.navigate failed: ${result.errorText}`);
  if (result?.isDownload) throw new Error('Page.navigate returned a download instead of a document');
}

const ready = `document.documentElement.dataset.ready === '1' && document.readyState === 'complete'`;

// Results rewrites the hash. Reject both the previous document and a
// ready board that hasn't opened the requested pane yet.
export async function waitForBoard(page, url, screen) {
  const [route, query] = screen.split('?');
  const target = route === 'desk' ? `location.href === ${JSON.stringify(url + '#' + screen)}`
    : `location.href.split('#')[0] === ${JSON.stringify(url)}`;
  const active = `document.body?.dataset.screen === ${JSON.stringify(route === 'history' ? 'results' : route)}`;
  const curve = route === 'history' || (route === 'results' && new URLSearchParams(query).get('view') === 'curve');
  const pane = curve ? 'resultsCurve' : route === 'results' ? 'resultsSummary' : null;
  const visible = pane ? ` && document.getElementById('${pane}')?.hidden === false` : '';
  try { await waitFor(page, `${target} && ${ready} && ${active}${visible}`); }
  catch (error) {
    if (terminalFailure(error)) throw error;
    let state;
    try {
      state = await page.evaluate(`({ target: ${target}, document: document.readyState,
        ready: document.documentElement?.dataset.ready, screen: document.body?.dataset.screen, hash: location.hash,
        renders: window.__joedesk?.renders, timings: window.__joedesk?.timings?.slice(-8).map(t => t.reason) })`);
    } catch { state = null; }
    throw new Error(`Loading #${screen}: ${error.message}; last board state: ${JSON.stringify(state)}`, { cause: error });
  }
}

export async function load(page, url, screen = 'desk', { direct = false } = {}) {
  // P3/P5 boards have distinct origins. Only a return to the same board
  // can become a hash change instead of a fresh document.
  const [, sameBoard] = await runBoth(
    () => page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 }),
    () => direct && page.evaluate(`location.origin === ${JSON.stringify(new URL(url).origin)}`));
  if (!direct || sameBoard) {
    await navigate(page, 'about:blank');
    await waitFor(page, `location.href === 'about:blank'`);
  }
  await navigate(page, `${url}#${screen}`);
  if (direct) await waitForBoard(page, url, screen);
  else await waitFor(page, ready);
  await settle(page, 'await document.fonts.ready');
}

// The reading screens are in the header's nav (the bottom bar's on a phone);
// Settings is the header's gear. System is linked from Settings.
export async function go(page, screen, { batchClick = false } = {}) {
  if (screen === 'system') {
    await page.evaluate(`document.querySelector('#scr-settings a[href="#system"]').click()`);
    await waitFor(page, `document.body.dataset.screen === 'system' && document.querySelector('#log li') && !document.getElementById('log').textContent.includes('Loading the change log')`);
    await settle(page);
    return;
  }
  const nav = screen === 'history' ? 'results' : screen;
  const click = `(document.querySelector('.top-in [data-go="${nav}"]') ?? document.querySelector('.bottom-nav [data-go="${nav}"]')).click()`;
  const view = `document.querySelector('#resultsViews [data-view="${screen === 'history' ? 'curve' : 'summary'}"]').click()`;
  // Preview CI also uses fast waits. Keep its paint wait action-free
  // unless the caller explicitly opts into batching the final click.
  if (nav === 'results') await page.evaluate(click);
  const last = nav === 'results' ? view : click;
  if (batchClick && functional.has(page)) return settle(page, last);
  await page.evaluate(last);
  await settle(page);
}

// Chrome can apply a resize before acknowledging it over CDP. Start the
// functional paint wait as soon as the requested height is visible. If
// the old layout wins the race, start both frames after the ack as usual.
export async function resizeAndSettle(page, viewport, resize, action = '') {
  checkViewport(viewport);
  if (functional.has(page)) {
    // Even on error, finish both calls before a restore can change metrics.
    const [, painted] = await runBoth(resize, () => settle(page, action, viewport));
    if (painted !== false) return;
  } else await resize();
  await settle(page, action);
}

function resizeForShot(page, { width, mobile }, height) {
  const viewport = { width, height, mobile };
  return resizeAndSettle(page, viewport, () => setViewport(page, viewport));
}

export function screenshotBytes(data) {
  if (typeof data !== 'string' || !data.length) throw new Error('Empty screenshot');
  const bytes = Buffer.from(data, 'base64');
  if (!bytes.length) throw new Error('Empty screenshot');
  // A skipped character or early '=' leaves too few bytes for the padded
  // length. Exclude non-ASCII aliases and base64url too. Only the final
  // padded quartet can discard bits, so re-encode at most two bytes.
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  if (data.length % 4 || data.length / 4 * 3 - padding !== bytes.length ||
      Buffer.byteLength(data) !== data.length || data.includes('-') || data.includes('_') ||
      (padding && !data.endsWith(bytes.subarray(padding - 3).toString('base64')))) {
    throw new Error('Invalid screenshot encoding');
  }
  return bytes;
}

export async function screenshot(page, viewport, file, { selector = null } = {}) {
  // The caller may reuse its viewport object for the next width while
  // Chrome is painting. Restore the exact metrics we started with.
  viewport = { ...viewport };
  checkViewport(viewport);
  // Chrome can spend less time compressing each lossless functional PNG.
  // Keep the normal encoding for preview assets and reference captures.
  const fast = functional.has(page);
  const png = fast ? { format: 'png', optimizeForSpeed: true } : { format: 'png' };
  let bytes;
  if (selector !== null) {
    if (typeof selector !== 'string' || !selector.trim()) throw new TypeError('Invalid screenshot selector');
    // Measure the current node after both frames, in the same CDP call.
    // A render during the scroll can replace the original selection.
    const clip = await page.evaluate(`(async () => {
      const selector = ${JSON.stringify(selector)};
      document.querySelector(selector)?.scrollIntoView({ block: 'start' });
      await ${paintWait(page)};
      const r = document.querySelector(selector)?.getBoundingClientRect();
      return r && { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height, scale: 1 };
    })()`);
    if (!clip || ![clip.x, clip.y, clip.width, clip.height].every(Number.isFinite) ||
        clip.width <= 0 || clip.height <= 0 || clip.scale !== 1) throw new Error('Screenshot section is missing or empty');
    bytes = screenshotBytes((await page.s('Page.captureScreenshot', { ...png, clip, captureBeyondViewport: true }))?.data);
  } else {
    const scrollHeight = await page.evaluate('Math.ceil(document.documentElement.scrollHeight)');
    if (!Number.isSafeInteger(scrollHeight) || scrollHeight <= 0) throw new Error('Invalid screenshot document height');
    const height = Math.max(viewport.height, scrollHeight);
    const restore = () => resizeForShot(page, viewport, viewport.height);
    let restoring;
    await withCleanup(async () => {
      await resizeForShot(page, viewport, height);
      const capture = await page.s('Page.captureScreenshot', { ...png, captureBeyondViewport: false });
      // The pixels are fixed now. Let Chrome restore the layout while
      // the host decodes and checks the (potentially large) PNG.
      if (height !== viewport.height || !fast) restoring = restore();
      bytes = screenshotBytes(capture?.data);
    }, async () => {
      // Short functional shots already used the original metrics. Restore
      // on every failure, and keep preview and reference waits unchanged.
      if (restoring || !bytes) await (restoring ?? restore());
    }, 'Screenshot and viewport restoration failed');
  }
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
