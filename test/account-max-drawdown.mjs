import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits as units } from '../contracts/decimal.mjs';
import { body, close, ctxFor, HOUR, iso, MIN, point, SNAP, words } from './fixtures/account-fixtures.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { acceptAccountHistory, windowFigures, windowSummary, withLive } = await import('../public/joe/account-model.js');
const { maxDrawdownHtml, drawdownDetails } = await builders('account.js', ['maxDrawdownHtml', 'drawdownDetails']);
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

const full = [-Infinity, Infinity];
const detailed = (s, shown = full) => windowFigures(s, shown, { intervals: true });
const pair = (peak, trough) => ({ peak, trough });
const both = (peak, trough) => ({ maxDrawdown: pair(peak, trough), biggestDrop: pair(peak, trough) });
const neither = { maxDrawdown: null, biggestDrop: null };
const explanation = (s, stats = detailed(s)) => htmlDocument(drawdownDetails(s, stats))
  .querySelectorAll('p').map(p => words(p.textContent)).join(' ');

test('Account drawdown times keep two different falls through recovery without changing the original results', () => {
  const start = Date.parse('2026-10-14T08:00:00Z');
  const points = ['100', '50', '300', '240', '400', '390'].map((amount, i) => point(start + 10 * i * MIN, amount));
  const s = withLive(acceptAccountHistory(body(points, [])).short, { t: SNAP, observedAt: iso(SNAP - 3000), amount: '390' });
  const { intervals, ...figures } = detailed(s);
  assert.deepEqual(intervals, { maxDrawdown: pair(0, 1), biggestDrop: pair(2, 3) });
  assert.deepEqual(figures, {
    summary: { count: 7, high: { t: s.t[4], u: units('400') }, low: { t: s.t[1], u: units('50') },
      drawdown: { change: units('-60'), pct: -2000n } },
    maxDrawdown: { change: units('-50'), pct: -5000n },
    fromHigh: { t: SNAP, highAt: s.t[4], change: units('-10'), pct: -250n },
  });
  assert.deepEqual(windowFigures(s, full), figures);
  assert.deepEqual(windowSummary(s, full), figures.summary);
  const text = explanation(s);
  assert.match(text, /Peak to trough \(Vienna time\) Max drawdown 14 Oct 2026, 10:00 to 10:10 Biggest drop 14 Oct 2026, 10:20 to 10:30/);
  assert.match(text, /largest percentage fall from a positive high.*same fall.*Biggest drop ranks falls by euros/);
});

test('Account drawdown times retain the first equal peaks, troughs, euro falls and ratios', () => {
  const tied = snapshots('100', '100', '50', '50', '100', '50', '200', '150', '200');
  assert.deepEqual(detailed(tied).intervals, both(0, 2));
  assert.deepEqual(detailed(tied, [tied.t[1], Infinity]).intervals, both(1, 2));
  assert.equal(detailed(tied).fromHigh.change, 0n);
  assert.deepEqual(detailed(snapshots('100', '90', '100', '50', '200', '100')).intervals,
    { maxDrawdown: pair(0, 3), biggestDrop: pair(4, 5) });
});

test('Account drawdown times rank tiny differences before percentage rounding or loss of drawing precision', () => {
  const s = snapshots('100', '90', '200', '179.99999999', '400', '360');
  assert.deepEqual(detailed(s).intervals, { maxDrawdown: pair(2, 3), biggestDrop: pair(4, 5) });
  const tiny = snapshots('123456789012345678901.00000001', '123456789012345678901.00000003',
    '123456789012345678901.00000002', '123456789012345678901.00000001');
  assert.equal(new Set(tiny.v).size, 1);
  assert.deepEqual(detailed(tiny).intervals, both(1, 3));
  assert.deepEqual(detailed(tiny).maxDrawdown, { change: -2n, pct: 0n });
  assert.doesNotMatch(explanation(tiny), /No fall/);
});

