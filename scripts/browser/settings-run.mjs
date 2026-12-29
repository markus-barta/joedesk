import { availableParallelism } from 'node:os';
import { deserialize, serialize } from 'node:v8';
import { at, scenario, startBoard } from './board.mjs';
import { closeBoardRun, configure as configureSweep } from './board-run.mjs';
import { launch } from './cdp.mjs';
import { pointerMedia, runBoth, screenshotBytes, settle } from './shots.mjs';
import { designSnapshot, NOW } from './settings-fixtures.mjs';

// Chrome can initialize while the short history is seeded. Register the
// browser immediately so even a failed board setup gets full teardown.
export async function startSettingsTest(t) {
  const browser = await launch({ commandTimeout: 30000 });
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -240) });
  board = await startBoard({ history });
  board.setNow(NOW);
  return { browser, board, snapshot };
}

// Serialized into one sweep document. Chrome can start painting the new
// width before the pointer checks return. Count both frames from resize,
// including the header fit queued by ResizeObserver, then yield a task.
function watchSweepResize() {
  const afterPaint = () => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0)));
  });
  let paint;
  window.addEventListener('resize', () => {
    paint = { width: innerWidth, height: innerHeight, ready: afterPaint() };
  });
  window.__settleSweep = (width, height) => {
    const current = paint;
    paint = undefined;
    // If the event is still pending, wait both frames from here as usual.
    return current?.width === width && current.height === height ? current.ready : afterPaint();
  };
}

// Touch and theme persist across resizes of one document. Start fresh for
// each screen/font/theme and keep the sweep's read after configure's guard.
export async function createSettingsSweep(page, theme) {
  await page.evaluate(`(${watchSweepResize.toString()})()`);
  let previous;
  return async width => {
    if (!Number.isSafeInteger(width) || width <= 0) throw new RangeError(`Invalid Settings sweep width: ${width}`);
    const viewport = { name: String(width), width, height: 900, mobile: width <= 700 };
    // A failed configuration may already have changed touch or theme.
    // Only reuse a viewport whose pointer and paint waits both completed.
    const sweepFrom = previous;
    previous = undefined;
    await configureSweep(page, viewport, theme, { sweepFrom });
    // Queue the sweep's independent pointer read first, but don't wait for
    // its reply to start the paint wait. Touch/theme changes still need
    // both frames after configuration.
    const resizeOnly = sweepFrom?.mobile === viewport.mobile && sweepFrom.width !== width;
    // Drain both calls even if one fails. A retry or teardown must not
    // race an outstanding paint wait on the same document.
    const [media] = await runBoth(
      () => pointerMedia(page),
      () => resizeOnly ? page.evaluate(`window.__settleSweep(${width}, ${viewport.height})`) : settle(page));
    previous = viewport;
    return media;
  };
}

// Serialized into the page. Only the settled System crops compared at these
// two desktop sizes can use the current surface. Read all metrics with the
// rectangle so a previous resize or pointer mode can't qualify a later shot.
function settingsCrop(selector) {
  const section = document.querySelector(selector);
  const r = section?.getBoundingClientRect();
  if (!r || !(r.width > 0 && r.height > 0)) throw new Error('Settings screenshot section is missing or empty: ' + selector);
  const clip = { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height, scale: 1 };
  if (!Object.values(clip).every(Number.isFinite)) throw new Error('Invalid Settings screenshot bounds: ' + selector);

  const { innerWidth: width, innerHeight: height } = globalThis;
  const wide = width === 1440 && height === 1000;
  const supported = (wide || (width === 1024 && height === 768)) &&
    (selector === 'header.top' || selector === '#rtRows .rt-row:nth-child(4)' ||
      (wide && selector === '#rtRows .rt-row:last-child'));
  if (!supported || document.body?.dataset?.screen !== 'system') return { clip, captureBeyondViewport: true };

  const root = document.documentElement, view = globalThis.visualViewport;
  const aligned = scrollX === 0 && scrollY === 0 && root?.clientWidth === width && root.clientHeight === height &&
    view?.width === width && view.height === height && view.scale === 1 &&
    view.offsetLeft === 0 && view.offsetTop === 0 && view.pageLeft === 0 && view.pageTop === 0 &&
    globalThis.devicePixelRatio === 1 && section.currentCSSZoom === 1;
  const visible = aligned && clip.x >= 0 && clip.y >= 0 &&
    clip.x + clip.width <= width && clip.y + clip.height <= height &&
    globalThis.navigator?.maxTouchPoints === 0 &&
    globalThis.matchMedia?.('(hover: hover) and (pointer: fine)')?.matches === true &&
    globalThis.matchMedia('(any-pointer: coarse)')?.matches === false &&
    document.visibilityState === 'visible' && document.readyState === 'complete' &&
    document.fonts?.status === 'loaded' && document.getAnimations?.()?.length === 0 &&
    section.contains?.(document.elementFromPoint?.(r.left + r.width / 2, r.top + r.height / 2)) === true;
  return { clip, captureBeyondViewport: !visible };
}

