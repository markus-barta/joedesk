import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { NOW, at, ingress, preflightSnapshot, read, valid } from '../scripts/browser/board.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';
import { decimalUnits as units, unitsDecimal } from '../contracts/decimal.mjs';

// Package CI reaches the daily checks for Summary and Curve through desk-session.mjs.
import './history-daily-moves.mjs';
import './history-day-breadth.mjs';
import './history-day-extremes.mjs';

const M = await import('../public/joe/results-model.js');
const { tradeProfileHtml } = await builders('results.js', ['tradeProfileHtml']);
const mon = '2026-10-12', tue = '2026-10-13', today = '2026-10-14', week = M.periodOf('week', today, today);
const base = ingress(valid.results);
const eur = amount => ({ amount, currency: 'EUR' });
function close(n, when, net, desk = 'j', fees = '0') {
  const closedAt = when.includes('T') ? when : `${when}T12:00:00.000Z`;
  return { ...valid.results.trades[0], id: `rt-daily-${n}`, desk, closedAt, openedAt: at(closedAt, -600),
    netEur: eur(net), feesEur: eur(fees), grossEur: eur(unitsDecimal(units(net) + units(fees))) };
}
function index(trades, other = {}, now = NOW) {
  const days = other.days ?? [mon, tue, today].map(date => ({ date, desks: structuredClone(base.days[0].desks) }));
  const record = withTradeSummaries({ ...base, generatedAt: now, trades, days, ...other });
  return M.indexResults(preflightSnapshot('results', record, null, now).value);
}
const profile = (ix, desks = M.DESK_IDS, per = week) => M.tradeProfile(ix, per, desks, today);
const doc = report => htmlDocument(tradeProfileHtml(report, 'All desks · this week'));
const text = el => el.textContent.replace(/\s+/g, ' ').trim();

test('combine selected desks before counting days, including offsetting trades, flat closes and losses after fees', () => {
  const ix = index([close(1, today, '2', 'joel'), close(2, mon, '9.5'), close(3, mon, '-1.5', 'joe'),
    close(4, tue, '-2', 'joe', '3'), close(5, today, '-2'), close(6, mon, '0')]);
  const all = profile(ix);
  assert.deepEqual(all.cadence, { days: 3, up: 1, down: 1, flat: 1, average: units('2'),
    best: { date: mon, count: 3, net: units('8') }, worst: { date: tue, count: 1, net: units('-2') } });
  const panel = doc(all).querySelector('#dailyCadence');
  assert.equal(text(panel.querySelector('h4')), '3 trading days · 1 up · 1 down · 1 flat');
  assert.deepEqual(panel.querySelectorAll('p').map(text), ['Average net per active day +€ 2,00',
    'Best day · Mon 12 Oct 2026 · +€ 8,00 · 3 trades', 'Worst day · Tue 13 Oct 2026 · −€ 2,00 · 1 trade']);
  const j = profile(ix, ['j']);
  assert.deepEqual(j.cadence, { days: 2, up: 1, down: 1, flat: 0, average: units('3.75'),
    best: { date: mon, count: 2, net: units('9.5') }, worst: { date: today, count: 1, net: units('-2') } });
  assert.equal(text(doc(j).querySelector('#dailyCadence h4')), '2 trading days · 1 up · 1 down');
  assert.equal(profile(ix, ['j', 'joel']).cadence.average, units('4.75'));
  assert.equal(profile(ix, ['joel']).cadence, null);
});

test('no summary for empty or single-day selections, even with multiple closes or equity-only dates', () => {
  const record = read('fixtures/results/real/2026-10-22-paper-proof.json');
  const ix = M.indexResults(preflightSnapshot('results', ingress(record), null, record.receivedAt).value);
  const end = '2026-10-23', real = M.tradeProfile(ix, M.periodOf('week', end, end), M.DESK_IDS, end);
  assert.equal(real.count, 2);
  assert.ok(ix.dates.length > 1);
  const two = index([close(1, mon, '4'), close(2, tue, '7'), close(3, tue, '-2')]);
  for (const report of [profile(index([])), real, profile(two, ['j'], M.periodOf('day', tue, today))]) {
    const panel = doc(report);
    assert.equal(report.cadence, null);
    assert.equal(panel.querySelector('#dailyCadence'), null);
    assert.equal(panel.querySelectorAll('dd').length, report.count ? 6 : 0);
  }
});

