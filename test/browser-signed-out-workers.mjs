import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { parallelWidths, runSignedOutWidths, runWidth, widthPlan } from '../scripts/browser/signed-out-widths.mjs';
import { runSignedOutShards } from '../scripts/browser/signed-out-shards.mjs';
import { planSignedOutMatrix, shardSignedOutPlan, signedOutCaseTags } from '../scripts/signed-out-plan.mjs';
import { nativeAuthShapes, pageFixture, reasons, screens, widths } from './fixtures/signed-out-cases.mjs';

const endpoints = ['state.json', 'history.json', 'history-continuity.json', 'results.json',
  'fleet-config.json', 'fleet-config/actions.json', 'board-settings.json', 'account-history.json'];
const subset = planSignedOutMatrix({ mode: 'subset', shapes: nativeAuthShapes, widths, reasons, screens, endpoints });
const tagsFor = (width, part) => signedOutCaseTags(widthPlan(subset, width, part));

test('divisible shape counts balance opaque work too, without extra width preambles or split screen sweeps', () => {
  const short = reasons.slice(0, 1);
  for (const [cases, count] of [[reasons, 8], [reasons, 16], [short, 4], [short, 16]]) {
    const full = planSignedOutMatrix({ widths, shapes: nativeAuthShapes, reasons: cases, screens, endpoints });
    const shards = Array.from({ length: count }, (_, i) => shardSignedOutPlan(full, i + 1, count));
    assert.deepEqual(shards.flatMap(signedOutCaseTags), signedOutCaseTags(full));
    for (const shard of shards) {
      assert.equal(shard.caseCount, full.caseCount / count);
      assert.equal(shard.views.length, 1);
      const [view] = shard.views;
      assert.notEqual(view.preamble, false);
      assert.equal(view.opaque.length % screens.length, 0);
      for (let i = 0; i < view.opaque.length; i += screens.length) {
        const { endpoint } = view.opaque[i];
        assert.deepEqual(view.opaque.slice(i, i + screens.length), screens.map(screen => ({ endpoint, screen })));
      }
    }
  }
});

test('duplicate matrix dimensions and invalid width splits fail before any worker starts', async () => {
  const inputs = { widths, shapes: nativeAuthShapes, reasons, screens, endpoints };
  for (const [key, values] of Object.entries(inputs)) {
    for (const extra of [values[0], null, undefined]) {
      assert.throws(() => planSignedOutMatrix({ ...inputs, [key]: [...values, extra] }), new RegExp(key));
    }
  }
  let started = 0;
  const run = () => { started++; };
  for (const cpus of [3, '6', NaN, Infinity]) await assert.rejects(runSignedOutWidths(subset, run, cpus), /CPUs/);
  for (const plan of [planSignedOutMatrix(inputs), widthPlan(subset, 390), { ...subset, views: Array(2).fill(subset.views[0]) }]) {
    await assert.rejects(runSignedOutWidths(plan, run), /subset widths/);
  }
  await assert.rejects(runSignedOutWidths({ ...subset, caseCount: 0 }, run), assert.AssertionError);
  assert.equal(started, 0);
});

test('uneven full shards balance whole screen sweeps, including opaque endpoints in order', () => {
  for (const shapes of [nativeAuthShapes, nativeAuthShapes.slice(0, 3)]) {
    const full = planSignedOutMatrix({ widths, shapes, reasons, screens, endpoints });
    const blocks = widths.length * shapes.length;
    for (let count = 2; count <= blocks; count++) {
      if (blocks % count === 0) continue;
      const shards = Array.from({ length: count }, (_, i) => shardSignedOutPlan(full, i + 1, count));
      const sizes = shards.map(shard => shard.caseCount);
      assert.deepEqual(shards.flatMap(signedOutCaseTags), signedOutCaseTags(full));
      assert.ok(Math.max(...sizes) - Math.min(...sizes) <= screens.length, `${count} shards: ${sizes}`);
      assert.ok(sizes.every(size => size > 0 && size % screens.length === 0));
      for (const shard of shards) for (const view of shard.views) {
        assert.notEqual(view.preamble, false);
        assert.ok(view.matrix.every(entry => entry.reasons.length > 0));
      }
    }
  }
});

