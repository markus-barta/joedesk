import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { NOW, at, ingress, preflightSnapshot, read, valid } from '../scripts/browser/board.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';
import { decimalUnits as units, unitsDecimal } from '../contracts/decimal.mjs';

const M = await import('../public/joe/results-model.js');
const { boardStates } = await import('../public/joe/board-state.js');
const { resultsView, feeProblem, feeReportHtml } = await builders('results.js', ['feeProblem', 'feeReportHtml']);
const words = el => el.textContent.replace(/\s+/g, ' ').trim();
const cells = row => row.querySelectorAll('th, td').map(words);
const day = date => ({ date, desks: structuredClone(valid.results.days[0].desks) });
const eur = amount => ({ amount, currency: 'EUR' });
function close(id, symbol, gross, fees, desk = 'j', closedAt = NOW) {
  return { ...valid.results.trades[0], id: `rt-${id}`, symbol, desk, closedAt, openedAt: at(closedAt, -60),
    grossEur: eur(gross), feesEur: eur(fees), netEur: eur(unitsDecimal(units(gross) - units(fees))) };
}
function context({ trades = [], days = [day('2026-10-14')], receivedAt = NOW, generatedAt = receivedAt,
  trackingStart = valid.results.trackingStart, record } = {}) {
  const payload = record ?? withTradeSummaries({ ...ingress(valid.results), days, trades, generatedAt, trackingStart });
  const index = M.indexResults(preflightSnapshot('results', payload, null, receivedAt).value);
  const feeds = { results: { value: { ...index.meta, index } } };
  return { feeds, now: receivedAt, states: boardStates(feeds, receivedAt) };
}
function fees(ctx, desks = M.DESK_IDS, period = 'week', anchor = null) {
  const view = resultsView(ctx);
  assert.equal(feeProblem(view), '');
  const per = M.periodOf(period, anchor ?? view.today, view.today, view.trackingStart);
  return M.feesBySymbol(view.ix, per, desks, view.today);
}
const table = report => htmlDocument(feeReportHtml(report, 'All desks · this week', 0));

test('real producer closes remain usable without equity, with a coverage warning and totals rounded only once', () => {
  const sample = read('fixtures/results/real/2026-10-22-paper-proof.json');
  const ctx = context({ record: ingress(sample), receivedAt: sample.receivedAt });
  const report = fees(ctx), doc = table(report);
  assert.deepEqual(doc.querySelectorAll('tbody tr').map(cells), [
    ['NVDA 1 trade', '+€ 14,35', '−€ 1,80', '+€ 12,55'],
    ['F 1 trade', '−€ 1,52', '−€ 1,80', '−€ 3,32'],
  ]);
  assert.deepEqual(cells(doc.querySelector('tfoot tr')), ['Total 2 trades', '+€ 12,84', '−€ 3,61', '+€ 9,23']);
  assert.match(words(doc.querySelector('#feeGap')), /trades may be missing/);
  assert.match(doc.querySelector('table').getAttribute('aria-describedby'), /feeGap/);
  assert.deepEqual(fees(ctx, ['joe']).rows, [report.rows[1]]);
  assert.deepEqual(fees(ctx, ['j']).rows, [report.rows[0]]);
  const empty = table(fees(ctx, ['joel']));
  assert.match(words(empty), /trades may be missing.*No closed trades recorded/);
  assert.doesNotMatch(words(empty), /€/);
});

test('symbols span desks, rank by exact fees then symbol, and retain zero fees and losses after costs', () => {
  const ctx = context({ trades: [
    close('b', 'B', '0.5', '0.50000001'), close('a', 'A', '1', '0.50000001'),
    close('c1', 'C', '0.004', '0.375'), close('c2', 'C', '0.004', '0.12500002', 'joe'),
    close('z', 'Z', '123456789012345678901.125', '0'),
  ] });
  const report = fees(ctx);
  assert.deepEqual(report.rows.map(r => r.symbol), ['C', 'A', 'B', 'Z']);
  assert.deepEqual(report.rows[0], { symbol: 'C', count: 2, gross: units('0.008'), fees: units('0.50000002'), net: units('-0.49200002') });
  assert.equal(fees(ctx, ['joe']).total.count, 1);
  assert.equal(fees(ctx, ['j']).rows.find(row => row.symbol === 'C').fees, units('0.375'));
  const rows = table(report).querySelectorAll('tbody tr').map(cells);
  assert.deepEqual(rows[0], ['C 2 trades', '+€ 0,01', '−€ 0,50', '−€ 0,49']);
  assert.deepEqual(rows[2], ['B 1 trade', '+€ 0,50', '−€ 0,50', '€ 0,00']);
  assert.deepEqual(rows[3], ['Z 1 trade', '+€ 123.456.789.012.345.678.901,13', '€ 0,00', '+€ 123.456.789.012.345.678.901,13']);
});