test('Account drawdown times use inclusive edges and skip missing or inexact rows across a gap', () => {
  const s = snapshots('900', '120', null, '800', '1', '80', '0');
  s.u[3] = null;
  s.v[4] = NaN;
  s.t[5] += HOUR;
  s.t[6] += HOUR;
  for (const shown of [[s.t[1], s.t[5]], [s.t[0] + 1, s.t[6] - 1]]) {
    const stats = detailed(s, shown);
    assert.equal(stats.summary.count, 2);
    assert.deepEqual(stats.intervals, both(1, 5));
  }
  for (const shown of [[s.t[1] + 1, s.t[5]], [s.t[1], s.t[5] - 1], [s.t[2], s.t[4]], [NaN, Infinity], null]) {
    const stats = detailed(s, shown);
    assert.deepEqual(stats.intervals, neither);
    assert.match(explanation(s, stats), /Both drops need two exact values/);
    assert.doesNotMatch(explanation(s, stats), /\d{4}|\d\d:\d\d/);
  }
  assert.equal(explanation(s, null), explanation(snapshots()));
});

test('Account drawdown times distinguish no fall from an unavailable percentage and keep real euro drops', () => {
  for (const s of [snapshots('5', '5'), snapshots('1', '2', '3')]) {
    assert.deepEqual(detailed(s).intervals, neither);
    assert.match(explanation(s), /Max drawdown No fall Biggest drop No fall/);
  }
  for (const high of ['0', '-1']) {
    const s = snapshots(high, '-5', '2');
    const stats = detailed(s);
    assert.deepEqual(stats.intervals, { maxDrawdown: null, biggestDrop: pair(0, 1) });
    assert.equal(stats.summary.drawdown.pct, null);
    assert.match(explanation(s), /Max drawdown Needs a positive high and a later value Biggest drop 14 Oct 2026, \d\d:\d\d to \d\d:\d\d/);
  }
  const mixed = snapshots('0', '-10', '2', '-1');
  assert.deepEqual(detailed(mixed).intervals, { maxDrawdown: pair(2, 3), biggestDrop: pair(0, 1) });
  const rising = snapshots('0', '-10', '2', '3');
  assert.deepEqual(detailed(rising).intervals, { maxDrawdown: null, biggestDrop: pair(0, 1) });
  assert.match(explanation(rising), /Max drawdown No fall Biggest drop 14 Oct 2026/);
});

test('Account drawdown times show Vienna years across midnight and disambiguate both 02:30 instants', () => {
  for (const [from, to, expected] of [
    ['2025-12-31T22:59:00Z', '2025-12-31T23:01:00Z', '31 Dec 2025, 23:59 to 1 Jan 2026, 00:01'],
    ['2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z', '25 Oct 2026, 02:30 CEST to 02:30 CET'],
    ['2026-10-25T00:30:12Z', '2026-10-25T00:30:42Z', '25 Oct 2026, 02:30:12 CEST to 02:30:42 CEST'],
    ['2026-10-25T01:30:12.020Z', '2026-10-25T01:30:12.021Z', '25 Oct 2026, 02:30:12.020 CET to 02:30:12.021 CET'],
  ]) {
    const { short } = acceptAccountHistory(body([point(Date.parse(from), '40'), point(Date.parse(to), '20')], []));
    assert.deepEqual(detailed(short).intervals, both(0, 1));
    assert.ok(explanation(short).includes(`Max drawdown ${expected} Biggest drop ${expected}`));
  }
});

test('Account drawdown times use sparse recorded dates and replace the live Vienna day before ranking', () => {
  const { daily } = acceptAccountHistory(body([], [
    close('2025-12-29', '2025-12-29T20:00:00.000Z', '200'),
    close('2026-01-01', '2025-12-31T23:10:00.000Z', '300'),
  ]));
  const live = withLive(daily, { t: Date.parse('2026-01-01T23:00:02Z'), observedAt: '2026-01-01T22:59:59.000Z', amount: '150' });
  assert.deepEqual(detailed(daily).intervals, neither);
  assert.deepEqual(detailed(live).intervals, both(0, 1));
  assert.deepEqual(detailed(live).maxDrawdown, { change: units('-50'), pct: -2500n });
  const text = explanation(live);
  assert.match(text, /Vienna dates\) Max drawdown 29 Dec 2025 to 1 Jan 2026 Biggest drop 29 Dec 2025 to 1 Jan 2026/);
  assert.doesNotMatch(text, /\d\d:\d\d|2 Jan/);
});
