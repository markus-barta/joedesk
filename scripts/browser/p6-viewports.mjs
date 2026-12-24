import assert from 'node:assert/strict';
import { availableParallelism } from 'node:os';
import { readAfterPaint } from './gate.mjs';
import { configure, functionalWaits, load, settle, THEMES, VIEWPORTS, waitFor } from './shots.mjs';

export async function prepareP6Page(page) {
  functionalWaits(page);
  await page.s('Page.addScriptToEvaluateOnNewDocument', { source: `window.__copies=[]; Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.__copies.push(text);}},configurable:true});` });
}

// All P6 pushes share generatedAt. Once loaded, history and the other
// fixtures stay fixed. Only state.json carries the clock, halt and recovery.
export async function refreshP6Status(page) {
  await settle(page, "await window.__joedesk.refresh('state')");
}

// The phone finishes back on Settings in Pretty mode. Desktop edits and
// discards a draft, leaving a toast that would cover the next theme's shots.
// Always start a fresh document for desktop or a viewport change.
export function createP6View(page, url) {
  let previous;
  return async (viewport, theme) => {
    const reuse = viewport.mobile && previous === viewport;
    previous = undefined;
    await configure(page, viewport, theme);
    const ready = `document.body.dataset.screen === 'settings' && matchMedia('(prefers-color-scheme: ${theme})').matches && document.querySelector('#grp-amy [data-row]')`;
    let loaded = false;
    if (!reuse) {
      await load(page, url, 'settings');
    } else {
      await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
      loaded = await readAfterPaint(page, `
        window.__copies.length = 0;
        window.scrollTo(0, 0);
        await window.__joedesk.refresh('state');
        await document.fonts.ready;
      `, `Boolean(${ready})`);
    }
    if (!loaded) await waitFor(page, ready);
    previous = viewport;
  };
}

// Touch holds the reveal until the copy feedback clears. Keyboard reveal
// follows focus, so desktop can blur and test hover immediately.
export async function waitForTouchConfirmation(page, viewport) {
  if (!viewport.mobile) return;
  const timeout = 2150;
  const cleared = "document.getElementById('appVersion').dataset.copyState === undefined";
  // Check, observe and start both paint frames in a single trip. Only the
  // polling fallback returns before settle's frames, so it must run them too.
  const painted = await settle(page, `
    const version = document.getElementById('appVersion');
    if (!version) throw new Error('Missing #appVersion during touch confirmation');
    if (version.dataset.copyState !== undefined) {
      if (typeof MutationObserver !== 'function') return false;
      await new Promise((resolve, reject) => {
        const observer = new MutationObserver(() => {
          const current = document.getElementById('appVersion');
          if (current && current.dataset.copyState !== undefined) return;
          observer.disconnect();
          clearTimeout(timer);
          if (!current) reject(new Error('Missing #appVersion during touch confirmation'));
          else resolve();
        });
        observer.observe(version, { attributes: true, attributeFilter: ['data-copy-state'] });
        const timer = setTimeout(() => {
          observer.disconnect();
          reject(new Error('timed out waiting for touch confirmation'));
        }, ${timeout});
      });
    }
  `);
  if (painted === false) {
    await waitFor(page, cleared, timeout);
    await settle(page);
  }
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
  // A worker can exit cleanly with a partial set of captures. Require each
  // file from its own worker, even when both themes share that worker.
  for (const [i, report] of reports.entries()) {
    const assigned = views.slice(starts[i], starts[i + 1]);
    const tags = assigned.map(({ viewport, theme }) => `${viewport.name}-${theme}`).join(', ');
    assert.deepEqual(report.errors, [], `no browser errors for ${tags}: ${JSON.stringify(report.errors)}`);
    const files = new Set(report.shots);
    for (const { viewport, theme } of assigned) {
      const tag = `${viewport.name}-${theme}`;
      assert.ok(report.checks.some(name => name === tag || name.startsWith(tag + ' ') || name.startsWith(tag + ':')), `missing P6 checks for ${tag}`);
      const specific = viewport.mobile ? ['phone-separators'] : ['saved-desks', 'saved-amy'];
      for (const suffix of ['version', 'version-revealed', 'version-semver', ...specific]) {
        const file = `${tag}-${suffix}.png`;
        assert.ok(files.has(file), `missing P6 screenshots for ${tag}: ${file}`);
      }
    }
  }
  checks.push('no browser errors');
  return { checks, shots, browsers: reports.length };
}
