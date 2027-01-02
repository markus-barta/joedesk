import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { NOW, at, ingress, preflightSnapshot, read, valid } from '../scripts/browser/board.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';
import { decimalUnits as units, unitsDecimal } from '../contracts/decimal.mjs';

// Package CI reaches the selected-desk checks for Summary and Curve through desk-session.mjs.
import './history-desk-breakdown.mjs';
import './history-drawdown.mjs';

const [M, { tradeProfileHtml, renderBreakdown, renderTradeReports, forgetResults, RS }] = await Promise.all([
  import('../public/joe/results-model.js'), builders('results.js', ['tradeProfileHtml', 'renderBreakdown', 'renderTradeReports']),
]);
const today = '2026-10-14', week = M.periodOf('week', today, today), day = M.periodOf('day', today, today);
const eur = amount => ({ amount, currency: 'EUR' });
function close(n, desk, net, { closedAt = NOW, fees = '0' } = {}) {
  return { ...valid.results.trades[0], id: `rt-desk-${n}`, desk, closedAt, openedAt: at(closedAt, -600),
    netEur: eur(net), feesEur: eur(fees), grossEur: eur(unitsDecimal(units(net) + units(fees))) };
}
function index(trades, other = {}) {
  const record = withTradeSummaries({ ...ingress(valid.results), trades, ...other });
  return M.indexResults(preflightSnapshot('results', record, null, NOW).value);
}
const breakdown = (ix, desks = M.DESK_IDS, per = week) => M.deskBreakdown(ix, per, desks, today);
const doc = report => htmlDocument(tradeProfileHtml(report, 'All desks · this week'));
const text = el => el.textContent.replace(/\s+/g, ' ').trim();
const panelLines = panel => panel.querySelectorAll('#deskBreakdown p').map(text);
const lines = report => panelLines(doc(report));

// Keep the same open disclosure and By desk card through scope and report changes.
function summary(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document'), selected = RS.desk;
  const page = htmlDocument('<div id="breakdown"></div><details id="tradeProfile"><div class="card"></div></details>');
  const profile = page.querySelector('#tradeProfile');
  profile.open = true;
  t.after(() => {
    forgetResults();
    RS.desk = selected;
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: page });
  return (ix, per = week, desk = 'all') => {
    RS.desk = desk;
    const view = { ix, today }, desks = desk === 'all' ? M.DESK_IDS : [desk];
    const roll = ids => M.rollup(ix, per, ids, view);
    const rows = ix && [...M.DESK_IDS.map(id => roll([id])), roll(M.DESK_IDS)];
    renderBreakdown(view, per, desks, rows);
    renderTradeReports(view, per, desks, ix ? '' : 'Closed trades unavailable.');
    assert.deepEqual(page.querySelectorAll('#breakdown .brow').map(row => row.dataset.row), ['j', 'joe', 'joel', 'all']);
    assert.equal(page.querySelector('#breakdown .sel').dataset.row, desk);
    return { facts: page.querySelectorAll('#breakdown .facts').map(text), profile: panelLines(profile) };
  };
}

test('real paper closes keep the profile’s coverage warning and show only desks with recorded trades', () => {
  const record = read('fixtures/results/real/2026-10-22-paper-proof.json');
  const ix = M.indexResults(preflightSnapshot('results', ingress(record), null, record.receivedAt).value);
  const end = '2026-10-23', per = M.periodOf('week', end, end);
  const report = M.tradeProfile(ix, per, M.DESK_IDS, end);
  assert.deepEqual(report.byDesk, M.deskBreakdown(ix, per, M.DESK_IDS, end));
  const panel = doc(report);
  assert.match(text(panel), /Only recorded trades are shown/);
  assert.deepEqual(panelLines(panel), ['J · 1 trade · 100 % won · +€ 12,55 net', 'Joe · 1 trade · 0 % won · −€ 3,32 net']);
});

