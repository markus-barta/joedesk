// JOED-156: the whole account's model as pure functions: the endpoint's two
// series, the live edge, ranges, honest coverage, exact changes, gaps, the
// tooltip's nearest value and the time axis on Vienna wall-clock ticks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MIN, HOUR, DAY, iso, valid, words, point, close, body, SNAP, NOW, history, ctxFor } from './fixtures/account-fixtures.mjs';
import { compactAccountPoints } from '../server/account-history.mjs';

const M = await import('../public/joe/account-model.js');
const { decimalUnits } = await import('../contracts/decimal.mjs');
const { validateBoardSettings } = await import('../public/joe/board-settings-validation.js');

// Malformed inputs need fresh nested objects. Chart tests only need the
// validated columns, with independent typed buffers in each test.
let wire, series;
const freshHistory = () => JSON.parse(wire ??= JSON.stringify(history()));
const accountSeries = () => structuredClone(series ??= M.acceptAccountHistory(freshHistory()));

const shortOf = points => M.acceptAccountHistory(body(points, [])).short;
const flatNight = start => Array.from({ length: 2401 }, (_, i) => point(start + i * 30e3, '985100.10'));
function compactedChart(series) {
  return M.chartPoints(series, [series.t[0], series.t.at(-1)], series.t.at(-1));
}

test('JOED-185 (a): a compacted flat 30-second night draws no gap band', () => {
  const kept = compactAccountPoints(flatNight(SNAP - 20 * HOUR));
  const { pts, bands } = compactedChart(shortOf(kept));
  assert.deepEqual(bands, []);
  assert.ok(pts.every(p => p.v === 985100.10), 'every drawn value is the recorded equity');
});

test('JOED-185 (b): a real 27-hour hole keeps exactly its original gap band after compaction', () => {
  const before = flatNight(SNAP - 67 * HOUR), after = flatNight(SNAP - 20 * HOUR);
  const edges = [Date.parse(before.at(-1).t), Date.parse(after[0].t)];
  assert.equal(edges[1] - edges[0], 27 * HOUR);
  const { pts, bands } = compactedChart(shortOf(compactAccountPoints([...before, ...after])));
  assert.deepEqual(bands, [edges]);
  assert.equal(pts.filter(p => p.v === null).length, 1, 'the line breaks once, at the real hole');
});

test('JOED-185 (c): gateway_unconfirmed runs keep both presence edges and the unavailable band', () => {
  // Shorter than one 64-point bucket: this regression already passes before
  // the floor fix, independently of the false long-interval bands in (a).
  const points = Array.from({ length: 64 }, (_, i) => point(SNAP - (63 - i) * 30e3,
    i >= 17 && i <= 23 ? null : '985100.10', 'gateway_unconfirmed'));
  const kept = compactAccountPoints(points);
  for (const i of [16, 17, 23, 24]) assert.ok(kept.includes(points[i]), `presence edge ${i}`);
  const series = shortOf(kept);
  assert.equal(M.reasonAt(series, kept.indexOf(points[17])), 'gateway_unconfirmed');
  assert.equal(M.reasonAt(series, kept.indexOf(points[23])), 'gateway_unconfirmed');
  assert.deepEqual(compactedChart(series).bands, [[Date.parse(points[16].t), Date.parse(points[24].t)]]);
});

test('JOED-167 account calendar: repeated draws preserve consecutive closes across leap days, years and DST', () => {
  for (const days of [
    ['2024-02-28', '2024-02-29', '2024-03-01'], ['2026-02-28', '2026-03-01', '2026-03-02'],
    ['2026-12-31', '2027-01-01', '2027-01-02'], ['2026-03-28', '2026-03-29', '2026-03-30'],
    ['2026-10-24', '2026-10-25', '2026-10-26'],
  ]) {
    const closes = days.map(day => close(day, `${day}T19:30:00.000Z`, '100.00'));
    for (const gap of [false, true]) {
      const series = M.acceptAccountHistory(body([], gap ? [closes[0], closes[2]] : closes)).daily;
      const window = [series.t[0], series.t.at(-1)];
      const first = M.chartPoints(series, window, window[1]);
      assert.equal(first.bands.length, gap ? 1 : 0, `${days}: ${gap ? 'missing day stays a gap' : 'consecutive days join'}`);
      assert.deepEqual(M.chartPoints(series, window, window[1]), first, 'a cached successor preserves the drawing');
    }
  }
});

test('All retains the earliest close across decades and never connects through a cash-only day', () => {
  const days = ['1996-02-28', '1996-02-29', '1996-03-01', '2026-10-13', '2026-10-14'];
  const closes = days.map((day, i) => close(day, `${day}T12:00:00.000Z`, String(100 + i)));
  const cashOnly = closes[1];
  Object.assign(cashOnly, { cash: cashOnly.equity, cashAt: cashOnly.t, equity: null, equityAt: null });
  const { daily } = M.acceptAccountHistory(body([], closes));
  const [first, leap, march, recent, last] = closes.map(d => Date.parse(d.t));
  const shown = M.presetWindow(M.keptRange(daily, last), 'All');
  assert.deepEqual(shown, [first, last]);
  assert.deepEqual([...daily.t], [first, march, recent, last]);
  assert.deepEqual(M.chartPoints(daily, shown, last).bands, [[first, march], [march, recent]]);
  assert.equal(M.pointNear(daily, leap).stands, false);
  assert.equal(M.pointNear(daily, first).u, decimalUnits('100'));
  const { up, down, flat, best } = M.dailyChanges(daily, shown);
  assert.deepEqual([up, down, flat, best.t, best.change], [1, 0, 0, last, decimalUnits('1')]);
});

