// The Results render budget (ADR §9), shared by the P4 gate (CI guard, 2.5 ×)
// and the reference-device run (scripts/budget-reference.mjs). The largest
// closed-trade record the 8 MiB contract allows for the design trade shape is
// read, validated and indexed in the worker; then every period and desk switch,
// a step and a day selection must render under the patch budget, with no task
// on the page reaching the long-task limit.
import { scenario, NOW, at } from './board.mjs';
import { largeResults } from './results.mjs';
import { VIEWPORTS, configure, waitFor } from './shots.mjs';
import { loadBudget as load } from './budget-tasks.mjs';
import { decideTaskGuard, TIMING_GUARDS, CI_GUARD } from './budget.mjs';
import { captureMachineLoad, machineLoadTable, waitForQuietHost, quietWaitCells, budgetAttemptLine, assessBudgetCheck } from './machine-load.mjs';
import { runReferenceProbe, captureReferenceProbe, probeCell } from './reference-probe.mjs';
import { worstTiming as max, PROBE_CALIBRATION, validateCalibration, attemptGuard, applyAttemptGuard,
  calibrationSummary, ratioCells, calibrationEvidence } from './ratio-guard.mjs';

// Answer the page's (and its worker's) results.json reads with one record, in
// its served form, and the board's clock.
export async function serveResults(browser, page, board, payload) {
  // Only the wire bytes are shared across fresh pages. A clock change
  // invalidates both the receipt in the body and the server time header.
  const origin = board.url && new URL(board.url).origin;
  let encodedAt, body;
  const handler = m => {
    if (m.method !== 'Fetch.requestPaused' || !page.owns(m.sessionId)) return;
    const id = { requestId: m.params.requestId };
    // The CDP wildcard also matches query values and similarly named files.
    let url;
    try { url = new URL(m.params.request.url); }
    catch { /* Continue unrecognized requests without serving the fixture. */ }
    if (url?.pathname !== '/joe/results.json' || (origin && url.origin !== origin)) {
      browser.send('Fetch.continueRequest', id, m.sessionId).catch(() => {});
      return;
    }
    const now = board.clock();
    if (now !== encodedAt) {
      body = Buffer.from(JSON.stringify({ ...payload, receivedAt: at(now, -18) })).toString('base64');
      encodedAt = now;
    }
    browser.send('Fetch.fulfillRequest', { ...id, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'X-Joe-Server-Now', value: now }], body }, m.sessionId).catch(() => {});
  };
  browser.on(handler);
  try { await page.setFetch([{ urlPattern: '*results.json*' }]); }
  catch (error) { browser.off(handler); throw error; }
  return async () => {
    try { await page.setFetch(null); }
    finally { browser.off(handler); }
  };
}

