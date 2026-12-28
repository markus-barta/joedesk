// JOED-145 fix3: bounded compaction, optional provenance, storage failure and
// HTTP/worker transport. Synthetic data only; no browser or production store.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { copyFileSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createJoeServer } from '../server.mjs';
import { immutableJson } from '../server/account-store.mjs';
import { createReadModel } from '../server/read-model.mjs';
import { atomicWrite } from '../server/storage.mjs';
import { compactHistory, appendHistory, measureHistory, historyEnvelope, HISTORY_CAP, HISTORY_WARNING } from '../server/history.mjs';
import { CONTINUITY_SCHEMA, CONTINUITY_CAP, emptyContinuity, validContinuity } from '../public/joe/history-continuity.js';
import { CONTRACTS, SCHEMAS, validateContract } from '../contracts/index.mjs';
import { boardStoreFactory } from './board-http-fixture.mjs';
import fixture from '../fixtures/valid.json' with { type: 'json' };
import './fixtures/preview-dom.mjs';
const hm = await import('../public/joe/history-model.js');
const { createFeed } = await import('../public/joe/feed.js');
const DAY = 864e5, START = Date.parse('2026-10-01T00:00:00.000Z');
const iso = ms => new Date(ms).toISOString();
const fields = ['equity', 'dayPnl', 'openPnl', 'totalPnl'];
const fx = immutableJson({ base: 'USD', quote: 'EUR', rate: '0.90000001', source: 'é'.repeat(71), observedAt: iso(START) });
const accounting = immutableJson({ periodStart: iso(START), method: 'execution-fifo-net-current-fx', detail: 'é'.repeat(240) });
function largePoint(t) {
  const money = amount => Object.fromEntries(fields.map(f => [f, { amount, currency: 'EUR', fx }]));
  return { t: iso(t), desks: Object.fromEntries(hm.DESK_IDS.map(id => [id, {
    money: money('5000.12345678'), accounting,
    historyBasis: `${id}.paper.v2xxxxx`,
  }])), totals: money('15000.37037034') };
}
const historyValue = points => ({ schema: CONTRACTS.contracts.history, seq: 1, generatedAt: points.at(-1).t,
  receivedAt: points.at(-1).t, points, sizeBytes: 0 });
function appendLarge(previous, t, continuity) {
  const p = { ...flat, t: iso(t) }, states = {};
  for (const id of hm.DESK_IDS) for (const f of fields) states[`desks.${id}.${f}`] = { state: 'fresh', value: p.desks[id].money[f] };
  for (const f of fields) states[`today.${f}`] = { state: 'fresh', value: p.totals[f] };
  return appendHistory(previous, { generatedAt: p.t, desks: hm.DESK_IDS.map(id => ({ id, ...p.desks[id] })) }, states, p.t, continuity);
}
const newStore = boardStoreFactory('joed145-continuity-');
function assertHistory(value) {
  const { ok, errors } = validateContract('history', value);
  assert.equal(ok, true, JSON.stringify(errors));
}
// Flat observations differ only in time. Keep the independent extrema test
// on mutable rows and give every recovery case a separate file and inode.
const flat = immutableJson(largePoint(START));
function flatRows(count, step) {
  return Array.from({ length: count }, (_, i) => ({ ...flat, t: iso(START + i * step) }));
}
let initial;
function seedValue() {
  if (initial) return initial;
  const value = historyValue(immutableJson(flatRows(1231, 900e3)));
  measureHistory(value);
  assertHistory(value);
  initial = immutableJson(value);
  return initial;
}
// The persistence test below covers the byte trigger with full FX records.
// For repeated fault injection hit the point trigger on the next append
// instead. Every restart still reads a real private v2 file from disk.
let template;
function seedForWrite(dir) {
  if (!template) {
    const limit = SCHEMAS.history.properties.points.maxItems;
    // One run of exact balances produces the proof. Only timestamps are
    // needed to fill the rest of the page and trigger thinning on append.
    const balances = { j: { money: { equity: { amount: '5000', currency: 'EUR' } } } };
    const exactRows = 120;
    const points = Array.from({ length: limit }, (_, i) => ({
      t: iso(START + i * 30000), desks: i < exactRows ? balances : {}, totals: {},
    }));
    const value = historyValue(points);
    assert.ok(measureHistory(value) < HISTORY_WARNING);
    assertHistory(value);
    const file = join(newStore(), 'history-state.json');
    atomicWrite(file, historyEnvelope(value), HISTORY_CAP);
    template = { file, now: iso(START + limit * 30000), bytes: readFileSync(file),
      exactInterval: [points[0].t, points[exactRows - 1].t] };
  }
  copyFileSync(template.file, join(dir, 'history-state.json'));
  return template;
}
function ingress(now) {
  const data = structuredClone(fixture.data); delete data.receivedAt;
  data.generatedAt = now; data.safety.gateway.checkedAt = now;
  return data;
}
const noData = cols => hm.missingBands(hm.DESK_IDS.map(id => hm.continuitySeries(cols, id, 'all', cols.t.at(-1)).gaps));

