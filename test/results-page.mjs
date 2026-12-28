// Exercise the actual Results renderer and controls with extreme-year clocks.
// RESULTS_PAGE_PARENT=1 replays these assertions against d848cd0, in memory.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { htmlDocument } from './fixtures/preview-dom.mjs';

const root = new URL('../', import.meta.url);
const moduleUrl = file => new URL(`public/joe/${file}`, root);
function sourceModule(file, revision, modelUrl) {
  const url = moduleUrl(file);
  const source = execFileSync('git', ['show', `${revision}:public/joe/${file}`], { cwd: root, encoding: 'utf8' });
  const absolute = source.replace(/from (['"])(\.[^'"]+)\1/g, (_match, _quote, specifier) => {
    const target = specifier === './results-model.js' && modelUrl ? modelUrl
      : new URL(specifier === './time.mjs' || specifier.startsWith('./contracts/') ? `../../${specifier.slice(2)}` : specifier, url).href;
    return `from ${JSON.stringify(target)}`;
  });
  return `data:text/javascript,${encodeURIComponent(absolute)}`;
}
async function loadPage(revision) {
  // preview-dom resolves the shipped imports. Only a historical replay needs
  // to rewrite sources and embed the model in the renderer's module URL.
  const modelUrl = revision ? sourceModule('results-model.js', revision) : moduleUrl('results-model.js');
  const pageUrl = revision ? sourceModule('results.js', revision, modelUrl) : moduleUrl('results.js');
  return Promise.all([import(pageUrl), import(modelUrl)]);
}
const replay = process.env.RESULTS_PAGE_PARENT === '1';
const [page, M] = await loadPage(replay ? 'd848cd0' : null);
const ALL = ['j', 'joe', 'joel'];
const rollover = '9999-12-31T23:30:00.000Z';
const fixture = JSON.parse(readFileSync(new URL('fixtures/results/exact-decimals.json', root), 'utf8'));
function record(date, closedAt, { partial = false, trackingStart = date, net = '7' } = {}) {
  const template = fixture.trades[0];
  const trade = { ...template, id: 'rt-page-date', desk: 'j', symbol: 'KO', openedAt: closedAt, closedAt,
    fx: { ...template.fx, observedAt: closedAt }, grossEur: { amount: net, currency: 'EUR' },
    netEur: { amount: net, currency: 'EUR' }, feesEur: { amount: '0', currency: 'EUR' } };
  const day = structuredClone(fixture.days[0]);
  Object.assign(day, { date, ...(partial ? { coverage: 'partial', partialReasons: ['capture_gap'] } : {}) });
  for (const id of ALL) Object.assign(day.desks[id], { trades: id === 'j' ? 1 : 0,
    realisedNet: { amount: id === 'j' ? net : '0', currency: 'EUR' }, fees: { amount: '0', currency: 'EUR' } });
  return { ...fixture, trackingStart, days: [day], trades: [trade] };
}
function context(value, now) {
  const ix = M.indexResults(value);
  return { now, states: { results: { state: 'fresh', value: { index: ix } } }, feeds: {} };
}
function capture(t, target = page) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'document'), state = { ...target.RS }, nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { innerHTML: '', textContent: '', clientWidth: 0, clientHeight: 0,
      querySelector: () => null, querySelectorAll: () => [] });
    return nodes.get(id);
  };
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    if (before) Object.defineProperty(globalThis, 'document', before);
    else delete globalThis.document;
    Object.assign(target.RS, state);
    target.requestResultsRoute('');
    target.forgetResults();
  };
  t.after(restore);
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true,
    value: { querySelector: node, querySelectorAll: () => [], activeElement: null } });
  Object.assign(target.RS, { period: 'week', anchor: null, sel: null, desk: 'all', cal: null, moved: false });
  target.forgetResults();
  // The calendar is queried repeatedly between renders. Reparse only when
  // the renderer has changed the markup of the panel under inspection.
  const dom = id => {
    const panel = node(id);
    if (panel.parsed?.innerHTML !== panel.innerHTML) panel.parsed = htmlDocument(panel.innerHTML);
    return panel.parsed;
  };
  return { node, dom, restore, cell: date => dom('#cal').querySelector(`[data-day="${date}"]`) };
}
function select(date, period = 'week') {
  Object.assign(page.RS, { period, anchor: date, sel: date, cal: M.ymOf(date), moved: true });
}

