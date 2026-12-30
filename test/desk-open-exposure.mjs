import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits } from '../contracts/decimal.mjs';
import { fixture, preflightSnapshot, valid } from '../scripts/browser/board.mjs';
import { htmlDocument } from './fixtures/preview-dom.mjs';
// Package CI discovers both suites through position-claims.mjs.
import './desk-open-concentration.mjs';
import './desk-positions-refresh.mjs';

const { openExposure, positionsHtml } = await import('../public/joe/desk.js');
const { boardStates } = await import('../public/joe/board-state.js');
const money = (amount, currency = 'EUR') => ({ amount, currency });
const row = (symbol, value, pnl, desk = 'j') => ({
  symbol, desk, scope: 'stage0', side: 'long', quantity: '1',
  marketValue: money(value), openPnl: money(pnl),
});
const fresh = (...value) => ({ state: 'fresh', value });
const render = (positions, now = valid.data.receivedAt) => htmlDocument(positionsHtml({
  feeds: { data: { value: valid.data } }, states: { positions }, now,
}).html).querySelector('#positionBreakdown');
const words = cell => render(cell).querySelector('summary').textContent.replace(/\s+/g, ' ').trim();
const composition = cell => render(cell).querySelector('[data-open-composition]').textContent.replace(/\s+/g, ' ').trim();

test('gross exposure combines symbols across desks, counts outcomes per row and excludes KEEP and zero sizes', () => {
  const cell = fresh(row('AAA', '21', '1'), row('BBB', '33', '-1'),
    { ...row('AAA', '-19', '0', 'joe'), side: 'short', quantity: '-1' },
    row('CCC', '27', '0.005', 'joel'),
    { ...row('CLOSED', '99', '1'), quantity: '-0.00000000' },
    ...valid.data.positions.rows.filter(r => r.scope === 'keep'));
  const before = structuredClone(cell);
  assert.deepEqual(openExposure(cell), {
    count: 4, symbols: 3, currency: 'EUR', total: decimalUnits('100'),
    largest: { symbol: 'AAA', value: decimalUnits('40'), share: 4000n, concentrated: true },
    breadth: { up: 2, down: 1, flat: 1, unknown: 0 },
  });
  assert.deepEqual(cell, before);
  const text = words(cell);
  assert.equal(text, 'Gross value € 100,00 Concentrated Open result 2 up · 1 down · 1 flat');
  assert.equal(composition(cell), '4 open across 3 symbols Largest AAA € 40,00 (40 %)');
  assert.doesNotMatch(render(cell).textContent, /CLOSED|SXR8|TSLA/);
});

test('the 35% boundary uses exact units even when both shares display as 35%', () => {
  const cell = fresh(row('B', '35', '1'), row('A', '35', '-1'), row('C', '30', '0'));
  const tied = openExposure(cell).largest;
  assert.equal(tied.symbol, 'A', 'ties are independent of feed order');
  assert.equal(tied.concentrated, false);
  assert.equal(render(cell).querySelector('.tone-warn'), null);
  cell.value[0].marketValue.amount = '35.00000001';
  const above = openExposure(cell).largest, strip = render(cell);
  assert.equal(above.symbol, 'B');
  assert.equal(above.concentrated, true);
  assert.match(composition(cell), />35 %/);
  assert.match(strip.querySelector('summary .tone-warn').textContent, /Concentrated/);
  assert.match(composition(fresh(row('A', '100', '1'), row('B', '0.001', '1'))), />99,99 %/);
});

test('values round once after addition, flat follows the row and a zero total has no leader or share', () => {
  const exact = fresh(row('AAA', '9007199254740993.004', '-0.00499999'), row('AAA', '0.001', '-0.005', 'joe'));
  assert.match(words(exact), /€ 9\.007\.199\.254\.740\.993,01.*1 down · 1 flat/);
  assert.match(composition(exact), /2 open across 1 symbol .*€ 9\.007\.199\.254\.740\.993,01.*100 %/);
  const zero = fresh(row('ZERO', '0', '0'));
  const summary = openExposure(zero), text = words(zero);
  assert.equal(summary.total, 0n);
  assert.equal(summary.largest, null);
  assert.match(text, /€ 0,00.*1 flat/);
  assert.doesNotMatch(text + composition(zero), /Largest|%|Concentrated/);
});