test('JOED-145: the gate’s 1,231 large rows at 900 seconds keep recording beyond 14 days', t => {
  // Every row includes all 16 money/FX cells and maximal bookkeeping detail.
  let history = seedValue();
  const continuity = emptyContinuity(1);
  assert.ok(history.sizeBytes >= HISTORY_WARNING);
  assert.ok(history.sizeBytes < HISTORY_CAP);
  t.diagnostic(`gate starting store: ${history.points.length} rows, ${history.sizeBytes} bytes`);
  for (let i = 1231; i <= 16 * 96; i++) {
    // Like createReadModel, freeze each committed snapshot so the next
    // append can reuse validated rows. The new row is always checked.
    history = immutableJson(appendLarge(history, START + i * 900e3, continuity));
    const label = `append ${i} (seq ${history.seq})`;
    assert.ok(history.sizeBytes < HISTORY_CAP, label);
    assert.equal(history.points.at(-1).t, iso(START + i * 900e3), label);
    assert.equal(history.points[0].t, iso(START), label);
    assert.equal(validContinuity(continuity), true, label);
  }
  assert.ok(history.compactedThrough);
  assertHistory(history);
  assert.deepEqual(noData(hm.toColumns(history.points, continuity, history.seq)), []);
  t.diagnostic(`900 s append/retention: ${history.points.length} rows, ${history.sizeBytes} bytes (cap ${HISTORY_CAP})`);
});

test('JOED-145: complete large-row fixtures at 30–900 s compact comfortably below the cap', t => {
  for (const cadence of [30, 60, 300, 900]) {
    const points = flatRows(14 * DAY / (cadence * 1000) + 1, cadence * 1000);
    const compacted = compactHistory(points), value = historyValue(compacted.points);
    const continuity = { ...emptyContinuity(1), intervals: compacted.intervals };
    assert.ok(measureHistory(value) < HISTORY_CAP / 4, `${cadence}s has ample headroom`);
    assertHistory(value);
    const bytes = Buffer.byteLength(JSON.stringify(continuity));
    assert.ok(bytes < CONTINUITY_CAP);
    assert.deepEqual(noData(hm.toColumns(value.points, continuity, value.seq)), []);
    t.diagnostic(`${cadence} s, ${points.length} raw -> ${value.points.length} kept, ${value.sizeBytes} bytes; sidecar ${bytes} bytes`);
  }
});

test('JOED-145: large rows with independent money extrema retain headroom at the slow cadence', t => {
  let seed = 17;
  const next = () => (seed = (seed * 16807) % 2147483647) % 900000;
  const points = Array.from({ length: 14 * 96 + 1 }, (_, i) => {
    const p = largePoint(START + i * 900e3);
    for (const f of fields) {
      let sum = 0;
      for (const id of hm.DESK_IDS) { const cents = next(); sum += cents; p.desks[id].money[f].amount = (cents / 100).toFixed(2); }
      p.totals[f].amount = (sum / 100).toFixed(2);
    }
    return p;
  });
  const first = compactHistory(points), continuity = { ...emptyContinuity(1), intervals: first.intervals };
  const value = historyValue(first.points);
  assert.ok(measureHistory(value) < HISTORY_WARNING);
  assertHistory(value);
  assert.equal(JSON.stringify(compactHistory(first.points, { continuity })), JSON.stringify(first));
  assert.equal(JSON.stringify(compactHistory(first.points).points), JSON.stringify(first.points));
  assert.deepEqual(noData(hm.toColumns(first.points, continuity)), []);
  t.diagnostic(`independent 16-series extrema: ${points.length} raw -> ${first.points.length} kept, ${value.sizeBytes} bytes`);
});

