// Focused JOED-77 checks; no server, browser or full-suite runner.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { decimalUnits } from '../contracts/decimal.mjs';
import { panelStates } from '../contracts/panel-state.mjs';
import valid from '../fixtures/valid.json' with { type: 'json' };
import { copyText } from '../scripts/browser/shots.mjs';
const { boardStates } = await import('../public/joe/board-state.js');
const { joinUnits, eur, dateTimeFull, timeHM, timeHMS, viennaTimeHM, updatedShort } = await import('../public/joe/format.js');
const { STARTING_MONEY, SINCE_START, sinceStarts, exactMoney, exactCell, percentOf, todayBase, todayPercent, sincePercent, rankDesks } = await import('../public/joe/performance.js');
const { boardCaptionCell, sharesBoardCaption, heroLeft, cardStatus, percentHtml, positionsHtml, compactDesk,
  healthPop, desksEyebrow, deskScopeDetails, renderDesk, deskFacts, deskCard } = await builders('desk.js', ['deskCard']);
// JOED-156: the whole account (with Cash) has its own renderer.
const { accountSkeleton, cashPart } = await import('../public/joe/account.js');
const { cellReason, boardHealthPresentation } = await import('../public/joe/health.js');
const { tile, two } = await builders('results.js', ['tile', 'two']);
const { TERMS } = await import('../public/joe/terms.js');
const money = amount => ({ amount, currency: 'EUR' });
const cell = (amount, extra = {}) => ({ state: 'fresh', value: amount === null ? null : money(amount), retained: false, reason: null,
  valueReceivedAt: valid.data.receivedAt, ageSeconds: 9, ...extra });
// Clone the entire selection so each case owns its edits while cells and
// source amounts still refer to the same objects within a case.
function selection(seconds) {
  const feeds = { data: { value: valid.data } };
  const now = new Date(Date.parse(valid.data.receivedAt) + seconds * 1000).toISOString();
  return { feeds, now, states: panelStates(feeds, now) };
}
const fresh = selection(9), stale = selection(75);
const context = (source = fresh) => structuredClone(source);

const viennaReadings = [
  ['2026-10-24T23:59:59.999Z', '25 Oct 2026, 01:59:59'],
  ['2026-10-25T00:00:00.000Z', '25 Oct 2026, 02:00:00 CEST'],
  ['2026-10-25T00:30:15.000Z', '25 Oct 2026, 02:30:15 CEST'],
  ['2026-10-25T00:59:59.999Z', '25 Oct 2026, 02:59:59 CEST'],
  ['2026-10-25T01:00:00.000Z', '25 Oct 2026, 02:00:00 CET'],
  ['2026-10-25T01:30:15.000Z', '25 Oct 2026, 02:30:15 CET'],
  ['2026-10-25T01:59:59.999Z', '25 Oct 2026, 02:59:59 CET'],
  ['2026-10-25T02:00:00.000Z', '25 Oct 2026, 03:00:00'],
  ['2026-10-25T02:30:15.000Z', '25 Oct 2026, 03:30:15'],
  ['2026-10-14T00:30:15.000Z', '14 Oct 2026, 02:30:15'],
  ['2026-03-29T00:59:59.999Z', '29 Mar 2026, 01:59:59'],
  ['2026-03-29T01:00:00.000Z', '29 Mar 2026, 03:00:00'],
];

test('full timestamps name only Vienna’s repeated hour, including its first and last seconds', () => {
  for (const invalid of [null, 0, '2026-10-25', '2026-02-30T00:30:15.000Z']) {
    assert.equal(dateTimeFull(invalid), '—');
  }
  for (const [instant, expected] of viennaReadings) {
    assert.equal(dateTimeFull(instant), expected, instant);
    assert.equal(dateTimeFull(instant, 'Europe/Vienna'), expected, instant);
  }
});

test('the abbreviated Vienna reading names each offset once while compact clocks and other zones stay plain', () => {
  for (const [instant, reading, ny] of [
    ['2026-10-25T00:30:15.000Z', '02:30 CEST', '24 Oct 2026, 20:30:15'],
    ['2026-10-25T01:30:15.000Z', '02:30 CET', '24 Oct 2026, 21:30:15'],
  ]) {
    assert.equal(viennaTimeHM(instant), reading);
    assert.equal(timeHM(instant), '02:30');
    assert.equal(timeHMS(instant), '02:30:15');
    assert.equal(updatedShort(instant, '2026-10-24'), '02:30');
    assert.equal(dateTimeFull(instant, 'America/New_York'), ny);
  }
  assert.equal(viennaTimeHM('2026-10-25T02:30:15.000Z'), '03:30');
  for (const instant of ['2026-11-01T05:30:15.000Z', '2026-11-01T06:30:15.000Z']) {
    assert.equal(dateTimeFull(instant, 'America/New_York'), '1 Nov 2026, 01:30:15');
  }
});