test('a remaining helper holding the output pipe is drained before close, with shard-specific report diagnostics', async t => {
  const plan = planSignedOutMatrix({ widths, shapes: nativeAuthShapes, reasons, screens, endpoints });
  const errors = [], groups = new Map(), stopped = [];
  t.mock.method(console, 'error', line => errors.push(line));
  t.mock.method(process, 'kill', (pid, signal) => {
    const child = groups.get(-pid);
    if (!child) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    if (signal === 'SIGTERM') {
      stopped.push(child.pid);
      groups.delete(child.pid);
      queueMicrotask(() => child.emit('close', 0, null));
    }
  });
  const spawnShard = () => {
    const child = Object.assign(new EventEmitter(), { pid: 9000000 + groups.size });
    groups.set(child.pid, child);
    queueMicrotask(() => child.emit('exit', 0, null));
    return child;
  };
  assert.equal(await runSignedOutShards({ count: 2, plan, spawnShard }), 1);
  assert.deepEqual(stopped, [9000000, 9000001]);
  assert.match(errors.join('\n'), /shard 1\/2: cannot read report \(ENOENT\)/);
});

test('a second width report fails even if the first report and exit code look good', async () => {
  const script = new URL('data:text/javascript,' + encodeURIComponent(`
    import { parentPort } from 'node:worker_threads';
    parentPort.postMessage(['case']);
    parentPort.postMessage(['case']);
  `));
  await assert.rejects(runWidth(390, 'matrix', script), /390px matrix worker sent duplicate reports/);
});

test('only stable success bodies are reused across reasons, failures and account edits', async () => {
  const script = readFileSync(new URL('../scripts/browser/signed-out-pages.mjs', import.meta.url), 'utf8');
  const source = script.slice(script.indexOf('  const assets ='), script.indexOf('  await page.setFetch('));
  const f = pageFixture(), board = { url: 'http://fixture/joe/' };
  let handler, encodes = 0, response;
  const context = {
    URL, board, endpoints, f, failures: [], page: { owns: () => true },
    expired: false, fail503: false, nonAuthOnly: null, only: null, reason: null,
    panels: () => ({ reason: context.reason }),
    Buffer: { from(value) { encodes++; return Buffer.from(value); } },
    browser: { on(fn) { handler = fn; }, send(method, reply) { assert.equal(method, 'Fetch.fulfillRequest'); response = reply; } },
  };
  runInNewContext(source, context);
  const read = async (path, status = 200) => {
    response = null;
    await handler({ method: 'Fetch.requestPaused', params: { requestId: 'read', request: {
      method: 'GET', url: board.url + path,
    } } });
    assert.deepEqual(context.failures, []);
    assert.equal(response.responseCode, status);
    assert.equal(response.responseHeaders.find(h => h.name === 'X-Joe-Feed-Reason')?.value ?? null, context.reason);
    return JSON.parse(Buffer.from(response.body, 'base64'));
  };
  for (const reason of [null, 'refresh_failed']) {
    context.reason = reason;
    for (let i = 0; i < 2; i++) {
      assert.deepEqual(await read('history.json'), f.history);
      assert.deepEqual(await read('results.json'), f.results);
      assert.deepEqual(await read('fleet-config.json'), f['fleet-config']);
      const state = await read('state.json');
      assert.deepEqual(state.feeds.data, { value: f.data, reason });
      assert.deepEqual(state.panels, reason ? { reason } : {});
    }
  }
  assert.equal(encodes, 5, 'three fixed bodies and two state variants');
  context.nonAuthOnly = 'results.json';
  assert.deepEqual(await read('results.json', 503), { reason: 'feed_not_received' });
  context.nonAuthOnly = null;
  assert.deepEqual(await read('results.json'), f.results);
  f.data.seq++;
  f.data.brokerAccount.equity.amount = '29001';
  assert.deepEqual((await read('state.json')).feeds.data.value, f.data);
  assert.equal(encodes, 7);
});