export async function runResultsBudget({ page, newBoard, check, limits, serve, sampleLoad = captureMachineLoad, waitForQuiet = waitForQuietHost, probe = runReferenceProbe, calibration = PROBE_CALIBRATION, runSource, traces = [] }) {
  validateCalibration(calibration);
  const within = (ms, limit) => (limits.atMost ? ms <= limit : ms < limit);
  const displayMs = limit => Number.isInteger(limit) ? limit : limit.toFixed(1);
  const bound = limit => `${limits.atMost ? 'at most' : 'under'} ${displayMs(limit)} ms`;
  const { snapshot, history } = scenario(NOW);
  const board = await newBoard({ history });
  board.setNow(NOW);
  if ((await board.push(snapshot)).status !== 200) throw new Error('budget scenario push failed');
  board.setNow(at(NOW, 9));
  // Use the same validated history for the generator and the board. Every
  // measurement still loads a fresh page and indexes the entire record.
  const record = largeResults(NOW, undefined, history);
  // The generated record is ASCII. Only allocate an encoded copy if a
  // future fixture introduces multi-byte characters.
  const byteLength = text => /[^\x00-\x7f]/.test(text) ? new TextEncoder().encode(text).length : text.length;
  const sizeBytes = byteLength(JSON.stringify(record));
  const unserve = await serve(record, board);
  const clicks = [
    ['#periodSeg [data-period="all"]', 'results-period'],
    ['#deskSeg [data-desk="j"]', 'results-desk'],
    ['#periodSeg [data-period="ytd"]', 'results-period'],
    ['#deskSeg [data-desk="all"]', 'results-desk'],
    ['#periodSeg [data-period="month"]', 'results-period'],
    ['#prevPer', 'results-step'],
    ['#periodSeg [data-period="day"]', 'results-period'],
    ['#cal [data-day]:not(.fut)', 'results-day'],
    ['#periodSeg [data-period="week"]', 'results-period'],
    ['#deskSeg [data-desk="joel"]', 'results-desk'],
    ['#deskSeg [data-desk="all"]', 'results-desk'],
  ];
  // Only the final read is awaited. Keep the first collection failure for
  // this document so a later callback or queue drain cannot hide lost tasks.
  const observerSource = `(() => {
    const tasks = [];
    let failure;
    const record = entries => {
      for (const { startTime, duration } of entries) {
        if (!Number.isFinite(startTime) || !Number.isFinite(duration) || startTime < 0 || duration < 0) {
          failure ||= 'Invalid Results long-task timing';
          return;
        }
        tasks.push([startTime, Math.round(duration)]);
      }
    };
    const observer = new PerformanceObserver((list, _, options = {}) => {
      if (failure) return;
      try {
        const count = 'droppedEntriesCount' in options ? options.droppedEntriesCount : 0;
        if (!Number.isSafeInteger(count) || count < 0) failure ||= 'Invalid Results long-task droppedEntriesCount';
        else if (count > 0) failure ||= 'Results long-task entries dropped';
        else record(list.getEntries());
      } catch { failure ||= 'Results long-task callback failed'; }
    });
    observer.observe({ type: 'longtask', buffered: true });
    window.__longTasks = () => {
      if (!failure) {
        try { record(observer.takeRecords()); }
        catch { failure ||= 'Results long-task drain failed'; }
      }
      if (failure) throw new Error(failure);
      return tasks;
    };
  })()`;
  // Keep each switch in its own task with the same two frames and 30 ms
  // post-paint delay as settle(). Re-query controls rebuilt by each render.
  const switches = `(async () => {
    const timings = window.__joedesk.timings;
    const start = timings.find(t => t.reason === 'results-worker')?.at;
    if (!Number.isFinite(start) || start < 0) throw new Error('Missing or invalid Results worker arrival time');
    // Discard initial renders, but a page-side acceptance during startup is
    // already a breach even if a later worker read succeeded.
    const seen = new Set(timings);
    let retained = 0;
    for (const timing of timings) if (timing.reason === 'results-accept') timings[retained++] = timing;
    timings.length = retained;
    const clicks = ${JSON.stringify(clicks)};
    const actions = new Set(clicks.map(([, reason]) => reason));
    for (const [selector, expected] of clicks) {
      const control = document.querySelector(selector);
      if (!control) throw new Error('Missing Results control: ' + selector);
      const before = timings.length;
      control.click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 30))));
      // Re-appending an old timing cannot prove a new action, even for
      // consecutive desk clicks. Leave every render in the timing trace.
      let rendered = false;
      for (let i = before; i < timings.length; i++) {
        const timing = timings[i];
        if (seen.has(timing)) continue;
        seen.add(timing);
        if (!actions.has(timing.reason)) continue;
        if (timing.reason !== expected) throw new Error('Wrong Results render for ' + selector + ' (expected ' + expected + ')');
        rendered = true;
      }
      if (!rendered) throw new Error('Missing Results render for ' + selector + ' (expected ' + expected + ')');
    }
    return start;
  })()`;
  // Keep the original load/measurement failure if Chrome also rejects
  // removal of the injected observer or the Results interceptor.
  const failures = [];
  const measure = async (viewport, timing) => {
    const { identifier } = await page.s('Page.addScriptToEvaluateOnNewDocument', { source: observerSource });
    try {
      await load(page, board.url, 'results', `window.__joedesk.timings.some(t => t.reason === 'results-worker') &&
        document.querySelectorAll('#tiles .tile .tval .num').length > 0`, 30000);
    } catch (error) {
      failures.push(error);
      throw error;
    } finally { await page.s('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
    const arrived = await page.evaluate(switches);
    const trace = await page.evaluate(`({ timings: window.__joedesk.timings.slice(), long: window.__longTasks(), worker: window.__joedesk.worker() })`);
    const renders = [], longTasks = [];
    let mainThreadResults = 0;
    for (const { reason, ms } of trace.timings) {
      if (reason === 'results-accept') mainThreadResults++;
      else if (reason.startsWith('results-') && !/-(accept|worker)$/.test(reason)) renders.push(ms);
    }
    for (const [start, ms] of trace.long) if (ms !== null && start + ms >= arrived) longTasks.push(ms);
    const row = { viewport: viewport.name, phase: `${record.trades.length} trades, ${record.days.length} days (${(sizeBytes / 1048576).toFixed(2)} MiB)`, switches: renders.length, switchWorst: max(renders),
      mainThreadResults, longTasks };
    return { row, checks: [
      { name: `${viewport.name}: the ${record.trades.length}-trade record is read, validated and indexed in the worker, never on the page`,
        conditions: { worker: trace.worker === true, noMainThreadResults: !row.mainThreadResults } },
      { name: `${viewport.name}: each of ${clicks.length} period, desk, step and day changes renders Results in ${bound(timing.patchMs)} (${limits.name})`,
        conditions: { switchRenders: renders.length >= clicks.length, finite: renders.every(Number.isFinite),
          nonNegative: renders.every(ms => ms >= 0), renderBudget: within(row.switchWorst, timing.patchMs) } },
      { name: `${viewport.name}: no task on the page reaches ${displayMs(timing.taskMs)} ms once the record has arrived (${limits.name})`,
        conditions: { taskBudget: !row.longTasks.some(ms => ms >= timing.taskMs) } },
    ] };
  };
  try {
    for (const viewport of VIEWPORTS) {
      await configure(page, viewport, 'light');
      const conditions = result => Object.assign({}, ...result.checks.map(c => c.conditions));
      const firstLoad = sampleLoad();
      const firstProbe = await captureReferenceProbe(page, probe, waitFor);
      const firstGuard = attemptGuard(limits, limits === CI_GUARD, calibration, viewport.name, 'results', firstProbe, runSource);
      const first = await measure(viewport, firstGuard.limitMs);
      applyAttemptGuard(first, firstGuard);
      const rows = [{ ...first.row, machineLoad: firstLoad, ...firstProbe, attempt: 1 }];
      traces.push(rows[0]);
      console.log(budgetAttemptLine('Results', rows[0]));
      const firstConditions = conditions(first);
      let decision = decideTaskGuard(firstConditions, null, limits);
      // Two explicit calls: only a CI timing-only breach gets a second sample.
      const quietWait = decision.remeasure ? await waitForQuiet() : null;
      const secondLoad = decision.remeasure ? sampleLoad() : null;
      const secondProbe = decision.remeasure ? await captureReferenceProbe(page, probe, waitFor) : null;
      const secondGuard = decision.remeasure ? attemptGuard(limits, limits === CI_GUARD, calibration, viewport.name, 'results', secondProbe, runSource) : null;
      const second = decision.remeasure ? await measure(viewport, secondGuard.limitMs) : null;
      if (second) {
        applyAttemptGuard(second, secondGuard);
        rows.push({ ...second.row, machineLoad: secondLoad, ...secondProbe, quietWait, attempt: 2 });
        traces.push(rows[1]);
        console.log(budgetAttemptLine('Results', rows[1]));
      }
      if (second) decision = decideTaskGuard(firstConditions, conditions(second), limits);
      for (const row of rows) Object.assign(row, { attempts: decision.attempts, remeasured: decision.remeasured });
      const result = decision.remeasured ? second : first;
      const final = rows.at(-1);
      const offendingTasks = final.longTasks.filter(ms => ms >= final.limitMs.taskMs);
      const worstTasks = rows.map(r => r.longTasks.length ? max(r.longTasks) : null);
      for (const original of result.checks) {
        const label = decision.remeasured && Object.keys(original.conditions).some(key => TIMING_GUARDS.includes(key))
          ? original.name.replace(`(${limits.name})`, `(${limits.name}; re-measured once after a breach)`) : original.name;
        const { name, conditions, failed, ok, ...judgment } = assessBudgetCheck(label, original.conditions, final, TIMING_GUARDS);
        check('budget', name, ok, { failed, conditions,
          // Keep both concise samples ahead of potentially large task lists.
          measurements: rows.map((r, i) => ({ attempt: r.attempt, k: r.k, limitMs: r.limitMs, hostTooSlowToJudge: r.hostTooSlowToJudge, ratioReason: r.ratioReason,
            switchMs: r.switchWorst, taskMs: worstTasks[i],
            load1: r.machineLoad?.loadavg?.[0] ?? null, probeMs: r.probeMs,
            ...(r.quietWait ? { quietWait: { waitedSeconds: r.quietWait.waitedSeconds, quiet: r.quietWait.quiet,
              threshold: r.quietWait.threshold, endLoad1: r.quietWait.endLoad1, skipped: r.quietWait.skipped, skipReason: r.quietWait.skipReason } } : {}),
            ...(r === final ? judgment : {}) })),
          calibration: final.calibration, offendingTasks,
          ...final, ...(decision.remeasured ? { attemptRows: rows } : {}), ...judgment });
      }
    }
  } catch (error) {
    if (!failures.includes(error)) failures.push(error);
  }
  try { await unserve(); }
  catch (error) { failures.push(error); }
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, 'Results budget and cleanup failed');
  return traces;
}

export function resultsBudgetTable(traces, limits, source) {
  const remeasured = traces.some(r => r.remeasured);
  // Large traces can contain hundreds of thousands of tasks. Count breaches
  // while finding the maximum without allocating a second list of breaches.
  const taskCells = row => {
    const limit = (row.limitMs ?? limits).taskMs;
    let worst = 0, breaches = 0;
    for (const ms of row.longTasks) {
      worst = Math.max(worst, ms);
      if (ms >= limit) breaches++;
    }
    return `${row.longTasks.length ? worst.toFixed(1) : '—'} | ${row.longTasks.length} | ${breaches}`;
  };
  return `Probe calibration: ${traces[0]?.calibration ?? calibrationSummary()}

| Width | Record | Probe layout / JS (ms) | k | Applied limits patch / history / task (ms) | Ratio evidence |${remeasured ? ' Attempt | Quiet wait seconds | Quiet reached | Quiet threshold (load1) | Wait start load1 | Job wait budget before (s) | Job wait budget after (s) | Wait skipped | Skip reason | Budget state |' : ''} Results render worst (ms) | Renders | Long task worst (ms) | Long tasks (≥ 50 ms) | Tasks ≥ applied task limit |
| --- | --- | --- | --- | --- | --- |${remeasured ? ' --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |' : ''} --- | --- | --- | --- | --- |
${traces.map(r => `| ${r.viewport} | ${r.phase} | ${probeCell(r)} |${ratioCells(r, limits)}${remeasured ? ` ${r.attempt}/${r.attempts}${r.remeasured ? ' (re-measured)' : ''} |${quietWaitCells(r.quietWait)}` : ''} ${r.switchWorst.toFixed(1)} | ${r.switches} | ${taskCells(r)} |`).join('\n')}

${machineLoadTable(traces)}
${calibrationEvidence(traces, source)}
`;
}