test('JOED-145: sidecar persists atomically alongside unchanged v2 rows, survives restart and a 15-day gap', () => {
  const dir = newStore(), original = seedValue(), now = iso(Date.parse(original.points.at(-1).t) + 900e3), writes = [];
  atomicWrite(join(dir, 'history-state.json'), historyEnvelope(original), HISTORY_CAP);
  const model = createReadModel({ dataDir: dir, clock: () => now, write(file, ...args) { writes.push(file); atomicWrite(file, ...args); } });
  assert.equal(model.accept(ingress(now)).historyReason, null);
  const bytes = readFileSync(join(dir, 'history-state.json'));
  const store = JSON.parse(bytes), sidecar = JSON.parse(readFileSync(join(dir, 'history-continuity.json')));
  assert.equal(store.format, 'joedesk.history-store.v2');
  assert.deepEqual(Object.keys(store.value).sort(), ['compactedThrough', 'generatedAt', 'points', 'receivedAt', 'schema', 'seq', 'sizeBytes']);
  const byTime = new Map(original.points.map(p => [p.t, p]));
  for (const p of store.value.points.slice(0, -1)) assert.equal(JSON.stringify(p), JSON.stringify(byTime.get(p.t)), `${p.t} point bytes/fields untouched`);
  assertHistory(store.value);
  assert.equal(store.value.sizeBytes, bytes.length);
  assert.equal(validContinuity(sidecar), true); assert.equal(sidecar.historySeq, store.value.seq);
  assert.ok(sidecar.intervals.length > 0);
  const evidenceWrite = writes.indexOf(join(dir, 'history-continuity.json'));
  assert.ok(evidenceWrite >= 0 && evidenceWrite < writes.indexOf(join(dir, 'history-state.json')));
  assert.equal(statSync(join(dir, 'history-continuity.json')).mode & 0o777, 0o600);
  const restart = createReadModel({ dataDir: dir, clock: () => now });
  assert.deepEqual(restart.historyContinuity(), sidecar);
  assert.deepEqual(readFileSync(join(dir, 'history-state.json')), bytes, 'opening provenance does not rewrite History');
  const cols = hm.toColumns(store.value.points, sidecar, store.value.seq);
  assert.ok(Array.from({ length: cols.n - 1 }, (_, k) => hm.observedInterval(cols, k + 1)).every(Boolean));
  const later = iso(Date.parse(now) + 15 * DAY), resumed = createReadModel({ dataDir: dir, clock: () => later });
  const next = ingress(later); next.seq++;
  assert.equal(resumed.accept(next).historyReason, null);
  assert.deepEqual(resumed.historyContinuity().intervals, sidecar.intervals);
});

let compactedSeed;
function sidecarSeed() {
  if (compactedSeed) return compactedSeed;
  const raw = historyValue(flatRows(100, 900e3));
  measureHistory(raw);
  assertHistory(raw);
  const full = compactHistory(raw.points), history = historyValue(full.points);
  history.compactedThrough = raw.points.at(-1).t;
  measureHistory(history);
  compactedSeed = immutableJson({ history, sidecar: { ...emptyContinuity(1), intervals: full.intervals } });
  return compactedSeed;
}