test('invalid shard plans and timer overflows fail before spawning or listening for cancellation', async () => {
  const plan = planSignedOutMatrix({ mode: 'full', shapes: nativeAuthShapes, widths, reasons, screens, endpoints });
  let started = 0;
  const options = { plan, count: 4, spawnShard() { started++; throw new Error('unexpected spawn'); } };
  const listeners = () => ['SIGINT', 'SIGTERM'].map(name => process.listenerCount(name));
  const before = listeners();
  for (const count of [0, 1, 2.5, '4', 17, NaN]) await assert.rejects(runSignedOutShards({ ...options, count }), /shard count/);
  await assert.rejects(runSignedOutShards({ ...options, plan: subset }), /full matrix/);
  await assert.rejects(runSignedOutShards({ ...options, plan: shardSignedOutPlan(plan, 1, 2) }), /full matrix/);
  for (const killAfterMs of [0, -1, Infinity, 2 ** 31]) await assert.rejects(runSignedOutShards({ ...options, killAfterMs }), /kill timeout/);
  assert.equal(started, 0);
  assert.deepEqual(listeners(), before);
});

test('each split preserves the full plan with one preamble and one set of cross-shape references per width', () => {
  const original = structuredClone(subset);
  for (const view of subset.views) {
    const matrix = widthPlan(subset, view.width, 'matrix');
    const comparisons = widthPlan(subset, view.width, 'comparisons');
    assert.deepEqual(matrix.views, [{ ...view, preamble: false, opaque: [], invariant: [] }]);
    assert.deepEqual(comparisons.views, [{ ...view, matrix: [] }]);
    assert.deepEqual([matrix.caseCount, comparisons.caseCount], [260, 80]);
    for (const plan of [matrix, comparisons]) assert.equal(parallelWidths(plan, 32), false);
    assert.deepEqual([...signedOutCaseTags(matrix), ...signedOutCaseTags(comparisons)], tagsFor(view.width));
  }
  assert.deepEqual(subset, original);
  assert.throws(() => widthPlan(subset, 390, 'unknown'), /Invalid/);
});

test('two CPUs per browser, three browsers at most, with comparisons serialized across widths', async () => {
  for (const cpus of [4, 5, 6, 32]) {
    const started = [], phone = Promise.withResolvers(), first = Promise.withResolvers();
    const result = runSignedOutWidths(subset, async (width, part) => {
      started.push([width, part]);
      if (width === 390) await (part === 'comparisons' ? first.promise : phone.promise);
      return tagsFor(width, part);
    }, cpus);
    await Promise.resolve();
    assert.deepEqual(started, cpus < 6 ? [[390, 'all'], [1440, 'all']] :
      [[390, 'matrix'], [1440, 'matrix'], [390, 'comparisons']]);
    first.resolve();
    await new Promise(resolve => setImmediate(resolve));
    if (cpus >= 6) assert.deepEqual(started.slice(3), [[1440, 'comparisons']]);
    phone.resolve();
    assert.equal(await result, 680);
  }
});

test('missing, duplicate, reordered and foreign comparison tags fail the merge', async () => {
  for (const corrupt of [tags => tags.slice(1), tags => tags.with(1, tags[0]), tags => tags.toReversed(),
    () => tagsFor(390, 'comparisons')]) {
    await assert.rejects(runSignedOutWidths(subset, (width, part) => {
      const tags = tagsFor(width, part);
      return width === 1440 && part === 'comparisons' ? corrupt(tags) : tags;
    }, 6), /1440px comparisons: incomplete or reordered/);
  }
});

test('a failed matrix cannot let Results start while either comparison browser is still running', async () => {
  const closed = [];
  await assert.rejects(runSignedOutWidths(subset, async (width, part) => {
    if (width === 390 && part === 'matrix') throw new Error('phone matrix failed');
    await new Promise(resolve => setImmediate(resolve));
    closed.push([width, part]);
    return tagsFor(width, part);
  }, 6), /phone matrix failed/);
  assert.deepEqual(closed, [[1440, 'matrix'], [390, 'comparisons'], [1440, 'comparisons']]);
});

test('a failed first comparison still runs the second width and fails the gate', async () => {
  const compared = [];
  await assert.rejects(runSignedOutWidths(subset, async (width, part) => {
    if (part === 'comparisons') {
      compared.push(width);
      if (width === 390) throw new Error('phone comparisons failed');
    }
    return tagsFor(width, part);
  }, 6), /phone comparisons failed/);
  assert.deepEqual(compared, widths);
});