test('missing or untrusted values withhold the total and ranking independently of open results', () => {
  const priced = row('AAA', '150', '1'), other = row('BBB', '200', '-1');
  for (const change of [{ marketValue: undefined }, { marketValue: null, reasons: { marketValue: 'position_stale' } },
    { reasons: { marketValue: 'retained_values' } }, { quantity: null, reasons: { quantity: 'not_exact_yet' } }]) {
    const cell = fresh(priced, { ...other, ...change });
    const summary = openExposure(cell), text = words(cell);
    assert.equal(summary.total, null);
    assert.equal(summary.largest, null);
    assert.match(text, /Total unavailable.*1 up · 1 down/);
    assert.doesNotMatch(text + composition(cell), /Largest|€|%|Concentrated/);
  }
  const partial = { ...other, openPnl: null, reasons: { openPnl: 'open_pnl_unavailable' } };
  assert.match(words(fresh(priced, partial)), /€ 350,00.*1 up · 1 unknown/);
  assert.match(words(fresh(partial)), /Open result unavailable/);
});

test('malformed amounts and missing currencies cannot become money or flat results', () => {
  for (const invalid of [money('NaN'), money(''), money(0), money('1e3'), money('0.000000001'),
    money('10', 'eur'), { amount: '20' }, { currency: 'EUR' }]) {
    const summary = openExposure(fresh(row('AAA', '10', '1'),
      { ...row('BBB', '20', '0'), marketValue: invalid, openPnl: invalid }));
    assert.equal(summary.total, null);
    assert.equal(summary.largest, null);
    assert.deepEqual(summary.breadth, { up: 1, down: 0, flat: 0, unknown: 1 });
  }
});

test('malformed quantities never pass as closed rows or contribute a partial total', () => {
  for (const quantity of [0, '', '0e0', '0.000000000']) {
    const cell = fresh(row('AAA', '1', '1'), { ...row('BBB', '5', '-1'), quantity });
    const summary = openExposure(cell);
    assert.equal(summary.count, 2);
    assert.equal(summary.issue, 'size');
    assert.equal(summary.total, null);
    assert.equal(summary.largest, null);
    assert.equal(cell.value[1].quantity, quantity);
  }
});

test('native amounts never become euros or combine across currencies', () => {
  const usd = { ...row('AAA', '10', '1'), marketValue: money('10', 'USD'), openPnl: money('1', 'USD') };
  assert.equal(words(fresh(usd)), 'Gross value $ 10,00 Open result 1 up');
  assert.match(composition(fresh(usd)), /AAA \$ 10,00 \(100 %\)/);
  const mixed = fresh(usd, row('BBB', '20', '1'));
  assert.match(words(mixed), /mixed currencies.*2 up/);
  assert.doesNotMatch(words(mixed) + composition(mixed), /Largest|€|\$|%|Concentrated/);
});

test('a session estimate and desk-level results cannot supply a missing row result', () => {
  const { payload, receivedAt, now } = fixture('b-session-open-estimate');
  payload.positions.rows[0].dayPnl = money('10', 'USD');
  const feeds = { data: preflightSnapshot('data', payload, null, receivedAt) };
  const states = boardStates(feeds, now);
  const el = htmlDocument(positionsHtml({ feeds, states, now }).html).querySelector('[data-open-exposure]');
  assert.match(el.textContent, /Open result unavailable/);
  assert.doesNotMatch(el.textContent, /€| up| down| flat/);
});

test('no strip before a trusted read, when stale or retained, or after the last open row leaves the panel', () => {
  const cell = fresh(row('AAA', '1', '1'));
  for (const change of [{ state: 'stale' }, { state: 'broken' }, { retained: true }, { reason: 'auth_required' },
    { value: null }, { value: [] }, { value: [{ ...cell.value[0], quantity: '0' }] }]) {
    assert.equal(render({ ...cell, ...change }), null);
  }
  assert.equal(render(cell, null), null);
  const data = { value: valid.data };
  const before = boardStates({ data }, valid.data.receivedAt);
  assert.equal(openExposure(before.positions).count, 1);
  const feeds = { data, 'fleet-config': { value: { desks: { keep: ['DEMO'] } } } };
  assert.equal(render(boardStates(feeds, valid.data.receivedAt, before).positions), null);
});
