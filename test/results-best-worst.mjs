import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { NOW, at, ingress, preflightSnapshot, read, valid } from '../scripts/browser/board.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';
import { decimalUnits as units, unitsDecimal } from '../contracts/decimal.mjs';

const [M, { tradeProfileHtml, renderTradeReports, resultsToday, forgetResults }] = await Promise.all([
  import('../public/joe/results-model.js'), builders('results.js', ['tradeProfileHtml', 'renderTradeReports']),
]);
const today = '2026-10-14', week = M.periodOf('week', today, today), day = M.periodOf('day', today, today);
const eur = amount => ({ amount, currency: 'EUR' });
function close(n, symbol, net, { desk = 'j', closedAt = NOW, fees = '0' } = {}) {
  return { ...valid.results.trades[0], id: `rt-best-worst-${n}`, symbol, desk, closedAt, openedAt: at(closedAt, -600),
    netEur: eur(net), feesEur: eur(fees), grossEur: eur(unitsDecimal(units(net) + units(fees))) };
}
function index(trades, other = {}, receivedAt = NOW) {
  const record = withTradeSummaries({ ...ingress(valid.results), trades, ...other });
  return M.indexResults(preflightSnapshot('results', record, null, receivedAt).value);
}
const profile = (ix, desks = M.DESK_IDS, per = week) => M.tradeProfile(ix, per, desks, today);
const doc = report => htmlDocument(tradeProfileHtml(report, 'All desks · this week'));
const text = el => el.textContent.replace(/\s+/g, ' ').trim();
const panelLines = panel => panel.querySelectorAll('#tradeExtremes p').map(text);
const lines = report => panelLines(doc(report));

test('rank individual closes after fees even when both extremes have the same symbol', () => {
  const report = profile(index([close(1, 'ABC', '5', { closedAt: at(NOW, -600) }),
    close(2, 'ABC', '-4', { desk: 'joe', fees: '10' }), close(3, 'DEF', '3')]));
  assert.deepEqual(lines(report), ['Best trade · ABC (J) · +€ 5,00 · 14 Oct 19:32',
    'Worst trade · ABC (Joe) · −€ 4,00 · 14 Oct 19:42']);
});

test('both trades can be gains, losses or flat without changing the largest win and loss', () => {
  const pair = (a, b) => profile(index([close(1, 'A', a), close(2, 'B', b)]));
  const wins = pair('1', '2'), losses = pair('-2', '-1'), flat = pair('-0.00499999', '0');
  for (const report of [wins, losses, flat]) {
    assert.deepEqual([report.tradeExtremes.best.symbol, report.tradeExtremes.worst.symbol], ['B', 'A']);
  }
  assert.equal(wins.worst, null);
  assert.equal(losses.best, null);
  assert.deepEqual([flat.best, flat.worst], [null, null]);
  assert.equal(doc(wins).querySelectorAll('#tradeExtremes .gain').length, 2);
  assert.equal(doc(losses).querySelectorAll('#tradeExtremes .loss').length, 2);
  assert.deepEqual(lines(flat), ['Best trade · B (J) · € 0,00 · 14 Oct 19:42', 'Worst trade · A (J) · € 0,00 · 14 Oct 19:42']);
});

test('compare exact net before rounding and allow long amounts to wrap', () => {
  const large = '123456789012345678901.125';
  const report = profile(index([close(1, 'MID', large), close(2, 'HIGH', large + '00001'), close(3, 'LOW', '123456789012345678901.12499999')]));
  assert.deepEqual([report.tradeExtremes.best.symbol, report.tradeExtremes.worst.symbol], ['HIGH', 'LOW']);
  const panel = doc(report);
  assert.deepEqual(panel.querySelectorAll('#tradeExtremes .gain').map(text),
    ['+€ 123.456.789.012.345.678.901,13', '+€ 123.456.789.012.345.678.901,12']);
  assert.ok(panel.querySelector('#tradeExtremes wbr'));
});