test('JOED-158 calendar memo: the 4097th distinct date evicts old successors; revisiting recomputes correctly', async () => {
  const { builders } = await import('./fixtures/preview-dom.mjs');
  const { nextDays, nextDay } = await builders('account-model.js', ['nextDays', 'nextDay']);
  nextDays.clear();
  const start = Date.parse('2000-01-01T12:00:00Z');
  let day = iso(start).slice(0, 10);
  for (let i = 0; i < 4097; i++) {
    const expected = iso(start + (i + 1) * DAY).slice(0, 10);
    assert.equal(nextDay(day), expected, day);
    assert.ok(nextDays.size <= 4096);
    if (i === 4095) assert.equal(nextDays.size, 4096);
    day = expected;
  }
  assert.equal(nextDays.size, 1);
  assert.equal(nextDays.has('2000-01-01'), false, 'the first successor was evicted');
  assert.equal(nextDay('2000-01-01'), '2000-01-02');
  assert.equal(nextDays.size, 2, 'the evicted successor was recomputed and cached');
});

test('JOED-156 model: the endpoint becomes two compact series; anything off the documented shape is refused', () => {
  const h = M.acceptAccountHistory(freshHistory());
  assert.equal(h.short.source, 'short');
  assert.equal(h.daily.source, 'daily');
  assert.ok(h.short.t.length > 800 && h.daily.t.length === 39);
  const gap = h.short.v.findIndex(Number.isNaN);
  assert.ok(gap > 0 && h.short.u[gap] === 0n && M.reasonAt(h.short, gap) === 'gateway_down' && M.reasonAt(h.short, gap - 1) === null, 'an unavailable value is a gap with its reason, never a value');
  assert.equal(h.short.u[0], decimalUnits('27000.00'), 'exact amounts are kept, as units');
  // Fixed-width columns have transferable buffers; exact money has no width limit.
  assert.ok(h.short.t instanceof Float64Array && h.short.v instanceof Float64Array && Array.isArray(h.short.u) && h.short.u.every(u => typeof u === 'bigint') && h.short.why instanceof Uint8Array);
  assert.ok(h.daily.t instanceof Float64Array && Array.isArray(h.daily.day) && h.short.day === null);
  const buffers = M.accountTransferables(h);
  assert.equal(buffers.length, 6);
  assert.equal(new Set(buffers).size, 6, 'no buffer twice');
  assert.deepEqual(h.daily.day.slice(-2), ['2026-10-13', '2026-10-14']);
  assert.ok(!h.daily.day.includes('2026-10-01'), 'a missing day stays missing');
  // A day that recorded only cash has no account value.
  const cashOnly = freshHistory();
  cashOnly.dailyCloses.days[0] = { ...cashOnly.dailyCloses.days[0], equity: null, equityAt: null, cash: { amount: '1', currency: 'EUR' }, cashAt: cashOnly.dailyCloses.days[0].t };
  assert.equal(M.acceptAccountHistory(cashOnly).daily.t.length, 38);
  const bad = [
    b => { b.schema = 'inspr.joe.account-history.v2'; },
    b => { b.points.reverse(); },
    b => { b.points[3].account.equity = { amount: '1e5', currency: 'EUR' }; },
    b => { b.points[3].account.equity = { amount: '100', currency: 'USD' }; },
    b => { b.points[3].t = '2026-10-12 10:00'; },
    b => { b.dailyCloses.days.reverse(); },
    b => { b.dailyCloses.days[0] = { day: '2026-02-30', equity: null, cash: { amount: '0', currency: 'EUR' } }; },
    b => { b.dailyCloses.days[2].equityAt = b.dailyCloses.days[3].equityAt; },
    b => { delete b.dailyCloses; },
  ];
  for (const change of bad) { const b = freshHistory(); change(b); assert.throws(() => M.acceptAccountHistory(b), /contract_invalid/); }
  const lost = freshHistory();
  lost.dailyCloses.reason = 'contract_invalid';
  lost.dailyCloses.discontinuity = { at: '2026-10-12T08:00:00.000Z', reason: 'contract_invalid', preservedAs: 'account-closes-state.json.damaged-x' };
  lost.reason = 'history_write_failed';
  const seen = M.acceptAccountHistory(lost);
  assert.deepEqual([seen.short.reason, seen.daily.reason, seen.daily.loss?.at], ['history_write_failed', 'contract_invalid', '2026-10-12T08:00:00.000Z']);
});

test('all 255 unavailable reason codes fit, duplicates reuse a code and a 256th never wraps to zero', () => {
  const reason = i => 'missing_' + String.fromCharCode(97 + Math.floor(i / 26), 97 + i % 26);
  const points = Array.from({ length: 255 }, (_, i) => point(SNAP + i, null, reason(i)));
  const s = shortOf([...points, point(SNAP + 255, null, reason(0)), point(SNAP + 256, '0')]);
  assert.equal(s.reasons.length, 255);
  assert.deepEqual([...s.why.slice(-3)], [255, 1, 0]);
  assert.deepEqual([254, 255, 256].map(i => M.reasonAt(s, i)), [reason(254), reason(0), null]);
  assert.throws(() => shortOf([...points, point(SNAP + 255, null, reason(255))]), /contract_invalid/);
});

test('account model keeps contract-valid exact values beyond signed 64-bit units', () => {
  const amount = '9007199254740993.12345678', later = '9007199254740994.12345678', b = freshHistory();
  b.points[0].account.equity.amount = amount;
  b.dailyCloses.days[0].equity.amount = `-${amount}`;
  const h = M.acceptAccountHistory(b);
  assert.equal(h.short.u[0], decimalUnits(amount), 'the short series keeps every decimal digit');
  assert.equal(h.daily.u[0], decimalUnits(`-${amount}`), 'the daily series does too, including a negative value');
  const live = M.withLive(h.short, { t: SNAP, observedAt: valid.data.brokerAccount.observedAt, amount: later });
  assert.equal(live.u.at(-1), decimalUnits(later), 'the live edge has the same arbitrary precision');
  assert.ok(Array.isArray(live.u));
  const change = M.rangeChange(live, [live.t[0], SNAP]);
  assert.equal(change.startUnits, decimalUnits(amount));
  assert.equal(change.change, decimalUnits(later) - decimalUnits(amount), 'the account performance stays exact above 64-bit units');
});


