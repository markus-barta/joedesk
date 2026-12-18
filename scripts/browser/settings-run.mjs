import { availableParallelism } from 'node:os';
import { settle } from './shots.mjs';
import { designSnapshot, NOW } from './settings-fixtures.mjs';

// Each worker builds the fixed, validated history once. Never expose the
// template to a board, or copy thousands of points for a snapshot-only case.
export function createSettingsFixtures(build = designSnapshot) {
  let template;
  const design = () => template ??= build(NOW);
  return {
    board: options => options ? build(NOW, options) : structuredClone(design()),
    snapshot: () => structuredClone(design().snapshot),
  };
}

// Sweep and executor each take about a minute. Keep them apart, and give
// the sweep worker more of the remaining groups when there are two browsers.
// The shared worker plan still enforces the CPU limit and serial fallback.
export function settingsBatches(cpus = availableParallelism()) {
  const sweep = ['sweep', 'edit', 'stale'];
  if (cpus < 6) return [[...sweep, 'phase-b', 'cash', 'positions', 'focus']];
  return [
    [...sweep, 'review-focus'],
    ['executor', 'cash', 'not-exact', 'positions', 'focus', 'appearance'],
  ];
}

export async function controlCentre(page, sel, scroll = true) {
  const point = await page.evaluate(`(() => {
    const e = document.querySelector(${JSON.stringify(sel)}), r = e.getBoundingClientRect();
    if (${JSON.stringify(scroll)} && (r.top < 120 || r.bottom > innerHeight - 140)) {
      e.scrollIntoView({ block: 'center' });
      return null;
    }
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  if (point) return point;
  // Only a scroll needs another pair of frames and a fresh hit point.
  await settle(page);
  return controlCentre(page, sel, false);
}