test('ties follow close time then ID, showing two distinct closes when every net is equal', () => {
  const trades = [close(3, 'C', '1'), close(2, 'B', '1', { closedAt: at(NOW, -60) }), close(1, 'A', '1')];
  const tied = profile(index(trades));
  assert.deepEqual([tied.tradeExtremes.best.symbol, tied.tradeExtremes.worst.symbol], ['B', 'C']);
  const reversedTrades = trades.toReversed(), reversed = profile(index(reversedTrades));
  assert.deepEqual(reversed.tradeExtremes, tied.tradeExtremes);
  assert.equal(tradeProfileHtml(reversed, 'This week'), tradeProfileHtml(tied, 'This week'));
  const mixed = profile(index([...reversedTrades, close(5, 'E', '-1'), close(4, 'D', '-1')]));
  assert.deepEqual([mixed.tradeExtremes.best.symbol, mixed.tradeExtremes.worst.symbol], ['B', 'D']);
});

test('hide below two trades after filtering by Vienna period, desk, tracking start and report cutoff', () => {
  const monday = '2026-10-11T22:00:00.000Z';
  const trades = [close(1, 'OLD', '100', { closedAt: at(monday, -0.001) }), close(2, 'MON', '4', { closedAt: monday }),
    close(3, 'NOW', '-1', { desk: 'joe' }), close(4, 'LATE', '-100', { closedAt: at(NOW, 1) })];
  const ix = index(trades, { generatedAt: at(NOW, 2) });
  assert.deepEqual(lines(profile(ix)), ['Best trade · MON (J) · +€ 4,00 · 12 Oct 00:00',
    'Worst trade · NOW (Joe) · −€ 1,00 · 14 Oct 19:42']);
  for (const report of [profile(index([])), profile(ix, ['j']), profile(ix, M.DESK_IDS, day),
    profile(index(trades, { trackingStart: today })), profile(index(trades, { generatedAt: at(NOW, -1) }))]) {
    assert.equal(report.tradeExtremes, null);
    assert.equal(doc(report).querySelector('#tradeExtremes'), null);
  }
});

test('real paper closes keep the existing partial coverage warning and signed euro amounts', () => {
  const record = read('fixtures/results/real/2026-10-22-paper-proof.json');
  const ix = M.indexResults(preflightSnapshot('results', ingress(record), null, record.receivedAt).value);
  const end = '2026-10-23', report = M.tradeProfile(ix, M.periodOf('week', end, end), M.DESK_IDS, end);
  const panel = doc(report);
  assert.match(text(panel), /Only recorded trades are shown/);
  assert.deepEqual(panelLines(panel), ['Best trade · NVDA (J) · +€ 12,55 · 22 Oct 16:56',
    'Worst trade · F (Joe) · −€ 3,32 · 22 Oct 16:46']);
});

// Exercise the disclosure's actual period and desk handoff, including the board clock.
function openReports(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    forgetResults();
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  const page = htmlDocument('<details id="tradeProfile"><div class="card"></div></details>' +
    '<details id="symbolMovers"><div class="card"></div></details>');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: page });
  const panel = page.querySelector('#tradeProfile'), movers = page.querySelector('#symbolMovers');
  panel.open = movers.open = true;
  return (ix, period, desks = M.DESK_IDS, anchor) => {
    const today = resultsToday(ix.meta.receivedAt);
    const per = M.periodOf(period, anchor ?? today, today, ix.meta.trackingStart);
    renderTradeReports({ ix, today }, per, desks, '');
    return { scope: text(panel.querySelector('p')), symbols: text(movers.querySelector('p')), closes: panelLines(panel) };
  };
}

