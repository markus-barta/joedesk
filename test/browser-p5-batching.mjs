import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { shifted } from '../scripts/browser/gate.mjs';

// Exercise the CLI's actual helpers without starting Chrome or group workers.
const source = readFileSync(new URL('../scripts/browser-p5.mjs', import.meta.url), 'utf8');
function section(start, end) {
  const from = source.indexOf(start), to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, start);
  return source.slice(from, to);
}

test('executor views reset through ingress with a fresh healthy observation and a strictly increasing sequence', async () => {
  const executorFeed = runInNewContext(section('function executorFeed(', 'const served =') + 'executorFeed');
  const snapshot = { seq: 10, generatedAt: 'fixed', safety: { halt: false, executor: { status: 'running', brakes: false } } };
  const initial = structuredClone(snapshot);
  const sent = [];
  let status = 200;
  const feed = executorFeed({ push(value) { sent.push(value); return { status }; } }, snapshot);
  await feed.reset();
  assert.equal(sent.length, 0, 'designBoard seeded the first document');
  await feed.push({ status: 'degraded', ledgerBytes: 123, reason: 'results_capture_failed' });
  await feed.push({ status: 'degraded' });
  await feed.reset();
  await feed.push({ ledgerCapBytes: 456 });
  assert.deepEqual(sent.map(s => s.seq), [11, 12, 13, 14]);
  assert.deepEqual(structuredClone(sent[0].safety.executor),
    { status: 'degraded', brakes: false, ledgerBytes: 123, reason: 'results_capture_failed' });
  assert.deepEqual(structuredClone(sent[1].safety.executor), { status: 'degraded', brakes: false });
  assert.deepEqual(structuredClone(sent[2]), { ...initial, seq: 13 });
  assert.deepEqual(snapshot, initial);
  status = 422;
  await assert.rejects(feed.reset(), /executor reset failed: 422/);
});

test('one draft read compares the page and the first visible edit bar, retaining 0.5 px tolerance and missing rows', async () => {
  let left = 10, top = 100, height = 0, missing = false, calls = 0;
  const context = {
    window: {},
    __audit: { rects(selectors) {
      assert.equal(selectors.join(), '.field');
      return missing ? [] : [{ key: 'field', top, left: 0, height: 20, width: 90 }];
    } },
    document: { querySelectorAll: () => [{ id: 'editbar', getBoundingClientRect: () => ({ top: 0, left, height, width: 90 }) }] },
  };
  const page = { evaluate(script) { calls++; return structuredClone(runInNewContext(script, context)); } };
  const start = runInNewContext(section('function watchDraft(', 'const note =') + 'measureDraft',
    { page, J: JSON.stringify, SHIFT: ['.field'], shifted });
  const moves = await start();
  assert.deepEqual(await moves(), []);
  height = 20;
  left = 30;
  assert.deepEqual(await moves(), []);
  left += 0.5;
  top += 0.5;
  assert.deepEqual(await moves(), []);
  left += 0.25;
  top += 0.25;
  assert.deepEqual(await moves(), [
    { key: 'field', k: 'top', from: 100, to: 100.75 },
    { key: 'editbar#0', k: 'left', from: 30, to: 30.75 },
  ]);
  missing = true;
  height = 0;
  assert.deepEqual(await moves(), [{ key: 'field', gone: true }, { count: [1, 0] }]);
  assert.equal(calls, 6, 'one baseline and one call per observation');
});

test('System facts and geometry share one visible, ready System visit and always return to Settings', async () => {
  const events = [];
  const facts = runInNewContext(section('async function onSystem(', '// ---------- Checks shared') + 'systemFacts', {
    page: {}, go: async (_, name) => events.push(name), waitFor: async (_, expected) => events.push(expected),
    click: async selector => events.push(selector),
    ev(script) {
      events.push('read');
      return structuredClone(runInNewContext(script, {
        document: { querySelectorAll(selector) {
          if (selector === '#srcFacts dt') return [{ innerText: 'Version', nextElementSibling: { innerText: '13' } }];
          assert.equal(selector, '#log li');
          return [{ innerText: ' Sent\n version 13 ' }];
        } },
        __audit: { rects: () => [{ top: 3 }] },
      }));
    },
  });
  const back = '#scr-system a[href="#settings"]';
  assert.deepEqual(await facts('log updated', '{ systemBoxes: __audit.rects() }'),
    { where: { Version: '13' }, log: ['Sent version 13'], systemBoxes: [{ top: 3 }] });
  assert.deepEqual(events.splice(0), ['system', 'log updated', 'read', back]);
  await assert.rejects(facts(null, '{ keys: missing() }'), /missing is not defined/);
  assert.deepEqual(events, ['system', 'read', back]);
});

test('P5 balances whole groups after executor reuse and keeps the CPU cap and filtered fallback', async () => {
  const { workerPlan } = await import('../scripts/browser/group-workers.mjs');
  const { settingsBatches } = await import('../scripts/browser/settings-run.mjs');
  const plan = runInNewContext(section('function p5Batches(', 'async function load(') + 'p5Batches', { settingsBatches });
  // Replay measured seconds without putting a machine-dependent time limit on CI.
  const costs = { design: 22.5, 'phase-b': 19.2, failure: 12.1, missing: 10.8, gate: 8.9, draft: 6.4, long: 5.8, focus: 2.5,
    sweep: 44, edit: 17.4, stale: 16.2, 'review-focus': 2.2, executor: 33.5, cash: 26.6, 'not-exact': 9.6, positions: 5.9, appearance: 5.1 };
  const names = [...source.matchAll(/if \(run\('([^']+)'\)\)/g)].map(match => match[1]);
  assert.deepEqual(names.sort(), Object.keys(costs).sort());
  for (const cpus of [1, 3, 4, 5, 6, 8, 64]) {
    const batches = workerPlan(structuredClone(plan([], cpus)), cpus);
    assert.deepEqual([...plan(['design', 'long'], cpus)], []);
    if (cpus < 6) assert.deepEqual(batches, workerPlan(settingsBatches(cpus), cpus));
    else {
      assert.equal(batches.length, 2);
      const parent = names.filter(name => !batches.flat().includes(name));
      const all = [parent, ...batches];
      assert.deepEqual(all.flat().sort(), names);
      const loads = all.map(batch => batch.reduce((sum, name) => sum + costs[name], 0));
      assert.ok(Math.max(...loads) - Math.min(...loads) < 2, loads.join(', '));
    }
  }
});

test('filtered P5 runs cannot report success for a misspelled or skipped group', () => {
  const events = [];
  const selection = section('const ONLY =', 'function p5Batches(');
  const { run, verifySelection } = runInNewContext(selection + '({ run, verifySelection })', {
    process: { env: { JOED_P5_ONLY: ' design, missing, typo' } },
    workers: { owns: () => true }, timing: { enter: name => events.push(name) },
  });
  assert.equal(run('design'), true);
  assert.equal(run('sweep'), false);
  assert.throws(verifySelection, /Unknown JOED_P5_ONLY groups: missing, typo/);
  assert.equal(run('missing'), true);
  assert.throws(verifySelection, /Unknown JOED_P5_ONLY groups: typo/);
  assert.deepEqual(events, ['design', 'missing']);
});
