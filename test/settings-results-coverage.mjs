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

const partial = (date, partialReasons) => ({ date, coverage: 'partial', partialReasons, desks: {} });
function assertCoverage(payload, expected) {
  for (const results of [payload, { value: payload }, indexed(payload)])
    assert.deepEqual(resultsCoverageSummary(results), expected);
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
      count: 0, deskCount: 0, from: null, to: null, incomplete: false, label: 'Results · No closed paper trades yet.',
    });
});

test('One close names one desk and one Vienna day', () => {
  assert.deepEqual(resultsCoverageSummary(indexed(valid.results)), {
    count: 1, deskCount: 1, from: '2026-10-14', to: '2026-10-14', incomplete: false,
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
    count: 3, deskCount: 2, from: '2025-12-31', to: '2026-01-01', incomplete: false,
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
    count: 2, deskCount: 1, from: '2026-10-14', to: '2026-10-14', incomplete: false,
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

test('A gap can hide every close, even on a day without any recorded activity', () => {
  const start = valid.results.trackingStart, today = '2026-10-14';
  const payload = { ...valid.results, trades: [], days: [partial(today)] };
  const empty = { count: 0, deskCount: 0, from: null, to: null, incomplete: false, label: 'Results · No closed paper trades yet.' };
  const incomplete = { ...empty, incomplete: true, label: 'Results incomplete\nNo closed paper trades recorded. Some may be missing.' };
  assertCoverage(payload, empty);
  assertCoverage({ ...payload, days: [partial(today, [])] }, empty);
  assertCoverage({ ...payload, missingDays: [start] }, incomplete);
  assertCoverage({ ...payload, days: [partial(today), partial(start)] }, incomplete);
  assertCoverage({ ...payload, days: [partial(today, ['history_gap'])] }, incomplete);
  assertCoverage({ ...payload, days: [], missingDays: [today], trades: [close('later', 'joel', at(now, 0.001))] }, incomplete);
});

test('Incomplete counts retain only the observed desks and dates, including singular and grouped totals', () => {
  const day = '2026-10-14';
  const gap = { ...valid.results, missingDays: ['2026-10-13'] };
  const single = {
    count: 1, deskCount: 1, from: day, to: day, incomplete: true,
    label: 'Results incomplete · 1 closed paper trade recorded\n1 desk · 14 Oct 2026',
  };
  assertCoverage(gap, single);
  const later = '2026-10-16T12:00:00.000Z';
  assertCoverage({ ...valid.results, generatedAt: later, receivedAt: later,
    days: [...valid.results.days, partial('2026-10-15', ['history_gap'])] }, single);

  const trades = Array.from({ length: 1000 }, (_, i) => close(`rt-${i}`, 'joe', now));
  const complete = {
    count: 1000, deskCount: 1, from: day, to: day, incomplete: false,
    label: 'Results · 1.000 closed paper trades\n1 desk · 14 Oct 2026',
  };
  assertCoverage({ ...valid.results, trades }, complete);
  assertCoverage({ ...gap, trades }, { ...complete, incomplete: true,
    label: 'Results incomplete · 1.000 closed paper trades recorded\n1 desk · 14 Oct 2026' });
});

test('Only flags inside the inclusive Vienna window matter, through the earlier available report clock', () => {
  const start = '2026-10-14', end = '2026-10-15', before = '2026-10-13', after = '2026-10-16';
  const midnight = '2026-10-13T22:00:00.000Z', cutoff = '2026-10-14T22:00:00.000Z', later = '2026-10-15T22:00:00.000Z';
  const trades = [
    close('too-late', 'joel', at(cutoff, 0.001)), close('last', 'joe', cutoff),
    close('first', 'j', midnight), close('too-early', 'joel', at(midnight, -0.001)),
  ];
  const complete = {
    count: 2, deskCount: 2, from: start, to: end, incomplete: false,
    label: 'Results · 2 closed paper trades\n2 desks · 14 Oct 2026 – 15 Oct 2026',
  };
  const incomplete = { ...complete, incomplete: true,
    label: 'Results incomplete · 2 closed paper trades recorded\n2 desks · 14 Oct 2026 – 15 Oct 2026' };
  for (const [generatedAt, receivedAt] of [[cutoff, later], [later, cutoff], [cutoff, undefined], [undefined, cutoff]]) {
    const payload = { ...valid.results, trackingStart: start, generatedAt, receivedAt, trades, days: [partial(end)] };
    assertCoverage({ ...payload, missingDays: [before, after] }, complete);
    assertCoverage({ ...payload, days: [partial(after, ['history_gap']), partial(end), partial(before)] }, complete);
    assertCoverage({ ...payload, days: [partial(end), partial(start)] }, incomplete);
    assertCoverage({ ...payload, days: [partial(end, ['capture_gap'])] }, incomplete);
    assertCoverage({ ...payload, missingDays: [after, end, before] }, incomplete);
  }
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
  const group = doc.querySelector('#recordCoverage');
  const feeds = { history: { value: valid.history } };
  const render = (time = now) => renderFreshness({ feeds, states: boardStates(feeds, time), now: time });
  render();
  assert.equal(line.querySelector('.st.none').textContent, 'Results\nTrade count unavailable');
  assert.equal(line.querySelector('use').getAttribute('href'), '#i-ring');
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
  const gap = { ...valid.results, missingDays: [valid.results.trackingStart] };
  feeds.results = { value: { ...gap, trades: [] } };
  render();
  assert.equal(line.querySelector('.st.warn').textContent, 'Results incomplete\nNo closed paper trades recorded. Some may be missing.');
  assert.equal(line.querySelector('use').getAttribute('href'), '#i-half');
  assert.equal(doc.querySelector('#freshnessSummary').textContent, '2 of 5 checks current.');
  feeds.results = indexed(gap);
  render();
  assert.equal(line.querySelector('.st.warn').textContent, resultsCoverageSummary(gap).label);
  assert.equal(line.querySelector('use').getAttribute('href'), '#i-half');
  assert.equal(doc.querySelector('#freshnessSummary').textContent, '2 of 5 checks current.');
  feeds.results = accepted;
  render();
  assert.equal(line.querySelector('.st.ok').textContent, expectedLabel);
  assert.equal(line.querySelector('use').getAttribute('href'), '#i-ok');
  feeds.results = { value: { ...valid.results, trades: [] } };
  render();
  assert.equal(line.querySelector('.st.none').textContent, 'Results · No closed paper trades yet.');
  assert.equal(line.querySelector('use').getAttribute('href'), '#i-ring');
  feeds.results = { value: null, reason: 'feed_not_received' };
  render();
  assert.equal(line.querySelector('.st.none').textContent, 'Results\nTrade count unavailable');
  feeds.results = accepted;
  render();
  assert.ok(line.textContent);
  renderFreshness({ feeds, states: { session: 'signed-out' }, now });
  assert.equal(line.textContent, '');
  assert.equal(group.hidden, true);
  feeds.history.reason = 'auth_required';
  render();
  assert.equal(line.textContent, '');
  assert.equal(group.hidden, true);

  // Expiry freezes the populated page before another freshness render.
  feeds.history.reason = null;
  render();
  assert.equal(group.hidden, false);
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