test('calendar: alternating keys stay independent through array mutations, date steps and cache churn', () => {
  const today = '10000-01-01';
  for (let year = 0; year < 600; year++) {
    const key = M.dateKey(year, 11, 31);
    const ym = M.ymOf(key);
    ym[0] = -1;
    assert.equal(M.addDays(today, -1), '9999-12-31');
    assert.equal(M.stepAnchor('month', key, 1, today, '0000-01-01'), M.dateKey(year + 1, 0, 1));
    assert.deepEqual(M.ymOf(today), [10000, 0]);
    assert.deepEqual(M.ymOf(key), [year, 11]);
    assert.equal(M.addDays(key, -1), M.dateKey(year, 11, 30));
  }
  assert.deepEqual(M.ymOf('0000-12-31'), [0, 11]);
});

test('calendar: civil day steps agree with Vienna midnight across year, offset and DST boundaries', () => {
  for (const [before, after] of [
    ['-0001-12-31', '0000-01-01'], ['0000-02-28', '0000-02-29'], ['0099-12-31', '0100-01-01'],
    ['1893-03-31', '1893-04-01'], ['1949-12-31', '1950-01-01'], ['2000-02-29', '2000-03-01'],
    ['2026-03-29', '2026-03-30'], ['2026-10-25', '2026-10-26'], ['2199-12-31', '2200-01-01'],
    ['9999-12-31', '10000-01-01'], ['10000-02-28', '10000-02-29'],
  ]) {
    assert.equal(M.addDays(before, 1), after);
    assert.equal(M.addDays(after, -1), before);
    const midnight = M.viennaMidnight(after);
    assert.equal(M.viennaDate(midnight - 1), before);
    assert.equal(M.viennaDate(midnight), after);
  }
});

test('calendar: normalized dates still fail invalid routes and non-string keys are coerced on each read', () => {
  for (const [key, normalized] of [
    ['1900-02-29', '1900-03-01'], ['2026-02-29', '2026-03-01'], ['0099-13-01', '0100-01-01'],
    ['-0000-01-01', '0000-01-01'], ['02024-02-29', '2024-02-29'], ['10000-02-30', '10000-03-01'],
  ]) {
    assert.equal(M.addDays(key, 0), normalized);
    assert.equal(M.parseResultsRoute(`date=${key}`).date, null);
    assert.equal(M.addDays(normalized, 0), normalized);
  }
  const dates = ['0099-12-31', '2024-02-29', 'invalid'];
  const key = { toString: () => dates.shift() };
  assert.deepEqual(M.ymOf(key), [99, 1]);
  assert.throws(() => M.ymOf(key), TypeError);
});

for (const [date, now] of [['0000-01-01', '0000-01-01T12:00:00.000Z'], ['0999-06-15', '0999-06-15T10:00:00.000Z']]) {
  test(`JOED-168 page: ${date} today, day rollup, trade list and calendar share the canonical key`, t => {
    const c = capture(t), ctx = context(record(date, now), now);
    page.choosePeriod('day', page.resultsView(ctx));
    page.renderResults(ctx);
    assert.equal(page.resultsToday(now), date);
    assert.equal(page.RS.sel, date);
    assert.equal(c.dom('#daypanel').querySelectorAll('.trow').length, 1);
    const trades = c.dom(replay ? '#tiles' : '#headlineTiles').querySelector('[data-tile="trades"] .tval');
    assert.equal(trades.textContent, '1');
    assert.match(c.cell(date).getAttribute('aria-label'), /1\u00a0trade/);
    assert.equal(c.cell(date).getAttribute('aria-pressed'), 'true');
  });
}

for (const [date, instant, clock] of [
  ['0000-01-01', '0000-01-01T12:00:00.000Z', '13:05'],
  ['0999-06-15', '0999-06-15T10:00:00.000Z', '11:05'],
  ['10000-01-01', rollover, '00:30'],
]) {
  test(`JOED-168 page: Day trade closing at ${instant} shows ${clock}`, t => {
    const c = capture(t), ctx = context(record(date, instant), instant);
    select(date, 'day');
    page.renderResults(ctx);
    const rows = c.dom('#daypanel').querySelectorAll('.trow');
    assert.equal(rows.length, 1);
    const closed = rows[0].querySelectorAll('.meta-unit').find(unit => unit.textContent.startsWith('closed '));
    assert.equal(closed?.textContent, `closed ${clock} ·`);
  });
}