test('JOED-156 model: only a current, exact account value joins the chart, after the last snapshot or as today’s close so far', () => {
  const ctx = ctxFor();
  const live = M.liveObservation(ctx.states.paperAccount, ctx.feeds.data.value);
  assert.deepEqual(live, { t: SNAP, observedAt: valid.data.brokerAccount.observedAt, amount: '28000' });
  // Stale, not exact, unavailable or observed after the snapshot: nothing joins.
  assert.equal(M.liveObservation(ctxFor({ now: SNAP + 75000 }).states.paperAccount, ctx.feeds.data.value), null, 'a stale value is never the live edge');
  const notExact = ctxFor({ mutate: d => { d.brokerAccount = { ...d.brokerAccount, equity: null, reason: 'not_exact_yet' }; } });
  assert.equal(M.liveObservation(notExact.states.paperAccount, notExact.feeds.data.value), null);
  assert.equal(M.liveObservation(ctx.states.paperAccount, { ...ctx.feeds.data.value, brokerAccount: { ...ctx.feeds.data.value.brokerAccount, observedAt: iso(SNAP + 1000) } }), null);
  const h = accountSeries();
  const short = M.withLive(h.short, live);
  assert.deepEqual([short.t.at(-1), short.u.at(-1), short.live, short.t.length], [SNAP, decimalUnits('28000'), SNAP, h.short.t.length + 1]);
  assert.ok(Array.isArray(short.u) && short.why.at(-1) === 0, 'still compact columns');
  assert.equal(M.withLive(short, live), short, 'the same snapshot never joins twice');
  assert.equal(M.withLive(h.short, { ...live, t: h.short.t.at(-1) }), h.short, 'nor one the server already recorded');
  const daily = M.withLive(h.daily, live);
  assert.deepEqual([daily.t.length, daily.day.at(-1), daily.u.at(-1), daily.t.at(-1)], [h.daily.t.length, '2026-10-14', decimalUnits('28000'), SNAP], 'today’s close so far is replaced');
  const older = M.withLive(h.daily, { ...live, observedAt: '2026-10-14T17:00:00.000Z' });
  assert.equal(older, h.daily, 'an older observation never replaces a newer close');
  const nextDay = M.withLive(h.daily, { t: SNAP + DAY, observedAt: iso(SNAP + DAY), amount: '28100.5' });
  assert.deepEqual([nextDay.t.length, nextDay.day.at(-1)], [h.daily.t.length + 1, '2026-10-15']);
  assert.equal(M.withLive(h.daily, null), h.daily);
  const none = M.emptySeries('short');
  assert.equal(M.withLive(none, live), none, 'the live value alone is no history');
});

test('JOED-156 model: ranges end now; YTD starts at Vienna midnight on 1 January; a range longer than the record shows all of it', () => {
  const full = [Date.parse('2024-03-01T00:00:00.000Z'), NOW];
  for (const [range, span] of [['1D', DAY], ['5D', 5 * DAY], ['1M', 30 * DAY], ['6M', 182 * DAY], ['1Y', 365 * DAY]]) {
    assert.deepEqual(M.presetWindow(full, range), [NOW - span, NOW], range);
  }
  assert.deepEqual(M.presetWindow(full, 'YTD'), [Date.parse('2025-12-31T23:00:00.000Z'), NOW], 'Vienna is UTC+1 on 1 January');
  assert.deepEqual(M.presetWindow(full, 'All'), full);
  const short = [NOW - 3 * DAY, NOW];
  assert.deepEqual(M.presetWindow(short, '5D'), short, 'five days asked, three recorded: all three');
  assert.deepEqual(M.presetWindow(short, '1D'), [NOW - DAY, NOW]);
  // A moved window follows the newest value only while it ends there.
  assert.deepEqual(M.accountWindow(short, { range: '1D', view: [NOW - 2 * DAY, NOW - DAY], follow: false }), [NOW - 2 * DAY, NOW - DAY]);
  assert.deepEqual(M.accountWindow(short, { range: '1D', view: [NOW - 2 * DAY, NOW - DAY], follow: true }), [NOW - DAY, NOW]);
  assert.equal(M.windowRange(short, [NOW - DAY, NOW], 'short', '1D'), '1D');
  assert.equal(M.windowRange(short, short, 'short', '5D'), '5D', 'the chosen range wins when two ranges show the same window');
  assert.equal(M.windowRange(short, [NOW - DAY - HOUR, NOW - HOUR], 'short', '1D'), null, 'a window in the past is no range');
  assert.deepEqual(M.RANGES, ['1D', '5D', '1M', '6M', 'YTD', '1Y', 'All']);
  assert.deepEqual(M.RANGES.map(M.sourceOf), ['short', 'short', 'daily', 'daily', 'daily', 'daily', 'daily']);
});

