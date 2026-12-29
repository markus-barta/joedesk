import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { at, ingress, NOW, preflightSnapshot, read, valid } from '../scripts/browser/board.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';
import { decimalUnits, unitsDecimal } from '../contracts/decimal.mjs';

// Package CI discovers these Results tests through desk-session.mjs.
import './results-best-worst.mjs';
import './results-daily-cadence.mjs';
import './results-desk-breakdown.mjs';
import './results-side-split.mjs';
import './results-streak-payoff.mjs';
import './results-symbol-movers.mjs';
import './results-trade-profile.mjs';

const { boardStates } = await import('../public/joe/board-state.js');
const { deskScopeDetails } = await import('../public/joe/desk.js');
const { indexResults } = await import('../public/joe/results-model.js');
const { deskCard } = await builders('desk.js', ['deskCard']);
const words = el => el.textContent.replace(/\s+/g, ' ').trim();
const close = (id, closedAt, net, desk = 'j') => {
  const trade = structuredClone(valid.results.trades[0]);
  trade.netEur.amount = net;
  trade.grossEur.amount = unitsDecimal(decimalUnits(net) + decimalUnits(trade.feesEur.amount));
  return { ...trade, id: `rt-${id}`, closedAt, openedAt: at(closedAt, -60), desk };
};
const fullDay = date => ({ date, desks: structuredClone(valid.results.days[0].desks) });
function context({ trades = [], days = ['2026-10-12', '2026-10-13', '2026-10-14'].map(fullDay),
  receivedAt = NOW, generatedAt = receivedAt, trackingStart = valid.results.trackingStart, record } = {}) {
  const payload = record ?? withTradeSummaries({ ...ingress(valid.results), days, trades, generatedAt, trackingStart });
  const index = indexResults(preflightSnapshot('results', payload, null, receivedAt).value);
  const feeds = { results: { value: { ...index.meta, index } } };
  return { feeds, now: receivedAt, states: boardStates(feeds, receivedAt) };
}
const card = (ctx, id = 'j') => htmlDocument(deskCard(ctx, id));
const comparison = (ctx, id) => card(ctx, id).querySelector('.trade-comparison');
const rows = el => el.querySelectorAll('tbody tr').map(row => [words(row.querySelector('th')), ...row.querySelectorAll('td').map(words)]);

test('all closed trades count by desk, with flat outcomes excluded only from the win rate', () => {
  const ctx = context({ trades: [
    close('gain', NOW, '1.005'), close('loss', at(NOW, -5), '-0.005'),
    close('flat', at(NOW, -15), '-0.00499999'), close('zero', at(NOW, -20), '0'),
    close('monday', '2026-10-11T22:00:00.000Z', '-0.99500001'),
    close('sunday', '2026-10-11T21:59:59.999Z', '42'),
    close('other', NOW, '0.00499999', 'joe'),
  ] });
  const trades = card(ctx).querySelector('.desk-trades');
  const j = trades.querySelector('.trade-comparison'), joel = comparison(ctx, 'joel');
  assert.deepEqual(rows(j), [
    ['Today', '4', '50 % 1 of 2', '+€ 0,25'],
    ['This week', '5', '33 % 1 of 3', '€ 0,00'],
  ]);
  assert.equal(words(trades.querySelectorAll('thead th').at(-1)), 'Avg per trade');
  assert.equal(words(trades).match(/Vienna/g)?.length, 1);
  assert.doesNotMatch(words(trades), /after fees|flat trades/i);
  assert.match(deskScopeDetails(ctx), /closing time in Vienna.*average includes flat trades.*win rate excludes them/);
  assert.deepEqual(rows(comparison(ctx, 'joe'))[0], ['Today', '1', 'All flat', '€ 0,00']);
  assert.deepEqual(rows(joel), [['Today', 'No trades recorded'], ['This week', 'No trades recorded']]);
  assert.doesNotMatch(words(joel), /€|%/);
  assert.equal(j.querySelector('.trade-note'), null, 'the previous Sunday is outside this week');
});