for (const kind of ['missing', 'corrupt', 'future', 'oversized', 'wrong-sequence']) test(`JOED-145: ${kind} sidecar fails closed, preserves damaged bytes and leaves History bytes intact`, () => {
  const dir = newStore(), { history, sidecar } = sidecarSeed();
  atomicWrite(join(dir, 'history-state.json'), historyEnvelope(history), HISTORY_CAP);
  const body = kind === 'corrupt' ? '{broken' : kind === 'oversized' ? ' '.repeat(CONTINUITY_CAP + 1)
    : JSON.stringify({ ...sidecar, ...(kind === 'future' ? { schema: 'joedesk.history-continuity.v99' } : kind === 'wrong-sequence' ? { historySeq: 55 } : {}) });
  if (kind !== 'missing') writeFileSync(join(dir, 'history-continuity.json'), body);
  const bytes = readFileSync(join(dir, 'history-state.json'));
  const options = { dataDir: dir, clock: () => history.receivedAt };
  const model = createReadModel(options);
  const empty = model.historyContinuity();
  assert.deepEqual(empty.intervals, []);
  assert.deepEqual(readFileSync(join(dir, 'history-state.json')), bytes);
  const cols = hm.toColumns(history.points, empty, history.seq);
  const i = cols.t.findIndex((at, i) => i && at - cols.t[i - 1] > hm.GAP_MS);
  assert.ok(i > 0);
  assert.equal(hm.coverageUnknownAt(cols, (cols.t[i - 1] + cols.t[i]) / 2, Date.parse(history.compactedThrough)), true);
  if (['corrupt', 'future', 'oversized'].includes(kind)) {
    const saved = readdirSync(dir).filter(f => f.startsWith('history-continuity.json.damaged-'));
    assert.equal(saved.length, 1); assert.equal(readFileSync(join(dir, saved[0]), 'utf8'), body);
    // Reopen never destroys or multiplies the saved evidence.
    createReadModel(options);
    assert.equal(readdirSync(dir).filter(f => f.includes('.damaged-')).length, 1);
  }
});

for (const failure of ['sidecar', 'sidecar-committed', 'history', 'history-committed']) test(`JOED-145: ${failure} write failure cannot attach claims to a different history sequence`, () => {
  const dir = newStore(), { now, bytes: original, exactInterval } = seedForWrite(dir);
  const model = createReadModel({ dataDir: dir, clock: () => now, write(file, ...args) {
    if (file.endsWith(failure.startsWith('sidecar') ? 'history-continuity.json' : 'history-state.json')) {
      if (failure.endsWith('-committed')) { atomicWrite(file, ...args); throw Object.assign(new Error('fsync'), { committed: true }); }
      throw new Error('write');
    }
    atomicWrite(file, ...args);
  } });
  const result = model.accept(ingress(now));
  assert.equal(result.status, 200); assert.equal(result.historyReason, 'history_write_failed');
  const cold = createReadModel({ dataDir: dir, clock: () => now });
  assert.equal(model.feeds().history.value.seq, cold.feeds().history.value.seq);
  assert.deepEqual(model.historyContinuity(), cold.historyContinuity());
  if (failure !== 'history-committed') {
    assert.deepEqual(readFileSync(join(dir, 'history-state.json')), original);
    assert.deepEqual(cold.historyContinuity().intervals, []);
  } else assert.deepEqual(cold.historyContinuity().intervals[0], exactInterval);
});

test('JOED-145: sibling GET is protected, read-only, uncached and uses the History security headers', async t => {
  const dir = newStore(), { now, exactInterval } = seedForWrite(dir);
  const server = createJoeServer({ dataDir: dir, clock: () => now });
  t.after(() => server.listening && new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const base = `http://127.0.0.1:${server.address().port}/joe/`, headers = { 'x-auth-request-user': 'joed145-fixture' };
  const route = base + 'history-continuity.json';
  assert.equal((await fetch(route)).status, 401);
  assert.equal((await fetch(route, { headers: { 'x-auth-request-user': 'invalid actor!' } })).status, 401);
  assert.equal(server.readModel.accept(ingress(now)).historyReason, null);
  const response = await fetch(route, { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('content-security-policy'), "frame-ancestors 'none'");
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-joe-server-now'), now);
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ['historySeq', 'intervals', 'schema']);
  assert.equal(body.schema, CONTINUITY_SCHEMA); assert.equal(validContinuity(body), true);
  assert.deepEqual(body.intervals[0], exactInterval, 'the append proved the run of exact balances');
  assert.deepEqual(body, server.readModel.historyContinuity());
  const release = JSON.parse(readFileSync(new URL('../release.json', import.meta.url)));
  assert.equal((await fetch(base + `v/${release.version}/history-continuity.js`)).status, 200);
  const index = await (await fetch(base)).text();
  const imports = JSON.parse(index.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  assert.equal(imports['/joe/history-continuity.js'], `/joe/history-continuity.js?v=${release.version}`);
  const before = readFileSync(join(dir, 'history-continuity.json'));
  assert.equal((await fetch(route, { method: 'POST', headers, body: '{}' })).status, 405);
  const head = await fetch(route, { method: 'HEAD', headers });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.deepEqual(readFileSync(join(dir, 'history-continuity.json')), before);
});

function restoreGlobalsAfter(t) {
  for (const key of ['self', 'Worker', 'fetch']) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => { if (saved) Object.defineProperty(globalThis, key, saved); else delete globalThis[key]; });
  }
}