function dataDetail(generatedAt, now = generatedAt) {
  const feeds = { data: { value: { ...valid.data, generatedAt, receivedAt: now } } };
  const states = panelStates(feeds, now);
  const doc = htmlDocument(healthPop({ states, feeds, now }, boardHealthPresentation(states, feeds, now)));
  const row = doc.querySelectorAll('dt').findIndex(dt => dt.textContent === 'Data');
  assert.notEqual(row, -1);
  return doc.querySelectorAll('dd')[row].textContent;
}

test('Board status details distinguish both fresh Data readings without changing the receipt age', () => {
  assert.equal(dataDetail('invalid', '2026-10-25T01:30:15.000Z'), 'Data time unknown · age unknown · refreshes every 15 s');
  for (const [instant, expected] of viennaReadings) {
    assert.equal(dataDetail(instant), `${expected} · 0 s old · refreshes every 15 s`, instant);
  }
  // The generation time can be on the other side of the change from its receipt.
  assert.equal(dataDetail('2026-10-25T00:59:59.999Z', '2026-10-25T01:00:00.000Z'),
    '25 Oct 2026, 02:59:59 CEST · 0 s old · refreshes every 15 s');
});

for (const [result, base, expected] of [
  ['50', '1000', 500n], ['-50', '1000', -500n], ['0', '1000', 0n],
  ['0.00000001', '0.000001', 100n], ['1', '32', 313n], ['-1', '32', -313n],
  ['1', '3', 3333n], ['-1', '3', -3333n],
]) test(`percent ${result} / ${base}: exact, signed and rounded once`, () => {
  assert.equal(percentOf(decimalUnits(result), decimalUnits(base)), expected);
});

test('zero, negative, unknown and inexact bases never produce a percentage', () => {
  for (const base of [0n, -1n, null, undefined, 100, '100']) assert.equal(percentOf(1n, base), null);
  for (const result of [null, undefined, 1, '1']) assert.equal(percentOf(result, 100n), null);
  for (const value of [null, money('bad'), money('0.000000001'), { amount: 10, currency: 'EUR' }, { amount: '10', currency: 'USD' }]) assert.equal(exactMoney(value), null);
});

test('Today divides by exact money at the start of today, including negative days', () => {
  const states = { 'today.dayPnl': cell('50'), 'today.equity': cell('1050') };
  assert.equal(todayPercent(states), 500n);
  states['today.dayPnl'] = cell('-50'); states['today.equity'] = cell('950');
  assert.equal(todayPercent(states), -500n);
  states['today.dayPnl'] = cell('0'); states['today.equity'] = cell('1000');
  assert.equal(todayPercent(states), 0n);
  states['today.dayPnl'] = cell('1000');
  assert.equal(todayPercent(states), null);
});

test('Today never rounds large money through a Number or subtracts rounded cents', () => {
  const states = { 'today.dayPnl': cell('10000000000000000000.00000001'), 'today.equity': cell('10000000000000000001.00000001') };
  assert.equal(todayPercent(states), 100000000000000000000000n);
  states['today.dayPnl'] = cell('0.00000001'); states['today.equity'] = cell('0.00000101');
  assert.equal(todayPercent(states), 100n);
});

test('Today omits percentage when both inputs lack receipt identity', () => {
  const states = {
    'today.dayPnl': cell('50', { valueReceivedAt: null }),
    'today.equity': cell('1050', { valueReceivedAt: null }),
  };
  assert.equal(todayPercent(states), null);
});

test('unknown, not-exact, retained, mismatched and estimated Today inputs omit %', () => {
  const states = { 'today.dayPnl': cell('50'), 'today.equity': cell('1050') };
  for (const key of Object.keys(states)) for (const extra of [
    { value: null }, { reason: 'not_exact_yet' }, { state: 'broken', reason: 'baseline_pending' },
    { state: 'not reported' }, { retained: true }, { valueReceivedAt: '2026-10-01T00:00:00.000Z' },
  ]) assert.equal(todayPercent({ ...states, [key]: { ...states[key], ...extra } }), null, `${key}: ${JSON.stringify(extra)}`);
  assert.equal(todayPercent(states, { method: 'session-open-estimate' }), null);
  const stale = Object.fromEntries(Object.entries(states).map(([k, c]) => [k, { ...c, state: 'stale', reason: 'snapshot_stale' }]));
  assert.equal(todayPercent(stale), null, 'a stopped feed keeps its state caption but cannot supply a percentage');
});

