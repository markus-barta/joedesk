import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { NOW, at, ingress, preflightSnapshot, read, valid } from '../scripts/browser/board.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';
import { decimalUnits as units, unitsDecimal } from '../contracts/decimal.mjs';
// Package CI discovers the offline Results companion through desk-session.
import './results-reconciliation.mjs';

const [M, { tradeProfileHtml }] = await Promise.all([
  import('../public/joe/results-model.js'), builders('results.js', ['tradeProfileHtml']),
]);
const today = '2026-10-14', week = M.periodOf('week', today, today);
const eur = amount => ({ amount, currency: 'EUR' });
function close(n, net, { desk = 'j', time = at(NOW, n - 60), minutes = n, fees = '0' } = {}) {
  return { ...valid.results.trades[0], id: `rt-profile-${n}`, symbol: `SYM${n}`, desk, closedAt: time,
    openedAt: at(time, -minutes * 60), netEur: eur(net), feesEur: eur(fees),
    grossEur: eur(unitsDecimal(units(net) + units(fees))) };
}
function index(trades, other = {}) {
  const record = withTradeSummaries({ ...ingress(valid.results), trades, ...other });
  return M.indexResults(preflightSnapshot('results', record, null, NOW).value);
}
const profile = (trades, other) => M.tradeProfile(index(trades, other), week, M.DESK_IDS, today);
const doc = report => htmlDocument(tradeProfileHtml(report, 'All desks · this week'));
const text = el => el.textContent.replace(/\s+/g, ' ').trim();
const metricText = panel => panel.querySelectorAll('dd').map(text);
const metrics = report => metricText(doc(report));

test('real producer closes agree with Results even across a change of equity basis', () => {
  const record = read('fixtures/results/real/2026-10-22-paper-proof.json');
  const ix = M.indexResults(preflightSnapshot('results', ingress(record), null, record.receivedAt).value);
  const today = '2026-10-23', per = M.periodOf('week', today, today);
  const totals = M.rollup(ix, per, M.DESK_IDS, { today, cut: { desks: ['j'], at: Date.parse(record.generatedAt) } });
  assert.equal(totals.net, null, 'the equity change is unavailable');
  const report = M.tradeProfile(ix, per, M.DESK_IDS, today);
  assert.equal(report.incomplete, true);
  assert.equal(report.factor, units(String(totals.pf)));
  assert.deepEqual(metrics(report), ['3,78×', '27 min', '+€ 12,55 NVDA (J)', '−€ 3,32 F (Joe)', '1', '1']);
});

test('closing time orders streaks. Zero and sub-half-cent flats neither break nor extend wins or losses', () => {
  // W · flat · W · L · flat · L · L · W, crossing desks in a shuffled report.
  const trades = [close(3, '4'), close(8, '3'), close(5, '-0.00499999'), close(2, '0'),
    close(1, '2'), close(7, '-1'), close(4, '-3', { desk: 'joe', fees: '4' }), close(6, '-1')];
  const ix = index(trades), all = M.tradeProfile(ix, week, M.DESK_IDS, today);
  assert.deepEqual([all.count, all.winStreak, all.lossStreak, all.small], [8, 2, 3, true]);
  assert.equal(all.factor, units('1.8'), '9 / 5 after fees, including a gross winner that lost after costs');
  assert.equal(all.medianHoldMs, 4.5 * 60000, 'flat trades still have real hold durations');
  const panel = doc(all);
  assert.deepEqual(metricText(panel), ['1,80×', '5 min', '+€ 4,00 SYM3 (J)', '−€ 3,00 SYM4 (Joe)', '2', '3']);
  assert.match(text(panel), /Flat trades neither break nor extend a streak/);
  const j = M.tradeProfile(ix, week, ['j'], today);
  assert.deepEqual([j.count, j.winStreak, j.lossStreak, j.worst.symbol], [7, 2, 2, 'SYM6']);
  assert.equal(j.factor, units('4.5'));
});