test('a close exactly at receipt counts even with a later generation, one millisecond later does not', () => {
  const trades = [close('loss', NOW, '-0.005'), close('gain', NOW, '0.015'), close('late', at(NOW, 0.001), '99')];
  for (const order of [trades, trades.toReversed()]) {
    const ctx = context({ trades: order, generatedAt: at(NOW, 1) });
    assert.deepEqual(rows(comparison(ctx)), [
      ['Today', '2', '50 % 1 of 2', '+€ 0,01'],
      ['This week', '2', '50 % 1 of 2', '+€ 0,01'],
    ]);
  }
});

test('averages round once after fees and both windows respect the report cutoff and tracking start', () => {
  const generatedAt = at(NOW, -15);
  const trades = [close('first', generatedAt, '-0.01499999'), close('second', at(generatedAt, -1), '-0.01500001'),
    close('early', '2026-10-12T14:00:00.000Z', '99'), close('late', at(generatedAt, 1), '55')];
  const el = comparison(context({ trackingStart: '2026-10-13', trades, generatedAt }));
  assert.match(words(el), /Vienna time · tracking from Tue 13 Oct/);
  for (const row of rows(el)) assert.deepEqual(row.slice(1), ['2', '0 % 0 of 2', '−€ 0,02']);
  const skew = comparison(context({ trades: [close('future', at(NOW, 1), '55')], generatedAt: at(NOW, 2) }));
  assert.doesNotMatch(words(skew), /€|%/);
  assert.match(words(comparison(context({ trackingStart: '2026-10-15' }))), /tracking starts on Thu 15 Oct/);
});

test('incomplete days mark the affected windows regardless of the three most recent trades', () => {
  const trades = [1, 2, 3].map(i => close(String(i), at(NOW, -i), '1'));
  const open = { date: '2026-10-14', coverage: 'partial', desks: {} };
  const gap = { ...open, partialReasons: ['capture_gap'] };
  const old = close('yesterday', '2026-10-13T15:00:00.000Z', '1');
  assert.equal(comparison(context({ trades, days: [open] })).querySelector('.trade-note'), null);
  for (const args of [{ trades: [...trades, old], days: [open] }, { trades, days: [{ ...gap, date: '2026-10-13' }] }]) {
    const desk = card(context(args));
    assert.equal(desk.querySelector('.recent-trades .trade-note'), null);
    assert.match(words(desk.querySelector('.trade-comparison .trade-note')), /^This week may be incomplete/);
  }
  const el = comparison(context({ days: [gap] }));
  assert.match(words(el.querySelector('.trade-note')), /Today and this week may be incomplete/);
  assert.equal(el.querySelector('table').getAttribute('aria-describedby'), el.querySelector('.trade-note').id);
  assert.doesNotMatch(words(el), /€|%/);
});

test('the anonymized producer sample has reported closes despite missing equity and partial coverage', () => {
  const sample = read('fixtures/results/real/2026-10-22-paper-proof.json');
  const ctx = context({ record: ingress(sample), receivedAt: sample.receivedAt });
  assert.deepEqual(rows(comparison(ctx, 'joe')), [
    ['Today', 'No trades recorded'], ['This week', '1', '0 % 0 of 1', '−€ 3,32'],
  ]);
  const j = comparison(ctx);
  assert.deepEqual(rows(j)[1], ['This week', '1', '100 % 1 of 1', '+€ 12,55']);
  assert.match(words(j), /This week may be incomplete/);
});

test('a stale, rejected or untrusted record never presents current statistics, even from a cached index', () => {
  const ctx = context({ trades: [close('one', NOW, '2')] });
  assert.ok(comparison(ctx));
  for (const now of [null, at(NOW, -1), at(NOW, 60)]) {
    assert.equal(comparison({ ...ctx, now, states: boardStates(ctx.feeds, now ?? NOW) }), null);
  }
  assert.equal(comparison({ feeds: {}, states: boardStates({}, NOW), now: NOW }), null);
  Object.assign(ctx.states.results, { state: 'broken', retained: true, reason: 'refresh_failed' });
  assert.equal(comparison(ctx), null);
  const midnight = comparison(context({ receivedAt: '2026-10-14T22:00:01.000Z', generatedAt: '2026-10-14T21:59:59.000Z' }));
  assert.match(words(midnight), /Waiting for today/);
  assert.equal(midnight.querySelector('table'), null);
});