// Match the fast lossless encoder used for full-page functional shots. A
// crop reads document coordinates in place, without scrolling the live page.
export async function settingsPng(page, selector) {
  const options = { format: 'png', optimizeForSpeed: true };
  if (selector != null) {
    if (typeof selector !== 'string' || !selector.trim()) throw new TypeError('Invalid Settings screenshot selector');
    Object.assign(options, await page.evaluate(`(${settingsCrop})(${JSON.stringify(selector)})`));
  }
  const { data } = await page.s('Page.captureScreenshot', options);
  return screenshotBytes(data);
}

// designSnapshot already gets an isolated copy of the encoded week from
// board.mjs. Only independent builders need a second cache. Keep the small
// snapshot separately so snapshot-only cases never copy the week again.
export function createSettingsFixtures(build = designSnapshot) {
  let pending, snapshot, encoded;
  function takeDesign() {
    // Drop the pending entry before reading a lazy property or cloning.
    // Even a throwing getter must leave the next attempt free to rebuild.
    const fixture = pending ?? build(NOW);
    pending = undefined;
    return fixture;
  }
  function checkedSnapshot(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Missing or malformed Settings snapshot');
    return value;
  }
  return {
    board(options) {
      if (!options && snapshot) return encoded ? deserialize(encoded) : designSnapshot(NOW);
      const first = { ...(options ? build(NOW, options) : takeDesign()) };
      checkedSnapshot(first.snapshot);
      if (!Array.isArray(first.history?.points) || !first.history.points.length) {
        throw new Error('Missing or empty Settings board history');
      }
      if (options) return first;
      const copy = structuredClone(first.snapshot);
      if (build !== designSnapshot) encoded = serialize(first);
      snapshot = copy;
      return first;
    },
    snapshot() {
      if (snapshot) return structuredClone(snapshot);
      const fixture = takeDesign();
      const copy = structuredClone(checkedSnapshot(fixture?.snapshot));
      pending = fixture;
      return copy;
    },
  };
}

// With two browsers the parent waited 17 s for the sweep worker. Keep
// phase-b and focus on the parent and move the shorter cases together
// when a third browser is available. workerPlan still caps concurrency.
export function settingsBatches(cpus = availableParallelism()) {
  const sweep = ['sweep', 'edit', 'stale', 'review-focus'];
  const cases = ['not-exact', 'cash', 'positions', 'appearance'];
  return cpus < 6 ? [[...sweep, ...cases]] : [sweep, ['executor', ...cases]];
}

export async function controlCentre(page, sel, scroll = true) {
  return page.evaluate(`(async () => {
    const selector = ${JSON.stringify(sel)};
    const control = () => {
      const node = document.querySelector(selector);
      if (!node) throw new Error('Missing control: ' + selector);
      return node;
    };
    const centre = r => {
      if (![r.left, r.top, r.width, r.height].every(Number.isFinite) || r.width <= 0 || r.height <= 0) {
        throw new Error('Invalid control bounds: ' + selector);
      }
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    const e = control(), r = e.getBoundingClientRect();
    if (${JSON.stringify(scroll)} && (r.top < 120 || r.bottom > innerHeight - 140)) {
      // Scrolling the page cannot centre a fixed bar or dialog button.
      // Keep the normal scroll for the dialog's scrollable review body.
      const panel = e.parentElement?.closest('#editbar, dialog[open]');
      if (panel && getComputedStyle(panel).position === 'fixed' && !e.closest('.dlg-b') &&
          r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth &&
          e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) return centre(r);
      e.scrollIntoView({ block: 'center' });
      // Re-query after both frames in case the scroll replaced the control.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0))));
      return centre(control().getBoundingClientRect());
    }
    return centre(r);
  })()`);
}
