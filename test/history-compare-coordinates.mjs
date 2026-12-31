import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits as units } from '../contracts/decimal.mjs';
import { builders } from './fixtures/preview-dom.mjs';

const { DESK_IDS, continuitySeries, sharedWindowCompare, toColumns } = await import('../public/joe/history-model.js');
const { historyChangeText } = await import('../scripts/browser/history-compare.mjs');
const { compareLine } = await builders('history.js', ['compareLine']);
const start = Date.parse('2026-10-14T13:00:00.000Z');
const lead = 'Change from Wed 14\u00a0Oct, 15:00 to Wed 14\u00a0Oct, 15:01: ';
const flat = '€\u00a00,00', gain = '+€\u00a00,01', loss = '−€\u00a00,01';

function point(minute, j, joe = '500', joel = '1000') {
  const desk = amount => ({ money: { equity: amount === null ? null : { amount, currency: 'EUR' } } });
  return { t: new Date(start + minute * 60e3).toISOString(), desks: { j: desk(j), joe: desk(joe), joel: desk(joel) } };
}
const example = () => toColumns([point(0, '1000.11'), point(1, '1000.115')]);
const unitsOnly = ({ id, startUnits, endUnits }) => ({ id, startUnits, endUnits });

// Keep P3's observed-point check separate from its comparison with the page.
// Both used to pass when only the exact column changed.
function comparison(cols) {
  const endAt = cols.t.at(-1), bounds = [cols.t[0], endAt];
  const drawn = Object.fromEntries(DESK_IDS.map(id =>
    [id, continuitySeries(cols, id, '1w', endAt).observed.filter(p => p.y !== null)]));
  const result = sharedWindowCompare(cols, DESK_IDS, bounds, endAt);
  assert.equal(result.ok, true);
  const plotted = (id, iso) => drawn[id].find(p => p.x === Date.parse(iso))?.y;
  assert.ok(result.desks.every(d => d.start === plotted(d.id, result.startAt) && d.end === plotted(d.id, result.endAt)));
  const page = compareLine(cols, bounds, endAt, 'change').text;
  return { result, page, checkText: () => assert.equal(historyChangeText(result), page) };
}

test('History accepts a plotted half-cent gain and the same exact units without coordinates', () => {
  const { result, page, checkText } = comparison(example());
  assert.equal(page, `${lead}J ${gain} · Joe ${flat} · Joel ${flat}`);
  checkText();
  const desks = result.desks.map(unitsOnly);
  assert.equal(historyChangeText({ ...result, desks }), page);
});

for (const [amount, shown] of [['1000.105', loss], ['1001.115', '+€\u00a01,01']]) {
  test(`History rejects an exact J end of ${amount} on a chart ending at 1000.115`, () => {
    const cols = example();
    cols.desks.j.equityUnits[1] = units(amount);
    const { result, page, checkText } = comparison(cols);
    assert.deepEqual([result.desks[0].start, result.desks[0].end], [1000.11, 1000.115]);
    assert.equal(page, `${lead}J ${shown} · Joe ${flat} · Joel ${flat}`);
    assert.throws(checkText, /index 0 \(j\).*end/);
  });
}

test('History rejects a bad start on the last desk even when the displayed cents agree', () => {
  const cols = example();
  cols.desks.joel.equityUnits[0] = units('1000.00000001');
  const { page, checkText } = comparison(cols);
  assert.equal(page, `${lead}J ${gain} · Joe ${flat} · Joel ${flat}`);
  assert.throws(checkText, /index 2 \(joel\).*start/);
});

test('History checks the same exact end it uses for the signed change', () => {
  const { result } = comparison(example());
  const j = result.desks[0];
  let reads = 0;
  result.desks[0] = { ...j, get endUnits() { return reads++ === 0 ? units('1000.105') : j.endUnits; } };
  assert.throws(() => historyChangeText(result), /index 0 \(j\).*end/);
});

test('History requires both coordinates on every desk if any endpoint is present or inherited', () => {
  const { result } = comparison(example());
  const [j, joe, joel] = result.desks;
  const bare = result.desks.map(unitsOnly);
  const read = desks => historyChangeText({ ...result, desks });
  assert.throws(() => read([bare[0], joe, joel]), /index 0 \(j\).*start/);
  assert.throws(() => read([j, joe, bare[2]]), /index 2 \(joel\).*start/);
  assert.throws(() => read([j, { ...bare[1], end: joe.end }, joel]), /index 1 \(joe\).*start/);
  assert.throws(() => read([j, { ...bare[1], start: joe.start }, joel]), /index 1 \(joe\).*end/);
  assert.throws(() => read([j, { __proto__: joe, ...bare[1], start: joe.start }, joel]), /index 1 \(joe\).*end/);
  assert.throws(() => read([{ __proto__: j, ...bare[0] }, bare[1]]), /index 0 \(j\).*start/);
});

test('History rejects nonnumeric and nonfinite coordinates at either endpoint', () => {
  const { result } = comparison(example());
  const [j, joe, joel] = result.desks;
  const read = row => historyChangeText({ ...result, desks: [j, row, joel] });
  for (const value of [undefined, null, '500', 500n, false, NaN, Infinity, -Infinity]) {
    assert.throws(() => read({ ...joe, start: value }), /index 1 \(joe\).*start/);
    assert.throws(() => read({ ...joe, end: value }), /index 1 \(joe\).*end/);
  }
});

test('History uses the decimal chart conversion and keeps distinct units at coincident coordinates', () => {
  const { result, page, checkText } = comparison(toColumns([
    point(0, '100000000.00000001', '10000000000.00000001', '-9007199254740992'),
    point(1, '100000000.00500001', '10000000000.00000002', '-9007199254740992.005'),
  ]));
  const [j, joe, joel] = result.desks;
  assert.equal(j.start, 100000000.00000001);
  assert.notEqual(j.start, Number(j.startUnits) / 1e8);
  assert.equal(joe.start, joe.end);
  assert.equal(joe.endUnits - joe.startUnits, 1n);
  assert.equal(joel.start, joel.end);
  assert.equal(joel.endUnits - joel.startUnits, -500000n);
  assert.equal(page, `${lead}J ${gain} · Joe ${flat} · Joel ${loss}`);
  checkText();
});

test('History accepts signed zero and exact half cents both ways on a continuous partial stretch', () => {
  const { result, page, checkText } = comparison(toColumns([
    point(-1, null), point(0, '1000.11', '1000.115', '-0'), point(1, '1000.115', '1000.11', '0'),
  ]));
  assert.equal(result.after, 'incomplete-coverage');
  assert.equal(page, `Change in the last 1\u00a0min with continuous data, from Wed 14\u00a0Oct, 15:00: J ${gain} · Joe ${loss} · Joel ${flat}`);
  checkText();
  result.desks[2].start = -0;
  result.desks[2].end = -0;
  checkText();
});
