import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { NOW, at, ingress, preflightSnapshot, read, valid } from '../scripts/browser/board.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';
import { decimalUnits as units, unitsDecimal } from '../contracts/decimal.mjs';

// Package CI discovers these Summary tests through desk-session.mjs.
import './results-calendar-keyboard.mjs';
import './results-calendar-today.mjs';
import './results-date-jump.mjs';
import './results-find-symbol.mjs';

const [M, { resultsView, feeProblem, renderTradeReports, symbolMoversHtml }] = await Promise.all([
  import('../public/joe/results-model.js'), builders('results.js', ['feeProblem', 'renderTradeReports', 'symbolMoversHtml']),
]);
const today = '2026-10-14', week = M.periodOf('week', today, today), day = M.periodOf('day', today, today);
const eur = amount => ({ amount, currency: 'EUR' });
function close(n, symbol, net, { desk = 'j', closedAt = NOW, fees = '0' } = {}) {
  return { ...valid.results.trades[0], id: `rt-mover-${n}`, symbol, desk, closedAt, openedAt: at(closedAt, -600),
    netEur: eur(net), feesEur: eur(fees), grossEur: eur(unitsDecimal(units(net) + units(fees))) };
}
function index(trades, other = {}) {
  const record = withTradeSummaries({ ...ingress(valid.results), trades, ...other });
  return M.indexResults(preflightSnapshot('results', record, null, NOW).value);
}
const movers = (ix, desks = M.DESK_IDS, per = week) => M.symbolMovers(ix, per, desks, today);
const doc = report => htmlDocument(symbolMoversHtml(report, 'All desks · this week'));
const text = el => el.textContent.replace(/\s+/g, ' ').trim();
const panelLines = panel => panel.querySelectorAll('p').map(text);
const lines = report => panelLines(doc(report));

test('combine selected desks by symbol before ranking, counting offsetting and flat trades after fees', () => {
  const ix = index([close(1, 'ABC', '10'), close(2, 'ABC', '-9', { desk: 'joe' }), close(3, 'ABC', '-1'),
    close(4, 'DEF', '2'), close(5, 'DEF', '0'), close(6, 'DEF', '1.125', { desk: 'joel' }),
    close(7, 'GHI', '-2', { desk: 'joe', fees: '3' }), close(8, 'JKL', '-1')]);
  const all = movers(ix), fees = M.feesBySymbol(ix, week, M.DESK_IDS, today);
  assert.equal(all.symbols, 4);
  assert.deepEqual(all.best, fees.rows.find(r => r.symbol === 'DEF'));
  assert.deepEqual(all.worst, fees.rows.find(r => r.symbol === 'GHI'));
  assert.deepEqual(lines(all), ['All desks · this week · 4 symbols',
    'Best · DEF +€ 3,13 · 3 trades', 'Worst · GHI −€ 2,00 · 1 trade']);
  const j = movers(ix, ['j']);
  assert.deepEqual([j.symbols, j.best.symbol, j.best.count, j.best.net, j.worst.symbol], [3, 'ABC', 2, units('9'), 'JKL']);
  assert.equal(movers(ix, ['j', 'joe']).best.net, units('2'));
});

test('rank exact large amounts before display rounding and resolve ties alphabetically on both sides', () => {
  const large = '123456789012345678901.125', larger = large + '00001';
  const trades = [close(1, 'Z', larger), close(2, 'Y', '-' + larger), close(3, 'A', large), close(4, 'B', '-' + large),
    close(5, 'D', larger), close(6, 'C', '-' + larger)];
  const report = movers(index(trades));
  assert.deepEqual([report.best.symbol, report.worst.symbol], ['D', 'C']);
  const panel = doc(report);
  assert.equal(text(panel.querySelector('.gain')), '+€ 123.456.789.012.345.678.901,13');
  assert.equal(text(panel.querySelector('.loss')), '−€ 123.456.789.012.345.678.901,13');
  const reversed = movers(index(trades.toReversed()));
  assert.deepEqual(reversed, report);
  assert.equal(symbolMoversHtml(reversed, 'All desks · this week'), panel.innerHTML);
});

test('apply the half-cent threshold to the sum and keep flat symbols out of both extremes', () => {
  const report = movers(index([close(1, 'A', '0.0025'), close(2, 'A', '0.0025'), close(3, 'B', '-0.005')]));
  assert.deepEqual(lines(report).slice(1), ['Best · A +€ 0,01 · 2 trades', 'Worst · B −€ 0,01 · 1 trade']);
  const flat = movers(index([close(1, 'A', '0.00499999'), close(2, 'B', '-0.00499999')]));
  assert.deepEqual([flat.symbols, flat.best, flat.worst], [2, null, null]);
  assert.equal(lines(flat).at(-1), 'All symbols were flat.');
  const one = movers(index([close(1, 'A', '1'), close(2, 'A', '-1')]));
  assert.deepEqual(lines(one).slice(1), ['Flat · A € 0,00 · 2 trades']);
});

