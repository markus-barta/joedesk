// The render budget's workload (ADR §9), shared by the CI gate and the
// reference-device run. First the largest history the contract allows (9,000
// points, 8 MiB) read cold; then live pushes of the largest position list
// (256 rows) over the largest history the server keeps while pushes arrive
// (it compacts at 6.4 MiB). Every update must be rendered and measured, and
// history is read and validated in the worker, never on the page. Only the
// limits differ: the reference device holds the budget itself
// (scripts/budget-reference.mjs); CI holds a regression guard of 2.5 × it.
import { largeScenario, wideSnapshot, accountScenario, NOW, at, ACTOR } from './board.mjs';
import { VIEWPORTS, configure, go, settle, waitFor } from './shots.mjs';
import { loadBudget as load, observeBudgetTasks, attributeBudgetTasks } from './budget-tasks.mjs';
import { captureMachineLoad, machineLoadTable, waitForQuietHost, quietWaitCells, budgetAttemptLine, assessBudgetCheck } from './machine-load.mjs';
import { runReferenceProbe, captureReferenceProbe, probeCell } from './reference-probe.mjs';
import { CI_GUARD, TIMING_GUARDS, worstTiming as max, PROBE_CALIBRATION, validateCalibration,
  attemptGuard, applyAttemptGuard, calibrationSummary, ratioCells, calibrationEvidence } from './ratio-guard.mjs';

export { REFERENCE_BUDGET, CI_GUARD, TIMING_GUARDS } from './ratio-guard.mjs';
export const REFERENCE_DEVICES = Object.freeze(['mbp2606', 'mbp2607']);

// Only CI may repeat when every failed condition is a timing guard. The
// second measurement is final, including any functional failure it finds;
// reference limits stay strict. Keep the JOED-61 helper's calling contract.
export function decideTaskGuard(firstConditions, secondConditions, limits) {
  const failed = Object.keys(firstConditions).filter(key => !firstConditions[key]);
  const timingOnly = limits === CI_GUARD && failed.length > 0 && failed.every(key => TIMING_GUARDS.includes(key));
  const remeasured = timingOnly && secondConditions !== null;
  return { ok: remeasured ? Object.values(secondConditions).every(Boolean) : failed.length === 0,
    remeasure: timingOnly && !remeasured, remeasured, attempts: remeasured ? 2 : 1 };
}

