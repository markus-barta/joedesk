import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits } from '../contracts/decimal.mjs';
import { at, NOW, valid } from '../scripts/browser/board.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

// Package CI discovers the row jump and search tests through ui-modules.mjs.
import './desk-position-jump.mjs';
import './desk-changes-search.mjs';

const { openConcentration, positionsHtml } = await import('../public/joe/desk.js');
const { positionsFor } = await builders('desk.js', ['positionsFor']);
const { boardStates } = await import('../public/joe/board-state.js');
const nowMs = Date.parse(NOW);
const money = (amount, currency = 'EUR') => ({ amount, currency });
const row = (symbol, value, desk = 'j', openedAt) => ({
  symbol, desk, openedAt, scope: 'stage0', side: 'long', quantity: '1',
  marketValue: money(value), openPnl: money('1'),
});
const fresh = (...value) => ({ state: 'fresh', value });
const context = (positions, now = NOW, data = valid.data) => ({ feeds: { data: { value: data } }, states: { positions }, now });
const concentration = panel => panel.querySelector('.position-summary [data-open-concentration]');
const note = result => concentration(htmlDocument(result.html));
const words = el => el.textContent.replace(/\s+/g, ' ').trim();
const render = (...rows) => note(positionsHtml(context(fresh(...rows))));

test('gross share combines long and short amounts by symbol while age follows one open position', () => {
  const rows = [row('AAA', '21', 'j', at(NOW, -7200)), row('BBB', '33', 'joel', at(NOW, -259200)),
    { ...row('AAA', '-19', 'joe', NOW), side: 'short', quantity: '-1' },
    { ...row('CLOSED', '99', 'j', at(NOW, -400000)), quantity: '-0.00000000' },
    { ...row('KEPT', '100', null, at(NOW, -500000)), scope: 'keep' }];
  const before = structuredClone(rows);
  assert.deepEqual(openConcentration(rows, nowMs), {
    count: 3, largest: { symbol: 'AAA', value: decimalUnits('40'), percent: 55n },
    oldest: { symbol: 'BBB', desk: 'joel', age: '3\u00a0days' },
  });
  assert.equal(words(render(...rows)), 'Largest AAA € 40,00 (55 %) Oldest BBB (Joel) · 3 days');
  const panel = htmlDocument(positionsHtml(context(fresh(...rows))).html);
  assert.equal(words(panel.querySelector('summary .tone-warn')), 'Concentrated');
  assert.deepEqual(rows, before);
});

test('equal totals and opening instants break ties by symbol then desk, independently of feed order', () => {
  const opened = at(NOW, -7200);
  const rows = [row('B', '50', 'j', opened), row('A', '20', 'joel', opened), row('A', '30', 'joe', opened)];
  for (const order of [rows, rows.toReversed()]) {
    assert.deepEqual(openConcentration(fresh(...order), nowMs), {
      count: 3, largest: { symbol: 'A', value: decimalUnits('50'), percent: 50n },
      oldest: { symbol: 'A', desk: 'joe', age: '2\u00a0h' },
    });
  }
});

test('round the exact share once, including half points and units above safe integer range', () => {
  const share = (a, b) => openConcentration([row('A', a), row('B', b)], nowMs).largest;
  assert.equal(share('62.49999999', '37.50000001').percent, 62n);
  assert.equal(share('62.5', '37.5').percent, 63n);
  assert.equal(share('9007199254740993', '9007199254740993.00000001').symbol, 'B');
  assert.match(words(render(row('A', '99.6'), row('B', '0.4'))), />99 %/);
});

test('legacy holdings stay in the gross total but outside first-stage concentration and age', () => {
  const legacy = { ...row('OLD', '900', null, at(NOW, -86400)), scope: 'legacy' };
  const rows = [legacy, row('A', '60', 'j', NOW), row('B', '40', 'joe', at(NOW, -3600))];
  const panel = htmlDocument(positionsHtml(context(fresh(...rows))).html);
  assert.match(words(panel.querySelector('[data-open-exposure]')), /Gross value € 1\.000,00/);
  assert.equal(words(panel.querySelector('summary .tone-warn')), 'First stage concentrated');
  assert.equal(words(concentration(panel)), 'First stage Largest A € 60,00 (60 %) Oldest B (Joe) · 1 h');
  assert.equal(openConcentration([legacy], nowMs), null);
  assert.equal(render(legacy), null);
});

