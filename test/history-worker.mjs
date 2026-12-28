import assert from 'node:assert/strict';
import { test } from 'node:test';
import { valid } from './fixtures/account-fixtures.mjs';
import { CONTINUITY_CAP, continuityClaims, emptyContinuity, validContinuity } from '../public/joe/history-continuity.js';

const { basisKey, dailyEquityCloses, toColumns, transferables } = await import('../public/joe/history-model.js');
const sidecar = '/joe/history-continuity.json';
const dates = ['2000-01-01', '2000-01-02', '2018-03-01', '2026-03-01'].map(day => day + 'T12:00:00.000Z');
const sparse = { ...valid.history, points: dates.map(t => ({ t, desks: {}, totals: {} })) };
const proof = { ...emptyContinuity(sparse.seq), intervals: [[dates[0], dates[1]], [dates[2], dates[3]]] };

test('History indexes complete bases in first-seen order across desks, repeats and reversions', () => {
  const desk = (historyBasis, periodStart = dates[0], method = 'fifo') => ({ historyBasis, accounting: { periodStart, method } });
  const points = [
    [desk('A'), desk('B'), {}],
    [desk('A'), desk('B'), { accounting: {} }],
    [desk('B'), desk('A'), desk(null, null, null)],
    [desk('A'), desk('B'), { historyBasis: null }],
    [desk('A', dates[1]), desk('B', dates[0], 'net'), { historyBasis: '' }],
    [desk('A'), desk('B'), {}],
  ].map(([j, joe, joel], i) => ({ t: new Date(Date.parse(dates[0]) + i * 60000).toISOString(), desks: { j, joe, joel } }));
  const keys = [desk('A'), desk('B'), {}, desk('A', dates[1]), desk('B', dates[0], 'net'), { historyBasis: '' }].map(basisKey);
  const { desks, basisKeys } = toColumns(points);
  assert.deepEqual(basisKeys, keys);
  assert.deepEqual([...desks.j.basis], [0, 0, 1, 0, 3, 0]);
  assert.deepEqual([...desks.joe.basis], [1, 1, 0, 1, 4, 1]);
  assert.deepEqual([...desks.joel.basis], [2, 2, 2, 2, 5, 2]);
  assert.deepEqual([...desks.joel.identified], [0, 1, 1, 0, 0, 0]);

  const fresh = toColumns([points[2], points[3]]);
  assert.deepEqual(fresh.basisKeys, [keys[1], keys[0], keys[2]]);
  assert.deepEqual([...fresh.desks.j.basis], [0, 1]);
  assert.deepEqual(basisKeys, keys);
});

test('History serializes non-scalar basis inputs even when the same object recurs', () => {
  let version = 0;
  const changing = { toJSON: () => ++version };
  const points = dates.slice(0, 2).map(t => ({ t, desks: {
    j: { historyBasis: changing }, joe: { accounting: { periodStart: changing } }, joel: { accounting: { method: changing } },
  } }));
  assert.deepEqual(toColumns(points).basisKeys, [
    '[1,null,null]', '[null,2,null]', '[null,null,3]',
    '[4,null,null]', '[null,5,null]', '[null,null,6]',
  ]);
});

