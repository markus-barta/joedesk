import { checkPointer, configure as configurePage, go, resizeAndSettle, setViewport, settle, waitFor, withCleanup } from './shots.mjs';
import { clickDeskDisclosures, setDeskDisclosures } from './desk-disclosures.mjs';
import { readAfterPaint } from './gate.mjs';

// A disconnected page can fail both the load and script removal. Keep
// the original failure visible, and never leave a script on later loads.
export async function withDocumentScript(page, source, run) {
  const result = await page.s('Page.addScriptToEvaluateOnNewDocument', { source });
  const identifier = result?.identifier;
  if (typeof identifier !== 'string' || !identifier.trim()) throw new Error('Missing document script identifier');
  return withCleanup(run, () => page.s('Page.removeScriptToEvaluateOnNewDocument', { identifier }),
    'Fixture and document script cleanup failed');
}

// Feed time is serverNow plus elapsed page time since the state response.
// Pin the latter before the first fixture read, including the last good
// one before a 404. Timers, animation frames and host deadlines still run.
export function withFixtureClock(page, run) {
  return withDocumentScript(page, `(() => {
    const start = performance.now();
    Object.defineProperty(performance, 'now', { value: () => start, configurable: true });
  })()`, run);
}

// The first pause starts the loading probe. Every matching request must
// stay paused until the probe finishes, even if it arrives during the probe.
export async function withPendingHistory(route, navigate, observe) {
  const paused = Promise.withResolvers(), canResume = Promise.withResolvers();
  const pending = [];
  function hold(next) {
    // Handle rejection immediately, but collect errors in pause order.
    const done = canResume.promise.then(() => next());
    pending.push(done.then(() => [], error => [error]));
    paused.resolve();
  }

  const checkErrors = [];
  let release, result;
  try {
    release = await route([{ path: 'history.json', hold }]);
    await navigate();
    const timer = setTimeout(() => paused.reject(new Error('History request was not intercepted')), 15000);
    try { await paused.promise; }
    finally { clearTimeout(timer); }
    result = await observe();
  } catch (error) { checkErrors.push(error); }

  // Start all continuations together. A continuation can itself cause
  // another pause, so drain the growing list before disabling Fetch.
  canResume.resolve();
  let drained = 0;
  while (drained < pending.length) checkErrors.push(...await pending[drained++]);

  // The handler stays installed during disable. Join those last requests
  // even if disable fails, keeping the route error separate from the check.
  const errors = [];
  try { await release?.(); }
  catch (error) { errors.push(error); }
  while (drained < pending.length) checkErrors.push(...await pending[drained++]);

  if (checkErrors.length > 1) errors.unshift(new AggregateError(checkErrors, 'History observation and resume failed'));
  else if (checkErrors.length) errors.unshift(checkErrors[0]);
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'Slow History check and route cleanup failed');
  return result;
}

// A manual refresh normally resolves after the new render. Keep the requested
// feeds and both paint frames. A late render gets the usual wait and its
// own paint without repeating the refresh (or a probe that returned null).
export async function readBoardRefresh(page, ready, probe, kind) {
  const result = await readAfterPaint(page, `
    await window.__joedesk.refresh(${kind === undefined ? '' : JSON.stringify(kind)});
    if (!(${ready})) return null`, `[${probe}]`);
  if (result !== null) return result[0];
  await waitFor(page, ready);
  return readAfterPaint(page, '', probe);
}

// Serialized into Chrome. Resolve the visible ordinal again after every
// mouse move, sharing ancestor styles only within this synchronous scan.
export function hoverTerm(selector, index) {
  const styles = new Map();
  for (const t of document.querySelectorAll(selector)) {
    if (!__audit.visible(t, styles) || index-- !== 0) continue;
    t.scrollIntoView({ block: 'center' });
    const r = t.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, term: t.dataset.term };
  }
  throw new Error('Missing visible term for hover: ' + selector);
}

// The PR sweep has room for the no-data cases once header checks stop
// rescanning the page. Keep design on the parent and leave a full sweep
// on its own with three browsers. workerPlan still enforces the CPU cap.
export function boardBatches(mode, cpus) {
  const subset = mode === 'subset';
  if (cpus < 6) {
    const sweep = ['fixtures', 'journey', 'sweep'];
    return [subset ? ['sessions', ...sweep] : sweep];
  }
  const cases = ['sessions', 'fixtures', 'passthrough', 'journey', 'lines', 'nav'];
  return subset
    ? [['phase-b', 'nodata', 'sweep', 'history', 'basis'], cases]
    : [['sweep'], [...cases, 'history', 'basis']];
}

// Chrome may still be polling any board until it exits. After that the
// stores are independent, but finish every close before a worker can exit.
export async function closeBoardRun(browser, boards, { workers, runErrors = [] } = {}) {
  const errors = [...runErrors];
  try { await browser?.close(); }
  catch (error) { errors.push(error); }
  const closed = await Promise.allSettled(boards.map(async board => board.close()));
  for (const result of closed) if (result.status === 'rejected') errors.push(result.reason);
  // A failed join before the budget returns the same rejection here.
  // Keep the original check and any independent cleanup failures together.
  try { await workers?.join(); }
  catch (error) { if (!runErrors.includes(error)) errors.push(error); }
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'Board run or cleanup failed');
}

