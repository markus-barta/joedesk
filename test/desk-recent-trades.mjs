// Synthetic Results through the real index, policy projection and desk card.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { ingress, NOW, preflightSnapshot, valid } from '../scripts/browser/board.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';
import { decimalUnits, unitsDecimal } from '../contracts/decimal.mjs';
// Package CI discovers the compact Desk row tests through desk-session.mjs.
import './desk-last-trade.mjs';

const { boardStates } = await import('../public/joe/board-state.js');
const { indexResults } = await import('../public/joe/results-model.js');
const { deskCard } = await builders('desk.js', ['deskCard']);
const report = ingress(valid.results);

function close(symbol, time, net = '1', desk = 'j', side = 'long') {
  const closedAt = time.includes('T') ? time : `2026-10-14T${time}:00.000Z`;
  const trade = structuredClone(valid.results.trades[0]);
  return { ...trade, id: `rt-${symbol.toLowerCase()}`, symbol, desk, side, closedAt,
    openedAt: new Date(Date.parse(closedAt) - 60000).toISOString(),
    grossEur: { amount: unitsDecimal(decimalUnits(net) + decimalUnits(trade.feesEur.amount)), currency: 'EUR' },
    netEur: { amount: net, currency: 'EUR' } };
}

function context(trades, { now = NOW, days = report.days, generatedAt = now } = {}) {
  const feeds = { data: { value: valid.data } };
  if (trades) {
    const record = withTradeSummaries({ ...report, trades, days: structuredClone(days), generatedAt });
    const value = preflightSnapshot('results', record, null, now).value;
    const index = indexResults(value);
    feeds.results = { value: { ...index.meta, index } };
  }
  return { feeds, now, states: boardStates(feeds, now) };
}

const timeline = (ctx, id = 'j') => htmlDocument(deskCard(ctx, id)).querySelector('.recent-trades');
const words = element => element.textContent.replace(/\s+/g, ' ').trim();

test('newest three recorded closes per desk, with deterministic ties and exact after-fee outcomes', () => {
  const trades = [close('LOSS', '17:20', '-1.005', 'j', 'short'), close('ONLY', '17:40', '-3', 'joe'),
    close('GAIN', '17:20', '0.005'), close('OLD', '12:00'), close('FLAT', '15:20', '-0.00499999')];
  const ctx = context(trades);
  const list = timeline(ctx);
  assert.deepEqual(list.querySelectorAll('b').map(words), ['LOSS', 'GAIN', 'FLAT']);
  assert.deepEqual(list.querySelectorAll('.num').map(words), ['−€ 1,01', '+€ 0,01', '€ 0,00']);
  assert.deepEqual(list.querySelectorAll('.trade-symbol').map(words), ['LOSS Short', 'GAIN Long', 'FLAT Long']);
  const first = list.querySelector('a');
  assert.equal(first.getAttribute('href'), '#results?period=day&date=2026-10-14&desk=j');
  assert.match(first.getAttribute('aria-label'), /LOSS Short closed .*19:20 Vienna time .*−€\s1,01 after fees/);
  assert.equal(list.querySelector('.trade-note'), null);
  assert.deepEqual(timeline(ctx, 'joe').querySelectorAll('b').map(words), ['ONLY']);
  assert.match(words(timeline(ctx, 'joel')), /No closed trades recorded/);
  assert.notEqual(list.querySelectorAll('a')[0].id, list.querySelectorAll('a')[1].id);
  const reversed = timeline(context(trades.toReversed()));
  assert.deepEqual(reversed.querySelectorAll('b').map(words), ['LOSS', 'GAIN', 'FLAT']);
  assert.deepEqual(reversed.querySelectorAll('a').map(a => a.id), list.querySelectorAll('a').map(a => a.id));
});

test('the close picks the Vienna day and disambiguates the repeated hour', () => {
  const ctx = context([close('MID', '2026-10-24T22:15:00.000Z'), close('SUMMER', '2026-10-25T00:30:00.000Z'),
    close('WINTER', '2026-10-25T01:30:00.000Z')], { now: '2026-10-25T03:00:00.000Z', days: [] });
  const list = timeline(ctx);
  assert.deepEqual(list.querySelectorAll('time').map(words), ['Sun 25 Oct 2026, 02:30 CET', 'Sun 25 Oct 2026, 02:30 CEST', 'Sun 25 Oct 2026, 00:15']);
  assert.equal(list.querySelector('time').getAttribute('datetime'), '2026-10-25T01:30:00.000Z');
  for (const a of list.querySelectorAll('a')) assert.equal(a.getAttribute('href'), '#results?period=day&date=2026-10-25&desk=j');
});

test('out-of-window trades never displace recorded closes or leak from an unavailable feed', () => {
  const ctx = context([close('FUTURE', '17:40'), close('BEFORE', '2026-09-01T12:00:00.000Z'), close('ON', '17:30'),
    close('LATE', '2026-10-14T17:30:00.001Z')],
    { generatedAt: '2026-10-14T17:30:00.000Z' });
  assert.deepEqual(timeline(ctx).querySelectorAll('b').map(words), ['ON']);
  for (const missing of [context(null), { ...ctx, now: null, feeds: {} }, { ...ctx, now: '2026-10-14T17:10:00.000Z' }]) {
    const list = timeline(missing);
    assert.match(words(list), /Closed trades unavailable/);
    assert.equal(list.querySelector('a'), null);
    assert.doesNotMatch(words(list), /No closed trades/);
  }
  assert.match(words(timeline(context([]))), /No closed trades recorded/);
  const future = timeline(context([close('FUTURE', '19:00')]));
  assert.match(words(future), /No closes within the reporting period/);
  assert.equal(future.querySelector('a'), null);
});

test('stale and retained records keep age and reason beside the list, even after an empty refresh', () => {
  for (const trades of [[], [close('ONE', '15:00')]]) {
    const ctx = context(trades);
    const cell = ctx.states.results;
    Object.assign(cell, { state: 'stale', ageSeconds: 300, reason: 'snapshot_stale' });
    assert.match(words(timeline(ctx)), /Results as of 5 min ago · updates are late/);
    Object.assign(cell, { state: 'broken', retained: true, reason: 'contract_invalid' });
    const list = timeline(ctx);
    assert.match(words(list), /Last good results, 5 min ago · /);
    if (trades.length) assert.equal(list.querySelector('a').getAttribute('aria-describedby'), list.querySelector('.trade-note').id);
  }
});

test('coverage warnings include gaps without closes, but stop at the oldest displayed close', () => {
  const partial = { date: '2026-10-13', coverage: 'partial', partialReasons: ['capture_gap'], desks: {} };
  const old = close('OLD', '2026-10-12T13:00:00.000Z');
  const full = [close('ONE', '13:00'), close('TWO', '14:00'), close('THREE', '15:00')];
  for (const trades of [[], [old]]) {
    const ctx = context(trades, { days: [partial] });
    assert.match(words(timeline(ctx)), /Some trades may be missing/);
  }
  assert.match(words(timeline(context([old], { days: [] }))), /Some trades may be missing/);
  assert.equal(timeline(context(full, { days: [partial] })).querySelector('.trade-note'), null);
  const today = { date: '2026-10-14', coverage: 'partial', desks: {} };
  assert.equal(timeline(context(full, { days: [today] })).querySelector('.trade-note'), null);
  assert.match(words(timeline(context(full, { days: [{ ...today, partialReasons: ['capture_gap'] }] }))), /Some trades may be missing/);
});