test('History preserves exact equity per slot, withheld readings and continuity through transfer', () => {
  const a = '1000000000.00000001', b = '1000000000.00000002';
  assert.equal(Number(a), Number(b));
  const eur = amount => ({ amount, currency: 'EUR' });
  const points = dates.map((t, i) => ({ t, totals: { equity: eur('-0.00') }, desks: {
    j: { money: { equity: eur(i < 2 ? a : b), dayPnl: eur(String(i)) } },
    joe: { money: { equity: eur('2') } }, joel: { money: { equity: eur('-3') } },
  } }));
  points[1].totals.reasons = { equity: 'gateway_down' };
  points[1].desks.joe.money.equity.currency = 'USD';
  points[1].desks.joel.money.equity.amount = '-3e0';
  delete points[3].desks.joe;
  const original = structuredClone(points);
  const cols = toColumns(points, proof);
  const moved = structuredClone(cols, { transfer: transferables(cols) });
  assert.deepEqual(moved, toColumns(points, proof));
  assert.deepEqual(points, original);
  assert.deepEqual([...moved.continuous], [0, 1, 0, 1]);
  assert.deepEqual([...moved.totals.equity], [0, NaN, 0, 0]);
  assert.deepEqual(moved.totals.equityUnits, [0n, null, 0n, 0n]);
  const first = 100_000_000_000_000_001n, second = 100_000_000_000_000_002n;
  assert.deepEqual(moved.desks.j.equityUnits, [first, first, second, second]);
  assert.deepEqual([...moved.desks.j.dayPnl], [0, 1, 2, 3]);
  assert.deepEqual([...moved.desks.joe.equity], [2, NaN, 2, NaN]);
  assert.deepEqual(moved.desks.joe.equityUnits, [200000000n, null, 200000000n, null]);
  assert.deepEqual([...moved.desks.joel.equity], [-3, NaN, -3, -3]);
  assert.deepEqual(moved.desks.joel.equityUnits, [-300000000n, null, -300000000n, -300000000n]);
  const days = dailyEquityCloses(moved);
  assert.deepEqual(Object.keys(days[1].desks), ['j']);
  assert.equal(days[2].desks.j.equityClose.amount, b);

  const gaps = toColumns([points[0], , { ...points[0], t: 'bad' }, ...points.slice(1)], proof);
  assert.deepEqual([...gaps.t], [Date.parse(dates[0]), NaN, NaN, ...dates.slice(1).map(Date.parse)]);
  assert.deepEqual([...gaps.continuous], [0, 0, 0, 0, 0, 1]);
  assert.deepEqual(gaps.totals.equityUnits, [0n, null, null, null, 0n, 0n]);
  assert.deepEqual([...toColumns(points, proof, sparse.seq + 1).continuous], [0, 0, 0, 0]);
});

async function worker(t, fetch) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'self'), messages = [];
  globalThis.self = { postMessage(data, transfer) { messages.push(structuredClone(data, { transfer })); } };
  t.after(() => { if (prior) Object.defineProperty(globalThis, 'self', prior); else delete globalThis.self; });
  t.mock.method(globalThis, 'fetch', fetch);
  await import(`../public/joe/history-worker.js?${encodeURIComponent(t.name)}`);
  return { messages, send: data => self.onmessage({ data }) };
}

test('continuity requires complete pairs and a matching sequence even for decades of observations', () => {
  const times = Array.from({ length: 10001 }, (_, i) => new Date(Date.UTC(1980, 0, i + 1)).toISOString());
  const full = { ...emptyContinuity(7), intervals: times.slice(1).map((b, i) => [times[i], b]) };
  assert.equal(continuityClaims(full, 7).size, 10000);
  assert.equal(continuityClaims(full, 8).size, 0);
  assert.ok(validContinuity(emptyContinuity()));
  for (const bad of [
    { ...proof, intervals: [[, dates[1]], proof.intervals[1]] },
    { ...proof, intervals: [proof.intervals[0], new Array(2)] },
    { ...proof, historySeq: null },
    { ...proof, historySeq: Number.MAX_SAFE_INTEGER + 1 },
    { ...proof, intervals: [proof.intervals[0], [dates[2], dates[2]]] },
    { ...proof, intervals: [proof.intervals[0], [dates[3], dates[2]]] },
    { ...proof, intervals: [proof.intervals[0], ['2026-02-29T12:00:00.000Z', dates[3]]] },
    { ...proof, intervals: [[dates[0], dates[2]], [dates[1], dates[3]]] },
    { ...full, intervals: [...full.intervals, [times.at(-1), dates.at(-1)]] },
  ]) {
    assert.equal(validContinuity(bad), false);
    assert.equal(continuityClaims(bad).size, 0, 'a malformed pair invalidates the whole proof');
  }
});