test('the 23-hour Vienna spring day includes both sides of the skipped hour and ends at local midnight', () => {
  const end = '2026-03-29', now = '2026-03-29T22:00:00.000Z';
  const trades = [close(1, '2026-03-28T22:59:59.999Z', '-1'), close(2, '2026-03-28T23:00:00.000Z', '1'),
    close(3, '2026-03-29T00:59:59.999Z', '2'), close(4, '2026-03-29T01:00:00.000Z', '3'),
    close(5, at(now, -0.001), '4'), close(6, now, '-100')];
  const ix = index(trades, { trackingStart: '2026-03-28', days: [] }, now);
  const report = M.tradeProfile(ix, M.periodOf('week', end, '2026-03-30'), ['j'], '2026-03-30');
  assert.deepEqual(report.cadence, { days: 2, up: 1, down: 1, flat: 0, average: units('4.5'),
    best: { date: end, count: 4, net: units('10') }, worst: { date: '2026-03-28', count: 1, net: units('-1') } });
});

test('Vienna midnight, period, tracking start, today and the earlier of generation and receipt bound the same closes', () => {
  const start = '2026-10-11T22:00:00.000Z';
  const trades = [close(1, at(start, -0.001), '100'), close(2, start, '1'), close(3, tue, '2'),
    close(4, NOW, '3'), close(5, at(NOW, 1), '-100')];
  const ix = index(trades, { generatedAt: at(NOW, 2) }), report = profile(ix);
  assert.deepEqual(report.cadence, { days: 3, up: 3, down: 0, flat: 0, average: units('2'),
    best: { date: today, count: 1, net: units('3') }, worst: { date: mon, count: 1, net: units('1') } });
  assert.equal(report.incomplete, false);
  const earlier = profile(index(trades, { generatedAt: at(NOW, -1) }));
  assert.equal(earlier.cadence.average, units('1.5'));
  assert.deepEqual(M.tradeProfile(ix, week, ['j'], tue).cadence, earlier.cadence);
  assert.equal(profile(index(trades, { trackingStart: tue, days: [] })).cadence.average, units('2.5'));
  assert.equal(profile(index(trades, { trackingStart: today, days: [] })).cadence, null);
});

test('both occurrences of the repeated Vienna hour belong to one day even without day summaries', () => {
  const end = '2026-10-25';
  const ix = index([close(1, '2026-10-24T21:59:59.999Z', '-1'), close(2, '2026-10-24T22:00:00.000Z', '1'),
    close(3, '2026-10-25T00:30:00.000Z', '2'), close(4, '2026-10-25T01:30:00.000Z', '3')],
    { days: [] }, '2026-10-25T16:00:00.000Z');
  const report = M.tradeProfile(ix, M.periodOf('week', end, end), ['j'], end);
  assert.deepEqual(report.cadence.best, { date: end, count: 3, net: units('6') });
  assert.equal(report.cadence.average, units('2.5'));
  assert.match(text(doc(report)), /Only recorded trades are shown/);
});

test('classify exact daily sums at half a cent and round the average only once, including flat days', () => {
  const trades = [close(1, mon, '0.0025'), close(2, mon, '0.0025'), close(3, tue, '0.00499999')];
  const two = profile(index(trades));
  assert.deepEqual([two.cadence.up, two.cadence.flat, two.cadence.average], [1, 1, 0n]);
  assert.equal(text(doc(two).querySelector('#dailyCadence p')), 'Average net per active day € 0,00');
  const three = profile(index([...trades, close(4, today, '-0.005')]));
  assert.deepEqual([three.cadence.up, three.cadence.down, three.cadence.flat], [1, 1, 1]);
  assert.equal(text(doc(three).querySelector('#dailyCadence .loss')), '−€ 0,01');
  const losses = profile(index([close(1, mon, '-1.01'), close(2, tue, '-1')])).cadence;
  assert.deepEqual([losses.up, losses.down, losses.best.date, losses.average], [0, 2, tue, units('-1.01')]);
});

test('equal days name the first and last dates like Results, even when all are flat', () => {
  const ix = index([close(1, today, '0'), close(2, tue, '-1'), close(3, mon, '0'), close(4, tue, '1')]);
  const report = profile(ix), { bestDay, worstDay } = M.rollup(ix, week, M.DESK_IDS, { today, cut: { desks: ['j'] } });
  assert.deepEqual([report.cadence.best.date, report.cadence.worst.date], [bestDay.date, worstDay.date]);
  assert.equal(text(doc(report).querySelector('#dailyCadence h4')), '3 trading days · 0 up · 0 down · 3 flat');
  assert.doesNotMatch(text(doc(report).querySelector('#dailyCadence')), /[+−]/);
});

test('rank by exact net even when both days display the same large amount', () => {
  const report = profile(index([close(1, mon, '123456789012345678901.125'), close(2, tue, '123456789012345678901.12500001')]));
  assert.deepEqual([report.cadence.best.date, report.cadence.worst.date], [tue, mon]);
  assert.equal(report.cadence.average, units('123456789012345678901.13'));
  assert.deepEqual(doc(report).querySelectorAll('#dailyCadence .gain').map(text), Array(3).fill('+€ 123.456.789.012.345.678.901,13'));
});
