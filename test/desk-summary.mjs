// Exercise the actual card with accepted synthetic reports and board selectors.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { at, ingress, NOW, preflightSnapshot, valid } from '../scripts/browser/board.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';

const { boardStates } = await import('../public/joe/board-state.js');
const { indexResults } = await import('../public/joe/results-model.js');
const { deskCard } = await builders('desk.js', ['deskCard']);
const trade = { ...valid.results.trades[0], symbol: 'ACME' };

function context({ data = valid.data, trades = [trade], days, now = NOW } = {}) {
  const feeds = {};
  if (data) feeds.data = { value: preflightSnapshot('data', ingress(data), null, NOW).value };
  if (trades) {
    const record = ingress(valid.results);
    record.trades = trades;
    if (days) record.days = days;
    const value = preflightSnapshot('results', withTradeSummaries(record), null, NOW).value;
    const index = indexResults(value);
    feeds.results = { value: { ...index.meta, index } };
  }
  return { feeds, now, states: boardStates(feeds, now) };
}

function summary(ctx, id = 'j') {
  const lines = htmlDocument(deskCard(ctx, id)).querySelectorAll('.desk-summary');
  assert.equal(lines.length, 1);
  return lines[0].textContent.replace(/\s+/g, ' ').trim();
}

test('the latest recorded close uses that desk’s own net after fees, independently of its open positions', () => {
  const ctx = context({ trades: [trade,
    { ...trade, id: 'rt-earlier', symbol: 'OLD', closedAt: '2026-10-14T16:00:00.000Z' },
    { ...trade, id: 'rt-other', symbol: 'OTHER', desk: 'joe', closedAt: '2026-10-14T17:41:00.000Z' }] });
  assert.equal(summary(ctx), 'Last recorded trade · ACME closed on Wed 14 Oct 2026 (−€ 1,00 after fees). Next, check the open DEMO position.');
  assert.match(summary(ctx, 'joe'), /OTHER closed.*No open positions\. Watch for new trades in Results\./);
  assert.equal(summary(ctx, 'joel'), 'No closed trades recorded. No open positions. Watch for new trades in Results.');
});

test('simultaneous closes use the same last trade in either input order, excluding a later unreported close', () => {
  const first = { ...trade, closedAt: NOW, id: 'rt-a', symbol: 'FIRST' };
  const last = { ...trade, closedAt: NOW, id: 'rt-z', symbol: 'LAST' };
  const future = { ...trade, closedAt: at(NOW, 0.001), id: 'rt-future', symbol: 'FUTURE' };
  for (const trades of [[first, last, future], [future, last, first]]) {
    assert.equal(summary(context({ trades })), 'Last recorded trade · LAST closed on Wed 14 Oct 2026 (−€ 1,00 after fees). Next, check the open DEMO position.');
  }
});

test('missing history, no closes, out-of-window closes and incomplete coverage stay distinct', () => {
  assert.equal(summary(context({ data: null, trades: null })), 'Trade history and positions are unavailable. Check for an update.');
  assert.equal(summary(context({ trades: null })), 'Trade history is unavailable. Next, check the open DEMO position.');
  assert.match(summary(context({ data: null })), /ACME closed.*Positions are unavailable/);
  assert.match(summary(context({ trades: [] })), /^No closed trades recorded\. Next, check the open DEMO position/);
  const future = { ...trade, closedAt: at(NOW, 90) };
  assert.match(summary(context({ trades: [future] })), /^No closes within the reporting period\./);
  const partial = { date: '2026-10-14', coverage: 'partial', partialReasons: ['capture_gap'], desks: {} };
  for (const trades of [[], [trade]]) assert.match(summary(context({ trades, days: [partial] })), /Some trades may be missing\./);
  assert.match(summary({ ...context(), now: null, feeds: {} }), /^Trade history and positions are unavailable/);
  assert.match(summary(context({ now: at(NOW, -1) })), /^Trade history and positions are unavailable/);
});

test('stale or retained feeds do not supply a current trade, amount, holding or empty claim', () => {
  for (const trades of [[], [trade]]) {
    assert.equal(summary(context({ now: at(NOW, 75), trades })), 'Trade history and positions are stale. Check for an update.');
  }
  for (const fault of [{ state: 'stale', reason: 'producer_frozen' }, { state: 'broken', retained: true, reason: 'refresh_failed' }]) {
    const ctx = context();
    Object.assign(ctx.states.results, fault);
    assert.equal(summary(ctx), 'Trade history is stale. Next, check the open DEMO position.');
    const other = context();
    Object.assign(other.states.positions, fault);
    assert.match(summary(other), /ACME closed.*Positions are stale\. Check for an update\.$/);
  }
});

test('only known nonzero quantities count and an unknown size never becomes an empty desk', () => {
  const data = structuredClone(valid.data);
  const row = data.positions.rows.find(r => r.desk === 'j');
  row.quantity = '0';
  row.marketValue.amount = '0';
  assert.match(summary(context({ data })), /No open positions/);
  data.positions.rows.push({ ...row, symbol: 'ONE', quantity: '0.00000001' },
    { ...row, symbol: 'TWO', quantity: '-1', side: 'short' });
  assert.match(summary(context({ data })), /Next, check the 2 open positions\./);
  for (const [reason, word] of [['position_stale', 'stale'], ['source_unavailable', 'incomplete']]) {
    row.quantity = null;
    row.reasons = { quantity: reason };
    assert.ok(summary(context({ data })).endsWith(`Position sizes are ${word}. Check for an update.`));
  }
});