test('history worker rechecks exact neighbours after a same-size timestamp correction', async t => {
  let history = structuredClone(sparse);
  const { send, messages } = await worker(t, url => Response.json(url === sidecar ? proof : history));
  await send('poll');
  assert.deepEqual([...messages.at(-1).columns.continuous], [0, 1, 0, 1]);
  history.points[1].t = '2000-01-03T12:00:00.000Z';
  await send('poll');
  assert.equal(messages.at(-1).kind, 'history');
  assert.deepEqual([...messages.at(-1).columns.continuous], [0, 0, 0, 1]);
  await send('poll');
  assert.equal(messages.at(-1).kind, 'unchanged');
  history = { ...sparse, points: [] };
  await send('poll');
  assert.equal(messages.at(-1).columns.n, 0);
  assert.deepEqual(messages.at(-1).closes, { j: [], joe: [], joel: [] });
});

test('history worker ignores deeply nested and oversized sidecars and recovers on the same receipt', async t => {
  let raw = '['.repeat(20000) + ']'.repeat(20000);
  const { send, messages } = await worker(t, url => url === sidecar ? new Response(raw) : Response.json(sparse));
  await send('poll');
  assert.deepEqual([...messages.at(-1).columns.continuous], [0, 0, 0, 0]);
  const text = JSON.stringify(proof), atCap = text.padEnd(CONTINUITY_CAP);
  for (const [body, accepted] of [[text, true], [text + ' '.repeat(CONTINUITY_CAP), false], [text, true],
    [atCap, true], [atCap + ' ', false], [atCap, true]]) {
    raw = body;
    await send('poll');
    const message = messages.at(-1), label = `sidecar of ${Buffer.byteLength(body)} bytes`;
    assert.equal(message.kind, 'history', label);
    assert.equal(message.status[sidecar].reason, accepted ? null : 'contract_invalid', label);
    assert.deepEqual([...message.columns.continuous], accepted ? [0, 1, 0, 1] : [0, 0, 0, 0], label);
  }
});

test('a missing continuity file clears gaps, an auth refusal blocks delivery, and the same receipt recovers', async t => {
  let status = 200;
  const { send, messages } = await worker(t, url => {
    if (url !== sidecar) return Response.json(sparse);
    return status === 200 ? Response.json(proof) : new Response(null, { status });
  });
  await send('poll');
  assert.deepEqual([...messages[0].columns.continuous], [0, 1, 0, 1]);
  status = 404;
  await send('poll');
  assert.equal(messages[1].status[sidecar].reason, 'route_not_found');
  assert.deepEqual([...messages[1].columns.continuous], [0, 0, 0, 0]);
  status = 403;
  await send('poll');
  assert.equal(messages[2].kind, 'blocked');
  assert.equal(messages[2].auth[sidecar], true);
  assert.equal(messages[2].status[sidecar].reason, 'auth_required');
  assert.equal(Object.hasOwn(messages[2], 'columns'), false);
  status = 200;
  await send('poll');
  assert.equal(messages[3].kind, 'history');
  assert.deepEqual([...messages[3].columns.continuous], [0, 1, 0, 1]);
  await send('poll');
  assert.equal(messages[4].kind, 'unchanged');
});

test('history timestamps use the server clock plus elapsed work even across UTC midnight', async t => {
  let elapsed = 900;
  t.mock.method(performance, 'now', () => elapsed);
  const { send, messages } = await worker(t, url => {
    if (url === sidecar) return Response.json(proof);
    const response = Response.json(sparse, { headers: { 'X-Joe-Server-Now': '2026-10-24T23:59:59.999Z' } });
    response.text = async () => { elapsed += 2; return JSON.stringify(sparse); };
    return response;
  });
  for (const kind of ['history', 'unchanged']) {
    await send('poll');
    const message = messages.at(-1);
    assert.equal(message.kind, kind);
    assert.equal(message.ms, 2);
    assert.deepEqual(message.clock, { at: '2026-10-25T00:00:00.001Z', precise: true });
  }
});