test('JOED-156 model: a range without enough history says since when it records, never extrapolates', () => {
  const h = accountSeries();
  const say = (series, range, now = NOW) => words(M.recordingText(M.coverage(series, range, now), series.source, now));
  assert.equal(say(h.daily, '1M'), '', 'a month is recorded');
  assert.equal(say(h.daily, '6M'), '39 days recorded since 5 Sep');
  assert.equal(say(h.daily, 'YTD'), '39 days recorded since 5 Sep');
  assert.equal(say(h.daily, 'All'), '', 'All is everything recorded');
  assert.equal(say(h.short, '1D'), '');
  assert.equal(say(h.short, '5D'), 'History starts 11 Oct, 19:42 · 3 days ago');
  const one = M.sliceSeries(h.daily, h.daily.t.length - 1, h.daily.t.length);
  assert.equal(say(one, '1M'), '1 day recorded since 14 Oct');
  const fresh = M.sliceSeries(h.short, h.short.t.length - 30, h.short.t.length);
  assert.equal(say(fresh, '1D'), 'History starts 14 Oct, 17:12 · 2 h ago');
  assert.equal(say(fresh, '1D', fresh.t[0]), 'History starts 14 Oct, 17:12');
  assert.deepEqual(M.coverage(M.emptySeries('daily'), '1M', NOW), { recorded: false, complete: false });
  for (const text of [say(h.daily, '6M'), say(h.short, '5D'), 'History starts 30 Sep, 23:59 · 23 h ago', `2196 days recorded since 30 Sep`]) {
    assert.ok(words(text).length <= 56, `fits two phone lines: ${text}`);
  }
  for (const reason of ['history_write_failed', 'store_version_unsupported', 'contract_invalid', 'feed_not_received', null]) {
    const note = M.storeNote({ reason, loss: null });
    assert.ok(note.length <= 56, note);
    assert.equal(Boolean(note), ['history_write_failed', 'store_version_unsupported', 'contract_invalid'].includes(reason));
  }
  assert.equal(words(M.storeNote({ reason: 'contract_invalid', loss: { at: '2026-10-12T08:00:00.000Z' } })), 'Recording restarted 12 Oct after history was damaged');
});

test('JOED-156 model: the change over a window is exact, from the value standing at its start', () => {
  const h = accountSeries();
  const live = { t: SNAP, observedAt: valid.data.brokerAccount.observedAt, amount: '28000' };
  const daily = M.withLive(h.daily, live);
  const month = M.rangeChange(daily, M.presetWindow([daily.t[0], NOW], '1M'));
  // The month starts on 14 Sep 19:42; the 13 Sep close stands for it.
  assert.equal(iso(month.from), '2026-09-13T19:30:00.000Z');
  assert.equal(month.to, SNAP);
  assert.equal(month.startUnits, decimalUnits('26200.00'));
  assert.equal(month.change, decimalUnits('28000') - decimalUnits('26200.00'));
  assert.equal(month.pct, 687n, '1.800 of 26.200 is 6,87 % (half away from zero)');
  assert.equal(month.fromStart, true);
  // Six months: the record starts later, so the change says from when.
  const half = M.rangeChange(daily, M.presetWindow([daily.t[0], NOW], '6M'));
  assert.deepEqual([iso(half.from), half.fromStart], ['2026-09-05T19:30:00.000Z', true], 'the window is the record, which starts there');
  // A window starting inside a gap starts at the first value inside it.
  const short = M.withLive(h.short, live);
  const outage = [Date.parse('2026-10-13T11:00:00.000Z'), SNAP];
  const after = M.rangeChange(short, outage);
  assert.deepEqual([iso(after.from), after.fromStart], ['2026-10-13T12:02:22.000Z', false]);
  const one = M.sliceSeries(short, short.t.length - 1, short.t.length);
  assert.equal(M.rangeChange(one, [SNAP - HOUR, SNAP]), null, 'one value is no change');
  assert.equal(M.rangeChange(M.emptySeries('short'), [0, 1]), null);
  // A short window still starts at the value standing at its start.
  assert.equal(iso(M.rangeChange(short, [SNAP - 1000, SNAP]).from), iso(SNAP - 5 * MIN));
});

test('JOED-156 model: Since start uses the Settings start exactly; percentages are hundredths, signed with a true minus', () => {
  const s = M.sinceStart(decimalUnits('985100.10'), { amountEur: 1000000, date: '2025-06-02' });
  assert.equal(s.change, decimalUnits('-14899.90'));
  assert.equal(s.pct, -149n);
  assert.equal(words(M.pctText(s.pct)), '−1,49 %');
  assert.equal(words(M.pctText(675n)), '+6,75 %');
  assert.equal(words(M.pctText(0n)), '0,00 %');
  assert.equal(M.pctText(null), '—');
  assert.equal(M.sinceStart(decimalUnits('12.34'), { amountEur: 12.34, date: '2024-02-29' }).change, 0n);
  assert.equal(M.sinceStart(null, { amountEur: 1, date: '2024-02-29' }), null, 'no value, no figure');
  assert.equal(M.sinceStart(decimalUnits('1'), null), null, 'no start, no figure');
});

test('account start keeps its exact safe cents instead of rounding through a binary Number product', () => {
  const amount = '45035996273704.95', start = { amountEur: Number(amount), date: '2024-02-29' };
  assert.equal(validateBoardSettings({ accountStart: start }), null, 'the Settings contract accepts these safely representable cents');
  assert.equal(Math.round(start.amountEur * 100), 4503599627370496, 'the old Number multiplication rounds this valid start up by one cent');
  assert.deepEqual(M.sinceStart(decimalUnits(amount), start), {
    base: decimalUnits(amount), change: 0n, pct: 0n,
  });
});

