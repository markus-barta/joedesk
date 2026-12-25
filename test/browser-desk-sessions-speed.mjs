import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { NOW, scenario } from '../scripts/browser/board.mjs';
import { createResultsFixtures } from '../scripts/browser/results.mjs';
import { clickDeskDisclosures, launchDeskBrowser, phoneAccountInView } from '../scripts/browser/desk-disclosures.mjs';
import { functionalWaits, MOUSE, VIEWPORTS } from '../scripts/browser/shots.mjs';
import './fixtures/preview-dom.mjs';

const { quietJoelResults, readSessionView, sameAddress, sessionViews, touchChecks } = await import('../scripts/browser/desk-sessions.mjs');
const { brokenJourneyTotalsOk } = await import('../scripts/browser/desk-checks.mjs');

test('Desk names a malformed disclosure and restores both scroll axes after a failed scroll', async () => {
  const document = {
    querySelectorAll: () => [{ dataset: { deskDisclosure: 'joe' }, getAttribute: () => 'open' }],
    getElementById: () => ({ scrollIntoView() { throw Error('interrupted'); } }),
  };
  assert.throws(() => runInNewContext(`(${clickDeskDisclosures})(true)`, { document }), /aria-expanded="open" for joe/);
  let restored;
  const window = { scrollX: 5, scrollTo: options => { restored = structuredClone(options); } };
  await assert.rejects(phoneAccountInView({ evaluate: source => runInNewContext(source, { window, document, scrollY: 87 }) }), /interrupted/);
  assert.deepEqual(restored, { top: 87, left: 5, behavior: 'instant' });
});

test('Desk drops the touch navigation listener even when the first contact fails', async () => {
  const window = {}, listeners = new Set();
  const context = {
    window, URL,
    addEventListener(name, fn) { assert.equal(name, 'hashchange'); listeners.add(fn); },
    removeEventListener(name, fn) { assert.equal(name, 'hashchange'); assert.ok(listeners.delete(fn)); },
  };
  const page = {
    evaluate: source => source.includes('getBoundingClientRect') ? { x: 20, y: 200 } : runInNewContext(source, context),
    async s() {
      assert.equal(listeners.size, 1);
      for (const fn of listeners) fn({ newURL: 'http://fixture/#results' });
      assert.deepEqual([...window.__barNav], ['#results']);
      throw Error('touch failed');
    },
  };
  const want = { bars: { joe: { 4: { day: '2026-10-07', units: null } } } };
  await assert.rejects(touchChecks({ page, check: assert.fail, tag: 'phone', want }), /touch failed/);
  assert.equal(listeners.size, 0);
  assert.deepEqual(window, {});
});

test('Desk shares a close in progress and retries after a failed browser exit', async t => {
  let calls = 0;
  const browser = await launchDeskBrowser(() => ({
    async close() { if (++calls === 1) throw Error('still running'); },
  }));
  t.after(() => browser.close());
  const first = browser.close();
  assert.equal(browser.close(), first);
  await assert.rejects(first, /still running/);
  await browser.close();
  await browser.close();
  assert.equal(calls, 2);
});

test('Desk preserves a lost listener setup reply and a failed cleanup together', async () => {
  const setup = Error('setup'), cleanup = Error('cleanup');
  const page = { evaluate(script) {
    if (script.includes('addEventListener')) throw setup;
    assert.match(script, /removeEventListener/);
    throw cleanup;
  } };
  await assert.rejects(touchChecks({ page }), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [setup, cleanup]);
    return true;
  });
});

test('a session tap must open one unambiguous Results day and desk in any query order', () => {
  const href = '#results?period=day&date=2026-10-07&desk=joe';
  assert.equal(sameAddress('#results?desk=joe&date=2026-10-07&period=day', href), true);
  for (const hash of [undefined, '#results', '#desk', href.replace('day', 'week'), href.replace('joe', 'j'),
    href + '&desk=j', href + '&view=curve', href + '?desk=j', href.replace('date=', 'missing=')]) {
    assert.equal(sameAddress(hash, href), false, hash);
  }
  assert.equal(sameAddress('#results', '#results'), false);
});

test('Desk layout timeout preserves the wait error and reports the last card layout and bar count', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const page = {
    async s() {},
    async evaluate(source) {
      if (source.includes('matchMedia')) return MOUSE;
      if (source.includes('requestAnimationFrame')) return null;
      if (source.startsWith('Boolean(')) { now += 16000; return false; }
      const card = { id: 'desk-joe', dataset: { layout: 'card' }, querySelectorAll: () => Array(9) };
      return runInNewContext(source, { document: {
        body: { dataset: { screen: 'desk' } }, getElementById: () => ({ dataset: { reason: 'snapshot_stale' } }),
        querySelectorAll: () => [card],
      } });
    },
  };
  await assert.rejects(readSessionView(page, 'unused', sessionViews(true)[1], 'ready()', 'measure()'), error => {
    assert.match(error.cause.message, /timed out waiting for ready\(\)/);
    assert.match(error.message, /"screen":"desk".*snapshot_stale.*\["desk-joe","card",9\]/);
    return true;
  });
});

