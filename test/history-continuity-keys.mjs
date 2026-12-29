import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CONTINUITY_CAP, emptyContinuity } from '../public/joe/history-continuity.js';
import { historyEnvelope, measureHistory } from '../server/history.mjs';
import { loadHistoryContinuity, validStoredContinuity } from '../server/history-continuity.mjs';
import { createReadModel } from '../server/read-model.mjs';
import { fileRevision } from '../server/storage.mjs';
import { at, boardFeeds, boardStoreFactory, now } from './board-http-fixture.mjs';
import './fixtures/preview-dom.mjs';
const { coverageUnknownAt, observedInterval, toColumns } = await import('../public/joe/history-model.js');

const newStore = boardStoreFactory('joed-continuity-keys-');
const points = [[-52, '5000'], [-12, '4980'], [0, '4981.2']].map(([minutes, amount]) => ({
  t: at(now, minutes * 60), desks: { j: { money: { equity: { amount, currency: 'EUR' } } } }, totals: {},
}));
const history = { schema: boardFeeds().history.value.schema, seq: 3, generatedAt: now, receivedAt: now,
  compactedThrough: points[1].t, points };
measureHistory(history);
const original = Buffer.from(JSON.stringify(historyEnvelope(history)));
const proof = { ...emptyContinuity(3), intervals: [[points[0].t, points[1].t]] };
const clean = JSON.stringify(proof);
const schema = `"schema":${JSON.stringify(proof.schema)}`;
const intervals = `"intervals":${JSON.stringify(proof.intervals)}`;
const sidecar = 'history-continuity.json';
const saved = dir => readdirSync(dir).filter(name => name.startsWith(`${sidecar}.damaged-`));

function seed(body) {
  const dir = newStore(), file = join(dir, sidecar);
  writeFileSync(join(dir, 'history-state.json'), original);
  writeFileSync(file, body);
  return { dir, file };
}

function checkProjection(dir, claimed) {
  const model = createReadModel({ dataDir: dir, clock: () => now });
  const served = model.feeds().history.value, evidence = model.historyContinuity();
  const cols = toColumns(served.points, evidence, served.seq);
  const midpoint = (cols.t[0] + cols.t[1]) / 2;
  assert.deepEqual({
    claims: evidence.intervals.length, observed: observedInterval(cols, 1),
    unknown: coverageUnknownAt(cols, midpoint, Date.parse(served.compactedThrough)),
  }, { claims: claimed ? 1 : 0, observed: claimed, unknown: !claimed });
  assert.ok(readFileSync(join(dir, 'history-state.json')).equals(original), 'History bytes unchanged');
}

function checkDamaged(body) {
  const { dir, file } = seed(body);
  checkProjection(dir, false);
  const copies = saved(dir);
  assert.equal(copies.length, 1);
  const copy = join(dir, copies[0]);
  assert.ok(readFileSync(copy).equals(Buffer.from(body)), 'damaged bytes preserved');
  writeFileSync(file, clean, { flag: 'wx' });
  checkProjection(dir, true);
  assert.ok(readFileSync(file).equals(Buffer.from(clean)));
  assert.equal(saved(dir).length, 1);
  assert.ok(readFileSync(copy).equals(Buffer.from(body)), 'reopening kept the damaged bytes intact');
}

for (const [label, body] of [
  ['wrong then matching sequence', `{${schema},"historySeq":4,"historySeq":3,${intervals}}`],
  ['matching then wrong sequence', `{"historySeq":3,${intervals},${schema},"historySeq":4}`],
  ['escaped sequence', String.raw`{${schema},"historySeq":4,"hist\u006frySeq":3,${intervals}}`],
  ['identical sequences', `{"historySeq":3,${schema},"historySeq":3,${intervals}}`],
  ['overwritten escaped quote', String.raw`{${schema},${intervals},"historySeq":"\"","historySeq":3}`],
  ['overwritten future schema', `{"schema":"future","historySeq":3,${intervals},${schema}}`],
  ['identical escaped schema', String.raw`{"\u0073chema":"${proof.schema}",${schema},${intervals},"historySeq":3}`],
  ['empty then populated intervals', `{${schema},"intervals":[],"historySeq":3,${intervals}}`],
  ['populated then empty intervals', `{${intervals},${schema},"historySeq":3,"intervals":[]}`],
  ['identical intervals', `{${schema},"historySeq":3,${intervals},${intervals}}`],
  ['overwritten malformed member', String.raw`{"inter\u0076als":{"x":"\\\":,"},${intervals},"historySeq":3,${schema}}`],
]) test(`stored continuity rejects duplicate fields with ${label} and recovers on reopen`, () => {
  // Every example would pass ordinary last-value-wins validation.
  assert.ok(validStoredContinuity(JSON.parse(body)));
  checkDamaged(body);
});

test('stored continuity leaves valid evidence intact, including empty and wrong-sequence files', () => {
  const escaped = String.raw`{${intervals}, "hist\u006frySeq" : 3.0e0, ${schema}}`;
  for (const [body, claimed] of [
    [clean, true], [`\t\r\n${escaped}\n `, true], [clean.padEnd(CONTINUITY_CAP), true],
    [JSON.stringify(emptyContinuity()), false], [JSON.stringify(emptyContinuity(3)), false],
    [JSON.stringify({ ...proof, historySeq: 4 }), false],
  ]) {
    const { dir, file } = seed(body), before = fileRevision(file);
    const opened = loadHistoryContinuity(file);
    assert.equal(opened.writable, true);
    assert.equal(opened.revision, before);
    assert.equal(opened.value.historySeq, JSON.parse(body).historySeq);
    checkProjection(dir, claimed);
    assert.equal(fileRevision(file), before);
    assert.ok(readFileSync(file).equals(Buffer.from(body)));
    assert.equal(saved(dir).length, 0);
  }
});

test('stored continuity preserves oversized, invalid UTF-8, invalid JSON and unbound claims as damaged', () => {
  checkDamaged(clean.padEnd(CONTINUITY_CAP + 1));
  checkDamaged(Buffer.concat([Buffer.from(clean), Buffer.from([0xc3])]));
  checkDamaged(`\ufeff${clean}`);
  checkDamaged(clean.slice(0, -1));
  checkDamaged(JSON.stringify({ ...proof, historySeq: null }));
});

test('stored continuity accepts 10,000 ordered intervals and rejects one more', () => {
  const pairs = Array.from({ length: 10001 }, (_, i) => [at(now, 2 * i), at(now, 2 * i + 1)]);
  const body = () => JSON.stringify({ ...proof, intervals: pairs });
  checkDamaged(body());
  pairs.pop();
  const { file } = seed(body());
  const opened = loadHistoryContinuity(file);
  assert.equal(opened.value.intervals.length, 10000);
  assert.equal(opened.revision, fileRevision(file));
});

test('a non-regular continuity file remains unavailable without quarantine', () => {
  const dir = newStore(), file = join(dir, sidecar);
  mkdirSync(file);
  assert.deepEqual(loadHistoryContinuity(file), { value: emptyContinuity(), writable: false });
  assert.equal(saved(dir).length, 0);
});