test('performance on a sparse snapshot preserves desk order and withholds unsupported percentages', () => {
  const order = Object.freeze(['joel', 'j', 'joe']);
  for (const states of [null, undefined, {}]) {
    assert.equal(todayBase(states), null);
    assert.equal(todayPercent(states), null);
    assert.equal(sincePercent(states), null);
    assert.deepEqual(rankDesks(states, order), order);
  }
  const states = Object.freeze({
    'desks.joel.totalPnl': cell('9999', { valueSource: { status: 'unavailable' } }),
    'desks.joe.totalPnl': cell('-0.00000001'),
  });
  assert.deepEqual(rankDesks(states, order), ['joe', 'joel', 'j']);
  const desks = Object.freeze([null, { id: 'joe', accounting: { periodStart: 'invalid' } },
    { id: 'j', accounting: { periodStart: '2026-09-11T03:59:59.999Z' } }]);
  const start = sinceStarts({ data: { value: { desks } } });
  assert.deepEqual(start.own, { j: SINCE_START, joe: null, joel: null });
  assert.equal(start.common, SINCE_START);
  const early = { id: 'j', accounting: { periodStart: '0999-01-01T04:30:00.000Z' } };
  assert.equal(sinceStarts({ data: { value: { desks: [early] } } }).own.j, '0998-12-31');
});

test('performance checks source availability and estimates on both the day cell and feed', () => {
  const states = { 'today.dayPnl': cell('1'), 'today.equity': cell('33') };
  const exact = { status: 'available', method: 'ib-daily-pnl' };
  assert.equal(todayPercent(states, exact), 313n);
  for (const source of [{ status: 'unavailable' }, { ...exact, reason: 'sod_missing' }, { ...exact, method: 'session-open-estimate' }]) {
    assert.equal(todayBase(states, source), null);
    const derived = { ...states, 'today.dayPnl': cell('1', { valueSource: source }) };
    assert.equal(todayPercent(derived), null);
    assert.equal(todayPercent(derived, exact), null);
  }
});

test('Since start retains established aggregate capital and suppresses unknown results', () => {
  assert.equal(STARTING_MONEY, decimalUnits('15000'));
  assert.equal(sincePercent({ 'today.totalPnl': cell('150') }), 100n);
  assert.equal(sincePercent({ 'today.totalPnl': cell('-150') }), -100n);
  for (const c of [null, cell(null), cell('150', { retained: true }), cell('150', { reason: 'not_exact_yet' })]) {
    assert.equal(exactCell(c), null);
    assert.equal(sincePercent({ 'today.totalPnl': c }), null);
  }
});

test('percentage display has two decimals, true minus, semantic tones and no invented dash', () => {
  assert.equal(percentHtml(null), '');
  for (const [value, text, tone] of [[313n, '+3,13 %', 'gain'], [-313n, '−3,13 %', 'loss'], [0n, '0,00 %', '']]) {
    const el = htmlDocument(percentHtml(value)).querySelector('.performance-pct');
    assert.equal(el.textContent, text);
    assert.equal(el.getAttribute('class'), `performance-pct${tone ? ` ${tone}` : ''}`);
  }
});

test('ranking is exact, descending, stable in current order, with unknown results last', () => {
  const order = ['j', 'joe', 'joel'];
  const states = { 'desks.j.totalPnl': cell('-10'), 'desks.joe.totalPnl': cell('0'), 'desks.joel.totalPnl': cell('10') };
  assert.deepEqual(rankDesks(states, order), ['joel', 'joe', 'j']);
  assert.deepEqual(order, ['j', 'joe', 'joel'], 'input order is not mutated');
  states['desks.j.totalPnl'] = cell('10');
  assert.deepEqual(rankDesks(states, ['joel', 'j', 'joe']), ['joel', 'j', 'joe']);
  states['desks.joe.totalPnl'] = cell(null);
  states['desks.j.totalPnl'] = cell('10000000000000000000.00000001');
  states['desks.joel.totalPnl'] = cell('10000000000000000000.00000002');
  assert.deepEqual(rankDesks(states, order), ['joel', 'j', 'joe']);
  assert.deepEqual(rankDesks({}, ['joel', 'joe', 'j']), ['joel', 'joe', 'j']);
});