test('JOED-145: real worker transfer and page fallback use the sidecar, including changes without a new History receipt', async t => {
  restoreGlobalsAfter(t);
  const raw = flatRows(3 * 2880, 30e3);
  const full = compactHistory(raw), value = historyValue(full.points); value.compactedThrough = value.generatedAt; measureHistory(value);
  let sidecar = { ...emptyContinuity(value.seq), intervals: full.intervals }, status = 200;
  // The worker and page must parse a fresh response each time. Only the
  // sidecar changes between reads of this same History receipt.
  const historyBody = JSON.stringify(value), calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push([String(url), init]);
    const continuity = String(url).includes('history-continuity.json');
    return new Response(continuity ? JSON.stringify(sidecar) : historyBody, { status: continuity ? status : 200,
      headers: { 'Content-Type': 'application/json', 'X-Joe-Server-Now': value.receivedAt } });
  };
  const replies = [];
  globalThis.self = { postMessage(data, transfer) { replies.push(structuredClone(data, { transfer })); } };
  await import('../public/joe/history-worker.js?joed145-continuity');
  const poll = async () => {
    await self.onmessage({ data: 'poll' });
    assert.equal(replies.length, 1, 'one worker reply per poll');
    return replies.pop();
  };
  let message = await poll();
  assert.deepEqual(noData(message.columns), []);
  assert.ok(message.columns.continuous.some(Boolean), 'claim flags survive worker buffer transfer');
  message = await poll(); assert.equal(message.kind, 'unchanged');
  status = 404;
  message = await poll(); assert.equal(message.kind, 'history', 'sidecar loss invalidates unchanged cache');
  assert.ok(noData(message.columns).length > 0);
  status = 200; sidecar = { ...sidecar, historySeq: value.seq + 1 };
  message = await poll(); assert.ok(noData(message.columns).length > 0, 'racing reads fail closed');
  sidecar = { ...sidecar, historySeq: value.seq };
  message = await poll(); assert.deepEqual(noData(message.columns), []);
  globalThis.Worker = undefined;
  const feed = createFeed(() => {});
  t.after(() => feed.stop());
  await feed.refreshHistory();
  assert.deepEqual(noData(feed.feeds.history.value.columns), []);
  sidecar = { ...sidecar, schema: 'joedesk.history-continuity.v99' };
  await feed.refreshHistory(); assert.ok(noData(feed.feeds.history.value.columns).length > 0);
  const reads = calls.filter(([url]) => url.includes('history-continuity'));
  assert.equal(reads.length, 7, 'each worker poll and page refresh rechecks continuity');
  for (const [, init] of reads) {
    assert.equal(init.cache, 'no-store'); assert.equal(init.credentials, 'same-origin'); assert.equal(init.redirect, 'manual');
  }
});

const receipt = Date.parse(fixture.history.receivedAt), workMs = 250;
const stamp = ms => ({ 'X-Joe-Server-Now': iso(ms) });

// Connect the real worker's transfer to the page's ordinary feed selection.
async function workerReads(t) {
  restoreGlobalsAfter(t);
  let elapsed = 0, worker, reply;
  t.mock.method(performance, 'now', () => elapsed);
  globalThis.self = { postMessage(data, transfer) {
    reply = structuredClone(data, { transfer });
    worker.onmessage({ data: reply });
  } };
  await import(`../public/joe/history-worker.js?${encodeURIComponent(t.name)}`);
  globalThis.Worker = class {
    constructor() { worker = this; }
    postMessage(data) { return self.onmessage({ data }); }
  };
  const stateNow = receipt + 45000;
  globalThis.fetch = () => Response.json({ serverNow: iso(stateNow), feeds: { data: { value: fixture.data } } });
  const feed = createFeed(() => {});
  t.after(() => feed.stop());
  await feed.refreshState();

  return async (headers, { kind = 'history', value = fixture[kind], reason = 'clock_regressed', status = 200 } = {}) => {
    reply = null;
    globalThis.fetch = url => {
      const sidecar = url === '/joe/history-continuity.json';
      const body = sidecar ? { ...emptyContinuity(value.seq), intervals: [[value.points[0].t, value.points[1].t]] }
        : status === 200 ? value : { reason };
      const response = Response.json(body, sidecar ? {} : { status, headers });
      if (!sidecar && reason && status === 200) response.headers.set('X-Joe-Feed-Reason', reason);
      // The main response has been stamped before the sidecar (or sole Results body) finishes.
      if (sidecar || kind === 'results') response.text = async () => { elapsed += workMs; return JSON.stringify(body); };
      return response;
    };
    if (kind === 'history') await feed.refreshHistory();
    else await feed.refreshResults();
    const { now, states } = feed.select(), cell = states[kind];
    assert.ok(feed.usesWorker());
    assert.equal(reply.ms, workMs);
    assert.equal(now, iso(stateNow + elapsed), 'state remains the board clock');
    assert.deepEqual(reply.status[`/joe/${kind}.json`].document, { seq: value.seq, receivedAt: value.receivedAt });
    assert.deepEqual([cell.reason, cell.valueReceivedAt], [reason, value.receivedAt]);
    return { reply, cell, now };
  };
}