test('overlapping polls supersede only their own feed and late replies cannot advance either cache', async t => {
  const held = new Map(['history', 'results'].map(kind => [`/joe/${kind}.json`, Promise.withResolvers()]));
  const first = new Map(held);
  const { send, messages } = await worker(t, url => {
    if (first.has(url)) { first.delete(url); return held.get(url).promise; }
    return Response.json(url === sidecar ? proof : url.endsWith('results.json') ? valid.results : sparse);
  });
  const slow = [send('poll'), send('results')];
  await Promise.all([send('poll'), send('results')]);
  for (const kind of ['history', 'results']) held.get(`/joe/${kind}.json`).resolve(Response.json({ ...valid[kind], seq: 999 }));
  await Promise.all(slow);
  assert.deepEqual(messages.map(m => m.kind).sort(), ['history', 'results']);
  await Promise.all([send('poll'), send('results')]);
  assert.deepEqual(messages.slice(2).map(m => [m.kind, m.feed, m.reason]).sort(),
    [['unchanged', 'history', null], ['unchanged', 'results', null]]);
});

test('freezing settles outstanding polls and keeps explicit refreshes blocked even after a thaw', async t => {
  const held = Promise.withResolvers(), signals = [];
  const { send, messages } = await worker(t, async (url, init) => {
    signals.push(init.signal);
    if (signals.length <= 3) await held.promise;
    return Response.json(url === sidecar ? proof : url.endsWith('results.json') ? valid.results : sparse);
  });
  const pending = [send('poll'), send('results')];
  await send({ frozen: true });
  assert.equal(signals.length, 3);
  assert.ok(signals.every(signal => signal.aborted));
  const explicit = send('poll');
  await send({ frozen: false });
  held.resolve();
  await Promise.all([...pending, explicit]);
  assert.equal(signals.length, 5, 'an explicit refresh still reads both routes');
  assert.deepEqual(messages.map(m => [m.kind, m.feed]).sort(), [['blocked', 'history'], ['blocked', 'history'], ['blocked', 'results']]);
  await send('poll');
  assert.equal(messages.at(-1).kind, 'history');
});

test('a malformed history read cannot replace the last good document or its continuity', async t => {
  let history = null, continuity = proof;
  const { send, messages } = await worker(t, url => Response.json(url === sidecar ? continuity : history));
  await send('poll');
  assert.equal(messages[0].valid, false);
  assert.equal(messages[0].meta, null);
  history = sparse;
  await send('poll');
  assert.deepEqual([...messages[1].columns.continuous], [0, 1, 0, 1]);
  history = { ...sparse, points: [sparse.points[0], null] };
  continuity = null;
  await send('poll');
  assert.equal(messages[2].kind, 'unchanged');
  assert.equal(messages[2].reason, 'contract_invalid');
  assert.equal(messages[2].status['/joe/history.json'].document.seq, sparse.seq);
  history = sparse;
  await send('poll');
  assert.deepEqual([...messages[3].columns.continuous], [0, 0, 0, 0]);
});

for (const kind of ['history', 'results']) test(`${kind} worker retains the delivered receipt across a failed transfer and retries`, async t => {
  let payload = valid[kind];
  const command = kind === 'history' ? 'poll' : 'results', path = `/joe/${kind}.json`;
  const { send, messages } = await worker(t, url => Response.json(url === sidecar ? emptyContinuity(payload.seq) : payload));
  await send(command);
  payload = { ...payload, seq: payload.seq + 1 };
  t.mock.method(self, 'postMessage').mock.mockImplementationOnce(() => { throw new DOMException('clone', 'DataCloneError'); });
  await send(command);
  const failure = messages.at(-1);
  assert.equal(failure.reason, 'refresh_failed');
  assert.equal(failure.status[path].document.seq, valid[kind].seq);
  await send(command);
  assert.equal(messages.at(-1).kind, kind);
  assert.equal(messages.at(-1).status[path].document.seq, payload.seq);
});
