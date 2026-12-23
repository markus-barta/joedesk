import { configure as configurePage, go, pointerMedia, MOUSE, TOUCH } from './shots.mjs';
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

// Within a live sweep, touch and media emulation persist across width
// changes. Keep configure's immediate pointer guard even on those resizes.
export async function configure(page, viewport, theme, options) {
  const { width, height, mobile } = viewport;
  if (!options?.sweepFrom || options.sweepFrom.mobile !== mobile) return configurePage(page, viewport, theme, options);
  await page.s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  const media = await pointerMedia(page), want = mobile ? TOUCH : MOUSE;
  if (media !== want) throw new Error(`configure ${width}×${height} ${theme}: the page's pointer is "${media}", not "${want}"`);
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