test('JOED-156 model: gaps break the line and are hatched; values are never joined across them or drawn past the last one', () => {
  const h = accountSeries();
  const short = h.short;
  const day = [SNAP - 2 * DAY, SNAP];
  const { pts, bands } = M.chartPoints(short, day, NOW);
  const breaks = pts.filter(p => p.v === null);
  assert.ok(breaks.length >= 2, 'the outage and the unavailable value each break the line');
  const outage = bands.find(([a, b]) => a < Date.parse('2026-10-13T10:00:00.000Z') && b > Date.parse('2026-10-13T12:00:00.000Z'));
  assert.ok(outage && outage[1] - outage[0] < 2 * HOUR + 10 * MIN, 'the two-hour outage is one band between the values around it');
  const unavailable = bands.find(([a, b]) => a < Date.parse('2026-10-14T09:02:22.000Z') && b > Date.parse('2026-10-14T09:02:22.000Z'));
  assert.ok(unavailable && unavailable[1] - unavailable[0] === 10 * MIN, 'one unavailable value: a band from the value before to the one after');
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].v === null || pts[i - 1].v === null) continue;
    assert.ok(pts[i].x - pts[i - 1].x <= M.SHORT_GAP_MS, 'joined values are at most the gap rule apart');
  }
  // Stopped recording: a band from the last value to now, and no line there.
  const stopped = M.chartPoints(short, [SNAP - DAY, SNAP + 3 * HOUR], SNAP + 3 * HOUR);
  assert.deepEqual(stopped.bands.at(-1), [short.t.at(-1), SNAP + 3 * HOUR]);
  assert.ok(stopped.pts.filter(p => p.v !== null).every(p => p.x <= short.t.at(-1)));
  // Closes join from one calendar day to the next only.
  const daily = M.chartPoints(h.daily, [h.daily.t[0], NOW], NOW);
  assert.equal(daily.bands.length, 1, 'the missing day is the one gap');
  assert.deepEqual(daily.bands[0].map(iso), ['2026-09-30T19:30:00.000Z', '2026-10-02T19:30:00.000Z']);
  // Thinning for drawing keeps the extremes and every break.
  const many = Array.from({ length: 4000 }, (_, i) => ({ x: i, v: i === 1234 ? 99 : i === 2345 ? -99 : i % 7 }));
  many.splice(3000, 0, { x: 2999.5, v: null });
  const thin = M.downsample(many, 0, 4000, 100);
  assert.ok(thin.length < many.length / 4 && thin.some(p => p.v === 99) && thin.some(p => p.v === -99) && thin.some(p => p.v === null));
});

test('JOED-156 model: the tooltip names the nearest recorded value, or says none was recorded there and why', () => {
  const h = accountSeries();
  const at = Date.parse('2026-10-14T08:00:00.000Z');
  const near = M.pointNear(h.short, at + 2 * MIN);
  assert.equal(near.stands, true);
  assert.ok(Math.abs(near.x - (at + 2 * MIN)) <= 2.5 * MIN);
  const outage = M.pointNear(h.short, Date.parse('2026-10-13T11:00:00.000Z'));
  assert.equal(outage.stands, false, 'an hour from any value');
  const unavailable = M.pointNear(h.short, Date.parse('2026-10-14T09:02:22.000Z'));
  assert.deepEqual([unavailable.stands, unavailable.why], [false, 'gateway_down']);
  assert.equal(M.pointNear(M.emptySeries('short'), at), null);
  const closeDay = M.pointNear(h.daily, Date.parse('2026-10-05T06:00:00.000Z'));
  assert.equal(closeDay.day, '2026-10-04', 'the nearest close');
  // The axis fits the window's values and where its line crosses each edge.
  const window = [Date.parse('2026-10-14T07:01:00.000Z'), Date.parse('2026-10-14T07:59:00.000Z')];
  const ext = M.extents(h.short, window);
  const inside = h.short.v.filter((v, i) => h.short.t[i] >= window[0] && h.short.t[i] <= window[1]);
  assert.ok(ext.visible[0] < Math.min(...inside) && ext.visible[1] > Math.max(...inside), 'edge crossings widen the fit slightly');
  assert.deepEqual(ext.loaded, [27000, Math.max(...h.short.v.filter(Number.isFinite))]);
});

test('Account tooltip says no value inside the fixture\'s missing Vienna day', () => {
  const daily = accountSeries().daily;
  const missingDay = Date.parse('2026-10-01T08:00:00.000Z'); // 10:00 Vienna
  const { bands } = M.chartPoints(daily, [daily.t[0], daily.t.at(-1)], NOW);
  assert.ok(bands.some(([from, to]) => from < missingDay && missingDay < to), 'the chart marks this instant as a gap');

  const near = M.pointNear(daily, missingDay);
  assert.equal(near.day, '2026-09-30', 'the nearest recorded close is from the preceding day');
  assert.equal(near.stands, false, 'that close must not be presented as the missing day\'s value');
});

test('Account tooltip says no value in the visible gap from stopped recording to now', () => {
  const short = accountSeries().short;
  const now = SNAP + 3 * HOUR, last = short.t.at(-1), inside = last + 5 * MIN;
  const { bands } = M.chartPoints(short, [SNAP - DAY, now], now);
  assert.ok(bands.some(([from, to]) => from === last && to === now && from < inside && inside < to),
    'the chart hatches the stopped-recording interval');

  const near = M.pointNear(short, inside, now);
  assert.equal(near.x, last, 'the last recorded point is still the nearest observation');
  assert.equal(near.stands, false, 'it must not be presented as the value inside the visible gap');
  assert.equal(M.pointNear(short, last, now).stands, true,
    'the exact last recorded point remains readable at the edge of the gap');
});

test('JOED-156 model: time labels keep their distance on Vienna wall-clock ticks, in every timezone the test runs', () => {
  const day = M.timeLabels(NOW - DAY, NOW, 900);
  assert.ok(day.labels.length >= 6);
  for (let i = 1; i < day.labels.length; i++) assert.ok((day.labels[i].x - day.labels[i - 1].x) / DAY * 900 >= 56);
  const midnight = day.labels.find(l => l.date);
  assert.equal(iso(midnight.x), '2026-10-13T22:00:00.000Z', 'Vienna midnight in summer time');
  assert.equal(words(midnight.text), '14 Oct');
  assert.ok(day.labels.filter(l => !l.date).every(l => /^\d\d:\d\d$/.test(l.text)));
  assert.ok(day.lines.every(l => l.dashed) && day.lines.length === 1, 'a dashed line at the one midnight');
  // The autumn clock change: no instant twice, in order.
  const change = M.timeLabels(Date.parse('2026-10-24T22:00:00.000Z'), Date.parse('2026-10-25T23:00:00.000Z'), 1600);
  const xs = change.labels.map(l => l.x);
  assert.deepEqual(xs, [...new Set(xs)].sort((a, b) => a - b));
  const month = M.timeLabels(NOW - 30 * DAY, NOW, 900);
  assert.ok(month.labels.length >= 3 && month.labels.every(l => l.date && /^\d{1,2}\s\w{3}$/.test(words(l.text))));
  const weeks = M.timeLabels(NOW - 90 * DAY, NOW, 900);
  assert.ok(weeks.labels.length >= 6 && weeks.labels.every(l => new Date(l.x + 2 * HOUR).getUTCDay() === 1), 'weeks start on Monday, Vienna time');
  assert.ok(weeks.lines.every(l => !l.dashed) && weeks.lines.length === weeks.labels.length, 'a faint line behind each label');
  const year = M.timeLabels(Date.parse('2026-01-01T00:00:00.000Z') - 200 * DAY, NOW, 1200);
  assert.ok(year.labels.some(l => l.text === '2026'), 'January is its year');
  assert.ok(year.labels.filter(l => l.text !== '2026').every(l => /^[A-Z][a-z]{2}$/.test(l.text)));
});