test('JOED-168 page: rollover renders December 31 as past, in-period, with its boundary-week amount', t => {
  const c = capture(t), ctx = context(record('9999-12-31', '9999-12-31T12:00:00.000Z'), rollover);
  assert.equal(page.resultsToday(rollover), '10000-01-01');
  select('9999-12-31');
  page.renderResults(ctx);
  assert.equal(c.cell('9999-12-31').getAttribute('disabled'), null);
  assert.equal(c.cell('9999-12-31').classList.contains('fut'), false);
  assert.equal(c.cell('9999-12-31').classList.contains('inper'), true);
  const week = c.dom('#cal').querySelectorAll('.wk').find(w => w.getAttribute('aria-label').includes('27'));
  assert.match(week.textContent, /1\u00a0day.*\+7,00/);
  assert.equal(c.node('#nextMonth').disabled, false);
});

test('JOED-168 page: expanded-year day cells show 15 and future cells stay disabled', t => {
  const c = capture(t), ctx = context(record('9999-12-31', '9999-12-31T12:00:00.000Z'), rollover);
  page.renderResults(ctx);
  const future = c.cell('10000-01-15');
  assert.equal(future.querySelector('.grid-date').textContent, '15');
  assert.equal(future.classList.contains('fut'), true);
  assert.notEqual(future.getAttribute('disabled'), null);
  assert.equal(c.cell('10000-01-01').classList.contains('today'), true);
  assert.equal(c.node('#prevMonth').disabled, false);
  assert.equal(c.node('#nextMonth').disabled, true);
});

test('JOED-168 page: Next and Prev traverse the year boundary and stop at today and the tracking floor', t => {
  const c = capture(t), ctx = context(record('9999-12-31', '9999-12-31T12:00:00.000Z', { trackingStart: '9999-12-01' }), rollover);
  const view = page.resultsView(ctx);
  select('9999-12-20');
  page.renderResults(ctx);
  assert.equal(c.node('#nextPer').disabled, false);
  assert.equal(c.node('#prevPer').disabled, false);
  page.stepPeriod(1, view);
  assert.equal(page.RS.sel, '9999-12-27');
  page.renderResults(ctx);
  assert.equal(c.node('#nextPer').disabled, true);
  page.stepPeriod(-1, view);
  assert.equal(page.RS.sel, '9999-12-20');
  select('9999-08-01');
  page.renderResults(ctx);
  assert.equal(c.node('#prevPer').disabled, true);
});

test('JOED-168 page: YTD replaces selected year 1000 with year 10000', t => {
  capture(t);
  select('1000-06-15');
  page.choosePeriod('ytd', { today: page.resultsToday(rollover) });
  assert.equal(page.RS.anchor, '10000-01-01');
  assert.equal(page.RS.sel, '10000-01-01');
  assert.deepEqual(page.RS.cal, [10000, 0]);
  assert.equal(M.periodOf(page.RS.period, page.RS.anchor, '10000-01-01').start, '10000-01-01');
});

test('JOED-168 page: selectDay accepts past December 31 and rejects future dates and dates before tracking', t => {
  capture(t);
  const view = { today: page.resultsToday(rollover), trackingStart: '9999-12-01' };
  assert.equal(page.selectDay('9999-12-31', view), true);
  assert.equal(page.RS.sel, '9999-12-31');
  assert.equal(page.selectDay('10000-01-02', view), false);
  assert.equal(page.selectDay('9999-07-31', view), false);
  assert.equal(page.RS.sel, '9999-12-31');
});

test('JOED-168 page: immediate route applies past December 31 against year-10000 today', t => {
  capture(t);
  assert.equal(page.applyResultsRoute('date=9999-12-31', { today: page.resultsToday(rollover), trackingStart: '9999-12-01' }), true);
  assert.equal(page.RS.sel, '9999-12-31');
  assert.equal(page.RS.anchor, '9999-12-31');
});