test('All time distinguishes identical Vienna close times a year apart and dates both report scopes', t => {
  const show = openReports(t);
  const ix = index([close(1, 'ALP', '5', { closedAt: '2025-10-14T17:42:22.000Z' }), close(2, 'ALP', '-2')],
    { trackingStart: '2025-10-01', generatedAt: NOW });
  assert.deepEqual(show(ix, 'all'), {
    scope: 'All desks · All time · since 1 Oct 2025 · 2 closed paper trades · small sample',
    symbols: 'All desks · All time · since 1 Oct 2025 · 1 symbol',
    closes: ['Best trade · ALP (J) · +€ 5,00 · 14 Oct 2025 19:42', 'Worst trade · ALP (J) · −€ 2,00 · 14 Oct 2026 19:42'],
  });
});

test('a multi-year desk report dates both extremes in one repeated Vienna hour across period switches', t => {
  const show = openReports(t);
  const ix = index([close(1, 'ALP', '5', { closedAt: '2025-10-26T00:30:00.000Z' }),
    close(2, 'ALP', '-2', { closedAt: '2025-10-26T01:30:00.000Z' }), close(3, 'BET', '9', { desk: 'joe' })],
    { trackingStart: '2025-10-01' });
  assert.equal(show(ix, 'all').closes[0], 'Best trade · BET (Joe) · +€ 9,00 · 14 Oct 2026 19:42');
  const j = show(ix, 'all', ['j']);
  assert.equal(j.scope, 'J · All time · since 1 Oct 2025 · 2 closed paper trades · small sample');
  assert.deepEqual(j.closes, ['Best trade · ALP (J) · +€ 5,00 · 26 Oct 2025 02:30 CEST',
    'Worst trade · ALP (J) · −€ 2,00 · 26 Oct 2025 02:30 CET']);
  assert.deepEqual(show(ix, 'month', ['j'], '2025-10-26').closes, ['Best trade · ALP (J) · +€ 5,00 · 26 Oct 02:30 CEST',
    'Worst trade · ALP (J) · −€ 2,00 · 26 Oct 02:30 CET']);
  assert.deepEqual(show(ix, 'all', ['j']), j);
  assert.deepEqual(show(ix, 'all', ['joe']).closes, []);
});

test('a week first shows both years at Vienna New Year while UTC is still in December', t => {
  const show = openReports(t);
  const before = '2025-12-31T22:59:00.000Z', after = '2025-12-31T23:01:00.000Z';
  const trades = [close(1, 'ALP', '5', { closedAt: before }), close(2, 'BET', '-1', { closedAt: at(before, -600) })];
  const weekAt = now => show(index(trades, { trackingStart: '2025-10-01', days: [], generatedAt: now }, now), 'week');
  assert.deepEqual(weekAt(before).closes, ['Best trade · ALP (J) · +€ 5,00 · 31 Dec 23:59',
    'Worst trade · BET (J) · −€ 1,00 · 31 Dec 23:49']);
  trades.push(close(3, 'BET', '-2', { closedAt: after }));
  assert.deepEqual(weekAt(after).closes, ['Best trade · ALP (J) · +€ 5,00 · 31 Dec 2025 23:59',
    'Worst trade · BET (J) · −€ 2,00 · 1 Jan 2026 00:01']);
});

test('tracking from January keeps All time and the first tracked week compact', t => {
  const show = openReports(t);
  const ix = index([close(1, 'ALP', '5', { closedAt: '2025-12-31T23:15:00.000Z' }),
    close(2, 'BET', '-2', { closedAt: '2026-01-02T09:00:00.000Z' })], { trackingStart: '2026-01-01' });
  const all = show(ix, 'all');
  assert.equal(all.scope, 'All desks · All time · since 1 Jan · 2 closed paper trades · small sample');
  assert.equal(all.symbols, 'All desks · All time · since 1 Jan · 2 symbols');
  assert.deepEqual(all.closes, ['Best trade · ALP (J) · +€ 5,00 · 1 Jan 00:15', 'Worst trade · BET (J) · −€ 2,00 · 2 Jan 10:00']);
  assert.deepEqual(show(ix, 'week', M.DESK_IDS, '2026-01-01').closes, all.closes);
});