// Plot widths after Account padding at 360 and 1440 px, with the gaps
// requested by the phone and desktop drawings respectively.
const minutePlots = [[254, 50], [1080, 56]];
function minuteAxis(x0, minutes, pw, gap) {
  const span = minutes * MIN, axis = M.timeLabels(x0, x0 + span, pw, gap);
  let next = 0;
  for (const { x, text, anchor } of axis.labels) {
    const px = (x - x0) / span * pw, room = Math.max(40, text.length * 6.4 + 8);
    assert.equal(x % MIN, 0, 'ticks sit on real minute boundaries');
    assert.equal(anchor, 'start');
    assert.ok(px >= next - 1e-9, `${pw}px: ${text} clears the previous label and the requested gap`);
    assert.ok(px + room <= pw + 1e-9, `${pw}px: ${text} has its full room before the right edge`);
    next = px + Math.max(gap, room);
  }
  return axis;
}

test('Account five-minute windows keep Vienna clock labels across half-minute pans', () => {
  const panned = Date.parse('2026-10-14T17:35:22.000Z');
  for (const [pw, gap] of minutePlots) {
    // The fourth pan, its neighbours back to the live edge, and either side of 17:35:00.
    for (const offset of [0, -30000, 30000, MIN, 1.5 * MIN, 2 * MIN, -22001, -22000, -21999]) {
      const x0 = panned + offset, { labels, lines } = minuteAxis(x0, 5, pw, gap);
      const times = labels.map(l => l.text);
      assert.ok(new Set(times).size >= 2, `${pw}px from ${iso(x0)}: ${times.join(', ')}`);
      assert.deepEqual(lines, []);
      if (!offset) assert.deepEqual(times, pw === 254
        ? ['19:36', '19:37', '19:38', '19:39']
        : ['19:36', '19:37', '19:38', '19:39', '19:40']);
      labels.forEach(({ x, text, date }, i) => {
        assert.equal(x, (Math.ceil(x0 / MIN) + i) * MIN, 'panning leaves the shared ticks in place');
        assert.equal(text, `19:${new Date(x).getUTCMinutes()}`);
        assert.equal(date, false);
      });
    }
  }
});

test('Account minute ticks keep Vienna midnight and its dashed guide even when the date would clip', () => {
  const midnight = Date.parse('2026-10-14T22:00:00Z');
  for (const [pw, gap] of minutePlots) {
    const { labels, lines } = minuteAxis(midnight - 2 * MIN, 5, pw, gap);
    assert.deepEqual(labels.map(l => words(l.text)), ['23:58', '23:59', '15 Oct', '00:01', '00:02']);
    assert.deepEqual(labels.filter(l => l.date).map(l => l.x), [midnight]);
    assert.deepEqual(lines, [{ x: midnight, dashed: true }]);
  }
  // 42 px would take a clock label but not the full date.
  const clipped = minuteAxis(midnight - 5 * MIN + 50000, 5, 254, 50);
  assert.deepEqual(clipped.labels.map(l => l.text), ['23:56', '23:57', '23:58', '23:59']);
  assert.deepEqual(clipped.lines, [{ x: midnight, dashed: true }]);
});

test('Account minute ticks skip the Vienna spring gap and name both sides of the repeated hour', () => {
  const spring = Date.parse('2026-03-29T01:00:00Z'), autumn = Date.parse('2026-10-25T01:00:00Z');
  for (const [pw, gap] of minutePlots) {
    const across = change => minuteAxis(change - 2 * MIN, 5, pw, gap).labels.map(l => words(l.text));
    assert.deepEqual(across(spring), ['01:58', '01:59', '03:00', '03:01', '03:02']);
    assert.deepEqual(across(autumn), pw === 254
      ? ['02:58 CEST', '02:00 CET']
      : ['02:58 CEST', '02:59 CEST', '02:00 CET', '02:01 CET', '02:02 CET']);
  }
});

test('Account uses two-minute ticks when one minute is too close, and keeps wider scales', () => {
  const hour = Date.parse('2026-10-14T17:00:00Z');
  // A narrower phone has only 42.8 px per minute. Panning keeps the ticks on even minutes.
  for (const seconds of [-8, 22, 52]) {
    const { labels } = minuteAxis(hour + 35 * MIN + seconds * 1000, 5, 214, 50);
    assert.deepEqual(labels.map(l => l.text), ['19:36', '19:38']);
  }
  for (const [minutes, pw, gap, step] of [[10, 254, 50, 2], [50, 254, 50, 10], [50, 1080, 56, 5]]) {
    const { labels } = minuteAxis(hour, minutes, pw, gap);
    assert.deepEqual(labels.map(l => (l.x - hour) / MIN), Array.from({ length: minutes / step }, (_, i) => i * step));
  }
});

