import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGroupTiming, groupTimingTable, reportedGroups } from '../scripts/browser/group-timing.mjs';
import { startGroupWorkers } from '../scripts/browser/group-workers.mjs';

const pass = Object.freeze({ name: 'check | sentinel', ok: true, get detail() { assert.fail('detail sentinel'); } });
const fail = Object.freeze({ ac: 'AC2', name: 'failed sentinel', ok: false, detail: 'detail sentinel' });
const invalidCheck = { message: /^Invalid browser check(?: names| at index \d+)?$/ };

function inheritedSlot(rows, value) {
  const proto = Object.create(Array.prototype);
  proto[rows.length] = value;
  Object.setPrototypeOf(rows, proto);
  rows.length++;
  return rows;
}

async function local(append) {
  let clock = 0;
  const results = [], shots = [];
  const timing = createGroupTiming({ results, shots, now: () => clock });
  const workers = startGroupWorkers(import.meta.url, [], { results, shots, timing, cpus: 1 });
  timing.enter('design');
  results.push(pass);
  append(results);
  shots.push(Object.freeze({ file: 'sentinel.png' }));
  Object.freeze(shots);
  clock = 750;
  timing.enter('cleanup');
  clock = 1000;
  await workers.join();
  return { workers, timing, results };
}

for (const second of [pass, fail]) {
  test(`local finish preserves counts, Markdown and the original check with ok=${second.ok}`, async () => {
    const { workers, timing, results } = await local(rows => rows.push(second));
    Object.freeze(results);
    const table = workers.finish();
    assert.deepEqual(timing.finish(), { totalMs: 1000, groups: [
      { name: 'design', ms: 750, checks: 2, screenshots: 1 },
      { name: 'cleanup', ms: 250, checks: 0, screenshots: 0 },
      { name: 'setup', ms: 0, checks: 0, screenshots: 0 },
    ] });
    assert.equal(table, groupTimingTable(timing.finish()));
    assert.doesNotMatch(table, /sentinel/);
    assert.strictEqual(results[1], second);
    assert.deepEqual(results.filter(r => !r.ok), second.ok ? [] : [fail]);
  });
}

function rejectLocal({ workers, results }) {
  Object.freeze(results);
  const merged = [];
  assert.throws(() => workers.finish(null, extra => merged.push(extra)), invalidCheck);
  assert.deepEqual(merged, []);
}

for (const [label, row] of [
  ['string ok', { name: 'sentinel', ok: 'false', get detail() { assert.fail('detail sentinel'); } }],
  ['number ok', { name: 'sentinel', ok: 1 }],
  ['object ok', { name: 'sentinel', ok: {} }],
  ['missing ok', { name: 'sentinel' }],
  ['inherited ok', Object.assign(Object.create({ ok: true }), { name: 'sentinel' })],
  ['inherited name', Object.assign(Object.create({ name: 'sentinel' }), { ok: true })],
  ['missing name', { ok: true }],
  ['blank name', { name: ' \t\n', ok: true }],
  ['non-string name', { name: 1, ok: true }],
  ['array', Object.assign([], { name: 'sentinel', ok: true })],
  ['null', null],
  ['bare AC string', 'AC sentinel'],
]) {
  test(`local finish rejects a check with ${label}`, async () => {
    rejectLocal(await local(rows => rows.push(Object.freeze(row))));
  });
}

test('local finish rejects holes, inherited slots and a malformed last check in a long log', async () => {
  rejectLocal(await local(rows => { rows.length++; }));
  rejectLocal(await local(rows => inheritedSlot(rows, pass)));
  rejectLocal(await local(rows => {
    while (rows.length < 5304) rows.push(pass);
    rows.push({ name: 'late sentinel', ok: 'false' });
  }));
});

test('local finish catches same-length damage after the timing snapshot', async () => {
  for (const damage of [rows => { delete rows[1]; }, rows => { rows[1] = { name: 'sentinel', ok: 1 }; }]) {
    const gate = await local(rows => rows.push(fail));
    assert.equal(gate.timing.finish().groups[0].checks, 2);
    damage(gate.results);
    rejectLocal(gate);
  }
});

function compact(results, passedNames) {
  const group = Object.freeze({ name: 'design', ms: 1, checks: results.length, screenshots: 0 });
  const timing = Object.freeze({ totalMs: 1, groups: Object.freeze([group]) });
  return Object.freeze({
    timing, results: Object.freeze(results), passedNames: Object.freeze(passedNames), shots: Object.freeze([]),
  });
}

test('compact validation consumes one name per AC without expanding or changing mixed evidence', () => {
  const report = compact(['AC1', fail, 'AC3'], ['first sentinel', 'third sentinel']);
  assert.deepEqual(reportedGroups(report), new Set(['design']));
  assert.strictEqual(report.results[1], fail);
  assert.doesNotMatch(groupTimingTable(report.timing), /sentinel/);
});

test('inherited names cannot turn a local string into a compact check', () => {
  const { passedNames, ...report } = compact(['AC1'], ['sentinel']);
  Object.setPrototypeOf(report, { passedNames });
  assert.throws(() => reportedGroups(report), invalidCheck);
});

test('compact validation rejects malformed, sparse, missing or surplus names and damaged rows', () => {
  for (const names of [undefined, null, 'sentinel', {}, ['one'], ['one', 'two', 'extra'], ['one', 2], ['one', ''],
    ['one', ' \t'], ['one', ,], inheritedSlot(['one'], 'inherited')]) {
    assert.throws(() => reportedGroups(compact(['AC1', fail, 'AC3'], names)), invalidCheck);
  }
  for (const rows of [['AC1', , 'AC3'], inheritedSlot(['AC1', fail], 'AC3'),
    ['AC1', { ok: false }, 'AC3'], ['AC1', { name: 'sentinel', ok: 1 }, 'AC3']]) {
    assert.throws(() => reportedGroups(compact(rows, ['one', 'three'])), invalidCheck);
  }
});
