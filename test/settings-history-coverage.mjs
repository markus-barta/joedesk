import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONTRACTS } from '../contracts/index.mjs';
import { panelStates } from '../contracts/panel-state.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { at } from './board-http-fixture.mjs';
import valid from '../fixtures/valid.json' with { type: 'json' };
import { emptyContinuity } from '../public/joe/history-continuity.js';

const { historyCoverageSummary } = await import('../public/joe/settings-model.js');
const { toColumns } = await import('../public/joe/history-model.js');
const { boardStates } = await import('../public/joe/board-state.js');

const now = valid.history.receivedAt;
function sample(times, continuity = null) {
  const columns = toColumns(times.map(t => ({ t })), continuity, 7);
  return { value: { schema: CONTRACTS.contracts.history, seq: 7, generatedAt: now, receivedAt: now,
    points: columns.n, columns }, reason: null };
}

const indexed = offset => sample([at(now, -300), at(now, offset)]);
const clockFailure = { state: 'broken', reason: 'clock_ahead', value: null, retained: false, valueReceivedAt: null, ageSeconds: null };

test('Indexed History allows five seconds beyond its own receipt and withholds the next millisecond', () => {
  const { history: missing, ...otherPanels } = panelStates({}, now);
  assert.equal(missing.state, 'not reported');
  for (const offset of [0, 5, 5.001, 86400]) {
    const history = indexed(offset);
    // Keep generation and the outer feed receipt distinct from the series receipt.
    history.value.generatedAt = at(now, offset <= 5 ? -60 : 5);
    history.receivedAt = at(now, 86400);
    const before = structuredClone(history);
    const { history: selected, ...others } = panelStates({ history }, now);
    assert.deepEqual(others, otherPanels);
    if (offset <= 5) {
      assert.equal(selected.state, 'fresh');
      assert.equal(selected.value, history.value);
      assert.equal(selected.ageSeconds, 0);
    } else {
      assert.deepEqual(selected, clockFailure);
      assert.equal(historyCoverageSummary(selected), null);
      for (const clock of [at(now, -60), at(now, 2 * 86400)])
        assert.deepEqual(panelStates({ history }, clock).history, clockFailure);
    }
    assert.deepEqual(history, before);
  }
});

test('The History clock check leaves raw, unrelated, empty and incomplete values alone', () => {
  const { value } = indexed(86400);
  const raw = [{ ...valid.history.points.at(-1), t: at(now, 86400) }];
  for (const input of [
    { ...valid.history, points: raw }, { ...value, points: raw },
    { ...value, schema: undefined }, { ...value, schema: CONTRACTS.contracts.results },
    sample([]).value, { ...value, points: '2' }, { ...value, points: 1 }, { ...value, columns: null },
    { ...value, columns: { n: 2, t: [Date.parse(at(now, 86400))] } },
    { ...value, columns: { n: 2, t: [0, Infinity] } }, { ...value, receivedAt: now.replace('.000Z', 'Z') },
  ]) assert.equal(panelStates({ history: { value: input } }, now).history.value, input);
  assert.equal(panelStates({ results: { value } }, now).results.value, value);
  assert.equal(panelStates({ history: { state: 'loading' } }, now).history.state, 'not reported');
});

test('Future History stays hidden through compaction and retention while explicit failures keep their reason', () => {
  const good = indexed(0), bad = indexed(86400);
  const prior = panelStates({ history: good }, now);
  const before = structuredClone(prior);
  const broken = panelStates({ history: bad }, now, prior);
  assert.deepEqual(broken.history, clockFailure);
  assert.deepEqual(panelStates({ history: good }, now, broken).history, prior.history);
  const compacted = { ...bad.value, compactedThrough: at(now, -300), reason: 'history_compacted' };
  assert.deepEqual(panelStates({ history: { value: compacted } }, now, prior).history, clockFailure);
  const invalidPrior = { history: { value: bad.value, valueReceivedAt: at(now, 86400) } };
  for (const reason of ['auth_required', 'refresh_failed', 'clock_regressed', 'sequence_replayed']) {
    const failed = { ...clockFailure, reason };
    assert.deepEqual(panelStates({ history: { value: bad.value, reason } }, now, prior).history, failed);
    assert.deepEqual(panelStates({ history: { reason } }, now, invalidPrior).history, failed);
  }
  const failed = { value: { ...bad.value, reason: 'history_write_failed' } };
  assert.deepEqual(panelStates({ history: failed }, now).history, { ...clockFailure, reason: 'history_write_failed' });
  assert.deepEqual(panelStates({ history: { ...failed, reason: 'auth_required' } }, now).history,
    { ...clockFailure, reason: 'auth_required' });
  const retained = panelStates({ history: { reason: 'refresh_failed' } }, at(now, 10), prior).history;
  assert.equal(retained.value, good.value);
  assert.equal(retained.retained, true);
  assert.equal(retained.ageSeconds, 10);
  const corrected = { ...compacted, columns: good.value.columns };
  const stale = panelStates({ history: { value: corrected } }, at(now, 60)).history;
  assert.equal(stale.state, 'stale');
  assert.equal(stale.reason, 'snapshot_stale');
  assert.equal(stale.value, corrected);
  assert.deepEqual(prior, before);
});

test('Missing, loading and empty History never claim coverage', () => {
  for (const history of [undefined, null, {}, { state: 'loading' }, { value: null, reason: 'feed_not_received' },
    { value: { points: 2 } }, { value: { points: [] } }, sample([]), sample(['invalid'])])
    assert.equal(historyCoverageSummary(history), null);
});