test('hero keeps the desks’ four figures and promotes Since start beside Today; the whole account has its own block', () => {
  const ctx = context(), doc = htmlDocument(heroLeft(ctx));
  assert.equal(doc.querySelectorAll('[data-cell]').length, 4);
  assert.deepEqual(doc.querySelectorAll('.performance .primary').map(el => el.dataset.cell), ['hero.day', 'hero.since']);
  assert.equal(doc.querySelectorAll('.performance-pct').length, 2);
  // Amy's A4: every desk counts from 10 Sep 2026 (New York), so the label names the day.
  assert.equal(doc.querySelector('[data-cell="hero.since"] .term').textContent, 'Since 10\u00a0Sep');
  // JOED-153: the summary row is Open result and Desks' money; the kept holdings never enter a desk figure.
  assert.deepEqual(doc.querySelectorAll('.kpi dt').map(el => el.textContent), ['Open result', 'Desks’ money']);
  assert.match(htmlDocument(desksEyebrow(ctx.feeds.data.value)).textContent, /^Desks\d of 3 working$/);
  assert.ok(deskScopeDetails(ctx).includes(`${eur(STARTING_MONEY, false, 0)} of practice capital`));
  assert.doesNotMatch(doc.textContent, /kept holdings|after fees/i);
  assert.equal(doc.querySelector('[data-cell="hero.day"] .bn').textContent, '−€1,00');
  // JOED-156: the paper account, kept holdings included, and Cash are the whole-account block's, once.
  const whole = htmlDocument(accountSkeleton());
  assert.equal(whole.querySelector('#acctTitle').textContent, 'Whole paper account');
  assert.equal(whole.querySelector('.acct-eyebrow .scope-info').dataset.term, 'paperacct');
  assert.equal(htmlDocument(cashPart(ctx.states.paperCash)).querySelectorAll('[data-cash="acct.cash"]').length, 1);
  assert.doesNotMatch(heroLeft(ctx), /data-cash=|hero\.account/, 'neither is a desk figure');
});

// JOED-49's Cash on Desk is the whole account's (JOED-156): two decimals, the
// broker's exact lexeme in the name, and Desk's dash rules for every state.
test('Desk’s Cash, in the whole account, preserves exact values and keeps unavailable wording beside its dash', () => {
  for (const cash of [
    cell('12345.67890123'), cell('12345.67890123', { state: 'stale', reason: 'snapshot_stale' }),
    cell(null, { state: 'not reported', reason: 'feed_not_received' }),
    cell(null, { state: 'broken', reason: 'gateway_unconfirmed' }),
    cell(null, { state: 'broken', reason: 'source_unavailable' }),
    cell(null, { state: 'broken', reason: 'not_exact_yet' }),
    cell('12345.67890123', { state: 'broken', retained: true, reason: 'gateway_unconfirmed' }),
  ]) {
    const doc = htmlDocument(cashPart(cash)), actual = doc.querySelector('[data-cash="acct.cash"]');
    const hasValue = Boolean(cash.value && !cash.retained), why = cash.reason ? cellReason(cash.reason) : null;
    const plain = actual.textContent.replace(/\s+/g, ' ').trim(), name = actual.getAttribute('aria-label');
    assert.equal(name, actual.getAttribute('title'));
    assert.equal(actual.dataset.state, cash.state);
    assert.equal(actual.querySelector('b').textContent, hasValue ? '€\u00a012.345,68' : '—', 'two decimals, one unit, or a dash (an outage’s kept Cash is withheld)');
    assert.equal(Boolean(actual.querySelector('b.muted')), !hasValue);
    if (hasValue) {
      assert.equal(plain, `Cash € 12.345,68${why ? ` · ${why}` : ''}`);
      assert.equal(name, `Cash: EUR 12345.67890123${why ? ` · ${why}` : ''}`, 'the broker’s exact lexeme');
    } else if (cash.reason === 'not_exact_yet') {
      // JOED-148: a not-exact Cash is named like every other not-exact dash.
      assert.equal(plain, 'Cash — · not exact');
      assert.equal(name, 'Cash: not exact');
    } else {
      assert.equal(plain, `Cash — · ${why}`);
      assert.equal(name, `Cash ${why}`);
    }
    if (cash.reason === 'gateway_unconfirmed') assert.match(plain, /broker connection not confirmed/);
    if (cash.reason === 'snapshot_stale') assert.match(plain, /updates are late/);
  }
});

