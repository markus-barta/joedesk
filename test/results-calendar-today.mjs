import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders } from './fixtures/preview-dom.mjs';

const page = await builders('results.js', ['dateJumpBounds', 'todayJumpUrl']);
const { indexResults } = await import('../public/joe/results-model.js');
const { RS, dateJumpBounds, todayJumpUrl, resultsView } = page;
const index = indexResults({ trackingStart: '2025-12-01', days: [], trades: [] });
const ctx = { now: '2026-10-13T22:05:00.000Z', feeds: {}, states: { results: { state: 'fresh', value: { index } } } };
const view = resultsView(ctx), today = '2026-10-14';
const query = (date, period = 'week', desk = 'joe') => `period=${period}&date=${date}&desk=${desk}`;
const shortcut = (state = view) => todayJumpUrl(dateJumpBounds(state));

function start(t, date) {
  const saved = { ...RS };
  t.after(() => { page.requestResultsRoute(''); Object.assign(RS, saved); });
  assert.ok(page.applyResultsRoute(query(date), view));
}

test('Today depends on the selected day and the month on display, independently of the link', t => {
  start(t, today);
  const here = page.resultsUrl(view);
  assert.equal(shortcut(), null);
  page.showMonth(-1);
  assert.equal(shortcut(), here);
  assert.equal(page.resultsUrl(view), here);
  assert.deepEqual(RS.cal, [2026, 8]);
  page.showMonth(1);
  assert.equal(shortcut(), null, 'browsing back to the selected month needs no shortcut');
  for (let i = 0; i < 12; i++) page.showMonth(-1);
  assert.deepEqual(RS.cal, [2025, 9]);
  assert.equal(shortcut(), here, 'same month in a different year');
  assert.ok(page.applyResultsRoute(shortcut().split('?')[1], view));
  assert.deepEqual(RS.cal, [2026, 9]);
  assert.equal(RS.moved, false);
  assert.ok(page.selectDay('2026-10-13', view));
  assert.equal(shortcut(), here, 'earlier day in the current month');
});

test('Today restores the Vienna day and anchor for every desk and period, including Year and All', t => {
  start(t, '2026-01-12');
  for (const period of ['day', 'week', 'month', 'year', 'all']) {
    for (const desk of ['all', 'j', 'joe', 'joel']) {
      assert.ok(page.applyResultsRoute(query('2025-12-31', period, desk), view));
      const before = structuredClone(RS), href = shortcut();
      assert.equal(href, `#results?${query(today, period, desk)}`);
      assert.deepEqual(RS, before, 'offering a link never navigates');
      assert.ok(page.applyResultsRoute(href.split('?')[1], view));
      assert.deepEqual(RS, { desk, period: period === 'year' ? 'ytd' : period,
        anchor: today, sel: today, cal: [2026, 9], moved: false });
      assert.equal(page.resultsUrl(view), href);
      assert.equal(shortcut(), null);
    }
  }
});

test('Today waits for accepted bounds and never takes over a cold or replacement link', t => {
  start(t, '2026-01-12');
  const previous = dateJumpBounds(view), before = structuredClone(RS);
  const noClock = resultsView({ ...ctx, now: null }), noRecord = resultsView({ ...ctx, states: {} });
  const rejected = resultsView({ ...ctx, states: { results: { value: { index: { ...index, symbols: ['TEST'] } } } },
    feeds: { 'fleet-config': { value: { desks: { keep: ['TEST'] } } } } });
  for (const state of [noClock, noRecord, rejected, { ...view, trackingStart: null }, { ...view, trackingStart: '2027-01-01' }]) {
    assert.equal(shortcut(state), null);
  }
  assert.ok(page.requestResultsRoute(query('2026-02-20')));
  assert.equal(page.settleResultsRoute(noRecord), false);
  assert.equal(todayJumpUrl(previous), null);
  assert.ok(page.requestResultsRoute(query('2025-08-01', 'year', 'joel')));
  assert.equal(page.settleResultsRoute(noClock), false);
  assert.equal(shortcut(), null);
  assert.deepEqual(RS, before);
  assert.ok(page.settleResultsRoute(view));
  assert.equal(RS.sel, '2025-08-01');
  assert.equal(shortcut(), `#results?${query(today, 'year', 'joel')}`);
});

test('An earlier selection uses the refreshed upper bound across Vienna midnight', t => {
  start(t, today);
  const next = resultsView({ ...ctx, now: '2026-10-14T22:00:00.000Z' });
  assert.equal(shortcut(), null);
  assert.equal(shortcut(next), `#results?${query('2026-10-15')}`);
  assert.equal(RS.sel, today);
});
