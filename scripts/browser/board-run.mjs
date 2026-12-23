import { configure as configurePage, go, pointerMedia, settle, MOUSE, TOUCH } from './shots.mjs';
import { setDeskDisclosures } from './desk-disclosures.mjs';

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
export async function closeBoardRun(browser, boards) {
  try { await browser?.close(); }
  finally {
    const closed = await Promise.allSettled(boards.map(board => board.close()));
    const failure = closed.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  }
}

// Within a live sweep, touch and media emulation persist across width
// changes. Keep configure's immediate pointer guard even on those resizes.
export async function configure(page, viewport, theme, options) {
  const { width, height, mobile } = viewport;
  if (!options?.sweepFrom || options.sweepFrom.mobile !== mobile) return configurePage(page, viewport, theme, options);
  await page.s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  const media = await pointerMedia(page), want = mobile ? TOUCH : MOUSE;
  if (media !== want) throw new Error(`configure ${width}×${height} ${theme}: the page's pointer is "${media}", not "${want}"`);
}

// One immutable fixture, theme and font per walk. Start a fresh document
// on each side of the touch boundary. A live resize must still finish the
// app's render and the header's ResizeObserver pass before measurement.
export function fixedBoardWidths(page, theme, load) {
  let previous;
  return async viewport => {
    const reuse = previous?.mobile === viewport.mobile;
    await configure(page, viewport, theme, { sweepFrom: previous });
    if (reuse) {
      await page.evaluate('document.fonts.ready.then(() => true)');
      await settle(page);
    } else await load();
    previous = viewport;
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
  await go(page, 'desk');
  if (!await page.evaluate(`document.body.dataset.screen === 'desk' && Boolean(document.querySelector('#scr-desk.on'))`)) {
    throw new Error('Desk did not reopen after following the Settings link');
  }
  await setDeskDisclosures(page, true);
}
