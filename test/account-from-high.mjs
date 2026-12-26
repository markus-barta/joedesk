import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits as units } from '../contracts/decimal.mjs';
import { body, close, DAY, iso, MIN, point, SNAP, words } from './fixtures/account-fixtures.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { acceptAccountHistory, windowFigures, withLive } = await import('../public/joe/account-model.js');
const { windowHtml } = await builders('account.js', ['windowHtml']);
const full = [-Infinity, Infinity];
const snapshots = (...amounts) => acceptAccountHistory(body(amounts.map((amount, i) => point(SNAP + i * MIN, amount)), [])).short;
const figure = (s, shown = full) => htmlDocument(windowHtml(s, shown, s)).querySelector('#acctFromHigh');
const fields = item => ['.ink2', '.acct-fig', '.muted'].map(selector => words(item.querySelector(selector)?.textContent ?? ''));

test('an open edge keeps the first retained high until the window moves one millisecond past it', () => {
  const oldest = SNAP - 4000 * DAY;
  const { short } = acceptAccountHistory(body([point(oldest, '200'), point(oldest + MIN, '150'),
    point(SNAP - MIN, '120'), point(SNAP, null)], []));
  const retained = { t: SNAP - MIN, highAt: oldest, change: units('-80'), pct: -4000n };
  for (const shown of [full, [-Infinity, SNAP - MIN], [oldest, Infinity]]) {
    assert.deepEqual(windowFigures(short, shown).fromHigh, retained);
    assert.deepEqual(fields(figure(short, shown)), ['From high', '−€ 80,00', '−40,00 %']);
  }
  assert.deepEqual(windowFigures(short, [oldest + 1, Infinity]).fromHigh,
    { t: SNAP - MIN, highAt: oldest + MIN, change: units('-30'), pct: -2000n });
  for (const shown of [[-Infinity, oldest + MIN - 1], [SNAP - MIN, Infinity], [SNAP, oldest], [NaN, Infinity]])
    assert.equal(windowFigures(short, shown).fromHigh, null);
});

test('the last visible value uses the window high even when the biggest drop came earlier', () => {
  const s = snapshots('900', '100', '50', '320', '310', '1');
  for (const shown of [[s.t[1], s.t[4]], [s.t[0] + 1, s.t[5] - 1]]) {
    const { summary, fromHigh } = windowFigures(s, shown);
    assert.deepEqual(summary.drawdown, { change: units('-50'), pct: -5000n });
    assert.deepEqual(fromHigh, { t: s.t[4], highAt: s.t[3], change: units('-10'), pct: -313n });
    assert.deepEqual(fields(figure(s, shown)), ['From high', '−€ 10,00', '−3,13 %']);
  }
});

test('gaps and inexact observations supply neither a high nor a last value', () => {
  const s = snapshots('900', '80', null, '60', '10', null);
  s.v[0] = Infinity;
  s.u[4] = null;
  assert.deepEqual(windowFigures(s, full).fromHigh, { t: s.t[3], highAt: s.t[1], change: units('-20'), pct: -2500n });
  for (const shown of [[s.t[1] + 1, Infinity], [s.t[3] + 1, Infinity]]) {
    assert.equal(windowFigures(s, shown).fromHigh, null);
    const doc = htmlDocument(windowHtml(s, shown, s));
    const item = doc.querySelector('#acctFromHigh');
    assert.deepEqual(fields(item), ['From high', '—', '']);
    assert.equal(doc.textContent.match(/Drops need 2 values/g)?.length, 1, 'one explanation covers both dashes');
    assert.equal(item.querySelector('.loss'), null);
  }
});

test('returning to the high keeps its first timestamp and shows a neutral zero', () => {
  const s = snapshots('120', '90', '120');
  assert.deepEqual(windowFigures(s, full).fromHigh, { t: s.t[2], highAt: s.t[0], change: 0n, pct: 0n });
  const item = figure(s);
  assert.deepEqual(fields(item), ['From high', 'At high', '0 %']);
  assert.equal(item.querySelector('.muted').textContent, '0\u00a0%');
  assert.equal(item.querySelector('.loss'), null);
});

test('a nonpositive high still gives an exact euro distance without a percentage', () => {
  for (const high of ['0', '-2']) {
    const s = snapshots(high, '-3');
    assert.deepEqual(windowFigures(s, full).fromHigh, { t: s.t[1], highAt: s.t[0], change: units('-3') - units(high), pct: null });
    assert.equal(figure(s).querySelector('.muted').textContent, '—');
    const flat = snapshots(high, high);
    assert.equal(windowFigures(flat, full).fromHigh.pct, null);
    assert.deepEqual(fields(figure(flat)), ['From high', 'At high', '0 %']);
  }
});

test('one unit below the high stays visible even when the chart values match', () => {
  const s = snapshots('123456789012345678901.00000002', '123456789012345678901.00000001');
  assert.equal(s.v[0], s.v[1]);
  assert.deepEqual(windowFigures(s, full).fromHigh, { t: s.t[1], highAt: s.t[0], change: -1n, pct: 0n });
  assert.deepEqual(fields(figure(s)), ['From high', '−€ 0,00000001', '<0,01 %']);
});

test('a change wider than either recorded amount keeps every digit', () => {
  const s = snapshots('99999999999999999999999999999999', '-9999999999999999999999.00000001');
  assert.deepEqual(fields(figure(s)), ['From high', '−€ 100.000.000.009.999.999.999.999.999.999.998,00000001', '−100,00 %']);
});

test('the live close updates the figure on desktop and inside the closed phone summary', () => {
  const { daily } = acceptAccountHistory(body([], [
    close('2026-10-13', '2026-10-13T20:00:00.000Z', '200'),
    close('2026-10-14', iso(SNAP - MIN), '300'),
  ]));
  const s = withLive(daily, { t: SNAP, observedAt: iso(SNAP - 1000), amount: '195' });
  assert.deepEqual(windowFigures(s, full).fromHigh, { t: SNAP - 1000, highAt: s.t[0], change: units('-5'), pct: -250n });
  for (const narrow of [false, true]) {
    const doc = htmlDocument(windowHtml(s, full, s, narrow));
    const item = doc.querySelector(narrow ? '#acctDaysToggle #acctFromHigh' : '#acctFromHigh');
    assert.deepEqual(fields(item), ['From high', '−€ 5,00', '−2,50 %']);
    assert.ok(item.querySelector('.acct-fig.loss'));
  }
});
