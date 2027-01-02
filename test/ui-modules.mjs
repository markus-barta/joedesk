// Pure UI modules under Node: health ranking, history continuity, formatting,
// the host gate and desk changes. The preview DOM installs the browser's
// time and contract URL mappings for all of these imports.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { runInNewContext, Script } from 'node:vm';
import { validateContract } from '../contracts/index.mjs';
import { decimalUnits } from '../contracts/decimal.mjs';
import { observeBudgetTasks, attributeBudgetTasks } from '../scripts/browser/budget-tasks.mjs';
import { CI_GUARD, REFERENCE_BUDGET, TIMING_GUARDS, decideTaskGuard, runBudget, budgetTable } from '../scripts/browser/budget.mjs';
import { runResultsBudget, resultsBudgetTable } from '../scripts/browser/results-budget.mjs';
import { waitForQuietHost, budgetAttemptLine, assessBudgetCheck } from '../scripts/browser/machine-load.mjs';
import * as ratioGuard from '../scripts/browser/ratio-guard.mjs';
import { captureReferenceProbe } from '../scripts/browser/reference-probe.mjs';
import { createQuietWaitBudget } from '../scripts/browser/quiet-wait-budget.mjs';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { createGate } from '../scripts/browser/gate.mjs';
import { captureHeaderCrop } from '../scripts/browser/header-crop.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import './browser-settled.mjs';
import './browser-budget-speed.mjs';
import './browser-group-timing.mjs';
import './browser-p6-viewports.mjs';
import './browser-machine-load.mjs';
import './browser-reference-probe.mjs';
import './browser-ratio-guard.mjs';
import './budget-quiet-host.mjs';
import './theme-geometry.mjs';
import './theme-copy.mjs';
import './client-helpers.mjs';
import './board-sweep-plan.mjs';
import './signed-out-plan.mjs';
import './feed-robust.mjs';
import './history-worker.mjs';
import './signed-out-presentation.mjs';
import './position-claims.mjs';
import './live-feed-shape.mjs';
import './decision-timeline.mjs';
import './history-view.mjs';
import './header-nav.mjs';
import './chart-axis.mjs';
import './account-model.mjs';
import './account-hero.mjs';
import './account-worker.mjs';

const mapped = (specifier, parentURL) => (parentURL?.includes('/public/joe/') && !parentURL.includes('/public/joe/contracts/') &&
  (specifier === './time.mjs' || specifier === './market-calendar.json' || specifier.startsWith('./contracts/'))
  ? new URL(`../../${specifier.slice(2)}`, parentURL).href : specifier);

const { acceptSnapshot } = await import('../contracts/accept.mjs');
const { panelStates, DATA_PANELS } = await import('../contracts/panel-state.mjs');
const { boardStates, NOT_EXACT_REASONS } = await import('../public/joe/board-state.js');
const { isRTH } = await import('../time.mjs');
const format = await import('../public/joe/format.js');
const { cashCaption, stateCaption, reservedCaption, statePhrase, st, CAPTION_PHRASES, CAPTION_RESERVE } = await import('../public/joe/ui.js');
const { measure, lineCount } = await import('./fixtures/text-width.mjs');
const { isCanonicalJoeHost } = await import('../public/joe/host.js');
const health = await import('../public/joe/health.js');
const hm = await import('../public/joe/history-model.js');
const resultsModel = await import('../public/joe/results-model.js');
const settingsModel = await import('../public/joe/settings-model.js');
const { HS, historyChart, downsample, historyPointDetails, initHistoryInput, initHistoryControls, historyPreset, historyAxis, historyQuery, readHistoryRoute } = await import('../public/joe/history.js');
const { axis } = await import('../public/joe/chart.js');
const { diffDesk, createObservedEvents, learningLine } = await import('../public/joe/events.js');
const { cellView, cardStatus, headerHealth, healthPop, executorProblem, heroLeft, keptHtml, positionsHtml, sharedSectionReason, positionSectionReason, compactDesk, disclosureProblem, rowProblems } = await import('../public/joe/desk.js');
// JOED-156: the whole-account block (the paper account and Cash) above the hero.
const A = await import('../public/joe/account.js');
const { deskCard } = await builders('desk.js', ['deskCard']);
const { createFeed } = await import('../public/joe/feed.js');
const { periodOf, resultsToday } = await import('../public/joe/results.js');
const { TERMS } = await import('../public/joe/terms.js');
const { singleMissingDesk, coupledUnavailable } = await import('../scripts/browser/board.mjs');
const { switchSetSnapshot, cashSessionSnapshot } = await import('../scripts/browser/settings-fixtures.mjs');
const { heroProblemCaption } = await import('../scripts/browser/desk-checks.mjs');
const { heroWordingFixtures } = await import('../scripts/browser/hero-wording-fixtures.mjs');

// Cache only source text. Each caller gets its own mutable fixture or DOM.
const fixtureText = new Map();
function read(file) {
  if (!fixtureText.has(file)) fixtureText.set(file, readFileSync(new URL(`../fixtures/${file}`, import.meta.url), 'utf8'));
  return JSON.parse(fixtureText.get(file));
}
const indexHtml = readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8');
const valid = read('valid.json');
const ingress = value => { const copy = structuredClone(value); delete copy.receivedAt; return copy; };
const at = (base, seconds) => new Date(Date.parse(base) + seconds * 1000).toISOString();
// The warm starting document is identical across scenarios. Clone its
// accepted representation so every test can still edit its own board.
const warm = acceptSnapshot('data', ingress(valid.data), null, valid.data.receivedAt);
assert.equal(warm.status, 200);

// Compile each simulated runner once. Every invocation still uses a new
// VM context, page, trace and mock clock.
const boardRunner = new Script(`(${runBudget.toString()})`);
const resultsRunner = new Script(`(${runResultsBudget.toString()})`);

// The browser's view of the server: the shared acceptance and selector, with
// the previous accepted cells as retained last-good values.
function board(fixture, { cold = false, display = false } = {}) {
  const feeds = { 'fleet-config': { value: structuredClone(valid['fleet-config']), receivedAt: valid.data.receivedAt },
    results: { value: null, reason: 'feed_not_received' }, history: { value: structuredClone(valid.history) } };
  let previous = {};
  if (!cold) {
    feeds.data = structuredClone(warm);
    previous = panelStates(feeds, valid.data.receivedAt);
  }
  if (fixture.transportReason) feeds[fixture.feed] = { ...feeds[fixture.feed], reason: fixture.transportReason };
  else if (fixture.feed === 'data') feeds.data = acceptSnapshot('data', fixture.payload, feeds.data ?? null, fixture.receivedAt);
  if (fixture.fleetConfig) feeds['fleet-config'].value = fixture.fleetConfig;
  return { feeds, states: (display ? boardStates : panelStates)(feeds, fixture.now, previous), now: fixture.now };
}
const fixture = id => read(`failures/${id}.json`);
const presentation = (id, opts) => { const b = board(fixture(id), { ...opts, display: true }); return health.boardHealthPresentation(b.states, b.feeds, b.now); };

test('JOED-163: P3 fixture captions keep each household’s classified word, desk attribution and shared reason', () => {
  const derived = { ...heroWordingFixtures(valid.data), 'p3-coupled-unavailable': coupledUnavailable, 'p3-single-missing-desk': singleMissingDesk };
  for (const id of ['p3-mixed-not-exact-fault', 'p3-not-exact-yet', 'p3-shared-not-exact', 'p3-coupled-unavailable', 'p3-single-missing-desk']) {
    const ctx = board(derived[id](), { display: true }), hero = htmlDocument(heroLeft(ctx));
    for (const c of hero.querySelectorAll('[data-cell]')) {
      if (c.dataset.state === 'fresh') continue;
      const expected = heroProblemCaption(ctx, c.dataset.cell);
      const actual = expected.section ? hero.querySelector('.board-caption').textContent
        : (c.querySelector('.account-caption')?.children[0] ?? c.querySelector('.c')).textContent;
      const text = expected.text.replace(/<[^>]*>/g, '');
      assert.equal(expected.section ? actual.includes(text) : actual === text, true, `${id} ${c.dataset.cell}: ${actual} != ${text}`);
    }
    if (id === 'p3-mixed-not-exact-fault') assert.deepEqual(heroProblemCaption(ctx, 'hero.open'),
      { section: false, text: 'Last good for J, Joe and Joel · not reported by the broker' });
  }
});

test('format: Austrian digits, true minus, joined units, zero without sign', () => {
  assert.equal(format.money(-4.05, 'EUR', true), '−€ 4,05');
  assert.equal(format.money(1234.5, 'USD', true), '+$ 1.234,50');
  assert.equal(format.money(0.004, 'EUR', true), '€ 0,00');
  assert.equal(format.pct(-0.04, 2, true), '−0,04 %');
  assert.equal(format.age(9), '9 s');
  assert.equal(format.age(8280), '2 h 18 min');
  assert.equal(format.age(172800), '2 days');
  assert.equal(format.joinUnits('every 15 s at € 4,10 and 38 %'), 'every 15 s at € 4,10 and 38 %');
  assert.equal(format.joinUnits('Paper · fixed', { joinDot: true }), 'Paper · fixed');
  assert.equal(format.joinUnits(' · checked', { joinDot: true }), ' · checked');
  assert.deepEqual(format.sumByCurrency([{ amount: '0.1', currency: 'EUR' }, { amount: '0.2', currency: 'EUR' }, { amount: '441.2', currency: 'USD' }]),
    [{ currency: 'EUR', units: 30000000n }, { currency: 'USD', units: 44120000000n }]);
  assert.equal(format.dayDDM('2026-10-14T17:42:22.000Z'), 'Wed 14 Oct');
  assert.equal(format.timeHMS('2026-10-14T17:42:22.000Z'), '19:42:22');
  assert.equal(format.timeHM('2026-10-28T13:30:00.000Z'), '14:30');
});

test('format: group extreme numbers, round decimal ties once and never sign displayed zero', () => {
  assert.equal(format.digits(1e21), '1.000.000.000.000.000.000.000,00');
  assert.equal(format.pct(-1e24, 1, true), '−1.000.000.000.000.000.000.000.000,0 %');
  assert.match(format.money(Number.MAX_VALUE), /^€ 179(?:\.\d{3}){102},00$/);
  assert.equal(format.eur(-1.005, true), '−€ 1,01');
  assert.equal(format.pct(1.005, 2, true), '+1,01 %');
  for (const n of [-0.0000005, decimalUnits('-0.00000050')]) {
    assert.equal(format.eur(n, true, 6), '−€ 0,000001');
    assert.equal(format.eur(n, true, 5), '€ 0,00000');
  }
  for (const n of [-0, -Number.MIN_VALUE, -1n, 0n]) {
    assert.equal(format.eur(n, true), '€ 0,00');
    assert.equal(format.arrowOf(n), 'flat');
    assert.equal(format.tone(n), '');
  }
  assert.equal(format.amountOf({ amount: '-0.00000000' }), 0);
  assert.equal(format.quantity('-0.00000000'), '0,00000000');
  assert.equal(format.quantity('-123456789012345678901.00000001'), '−123.456.789.012.345.678.901,00000001');
});

test('format: unavailable values cannot become zero, an arrow or a partial currency sum', () => {
  for (const n of [null, undefined, NaN, Infinity, -Infinity, '']) {
    assert.equal(format.digits(n), '—');
    assert.equal(format.money(n), '—');
    assert.equal(format.pct(n), '—');
    assert.equal(format.isZero(n), false);
    assert.equal(format.tone(n), '');
    assert.equal(format.arrowOf(n), null);
    assert.equal(format.quantity(n), '—');
  }
  const good = Object.freeze({ amount: '1.00000001', currency: 'EUR' });
  for (const amount of [null, undefined, '', ' ', 'NaN', 'Infinity', '1e500', '0x10', '0.000000001']) {
    const bad = { ...good, amount };
    assert.equal(format.amountOf(bad), null);
    assert.deepEqual(format.cashAmount(bad), { text: '—', title: 'Cash: —' });
    assert.equal(format.sumByCurrency([good, bad]), null);
  }
  assert.equal(format.sumByCurrency([good, , good]), null);
  assert.deepEqual(format.sumByCurrency(Object.freeze([good, { ...good, amount: '-1.00000001' }])), [{ currency: 'EUR', units: 0n }]);
});

test('malformed clocks and currency codes cannot borrow cached labels or appear as valid amounts', () => {
  const stamp = valid.data.receivedAt;
  assert.equal(format.viennaTimeHM(stamp), '19:42');
  for (const bad of [null, '', NaN, [stamp], '2026-02-29T00:00:00.000Z', '2026-10-14']) {
    for (const render of [format.timeHM, format.timeHMS, format.dayDM, format.dayDDM, format.dayFull,
      format.dateTimeFull, format.viennaTimeHM, format.updatedShort]) assert.equal(render(bad), '—');
    assert.equal(format.localDay(bad), null);
    assert.equal(health.dataAge({ data: { value: valid.data } }, bad).receipt, null);
  }
  for (const currency of ['constructor', ' ', 'eur', ['EUR'], 123]) {
    const bad = { currency, amount: '0' };
    assert.equal(format.cashAmount(bad).text, '—');
    assert.equal(format.sumByCurrency([bad]), null);
  }
  assert.equal(health.cellReason('constructor'), 'not available');
  assert.equal(format.quantity(['1']), '—');
  assert.equal(format.viennaTimeHM(stamp), '19:42');
});

test('History leaves invalid prices and undated rows out of both exact observations and drawings', () => {
  const t = valid.data.receivedAt;
  const row = (amount, instant = t) => {
    const money = Object.fromEntries(hm.FIELDS.map(field => [field, { amount, currency: 'EUR' }]));
    return { t: instant, totals: money, desks: { j: { money } } };
  };
  for (const bad of [null, NaN, Infinity, '0x10', '1e3', '00', ' ', '', '0.000000001']) {
    const cols = hm.toColumns([row(bad)]);
    for (const col of [cols.desks.j, cols.totals]) {
      for (const field of hm.FIELDS) assert.ok(Number.isNaN(col[field][0]), field);
      assert.equal(col.equityUnits[0], null);
    }
    assert.equal(hm.meaningful(cols, 'j', 0), false);
  }
  assert.equal(hm.toColumns(null).n, 0);
  const damaged = hm.toColumns([null, , row('123', '2026-02-30T12:00:00.000Z')]);
  assert.ok(damaged.t.every(Number.isNaN));
  assert.deepEqual(hm.sessionCloses(damaged, 'j', 'totalPnl', 9), []);
  assert.deepEqual(hm.dailyEquityCloses(damaged), []);
  const good = hm.toColumns([row('-0.00000000'), row('1.00000001', at(t, 1))]);
  assert.equal(good.desks.j.dayPnl[0], 0);
  assert.deepEqual(good.totals.equityUnits, [0n, 100000001n]);
  assert.deepEqual(hm.intraday(good, 'dayPnl', 'bad', at(t, 1)), []);
  assert.deepEqual(hm.windowDrawdown(good, ['j', , 'joel'], [Date.parse(t), Date.parse(t) + 1000], Date.parse(t) + 1000),
    { state: 'unselected' });
  assert.equal(hm.observedInterval({ n: 2, t: [null, 1000] }, 1), false);
  const outOfBounds = { ...good, t: [Number.MAX_VALUE, Infinity] };
  assert.deepEqual(hm.sessionCloses(outOfBounds, 'j', 'totalPnl', 9), []);
  assert.deepEqual(hm.dailyEquityCloses(outOfBounds), []);
  assert.equal(hm.rangeSpanMs('ytd', Number.MAX_VALUE), null);
  for (const now of [NaN, Infinity, '0']) {
    assert.deepEqual(resultsModel.intraday(good, '2026-10-14', ['j'], now), { pts: [], cut: null });
  }
  assert.deepEqual(resultsModel.intraday(good, '2026-10-14', ['j'], Date.parse(t)).pts, [{ t: Date.parse(t), units: 0n }]);
});

test('Results and Settings reject incomplete columns, invalid metadata and out-of-range indices', () => {
  const ix = resultsModel.indexResults(valid.results);
  for (const k of [null, -1, 0.1, NaN, ix.trades.n]) assert.equal(resultsModel.trade(ix, k), null);
  assert.equal(resultsModel.trade(ix, 0).id, valid.results.trades[0].id);
  for (const partialReasons of [false, {}, 'history_gap', null]) assert.deepEqual(resultsModel.partialReasons({ partialReasons }), []);
  for (const receivedAt of [null, '2026-02-29T00:00:00.000Z', '0']) {
    assert.ok(Number.isNaN(resultsModel.reportCutoff({ meta: { ...ix.meta, receivedAt } })));
  }
  const good = Date.parse(valid.data.receivedAt);
  for (const invalid of [-1e20, 1e20, good + 0.25, NaN]) {
    assert.equal(settingsModel.historyCoverageSummary({ value: { columns: { n: 1, t: [invalid] } } }), null);
    const trades = { n: 2, desk: [0, 1], closedAt: [good, invalid] };
    assert.equal(settingsModel.resultsCoverageSummary({ index: { trades } }), null);
  }
  const entry = Object.freeze({ id: 'fa-1-aaaaaaaa', at: valid.data.receivedAt, actor: 'fixture',
    revBefore: 'fc-000001', revAfter: 'fc-000002', changedKeys: ['desks.maxBusyDesks'], outcome: 'success', reason: 'propagated' });
  const accept = entries => settingsModel.acceptActions({ schema: 'inspr.joe.fleet-config.actions.v1', entries });
  for (const patch of [{ at: '2026-02-30T00:00:00.000Z' }, { at: [entry.at] }, { id: '' }, { reason: 'constructor' },
    { changedKeys: Array(1) }, { changedKeys: ['mode', 'mode'] }, { changedKeys: ['unknown'] }, { outcome: 'failure' },
    { extra: null }]) assert.equal(accept([{ ...entry, ...patch }]), null);
  assert.equal(accept([entry, entry]), null);
  assert.equal(accept(Array(1)), null);
  assert.deepEqual(accept(Object.freeze([entry])), [entry]);
});

test('format: Vienna day labels handle year zero, padded years and the five-digit rollover', () => {
  for (const [instant, key, label] of [
    ['0000-02-29T11:00:00.000Z', '0000-02-29', 'Tue 29 Feb 0000'],
    ['0999-06-15T10:00:00.000Z', '0999-06-15', 'Sat 15 Jun 0999'],
    ['9999-12-31T23:30:00.000Z', '10000-01-01', 'Sat 1 Jan 10000'],
  ]) {
    assert.equal(format.localDay(instant), key);
    assert.equal(resultsModel.viennaDate(Date.parse(instant)), key);
    assert.equal(format.dayFull(instant), label);
  }
  const rollover = ['9999-12-31T23:00:00.000Z', '0000-02-29T01:00:00.000Z', '0999-12-31T23:59:00.000Z',
    '0001-01-01T00:00:00.000Z', valid.data.receivedAt, '9999-12-31T22:59:59.999Z'];
  assert.deepEqual(rollover.map(t => resultsModel.viennaDate(Date.parse(t))).sort(resultsModel.compareDates),
    ['0000-02-29', '0001-01-01', '1000-01-01', '2026-10-14', '9999-12-31', '10000-01-01']);
});

for (const [instant, hm, hms] of [
  ['0000-01-01T12:00:00.000Z', '13:05', '13:05:21'],
  ['0999-06-15T10:00:00.000Z', '11:05', '11:05:21'],
  ['9999-12-31T23:30:00.000Z', '00:30', '00:30:00'],
]) {
  test(`format: JOED-168 Vienna clock at ${instant} ignores year width`, () => {
    assert.equal(format.timeHM(instant), hm);
    assert.equal(format.timeHMS(instant), hms);
  });
}

test('host gate: canonical hosts include the production host; others get the privacy stub', () => {
  for (const host of ['hsb1.lan', 'hsb1', 'localhost', '127.0.0.1', '::1', 'HSB1.LAN', '[::1]', '100.64.0.7', '100.64.0.0',
    '100.127.255.255', 'hsb1.tail1234.ts.net', 'foo.hsb1.ts.net', 'hsb1.ts.net', 'cs0.barta.cm', 'cs0', 'CS0.BARTA.CM']) assert.ok(isCanonicalJoeHost(host), host);
  for (const host of ['example.com', '8.8.8.8', '100.63.255.255', '100.128.0.1', '100.64.0.256', '100.64.0.07', '192.168.1.10',
    '10.0.0.1', 'example.ts.net', 'hsb1.example.com', 'cs0.barta.com']) assert.ok(!isCanonicalJoeHost(host), host);
});

test('cash formatting: exact broker lexemes display at two decimals without a floating-point round trip', () => {
  for (const [amount, text] of [['12345.67890123', '€ 12.345,68'], ['1.00500000', '€ 1,01'],
    ['-1.00500000', '−€ 1,01'], ['0.00000001', '€ 0,00'], ['-0.00000001', '€ 0,00'],
    ['9007199254740993.00500000', '€ 9.007.199.254.740.993,01'], ['12345.67000000', '€ 12.345,67']]) {
    const value = { amount, currency: 'EUR' };
    assert.deepEqual(format.cashAmount(value), { text, title: `Cash: EUR ${amount}` });
    assert.equal(value.amount, amount);
    for (const key of ['hero.cash', 'rt.cash']) {
      const html = cashCaption({ state: 'fresh', value }, key);
      assert.ok(html.includes(`title="Cash: EUR ${amount}" aria-label="Cash: EUR ${amount}"`));
      assert.ok(html.includes(`>${text}</span>`));
    }
  }
});

test('cash captions: null, omitted and broken retained values always explain why', () => {
  for (const key of ['hero.cash', 'rt.cash']) {
    const nullHtml = cashCaption({ state: 'broken', value: null, reason: 'gateway_unconfirmed' }, key);
    assert.match(nullHtml, />broker connection not confirmed<\/span>/);
    assert.match(nullHtml, /title="Cash broker connection not confirmed" aria-label="Cash broker connection not confirmed"/);
    const held = cashCaption({ state: 'broken', value: { amount: '12345.67890123', currency: 'EUR' },
      retained: true, reason: 'gateway_unconfirmed' }, key);
    assert.equal(held, nullHtml);
    assert.match(cashCaption(null, key), />no data received yet<\/span>/);
  }
});

test('JOED-148 cash captions: a not-exact Cash says "not exact" in its caption and name on Desk and in Settings', () => {
  for (const reason of NOT_EXACT_REASONS) {
    const why = health.cellReason(reason), words = `not exact${reason === 'not_exact_yet' ? '' : ` · ${why}`}`;
    const cell = { state: 'broken', value: null, reason };
    const settings = cashCaption(cell, 'rt.cash'), desk = htmlDocument(cashCaption(cell, 'hero.cash', { figure: true }));
    assert.ok(settings.includes(`title="Cash: ${format.esc(words)}" aria-label="Cash: ${format.esc(words)}">${format.esc(words)}</span>`), reason);
    assert.equal(desk.querySelector('.cash-reason').textContent, words, reason);
    assert.equal(desk.querySelector('[data-cash]').getAttribute('aria-label'), `Cash: ${words}`, reason);
    assert.equal(desk.querySelector('.cash-amount').textContent, '—');
    for (const html of [settings, desk.textContent]) assert.doesNotMatch(html.replace(/<span class="cash-sizing"[^]*?<\/span>/g, ''), /not reported/, reason);
    // A shared section reason is not repeated on the figure.
    assert.equal(htmlDocument(cashCaption(cell, 'hero.cash', { figure: true, sharedReason: why })).querySelector('.cash-reason').textContent, 'not exact');
  }
  // Faults name their reason once in both surfaces.
  assert.ok(cashCaption({ state: 'broken', value: null, reason: 'source_unavailable' }, 'rt.cash').includes('aria-label="Cash not reported by the broker">not reported by the broker</span>'));
});

test('JOED-158 cash figures: missing values name one reason, matching Settings and accessibility', () => {
  for (const reason of [null, ...Object.keys(health.CELL_REASON).filter(reason => !NOT_EXACT_REASONS.has(reason))]) {
    const cell = { state: 'broken', value: null, reason };
    const why = health.cellReason(reason ?? 'feed_not_received');
    const settings = htmlDocument(cashCaption(cell, 'rt.cash')).querySelector('[data-cash]');
    for (const sharedReason of [null, why]) {
      const desk = htmlDocument(cashCaption(cell, 'hero.cash', { figure: true, sharedReason }));
      const figure = desk.querySelector('[data-cash]');
      assert.equal(desk.querySelector('.cash-amount').textContent, '—', reason);
      assert.equal(desk.querySelector('.cash-reason').textContent, sharedReason ? '' : why, reason);
      assert.equal(figure.getAttribute('aria-label'), `Cash ${why}`, reason);
      assert.equal(figure.getAttribute('title'), settings.getAttribute('title'), reason);
      assert.equal(figure.getAttribute('aria-label'), settings.getAttribute('aria-label'), reason);
      assert.equal(settings.textContent, why, reason);
    }
  }
});

test('cash captions: stale values keep exact accessibility and their own reason with the same reserve', () => {
  const value = { amount: '12345.67890123', currency: 'EUR' };
  const reserve = html => html.slice(html.indexOf('<span class="cash-sizing"'));
  const fresh = cashCaption({ state: 'fresh', value }, 'hero.cash');
  const stale = cashCaption({ state: 'stale', value, reason: 'snapshot_stale' }, 'hero.cash');
  const absent = cashCaption({ state: 'broken', value: null, reason: 'source_unavailable' }, 'hero.cash');
  assert.match(stale, />€ 12\.345,68 · updates are late<\/span>/);
  assert.match(stale, /aria-label="Cash: EUR 12345\.67890123 · updates are late"/);
  assert.equal(reserve(stale), reserve(fresh));
  assert.equal(reserve(absent), reserve(fresh));
});

test('cash captions: Amy’s label and caption stay fixed; every null and stale reason reserves its own words', () => {
  for (const [reason, why] of Object.entries(health.CELL_REASON)) {
    for (const key of ['hero.cash', 'rt.cash']) {
      const html = cashCaption({ state: 'broken', value: null, reason }, key);
      assert.ok(html.includes('<span class="cash-label">Cash</span><span class="cash-caption">cash · as the broker reports it</span>'));
      // Reserve the same plain reason the missing Cash actually shows.
      const missing = NOT_EXACT_REASONS.has(reason) ? `not exact${why === 'not exact' ? '' : ` · ${why}`}` : why;
      assert.ok(html.includes(`<span class="cash-sizing" aria-hidden="true">${format.esc(missing)}</span>`), reason);
      assert.ok(html.includes(`<span class="cash-sizing" aria-hidden="true">${format.esc(`−€ 999.999,99 · ${why}`)}</span>`), reason);
    }
  }
});

test('hero captions: every reason reserves retained, stale, broken and null wording with real ages', () => {
  const sizing = html => [...html.matchAll(/<span class="cash-sizing" aria-hidden="true">([^<]*)<\/span>/g)].map(m => m[1]);
  const html = reservedCaption('after fees', ['after fees']);
  // Every phrase the real caption builder writes is a candidate; the box lays
  // out the longest (JOED-147 render budget), measured below to reserve them all.
  const phrases = CAPTION_PHRASES;
  assert.deepEqual(sizing(html), ['after fees', ...CAPTION_RESERVE]);
  assert.ok(CAPTION_RESERVE.length <= 16 && CAPTION_RESERVE.every(text => phrases.includes(text)));
  const plain = text => text.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  // 12 px captions that may break inside a word (overflow-wrap: anywhere), in
  // the wide font and a font 15 % narrower: at every width the laid-out
  // phrases need as many lines as the tallest phrase of all.
  for (const factor of [1, 0.85]) {
    const all = phrases.map(text => measure(plain(text), 12, { factor })), laid = CAPTION_RESERVE.map(text => measure(plain(text), 12, { factor }));
    for (let max = 40; max <= 1200; max++) {
      const most = Math.max(...laid.map(m => lineCount(m, max, { anywhere: true })));
      assert.ok(all.every(m => lineCount(m, max, { anywhere: true }) <= most), `${max} px (×${factor})`);
    }
  }
  assert.ok(phrases.includes('Not reported'));
  assert.ok(phrases.includes('Unavailable · not available'));
  for (const [reason, why] of Object.entries(health.CELL_REASON)) {
    const escaped = format.esc(why), capital = health.capital(escaped);
    if (NOT_EXACT_REASONS.has(reason)) {
      assert.ok(phrases.includes(`Not exact${why === 'not exact' ? '' : ` · ${escaped}`}`), why);
    } else {
      assert.ok(phrases.includes(`Unavailable · ${escaped}`), why);
      assert.ok(phrases.includes(`Not reported · ${escaped}`), why);
    }
    for (const ago of ['999 days ago', '23 h 59 min ago', 'age unknown']) {
      assert.ok(phrases.includes(`Last good value, ${ago} · ${escaped}`), why);
      assert.ok(phrases.includes(`As of ${ago} · ${escaped}`), why);
      assert.ok(phrases.includes(`${capital} · as of ${ago}`), why);
    }
  }
  for (const ago of ['999 days ago', '23 h 59 min ago', 'age unknown']) {
    assert.ok(phrases.includes(`Last good value, ${ago}`));
    assert.ok(phrases.includes(`As of ${ago}`));
    assert.ok(phrases.includes(`Not available · as of ${ago}`));
  }
  assert.equal(phrases.length, new Set(phrases).size);
  assert.ok(phrases.every(text => !text.includes('data-age')));
  const visible = stateCaption({ state: 'broken', value: {}, retained: true, reason: 'gateway_unconfirmed', ageSeconds: 90 }, 'hero.open');
  assert.match(reservedCaption(visible, ['after fees']), /<span class="account-caption"><span>Last good value, <span class="age" data-age="hero.open">1 min ago<\/span> · broker connection not confirmed<\/span>/);
  assert.deepEqual(sizing(reservedCaption(visible, ['after fees'])), sizing(html), 'reserve stays identical across states');
});

// JOED-153: Open result and Desks' money stay in the desk hero; the paper account
// moved to the whole-account slot above it with the same reserved caption.
test('hero captions: the two supporting KPIs keep the same reserve through session loss and incomplete bookkeeping', () => {
  const fresh = { feeds: { data: { value: valid.data } }, states: panelStates({ data: { value: valid.data } }, valid.data.receivedAt), now: valid.data.receivedAt };
  const session = board(fixture('a-gateway-up-but-dead'));
  const incomplete = structuredClone(fresh);
  incomplete.states['desks.j.equity'].value = null;
  // The whole account's value has its own state line above the hero (JOED-156): no caption reserve.
  const kpis = ctx => [...heroLeft(ctx).matchAll(/<div class="kpi"[\s\S]*?<\/div>/g)].map(m => m[0]);
  const reserve = html => [...html.matchAll(/<span class="cash-sizing" aria-hidden="true">([^<]*)<\/span>/g)].map(m => m[1]);
  const baseline = kpis(fresh);
  assert.equal(baseline.length, 2);
  for (const ctx of [fresh, session, incomplete]) {
    const actual = kpis(ctx);
    assert.equal(actual.length, 2);
    actual.forEach((html, i) => {
      assert.match(html, /<span class="c"><span class="account-caption">/);
      assert.deepEqual(reserve(html), reserve(baseline[i]));
      assert.ok(CAPTION_RESERVE.every(text => reserve(html).includes(text)), 'the tallest state phrases');
    });
  }
  assert.ok(reserve(baseline[1]).includes('started with € 15.000'));
  assert.ok(reserve(baseline[1]).includes('started with € 15.000 on 10 Sep'), 'the dated caption reserves its own line');
  assert.ok(reserve(baseline[1]).includes('J’s bookkeeping incomplete · desk total unavailable'));
});

test('JOED-167 positions: shared timestamp labels preserve distinct values and refresh across New York midnight', () => {
  const base = valid.data.positions.rows.find(row => row.scope === 'stage0');
  const rows = [1, 2, 3].map((n, i) => ({ ...base, desk: 'j', symbol: `P${i}`, quantity: String(n),
    mark: { amount: `${n}.25`, currency: 'USD' }, openedAt: '2026-10-13T14:05:00.000Z',
    updatedAt: `2026-10-13T17:${i === 2 ? '43' : '42'}:00.000Z` }));
  const ctx = { feeds: {}, states: { positions: { state: 'fresh', value: rows } }, now: '2026-10-14T03:59:00.000Z' };
  const render = () => htmlDocument(positionsHtml(ctx).html).querySelectorAll('.prow:not(.hd)');
  const before = render();
  assert.deepEqual(before.map(row => row.querySelector('.c-opened').textContent), ['19:42', '19:42', '19:43']);
  before.forEach((row, i) => {
    assert.match(row.querySelector('.name').textContent, /opened today 16:05/);
    assert.ok(row.querySelector('.c-side').textContent.endsWith(String(i + 1)));
    assert.equal(row.querySelector('.c-px').textContent, format.money(decimalUnits(`${i + 1}.25`), 'USD'));
  });
  ctx.now = '2026-10-14T04:00:00.000Z';
  for (const row of render()) {
    assert.doesNotMatch(row.querySelector('.name').textContent, /opened today/);
    assert.match(row.querySelector('.name').textContent, /opened Tue 13/);
  }
});

// JOED-201: the Updated column never shows a bare time from another day.
test('JOED-201 positions: Updated names its day unless it is today’s New York session day', () => {
  const NBS = '\u00a0';
  // Today is the New York session day, as for "opened today"; clock and weekday stay Vienna's.
  assert.equal(format.updatedShort('2026-10-13T17:42:00.000Z', '2026-10-13'), '19:42');
  assert.equal(format.updatedShort('2026-10-13T17:42:00.000Z', '2026-10-14'), `Tue${NBS}19:42`);
  assert.equal(format.updatedShort('2026-10-09T19:59:00.000Z', '2026-10-12'), `Fri${NBS}21:59`, 'a weekend in between');
  assert.equal(format.updatedShort('2026-10-07T17:42:00.000Z', '2026-10-13'), `Wed${NBS}19:42`, 'six days back keeps the weekday');
  assert.equal(format.updatedShort('2026-10-06T17:42:00.000Z', '2026-10-13'), `6${NBS}Oct${NBS}19:42`, 'a week back would repeat today’s weekday');
  assert.equal(format.updatedShort('2026-10-14T17:42:00.000Z', '2026-10-13'), `14${NBS}Oct${NBS}19:42`, 'a later day is dated');
  assert.equal(format.updatedShort('2026-10-13T17:42:00.000Z', null), `13${NBS}Oct${NBS}19:42`, 'no known today is dated');
  // After the New York close but before Vienna midnight's New York midnight: still the same session day.
  assert.equal(format.updatedShort('2026-10-13T23:30:00.000Z', '2026-10-13'), '01:30');

  const base = valid.data.positions.rows.find(row => row.scope === 'stage0');
  const rows = ['2026-10-16T19:59:00.000Z', '2026-10-19T13:35:00.000Z', '2026-09-30T19:59:00.000Z']
    .map((updatedAt, i) => ({ ...base, desk: 'j', symbol: `U${i}`, updatedAt }));
  const ctx = { feeds: {}, states: { positions: { state: 'fresh', value: rows } }, now: '2026-10-19T14:00:00.000Z' };
  const cells = htmlDocument(positionsHtml(ctx).html).querySelectorAll('.prow:not(.hd) .c-opened');
  assert.deepEqual(cells.map(cell => cell.textContent), [`Fri${NBS}21:59`, '15:35', `30${NBS}Sep${NBS}21:59`]);
  const html = positionsHtml(ctx).html;
  for (const [iso, full] of [['2026-10-16T19:59:00.000Z', '16 Oct 2026, 21:59:00'], ['2026-10-19T13:35:00.000Z', '19 Oct 2026, 15:35:00']]) {
    const label = `Updated ${full.replace(' ', NBS)} Vienna`;
    assert.ok(html.includes(`<time datetime="${iso}" role="img" title="${label}" aria-label="${label}">`), iso);
  }
  delete ctx.now;
  assert.deepEqual(htmlDocument(positionsHtml(ctx).html).querySelectorAll('.prow:not(.hd) .c-opened').map(cell => cell.textContent)[1],
    `19${NBS}Oct${NBS}15:35`, 'without the board clock every update is dated');
  const missing = { ...rows[0], updatedAt: null };
  ctx.states.positions.value = [missing];
  assert.equal(htmlDocument(positionsHtml(ctx).html).querySelector('.prow:not(.hd) .c-opened').textContent, '—');
});