test('JOED-158 Cash: a shared missing-value reason stays in the account change line and in the Cash name', () => {
  const cash = cell(null, { state: 'broken', reason: 'source_unavailable' });
  const figure = htmlDocument(cashPart(cash, cash.reason)).querySelector('[data-cash="acct.cash"]');
  assert.equal(figure.textContent, 'Cash —');
  assert.equal(figure.getAttribute('aria-label'), 'Cash not reported by the broker');
  assert.equal(figure.getAttribute('title'), figure.getAttribute('aria-label'));
});

test('omitted Cash is a muted dash with the missing-data explanation beside it', () => {
  const ctx = context();
  delete ctx.states.paperCash;
  const figure = htmlDocument(cashPart(ctx.states.paperCash)).querySelector('[data-cash="acct.cash"]');
  assert.equal(figure.querySelector('b.muted').textContent, '—');
  assert.equal(figure.textContent.replace(/\s+/g, ' ').trim(), 'Cash — · no data received yet');
  assert.equal(figure.getAttribute('aria-label'), 'Cash no data received yet');
  assert.equal(figure.dataset.state, 'not reported');
});

// The fixture's open desk positions, as the fresh positions panel lists them.
const positionCount = ctx => ctx.states.positions.value.filter(row => row.quantity == null || decimalUnits(row.quantity) !== 0n).length;
test('AC-19 supporting captions and Cash explanation survive phone separator typography', () => {
  const ctx = context();
  delete ctx.states.paperCash;
  const hero = htmlDocument(heroLeft(ctx)), cash = htmlDocument(cashPart(ctx.states.paperCash));
  const labels = hero.querySelectorAll('.kpi').map(figure => figure.querySelector('.account-caption').children[0].textContent);
  const cashText = cash.querySelector('[data-cash]').textContent;
  for (const joinDot of [false, true]) {
    const captions = labels.map(label => joinUnits(label, { joinDot }));
    // Cash's explanation, in the whole account's details (JOED-156).
    const reason = joinUnits(cashText.replace(/\s+/g, ' ').trim().replace(/^Cash — · /, ''), { joinDot });
    assert.deepEqual(copyText(captions), [`${positionCount(ctx)}\u00a0position`, `started with ${eur(STARTING_MONEY, false, 0)} on 10\u00a0Sep`]);
    assert.equal(copyText(reason), 'no data received yet');
    if (joinDot) assert.match(joinUnits(cashText, { joinDot }), /—\u00a0·/);
  }
});

test('shared stale captions appear once, with local subtle state icons intact', () => {
  const ctx = context(stale), facts = deskFacts(ctx), board = boardCaptionCell(ctx), doc = htmlDocument(heroLeft(ctx, facts));
  assert.match(doc.querySelector('.board-caption').textContent, /As of 1 min ago · updates are late/);
  assert.doesNotMatch(doc.querySelector('.say').textContent, /updates are late/);
  assert.equal(doc.querySelector('[data-cell="hero.since"] .primary-caption').textContent, '');
  assert.equal(doc.querySelectorAll('.cell-state').length, 4);
  for (const id of ['j', 'joe', 'joel']) {
    const c = htmlDocument(deskCard(ctx, id, facts));
    assert.equal(c.querySelectorAll('.cell-state').length, 3);
    assert.doesNotMatch(c.querySelector('.spark-h').textContent, /updates are late/);
    assert.equal(cardStatus(id, [['Today', ctx.states[`desks.${id}.dayPnl`]]], board), '');
  }
});

test('different reasons, ages, retained observations and missing values keep local captions', () => {
  const ctx = context(stale), board = boardCaptionCell(ctx), original = ctx.states['today.openPnl'];
  assert.equal(sharesBoardCaption(original, board), true);
  for (const extra of [{ ageSeconds: 74 }, { state: 'broken' }, { retained: true }, { value: null }, { reason: 'producer_frozen' }]) {
    const c = { ...original, ...extra };
    assert.equal(sharesBoardCaption(c, board), false);
    assert.ok(cardStatus('j', [['Open positions', c]], board));
  }
  const differingAges = htmlDocument(cardStatus('j', [['Today', { ...original, ageSeconds: 90 }], ['Open positions', { ...original, ageSeconds: 150 }]], board));
  assert.equal(differingAges.querySelectorAll('.st').length, 2, 'different local ages never collapse into one caption');
  const data = ctx.feeds.data.value;
  data.totals.openPnl = null; (data.totals.reasons ??= {}).openPnl = 'open_pnl_unavailable';
  ctx.states = boardStates(ctx.feeds, ctx.now, ctx.states);
  const doc = htmlDocument(heroLeft(ctx));
  assert.equal(doc.querySelector('[data-cell="hero.open"] .bn').textContent, '—');
  assert.equal(doc.querySelector('[data-cell="hero.open"] .account-caption').children[0].textContent, 'Waiting on prices');
});

