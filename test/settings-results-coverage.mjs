import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { at } from './board-http-fixture.mjs';
import valid from '../fixtures/valid.json' with { type: 'json' };

const { resultsCoverageSummary } = await import('../public/joe/settings-model.js');
const { indexResults } = await import('../public/joe/results-model.js');
const { boardStates } = await import('../public/joe/board-state.js');

const now = valid.results.receivedAt;
const close = (id, desk, closedAt) => ({ ...valid.results.trades[0], id, desk, openedAt: at(closedAt, -60), closedAt });
function indexed(payload) {
  const index = indexResults(payload);
  return { value: { ...index.meta, index }, reason: null };
}

test('Missing, unavailable and signed-out Results never claim coverage', () => {
  for (const results of [undefined, null, {}, { state: 'loading' }, { value: null, reason: 'feed_not_received' },
    { trades: {} }, { value: { trades: 2 } }, { value: valid.results, state: 'unavailable' },
    { value: valid.results, reason: 'auth_required' }])
    assert.equal(resultsCoverageSummary(results), null);
});

test('An empty record has no closed trades even when it includes daily readings', () => {
  const payload = { ...valid.results, trades: [] };
  for (const results of [payload, { value: payload }, indexed(payload)])
    assert.deepEqual(resultsCoverageSummary(results), {
      count: 0, deskCount: 0, from: null, to: null, label: 'Results · No closed paper trades yet.',
    });
});

test('One close names one desk and one Vienna day', () => {
  assert.deepEqual(resultsCoverageSummary(indexed(valid.results)), {
    count: 1, deskCount: 1, from: '2026-10-14', to: '2026-10-14',
    label: 'Results · 1 closed paper trade\n1 desk · 14 Oct 2026',
  });
  const trades = [{ desk: 'joe', closedAt: '2026-10-13T22:00:00.000Z' }, { desk: 'joe', closedAt: now }];
  assert.equal(resultsCoverageSummary({ trades }).label, 'Results · 2 closed paper trades\n1 desk · 14 Oct 2026');
});

test('Unsorted closes span Vienna dates and count each desk once, independent of daily readings', () => {
  const payload = { ...valid.results, trackingStart: '2025-12-31', trades: [
    close('rt-last', 'joel', '2025-12-31T23:00:00.000Z'),
    close('rt-first', 'j', '2025-12-31T21:00:00.000Z'),
    close('rt-middle', 'joel', '2025-12-31T22:00:00.000Z'),
  ] };
  const before = structuredClone(payload);
  const expected = {
    count: 3, deskCount: 2, from: '2025-12-31', to: '2026-01-01',
    label: 'Results · 3 closed paper trades\n2 desks · 31 Dec 2025 – 1 Jan 2026',
  };
  for (const results of [payload, { value: payload }, indexed(payload), { trades: payload.trades.toReversed() }])
    assert.deepEqual(resultsCoverageSummary(results), expected);
  assert.deepEqual(payload, before);
});

test('Raw and indexed coverage runs from Vienna midnight through the earlier of generation and receipt', () => {
  const midnight = '2026-10-13T22:00:00.000Z';
  const before = close('rt-before', 'joe', at(midnight, -0.001));
  const after = close('rt-after', 'joel', at(now, 0.001));
  const trades = [after, close('rt-start', 'j', midnight), before, close('rt-end', 'j', now)];
  const expected = {
    count: 2, deskCount: 1, from: '2026-10-14', to: '2026-10-14',
    label: 'Results · 2 closed paper trades\n1 desk · 14 Oct 2026',
  };
  const later = at(now, 60);
  for (const [generatedAt, receivedAt] of [[now, later], [later, now]]) {
    const payload = { ...valid.results, trackingStart: '2026-10-14', generatedAt, receivedAt, trades };
    const outside = { ...payload, trades: [before, after] };
    for (const results of [payload, indexed(payload)]) assert.deepEqual(resultsCoverageSummary(results), expected);
    for (const results of [outside, indexed(outside)])
      assert.deepEqual(resultsCoverageSummary(results), resultsCoverageSummary({ trades: [] }));
  }
  assert.equal(resultsCoverageSummary({ trades, trackingStart: '2026-10-14' }).count, 3);
  assert.equal(resultsCoverageSummary({ trades, generatedAt: now }).count, 3);
  assert.equal(resultsCoverageSummary({ trades, receivedAt: now }).count, 3);
  assert.equal(resultsCoverageSummary({ trades }).count, 4);
});