// Within a live sweep, touch and media emulation persist across width
// changes. Keep configure's immediate pointer guard even on those resizes.
export async function configure(page, viewport, theme, options) {
  if (!options?.sweepFrom || options.sweepFrom.mobile !== viewport.mobile) return configurePage(page, viewport, theme, options);
  await setViewport(page, viewport, options.scale);
  await checkPointer(page, viewport, theme);
}

// One immutable fixture, theme and font per walk. Start a fresh document
// on each side of the touch boundary. A live resize must still finish the
// app's render and the header's ResizeObserver pass before measurement.
export function fixedBoardWidths(page, theme, load) {
  let previous;
  return async viewport => {
    const sweepFrom = previous;
    // A failed resize may already have changed the pointer or document.
    previous = undefined;
    const next = { ...viewport };
    const reuse = Boolean(sweepFrom && sweepFrom.mobile === next.mobile);
    const resize = () => configure(page, next, theme, { sweepFrom });
    if (reuse) await resizeAndSettle(page, next, resize, 'await document.fonts.ready');
    else {
      await resize();
      await load();
    }
    previous = next;
    return reuse;
  };
}

// For repeated visits to an unchanged Desk or a freshly authenticated
// reload. Phone text depends on startup width. Never reuse across that
// boundary, after a failed setup or on a different board.
export function deskVisits(page, url, load) {
  let mobile;
  return async (viewport, theme) => {
    const reuse = mobile === viewport.mobile;
    mobile = undefined;
    await configure(page, viewport, theme);
    if (!reuse) await load(page, url, 'desk');
    else {
      await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
      await settle(page, `
        if (location.href.split('#')[0] !== ${JSON.stringify(url)}) throw Error('Unexpected board for Desk visit');
        if (document.body.dataset.screen !== 'desk') {
          [...document.querySelectorAll('[data-go="desk"]')].find(__audit.visible).click();
        }
        if (document.body.dataset.screen !== 'desk' || location.hash !== '#desk' ||
            document.getElementById('app').hasAttribute('data-last-known')) throw Error('Desk did not reopen');
        window.scrollTo(0, 0);
        await window.__joedesk.refresh('state');
        await document.fonts.ready;
        (${clickDeskDisclosures})(true)`);
    }
    mobile = viewport.mobile;
  };
}

// The previous visit also ended in a reload. Its navigation type and
// newly visible banner can both match before the click has even run.
export async function reloadSignedOut(page) {
  await page.evaluate(`
    window.__p3Reloading = true;
    setTimeout(() => document.querySelector('#signedOutBanner [data-sign-in-reload]').click(), 0);
    true`);
  await waitFor(page, `!window.__p3Reloading && performance.getEntriesByType('navigation')[0]?.type === 'reload' &&
    document.documentElement.dataset.ready === '1' && typeof window.__joedesk?.refresh === 'function' &&
    !document.getElementById('signedOutBanner').hidden`);
}

// Serialized into the page. Most resizes leave the disclosures alone, so
// inspect them and measure in one call. Real clicks still get both frames.
export async function readSweepLayout(compact, theme, font, screen, light, disclose) {
  if (screen === 'desk' && disclose(true)) {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0))));
  }
  const root = document.documentElement;
  const activeTheme = root.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const curve = screen === 'history', results = curve || screen === 'results';
  if (theme !== activeTheme || root.style.getPropertyValue('--font') !== (font ?? '') ||
      document.body.dataset.screen !== (results ? 'results' : screen) || (results &&
        (document.getElementById('resultsSummary')?.hidden !== curve || document.getElementById('resultsCurve')?.hidden !== !curve))) {
    throw new Error(`Unexpected sweep view at ${innerWidth}px, expected ${theme} ${font ?? 'system'} ${screen}`);
  }
  return __audit.sweep(compact, light);
}

// Serialized into the page. Put back the original nodes (including the
// individual P&Ls) and titles before the next width reads its baseline.
export function probeStateLines(selectors, health, sentences) {
  const strip = document.getElementById('statusAlert'), why = document.querySelector('#hdrHealth b'), say = document.querySelector('#heroL .say [data-clamp]');
  const button = say.closest('[data-say]'), spans = [...why.querySelectorAll('span')];
  const original = spans.map(e => e.textContent), title = why.title, children = [...say.childNodes], hint = button.getAttribute('title');
  const boxes = () => __audit.rects(selectors);
  const base = boxes(), out = [];
  const probe = what => {
    button.title = say.textContent;
    const edge = strip.getBoundingClientRect().right + 0.5;
    out.push({ what: what.slice(0, 50), rects: boxes(), clamps: __audit.clamps(), over: [...strip.children].some(c => c.getBoundingClientRect().right > edge) || strip.scrollWidth > strip.clientWidth + 0.5 });
  };
  try {
    for (const line of health) { spans.forEach(e => e.textContent = line); why.title = line; probe(line); }
    for (const text of sentences) { say.textContent = text; probe(text); }
    return { base, out };
  } finally {
    spans.forEach((e, i) => e.textContent = original[i]);
    why.title = title;
    say.replaceChildren(...children);
    if (hint === null) button.removeAttribute('title');
    else button.title = hint;
  }
}

// Returning from a link on the same board needs no fresh document or feed
// reads. Clear hover as load does, then restore the expanded Desk via its UI.
export async function returnToDesk(page) {
  await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  await go(page, 'desk', { batchClick: true });
  if (!await page.evaluate(`document.body.dataset.screen === 'desk' && Boolean(document.querySelector('#scr-desk.on'))`)) {
    throw new Error('Desk did not reopen after following the Settings link');
  }
  await setDeskDisclosures(page, true);
}
