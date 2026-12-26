import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { NOW, at, ingress, preflightSnapshot, valid } from '../scripts/browser/board.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';
import { decimalUnits as units, unitsDecimal } from '../contracts/decimal.mjs';

const [M, { tradeProfileHtml }] = await Promise.all([
  import('../public/joe/results-model.js'), builders('results.js', ['tradeProfileHtml']),
]);
const today = '2026-10-14', week = M.periodOf('week', today, today), day = M.periodOf('day', today, today);
const eur = amount => ({ amount, currency: 'EUR' });
function close(n, net, { desk = 'j', closedAt = at(NOW, n - 60), fees = '0' } = {}) {
  return { ...valid.results.trades[0], id: `rt-outcome-${n}`, desk, closedAt, openedAt: at(closedAt, -600),
    netEur: eur(net), feesEur: eur(fees), grossEur: eur(unitsDecimal(units(net) + units(fees))) };
}
function index(trades, other = {}) {
  const record = withTradeSummaries({ ...ingress(valid.results), trades, ...other });
  return M.indexResults(preflightSnapshot('results', record, null, NOW).value);
}
const outcomes = (ix, desks = M.DESK_IDS, per = week) => M.tradeOutcomeProfile(ix, per, desks, today);
const line = report => htmlDocument(tradeProfileHtml(report, 'All desks · this week')).querySelector('#tradeOutcomes');
const lineText = el => el.textContent.replace(/\s+/g, ' ').trim();
const text = report => lineText(line(report));

test('average wins and losses after fees and show the current run alongside longer past streaks', () => {
  const ix = index([close(1, '4'), close(2, '6'), close(3, '8'), close(4, '-2', { fees: '3' }), close(5, '-3'), close(6, '2')]);
  const report = M.tradeProfile(ix, week, M.DESK_IDS, today);
  assert.deepEqual(outcomes(ix), { avgWinCents: 500n, avgLossCents: -250n, winRun: 1, lossRun: 0 });
  assert.deepEqual(report.outcomes, outcomes(ix));
  assert.deepEqual([report.winStreak, report.lossStreak], [3, 2]);
  assert.equal(text(report), 'Average win +€ 5,00 Average loss −€ 2,50 Current streak 1 win');
});

test('all wins or all losses round half a cent away from zero without inventing an opposite average', () => {
  const wins = index([close(1, '1.01'), close(2, '1')]), losses = index([close(1, '-1.01'), close(2, '-1')]);
  assert.deepEqual(outcomes(wins), { avgWinCents: 101n, avgLossCents: null, winRun: 2, lossRun: 0 });
  assert.deepEqual(outcomes(losses), { avgWinCents: null, avgLossCents: -101n, winRun: 0, lossRun: 2 });
  assert.equal(text(M.tradeProfile(wins, week, ['j'], today)), 'Average win +€ 1,01 No losses Current streak 2 wins');
  assert.equal(text(M.tradeProfile(losses, week, ['j'], today)), 'No wins Average loss −€ 1,01 Current streak 2 losses');
});

test('zero and sub-half-cent closes leave the averages and current run unchanged, including trailing flats', () => {
  const ix = index([close(1, '0.005'), close(2, '-0.005'), close(3, '0'), close(4, '-0.015'),
    close(5, '0.00499999'), close(6, '-0.00499999')]);
  assert.deepEqual(outcomes(ix), { avgWinCents: 1n, avgLossCents: -1n, winRun: 0, lossRun: 2 });
  const oneWin = index([close(1, '2'), close(2, '0')]);
  assert.deepEqual(outcomes(oneWin), { avgWinCents: 200n, avgLossCents: null, winRun: 1, lossRun: 0 });
  const flat = index([close(1, '0'), close(2, '0.00499999')]);
  assert.deepEqual(outcomes(flat), { avgWinCents: null, avgLossCents: null, winRun: 0, lossRun: 0 });
  assert.equal(text(M.tradeProfile(flat, week, ['j'], today)), 'All trades were flat. No current streak.');
});

test('close time takes precedence over trade ID, which breaks ties regardless of input order', () => {
  const trades = [close(3, '-2', { closedAt: NOW }), close(1, '1', { closedAt: NOW }),
    close(4, '3', { closedAt: at(NOW, -1) }), close(2, '-4', { desk: 'joe', closedAt: NOW })];
  const ix = index(trades);
  assert.deepEqual(outcomes(ix), { avgWinCents: 200n, avgLossCents: -300n, winRun: 0, lossRun: 2 });
  const reversed = index(trades.toReversed());
  assert.deepEqual(outcomes(reversed), outcomes(ix));
  assert.equal(text(M.tradeProfile(reversed, week, M.DESK_IDS, today)),
    text(M.tradeProfile(ix, week, M.DESK_IDS, today)));
  assert.equal(text(M.tradeProfile(ix, week, ['j'], today)), 'Average win +€ 2,00 Average loss −€ 2,00 Current streak 1 loss');
});

test('omit the line below two closes in the selected period and desks, respecting the report cutoff', () => {
  const trades = [close(1, '3', { closedAt: at(NOW, -86400) }), close(2, '-1', { desk: 'joe', closedAt: NOW }),
    close(3, '9', { closedAt: at(NOW, 1) })];
  const ix = index(trades, { generatedAt: at(NOW, 2) });
  assert.deepEqual(outcomes(ix), { avgWinCents: 300n, avgLossCents: -100n, winRun: 0, lossRun: 1 });
  for (const [source, desks, per] of [[index([]), M.DESK_IDS, week], [ix, ['j'], week], [ix, M.DESK_IDS, day],
    [index(trades, { generatedAt: at(NOW, -1) }), M.DESK_IDS, week]]) {
    assert.equal(outcomes(source, desks, per), null);
    assert.equal(line(M.tradeProfile(source, per, desks, today)), null);
  }
});

test('large averages keep every cent and wrap between thousands groups', () => {
  const ix = index([close(1, '123456789012345678901.125'), close(2, '-123456789012345678901.12499999')]);
  const report = M.tradeProfile(ix, week, ['j'], today);
  assert.deepEqual(report.outcomes, { avgWinCents: 12345678901234567890113n, avgLossCents: -12345678901234567890112n,
    winRun: 0, lossRun: 1 });
  const panel = line(report);
  assert.equal(lineText(panel), 'Average win +€ 123.456.789.012.345.678.901,13 Average loss −€ 123.456.789.012.345.678.901,12 Current streak 1 loss');
  assert.ok(panel.querySelector('wbr'));
});