test('A single reading names one day without claiming a continuous interval', () => {
  assert.deepEqual(historyCoverageSummary(sample([now])), {
    days: 1, firstDate: '2026-10-14', lastDate: '2026-10-14', gapCount: 0,
    label: 'History · 1 day · one reading\n14 Oct 2026',
  });
  assert.equal(historyCoverageSummary({ value: valid.history }).label, 'History · 1 day · no gaps\n14 Oct 2026');
});

test('Vienna midnight starts a new day even within one UTC date, and 20 minutes is continuous', () => {
  const first = '2025-12-31T22:50:00.000Z';
  const history = sample([first, at(first, 1200), at(first, 1500)]), before = structuredClone(history);
  assert.deepEqual(historyCoverageSummary(history), {
    days: 2, firstDate: '2025-12-31', lastDate: '2026-01-01', gapCount: 0,
    label: 'History · 2 days · no gaps\n31 Dec 2025 – 1 Jan 2026',
  });
  assert.deepEqual(history, before);
});

test('Sparse years count only days kept, with gaps both within and between days', () => {
  const history = sample(['2023-01-01T10:00:00.000Z', at(now, -1201), now]);
  assert.deepEqual(historyCoverageSummary(history), {
    days: 2, firstDate: '2023-01-01', lastDate: '2026-10-14', gapCount: 2,
    label: 'History · 2 days · 2 gaps\n1 Jan 2023 – 14 Oct 2026',
  });
});

test('Only a matching continuity claim bridges a long interval after compaction', () => {
  const times = [at(now, -7200), now];
  const claims = { ...emptyContinuity(7), intervals: [times] };
  assert.equal(historyCoverageSummary(sample(times, claims)).gapCount, 0);
  for (const evidence of [null, { ...claims, historySeq: 6 }, { ...claims, intervals: [[at(now, -7201), now]] }]) {
    const history = sample(times, evidence);
    history.value.compactedThrough = now;
    assert.equal(historyCoverageSummary(history).label, 'History · 1 day · 1 gap\n14 Oct 2026');
  }
});

test('A claim spanning an inserted reading cannot hide either gap across the repeated Vienna hour', () => {
  const times = ['2025-10-26T00:15:00.000Z', '2025-10-26T00:35:00.001Z', '2025-10-26T01:15:00.000Z'];
  const proof = { ...emptyContinuity(7), intervals: [[times[0], times[2]]] };
  assert.equal(historyCoverageSummary(sample([times[0], times[2]], proof)).gapCount, 0);
  assert.deepEqual(historyCoverageSummary(sample(times, proof)), {
    days: 1, firstDate: '2025-10-26', lastDate: '2025-10-26', gapCount: 2,
    label: 'History · 1 day · 2 gaps\n26 Oct 2025',
  });
  const partial = { ...proof, intervals: [[times[1], times[2]]] };
  assert.equal(historyCoverageSummary(sample(times, partial)).gapCount, 1);
});

test('Settings updates coverage separately from the five freshness checks and clears it on sign-out', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const doc = htmlDocument('');
  globalThis.document = doc;
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'document', previous); else delete globalThis.document; });
  const { freshnessSection, renderFreshness } = await builders('settings.js', ['freshnessSection', 'renderFreshness']);
  doc.innerHTML = freshnessSection();
  const line = doc.querySelector('#historyCoverage');
  const feeds = {};
  const render = () => renderFreshness({ feeds, states: boardStates(feeds, now), now });
  renderFreshness({});
  assert.equal(line.querySelector('.st.none').textContent, 'History\nDates unavailable');
  feeds.history = sample([at(now, -60), now]);
  render();
  assert.equal(line.querySelector('.st.ok').textContent, 'History · 1 day · no gaps\n14 Oct 2026');
  feeds.history = sample([at(now, -86400), now]);
  render();
  assert.equal(line.querySelector('.st.warn').textContent, 'History · 2 days · 1 gap\n13 Oct 2026 – 14 Oct 2026');
  assert.equal(doc.querySelectorAll('#freshnessRows dt').length, 5);
  assert.equal(doc.querySelector('#freshnessSummary').textContent, '1 of 5 checks current.');
  // The sequence and receipt are unchanged while the proof appears and expires.
  const pair = [at(now, -86400), now];
  feeds.history = sample(pair, { ...emptyContinuity(7), intervals: [pair] });
  render();
  assert.equal(line.querySelector('.st.ok').textContent, 'History · 2 days · no gaps\n13 Oct 2026 – 14 Oct 2026');
  feeds.history = sample(pair, { ...emptyContinuity(6), intervals: [pair] });
  render();
  assert.equal(line.querySelector('.st.warn').textContent, 'History · 2 days · 1 gap\n13 Oct 2026 – 14 Oct 2026');
  feeds.history = sample([]);
  render();
  assert.equal(line.querySelector('.st.none').textContent, 'History\nDates unavailable');
  feeds.history = sample([at(now, -60), now]);
  render();
  assert.ok(line.textContent);
  for (const offset of [5, 5.001, 86400, 0]) {
    feeds.history = indexed(offset);
    render();
    const row = doc.querySelector('[data-age="freshness.history"]').parentElement;
    const ahead = offset > 5;
    assert.equal(line.textContent.trim().replace(/\s+/g, ' '), ahead ? 'History Dates unavailable' : 'History · 1 day · no gaps 14 Oct 2026');
    assert.equal(row.textContent.trim().replace(/\s+/g, ' '), ahead ? 'Unsure — last update had a clock ahead' : 'Fresh 0 s ago');
  }
  feeds.results = { reason: 'auth_required' };
  render();
  assert.equal(line.textContent, '');
});
