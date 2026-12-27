import assert from 'node:assert/strict';
import { availableParallelism } from 'node:os';
import { describe, test } from 'node:test';
import { boardBatches } from '../scripts/browser/board-run.mjs';
import { startGroupWorkers, workerPlan } from '../scripts/browser/group-workers.mjs';
import { createGroupTiming, groupTimingTable, reportedGroups } from '../scripts/browser/group-timing.mjs';
// Include evaluation recovery in the browser orchestration tests run by test:ui.
import './browser-cdp-promise-collected.mjs';

test('group timing: sums separated blocks, including audit checks and direct screenshots', () => {
  let clock = 100;
  const results = [], shots = [];
  const timing = createGroupTiming({ results, shots, now: () => clock });
  clock += 100;
  timing.enter('design');
  results.push({ name: 'first', ok: true }, { name: 'second', ok: false, detail: 'fixture-only detail' });
  shots.push({ file: 'fixture-only-first.png', what: 'fixture-only description' });
  clock += 1000;
  timing.enter('fixtures');
  results.push({ name: 'fixture', ok: true });
  shots.push({ file: 'fixture-only-second.png' }, { file: 'fixture-only-crop.png' });
  clock += 500;
  timing.enter('design');
  // Shared audit/check functions append to the same log, as do manual captures.
  results.push(...['audit-a', 'audit-b', 'audit-c'].map(name => ({ name, ok: true })));
  shots.push({ file: 'fixture-only-third.png' });
  clock += 2000;
  timing.enter('cleanup');
  clock += 400;
  const original = structuredClone({ results, shots });
  const report = timing.finish();
  assert.deepEqual(report, { totalMs: 4000, groups: [
    { name: 'design', ms: 3000, checks: 5, screenshots: 2 },
    { name: 'fixtures', ms: 500, checks: 1, screenshots: 2 },
    { name: 'cleanup', ms: 400, checks: 0, screenshots: 0 },
    { name: 'setup', ms: 100, checks: 0, screenshots: 0 },
  ] });
  assert.equal(report.groups.reduce((n, g) => n + g.ms, 0), report.totalMs);
  assert.equal(report.groups.reduce((n, g) => n + g.checks, 0), results.length);
  assert.equal(report.groups.reduce((n, g) => n + g.screenshots, 0), shots.length);
  assert.equal(groupTimingTable(report), `## Time per group

Wall time: 4.000 s (setup through cleanup). Repeated blocks are summed.

| Group | Seconds | Checks | Screenshots | Share |
| --- | ---: | ---: | ---: | ---: |
| design | 3.000 | 5 | 2 | 75.0% |
| fixtures | 0.500 | 1 | 2 | 12.5% |
| cleanup | 0.400 | 0 | 0 | 10.0% |
| setup | 0.100 | 0 | 0 | 2.5% |
`);
  assert.doesNotMatch(groupTimingTable(report), /fixture-only|audit-a|second/);
  assert.deepEqual({ results, shots }, original);
});