test('no snapshot keeps every original missing explanation and omits both percentages', () => {
  const ctx = { feeds: {}, now: valid.data.receivedAt, states: panelStates({}, valid.data.receivedAt) };
  const doc = htmlDocument(heroLeft(ctx));
  assert.equal(doc.querySelectorAll('.performance-pct').length, 0);
  assert.equal(boardCaptionCell(ctx), null);
  assert.match(doc.querySelector('.say').textContent, /No numbers yet/);
  assert.match(doc.querySelector('[data-cell="hero.since"] .primary-caption').textContent, /Not reported/);
});

test('per-desk base omission is explained and position open results retain native currency', () => {
  const ctx = context();
  assert.match(TERMS.since[1], /do not provide a starting base per desk/);
  for (const id of ['j', 'joe', 'joel']) assert.doesNotMatch(deskCard(ctx, id), /performance-pct/);
  ctx.states.positions.value = [{ desk: 'j', symbol: 'ABC', side: 'long', quantity: '1', scope: 'stage0',
    mark: { amount: '10', currency: 'USD' }, marketValue: { amount: '10', currency: 'USD' }, openPnl: { amount: '2', currency: 'USD' } }];
  const positions = positionsHtml(ctx);
  assert.equal(positions.sub, '1 open');
  assert.match(TERMS.positionscope[1], /each in its own currency/);
  assert.match(positions.html, /\$/);
});

test('Desk scope tips explain the figures outside phone toggles and read-only holdings', t => {
  for (const key of ['document', 'matchMedia']) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => { if (saved) Object.defineProperty(globalThis, key, saved); else delete globalThis[key]; });
  }
  const doc = htmlDocument(readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8'));
  globalThis.document = doc;
  globalThis.matchMedia = () => ({ matches: true });
  const grid = doc.querySelector('#desks');
  grid.children = grid.children.filter(n => typeof n !== 'string');
  doc.querySelector('#acctHero').innerHTML = accountSkeleton();
  const ctx = context();
  renderDesk(ctx);
  for (const [section, key, meaning, label] of [
    ['#acctHero', 'paperacct', /practice account, including the kept holdings\. Not real money\./, 'Account details'],
    ['#desksEyebrow', 'deskscope', /J, Joe and Joel.*Kept holdings.*midnight in New York.*after fees.*open positions.*until they close/],
    ['.hero-r .scope-row', 'session', /New York.*early closes/],
    ['.positions-section .scope-row', 'positionscope', /Desk positions only, each in its own currency/],
    ['.kept-section .scope-row', 'keptscope', /No desk may trade.*Results screen exclude them.*own currency/],
  ]) {
    const buttons = doc.querySelectorAll(`${section} .scope-info`);
    assert.equal(buttons.length, 1, section);
    const [button] = buttons;
    assert.equal(button.dataset.term, key);
    assert.equal(button.dataset.learn, '1');
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(button.getAttribute('aria-label'), label ?? `Learn about ${TERMS[key][0]}`);
    assert.equal(button.querySelector('use').getAttribute('href'), '#i-info');
    assert.match(TERMS[key][1], meaning);
  }
  assert.equal(doc.querySelectorAll('#scr-desk .scope-info').length, 5);
  assert.match(deskScopeDetails(ctx), /session bars.*trade record.*exchange rates.*after the close/);
  assert.equal(doc.querySelector('[data-desk-disclosure] .scope-info'), null);
  assert.ok(doc.querySelector('[data-keep]'));
  assert.equal(doc.querySelector('[data-keep] button, [data-keep] a, [data-keep] [tabindex]'), null);
});

