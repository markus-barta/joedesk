import { checkPointer, configure as configurePage, go, resizeAndSettle, setViewport } from './shots.mjs';
import { setDeskDisclosures } from './desk-disclosures.mjs';

// A disconnected page can fail both the load and script removal. Keep
// the original failure visible, and never leave a script on later loads.
export async function withDocumentScript(page, source, run) {
  const { identifier } = await page.s('Page.addScriptToEvaluateOnNewDocument', { source });
  const failures = [];
  try { return await run(); }
  catch (error) { failures.push(error); throw error; }
  finally {
    try { await page.s('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
    catch (error) {
      if (failures.length) throw new AggregateError([...failures, error], 'Fixture and document script cleanup failed');
      throw error;
    }
  }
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
