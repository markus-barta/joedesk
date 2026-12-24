import { availableParallelism } from 'node:os';
import { deserialize, serialize } from 'node:v8';
import { configure as configureSweep } from './board-run.mjs';
import { pointerMedia, settle } from './shots.mjs';
import { designSnapshot, NOW } from './settings-fixtures.mjs';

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
    const [media] = await Promise.all([
      pointerMedia(page),
      resizeOnly ? page.evaluate(`window.__settleSweep(${width}, ${viewport.height})`) : settle(page),
    ]);
    previous = viewport;
    return media;
  };
}

// Match the fast lossless encoder used for full-page functional shots. A
// crop reads document coordinates in place, without scrolling the live page.
export async function settingsPng(page, selector) {
  const options = { format: 'png', optimizeForSpeed: true };
  if (selector) {
    options.captureBeyondViewport = true;
    options.clip = await page.evaluate(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
      if (!r || !(r.width > 0 && r.height > 0)) throw new Error('Settings screenshot section is missing or empty');
      return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height, scale: 1 };
    })()`);
  }
  const { data } = await page.s('Page.captureScreenshot', options);
  return Buffer.from(data, 'base64');
}

// Encode the validated week once per worker, only when a board needs it.
// V8 preserves the money objects shared by the snapshot and last point
// within each copy. No board gets a reference to the template or a sibling.
export function createSettingsFixtures(build = designSnapshot) {
  let template, encoded;
  const design = () => template ??= build(NOW);
  return {
    board(options) {
      if (options) return build(NOW, options);
      if (encoded) return deserialize(encoded);
      // Hand the first board its freshly built week. Keep only the small
      // snapshot for snapshot() and the encoded week for subsequent boards.
      const first = { ...design() };
      encoded = serialize(first);
      template = { snapshot: structuredClone(first.snapshot) };
      return first;
    },
    snapshot: () => structuredClone(design().snapshot),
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
    const control = () => document.querySelector(${JSON.stringify(sel)});
    const centre = r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    const e = control(), r = e.getBoundingClientRect(), point = centre(r);
    if (${JSON.stringify(scroll)} && (r.top < 120 || r.bottom > innerHeight - 140)) {
      // Scrolling the page cannot centre a fixed bar or dialog button.
      // Keep the normal scroll for the dialog's scrollable review body.
      const panel = e.parentElement?.closest('#editbar, dialog[open]');
      if (panel && getComputedStyle(panel).position === 'fixed' && !e.closest('.dlg-b') &&
          r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth &&
          e.contains(document.elementFromPoint(point.x, point.y))) return point;
      e.scrollIntoView({ block: 'center' });
      // Re-query after both frames in case the scroll replaced the control.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0))));
      return centre(control().getBoundingClientRect());
    }
    return point;
  })()`);
}