test('JOED-168 page: pending route settles to December 31 when the authoritative clock arrives', t => {
  capture(t);
  const view = page.resultsView(context(record('9999-12-31', '9999-12-31T12:00:00.000Z'), rollover));
  assert.equal(page.requestResultsRoute('date=9999-12-31'), true);
  assert.equal(page.settleResultsRoute({ ...view, clock: false }), false);
  assert.equal(page.settleResultsRoute(view), true);
  assert.equal(page.RS.sel, '9999-12-31');
  assert.equal(page.resultsRoutePending(), false);
});

test('JOED-168 page: emitted expanded-year URL restores its selected date', t => {
  capture(t);
  const view = { today: page.resultsToday(rollover), trackingStart: '9999-12-01' };
  select('10000-01-01', 'day');
  const query = page.resultsUrl(view).split('?')[1];
  select('9999-12-31');
  assert.equal(page.applyResultsRoute(query, view), true);
  assert.equal(page.RS.sel, '10000-01-01');
});

test('malformed routes cancel pending links without changing the selected day or desk', t => {
  const c = capture(t), view = { today: '2026-03-01', trackingStart: '2026-01-01' };
  select('2026-02-28', 'day');
  page.chooseDesk('joe');
  const url = '#results?period=day&date=2026-02-28&desk=joe';
  for (const invalid of ['date=2026-02-29', 'date=2026-02-28%00', 'desk=constructor&period=__proto__']) {
    assert.equal(page.requestResultsRoute('desk=j'), true);
    assert.equal(page.requestResultsRoute(invalid), false);
    assert.equal(page.settleResultsRoute({ ...view, clock: true, ix: {} }), false);
    assert.equal(page.applyResultsRoute(invalid, view), false);
    assert.equal(page.resultsUrl(view), url);
  }
  assert.equal(page.requestResultsRoute('period=week'), true);
  c.restore();
  assert.equal(page.resultsRoutePending(), false);
});