test('classify after fees at half a cent and include flats in count and net but not win rate', t => {
  const ix = index([close(1, 'joe', '-1', { fees: '2' }), close(2, 'j', '3.00000001'), close(3, 'joel', '-0.00499999'),
    close(4, 'j', '0.005'), close(5, 'j', '-0.005'), close(6, 'j', '0.00499999'), close(7, 'joel', '0')]);
  const rows = breakdown(ix), report = M.tradeProfile(ix, week, M.DESK_IDS, today);
  assert.deepEqual(rows, [
    { desk: 'j', count: 4, won: 2, lost: 1, flat: 1, net: units('3.005') },
    { desk: 'joel', count: 2, won: 0, lost: 0, flat: 2, net: units('-0.00499999') },
    { desk: 'joe', count: 1, won: 0, lost: 1, flat: 0, net: units('-1') },
  ]);
  assert.deepEqual(report.byDesk, rows);
  assert.deepEqual(lines(report), ['J · 4 trades · 1 flat · won 2 of 3 (67%) · +€ 3,01 net', 'Joel · 2 trades · all flat · € 0,00 net',
    'Joe · 1 trade · 0 % won · −€ 1,00 net']);
  assert.deepEqual(summary(t)(ix).facts, ['4 trades · 1 flat · won 2 of 3 (67%) · fees € 0,00', '1 trade · 0 % won · fees € 2,00',
    '2 trades · all flat · fees € 0,00', '7 trades · 3 flat · won 2 of 4 (50%) · fees € 2,00']);
  assert.deepEqual(breakdown(ix, ['joe', 'joel']), rows.slice(1));
});

test('By desk and Trade profile distinguish equal totals across report, desk and period changes', t => {
  const show = summary(t);
  const trades = [3, 0, 0, 1, 1, 1].map((net, i) => {
    const closedAt = at(NOW, i - 60), trade = close(i, i < 3 ? 'j' : 'joe', String(net), { closedAt });
    return { ...trade, symbol: 'ALP', quantity: '1', exitPrice: { amount: String(20 + net), currency: 'USD' },
      fx: { ...trade.fx, rate: '1', observedAt: closedAt } };
  });
  const a = index(trades), b = index(trades.map(trade => ({ ...trade, desk: trade.desk === 'j' ? 'joe' : 'j' })));
  const one = '3 trades · 2 flat · won 1 of 1 (100%)', three = '3 trades · 100 % won';
  const expected = (j, joe) => ({
    facts: [`${j} · fees € 0,00`, `${joe} · fees € 0,00`, 'No trades', '6 trades · 2 flat · won 4 of 4 (100%) · fees € 0,00'],
    profile: [`J · ${j} · +€ 3,00 net`, `Joe · ${joe} · +€ 3,00 net`],
  });
  assert.deepEqual(show(a), expected(one, three));
  assert.deepEqual(show(b), expected(three, one));
  assert.deepEqual(show(b, week, 'j'), { facts: expected(three, one).facts, profile: [] });
  assert.deepEqual(show(b), expected(three, one));
  assert.deepEqual(show(b, M.periodOf('day', '2026-10-13', today)), { facts: Array(4).fill('No trades'), profile: [] });
  assert.deepEqual(show(a), expected(one, three));
  assert.deepEqual(show(null), { facts: Array(4).fill('Unavailable'), profile: [] });
});

test('zero decisions show all flat without a rate and one loss among flats shows zero of one', t => {
  const show = summary(t);
  const flats = [close(1, 'j', '0', { fees: '0.25' }), close(2, 'j', '0'), close(3, 'joe', '0')];
  const ix = index(flats);
  assert.equal(M.tradeProfile(ix, week, M.DESK_IDS, today).small, false);
  assert.deepEqual(show(ix), {
    facts: ['2 trades · all flat · fees € 0,25', '1 trade · all flat · fees € 0,00', 'No trades', '3 trades · all flat · fees € 0,25'],
    profile: ['J · 2 trades · all flat · € 0,00 net', 'Joe · 1 trade · all flat · € 0,00 net'],
  });
  const loss = index([...flats, close(4, 'j', '-1')]);
  assert.equal(M.tradeProfile(loss, week, M.DESK_IDS, today).small, true);
  assert.deepEqual(show(loss), {
    facts: ['3 trades · 2 flat · won 0 of 1 (0%) · fees € 0,25', '1 trade · all flat · fees € 0,00', 'No trades',
      '4 trades · 3 flat · won 0 of 1 (0%) · fees € 0,25'],
    profile: ['Joe · 1 trade · all flat · € 0,00 net', 'J · 3 trades · 2 flat · won 0 of 1 (0%) · −€ 1,00 net'],
  });
});

