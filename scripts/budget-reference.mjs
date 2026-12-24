#!/usr/bin/env node
// The render budget itself (ADR §9) on a named reference device: a normal
// Desk patch under 16 ms, a History draw under 50 ms, a Results render under
// 16 ms and no task on the page reaching 50 ms, on the browser gates' own
// workloads. CI holds only a 2.5 × regression guard of these numbers
// (scripts/browser-p3.mjs, scripts/browser-p4.mjs), because its runners are
// slower and vary. Run this on mbp2606 or mbp2607 and record
// which, with the figures, in the ADR. One headless browser, nothing else.
import { hostname, cpus } from 'node:os';
import { launch, openPage } from './browser/cdp.mjs';
import { startBoard, ACTOR } from './browser/board.mjs';
import { closeBoardRun } from './browser/board-run.mjs';
import { runBudget, budgetTable, REFERENCE_BUDGET, REFERENCE_DEVICES } from './browser/budget.mjs';
import { runResultsBudget, resultsBudgetTable, serveResults } from './browser/results-budget.mjs';

const device = hostname().split('.')[0];
const results = [];
function check(ac, name, ok, detail) {
  results.push({ ac, name, ok: Boolean(ok), detail });
  if (!ok) console.error(`FAIL ${ac} ${name}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 1200)}`}`);
}

const browser = await launch();
const boards = [];
let engine, traces, resultsTraces, measurementError;
try {
  engine = await browser.send('Browser.getVersion');
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  const newBoard = async options => { const b = await startBoard(options); boards.push(b); return b; };
  // Shared runners probe before every reference attempt, just as CI does.
  traces = await runBudget({ page, newBoard, check, limits: REFERENCE_BUDGET });
  // P4: Results with the largest closed-trade record, on the same device.
  resultsTraces = await runResultsBudget({ page, newBoard, check, limits: REFERENCE_BUDGET, serve: (record, board) => serveResults(browser, page, board, record) });
} catch (error) {
  measurementError = error;
  throw error;
} finally {
  try { await closeBoardRun(browser, boards); }
  catch (error) {
    if (measurementError) throw new AggregateError([measurementError, error], 'Reference measurement and cleanup failed');
    throw error;
  }
}

const failed = results.filter(r => !r.ok), cores = cpus();
console.log(`Device: ${device}${REFERENCE_DEVICES.includes(device) ? ' (reference device)' : ` (not a reference device: ${REFERENCE_DEVICES.join(' or ')}; these figures do not count)`}
Browser: ${engine.product} (headless, ${process.platform} ${process.arch}), ${cores[0]?.model ?? 'unknown CPU'}, ${cores.length} cores, Node ${process.version}
Measured: ${new Date().toISOString()}

${budgetTable(traces, REFERENCE_BUDGET)}
Results (P4):

${resultsBudgetTable(resultsTraces, REFERENCE_BUDGET)}
${results.length - failed.length}/${results.length} ${REFERENCE_BUDGET.name} checks passed`);
// Let piped reports drain before the process exits.
process.exitCode = failed.length ? 1 : 0;