// JOED-204: where the Updated column is hidden (≤ 1180 px), a row from another
// session day says so in its holding line; today's rows add nothing.
test('JOED-204 positions: narrow widths name an update from another day in the holding line', () => {
  const NBS = '\u00a0';
  const base = valid.data.positions.rows.find(row => row.scope === 'stage0');
  const rows = ['2026-10-16T19:59:00.000Z', '2026-10-19T13:35:00.000Z', '2026-09-30T19:59:00.000Z', null]
    .map((updatedAt, i) => ({ ...base, desk: 'j', symbol: `U${i}`, updatedAt }));
  const ctx = { feeds: {}, states: { positions: { state: 'fresh', value: rows } }, now: '2026-10-19T14:00:00.000Z' };
  const notes = () => htmlDocument(positionsHtml(ctx).html).querySelectorAll('.prow:not(.hd)')
    .map(row => row.querySelector('.name .position-updated')?.textContent ?? null);
  assert.deepEqual(notes(), [` · updated Fri${NBS}21:59`, null, ` · updated 30${NBS}Sep${NBS}21:59`, null],
    'earlier days are named; today and a missing timestamp add nothing');
  const doc = htmlDocument(positionsHtml(ctx).html);
  const first = doc.querySelector('.prow:not(.hd) .name .position-updated');
  assert.match(doc.querySelector('.prow:not(.hd) .name span').textContent, /^ J · updated Fri/, 'the note joins the desk line');
  const time = first.querySelector('time');
  assert.equal(time.getAttribute('datetime'), '2026-10-16T19:59:00.000Z');
  assert.equal(time.getAttribute('title'), doc.querySelector('.prow:not(.hd) .c-opened time').getAttribute('title'), 'same full Vienna time as the column');
  delete ctx.now;
  assert.deepEqual(notes()[1], ` · updated 19${NBS}Oct${NBS}15:35`, 'without the board clock every update is dated');

  // The note shows exactly where the column hides, so no width shows both or neither.
  const css = readFileSync(new URL('../public/joe/app.css', import.meta.url), 'utf8');
  assert.match(css, /^\.prow \.name \.position-updated \{ display: none; \}$/m, 'hidden by default (wide table)');
  const middle = css.slice(css.indexOf('@media (max-width: 1180px)'));
  const block = middle.slice(0, middle.indexOf('\n}\n'));
  assert.match(block, /\.prow \.c-opened \{ display: none; \}/);
  assert.match(block, /\.prow \.name \.position-updated \{ display: inline;/);
});

test('position rows: omitted optional P&L stays a plain dash without a reason or title', () => {
  for (const data of [valid.data, read('positions-null.json')]) {
    const ctx = { states: panelStates({ data: { value: data } }, data.receivedAt), feeds: { data: { value: data } }, now: data.receivedAt };
    const html = positionsHtml(ctx).html;
    // JOED-207: the cell names its figure; the dash itself stays plain.
    assert.match(html, /<div class="r c-open" role="img" aria-label="Open result: —"><span class="open-cap" aria-hidden="true">Open result<\/span><span class="muted">—<\/span><\/div>/);
    assert.doesNotMatch(html, /Today’s result:|no data received yet/);
  }
  for (const field of ['dayPnl', 'openPnl']) for (const scope of ['stage0', 'keep']) {
    const row = structuredClone(valid.data.positions.rows.find(r => r.scope === scope));
    delete row.dayPnl; delete row.openPnl;
    row.reasons = { [field]: 'not_exact_yet' };
    const render = value => scope === 'keep' ? keptHtml({ states: { kept: { state: 'fresh', value: [value] } } })
      : positionsHtml({ states: { positions: { state: 'fresh', value: [value] } }, feeds: {}, now: valid.data.receivedAt }).html;
    assert.doesNotMatch(render(row), /not exact|no data received yet/, `${scope} absent ${field}`);
    row[field] = null;
    const html = render(row), label = field === 'openPnl' ? 'Open result' : 'Today’s result';
    assert.ok(html.includes(`${label}: not exact`), `${scope} null ${field}`);
    assert.doesNotMatch(html, /not exact yet/);
    if (scope === 'stage0' && field === 'openPnl') assert.match(html, /title="Open result: not exact" aria-label="Open result: not exact">—<\/span>/);
    row[field] = { amount: '1.25', currency: 'EUR' };
    assert.doesNotMatch(render(row), /not exact|no data received yet/, `${scope} valued ${field}`);
    if (scope === 'stage0' && field === 'openPnl') {
      assert.match(render(row), /aria-label="Open result: \+€ 1,25"/);
      assert.match(render(row), /\+€ 1,25/);
    }
  }
});

test('position rows: null values expose their reasons visibly and in accessible dash names', () => {
  const data = read('positions-null.json');
  const cells = panelStates({ data: { value: data } }, data.receivedAt);
  const ctx = { states: cells, feeds: { data: { value: data } }, now: data.receivedAt };
  const kept = keptHtml(ctx), positions = positionsHtml(ctx).html;
  // JOED-148: a not-exact dash says "not exact"; only a value the broker did not report says "not reported".
  for (const label of ['Quantity', 'Last price', 'Worth']) for (const why of ['not exact', 'not reported by the broker']) {
    assert.ok(kept.includes(`title="${label}: ${why}" aria-label="${label}: ${why}">—</span>`));
    assert.ok(kept.includes(`${label}: ${why}`) || htmlDocument(kept).querySelector('.pstate').textContent.includes(why), 'reason remains visible locally or once in the section');
  }
  const keptDoc = htmlDocument(kept), section = keptDoc.querySelector('.pstate').textContent;
  for (const row of keptDoc.querySelectorAll('.prow')) {
    const why = row.getAttribute('data-keep') === 'SXR8' ? 'not exact' : 'not reported by the broker';
    const reasons = row.querySelector('.position-reasons')?.textContent ?? '';
    for (const label of ['Quantity', 'Last price', 'Worth', 'Today’s result', 'Open result']) {
      assert.ok(reasons.includes(`${label}: ${why}`) || section.includes(why), `${label} is named in its row reason list unless the section explains it`);
    }
    assert.ok(row.querySelector('.position-notes'), 'every row keeps the same detail slot');
    if (section.includes(why)) {
      assert.equal(row.querySelector('.position-day')?.textContent, 'Today’s result: —');
      assert.equal(row.querySelector('.position-day .position-value')?.getAttribute('aria-label'), `Today’s result: ${why}`);
    } else {
      assert.equal(row.querySelector('.position-day'), null, 'independent today’s result stays in the field list');
    }
  }
  assert.match(positions, /title="Last price: not reported by the broker"/);
  assert.match(positions, /class="position-reasons">Last price: not reported by the broker/);
  assert.doesNotMatch(kept.slice(kept.indexOf('<div class="prow"')), /<(?:button|a|input)\b|tabindex=/);
  assert.match(kept, /data-keep="SXR8"/);
  assert.match(kept, /data-keep="TSLA"/);
  assert.equal(health.cellReason('not_exact_yet'), 'not exact');
  assert.equal(health.cellReason('source_unavailable'), 'not reported by the broker');
  assert.equal(health.cellReason('source_not_authoritative'), 'held back: the kept-holdings list disagrees');
});

test('position worth: null tracks stay hidden in place; valued tracks stay visible; KEEP has no track', () => {
  const mapped = valid.data.positions.rows.find(row => row.scope === 'stage0');
  const kept = valid.data.positions.rows.find(row => row.scope === 'keep');
  for (const source of [mapped, { ...mapped, desk: null, scope: 'legacy' }, read('positions-unmapped.json'), kept]) {
    for (const marketValue of [null, { amount: '0', currency: 'EUR' }, { amount: '12.5', currency: 'EUR' }]) {
      const row = { ...source, marketValue, reasons: { ...source.reasons } };
      if (marketValue === null) row.reasons.marketValue = 'not_exact_yet';
      else delete row.reasons.marketValue;
      const ctx = { states: { positions: { state: 'fresh', value: [row] }, kept: { state: 'fresh', value: [row] } }, feeds: {} };
      const html = row.scope === 'keep' ? keptHtml(ctx) : positionsHtml(ctx).html;
      if (row.scope === 'keep') assert.doesNotMatch(html, /class="vbar"/);
      else if (marketValue === null) assert.match(html, /<span class="vbar" style="visibility:hidden"><\/span>/,
        'retain the track element and its layout space without painting an unknown worth');
      else {
        assert.match(html, /<span class="vbar">/);
        assert.doesNotMatch(html, /visibility:hidden/);
      }
    }
  }
});

test('unmapped positions: visible reason, honest row count, neutral identity, last in desk order, excluded from figures', () => {
  const data = read('positions-null.json'), unmapped = read('positions-unmapped.json');
  const mapped = data.positions.rows[0];
  data.positions.rows.push(...['joe', 'joel'].map((desk, i) => ({ ...structuredClone(mapped), desk, symbol: `DESK${i}` })),
    { ...structuredClone(mapped), desk: null, symbol: 'OLD', scope: 'legacy' });
  const context = value => ({ states: panelStates({ data: { value } }, value.receivedAt), feeds: { data: { value } }, now: value.receivedAt });
  const before = context(data), baseline = positionsHtml(before);
  assert.equal(baseline.sub, '4 open', 'no unmapped rows: just the count');
  // Put it first in the input, with a symbol that also sorts before the desks.
  data.positions.rows.unshift(unmapped);
  const after = context(data), rendered = positionsHtml(after);
  const row = rendered.html.slice(rendered.html.lastIndexOf('<div class="prow"'));
  const label = 'No desk · not matched to a desk';
  assert.ok(row.includes(`title="${label}" aria-label="${label}">${label}</span>`));
  assert.ok(row.includes('<span class="sym" aria-hidden="true">AAA</span>'));
  assert.doesNotMatch(row, /var\(--desk-|class="i im"|class="dmark"/);
  assert.deepEqual([...rendered.html.matchAll(/<div class="name"><b>([^<]+)<\/b>/g)].map(m => m[1]),
    ['OLD', 'DEMO', 'DESK0', 'DESK1', 'AAA'], 'legacy order and all mapped desk order stay unchanged');
  for (const field of ['Quantity', 'Last price', 'Worth', 'Open result']) {
    assert.ok(row.includes(`title="${field}: not exact" aria-label="${field}: not exact">—</span>`));
  }
  assert.match(htmlDocument(rendered.html).querySelector('.pstate').textContent, /Prices unavailable · not exact$/);
  assert.doesNotMatch(row, /class="position-reasons"/, 'matching row reasons belong to the section; the unmatched desk explanation stays in the row');
  assert.equal(rendered.sub, '5 open · 1 not matched to a desk');
  assert.equal(Number.parseInt(rendered.sub), [...rendered.html.matchAll(/<div class="prow" data-desk=/g)].length,
    'open count matches every listed row, including legacy and unmapped positions');
  for (const name of DATA_PANELS.filter(name => name !== 'positions')) {
    assert.deepEqual(after.states[name], before.states[name], `${name}: no guessed attribution or partial sum`);
  }
  assert.equal(heroLeft(after), heroLeft(before), 'Today totals and account figures stay unchanged');
  assert.equal(keptHtml(after), keptHtml(before));
  const only = context({ ...data, positions: { ...data.positions, rows: [unmapped] } });
  assert.equal(positionsHtml(only).sub, '1 open · 1 not matched to a desk');
  assert.ok(positionsHtml(only).html.includes(label), 'zero desk rows still shows the unmapped position');
  const multiple = context({ ...data, positions: { ...data.positions, rows: [...data.positions.rows, { ...unmapped, symbol: 'BBB' }] } });
  assert.equal(positionsHtml(multiple).sub, '6 open · 2 not matched to a desk');
});

test('kept worth: one null summand withholds the complete total rather than showing a partial sum', () => {
  const data = read('valid.json').data;
  const rows = data.positions.rows.filter(row => row.scope === 'keep');
  for (const [state, reason] of [['fresh', null], ['stale', 'snapshot_stale'], ['broken', 'snapshot_stale'], ['broken', 'source_unavailable']]) {
    const ctx = { states: { kept: { state, value: rows, reason, ageSeconds: 90 } } };
    if (reason === 'snapshot_stale') assert.match(keptHtml(ctx), /worth —/);
    else assert.match(keptHtml(ctx), /worth € 600,00 and \$ 200,00/i);
    const incomplete = structuredClone(rows);
    incomplete[0].marketValue = null;
    incomplete[0].reasons = { marketValue: 'source_unavailable' };
    ctx.states.kept.value = incomplete;
    const html = keptHtml(ctx);
    if (reason === 'source_unavailable') {
      const status = htmlDocument(html).querySelector('.pstate').textContent;
      assert.match(status, /worth not available/);
      assert.equal(status.match(/not reported by the broker/g)?.length, 1, 'the shared failure reason appears once');
    } else assert.match(html, /Worth not available · not reported by the broker/);
    assert.doesNotMatch(html.slice(0, html.indexOf('<div class="prow"')), /worth \$ 200,00/i);
    assert.equal(format.sumByCurrency(incomplete.map(row => row.marketValue)), null);
  }
});

test('ledger size: decimal MB round half-even from exact integer bytes', () => {
  for (const [bytes, text] of [[0, '0,0'], [49999, '0,0'], [50000, '0,0'], [50001, '0,1'],
    [999999, '1,0'], [1000000, '1,0'], [3249999, '3,2'], [3250000, '3,2'], [3250001, '3,3'],
    [3349999, '3,3'], [3350000, '3,4'], [3350001, '3,4'], [9950000, '10,0']]) {
    assert.equal(format.ledgerAmount(bytes), `${text} MB`, String(bytes));
  }
  for (const bytes of [-1, 0.5, '1000000', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => format.ledgerAmount(bytes), TypeError);
  }
  assert.equal(format.ledgerSize({}), null);
  assert.deepEqual(format.ledgerSize({ ledgerBytes: 3250000 }), { text: 'ledger 3,2 MB', title: 'Ledger: 3250000 bytes' });
  assert.deepEqual(format.ledgerSize({ ledgerBytes: 3250000, ledgerCapBytes: 8000000 }), {
    text: 'ledger 3,2 MB of 8,0 MB', title: 'Ledger: 3250000 bytes of 8000000 bytes',
  });
  assert.deepEqual(format.ledgerSize({ ledgerBytes: 9000000, ledgerCapBytes: 8000000 }), {
    text: 'ledger 9,0 MB of 8,0 MB', title: 'Ledger: 9000000 bytes of 8000000 bytes',
  });
});

test('ledger size: rounding promotes MB to GB and GB to TB; values beyond the reserve stay correct', () => {
  for (const [bytes, text] of [[999949999, '999,9 MB'], [999950000, '1,0 GB'], [1000000000, '1,0 GB'],
    [3250000000, '3,2 GB'], [3350000000, '3,4 GB'],
    [999949999999, '999,9 GB'], [999950000000, '1,0 TB'], [1000000000000, '1,0 TB'],
    [3250000000000, '3,2 TB'], [3350000000000, '3,4 TB'],
    [999900000000000, '999,9 TB'], [999949999999999, '999,9 TB'], [999950000000000, '1000,0 TB'],
    [8999850000000000, '8999,8 TB'], [8999950000000000, '9000,0 TB'],
    [9007150000000000, '9007,2 TB'], [Number.MAX_SAFE_INTEGER, '9007,2 TB']]) {
    assert.equal(format.ledgerAmount(bytes), text, String(bytes));
  }
  assert.deepEqual(format.ledgerSize({ ledgerBytes: Number.MAX_SAFE_INTEGER, ledgerCapBytes: 1000000000 }), {
    text: 'ledger 9007,2 TB of 1,0 GB', title: 'Ledger: 9007199254740991 bytes of 1000000000 bytes',
  });
});

test('executor presentation: degraded without a reason is yellow; capture warns and a full ledger is red', () => {
  const base = { status: 'running', halt: false, brakes: false, gatewayReachable: true };
  for (const [fields, expected] of [[{}, ['Running', 'ok', null]],
    [{ status: 'degraded' }, ['Degraded', 'warn', null]],
    [{ status: 'degraded', reason: 'results_capture_failed' }, ['Degraded', 'warn', 'results capture failing — trading continues']],
    [{ status: 'degraded', reason: 'ledger_size_limit' }, ['Degraded', 'bad', 'trade record is full — new orders refused']],
    [{ status: 'down', reason: 'results_capture_failed' }, ['Down', 'bad', 'results capture failing']],
    [{ halt: true, reason: 'executor_broker_disagreement' }, ['Running', 'bad', 'executor and broker disagree']]]) {
    const p = health.executorPresentation({ ...base, ...fields });
    assert.deepEqual([p.status, p.tone, p.reason], expected);
  }
});

test('health: capture leaves board health unchanged; the full ledger is red immediately after halt', () => {
  const payload = ingress(valid.data);
  payload.seq++;
  const b = board({ feed: 'data', payload, receivedAt: valid.data.receivedAt, now: valid.data.receivedAt });
  const view = (states = b.states, feeds = b.feeds, now = b.now) => health.boardHealthPresentation(states, feeds, now);
  const healthy = view();
  Object.assign(b.feeds.data.value.safety.executor, { status: 'degraded', reason: 'results_capture_failed', ledgerBytes: 3250000, ledgerCapBytes: 8000000 });
  assert.deepEqual(view(), healthy);
  delete b.feeds.data.value.safety.executor.reason;
  assert.deepEqual(view(), healthy);
  b.feeds.data.value.safety.executor.reason = 'results_capture_failed';
  // Check every existing yellow and red fixture against the same executor warning.
  for (const id of ['stale-receive-age', 'c-frozen-producer', 'b-incomplete-family', 'b-equity-null-gateway-ready',
    'h-keep-policy-mismatch', 'b-weekend-no-sod', 'j-ny-midnight-gap', 'a-gateway-up-but-dead',
    'c-old-producer-image', 'unknown-schema', 'g-expired-sso', 'd-routing-stub']) {
    const other = board(fixture(id));
    const prior = health.boardHealthPresentation(other.states, other.feeds, other.now);
    Object.assign(other.feeds.data.value.safety.executor, { status: 'degraded', reason: 'results_capture_failed' });
    assert.deepEqual(health.boardHealthPresentation(other.states, other.feeds, other.now), prior, id);
  }
  for (const reason of ['gateway_degraded', 'gateway_unconfirmed']) {
    const feeds = structuredClone(b.feeds);
    Object.assign(feeds.data.value.safety.gateway, { apiSessionReady: false, reason });
    assert.equal(view(panelStates(feeds, b.now, b.states), feeds).reason, reason);
  }
  for (const [name, expected] of [['today.dayPnl', 'day_pending'], ['today.openPnl', 'open_fault_rth']]) {
    const states = structuredClone(b.states);
    states[name].value = null;
    assert.equal(view(states).reason, expected);
  }
  for (const status of ['running', 'degraded', 'down']) {
    Object.assign(b.feeds.data.value.safety.executor, { status, reason: 'ledger_size_limit' });
    const p = view();
    assert.deepEqual([p.tone, p.reason, p.label, p.statusTone], ['red', 'ledger_size_limit', 'Needs fix', 'bad']);
  }
  assert.equal(view().explanation, 'trade record is full — new orders refused');
  assert.equal(view(b.states, b.feeds, at(b.now, 200)).reason, 'ledger_size_limit');
  // Both ordinary and executor/broker disagreement halts keep precedence.
  b.states.halt.value = true;
  for (const haltReason of ['halt_on', 'executor_broker_disagreement']) {
    b.feeds.data.value.safety.haltReason = haltReason;
    assert.equal(view().reason, 'halt_on');
  }
});

test('header: every ranked reason carries a complete sentence and the existing tone', () => {
  const b = board(fixture('e-layout-storage-unavailable'));
  for (const reason of Object.keys(health.REASON_COPY)) for (const tone of ['green', 'yellow', 'red']) {
    const statusTone = { green: 'ok', yellow: 'warn', red: 'bad' }[tone];
    const view = headerHealth(b, { reason, tone, statusTone });
    const sentence = health.statusPresentation(b, { reason, tone, statusTone }).sentence;
    assert.ok(view.html.includes(`tone-${statusTone}`));
    assert.equal(view.label, `${tone === 'green' ? 'Numbers are up to date' : sentence}. Open status details.`);
    assert.equal(view.title, sentence);
    assert.doesNotMatch(view.html, /lbl-long|Board OK|Broker OK/);
  }
});

test('header: capture leaves the header unchanged; ledger Needs fix carries its reason and recovers', () => {
  const payload = ingress(valid.data);
  payload.seq++;
  const b = board({ feed: 'data', payload, receivedAt: valid.data.receivedAt, now: valid.data.receivedAt });
  const view = () => headerHealth(b, health.boardHealthPresentation(b.states, b.feeds, b.now));
  const healthy = view();
  assert.match(healthy.html, /#i-check/);
  assert.equal(healthy.label, 'Numbers are up to date. Open status details.');
  assert.equal(healthy.title, healthy.sentence);
  Object.assign(b.feeds.data.value.safety.executor, { status: 'degraded', reason: 'results_capture_failed' });
  assert.deepEqual(view(), healthy);
  delete b.feeds.data.value.safety.executor.reason;
  assert.deepEqual(view(), healthy);
  b.feeds.data.value.safety.executor.reason = 'ledger_size_limit';
  const header = view();
  assert.ok(header.html.includes('Trade record is full'));
  assert.ok(header.html.includes('tone-bad'));
  assert.equal(header.title, 'Trade record is full');
  assert.equal(header.label, 'Trade record is full. Open status details.');
  Object.assign(b.feeds.data.value.safety.executor, { status: 'running' });
  delete b.feeds.data.value.safety.executor.reason;
  assert.deepEqual(view(), healthy);
});

// Execute the actual production scheduler. Only its render body and the native
// frame queue are stand-ins; Blink consumes due callbacks even when disabled
// scripting makes their JS invocation return without running (JOED-47).
function headerFrameHarness(onRender = () => {}) {
  const app = readFileSync(new URL('../public/joe/app.js', import.meta.url), 'utf8');
  const schedule = app.match(/^  function schedule\(reason = 'tick'\) \{[\s\S]*?^  \}/m)?.[0];
  const clear = app.match(/^  function clearFrame\(\) \{[\s\S]*?^  \}/m)?.[0];
  assert.ok(schedule, 'use the production schedule(), not a rewritten copy');
  let next = 0;
  const queued = [], cancelled = [], lifetime = new AbortController();
  const board = runInNewContext(`(() => {
    let frame = 0, pending = null, renders = 0;
    const waiting = new Set();
    ${clear}
    function render(reason) { clearFrame(); renders++; onRender(reason); }
    ${schedule}
    return { render, schedule, waiting, state: () => ({ frame, renders }) };
  })()`, { signal: lifetime.signal, onRender, cancelAnimationFrame: id => cancelled.push(id),
    requestAnimationFrame: callback => { queued.push(callback); return ++next; } });
  return { ...board, queued, cancelled, lifetime, due: (scriptsEnabled = true) => {
    const callbacks = queued.splice(0);
    if (scriptsEnabled) for (const callback of callbacks) callback();
  } };
}

test('a background tab observes every accepted snapshot between frames and ignores late replies after teardown', () => {
  const source = readFileSync(new URL('../public/joe/app.js', import.meta.url), 'utf8');
  const setup = source.slice(source.indexOf('  const events = createObservedEvents();'), source.indexOf('  const tips = initTips('));
  const events = createObservedEvents(null, null), lifetime = new AbortController();
  const feed = { feeds: {}, now: () => '2026-10-14T17:42:22.000Z' };
  let accept;
  const reasons = [];
  runInNewContext(setup, { createObservedEvents: () => events, createFeed(fn) { accept = fn; return feed; },
    signal: lifetime.signal, JoeVersion: {}, boardSession: {}, schedule: reason => reasons.push(reason), guard: (_, fn) => fn() });
  function snapshot(i) {
    feed.feeds.data = { value: { generatedAt: new Date(Date.parse(feed.now()) + i * 1000).toISOString(),
      desks: [{ id: 'j', state: 'working', action: `Change ${i}` }] } };
    accept('data');
  }
  snapshot(0);
  snapshot(1);
  snapshot(2);
  lifetime.abort();
  snapshot(3);
  assert.deepEqual(reasons, ['data', 'data', 'data']);
  assert.deepEqual(events.recent().map(e => e.summary), ['Change 2', 'Change 1']);
});

test('a route render supersedes its frame and a late callback cannot consume a new Curve redraw', () => {
  const reasons = [], board = headerFrameHarness(reason => reasons.push(reason));
  board.schedule('history');
  const stale = board.queued.shift();
  let completed = 0;
  board.waiting.add(() => completed++);
  board.render('screen');
  assert.deepEqual(board.cancelled, [1]);
  assert.equal(completed, 1);
  board.schedule('history-anim');
  board.schedule('results');
  board.schedule('tick');
  stale();
  assert.equal(board.state().frame, 2);
  board.due();
  assert.deepEqual(reasons, ['screen', 'history-anim']);
  assert.equal(completed, 1);
  board.lifetime.abort();
  board.schedule('data');
  assert.equal(board.queued.length, 0);
});

test('header crops: consuming a disabled rAF strands schedule(), deferring it preserves rendering', () => {
  const dropped = headerFrameHarness();
  dropped.schedule();
  dropped.due(false);
  assert.ok(dropped.state().frame > 0);
  for (const reason of ['data', 'tick', 'fleet-config']) dropped.schedule(reason);
  dropped.due();
  assert.equal(dropped.state().renders, 0, 're-enabling scripts cannot replay the consumed callback');
  assert.equal(dropped.queued.length, 0, 'refresh/tick cannot schedule while frame stays set');

  const deferred = headerFrameHarness();
  deferred.schedule();
  // No frame is consumed during a true pause; it remains queued on resume.
  assert.equal(deferred.queued.length, 1);
  deferred.due();
  deferred.schedule('data');
  deferred.due();
  assert.equal(deferred.state().renders, 2);
  assert.equal(deferred.state().frame, 0);
});

test('header crops: exact serialized clone survives live renders and is removed on success or failure', async () => {
  for (const fail of [false, true]) {
    const liveButton = { innerHTML: 'live header' }, button = {
      ...liveButton, attributes: { id: 'hdrHealth', title: 'previous title' },
      setAttribute(key, value) { this.attributes[key] = value; },
      removeAttribute(key) { delete this.attributes[key]; },
    };
    let mounted = null;
    const copy = { style: {}, attributes: {},
      querySelector: selector => { assert.equal(selector, '#hdrHealth'); return button; },
      querySelectorAll: selector => { assert.equal(selector, '[id]'); return [button]; },
      setAttribute(key, value) { this.attributes[key] = value; },
      removeAttribute(key) { delete this.attributes[key]; },
      remove() { mounted = null; },
    };
    const live = { cloneNode: deep => { assert.equal(deep, true); return copy; },
      getBoundingClientRect: () => ({ left: 0, width: 390 }),
      parentElement: { append: node => { mounted = node; } },
    };
    const document = { documentElement: { scrollHeight: 2000 },
      querySelector: selector => selector === 'header.top' ? live : mounted,
    };
    const page = { evaluate: source => runInNewContext(source, { document, scrollX: 0 }) };
    const board = headerFrameHarness(() => { liveButton.innerHTML = 'next live header'; });
    const view = { html: '<b>Needs fix</b>', label: 'Needs fix. Open Desk.', title: null };
    board.schedule('tick');
    const capture = captureHeaderCrop(page, view, async selector => {
      assert.equal(selector, '[data-joedesk-header-crop]');
      assert.equal(mounted, copy);
      assert.equal(copy.style.position, 'absolute');
      assert.equal(copy.style.top, '2016px');
      assert.equal(copy.style.width, '390px');
      assert.equal(button.attributes.id, undefined, 'renders still find only the live header IDs');
      assert.equal(button.attributes.title, undefined, 'no stale tooltip on the clone');
      assert.equal(button.attributes['aria-label'], view.label);
      assert.equal(copy.inert, true);
      board.due();
      assert.equal(liveButton.innerHTML, 'next live header');
      assert.equal(button.innerHTML, view.html, 'capture keeps the requested production markup across a tick');
      board.schedule('data'); board.due();
      assert.equal(board.state().renders, 2, 'a refresh still renders while capture is in flight');
      if (fail) throw new Error('capture failed');
    });
    if (fail) await assert.rejects(capture, /capture failed/);
    else await capture;
    assert.equal(mounted, null, 'the temporary header is always removed');
    assert.equal(liveButton.innerHTML, 'next live header', 'cleanup never restores stale live markup');
  }
});

test('Desk executor problem: precise capture/full-ledger sentences, optional sizes and recovery', () => {
  const capture = 'Paper executor degraded: results capture failing, trading continues';
  const full = 'Trade record is full: new orders refused';
  const base = { status: 'degraded', reason: 'results_capture_failed' };
  for (const [fields, expected] of [
    [base, `${capture}.`],
    [{ ...base, ledgerBytes: 3250000, ledgerCapBytes: 8000000 }, `${capture} (ledger 3,2 MB of 8,0 MB).`],
    [{ ...base, ledgerBytes: 3350000 }, `${capture} (ledger 3,4 MB).`],
    [{ ...base, reason: 'ledger_size_limit', ledgerBytes: 9000000, ledgerCapBytes: 8000000 }, `${full} (ledger 9,0 MB of 8,0 MB).`],
    [{ status: 'running', reason: 'ledger_size_limit', ledgerBytes: 0 }, `${full} (ledger 0,0 MB).`],
    [{ status: 'down', reason: 'ledger_size_limit' }, `${full}.`],
    [{ status: 'degraded' }, null],
    [{ status: 'running' }, null],
    [{ status: 'down', reason: 'results_capture_failed' }, null],
  ]) assert.equal(executorProblem({ safety: { executor: fields } }), expected);
  assert.equal(executorProblem(null), null);
  assert.equal(executorProblem({ safety: {} }), null);
});

test('Desk executor problem: live ticks reuse the sentence; a new snapshot recomputes it', () => {
  let reads = 0;
  const executor = { status: 'degraded', reason: 'results_capture_failed', ledgerCapBytes: 8000000,
    get ledgerBytes() { reads++; return 3250000; } };
  const data = { safety: { executor } };
  const sentence = executorProblem(data), firstReads = reads;
  assert.ok(firstReads > 0);
  for (let tick = 0; tick < 60; tick++) assert.equal(executorProblem(data), sentence);
  assert.equal(reads, firstReads);
  assert.equal(executorProblem({ safety: { executor: { ...executor, ledgerBytes: 3350000 } } }),
    'Paper executor degraded: results capture failing, trading continues (ledger 3,4 MB of 8,0 MB).');
  assert.equal(executorProblem({ safety: { executor: { status: 'running' } } }), null);
});

test('health: every P1 fixture lands on today’s light, label and plain reason', () => {
  const expect = {
    'e-layout-storage-unavailable': ['green', 'board_ok', 'Board OK'],
    'b-session-open-estimate': ['green', 'board_ok', 'Board OK'],
    'missing-runtime-and-results': ['green', 'board_ok', 'Board OK'],
    'stale-receive-age': ['yellow', 'snapshot_stale', 'Stale 1 min'],
    'c-frozen-producer': ['yellow', 'snapshot_stale', 'Stale 2 min'],
    'a-missing-gateway': ['red', 'equity_unavailable', 'Needs fix'],
    'a-frozen-ready-gateway': ['red', 'equity_unavailable', 'Needs fix'],
    'b-incomplete-family': ['yellow', 'retained_values', 'Data delayed'],
    'b-equity-null-gateway-ready': ['yellow', 'retained_values', 'Data delayed'],
    'h-keep-policy-mismatch': ['yellow', 'retained_values', 'Data delayed'],
    // Amy's A3: a Today the feed explains as not exact is not late in regular hours.
    'b-weekend-no-sod': ['green', 'board_ok', 'Board OK'],
    'j-ny-midnight-gap': ['green', 'board_ok', 'Board OK'],
    'a-gateway-up-but-dead': ['red', 'gateway_down', 'Needs fix'],
    'c-old-producer-image': ['red', 'feed_disconnected', 'Needs fix'],
    'unknown-schema': ['red', 'feed_disconnected', 'Needs fix'],
    'g-expired-sso': ['yellow', 'signed-out', 'Signed out'],
    'd-routing-stub': ['red', 'feed_disconnected', 'Needs fix'],
  };
  for (const [id, [tone, reason, label]] of Object.entries(expect)) {
    const p = presentation(id);
    assert.deepEqual([p.tone, p.reason, p.label], [tone, reason, label], id);
    assert.equal(p.explanation, health.REASON_COPY[reason]);
  }
});

test('health: one null keeps a yellow grace, a cold load or old carry is red, HALT and no data are red', () => {
  assert.equal(presentation('b-incomplete-family', { cold: true }).reason, 'equity_unavailable');
  const late = fixture('b-incomplete-family');
  late.now = at(late.receivedAt, 40);
  assert.equal(presentation('b-incomplete-family').tone, 'yellow');
  const b = board(late, { display: true });
  assert.equal(b.states['today.equity'].value, null);
  assert.equal(b.states['desks.j.equity'].retained, true);
  const halted = ingress(valid.data);
  halted.seq = 102; halted.generatedAt = at(valid.data.receivedAt, 30); halted.safety.gateway.checkedAt = halted.generatedAt;
  halted.safety.halt = true; halted.safety.haltReason = 'halt_on';
  const h = board({ feed: 'data', payload: halted, receivedAt: halted.generatedAt, now: at(halted.generatedAt, 2) });
  assert.equal(health.boardHealthPresentation(h.states, h.feeds, h.now).reason, 'halt_on');
  const none = health.boardHealthPresentation({}, { data: { value: null, reason: 'feed_not_received' } }, valid.data.receivedAt);
  assert.deepEqual([none.tone, none.reason, none.label], ['red', 'no_snapshot', 'Needs fix']);
  assert.match(health.boardDiagnostics(h.states, h.feeds, h.now).join(' '), /emergency stop is on/);
});

function unconfirmedBoard(checkAge = 100, receiptAge = 9) {
  const { payload } = fixture('a-frozen-ready-gateway');
  payload.safety.gateway.checkedAt = at(payload.generatedAt, receiptAge - checkAge);
  const b = board({ feed: 'data', payload, receivedAt: payload.generatedAt, now: at(payload.generatedAt, receiptAge) }, { cold: true });
  assert.equal(b.feeds.data.status, 200);
  return b;
}

test('health: unconfirmed null money is yellow Broker unsure at 66, 100, 144 and 179 seconds, up to the stopped-check bound', () => {
  for (const checkAge of [66, 100, 144, 179, health.FEED_STOPPED_S - 0.001]) {
    const b = unconfirmedBoard(checkAge);
    assert.equal(b.states.gateway.ageSeconds, checkAge);
    for (const name of ['today.equity', 'desks.j.equity', 'desks.joe.equity', 'desks.joel.equity']) {
      assert.deepEqual([b.states[name].value, b.states[name].reason], [null, 'gateway_unconfirmed']);
      assert.equal(cellView(b.states[name], name).caption, 'Unavailable · broker connection not confirmed');
    }
    const p = health.boardHealthPresentation(b.states, b.feeds, b.now);
    assert.deepEqual([p.tone, p.reason, p.label, p.statusTone], ['yellow', 'gateway_unconfirmed', 'Broker unsure', 'warn']);
    assert.equal(p.explanation, 'the broker connection has not checked in — reload; if still old, tell Amy');
    assert.match(headerHealth(b, p).html, /tone-warn/);
  }
});

test('health: a missing gateway on a cold load cannot use receipt age to excuse null money', () => {
  const b = board(fixture('a-missing-gateway'), { cold: true });
  assert.equal(b.feeds.data.status, 200);
  assert.equal(b.feeds.data.value.safety.gateway, undefined);
  assert.equal(b.states.gateway.ageSeconds, 9, 'the missing-gateway panel only carries receipt age');
  assert.equal(b.states['today.equity'].value, null);
  assert.deepEqual(health.boardHealthPresentation(b.states, b.feeds, b.now), {
    tone: 'red', reason: 'equity_unavailable', label: 'Needs fix', statusTone: 'bad',
    explanation: health.REASON_COPY.equity_unavailable,
  });
});

for (const cold of [true, false]) test(`health: broker check time in Details excludes the ${cold ? 'new' : 'retained'} receipt age`, () => {
  const ctx = board(fixture('a-missing-gateway'), { cold, display: true });
  assert.equal(ctx.states.gateway.ageSeconds, cold ? 9 : 609);
  const details = htmlDocument(healthPop(ctx, health.boardHealthPresentation(ctx.states, ctx.feeds, ctx.now)));
  assert.match(details.textContent, /Not confirmed · no check reported/);
  assert.doesNotMatch(details.textContent, /broker connection last checked in/);
  assert.match(details.textContent, /broker connection’s check-in time is unknown/);
});

test('health: broker check time in Settings excludes a retained receipt age', async () => {
  const ctx = board(fixture('a-missing-gateway'), { display: true });
  assert.equal(ctx.states.gateway.retained, true);
  const runtime = htmlDocument(await captureRuntime(ctx));
  assert.doesNotMatch(runtime.textContent, /Not confirmed · last checked/);
  assert.match(runtime.textContent, /Not confirmed · no check-in time/);
});

test('health: broker check time stays visible for an actual old check in Details and Settings', async () => {
  const ctx = board(fixture('a-frozen-ready-gateway'), { display: true });
  const details = htmlDocument(healthPop(ctx, health.boardHealthPresentation(ctx.states, ctx.feeds, ctx.now)));
  assert.match(details.textContent, /broker connection last checked in 10\smin ago/);
  const runtime = htmlDocument(await captureRuntime(ctx));
  assert.equal(runtime.querySelector('[data-age="rt.broker"]').textContent, '10 min ago');
});

test('health: invalid or absent real check timestamps cannot excuse null money even with a finite panel age', () => {
  // Ranking must fail closed even if an inconsistent selector still has an age.
  for (const checkedAt of [undefined, null, 'invalid', '2026-10-14T17:50:51Z',
    '2026-02-30T17:50:51.000Z', at(valid.data.generatedAt, 3600)]) {
    const b = unconfirmedBoard();
    b.feeds.data.value.safety.gateway.checkedAt = checkedAt;
    assert.equal(b.states.gateway.ageSeconds, 100);
    assert.deepEqual(health.localBoardHealth(b.states, b.feeds, b.now), { tone: 'red', reason: 'equity_unavailable' }, String(checkedAt));
  }
});

// The browser fixture builds and validates a week of history alongside the
// snapshot. Reuse that build and shift just the live checks and heartbeats,
// leaving the fixed bookkeeping dates and the original template untouched.
let switchSet;
function switchSetAt(generatedAt) {
  const base = switchSet ??= switchSetSnapshot();
  if (!generatedAt) return structuredClone(base);
  const offset = Date.parse(generatedAt) - Date.parse(base.generatedAt);
  const live = new Set([base.generatedAt, base.safety.gateway.checkedAt, ...base.desks.map(d => d.heartbeatAt)]);
  const payload = JSON.parse(JSON.stringify(base), (_, value) =>
    live.has(value) ? new Date(Date.parse(value) + offset).toISOString() : value);
  assert.equal(validateContract('data', payload, { stage: 'ingress' }).ok, true);
  return payload;
}

test('health: a 59-second OK broker with null unconfirmed money stays red in RTH and on Sunday', () => {
  for (const [generatedAt, rth] of [['2026-10-14T17:52:22.000Z', true], ['2026-10-18T17:52:22.000Z', false]]) {
    const payload = switchSetAt(generatedAt);
    payload.safety.gateway.checkedAt = at(generatedAt, -50);
    for (const bag of [payload.totals, ...payload.desks.map(desk => desk.money)]) {
      for (const field of ['equity', 'dayPnl', 'openPnl', 'totalPnl']) bag.reasons[field] = 'gateway_unconfirmed';
    }
    const b = board({ feed: 'data', payload, receivedAt: generatedAt, now: at(generatedAt, 9) }, { cold: true });
    assert.equal(b.feeds.data.status, 200);
    assert.equal(isRTH(b.now), rth);
    assert.equal(b.states.gateway.ageSeconds, 59);
    assert.equal(health.brokerState(b.states, b.feeds.data.value).word, 'OK');
    assert.equal(b.states['today.equity'].value, null);
    const p = health.boardHealthPresentation(b.states, b.feeds, b.now);
    assert.deepEqual([p.tone, p.reason, p.label], ['red', 'equity_unavailable', 'Needs fix']);
  }
});

test('health: a degraded broker cannot excuse null unconfirmed equity', () => {
  const b = unconfirmedBoard();
  Object.assign(b.feeds.data.value.safety.gateway, { apiSessionReady: false, reason: 'gateway_degraded' });
  assert.equal(health.brokerState(b.states, b.feeds.data.value).word, 'degraded');
  assert.equal(b.states['today.equity'].reason, 'gateway_unconfirmed');
  assert.deepEqual(health.localBoardHealth(b.states, b.feeds, b.now), { tone: 'red', reason: 'equity_unavailable' });
});

test('health: excused null money ranks Broker unsure ahead of a late receipt at every allowed check age', () => {
  for (const checkAge of [66, 100, 144, 179, health.FEED_STOPPED_S - 0.001, health.FEED_STOPPED_S, 200]) {
    const b = unconfirmedBoard(checkAge, 61);
    assert.equal(b.states.gateway.ageSeconds, checkAge);
    assert.equal(health.brokerState(b.states, b.feeds.data.value).word, 'unsure');
    assert.equal(health.dataAge(b.feeds, b.now).reason, 'snapshot_stale');
    const p = health.boardHealthPresentation(b.states, b.feeds, b.now);
    assert.deepEqual([p.tone, p.reason, p.label], checkAge < health.FEED_STOPPED_S
      ? ['yellow', 'gateway_unconfirmed', 'Broker unsure'] : ['red', 'equity_unavailable', 'Needs fix'], String(checkAge));
  }
});

test('health: one excused equity cell ranks Broker unsure ahead of other yellow warnings', () => {
  const names = ['today.equity', 'desks.j.equity', 'desks.joe.equity', 'desks.joel.equity'];
  const changes = [
    b => { b.feeds.data.reason = 'refresh_failed'; },
    b => { b.feeds.data.reason = 'contract_invalid'; },
    b => { Object.assign(b.states['today.totalPnl'], { value: { amount: '100', currency: 'EUR' }, retained: true }); },
    b => { b.feeds.data.value.desks[0].state = 'stuck'; },
  ];
  for (const name of names) for (const change of changes) {
    const b = unconfirmedBoard();
    for (const other of names) if (other !== name) b.states[other].reason = 'not_exact_yet';
    change(b);
    assert.deepEqual(health.localBoardHealth(b.states, b.feeds, b.now), { tone: 'yellow', reason: 'gateway_unconfirmed' }, name);
  }
});

test('health: unconfirmed null money is red at 180 and 200 seconds or with an unknown check age', () => {
  for (const checkAge of [health.FEED_STOPPED_S, 200]) {
    const b = unconfirmedBoard(checkAge);
    assert.equal(b.states.gateway.ageSeconds, checkAge);
    assert.deepEqual(health.localBoardHealth(b.states, b.feeds, b.now), { tone: 'red', reason: 'equity_unavailable' });
  }
  // Unknown timing is a selector/ranking input, never an invalid wire timestamp.
  for (const checkAge of [null, undefined, NaN, Infinity, -1]) {
    const b = unconfirmedBoard(); b.states.gateway.ageSeconds = checkAge;
    assert.equal(health.localBoardHealth(b.states, b.feeds, b.now).reason, 'equity_unavailable');
  }
  const b = unconfirmedBoard(); delete b.states.gateway;
  assert.equal(health.localBoardHealth(b.states, b.feeds, b.now).reason, 'equity_unavailable');
});

test('health: broker-gap grace uses the shared gateway progress age, even while receipts advance', () => {
  for (const checkAge of [144, health.FEED_STOPPED_S]) {
    const b = unconfirmedBoard(66);
    b.feeds.data.gatewayProgress = { checkedAt: b.feeds.data.value.safety.gateway.checkedAt,
      advancedAt: b.now, initialAgeMs: checkAge * 1000 };
    b.states = panelStates(b.feeds, b.now);
    assert.equal(b.states.gateway.ageSeconds, checkAge);
    assert.deepEqual(health.localBoardHealth(b.states, b.feeds, b.now), checkAge < health.FEED_STOPPED_S
      ? { tone: 'yellow', reason: 'gateway_unconfirmed' } : { tone: 'red', reason: 'equity_unavailable' });
  }
});

test('health: brief broker gaps keep other null-equity reasons red and not-exact values neutral', () => {
  for (const name of ['today.equity', 'desks.j.equity', 'desks.joe.equity', 'desks.joel.equity']) {
    for (const reason of ['source_unavailable', 'all_desk_equity_unavailable', 'family_projection_unavailable', 'gateway_down', null, undefined]) {
      const b = unconfirmedBoard(); b.states[name].reason = reason;
      assert.deepEqual(health.localBoardHealth(b.states, b.feeds, b.now), { tone: 'red', reason: 'equity_unavailable' }, `${name}: ${reason}`);
    }
    const b = unconfirmedBoard(); b.states[name].reason = 'not_exact_yet';
    assert.deepEqual(health.localBoardHealth(b.states, b.feeds, b.now), { tone: 'yellow', reason: 'gateway_unconfirmed' });
  }
});

test('health: brief broker gaps preserve halt, ledger, gateway-down, stopped-feed and stuck-producer red precedence', () => {
  const cases = [
    [b => { b.states.halt.value = true; }, 'halt_on'],
    [b => { b.feeds.data.value.safety.executor.reason = 'ledger_size_limit'; }, 'ledger_size_limit'],
    ...['gateway_down', 'upstream_lost'].map(reason => [b => {
      Object.assign(b.feeds.data.value.safety.gateway, { apiSessionReady: false, reason });
    }, 'gateway_down']),
    [b => { b.now = at(b.feeds.data.value.receivedAt, health.FEED_STOPPED_S); }, 'feed_disconnected'],
    [b => { b.feeds.data.generatedAdvancedAt = at(b.now, -health.FEED_STOPPED_S); }, 'producer_stuck'],
  ];
  for (const [change, reason] of cases) {
    const b = unconfirmedBoard(); change(b);
    assert.deepEqual(health.localBoardHealth(b.states, b.feeds, b.now), { tone: 'red', reason });
  }
});

function notExactBoard() {
  const payload = switchSetAt();
  const b = board({ feed: 'data', payload, receivedAt: payload.generatedAt, now: at(payload.generatedAt, 9) }, { cold: true });
  assert.equal(b.feeds.data.status, 200);
  return b;
}

test('health: not-exact switch values keep Board OK and one neutral Details fact without missing-money alarms', () => {
  const b = notExactBoard();
  assert.equal(health.NOT_EXACT_TONE, 'green');
  assert.deepEqual(health.localBoardHealth(b.states, b.feeds, b.now), { tone: 'green', reason: 'board_ok' });
  const p = health.boardHealthPresentation(b.states, b.feeds, b.now);
  assert.deepEqual([p.label, p.statusTone, p.explanation], ['Board OK', 'ok', 'numbers are up to date']);
  assert.match(headerHealth(b, p).html, /tone-ok/);
  assert.equal(health.deskValuesNotExact(b.states), true);
  assert.deepEqual(health.boardDiagnostics(b.states, b.feeds, b.now), []);
  for (const id of ['j', 'joe', 'joel']) {
    const html = cardStatus(id, ['dayPnl', 'openPnl', 'totalPnl'].map(field => [field, b.states[`desks.${id}.${field}`]]));
    assert.match(html, /class="st none"/);
    assert.match(html, /href="#i-info"/);
    assert.match(html, /Numbers: not exact(?! yet)/);
    assert.doesNotMatch(html, /st bad|#i-stop/);
  }
});

test('health: any other missing equity reason stays red, including a missing cell, mixed with not-exact values', () => {
  for (const name of ['today.equity', 'desks.j.equity', 'desks.joe.equity', 'desks.joel.equity']) {
    for (const reason of ['source_unavailable', 'all_desk_equity_unavailable', 'unavailable', null, undefined]) {
      const b = notExactBoard();
      b.states[name] = { ...b.states[name], reason };
      assert.deepEqual(health.localBoardHealth(b.states, b.feeds, b.now), { tone: 'red', reason: 'equity_unavailable' }, `${name}: ${reason}`);
    }
    const b = notExactBoard(); delete b.states[name];
    assert.equal(health.localBoardHealth(b.states, b.feeds, b.now).reason, 'equity_unavailable');
  }
});

test('JOED-103 health: every shared not-exact reason on every equity surface has a green header and Details fact', () => {
  for (const reason of NOT_EXACT_REASONS) for (const name of ['today.equity', 'desks.j.equity', 'desks.joe.equity', 'desks.joel.equity']) {
    const b = board(fixture('e-layout-storage-unavailable'));
    b.states[name] = { state: 'broken', value: null, reason };
    const p = health.boardHealthPresentation(b.states, b.feeds, b.now);
    assert.equal(p.tone, 'green', `${name}: ${reason}`);
    assert.match(headerHealth(b, p).html, /tone-ok/);
    assert.match(healthPop(b, p), /Desk values are not exact(?! yet)/);
  }
});

test('health: not-exact equity during regular hours is green when day and open results are current', () => {
  const payload = ingress(valid.data);
  for (const bag of [payload.totals, ...payload.desks.map(desk => desk.money)]) {
    bag.equity = null;
    bag.reasons = { ...bag.reasons, equity: 'not_exact_yet' };
  }
  const b = board({ feed: 'data', payload, receivedAt: payload.generatedAt, now: at(payload.generatedAt, 9) }, { cold: true });
  assert.equal(b.feeds.data.status, 200);
  assert.deepEqual(health.localBoardHealth(b.states, b.feeds, b.now), { tone: 'green', reason: 'board_ok' });
});

test('health: not-exact equity coexists with current equity and preserves retained-value grace', () => {
  const b = notExactBoard(), name = 'desks.j.equity';
  b.states[name] = { ...b.states[name], value: { amount: '5000', currency: 'EUR' }, reason: null, state: 'fresh' };
  assert.deepEqual(health.localBoardHealth(b.states, b.feeds, b.now), { tone: 'green', reason: 'board_ok' });
  b.states[name] = { ...b.states[name], reason: 'not_exact_yet', retained: true, ageSeconds: health.RETAINED_GRACE_S };
  assert.deepEqual(health.localBoardHealth(b.states, b.feeds, b.now), { tone: 'yellow', reason: 'retained_values' });
  b.states[name].ageSeconds++;
  assert.deepEqual(health.localBoardHealth(b.states, b.feeds, b.now), { tone: 'red', reason: 'equity_unavailable' });
  b.states[name].ageSeconds = null;
  assert.equal(health.localBoardHealth(b.states, b.feeds, b.now).reason, 'equity_unavailable');
});

test('health: not-exact values still run gateway, stuck-desk, transport, feed and halt checks', () => {
  const cases = [
    [b => { b.states.gateway.state = 'broken'; }, 'yellow', 'gateway_unconfirmed'],
    [b => { b.feeds.data.value.desks[0].state = 'stuck'; }, 'yellow', 'retained_values'],
    [b => { b.feeds.data.reason = 'refresh_failed'; }, 'yellow', 'refresh_failed'],
    [b => { b.feeds.data.reason = 'contract_invalid'; }, 'yellow', 'retained_values'],
    [b => { b.now = at(b.feeds.data.value.receivedAt, 61); }, 'yellow', 'snapshot_stale'],
    [b => { b.now = at(b.feeds.data.value.receivedAt, health.FEED_STOPPED_S); }, 'red', 'feed_disconnected'],
    [b => { b.states.halt.value = true; }, 'red', 'halt_on'],
    [b => { Object.assign(b.feeds.data.value.safety.gateway, { apiSessionReady: false, reason: 'gateway_down' }); }, 'red', 'gateway_down'],
  ];
  for (const [change, tone, reason] of cases) {
    const b = notExactBoard(); change(b);
    assert.deepEqual(health.localBoardHealth(b.states, b.feeds, b.now), { tone, reason });
  }
  const payload = switchSetAt(valid.data.generatedAt);
  const rth = board({ feed: 'data', payload, receivedAt: payload.generatedAt, now: at(payload.generatedAt, 9) }, { cold: true });
  // Amy's A3 excuses Today only; a not-exact Open still warns in regular hours.
  assert.equal(health.localBoardHealth(rth.states, rth.feeds, rth.now).reason, 'open_unavailable_rth');
  // A household Today with no reason on any channel (cell, money, source) is a real gap.
  const gap = { ...rth, states: { ...rth.states }, feeds: { ...rth.feeds, data: { ...rth.feeds.data, value: structuredClone(rth.feeds.data.value) } } };
  delete gap.feeds.data.value.totals.reasons.dayPnl;
  delete gap.feeds.data.value.pnlSources.day.reason;
  gap.states['today.dayPnl'] = { value: null, reason: null, state: 'broken', retained: false };
  assert.equal(health.localBoardHealth(gap.states, gap.feeds, gap.now).reason, 'day_pending', 'a Today without a reason is a real gap');
  rth.states['today.dayPnl'] = { state: 'fresh', value: { amount: '0', currency: 'EUR' }, reason: null, retained: false };
  assert.equal(health.localBoardHealth(rth.states, rth.feeds, rth.now).reason, 'open_unavailable_rth');
});

test('health: the single NOT_EXACT_TONE constant can opt into yellow, after other checks', async () => {
  const url = new URL('../public/joe/health.js', import.meta.url);
  // Exercise the actual module with only its presentation policy changed;
  // absolute imports mirror the browser route mapping without writing files.
  const source = readFileSync(url, 'utf8').replace("export const NOT_EXACT_TONE = 'green';", "export const NOT_EXACT_TONE = 'yellow';")
    .replace(/from '([^']+)'/g, (_, specifier) => `from '${new URL(mapped(specifier, url.href), url).href}'`);
  const yellow = await import(`data:text/javascript,${encodeURIComponent(source)}`);
  assert.equal(yellow.NOT_EXACT_TONE, 'yellow');
  const b = notExactBoard();
  assert.deepEqual(yellow.localBoardHealth(b.states, b.feeds, b.now), { tone: 'yellow', reason: 'values_not_exact' });
  const p = yellow.boardHealthPresentation(b.states, b.feeds, b.now);
  assert.deepEqual([p.statusTone, p.explanation], ['warn', 'desk values are not exact']);
  b.states.gateway.state = 'broken';
  assert.equal(yellow.localBoardHealth(b.states, b.feeds, b.now).reason, 'gateway_unconfirmed');
  b.states['desks.j.equity'].reason = 'source_unavailable';
  assert.equal(yellow.localBoardHealth(b.states, b.feeds, b.now).reason, 'equity_unavailable');
  assert.equal(yellow.localBoardHealth({}, { data: null }, b.now).reason, 'no_snapshot');
  const fresh = board(fixture('e-layout-storage-unavailable'));
  assert.equal(yellow.localBoardHealth(fresh.states, fresh.feeds, fresh.now).tone, 'green');
});

test('cell presentation: null not-exact values use neutral info; other failures and retained values keep their tone', () => {
  for (const reason of NOT_EXACT_REASONS) for (const state of ['broken', 'stale', 'not reported', 'fresh']) {
    const p = statePhrase({ state, value: null, reason }, 'test');
    assert.deepEqual([p.tone, p.icon], ['none', 'info']);
    assert.match(p.text, /^not exact(?! yet)/);
    assert.doesNotMatch(p.text, /unavailable/);
    assert.match(st(p.tone, p.text, p.icon), /class="st none".*href="#i-info"/);
  }
  for (const reason of ['source_unavailable', 'gateway_unconfirmed', null]) {
    const p = statePhrase({ state: 'broken', value: null, reason }, 'test');
    assert.equal(p.tone, 'bad');
    assert.match(st(p.tone, p.text, p.icon), /href="#i-stop"/);
  }
  assert.equal(statePhrase({ state: 'broken', value: {}, retained: true, ageSeconds: 9, reason: 'not_exact_yet' }, 'test').tone, 'warn');
});

test('health: the 20-second-old check reads fresh, then broken, then stale (P3 copy sign-off)', () => {
  const payload = ingress(valid.data);
  payload.seq = 102; payload.generatedAt = at(valid.data.receivedAt, 30); payload.safety.gateway.checkedAt = at(payload.generatedAt, -20);
  const base = { feed: 'data', payload, receivedAt: payload.generatedAt };
  const view = seconds => { const b = board({ ...base, now: at(payload.generatedAt, seconds) }); return { b, p: health.boardHealthPresentation(b.states, b.feeds, b.now) }; };
  const fresh = view(39);
  assert.equal(fresh.b.states['today.equity'].state, 'fresh');
  assert.equal(fresh.p.reason, 'board_ok');
  const broken = view(45);
  broken.b.states = boardStates(broken.b.feeds, broken.b.now, broken.b.states);
  assert.deepEqual([broken.b.states['today.equity'].state, broken.b.states['today.equity'].reason], ['broken', 'gateway_unconfirmed']);
  assert.deepEqual([broken.p.label, broken.p.reason], ['Broker unsure', 'gateway_unconfirmed']);
  assert.equal(broken.b.states['today.equity'].value, null);
  assert.equal(cellView(broken.b.states['today.equity'], 'k').caption, 'Unavailable · broker connection not confirmed');
  assert.match(cellView(broken.b.states['desks.j.equity'], 'k').caption, /^Last good value, .* · broker connection not confirmed$/);
  const stale = view(61);
  assert.equal(stale.b.states['today.equity'].state, 'stale');
  assert.deepEqual([stale.p.label, stale.p.reason], ['Stale 1 min', 'snapshot_stale']);
  assert.match(cellView(stale.b.states['today.equity'], 'k', { caption: 'after fees' }).caption, /^As of <span class="age" data-age="k">1\smin ago<\/span> · updates are late$/);
});

test('isolation: a single missing desk keeps its siblings fresh with their own ages; the light stays yellow', () => {
  const b = board(singleMissingDesk(), { display: true });
  assert.equal(b.feeds.data.status, 200);
  assert.deepEqual([b.states['desks.j.equity'].state, b.states['desks.j.equity'].retained], ['broken', true]);
  assert.deepEqual([b.states['today.equity'].state, b.states['today.equity'].reason], ['broken', 'family_projection_unavailable']);
  for (const id of ['joe', 'joel']) assert.deepEqual([b.states[`desks.${id}.equity`].state, b.states[`desks.${id}.equity`].ageSeconds], ['fresh', 9]);
  assert.equal(b.states['desks.j.totalPnl'].state, 'fresh');
  const p = health.boardHealthPresentation(b.states, b.feeds, b.now);
  assert.deepEqual([p.tone, p.reason], ['yellow', 'retained_values']);
  const cold = board(singleMissingDesk(), { cold: true, display: true });
  assert.equal(health.boardHealthPresentation(cold.states, cold.feeds, cold.now).reason, 'equity_unavailable');
  assert.equal(cellView(cold.states['desks.joe.equity'], 'k').state, 'fresh');
});

test('isolation: equity and total result unavailable together never show a fresh result', () => {
  const b = board(coupledUnavailable(), { display: true });
  assert.equal(b.feeds.data.status, 200);
  for (const name of ['today.equity', 'today.totalPnl', 'desks.j.equity', 'desks.j.totalPnl', 'desks.joel.totalPnl']) {
    assert.deepEqual([b.states[name].state, b.states[name].reason, b.states[name].retained], ['broken', 'all_desk_equity_unavailable', name === 'desks.j.equity'], name);
  }
  assert.equal(b.states['today.dayPnl'].state, 'fresh');
  assert.equal(cellView(b.states['today.totalPnl'], 'k').caption, 'Unavailable · desks’ money not available');
  const p = health.boardHealthPresentation(b.states, b.feeds, b.now);
  assert.deepEqual([p.tone, p.reason], ['yellow', 'retained_values']);
});

test('cells: fresh, stale with age, not reported and broken with reason all read plainly', () => {
  assert.equal(cellView({ state: 'fresh', value: { amount: '4.75', currency: 'EUR' }, reason: null }, 'k', { caption: 'after fees' }).caption, 'after fees');
  assert.equal(cellView({ state: 'not reported', value: null, reason: null }, 'k').caption, 'Not reported');
  const unavailable = { state: 'broken', value: null, reason: 'upstream_lost' };
  assert.equal(cellView(unavailable, 'k').caption, 'Unavailable · broker connection down', 'a standalone cell still explains its reason');
  assert.equal(cellView(unavailable, 'k', { sharedReason: sharedSectionReason([unavailable, unavailable]) }).caption, 'Unavailable', 'a section supplies the repeated reason once');
  assert.equal(cellView(undefined, 'k').html, '<span class="bn muted">—</span>');
  for (const reason of JSON.parse(readFileSync(new URL('../contracts/reason.schema.json', import.meta.url))).enum) {
    assert.ok(health.CELL_REASON[reason], `closed reason ${reason} has plain copy`);
    assert.doesNotMatch(health.CELL_REASON[reason], /\b(IB|HALT|Gateway|P&L|NAV|KEEP|FIFO|FX|Snapshot)\b/);
  }
});

test('KEEP: kept symbols leave the desk positions; a policy mismatch withholds desk money', () => {
  const fresh = board(fixture('e-layout-storage-unavailable'));
  assert.deepEqual(fresh.states.positions.value.map(r => r.symbol), ['DEMO']);
  assert.deepEqual(fresh.states.kept.value.map(r => r.symbol), ['SXR8', 'TSLA']);
  const mismatch = board(fixture('h-keep-policy-mismatch'));
  assert.equal(mismatch.states['desks.j.equity'].reason, 'source_not_authoritative');
  assert.ok(!mismatch.states.positions.value?.some(r => mismatch.feeds['fleet-config'].value.desks.keep.includes(r.symbol)));
});

test('cells: every P1 panel state reaches the screen unchanged, with its own age and reason', () => {
  const ids = readdirSync(new URL('../fixtures/failures/', import.meta.url)).map(f => f.replace(/\.json$/, ''));
  let checked = 0;
  for (const id of ids) {
    const f = fixture(id);
    if (f.feed !== 'data') continue;
    for (const cold of [false, true]) {
      const b = board(f, { cold });
      for (const name of DATA_PANELS.filter(n => /^(today|desks)\.|^paperAccount$/.test(n))) {
        const cell = b.states[name], v = cellView(cell, 'k', { caption: 'designed' });
        assert.equal(v.state, cell.state, `${id}${cold ? ' cold' : ''} ${name}`);
        if (cell.state === 'fresh') assert.equal(v.caption, 'designed');
        else if (cell.state === 'not reported') assert.match(v.caption, /^Not reported/);
        else {
          assert.ok(v.caption.includes(health.cellReason(cell.reason)), `${id} ${name} shows its reason`);
          if (cell.value != null) assert.match(v.caption, /data-age="k"/, `${id} ${name} shows its age`);
        }
        checked++;
      }
    }
  }
  assert.ok(checked > 400, `${checked} cells`);
  // A feed that has not arrived stays "not reported"; it is never shown as broken.
  const none = panelStates({ data: { value: null, reason: 'feed_not_received' } }, valid.data.receivedAt);
  for (const name of ['today.equity', 'desks.j.dayPnl', 'paperAccount']) {
    assert.deepEqual([none[name].state, cellView(none[name], 'k').state, cellView(none[name], 'k').caption], ['not reported', 'not reported', 'Not reported · no data received yet']);
  }
  assert.match(cardStatus('j', [['Today', none['desks.j.dayPnl']], ['Open positions', none['desks.j.openPnl']], ['Since start', none['desks.j.totalPnl']]]), /Numbers: not reported · no data received yet/);
  // A replayed push keeps the last good values: stale with their age, not broken.
  const first = acceptSnapshot('data', ingress(valid.data), null, valid.data.receivedAt);
  const feeds = { data: first, 'fleet-config': { value: valid['fleet-config'], receivedAt: valid.data.receivedAt } };
  const previous = panelStates(feeds, valid.data.receivedAt);
  const replay = ingress(valid.data); replay.desks[0].action = 'Changed without a new sequence number';
  feeds.data = acceptSnapshot('data', replay, first, at(valid.data.receivedAt, 20));
  const replayed = panelStates(feeds, at(valid.data.receivedAt, 30), previous);
  const eq = replayed['today.equity'];
  assert.deepEqual([eq.state, eq.retained, eq.reason], ['stale', true, 'sequence_replayed']);
  const view = cellView(eq, 'k', { caption: 'designed' });
  assert.equal(view.state, 'stale');
  assert.match(view.caption, /^Last good value, <span class="age" data-age="k">30\ss ago<\/span> · last update repeated an old one$/);
});

test('desk cards: every affected number keeps its own state, age and reason', () => {
  const now = '2026-10-14T17:45:00.000Z';
  const cell = (state, reason, value, receivedAt, retained = value != null && state !== 'fresh') => ({ state, reason, value: value == null ? null : { amount: value, currency: 'EUR' }, retained,
    valueReceivedAt: receivedAt, ageSeconds: receivedAt ? (Date.parse(now) - Date.parse(receivedAt)) / 1000 : null });
  const lines = cardStatus('joe', [
    ['Today', cell('broken', 'day_pnl_unavailable', null, null)],
    ['Open positions', cell('broken', 'gateway_down', '1.5', '2026-10-14T17:43:00.000Z')],
    ['Since 10 Sep', cell('broken', 'gateway_down', '4.5', '2026-10-14T17:40:00.000Z')],
  ]);
  const text = lines.replace(/<[^>]+>/g, '');
  assert.match(text, /Today: not exact · today’s result not available/);
  assert.match(text, /Open positions: last good, 2\smin ago · broker connection down/);
  assert.match(text, /Since 10 Sep: last good, 5\smin ago$/);
  assert.equal(text.match(/broker connection down/g).length, 1, 'the shared reason stays visible once while both ages remain');
  const same = cardStatus('j', [['Today', cell('stale', 'snapshot_stale', '1', '2026-10-14T17:43:30.000Z', false)], ['Open positions', cell('stale', 'snapshot_stale', '1', '2026-10-14T17:43:30.000Z', false)],
    ['Since start', cell('fresh', null, '1', '2026-10-14T17:44:50.000Z')]]);
  assert.match(same.replace(/<[^>]+>/g, ''), /^Today and Open positions: as of 1\smin ago · updates are late$/);
  assert.equal(cardStatus('j', [['Today', cell('fresh', null, '1', now)], ['Open positions', cell('fresh', null, '1', now)], ['Since start', cell('fresh', null, '1', now)]]), '');
});

test('section reasons: repeated readable reasons share once; single and fresh reasons stay local', () => {
  const broken = reason => ({ state: 'broken', value: null, reason });
  assert.equal(sharedSectionReason([broken('upstream_lost'), broken('gateway_down')]), 'broker connection down');
  assert.equal(sharedSectionReason([broken('upstream_lost'), broken('not_exact_yet')]), null);
  assert.equal(sharedSectionReason([broken('upstream_lost'), { ...broken('upstream_lost'), state: 'fresh' }, undefined]), null);
  const cells = [broken('not_exact_yet'), broken('upstream_lost'), broken('gateway_down')];
  const before = structuredClone(cells);
  assert.equal(sharedSectionReason(cells), 'broker connection down');
  assert.deepEqual(cells, before, 'presentation never changes selector states');
  const summary = disclosureProblem(cells.map((cell, i) => [`Field ${i}`, cell]));
  assert.equal(summary.detail.match(/broker connection down/g).length, 1);
  assert.match(summary.detail, /Field 0: not exact(?! yet)/);
});

test('broker down: Positions and Kept show one section reason and accessible field-specific dashes', () => {
  const ctx = board(fixture('a-gateway-up-but-dead'));
  for (const [name, html] of [['positions', positionsHtml(ctx).html], ['kept', keptHtml(ctx)]]) {
    const doc = htmlDocument(html);
    assert.equal(positionSectionReason(ctx.states[name]), 'broker connection down');
    assert.match(doc.querySelector('.pstate').textContent, /Prices unavailable · broker connection down/);
    assert.equal(doc.textContent.match(/broker connection down/g).length, 1, name);
    assert.equal(doc.querySelectorAll('.position-reasons').length, 0, 'no repeated per-row reason list');
    for (const dash of doc.querySelectorAll('.position-value')) {
      assert.match(dash.getAttribute('aria-label'), /^(Last price|Worth|Today’s result|Open result): broker connection down$/);
      assert.equal(dash.getAttribute('title'), dash.getAttribute('aria-label'));
      assert.equal(dash.textContent, '—');
    }
    const summary = disclosureProblem([[name, ctx.states[name]], ...rowProblems(ctx.states[name])]);
    assert.match(summary.text, /broker connection down/);
    assert.equal(summary.sharedReason, 'broker connection down', 'expanded summary can yield to the section line without losing the collapsed warning');
  }
});

test('broker down: a different position reason remains on its own row and dash', () => {
  const ctx = board(fixture('a-gateway-up-but-dead'));
  for (const name of ['positions', 'kept']) {
    ctx.states[name].value[0].reasons = { mark: 'not_exact_yet' };
    const doc = htmlDocument(name === 'positions' ? positionsHtml(ctx).html : keptHtml(ctx));
    assert.equal(doc.textContent.match(/broker connection down/g).length, 1);
    assert.equal(doc.querySelectorAll('.position-reasons').length, 1);
    assert.equal(doc.querySelector('.position-reasons').textContent, 'Last price: not exact');
    assert.ok(doc.querySelectorAll('.position-value').some(dash => dash.getAttribute('aria-label') === 'Last price: not exact'));
  }
});

test('position detail slots survive fresh, stale, broker-down and cash-session snapshots', () => {
  const fresh = structuredClone(valid.data), cash = cashSessionSnapshot(ingress(fresh));
  const context = (data, now) => ({ feeds: { data: { value: data } }, states: panelStates({ data: { value: data } }, now), now });
  const contexts = [context(fresh, fresh.receivedAt), context(fresh, at(fresh.receivedAt, 90)),
    board(fixture('a-gateway-up-but-dead')), context(cash, cash.generatedAt)];
  for (const ctx of contexts) for (const name of ['positions', 'kept']) {
    const doc = htmlDocument(name === 'positions' ? positionsHtml(ctx).html : keptHtml(ctx));
    const rows = doc.querySelectorAll('.prow:not(.hd)');
    assert.equal(rows.length, ctx.states[name].value.length);
    for (const row of rows) {
      assert.equal(row.querySelectorAll('.position-notes').length, 1, 'a missing field never inserts a new detail box');
      assert.equal(row.querySelectorAll('.position-mobile').length, 1, 'a shorter dash never removes the phone summary box');
      const notes = row.querySelector('.position-notes');
      assert.equal(notes.getAttribute('aria-hidden'), notes.textContent ? null : 'true');
      if (name === 'kept') assert.match(row.querySelector('.position-summary').textContent, /Long .* · last price /);
    }
  }
});

test('position reasons: today’s result keeps its name and dash when its reason is shared', () => {
  const ctx = board(fixture('a-gateway-up-but-dead'));
  for (const name of ['positions', 'kept']) {
    const render = () => htmlDocument(name === 'positions' ? positionsHtml(ctx).html : keptHtml(ctx));
    for (const row of render().querySelectorAll('.prow:not(.hd)')) {
      assert.equal(row.querySelector('.position-reasons'), null, 'matching field reasons belong to the section');
      const field = row.querySelector('.position-day'), dash = field?.querySelector('.position-value');
      assert.equal(field?.textContent, 'Today’s result: —');
      assert.equal(dash?.getAttribute('aria-label'), 'Today’s result: broker connection down');
      assert.equal(dash.getAttribute('title'), dash.getAttribute('aria-label'));
      assert.equal(row.querySelector('.position-notes').getAttribute('aria-hidden'), null, 'populated detail stays accessible');
      assert.doesNotMatch(row.textContent, /broker connection down/, 'the section owns its shared reason');
      for (const dash of row.querySelectorAll('.position-value')) {
        assert.match(dash.getAttribute('aria-label'), /: broker connection down$/);
        assert.equal(dash.getAttribute('title'), dash.getAttribute('aria-label'));
      }
    }
    ctx.states[name].value[0].reasons = { dayPnl: 'not_exact_yet' };
    const different = render().querySelector('.prow:not(.hd)');
    assert.equal(different.querySelector('.position-reasons').textContent, 'Today’s result: not exact');
    assert.equal(different.querySelector('.position-day'), null);
    assert.doesNotMatch(different.textContent, /broker connection down/);
    delete ctx.states[name].value[0].dayPnl;
    assert.equal(render().querySelector('.prow:not(.hd) .position-reasons'), null, 'omitted optional result has no missing-field reason');
    assert.equal(render().querySelector('.prow:not(.hd) .position-notes').textContent, '');
    assert.equal(render().querySelector('.prow:not(.hd) .position-notes').getAttribute('aria-hidden'), 'true', 'empty detail reserve stays out of accessibility');
    ctx.states[name].value[0].dayPnl = { amount: '1.25', currency: 'EUR' };
    assert.equal(render().querySelector('.prow:not(.hd) .position-reasons'), null, 'valued optional result has no missing-field reason');
    assert.equal(render().querySelector('.prow:not(.hd) .position-notes').textContent, '');
  }
});

test('broker down: opened Account explains its figures once inside its own body', () => {
  for (const cold of [false, true]) {
    const ctx = board(fixture('a-gateway-up-but-dead'), { cold });
    const doc = htmlDocument(heroLeft(ctx)), body = doc.querySelector('#accountDetail');
    for (const sizing of body.querySelectorAll('.cash-sizing')) sizing.remove();
    assert.equal(body.querySelector('.account-state').textContent, 'Numbers unavailable · broker connection down');
    assert.equal(body.querySelector('.account-state').getAttribute('aria-hidden'), null, 'the populated state line stays accessible');
    assert.equal(body.textContent.match(/broker connection down/g).length, 1);
    assert.ok(body.querySelector('.account-state use'), 'the body state retains its icon');
    assert.equal(doc.querySelector('.collapsed-summary .summary-text').textContent.match(/broker connection down/g).length, 1);
    assert.doesNotMatch(doc.querySelector('.expanded-summary')?.textContent ?? '', /broker connection down/);
    ctx.states['today.openPnl'] = { state: 'broken', value: null, reason: 'not_exact_yet' };
    assert.match(htmlDocument(heroLeft(ctx)).querySelector('#accountDetail').textContent, /Not exact(?! yet)/);
  }
  const ctx = { feeds: { data: { value: valid.data } }, states: panelStates({ data: { value: valid.data } }, valid.data.receivedAt), now: valid.data.receivedAt };
  for (const seconds of [0, 90]) {
    ctx.states = panelStates(ctx.feeds, at(valid.data.receivedAt, seconds));
    const line = htmlDocument(heroLeft(ctx)).querySelector('.account-state');
    if (seconds === 0) {
      assert.equal(line.textContent, '', 'fresh figures keep an empty phone state reserve');
      assert.equal(line.getAttribute('aria-hidden'), 'true', 'the empty reserve is hidden from accessibility');
    } else {
      assert.match(line.textContent, /updates are late/);
      assert.equal(line.getAttribute('aria-hidden'), null, 'stale copy uses the same accessible state box');
    }
  }
});

test('broker down: hero, Cash and each desk explain the reason once and keep mixed ages', () => {
  const ctx = board(fixture('a-gateway-up-but-dead'));
  ctx.states['today.totalPnl'].ageSeconds = 150;
  ctx.states['today.openPnl'].ageSeconds = 90;
  const doc = htmlDocument(heroLeft(ctx));
  assert.equal(doc.querySelector('.board-caption').textContent, 'Numbers unavailable · broker connection down');
  assert.doesNotMatch(doc.querySelector('.say').textContent, /broker connection down/);
  assert.match(doc.querySelector('[data-cell="hero.since"] .primary-caption').textContent, /Last good value, 2\smin ago$/);
  assert.match(doc.querySelector('[data-cell="hero.open"] .account-caption').children[0].textContent, /Last good value, 1\smin ago$/);
  for (const caption of doc.querySelectorAll('.account-caption')) assert.doesNotMatch(caption.children[0].textContent, /broker connection down/);
  assert.equal(doc.querySelector('.disclosure-warning .vh').textContent.match(/broker connection down/g).length, 1, 'collapsed Desks’ money retains one reason');
  // JOED-156: Cash sits in the whole account above the hero and still says the outage once:
  // the value's state line says it, Cash shows a dash and its name carries the reason.
  const state = A.stateLine(ctx.states.paperAccount);
  assert.equal(state.text.match(/broker connection down/g)?.length, 1, state.text);
  for (const html of Object.values(A.subParts(ctx, null, { reason: 'missing' })).slice(0, 2)) {
    const cash = htmlDocument(html).querySelector('[data-cash="acct.cash"]');
    assert.equal(cash.textContent.replace(/\s+/g, ' ').trim(), 'Cash —');
    assert.equal(cash.getAttribute('aria-label'), 'Cash broker connection down');
  }
  for (const id of ['j', 'joe', 'joel']) {
    ctx.states[`desks.${id}.totalPnl`].ageSeconds = 150;
    const card = htmlDocument(deskCard(ctx, id));
    const status = card.querySelector('.card-status').textContent;
    assert.equal(status.match(/broker connection down/g).length, 1, id);
    assert.match(status, /Since 10\sSep: last good, 2\smin ago$/);
    const compact = htmlDocument(compactDesk(ctx, id));
    assert.equal(compact.querySelector('.summary-text').textContent.match(/broker connection down/g).length, 1);
    assert.equal(compact.querySelector('.vh').textContent.match(/broker connection down/g).length, 1);
    // History no longer feeds a desk card, so its state is not a desk's warning.
    assert.doesNotMatch(compact.querySelector('.vh').textContent, /History/);
    assert.match(compact.querySelector('.expanded-summary .vh').textContent, /Check-in: stale/);
    assert.doesNotMatch(compact.querySelector('.expanded-summary .vh').textContent, /broker connection down/, 'independent warnings survive expansion without repeating the shared outage');
    assert.equal(compact.querySelectorAll('.compact-state').length, 2);
  }
  ctx.states['today.openPnl'] = { state: 'broken', value: null, reason: 'not_exact_yet' };
  const different = htmlDocument(heroLeft(ctx));
  assert.equal(different.querySelector('[data-cell="hero.open"] .account-caption').children[0].textContent, 'Not exact');
  assert.equal(different.querySelector('[data-cell="hero.open"] .bn').getAttribute('aria-label'), 'Open result: not exact');
  const cold = board(fixture('a-gateway-up-but-dead'), { cold: true });
  const coldHero = htmlDocument(heroLeft(cold));
  assert.equal(coldHero.querySelector('.board-caption').textContent, 'Numbers unavailable · broker connection down');
  for (const dash of coldHero.querySelectorAll('[data-cell] .bn')) assert.match(dash.getAttribute('aria-label'), /: broker connection down$/);
  for (const id of ['j', 'joe', 'joel']) {
    const card = htmlDocument(deskCard(cold, id));
    assert.equal(card.querySelector('.card-status').textContent, 'Numbers: unavailable · broker connection down');
    for (const dash of card.querySelectorAll('.dnums .bn')) assert.match(dash.getAttribute('aria-label'), /: broker connection down$/);
  }
});

function testFeed(t) {
  const feed = createFeed(() => {});
  t.after(async () => { feed.stop(); await feed.whenIdle(); });
  return feed;
}

function saveGlobals(...names) {
  const old = names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  return () => {
    for (const [name, descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  };
}

test('cold start: without the server clock every panel still shows its own state and reason', async t => {
  t.mock.method(performance, 'now', () => 0);
  const realFetch = globalThis.fetch;
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  try {
    for (const [answer, reason] of [[() => json(401, { ok: false, reason: 'auth_required' }), 'auth_required'], [() => json(404, { ok: false, error: 'not found' }), 'route_not_found'],
      [() => json(503, { ok: false }), 'refresh_failed'], [() => { throw new TypeError('offline'); }, 'refresh_failed'], [() => new Response('<html>', { status: 200 }), 'auth_required']]) {
      globalThis.fetch = async () => answer();
      const feed = testFeed(t);
      await feed.refresh();
      const s = feed.select();
      assert.equal(s.now, null, reason);
      if (reason === 'auth_required') {
        assert.equal(feed.signedOut(), true);
        assert.deepEqual(s.feeds, {}, 'auth failure leaves the initial board untouched');
        continue;
      }
      assert.ok(feed.settled());
      for (const name of DATA_PANELS) assert.deepEqual([s.states[name].state, s.states[name].reason, s.states[name].ageSeconds], ['broken', reason, null], `${reason} ${name}`);
      assert.deepEqual([s.states.history.state, s.states.history.reason], ['broken', reason]);
      // P4: the closed-trade record has its own read, so a cold failure gives it its own reason too.
      assert.deepEqual([s.states.results.state, s.states.results.reason], ['broken', reason]);
    }
    // State is unreachable, History answers: History keeps its own value and age at the server's stamp.
    const stamp = at(valid.history.receivedAt, 7);
    globalThis.fetch = async url => (String(url).includes('history.json') ? json(200, valid.history, { 'X-Joe-Server-Now': stamp })
      : String(url).includes('fleet-config') ? json(200, valid['fleet-config'], { 'X-Joe-Server-Now': stamp, 'X-Joe-Received-At': valid.data.receivedAt, ETag: '"1"' })
        : json(404, { ok: false, error: 'not found' }));
    const feed = testFeed(t);
    await feed.refresh();
    const s = feed.select();
    assert.equal(s.now, stamp);
    assert.deepEqual([s.states.history.state, s.states.history.ageSeconds], ['fresh', 7]);
    assert.deepEqual([s.states['today.equity'].state, s.states['today.equity'].reason], ['broken', 'route_not_found']);
    // Only the HTTP date: the clock is known to the second, still the server's.
    globalThis.fetch = async () => json(401, { ok: false, reason: 'auth_required' }, { Date: 'Wed, 14 Oct 2026 17:42:22 GMT' });
    const dated = testFeed(t);
    await dated.refresh();
    assert.equal(dated.signedOut(), true);
    assert.equal(dated.select().now, null, 'auth response cannot move the board clock');
  } finally { globalThis.fetch = realFetch; }
});

test('JOED-30 reads: the actual results worker and fallback both preserve partial coverage and exact trade money', async t => {
  const restore = saveGlobals('Worker', 'fetch', 'self');
  const value = structuredClone(valid.results);
  value.days[0].coverage = 'partial';
  for (const desk of Object.values(value.days[0].desks)) desk.realisedNet = desk.fees = null;
  value.days.push({ date: '2026-10-13', desks: {}, coverage: 'partial', partialReasons: ['history_gap'] });
  const { indexResults } = await import('../public/joe/results-model.js');
  const expected = indexResults(value);
  try {
    globalThis.fetch = async () => new Response(JSON.stringify(value), { headers: { 'X-Joe-Server-Now': value.receivedAt } });
    let reply;
    const message = new Promise(resolve => { reply = resolve; });
    globalThis.self = { postMessage: (data, transfer) => reply(structuredClone(data, { transfer })) };
    await import('../public/joe/history-worker.js?joed30-partial');
    self.onmessage({ data: 'results' });
    const result = await message;
    assert.equal(result.kind, 'results');
    assert.deepEqual(result.index.partialDays, expected.partialDays);
    assert.deepEqual(result.index.agg, expected.agg);
    globalThis.Worker = undefined;
    const feed = testFeed(t);
    await feed.refreshResults();
    assert.equal(feed.usesWorker(), false);
    const cell = feed.select().states.results;
    assert.equal(cell.state, 'fresh');
    assert.deepEqual(cell.value.index.partialDays, expected.partialDays);
    assert.deepEqual(cell.value.index.agg, expected.agg);
  } finally { restore(); }
});

for (const mode of ['worker', 'fallback']) test(`JOED-173 fix12 Results identical polling ages the original receipt, retains failures and rejects regressions: ${mode}`, async t => {
  t.mock.method(performance, 'now', () => 0);
  const { createBoardSession } = await import('../public/joe/transport.js');
  const { renderStatus } = await builders('results.js', ['renderStatus']);
  const original = structuredClone(valid.results);
  let payload = original, stamp = original.receivedAt, status = 200, worker;
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(status === 200 ? payload : {}), {
    status, headers: { 'X-Joe-Server-Now': stamp },
  }));
  t.after(saveGlobals('Worker', 'self', 'document'));
  if (mode === 'worker') {
    globalThis.self = { postMessage: (data, transfer) => worker.onmessage({ data: structuredClone(data, { transfer }) }) };
    await import('../public/joe/history-worker.js?fix12-identical');
    const handle = self.onmessage;
    globalThis.Worker = class { constructor() { worker = this; } postMessage(data) { handle({ data }); } };
  } else globalThis.Worker = undefined;
  const feed = createFeed(() => {}, () => {}, '', { session: createBoardSession() }); t.after(feed.stop);
  await feed.refreshResults();
  assert.equal(feed.select().states.results.state, 'fresh');
  stamp = at(original.receivedAt, 300);
  await feed.refreshResults(); await feed.refreshResults();
  const stale = feed.select().states.results;
  assert.equal(stale.reason, 'snapshot_stale');
  assert.equal(stale.ageSeconds, 300);
  assert.equal(feed.feeds.results.value.receivedAt, original.receivedAt);
  globalThis.document = htmlDocument('<div id="resStatus"></div>');
  renderStatus({ ix: true, cell: stale });
  assert.equal(document.getElementById('resStatus').textContent, 'Stale · Results as of 5 min ago · updates are late.');
  status = 503; await feed.refreshResults();
  renderStatus({ ix: true, cell: feed.select().states.results });
  assert.equal(document.getElementById('resStatus').textContent, 'Stale · Results refresh failed: update failed. Showing the last good results from 5 min ago.');
  status = 200;
  for (const backwards of [{ ...original, seq: original.seq - 1 }, { ...original, seq: original.seq + 1, receivedAt: at(original.receivedAt, -1) }]) {
    payload = backwards; await feed.refreshResults();
    assert.equal(feed.feeds.results.reason, 'sequence_replayed');
    assert.equal(feed.feeds.results.value.seq, original.seq);
    assert.equal(feed.feeds.results.value.receivedAt, original.receivedAt);
  }
  payload = original; await feed.refreshResults();
  assert.equal(feed.feeds.results.reason, null, 'an equal clean re-serve clears the rejection without refreshing its receipt');
});

test('refresh: await the worker before the next results push, including unchanged replies', async t => {
  const restore = saveGlobals('Worker', 'fetch');
  const { indexResults } = await import('../public/joe/results-model.js');
  let worker, stamp = valid.results.receivedAt;
  const index = indexResults(valid.results);
  class HeldWorker {
    messages = [];
    constructor() { worker = this; }
    postMessage(message) { this.messages.push(message); }
    reply(data) {
      const kind = data.feed ?? data.kind, reason = data.reason ?? null;
      const status = Object.fromEntries((kind === 'history' ? ['history', 'history-continuity'] : ['results']).map(name =>
        [`/joe/${name}.json`, { state: reason ? 'error' : 'ok', auth: false, reason,
          document: { seq: valid[kind].seq, receivedAt: valid[kind].receivedAt } }]));
      this.onmessage({ data: { ...data, status, ms: 0 } });
    }
  }
  try {
    globalThis.Worker = HeldWorker;
    globalThis.fetch = async () => new Response(JSON.stringify({ ok: false }), {
      status: 503, headers: { 'X-Joe-Server-Now': stamp },
    });
    const feed = testFeed(t);
    const turn = () => new Promise(resolve => setImmediate(resolve));
    for (const phase of ['live', 'stale', 'rejected', 'recovered']) {
      if (phase === 'stale') stamp = at(valid.results.receivedAt, 60);
      let finished = false;
      const refreshed = feed.refresh().then(() => { finished = true; });
      await turn();
      // A fast state/clock read can make the retained record stale while its
      // worker read is still in flight. This is not a completed refresh.
      if (phase === 'stale') assert.equal(feed.select().states.results.state, 'stale');
      assert.equal(finished, false, `${phase}: the worker is still reading`);
      let concurrentFinished = false;
      const concurrent = feed.refreshResults().then(() => { concurrentFinished = true; });
      assert.deepEqual(worker.messages.splice(0), ['poll', 'results'], 'one read per feed');
      worker.reply({ kind: 'unchanged', feed: 'history' });
      await turn();
      assert.equal(finished, false, `${phase}: history cannot complete results`);
      assert.equal(concurrentFinished, false, `${phase}: overlapping callers await the same read`);
      if (phase === 'stale') worker.reply({ kind: 'unchanged', feed: 'results' });
      else worker.reply({ kind: 'results', index, reason: phase === 'rejected' ? 'contract_invalid' : null });
      await Promise.all([refreshed, concurrent]);
      assert.equal(finished, true);
      const cell = feed.select().states.results;
      assert.equal(cell.value.index, index);
      assert.equal(cell.valueReceivedAt, valid.results.receivedAt, 'refresh never freshens the receipt');
      assert.equal(cell.reason, phase === 'rejected' ? 'contract_invalid' : phase === 'live' ? null : 'snapshot_stale');
      assert.equal(cell.retained, phase === 'rejected');
    }
  } finally { restore(); }
});

test('refresh: a worker failure completes pending callers after the fallback read', async t => {
  const restore = saveGlobals('Worker', 'fetch');
  let worker, release;
  const held = new Promise(resolve => { release = resolve; });
  try {
    globalThis.Worker = class {
      constructor() { worker = this; }
      postMessage() {}
    };
    globalThis.fetch = async url => {
      if (String(url).includes('results.json')) {
        await held;
        return new Response(JSON.stringify(valid.results), { headers: { 'X-Joe-Server-Now': valid.results.receivedAt } });
      }
      return new Response('{}', { status: 503 });
    };
    const feed = testFeed(t);
    let finished = false;
    const refreshed = feed.refresh().then(() => { finished = true; });
    worker.onerror();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(finished, false, 'the fallback has not answered yet');
    release();
    await refreshed;
    assert.equal(feed.usesWorker(), false);
    assert.equal(feed.select().states.results.state, 'fresh');
    assert.equal(feed.feeds.results.value.seq, valid.results.seq);
    assert.equal(feed.feeds.results.value.receivedAt, valid.results.receivedAt);
  } finally { release(); restore(); }
});

const pt = (t, values, basis = {}) => ({ t, desks: Object.fromEntries(hm.DESK_IDS.map(id => [id, {
  money: values[id] === undefined ? {} : { equity: values[id] === null ? null : { amount: String(values[id]), currency: 'EUR' } },
  ...(basis[id] ? { historyBasis: basis[id] } : {}) }])), totals: {} });
const T0 = Date.parse('2026-10-14T10:00:00.000Z');
const iso = minutes => new Date(T0 + minutes * 60000).toISOString();

test('history: empty, leading, internal and trailing gaps are dashed estimates; solid is observed only', () => {
  const end = T0 + 600 * 60000;
  const empty = hm.continuitySeries(hm.toColumns([]), 'j', '1d', end);
  assert.deepEqual(empty.observed, []);
  assert.deepEqual(empty.gaps[0].map(p => [p.y, p.assumption]), [[5000, 'no-history-baseline'], [5000, 'no-history-baseline']]);
  const points = [pt(iso(60), { j: 5001 }), pt(iso(61), { j: 5002 }), pt(iso(62), { j: null }), pt(iso(63), { j: 5003 }), pt(iso(200), { j: 4990 })];
  const s = hm.continuitySeries(hm.toColumns(points), 'j', '1d', end);
  assert.equal(s.gaps[0][0].assumption, 'assumed-baseline');
  assert.equal(s.gaps[0][0].y, 5000, 'leading estimate starts from the assumed € 5.000');
  assert.ok(s.gaps.some(g => g[0].x === Date.parse(iso(61)) && g.at(-1).x === Date.parse(iso(63))), 'explicit null becomes an interpolated gap');
  assert.ok(s.gaps.some(g => g[0].x === Date.parse(iso(63)) && g.at(-1).x === Date.parse(iso(200))), 'a span over five minutes is an estimate');
  assert.deepEqual(s.gaps.at(-1).map(p => [p.y, p.assumption]), [[4990, 'last-value-carry'], [4990, 'last-value-carry']]);
  assert.ok(s.observed.every(p => p.y === null || [5001, 5002, 5003, 4990].includes(p.y)), 'observed carries no estimate');
  const outage = hm.continuitySeries(hm.toColumns([pt(iso(0), { j: 5000 }), pt(iso(10), { j: 5001 })]), 'j', '1d', T0 + 3 * 864e5);
  assert.deepEqual(outage.observed, []);
  assert.ok(outage.gaps.length && outage.gaps.every(g => g.every(p => p.y === 5001)), 'a range wholly inside an outage holds the last value as an estimate');
});

test('history: long null gaps keep every marker without quadratic deduplication', () => {
  const n = 9000;
  const cols = hm.toColumns(Array.from({ length: n }, (_, i) => pt(iso(i / 2), { j: i === 0 ? 10 : i === n - 1 ? 20 : null })));
  const originalSome = Array.prototype.some;
  let visits = 0, result;
  try {
    Array.prototype.some = function (predicate, thisArg) {
      return originalSome.call(this, (value, i, array) => { visits++; return predicate.call(thisArg, value, i, array); });
    };
    result = hm.continuitySeries(cols, 'j', 'all', cols.t.at(-1));
  } finally { Array.prototype.some = originalSome; }
  const gap = result.gaps[0];
  assert.equal(gap.length, n);
  assert.equal(new Set(gap.map(p => p.x)).size, n);
  assert.deepEqual(gap.map(p => p.x), [...cols.t]);
  assert.deepEqual([gap[0].y, gap.at(-1).y], [10, 20]);
  assert.ok(gap[0].observedBoundary && gap.at(-1).observedBoundary);
  assert.ok(gap.slice(1, -1).every(p => p.estimated && p.assumption === 'interpolated' && p.y > 10 && p.y < 20));
  assert.ok(visits <= n * 4, `marker deduplication visited ${visits} elements for ${n} rows`);
});

// A test can mount several charts. Save the original page only once so a
// later cleanup cannot reinstall an intermediate chart or its state.
const historyTests = new WeakSet();
function saveHistoryEnvironment(t) {
  if (historyTests.has(t)) return;
  historyTests.add(t);
  const restore = saveGlobals('document', 'matchMedia'), state = structuredClone(HS);
  t.after(() => { restore(); Object.assign(HS, state); });
}

// Exercise the real SVG renderer and pointer handler without launching a browser.
// The tests below read money values, so they draw Money (Change is History's default; its own tests follow).
function historyPointer(t, points, { width = 300, range = '1d', zoom = null, end = Date.parse(points.at(-1)?.t ?? iso(10)), panning = () => false, thinned = null, measure = 'money' } = {}) {
  saveHistoryEnvironment(t);
  globalThis.document = htmlDocument('<div id="histChart"><div id="histStatus"></div><div class="ctip"></div></div><div id="histLive" aria-live="polite" aria-atomic="true"></div>');
  globalThis.matchMedia = () => ({ matches: true });
  Object.assign(HS, { desks: hm.DESK_IDS.slice(), preset: range, view: zoom, follow: !zoom, measure });
  const el = document.querySelector('#histChart'), tip = el.querySelector('.ctip');
  Object.assign(el, { clientWidth: width, clientHeight: 250, getBoundingClientRect: () => ({ left: 0 }) });
  const matches = el.matches.bind(el);
  let focusVisible = false;
  el.matches = selector => selector === ':focus-visible' ? focusVisible : matches(selector);
  Object.assign(tip, { offsetWidth: 80, offsetHeight: 40, classList: { add() { tip.on = true; }, remove() { tip.on = false; } } });
  const columns = hm.toColumns(points);
  const value = { columns, ...(thinned === null ? {} : { compactedThrough: new Date(thinned).toISOString() }) };
  const scale = historyChart({ now: new Date(end).toISOString(), states: { history: { value } }, panning });
  const live = document.querySelector('#histLive');
  return { el, tip, live, columns, scale, focus(keyboard = true) { focusVisible = keyboard; document.activeElement = el; el.onfocus(); }, key(key, extra = {}) {
    let prevented = false;
    el.onkeydown({ key, target: el, preventDefault() { prevented = true; }, ...extra });
    return prevented;
  }, hover(x) {
    el.onpointermove({ clientX: scale.X(x), target: { closest: () => null } });
    return tip.innerHTML;
  } };
}

test('history: dense tooltip hits original observations omitted by drawing thinning', t => {
  const points = Array.from({ length: 9000 }, (_, i) => pt(iso(i / 2), Object.fromEntries(hm.DESK_IDS.map(id => [id, (10 + i / 1000).toFixed(3)]))));
  const { columns, scale, tip, live, hover, focus, key } = historyPointer(t, points, { range: '1w' });
  const original = hm.continuitySeries(columns, 'j', '1w', columns.t.at(-1)).observed.map(p => ({ x: p.x, v: p.y }));
  const thinned = downsample(original, scale.x0, scale.x1, 300);
  assert.ok(thinned.length < original.length);
  const p = original.find(p => thinned.every(q => Math.abs(q.x - p.x) > hm.OBSERVATION_INTERVAL_MS));
  assert.ok(p, 'fixture has an observation over five minutes from any drawing point');
  const html = hover(p.x);
  assert.equal(tip.on, true);
  assert.doesNotMatch(html, /no value here|estimate/);
  for (const label of ['J', 'Joe', 'Joel']) assert.ok(html.includes(`${label} ${format.eur(p.v)}`), `${label} shows the original observed value`);
  focus(); key('Home');
  // A Week longer than the kept history shows all of it, from the first kept observation.
  assert.equal(scale.x0, columns.t[0]);
  for (let i = 0; i < original.indexOf(p); i++) key('ArrowRight');
  assert.equal(tip.innerHTML, html, 'keyboard reaches the same original observation omitted by SVG thinning');
  assert.match(live.textContent, /observed/);
});

test('history: gap interiors interpolate and mark estimates even near observed endpoints', t => {
  // Rows 30 minutes apart: longer than GAP_MS, a stretch without data.
  const points = [pt(iso(0), { j: 10, joe: 10, joel: 10 }), pt(iso(30), { j: 40, joe: 40, joel: 40 })];
  const { hover } = historyPointer(t, points, { width: 1000, zoom: [T0, T0 + 30 * 60000] });
  for (const minute of [1, 15, 29]) {
    const html = hover(T0 + minute * 60000);
    assert.equal((html.match(/estimate/g) ?? []).length, 3);
    for (const label of ['J', 'Joe', 'Joel']) assert.ok(html.includes(`${label} ${format.eur(10 + minute)}`));
  }
  for (const [minute, value] of [[0, 10], [30, 40]]) {
    const html = hover(T0 + minute * 60000);
    assert.doesNotMatch(html, /estimate/);
    assert.ok(html.includes(`J ${format.eur(value)}`), 'an actual endpoint remains observed');
  }
});

test('history: entirely estimated windows expose carry and baseline tooltips', t => {
  const points = [pt(iso(0), { j: 10, joe: 20 }), pt(iso(1), { j: 11, joe: 21 })];
  const { el, tip, hover, scale } = historyPointer(t, points, { end: T0 + 3 * 864e5 });
  assert.equal(el.querySelectorAll('[data-estimate]').length, 3);
  const html = hover((scale.x0 + scale.x1) / 2);
  assert.equal(tip.on, true);
  assert.equal((html.match(/estimate/g) ?? []).length, 3);
  for (const [label, value] of [['J', 11], ['Joe', 21], ['Joel', 5000]]) assert.ok(html.includes(`${label} ${format.eur(value)}`));
  el.onpointerleave();
  assert.equal(tip.on, false);
});

test('history: an unobserved desk estimate stays visible beside observed siblings', t => {
  const { hover, tip } = historyPointer(t, [pt(iso(0), { j: 10, joe: 20 }), pt(iso(1), { j: 11, joe: 21 })], { zoom: [T0, T0 + 60000] });
  const html = hover(T0 + 60000);
  assert.equal(tip.on, true);
  assert.ok(html.includes(`J ${format.eur(11)}`));
  assert.ok(html.includes(`Joe ${format.eur(21)}`));
  assert.ok(html.includes(`Joel ${format.eur(5000)} estimated`));
  assert.equal((html.match(/estimate/g) ?? []).length, 1);
});

test('history: one focus stop inspects original points with arrows, ends and larger page steps', t => {
  const points = Array.from({ length: 31 }, (_, i) => pt(iso(i), { j: 10 + i, joe: 20 + i, joel: 30 + i }));
  const h = historyPointer(t, points, { zoom: [T0, T0 + 30 * 60000] });
  assert.equal(h.el.getAttribute('tabindex'), '0');
  assert.equal(h.el.getAttribute('role'), 'application', 'arrow inspection is scoped to the focused chart for screen readers');
  assert.equal(h.el.getAttribute('aria-describedby'), 'histStatus histInspectHelp');
  const shell = htmlDocument(indexHtml);
  assert.match(shell.querySelector('#histInspectHelp').textContent, /Left and Right.*Home and End.*Page Up and Page Down.*Escape.*Tab/);
  assert.equal(shell.querySelector('#histLive').getAttribute('aria-live'), 'polite');
  assert.equal(shell.querySelector('#histLive').getAttribute('aria-atomic'), 'true');
  assert.equal(shell.querySelector('#histInspectHelp').getAttribute('class'), 'vh');
  assert.equal(shell.querySelector('#histLive').getAttribute('class'), 'vh');
  assert.equal(shell.querySelector('#histTip').getAttribute('aria-hidden'), 'true', 'the visible duplicate is not announced twice');
  assert.match(h.el.getAttribute('aria-label'), /Each desk’s money/);
  assert.equal(h.el.querySelectorAll('[tabindex]').length, 0);
  assert.equal(h.el.querySelector('svg').getAttribute('aria-hidden'), 'true');
  h.focus();
  const value = n => assert.match(h.live.textContent, new RegExp(`J ${format.eur(10 + n)} observed`));
  value(0);
  assert.equal(h.live.textContent, h.tip.textContent.replace(/(?<=Vienna time|observed|estimated)(?=J)/g, '\n'), 'tooltip and live region share words');
  assert.equal(h.key('ArrowRight'), true); value(1);
  h.key('PageDown'); value(11);
  h.key('PageUp'); value(1);
  h.key('ArrowLeft'); value(0);
  h.key('ArrowLeft'); value(0);
  h.key('End'); value(30);
  h.key('ArrowRight'); value(30);
  h.key('Home'); value(0);
  assert.equal(document.activeElement, h.el);
  assert.equal(h.key('Tab'), false, 'native Tab leaves the chart');
  assert.equal(h.key('ArrowRight', { ctrlKey: true }), false);
  assert.equal(h.key('End', { target: h.el.querySelector('#histStatus') }), false, 'descendant controls keep their keys');
});

for (const mode of ['mouse', 'touch', 'drag']) test(`history: ${mode} focus leaves pointer inspection alone; arrows can start keyboard inspection`, t => {
  let panning = false;
  const h = historyPointer(t, [pt(iso(0), { j: 10 }), pt(iso(1), { j: 11 }), pt(iso(2), { j: 12 })],
    { zoom: [T0, T0 + 2 * 60000], panning: () => panning });
  h.hover(T0 + 2 * 60000);
  if (mode === 'touch') h.el.onpointerleave();
  panning = mode === 'drag';
  const pointerState = () => ({ html: h.tip.innerHTML, on: h.tip.on, left: h.tip.style.left, top: h.tip.style.top,
    crosshair: h.el.querySelector('.xh').getAttribute('x1'), visible: h.el.querySelector('.xh').getAttribute('visibility'), live: h.live.textContent });
  const before = pointerState();
  h.focus(false);
  assert.deepEqual(pointerState(), before, 'pointer focus neither moves the tip nor writes an announcement');
  if (panning) {
    h.hover(T0);
    assert.deepEqual(pointerState(), before, 'a drag that pans does not activate or move the inspection cursor');
  }
  historyChart({ now: iso(2), states: { history: { value: { columns: h.columns } } }, panning: () => panning });
  assert.equal(h.tip.on, false, 'a focused redraw does not pin a keyboard tip after pointer focus');
  assert.equal(h.live.textContent, '', 'pointer redraws stay silent');
  panning = false;
  h.key('ArrowRight');
  assert.equal(h.tip.on, true);
  assert.match(h.live.textContent, /J €\s11,00 observed/, 'arrow keys start inspection after a click or tap');
});

test('history: synthetic edges that repeat the same minute and snapped values are skipped', t => {
  // Five minutes, the narrowest window, with both edges in an observation's minute.
  const points = [0.1, 0.8, 1.1, 3, 5.2, 5.9].map((minute, i) => pt(iso(minute), { j: 10 + i, joe: 20 + i, joel: 30 + i }));
  const h = historyPointer(t, points, { zoom: [T0 + 0.5 * 60000, T0 + 5.5 * 60000] });
  h.focus();
  assert.match(h.live.textContent, /J €\s11,00 observed/);
  const first = h.live.textContent, html = h.tip.innerHTML, x = h.el.querySelector('.xh').getAttribute('x1');
  h.key('ArrowRight');
  assert.notEqual(h.live.textContent, first, 'first Right announces a different point');
  assert.notEqual(h.tip.innerHTML, html);
  assert.notEqual(h.el.querySelector('.xh').getAttribute('x1'), x, 'crosshair moves with the announcement');
  assert.match(h.live.textContent, /J €\s12,00 observed/);
  h.key('End');
  assert.match(h.live.textContent, /J €\s14,00 observed/);
  h.key('ArrowLeft');
  assert.match(h.live.textContent, /J €\s13,00 observed/, 'last Left also skips the redundant edge; original same-minute observations stay reachable');
});

test('history: estimated edges with different values remain inspection points', t => {
  const h = historyPointer(t, [pt(iso(0), { j: 10 }), pt(iso(30), { j: 40 })], { zoom: [T0 + 6000, T0 + 30 * 60000 - 6000] });
  h.focus();
  assert.match(h.live.textContent, /J €\s10,10 estimated/);
  h.key('ArrowRight');
  assert.match(h.live.textContent, /J €\s25,00 estimated/);
  h.key('End');
  assert.match(h.live.textContent, /J €\s39,90 estimated/);
});

test('history: shared point wording names observed, estimated and absent values without inventing money', () => {
  const details = historyPointDetails([{ v: 10 }, { v: 15, estimated: true }, null], T0, ['j', 'joe', 'joel']);
  const rendered = htmlDocument(`<div>${details.html}</div>`).querySelector('div');
  assert.equal(details.text, `${format.dayDDM(new Date(T0).toISOString())}, ${format.timeHM(new Date(T0).toISOString())} Vienna time\nJ ${format.eur(10)} observed\nJoe ${format.eur(15)} estimated\nJoel no value here`);
  assert.equal(rendered.textContent, details.text.replaceAll('\n', ''));
  assert.equal((details.text.match(/€/g) ?? []).length, 2, 'missing stays without an amount');
});

test('history: keyboard crosses a gap through the same estimated point as the pointer', t => {
  const h = historyPointer(t, [pt(iso(0), { j: 10, joe: 10, joel: 10 }), pt(iso(30), { j: 40, joe: 40, joel: 40 })], { zoom: [T0, T0 + 30 * 60000] });
  h.focus();
  assert.match(h.live.textContent, /observed/);
  h.key('ArrowRight');
  assert.match(h.live.textContent, /J €\s25,00 estimated/);
  assert.equal((h.live.textContent.match(/estimated/g) ?? []).length, 3);
  const keyboard = h.tip.innerHTML;
  assert.equal(h.hover(T0 + 15 * 60000), keyboard);
  h.key('End');
  assert.match(h.live.textContent, /J €\s40,00 observed/);
});

test('history: Escape and blur dismiss inspection; focused redraw retains its point and focus', t => {
  const h = historyPointer(t, [pt(iso(0), { j: 10 }), pt(iso(1), { j: 11 })], { zoom: [T0, T0 + 60000] });
  h.focus(); h.key('End');
  const announcement = h.live.textContent;
  h.el.onpointerleave();
  assert.equal(h.tip.on, true, 'keyboard tip survives pointer departure');
  const ctx = { now: iso(1), states: { history: { value: { columns: h.columns } } } };
  historyChart(ctx);
  assert.equal(document.activeElement, h.el);
  assert.equal(h.tip.on, true);
  assert.equal(h.live.textContent, announcement);
  assert.equal(h.key('Escape'), true);
  assert.equal(h.tip.on, false);
  assert.equal(h.live.textContent, '');
  assert.equal(document.activeElement, h.el, 'Escape leaves focus available for Tab');
  historyChart(ctx);
  assert.equal(h.tip.on, false, 'redraw does not reopen dismissed inspection');
  h.key('Home');
  assert.equal(h.tip.on, true, 'navigation can resume after Escape');
  document.activeElement = null; h.el.onblur();
  assert.equal(h.tip.on, false);
  assert.equal(h.live.textContent, '');
  HS.desks = [];
  historyChart(ctx);
  assert.equal(h.el.getAttribute('tabindex'), '-1');
  assert.equal(h.el.onkeydown, null);
  HS.desks = ['j'];
  historyChart(ctx); h.focus();
  assert.match(h.live.textContent, /J €/);
  assert.doesNotMatch(h.live.textContent, /Joe|Joel/);
  historyChart({ ...ctx, now: null });
  assert.equal(h.el.getAttribute('tabindex'), '-1');
  assert.equal(h.el.onkeydown, null);
  assert.equal(h.live.textContent, '');
});

test('JOED-145 history: one hatched band where every chosen desk lacks numbers, one dashed estimate style, no area fills', t => {
  const all = m => ({ j: 10 + m, joe: 20 + m, joel: 30 + m });
  const points = [0, 0.5, 1, 1.5, 2, 30, 30.5, 31].map(m => pt(iso(m), all(m)));
  const h = historyPointer(t, points, { zoom: [T0, T0 + 31 * 60000] });
  const bands = h.el.querySelectorAll('[data-gap]');
  assert.equal(bands.length, 1, 'one quiet band for the outage every desk shares');
  assert.equal(bands[0].getAttribute('fill'), 'url(#ht-histChart)');
  const left = Number(bands[0].getAttribute('x')), right = left + Number(bands[0].getAttribute('width'));
  assert.ok(Math.abs(left - h.scale.X(T0 + 2 * 60000)) < 0.11 && Math.abs(right - h.scale.X(T0 + 30 * 60000)) < 0.11, 'from the last observation before to the first after');
  const estimates = h.el.querySelectorAll('[data-estimate]');
  assert.equal(estimates.length, 3, 'one estimate per desk across it');
  assert.ok(estimates.every(p => p.getAttribute('stroke-dasharray') === '5 4' && p.getAttribute('stroke') === 'var(--est)'), 'every estimate in the same dashed style');
  const paths = h.el.querySelectorAll('path');
  assert.ok(paths.length >= 6 && paths.every(p => !(p.getAttribute('fill') ?? '').startsWith('url(#ga-')), 'History lines carry no area fill');
  // Joe kept reporting through the outage: the board was observed, so no band; J and Joel stay estimates.
  const joe = Array.from({ length: 28 }, (_, i) => pt(iso(2.5 + i), { joe: 22 }));
  const s = historyPointer(t, [...points.slice(0, 5), ...joe, ...points.slice(5)], { zoom: [T0, T0 + 31 * 60000] });
  assert.equal(s.el.querySelectorAll('[data-gap]').length, 0);
  assert.equal(s.el.querySelectorAll('[data-estimate]').length, 2);
});

test('JOED-145 history: a now marker stands at the newest time; a window parked in the past has none', t => {
  const points = Array.from({ length: 21 }, (_, i) => pt(iso(i), { j: 10 + i, joe: 20, joel: 30 }));
  const live = historyPointer(t, points, { range: 'all' });
  const now = live.el.querySelectorAll('[data-now]');
  assert.equal(now.length, 1);
  assert.ok(Math.abs(Number(now[0].getAttribute('x1')) - live.scale.X(T0 + 20 * 60000)) < 0.11, 'at the right edge');
  assert.equal(live.el.querySelectorAll('text').filter(n => n.textContent === 'now').length, 1);
  const past = historyPointer(t, points, { zoom: [T0, T0 + 10 * 60000] });
  assert.equal(past.el.querySelectorAll('[data-now]').length, 0);
});

test('JOED-145 history: the chart says what it shows: all kept history, the last day, or a zoomed span', t => {
  const points = threeDays();
  const label = options => historyPointer(t, points, options).el.getAttribute('aria-label');
  assert.equal(label({ range: 'all' }), 'Each desk’s money, all kept history. Showing J, Joe, Joel.');
  assert.equal(label({ range: '1w' }), 'Each desk’s money, all kept history. Showing J, Joe, Joel.', 'a Week longer than three kept days shows all of them');
  assert.equal(label({ range: '1d' }), 'Each desk’s money, last day. Showing J, Joe, Joel.');
  assert.match(label({ zoom: [T0 + 864e5, T0 + 864e5 + 3600e3] }), /^Each desk’s money, zoomed: .+ to .+ Vienna time\. Showing J, Joe, Joel\.$/);
});

test('History pointer tooltip dates a snapped observed value at its observation, not at the pointer', t => {
  const points = [pt(iso(0), { j: 10, joe: 20, joel: 30 }), pt(iso(10), { j: 11, joe: 21, joel: 31 })];
  const h = historyPointer(t, points, { width: 1000, zoom: [T0, T0 + 10 * 60000] });
  h.hover(T0 + 4 * 60000);

  const observed = new Date(T0).toISOString();
  assert.ok(h.tip.textContent.startsWith(`${format.dayDDM(observed)}, ${format.viennaTimeHM(observed)} Vienna time`),
    `the tooltip must date the 12:00 observations it reports, not the 12:04 pointer: ${h.tip.textContent}`);
  assert.match(h.tip.textContent, /J €\s10,00 observed/);
  assert.ok(Math.abs(Number(h.el.querySelector('.xh').getAttribute('x1')) - h.scale.X(T0)) < 0.11,
    'the existing crosshair already snaps to that observation');
});

test('JOED-145 history: thinned rows at most GAP_MS apart are observed and the nearest kept row answers; rows an older version left further apart are estimates with coverage unknown', t => {
  const raw = Array.from({ length: 11 }, (_, i) => pt(iso(120.5 + i / 2), { j: 200, joe: 200, joel: 200 }));
  const zoom = [T0, T0 + 125 * 60000], mark = T0 + 120 * 60000;
  // Kept every 20 minutes up to the mark, as the server thins now.
  const kept = historyPointer(t, [...[0, 20, 40, 60, 80, 100, 120].map(m => pt(iso(m), { j: 10 + m, joe: 20 + m, joel: 30 + m })), ...raw], { zoom, thinned: mark });
  const html = kept.hover(T0 + 47 * 60000);
  assert.doesNotMatch(html, /estimate|coverage/);
  for (const [label, value] of [['J', 50], ['Joe', 60], ['Joel', 70]]) assert.ok(html.includes(`${label} ${format.eur(value)} observed`), `${label} names the kept row at 40 minutes`);
  assert.equal(kept.el.querySelectorAll('[data-estimate]').length, 0, 'the kept rows draw as one connected line');
  assert.equal(kept.el.querySelectorAll('[data-gap]').length, 0);
  // Kept 40 minutes apart, as versions before this rule thinned: never joined.
  const legacy = [...[0, 40, 80, 120].map(m => pt(iso(m), { j: 10 + m, joe: 20 + m, joel: 30 + m })), ...raw];
  const older = historyPointer(t, legacy, { zoom, thinned: mark });
  const tip = older.hover(T0 + 50 * 60000);
  for (const [label, value] of [['J', 60], ['Joe', 70], ['Joel', 80]]) assert.ok(tip.includes(`${label} ${format.eur(value)} estimated`), `${label} is an estimate`);
  assert.match(tip, /Thinned or not reported: coverage unknown/);
  assert.equal(older.el.querySelectorAll('[data-gap]').length, 3, 'each 40-minute step is a stretch without data');
  // Without the mark nothing was thinned: a stretch without rows, nothing more to say.
  const unmarked = historyPointer(t, legacy, { zoom }).hover(T0 + 50 * 60000);
  assert.match(unmarked, /J €\s60,00 estimated/);
  assert.doesNotMatch(unmarked, /coverage/);
});

test('JOED-145 history: Shift with arrows, Home and End is left to the window keys; plain arrows still inspect', t => {
  const h = historyPointer(t, Array.from({ length: 11 }, (_, i) => pt(iso(i), { j: 10 + i })), { zoom: [T0, T0 + 10 * 60000] });
  h.focus(); h.key('ArrowRight');
  const before = h.live.textContent;
  assert.match(before, /J €\s11,00 observed/);
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) assert.equal(h.key(key, { shiftKey: true }), false, `Shift+${key} is not taken by inspection`);
  assert.equal(h.live.textContent, before);
  assert.equal(h.key('ArrowRight'), true);
  assert.match(h.live.textContent, /J €\s12,00 observed/);
});

test('JOED-145 history: the overview strip shows everything kept and the shown window, in step with the chart', t => {
  saveHistoryEnvironment(t);
  globalThis.document = htmlDocument(indexHtml);
  globalThis.matchMedia = () => ({ matches: false });
  const chart = document.querySelector('#histChart'), mini = document.querySelector('#histMini'), track = document.querySelector('#histTrack');
  Object.assign(chart, { clientWidth: 800, clientHeight: 250, getBoundingClientRect: () => ({ left: 0 }) });
  Object.assign(track, { clientWidth: 600, clientHeight: 56 });
  mini.removeAttribute = key => { delete mini.attributes[key]; };
  const [from, to] = mini.querySelectorAll('[data-edge]'), win = document.querySelector('#histWin');
  for (const edge of [from, to]) edge.firstElementChild = edge.querySelector('.grip');
  const points = threeDays();
  const columns = hm.toColumns(points), end = T0 + 72 * 3600e3, min = ms => String(Math.round(ms / 60e3));
  const draw = state => {
    Object.assign(HS, { desks: hm.DESK_IDS.slice(), preset: '1w', view: null, follow: true, ...state });
    historyChart({ now: new Date(end).toISOString(), states: { history: { value: { columns } } } });
    return chart.querySelector(':scope > svg').dataset;
  };
  let shown = draw({ preset: '1d' });
  assert.equal(mini.getAttribute('data-off'), null);
  assert.deepEqual([mini.getAttribute('data-k0'), mini.getAttribute('data-k1')], [String(T0), String(end)], 'the strip spans everything kept');
  assert.deepEqual([shown.x0, shown.x1], [String(end - 864e5), String(end)]);
  assert.deepEqual([win.style.left, win.style.width], ['400px', '200px'], 'the window covers the chart’s day');
  assert.deepEqual(['tabindex', 'aria-hidden', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow'].map(k => win.getAttribute(k)), ['0', 'false', min(T0), min(end - 864e5), min(end - 864e5)]);
  assert.match(win.getAttribute('aria-valuetext'), /^.+ to .+ Vienna time, 24\sh of 3\sdays kept, following the newest$/);
  assert.deepEqual([from.getAttribute('aria-valuenow'), to.getAttribute('aria-valuenow'), to.getAttribute('aria-valuemax')], [min(end - 864e5), min(end), min(end)]);
  assert.match(to.getAttribute('aria-valuetext'), /, the newest$/);
  assert.match(document.querySelector('#histKept').textContent, /^3\sdays$/);
  shown = draw({ view: [T0 + 6 * 3600e3, T0 + 18 * 3600e3], follow: false });
  assert.deepEqual([shown.x0, shown.x1], [String(T0 + 6 * 3600e3), String(T0 + 18 * 3600e3)]);
  assert.deepEqual([win.style.left, win.style.width], ['50px', '100px'], 'a parked window sits where its time is');
  assert.doesNotMatch(win.getAttribute('aria-valuetext'), /following/);
  for (const [edge, x] of [[from, 50], [to, 150]]) {
    const boxLeft = parseFloat(edge.style.left), boxRight = boxLeft + parseFloat(edge.style.width), grip = boxLeft + parseFloat(edge.firstElementChild.style.left);
    assert.ok(boxLeft <= x && boxRight >= x && Math.abs(grip - x) <= 2, `the ${edge.dataset.edge} handle holds its edge`);
  }
  // An hour of three days is 8 px of strip: the window keeps a 44 px target
  // around it, inside the strip, and the handles sit outside that target.
  win.style.setProperty = function (key, value) { this[key] = value; };
  draw({ view: [end - 3600e3, end], follow: true });
  const px = v => parseFloat(v), near = (a, b) => Math.abs(a - b) < 1e-6;
  assert.ok(near(px(win.style.left), 600 - 600 / 72) && near(px(win.style.width), 600 / 72), 'the window is the hour');
  const target = [px(win.style.left) + px(win.style['--hl']), px(win.style.left) + px(win.style.width) - px(win.style['--hr'])];
  assert.ok(near(target[0], 556) && near(target[1], 600), `a 44 px target ending at the strip’s end: ${target}`);
  const [fromBox, toBox] = [from, to].map(edge => [parseFloat(edge.style.left), parseFloat(edge.style.left) + parseFloat(edge.style.width)]);
  assert.ok(fromBox[1] <= target[0] && toBox[0] >= target[1] && fromBox[1] - fromBox[0] === 16, 'both handles beside the target, never on it');
  draw({ desks: [] });
  assert.equal(mini.getAttribute('data-off'), '', 'without desks the strip keeps its place but offers nothing');
  for (const node of [win, from, to]) assert.deepEqual([node.getAttribute('tabindex'), node.getAttribute('aria-hidden')], ['-1', 'true']);
  assert.equal(document.querySelector('#histKept').textContent, '');
});

// History's input on the real page markup: the chart and the strip keep
// their listeners, and a redraw waits for frame(), as for the next animation
// frame, so several events can arrive between two drawings.
function historyInput(t, points, { end = Date.parse(points.at(-1).t), ...state } = {}) {
  saveHistoryEnvironment(t);
  globalThis.document = htmlDocument(indexHtml);
  globalThis.matchMedia = query => ({ matches: /reduce/.test(query) });
  const chart = document.querySelector('#histChart'), track = document.querySelector('#histTrack'), mini = document.querySelector('#histMini');
  const listen = node => { const on = {}; node.addEventListener = (type, fn) => { on[type] = fn; }; return on; };
  const on = { chart: listen(chart), track: listen(track) };
  listen(document);
  Object.assign(chart, { clientWidth: 878, clientHeight: 250, getBoundingClientRect: () => ({ left: 0 }), setPointerCapture() {}, contains: () => false });
  Object.assign(track, { clientWidth: 800, clientHeight: 56, getBoundingClientRect: () => ({ left: 0 }), setPointerCapture() {} });
  mini.removeAttribute = key => { delete mini.attributes[key]; };
  for (const edge of mini.querySelectorAll('[data-edge]')) edge.firstElementChild = edge.querySelector('.grip');
  const tip = chart.querySelector('.ctip');
  Object.assign(tip, { offsetWidth: 80, offsetHeight: 40 });
  const ctx = { now: new Date(end).toISOString(), states: { history: { value: { columns: hm.toColumns(points) } } } };
  let pending = 0;
  initHistoryInput({ schedule: () => { pending++; } });
  Object.assign(HS, { desks: hm.DESK_IDS.slice(), preset: '1d', view: null, follow: true, measure: 'money', ...state });
  const frame = () => { pending = 0; historyChart(ctx); return [...HS.shown]; };
  const target = { closest: () => null };
  return { chart, tip, track, strip: on.track, frame, pending: () => pending,
    key(key, shiftKey = false) {
      const event = { key, shiftKey, target: chart, preventDefault() {} };
      on.chart.keydown(event);
      chart.onkeydown(event);
    },
    wheel(e, at) { const event = { deltaX: 0, deltaY: 0, deltaMode: 0, clientX: 464, timeStamp: at, target, prevented: false, preventDefault() { event.prevented = true; }, ...e }; on.chart.wheel(event); return event; },
    touch(type, id, x, at = 0, y = 120, hit = target) { on.chart[type]({ type, pointerId: id, pointerType: 'touch', clientX: x, clientY: y, button: 0, timeStamp: at, target: hit }); },
    hover(x) { chart.onpointermove({ clientX: x, target }); return tip.innerHTML; } };
}
const threeDays = () => Array.from({ length: 145 }, (_, i) => pt(iso(i * 30), { j: 10 + i, joe: 20, joel: 30 }));

test('History cancels stale overview input on a route, preset or hidden strip', t => {
  const h = historyInput(t, threeDays());
  h.frame();
  const event = { pointerId: 1, clientX: 600, target: h.track };
  for (const change of [() => readHistoryRoute('range=day&desk=j'), () => historyPreset('1d')]) {
    h.strip.pointerdown(event);
    h.strip.pointermove({ ...event, clientX: 450 });
    assert.ok(h.track.classList.contains('dragging'));
    change();
    assert.equal(h.track.classList.contains('dragging'), false);
    h.strip.pointermove({ ...event, clientX: 200 });
    assert.equal(HS.view, null);
    h.frame();
  }
  h.strip.pointerdown(event);
  h.track.clientWidth = 0;
  h.strip.pointermove({ ...event, clientX: 200 });
  h.strip.pointerup({ ...event, type: 'pointerup' });
  assert.equal(HS.view, null);
  assert.equal(h.pending(), 0);
});

test('JOED-145 input: redraws and hover preserve the keyboard window announcement until inspection resumes', t => {
  const h = historyInput(t, threeDays()), live = document.querySelector('#histLive');
  h.frame();
  document.activeElement = h.chart;
  h.key('Home');
  assert.match(live.textContent, /observed/);
  h.key('ArrowLeft', true);
  h.frame();
  const moved = live.textContent;
  assert.match(moved, /^Showing .* Vienna time$/);
  h.frame();
  assert.equal(live.textContent, moved);
  assert.equal(h.tip.classList.contains('on'), true, 'the focused crosshair still draws');
  h.key('ArrowRight');
  assert.match(live.textContent, /Vienna time\nJ €/);
  assert.equal(live.textContent.replaceAll('\n', ''), h.tip.textContent);
  assert.match(h.hover(464), /Vienna time/);
  assert.equal(live.textContent, '', 'pointer inspection alone is silent');
  h.key('+');
  h.frame();
  const zoomed = live.textContent;
  assert.match(zoomed, /^Showing .* Vienna time$/);
  assert.notEqual(zoomed, moved);
  assert.match(h.hover(480), /Vienna time/);
  assert.equal(live.textContent, zoomed);
  h.frame();
  assert.equal(live.textContent, zoomed, 'a window key also works with only pointer inspection active');
  h.wheel({ deltaX: -20 }, 0);
  h.frame();
  assert.equal(live.textContent, '', 'a wheel pan retires the previous window');
  h.key('0');
  h.key('Escape');
  h.frame();
  assert.equal(live.textContent, '', 'Escape cancels an announcement before the next draw');
});

test('JOED-145 input: a sideways wheel of one pixel into the past turns Follow off; small moves before a frame add up', t => {
  const h = historyInput(t, threeDays());
  const day = h.frame(), perPx = (day[1] - day[0]) / 800;
  assert.deepEqual([HS.follow, day[1]], [true, T0 + 72 * 3600e3]);
  const e = h.wheel({ deltaX: -1 }, 0);
  assert.ok(e.prevented, 'the chart takes the sideways wheel');
  assert.equal(HS.follow, false, 'one pixel into the past leaves Follow');
  let shown = h.frame();
  assert.ok(Math.abs(shown[1] - (day[1] - perPx)) < 1e-3 && Math.abs(shown[0] - (day[0] - perPx)) < 1e-3, 'and the window moved that pixel');
  // Ten quarter pixels between two frames, as a slow trackpad sends them.
  for (let i = 0; i < 10; i++) h.wheel({ deltaX: -0.25 }, 20 + i);
  assert.ok(h.pending() > 0);
  shown = h.frame();
  assert.ok(Math.abs(shown[1] - (day[1] - 3.5 * perPx)) < 1e-3, `ten quarter pixels add up: ${(day[1] - shown[1]) / perPx} px`);
  assert.ok(Math.abs(shown[1] - shown[0] - (day[1] - day[0])) < 1e-3, 'same width');
  // Back past the end: the window rests on the newest time and follows again.
  for (let i = 0; i < 3; i++) h.wheel({ deltaX: 2 }, 40 + i);
  h.frame();
  assert.deepEqual([HS.follow, HS.shown[1]], [true, day[1]]);
  // A plain vertical wheel right after the sideways ones belongs to the page.
  const page = h.wheel({ deltaY: 120 }, 60);
  assert.deepEqual([page.prevented, h.pending()], [false, 0], 'never taken, nothing to redraw');
});

test('JOED-161 pinch: spreading horizontally, vertically or diagonally halves the window around the same time', t => {
  const h = historyInput(t, threeDays());
  for (const [dx, dy] of [[50, 0], [0, 50], [30, 40]]) {
    historyPreset('1d');
    const start = h.frame(), mid = (start[0] + start[1]) / 2;
    h.touch('pointerdown', 1, 464 - dx, 1000, 120 - dy);
    h.touch('pointerdown', 2, 464 + dx, 1000, 120 + dy);
    h.touch('pointermove', 1, 464 - 2 * dx, 1010, 120 - 2 * dy);
    h.touch('pointermove', 2, 464 + 2 * dx, 1010, 120 + 2 * dy);
    const zoom = h.frame(), at = `${dx},${dy}`;
    assert.equal(zoom[1] - zoom[0], (start[1] - start[0]) / 2, `${at}: twice the finger distance halves the span`);
    assert.equal((zoom[0] + zoom[1]) / 2, mid, `${at}: the midpoint keeps its time`);
    assert.equal(HS.follow, false, `${at}: zooming into the middle parks the window`);
    // Moving both fingers sideways keeps the new scale and pans by that
    // distance on the zoomed chart, even while the fingers are vertical.
    h.touch('pointermove', 1, 484 - 2 * dx, 1020, 120 - 2 * dy);
    h.touch('pointermove', 2, 484 + 2 * dx, 1020, 120 + 2 * dy);
    const moved = h.frame();
    assert.equal(moved[1] - moved[0], zoom[1] - zoom[0], `${at}: translation keeps the span`);
    assert.equal(zoom[0] - moved[0], 20 / 800 * (zoom[1] - zoom[0]), `${at}: translation pans at the new scale`);
    h.touch('pointerup', 1, 484 - 2 * dx, 1040, 120 - 2 * dy);
    h.touch('pointerup', 2, 484 + 2 * dx, 1040, 120 + 2 * dy);
  }
});

test('JOED-145 input: when the last finger of a pinch lifts no gesture is left, so a mouse inspects again', t => {
  const h = historyInput(t, threeDays());
  const day = h.frame();
  assert.match(h.hover(464), /Vienna time/, 'a mouse inspects before');
  h.tip.innerHTML = '';
  for (const [first, last, ending] of [[1, 2, 'pointerup'], [2, 1, 'pointerup'], [1, 2, 'pointercancel']]) {
    historyPreset('1d'); h.frame();
    h.touch('pointerdown', 1, 300); h.touch('pointerdown', 2, 500);
    h.touch('pointermove', 1, 260); h.touch('pointermove', 2, 540);
    const pinched = h.frame();
    assert.ok(pinched[1] - pinched[0] < (day[1] - day[0]) * 0.9, 'the pinch zoomed in');
    h.touch(ending, first, 260, 400);
    assert.equal(h.hover(464), '', 'one finger still down: no tip');
    h.touch(ending, last, 540, 420);
    assert.match(h.hover(464), /Vienna time/, `${ending} of finger ${first}, then ${last}: a mouse inspects again`);
    h.tip.innerHTML = '';
    // The fingers are gone: a new single touch starts its own gesture.
    h.touch('pointerdown', 3, 400, 1000); h.touch('pointermove', 3, 470, 1010);
    h.frame();
    h.touch('pointerup', 3, 470, 1020);
    assert.match(h.hover(464), /Vienna time/, 'after a swipe as well');
    h.tip.innerHTML = '';
  }
});

// Every frame replaces the drawing under a finger, which ends the browser's
// own hold on it: a finger then lifted beyond the chart (a pinch spreads past
// its top and bottom) ended nowhere the chart could hear, and every later
// touch was ignored. The chart now holds each finger itself until it lifts.
test('JOED-154 input: the chart holds each finger until it lifts, so a gesture ending beyond the chart still ends', t => {
  const h = historyInput(t, threeDays()), held = [];
  h.chart.setPointerCapture = id => { held.push(id); };
  const day = h.frame();
  h.touch('pointerdown', 1, 300, 0, 60); h.touch('pointerdown', 2, 500, 0, 180);
  assert.deepEqual(held, [1, 2], 'both fingers of a pinch are held by the chart, not by the drawing under them');
  h.touch('pointermove', 1, 260, 10, 20); h.touch('pointermove', 2, 540, 10, 220);
  const zoomed = h.frame();
  assert.ok(zoomed[1] - zoomed[0] < day[1] - day[0], 'the pinch zoomed');
  // Held, both ends arrive at the chart wherever the fingers are.
  h.touch('pointerup', 1, 250, 20, -40); h.touch('pointerup', 2, 560, 20, 300);
  historyPreset('1d');
  const before = h.frame();
  h.touch('pointerdown', 3, 400, 1000);
  for (const [x, at] of [[430, 1010], [460, 1020], [470, 1030]]) h.touch('pointermove', 3, x, at);
  const after = h.frame();
  h.touch('pointerup', 3, 470, 1040);
  assert.deepEqual(held, [1, 2, 3], 'a later swipe is held as well');
  assert.ok(after[0] < before[0] && Math.abs(after[1] - after[0] - (before[1] - before[0])) < 1e-3, 'and pans, same width');
  // A touch on the status line (its Retry button) stays a plain tap.
  h.touch('pointerdown', 4, 400, 2000, 10, { closest: selector => (selector === '.hist-status' ? {} : null) });
  h.touch('pointerup', 4, 400, 2010, 10);
  assert.deepEqual(held, [1, 2, 3], 'the status line is never held');
});

// The y of a drawn path where it crosses x (its segments are straight).
function pathY(d, x) {
  const pts = [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(m => [Number(m[1]), Number(m[2])]);
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    if (ax <= x && bx >= x) return bx === ax ? ay : ay + (by - ay) * (x - ax) / (bx - ax);
  }
  return null;
}
const pathPoints = d => [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(m => [Number(m[1]), Number(m[2])]);
const svgRange = h => { const svg = h.el.querySelector(':scope > svg'); return [Number(svg.getAttribute('data-ylo')), Number(svg.getAttribute('data-yhi'))]; };

test('JOED-154 history: Change starts every desk at 0 at the left edge, on a zero line, and its tooltip names since when; Money draws the money', t => {
  const points = Array.from({ length: 121 }, (_, i) => pt(iso(i), { j: 5000 + i / 2, joe: 5100 - i / 4, joel: 4900 + (i % 10) }));
  // The left edge falls between two observations, 15 s after minute 30.
  const zoom = [T0 + 30 * 60000 + 15000, T0 + 90 * 60000];
  const h = historyPointer(t, points, { zoom, measure: 'change', width: 600 });
  const svg = h.el.querySelector(':scope > svg'), [lo, hi] = svgRange(h), zeroY = h.scale.Y(0);
  assert.deepEqual([svg.dataset.measure, svg.getAttribute('data-zero')], ['change', '1']);
  assert.ok(lo < 0 && hi > 0, `zero inside ${lo}…${hi}`);
  assert.ok(hi - lo >= Number(svg.getAttribute('data-base')) * 0.01 - 1e-9 && Number(svg.getAttribute('data-base')) > 4900, 'the ±0,5 % floor is of the money');
  for (const id of hm.DESK_IDS) {
    const y = pathY(h.el.querySelector(`path[stroke="var(--desk-${id})"]`).getAttribute('d'), h.scale.pad.l);
    assert.ok(Math.abs(y - zeroY) <= 0.1, `${id} starts at 0: ${y} vs ${zeroY}`);
  }
  assert.ok(h.el.querySelectorAll('line').some(l => l.getAttribute('stroke-width') === '1.2' && Math.abs(Number(l.getAttribute('y1')) - zeroY) <= 0.1), 'the zero line');
  assert.ok(h.el.querySelectorAll('text').some(n => n.textContent === '€\u00a00') && h.el.querySelectorAll('text').some(n => /^\+€/.test(n.textContent)), 'signed axis labels with € 0');
  assert.match(h.el.getAttribute('aria-label'), /^Each desk’s change since the start of the window, zoomed: /);
  // At minute 60: J 5030 − 5015,125, Joe 5085 − 5092,4375, Joel 4900 − 4900,25.
  const tip = h.hover(T0 + 60 * 60000);
  assert.match(tip, /Change since Wed 14.Oct, 12:30/);
  assert.match(tip, /J \+€.14,88 observed<br>Joe −€.7,44 observed<br>Joel −€.0,25 observed/);
  const money = historyPointer(t, points, { zoom, measure: 'money', width: 600 });
  assert.equal(money.el.querySelector(':scope > svg').getAttribute('data-zero'), null);
  assert.ok(svgRange(money)[0] >= 4800 && svgRange(money)[1] <= 5200, `Money draws euros as observed: ${svgRange(money)}`);
  assert.match(money.hover(T0 + 60 * 60000), /J €.5\.030,00 observed<br>Joe €.5\.085,00 observed<br>Joel €.4\.900,00 observed/);
  assert.doesNotMatch(money.hover(T0 + 60 * 60000), /Change since/);
});

test('JOED-154 history: in Change the classifier, bands, estimates and coverage notes stay exactly those of Money; only the numbers move', t => {
  const all = m => ({ j: 10 + m, joe: 20 + m, joel: 30 + m });
  const points = [0, 0.5, 1, 1.5, 2, 30, 30.5, 31].map(m => pt(iso(m), all(m)));
  const drawn = {};
  for (const measure of ['money', 'change']) {
    const h = historyPointer(t, points, { zoom: [T0, T0 + 31 * 60000], measure });
    drawn[measure] = { bands: h.el.querySelectorAll('[data-gap]').map(b => [b.getAttribute('x'), b.getAttribute('width')]), estimates: h.el.querySelectorAll('[data-estimate]').length, tip: h.hover(T0 + 16 * 60000), h };
  }
  assert.deepEqual(drawn.change.bands, drawn.money.bands, 'the same hatched stretch');
  assert.equal(drawn.change.estimates, drawn.money.estimates);
  assert.equal(drawn.change.estimates, 3);
  // Inside the outage J is estimated: 26 in money, 16 above its 10 at the left edge.
  assert.match(drawn.money.tip, /J €.26,00 estimated/);
  assert.match(drawn.change.tip, /J \+€.16,00 estimated/);
  // A window that starts inside the outage starts from an estimate, and says so.
  const inside = historyPointer(t, points, { zoom: [T0 + 10 * 60000, T0 + 31 * 60000], measure: 'change' }).hover(T0 + 31 * 60000);
  assert.match(inside, /J \+€.21,00 observed, from an estimated start<br>Joe \+€.21,00 observed, from an estimated start<br>Joel \+€.21,00 observed, from an estimated start/);
  assert.doesNotMatch(drawn.change.tip.replace(/estimated<br>/g, ''), /from an estimated start/, 'a start on observed data says nothing more');
  // Each dashed estimate is shifted with its desk: J's starts at the same height as J's line there.
  const h = drawn.change.h, j = pathPoints(h.el.querySelector('path[stroke="var(--desk-j)"]').getAttribute('d'));
  const firstEstimate = pathPoints(h.el.querySelectorAll('[data-estimate]')[0].getAttribute('d'))[0];
  assert.ok(j.some(([x, y]) => Math.abs(x - firstEstimate[0]) < 0.11 && Math.abs(y - firstEstimate[1]) < 0.11), 'the estimate leaves the line where it ends');
});

test('JOED-154 history: Auto re-fits as the window moves; Max holds everything kept, in both measures; Custom is exactly the reader’s', t => {
  t.after(() => { for (const measure of ['change', 'money']) historyAxis(measure).setAxisMode({ mode: 'auto' }); });
  const points = Array.from({ length: 241 }, (_, i) => pt(iso(i), { j: (5000 + 60 * Math.sin(i / 25)).toFixed(2), joe: (5000 + i / 3).toFixed(2), joel: (5000 - i / 6).toFixed(2) }));
  const windows = [[T0, T0 + 60 * 60000], [T0 + 70 * 60000, T0 + 100 * 60000], [T0 + 150 * 60000, T0 + 240 * 60000], [T0 + 200 * 60000, T0 + 215 * 60000]];
  const draw = (zoom, measure) => historyPointer(t, points, { zoom, measure, width: 600 });
  for (const measure of ['money', 'change']) {
    historyAxis(measure).setAxisMode({ mode: 'auto' });
    const auto = windows.map(w => svgRange(draw(w, measure)));
    assert.ok(new Set(auto.map(String)).size > 1, `${measure}: Auto re-fits to each window: ${JSON.stringify(auto)}`);
    assert.equal(draw(windows[0], measure).el.querySelector(':scope > svg').getAttribute('data-axis'), 'auto');
    historyAxis(measure).setAxisMode({ mode: 'max' });
    const max = windows.map(w => draw(w, measure)), first = svgRange(max[0]);
    for (const h of max) {
      assert.deepEqual(svgRange(h), first, `${measure}: Max never rescales`);
      assert.equal(h.el.querySelector(':scope > svg').getAttribute('data-axis'), 'max');
      assert.match(h.el.getAttribute('aria-label'), /; vertical axis fixed to all kept history\. Showing J, Joe, Joel\.$/);
      // Nothing is cut: every drawn point inside the plot lies inside the axis.
      for (const id of hm.DESK_IDS) for (const [x, y] of pathPoints(h.el.querySelector(`path[stroke="var(--desk-${id})"]`).getAttribute('d'))) {
        if (x >= h.scale.pad.l && x <= h.scale.pad.l + h.scale.pw) assert.ok(y >= h.scale.pad.t - 0.1 && y <= h.scale.pad.t + h.scale.ph + 0.1, `${measure} ${id}: ${y} inside the plot`);
      }
    }
    if (measure === 'change') assert.ok(first[0] < 0 && first[1] > 0, 'Change Max holds the largest fall and rise, around zero');
    else assert.ok(first[0] <= 4960 && first[1] >= 5080, `Money Max holds every kept value: ${first}`);
  }
  const custom = historyAxis('change').setAxisMode({ mode: 'custom', min: '-5', max: '5' });
  assert.equal(custom.ok, true);
  const h = draw(windows[2], 'change');
  assert.deepEqual(svgRange(h), [-5, 5]);
  assert.deepEqual([h.el.querySelector(':scope > svg').getAttribute('data-axis'), h.el.querySelector(':scope > svg').getAttribute('data-zero')], ['custom', null]);
  assert.match(h.el.getAttribute('aria-label'), /; custom vertical axis from −€.5,00 to \+€.5,00\. Showing J, Joe, Joel\.$/);
  assert.ok(h.el.querySelectorAll('[data-axis-note]').some(n => /some values lie above it/.test(n.textContent)), 'the cut lines are named');
  assert.equal(svgRange(draw(windows[2], 'money'))[0] > 4000, true, 'Money keeps its own choice (Max here), Change its custom one');
});

test('JOED-154 history: the address names the preset, desks and measure; reading one shows its preset from the newest time', t => {
  const saved = { ...HS, desks: HS.desks.slice() };
  t.after(() => Object.assign(HS, saved));
  Object.assign(HS, { desks: hm.DESK_IDS.slice(), preset: '1w', view: [T0, T0 + 60000], follow: false, measure: 'change' });
  assert.equal(historyQuery(), 'range=week&desk=all&mode=change', 'a manual window keeps the preset it came from');
  readHistoryRoute(new URLSearchParams('range=day&desk=j,joel&mode=money'));
  assert.deepEqual([HS.preset, HS.view, HS.follow, HS.desks, HS.measure], ['1d', null, true, ['j', 'joel'], 'money']);
  assert.equal(historyQuery(), 'range=day&desk=j,joel&mode=money');
  readHistoryRoute('range=year&desk=j,bob&mode=live');
  assert.deepEqual([HS.preset, HS.desks, HS.measure], ['1d', ['j', 'joel'], 'money'], 'unreadable parts keep the choice');
  readHistoryRoute('desk=none');
  assert.equal(historyQuery(), 'range=day&desk=none&mode=money');
  readHistoryRoute('range=fit&desk=all&mode=change');
  assert.equal(historyQuery(), 'range=fit&desk=all&mode=change');
});

test('JOED-154 fix 3: a corrected bound is valid again: invalid, corrected, then Enter leaves both fields valid, the focused one included', t => {
  saveHistoryEnvironment(t);
  t.after(() => historyAxis('change').setAxisMode({ mode: 'auto' }));
  globalThis.document = htmlDocument(indexHtml);
  const on = new Map(), listen = (node, name) => { node.addEventListener = (type, fn) => on.set(`${name}:${type}`, fn); };
  const [ctl, axisSeg, form, min, max] = ['#histCtl', '#histAxis', '#histAxisForm', '#histAxisMin', '#histAxisMax'].map(id => document.querySelector(id));
  listen(ctl, 'ctl'); listen(axisSeg, 'axis'); listen(form, 'form'); listen(document, 'document');
  for (const field of [ctl, min, max]) field.focus = () => { document.activeElement = field; };
  Object.assign(HS, { measure: 'change' });
  initHistoryControls({ schedule: () => {} });
  historyAxis('change').setAxisMode({ mode: 'custom', min: -10, max: 10 });
  const submit = () => on.get('form:submit')({ preventDefault() {} });
  const state = () => [min, max].map(f => [f.getAttribute('aria-invalid'), f.getAttribute('aria-describedby')]);
  min.value = '4.950'; max.value = '30'; min.focus();
  submit();
  assert.deepEqual(state(), [['true', 'histAxisUnit histAxisError'], ['false', 'histAxisUnit']], 'the unreadable bottom is invalid and names the error');
  assert.match(document.querySelector('#histAxisError').textContent, /without grouping/);
  assert.equal(document.activeElement, min);
  min.value = '-12';
  submit();
  assert.deepEqual(state(), [['false', 'histAxisUnit'], ['false', 'histAxisUnit']], 'both valid again, the focused one included');
  assert.equal(document.querySelector('#histAxisError').textContent, '');
  assert.deepEqual(historyAxis('change').get(), { mode: 'custom', min: -12, max: 30 });
  assert.deepEqual([min.value, max.value], ['−12', '30'], 'the fields show the bounds as read');
  // A top that is not above the bottom marks the top only, and a new choice clears it.
  max.value = '-20'; max.focus();
  submit();
  assert.deepEqual(state(), [['false', 'histAxisUnit'], ['true', 'histAxisUnit histAxisError']]);
  on.get('axis:click')({ target: { closest: () => document.querySelector('#histAxis [data-axis="auto"]') } });
  assert.deepEqual(state(), [['false', 'histAxisUnit'], ['false', 'histAxisUnit']]);
});

test('Results: Summary and Curve end with the range picker and keep visual order in the tab sequence', () => {
  const css = readFileSync(new URL('../public/joe/app.css', import.meta.url), 'utf8');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => /hist-tools|hist-view|hist-follow|histDesks|histFollow|histMeasure|histRange/.test(selector));
  assert.ok(rules.length > 4);
  assert.deepEqual(rules.filter(([, , body]) => /(^|[\s;])order\s*:/.test(body)).map(([selector]) => selector.trim()), [], 'no rule reorders them');
  const doc = htmlDocument(indexHtml);
  const groups = selector => doc.querySelector(selector).children.filter(child => child.tagName)
    .map(child => child.id || child.getAttribute('class'));
  assert.deepEqual(groups('.res-tools'), ['deskSeg', 'step', 'periodSeg']);
  assert.deepEqual(groups('.hist-tools'), ['histDesks', 'hist-view', 'histRange']);
  assert.deepEqual(doc.querySelectorAll('.hist-view button').map(b => b.id || b.dataset.measure), ['histFollow', 'change', 'money']);
  assert.deepEqual(doc.querySelectorAll('[data-follow]').map(b => b.id), ['histFollow'], 'one toggle at every width');
  assert.equal(doc.querySelector('#histFollow').getAttribute('aria-describedby'), 'histFollowHelp');
});

test('history: basis breaks exclude older records and compare stays on observed, compatible points', () => {
  const points = [pt(iso(0), { j: 4000, joe: 5000 }, { j: 'j.old' }), pt(iso(1), { j: 5000, joe: 5000 }, { j: 'j.paper.v2' }),
    pt(iso(2), { j: 5010, joe: 4990 }, { j: 'j.paper.v2' })];
  const cols = hm.toColumns(points);
  const end = T0 + 10 * 60000;
  const all = hm.rangeWindow(cols, 'all', end);
  assert.equal(hm.latestCompatibleBasis(cols, 'j').start, 1);
  assert.deepEqual(hm.basisNotice(cols, ['j', 'joe'], all, end), ['j']);
  const compare = hm.sharedWindowCompare(cols, ['j', 'joe'], all, end);
  assert.equal(compare.ok, true);
  assert.equal(compare.startAt, iso(1));
  assert.deepEqual(compare.desks.map(d => Number(d.pct.toFixed(2))), [0.2, -0.2]);
  const pair = hm.toColumns([pt(iso(0), { j: 5000 }), pt(iso(1), { j: 5000 })]);
  assert.equal(hm.sharedWindowCompare(pair, ['j', 'joe'], hm.rangeWindow(pair, 'all', T0 + 60000), T0 + 60000).reason, 'incomplete-coverage');
  assert.equal(hm.sharedWindowCompare(cols, ['j'], all, end).reason, 'insufficient-selection');
  // Before the history arrives every desk is still chosen: there is just nothing to compare yet.
  const none = hm.toColumns([]);
  assert.equal(hm.sharedWindowCompare(none, ['j', 'joe', 'joel'], hm.rangeWindow(none, '1w', end), end).reason, 'insufficient-points');
  assert.equal(hm.sharedWindowCompare(none, ['j'], hm.rangeWindow(none, '1w', end), end).reason, 'insufficient-selection');
});

// The chart's points for a desk: the observed values it draws, by time.
const drawn = (cols, id, range, end) => new Map(hm.continuitySeries(cols, id, range, end).observed.filter(p => p.y !== null).map(p => [p.x, p.y]));

test('history: a zoom compares exactly the points the chart draws, never a record it leaves out', () => {
  // J changes its bookkeeping basis at 12:00; Joe never does. Every point is observed.
  const points = [];
  for (let m = 0; m <= 8 * 60; m += 5) {
    const t = Date.parse('2026-10-13T08:00:00.000Z') + m * 60000, before = t < Date.parse('2026-10-13T12:00:00.000Z');
    points.push(pt(new Date(t).toISOString(), { j: before ? 4000 + m / 5 : 5000 + m / 5, joe: 5000 - m / 10 }, { j: before ? 'j.paper.v1' : 'j.paper.v2', joe: 'joe.paper.v2' }));
  }
  const cols = hm.toColumns(points);
  const now = Date.parse('2026-10-13T16:30:00.000Z');
  // Zoomed wholly before J's change: the chart draws no J observation there,
  // so nothing about J is compared and the basis notice names J.
  const early = [Date.parse('2026-10-13T09:00:00.000Z'), Date.parse('2026-10-13T11:00:00.000Z')];
  const inView = ([a, b]) => [...drawn(cols, 'j', '1d', now).keys()].filter(x => x >= a && x <= b);
  assert.equal(inView(early).length, 0, 'the chart plots no J observation before the change');
  const before = hm.sharedWindowCompare(cols, ['j', 'joe'], early, now);
  assert.deepEqual([before.ok, before.reason], [false, 'incompatible-basis'], 'no J number from records the chart left out');
  assert.deepEqual(hm.basisNotice(cols, ['j', 'joe'], early, now), ['j']);
  // The same window without J compares Joe, whose records are all drawn.
  assert.equal(hm.sharedWindowCompare(cols, ['joe', 'joel'], early, now).ok, false, 'Joel has no records');
  // Zoomed across the change: the comparison starts at J's first drawn point
  // and its numbers are the chart's own points at both ends.
  for (const zoom of [[Date.parse('2026-10-13T11:00:00.000Z'), Date.parse('2026-10-13T13:00:00.000Z')], [Date.parse('2026-10-13T13:10:00.000Z'), Date.parse('2026-10-13T15:50:00.000Z')]]) {
    const result = hm.sharedWindowCompare(cols, ['j', 'joe'], zoom, now);
    assert.equal(result.ok, true);
    assert.ok(Date.parse(result.startAt) >= Date.parse('2026-10-13T12:00:00.000Z') && Date.parse(result.startAt) >= zoom[0] && Date.parse(result.endAt) <= zoom[1]);
    for (const d of result.desks) {
      const chart = drawn(cols, d.id, '1d', now);
      assert.deepEqual([d.start, d.end], [chart.get(Date.parse(result.startAt)), chart.get(Date.parse(result.endAt))], `${d.id} compares the chart's points`);
      assert.equal(d.pct, (d.end - d.start) / d.start * 100);
    }
    assert.deepEqual(hm.basisNotice(cols, ['j', 'joe'], zoom, now), zoom[0] < Date.parse('2026-10-13T12:00:00.000Z') ? ['j'] : []);
  }
});

test('history: compare uses exactly the chart window, anchored to the board time, not the last observation', () => {
  // Observations end on 14 Oct; the board's time is 17 Oct.
  const points = [];
  for (let m = 0; m < 3 * 24 * 60; m += 15) points.push(pt(new Date(Date.parse('2026-10-12T00:00:00.000Z') + m * 60000).toISOString(), { j: 5000 + m / 30, joe: 5000 - m / 60, joel: 5000 }));
  const cols = hm.toColumns(points);
  const now = Date.parse('2026-10-17T12:00:00.000Z');
  const day = hm.rangeWindow(cols, '1d', now);
  assert.deepEqual(day, [now - 864e5, now]);
  assert.deepEqual([hm.continuitySeries(cols, 'j', '1d', now).startAt, hm.continuitySeries(cols, 'j', '1d', now).endAt], day, 'chart and compare share the window');
  assert.equal(hm.continuitySeries(cols, 'j', '1d', now).observed.filter(p => p.y !== null).length, 0, 'the Day chart has no observed point');
  assert.deepEqual([hm.sharedWindowCompare(cols, ['j', 'joe'], day, now).ok, hm.sharedWindowCompare(cols, ['j', 'joe'], day, now).reason], [false, 'insufficient-points']);
  const week = hm.rangeWindow(cols, '1w', now);
  const compare = hm.sharedWindowCompare(cols, ['j', 'joe'], week, now);
  assert.equal(compare.ok, true);
  assert.ok(Date.parse(compare.startAt) >= week[0] && Date.parse(compare.endAt) <= week[1]);
  const zoom = [Date.parse('2026-10-13T00:00:00.000Z'), Date.parse('2026-10-13T06:00:00.000Z')];
  const zoomed = hm.sharedWindowCompare(cols, ['j', 'joe'], zoom, now);
  assert.deepEqual([zoomed.startAt, zoomed.endAt], ['2026-10-13T00:00:00.000Z', '2026-10-13T06:00:00.000Z'], 'a zoom narrows the comparison with the chart');
  const chart = drawn(cols, 'j', '1w', now);
  assert.deepEqual([zoomed.desks[0].start, zoomed.desks[0].end], [chart.get(zoom[0]), chart.get(zoom[1])], 'the zoomed numbers are the chart\'s points');
});

test('history: the real gap fixture keeps observed siblings and a null J gap', () => {
  const gap = read('failures/f-history-gap.json').payload;
  const end = Date.parse(gap.points.at(-1).t) + 1000;
  const cols = hm.toColumns(gap.points);
  const j = hm.continuitySeries(cols, 'j', 'all', end);
  const joe = hm.continuitySeries(cols, 'joe', 'all', end);
  assert.ok(j.observed.some(p => p.y === null));
  assert.ok(joe.observed.filter(p => p.y !== null).length >= j.observed.filter(p => p.y !== null).length);
});

test('history: session closes keep the last observed value per New York session, skipping weekends', () => {
  const points = [];
  for (const [day, hours] of [['2026-10-09', [14, 19]], ['2026-10-10', [15]], ['2026-10-12', [14, 18, 23]], ['2026-10-13', [3, 15]]]) {
    for (const h of hours) points.push({ t: `${day}T${String(h).padStart(2, '0')}:00:00.000Z`, desks: { j: { money: { totalPnl: { amount: String(h), currency: 'EUR' } } } }, totals: {} });
  }
  const closes = hm.sessionCloses(hm.toColumns(points), 'j', 'totalPnl', 9);
  assert.deepEqual(closes.map(c => [c.day, c.v]), [['2026-10-09', 19], ['2026-10-12', 3], ['2026-10-13', 15]], 'a 03:00 UTC point still belongs to the previous New York day');
  assert.deepEqual(hm.intraday(hm.toColumns(valid.history.points), 'dayPnl', '2026-10-14T13:30:00.000Z', '2026-10-14T20:00:00.000Z').map(p => p.v), [0, -1]);
});

test('charts: money axes span at least 1 % of their base; result axes include zero', () => {
  for (const [lo, hi, base] of [[4998, 5003, 5000], [14990, 15004, 15000], [4000, 6000, 5000], [5000, 5000, 5000]]) {
    const a = axis(lo, hi, 5, base);
    assert.ok(a.hi - a.lo >= base * 0.01 - 1e-9, `${lo}-${hi}`);
    assert.ok(a.lo <= lo && a.hi >= hi);
  }
  for (const [lo, hi] of [[1, 5], [-4, -1], [-2, 3]]) { const a = axis(lo, hi, 3, 0, true); assert.ok(a.lo <= 0 && a.hi >= 0); }
});

test('desk changes: state, action, learning and issues; the first snapshot is the baseline', () => {
  const desk = { id: 'j', state: 'working', action: 'Holding', learning: { status: 'iterating', headline: 'Smaller first position', detail: 'Half size', iteration: 18 } };
  const fields = { state: 'sit-out', action: 'Watching', learning: '', issues: '' };
  const events = diffDesk(fields, desk, '2026-10-14T17:42:22.000Z', 'paper');
  assert.deepEqual(events.map(e => e.kind), ['state', 'learning']);
  assert.equal(events[0].summary, 'Now working: Holding');
  assert.equal(learningLine(desk.learning), 'Smaller first position · Half size · round 18');
  const store = new Map();
  const memory = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const observed = createObservedEvents(memory);
  observed.observe({ generatedAt: '2026-10-14T17:42:22.000Z', source: { label: 'paper' }, desks: [desk] });
  assert.equal(observed.recent().length, 0);
  observed.observe({ generatedAt: '2026-10-14T17:42:52.000Z', source: { label: 'paper' }, desks: [{ ...desk, action: 'Sold' }] });
  assert.deepEqual(observed.recent().map(e => e.summary), ['Sold']);
  const throwing = { getItem() { throw new Error('unavailable'); }, setItem() { throw new Error('unavailable'); } };
  assert.doesNotThrow(() => createObservedEvents(throwing).observe({ generatedAt: '2026-10-14T17:42:22.000Z', desks: [desk] }));
});

test('results: period labels use plain words; no YTD or week-number shorthand', () => {
  const today = '2026-10-14';
  assert.equal(periodOf('week', today, today).lab, 'This week · 12–18 Oct');
  assert.equal(periodOf('ytd', today, today).lab, 'This year · since 1 Jan');
  assert.equal(periodOf('day', '2026-10-13', today).lab, 'Yesterday · Tue 13 Oct');
  assert.equal(periodOf('month', '2026-09-30', today).lab, 'Last month · September');
  // Before the server's clock is known Results still has a date to label: this browser's.
  assert.equal(resultsToday('2026-10-14T22:30:00.000Z'), '2026-10-15', 'the server clock, as a Vienna date');
  assert.match(resultsToday(null), /^\d{4}-\d{2}-\d{2}$/, 'no clock: no throw, a date to label');
  assert.equal(periodOf('week', resultsToday(null), resultsToday(null)).lab.startsWith('This week · '), true);
});

test('terms: every entry has a plain label, a meaning and the trade term', () => {
  for (const [key, [label, meaning, also]] of Object.entries(TERMS)) {
    assert.ok(label && meaning && also, key);
    assert.doesNotMatch(label, /\b(P&L|IB|HALT|KEEP|NAV|FIFO|Gateway)\b/, key);
  }
});

test('browser budget: setup stays separate while boundary-crossing and live tasks keep the 125 ms guard', () => {
  assert.equal(REFERENCE_BUDGET.taskMs, 50);
  assert.equal(CI_GUARD.taskMs, 125);
  assert.equal(CI_GUARD.patchMs / REFERENCE_BUDGET.patchMs, 2.5);
  assert.equal(CI_GUARD.historyMs / REFERENCE_BUDGET.historyMs, 2.5);
  const tasks = [{ startTime: 0, duration: 90 }, { startTime: 90, duration: 132 },
    { startTime: 260, duration: 132 }, { startTime: 450, duration: 125 }, { startTime: 650, duration: 60 }];
  const windows = [{ name: 'desk updates', start: 100, end: 250 }, { name: 'history setup', start: 250, end: 400 },
    { name: 'history updates', start: 400, end: 650 }];
  const worker = { reason: 'history-worker', at: 455, ms: 600 };
  const render = { reason: 'data', at: 110, ms: 28 };
  const frame = { startTime: 90, duration: 140, scripts: [{ invoker: 'Window.requestAnimationFrame', forcedStyleAndLayoutDuration: 100 }] };
  const details = attributeBudgetTasks({ tasks, frames: [frame] }, [worker, render], windows);
  assert.deepEqual(details.map(t => t.phases), [[], ['desk updates'], ['history setup'], ['history updates'], []]);
  assert.deepEqual(details.filter(t => t.phases.some(p => p.endsWith('updates'))).filter(t => t.duration >= CI_GUARD.taskMs).map(t => t.duration), [132, 125]);
  assert.deepEqual(details[1].events, [render], '600 ms in the worker is not a 600 ms task on the page');
  assert.deepEqual(details[3].events, [worker], 'the worker reply is attributed at receipt time');
  assert.deepEqual(details[1].frames, [frame], 'style/layout evidence is retained beside the task');
  assert.deepEqual(details[3].frames, []);
});

test('browser budget: every timing-only combination gets one final re-measure, with no condition mutation', () => {
  const keys = ['patchBudget', 'historyBudget', 'renderBudget', 'taskBudget'];
  const clean = Object.freeze(Object.fromEntries(keys.map(key => [key, true])));
  for (let mask = 1; mask < 1 << keys.length; mask++) {
    const first = Object.freeze(Object.fromEntries(keys.map((key, i) => [key, !(mask & 1 << i)])));
    assert.deepEqual(decideTaskGuard(first, null, CI_GUARD), { ok: false, remeasure: true, remeasured: false, attempts: 1 });
    assert.deepEqual(decideTaskGuard(first, clean, CI_GUARD), { ok: true, remeasure: false, remeasured: true, attempts: 2 });
    for (const second of [first, { ...clean, patchBudget: false }, { ...clean, worker: false }]) {
      assert.deepEqual(decideTaskGuard(first, second, CI_GUARD), { ok: false, remeasure: false, remeasured: true, attempts: 2 });
    }
    assert.equal(Object.values(first).filter(value => !value).length, mask.toString(2).replaceAll('0', '').length);
  }
  for (const second of [null, clean]) assert.deepEqual(decideTaskGuard(clean, second, CI_GUARD),
    { ok: true, remeasure: false, remeasured: false, attempts: 1 });
});

test('browser budget: any non-timing or unknown failure prevents a re-measure even with timing breaches', () => {
  for (const key of ['measured', 'worker', 'historyRead', 'historyWorkerDurations', 'noMainThreadHistory', 'drawn', 'deskPushes', 'historyPushes',
    'finite', 'redraws', 'historyReads', 'nearMaximum', 'notCompacted', 'accountWorker', 'accountReads', 'accountWorkerDurations', 'noMainThreadAccount', 'unknownBudget']) {
    for (const timingOK of [true, false]) {
      const first = { [key]: false, patchBudget: timingOK, historyBudget: timingOK, renderBudget: timingOK, taskBudget: timingOK };
      for (const second of [null, Object.fromEntries(Object.keys(first).map(key => [key, true]))]) {
        assert.deepEqual(decideTaskGuard(first, second, CI_GUARD), { ok: false, remeasure: false, remeasured: false, attempts: 1 }, key);
      }
    }
  }
});

test('browser budget: reference limits stay strict with no re-measure', () => {
  const keys = ['patchBudget', 'historyBudget', 'renderBudget', 'taskBudget'];
  for (let mask = 1; mask < 1 << keys.length; mask++) {
    const first = Object.fromEntries(keys.map((key, i) => [key, !(mask & 1 << i)]));
    for (const second of [null, Object.fromEntries(keys.map(key => [key, true]))]) {
      assert.deepEqual(decideTaskGuard(first, second, REFERENCE_BUDGET),
        { ok: false, remeasure: false, remeasured: false, attempts: 1 });
    }
  }
  assert.equal(REFERENCE_BUDGET.atMost, false);
  assert.equal(CI_GUARD.atMost, true);
});

// Exercise the exact runner with synthetic CDP replies, without a browser,
// servers or real time. Each load consumes one phase's scripted measurement.
async function simulatedBudget({ cold = [{}], live = [{}], viewports = ['390'], limits = CI_GUARD, probe, calibration, runSource = { host: 'quiet-fixture', chrome: 'HeadlessChrome fixture' }, summaryWriter = () => {}, traces = [], useDefaultWait = false, sampleLoad, waitForQuiet = async () => ({ waitedSeconds: 0, quiet: true, threshold: 13, startLoad1: 2 }) } = {}) {
  let phase, sample, reads, neutralReady = false;
  const loads = { cold: 0, live: 0 }, boards = [], checks = [], events = [], logs = [];
  const duration = (field, fallback) => Object.hasOwn(sample, field) ? sample[field] : fallback;
  const timings = (reason, count, ms) => {
    const start = phase === 'cold' ? 200 : reads === 2 ? 110 : 310;
    return Array.from({ length: count }, (_, i) => ({ reason, at: start + i * 20, ms: Array.isArray(ms) ? ms[i] : ms }));
  };
  const page = {
    async s(method, params) {
      if (method === 'Page.navigate') {
        assert.equal(params.url, 'about:blank');
        neutralReady = false;
        events.push('blank-navigation');
      }
      return { identifier: 'observer' };
    },
    async evaluate(source) {
      if (source.includes('tasks: window.__budgetTasks.snapshot()')) {
        const task = { startTime: phase === 'cold' ? 210 : 150, duration: sample.taskMs ?? 60, attribution: [] };
        return { timings: [...timings('history-worker', sample.historyReads ?? 3, duration('historyWorkerMs', 10)),
          ...timings('history', sample.historyRenders ?? 3, duration('historyMs', 10)),
          ...(sample.historyUpdates ?? [])],
          tasks: { tasks: sample.taskMs === null ? [] : [task], frames: [], hasFrames: false }, worker: sample.worker ?? true, lines: 3, end: 400,
          accountWorker: sample.accountWorker ?? true };
      }
      if (source.includes('timings.splice(0)')) {
        reads++;
        if (reads === 1) return { timings: sample.deskSetup ?? [], end: 100 };
        if (reads === 3) return { timings: sample.historySetup ?? [], end: 300 };
        assert.equal(reads, 2);
        // The Desk updates: their renders, and (JOED-156) one account worker read each.
        return { timings: [...timings('data', sample.pushes ?? 5, sample.patchMs ?? 10),
          ...timings('account-worker', sample.accountReads ?? sample.pushes ?? 5, duration('accountWorkerMs', 7)),
          ...timings('account-accept', sample.mainThreadAccount ?? 0, 30), ...(sample.deskUpdates ?? [])], end: 200 };
      }
      if (source.includes("filter(t => t.reason === 'history').length")) return { reads: 0, redraws: 0 };
      if (source.includes("filter(t => t.reason === 'account-worker').length")) return 0;
      assert.ok(source.includes('.click()') || source === 'window.__joedesk.refresh()' || source === 'window.__joedesk.refresh(); window.__joedesk.refreshAccount?.()', source);
    },
  };
  const context = { ...ratioGuard, CI_GUARD, runReferenceProbe: async receivedPage => {
    assert.equal(receivedPage, page);
    assert.equal(neutralReady, true, 'probe sees a ready neutral document');
    events.push('probe');
    const ms = events.filter(e => e === 'probe').length * 10;
    return { layoutMedianMs: ms * 0.4, jsMedianMs: ms * 0.6, medianMs: ms, minMs: ms - 1, maxMs: ms + 1, reps: 7 };
  }, captureReferenceProbe, decideTaskGuard, TIMING_GUARDS, observeBudgetTasks, attributeBudgetTasks, waitForQuietHost, budgetAttemptLine,
    assessBudgetCheck: (...args) => assessBudgetCheck(...args, { sampleLoadOwners: () => ['chrome', 'node'] }),
    console: { log: line => logs.push({ line, events: [...events] }) },
    max: list => list.length ? Math.max(...list) : NaN,
    VIEWPORTS: viewports.map(name => ({ name })), NOW: '2026-10-14T17:42:22.000Z', ACTOR: 'fixture',
    largeScenario: (now, points = 9000) => ({ snapshot: { seq: 1001 }, history: { receivedAt: now, points: Array(points) } }),
    accountScenario: (now, { largest } = {}) => ({ largest, short: { points: Array(largest ? 9057 : 841) }, daily: { days: Array(largest ? 2196 : 38) } }),
    wideSnapshot: (snapshot, when, seq, shift) => ({ when, seq, shift }), at: (base, seconds) => `${base}/${seconds}`,
    configure: async () => {}, go: async () => {}, settle: async () => {},
    waitFor: async (receivedPage, expression) => {
      if (expression.includes('about:blank')) {
        assert.equal(receivedPage, page);
        neutralReady = true;
        events.push('blank-ready');
      }
    },
    load: async (page, url, panel) => {
      phase = panel === 'desk' ? 'live' : 'cold';
      neutralReady = false;
      events.push(`measure-${phase}`);
      const samples = phase === 'live' ? live : cold;
      sample = samples[loads[phase]++];
      assert.ok(sample, `unexpected extra ${phase} attempt`);
      reads = 0;
    },
    fetch: async () => ({ json: async () => ({ points: Array(7209), sizeBytes: 6 * 1048576 }) }),
  };
  const execute = boardRunner.runInNewContext(context);
  try {
    await execute({ page, limits, runSource, traces, ...(probe ? { probe } : {}), ...(calibration ? { calibration } : {}),
      ...(!useDefaultWait ? { waitForQuiet: async () => {
        events.push('wait-start');
        const result = await waitForQuiet();
        events.push('wait-end');
        return result;
      } } : {}),
      sampleLoad: () => { events.push('sample-load'); return sampleLoad ? sampleLoad() : { sampledAt: `sample-${boards.length}`, loadavg: [1, 2, 3], cpuCount: 8, browserProcesses: 4 }; },
      newBoard: async ({ history, accountHistory }) => {
        const board = { history, accountHistory, url: `http://fixture/${boards.length}/`, pushes: [], setNow() {},
          async push(payload) { this.pushes.push(payload); return { status: 200 }; } };
        boards.push(board);
        return board;
      },
      check: (ac, name, ok, detail) => checks.push({ name, ok, detail }),
    });
  } finally {
    ratioGuard.reportCalibration(calibration ?? ratioGuard.PROBE_CALIBRATION, traces, summaryWriter, { phase: 'P3', zone: process.env.TZ ?? 'UTC' });
  }
  return { traces, checks, loads, boards, events, logs };
}

test('browser budget: cold and live re-measure on fresh boards, retaining both attributed rows and table attempts', async () => {
  const { traces, checks, loads, boards } = await simulatedBudget({ cold: [{ taskMs: 129, historyMs: 126 }, {}], live: [{ taskMs: 155, patchMs: 44.5, historyMs: 126 }, {}] });
  assert.deepEqual(loads, { cold: 2, live: 2 });
  assert.equal(boards.length, 4);
  assert.deepEqual(boards[0].history, boards[1].history);
  assert.deepEqual(boards[2].history, boards[3].history);
  assert.deepEqual(boards[2].pushes, boards[3].pushes, 'same sequence, times and workload on the fresh live board');
  assert.equal(boards[2].pushes.length, 9, 'one setup push, five Desk updates, three History updates');
  assert.ok(checks.every(c => c.ok));
  assert.equal(traces.length, 4);
  assert.ok(traces.every(r => r.attempts === 2 && r.remeasured));
  assert.deepEqual(Array.from(traces, r => r.attempt), [1, 2, 1, 2]);
  assert.deepEqual(Array.from(traces, r => r.machineLoad.sampledAt), ['sample-0', 'sample-1', 'sample-2', 'sample-3']);
  assert.match(budgetTable(traces, CI_GUARD), /sample-0.*1\.00 \/ 2\.00 \/ 3\.00.*8.*4/);
  for (const [index, duration, phase] of [[0, 129, 'cold history'], [2, 155, 'desk updates']]) {
    assert.equal(traces[index].offendingTasks[0].duration, duration);
    assert.ok(traces[index].offendingTasks[0].phases.includes(phase));
    assert.ok(traces[index].offendingTasks[0].events.length > 0);
  }
  const guards = checks.filter(c => Object.keys(c.detail.conditions).some(key => TIMING_GUARDS.includes(key)));
  assert.equal(guards.length, 4);
  assert.ok(guards.every(c => c.name.includes('; re-measured once after a breach)') && c.detail.attemptRows.length === 2));
  const table = budgetTable(traces, CI_GUARD);
  assert.match(table, /Attempt/);
  assert.equal(table.match(/1\/2 \(re-measured\)/g).length, 2);
  assert.equal(table.match(/2\/2 \(re-measured\)/g).length, 2);
});

test('JOED-156 browser budget: the live boards carry the largest account history, read by its worker on every Desk update', async () => {
  const { checks, boards, loads } = await simulatedBudget();
  const liveBoards = boards.filter(b => b.history.points.length === 7200);
  assert.ok(liveBoards.length >= 1 && liveBoards.every(b => b.accountHistory?.largest === true && b.accountHistory.short.points.length === 9057));
  assert.ok(boards.filter(b => b.history.points.length === 9000).every(b => b.accountHistory === undefined), 'the cold History read stays as it was');
  const account = checks.find(c => c.name.includes('whole account'));
  assert.ok(account?.ok && /9057 snapshots, 2196 closes/.test(account.name), account?.name);
  for (const sample of [{ accountWorker: false }, { accountReads: 4 }, { mainThreadAccount: 1 }]) {
    const failed = await simulatedBudget({ live: [sample, sample] });
    assert.ok(failed.checks.some(c => !c.ok && c.name.includes('whole account')), JSON.stringify(sample));
    assert.equal(failed.loads.live, 1, 'not a timing breach: no re-measure');
  }
  assert.deepEqual(loads, { cold: 1, live: 1 });
});

const boardWidths = ['1440', '1024', '390'];
async function boardAtAllWidths({ cold = {}, live = {} } = {}) {
  const run = await simulatedBudget({ viewports: boardWidths, cold: boardWidths.map(() => cold), live: boardWidths.map(() => live) });
  assert.equal(run.checks.length, 27);
  assert.deepEqual(run.traces.map(r => [r.viewport, r.phase, r.attempt]),
    ['cold 9000 points', 'live'].flatMap(phase => boardWidths.map(width => [width, phase, 1])));
  assert.equal(run.events.includes('wait-start'), false);
  return run;
}

function assertBoardWorkerFailures(run, phase, worker, condition) {
  const failures = run.checks.filter(c => !c.ok);
  const name = phase === 'cold' ? '9000-point' : worker === 'history' ? 'history is read and validated in the worker' : 'whole account';
  assert.deepEqual(failures.map(c => [c.detail.viewport, ...c.detail.failed]), boardWidths.map(width => [width, condition]),
    `${run.checks.length - failures.length}/27 passed for ${phase} ${worker}`);
  for (const { name: label, detail } of failures) {
    assert.ok(label.includes(name));
    assert.equal(detail.inconclusive, false);
    assert.equal(detail.conditions[condition], false);
    if (phase === 'live') {
      assert.equal(detail.mainThreadHistory, Number(condition === 'noMainThreadHistory'));
      assert.equal(detail.mainThreadAccount, Number(condition === 'noMainThreadAccount'));
    }
  }
}

for (const phase of ['cold', 'live']) test(`browser budget: ${phase} History rejects negative worker durations at every width`, async () => {
  const run = await boardAtAllWidths({ [phase]: { historyWorkerMs: -5 } });
  assertBoardWorkerFailures(run, phase, 'history', 'historyWorkerDurations');
  assert.doesNotMatch(budgetTable(run.traces, CI_GUARD), /-5\.0|NaN|undefined/);
});

test('browser budget: one non-finite Account duration among five reads fails at every width', async () => {
  const run = await boardAtAllWidths({ live: { accountWorkerMs: [7, 7, NaN, 7, 7] } });
  assertBoardWorkerFailures(run, 'live', 'account', 'accountWorkerDurations');
});

test('browser budget: a larger valid maximum cannot mask a bad worker duration', async () => {
  for (const ms of [-1, NaN, Infinity, -Infinity, undefined, null, '1', false]) {
    for (const [phase, worker, field] of [['cold', 'history', 'workerRead'], ['live', 'history', 'workerWorst'], ['live', 'account', 'accountWorst']]) {
      const sample = worker === 'history' ? { historyWorkerMs: [0, ms, 12] } : { accountWorkerMs: [7, 0, ms, 12, 7] };
      const run = await simulatedBudget({ [phase]: [sample] });
      const failed = run.checks.filter(c => !c.ok);
      assert.deepEqual(failed.map(c => [...c.detail.failed]), [[`${worker}WorkerDurations`]]);
      assert.equal(failed[0].detail[field], 12);
      assert.deepEqual(run.loads, { cold: 1, live: 1 });
    }
  }
});

test('browser budget: worker timestamp failures survive a valid maximum and an empty task list', async () => {
  // The simulator appends historyUpdates to both cold and live snapshots.
  for (const stamp of [{}, { at: -2 }, { at: NaN }, { at: Infinity }, { at: -Infinity }, { at: null }, { at: '150' }, { at: false }]) {
    const history = { historyWorkerMs: 12, historyUpdates: [{ reason: 'history-worker', ms: 7, ...stamp }], taskMs: null };
    const account = { accountWorkerMs: 12, deskUpdates: [{ reason: 'account-worker', ms: 7, ...stamp }], taskMs: null };
    for (const [phase, worker, sample, field] of [
      ['cold', 'history', { ...history, historyReads: 1 }, 'workerRead'],
      ['live', 'history', { ...history, historyReads: 2 }, 'workerWorst'],
      ['live', 'account', { ...account, accountReads: 4 }, 'accountWorst'],
    ]) {
      const run = await boardAtAllWidths({ [phase]: sample });
      assertBoardWorkerFailures(run, phase, worker, `${worker}WorkerTimestamps`);
      for (const { detail } of run.checks.filter(c => !c.ok)) {
        assert.equal(detail[field], 12);
        assert.equal(detail.longTaskDetails.length, 0);
        if (phase === 'live') assert.deepEqual([detail.workerReads, detail.accountReads], [3, 5]);
      }
    }
  }
});

for (const [slice, at] of [['deskSetup', 50], ['deskUpdates', 150], ['historySetup', 250], ['historyUpdates', 350]]) {
  for (const worker of ['history', 'account']) test(`browser budget: ${slice} rejects ${worker}-accept at every width`, async () => {
    const run = await boardAtAllWidths({ live: { [slice]: [{ reason: `${worker}-accept`, at, ms: 1 }] } });
    assertBoardWorkerFailures(run, 'live', worker, worker === 'history' ? 'noMainThreadHistory' : 'noMainThreadAccount');
  });
  test(`browser budget: ${slice} validates each worker receipt at every width`, async () => {
    for (const worker of ['history', 'account']) {
      const run = await boardAtAllWidths({ live: { [slice]: [{ reason: `${worker}-worker`, at, ms: -1 }] } });
      assertBoardWorkerFailures(run, 'live', worker, `${worker}WorkerDurations`);
    }
  });
  test(`browser budget: worker timestamp must belong to ${slice} for both feeds at every width`, async () => {
    for (const worker of ['history', 'account']) {
      for (const timestamp of [String(at), null, at - 100, at + 100]) {
        const run = await boardAtAllWidths({ live: { [slice]: [{ reason: `${worker}-worker`, at: timestamp, ms: 7 }] } });
        assertBoardWorkerFailures(run, 'live', worker, `${worker}WorkerTimestamps`);
      }
    }
  });
}

test('browser budget: worker timestamp failures identify both feeds at the affected width', async () => {
  const misplaced = { taskMs: 120,
    accountReads: 4, deskUpdates: [{ reason: 'account-worker', at: 250, ms: 7 }],
    historyReads: 2, historyUpdates: [{ reason: 'history-worker', at: 150, ms: 7 }] };
  const run = await simulatedBudget({ viewports: boardWidths, cold: [{}, {}, {}], live: [{}, misplaced, {}] });
  assert.equal(run.checks.length, 27);
  assert.deepEqual(run.checks.filter(c => !c.ok).map(c => [c.detail.viewport, ...c.detail.failed]),
    [['1024', 'historyWorkerTimestamps'], ['1024', 'accountWorkerTimestamps']]);
  assert.equal(run.events.includes('wait-start'), false);
  // Only the two valid Desk receipts belong to the 150–270 ms task.
  const row = run.traces.find(r => r.phase === 'live' && r.viewport === '1024');
  const workers = row.longTaskDetails[0].events.filter(t => t.reason.endsWith('-worker'));
  assert.deepEqual(workers.map(t => [t.reason, t.at]), [['account-worker', 150], ['account-worker', 170]]);
});

test('browser budget: worker timestamp checks allow both ends of each slice and unordered cold arrivals from zero onwards', async () => {
  const receipts = (...times) => times.flatMap(at => ['history-worker', 'account-worker'].map(reason => ({ reason, at, ms: 600 })));
  const live = { deskSetup: receipts(0, 100), deskUpdates: receipts(100, 200),
    historySetup: receipts(200, 300), historyUpdates: receipts(300, 400) };
  const cold = { historyReads: 0, historyUpdates: [0, 10000, 0].map(at => ({ reason: 'history-worker', at, ms: 600 })) };
  const run = await boardAtAllWidths({ cold, live });
  assert.ok(run.checks.every(c => c.ok && !c.detail.inconclusive));
  for (const row of run.traces.filter(r => r.phase === 'live')) {
    assert.deepEqual([row.workerReads, row.accountReads, row.workerWorst, row.accountWorst], [7, 7, 600, 600]);
    // The 150–210 ms task sees the receipts on both sides of the 200 ms cut.
    assert.deepEqual(row.longTaskDetails[0].events.filter(t => t.ms === 600), receipts(200, 200));
  }
});

test('browser budget: worker timestamp failure blocks a patch retry and remains final after a timing-only breach', async () => {
  const bad = { accountReads: 4, deskUpdates: [{ reason: 'account-worker', ms: 7 }] };
  const timing = { patchMs: 44.5 };
  for (const [live, waits, failures] of [
    [[{ ...timing, ...bad }, {}], 0, ['patchBudget', 'accountWorkerTimestamps']],
    [[timing, bad], 1, ['accountWorkerTimestamps']],
    [[timing, {}], 1, []],
  ]) {
    const run = await simulatedBudget({ live });
    assert.equal(run.checks.length, 9);
    assert.deepEqual(run.checks.filter(c => !c.ok).flatMap(c => c.detail.failed), failures);
    assert.equal(run.events.filter(e => e === 'wait-start').length, waits);
    assert.equal(run.loads.live, 1 + waits);
    const patch = run.checks.find(c => 'patchBudget' in c.detail.conditions);
    assert.deepEqual(Array.from(patch.detail.measurements, m => m.patchMs), waits ? [44.5, 10] : [44.5]);
  }
});

test('browser budget: zero worker time and data-accept pass while setup stays outside measured work', async () => {
  const setup = at => ['history-worker', 'account-worker', 'data', 'history'].map(reason => ({ reason, at, ms: 600 }));
  const live = { deskSetup: setup(50), historySetup: setup(250), historyWorkerMs: 0, accountWorkerMs: 0,
    deskUpdates: [{ reason: 'data-accept', at: 150, ms: 600 }], historyUpdates: [{ reason: 'account-worker', at: 350, ms: 600 }] };
  const clean = await boardAtAllWidths({ cold: { historyWorkerMs: 0 }, live });
  assert.ok(clean.checks.every(c => c.ok && !c.detail.inconclusive));
  for (const row of clean.traces) {
    if (row.phase !== 'live') assert.equal(row.workerRead, 0);
    else {
      assert.deepEqual([row.workerReads, row.workerWorst, row.accountReads, row.accountWorst], [3, 0, 5, 0]);
      assert.deepEqual([row.deskRenders, row.deskWorst, row.historyRenders, row.historyRedraws, row.historyWorst], [5, 10, 3, 3, 10]);
    }
  }
  for (const [worker, reads] of [['history', 2], ['account', 4]]) {
    const short = await boardAtAllWidths({ live: { ...live, [`${worker}Reads`]: reads } });
    assertBoardWorkerFailures(short, 'live', worker, `${worker}Reads`);
  }
  const short = await simulatedBudget({ live: [{ ...live, accountReads: 5, pushes: 4, historyRenders: 2 }] });
  assert.deepEqual(short.checks.filter(c => !c.ok).map(c => [...c.detail.failed]),
    [['deskPushes', 'historyPushes'], ['redraws']]);
});

test('browser budget: busy attempts keep invalid worker evidence final even beside timing breaches', async () => {
  const busy = { calibration: ratioCalibration(), probe: ratioProbe(40), sampleLoad: () => ({ loadavg: [51] }),
    waitForQuiet: async () => ({ waitedSeconds: 300, quiet: false, threshold: 3, endLoad1: 51 }) };
  const timing = { patchMs: 84.4, taskMs: 223 };
  const control = await simulatedBudget({ ...busy, cold: [timing, {}], live: [timing, {}] });
  assert.deepEqual(control.loads, { cold: 2, live: 2 });
  assert.ok(control.checks.every(c => c.ok && !c.detail.inconclusive));
  for (const [phase, sample, condition] of [
    ['cold', { historyWorkerMs: [10, 'invalid-duration', 10] }, 'historyWorkerDurations'],
    ['live', { historyWorkerMs: [10, 'invalid-duration', 10] }, 'historyWorkerDurations'],
    ['live', { accountWorkerMs: [7, 7, 'invalid-duration', 7, 7] }, 'accountWorkerDurations'],
    // Both numeric strings would coerce to times inside the offending task.
    ['cold', { historyUpdates: [{ reason: 'history-worker', at: '230e0', ms: 7 }] }, 'historyWorkerTimestamps'],
    ['live', { historyUpdates: [{ reason: 'history-worker', at: 150, ms: 7 }] }, 'historyWorkerTimestamps'],
    ['live', { deskUpdates: [{ reason: 'account-worker', at: '170e0', ms: 7 }] }, 'accountWorkerTimestamps'],
    ['live', { deskSetup: [{ reason: 'history-accept', at: 50, ms: 1 }] }, 'noMainThreadHistory'],
    ['live', { historySetup: [{ reason: 'history-accept', at: 250, ms: 1 }] }, 'noMainThreadHistory'],
    ['live', { historySetup: [{ reason: 'account-accept', at: 250, ms: 1 }] }, 'noMainThreadAccount'],
  ]) {
    const mixed = { ...timing, ...sample };
    for (const retry of [false, true]) {
      const run = await simulatedBudget({ ...busy, [phase]: retry ? [timing, mixed] : [mixed, {}] });
      const failed = run.checks.find(c => c.detail.failed.includes(condition));
      assert.ok(failed && !failed.ok && !failed.detail.inconclusive && failed.detail.hostTooSlowToJudge);
      assert.equal(run.loads[phase], retry ? 2 : 1);
      assert.equal(run.events.filter(e => e === 'wait-start').length, retry ? 1 : 0);
      assert.equal(run.events.filter(e => e === 'sample-load').length, retry ? 3 : 2);
      const task = run.checks.find(c => c.detail.failed.includes('taskBudget'));
      assert.equal(task.detail.inconclusive, retry);
      assert.equal(task.ok, retry);
      assert.equal(JSON.stringify(run.checks).includes('invalid-duration'), false);
      assert.doesNotMatch(JSON.stringify([run.checks, run.traces, run.logs]), /230e0|170e0/);
      if (condition.endsWith('Durations')) {
        const reason = condition === 'historyWorkerDurations' ? 'history-worker' : 'account-worker';
        assert.ok(failed.detail.offendingTasks[0].events.some(t => t.reason === reason && t.ms === null));
      }
    }
  }
});

test('browser budget: runBudget stops after reproduced breaches and does not retry other failed checks', async () => {
  for (const sample of [{ patchMs: 44.5 }, { historyMs: 126 }, { taskMs: 129 }, { taskMs: 155, patchMs: 44.5 },
    { taskMs: 129, historyMs: 126 }, { taskMs: 155, patchMs: 44.5, worker: false }, { taskMs: 129, pushes: 4 }]) {
    const reproduced = sample.worker === undefined && sample.pushes === undefined;
    const { checks, loads } = await simulatedBudget({ live: [sample, sample] });
    assert.equal(loads.live, reproduced ? 2 : 1);
    assert.ok(checks.some(c => !c.ok));
    assert.ok(checks.filter(c => c.name.includes('live pushes')).every(c => c.detail.remeasured === reproduced));
  }
});

test('browser budget: timing-only breaches can clear once; any second measurement failure remains final', async () => {
  for (const sample of [{ patchMs: 44.5 }, { historyMs: 126 }, { taskMs: 155, patchMs: 44.5 }]) {
    const clean = await simulatedBudget({ live: [sample, {}] });
    assert.equal(clean.loads.live, 2);
    assert.ok(clean.checks.every(c => c.ok));
    for (const second of [{ worker: false }, { pushes: 4 }, { historyMs: 126 }]) {
      const failed = await simulatedBudget({ live: [sample, second] });
      assert.equal(failed.loads.live, 2);
      assert.ok(failed.checks.some(c => !c.ok));
    }
  }
  const cold = await simulatedBudget({ cold: [{ historyMs: 126 }, {}] });
  assert.equal(cold.loads.cold, 2);
  assert.ok(cold.checks.every(c => c.ok));
});

test('browser budget: reproduced patch/task breaches print both measurements before long attribution is truncated', async () => {
  const { checks } = await simulatedBudget({ live: [{ patchMs: 44.5, taskMs: 155 }, { patchMs: 42, taskMs: 140 }] });
  const failures = checks.filter(c => !c.ok);
  assert.equal(failures.length, 2);
  const messages = [], original = console.error;
  console.error = message => messages.push(message);
  try {
    const gate = createGate('unused');
    for (const c of failures) {
      assert.match(c.name, /; re-measured once after a breach\)/);
      assert.equal(c.detail.attemptRows.length, 2);
      // The real gate truncates JSON detail to 2400 characters. Simulate a
      // busy trace to ensure the concise measurements survive that boundary.
      gate.check('budget', c.name, c.ok, { ...c.detail, offendingTasks: [{ attribution: 'x'.repeat(4000) }] });
    }
  } finally { console.error = original; }
  assert.equal(messages.length, 2);
  for (const message of messages) {
    const measurements = JSON.parse(message.match(/"measurements":(\[.*?\])/)[1]);
    assert.deepEqual(measurements.map(({ attempt, patchMs, historyMs, taskMs }) => ({ attempt, patchMs, historyMs, taskMs })),
      [{ attempt: 1, patchMs: 44.5, historyMs: 10, taskMs: 155 }, { attempt: 2, patchMs: 42, historyMs: 10, taskMs: 140 }]);
  }
});

test('JOED-186 (b): every Board and Results width/phase attempt, including re-measures and reference runs, carries a fresh finite probe', async () => {
  const viewports = ['390', '1024', '1440'];
  for (const limits of [CI_GUARD, REFERENCE_BUDGET]) {
    const samples = limits === CI_GUARD ? [{ taskMs: 130 }, {}, {}, { taskMs: 130 }, {}] : [{}, {}, {}];
    const board = await simulatedBudget({ cold: samples, live: samples, viewports, limits });
    const results = await simulatedResultsBudget({ samples: limits === CI_GUARD
      ? { 390: [{ taskMs: 130 }, {}], 1024: [{}], 1440: [{ taskMs: 130 }, {}] }
      : { 390: [{}], 1024: [{}], 1440: [{}] }, limits });
    assert.equal(board.traces.length, limits === CI_GUARD ? 10 : 6);
    assert.equal(results.traces.length, limits === CI_GUARD ? 5 : 3);
    for (const run of [board, results]) {
      assert.deepEqual([...new Set(run.traces.map(r => r.viewport))], viewports);
      assert.equal(run.events.filter(e => e === 'probe').length, run.traces.length);
      run.traces.forEach((row, i) => {
        assert.deepEqual(JSON.parse(JSON.stringify(row.probe)), { layoutMedianMs: (i + 1) * 4, jsMedianMs: (i + 1) * 6, medianMs: (i + 1) * 10, minMs: (i + 1) * 10 - 1, maxMs: (i + 1) * 10 + 1, reps: 7 });
        assert.ok(Object.values(row.probe).every(Number.isFinite));
        assert.equal(row.probeMs, row.probe.medianMs);
      });
      run.events.forEach((event, i) => {
        if (event.startsWith('measure-')) assert.deepEqual(run.events.slice(i - 3, i),
          ['blank-navigation', 'blank-ready', 'probe'], 'neutral navigation and readiness precede each probe and measured window');
      });
    }
  }
  const reference = readFileSync(new URL('../scripts/budget-reference.mjs', import.meta.url), 'utf8');
  assert.match(reference, /await runBudget\(\{ page, newBoard, check, limits: REFERENCE_BUDGET \}\)/);
  assert.match(reference, /await runResultsBudget\(\{ page, newBoard, check, limits: REFERENCE_BUDGET,/);
  assert.match(runBudget.toString(), /probe = runReferenceProbe/);
  assert.match(runResultsBudget.toString(), /probe = runReferenceProbe/);
});

test('JOED-188: Board and Results print one evidence line per attempt, including clean runs and failed re-measures', async () => {
  const sampleLoad = () => ({ cpuCount: 32, availableParallelism: 26, cpusAllowed: '0-25',
    cgroup: '/job/worker', cpuMax: '2600000 100000', loadavg: [2, 3, 4] });
  const wait = { waitedSeconds: 10, quiet: true, threshold: 13, startLoad1: 43,
    budgetBeforeSeconds: 300, budgetAfterSeconds: 290, skipped: false, skipReason: null, budgetState: 'existing', refundBudgetState: 'existing' };
  for (const limits of [CI_GUARD, REFERENCE_BUDGET]) for (const breach of [false, true]) {
    const samples = breach ? [{ taskMs: 130 }, { taskMs: 140 }] : [{ taskMs: 10 }];
    const options = { limits, sampleLoad, waitForQuiet: async () => wait };
    for (const [name, run] of [
      ['Board', await simulatedBudget({ ...options, viewports: ['390', '1440'], cold: [...samples, ...samples], live: [...samples, ...samples] })],
      ['Results', await simulatedResultsBudget({ ...options, samples: { 390: samples, 1440: samples } })],
    ]) {
      assert.equal(run.logs.length, run.traces.length, 'exactly one stdout line for every measured attempt');
      run.logs.forEach(({ line, events }, i) => {
        const row = run.traces[i];
        assert.ok(line.startsWith(`Budget attempt: ${name} ${row.viewport}px; phase: ${row.phase}; attempt: ${row.attempt};`));
        assert.ok(line.includes(`median=${row.probeMs.toFixed(1)} ms`));
        assert.match(line, /CPU: logical=32, availableParallelism=26, cpusAllowed=0-25, cgroup=\/job\/worker, cpuMax=2600000 100000/);
        assert.match(line, /load1=2\.00/);
        assert.doesNotMatch(line, /[\r\n|]/, 'stdout evidence is one plain line');
        if (row.attempt === 1) assert.match(line, /quietWait: not needed$/);
        else {
          assert.match(line, /quietWait: waitedSeconds=10\.0, quiet=yes, threshold=13, startLoad1=43\.00, budgetBeforeSeconds=300\.0, budgetAfterSeconds=290\.0, skipped=no/);
          assert.equal(events.filter(e => e === 'wait-end').length, run.logs.slice(0, i + 1).filter(r => r.line.includes('attempt: 2;')).length);
        }
      });
      assert.ok(run.logs[0].events.every(e => !e.startsWith('wait-')), 'first attempt logs before any quiet-host wait');
      assert.equal(run.checks.every(c => c.ok), !breach, 'logging preserves guard results');
    }
  }
  for (const simulate of [simulatedBudget, simulatedResultsBudget]) {
    const run = await simulate({ sampleLoad: () => null, probe: async () => { throw new Error('probe failed'); } });
    assert.equal(run.logs.length, run.traces.length);
    for (const { line } of run.logs) {
      assert.match(line, /reference probe: layout\/JS=unavailable \(probe failed\)/);
      assert.match(line, /cpusAllowed=unavailable, cgroup=unavailable, cpuMax=unavailable/);
      assert.match(line, /quietWait: not needed$/);
    }
  }
});

test('JOED-187 (a), JOED-186 (d): uncalibrated probe speed never changes baseline guard decisions, limits, quiet waits or attempt counts', async () => {
  // Fingerprint of the unchanged 890c1e6 decision function; exhaustive timing
  // combinations and strict/inclusive boundaries are exercised above/below.
  assert.equal(createHash('sha256').update(decideTaskGuard.toString()).digest('hex'),
    '6bb244af0526947fd4ef0b0cd360924c2977e51c801d6bc20a2eebd61fa48c1f');
  assert.deepEqual(REFERENCE_BUDGET, { name: 'reference budget', patchMs: 16, historyMs: 50, taskMs: 50, atMost: false });
  assert.deepEqual(CI_GUARD, { name: 'CI guard, 2.5 × the reference budget', patchMs: 40, historyMs: 125, taskMs: 125, atMost: true });
  assert.deepEqual(TIMING_GUARDS, ['patchBudget', 'historyBudget', 'renderBudget', 'taskBudget']);
  // Pinned 890c1e6 ok lists, in the runner's emitted check order: three
  // second samples × two runners × two limit modes (12 scenarios).
  const expected = [
    { Board: [true, true, true, true, true, true, true, true, true], Results: [true, true, true] },
    { Board: [false, true, true, true, true, true, false, true, true], Results: [false, true, true] },
    { Board: [true, false, true, true, true, false, true, true, true], Results: [true, true, false] },
    { Board: [true, false, true, false, true, false, true, true, true], Results: [true, false, true] },
    { Board: [true, false, true, false, true, false, true, true, true], Results: [true, false, true] },
    { Board: [true, false, true, false, true, false, true, true, true], Results: [true, false, true] },
  ];
  let scenario = 0;
  for (const limits of [CI_GUARD, REFERENCE_BUDGET]) {
    for (const second of [{}, { worker: false }, { taskMs: 130 }]) {
      for (const runner of ['Board', 'Results']) {
        const runs = [];
        for (const medianMs of [0.001, 1000000]) {
          let waits = 0;
          const options = { limits, calibration: { status: 'uncalibrated', cap: 3 }, probe: async () => ({ layoutMedianMs: medianMs / 2, jsMedianMs: medianMs / 2, medianMs, minMs: medianMs, maxMs: medianMs, reps: 7 }),
            waitForQuiet: async () => { waits++; return { waitedSeconds: 0, quiet: true }; } };
          const run = runner === 'Board'
            ? await simulatedBudget({ ...options, cold: [{ taskMs: 130 }, second], live: [{ patchMs: 41 }, second] })
            : await simulatedResultsBudget({ ...options, samples: { 390: [{ switchMs: 41 }, second] } });
          assert.ok(run.traces.every(r => r.probe.medianMs === medianMs && r.k === 1));
          assert.ok(run.traces.every(r => r.ratioReason === (limits === CI_GUARD ? 'uncalibrated: absolute guards' : 'reference budget: absolute guards')), 'exercises the uncalibrated path, not a calibrated host mismatch');
          assert.deepEqual(Array.from(run.checks, c => c.ok), expected[scenario][runner], `${limits.name}, ${runner}, ${JSON.stringify(second)}`);
          runs.push({ waits, loads: run.loads, checks: run.checks.map(c => ({ name: c.name, ok: c.ok, conditions: c.detail.conditions })) });
        }
        assert.deepEqual(JSON.parse(JSON.stringify(runs[0])), JSON.parse(JSON.stringify(runs[1])));
      }
      scenario++;
    }
  }
});

test('JOED-186 L2: throwing probes leave Board and Results decisions, waits and attempts intact', async () => {
  const probe = async () => { throw new Error(`probe|\n${'x'.repeat(80)}`); };
  for (const limits of [CI_GUARD, REFERENCE_BUDGET]) {
    for (const second of [{}, { worker: false }, { taskMs: 130 }]) {
      for (const runner of ['Board', 'Results']) {
        const options = { limits };
        const simulate = extra => runner === 'Board'
          ? simulatedBudget({ ...options, ...extra, cold: [{ taskMs: 130 }, second], live: [{ patchMs: 41 }, second] })
          : simulatedResultsBudget({ ...options, ...extra, samples: { 390: [{ switchMs: 41 }, second] } });
        const baseline = await simulate({});
        const failed = await simulate({ probe });
        assert.deepEqual(failed.loads, baseline.loads);
        assert.deepEqual(Array.from(failed.checks, c => [c.name, c.ok, JSON.stringify(c.detail.conditions)]),
          Array.from(baseline.checks, c => [c.name, c.ok, JSON.stringify(c.detail.conditions)]));
        assert.deepEqual(failed.events.filter(e => e.startsWith('wait-')), baseline.events.filter(e => e.startsWith('wait-')));
        failed.traces.forEach((row, i) => {
          assert.equal(row.probe, null);
          assert.equal(row.probeMs, null);
          assert.equal(row.probeReason.length, 60);
          assert.equal(row.attempt, baseline.traces[i].attempt);
          assert.equal(row.attempts, baseline.traces[i].attempts);
          assert.equal(row.remeasured, baseline.traces[i].remeasured);
        });
        const measurements = failed.checks.flatMap(c => c.detail.measurements ?? []);
        assert.ok(measurements.every(m => m.probeMs === null));
        if (limits === CI_GUARD) assert.ok(measurements.length > 0, 'retry failure summaries retain null probeMs');
        const table = runner === 'Board' ? budgetTable(failed.traces, limits) : resultsBudgetTable(failed.traces, limits);
        assert.ok(table.includes(`unavailable (${failed.traces[0].probeReason})`));
        for (const block of table.split('\n\n').filter(part => part.startsWith('|'))) {
          const rows = block.trim().split('\n');
          assert.ok(rows.every(row => row.split('|').length === rows[0].split('|').length), 'failed probe messages cannot corrupt table columns');
        }
      }
    }
  }
});

test('JOED-186 (e): budget and machine-load probe columns retain consistent counts in every table shape', async () => {
  for (const limits of [CI_GUARD, REFERENCE_BUDGET]) {
    for (const remeasure of [false, true]) {
      const samples = remeasure ? [{ taskMs: 130 }, {}] : [{}];
      const board = await simulatedBudget({ limits, cold: samples, live: samples });
      const results = await simulatedResultsBudget({ limits, samples: { 390: samples, 1024: [{}] } });
      for (const table of [budgetTable(board.traces, limits), resultsBudgetTable(results.traces, limits)]) {
        const blocks = table.split('\n\n').filter(part => part.startsWith('|'));
        assert.equal(blocks.filter(block => block.includes('Probe layout / JS (ms)')).length, 2, 'budget and machine-load tables expose both medians');
        for (const block of blocks) {
          const rows = block.trim().split('\n');
          assert.ok(rows.every(row => row.split('|').length === rows[0].split('|').length));
          if (!rows[0].includes('Probe layout / JS (ms)')) continue;
          const column = rows[0].split('|').findIndex(cell => cell.trim() === 'Probe layout / JS (ms)');
          assert.ok(rows.slice(2).every(row => /^\d+\.\d \/ \d+\.\d$/.test(row.split('|')[column].trim())));
        }
      }
    }
  }
});

test('browser budget: 124.9 ms tasks pass and 125 ms tasks breach despite CI atMost render semantics', async () => {
  const clean = await simulatedBudget({ cold: [{ taskMs: 124.9, historyMs: 125 }], live: [{ taskMs: 124.9, patchMs: 40, historyMs: 125 }] });
  assert.ok(clean.checks.every(c => c.ok));
  assert.deepEqual(clean.loads, { cold: 1, live: 1 });
  assert.doesNotMatch(budgetTable(clean.traces, CI_GUARD), /re-measured/);
  const breach = await simulatedBudget({ cold: [{ taskMs: 125 }, { taskMs: 125 }], live: [{ taskMs: 125 }, { taskMs: 125 }] });
  assert.deepEqual(breach.loads, { cold: 2, live: 2 });
  assert.equal(breach.checks.filter(c => !c.ok && c.detail.failed.includes('taskBudget')).length, 2);
  const reference = await simulatedBudget({ cold: [{ taskMs: 50, historyMs: 50 }], live: [{ taskMs: 50, patchMs: 16, historyMs: 50 }], limits: REFERENCE_BUDGET });
  assert.deepEqual(reference.loads, { cold: 1, live: 1 });
  assert.ok(reference.checks.some(c => c.detail.failed.includes('patchBudget')));
  assert.ok(reference.checks.some(c => c.detail.failed.includes('renderBudget')));
  assert.ok(reference.checks.some(c => c.detail.failed.includes('taskBudget')));
});

test('browser budget: runBudget statically allows at most one re-measure per viewport and phase', () => {
  const source = runBudget.toString();
  const runner = source.slice(source.indexOf('const runViewport ='), source.indexOf('const full ='));
  assert.equal(runner.match(/await measure\(viewport, (?:first|second)Guard\.limitMs\)/g).length, 2);
  assert.match(runner, /const second = decision\.remeasure \? await measure\(viewport, (?:first|second)Guard\.limitMs\) : null/);
  assert.doesNotMatch(runner, /\bwhile\s*\(|runViewport\(/);
  assert.equal(source.match(/for \(const viewport of VIEWPORTS\) await runViewport\(viewport, measure(?:Cold|Live)\)/g).length, 2);
  assert.match(source, /const measureCold = async \(viewport, timing\) => \{\s*const cold = await newBoard/);
  assert.match(source, /const measureLive = async \(viewport, timing\) => \{\s*const b = await newBoard/);
});

// Run the Results orchestration against scripted page replies. Navigation
// consumes a sample, so an unexpected third measurement fails immediately.
async function simulatedResultsBudget({ samples = { 390: [{}] }, limits = CI_GUARD, probe, calibration, runSource = { host: 'quiet-fixture', chrome: 'HeadlessChrome fixture' }, summaryWriter = () => {}, traces = [], useDefaultWait = false, sampleLoad, waitForQuiet = async () => ({ waitedSeconds: 0, quiet: true, threshold: 13, startLoad1: 2 }) } = {}) {
  let viewport, sample, unserved = false, neutralReady = false;
  const loads = Object.fromEntries(Object.keys(samples).map(width => [width, 0])), checks = [], observers = [], events = [], logs = [];
  const page = {
    async s(method, params) {
      if (method === 'Page.navigate') {
        assert.equal(params.url, 'about:blank');
        neutralReady = false;
        events.push('blank-navigation');
      }
      observers.push({ method, params });
      return { identifier: 'results-observer' };
    },
    async evaluate(source) {
      if (source.includes('timings: window.__joedesk.timings.slice()')) {
        return { timings: [
          ...Array.from({ length: sample.renders ?? 11 }, () => ({ reason: 'results-period', ms: Object.hasOwn(sample, 'switchMs') ? sample.switchMs : 10 })),
          ...Array.from({ length: sample.mainThreadResults ?? 0 }, () => ({ reason: 'results-accept', ms: 1 })),
        ], worker: sample.worker ?? true, long: sample.taskMs === undefined ? [] : [[110, sample.taskMs]] };
      }
      if (source.includes("find(t => t.reason === 'results-worker')")) return 100;
      assert.ok(source === 'window.__joedesk.timings.length = 0' || source.includes('.click()'), source);
    },
  };
  const context = { ...ratioGuard, CI_GUARD, runReferenceProbe: async receivedPage => {
    assert.equal(receivedPage, page);
    assert.equal(neutralReady, true, 'probe sees a ready neutral document');
    events.push('probe');
    const ms = events.filter(e => e === 'probe').length * 10;
    return { layoutMedianMs: ms * 0.4, jsMedianMs: ms * 0.6, medianMs: ms, minMs: ms - 1, maxMs: ms + 1, reps: 7 };
  }, captureReferenceProbe, decideTaskGuard, TIMING_GUARDS, TextEncoder, waitForQuietHost, budgetAttemptLine,
    assessBudgetCheck: (...args) => assessBudgetCheck(...args, { sampleLoadOwners: () => ['chrome', 'node'] }),
    console: { log: line => logs.push({ line, events: [...events] }) },
    max: list => list.length ? Math.max(...list) : NaN,
    VIEWPORTS: Object.keys(samples).map(name => ({ name })), NOW: '2026-10-27T04:00:00.000Z',
    scenario: () => ({ snapshot: {}, history: {} }), at: (base, seconds) => `${base}/${seconds}`,
    largeResults: () => ({ trades: Array(9000).fill({}), days: Array(1000).fill({}) }),
    configure: async (page, width) => { viewport = width.name; },
    load: async (page, url, panel) => {
      assert.equal(panel, 'results');
      neutralReady = false;
      events.push('measure-results');
      sample = samples[viewport][loads[viewport]++];
      assert.ok(sample, `unexpected extra Results measurement at ${viewport}`);
    }, settle: async () => {}, waitFor: async (receivedPage, expression) => {
      if (expression.includes('about:blank')) {
        assert.equal(receivedPage, page);
        neutralReady = true;
        events.push('blank-ready');
      }
    },
  };
  const execute = resultsRunner.runInNewContext(context);
  let loadSamples = 0;
  try {
    await execute({ page, limits, runSource, traces, ...(probe ? { probe } : {}), ...(calibration ? { calibration } : {}),
      ...(!useDefaultWait ? { waitForQuiet: async () => {
        events.push('wait-start');
        const result = await waitForQuiet();
        events.push('wait-end');
        return result;
      } } : {}),
      sampleLoad: () => { events.push('sample-load'); loadSamples++; return sampleLoad ? sampleLoad() : { sampledAt: `sample-${loadSamples}`, loadavg: [4, 5, 6], cpuCount: 16, browserProcesses: 7 }; },
      newBoard: async () => ({ url: 'http://fixture/', setNow() {}, async push() { return { status: 200 }; } }),
      serve: async () => async () => { unserved = true; },
      check: (ac, name, ok, detail) => checks.push({ name, ok, detail }),
    });
  } finally {
    ratioGuard.reportCalibration(calibration ?? ratioGuard.PROBE_CALIBRATION, traces, summaryWriter, { phase: 'P4', zone: process.env.TZ ?? 'UTC' });
  }
  assert.equal(unserved, true, 'the Results interceptor is removed');
  assert.equal(loadSamples, traces.length, 'one host-load sample per attempt, including re-measurements');
  if (!sampleLoad) {
    assert.equal(new Set(traces.map(r => r.machineLoad.sampledAt)).size, traces.length);
    assert.match(resultsBudgetTable(traces, limits), /sample-1.*4\.00 \/ 5\.00 \/ 6\.00.*16.*7/);
  }
  assert.equal(observers.filter(o => o.method === 'Page.addScriptToEvaluateOnNewDocument').length,
    Object.values(loads).reduce((sum, count) => sum + count, 0), 'each attempt installs a fresh observer');
  assert.equal(observers.filter(o => o.method === 'Page.removeScriptToEvaluateOnNewDocument').length,
    observers.filter(o => o.method === 'Page.addScriptToEvaluateOnNewDocument').length);
  return { traces, checks, loads, events, logs };
}

test('Results budget: each timing-only breach re-measures once and the second sample decides', async () => {
  for (const first of [{ switchMs: 42.5 }, { taskMs: 125 }, { switchMs: 41.2, taskMs: 155 }]) {
    const clean = await simulatedResultsBudget({ samples: { 1024: [first, {}] } });
    assert.deepEqual(clean.loads, { 1024: 2 });
    assert.equal(clean.checks.length, 3, 'only the final attempt emits checks');
    assert.ok(clean.checks.every(c => c.ok));
    assert.deepEqual(Array.from(clean.traces, r => [r.attempt, r.attempts, r.remeasured]), [[1, 2, true], [2, 2, true]]);
    for (const second of [first, { worker: false }, { mainThreadResults: 1 }, { renders: 10 }, { switchMs: 43 }, { taskMs: 150 }]) {
      const failed = await simulatedResultsBudget({ samples: { 1024: [first, second] } });
      assert.deepEqual(failed.loads, { 1024: 2 });
      assert.ok(failed.checks.some(c => !c.ok), 'every second-attempt failure is final');
    }
  }
});

test('Results budget: functional failures prevent re-measure even alongside timing breaches', async () => {
  for (const functional of [{ worker: false }, { mainThreadResults: 1 }, { renders: 10 }, { renders: 0 }]) {
    for (const timing of [{}, { switchMs: 42.5 }, { taskMs: 125 }, { switchMs: 42.5, taskMs: 125 }]) {
      const { loads, checks, traces } = await simulatedResultsBudget({ samples: { 1024: [{ ...functional, ...timing }] } });
      assert.deepEqual(loads, { 1024: 1 });
      assert.ok(checks.some(c => !c.ok));
      assert.equal(traces[0].remeasured, false);
      assert.equal(traces[0].attempts, 1);
    }
  }
});

test('Results budget: reference limits and CI-shaped copies never re-measure; boundaries stay strict', async () => {
  for (const sample of [{ switchMs: 16 }, { taskMs: 50 }, { switchMs: 40, taskMs: 125 }]) {
    const { loads, checks } = await simulatedResultsBudget({ samples: { 1024: [sample] }, limits: REFERENCE_BUDGET });
    assert.deepEqual(loads, { 1024: 1 });
    assert.ok(checks.some(c => !c.ok));
  }
  const copy = await simulatedResultsBudget({ samples: { 1024: [{ switchMs: 41 }] }, limits: { ...CI_GUARD } });
  assert.deepEqual(copy.loads, { 1024: 1 }, 'eligibility requires CI_GUARD identity');
  assert.ok(copy.checks.some(c => !c.ok));
  for (const [limits, sample] of [[CI_GUARD, { switchMs: 40, taskMs: 124.9 }],
    [REFERENCE_BUDGET, { switchMs: 15.9, taskMs: 49.9 }]]) {
    const clean = await simulatedResultsBudget({ samples: { 1024: [sample] }, limits });
    assert.deepEqual(clean.loads, { 1024: 1 });
    assert.ok(clean.checks.every(c => c.ok));
    assert.doesNotMatch(resultsBudgetTable(clean.traces, limits).split('\n\n')[0], /Attempt|re-measured/);
  }
});

test('Results budget: attempts are independent per viewport and both measurements appear in the table and failure log', async () => {
  const { loads, checks, traces } = await simulatedResultsBudget({ samples: {
    390: [{}], 1024: [{ switchMs: 42.5, taskMs: 155 }, { switchMs: 41.2, taskMs: 140 }],
    1440: [{ taskMs: 125 }, {}],
  } });
  assert.deepEqual(loads, { 390: 1, 1024: 2, 1440: 2 });
  assert.equal(checks.length, 9);
  assert.equal(traces.length, 5);
  assert.deepEqual(Array.from(traces, r => r.viewport), ['390', '1024', '1024', '1440', '1440']);
  const table = resultsBudgetTable(traces, CI_GUARD);
  assert.match(table, /Attempt/);
  assert.match(table, /1\/1/);
  assert.equal(table.match(/1\/2 \(re-measured\)/g).length, 2);
  assert.equal(table.match(/2\/2 \(re-measured\)/g).length, 2);
  assert.match(table, /42\.5/);
  assert.match(table, /41\.2/);
  const failures = checks.filter(c => !c.ok);
  assert.equal(failures.length, 2);
  const messages = [], original = console.error;
  console.error = message => messages.push(message);
  try {
    const gate = createGate('unused');
    for (const c of failures) {
      assert.match(c.name, /; re-measured once after a breach\)/);
      assert.equal(c.detail.attemptRows.length, 2);
      gate.check('budget', c.name, c.ok, { ...c.detail, longTasks: Array(1000).fill(140) });
    }
  } finally { console.error = original; }
  assert.equal(messages.length, 2);
  for (const message of messages) {
    const measurements = JSON.parse(message.match(/"measurements":(\[.*?\])/)[1]);
    assert.deepEqual(measurements.map(({ attempt, switchMs, taskMs }) => ({ attempt, switchMs, taskMs })),
      [{ attempt: 1, switchMs: 42.5, taskMs: 155 }, { attempt: 2, switchMs: 41.2, taskMs: 140 }]);
  }
});

test('JOED-197: non-finite Board and Results render timings fail without retrying, including on busy final rows', async () => {
  for (const runner of ['Board', 'Results']) {
    for (const ms of [undefined, NaN, Infinity, -Infinity]) {
      for (const remeasured of [false, true]) {
        const invalid = runner === 'Board' ? { historyMs: ms } : { switchMs: ms };
        const samples = remeasured ? [{ historyMs: 130, switchMs: 48.2 }, invalid] : [invalid];
        const options = { calibration: { status: 'uncalibrated', cap: 3 },
          sampleLoad: () => ({ loadavg: [51] }),
          waitForQuiet: async () => ({ quiet: false, skipped: true, skipReason: 'budget exhausted', endLoad1: 51, threshold: 3 }) };
        const run = runner === 'Board'
          ? await simulatedBudget({ ...options, cold: samples })
          : await simulatedResultsBudget({ ...options, samples: { 1024: samples } });
        const check = run.checks.find(c => c.name.includes(runner === 'Board' ? 'drawing the full' : 'period, desk, step and day'));
        assert.equal(check.ok, false, `${runner}: ${ms}, remeasured=${remeasured}`);
        assert.equal(check.detail.conditions.finite, false);
        assert.ok(check.detail.failed.includes('finite'));
        assert.equal(check.detail.inconclusive, false);
        assert.equal(check.detail.attempts, remeasured ? 2 : 1);
        assert.equal(run.loads[runner === 'Board' ? 'cold' : '1024'], remeasured ? 2 : 1);
        assert.equal(run.events.filter(e => e === 'wait-start').length, remeasured ? 1 : 0);
        if (remeasured) assert.equal(check.detail.quietWait.quiet, false);
      }
    }
  }
});

test('JOED-197: Results gate, step summary and JSON evidence use the same re-measured check name', async () => {
  const summaries = [];
  const run = await simulatedResultsBudget({ samples: { 1024: [{ switchMs: 48.2 }, { switchMs: 48.2 }] },
    calibration: { status: 'uncalibrated', cap: 3 },
    waitForQuiet: async () => ({ waitedSeconds: 300, quiet: false, endLoad1: 51, threshold: 3 }),
    summaryWriter: text => summaries.push(text) });
  const check = run.checks.find(c => c.detail.inconclusive);
  assert.ok(check);
  assert.match(check.name, /; re-measured once after a breach\)/);
  const json = JSON.parse(ratioGuard.calibrationEvidence(run.traces, { runId: '123' }).split('```json\n')[1].split('\n```')[0]);
  assert.equal(json.traces.at(-1).inconclusiveChecks[0].name, check.name);
  const line = summaries[0].split('\n').find(line => line.startsWith('**Inconclusive:**'));
  assert.equal(line, `**Inconclusive:** P4 ${process.env.TZ ?? 'UTC'} ${check.name}; render worst 48.2 ms (applied limit 40.0 ms)`);
});

test('JOED-197: Board and Results final timing checks are inconclusive only after unsatisfied waits; functional failures still fail', async () => {
  for (const runner of ['Board', 'Results']) {
    for (const skipped of [false, true]) {
      for (const [quiet, functional] of [[false, {}], [true, {}], [false, { worker: false }],
        [false, runner === 'Board' ? { pushes: 0 } : { renders: 0 }]]) {
        const summaries = [];
        const quietWait = { waitedSeconds: skipped ? 0 : 300, quiet, skipped,
          startLoad1: 43, endLoad1: quiet ? 2 : 51, threshold: 3,
          ...(skipped ? { skipReason: 'budget exhausted' } : {}) };
        const timing = { patchMs: 48.2, switchMs: 48.2, historyMs: 130, taskMs: 150 };
        const options = { calibration: { status: 'uncalibrated', cap: 3 }, waitForQuiet: async () => quietWait,
          summaryWriter: text => summaries.push(text) };
        const run = runner === 'Board'
          ? await simulatedBudget({ ...options, cold: [timing, timing], live: [timing, { ...timing, ...functional }] })
          : await simulatedResultsBudget({ ...options, samples: { 1024: [timing, { ...timing, ...functional }] } });
        const failures = run.checks.filter(c => !c.ok);
        const hasFunctionalFailure = Object.keys(functional).length > 0;
        assert.equal(failures.length > 0, quiet || hasFunctionalFailure);
        if (!quiet) assert.ok(failures.every(c => c.detail.failed.some(key => !TIMING_GUARDS.includes(key))));
        assert.ok(failures.every(c => !c.detail.inconclusive));
        assert.ok(run.traces.every(row => row.attempts === 2), 'no additional attempts');
        assert.equal(summaries.length, 1);
        const inconclusive = run.checks.filter(c => c.detail.inconclusive);
        assert.equal(inconclusive.length > 0, !quiet);
        assert.equal((summaries[0].match(/\*\*Inconclusive:\*\*/g) ?? []).length, inconclusive.length);
        for (const check of inconclusive) {
          assert.equal(check.ok, true);
          assert.match(check.name, /host too busy to judge.*: inconclusive$/);
          assert.ok(check.detail.failed.every(key => TIMING_GUARDS.includes(key)));
          assert.ok(check.detail.failed.every(key => !check.detail.conditions[key]), 'original breach is preserved');
          const [first, final] = JSON.parse(JSON.stringify(check.detail.measurements));
          assert.equal(first.inconclusive, undefined);
          assert.equal(final.inconclusive, true);
          assert.equal(final.inconclusiveReason, check.detail.inconclusiveReason);
          assert.deepEqual(final.loadOwners, ['chrome', 'node']);
          assert.equal(final.quietWait.endLoad1, 51);
          assert.equal(final.quietWait.skipped, skipped);
        }
        if (quiet) assert.doesNotMatch(summaries[0], /Top load owners/);
        else assert.match(summaries[0], /Top load owners by summed pcpu \(lifetime-average CPU, names only\): chrome, node/);
      }
    }
  }
});

for (const runner of ['Board', 'Results']) test(`${runner} JOED-184 / JOED-186 (c): budget failure detail keeps probeMs, load1 and quietWait before task attribution`, async () => {
  const quietWait = { waitedSeconds: 0, quiet: true, threshold: 13, skipped: true, skipReason: 'budget exhausted' };
  for (const missingLoad of [false, true]) {
    const options = { waitForQuiet: async () => ({ ...quietWait, sampledAt: 'omit', browserProcesses: 99 }),
      sampleLoad: missingLoad ? () => null : undefined };
    const { checks } = runner === 'Board'
      ? await simulatedBudget({ ...options, live: [{ patchMs: 44.5 }, { patchMs: 42 }] })
      : await simulatedResultsBudget({ ...options, samples: { 1024: [{ switchMs: 42.5 }, { switchMs: 41.2 }] } });
    const failures = checks.filter(c => !c.ok);
    assert.ok(failures.length > 0);
    for (const c of failures) {
      const { measurements, attemptRows } = c.detail;
      assert.deepEqual(Array.from(measurements, m => m.probeMs), Array.from(attemptRows, r => r.probe.medianMs));
      assert.ok(measurements.every(m => Number.isFinite(m.probeMs)));
      assert.deepEqual(Array.from(measurements, ({ load1 }) => load1), Array.from(attemptRows, r => r.machineLoad?.loadavg?.[0] ?? null));
      assert.deepEqual(JSON.parse(JSON.stringify(measurements[1].quietWait)), quietWait);
      assert.equal(Object.hasOwn(measurements[0], 'quietWait'), false);
      assert.ok(measurements.every(m => !Object.hasOwn(m, 'sampledAt') && !Object.hasOwn(m, 'browserProcesses')));
      const keys = Object.keys(c.detail);
      assert.ok(keys.indexOf('measurements') < keys.indexOf('offendingTasks'));
      const messages = [], original = console.error;
      console.error = message => messages.push(message);
      try { createGate('unused').check('budget', c.name, false, { ...c.detail, offendingTasks: [{ attribution: 'x'.repeat(4000) }] }); }
      finally { console.error = original; }
      assert.equal(messages[0].slice(messages[0].indexOf(': {') + 2).length, 2400, 'attribution reaches the real detail limit');
      assert.ok(messages[0].includes(JSON.stringify(measurements)), 'the entire concise block survives the real log limit');
      assert.ok(messages[0].indexOf('"measurements"') < messages[0].indexOf('"offendingTasks"'));
    }
  }
});

test('browser budgets: absent long-task duration is null in both attempts and a dash in tables', async () => {
  const board = await simulatedBudget({ cold: [{ historyMs: 126, taskMs: null }, { taskMs: null }],
    live: [{ patchMs: 41, taskMs: null }, { taskMs: null }] });
  const results = await simulatedResultsBudget({ samples: { 1024: [{ switchMs: 42.5 }, {}] } });
  assert.deepEqual(board.loads, { cold: 2, live: 2 });
  assert.deepEqual(results.loads, { 1024: 2 });
  for (const run of [board, results]) {
    assert.ok(run.checks.every(c => c.ok));
    const measurements = run.checks.flatMap(c => c.detail.measurements ?? []);
    assert.ok(measurements.length > 0);
    assert.ok(measurements.every(m => m.taskMs === null));
    assert.ok(run.traces.every(r => r.longTasks.length === 0));
  }
  for (const table of [budgetTable(board.traces, CI_GUARD), resultsBudgetTable(results.traces, CI_GUARD)]) {
    assert.match(table, /Long task worst \(ms\)/);
    const rows = table.split('\n\n')[0].trim().split('\n').slice(2);
    assert.ok(rows.every(row => /\| — \| 0 \| 0 \|$/.test(row)), table);
  }
});

test('JOED-180 (b): after the full busy-host wait, both runners measure once more and that result is final', async () => {
  for (const second of [{}, { worker: false }]) {
    for (const runner of ['board', 'results']) {
      let elapsed = 0, waits = 0;
      const budget = createQuietWaitBudget();
      const waitForQuiet = async () => {
        waits++;
        return waitForQuietHost({ budget, load: () => [43, 20, 10], parallelism: () => 26,
          now: () => elapsed, sleep: async ms => { elapsed += ms; } });
      };
      const run = runner === 'board'
        ? await simulatedBudget({ live: [{ patchMs: 41 }, second], waitForQuiet })
        : await simulatedResultsBudget({ samples: { 390: [{ switchMs: 41 }, second] }, waitForQuiet });
      assert.equal(waits, 1);
      assert.equal(elapsed, 300_000);
      assert.equal(run.loads[runner === 'board' ? 'live' : '390'], 2);
      assert.equal(run.checks.every(c => c.ok), second.worker !== false);
      const last = run.traces.at(-1);
      assert.deepEqual(last.quietWait, { waitedSeconds: 300, quiet: false, threshold: 13, startLoad1: 43, endLoad1: 43,
        budgetBeforeSeconds: 300, budgetAfterSeconds: 0, skipped: false, skipReason: null, budgetState: 'per-process', refundBudgetState: 'per-process' });
      assert.equal(last.attempt, 2);
      assert.ok(run.traces.filter(r => r.attempt === 1).every(r => !('quietWait' in r)));
      const table = runner === 'board' ? budgetTable(run.traces, CI_GUARD) : resultsBudgetTable(run.traces, CI_GUARD);
      assert.equal(table.match(/300\.0 \| no \| 13 \| 43\.00/g).length, 2, 'both attempt and machine-load tables record the wait');
      assert.ok(run.checks.filter(c => c.detail.attemptRows).every(c => c.detail.quietWait === last.quietWait));
    }
  }
});

test('JOED-180 (c): reference limits never wait in either budget runner', async () => {
  const waitForQuiet = async () => { assert.fail('reference measurements never wait'); };
  const board = await simulatedBudget({ cold: [{ historyMs: 51 }], live: [{ patchMs: 17 }], limits: REFERENCE_BUDGET, waitForQuiet });
  const results = await simulatedResultsBudget({ samples: { 390: [{ switchMs: 17 }] }, limits: REFERENCE_BUDGET, waitForQuiet });
  assert.deepEqual(board.loads, { cold: 1, live: 1 });
  assert.deepEqual(results.loads, { 390: 1 });
  for (const run of [board, results]) assert.ok(run.traces.every(r => !('quietWait' in r)));
});

test('JOED-180 (d): first-attempt functional failures never wait or re-measure in either runner', async () => {
  const waitForQuiet = async () => { assert.fail('functional failures never wait'); };
  const board = await simulatedBudget({ cold: [{ historyMs: 126, worker: false }], live: [{ patchMs: 41, worker: false }], waitForQuiet });
  const results = await simulatedResultsBudget({ samples: { 390: [{ switchMs: 41, worker: false }] }, waitForQuiet });
  assert.deepEqual(board.loads, { cold: 1, live: 1 });
  assert.deepEqual(results.loads, { 390: 1 });
  for (const run of [board, results]) {
    assert.ok(run.checks.some(c => !c.ok));
    assert.ok(run.traces.every(r => r.attempts === 1 && !('quietWait' in r)));
  }
});

test('JOED-180 (a): both runners wait before sampling and measuring the second attempt only', async () => {
  for (const runner of ['board', 'results']) {
    let waits = 0;
    const budget = createQuietWaitBudget();
    const waitForQuiet = async () => {
      waits++;
      let elapsed = 0;
      return waitForQuietHost({ budget, load: () => [elapsed === 0 ? 40 : 2, 0, 0], parallelism: () => 26,
        now: () => elapsed, sleep: async ms => { elapsed += ms; } });
    };
    const run = runner === 'board'
      ? await simulatedBudget({ cold: [{ historyMs: 126 }, {}], live: [{ patchMs: 41 }, {}], waitForQuiet })
      : await simulatedResultsBudget({ samples: { 390: [{ switchMs: 41 }, {}], 1024: [{}] }, waitForQuiet });
    assert.ok(run.checks.every(c => c.ok));
    assert.equal(waits, runner === 'board' ? 2 : 1);
    assert.equal(run.traces.filter(r => r.quietWait).length, runner === 'board' ? 2 : 1);
    assert.ok(run.traces.filter(r => r.quietWait).every(r => r.attempt === 2 && r.quietWait.quiet && r.quietWait.waitedSeconds === 5));
    const attempts = phase => ['sample-load', 'blank-navigation', 'blank-ready', 'probe', `measure-${phase}`, 'wait-start', 'wait-end', 'sample-load', 'blank-navigation', 'blank-ready', 'probe', `measure-${phase}`];
    assert.deepEqual(run.events, runner === 'board' ? [...attempts('cold'), ...attempts('live')]
      : [...attempts('results'), 'sample-load', 'blank-navigation', 'blank-ready', 'probe', 'measure-results']);
  }
});

test('JOED-180 (g): Board and Results invocations share their remaining quiet-wait budget through the file', async t => {
  const root = scratch('joed-runner-budget-');
  t.after(() => discard(root, 'JOED-180 runner budget test'));
  let elapsed = 0;
  const board = await simulatedBudget({ cold: [{ historyMs: 126 }, {}], waitForQuiet: () => waitForQuietHost({
    budget: createQuietWaitBudget(root), load: () => [elapsed === 0 ? 43 : 2], parallelism: () => 26,
    now: () => elapsed, sleep: async ms => { elapsed += ms; },
  }) });
  const results = await simulatedResultsBudget({ samples: { 390: [{ switchMs: 41 }, {}] },
    waitForQuiet: () => waitForQuietHost({ budget: createQuietWaitBudget(root), load: () => [43],
      parallelism: () => 26, now: () => elapsed, sleep: async ms => { elapsed += ms; } }) });
  const first = board.traces.find(r => r.attempt === 2).quietWait;
  const second = results.traces.at(-1).quietWait;
  assert.equal(first.budgetBeforeSeconds, 300);
  assert.equal(first.budgetAfterSeconds, 295);
  assert.equal(second.budgetBeforeSeconds, 295);
  assert.equal(second.budgetAfterSeconds, 0);
  assert.equal(second.waitedSeconds, 295);
  assert.equal(elapsed, 300_000);
  assert.ok(board.checks.every(c => c.ok) && results.checks.every(c => c.ok));
});

test('JOED-180 (h): after a not-quiet wait later second attempts in both runners skip and measure immediately', async t => {
  const root = scratch('joed-runner-failed-wait-');
  t.after(() => discard(root, 'JOED-180 failed-wait test'));
  let elapsed = 0, sleeps = 0;
  const waitForQuiet = () => waitForQuietHost({ budget: createQuietWaitBudget(root), load: () => [43],
    parallelism: () => 26, now: () => elapsed, sleep: async ms => { sleeps++; elapsed += ms; } });
  const board = await simulatedBudget({ cold: [{ historyMs: 126 }, {}], live: [{ patchMs: 41 }, {}], waitForQuiet });
  const results = await simulatedResultsBudget({ samples: { 390: [{ switchMs: 41 }, { worker: false }] }, waitForQuiet });
  assert.equal(elapsed, 300_000);
  assert.equal(sleeps, 60, 'only the first wait sleeps');
  assert.deepEqual(board.loads, { cold: 2, live: 2 });
  assert.deepEqual(results.loads, { 390: 2 });
  assert.ok(board.checks.every(c => c.ok));
  assert.ok(results.checks.some(c => !c.ok), 'a skipped wait still leaves the second result final');
  const secondAttempts = [...board.traces, ...results.traces].filter(r => r.attempt === 2);
  assert.equal(secondAttempts[0].quietWait.skipped, false);
  for (const row of secondAttempts.slice(1)) {
    assert.equal(row.quietWait.waitedSeconds, 0);
    assert.equal(row.quietWait.skipped, true);
    assert.equal(row.quietWait.skipReason, 'an earlier wait never reached a quiet host');
    assert.equal(row.quietWait.budgetBeforeSeconds, 0);
    assert.equal(row.quietWait.budgetAfterSeconds, 0);
  }
  for (const table of [budgetTable(board.traces, CI_GUARD), resultsBudgetTable(results.traces, CI_GUARD)]) {
    assert.match(table, /0\.0 \| no \| 13 \| 43\.00 \| 0\.0 \| 0\.0 \| yes \| an earlier wait never reached a quiet host/);
    for (const block of table.split('\n\n').filter(part => part.startsWith('|'))) {
      const rows = block.trim().split('\n');
      assert.ok(rows.every(row => row.split('|').length === rows[0].split('|').length), 'table headers and rows have the same column count');
    }
  }
});

test('JOED-180 (j): reference runners with the real default wait leave the job budget directory empty', async t => {
  if (process.env.JOED_REFERENCE_BUDGET_CHILD === '1') {
    const root = process.env.JOED_QA_ROOT;
    assert.equal(root, process.env.RUNNER_TEMP);
    assert.deepEqual(readdirSync(root), []);
    const board = await simulatedBudget({ limits: REFERENCE_BUDGET, cold: [{ historyMs: 51 }], live: [{ patchMs: 17 }], useDefaultWait: true });
    const results = await simulatedResultsBudget({ limits: REFERENCE_BUDGET, samples: { 390: [{ switchMs: 17 }] }, useDefaultWait: true });
    assert.deepEqual(board.loads, { cold: 1, live: 1 });
    assert.deepEqual(results.loads, { 390: 1 });
    for (const run of [board, results]) assert.ok(run.traces.every(r => !('quietWait' in r)));
    assert.deepEqual(readdirSync(root), [], 'import and both reference runners perform no budget I/O');
    return;
  }
  const root = scratch('joed-reference-budget-');
  t.after(() => discard(root, 'JOED-180 reference budget test'));
  const childEnv = { ...process.env, RUNNER_TEMP: root, JOED_QA_ROOT: root, JOED_REFERENCE_BUDGET_CHILD: '1' };
  // Start an independent test runner, not another child of the parent's
  // internal reporter protocol (which can otherwise exit with no tests).
  delete childEnv.NODE_TEST_CONTEXT;
  const child = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern=JOED-180 \\(j\\)', fileURLToPath(import.meta.url)], {
    encoding: 'utf8', timeout: 15_000, env: childEnv,
  });
  assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
  assert.match(child.stdout, /ok 1 - JOED-180 \(j\):/, 'the child must execute the reference test');
  assert.match(child.stdout, /# pass 1\b/);
  assert.deepEqual(readdirSync(root), [], 'no budget file or lock was created in the configured job root');
});

test('JOED-180 budget I/O: both runners still re-measure and let the second result decide after reservation or refund errors', async () => {
  for (const code of ['EEXIST', 'EACCES', 'ENOSPC', 'EISDIR']) {
    for (const failingTransaction of [1, 2]) {
      for (const second of [{}, { worker: false }]) {
        for (const runner of ['board', 'results']) {
          const store = createQuietWaitBudget();
          let transactions = 0;
          const waitForQuiet = () => waitForQuietHost({ load: () => [2], parallelism: () => 26,
            budget: change => {
              if (++transactions === failingTransaction) throw Object.assign(new Error(code), { code });
              return store(change);
            } });
          const run = runner === 'board'
            ? await simulatedBudget({ live: [{ patchMs: 41 }, second], waitForQuiet })
            : await simulatedResultsBudget({ samples: { 390: [{ switchMs: 41 }, second] }, waitForQuiet });
          assert.equal(run.loads[runner === 'board' ? 'live' : '390'], 2);
          assert.equal(run.checks.every(c => c.ok), second.worker !== false);
          const wait = run.traces.at(-1).quietWait;
          assert.equal(wait.budgetState, failingTransaction === 1 ? `unavailable (${code})` : 'per-process');
          if (failingTransaction === 2) {
            assert.equal(wait.refundBudgetState, `unavailable (${code})`);
            assert.equal(wait.skipReason, null);
          }
        }
      }
    }
  }
});

test('JOED-180 L2: production Board and Results callers use the real quiet-host wait by default', () => {
  for (const [runner, source] of [[runBudget, 'browser-p3.mjs'], [runResultsBudget, 'browser-p4.mjs']]) {
    assert.match(runner.toString(), /waitForQuiet = waitForQuietHost/);
    const caller = readFileSync(new URL(`../scripts/${source}`, import.meta.url), 'utf8');
    const call = caller.slice(caller.indexOf(`await ${runner.name}(`));
    assert.ok(call.startsWith(`await ${runner.name}(`));
    assert.doesNotMatch(call.slice(0, call.indexOf('\n')), /waitForQuiet\s*:/);
  }
});

test('browser budget: observer snapshots drain undelivered entries once, with attribution and optional frame support', () => {
  for (const hasFrames of [true, false]) {
    const observers = [];
    class Observer {
      static supportedEntryTypes = hasFrames ? ['longtask', 'long-animation-frame'] : ['longtask'];
      constructor(callback) { this.callback = callback; this.queued = []; observers.push(this); }
      observe(options) { this.options = options; }
      takeRecords() { return this.queued.splice(0); }
    }
    const window = {};
    // Execute the exact serialized browser payload without a browser or any
    // imported closure. Queue records without invoking their delivery callback.
    runInNewContext(`(${observeBudgetTasks.toString()})()`, { window, PerformanceObserver: Observer });
    const attribution = { name: 'unknown', containerType: 'window', containerId: '', containerName: '', containerSrc: '' };
    observers[0].queued.push({ startTime: 90, duration: 132, name: 'self', attribution: [attribution] });
    if (hasFrames) observers[1].queued.push({ startTime: 90, duration: 140, blockingDuration: 90,
      renderStart: 95, styleAndLayoutStart: 120, scripts: [{ invoker: 'Window.requestAnimationFrame', duration: 28, forcedStyleAndLayoutDuration: 2 }] });
    const snapshot = window.__budgetTasks.snapshot();
    assert.equal(snapshot.hasFrames, hasFrames);
    assert.equal(snapshot.tasks[0].duration, 132);
    assert.deepEqual({ ...snapshot.tasks[0].attribution[0] }, attribution);
    assert.equal(snapshot.frames.length, hasFrames ? 1 : 0);
    if (hasFrames) assert.equal(snapshot.frames[0].scripts[0].forcedStyleAndLayoutDuration, 2);
    assert.equal(window.__budgetTasks.snapshot().tasks.length, 1, 'drained entries are never duplicated');
    assert.deepEqual({ ...observers[0].options }, { type: 'longtask', buffered: true });
    observers[0].callback({ getEntries: () => [{ startTime: 450, duration: 125, name: 'self', attribution: [] }] });
    assert.equal(window.__budgetTasks.snapshot().tasks.length, 2, 'delivered entries are retained too');
  }
});

// Exercise the real state selection and both visible consumers of capture copy.
let captureRuntimeHtml;
async function captureRuntime(ctx) {
  if (!captureRuntimeHtml) {
    const restore = saveGlobals('document');
    globalThis.document = { documentElement: { dataset: {} } };
    try { ({ runtimeHtml: captureRuntimeHtml } = await builders('settings.js', ['runtimeHtml'])); }
    finally { restore(); }
  }
  return captureRuntimeHtml(ctx);
}
for (const [name, globalHalt, fields] of [
  ['global halt', true, {}],
  ['executor halt', false, { halt: true }],
  ['brakes', false, { brakes: true }],
  ['executor down', false, { status: 'down' }],
  ['broker unreachable', false, { gatewayReachable: false }],
  ['combined stop', true, { halt: true, brakes: true }],
]) test(`JOED-142 F2: capture copy stays factual during ${name}`, async () => {
  const data = read('phase-b.json').exact;
  Object.assign(data.safety, { halt: globalHalt, haltReason: globalHalt ? 'halt_on' : null });
  Object.assign(data.safety.executor, { status: 'degraded', halt: false, brakes: false, gatewayReachable: true,
    reason: 'results_capture_failed', ...fields });
  assert.equal(validateContract('data', data).ok, true);
  const feeds = { data: { value: data } }, now = data.receivedAt;
  const states = boardStates(feeds, now), ctx = { feeds, now, states };
  const presentation = health.executorPresentation(data.safety.executor, globalHalt);
  assert.equal(presentation.reason, 'results capture failing');
  const details = htmlDocument(healthPop(ctx, health.boardHealthPresentation(states, feeds, now)));
  assert.doesNotMatch(details.textContent, /trading continues/);
  if (globalHalt) assert.equal(details.querySelector('.status-sentence').textContent, 'Emergency stop is ON');
  const runtime = htmlDocument(await captureRuntime(ctx));
  for (const sizing of runtime.querySelectorAll('.rt-sizing')) sizing.remove();
  assert.match(runtime.textContent, /results capture failing/);
  assert.doesNotMatch(runtime.textContent, /trading continues/);
});
test('JOED-142 F2: shared wire reason never asserts continued trading without safety context', () => {
  assert.equal(health.cellReason('results_capture_failed'), 'results capture failing');
});

test('JOED-142 F2: unpaused capture failure keeps continued-trading copy in Desk and Settings', async () => {
  const data = read('phase-b.json').exact;
  Object.assign(data.safety.executor, { status: 'degraded', halt: false, brakes: false, gatewayReachable: true, reason: 'results_capture_failed' });
  const feeds = { data: { value: data } }, now = data.receivedAt;
  const states = boardStates(feeds, now), ctx = { feeds, now, states };
  assert.equal(health.executorPresentation(data.safety.executor, false).reason, 'results capture failing — trading continues');
  assert.match(executorProblem(data), /results capture failing, trading continues/);
  const runtime = htmlDocument(await captureRuntime(ctx));
  for (const sizing of runtime.querySelectorAll('.rt-sizing')) sizing.remove();
  assert.match(runtime.textContent, /results capture failing — trading continues/);
});

test('JOED-158 typography observer: each delivery samples the current viewport once across phone/desktop changes', () => {
  const app = readFileSync(new URL('../public/joe/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('  const fixUnits = '), end = app.indexOf('  syncThemeButton();', start);
  assert.ok(start > 0 && end > start);
  const text = value => ({ nodeType: 3, nodeValue: value });
  const descendant = { nodeType: 1, children: [] };
  const body = { nodeType: 1, children: [text('2 units · initial'), descendant] };
  const textNodes = node => node.nodeType === 3 ? [node] : node.children.flatMap(textNodes);
  let phone = false, reads = 0, deliver;
  runInNewContext(app.slice(start, end), {
    NB: '\u00a0', joinUnits: format.joinUnits,
    isPhone: () => { reads++; return phone; }, NodeFilter: { SHOW_TEXT: 4 },
    document: { body, createTreeWalker: node => { const nodes = textNodes(node); let i = 0; return { nextNode: () => nodes[i++] ?? null }; } },
    MutationObserver: class { constructor(callback) { deliver = callback; } observe(target, options) {
      assert.equal(target, body);
      assert.equal(options.characterData, true);
      assert.equal(options.childList, true);
      assert.equal(options.subtree, true);
    } },
  });
  assert.equal(body.children[0].nodeValue, '2\u00a0units · initial');
  for (const narrow of [true, false, true, false]) {
    phone = narrow;
    const changed = text('3 units · changed'), child = text('4 units · added'), split = text('5 units ');
    split.nextSibling = { textContent: '· next inline' };
    // A new text node inside an existing descendant needs childList + subtree.
    const nested = text('6 units · nested');
    descendant.children.push(nested);
    const before = reads;
    deliver([{ type: 'characterData', target: changed }, { type: 'childList', addedNodes: [{ nodeType: 1, children: [child, split] }] },
      { type: 'childList', target: descendant, addedNodes: [nested] }]);
    assert.equal(reads, before + 1, 'one viewport read for the whole delivery');
    const space = narrow ? '\u00a0' : ' ';
    assert.equal(changed.nodeValue, `3\u00a0units${space}· changed`);
    assert.equal(child.nodeValue, `4\u00a0units${space}· added`);
    assert.equal(split.nodeValue, `5\u00a0units${space}`, 'inline separators follow the same viewport');
    assert.equal(nested.nodeValue, `6\u00a0units${space}· nested`, 'text appended inside an existing descendant follows the new viewport');
  }
});

// JOED-187 uses the actual runners and their existing CDP fixtures, so ratio
// tests also exercise timing comparisons, retry selection and final evidence.
function ratioCalibration() {
  return { status: 'calibrated', cap: 3,
    quiet: Object.fromEntries(['1440', '1024', '390'].map(width => [width,
      Object.fromEntries(['board-live', 'results'].map(kind => [kind, { layoutMedianMs: 4, jsMedianMs: 6, medianMs: 10 }]))])),
    source: { runId: '41276169961', attempt: 1, capturedAt: '2026-11-04T10:00:00.000Z', host: 'quiet-fixture', chrome: 'HeadlessChrome fixture' } };
}
const ratioProbe = medianMs => async () => ({ layoutMedianMs: medianMs * 0.4, jsMedianMs: medianMs * 0.6, medianMs, minMs: medianMs, maxMs: medianMs, reps: 7 });
async function ratioRun(runner, sample, options = {}) {
  const samples = [sample, sample];
  const settings = { runSource: { host: 'quiet-fixture', chrome: 'HeadlessChrome fixture' }, calibration: ratioCalibration(), probe: ratioProbe(16), ...options };
  return runner === 'Board' ? simulatedBudget({ ...settings, cold: samples, live: samples })
    : simulatedResultsBudget({ ...settings, samples: { 390: samples } });
}

test('JOED-187 M1: simulated Board and Results runners never write the CI step summary', async () => {
  const dir = scratch('joed-187-runner-summary-');
  const previous = process.env.GITHUB_STEP_SUMMARY;
  try {
    const path = join(dir, 'summary.txt'); writeFileSync(path, ''); process.env.GITHUB_STEP_SUMMARY = path;
    for (const runner of ['Board', 'Results']) {
      const summaries = [];
      await ratioRun(runner, { patchMs: 80, switchMs: 80 }, { probe: ratioProbe(35), summaryWriter: text => summaries.push(text) });
      assert.equal(summaries.length, 1);
      assert.match(summaries[0], /Host too slow to judge:/);
      assert.equal(readFileSync(path, 'utf8'), '');
    }
  } finally {
    if (previous === undefined) delete process.env.GITHUB_STEP_SUMMARY; else process.env.GITHUB_STEP_SUMMARY = previous;
    await discard(dir, 'runner summary fixture');
  }
});

test('JOED-187 (j): over-cap Board and Results attempts reach only the injected summary writer, once per width/kind', async () => {
  for (const runner of ['Board', 'Results']) {
    for (const recovered of [false, true]) {
      const summaries = [];
      let calls = 0;
      const run = await ratioRun(runner, { patchMs: 60, switchMs: 60 }, {
        probe: recovered ? async () => ratioProbe(++calls % 2 ? 35 : 16)() : ratioProbe(35),
        summaryWriter: text => summaries.push(text),
      });
      assert.equal(run.checks.every(c => c.ok), recovered);
      assert.equal(summaries.length, 1, 'one summary write per budget process, including all attempts');
      assert.deepEqual(summaries[0].split('\n').filter(line => line.startsWith('Host too slow to judge:')),
        [`Host too slow to judge: ${runner === 'Board' ? 'P3' : 'P4'} ${process.env.TZ ?? 'UTC'} 390 ${runner === 'Board' ? 'board-live' : 'results'}, k = 3.50× (cap 3×); absolute guards applied`]);
    }
  }
  for (const source of ['browser-p3.mjs', 'browser-p4.mjs']) {
    const caller = readFileSync(new URL(`../scripts/${source}`, import.meta.url), 'utf8');
    assert.equal(caller.match(/reportCalibration\(/g)?.length, 1, 'production caller writes once');
    assert.match(caller, /try \{\s+await run(?:Results)?Budget\([^\n]+traces: budgetTrace[^\n]+\n\s+\} finally \{\s+reportCalibration\(PROBE_CALIBRATION, budgetTrace, undefined, \{ phase: 'P[34]', zone:/);
  }
});

test('JOED-187 (k): over-cap timing FAIL labels end with the absolute-guard explanation', async () => {
  const suffix = 'host too slow to judge (absolute guards applied)';
  for (const runner of ['Board', 'Results']) {
    for (const sample of [{ patchMs: 45, switchMs: 45 }, { taskMs: 125 }]) {
      const run = await ratioRun(runner, sample, { probe: ratioProbe(35) });
      const failures = run.checks.filter(c => !c.ok);
      assert.ok(failures.length > 0);
      assert.ok(failures.every(c => c.name.endsWith(suffix)));
    }
  }
});

test('JOED-187 L1: over-cap functional failures keep their labels and passing timing names stay stable', async () => {
  for (const runner of ['Board', 'Results']) {
    const samples = runner === 'Board' ? [{ worker: false }, { mainThreadAccount: 1 }, { pushes: 0 }]
      : [{ worker: false }, { mainThreadResults: 1 }, { renders: 0 }];
    for (const sample of samples) {
      const slow = await ratioRun(runner, sample, { probe: ratioProbe(35) });
      const normal = await ratioRun(runner, sample, { probe: ratioProbe(10) });
      assert.ok(slow.checks.some(c => !c.ok));
      assert.deepEqual(slow.checks.map(c => c.name), normal.checks.map(c => c.name));
      assert.ok(slow.checks.every(c => !c.name.includes('host too slow to judge')));
    }
    const names = [];
    for (const median of [10, 35, 42]) {
      const run = await ratioRun(runner, {}, { probe: ratioProbe(median) });
      assert.ok(run.checks.every(c => c.ok));
      names.push(run.checks.map(c => c.name));
    }
    assert.deepEqual(names[1], names[0]);
    assert.deepEqual(names[2], names[0]);
  }
});

test('JOED-187 L3: both runners retain the first over-cap attempt when the re-measure throws', async () => {
  for (const runner of ['Board', 'Results']) {
    const summaries = [], traces = [];
    const error = new Error('quiet wait failed');
    await assert.rejects(ratioRun(runner, { patchMs: 60, switchMs: 60, historyMs: 130 }, {
      probe: ratioProbe(35), traces, summaryWriter: text => summaries.push(text),
      waitForQuiet: async () => { throw error; },
    }), error);
    assert.equal(traces.length, 1);
    assert.equal(traces[0].hostTooSlowToJudge, true);
    assert.equal(summaries.length, 1);
    assert.ok(summaries[0].includes(`Host too slow to judge: ${runner === 'Board' ? 'P3' : 'P4'} ${process.env.TZ ?? 'UTC'} 390`));
  }
});

test('JOED-187 L3: production budget collection reports on errors and skipped budgets write nothing', async () => {
  for (const phase of ['P3', 'P4']) {
    const caller = readFileSync(new URL(`../scripts/browser-${phase.toLowerCase()}.mjs`, import.meta.url), 'utf8');
    // Include the worker barrier so a budget cannot silently start under
    // load or inherit the shorter waits used by functional checks.
    const start = caller.indexOf("  await workers.join();");
    assert.ok(start >= 0);
    const end = phase === 'P3' ? caller.indexOf("\n\n\n  if (run('design'))", start)
      : caller.indexOf("\n  timing.enter('host-timezone');", start);
    assert.ok(end > start);
    const collection = caller.slice(start, end);
    for (const enabled of [false, true]) {
      const summaries = [], events = [];
      const error = new Error('runner failed');
      const runner = async ({ traces }) => {
        events.push('measure');
        traces.push({ viewport: '1024', kind: phase === 'P3' ? 'board-live' : 'results', hostTooSlowToJudge: true, k: 3.5, cap: 3 });
        throw error;
      };
      const promise = runInNewContext(`(async () => { ${collection} })()`, {
        workers: { async join() { await Promise.resolve(); events.push('joined'); } },
        functionalWaits: (_, enabled) => events.push(['functional', enabled]),
        run: () => enabled, view: () => true, page: {}, newBoard() {}, check() {}, CI_GUARD,
        probeSource: {}, budgetTrace: null, runBudget: runner, runResultsBudget: runner,
        PROBE_CALIBRATION: ratioCalibration(), process: { env: { TZ: 'Europe/Vienna' } }, expectedTimeZone: 'Europe/Vienna',
        reportCalibration: (record, traces, writer, context) => {
          assert.equal(writer, undefined);
          ratioGuard.reportCalibration(record, traces, text => summaries.push(text), context);
        },
      });
      if (enabled) {
        await assert.rejects(promise, error);
        assert.equal(summaries.length, 1);
        assert.ok(summaries[0].includes(`Host too slow to judge: ${phase} Europe/Vienna 1024`));
      } else {
        await promise;
        assert.equal(summaries.length, 0);
      }
      assert.deepEqual(events, enabled ? ['joined', ['functional', false], 'measure'] : ['joined']);
    }
  }
});

test('JOED-187 (l): uncalibrated and within-cap attempts add no host-too-slow summary line or label', async () => {
  for (const runner of ['Board', 'Results']) {
    for (const options of [{ calibration: { status: 'uncalibrated', cap: 3 }, probe: ratioProbe(100) }, { probe: ratioProbe(16) }, { probe: ratioProbe(30) }]) {
      const summaries = [];
      const run = await ratioRun(runner, { patchMs: 130, switchMs: 130 }, { ...options, summaryWriter: text => summaries.push(text) });
      assert.equal(summaries.length, 1);
      assert.doesNotMatch(summaries[0], /Host too slow to judge:/);
      assert.ok(run.checks.some(c => !c.ok));
      assert.ok(run.checks.every(c => !c.name.includes('host too slow to judge')));
    }
  }
});

test('JOED-187 M2: both runners fall back on host or Chrome mismatch and scale on exact match', async () => {
  for (const runner of ['Board', 'Results']) {
    for (const runSource of [{ host: 'ubuntu-latest', chrome: 'HeadlessChrome fixture' }, { host: 'quiet-fixture', chrome: 'new Chrome' }, { host: 'quiet-fixture', chrome: 'HeadlessChrome fixture' }]) {
      const exact = runSource.host === 'quiet-fixture' && runSource.chrome === 'HeadlessChrome fixture';
      const run = await ratioRun(runner, { patchMs: 60, switchMs: 60 }, { runSource });
      assert.equal(run.checks.every(c => c.ok), exact);
      assert.ok(run.traces.every(r => r.k === (exact ? 1.6 : 1)));
      if (!exact) {
        assert.ok(run.checks.every(c => c.detail.measurements.every(m => /calibration is for .*this run is .*absolute guards/.test(m.ratioReason))));
        const table = runner === 'Board' ? budgetTable(run.traces, CI_GUARD) : resultsBudgetTable(run.traces, CI_GUARD);
        assert.ok(table.includes(`this run is ${runSource.host}/${runSource.chrome}: absolute guards`));
      }
    }
  }
});

test('JOED-187 L3: both runners round fractional limits in check names without rounding measurements', async () => {
  for (const runner of ['Board', 'Results']) {
    const run = await ratioRun(runner, { patchMs: 80, switchMs: 80, historyMs: 190, taskMs: 200 }, { probe: ratioProbe(13.740000000000002) });
    const names = run.checks.map(c => c.name).join('\n');
    assert.match(names, /at most 55\.0 ms/);
    assert.match(names, /171\.8 ms/);
    assert.doesNotMatch(names, /54\.96000000000001|171\.750000/);
    assert.ok(run.checks.every(c => c.detail.measurements.every(m => m.limitMs.patchMs === 40 * m.k)));
  }
});

test('JOED-187 (b): k = 1.6 scales patch, history, cold render, Results render and long-task limits', async () => {
  for (const runner of ['Board', 'Results']) {
    for (const [factor, pass] of [[1.5, true], [1.7, false]]) {
      const run = await ratioRun(runner, runner === 'Board' ? { patchMs: factor * 40 } : { switchMs: factor * 40 });
      assert.equal(run.checks.every(c => c.ok), pass);
      assert.ok(run.traces.every(row => row.k === 1.6 && row.limitMs.patchMs === 64 && row.limitMs.historyMs === 200 && row.limitMs.taskMs === 200));
      assert.equal(runner === 'Board' ? run.loads.live : run.loads['390'], pass ? 1 : 2);
    }
    for (const [taskMs, pass] of [[199.9, true], [200, false], [210, false]]) {
      const run = await ratioRun(runner, { taskMs });
      assert.equal(run.checks.every(c => c.ok), pass);
      assert.equal(runner === 'Board' ? run.loads.live : run.loads['390'], pass ? 1 : 2);
    }
  }
  for (const [historyMs, pass] of [[190, true], [200, true], [210, false]]) {
    const run = await ratioRun('Board', { historyMs });
    assert.equal(run.checks.every(c => c.ok), pass);
    assert.deepEqual(run.loads, { cold: pass ? 1 : 2, live: pass ? 1 : 2 });
    assert.ok(run.checks.filter(c => 'historyBudget' in c.detail.conditions || 'renderBudget' in c.detail.conditions).every(c => c.ok === pass));
  }
});

test('JOED-187 (c/d): above-cap attempts use absolute guards: 35 ms passes, 45 ms fails; the cap is inclusive', async () => {
  for (const runner of ['Board', 'Results']) {
    for (const [patchMs, pass] of [[35, true], [45, false]]) {
      const over = await ratioRun(runner, { patchMs, historyMs: patchMs, switchMs: patchMs, taskMs: null }, { probe: ratioProbe(35) });
      assert.equal(over.checks.every(c => c.ok), pass);
      assert.ok(over.traces.every(r => r.k === 3.5 && r.hostTooSlowToJudge && r.limitMs.patchMs === 40 && r.limitMs.historyMs === 125 && r.limitMs.taskMs === 125));
      assert.equal(runner === 'Board' ? over.loads.live : over.loads['390'], pass ? 1 : 2);
      assert.ok(over.checks.every(c => c.detail.measurements.every(m => m.hostTooSlowToJudge === true)));
      assert.ok(over.checks.filter(c => !c.ok && Object.keys(c.detail.conditions).some(k => TIMING_GUARDS.includes(k)))
        .every(c => /k = 3\.50× \(cap 3×\); host too slow to judge \(absolute guards applied\)$/.test(c.name)));
      assert.ok(over.checks.filter(c => c.ok).every(c => !c.name.includes('host too slow to judge')));
      assert.ok(over.checks.every(c => !('hostTooSlowToJudge' in c.detail.conditions)), 'the flag records evidence, not an extra failure condition');
    }
    const atCap = await ratioRun(runner, { patchMs: 110, switchMs: 110, historyMs: 300, taskMs: 350 }, { probe: ratioProbe(30) });
    assert.ok(atCap.checks.every(c => c.ok));
    assert.ok(atCap.traces.every(r => r.k === 3 && !r.hostTooSlowToJudge && r.attempts === 1));
    for (const [taskMs, pass] of [[124.9, true], [125, false]]) {
      const over = await ratioRun(runner, { taskMs, historyMs: 125 }, { probe: ratioProbe(35) });
      assert.equal(over.checks.every(c => c.ok), pass, 'above cap preserves the absolute task boundary');
    }
  }
});

test('JOED-187: each re-measure uses its own probe and ratio, and functional failures still close the retry path', async () => {
  for (const runner of ['Board', 'Results']) {
    let calls = 0;
    const probe = async () => ratioProbe(++calls % 2 ? 35 : 16)();
    const cleared = await ratioRun(runner, { patchMs: 60, switchMs: 60, historyMs: 180, taskMs: 190 }, { probe });
    assert.ok(cleared.checks.every(c => c.ok));
    assert.deepEqual(Array.from(cleared.traces, r => r.k), runner === 'Board' ? [3.5, 1.6, 3.5, 1.6] : [3.5, 1.6]);
    assert.ok(cleared.traces.every(r => r.attempts === 2));
    const functional = await ratioRun(runner, { worker: false }, { probe: ratioProbe(35) });
    assert.ok(functional.traces.every(r => r.attempts === 1));
    assert.ok(functional.checks.some(c => !c.ok && c.detail.conditions.worker === false));
    // A slower second host can independently exceed the cap after an ordinary
    // scaled timing breach; it remains a red final measurement.
    calls = 0;
    const final = await ratioRun(runner, { patchMs: 70, switchMs: 70, historyMs: 210 }, { probe: async () => ratioProbe(++calls % 2 ? 16 : 35)() });
    assert.ok(final.checks.some(c => !c.ok && /host too slow to judge.*absolute guards/.test(c.name)));
    assert.ok(final.checks.some(c => c.detail.measurements.some(m => m.hostTooSlowToJudge === true)));
  }
});

test('JOED-187 (a/d): calibrated k = 1 and faster-than-quiet probes preserve all 12 baseline decisions and waits', async () => {
  for (const limits of [CI_GUARD, REFERENCE_BUDGET]) {
    for (const second of [{}, { worker: false }, { taskMs: 130 }]) {
      for (const runner of ['Board', 'Results']) {
        const run = async (calibration, medianMs) => {
          const options = { limits, calibration, probe: ratioProbe(medianMs) };
          return runner === 'Board' ? simulatedBudget({ ...options, cold: [{ taskMs: 130 }, second], live: [{ patchMs: 41 }, second] })
            : simulatedResultsBudget({ ...options, samples: { 390: [{ switchMs: 41 }, second] } });
        };
        const baseline = await run({ status: 'uncalibrated', cap: 3 }, 10);
        for (const medianMs of [5, 10]) {
          const actual = await run(ratioCalibration(), medianMs);
          assert.deepEqual(actual.loads, baseline.loads);
          assert.deepEqual(actual.events, baseline.events);
          assert.deepEqual(Array.from(actual.checks, c => [c.name, c.ok, JSON.stringify(c.detail.conditions)]), Array.from(baseline.checks, c => [c.name, c.ok, JSON.stringify(c.detail.conditions)]));
          assert.ok(actual.traces.every(r => r.k === 1));
        }
      }
    }
  }
});

test('JOED-187 (e): a missing or malformed probe falls back to k = 1 with visible evidence on every attempt', async () => {
  for (const runner of ['Board', 'Results']) {
    for (const probe of [async () => { throw new Error('probe missing'); }, async () => ({ medianMs: 16 })]) {
      const run = await ratioRun(runner, { patchMs: 60, switchMs: 60 }, { probe });
      assert.ok(run.checks.some(c => !c.ok));
      assert.ok(run.traces.every(r => r.k === 1 && r.limitMs.patchMs === 40 && r.probe === null && /probe unavailable: k = 1/.test(r.ratioReason)));
      assert.ok(run.checks.every(c => c.detail.measurements.every(m => m.k === 1 && /probe unavailable/.test(m.ratioReason))));
      const table = runner === 'Board' ? budgetTable(run.traces, CI_GUARD) : resultsBudgetTable(run.traces, CI_GUARD);
      assert.match(table, /probe unavailable: k = 1, absolute guards/);
      assert.match(table, /calibrated: run 41276169961/);
    }
  }
});

test('JOED-187 (i): single and repeated failure lines retain per-attempt k and limitMs before offendingTasks within 2400 characters', async () => {
  for (const runner of ['Board', 'Results']) {
    for (const functional of [false, true]) {
      const run = await ratioRun(runner, { patchMs: 80, switchMs: 80, taskMs: 210, ...(functional ? { worker: false } : {}) });
      const messages = [], original = console.error;
      try {
        console.error = line => messages.push(line);
        const gate = createGate('unused');
        for (const c of run.checks.filter(c => !c.ok)) gate.check('budget', c.name, c.ok, { ...c.detail, offendingTasks: [{ attribution: 'x'.repeat(5000) }] });
      } finally { console.error = original; }
      assert.ok(messages.length > 0);
      for (const message of messages) {
        assert.ok(message.indexOf('"measurements"') < message.indexOf('"offendingTasks"'));
        assert.ok(message.indexOf('calibrated: run 41276169961') < message.indexOf('"offendingTasks"'));
        assert.ok(message.includes('calibrated: run 41276169961'));
        const measurements = JSON.parse(message.match(/"measurements":(\[.*?\])/)[1]);
        assert.equal(measurements.length, functional ? 1 : 2);
        for (const m of measurements) { assert.equal(m.k, 1.6); assert.equal(m.hostTooSlowToJudge, false); assert.deepEqual(m.limitMs, { patchMs: 64, historyMs: 200, taskMs: 200 }); }
        const detail = message.slice(message.indexOf(': {') + 2);
        assert.ok(detail.length <= 2400);
      }
    }
  }
});

test('JOED-187 (f): Board and Results runners select their exact width and kind calibration', async () => {
  const calibration = ratioCalibration();
  calibration.quiet['390']['board-live'].medianMs = 100;
  calibration.quiet['1440'].results.medianMs = 20;
  const options = { runSource: { host: 'quiet-fixture', chrome: 'HeadlessChrome fixture' }, calibration, probe: ratioProbe(16) };
  const board = await simulatedBudget({ ...options, viewports: ['1440'], cold: [{ historyMs: 190 }], live: [{ patchMs: 60 }] });
  assert.ok(board.checks.every(c => c.ok));
  assert.ok(board.traces.every(row => row.viewport === '1440' && row.k === 1.6));
  const results = await simulatedResultsBudget({ ...options, samples: { 1440: [{ switchMs: 60 }, { switchMs: 60 }] } });
  assert.ok(results.checks.some(c => !c.ok));
  assert.ok(results.traces.every(row => row.viewport === '1440' && row.k === 1));
});