test('rounded 100% and 0% still disclose a loss or win on both desk comparisons', t => {
  const ix = index([
    ...Array.from({ length: 200 }, (_, i) => close(i, 'j', i === 0 ? '-1' : '1')),
    ...Array.from({ length: 201 }, (_, i) => close(i + 200, 'joe', i === 0 ? '1' : '-1')),
  ]);
  assert.deepEqual(summary(t)(ix), {
    facts: ['200 trades · won 199 of 200 (100%) · fees € 0,00', '201 trades · won 1 of 201 (0%) · fees € 0,00',
      'No trades', '401 trades · 50 % won · fees € 0,00'],
    profile: ['J · 200 trades · won 199 of 200 (100%) · +€ 198,00 net', 'Joe · 201 trades · won 1 of 201 (0%) · −€ 199,00 net'],
  });
});

test('rank exact large totals before rounding and allow the amount to wrap between thousands groups', () => {
  const large = '123456789012345678901.125';
  const ix = index([close(1, 'j', large), close(2, 'j', '0'), close(3, 'joel', large + '00001')]);
  const rows = breakdown(ix);
  assert.deepEqual(rows.map(r => r.desk), ['joel', 'j']);
  assert.equal(rows[0].net - rows[1].net, 1n);
  const panel = doc(M.tradeProfile(ix, week, M.DESK_IDS, today)).querySelector('#deskBreakdown');
  assert.deepEqual(panel.querySelectorAll('.gain').map(text), Array(2).fill('+€ 123.456.789.012.345.678.901,13'));
  assert.ok(panel.querySelector('wbr'));
});

test('equal net totals put more trades first, then desk names in alphabetical order', () => {
  const trades = [close(1, 'joel', '-2'), close(2, 'j', '-1'), close(3, 'joe', '0'), close(4, 'joe', '-1'), close(5, 'joel', '1')];
  const ix = index(trades), rows = breakdown(ix);
  assert.deepEqual(rows.map(r => r.desk), ['joe', 'joel', 'j']);
  const reversed = index(trades.toReversed()), desks = ['joel', 'joe', 'j'];
  assert.deepEqual(breakdown(reversed, desks), rows);
  assert.deepEqual(lines(M.tradeProfile(reversed, week, desks, today)),
    lines(M.tradeProfile(ix, week, M.DESK_IDS, today)));
});

test('no breakdown for empty, single-desk or single-active-desk selections', () => {
  const ix = index([close(1, 'j', '1'), close(2, 'j', '2'), close(3, 'joe', '3', { closedAt: at(NOW, -86400) })]);
  for (const [source, desks, per] of [[index([]), M.DESK_IDS, week], [ix, ['j'], week], [ix, ['j', 'joel'], week], [ix, M.DESK_IDS, day]]) {
    assert.equal(breakdown(source, desks, per), null);
    assert.equal(doc(M.tradeProfile(source, per, desks, today)).querySelector('#deskBreakdown'), null);
  }
});

test('Vienna midnight, tracking start, today and the earlier of generation and receipt bound every desk', () => {
  const monday = '2026-10-11T22:00:00.000Z';
  const trades = [close(1, 'joe', '100', { closedAt: at(monday, -0.001) }), close(2, 'j', '1', { closedAt: monday }),
    close(3, 'joe', '2', { closedAt: at(NOW, -86400) }), close(4, 'joel', '3'), close(5, 'j', '100', { closedAt: at(NOW, 1) })];
  const ix = index(trades, { generatedAt: at(NOW, 2) }), rows = breakdown(ix);
  assert.deepEqual(rows.map(r => [r.desk, r.net]), [['joel', units('3')], ['joe', units('2')], ['j', units('1')]]);
  assert.deepEqual(breakdown(index(trades, { generatedAt: at(NOW, -1) })), rows.slice(1));
  assert.deepEqual(M.deskBreakdown(ix, week, M.DESK_IDS, '2026-10-13'), rows.slice(1));
  assert.deepEqual(breakdown(index(trades, { trackingStart: '2026-10-13' })), rows.slice(0, 2));
});
