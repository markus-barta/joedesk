import { navigate, settle, waitFor } from './shots.mjs';

// The probe has already discarded the previous board. Only repeat that
// navigation if the probe failed to leave us on a ready neutral document.
// Always navigate to a fresh app document with its own workers and observers.
export async function loadBudget(page, url, screen, ready, timeout) {
  await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  const blank = await page.evaluate(`location.href === 'about:blank' && document.readyState === 'complete'`).catch(() => false);
  if (!blank) {
    await navigate(page, 'about:blank');
    await waitFor(page, `location.href === 'about:blank' && document.readyState === 'complete'`);
  }
  await navigate(page, `${url}#${screen}`);
  const until = performance.now() + 15000;
  await waitFor(page, `location.href.split('#')[0] === ${JSON.stringify(url)} && document.readyState === 'complete'`);
  // The initial worker reads dominate startup. Listen for their render's
  // ready flag instead of polling over CDP until the entire record arrives.
  await page.evaluate(`(async () => {
    const root = document.documentElement;
    let timer, stage = 'the board to be ready';
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('timed out waiting for ' + stage)), ${Math.max(0, until - performance.now())});
    });
    try {
      if (root.dataset.ready !== '1') {
        let observer;
        try {
          await Promise.race([new Promise(resolve => {
            observer = new MutationObserver(() => { if (root.dataset.ready === '1') resolve(); });
            observer.observe(root, { attributes: true, attributeFilter: ['data-ready'] });
          }), deadline]);
        } finally { observer?.disconnect(); }
      }
      stage = 'board fonts';
      await Promise.race([document.fonts.ready, deadline]);
    } finally { clearTimeout(timer); }
  })()`);
  // Desk rows and Results tiles must be present before the setup settle.
  if (ready) await waitFor(page, ready, timeout);
  await settle(page);
}

// Installed before navigation: retain timestamps and attribution, including
// setup tasks, so a failed guard can be tied to a render/worker reply/layout.
// This function is serialized into the page and must have no module closure.
export function observeBudgetTasks() {
  const tasks = [], frames = [];
  // Drain entries directly, including large queued batches, without
  // constructing a second array or spreading the entire batch into push.
  const taskEntries = entries => {
    for (const e of entries) tasks.push({
      startTime: e.startTime, duration: e.duration, name: e.name,
      attribution: Array.from(e.attribution, a => ({ name: a.name, containerType: a.containerType,
        containerId: a.containerId, containerName: a.containerName, containerSrc: a.containerSrc })),
    });
  };
  const frameEntries = entries => {
    for (const e of entries) frames.push({
      startTime: e.startTime, duration: e.duration, blockingDuration: e.blockingDuration,
      renderStart: e.renderStart, styleAndLayoutStart: e.styleAndLayoutStart,
      scripts: Array.from(e.scripts, s => ({ invoker: s.invoker, invokerType: s.invokerType,
        sourceURL: s.sourceURL, sourceFunctionName: s.sourceFunctionName,
        startTime: s.startTime, duration: s.duration, forcedStyleAndLayoutDuration: s.forcedStyleAndLayoutDuration })),
    });
  };
  // The runner only sees snapshot(). A later delivery cannot recover missing
  // evidence, so retain the first failure for the lifetime of this document.
  let observer, failure, hasFrames = false;
  const receiveTasks = (list, _, options) => {
    if (failure) return;
    try {
      const count = options != null && 'droppedEntriesCount' in options ? options.droppedEntriesCount : 0;
      if (!Number.isSafeInteger(count) || count < 0) failure = 'Invalid budget longtask droppedEntriesCount';
      else if (count > 0) failure = 'Budget longtask entries dropped';
      else taskEntries(list.getEntries());
    } catch { failure = 'Budget longtask callback failed'; }
  };
  try {
    const types = globalThis.PerformanceObserver?.supportedEntryTypes;
    if (!Array.isArray(types) || !types.includes('longtask')) {
      failure = 'Budget longtask observation unsupported';
    } else {
      observer = new PerformanceObserver(receiveTasks);
      observer.observe({ type: 'longtask', buffered: true });
      hasFrames = types.includes('long-animation-frame');
    }
  } catch { failure ||= 'Budget longtask registration failed'; }
  const frameObserver = hasFrames ? new PerformanceObserver(list => frameEntries(list.getEntries())) : null;
  frameObserver?.observe({ type: 'long-animation-frame', buffered: true });
  window.__budgetTasks = { snapshot() {
    // Observer delivery is asynchronous. Include queued entries before ending
    // a window, even when the callback has not run yet.
    if (!failure) {
      try { taskEntries(observer.takeRecords()); }
      catch { failure = 'Budget longtask drain failed'; }
    }
    if (failure) throw new Error(failure);
    if (frameObserver) frameEntries(frameObserver.takeRecords());
    return { tasks: tasks.slice(), frames: frames.slice(), hasFrames };
  } };
}

// Use interval overlap, never observer delivery time: a task crossing a window
// boundary still counts. Unmeasured setup remains in the evidence separately.
export function attributeBudgetTasks(trace, timings, windows) {
  for (const { start, end } of windows) {
    if (!Number.isFinite(start) || start < 0 || !(Number.isFinite(end) || end === Infinity) || end < start) {
      throw new Error('Invalid budget measurement window');
    }
  }
  if (!trace.tasks.length) return [];
  let ordered = true, previousEnd = 0;
  const details = trace.tasks.map(task => {
    // An unusable interval must never disappear into unmeasured setup.
    const { startTime, duration } = task;
    if (!Number.isFinite(startTime) || startTime < 0 || !Number.isFinite(duration) || duration <= 0) {
      throw new Error('Invalid budget task interval');
    }
    const end = startTime + duration;
    if (!Number.isFinite(end) || end <= startTime) throw new Error('Invalid budget task interval');
    if (startTime < previousEnd) ordered = false;
    previousEnd = end;
    return { ...task, phases: windows.filter(w => startTime < w.end && end > w.start).map(w => w.name),
      events: [], frames: [] };
  });
  // Main-thread tasks normally arrive in disjoint time order. Find the first
  // possible overlap, then visit only matching tasks. Keep the original order
  // of both lists even for shuffled traces or overlapping task intervals.
  function attach(field, entry, start, end, receipt = false) {
    let lo = 0, hi = ordered ? details.length : 0;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2), task = details[mid];
      const until = task.startTime + task.duration;
      if (receipt ? until < start : until <= start) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < details.length; i++) {
      const task = details[i], until = task.startTime + task.duration;
      if (ordered && (receipt ? task.startTime > end : task.startTime >= end)) break;
      if (receipt ? start >= task.startTime && start <= until : start < until && end > task.startTime) {
        task[field].push(entry);
      }
    }
  }
  for (const timing of timings) {
    const receipt = /-(worker|accept)$/.test(timing.reason), start = timing.at;
    attach('events', timing, start, receipt ? start : start + timing.ms, receipt);
  }
  for (const frame of trace.frames) {
    const start = frame.startTime;
    attach('frames', frame, start, start + frame.duration);
  }
  return details;
}