test('all eight metric info buttons preserve their original term and explanation hooks', () => {
  for (const key of ['trades', 'won', 'avgtrade', 'dip', 'pf', 'typical', 'besttrade', 'bestday']) {
    const doc = htmlDocument(tile(key, '—', 'Unavailable'));
    const button = doc.querySelector('.metric-info');
    assert.equal(button.dataset.term, key);
    assert.equal(button.dataset.learn, '1');
    assert.equal(button.getAttribute('aria-label'), `Learn about ${TERMS[key][0]}`);
    assert.equal(button.textContent, '');
    assert.match(button.innerHTML || tile(key, '—', ''), /#i-info/);
  }
  const pair = htmlDocument(two('+€100.000,12', '−€99.999,99'));
  assert.equal(pair.querySelectorAll('.pair-value').length, 2);
  assert.equal(pair.textContent, '+€100.000,12/−€99.999,99');
});

// JOED-148 A4 (Amy 2026-10-29): Since start counts from 10 Sep 2026, New York,
// for all three desks; a desk's own accounting date wins for that desk.
test('JOED-148 A4: Since start names its day and its basis from the configured starting money', () => {
  assert.equal(SINCE_START, '2026-09-10');
  const ctx = context(), facts = deskFacts(ctx), doc = htmlDocument(heroLeft(ctx, facts));
  for (const node of doc.querySelectorAll('.cash-sizing')) node.remove();
  const since = doc.querySelector('[data-cell="hero.since"]');
  assert.equal(since.querySelector('.term').textContent, 'Since 10 Sep');
  assert.equal(since.querySelector('.pct-slot').textContent, '−0,01 %');
  assert.ok(deskScopeDetails(ctx, facts).includes(`Since start uses ${eur(STARTING_MONEY, false, 0)}`));
  assert.equal(since.querySelector('.primary-caption').textContent, '');
  assert.equal(since.querySelector('.phone-primary-note'), null);
  assert.match(TERMS.deskscope[1], /after fees.*Since start includes open positions/);
  assert.equal(doc.querySelector('[data-cell="hero.equity"] .account-caption').children[0].textContent, `started with ${eur(STARTING_MONEY, false, 0)} on 10 Sep`);
  for (const id of ['j', 'joe', 'joel']) {
    const card = htmlDocument(deskCard(ctx, id, facts));
    assert.equal(card.querySelectorAll('.dnums .term')[2].textContent, 'Since 10 Sep', id);
    assert.equal(htmlDocument(compactDesk(ctx, id, facts)).querySelectorAll('.compact-label')[1].textContent, 'Since 10 Sep');
  }
  assert.equal(sinceStarts(ctx.feeds).common, SINCE_START);
});

test('JOED-148 A4: a desk’s own accounting start wins; another Results start leaves the date off and Details flags it', () => {
  const ctx = context();
  ctx.feeds.data.value.desks[0].accounting = { periodStart: '2026-09-12T04:00:00.000Z', method: 'execution-fifo-net-current-fx' };
  assert.deepEqual(sinceStarts(ctx.feeds).days, { j: '2026-09-12', joe: SINCE_START, joel: SINCE_START });
  let doc = htmlDocument(heroLeft(ctx));
  assert.equal(doc.querySelector('[data-cell="hero.since"] .term').textContent, 'Since start', 'no single day for the household');
  for (const node of doc.querySelectorAll('.cash-sizing')) node.remove();
  assert.equal(doc.querySelector('[data-cell="hero.equity"] .account-caption').children[0].textContent, `started with ${eur(STARTING_MONEY, false, 0)}`);
  assert.equal(htmlDocument(deskCard(ctx, 'j')).querySelectorAll('.dnums .term')[2].textContent, 'Since 12 Sep');
  assert.equal(htmlDocument(deskCard(ctx, 'joe')).querySelectorAll('.dnums .term')[2].textContent, 'Since 10 Sep');
  assert.equal(htmlDocument(compactDesk(ctx, 'j')).querySelectorAll('.compact-label')[1].textContent, 'Since 12 Sep');
  // Results agreeing changes nothing; Results starting elsewhere drops the board's date.
  delete ctx.feeds.data.value.desks[0].accounting;
  ctx.feeds.results = { value: { trackingStart: SINCE_START } };
  assert.equal(sinceStarts(ctx.feeds).conflict, false);
  assert.equal(htmlDocument(heroLeft(ctx)).querySelector('[data-cell="hero.since"] .term').textContent, 'Since 10 Sep');
  ctx.feeds.results = { value: { trackingStart: '2026-09-12' } };
  assert.deepEqual(sinceStarts(ctx.feeds).days, { j: null, joe: null, joel: null });
  doc = htmlDocument(heroLeft(ctx));
  assert.equal(doc.querySelector('[data-cell="hero.since"] .term').textContent, 'Since start');
  for (const id of ['j', 'joe', 'joel']) assert.equal(htmlDocument(deskCard(ctx, id)).querySelectorAll('.dnums .term')[2].textContent, 'Since start');
  const details = htmlDocument(healthPop(ctx, boardHealthPresentation(ctx.states, ctx.feeds, ctx.now)));
  const flag = details.querySelectorAll('.st.warn').map(e => e.textContent);
  assert.ok(flag.includes('Since start dates differ: Results start on 12 Sep; J, Joe and Joel count from 10 Sep. Desk shows no date until they agree.'), flag.join(' | '));
  assert.equal(boardHealthPresentation(ctx.states, ctx.feeds, ctx.now).tone, 'green', 'a date question never changes the light');
});

// JOED-148 fix round 1 (gate finding 2): Results is checked against each desk's
// effective start (its own accounting date, else SINCE_START), never against the
// fallback alone, and the warning names the days the desks actually count from.
const accountingStart = (ctx, ids, periodStart) => {
  for (const desk of ctx.feeds.data.value.desks) if (ids.includes(desk.id)) desk.accounting = { periodStart, method: 'execution-fifo-net-current-fx' };
};
const sinceView = ctx => {
  // Match renderDesk: all four labels describe the same selection.
  const facts = deskFacts(ctx);
  const hero = htmlDocument(heroLeft(ctx, facts));
  for (const node of hero.querySelectorAll('.cash-sizing')) node.remove();
  const details = htmlDocument(healthPop(ctx, boardHealthPresentation(ctx.states, ctx.feeds, ctx.now)));
  return {
    hero: hero.querySelector('[data-cell="hero.since"] .term').textContent,
    money: hero.querySelector('[data-cell="hero.equity"] .account-caption').children[0].textContent,
    cards: ['j', 'joe', 'joel'].map(id => htmlDocument(deskCard(ctx, id, facts)).querySelectorAll('.dnums .term')[2].textContent),
    warning: details.querySelectorAll('.st.warn').map(e => e.textContent).find(text => text.startsWith('Since start dates differ')) ?? null,
  };
};
test('JOED-148 A4: desks that all send 12 Sep beside Results on 12 Sep read "Since 12 Sep" with no warning', () => {
  const ctx = context();
  accountingStart(ctx, ['j', 'joe', 'joel'], '2026-09-12T04:00:00.000Z');
  ctx.feeds.results = { value: { trackingStart: '2026-09-12' } };
  const starts = sinceStarts(ctx.feeds);
  assert.deepEqual([starts.common, starts.conflict, starts.differ], ['2026-09-12', false, []]);
  assert.deepEqual(sinceView(ctx), { hero: 'Since 12 Sep', money: `started with ${eur(STARTING_MONEY, false, 0)} on 12 Sep`,
    cards: ['Since 12 Sep', 'Since 12 Sep', 'Since 12 Sep'], warning: null });
});

test('JOED-148 A4: mixed and contradicting starts name each desk’s effective day in the warning', () => {
  const nb = ' ';
  for (const [what, own, results, expected] of [
    ['every desk’s own date against another Results day', ['j', 'joe', 'joel'], '2026-09-10',
      { hero: `Since 12${nb}Sep`, cards: [`Since 12${nb}Sep`, `Since 12${nb}Sep`, `Since 12${nb}Sep`],
        warning: `Since start dates differ: Results start on 10${nb}Sep; J, Joe and Joel count from 12${nb}Sep.` }],
    ['J’s own date agrees, the fallback does not', ['j'], '2026-09-12',
      { hero: 'Since start', cards: [`Since 12${nb}Sep`, 'Since start', 'Since start'],
        warning: `Since start dates differ: Results start on 12${nb}Sep; J counts from 12${nb}Sep, Joe and Joel from 10${nb}Sep. Desk shows no date for Joe and Joel until they agree.` }],
    ['J’s own date disagrees, the fallback agrees', ['j'], '2026-09-10',
      { hero: 'Since start', cards: [`Since 12${nb}Sep`, `Since 10${nb}Sep`, `Since 10${nb}Sep`],
        warning: `Since start dates differ: Results start on 10${nb}Sep; J counts from 12${nb}Sep, Joe and Joel from 10${nb}Sep.` }],
    ['no own dates against another Results day', [], '2026-09-12',
      { hero: 'Since start', cards: ['Since start', 'Since start', 'Since start'],
        warning: `Since start dates differ: Results start on 12${nb}Sep; J, Joe and Joel count from 10${nb}Sep. Desk shows no date until they agree.` }],
  ]) {
    const ctx = context();
    accountingStart(ctx, own, '2026-09-12T04:00:00.000Z');
    ctx.feeds.results = { value: { trackingStart: results } };
    const view = sinceView(ctx);
    assert.deepEqual({ hero: view.hero, cards: view.cards, warning: view.warning }, expected, what);
    assert.doesNotMatch(view.warning, /bookkeeping on/, `${what}: never the fallback alone`);
  }
});
