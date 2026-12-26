import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { NOW, at, ingress, preflightSnapshot, read, valid } from '../scripts/browser/board.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';
import { decimalUnits as units, unitsDecimal } from '../contracts/decimal.mjs';

const [M, { tradeProfileHtml }] = await Promise.all([
  import('../public/joe/results-model.js'), builders('results.js', ['tradeProfileHtml']),
]);
const today = '2026-10-14', week = M.periodOf('week', today, today), day = M.periodOf('day', today, today);
const eur = amount => ({ amount, currency: 'EUR' });
function close(n, side, net, { desk = 'j', closedAt = NOW, fees = '0' } = {}) {
  return { ...valid.results.trades[0], id: `rt-side-${n}`, side, desk, closedAt, openedAt: at(closedAt, -600),
    netEur: eur(net), feesEur: eur(fees), grossEur: eur(unitsDecimal(units(net) + units(fees))) };
}
function index(trades, other = {}) {
  const record = withTradeSummaries({ ...ingress(valid.results), trades, ...other });
  return M.indexResults(preflightSnapshot('results', record, null, NOW).value);
}
const profile = (ix, desks = M.DESK_IDS, per = week) => M.tradeProfile(ix, per, desks, today);
const doc = report => htmlDocument(tradeProfileHtml(report, 'All desks · this week'));
const text = el => el.textContent.replace(/\s+/g, ' ').trim();
const panelLines = panel => panel.querySelectorAll('#sideSplit p').map(text);
const lines = report => panelLines(doc(report));

test('real paper closes keep their recorded sides, exact after-fee amounts and partial coverage', () => {
  const record = read('fixtures/results/real/2026-10-22-paper-proof.json');
  const ix = M.indexResults(preflightSnapshot('results', ingress(record), null, record.receivedAt).value);
  const copy = structuredClone(ix, { transfer: M.transferables(ix) });
  const end = '2026-10-23', report = M.tradeProfile(copy, M.periodOf('week', end, end), M.DESK_IDS, end);
  assert.deepEqual(report.sides, {
    long: { count: 1, won: 0, lost: 1, flat: 0, net: units('-3.31807079') },
    short: { count: 1, won: 1, lost: 0, flat: 0, net: units('12.5517929') }, unknown: 0,
  });
  const panel = doc(report);
  assert.match(text(panel), /Only recorded trades are shown/);
  assert.deepEqual(panelLines(panel), ['Long · 1 trade · −€ 3,32 net · 0 won · 1 lost', 'Short · 1 trade · +€ 12,55 net · 1 won · 0 lost']);
});

test('classify each net at half a cent and include flats in each side’s exact sum before rounding', () => {
  const ix = index([close(1, 'long', '4.00000001'), close(2, 'short', '0.005'), close(3, 'short', '-0.005'),
    close(4, 'long', '-1', { fees: '2' }), close(5, 'long', '0.00499999', { desk: 'joe' }),
    close(6, 'short', '-0.00499999'), close(7, 'short', '0')]);
  const report = profile(ix), { long, short } = report.sides;
  assert.deepEqual(long, { count: 3, won: 1, lost: 1, flat: 1, net: units('3.005') });
  assert.deepEqual(short, { count: 4, won: 1, lost: 1, flat: 2, net: units('-0.00499999') });
  const totals = M.rollup(ix, week, M.DESK_IDS, { today, cut: { desks: ['j'] } });
  assert.equal(long.net + short.net, totals.units.realised);
  assert.deepEqual(lines(report), ['Long · 3 trades · +€ 3,01 net · 1 won · 1 lost · 1 flat',
    'Short · 4 trades · € 0,00 net · 1 won · 1 lost · 2 flat']);
});

test('empty and single-side desk selections distinguish no trades from a flat trade', () => {
  const ix = index([close(1, 'long', '0'), close(2, 'short', '-2', { desk: 'joe' })]);
  const j = profile(ix, ['j']), joe = profile(ix, ['joe']);
  assert.deepEqual(j.sides.short, { count: 0, won: 0, lost: 0, flat: 0, net: 0n });
  assert.deepEqual(joe.sides.long, j.sides.short);
  assert.deepEqual(lines(j), ['Long · 1 trade · € 0,00 net · 0 won · 0 lost · 1 flat', 'Short · No trades recorded']);
  assert.deepEqual(lines(joe), ['Long · No trades recorded', 'Short · 1 trade · −€ 2,00 net · 0 won · 1 lost']);
  for (const empty of [profile(index([])), profile(ix, ['joel'])]) {
    assert.equal(empty.sides, null);
    const panel = doc(empty);
    assert.equal(panel.querySelector('#sideSplit'), null);
    assert.match(text(panel), /No closed trades recorded/);
  }
});

test('missing and unrecognized sides count only in the overall profile, with no split when all are unknown', () => {
  // Defensive cases outside the validated long/short wire contract.
  const missing = close(1, 'long', '100');
  delete missing.side;
  const trades = [missing, close(2, 'sell', '-80'), close(3, 'buy', '0')];
  const read = trades => profile(M.indexResults({ ...valid.results, trades }));
  const unknown = read(trades);
  assert.equal(unknown.sides, null);
  assert.equal(doc(unknown).querySelector('#sideSplit'), null);
  const inherited = read([close(1, 'constructor', '7'), close(2, '__proto__', '1')]);
  assert.equal(inherited.count, 2);
  assert.equal(inherited.sides, null);
  const mixed = read([...trades, { ...close(4, 'short', '2'), company: 'A\u001flong\u001fB' }]);
  assert.deepEqual([mixed.count, mixed.sides.unknown, mixed.sides.long.count, mixed.sides.short.net], [4, 3, 0, units('2')]);
  assert.deepEqual(lines(mixed), ['Long · No trades recorded', 'Short · 1 trade · +€ 2,00 net · 1 won · 0 lost', 'Side unknown for 3 trades.']);
});

test('Vienna date, tracking start, selected desks and the report cutoff bound both sides', () => {
  const start = '2026-10-11T22:00:00.000Z';
  const trades = [close(1, 'short', '90', { closedAt: at(start, -0.001) }), close(2, 'long', '4', { closedAt: start }),
    close(3, 'short', '3', { desk: 'joe' }), close(4, 'long', '-2', { desk: 'joel' }),
    close(5, 'short', '80', { closedAt: at(NOW, 1) })];
  const ix = index(trades, { generatedAt: at(NOW, 2) }), report = profile(ix, ['j', 'joe']);
  assert.deepEqual([report.sides.long.net, report.sides.short.net], [units('4'), units('3')]);
  assert.equal(profile(ix, ['j', 'joe'], day).sides.long.count, 0);
  assert.equal(profile(index(trades, { generatedAt: at(NOW, -1) })).sides.short.count, 0);
  assert.equal(profile(index(trades, { trackingStart: today })).sides.long.net, units('-2'));
});

test('large side totals retain every unit and wrap between thousands groups', () => {
  const large = '123456789012345678901.12499999';
  const report = profile(index([close(1, 'long', large), close(2, 'long', '0.00000001'), close(3, 'short', '-' + large)]));
  assert.equal(report.sides.long.net + report.sides.short.net, 1n);
  const panel = doc(report).querySelector('#sideSplit');
  assert.equal(text(panel.querySelector('.gain')), '+€ 123.456.789.012.345.678.901,13');
  assert.equal(text(panel.querySelector('.loss')), '−€ 123.456.789.012.345.678.901,12');
  assert.ok(panel.querySelector('wbr'));
});
