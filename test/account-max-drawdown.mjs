import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits as units } from '../contracts/decimal.mjs';
import { body, close, ctxFor, HOUR, iso, MIN, point, SNAP, words } from './fixtures/account-fixtures.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { acceptAccountHistory, windowFigures } = await import('../public/joe/account-model.js');
const { maxDrawdownHtml } = await builders('account.js', ['maxDrawdownHtml']);
const snapshots = (...amounts) => acceptAccountHistory(body(amounts.map((amount, i) => point(SNAP + i * MIN, amount)), [])).short;
const drawdown = (s, shown = [-Infinity, Infinity]) => windowFigures(s, shown).maxDrawdown;
const figure = s => htmlDocument(maxDrawdownHtml(drawdown(s)));

test('max drawdown pairs the largest percentage fall with its own euros, even after recovery', () => {
  const s = snapshots('100', '50', '300', '240', '400', '390');
  const { maxDrawdown, summary, fromHigh } = windowFigures(s, [s.t[0], s.t[5]]);
  assert.deepEqual(maxDrawdown, { change: units('-50'), pct: -5000n });
  assert.deepEqual(summary.drawdown, { change: units('-60'), pct: -2000n });
  assert.equal(fromHigh.change, units('-10'));
  const doc = figure(s);
  assert.equal(words(doc.textContent), '−50,00 % · −€ 50,00');
  assert.equal(doc.querySelectorAll('.loss').length, 2);
});

test('only exact observations inside both edges can supply the peak and later trough', () => {
  const s = snapshots('900', '80', '120', null, '1', '500', '90', '150', '0');
  s.v[4] = NaN;
  s.u[5] = null;
  const want = { change: units('-30'), pct: -2500n };
  assert.deepEqual(drawdown(s, [s.t[1], s.t[7]]), want);
  assert.deepEqual(drawdown(s, [s.t[0] + 1, s.t[8] - 1]), want);
  assert.deepEqual(drawdown(s, [s.t[2] + 1, s.t[7]]), { change: 0n, pct: 0n });
});

test('rank before rounding, keeping the first of equal ratios and sub-cent losses', () => {
  const s = snapshots('100', '90', '200', '179.99999999', '400', '360');
  assert.deepEqual(drawdown(s), { change: units('-20.00000001'), pct: -1000n });
  assert.deepEqual(drawdown(snapshots('100', '90', '200', '180')), { change: units('-10'), pct: -1000n });
  const tiny = snapshots('123456789012345678901.00000002', '123456789012345678901.00000001');
  assert.equal(tiny.v[0], tiny.v[1]);
  assert.deepEqual(drawdown(tiny), { change: -1n, pct: 0n });
  assert.equal(words(figure(tiny).textContent), '<0,01 % · −€ 0,00000001');
});

test('half a basis point rounds away from zero and an absent amount cannot set the peak', () => {
  const s = snapshots('200', '900', '199.99000001', '199.99');
  delete s.u[1];
  assert.deepEqual(drawdown(s, [s.t[0], s.t[3] - 1]), { change: units('-0.00999999'), pct: 0n });
  assert.deepEqual(drawdown(s), { change: units('-0.01'), pct: -1n });
  assert.equal(drawdown(s, [s.t[3], s.t[3]]), null);
  assert.equal(words(figure(s).textContent), '−0,01 % · −€ 0,01');
});

test('invalid window edges cannot silently use the entire account history', () => {
  const s = snapshots('100', '90', '0');
  for (const shown of [[NaN, Infinity], [null, s.t[2]], [s.t[0], NaN], [s.t[1], s.t[0]], null]) {
    assert.deepEqual(windowFigures(s, shown), {
      summary: { count: 0, high: null, low: null, drawdown: null }, maxDrawdown: null, fromHigh: null,
    });
  }
  assert.deepEqual(drawdown(s), { change: units('-100'), pct: -10000n });
});

test('a positive high needs a later observation, while flat and rising windows show zero', () => {
  for (const s of [snapshots(), snapshots('5', null), snapshots('0', '-1'), snapshots('-1', '10')]) {
    assert.equal(drawdown(s), null);
    assert.equal(figure(s).textContent, '—');
  }
  for (const s of [snapshots('5', '5'), snapshots('1', '2', '3')]) {
    assert.deepEqual(drawdown(s), { change: 0n, pct: 0n });
    const doc = figure(s);
    assert.equal(words(doc.textContent), '0,00 % · € 0,00');
    assert.equal(doc.querySelector('.loss'), null);
  }
  assert.deepEqual(drawdown(snapshots('0', '-10', '2', '-1')), { change: units('-3'), pct: -15000n });
});

test('the reserved hero line follows daily closes, snapshots and the live value without rereading history', async t => {
  const account = await import('../public/joe/account.js');
  const doc = htmlDocument(`<section id="acctHero">${account.accountSkeleton()}</section>`);
  const matchMedia = query => ({ matches: /reduce|480px/.test(query) });
  for (const [name, value] of Object.entries({ document: doc, matchMedia })) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
    t.after(() => { if (saved) Object.defineProperty(globalThis, name, saved); else delete globalThis[name]; });
  }
  Object.assign(doc.querySelector('#acctChart'), { clientWidth: 312, clientHeight: 120 });
  const history = body([point(SNAP - 30 * HOUR, '50000'), point(SNAP - MIN, '32000')], [
    close('2026-10-13', '2026-10-13T20:00:00.000Z', '35000'), close('2026-10-14', iso(SNAP - MIN), '60000'),
  ]);
  const read = t.mock.method(globalThis, 'fetch', async () => ({ status: 200, json: async () => history }));
  const slot = doc.querySelector('#acctDrawdownValue');
  assert.ok(slot.parentElement.hidden);
  assert.equal(slot.textContent, '—');
  assert.equal(slot.parentElement.querySelector('.term').textContent, 'Max drawdown');
  const render = ctx => {
    account.renderAccount(ctx);
    assert.equal(doc.querySelector('#acctDrawdownValue'), slot);
    return words(slot.textContent);
  };
  const ctx = ctxFor();
  assert.equal(render(ctx), '—');
  await account.accountHistoryIdle();
  assert.equal(slot.parentElement.hidden, false);
  assert.equal(words(slot.textContent), '−20,00 % · −€ 7.000,00');
  account.chooseRange('5D');
  assert.equal(render(ctx), '−44,00 % · −€ 22.000,00');
  account.chooseRange('1D');
  assert.equal(render(ctx), '−12,50 % · −€ 4.000,00');
  assert.equal(render(ctxFor({ mutate: data => { data.brokerAccount.equity.amount = '32000'; } })), '0,00 % · € 0,00');
  assert.equal(read.mock.callCount(), 1);
});
