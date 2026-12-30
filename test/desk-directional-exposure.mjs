import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits } from '../contracts/decimal.mjs';
import { valid } from '../scripts/browser/board.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
// Package CI reaches this file through ui-modules.mjs → position-claims.mjs.
import './desk-browser-regressions.mjs';

const { positionsHtml } = await import('../public/joe/desk.js');
const { openSummary } = await builders('desk.js', ['openSummary']);
const money = (amount, currency = 'EUR') => ({ amount, currency });
const row = (symbol, side, value, currency = 'EUR') => ({
  symbol, side, scope: 'stage0', desk: 'j', quantity: side === 'short' ? '-1' : '1',
  marketValue: money(value, currency), openPnl: money('1', currency),
});
const fresh = (...value) => ({ state: 'fresh', value });
const render = (positions, now = valid.data.receivedAt, data = valid.data) => htmlDocument(positionsHtml({
  feeds: { data: { value: data } }, states: { positions }, now,
}).html);
const words = el => el.textContent.replace(/\s+/g, ' ').trim();
const directionText = panel => words(panel.querySelector('.position-summary [data-open-direction]'));
const direction = cell => directionText(render(cell));

test('direction follows each position’s side across desks, independently of gross value and open results', () => {
  const cell = fresh({ ...row('AAA', 'long', '40'), openPnl: money('-3') },
    { ...row('AAA', 'short', '-15'), desk: 'joe' }, row('BBB', 'short', '35'),
    { ...row('CLOSED', 'long', '100'), quantity: '-0.00000000' },
    { ...row('KEPT', 'short', '200', 'USD'), scope: 'keep', desk: null });
  const before = structuredClone(cell);
  const { exposure, direction: split } = openSummary(cell);
  assert.deepEqual(split, {
    long: { count: 1, value: decimalUnits('40') }, short: { count: 2, value: decimalUnits('50') },
    unknown: 0, net: decimalUnits('-10'),
  });
  assert.equal(exposure.total, split.long.value + split.short.value);
  const panel = render(cell), summary = panel.querySelector('.position-summary');
  assert.equal(directionText(panel), 'Long (1) € 40,00 Short (2) € 50,00 Net exposure −€ 10,00');
  assert.match(words(summary), /Gross value € 90,00.*Largest AAA € 55,00.*Best AAA \+€ 1,00 Worst AAA −€ 3,00/);
  assert.deepEqual(cell, before);
});

test('one-sided positions show the empty side and signed net in the reported currency', () => {
  assert.equal(direction(fresh(row('A', 'long', '10'), row('B', 'long', '15'))),
    'Long (2) € 25,00 Short (0) € 0,00 Net exposure +€ 25,00');
  assert.equal(direction(fresh(row('A', 'short', '-30', 'USD'))),
    'Long (0) $ 0,00 Short (1) $ 30,00 Net exposure −$ 30,00');
});

test('balanced and zero-value positions have unsigned zero net', () => {
  for (const value of ['100', '0']) {
    const cell = fresh(row('A', 'long', value), row('B', 'short', value));
    assert.equal(openSummary(cell).direction.net, 0n);
    assert.match(direction(cell), /Net exposure € 0,00$/);
  }
});

test('sum and subtract exact units before rounding to cents, even above safe integer range', () => {
  const cell = fresh(row('A', 'long', '9007199254740993.004'), row('B', 'long', '0.001'),
    row('C', 'short', '-9007199254740993.00499999'));
  assert.equal(openSummary(cell).direction.net, 1n);
  assert.equal(direction(cell), 'Long (2) € 9.007.199.254.740.993,01 Short (1) € 9.007.199.254.740.993,00 Net exposure € 0,00');
});

test('an unknown side never defaults to short or borrows a sign from worth or quantity', () => {
  for (const side of [undefined, null, 'unknown']) {
    const cell = fresh(row('A', 'long', '40'), { ...row('B', 'short', '-10'), side });
    assert.equal(openSummary(cell).direction.net, null);
    const panel = render(cell);
    assert.equal(directionText(panel), 'Long (1) Short (0) 1 unknown side Net exposure unavailable');
    assert.match(words(panel.querySelector('[data-open-exposure]')), /Gross value € 50,00/);
    for (const selector of ['.position-mobile', '.side']) {
      assert.match(words(panel.querySelectorAll(selector)[1]), /Side unknown/);
    }
  }
});

test('unpriced, untrusted or mixed values preserve counts without partial amounts or a net', () => {
  const a = row('A', 'long', '10'), b = row('B', 'short', '20');
  for (const change of [{ marketValue: undefined, mark: money('20') },
    { mark: null, marketValue: null, reasons: { mark: 'position_stale', marketValue: 'position_stale' } },
    { reasons: { marketValue: 'position_stale' } }, { quantity: null, reasons: { quantity: 'not_exact_yet' } },
    { marketValue: money('20', 'USD') }, { quantity: '0.000000001' }]) {
    const cell = fresh(a, { ...b, ...change });
    assert.deepEqual(openSummary(cell).direction, {
      long: { count: 1, value: null }, short: { count: 1, value: null }, unknown: 0, net: null,
    });
    assert.equal(direction(cell), 'Long (1) Short (1) Net exposure unavailable');
  }
  for (const marketValue of [money('NaN'), { amount: '20' }, money('20', 'usd')]) {
    assert.equal(openSummary(fresh(a, { ...b, marketValue })).direction.net, null);
  }
  const partial = render(fresh(a, { ...b, openPnl: null, reasons: { openPnl: 'open_pnl_unavailable' } }));
  assert.match(directionText(partial), /Net exposure −€ 10,00$/);
  assert.equal(partial.querySelector('[data-open-pnl]'), null);
});

test('no directional summary without current, open paper positions', () => {
  const a = row('A', 'long', '10');
  for (const cell of [fresh(), fresh({ ...a, quantity: '0' }), fresh({ ...a, scope: 'keep' }),
    { ...fresh(a), state: 'stale' }, { ...fresh(a), retained: true }, { ...fresh(a), value: null }]) {
    assert.equal(openSummary(cell), null);
    assert.equal(render(cell).querySelector('[data-open-direction]'), null);
  }
  assert.equal(render(fresh(a), null).querySelector('[data-open-direction]'), null);
  assert.equal(render(fresh(a), valid.data.receivedAt, { ...valid.data, mode: undefined }).querySelector('[data-open-direction]'), null);
});