test('journey normalizes the phone captions without walking unrelated snapshot data', () => {
  const ui = {
    cells: {
      'hero.day': { state: 'broken', cap: 'Not exact\u00a0· waiting on the start-of-day value' },
      'hero.open': { state: 'broken', cap: 'Waiting on prices' },
      'hero.since': { state: 'broken', cap: 'Unavailable\u00a0· desk total incomplete' },
      'hero.equity': { state: 'fresh' },
    },
    account: { state: 'fresh', line: null }, say: 'No desk has an exact result for today.',
    get cards() { assert.fail('unrelated snapshot traversal'); },
  };
  assert.equal(brokenJourneyTotalsOk(ui), true);
  ui.cells['hero.day'].cap = 'Not exact · waiting';
  assert.equal(brokenJourneyTotalsOk(ui), false);
});

test('Desk checks stale bars once at 1440 light, between the last live desktop and a fresh phone', () => {
  const views = sessionViews(true);
  assert.deepEqual(views.filter(view => view.reload).map(view => view.viewport.width), [1440, 390]);
  assert.deepEqual(views.filter(view => view.touch).map(view => [view.viewport.width, view.theme]),
    [[390, 'light'], [390, 'dark'], [360, 'light'], [360, 'dark']]);
  const index = views.findLastIndex(view => !view.viewport.mobile);
  assert.deepEqual(views.filter(view => view.staleAfter), [views[index]]);
  assert.deepEqual(views[index].staleAfter, { viewport: VIEWPORTS[0], theme: 'light', reload: false });
  assert.equal(views[index + 1].reload, true);
  assert.ok(!sessionViews(false).some(view => view.staleAfter));
});

test('Desk reuses settled loads, settles resizes and waits for late layouts before measuring', async () => {
  const events = [], url = 'http://fixture/joe/';
  let expanded = false, late = false, calls = 0;
  const button = {
    getAttribute: () => String(expanded),
    click() { expanded = true; events.push('click'); },
  };
  const context = {
    document: { body: { dataset: { screen: 'desk' } }, querySelectorAll: () => [button] },
    location: { hash: '#desk' },
    requestAnimationFrame(fn) { events.push('frame'); fn(); },
    setTimeout(fn, ms) { events.push(ms); fn(); },
    window: {
      scrollTo(x, y) { events.push([x, y]); },
      __joedesk: { async refresh(kind) { await Promise.resolve(); events.push(kind); } },
    },
    ready() {
      events.push('ready');
      if (late) { late = false; return false; }
      return true;
    },
    measure() { events.push('measure'); return expanded; },
  };
  const page = {
    async s(method, params) {
      if (method === 'Page.navigate') events.push(params.url);
      if (method === 'Emulation.setDeviceMetricsOverride') events.push(params.width);
      if (method === 'Emulation.setEmulatedMedia') events.push(params.features[0].value);
    },
    async evaluate(source) {
      if (source.includes('matchMedia')) return MOUSE;
      if (source.includes('location.origin')) return false;
      if (source.includes('location.href') || source.includes('dataset.ready')) return true;
      if (source.includes('document.fonts.ready')) return events.push('fonts');
      calls++;
      if (source.includes('requestAnimationFrame')) events.push('settle');
      if (source.includes('ready()') && source.includes('measure()')) events.push('combined');
      return runInNewContext(source, context);
    },
  };
  functionalWaits(page);
  const [first, dark, narrow] = sessionViews(true);
  const paint = ['frame', 'frame', 0];
  const show = view => readSessionView(page, url, view, 'ready()', 'measure()');
  assert.equal(await show(first), true);
  assert.equal(calls, 1, 'disclosure, paint, readiness and measurement share one call after load');
  calls = 0;
  assert.deepEqual(events.splice(0), [1440, 'light', url + '#desk', 'fonts', 'settle', 'combined', 'click', ...paint, 'ready', 'measure']);
  assert.equal(await show(dark), true);
  assert.equal(calls, 1, 'reused views await refresh in the same call');
  assert.deepEqual(events.splice(0), [1440, 'dark', 'settle', 'combined', [0, 0], 'state', ...paint, 'ready', 'measure']);
  calls = 0;
  late = true;
  assert.equal(await show(narrow), true);
  assert.equal(calls, 3, 'late views poll with the original timeout and measure after a second paint');
  assert.deepEqual(events, [1024, 'light', 'settle', 'combined', [0, 0], 'state', ...paint, 'ready', 'ready', 'settle', ...paint, 'measure']);
  context.location.hash = '#results';
  await assert.rejects(show(dark), /Expected Desk/);
});

test('quiet Joel reuses the live design without rewriting its trade summaries', () => {
  let builds = 0;
  // The trade summary builder only needs daily closes, not intraday bars.
  const fixtures = createResultsFixtures(when => { builds++; return scenario(when, { stepMinutes: 240 }); });
  const live = fixtures.record();
  const original = structuredClone(live);
  const quiet = quietJoelResults(NOW, when => {
    assert.equal(when, NOW);
    return { ...fixtures.record(), seq: live.seq + 1 };
  });
  assert.equal(quiet.seq, live.seq + 1);
  assert.ok(live.days.some(day => day.desks.joel.trades > 0));
  assert.deepEqual(quiet.trades, live.trades.filter(trade => trade.desk !== 'joel'));
  assert.ok(quiet.days.every(day => day.desks.joel.trades === 0 && day.desks.joel.realisedNet.amount === '0' && day.desks.joel.fees.amount === '0'));
  assert.deepEqual(fixtures.record(), live);
  assert.deepEqual(quietJoelResults(NOW, () => live).days, quiet.days);
  assert.deepEqual(live, original);
  assert.equal(builds, 1);
});