export async function runBudget({ page, newBoard, check, limits, sampleLoad = captureMachineLoad, waitForQuiet = waitForQuietHost, probe = runReferenceProbe, calibration = PROBE_CALIBRATION, runSource, traces = [] }) {
  validateCalibration(calibration);
  const validDuration = ms => Number.isFinite(ms) && ms >= 0;
  // Every receipt matters for correctness. Only measured reads count towards
  // the workload and supply the worker maximum.
  const workerEvidence = (feed, timings, measured = timings) => {
    const reason = `${feed}-worker`;
    const reads = measured.filter(t => t.reason === reason);
    const durations = reads.map(t => t.ms).filter(validDuration);
    return { reads, worst: durations.length ? max(durations) : null,
      validDurations: timings.every(t => t.reason !== reason || validDuration(t.ms)),
      mainThread: timings.filter(t => t.reason === `${feed}-accept`).length };
  };
  // Validate before task attribution, even with no long tasks. A receipt can
  // share either boundary with the adjacent slice. Cold has no upper bound.
  const receiptEvidence = slices => {
    const events = [], invalid = new Set();
    for (const { timings, start = 0, end = Infinity } of slices) {
      for (const t of timings) {
        if (t.reason !== 'history-worker' && t.reason !== 'account-worker') events.push(t);
        else if (!Number.isFinite(t.at) || t.at < start || t.at > end) invalid.add(t.reason);
        else events.push(validDuration(t.ms) ? t : { ...t, ms: null });
      }
    }
    return { events, historyWorkerTimestamps: !invalid.has('history-worker'), accountWorkerTimestamps: !invalid.has('account-worker') };
  };
  const within = (ms, limit) => (limits.atMost ? ms <= limit : ms < limit);
  const displayMs = limit => Number.isInteger(limit) ? limit : limit.toFixed(1);
  const bound = limit => `${limits.atMost ? 'at most' : 'under'} ${displayMs(limit)} ms`;
  const taskEvidence = (details, measured) => {
    const longTaskDetails = [], setupTasks = [];
    for (const task of details) (measured(task) ? longTaskDetails : setupTasks).push(task);
    return { longTasks: longTaskDetails.map(t => t.duration), longTaskDetails, setupTasks };
  };
  const observerSource = `(${observeBudgetTasks.toString()})()`;
  const loadObserved = async (url, screen, ready) => {
    const { identifier } = await page.s('Page.addScriptToEvaluateOnNewDocument', { source: observerSource });
    const errors = [];
    try { await load(page, url, screen, ready); }
    catch (error) { errors.push(error); }
    try { await page.s('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
    catch (error) { errors.push(error); }
    if (errors.length === 1) throw errors[0];
    if (errors.length) throw new AggregateError(errors, 'Board load and observer cleanup failed');
  };
  const verify = (name, conditions, rows, worstTasks) => {
    const row = rows.at(-1);
    const { name: label, conditions: checkedConditions, failed, ok, ...judgment } = assessBudgetCheck(name, conditions, row, TIMING_GUARDS);
    // The gates aggregate !ok for their exit code; inconclusive timing counts
    // as not failed while the breached conditions remain in the evidence.
    check('budget', label, ok, { failed, conditions: checkedConditions,
      // Put both concise measurements before the potentially large task
      // attribution so the failure log's detail limit cannot hide either one.
      measurements: rows.map((r, i) => ({ attempt: r.attempt, k: r.k, limitMs: r.limitMs, hostTooSlowToJudge: r.hostTooSlowToJudge, ratioReason: r.ratioReason,
        patchMs: r.deskWorst ?? null, historyMs: r.historyWorst ?? r.renderWorst,
        taskMs: worstTasks[i], load1: r.machineLoad?.loadavg?.[0] ?? null, probeMs: r.probeMs,
        ...(r.quietWait ? { quietWait: { waitedSeconds: r.quietWait.waitedSeconds, quiet: r.quietWait.quiet,
          threshold: r.quietWait.threshold, endLoad1: r.quietWait.endLoad1, skipped: r.quietWait.skipped, skipReason: r.quietWait.skipReason } } : {}),
        ...(r === row ? judgment : {}) })),
      calibration: row.calibration,
      offendingTasks: row.offendingTasks, ...row,
      ...(row.remeasured ? { attemptRows: rows } : {}), ...judgment });
  };
  const runViewport = async (viewport, measure) => {
    await configure(page, viewport, 'light');
    const conditions = result => Object.assign({}, ...result.checks.map(c => c.conditions));
    const firstLoad = sampleLoad();
    const firstProbe = await captureReferenceProbe(page, probe, waitFor);
    const firstGuard = attemptGuard(limits, limits === CI_GUARD, calibration, viewport.name, 'board-live', firstProbe, runSource);
    const first = await measure(viewport, firstGuard.limitMs);
    applyAttemptGuard(first, firstGuard);
    const rows = [{ ...first.row, machineLoad: firstLoad, ...firstProbe, attempt: 1,
      offendingTasks: first.row.longTaskDetails.filter(t => t.duration >= first.row.limitMs.taskMs) }];
    traces.push(rows[0]);
    console.log(budgetAttemptLine('Board', rows[0]));
    const firstConditions = conditions(first);
    let decision = decideTaskGuard(firstConditions, null, limits);
    // Two explicit calls, never a retry loop: at most once per width/phase.
    const quietWait = decision.remeasure ? await waitForQuiet() : null;
    const secondLoad = decision.remeasure ? sampleLoad() : null;
    const secondProbe = decision.remeasure ? await captureReferenceProbe(page, probe, waitFor) : null;
    const secondGuard = decision.remeasure ? attemptGuard(limits, limits === CI_GUARD, calibration, viewport.name, 'board-live', secondProbe, runSource) : null;
    const second = decision.remeasure ? await measure(viewport, secondGuard.limitMs) : null;
    if (second) {
      applyAttemptGuard(second, secondGuard);
      rows.push({ ...second.row, machineLoad: secondLoad, ...secondProbe, quietWait, attempt: 2,
        offendingTasks: second.row.longTaskDetails.filter(t => t.duration >= second.row.limitMs.taskMs) });
      traces.push(rows[1]);
      console.log(budgetAttemptLine('Board', rows[1]));
    }
    if (second) decision = decideTaskGuard(firstConditions, conditions(second), limits);
    for (const row of rows) Object.assign(row, { attempts: decision.attempts, remeasured: decision.remeasured });
    const result = decision.remeasured ? second : first;
    const worstTasks = rows.map(r => r.longTasks.length ? max(r.longTasks) : null);
    for (const { name, conditions } of result.checks) {
      const label = decision.remeasured && Object.keys(conditions).some(key => TIMING_GUARDS.includes(key))
        ? name.replace(`(${limits.name})`, `(${limits.name}; re-measured once after a breach)`) : name;
      verify(label, conditions, rows, worstTasks);
    }
  };
  const full = largeScenario(NOW);
  const measureCold = async (viewport, timing) => {
    const cold = await newBoard({ history: full.history });
    cold.setNow(at(full.history.receivedAt, 9));
    await loadObserved(cold.url, 'history');
    await page.evaluate(`document.querySelector('#histRange [data-range="all"]').click()`);
    await waitFor(page, `window.__joedesk.timings.some(t => t.reason === 'history-worker')`, 30000);
    await settle(page);
    const trace = await page.evaluate(`({ timings: window.__joedesk.timings.slice(), tasks: window.__budgetTasks.snapshot(), worker: window.__joedesk.worker(), lines: document.querySelectorAll('#histChart > svg path[stroke^="var(--desk-"]').length })`);
    const work = workerEvidence('history', trace.timings);
    const renders = trace.timings.filter(x => ['history', 'history-range'].includes(x.reason)).map(x => x.ms);
    // Page start-up is not a poll; the tasks that count begin with History's arrival.
    const arrived = work.reads[0]?.at;
    if (!Number.isFinite(arrived) || arrived < 0) throw new Error('Missing or invalid History worker arrival time');
    const { events, historyWorkerTimestamps } = receiptEvidence([{ timings: trace.timings }]);
    const details = attributeBudgetTasks(trace.tasks, events, [{ name: 'cold history', start: arrived, end: Infinity }]);
    const tasks = taskEvidence(details, t => t.phases.length);
    const row = { viewport: viewport.name, phase: `cold ${full.history.points.length} points`, workerRead: work.worst, renders: renders.length, renderWorst: max(renders),
      mainThreadHistory: work.mainThread,
      longTasks: tasks.longTasks, startup: tasks.setupTasks.map(t => t.duration),
      longTaskDetails: tasks.longTaskDetails, setupTasks: tasks.setupTasks, frameAttributionSupported: trace.tasks.hasFrames };
    return { row, checks: [
      { name: `${viewport.name}: the ${full.history.points.length}-point (8 MiB) history is read and validated in the worker and drawn`,
        conditions: { worker: trace.worker, historyRead: work.reads.length >= 1, historyWorkerDurations: work.validDurations,
          historyWorkerTimestamps, noMainThreadHistory: !row.mainThreadHistory, drawn: trace.lines >= 3 } },
      { name: `${viewport.name}: drawing the full 8 MiB history takes ${bound(timing.historyMs)} with no task on the page reaching ${displayMs(timing.taskMs)} ms (${limits.name})`,
        conditions: { measured: renders.length > 0, finite: renders.every(validDuration), renderBudget: within(row.renderWorst, timing.historyMs), taskBudget: row.longTasks.every(ms => ms < timing.taskMs) } },
    ] };
  };
  for (const viewport of VIEWPORTS) await runViewport(viewport, measureCold);

  const live = largeScenario(NOW, 7200);
  // JOED-156: the whole account's largest history the server keeps, read by
  // its worker on every Desk update below, so this budget covers it too.
  const account = accountScenario(NOW, { largest: true });
  // Every board receives the same sequence. Build the immutable inputs
  // once, but still preflight and push every snapshot through each inbox.
  const pushes = 5, historyPushes = 3;
  const updates = Array.from({ length: 1 + pushes + historyPushes }, (_, i) => {
    const t = (i + 1) * 30, when = at(NOW, t);
    // Row P000 (desk J) carries this push's price, so its render is visible.
    const mark = `$${(20 + (t % 480)).toFixed(2).replace('.', ',')}`;
    return { when, mark, snapshot: wideSnapshot(live.snapshot, when, live.snapshot.seq + i + 1, t) };
  });
  const measureLive = async (viewport, timing) => {
    const b = await newBoard({ history: live.history, accountHistory: account });
    let next = 0;
    const pushWide = async () => {
      const { when, mark, snapshot } = updates[next++];
      b.setNow(when);
      const r = await b.push(snapshot);
      if (r.status !== 200) throw new Error(`wide push failed: ${JSON.stringify(r.body)}`);
      b.setNow(at(when, 1));
      return mark;
    };
    const firstMark = `document.querySelector('#positions .prow[data-desk="j"] .c-px')?.textContent.replace(/\\s/g, '')`;
    await pushWide();
    // Board readiness covers the main feeds, but not the independent
    // account worker. A push must never join a still-pending startup read.
    await loadObserved(b.url, 'desk', `document.querySelectorAll('#positions .prow:not(.hd)').length === 254 &&
      window.__joedesk.timings.some(t => t.reason === 'history-worker') &&
      window.__joedesk.timings.some(t => t.reason === 'account-worker')`);
    const deskSetup = await page.evaluate('({ timings: window.__joedesk.timings.splice(0), end: performance.now() })');
    const accountReads = `window.__joedesk.timings.filter(t => t.reason === 'account-worker').length`;
    for (let i = 0; i < pushes; i++) {
      const mark = await pushWide();
      // Sample and trigger in the same task so a scheduled poll can't slip
      // between the counter read and the manual refresh. Await both: the
      // price and account can arrive while the history read is still busy.
      const reads = await page.evaluate(`(async () => {
        const before = ${accountReads};
        await Promise.all([window.__joedesk.refresh(), window.__joedesk.refreshAccount?.()]);
        return before;
      })()`);
      await waitFor(page, `${firstMark} === ${JSON.stringify(mark)}`);
      await waitFor(page, `${accountReads} > ${reads}`, 30000);
      await settle(page);
    }
    const deskEnd = await page.evaluate('({ timings: window.__joedesk.timings.splice(0), end: performance.now() })');
    await go(page, 'history');
    await page.evaluate(`document.querySelector('#histRange [data-range="all"]').click()`);
    await settle(page);
    // Navigation and selecting the initial range are setup, not live polls.
    // Retain their tasks and attribution, but start History's update window
    // only after both have settled. Never drop a task overlapping a push.
    const historySetup = await page.evaluate('({ timings: window.__joedesk.timings.splice(0), end: performance.now() })');
    const historyRenders = `window.__joedesk.timings.filter(t => t.reason === 'history').length`;
    const historyReads = `window.__joedesk.timings.filter(t => t.reason === 'history-worker').length`;
    for (let i = 0; i < historyPushes; i++) {
      await pushWide();
      // The app coalesces changes into one frame with the last feed's
      // reason. Keep all five reads inside the measured window, but finish
      // the other feeds' renders before asking for this History redraw.
      const before = await page.evaluate(`(async () => {
        await Promise.all(['fleet', 'state', 'results', 'actions'].map(kind => window.__joedesk.refresh(kind)));
        const before = { reads: ${historyReads}, redraws: ${historyRenders} };
        await window.__joedesk.refresh('history');
        return before;
      })()`);
      await waitFor(page, `${historyReads} > ${before.reads} && ${historyRenders} > ${before.redraws}`, 30000);
      await settle(page);
    }
    const trace = await page.evaluate(`({ timings: window.__joedesk.timings.splice(0), end: performance.now(), tasks: window.__budgetTasks.snapshot(), worker: window.__joedesk.worker(),
      accountWorker: window.__joedesk.accountWorker?.() === true })`);
    const deskPhase = deskEnd.timings, histPhase = trace.timings;
    const slices = [{ name: 'desk setup', start: 0, end: deskSetup.end, timings: deskSetup.timings },
      { name: 'desk updates', start: deskSetup.end, end: deskEnd.end, timings: deskPhase },
      { name: 'history setup', start: deskEnd.end, end: historySetup.end, timings: historySetup.timings },
      { name: 'history updates', start: historySetup.end, end: trace.end, timings: histPhase }];
    const windows = slices.map(({ name, start, end }) => ({ name, start, end }));
    const allTimings = slices.flatMap(slice => slice.timings);
    const { events, historyWorkerTimestamps, accountWorkerTimestamps } = receiptEvidence(slices);
    const details = attributeBudgetTasks(trace.tasks, events, windows);
    const measured = task => task.phases.some(phase => phase === 'desk updates' || phase === 'history updates');
    // Reads and their worker time are not renders (P4 adds the closed-trade record's).
    const renders = list => list.filter(x => !/-(accept|worker)$/.test(x.reason)).map(x => x.ms);
    const deskRenders = renders(deskPhase), histRenders = renders(histPhase);
    const historyWork = workerEvidence('history', allTimings, [...deskPhase, ...histPhase]);
    const accountWork = workerEvidence('account', allTimings, deskPhase);
    const historyRedraws = histPhase.filter(x => x.reason === 'history').length;
    const tasks = taskEvidence(details, measured);
    const row = { viewport: viewport.name, phase: 'live', deskRenders: deskRenders.length, deskWorst: max(deskRenders), historyRenders: histRenders.length, historyRedraws, historyWorst: max(histRenders),
      workerReads: historyWork.reads.length, workerWorst: historyWork.worst, mainThreadHistory: historyWork.mainThread,
      accountReads: accountWork.reads.length, accountWorst: accountWork.worst, mainThreadAccount: accountWork.mainThread,
      accountSnapshots: account.short.points.length, accountCloses: account.daily.days.length,
      longTasks: tasks.longTasks, windows, longTaskDetails: tasks.longTaskDetails, setupTasks: tasks.setupTasks, frameAttributionSupported: trace.tasks.hasFrames };
    const kept = await (await fetch(`${b.url}history.json`, { headers: { 'x-auth-request-user': ACTOR } })).json();
    row.points = kept.points.length;
    row.sizeBytes = kept.sizeBytes;
    return { row, checks: [
      { name: `${viewport.name}: ${pushes} live pushes of 256 positions were each rendered and measured`,
        conditions: { deskPushes: deskRenders.length >= pushes, historyPushes: histRenders.length >= 3, finite: deskRenders.every(validDuration) && histRenders.every(validDuration) } },
      { name: `${viewport.name}: a normal patch (Desk data update) takes ${bound(timing.patchMs)} (${limits.name})`,
        conditions: { measured: deskRenders.length > 0, patchBudget: within(row.deskWorst, timing.patchMs) } },
      { name: `${viewport.name}: a History update with the near-maximum series renders in ${bound(timing.historyMs)} (${limits.name})`,
        conditions: { redraws: historyRedraws >= 3, historyBudget: within(row.historyWorst, timing.historyMs) } },
      { name: `${viewport.name}: no task on the page reaches ${displayMs(timing.taskMs)} ms during these updates (${limits.name})`,
        conditions: { taskBudget: row.longTasks.every(ms => ms < timing.taskMs) } },
      { name: `${viewport.name}: history is read and validated in the worker, never on the page`,
        conditions: { worker: trace.worker, historyReads: row.workerReads >= 3, historyWorkerDurations: historyWork.validDurations,
          historyWorkerTimestamps, noMainThreadHistory: !row.mainThreadHistory } },
      { name: `${viewport.name}: the whole account's largest history (${account.short.points.length} snapshots, ${account.daily.days.length} closes) is read and converted in its worker on every Desk update, never on the page; the task budget above covers its arrival`,
        conditions: { accountWorker: trace.accountWorker, accountReads: row.accountReads >= pushes, accountWorkerDurations: accountWork.validDurations,
          accountWorkerTimestamps, noMainThreadAccount: !row.mainThreadAccount } },
      { name: `${viewport.name}: the live trace kept a near-maximum history (${kept.points.length} points, ${(kept.sizeBytes / 1048576).toFixed(2)} MiB, not compacted)`,
        conditions: { nearMaximum: kept.points.length > 7200, notCompacted: !kept.compactedThrough } },
    ] };
  };
  for (const viewport of VIEWPORTS) await runViewport(viewport, measureLive);
  return traces;
}

// The trace as a table: one row per width and phase; with a guard above the
// 50 ms long-task line, the tasks that reach the guard get their own column.
export function budgetTable(traces, limits, source) {
  const guard = limits.taskMs > 50;
  const remeasured = traces.some(r => r.remeasured);
  return `Probe calibration: ${traces[0]?.calibration ?? calibrationSummary()}

| Width | Phase | Probe layout / JS (ms) | k | Applied limits patch / history / task (ms) | Ratio evidence |${remeasured ? ' Attempt | Quiet wait seconds | Quiet reached | Quiet threshold (load1) | Wait start load1 | Job wait budget before (s) | Job wait budget after (s) | Wait skipped | Skip reason | Budget state |' : ''} Desk patch worst (ms) | History draw worst (ms) | Worker read worst (ms) | Long task worst (ms) | Long tasks (≥ 50 ms) |${guard ? ` Tasks ≥ applied task limit |` : ''}
| --- | --- | --- | --- | --- | --- |${remeasured ? ' --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |' : ''} --- | --- | --- | --- | --- |${guard ? ' --- |' : ''}
${traces.map(r => `| ${r.viewport} | ${r.phase} | ${probeCell(r)} |${ratioCells(r, limits)}${remeasured ? ` ${r.attempt}/${r.attempts}${r.remeasured ? ' (re-measured)' : ''} |${quietWaitCells(r.quietWait)}` : ''} ${r.deskWorst?.toFixed?.(1) ?? '—'} | ${(r.historyWorst ?? r.renderWorst)?.toFixed(1)} | ${(r.workerWorst ?? r.workerRead)?.toFixed(1) ?? '—'} | ${r.longTasks.length ? max(r.longTasks).toFixed(1) : '—'} | ${r.longTasks.length} |${guard ? ` ${r.longTasks.filter(ms => ms >= (r.limitMs ?? limits).taskMs).length} |` : ''}`).join('\n')}

${machineLoadTable(traces)}
${calibrationEvidence(traces, source)}
`;
}
