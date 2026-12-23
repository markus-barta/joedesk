import assert from 'node:assert/strict';
import { availableParallelism } from 'node:os';
import { configure, functionalWaits, load, settle, THEMES, VIEWPORTS, waitFor } from './shots.mjs';

export async function prepareP6Page(page) {
  functionalWaits(page);
  await page.s('Page.addScriptToEvaluateOnNewDocument', { source: `window.__copies=[]; Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.__copies.push(text);}},configurable:true});` });
}

// All P6 pushes share generatedAt. Once loaded, history and the other
// fixtures stay fixed. Only state.json carries the clock, halt and recovery.
export async function refreshP6Status(page) {
  await page.evaluate("window.__joedesk.refresh('state')");
  await settle(page);
}

// The phone finishes back on Settings in Pretty mode. Desktop edits and
// discards a draft, leaving a toast that would cover the next theme's shots.
// Always start a fresh document for desktop or a viewport change.
export function createP6View(page, url) {
  let previous;
  return async (viewport, theme) => {
    await configure(page, viewport, theme);
    if (!viewport.mobile || previous !== viewport) {
      await load(page, url, 'settings');
    } else {
      await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
      await page.evaluate("window.__copies.length = 0; window.scrollTo(0, 0); window.__joedesk.refresh('state')");
      await page.evaluate('document.fonts.ready.then(() => true)');
      await settle(page);
    }
    await waitFor(page, `document.body.dataset.screen === 'settings' && matchMedia('(prefers-color-scheme: ${theme})').matches && document.querySelector('#grp-amy [data-row]')`);
    previous = viewport;
  };
}

// Touch holds the reveal until the copy feedback clears. Keyboard reveal
// follows focus, so desktop can blur and test hover immediately.
export async function waitForTouchConfirmation(page, viewport) {
  if (!viewport.mobile) return;
  await waitFor(page, `document.getElementById('appVersion').dataset.copyState === undefined`, 2150);
  await settle(page);
}

// Reserve two CPUs per browser. A third browser lets the two phone
// themes wait for their real touch confirmations at the same time.
export async function runP6Viewports(run, cpus = availableParallelism()) {
  const views = VIEWPORTS.filter(v => v.name !== '1024')
    .flatMap(viewport => THEMES.map(theme => ({ viewport, theme })));
  const split = THEMES.length;
  const starts = [0];
  if (cpus >= 4 && views.length > split) starts.push(split);
  if (cpus >= 6 && views[split]?.viewport.mobile && views[split + 1]?.viewport.mobile) {
    starts.push(split + 1);
  }

  // Keep the host lock through all teardowns on failure. Reports stay in
  // the original viewport/theme order regardless of which browser finishes first.
  const outcomes = await Promise.allSettled(starts.map(async (offset, i) =>
    run(views.slice(offset, starts[i + 1]), offset)));
  const failures = outcomes.filter(r => r.status === 'rejected').map(r => r.reason);
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, 'P6 browsers failed');

  const reports = outcomes.map(r => r.value);
  const checks = reports.flatMap(r => r.checks);
  const shots = reports.flatMap(r => r.shots);
  assert.equal(new Set(shots).size, shots.length, 'duplicate P6 screenshot');
  assert.ok(reports.every(r => !r.errors.length), 'no browser errors');
  checks.push('no browser errors');
  return { checks, shots, browsers: reports.length };
}
