import assert from 'node:assert/strict';
import { availableParallelism } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { readAfterPaint } from './gate.mjs';
import { p6CheckPlan } from './p6-check-plan.mjs';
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
    const { width, height, mobile } = viewport;
    const reuse = mobile && previous?.width === width && previous?.height === height;
    previous = undefined;
    await configure(page, viewport, theme);
    const ready = `innerWidth === ${width} && innerHeight === ${height} && devicePixelRatio === 1 &&
      document.body.dataset.screen === 'settings' && matchMedia('(prefers-color-scheme: ${theme})').matches && document.querySelector('#grp-amy [data-row]')`;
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
    previous = mobile ? { width, height } : undefined;
  };
}

// Touch holds the reveal until the copy feedback clears. Keyboard reveal
// follows focus, so desktop can blur and test hover immediately.
export async function waitForTouchConfirmation(page, viewport) {
  if (!viewport.mobile) return;
  const timeout = 2150;
  const cleared = "document.getElementById('appVersion')?.dataset.copyState === undefined";
  // Check, observe and start both paint frames in a single trip. Only the
  // polling fallback returns before settle's frames, so it must run them too.
  const painted = await settle(page, `
    const version = document.getElementById('appVersion');
    if (!version) throw new Error('Missing #appVersion during touch confirmation');
    if (version.dataset.copyState !== undefined) {
      if (typeof MutationObserver !== 'function') return false;
      await new Promise((resolve, reject) => {
        let timer;
        const finish = error => {
          observer.disconnect();
          if (timer !== undefined) clearTimeout(timer);
          if (error) reject(error);
          else resolve();
        };
        const observer = new MutationObserver(() => {
          const current = document.getElementById('appVersion');
          if (current !== version) finish(new Error('Missing or replaced #appVersion during touch confirmation'));
          else if (current.dataset.copyState === undefined) finish();
        });
        try {
          observer.observe(version, { attributes: true, attributeFilter: ['data-copy-state'] });
          // A detached button cannot signal its removal with an attribute change.
          observer.observe(document.documentElement, { childList: true, subtree: true });
          timer = setTimeout(() => finish(new Error('timed out waiting for touch confirmation')), ${timeout});
        } catch (error) { finish(error); }
      });
    }
  `);
  if (painted === false) {
    await waitFor(page, cleared, timeout);
    await settle(page, "if (!document.getElementById('appVersion')) throw new Error('Missing #appVersion during touch confirmation')");
  }
}

function verifyBatch(report, assigned, offset) {
  const tags = assigned.map(view => view.tag).join(', ');
  assert.ok(isDeepStrictEqual(report.errors, []),
    `invalid P6 page error report at offset ${offset} (expected no browser errors for ${tags})`);

  // Compare in worker order. A globally complete list can still have a
  // check or capture on the wrong side of a batch boundary.
  let check = 0, shot = 0;
  for (const { tag, checks, shots } of assigned) {
    for (const expected of checks) {
      const actual = report.checks[check++];
      assert.ok(expected instanceof RegExp ? expected.test(actual) : actual === expected,
        `missing P6 checks for ${tag} at position ${check} (offset ${offset})`);
    }
    for (const file of shots) {
      const actual = report.shots[shot++];
      assert.ok(actual === file, `missing P6 screenshots for ${tag} at position ${shot} (offset ${offset}, expected ${file})`);
    }
  }
  assert.ok(report.checks.length === check, `surplus P6 checks at offset ${offset}`);
  assert.ok(report.shots.length === shot, `surplus P6 screenshots at offset ${offset}`);
}

// Reserve two CPUs per browser. A third browser lets the two phone
// themes wait for their real touch confirmations at the same time.
export async function runP6Viewports(run, cpus = availableParallelism()) {
  const views = VIEWPORTS.filter(v => v.name !== '1024')
    .flatMap(viewport => THEMES.map(theme => ({ viewport, theme })));
  const plan = views.map(p6CheckPlan);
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
  const seenShots = new Set();
  for (const [i, report] of reports.entries()) {
    for (const field of ['checks', 'shots']) {
      const entries = report?.[field];
      const message = `invalid P6 ${field} at offset ${starts[i]}`;
      assert.ok(Array.isArray(entries), message);
      for (const name of entries) assert.ok(typeof name === 'string' && name.trim(), message);
    }
    for (const name of report.shots) {
      assert.ok(!seenShots.has(name), `duplicate P6 screenshot at offset ${starts[i]}`);
      seenShots.add(name);
    }
  }
  for (const [i, report] of reports.entries()) {
    verifyBatch(report, plan.slice(starts[i], starts[i + 1]), starts[i]);
  }
  const checks = reports.flatMap(r => r.checks);
  const shots = reports.flatMap(r => r.shots);
  checks.push('no browser errors');
  return { checks, shots, browsers: reports.length };
}
