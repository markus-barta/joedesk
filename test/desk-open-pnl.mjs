import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture, preflightSnapshot, valid } from '../scripts/browser/board.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
// Include mounted Positions updates in the package UI selection.
import './desk-live-patch.mjs';

const { positionsHtml } = await import('../public/joe/desk.js');
const { openSummary } = await builders('desk.js', ['openSummary']);
const { boardStates } = await import('../public/joe/board-state.js');
const money = (amount, currency = 'EUR') => ({ amount, currency });
const row = (symbol, pnl, desk = 'j', currency = 'EUR') => ({
  desk, symbol, scope: 'stage0', quantity: '1', side: 'long',
  marketValue: money('100', currency), openPnl: money(pnl, currency),
});
const fresh = (...value) => ({ state: 'fresh', value });
const render = (positions, now = valid.data.receivedAt, data = valid.data) => htmlDocument(positionsHtml({
  feeds: { data: { value: data } }, states: { positions }, now,
}).html);
const words = el => el.textContent.replace(/\s+/g, ' ').trim();
const movers = cell => render(cell).querySelector('[data-open-pnl]');
const summary = cell => words(render(cell).querySelector('.position-summary'));

test('counts and ranks open paper rows independently of worth, today, side and kept holdings', () => {
  const cell = fresh({ ...row('AAA', '12.345'), dayPnl: money('-99') },
    { ...row('AAA', '-9.995', 'joe'), side: 'short', quantity: '-1', dayPnl: money('99') },
    { ...row('BIG', '1', 'joel'), marketValue: money('800') }, row('FLAT', '-0.00499999'),
    { ...row('CLOSED', '5000'), quantity: '-0.00000000' },
    { ...row('SXR8', '-7000', null), scope: 'keep' });
  const before = structuredClone(cell);
  const el = render(cell).querySelector('.position-summary');
  assert.match(words(el.querySelector('summary')), /Open result 2 up · 1 down · 1 flat/);
  assert.match(words(el.querySelector('[data-open-composition]')), /4 open across 3 symbols.*Largest BIG/);
  const pnl = el.querySelector('[data-open-pnl]');
  assert.equal(words(pnl), 'Best AAA +€ 12,35 Worst AAA −€ 10,00');
  assert.equal(words(pnl.querySelector('.gain')), '+€ 12,35');
  assert.equal(words(pnl.querySelector('.loss')), '−€ 10,00');
  assert.doesNotMatch(words(el), /CLOSED|SXR8|stop/i);
  assert.deepEqual(cell, before);
});

test('one position shows the symbol and signed result once, with flat matching the displayed row', () => {
  for (const [amount, outcome, text] of [['-0.005', 'down', '−€ 0,01'], ['0.005', 'up', '+€ 0,01'],
    ['-0.00499999', 'flat', '€ 0,00'], ['0.00499999', 'flat', '€ 0,00'], ['0', 'flat', '€ 0,00']]) {
    const cell = fresh({ ...row('ONLY', amount), quantity: '0.00000001' });
    const panel = render(cell);
    assert.ok(words(panel.querySelector('.position-summary summary')).endsWith(`Open result 1 ${outcome}`));
    assert.equal(words(panel.querySelector('[data-open-pnl]')), `ONLY ${text}`);
    assert.equal(words(panel.querySelector('.c-open .pl')), text);
  }
});

test('exact units decide close rankings, equal results break by symbol regardless of feed order', () => {
  const rows = [row('B', '9007199254740993.005'), row('A', '9007199254740993.00499999'),
    row('Y', '-2'), row('X', '-2'), row('Z', '9007199254740993.005')];
  for (const order of [rows, rows.toReversed()]) {
    assert.equal(words(movers(fresh(...order))), 'Best B +€ 9.007.199.254.740.993,01 Worst X −€ 2,00');
  }
});