test('Account fallback-hour axis labels do not overprint at phone or desktop widths', () => {
  const x0 = Date.parse('2026-10-24T23:00:00.000Z'), x1 = x0 + 6 * HOUR, charPx = 6.3;
  for (const [pw, gap] of [[300, 50], [700, 56]]) {
    const labels = M.timeLabels(x0, x1, pw, gap).labels;
    const px = l => (l.x - x0) / (x1 - x0) * pw;
    assert.ok(labels.some(l => / CEST$/.test(l.text)), `${pw} px: the repeated hour names its offset`);
    labels.forEach((l, i) => {
      const end = px(l) + l.text.length * charPx;
      assert.ok(end <= pw + 1e-9, `${pw} px: ${l.text} ends inside the plot`);
      if (i + 1 < labels.length) assert.ok(end <= px(labels[i + 1]) + 1e-9,
        `${pw} px: ${l.text} ends at ${end.toFixed(1)}, after ${labels[i + 1].text} starts at ${px(labels[i + 1]).toFixed(1)}`);
    });
  }
});

test('Account fallback-hour axis labels stay inside the right edge', () => {
  for (const [pw, gap, start] of [[300, 50, '2026-10-24T21:25:00.000Z'], [700, 56, '2026-10-24T21:15:00.000Z']]) {
    const x0 = Date.parse(start), x1 = x0 + 3 * HOUR, px = l => (l.x - x0) / (x1 - x0) * pw;
    for (const l of M.timeLabels(x0, x1, pw, gap).labels) assert.ok(px(l) + l.text.length * 6.3 <= pw + 1e-9,
      `${pw} px: ${l.text} ends at ${(px(l) + l.text.length * 6.3).toFixed(1)}`);
  }
});

// ---------- Fix round 1 (the Codex gate's findings) ----------
const T10 = Date.parse('2026-10-14T08:00:00.000Z'); // 10:00 Vienna
const atMin = m => T10 + m * MIN;

test('a twenty-minute interval joins exactly at the boundary, one extra millisecond breaks it', () => {
  for (const extra of [0, 1]) {
    const end = atMin(20) + extra;
    const s = shortOf([point(T10, '1'), point(end, '2')]);
    assert.deepEqual(compactedChart(s).bands, extra ? [[T10, end]] : []);
    assert.equal(M.gapToNow(s, 0, end), Boolean(extra));
    assert.equal(M.rangeChange(s, [T10 + 1, end])?.change ?? null, extra ? null : decimalUnits('1'));
  }
});

test('a window deep inside a long run of unavailable samples keeps both gap edges', () => {
  const end = 10008;
  const s = shortOf(Array.from({ length: end + 1 }, (_, i) =>
    point(atMin(i), i === 0 ? '100' : i === end ? '90' : null)));
  const shown = [atMin(end - 5), atMin(end - 1)];
  assert.deepEqual(M.chartPoints(s, shown, atMin(end)).bands, [[atMin(0), atMin(end)]]);
  assert.equal(M.rangeChange(s, shown), null);
  assert.equal(M.pointNear(s, shown[0]).stands, false);
  const stopped = M.sliceSeries(s, 0, end);
  assert.deepEqual(M.chartPoints(stopped, shown, atMin(end)).bands, [[atMin(0), atMin(end)]]);
});

test('range changes require exact amounts at both ends and cannot look back through a broken observation', () => {
  const s = shortOf(['900', '1', '100', '90', '2'].map((amount, i) => point(atMin(i), amount)));
  for (const bad of [null, undefined, NaN, Infinity, 42]) {
    s.u[1] = s.u[4] = bad;
    for (const left of [atMin(0) + 1, atMin(1), atMin(1) + 1]) {
      assert.deepEqual(M.rangeChange(s, [left, atMin(4)]), {
        from: atMin(2), to: atMin(3), startUnits: decimalUnits('100'), endUnits: decimalUnits('90'),
        change: decimalUnits('-10'), pct: -1000n, fromStart: false,
      });
    }
    assert.equal(M.rangeChange(s, [atMin(3), atMin(4)]), null);
  }
});

test('Account tooltip keeps exact gap edges and refuses a skipped-unavailable interior', () => {
  const series = shortOf([
    point(atMin(0), '27000.00'),
    point(atMin(5), null, 'gateway_down'),
    point(atMin(10), '27001.00'),
  ]);
  for (const edge of [atMin(0), atMin(10)]) {
    const near = M.pointNear(series, edge);
    assert.deepEqual([near.x, near.stands], [edge, true], 'an exact recorded gap edge remains readable');
  }
  const inside = M.pointNear(series, atMin(5));
  assert.deepEqual([inside.stands, inside.why], [false, 'gateway_down'],
    'a skipped unavailable sample makes the interior unavailable');
});

test('JOED-156 fix 1: a window starting on an unavailable snapshot starts at the first value after it, never at an older one', () => {
  // Five-minute snapshots from 10:00 to 11:00; the 10:10 one is unavailable.
  const series = shortOf(Array.from({ length: 13 }, (_, i) => point(atMin(5 * i), i === 2 ? null : (27000 + i).toFixed(2))));
  const change = M.rangeChange(series, [atMin(11), atMin(60)]);
  assert.equal(iso(change.from), iso(atMin(15)), 'the first value after the unavailable one, not the 10:05 value before it');
  assert.equal(change.fromStart, false, 'and it does not claim the window’s start');
  assert.equal(change.change, decimalUnits('27012.00') - decimalUnits('27003.00'));
  // A gap (more than 20 minutes without a snapshot) right after the value before the start: the same.
  const gap = shortOf([point(atMin(0), '27000.00'), point(atMin(30), '27001.00'), point(atMin(35), '27002.00')]);
  const afterGap = M.rangeChange(gap, [atMin(5), atMin(35)]);
  assert.deepEqual([iso(afterGap.from), afterGap.fromStart], [iso(atMin(30)), false]);
  // A value with the line running on from it still stands for the start.
  const kept = M.rangeChange(series, [atMin(22), atMin(60)]);
  assert.deepEqual([iso(kept.from), kept.fromStart], [iso(atMin(20)), true]);
  // So does an observation exactly at the start, whatever follows it.
  const exact = M.rangeChange(gap, [atMin(0), atMin(35)]);
  assert.deepEqual([iso(exact.from), exact.fromStart], [iso(atMin(0)), true]);
});

