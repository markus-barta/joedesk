// Exercise the actual card with accepted synthetic reports and board selectors.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { at, ingress, NOW, preflightSnapshot, scenario, valid } from '../scripts/browser/board.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';

const { boardStates } = await import('../public/joe/board-state.js');
const { rankDesks, sinceStarts, SINCE_START } = await import('../public/joe/performance.js');
const { indexResults } = await import('../public/joe/results-model.js');
const { compactDesk, deskCard, deskFacts, heroLeft, startsDiffer } = await builders('desk.js', ['deskCard']);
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
  assert.equal(summary(ctx), 'Last recorded trade · ACME closed on Wed 14 Oct 2026 (−€ 1,00). Next, check the open DEMO position.');
  assert.match(summary(ctx, 'joe'), /OTHER closed.*No open positions\. Watch for new trades in Results\./);
  assert.equal(summary(ctx, 'joel'), 'No closed trades recorded. No open positions. Watch for new trades in Results.');
});

test('simultaneous closes use the same last trade in either input order, excluding a later unreported close', () => {
  const first = { ...trade, closedAt: NOW, id: 'rt-a', symbol: 'FIRST' };
  const last = { ...trade, closedAt: NOW, id: 'rt-z', symbol: 'LAST' };
  const future = { ...trade, closedAt: at(NOW, 0.001), id: 'rt-future', symbol: 'FUTURE' };
  for (const trades of [[first, last, future], [future, last, first]]) {
    assert.equal(summary(context({ trades })), 'Last recorded trade · LAST closed on Wed 14 Oct 2026 (−€ 1,00). Next, check the open DEMO position.');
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

const ids = ['j', 'joe', 'joel'];
const oct14 = '2026-10-14T04:00:00.000Z', oct15 = '2026-10-15T04:00:00.000Z';
function accountingSnapshot(now, onFifteenth) {
  const { snapshot } = scenario(now, { historyFrom: at(now, -60), outage: [] });
  for (const desk of snapshot.desks) desk.accounting = {
    method: 'execution-fifo-net-current-fx', detail: 'Synthetic accounting period',
    periodStart: onFifteenth.includes(desk.id) ? oct15 : oct14,
  };
  return snapshot;
}

test('Desk hides a future day while the Results comparison keeps the recorded accounting dates', () => {
  const { feeds } = context({ data: accountingSnapshot(NOW, ['j']) });
  const own = { j: '2026-10-15', joe: '2026-10-14', joel: '2026-10-14' };
  assert.deepEqual(sinceStarts(feeds), {
    own, effective: own, days: { ...own, j: null }, common: null,
    trackingStart: SINCE_START, differ: ids, conflict: true,
  });
  assert.match(startsDiffer(feeds).replace(/\s+/g, ' '), /Results start on 10 Sep; J counts from 15 Oct, Joe and Joel from 14 Oct\./);
  assert.equal(feeds.data.value.desks.find(d => d.id === 'j').accounting.periodStart, oct15);

  const matching = { data: { value: accountingSnapshot(NOW, ids) }, results: { value: { trackingStart: '2026-10-15' } } };
  const all = { j: '2026-10-15', joe: '2026-10-15', joel: '2026-10-15' };
  assert.deepEqual(sinceStarts(matching), {
    own: all, effective: all, days: { j: null, joe: null, joel: null }, common: null,
    trackingStart: '2026-10-15', differ: [], conflict: false,
  });
});

test('missing dates retain the September fallback and only a valid generation can rule out an explicit day', () => {
  assert.equal(sinceStarts().common, SINCE_START);
  const data = { value: {
    generatedAt: '2026-09-09T12:00:00.000Z',
    desks: [null, { id: 'joe', accounting: {} }, { id: 'joel', accounting: { periodStart: 'invalid' } }],
  } };
  assert.equal(sinceStarts({ data }).common, SINCE_START);
  assert.deepEqual(sinceStarts({ data, results: { value: { trackingStart: '2026-09-11' } } }).days,
    { j: null, joe: null, joel: null });
  for (const generatedAt of [undefined, 'invalid']) {
    const value = { ...accountingSnapshot(NOW, ids), generatedAt, receivedAt: NOW };
    assert.equal(sinceStarts({ data: { value } }).common, '2026-10-15');
  }
});

test('Since start changes at New York midnight on both the 23-hour and 25-hour days', () => {
  for (const [day, midnight, nextDay, next] of [
    ['2026-03-08', '2026-03-08T05:00:00.000Z', '2026-03-09', '2026-03-09T04:00:00.000Z'],
    ['2026-11-01', '2026-11-01T04:00:00.000Z', '2026-11-02', '2026-11-02T05:00:00.000Z'],
  ]) {
    // The last millisecond is already tomorrow in UTC, still today in New York.
    const last = at(next, -0.001);
    const desks = [midnight, last, next].map((periodStart, i) => ({ id: ids[i], accounting: { periodStart } }));
    const days = generatedAt => sinceStarts({ data: { value: { generatedAt, desks } } }).days;
    assert.deepEqual(days(at(midnight, -0.001)), { j: null, joe: null, joel: null });
    assert.deepEqual(days(midnight), { j: day, joe: day, joel: null });
    assert.deepEqual(days(last), { j: day, joe: day, joel: null });
    assert.deepEqual(days(next), { j: day, joe: day, joel: nextDay });
  }
});

test('a resend after midnight stays undated until the snapshot generation reaches the accounting day', () => {
  const snapshot = accountingSnapshot(NOW, ids);
  const first = preflightSnapshot('data', snapshot, null, NOW);
  const resend = preflightSnapshot('data', { ...snapshot, seq: snapshot.seq + 1 }, first, oct15);
  const fresh = preflightSnapshot('data', { ...accountingSnapshot(oct15, ids), seq: snapshot.seq + 2 }, resend, oct15);
  for (const [data, expected] of [[first, null], [resend, null], [fresh, '2026-10-15']]) {
    const feeds = { data }, now = data.value.receivedAt;
    const starts = sinceStarts(feeds);
    assert.equal(starts.common, expected);
    assert.equal(starts.days.j, expected);
    const hero = htmlDocument(heroLeft({ feeds, now, states: boardStates(feeds, now) }));
    assert.equal(hero.querySelector('[data-cell="hero.since"] .term').textContent, expected ? 'Since 15\u00a0Oct' : 'Since start');
  }
});

test('Desk dates disappear and recover without changing figures, ranking or Results destinations', () => {
  const amounts = { j: '−€12,58', joe: '−€16,54', joel: '+€26,30' };
  let data;
  for (const [step, future] of [[], ids, ['j'], []].entries()) {
    const now = at(NOW, step * 10), snapshot = accountingSnapshot(now, future);
    snapshot.seq += step;
    data = preflightSnapshot('data', snapshot, data, now);
    const ctx = { feeds: { data }, now, states: boardStates({ data }, now) };
    const facts = deskFacts(ctx), hero = htmlDocument(heroLeft(ctx, facts));
    const since = hero.querySelector('[data-cell="hero.since"]');
    const link = since.querySelector('.fig-link');
    assert.equal(since.querySelector('.term').textContent, future.length ? 'Since start' : 'Since 14\u00a0Oct');
    assert.equal(link.textContent, '−€2,82');
    assert.equal(link.getAttribute('href'), '#results?period=all&date=2026-10-14&desk=all');
    assert.equal(since.querySelector('.pct-slot').textContent, '−0,02\u00a0%');
    assert.equal(hero.querySelector('[data-cell="hero.equity"] .account-caption').children[0].textContent,
      future.length ? 'started with €\u00a015.000' : 'started with €\u00a015.000 on 14\u00a0Oct');
    assert.deepEqual(rankDesks(ctx.states, ids), ['joel', 'j', 'joe']);
    for (const id of ids) {
      const label = future.includes(id) ? 'Since start' : 'Since 14\u00a0Oct';
      const row = htmlDocument(compactDesk(ctx, id, facts)).querySelector('[data-compact-value="totalPnl"]');
      const card = htmlDocument(deskCard(ctx, id, facts));
      const result = card.querySelectorAll('.dnums .fig-link').at(-1);
      assert.equal(row.querySelector('.compact-label').textContent, label, id);
      assert.equal(row.querySelector('.bn').textContent, amounts[id], id);
      assert.equal(card.querySelector('.dnums [data-term="since"]').textContent, label, id);
      assert.equal(result.textContent, amounts[id], id);
      assert.equal(result.getAttribute('href'), `#results?period=all&date=2026-10-14&desk=${id}`);
    }
  }
});

function stateSnapshot(generatedAt, stateSince, state = 'sit-out') {
  // An empty Results record can prove a quiet desk back to 14 Oct.
  const snapshot = accountingSnapshot(generatedAt, []);
  const joe = snapshot.desks.find(d => d.id === 'joe');
  joe.state = state;
  if (stateSince === undefined) delete joe.stateSince;
  else joe.stateSince = stateSince;
  return snapshot;
}

function stateLine(html, quiet = false) {
  const line = htmlDocument(html).querySelector(`${quiet ? '.drow' : 'header'} .state > span`);
  assert.ok(line);
  if (!quiet) assert.equal(line.title, line.textContent);
  return line.textContent.replace(/\s+/g, ' ');
}

function stateAt(data, now) {
  const feeds = { data };
  return stateLine(deskCard({ feeds, now, states: boardStates(feeds, now) }, 'joe'));
}

test('Desk state since dates Sitting out and Stuck in both layouts without changing other facts', () => {
  for (const [state, word, detail] of [
    ['sit-out', 'Sitting out', 'no positions'],
    ['stuck', 'Stuck', 'its trading activity can’t be confirmed'],
  ]) {
    for (const quiet of [false, true]) {
      const report = start => context({ data: stateSnapshot(NOW, start, state), trades: quiet ? [] : null });
      const base = report(), card = deskCard(base, 'joe'), compact = compactDesk(base, 'joe');
      const prefix = quiet ? word.toLowerCase() : word;
      const suffix = quiet ? 'no trades since 14 Oct · no positions' : detail;
      assert.equal(stateLine(card, quiet), `${prefix} · ${suffix}`);
      for (const [start, when] of [
        ['2026-10-14T14:02:00.000Z', '16:02'],
        ['2026-10-13T14:02:00.000Z', '13 Oct, 16:02'],
        ['2025-10-14T14:02:00.000Z', '14 Oct 2025, 16:02'],
        ['2025-10-26T00:15:00.000Z', '26 Oct 2025, 02:15 CEST'],
        ['2025-10-26T01:15:00.000Z', '26 Oct 2025, 02:15 CET'],
        [null], [at(NOW, 0.001)], ['2026-10-15T14:02:00.000Z'],
      ]) {
        const ctx = report(start), html = deskCard(ctx, 'joe');
        const since = when ? ` since ${when}` : '';
        assert.equal(stateLine(html, quiet), `${prefix}${since} · ${suffix}`, start);
        // All other markup, including money, warnings, actions and links, stays put.
        const plain = html.replaceAll('\u00a0', ' ');
        assert.equal(since ? plain.replaceAll(since, '') : plain, card.replaceAll('\u00a0', ' '));
        assert.equal(compactDesk(ctx, 'joe'), compact);
      }
    }
  }
});

test('Desk state since rolls over with the Vienna day and year even while UTC stays on the same date', () => {
  for (const [midnight, previous] of [
    ['2026-10-14T22:00:00.000Z', '14 Oct'],
    ['2026-12-31T23:00:00.000Z', '31 Dec 2026'],
  ]) {
    const last = at(midnight, -0.001);
    const data = preflightSnapshot('data', stateSnapshot(last, last), null, last);
    assert.equal(stateAt(data, last), 'Sitting out since 23:59 · no positions');
    assert.equal(stateAt(data, midnight), `Sitting out since ${previous}, 23:59 · no positions`);
  }
  const now = '2026-10-15T00:10:00.000Z';
  const data = preflightSnapshot('data', stateSnapshot(now, '2026-10-14T22:02:00.000Z'), null, now);
  assert.equal(stateAt(data, now), 'Sitting out since 00:02 · no positions');
});

test('Desk state since distinguishes both readings of the same Vienna autumn hour today', () => {
  const now = '2026-10-25T01:15:00.000Z';
  for (const [start, zone] of [[at(now, -3600), 'CEST'], [now, 'CET']]) {
    const data = preflightSnapshot('data', stateSnapshot(now, start, 'stuck'), null, now);
    assert.equal(stateAt(data, now), `Stuck since 02:15 ${zone} · its trading activity can’t be confirmed`);
  }
});

test('Desk state since needs valid evidence and never dates Working or an unknown state', () => {
  const ctx = context({ data: stateSnapshot(NOW, NOW, 'working'), trades: null });
  const data = ctx.feeds.data.value, joe = data.desks.find(d => d.id === 'joe');
  const line = () => stateLine(deskCard(ctx, 'joe'));
  assert.equal(line(), 'Working · no positions');
  // Exercise incomplete render inputs without asking ingress to accept malformed reports.
  joe.state = 'unknown';
  assert.equal(line(), 'Not reported · no positions');
  joe.state = 'sit-out';
  for (const invalid of [undefined, '2026-10-13', '2026-02-30T00:00:00.000Z', 'invalid']) {
    joe.stateSince = invalid;
    assert.equal(line(), 'Sitting out · no positions');
    joe.stateSince = NOW;
    data.generatedAt = invalid;
    assert.equal(line(), 'Sitting out · no positions');
    data.generatedAt = NOW;
  }
  assert.equal(stateLine(deskCard({ ...ctx, now: null }, 'joe')), 'Sitting out · no positions');
});

test('Desk state since accepts equality and checks the board clock even when generation is ahead', () => {
  const data = preflightSnapshot('data', stateSnapshot(NOW, NOW), null, NOW);
  const before = at(NOW, -0.001);
  assert.equal(stateAt(data, before), 'Sitting out · positions unavailable');
  const earlier = preflightSnapshot('data', stateSnapshot(NOW, before), null, NOW);
  assert.equal(stateAt(earlier, before), 'Sitting out since 19:42 · positions unavailable');
  assert.equal(stateAt(data, NOW), 'Sitting out since 19:42 · no positions');
  assert.equal(stateAt(data, at(NOW, 0.001)), 'Sitting out since 19:42 · no positions');
});

test('Desk state since stays hidden after a late receipt or stale resend and recovers on fresh evidence', () => {
  const start = at(NOW, 0.001), later = at(NOW, 75);
  const snapshot = stateSnapshot(NOW, start);
  const first = preflightSnapshot('data', snapshot, null, NOW);
  const resend = preflightSnapshot('data', { ...snapshot, seq: snapshot.seq + 1 }, first, later);
  const fresh = preflightSnapshot('data', { ...stateSnapshot(later, start), seq: snapshot.seq + 2 }, resend, later);
  assert.equal(stateAt(first, NOW), 'Sitting out · no positions');
  assert.equal(stateAt(preflightSnapshot('data', snapshot, null, start), start), 'Sitting out · no positions');
  assert.equal(stateAt(first, later), 'Sitting out · positions not current');
  assert.equal(stateAt(resend, later), 'Sitting out · positions not current');
  assert.equal(stateAt(fresh, later), 'Sitting out since 19:42 · no positions');
});