test('JOED-168 page: December 31 partial warning survives the expanded-year boundary', t => {
  const c = capture(t), ctx = context(record('9999-12-31', '9999-12-31T12:00:00.000Z', { partial: true }), rollover);
  select('9999-12-31');
  page.renderResults(ctx);
  assert.equal(c.cell('9999-12-31').classList.contains('day-incomplete'), true);
  assert.match(c.cell('9999-12-31').textContent, /Partial/);
  assert.match(c.cell('9999-12-31').getAttribute('aria-label'), /Partial: this day's record is incomplete/);
  ctx.now = '+010000-01-02T12:00:00.000Z';
  page.renderResults(ctx);
  assert.match(c.cell('9999-12-31').getAttribute('aria-label'), /Stale: still incomplete/);
});

test('JOED-168 page: modern output outside the stats and trade panel remains byte-identical to d848cd0', t => {
  // Keep the period and calendar checks independent of the trade panel.
  // The selected day's markup is identical across all five periods.
  const expected = {
    day: '69b83f32acf6a8f31b09902eed1c019dbb3ee97942f5c255efa29e82404f56b0',
    week: '444656911e4f92f3f7b5f7c7c3636a1549663d6944db2c0e0553768621e94a12',
    month: '1458bcaf172abeb95dfb1c79e4ffc0a44818cead6e7e241878b21f863be03004',
    ytd: '0df8101c8699d4c7feca978da7a019ac2c649dfcad99ca3a4de3f9efb5a740df',
    all: '77fdea1b229412354b5ae885ad66b83349ee54aee2f251a7d2adbc2fce6ebe36',
  };
  const expectedPanel = replay ? 'c747a42674d7af9dd8b3208a277dfc79b528b617dc5e62bd37a69c6ed2dfca76'
    : '2f5c21ae866d7d8322906a40866351c1cc9b5c3854fcdd496d64437b1411f521';
  const value = record('2026-10-14', '2026-10-14T12:00:00.000Z', { trackingStart: '2026-10-01' });
  const ctx = context(value, '2026-10-14T17:42:22.000Z');
  for (const period of ['day', 'week', 'month', 'ytd', 'all']) {
    const c = capture(t);
    select('2026-10-14', period);
    const url = page.renderResults(ctx);
    const output = { url, html: ['#rheroL', '#breakdown', '#cal', '#curveLegend', '#perLabel', '#calSum'].map(id => c.node(id).innerHTML),
      disabled: ['#prevPer', '#nextPer', '#prevMonth', '#nextMonth'].map(id => c.node(id).disabled) };
    assert.equal(createHash('sha256').update(JSON.stringify(output)).digest('hex'), expected[period], period);
    assert.equal(createHash('sha256').update(c.node('#daypanel').innerHTML).digest('hex'), expectedPanel, period);
    const values = id => c.dom(id).querySelectorAll('.tval').map(t => t.textContent);
    if (replay) {
      assert.deepEqual(values('#tiles'), ['1', '100%', '+€7,00', '—', '+€7,00/—', '+€7,00/—', '—', '+€7,00'], period);
    } else {
      assert.deepEqual(values('#headlineTiles'), ['1', '100%', '+€7,00', '—'], period);
      assert.equal(c.dom('#headlineTiles').querySelector('[data-tile="trades"] .tmean').textContent, '1 won · 0 lost', period);
      assert.deepEqual(values('#moreTiles'), ['—', '+€7,00/—', '+€7,00/—', '+€7,00'], period);
      assert.equal(c.dom('#periodResult').querySelector('.result-status').textContent, 'Result — · The desks’ money is not available', period);
    }
    c.restore();
  }
});

test('Results retries an interrupted render and ignores obsolete desk clicks during route changes', t => {
  const c = capture(t), date = '2026-10-14', now = date + 'T12:00:00.000Z';
  const ctx = context(record(date, now), now);
  ctx.feeds.data = { value: { desks: [null, { id: 'joe' }] } };
  ctx.feeds['fleet-config'] = { value: {} };
  ctx.states['desks.joe.equity'] = { state: 'fresh', value: { amount: '5000', currency: 'EUR' } };
  page.requestResultsRoute('period=day&desk=joe');
  page.chooseDesk('retired');
  assert.equal(page.resultsRoutePending(), true);
  const title = c.node('#bdTitle');
  Object.defineProperty(title, 'textContent', { configurable: true, set() { throw new Error('interrupted'); } });
  assert.throws(() => page.renderResults(ctx), /interrupted/);
  delete title.textContent;
  assert.equal(page.renderResults(ctx), '#results?period=day&date=2026-10-14&desk=joe');
  assert.equal(title.textContent, 'By desk · today');
  assert.match(c.dom('#daypanel').textContent, /No trades/);
  const view = page.resultsView(ctx);
  for (const [period, desk] of [['week', 'j'], ['all', 'joel'], ['month', 'joe'], ['day', 'j']]) {
    page.choosePeriod(period, view);
    page.chooseDesk(desk);
    assert.equal(page.renderResults(ctx), `#results?period=${period}&date=${date}&desk=${desk}`);
    assert.equal(c.dom('#daypanel').textContent.includes('KO'), desk === 'j');
  }
});

test('Results redraws when the board clock reaches a retained observation without a new feed', async t => {
  const c = capture(t), date = '2026-10-14', now = date + 'T12:00:00.000Z';
  const ctx = context(record(date, now), now);
  const { toColumns } = await import('../public/joe/history-model.js');
  const row = (second, historyBasis) => ({ t: date + 'T12:00:0' + second + '.000Z',
    desks: { j: { historyBasis, money: { equity: { amount: '5001', currency: 'EUR' } } } } });
  ctx.feeds.history = { value: { columns: toColumns([row(0, 'old'), row(1, 'new')]) } };
  page.chooseDesk('j');
  page.renderResults(ctx);
  assert.doesNotMatch(c.dom('#rheroL').querySelector('.say').textContent, /basis changed/);
  ctx.now = date + 'T12:00:01.000Z';
  page.renderResults(ctx);
  assert.match(c.dom('#rheroL').querySelector('.say').textContent, /basis changed/);
});

test('A future close in the selected month cannot inflate the visible calendar total', t => {
  const c = capture(t), now = '2026-10-14T12:00:00.000Z';
  const ctx = context(record('2026-10-15', '2026-10-15T12:00:00.000Z', { trackingStart: '2026-10-01' }), now);
  page.renderResults(ctx);
  assert.match(c.dom('#calSum').textContent, /No trades this month/);
  assert.equal(c.cell('2026-10-15').hasAttribute('disabled'), true);
});
