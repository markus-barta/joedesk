#!/usr/bin/env node
// Offline Node model timings, not a browser/render-budget verdict. Use the
// same large fixture and eleven control changes as the Results browser budget.
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as nodeModule from 'node:module';

// Conventional median and nearest-rank p95, rounded only for reporting.
export function stats(rows, key) {
  const values = Array.from(rows, row => row?.[key]);
  if (!values.length || values.some(ms => !Number.isFinite(ms) || ms < 0)) throw new Error('invalid_timing_sample');
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  const median = values.length % 2 ? values[mid] : values[mid - 1] / 2 + values[mid] / 2;
  const p95 = values[Math.ceil(values.length * 0.95) - 1];
  const round = ms => Number(ms.toFixed(4));
  return { median: round(median), p95: round(p95), max: round(values.at(-1)) };
}

if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  // Importing stats alone must not load the board server and its fixtures.
  const [{ largeResults }, { NOW, scenario }] = await Promise.all([
    import('./browser/results.mjs'), import('./browser/board.mjs'),
  ]);
  // Mirror the server's shared-module routes, as test/results-model.mjs does.
  const ui = new URL('../public/joe/', import.meta.url).href;
  const mapped = (specifier, parentURL) => (parentURL?.startsWith(ui) && !parentURL.startsWith(ui + 'contracts/') &&
    (specifier === './time.mjs' || specifier === './market-calendar.json' || specifier.startsWith('./contracts/'))
    ? new URL(`../../${specifier.slice(2)}`, parentURL).href : specifier);
  if (nodeModule.registerHooks) {
    nodeModule.registerHooks({ resolve: (specifier, context, next) => next(mapped(specifier, context.parentURL), context) });
  } else {
    nodeModule.register(`data:text/javascript,${encodeURIComponent(`const ui = ${JSON.stringify(ui)};
  const mapped = ${mapped.toString()};
  export async function resolve(specifier, context, next) { return next(mapped(specifier, context.parentURL), context); }`)}`, import.meta.url);
  }
  const [M, { decimalUnits }, { priorRollupBase, priorRollupPercent }] = await Promise.all([
    import('../public/joe/results-model.js'), import('../contracts/decimal.mjs'), import('../test/fixtures/period-base-reference.mjs'),
  ]);

  const { snapshot, history } = scenario(NOW);
  const value = largeResults(NOW, undefined, history), ix = M.indexResults(value);
  const nowMs = Date.parse(NOW), today = M.viennaDate(nowMs), all = [...M.DESK_IDS];
  const inputs = { today, nowMs, cuts: [],
    todayUnits: all.map(id => decimalUnits(snapshot.desks.find(d => d.id === id).money.equity.amount)) };
  const previous = M.stepAnchor('month', today, -1, today, ix.meta.trackingStart);
  const selected = previous.slice(0, 8) + '01';
  const controls = [['all', today, all], ['all', today, ['j']], ['ytd', today, ['j']], ['ytd', today, all],
    ['month', today, all], ['month', previous, all], ['day', previous, all], ['day', selected, all],
    ['week', selected, all], ['week', selected, ['joel']], ['week', selected, all]];
  const switches = controls.map(([p, anchor, desks]) => {
    const per = M.periodOf(p, anchor, today, ix.meta.trackingStart);
    const result = M.rollup(ix, per, desks, M.moneyContext(ix, inputs, per, desks));
    assert.equal(M.periodBase(ix, inputs, per, desks), priorRollupBase(ix, inputs, per, desks));
    assert.equal(M.periodPercent(ix, inputs, per, desks, result), priorRollupPercent(ix, inputs, per, desks, result));
    return { per, desks };
  });

  function cycle(base, percent) {
    let baseWorst = 0, modelWorst = 0;
    for (const { per, desks } of switches) {
      let start = performance.now();
      base(ix, inputs, per, desks);
      baseWorst = Math.max(baseWorst, performance.now() - start);
      start = performance.now();
      const result = M.rollup(ix, per, desks, M.moneyContext(ix, inputs, per, desks));
      percent(ix, inputs, per, desks, result);
      modelWorst = Math.max(modelWorst, performance.now() - start);
    }
    return { baseWorst, modelWorst };
  }
  const paths = { before: [priorRollupBase, priorRollupPercent], after: [M.periodBase, M.periodPercent] };
  for (let i = 0; i < 30; i++) for (const args of Object.values(paths)) cycle(...args);
  const cycles = 200, samples = { before: [], after: [] };
  for (let i = 0; i < cycles; i++) {
    // Alternate order so the comparison shares the same process and GC conditions.
    for (const name of i % 2 ? ['after', 'before'] : ['before', 'after']) samples[name].push(cycle(...paths[name]));
  }
  console.log(JSON.stringify({ runtime: process.version, trades: value.trades.length, days: value.days.length,
    switches: switches.length, cycles, units: 'ms', scope: 'Node model only; excludes DOM, chart and layout',
    ...Object.fromEntries(Object.entries(samples).map(([name, rows]) => [name, {
      baseWorst: stats(rows, 'baseWorst'), switchWorst: stats(rows, 'modelWorst'),
    }])) }, null, 2));
}
