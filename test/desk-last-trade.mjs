// Feed the real Desk selectors with accepted synthetic paper reports.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { htmlDocument } from './fixtures/preview-dom.mjs';
import { at, ingress, NOW, preflightSnapshot, valid } from '../scripts/browser/board.mjs';
import { designResults, withTradeSummaries } from '../scripts/browser/results.mjs';

const { boardStates } = await import('../public/joe/board-state.js');
const { indexResults } = await import('../public/joe/results-model.js');
const { compactDesk, deskFacts, lastTradeAge } = await import('../public/joe/desk.js');
const report = ingress(designResults());

function close(desk, seconds) {
  const closedAt = at(NOW, -seconds);
  return { ...valid.results.trades[0], id: `rt-${desk}-${Math.abs(seconds)}`, desk, closedAt, openedAt: at(closedAt, -60) };
}

function context(trades, changes = {}) {
  const feeds = { data: { value: valid.data } };
  if (trades) {
    const record = withTradeSummaries({ ...structuredClone(report), generatedAt: NOW, trades, ...changes });
    const index = indexResults(preflightSnapshot('results', record, null, NOW).value);
    feeds.results = { value: { ...index.meta, index } };
  }
  return { feeds, now: NOW, states: boardStates(feeds, NOW) };
}

const row = (ctx, id = 'j') => htmlDocument(compactDesk(ctx, id));
const label = (ctx, id = 'j') => row(ctx, id).querySelector(`[data-age="trade.${id}"]`)?.textContent.replace(/\s+/g, ' ');

test('the compact rows use each desk’s newest close, independent of order, open positions and other desks', () => {
  const trades = [close('j', 720), close('joe', 90000), close('j', 3600)];
  for (const order of [trades, trades.toReversed()]) {
    const ctx = context(order);
    assert.equal(label(ctx), 'Last trade 12 min ago');
    assert.equal(label(ctx, 'joe'), 'Last trade 1 day ago');
    assert.equal(label(ctx, 'joel'), 'No trades yet');
  }
  assert.equal(label(context([])), 'No trades yet');
});

test('the board clock advances the same cached closes across unit boundaries', () => {
  const ctx = context([close('j', 59), close('joe', 3599), close('joel', 0)]);
  const next = { ...ctx, now: at(NOW, 1) };
  assert.equal(deskFacts(ctx).recent, deskFacts(next).recent);
  assert.equal(label(ctx), 'Last trade 59 s ago');
  assert.equal(label(next), 'Last trade 1 min ago');
  assert.equal(label(ctx, 'joe'), 'Last trade 59 min ago');
  assert.equal(label(next, 'joe'), 'Last trade 1 h ago');
  assert.equal(label(ctx, 'joel'), 'Last trade 0 s ago');
});

test('report cutoffs and gaps qualify what can be said about a last or missing trade', () => {
  const ctx = context([close('j', 1), close('j', 15), close('joe', -1)], { generatedAt: at(NOW, -15) });
  assert.equal(label(ctx), 'Last trade 15 s ago');
  assert.equal(label(ctx, 'joe'), 'No closes in period');
  const days = [{ date: '2026-10-14', coverage: 'partial', partialReasons: ['capture_gap'], desks: {} }];
  const gap = context([close('j', 4200)], { days });
  assert.equal(label(gap), 'Last recorded trade 1 h 10 min ago');
  assert.equal(label(gap, 'joe'), 'No trades recorded');
});

test('missing, old or rejected results and an absent or regressed clock never imply an empty desk', () => {
  assert.equal(label(context(null)), 'Last trade unavailable');
  const ctx = context([close('j', 10)]);
  for (const now of [null, at(NOW, -1), at(NOW, 75)]) {
    const facts = deskFacts({ ...ctx, now, states: boardStates(ctx.feeds, now ?? NOW) });
    for (const id of ['j', 'joe']) assert.equal(lastTradeAge(facts, id), null);
  }
  Object.assign(ctx.states.results, { state: 'broken', retained: true, reason: 'refresh_failed' });
  assert.equal(label(ctx), undefined);
  assert.match(row(ctx).querySelector('.summary-text').textContent, /Results: last good/);
});
