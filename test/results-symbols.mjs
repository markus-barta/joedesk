import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { at, ingress, preflightSnapshot, valid } from '../scripts/browser/board.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';

const M = await import('../public/joe/results-model.js');
const { tradeProfileHtml, symbolMoversHtml, feeReportHtml } = await builders('results.js',
  ['tradeProfileHtml', 'symbolMoversHtml', 'feeReportHtml']);
const file = new URL('../docs/results-symbols/results-symbols.html', import.meta.url);
const html = readFileSync(file, 'utf8');
const day = '2026-10-14', now = day + 'T17:42:22.000Z';
const period = M.periodOf('day', day, day);
const eur = amount => ({ amount, currency: 'EUR' });
const trades = [
  [13, 'j', 'ALP', '13', '1', '12'],
  [14, 'joe', 'ALP', '-7', '2', '-9'],
  [15, 'joel', 'ALP', '-4', '4', '-8'],
  [16, 'j', 'BIR', '3.50', '0.50', '3'],
  [17, 'joe', 'CED', '1.50', '0.50', '1'],
].map(([hour, desk, symbol, gross, cost, net]) => {
  const closedAt = `${day}T${hour}:00:00.000Z`;
  return { ...valid.results.trades[0], id: `rt-symbols-${hour}`, desk, symbol, closedAt, openedAt: at(closedAt, -600),
    grossEur: eur(gross), feesEur: eur(cost), netEur: eur(net) };
});
const record = withTradeSummaries({ ...ingress(valid.results), generatedAt: now, trades });
const ix = M.indexResults(preflightSnapshot('results', record, null, now).value);
const time = r => new Date(r.closedAt).toLocaleTimeString('en-GB', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit' });
const name = r => ({ j: 'J', joe: 'Joe', joel: 'Joel' })[r.desk];
const text = el => el.textContent.replace(/\s+/g, ' ').trim();
const lines = (doc, selector) => doc.querySelectorAll(selector).map(text);
const money = units => (units < 0n ? '−€' : '+€') + Math.abs(M.unitsCents(units)).toFixed(2);
const count = n => n + (n === 1 ? ' close' : ' closes');
const cells = row => lines(row, 'th, td');
// The board uses decimal commas and calls a closed record a trade.
const englishAmounts = str => str.replace(/€ (\d+),/g, '€$1.');
const printed = str => englishAmounts(str).replace(/ trade(s?)\b/g, ' close$1');

function example() {
  const document = htmlDocument(html);
  runInNewContext(html.match(/<script>([\s\S]+?)<\/script>/)[1], { document }, { filename: file.pathname });
  return document;
}

function press(doc, selector) {
  const button = doc.querySelector(selector);
  assert.ok(button && !button.hidden && !button.hasAttribute('disabled'), selector);
  button.onclick();
}

function checkReports(doc, scope, selectedTime) {
  const desks = scope === 'All desks' ? M.DESK_IDS : [scope.toLowerCase()];
  const rows = M.tradesOn(ix, day, desks);
  const profile = M.tradeProfile(ix, period, desks, day);
  const movers = M.symbolMovers(ix, period, desks, day);
  const fees = M.feesBySymbol(ix, period, desks, day);
  for (const report of [profile, movers, fees]) assert.equal(report.incomplete, false);
  assert.equal(profile.count, rows.length);
  assert.equal(movers.symbols, fees.rows.length);
  assert.equal(text(doc.querySelector('#scope')), scope + ' · ' + count(rows.length));
  assert.equal(text(doc.querySelector('#desk-net')), money(fees.total.net) + ' net');
  assert.deepEqual(lines(doc, '.close:not([hidden])'), rows.map(r =>
    `${time(r)} ${name(r)} ${r.symbol} ${money(r.units.gross)} ${money(-r.units.fees)} ${money(r.units.net)}`));

  const active = rows.find(r => time(r) === selectedTime);
  const group = fees.rows.find(r => r.symbol === active.symbol);
  const members = rows.filter(r => r.symbol === active.symbol);
  assert.deepEqual(lines(doc, '.close[aria-pressed="true"] time'), [selectedTime]);
  assert.deepEqual(lines(doc, '.close.marked time'), members.map(time));
  assert.deepEqual(lines(doc, '#fees .marked b'), [group.symbol]);
  assert.equal(text(doc.querySelector('#tracing')), group.symbol + ' · ' + count(group.count));
  assert.deepEqual(lines(doc, '.math strong'), [money(group.gross), money(group.fees).slice(1), money(group.net)]);
  assert.equal(text(doc.querySelector('#sum')), members.length < 2 ? '' :
    members.map((r, i) => i ? money(r.units.net).replace('€', ' €') : money(r.units.net)).join(' ') + ' = ' + money(group.net));
  assert.deepEqual(lines(doc, 'mark').map(s => s.replace(' ', '')), members.length < 2 ? [] : [money(active.units.net)]);

  const boardTrades = htmlDocument(tradeProfileHtml(profile, scope));
  const pair = profile.tradeExtremes;
  const extremes = pair ? [pair.best, pair.worst] : [];
  assert.deepEqual(lines(doc, '#trades .marked b'), extremes.some(r => r.id === active.id) ? [group.symbol] : []);
  assert.deepEqual(lines(doc, '#trades p:not(.empty)'), extremes.map((r, i) =>
    `${i ? 'Worst' : 'Best'} trade ${r.symbol} ${name(r)} · ${time(r)} ${money(r.units.net)}`));
  assert.deepEqual(lines(boardTrades, '#tradeExtremes p').map(englishAmounts),
    extremes.map((r, i) => `${i ? 'Worst' : 'Best'} trade · ${r.symbol} (${name(r)}) · ${money(r.units.net)} · 14 Oct ${time(r)}`));
  if (!pair) {
    assert.equal(boardTrades.querySelector('#tradeExtremes'), null);
    assert.match(text(doc.querySelector('#trades')), /Only one close.*at least two closes/);
    assert.doesNotMatch(text(doc.querySelector('#rank')), /ranks/);
  } else {
    const rank = (items, value) => 1 + items.filter(i => i.net > value).length;
    assert.equal(text(doc.querySelector('#rank')), `${name(active)} at ${selectedTime} ranks ${rank(rows, active.net)} of ${rows.length} by net. ` +
      `${group.symbol} ranks ${rank(fees.rows, group.net)} of ${movers.symbols} by combined net.`);
  }

  const boardSymbols = htmlDocument(symbolMoversHtml(movers, scope));
  const expected = [movers.best, movers.worst];
  assert.deepEqual(lines(doc, '#symbols .marked b'), expected.some(r => r?.symbol === group.symbol) ? [group.symbol] : []);
  assert.deepEqual(lines(doc, '#symbols p'), expected.map((r, i) => r ?
    `${i ? 'Worst' : 'Best'} ${r.symbol} ${count(r.count)} ${money(r.net)}` : i ? 'No losing symbols.' : 'No winning symbols.'));
  assert.deepEqual(lines(boardSymbols, 'p').slice(1).map(printed), expected.map((r, i) => r ?
    `${i ? 'Worst' : 'Best'} · ${r.symbol} ${money(r.net)} · ${count(r.count)}` : i ? 'No losing symbols.' : 'No winning symbols.'));

  const boardFees = htmlDocument(feeReportHtml(fees, scope, 0));
  const amounts = r => [money(r.gross), money(-r.fees), money(r.net)];
  const feeRows = fees.rows.map(r => [r.symbol + ' ' + count(r.count), ...amounts(r)]);
  const fromBoard = row => cells(row).map(printed);
  assert.deepEqual(doc.querySelectorAll('#fees tr').map(cells), feeRows);
  assert.deepEqual(boardFees.querySelectorAll('tbody tr').map(fromBoard), feeRows);
  const total = ' ' + count(fees.total.count);
  assert.deepEqual(cells(doc.querySelector('#total tr')), [scope + total, ...amounts(fees.total)]);
  assert.deepEqual(fromBoard(boardFees.querySelector('tfoot tr')), ['Total' + total, ...amounts(fees.total)]);
}

test('the offline, script-free opening answers the ALP question with all three Results disclosures', () => {
  const doc = htmlDocument(html);
  assert.match(readFileSync(new URL('./README.md', file), 'utf8'), /\]\(\.\/results-symbols\.html\)/);
  assert.doesNotMatch(html, /\b(?:src|href|action|poster)\s*=|https?:|@import|url\(|\b(?:fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|clipboard|sendBeacon)\b/i);
  assert.equal(doc.querySelector('input, form, iframe'), null);
  assert.deepEqual(lines(doc, 'details[open] summary'), ['Trade profile', 'Best and worst symbols', 'Gross, fees and net by symbol']);
  assert.match(text(doc.querySelector('header')), /Synthetic paper closes.*14 October 2026 · Vienna time/);
  assert.equal(text(doc.querySelector('h1')), 'How can ALP be my best trade and my worst symbol?');
  assert.match(text(doc.querySelector('#answer')), /J’s \+€12.00 ALP.*Joe’s −€9.00.*Joel’s −€8.00.*−€5.00/);
  checkReports(doc, 'All desks', '15:00');
});

for (const [scope, total] of [['All desks', '−€1.00'], ['J', '+€15.00'], ['Joe', '−€8.00'], ['Joel', '−€8.00']]) {
  test(`${scope} · trace each symbol and close against the Results model and HTML builders`, () => {
    const doc = example();
    doc.querySelectorAll('[data-desk]').find(b => b.dataset.desk === scope).onclick();
    const rows = M.tradesOn(ix, day, scope === 'All desks' ? M.DESK_IDS : [scope.toLowerCase()]);
    const symbols = [...new Set(rows.map(r => r.symbol))];
    assert.deepEqual(lines(doc, '[data-desk][aria-pressed="true"]'), [scope]);
    assert.deepEqual(lines(doc, '[data-symbol]:not([hidden])'), symbols);
    assert.equal(text(doc.querySelector('#total strong')), total);
    for (const symbol of symbols) {
      press(doc, `[data-symbol="${symbol}"]`);
      assert.deepEqual(lines(doc, '[data-symbol][aria-pressed="true"]'), [symbol]);
      checkReports(doc, scope, time(rows.find(r => r.symbol === symbol)));
    }
    for (const row of rows) {
      const button = doc.querySelectorAll('.close').find(b => text(b.querySelector('time')) === time(row));
      button.onclick();
      assert.deepEqual(lines(doc, '[data-symbol][aria-pressed="true"]'), [row.symbol]);
      checkReports(doc, scope, time(row));
    }
  });
}

test('keep a valid close, discard BIR outside J and restore the entire opening on reset', () => {
  const doc = example();
  const opening = lines(doc, 'h1, #answer, #status');
  press(doc, '[data-symbol="BIR"]');
  press(doc, '[data-desk="J"]');
  checkReports(doc, 'J', '18:00');
  press(doc, '[data-desk="Joe"]');
  checkReports(doc, 'Joe', '16:00');
  assert.deepEqual(lines(doc, '[data-symbol][aria-pressed="true"]'), ['ALP']);
  assert.doesNotMatch(lines(doc, 'h1, #answer, #status, .trace, details').join(' '), /BIR|18:00|no losing symbols/i);
  press(doc, '[data-desk="Joel"]');
  checkReports(doc, 'Joel', '17:00');
  for (const panel of doc.querySelectorAll('details')) panel.open = false;
  press(doc, '#reset');
  assert.ok(doc.querySelectorAll('details').every(panel => panel.open));
  assert.deepEqual(lines(doc, 'h1, #answer, #status'), opening);
  checkReports(doc, 'All desks', '15:00');
});
