import assert from 'node:assert/strict';
import { test } from 'node:test';
import { valid } from '../scripts/browser/board.mjs';
import { htmlDocument } from './fixtures/preview-dom.mjs';
// Settings uses the same per-desk row counts. Package CI reaches both via ui-modules.mjs → position-claims.mjs.
import './settings-status.mjs';

const { positionsHtml } = await import('../public/joe/desk.js');
const money = (amount, currency = 'EUR') => ({ amount, currency });
const row = (symbol, value, pnl, desk = 'j', worthCurrency = 'EUR') => ({
  symbol, desk, scope: 'stage0', side: 'long', quantity: '1',
  marketValue: money(value, worthCurrency), openPnl: money(pnl),
});
const fresh = (...value) => ({ state: 'fresh', value });
const render = (positions, now = valid.data.receivedAt, data = valid.data) => htmlDocument(positionsHtml({
  feeds: { data: { value: data } }, states: { positions }, now,
}).html);
const words = el => el.textContent.replace(/\s+/g, ' ').trim();
const breadth = panel => panel.querySelectorAll('.position-summary [data-open-breadth]').map(words);
const notes = (...rows) => breadth(render(fresh(...rows)));

test('each desk counts open results per position and averages absolute worth, including shorts', () => {
  const rows = [row('AAA', '45', '-3', 'joe'), row('AAA', '20', '1'), row('BBB', '30', '2'),
    { ...row('CCC', '-40', '3'), side: 'short', quantity: '-2' },
    { ...row('DDD', '10', '-1'), dayPnl: money('99') },
    { ...row('CLOSED', '99', '1'), quantity: '-0.00000000' },
    { ...row('KEPT', '100', '2', null), scope: 'keep' }];
  const before = structuredClone(rows);
  for (const order of [rows, rows.toReversed()]) {
    const panel = render(fresh(...order));
    assert.deepEqual(breadth(panel), ['J 3 ahead · 1 behind Average size € 25,00', 'Joe 1 behind Average size € 45,00']);
    assert.match(words(panel.querySelector('[data-open-exposure]')), /Gross value € 145,00/);
  }
  assert.deepEqual(rows, before);
});

test('one open position has its own size and only its actual outcome', () => {
  const only = { ...row('ONLY', '-10.005', '-0.005', 'joel'), side: 'short', quantity: '-1' };
  assert.deepEqual(notes(only), ['Joel 1 behind Average size € 10,01']);
  assert.deepEqual(notes(row('A', '0', '0')), ['J 1 flat Average size € 0,00']);
  assert.deepEqual(notes(row('B', '15', '0.005')), ['J 1 ahead Average size € 15,00']);
});

test('round the gross mean directly to cents, even just below half a cent and above safe integer range', () => {
  const mean = (a, b) => notes(row('A', a, '0'), row('B', b, '0'))[0];
  assert.equal(mean('0.00999999', '0'), 'J 2 flat Average size € 0,00');
  assert.equal(mean('0.01', '0'), 'J 2 flat Average size € 0,01');
  assert.equal(mean('9007199254740993.004', '9007199254740993.006'), 'J 2 flat Average size € 9.007.199.254.740.993,01');
});

test('flat follows displayed cents and a missing result never borrows today’s result or changes the average', () => {
  const rows = [row('A', '10', '1'), row('B', '15', '-1'), row('C', '20', '-0.00499999'), row('D', '25', '0')];
  for (const change of [{ openPnl: undefined }, { openPnl: null, reasons: { openPnl: 'open_pnl_unavailable' } },
    { reasons: { openPnl: 'position_stale' } }]) {
    const missing = { ...row('E', '30', '5'), dayPnl: money('12'), ...change };
    assert.deepEqual(notes(...rows, missing), ['J 1 ahead · 1 behind · 2 flat · 1 unknown Average size € 20,00']);
    assert.deepEqual(notes(missing), ['J 1 unknown Average size € 30,00']);
  }
});

test('each desk averages in its own worth currency, even when open results are in euros', () => {
  const usd = row('A', '20', '1', 'j', 'USD');
  const short = { ...row('B', '-30.01', '-1', 'j', 'USD'), side: 'short', quantity: '-1' };
  const eur = row('C', '40', '0', 'joe');
  const joe = 'Joe 1 flat Average size € 40,00';
  assert.deepEqual(notes(usd, eur), ['J 1 ahead Average size $ 20,00', joe]);
  assert.deepEqual(notes(eur, short, usd), ['J 1 ahead · 1 behind Average size $ 25,01', joe]);
  const mixed = row('D', '10', '0');
  for (const rows of [[mixed, usd], [usd, mixed]])
    assert.deepEqual(notes(...rows, eur), ['J 1 ahead · 1 flat Average size unavailable', joe]);
});

test('missing or invalid worth withholds only the affected desk’s average', () => {
  const a = row('A', '10', '1'), b = row('B', '20', '-1'), c = row('C', '30', '0', 'joel');
  for (const change of [{ marketValue: undefined, mark: money('20') }, { marketValue: null },
    { reasons: { marketValue: 'position_stale' } }, { marketValue: money('invalid') }, { marketValue: money('20', 'US') }]) {
    const other = { ...b, ...change };
    assert.deepEqual(notes(other, a, c), ['J 1 ahead · 1 behind Average size unavailable', 'Joel 1 flat Average size € 30,00']);
    assert.deepEqual(notes(other), ['J 1 behind Average size unavailable']);
  }
});

test('only current paper desks with confirmed open positions have a readout', () => {
  const a = row('A', '25', '1');
  const b = row('B', '30', '-1', 'joe');
  for (const quantity of [null, 'invalid', '0.000000001']) {
    assert.deepEqual(notes(a, { ...a, symbol: 'C', quantity }, b), ['Joe 1 behind Average size € 30,00']);
  }
  for (const cell of [fresh(), fresh({ ...a, quantity: '0' }), fresh({ ...a, quantity: null }),
    fresh({ ...a, scope: 'keep', desk: null }), fresh({ ...a, desk: null, reasons: { desk: 'source_unavailable' } }),
    { ...fresh(a), state: 'stale' }, { ...fresh(a), retained: true }, { ...fresh(a), value: null }]) {
    assert.equal(render(cell).querySelector('[data-open-breadth]'), null);
  }
  assert.equal(render(fresh(a), null).querySelector('[data-open-breadth]'), null);
  assert.equal(render(fresh(a), valid.data.receivedAt, { ...valid.data, mode: undefined }).querySelector('[data-open-breadth]'), null);
});