test('honor Vienna boundaries, tracking start, and the earlier of generation and receipt', () => {
  const monday = '2026-10-11T22:00:00.000Z';
  const trades = [close('first', 'A', '1', '0', 'j', monday), close('prior', 'B', '1', '0', 'j', at(monday, -0.001)),
    close('last', 'C', '1', '0'), close('future', 'D', '1', '0', 'j', at(NOW, 1))];
  const ctx = context({ trades, generatedAt: at(NOW, 2) });
  assert.deepEqual(fees(ctx).rows.map(r => r.symbol), ['A', 'C']);
  assert.deepEqual(fees(ctx, ['j'], 'day').rows.map(r => r.symbol), ['C']);
  assert.deepEqual(fees(ctx, ['j'], 'week', '2026-10-11').rows.map(r => r.symbol), ['B']);
  assert.deepEqual(fees(context({ trades, generatedAt: at(NOW, -1) })).rows.map(r => r.symbol), ['A']);
  const late = fees(context({ trades, trackingStart: '2026-10-13' }));
  assert.equal(late.start, '2026-10-13');
  assert.deepEqual(late.rows.map(r => r.symbol), ['C']);
  assert.equal(late.incomplete, false, 'missing dates before tracking are out of scope');
});

test('gaps include missing summaries and partial days with no fills, but an ordinary open day is expected', () => {
  const open = { date: '2026-10-14', coverage: 'partial', desks: {} };
  const gap = { ...open, partialReasons: ['history_gap'] };
  assert.equal(fees(context({ days: [open] })).incomplete, false);
  assert.equal(fees(context({ days: [gap] })).incomplete, true);
  const past = context({ days: [open, { ...gap, date: '2026-10-13' }] });
  assert.equal(fees(past).incomplete, true);
  assert.equal(fees(past, ['joe'], 'day').incomplete, false);
  const missing = context({ trades: [close('past', 'ABC', '1', '0', 'j', at(NOW, -86400))] });
  assert.equal(fees(missing).incomplete, true);
  assert.equal(fees(missing, ['joe']).incomplete, true);
  assert.equal(fees(missing, ['j'], 'day').incomplete, false);
});

test('fees stay readable through 59,999 ms and go stale at exactly 60 seconds on either clock', () => {
  const problem = (ctx, now) => feeProblem(resultsView({ ...ctx, now, states: boardStates(ctx.feeds, now) }));
  const ctx = context();
  assert.match(problem(ctx, at(NOW, -0.001)), /ahead of the board clock/);
  assert.equal(problem(ctx, NOW), '');
  assert.equal(problem(ctx, at(NOW, 59.999)), '');
  assert.match(problem(ctx, at(NOW, 60)), /stale/);
  assert.equal(problem(context({ generatedAt: at(NOW, -59.999) }), NOW), '');
  assert.match(problem(context({ generatedAt: at(NOW, -60) }), NOW), /stale/);
});

test('no fee claims from missing, old, rejected or non-authoritative records or an unknown clock', () => {
  const ctx = context({ trades: [close('one', 'ABC', '2', '1')] });
  assert.match(feeProblem(resultsView({ feeds: {}, states: boardStates({}, NOW), now: NOW })), /no data received/);
  for (const now of [null, at(NOW, -1), at(NOW, 60)]) {
    assert.ok(feeProblem(resultsView({ ...ctx, now, states: boardStates(ctx.feeds, now ?? NOW) })));
  }
  assert.match(feeProblem(resultsView(context({ generatedAt: at(NOW, -60) }))), /stale/);
  Object.assign(ctx.states.results, { state: 'broken', retained: true, reason: 'refresh_failed' });
  assert.match(feeProblem(resultsView(ctx)), /update failed/);
  ctx.feeds['fleet-config'] = { value: { desks: { keep: ['ABC'] } } };
  assert.match(feeProblem(resultsView(ctx)), /kept-holdings list disagrees/);
});
