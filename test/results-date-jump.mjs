import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders } from './fixtures/preview-dom.mjs';

const page = await builders('results.js', ['dateJumpBounds', 'dateJumpUrl']);
const { RS, dateJumpBounds, dateJumpUrl, resultsView } = page;
const { indexResults } = await import('../public/joe/results-model.js');
const now = '2026-10-13T22:05:00.000Z'; // Already 14 October in Vienna.
const index = indexResults({ trackingStart: '2025-12-01', days: [], trades: [] });
const ctx = { now, feeds: {}, states: { results: { state: 'fresh', value: { index } } } };
const view = resultsView(ctx);

function resetAfter(t) {
  const saved = { ...RS };
  t.after(() => { page.requestResultsRoute(''); Object.assign(RS, saved); });
}

test('Date jump accepts complete Vienna days through today, including the calendar lead-in', () => {
  const bounds = dateJumpBounds(view), before = structuredClone(RS);
  assert.deepEqual(bounds, { min: '2025-08-01', max: '2026-10-14' });
  for (const date of ['2025-08-01', '2025-10-26', '2026-01-12', '2026-03-29', '2026-10-14']) {
    assert.equal(dateJumpUrl(date, bounds), `#results?period=week&date=${date}&desk=all`);
  }
  for (const date of [null, undefined, '', '12 Jan 2026', '2026-01', '2026-1-12', '2026-01-12 ', '2026-01-12&desk=j',
    '2026-00-12', '2026-01-00', '2026-02-29', '2026-04-31', '2025-13-01', '2025-07-31', '2026-10-15']) {
    assert.equal(dateJumpUrl(date, bounds), null, String(date));
  }
  const earlier = dateJumpBounds({ ...view, trackingStart: '2024-02-22' });
  assert.equal(earlier.min, '2024-02-01');
  assert.equal(dateJumpUrl('2024-02-29', earlier), '#results?period=week&date=2024-02-29&desk=all');
  assert.deepEqual(RS, before);
});

test('Date jump matches every Summary period and desk, including a previous year and All', t => {
  resetAfter(t);
  const bounds = dateJumpBounds(view), date = '2025-12-31';
  for (const period of ['day', 'week', 'month', 'ytd', 'all']) {
    for (const desk of ['all', 'j', 'joe', 'joel']) {
      page.choosePeriod(period, view);
      page.chooseDesk(desk);
      const link = dateJumpUrl(date, bounds);
      assert.equal(link, `#results?period=${period === 'ytd' ? 'year' : period}&date=${date}&desk=${desk}`);
      assert.ok(page.applyResultsRoute(link.split('?')[1], view));
      assert.deepEqual(RS, { period, desk, sel: date, cal: [2025, 11], moved: true, anchor: period === 'all' ? view.today : date });
      assert.equal(page.resultsUrl(view), link);
      const today = dateJumpUrl(view.today, bounds);
      assert.ok(page.applyResultsRoute(today.split('?')[1], view));
      assert.equal(RS.moved, false, 'a return to today follows the board again');
    }
  }
});

test('Date jump needs an accepted index and clock, and rechecks a changed calendar floor', () => {
  const unavailable = [null, resultsView({ ...ctx, now: null }), resultsView({ ...ctx, states: {} }),
    resultsView({ ...ctx, states: { results: { value: { index: { ...index, symbols: ['TEST'] } } } },
      feeds: { 'fleet-config': { value: { desks: { keep: ['TEST'] } } } } }),
    { ...view, trackingStart: null }, { ...view, trackingStart: '2027-01-01' }];
  for (const state of unavailable) {
    assert.equal(dateJumpBounds(state), null);
    assert.equal(dateJumpUrl('2026-01-12', dateJumpBounds(state)), null);
  }
  const later = dateJumpBounds({ ...view, trackingStart: '2026-09-10' });
  assert.equal(dateJumpUrl('2026-01-12', later), null);
  assert.equal(dateJumpUrl('2026-08-01', later), '#results?period=week&date=2026-08-01&desk=all');
});

test('An outstanding cold link owns the selection until the clock and record arrive', t => {
  resetAfter(t);
  const previous = dateJumpBounds(view);
  assert.ok(page.requestResultsRoute('period=year&date=2025-12-12&desk=joel'));
  assert.equal(page.settleResultsRoute({ ...view, clock: false }), false);
  assert.equal(page.settleResultsRoute({ ...view, ix: null }), false);
  assert.equal(dateJumpBounds(view), null);
  assert.equal(dateJumpUrl('2026-01-12', previous), null);
  assert.ok(page.settleResultsRoute(view));
  assert.equal(page.resultsUrl(view), '#results?period=year&date=2025-12-12&desk=joel');
  assert.equal(dateJumpUrl('2026-01-12', dateJumpBounds(view)), '#results?period=year&date=2026-01-12&desk=joel');
});