test('JOED-156 fix 2: a window ending inside a run of unavailable snapshots shows the gap up to its edge', () => {
  // Valid 10:00, unavailable 10:05, 10:10 and 10:15, valid 10:20 and 10:25; the window ends at 10:06.
  const points = [point(atMin(0), '27000.00'), point(atMin(5), null), point(atMin(10), null), point(atMin(15), null), point(atMin(20), '27001.00'), point(atMin(25), '27002.00')];
  const { pts, bands } = M.chartPoints(shortOf(points), [atMin(-30), atMin(6)], atMin(30));
  assert.deepEqual(bands, [[atMin(0), atMin(20)]], 'from the last value to the value after the run: drawn to the edge');
  assert.ok(pts.some(p => p.v === null) && pts.filter(p => p.v !== null).every(p => p.x === atMin(0) || p.x === atMin(20)), 'the line breaks across it');
  // A run that reaches the end of the record: to now.
  assert.deepEqual(M.chartPoints(shortOf(points.slice(0, 4)), [atMin(-30), atMin(6)], atMin(30)).bands, [[atMin(0), atMin(30)]]);
  // And the closes: a missing day after the window's end still shows.
  const closes = M.acceptAccountHistory(body([], [
    { day: '2026-10-10', t: '2026-10-10T20:00:00.000Z', equity: { amount: '1', currency: 'EUR' }, cash: null, equityAt: '2026-10-10T20:00:00.000Z', cashAt: null },
    { day: '2026-10-12', t: '2026-10-12T20:00:00.000Z', equity: { amount: '2', currency: 'EUR' }, cash: null, equityAt: '2026-10-12T20:00:00.000Z', cashAt: null }])).daily;
  assert.deepEqual(M.chartPoints(closes, [Date.parse('2026-10-09T00:00:00.000Z'), Date.parse('2026-10-11T00:00:00.000Z')], Date.parse('2026-10-12T21:00:00.000Z')).bands,
    [[Date.parse('2026-10-10T20:00:00.000Z'), Date.parse('2026-10-12T20:00:00.000Z')]]);
});

test('JOED-156 fix 3: one resize rule keeps the source’s floor, inside the range, for either edge', () => {
  const full = [NOW - 40 * DAY, NOW], week = [NOW - 7 * DAY, NOW];
  assert.deepEqual(M.resizeWithin(full, week, 'from', NOW - 5 * DAY, M.MIN_SPAN.daily), [NOW - 5 * DAY, NOW], 'a resize above the floor is History’s');
  assert.deepEqual(M.resizeWithin(full, week, 'from', NOW - HOUR, M.MIN_SPAN.daily), [NOW - 3 * DAY, NOW], 'the start edge stops three days before the end');
  assert.deepEqual(M.resizeWithin(full, week, 'to', NOW - 7 * DAY + HOUR, M.MIN_SPAN.daily), [NOW - 7 * DAY, NOW - 4 * DAY], 'the end edge three days after the start');
  assert.deepEqual(M.resizeWithin(full, [full[0], full[0] + 7 * DAY], 'to', full[0] - DAY, M.MIN_SPAN.daily), [full[0], full[0] + 3 * DAY], 'never outside the range');
  assert.deepEqual(M.resizeWithin(full, week, 'from', NOW, M.MIN_SPAN.short), [NOW - 5 * MIN, NOW], 'five minutes of snapshots');
  const short = [NOW - DAY, NOW];
  assert.deepEqual(M.resizeWithin(short, short, 'from', NOW, 10 * DAY), short, 'a range shorter than the floor is the narrowest window');
});

test('JOED-156 r39: liveTail is the end of chartPoints’ drawing, thinned or not; the points before it never depend on the live value', () => {
  const h = accountSeries(), last = h.short.t.at(-1);
  const live = (after, amount) => M.withLive(h.short, { t: last + after, observedAt: iso(last + after), amount });
  // Three days of five-minute values in 200 buckets are thinned; Infinity keeps every one.
  const window = [last - 3 * DAY, last + 15 * MIN], now = last + 15 * MIN;
  for (const buckets of [Infinity, 200]) {
    let before = null;
    // The lowest, the highest and a middle value of its bucket, and one in the next bucket.
    for (const [after, amount] of [[MIN, '26000.00'], [3 * MIN, '30000.00'], [4 * MIN, '27420.00'], [14 * MIN, '27421.00']]) {
      const series = live(after, amount), { pts, thinned } = M.chartPoints(series, window, now, buckets);
      const tail = M.liveTail(series, window, buckets, thinned), head = pts.slice(0, pts.length - tail.pts.length);
      assert.equal(thinned, buckets === 200);
      assert.deepEqual(pts.slice(head.length), tail.pts, `${buckets} buckets, ${amount}: the drawing ends on the tail`);
      assert.deepEqual(head, before ?? head, `${buckets} buckets, ${amount}: the drawing before it is the same`);
      before = head;
      assert.equal(tail.from < series.t.length - 1, thinned, 'thinned, with the bucket of the value before it');
    }
  }
  // No tail without a live value joined to the value before it.
  assert.equal(M.liveTail(h.short, window, 200, true), null);
  assert.equal(M.liveTail(live(30 * MIN, '27000.00'), [last - DAY, last + 31 * MIN], Infinity, false), null, 'after a gap');
  // The time to now is a gap past the snapshot cadence, or a day without a close.
  assert.deepEqual([M.gapToNow(h.short, h.short.t.length - 1, last + 20 * MIN), M.gapToNow(h.short, h.short.t.length - 1, last + 20 * MIN + 1)], [false, true]);
});