for (const only of [[], ['design'], ['fixtures'], ['absent']]) {
  test(`group timing: full/subset selection preserves check order and captures (${only.join() || 'full'})`, () => {
    function execute(measure) {
      let clock = 0;
      const results = [], shots = [];
      const timing = createGroupTiming({ results, shots, now: () => clock });
      for (const [name, ms] of [['design', 1000], ['fixtures', 2000], ['design', 3000]]) {
        const selected = !only.length || only.includes(name);
        if (!selected) continue;
        if (measure) timing.enter(name);
        results.push({ name: `${name}-${ms}`, ok: true });
        shots.push({ file: `${name}-${ms}.png` });
        clock += ms;
      }
      timing.enter('cleanup');
      return { results, shots, report: timing.finish() };
    }
    const measured = execute(true), baseline = execute(false);
    assert.deepEqual(measured.results, baseline.results);
    assert.deepEqual(measured.shots, baseline.shots);
    const groups = measured.report.groups.filter(g => !['setup', 'cleanup'].includes(g.name));
    assert.deepEqual(groups.map(g => g.name), only.length ? only.filter(n => n !== 'absent') : ['design', 'fixtures']);
    assert.equal(groups.reduce((n, g) => n + g.checks, 0), measured.results.length);
    assert.equal(groups.reduce((n, g) => n + g.screenshots, 0), measured.shots.length);
    assert.equal(groups.reduce((n, g) => n + g.ms, 0), measured.report.totalMs);
    assert.match(groupTimingTable(measured.report), /## Time per group/);
  });
}

test('group timing: mandatory blocks reconcile separately from selected groups', () => {
  let clock = 0;
  const results = [], shots = [];
  const timing = createGroupTiming({ results, shots, now: () => clock });
  timing.enter('host-timezone');
  results.push({ ok: true }, { ok: true });
  clock += 20;
  timing.enter('design');
  results.push({ ok: true });
  clock += 80;
  timing.enter('host-timezone');
  results.push({ ok: false });
  clock += 10;
  timing.enter('network');
  results.push({ ok: true });
  clock += 5;
  const report = timing.finish();
  assert.deepEqual(report.groups.find(g => g.name === 'host-timezone'),
    { name: 'host-timezone', ms: 30, checks: 3, screenshots: 0 });
  assert.deepEqual(report.groups.find(g => g.name === 'network'),
    { name: 'network', ms: 5, checks: 1, screenshots: 0 });
  assert.equal(report.groups.reduce((n, g) => n + g.checks, 0), results.length);
});

test('group timing: zero wall time is finite and finish fixes the reporting boundary', () => {
  let clock = 0;
  const timing = createGroupTiming({ results: [], shots: [], now: () => clock });
  timing.enter('empty');
  const report = timing.finish();
  assert.deepEqual(report.groups.map(g => g.name), ['setup', 'empty']);
  assert.match(groupTimingTable(report), /\| empty \| 0\.000 \| 0 \| 0 \| — \|/);
  assert.doesNotMatch(groupTimingTable(report), /NaN|Infinity/);
  clock = 9999;
  assert.strictEqual(timing.finish(), report);
  assert.throws(() => timing.enter('late'), /already finished/);
});

test('group timing rejects a shrinking check or screenshot log', () => {
  for (const log of ['results', 'shots']) {
    const logs = { results: [], shots: [] };
    const timing = createGroupTiming(logs);
    logs[log].push({});
    timing.enter('design');
    logs[log].pop();
    timing.enter('cleanup');
    logs[log].push({});
    assert.throws(() => timing.finish(), /append-only/);
  }
});

test('a clock regression cannot hide inside repeated blocks or interrupt cleanup', () => {
  for (const invalid of [-1, NaN, Infinity, null, '1', 1n]) {
    let clock = 0;
    const timing = createGroupTiming({ results: [], shots: [], now: () => clock });
    timing.enter('design');
    clock = invalid;
    timing.enter('design');
    clock = 50;
    timing.enter('cleanup');
    assert.throws(() => timing.finish(), /finite and monotonic/);
  }
  let time = -Number.MAX_VALUE;
  const timing = createGroupTiming({ results: [], shots: [], now: () => time });
  time = 0;
  timing.enter('cleanup');
  time = Number.MAX_VALUE;
  assert.throws(() => timing.finish(), /finite and monotonic/);
});

test('invalid table labels fail at finish and cannot enter worker reports', () => {
  for (const name of ['', ' padded', 'two|cells', 'two\nrows', 'two\rrows', null]) {
    const logs = { results: [], shots: [] };
    const timing = createGroupTiming(logs);
    timing.enter(name);
    timing.enter('cleanup');
    assert.throws(() => timing.finish(), /Invalid browser group name/);
    const row = { name, ms: 1, checks: 0, screenshots: 0 };
    assert.throws(() => reportedGroups({ ...logs, timing: { groups: [row], totalMs: 1 } }), /Invalid browser group timing/);
  }
});

test('functional browser concurrency gives each browser two CPUs, caps at three and never delegates budgets', () => {
  const batches = [['sweep'], ['design', 'lines'], ['other']];
  for (const [cpus, expected] of [[1, 0], [3, 0], [4, 1], [5, 1], [6, 2], [64, 2]]) {
    assert.deepEqual(workerPlan(batches, cpus), batches.slice(0, expected));
  }
  assert.throws(() => workerPlan([['design'], ['design']]), /Invalid/);
  assert.throws(() => workerPlan([['budget']]), /Invalid/);
  assert.throws(() => workerPlan(['design']), /Invalid/);
  assert.throws(() => workerPlan([['']]), /Invalid/);
  for (const name of ['budget ', 'setup', 'cleanup', 'wait for workers', 'host-timezone', 'network']) {
    assert.throws(() => workerPlan([[name]]), /Invalid/);
  }
  assert.deepEqual(workerPlan([[], ['design'], [], ['lines']], 4), [['design']]);
  assert.deepEqual(workerPlan([[], []], 6), []);
  for (const invalid of [null, Array(1), [Array(1)], [['a'], ['b'], ['a|b']]]) {
    assert.throws(() => workerPlan(invalid, 4), /Invalid functional browser groups/);
  }
  for (const cpus of [NaN, Infinity, 4.5, '6']) assert.deepEqual(workerPlan(batches, cpus), []);
});

// Use real Node workers with a synthetic gate, including their exit events.
function syntheticWorker(body) {
  return new URL('data:text/javascript,' + encodeURIComponent(`
    import { parentPort, workerData } from 'node:worker_threads';
    import { createGroupTiming } from '${new URL('../scripts/browser/group-timing.mjs', import.meta.url)}';
    import { startGroupWorkers } from '${new URL('../scripts/browser/group-workers.mjs', import.meta.url)}';
    ${body}
  `));
}

const workerScript = syntheticWorker(`
  const results = [], shots = [], timing = createGroupTiming({ results, shots });
  const workers = startGroupWorkers(import.meta.url, [['never-recurse']], { results, shots, timing, cpus: 6 });
  if (workers.owns('budget') || workers.owns('new')) throw Error('worker owns another group');
  for (const name of workerData.groups) {
    if (!workers.owns(name)) throw Error('lost assignment');
    if (name === 'crash') throw Error('fixture crash');
    if (name === 'missing') continue;
    if (name === 'empty') process.exit(0);
    if (name === 'malformed') { parentPort.postMessage({}); process.exit(0); }
    if (name === 'duplicate') parentPort.postMessage({});
    timing.enter(name);
    results.push({ ac: 'check', name, ok: name !== 'fail', detail: 'evidence' });
    if (name === 'invalid') results[0].ok = 'false';
    if (name === 'rogue') timing.enter('budget');
    if (name === 'unexpected') timing.enter('a');
    shots.push({ file: name + '.png' });
    if (name === 'large') {
      for (let i = 1; i < 150000; i++) results.push(results[0]);
    }
    if (name === 'lost-name' || name === 'extra-name') {
      const passedNames = name === 'lost-name' ? [] : ['first', 'extra'];
      parentPort.postMessage({ timing: timing.finish(), results: ['check'], passedNames, shots });
      process.exit(0);
    }
    if (name === 'lost-check' || name === 'lost-shot') {
      const report = timing.finish();
      if (name === 'lost-check') results.pop();
      else shots.pop();
      parentPort.postMessage({ timing: report, results, shots });
      process.exit(0);
    }
  }
  await workers.join();
  timing.enter('network');
  timing.enter('host-timezone');
  timing.enter('cleanup');
  if (workerData.groups.includes('bad-clock')) timing.finish().totalMs += 1;
  workers.finish(process.argv.slice(2));
`);

function gate(batches, cpus = 6, script = workerScript) {
  const results = [], shots = [], timing = createGroupTiming({ results, shots });
  const workers = startGroupWorkers(script, batches, { results, shots, timing, cpus });
  return { results, shots, timing, workers };
}

function boardWorker(history = 'checked') {
  return syntheticWorker(`
    import { once } from 'node:events';
    const history = ${JSON.stringify(history)};
    const results = [], shots = [], timing = createGroupTiming({ results, shots, now: () => 0 });
    const workers = startGroupWorkers(import.meta.url, [], { results, shots, timing });
    const check = name => results.push({ ac: 'check', name, ok: true });
    timing.enter('network');
    for (const name of workerData.groups) {
      if (name === 'history' && history === 'missing') continue;
      timing.enter(name);
      if (name === 'history' && history !== 'checked') {
        if (history === 'screenshot') shots.push({ file: 'history.png' });
        continue;
      }
      if (name === 'fixtures') {
        timing.enter('host-timezone');
        timing.enter(name);
      }
      check(name);
      if (name === 'basis' && history === 'moved') check('history');
      if (name === 'sweep') shots.push({ file: 'sweep.png' });
    }
    await workers.join();
    timing.enter('network');
    check('network');
    timing.enter('cleanup');
    if (history !== 'checked' && !workerData.groups.includes('history')) {
      await once(parentPort, 'message', { signal: AbortSignal.timeout(10000) });
    }
    workers.finish();
  `);
}

for (const mode of ['full', 'subset']) {
  for (const cpus of [2, 4, 6]) {
    test(`browser plans preserve single-check groups and parent budget (${mode}, ${cpus} CPUs)`, async () => {
      const batches = boardBatches(mode, cpus);
      const plan = workerPlan(batches, cpus);
      const { workers, timing, results } = gate(batches, cpus, boardWorker());
      const local = ['design', ...batches.flat().filter(workers.owns)];
      for (const name of local) {
        timing.enter(name);
        results.push({ name, ok: true });
      }
      timing.enter('network');
      await workers.join();
      timing.enter('budget');
      results.push({ name: 'budget', ok: true });
      timing.enter('cleanup');
      const table = workers.finish();
      assert.deepEqual(results.map(r => r.name), [...local, 'budget', ...plan.flatMap(batch => [...batch, 'network'])]);
      assert.equal(table.match(/Time per group/g).length, cpus / 2);
      if (plan.length) assert.match(table, /\| fixtures \| 0\.000 \| 1 \| 0 \| — \|/);
    });
  }
}

test('filtered batches and names beyond the worker cap leave parent additions alone', async () => {
  const batches = [[], ['fixtures'], ['history']];
  const { workers, timing, results } = gate(batches, 4, boardWorker());
  batches[1][0] = 'new';
  for (const name of ['history', 'new']) {
    assert.ok(workers.owns(name));
    timing.enter(name);
    results.push({ name, ok: true });
  }
  await workers.join();
  workers.finish();
  assert.deepEqual(results.map(r => r.name), ['history', 'new', 'fixtures', 'network']);
});

for (const history of ['missing', 'unchecked', 'screenshot', 'moved']) {
  test(`browser workers reject ${history} history evidence at join after sibling teardown`, async t => {
    // Release the healthy sweep only after the history worker exits.
    const batches = boardBatches('full', 6);
    const active = new Set(), exits = [], reports = [];
    function track(child) {
      active.add(child);
      child.once('message', report => reports.push(report));
      child.once('exit', code => {
        exits.push(code);
        active.delete(child);
        for (const sibling of active) sibling.postMessage('finish');
      });
    }
    process.on('worker', track);
    t.after(() => process.off('worker', track));
    const { workers, timing, results, shots } = gate(batches, 6, boardWorker(history));
    timing.enter('design');
    results.push({ name: 'design', ok: true });
    const joined = workers.join();
    assert.strictEqual(workers.join(), joined);
    const message = history === 'missing' ? 'Missing browser group: history' : 'Delegated browser group has no checks: history';
    await assert.rejects(joined, { message });
    assert.deepEqual(exits, [0, 0]);
    assert.equal(active.size, 0);
    const [cases, sweep] = reports;
    assert.deepEqual(sweep.shots, [{ file: 'sweep.png' }]);
    const row = name => cases.timing.groups.find(group => group.name === name);
    if (history !== 'missing') assert.equal(row('history').checks, 0);
    if (history === 'screenshot') assert.equal(row('history').screenshots, 1);
    if (history === 'moved') {
      assert.equal(row('basis').checks, 2);
      // Exactly the normal number of checks, including one network check.
      assert.equal(cases.results.length, batches.find(batch => batch.includes('history')).length + 1);
    }
    await assert.rejects(workers.join(), { message });
    const merged = [];
    assert.throws(() => workers.finish(null, extra => merged.push(extra)), /must join/);
    assert.deepEqual([results, shots, merged], [[{ name: 'design', ok: true }], [], []]);
  });
}

for (const checked of [true, false]) {
  test(`a parent history block conflicts with the original assignment before merge (checked=${checked})`, async () => {
    const batches = boardBatches('full', 6);
    const { workers, timing, results, shots } = gate(batches, 6, boardWorker());
    const assigned = batches.find(batch => batch.includes('history'));
    assigned[assigned.indexOf('history')] = 'replacement';
    timing.enter('design');
    results.push({ name: 'design', ok: true });
    shots.push({ file: 'design.png' });
    await workers.join();
    timing.enter('budget');
    results.push({ name: 'budget', ok: true });
    timing.enter('history');
    if (checked) results.push({ name: 'parent check', ok: true });
    const before = structuredClone({ results, shots }), merged = [];
    assert.throws(() => workers.finish(null, extra => merged.push(extra)),
      { message: 'Parent ran delegated browser group: history' });
    assert.deepEqual({ results, shots }, before);
    assert.deepEqual(merged, []);
  });
}

test('browser workers preserve CLI, failures and screenshots, leaving new groups and measurement to the parent', async () => {
  const batches = [['a', 'fail', 'after'], ['b']];
  const { results, shots, timing, workers } = gate(batches);
  batches[0][0] = 'changed-after-start';
  assert.ok(workers.owns('new') && workers.owns('budget'));
  assert.ok(!workers.owns('a') && !workers.owns('b') && !workers.owns('fail'));
  assert.throws(() => workers.finish(), /must join/);
  await workers.join();
  timing.enter('budget');
  results.push({ name: 'measured', ok: true });
  await workers.join();
  const args = [];
  const table = workers.finish(null, extra => args.push(extra));
  assert.throws(() => workers.finish(), /already finished/);
  assert.deepEqual(args, [process.argv.slice(2), process.argv.slice(2)]);
  assert.deepEqual(results.map(r => r.name), ['measured', 'a', 'fail', 'after', 'b']);
  assert.deepEqual(results[1], { ac: 'check', name: 'a', ok: true });
  assert.deepEqual(results[3], { ac: 'check', name: 'after', ok: true });
  assert.deepEqual(results.filter(r => !r.ok), [{ ac: 'check', name: 'fail', ok: false, detail: 'evidence' }]);
  assert.deepEqual(shots.map(s => s.file), ['a.png', 'fail.png', 'after.png', 'b.png']);
  assert.match(table, /Gate wall time/);
  assert.equal(table.match(/Time per group/g).length, 3);
  assert.doesNotMatch(table, /evidence/);
  const serial = gate([['a']], 2);
  assert.ok(serial.workers.owns('a'));
  await serial.workers.join();
  assert.equal(serial.workers.finish(), groupTimingTable(serial.timing.finish()));
});

test('a stale local timing snapshot cannot hide late checks', async () => {
  const { results, timing, workers } = gate([], 2);
  await workers.join();
  timing.finish();
  results.push({ name: 'too late', ok: false });
  assert.throws(() => workers.finish(), /counts do not match/);
});

test('a timing failure at join still waits for the running thread to exit', async () => {
  let exited = false;
  const track = child => child.once('exit', () => { exited = true; });
  process.once('worker', track);
  try {
    const { timing, workers } = gate([['a']]);
    timing.finish();
    await assert.rejects(workers.join(), /already finished/);
    assert.equal(exited, true);
    assert.throws(() => workers.finish(), /must join/);
  } finally { process.off('worker', track); }
});

// Each fault still runs with a real sibling. Bound the number of simultaneous
// pairs independently of the size of the fault matrix.
const concurrency = Math.max(1, Math.min(3, Math.floor(availableParallelism() / 2)));
describe('worker failures reject the shared join without a partial merge', { concurrency }, () => {
  for (const [name, reason] of [['crash', /fixture crash/], ['missing', /Missing browser group/], ['empty', /without a complete report/]]) {
    test(name, async () => {
      const { workers } = gate([[name], ['b']]);
      await assert.rejects(workers.join(), reason);
      await assert.rejects(workers.join(), reason);
    });
  }
  for (const [name, reason] of [['malformed', /Invalid browser worker report/], ['duplicate', /Duplicate browser worker report/],
    ['rogue', /isolated budget/], ['bad-clock', /times do not match/], ['unexpected', /Unassigned browser group: a/],
    ['lost-name', /Invalid browser check/], ['extra-name', /Invalid browser check/],
    ['invalid', /Invalid browser check/], ['lost-check', /counts do not match/], ['lost-shot', /counts do not match/]]) {
    test(name, async () => {
      const { workers, results, shots } = gate([['a'], [name]]);
      const joined = workers.join();
      assert.strictEqual(workers.join(), joined);
      await assert.rejects(joined, reason);
      assert.throws(() => workers.finish(), /must join/);
      assert.deepEqual([results, shots], [[], []]);
    });
  }
});

test('a screenshot conflict with either worker fails before merging any reports', async () => {
  const first = gate([['a']]);
  first.shots.push({ file: 'a.png' });
  await first.workers.join();
  assert.throws(() => first.workers.finish(), /Duplicate browser screenshot/);
  const { workers, results, shots } = gate([['a'], ['b']]);
  shots.push({ file: 'b.png' });
  await workers.join();
  assert.throws(() => workers.finish(), /Duplicate browser screenshot/);
  assert.deepEqual([results, shots], [[], [{ file: 'b.png' }]]);
});

test('large worker logs merge in order beyond the argument limit of a single array push', async () => {
  const { workers, results } = gate([['large'], ['fail']]);
  await workers.join();
  workers.finish();
  assert.equal(results.length, 150001);
  assert.equal(results[149999].name, 'large');
  assert.deepEqual(results.at(-1), { ac: 'check', name: 'fail', ok: false, detail: 'evidence' });
});