test('History worker read clock preserves future receipts on cold, unchanged, failed and changed reads', async t => {
  const read = await workerReads(t);
  const newer = { ...fixture.history, seq: fixture.history.seq + 1, receivedAt: iso(receipt + 1000) };
  let columns;
  for (const [offset, kind, options] of [
    [-1, 'history'], [-80000, 'unchanged'], [-workMs, 'unchanged'], [-100, 'unchanged'], [-1, 'unchanged'],
    [-1, 'unchanged', { status: 503 }], [999, 'history', { value: newer }],
  ]) {
    const { reply, cell } = await read(stamp(receipt + offset), options);
    assert.equal(reply.kind, kind);
    assert.deepEqual([cell.state, cell.retained, cell.ageSeconds], ['broken', true, null]);
    assert.deepEqual(reply.clock, { at: iso(receipt + offset), precise: true });
    if (kind === 'history') {
      columns = reply.columns;
      assert.equal(columns.continuous[1], 1, 'the sidecar proof survives transfer');
    } else assert.equal(reply.columns, undefined);
    assert.equal(cell.value.columns, columns);
  }
  const { reply, cell, now } = await read(stamp(receipt + 1000), { value: newer, reason: null });
  assert.deepEqual([reply.kind, cell.state, cell.retained], ['history', 'fresh', false]);
  assert.equal(cell.ageSeconds, (Date.parse(now) - Date.parse(newer.receivedAt)) / 1000);
  assert.deepEqual(reply.clock, { at: iso(receipt + 1000 + workMs), precise: true });
});

test('History worker read clock compensates equal and older receipts, healthy reads and HTTP dates', async t => {
  const read = await workerReads(t);
  for (const offset of [0, 1, 2000]) {
    const { reply, cell, now } = await read(stamp(receipt + offset));
    assert.deepEqual(reply.clock, { at: iso(receipt + offset + workMs), precise: true });
    assert.equal(cell.ageSeconds, (Date.parse(now) - receipt) / 1000);
  }
  const date = new Date(receipt - 1000).toUTCString();
  assert.deepEqual((await read({ Date: date })).reply.clock, { at: iso(Date.parse(date) + workMs), precise: false });
  assert.equal((await read({})).reply.clock, null);
  const failed = await read(stamp(receipt - 1), { reason: 'history_write_failed' });
  assert.deepEqual(failed.reply.clock, { at: iso(receipt - 1 + workMs), precise: true });
  const midnight = Date.parse('2026-10-15T00:00:00.000Z');
  for (const kind of ['history', 'unchanged']) {
    const { reply } = await read(stamp(midnight - 1), { reason: null });
    assert.equal(reply.kind, kind);
    assert.deepEqual(reply.clock, { at: iso(midnight - 1 + workMs), precise: true });
  }
});

test('Results worker read clock still includes elapsed work across a rejected receipt', async t => {
  const read = await workerReads(t);
  const at = Date.parse(fixture.results.receivedAt) - 1;
  for (const kind of ['results', 'unchanged']) {
    const { reply } = await read(stamp(at), { kind: 'results' });
    assert.equal(reply.kind, kind);
    assert.deepEqual(reply.clock, { at: iso(at + workMs), precise: true });
  }
});