test('Missing and malformed close times cannot add a day, desk or trade', () => {
  const invalid = [null, { desk: 'joe' }, { desk: 'joe', closedAt: 'invalid' },
    { desk: 'joel', closedAt: '2026-02-30T12:00:00.000Z' }];
  assert.equal(resultsCoverageSummary({ trades: invalid }), null);
  assert.deepEqual(resultsCoverageSummary({ trades: [...invalid, ...valid.results.trades] }), resultsCoverageSummary(valid.results));
});

test('A partial Results index cannot masquerade as an empty or complete record', () => {
  const { index } = indexed(valid.results).value;
  for (const patch of [{ n: 0 }, { n: 1.5 }, { desk: [] }, { closedAt: [] }, { closedAt: [NaN] }, { desk: [99] }]) {
    const trades = { ...index.trades, ...patch };
    assert.equal(resultsCoverageSummary({ index: { ...index, trades } }), null);
  }
  assert.deepEqual(resultsCoverageSummary({ index }), resultsCoverageSummary(valid.results));
});

test('Settings caches coverage across ticks, updates it on reads and retains it on a 302 to SSO', async t => {
  const { freshPageSession } = await import('./fixtures/board-session.mjs');
  t.after(freshPageSession());
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const doc = htmlDocument('');
  globalThis.document = doc;
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  const { freshnessSection, renderFreshness, renderSettings } = await builders('settings.js', ['freshnessSection', 'renderFreshness'], 'results', 'feed = {};');
  doc.innerHTML = freshnessSection();
  const line = doc.querySelector('#resultsCoverage');
  const feeds = { history: { value: valid.history } };
  const render = (time = now) => renderFreshness({ feeds, states: boardStates(feeds, time), now: time });
  render();
  assert.equal(line.querySelector('.st.none').textContent, 'Results\nTrade count unavailable');
  const accepted = indexed(valid.results);
  const { index } = accepted.value;
  const expectedLabel = resultsCoverageSummary(valid.results).label;
  let reads = 0;
  feeds.results = { value: { ...index.meta, get index() { reads++; return index; } } };
  render();
  assert.equal(line.querySelector('.st.ok').textContent, expectedLabel);
  assert.ok(doc.querySelector('#historyCoverage').textContent);
  assert.equal(doc.querySelectorAll('#freshnessRows dt').length, 5);
  assert.equal(doc.querySelector('#freshnessSummary').textContent, '2 of 5 checks current.');
  for (const [seconds, state] of [[60, 'late'], [180, 'stopped']]) {
    render(at(now, seconds));
    assert.equal(doc.querySelector('#freshnessSummary').textContent,
      `0 of 5 checks current. History ${state}, Results ${state}.`);
    assert.equal(line.querySelector('.st.ok').textContent, expectedLabel);
  }
  assert.equal(reads, 1);
  feeds.results = { value: { ...valid.results, trades: [] } };
  render();
  assert.equal(line.querySelector('.st.none').textContent, 'Results · No closed paper trades yet.');
  feeds.results = { value: null, reason: 'feed_not_received' };
  render();
  assert.equal(line.querySelector('.st.none').textContent, 'Results\nTrade count unavailable');
  feeds.results = accepted;
  render();
  assert.ok(line.textContent);
  renderFreshness({ feeds, states: { session: 'signed-out' }, now });
  assert.equal(line.textContent, '');
  feeds.history.reason = 'auth_required';
  render();
  assert.equal(line.textContent, '');

  // Expiry freezes the populated page before another freshness render.
  feeds.history.reason = null;
  render();
  const history = doc.querySelector('#historyCoverage');
  assert.ok(line.textContent && history.textContent);
  const resultsBefore = line.innerHTML, historyBefore = history.innerHTML;
  const { boardSession } = await import('../public/joe/transport.js');
  boardSession.observe('/joe/board-settings.json', { status: 302 });
  assert.equal(boardSession.signedOut(), true);
  renderSettings({ feeds, states: { session: 'signed-out' }, now }, 'settings');
  assert.equal(line.innerHTML, resultsBefore);
  assert.equal(history.innerHTML, historyBefore);
});