test('equal close times use trade ID, tied extremes use the first close and comparisons precede rounding', () => {
  const report = profile(['0.005', '-0.005', '0.00500001', '0.00500001', '-0.005'].map(
    (net, i) => close(i + 1, net, { time: NOW })).reverse());
  assert.deepEqual([report.winStreak, report.lossStreak], [2, 1]);
  assert.deepEqual([report.best.symbol, report.worst.symbol], ['SYM3', 'SYM2']);
  assert.equal(report.factor, units('1.5'));
  assert.equal(metrics(profile([close(1, '0.005'), close(2, '-10')]))[0], '<0,01×');
  const huge = profile([close(1, '123456789012345678901.125'), close(2, '-1')]);
  assert.deepEqual(metrics(huge).slice(0, 3), ['123.456.789.012.345.678.901,13×', '2 min', '+€ 123.456.789.012.345.678.901,13 SYM1 (J)']);
});

test('median uses elapsed time across midnight, ignores invalid times and distinguishes a zero hold from unknown', () => {
  const ix = index([close(1, '1', { minutes: 1500 }), close(2, '2', { minutes: 60 }), close(3, '0', { minutes: 0 })]);
  const read = () => M.tradeProfile(ix, week, ['j'], today);
  assert.equal(metrics(read())[1], '1 h 0 min');
  // Defensive cases beyond the validated wire contract.
  ix.trades.openedAt[1] = NaN;
  assert.equal(metrics(read())[1], '12 h 30 min');
  ix.trades.openedAt[0] = ix.trades.closedAt[0] + 1;
  assert.equal(metrics(read())[1], '0 min');
  ix.trades.openedAt[2] = NaN;
  const unavailable = read();
  assert.equal(unavailable.medianHoldMs, null);
  assert.equal(metrics(unavailable)[1], '—');
  assert.equal(unavailable.winStreak, 2);
});

test('one-sided and flat samples have no invented factor or opposite extreme. Only decided trades set the sample flag', () => {
  assert.deepEqual(metrics(profile([close(1, '1')])), ['No losses', '1 min', '+€ 1,00 SYM1 (J)', '—', '1', '—']);
  assert.deepEqual(metrics(profile([close(1, '-1')])), ['No wins', '1 min', '—', '−€ 1,00 SYM1 (J)', '—', '1']);
  assert.deepEqual(metrics(profile([close(1, '0')])), ['—', '1 min', '—', '—', '—', '—']);
  const wins = Array.from({ length: M.SMALL_SAMPLE }, (_, i) => close(i + 1, '1'));
  const full = profile(wins);
  assert.equal(full.small, false);
  assert.doesNotMatch(text(doc(full)), /small sample/);
  wins[0] = close(1, '0');
  const below = profile(wins);
  assert.equal(below.small, true);
  assert.equal(below.count, full.count);
  assert.match(text(doc(below)), /small sample/);
  const empty = doc(profile([]));
  assert.match(text(empty), /No closed trades recorded/);
  assert.equal(empty.querySelector('dl'), null);
});

test('Vienna date, tracking start, selected desk and earlier of generation and receipt bound every metric', () => {
  const monday = '2026-10-11T22:00:00.000Z';
  const trades = [close(1, '100', { time: at(monday, -0.001) }), close(2, '1', { time: monday }),
    close(3, '2', { time: NOW }), close(4, '-100', { time: at(NOW, 1) })];
  const report = profile(trades, { generatedAt: at(NOW, 2) });
  assert.deepEqual([report.count, report.best.symbol, report.worst, report.winStreak, report.medianHoldMs],
    [2, 'SYM3', null, 2, 150000]);
  assert.equal(report.incomplete, true, 'Monday has no day summary');
  assert.equal(profile(trades, { generatedAt: at(NOW, -1) }).best.symbol, 'SYM2');
  const late = profile(trades, { trackingStart: '2026-10-13' });
  assert.deepEqual([late.count, late.start, late.incomplete], [1, '2026-10-13', false]);
  const ix = index(trades);
  assert.equal(M.tradeProfile(ix, M.periodOf('day', today, today), ['j'], today).count, 1);
  const empty = M.tradeProfile(ix, week, ['joel'], today);
  assert.match(text(doc(empty)), /trades may be missing.*No closed trades recorded/);
});

test('a coverage gap qualifies recorded trades even without equity. An ordinary open day has no warning', () => {
  const day = { date: today, coverage: 'partial', desks: {} };
  const trades = [close(1, '10')];
  assert.equal(profile(trades, { days: [day] }).incomplete, false);
  const gap = profile(trades, { days: [{ ...day, partialReasons: ['history_gap'] }] });
  const panel = doc(gap);
  assert.match(text(panel), /Only recorded trades are shown/);
  assert.equal(metricText(panel)[2], '+€ 10,00 SYM1 (J)');
});