test('one-sided results still show both counts and a tie does not name artificial extremes', () => {
  assert.match(summary(fresh(row('A', '1'), row('B', '3'))), /2 up · 0 down.*Best B \+€ 3,00 Worst A \+€ 1,00$/);
  assert.match(summary(fresh(row('A', '-1'), row('B', '-3'))), /0 up · 2 down.*Best A −€ 1,00 Worst B −€ 3,00$/);
  assert.equal(words(movers(fresh(row('B', '1'), row('A', '1')))), 'Each +€ 1,00');
  assert.match(summary(fresh(row('B', '-0.001'), row('A', '0'))), /2 flat.*Each € 0,00$/);
});

test('use the reported result currency and omit comparisons across currencies or unknown sizes', () => {
  const usd = row('USD1', '1', 'joe', 'USD'), eur = row('EUR1', '-1');
  assert.equal(words(movers(fresh(usd, row('USD2', '-2', 'j', 'USD')))), 'Best USD1 +$ 1,00 Worst USD2 −$ 2,00');
  for (const mixed of [fresh(usd, eur), fresh(eur, usd)]) {
    const panel = render(mixed);
    assert.match(words(panel.querySelector('.position-summary')), /mixed currencies.*1 up · 1 down/);
    assert.equal(panel.querySelector('[data-open-pnl]'), null);
  }
  assert.equal(movers(fresh({ ...eur, quantity: null, reasons: { quantity: 'position_stale' } })), null);
  assert.equal(words(movers(fresh({ ...eur, marketValue: null, reasons: { marketValue: 'position_stale' } }))), 'EUR1 −€ 1,00');
});

test('missing or untrusted row results leave exposure intact without a partial ranking', () => {
  const known = row('A', '3');
  for (const change of [{ openPnl: undefined }, { openPnl: null, reasons: { openPnl: 'open_pnl_unavailable' } },
    { reasons: { openPnl: 'position_stale' } }]) {
    const missing = { ...row('B', '4'), dayPnl: money('100'), ...change };
    const panel = render(fresh(known, missing));
    assert.match(words(panel.querySelector('.position-summary')), /Gross value € 200,00.*1 up · 1 unknown/);
    assert.equal(panel.querySelector('[data-open-pnl]'), null);
    assert.equal(movers(fresh(missing)), null);
  }
  for (const openPnl of [money('NaN'), money(0), money('0.000000001'), money('1', 'eur'), { amount: '2' }, { currency: 'EUR' }]) {
    const result = openSummary(fresh({ ...known, openPnl }, known));
    assert.equal(result.movers, null);
    assert.deepEqual(result.exposure.breadth, { up: 1, down: 0, flat: 0, unknown: 1 });
  }
  const { payload, receivedAt, now } = fixture('b-session-open-estimate');
  const feeds = { data: preflightSnapshot('data', payload, null, receivedAt) };
  const cell = boardStates(feeds, now).positions;
  assert.equal(render(cell, now, feeds.data.value).querySelector('[data-open-pnl]'), null);
});

test('no movers without a trusted current paper panel, after closing, or after a KEEP policy change', () => {
  const cell = fresh(row('DEMO', '1'));
  for (const change of [{ state: 'stale' }, { state: 'broken' }, { retained: true }, { reason: 'auth_required' },
    { valueSource: { status: 'unavailable' } }, { value: null }, { value: [] },
    { value: [{ ...cell.value[0], quantity: '0' }] }, { value: [{ ...cell.value[0], scope: 'keep' }] }]) {
    assert.equal(movers({ ...cell, ...change }), null);
  }
  assert.equal(render(cell, null).querySelector('[data-open-pnl]'), null);
  assert.equal(render(cell, valid.data.receivedAt, { ...valid.data, mode: undefined }).querySelector('[data-open-pnl]'), null);
  const data = structuredClone(valid.data);
  data.positions.rows[0].openPnl = money('8', data.positions.rows[0].mark.currency);
  const feeds = { data: { value: data } };
  const before = boardStates(feeds, data.receivedAt);
  assert.ok(movers(before.positions));
  feeds['fleet-config'] = { value: { desks: { keep: ['DEMO'] } } };
  assert.equal(movers(boardStates(feeds, data.receivedAt, before).positions), null);
});