test('empty, single-symbol and one-sided selections never invent an opposite result', () => {
  const empty = movers(index([]));
  assert.deepEqual([empty.symbols, empty.best, empty.worst], [0, null, null]);
  const panel = doc(empty);
  assert.equal(panelLines(panel).at(-1), 'No closed trades recorded.');
  assert.doesNotMatch(text(panel), /€|Best|Worst/);
  const win = movers(index([close(1, 'ONE', '1')]));
  const winLines = lines(win);
  assert.match(winLines[0], /1 symbol$/);
  assert.deepEqual(winLines.slice(1), ['Best · ONE +€ 1,00 · 1 trade', 'No losing symbols.']);
  const wins = movers(index([close(1, 'A', '1'), close(2, 'B', '2')]));
  assert.deepEqual([wins.best.symbol, wins.worst], ['B', null]);
  const losses = movers(index([close(1, 'A', '-1'), close(2, 'B', '-2')]));
  assert.deepEqual([losses.best, losses.worst.symbol], [null, 'B']);
  assert.deepEqual(lines(losses).slice(1), ['No winning symbols.', 'Worst · B −€ 2,00 · 1 trade']);
});

test('Vienna midnight, tracking start and the earlier of generation and receipt bound the selection', () => {
  const monday = '2026-10-11T22:00:00.000Z';
  const trades = [close(1, 'OLD', '100', { closedAt: at(monday, -0.001) }), close(2, 'MON', '4', { closedAt: monday }),
    close(3, 'NOW', '-1'), close(4, 'LATE', '-100', { closedAt: at(NOW, 1) })];
  const ix = index(trades, { generatedAt: at(NOW, 2) }), report = movers(ix);
  assert.deepEqual([report.symbols, report.best.symbol, report.worst.symbol], [2, 'MON', 'NOW']);
  assert.equal(movers(ix, ['j'], day).symbols, 1);
  assert.equal(movers(index(trades, { generatedAt: at(NOW, -1) })).worst, null);
  const late = movers(index(trades, { trackingStart: today }));
  assert.deepEqual([late.start, late.symbols, late.best, late.incomplete], [today, 1, null, false]);
  assert.match(text(doc(movers(ix, ['joe']))), /trades may be missing.*No closed trades recorded/);
});

test('real paper closes show partial coverage even when equity is unavailable', () => {
  const record = read('fixtures/results/real/2026-10-22-paper-proof.json');
  const ix = M.indexResults(preflightSnapshot('results', ingress(record), null, record.receivedAt).value);
  const end = '2026-10-23', report = M.symbolMovers(ix, M.periodOf('week', end, end), M.DESK_IDS, end);
  const panel = doc(report);
  assert.match(text(panel), /Only recorded trades are shown/);
  assert.deepEqual(panelLines(panel).slice(-2), ['Best · NVDA +€ 12,55 · 1 trade', 'Worst · F −€ 3,32 · 1 trade']);
});

test('the open summary follows the controls and clears stale or KEEP-conflicting results', t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'document', previous); else delete globalThis.document; });
  const page = htmlDocument('<details id="tradeProfile"><div class="card"></div></details>' +
    '<details id="symbolMovers"><div class="card"></div></details>');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: page });
  const panel = page.querySelector('#symbolMovers');
  panel.open = true;
  const ix = index([close(1, 'ABC', '5', { closedAt: at(NOW, -86400) }), close(2, 'DEF', '-3', { desk: 'joe' })]);
  const ctx = { now: NOW, feeds: {}, states: { results: { state: 'fresh', value: { index: ix } } } };
  const show = (per, desks) => {
    const view = resultsView(ctx);
    renderTradeReports(view, per, desks, feeProblem(view));
    return text(panel);
  };
  assert.match(show(week, M.DESK_IDS), /This week.*ABC.*DEF/);
  show(M.periodOf('ytd', today, today), M.DESK_IDS);
  assert.equal(panelLines(panel)[0], 'All desks · 2026 · tracked from 10 Sep · 2 symbols');
  assert.match(show(day, ['joe']), /Joe · Today.*1 symbol.*No winning symbols.*DEF/);
  assert.doesNotMatch(text(panel), /ABC/);
  assert.match(show(day, ['j']), /No closed trades recorded/);
  ctx.now = at(NOW, 60);
  assert.match(show(week, M.DESK_IDS), /stale/);
  ctx.now = NOW;
  assert.match(show(day, ['joe']), /DEF/);
  ctx.feeds['fleet-config'] = { value: { desks: { keep: ['ABC'] } } };
  assert.match(show(day, ['joe']), /kept-holdings list disagrees/);
  assert.doesNotMatch(text(panel), /ABC|DEF|€/);
});