test('one open position shows its age without ranking it against itself', () => {
  const only = row('ONLY', '-100', 'joe', at(NOW, -7500));
  const panel = htmlDocument(positionsHtml(context(fresh(only))).html);
  assert.equal(words(concentration(panel)), 'ONLY € 100,00 (100 %) Open for 2 h 5 min');
  assert.equal(words(panel.querySelector('[data-open-exposure]')), 'Gross value € 100,00 Open result 1 up');
  assert.doesNotMatch(words(panel.querySelector('[data-open-composition]')), /across|Oldest|Largest/);
  assert.equal(words(render({ ...only, openedAt: NOW, marketValue: money('0') })), 'Open for 0 s');
  assert.equal(render(row('ZERO', '0')), null);
});

test('a missing, invalid or future opening never supplies an age or hides the largest symbol', () => {
  for (const openedAt of [undefined, null, 'invalid', '2026-02-30T00:00:00.000Z', at(NOW, 1)]) {
    const a = row('A', '70', 'j', openedAt);
    assert.equal(openConcentration([a], nowMs).oldest, null);
    assert.equal(words(render(a)), 'Largest A € 70,00 (100 %)');
    assert.match(words(render(a, row('B', '30', 'joe', at(NOW, -60)))), /Oldest B \(Joe\) · 1 min$/);
  }
});

test('age stands alone when worth is zero, incomplete, untrusted or not comparable in euros', () => {
  const a = row('A', '0', 'j', at(NOW, -86400)), b = row('B', '0');
  for (const change of [{}, { marketValue: null }, { marketValue: undefined }, { marketValue: money('NaN') },
    { marketValue: { amount: '99' } }, { marketValue: money('99', 'USD') },
    { marketValue: money('99'), reasons: { marketValue: 'position_stale' } }, { quantity: null }]) {
    const rows = [a, { ...b, ...change }];
    assert.equal(openConcentration(rows, nowMs).largest, null);
    assert.equal(words(render(...rows)), 'Oldest A (J) · 1 day');
  }
  const usd = { ...a, marketValue: money('10', 'USD') };
  assert.equal(openConcentration([usd], nowMs).largest, null);
  assert.equal(words(render(usd)), 'Open for 1 day');
});

test('empty, stale, retained, non-paper and policy-excluded positions have no note', () => {
  const a = row('A', '1', 'j', NOW);
  for (const cell of [fresh(), fresh({ ...a, quantity: '0' }), fresh({ ...a, scope: 'keep' }),
    { ...fresh(a), state: 'stale' }, { ...fresh(a), retained: true }, { ...fresh(a), value: null }]) {
    assert.equal(openConcentration(cell, nowMs), null);
    assert.equal(note(positionsHtml(context(cell))), null);
  }
  assert.equal(note(positionsHtml(context(fresh(a), null))), null);
  assert.equal(note(positionsHtml(context(fresh(a), NOW, { ...valid.data, mode: undefined }))), null);
  const feeds = { data: { value: valid.data }, 'fleet-config': { value: { desks: { keep: ['DEMO'] } } } };
  assert.equal(openConcentration(boardStates(feeds, valid.data.receivedAt).positions, nowMs), null);
});

test('a retained amount remains visible on its row without supplying a current share', () => {
  const a = { ...row('A', '75', 'j', NOW), reasons: { marketValue: 'retained_values' } };
  const cell = { ...fresh(a), state: 'broken', retained: true, reason: 'refresh_failed' };
  const panel = htmlDocument(positionsHtml(context(cell)).html);
  assert.equal(concentration(panel), null);
  assert.equal(words(panel.querySelector('.prow:not(.hd) .c-worth .num')), '€ 75,00');
});

test('the cached panel follows the board clock even between feed reads', () => {
  const ctx = context(fresh(row('A', '25', 'j', at(NOW, 1))));
  assert.doesNotMatch(words(note(positionsFor(ctx))), /Open for/);
  ctx.now = at(NOW, 1);
  assert.match(words(note(positionsFor(ctx))), /Open for 0 s/);
  ctx.now = at(NOW, 60.999);
  assert.match(words(note(positionsFor(ctx))), /Open for 59 s/);
  ctx.now = at(NOW, 61);
  const minute = positionsFor(ctx);
  assert.match(words(note(minute)), /Open for 1 min/);
  ctx.now = at(NOW, 62);
  assert.equal(positionsFor(ctx), minute);
  ctx.now = NOW;
  assert.doesNotMatch(words(note(positionsFor(ctx))), /Open for/);
});
