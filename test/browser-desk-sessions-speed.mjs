import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { decimalUnits } from '../contracts/decimal.mjs';
import { NOW, scenario } from '../scripts/browser/board.mjs';
import { createResultsFixtures } from '../scripts/browser/results.mjs';
import { clickDeskDisclosures, launchDeskBrowser, phoneAccountInView } from '../scripts/browser/desk-disclosures.mjs';
import { functionalWaits, MOUSE, VIEWPORTS } from '../scripts/browser/shots.mjs';
import './fixtures/preview-dom.mjs';

const { quietJoelResults, readSessionView, sameAddress, SESSIONS, sessionScale, sessionViews, touchChecks } = await import('../scripts/browser/desk-sessions.mjs');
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
  const index = views.findLastIndex(view => !view.viewport.mobile);
  assert.deepEqual(views.filter(view => view.staleAfter), [views[index]]);
  assert.deepEqual(views[index].staleAfter, { viewport: VIEWPORTS[0], theme: 'light', reload: false });
  assert.equal(views[index + 1].reload, true);
  assert.ok(!sessionViews(false).some(view => view.staleAfter));
});

// Hand-set CSS pixels relative to the box. Only the expected sessions supply
// amounts and Today state, as in expectedSessions().
function scaleSample(zero, rows, live = false) {
  const y = 247.375;
  const rect = (top, h) => ({ t: y + top, b: y + top + h, h });
  const want = rows.map(([amount], i) => ({
    day: SESSIONS.at(i - rows.length), units: amount === null ? null : decimalUnits(amount), today: live && i === rows.length - 1,
  }));
  const bars = rows.map(([, tone, top, h]) => ({ tone, bar: rect(top, h) }));
  return { desk: { box: rect(0, 76), zero: rect(zero, 1), bars }, want };
}

function mixedScale(live) {
  return live ? scaleSample(43, [
    ['6', 'gain', 13, 30], ['2', 'gain', 33, 10], ['-4', 'loss', 43, 20], ['-1', 'loss live', 43, 5],
  ], true) : scaleSample(33, [
    ['4', 'gain', 13, 20], ['2', 'gain', 23, 10], ['-6', 'loss', 33, 30], ['-1', 'loss', 33, 5],
  ]);
}

for (const live of [true, false]) for (const [index, sign] of [[1, 'gain'], [3, 'loss']]) {
  test(`Desk M4 ${live ? 'live' : 'before open'} rejects a stretched interior ${sign} with unchanged extrema and attachment`, () => {
    const { desk, want } = mixedScale(live), id = live ? 'joe' : 'joel';
    assert.equal(sessionScale(id, desk, want).ok, true);
    const { bar } = desk.bars[index];
    bar.h += 6;
    if (sign === 'gain') bar.t -= 6;
    else bar.b += 6;
    const result = sessionScale(id, desk, want);
    assert.equal(result.observed.tall, 50);
    assert.equal(sign === 'gain' ? bar.b : bar.t, desk.zero.t);
    assert.equal(result.ok, false);
    const { failures } = JSON.parse(JSON.stringify(result));
    assert.equal(failures.length, 1);
    const [bad] = failures;
    assert.deepEqual([result.id, bad.i, bad.day, bad.units], [id, index, want[index].day, String(want[index].units)]);
    assert.equal(bad.expected.h, sign === 'gain' ? 10 : 5);
    assert.equal(bad.observed.h, bar.h);
    assert.equal(bad.observed.t, bar.t - desk.box.t);
    assert.equal(bad.observed.b, bar.b - desk.box.t);
  });
}

test('Desk M4 includes live Today in the range and floors both signs at half a cent', () => {
  for (const { desk, want } of [
    scaleSample(63, [['1', 'gain', 53, 10], ['0.005', 'gain', 60, 3], ['5', 'gain live', 13, 50]], true),
    scaleSample(13, [['-5', 'loss', 13, 50], ['-0.005', 'loss', 13, 3], ['-1', 'loss', 13, 10]]),
    // A very small loss can itself be the negative extreme.
    scaleSample(62.5, [['9.9', 'gain', 13, 49.5], ['-0.1', 'loss live', 62.5, 3]], true),
  ]) {
    assert.equal(sessionScale('j', desk, want).ok, true);
    const { bar, tone } = desk.bars[1];
    bar.h = 2;
    if (tone === 'gain') bar.t++;
    else bar.b--;
    assert.equal(sessionScale('j', desk, want).ok, false);
  }
});

test('Desk M4 centres historical, live and missing markers, using raw sub-cent amounts for the range', () => {
  for (const { desk, want } of [
    scaleSample(38, [[null, 'nx', 29, 18], ['0', 'flat', 37, 2]]),
    scaleSample(38, [['0', 'flat', 37, 2], [null, 'nx', 29, 18]], true),
    scaleSample(43, [['0.0048', 'flat', 42, 2], ['-0.0032', 'flat live', 41.5, 3]], true),
  ]) {
    assert.equal(sessionScale('joel', desk, want).ok, true);
    for (const { bar } of desk.bars) {
      bar.t += 0.5;
      bar.b += 0.5;
      assert.equal(sessionScale('joel', desk, want).ok, false);
      bar.t -= 0.5;
      bar.b -= 0.5;
    }
  }
});

test('Desk M4 tolerates two rounded subpixel lengths at the bottom, but checks each edge and height', () => {
  // The middle top (25.445) and height (12.445) both round down to a
  // tenth, then to 1/64 px. Their sum is over 0.1 px short of zero.
  const { desk, want } = scaleSample(37.890625, [
    ['49.78', 'gain', 13, 24.890625], ['24.89', 'gain', 25.390625, 12.390625], ['-50.22', 'loss', 37.890625, 25.09375],
  ]);
  const clean = sessionScale('joe', desk, want);
  assert.equal(clean.ok, true, JSON.stringify(clean));
  for (const edge of ['t', 'b', 'h']) {
    const bad = structuredClone(desk);
    bad.bars[1].bar[edge] += 0.4;
    assert.equal(sessionScale('joe', bad, want).ok, false, edge);
  }
});

test('Desk M4 anchors zero to the box even if every signed bar moves along with it', () => {
  const { desk, want } = mixedScale(true);
  for (const r of [desk.zero, ...desk.bars.map(x => x.bar)]) {
    r.t += 4;
    r.b += 4;
  }
  const result = sessionScale('joe', desk, want);
  assert.equal(result.ok, false);
  assert.deepEqual([result.expected.zero, result.observed.line.t, result.observed.tall], [43, 47, 50]);
  assert.equal(result.failures.length, want.length);
});

test('Desk M4 rejects malformed measurements and preserves JSON diagnostics for the other bars', () => {
  for (const corrupt of [
    d => { d.box = null; }, d => { d.box.h = 75; }, d => { d.box.t = NaN; },
    d => { d.zero = null; }, d => { d.zero.t = Infinity; }, d => { d.zero.t += 0.25; d.zero.b += 0.25; },
    d => { d.bars.pop(); }, d => { d.bars[1] = null; }, d => { d.bars = null; },
    d => { d.bars[1].bar = null; }, d => { delete d.bars[1].bar.t; }, d => { d.bars[1].bar.b = -Infinity; },
    d => { d.bars[1].bar.h = NaN; }, d => { d.bars[1].bar.h = '10'; }, d => { d.bars[1].tone = 'loss'; },
  ]) {
    const { desk, want } = mixedScale(false);
    corrupt(desk);
    const result = sessionScale('joel', desk, want);
    assert.equal(result.ok, false, String(corrupt));
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  }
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
