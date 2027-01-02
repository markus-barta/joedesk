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
const panel = report => htmlDocument(tradeProfileHtml(report, 'All desks · this week'));
const line = report => panel(report).querySelector('#tradeOutcomes');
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

const profile = (ix, desks = M.DESK_IDS, per = week) => M.tradeProfile(ix, per, desks, today);
const feeText = doc => lineText(doc.querySelector('#feesOnWins'));
const equalNet = fees => index(['2', '0', '-1'].map((net, i) => ({
  ...close(i + 1, net, { fees: fees[i] }), symbol: 'ALP',
})));

test('Results fees on wins distinguish trades with identical net outcomes and symbol totals', () => {
  const a = equalNet(['1', '1', '2']), b = equalNet(['4', '0', '0']);
  for (const [ix, expected] of [
    [a, { count: 3, won: 1, flat: 1, lost: 1 }],
    [b, { count: 1, won: 1, flat: 0, lost: 0 }],
  ]) {
    const report = profile(ix);
    assert.deepEqual(M.feesBySymbol(ix, week, M.DESK_IDS, today).rows,
      [{ symbol: 'ALP', count: 3, gross: units('5'), fees: units('4'), net: units('1') }]);
    assert.deepEqual(report.grossWins, expected);
    assert.deepEqual(report.outcomes, { avgWinCents: 200n, avgLossCents: -100n, winRun: 0, lossRun: 1 });
    assert.deepEqual(report.sides.long, { count: 3, won: 1, flat: 1, lost: 1, net: units('1') });
    assert.equal(report.small, true);
  }
});

test('Results fees on wins use exact half-cent boundaries before and after fees', () => {
  // The first four gross amounts are exactly €0.005. The fifth misses by one unit.
  const report = profile(index([close(1, '0.005'), close(2, '0.00499999', { fees: '0.00000001' }),
    close(3, '-0.00499999', { fees: '0.00999999' }), close(4, '-0.005', { fees: '0.01' }),
    close(5, '-0.005', { fees: '0.00999999' })]));
  assert.deepEqual(report.grossWins, { count: 4, won: 1, flat: 2, lost: 1 });
  assert.deepEqual(report.outcomes, { avgWinCents: 1n, avgLossCents: -1n, winRun: 0, lossRun: 2 });
  assert.deepEqual([report.winStreak, report.lossStreak], [1, 2]);
});

test('Results fees on wins show the split separately from all six tiles and the net payoff line', () => {
  for (const [fees, expected] of [
    [['1', '1', '2'], '3 recorded wins before fees. After fees, 1 stayed profitable, 1 finished flat and 1 became a loss.'],
    [['4', '0', '0'], '1 recorded win before fees. After fees, 1 stayed profitable, 0 finished flat and 0 became losses.'],
  ]) {
    const doc = panel(profile(equalNet(fees)));
    assert.equal(feeText(doc), expected);
    assert.deepEqual(doc.querySelectorAll('dt').map(lineText),
      ['Profit factor', 'Median hold', 'Largest win', 'Largest loss', 'Longest win streak', 'Longest loss streak']);
    assert.deepEqual(doc.querySelectorAll('dd').map(lineText),
      ['2,00×', '10 min', '+€ 2,00 ALP (J)', '−€ 1,00 ALP (J)', '1', '1']);
    assert.equal(doc.querySelector('dl').querySelector('#feesOnWins'), null);
    assert.equal(lineText(doc.querySelector('#tradeOutcomes')), 'Average win +€ 2,00 Average loss −€ 1,00 Current streak 1 loss');
  }
});

test('Results fees on wins follow Vienna dates, tracking start, selected desks and both cutoffs in either order', () => {
  const monday = '2026-10-11T22:00:00.000Z';
  const trades = [close(1, '10', { closedAt: at(monday, -0.001) }), close(2, '1', { closedAt: monday }),
    close(3, '0', { closedAt: at(NOW, -1), desk: 'joe', fees: '1' }),
    close(4, '-1', { closedAt: NOW, fees: '2' }), close(5, '20', { closedAt: at(NOW, 1) })];
  for (const order of [trades, trades.toReversed()]) {
    const ix = index(order, { generatedAt: at(NOW, 2) });
    assert.deepEqual(profile(ix).grossWins, { count: 3, won: 1, flat: 1, lost: 1 });
    assert.deepEqual(profile(ix, ['j']).grossWins, { count: 2, won: 1, flat: 0, lost: 1 });
    assert.deepEqual(profile(ix, ['joe']).grossWins, { count: 1, won: 0, flat: 1, lost: 0 });
    const todayOnly = { count: 2, won: 0, flat: 1, lost: 1 };
    assert.deepEqual(profile(ix, M.DESK_IDS, day).grossWins, todayOnly);
    assert.deepEqual(profile(index(order, { trackingStart: today })).grossWins, todayOnly);
    assert.deepEqual(profile(index(order, { generatedAt: at(NOW, -1) })).grossWins,
      { count: 2, won: 1, flat: 1, lost: 0 });
  }
});

test('Results fees on wins distinguish no winners, a single close, gaps and an empty selection', () => {
  const none = profile(index([close(1, '-1', { fees: '1' }), close(2, '-1'), close(3, '0.00499999')]));
  assert.deepEqual(none.grossWins, { count: 0, won: 0, flat: 0, lost: 0 });
  assert.equal(feeText(panel(none)), 'No recorded wins before fees.');
  const single = panel(profile(index([close(1, '0', { fees: '1' })])));
  assert.equal(single.querySelector('#tradeOutcomes'), null);
  assert.equal(feeText(single), '1 recorded win before fees. After fees, 0 stayed profitable, 1 finished flat and 0 became losses.');

  const partial = index([close(1, '-1', { fees: '2' }), close(2, '-2', { fees: '3' })],
    { days: [{ date: today, coverage: 'partial', partialReasons: ['history_gap'], desks: {} }] });
  const report = profile(partial), recorded = panel(report);
  assert.equal(report.incomplete, true);
  assert.match(lineText(recorded), /Some trades may be missing\. Only recorded trades are shown\./);
  assert.equal(feeText(recorded), '2 recorded wins before fees. After fees, 0 stayed profitable, 0 finished flat and 2 became losses.');
  for (const empty of [profile(index([])), profile(partial, ['joel'])]) {
    assert.equal(empty.grossWins, null);
    const doc = panel(empty);
    assert.match(lineText(doc), /No closed trades recorded/);
    assert.equal(doc.querySelector('#feesOnWins'), null);
    assert.doesNotMatch(lineText(doc), /before fees/);
  }
});
