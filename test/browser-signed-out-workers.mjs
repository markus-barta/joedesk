import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { parallelWidths, runSignedOutWidths, runWidth, widthPlan } from '../scripts/browser/signed-out-widths.mjs';
import { runSignedOutShards } from '../scripts/browser/signed-out-shards.mjs';
import { withCleanup } from '../scripts/browser/shots.mjs';
import { mergeSignedOutShards, prepareSignedOutMerge, parseSignedOutOptions, planSignedOutMatrix, shardSignedOutPlan, signedOutCaseTags } from '../scripts/signed-out-plan.mjs';
import { nativeAuthShapes, pageFixture, reasons, screens, widths } from './fixtures/signed-out-cases.mjs';

// Package CI discovers these Node-only harness checks through this file.
import './browser-subset-integrity.mjs';
import './browser-signed-out-speed.mjs';
import './browser-signed-out-nav-speed.mjs';
import './browser-retained-document.mjs';

const endpoints = ['state.json', 'history.json', 'history-continuity.json', 'results.json',
  'fleet-config.json', 'fleet-config/actions.json', 'board-settings.json', 'account-history.json'];
const subset = planSignedOutMatrix({ mode: 'subset', shapes: nativeAuthShapes, widths, reasons, screens, endpoints });
const tagsFor = (width, part) => signedOutCaseTags(widthPlan(subset, width, part));

test('signed-out CLI rejects invalid argument lists and unusable report names before planning', () => {
  for (const args of [null, {}, '', new Array(1), ['--parallel', 4], ['--shard', null]]) {
    assert.throws(() => parseSignedOutOptions(args), /use --full or --subset/);
  }
  for (const path of ['', ' \t ', 'file\0name', 'file\nname', 'file\tname', null, 1]) {
    assert.throws(() => parseSignedOutOptions(['--shard', '1/2', '--report', path]), /use --full or --subset/);
  }
  assert.deepEqual(parseSignedOutOptions(['--shard', '16/16', '--report', 'my report.json']).shard, { index: 16, count: 16 });
});

test('invalid widths and ambiguous signed-out case tags cannot enter a plan', () => {
  const inputs = { widths, shapes: nativeAuthShapes, reasons, screens, endpoints };
  for (const width of [0, -1, 1.5, '390', Infinity, NaN, 2 ** 53]) {
    assert.throws(() => planSignedOutMatrix({ ...inputs, widths: [width] }), /widths/);
  }
  for (const key of ['shapes', 'reasons', 'screens', 'endpoints']) {
    for (const list of [[], new Array(1), [''], [' '], ['a\nb'], [' a'], [{}], [42]]) {
      assert.throws(() => planSignedOutMatrix({ ...inputs, [key]: list }), new RegExp(key));
    }
  }
  for (const [key, value] of [['shapes', 'opaque-only'], ['reasons', 'null'], ['screens', 'a/b']]) {
    assert.throws(() => planSignedOutMatrix({ ...inputs, [key]: [value] }), new RegExp(key));
  }
  assert.throws(() => planSignedOutMatrix({ ...inputs, screens: ['desk', 'desk: cross-shape DOM invariant'] }), /screens/);
  for (const path of ['/joe', 'joe/', 'a//b', './b', 'a/../b', 'a?b', 'a#b', 'a\\b']) {
    assert.throws(() => planSignedOutMatrix({ ...inputs, endpoints: [path] }), /endpoints/);
  }
  const tiny = planSignedOutMatrix({ widths: [1], shapes: ['401'], reasons: ['failed'], screens: ['desk'], endpoints: ['fleet-config/actions.json'] });
  assert.deepEqual(signedOutCaseTags(tiny), ['1/401/null/desk', '1/401/failed/desk', '1/opaque-only/fleet-config/actions.json/desk']);
});

test('shard reports cannot narrow transport coverage or hide corrupt visits in a complete union', () => {
  const options = { shapes: ['401', '403'], endpoints: ['state.json', 'fleet-config/actions.json'] };
  const full = planSignedOutMatrix({ ...options, widths, reasons: ['failed'], screens: ['desk'] });
  const reports = [1, 2].map(index => {
    const tags = signedOutCaseTags(shardSignedOutPlan(full, index, 2));
    return { schema: 'joedesk.signed-out-shard.v1', shard: `${index}/2`, caseCount: tags.length, tags,
      visited: options.shapes.flatMap(shape => options.endpoints.map(endpoint => `${shape}/${endpoint}`)) };
  });
  assert.equal(mergeSignedOutShards(full, reports, options), full.caseCount);
  const merge = prepareSignedOutMerge(full, 2, options);
  merge.accept(2, reports[1]);
  assert.throws(() => merge.accept(2, reports[1]), /duplicate shard/);
  assert.throws(() => merge.accept(1, reports[1]), /foreign report/);
  assert.throws(() => merge.finish(), /exactly once/);
  merge.accept(1, reports[0]);
  assert.equal(merge.finish(), full.caseCount);
  const mutable = structuredClone(options);
  const incomplete = prepareSignedOutMerge(full, 2, mutable);
  mutable.endpoints.pop();
  for (const [i, report] of reports.entries()) incomplete.accept(i + 1, { ...report, visited: report.visited.slice(0, -1) });
  assert.throws(() => incomplete.finish(), /403\/fleet-config\/actions.json: actual auth response/);
  for (const invalid of [null, [], reports.slice(1)]) {
    assert.throws(() => mergeSignedOutShards(full, invalid, options), /shard reports/);
  }
  for (const key of ['shapes', 'endpoints']) {
    for (const invalid of [[], options[key].slice(1), new Array(2), Array(2).fill(options[key][0])]) {
      assert.throws(() => mergeSignedOutShards(full, reports, { ...options, [key]: invalid }), new RegExp(key));
    }
  }
  for (const extra of [null, '401/state.json', '401/unknown.json', 'unknown/state.json']) {
    const copy = structuredClone(reports);
    copy[1].visited.push(extra);
    assert.throws(() => mergeSignedOutShards(full, copy, options), /shard 2\/2: .*transport visit/);
  }
});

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
  for (const cpus of [3, '6', NaN, Infinity, 2 ** 53]) await assert.rejects(runSignedOutWidths(subset, run, cpus), /CPUs/);
  for (const width of [null, 0, '1440', -1, 1.5, NaN, Infinity]) {
    const plan = structuredClone(subset);
    plan.views[1].width = width;
    await assert.rejects(runSignedOutWidths(plan, run, 6), /subset widths/);
  }
  const empty = structuredClone(subset);
  empty.views[1].matrix = [];
  empty.caseCount -= 260;
  await assert.rejects(runSignedOutWidths(empty, run, 6), /1440px matrix: empty/);
  const duplicate = structuredClone(subset);
  duplicate.views[1].matrix[0].reasons[1] = null;
  await assert.rejects(runSignedOutWidths(duplicate, run, 6), /unique/);
  for (const plan of [planSignedOutMatrix(inputs), widthPlan(subset, 390), { ...subset, views: Array(2).fill(subset.views[0]) }]) {
    await assert.rejects(runSignedOutWidths(plan, run), /subset widths/);
  }
  await assert.rejects(runSignedOutWidths({ ...subset, caseCount: 0 }, run), assert.AssertionError);
  assert.equal(started, 0);
});

test('uneven full shards balance whole screen sweeps, including opaque endpoints in order', () => {
  for (const shapes of [nativeAuthShapes, nativeAuthShapes.slice(0, 3)]) {
    const full = planSignedOutMatrix({ widths, shapes, reasons, screens, endpoints });
    const expected = signedOutCaseTags(full);
    const blocks = widths.length * shapes.length;
    for (let count = 2; count <= blocks; count++) {
      if (blocks % count === 0) continue;
      const shards = Array.from({ length: count }, (_, i) => shardSignedOutPlan(full, i + 1, count));
      const sizes = shards.map(shard => shard.caseCount);
      assert.deepEqual(shards.flatMap(signedOutCaseTags), expected);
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
  assert.equal(await runSignedOutShards({ count: 2, plan, shapes: nativeAuthShapes, endpoints, spawnShard }), 1);
  assert.deepEqual(stopped, [9000000, 9000001]);
  assert.match(errors.join('\n'), /shard 1\/2: cannot read report \(ENOENT\)/);
});

test('a short TERM grace still waits for the host to reap a killed helper before merging', async t => {
  const plan = planSignedOutMatrix({ widths, shapes: nativeAuthShapes, reasons, screens, endpoints });
  const signals = [];
  let now = 0, dir, reaped = false;
  t.mock.timers.enable({ apis: ['setInterval'] });
  t.mock.method(performance, 'now', () => now);
  t.mock.method(process, 'kill', (pid, signal) => {
    if (pid === -9000001 && now >= 900 && signal === 0) reaped = true;
    if (pid !== -9000001 || reaped) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    if (now === 600 && signal === 0) throw Object.assign(new Error('interrupted probe'), { code: 'EINTR' });
    if (signal) signals.push([signal, now]);
    return true;
  });
  const spawnShard = (_, args) => {
    const shard = args[3], index = Number(shard.split('/')[0]);
    const tags = signedOutCaseTags(shardSignedOutPlan(plan, index, 2));
    dir = dirname(args.at(-1));
    writeFileSync(args.at(-1), JSON.stringify({ schema: 'joedesk.signed-out-shard.v1', shard, caseCount: tags.length, tags,
      visited: nativeAuthShapes.flatMap(shape => endpoints.map(endpoint => `${shape}/${endpoint}`)) }));
    const child = Object.assign(new EventEmitter(), { pid: 9000000 + index });
    queueMicrotask(() => { child.emit('exit', 0, null); child.emit('close', 0, null); });
    return child;
  };
  const result = runSignedOutShards({ count: 2, plan, shapes: nativeAuthShapes, endpoints, spawnShard, killAfterMs: 300 });
  await new Promise(resolve => setImmediate(resolve));
  for (now = 300; now <= 900; now += 300) {
    assert.ok(existsSync(dir), 'reports stay owned until the last helper is gone');
    t.mock.timers.tick(300);
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(await result, 0);
  assert.ok(reaped, 'only ESRCH confirms the helper is gone');
  assert.deepEqual(signals, [['SIGTERM', 0], ['SIGKILL', 300]]);
  assert.equal(existsSync(dir), false);
});

test('empty and duplicate width reports fail even with a clean exit', async () => {
  const script = messages => new URL('data:text/javascript,' + encodeURIComponent(`
    import { parentPort } from 'node:worker_threads';
    for (const message of ${JSON.stringify(messages)}) parentPort.postMessage(message);
  `));
  await Promise.all([
    assert.rejects(runWidth(390, 'matrix', script([['case'], ['case']])), /390px matrix worker sent duplicate reports/),
    assert.rejects(runWidth(1440, 'all', script([[]])), /1440px all worker exited 0 without a complete report/),
    assert.rejects(runWidth(390, 'matrix', script([[null]])), /without a complete report/),
  ]);
  for (const port of [0, -1, 123.5, '8000', 65536, null]) {
    await assert.rejects(runWidth(390, 'matrix', script([['case']]), port), /board port/);
  }
  await assert.rejects(runWidth(0, 'matrix', script([])), /width or part/);
  await assert.rejects(runWidth(390, 'invalid', script([])), /width or part/);
});

test('one board serves all subset workers and closes after the last worker, preserving both errors', async () => {
  const source = readFileSync(new URL('../scripts/browser/signed-out-pages.mjs', import.meta.url), 'utf8');
  const fanOut = source.slice(source.indexOf('if (fanOut) {'), source.indexOf('const sharedURL ='));
  const events = [], failure = new Error('matrix'), cleanup = new Error('close');
  const f = pageFixture();
  await assert.rejects(runInNewContext(`(async () => { ${fanOut} })()`, {
    f, fanOut: true, plan: subset, runSignedOutWidths, withCleanup, availableParallelism: () => 6, performance,
    startBoard() {
      events.push('open');
      return { port: 4321, setNow: now => events.push(now), close() { events.push('close'); throw cleanup; } };
    },
    async runWidth(width, part, script, port) {
      assert.equal(port, 4321);
      if (width === 390 && part === 'matrix') throw failure;
      await new Promise(resolve => setImmediate(resolve));
      events.push([width, part]);
      return tagsFor(width, part);
    },
  }), error => {
    assert.deepEqual(error.errors, [failure, cleanup]);
    return true;
  });
  assert.deepEqual(events, ['open', f.data.receivedAt, [1440, 'matrix'], [390, 'comparisons'], [1440, 'comparisons'], 'close']);
});

for (const fault of ['invalid JSON', 'missing cases', 'process error', 'output failed']) {
  test(`shard ${fault} cancels siblings immediately and drains them before removing reports`, async t => {
    const plan = planSignedOutMatrix({ widths, shapes: nativeAuthShapes, reasons, screens, endpoints });
    const children = new Map(), errors = [], stopped = [];
    let dir;
    t.mock.method(console, 'error', line => errors.push(line));
    t.mock.method(process, 'kill', (pid, signal) => {
      const child = children.get(-pid);
      if (!child) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      if (signal === 'SIGTERM') {
        stopped.push(child.pid);
        children.delete(child.pid);
        setImmediate(() => {
          assert.ok(existsSync(dir), 'the last process still owns its report directory');
          child.emit('exit', null, signal);
          child.emit('close', null, signal);
        });
      }
    });
    const spawnShard = (_, args) => {
      const child = Object.assign(new EventEmitter(), { pid: 9000001 + children.size, stdout: new PassThrough() });
      children.set(child.pid, child);
      dir = dirname(args.at(-1));
      if (children.size === 1) queueMicrotask(() => {
        if (fault === 'output failed') return child.stdout.emit('error', new Error('pipe'));
        if (fault === 'process error') return child.emit('error', new Error('child'));
        writeFileSync(args.at(-1), fault === 'invalid JSON' ? '{' :
          JSON.stringify({ schema: 'joedesk.signed-out-shard.v1', shard: '1/2', tags: [], caseCount: 0, visited: [] }));
        children.delete(child.pid);
        child.emit('exit', 0, null);
        child.emit('close', 0, null);
      });
      return child;
    };
    const code = await runSignedOutShards({ count: 2, plan, shapes: nativeAuthShapes, endpoints, spawnShard });
    assert.equal(code, 1);
    assert.ok(stopped.includes(9000002));
    assert.equal(children.size, 0);
    assert.equal(existsSync(dir), false);
    assert.match(errors.join('\n'), new RegExp(fault === 'missing cases' ? 'planned cases' : fault));
  });
}

test('a failed shard stops a stuck sibling and waits for its pipes to close', async t => {
  const plan = planSignedOutMatrix({ widths, shapes: nativeAuthShapes, reasons, screens, endpoints });
  const children = [], events = [], errors = [];
  t.mock.method(console, 'error', line => errors.push(line));
  t.mock.method(process, 'kill', (pid, signal) => {
    if (pid !== -9000002 || events.includes('exit')) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    if (signal === 'SIGTERM') {
      events.push(signal);
      queueMicrotask(() => {
        events.push('exit');
        children[1].emit('exit', null, signal);
        setImmediate(() => { events.push('close'); children[1].emit('close', null, signal); });
      });
    }
  });
  const spawnShard = () => {
    const child = Object.assign(new EventEmitter(), { pid: 9000001 + children.length });
    children.push(child);
    if (children.length === 2) queueMicrotask(() => {
      children[0].emit('exit', 7, null);
      children[0].emit('close', 7, null);
    });
    return child;
  };
  assert.equal(await runSignedOutShards({ count: 2, plan, shapes: nativeAuthShapes, endpoints, spawnShard }), 1);
  assert.deepEqual(events, ['SIGTERM', 'exit', 'close']);
  assert.match(errors.join('\n'), /shard 1\/2 exited 7/);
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
  context.reason = null;
  assert.deepEqual((await read('state.json')).feeds.data, { value: f.data, reason: null });
  assert.equal(encodes, 5, 'returning to the warm case reuses the same sequence');
  context.reason = 'refresh_failed';
  context.nonAuthOnly = 'results.json';
  assert.deepEqual(await read('results.json', 503), { reason: 'feed_not_received' });
  context.nonAuthOnly = null;
  assert.deepEqual(await read('results.json'), f.results);
  f.data.seq++;
  f.data.brokerAccount.equity.amount = '29001';
  assert.deepEqual((await read('state.json')).feeds.data.value, f.data);
  assert.equal(encodes, 7);
  context.reason = null;
  assert.deepEqual((await read('state.json')).feeds.data, { value: f.data, reason: null });
  assert.equal(encodes, 8, 'a new sequence invalidates every cached reason');
});

test('invalid shard plans and timer overflows fail before spawning or listening for cancellation', async () => {
  const plan = planSignedOutMatrix({ mode: 'full', shapes: nativeAuthShapes, widths, reasons, screens, endpoints });
  let started = 0;
  const options = { plan, count: 4, shapes: nativeAuthShapes, endpoints, spawnShard() { started++; throw new Error('unexpected spawn'); } };
  const listeners = () => ['SIGINT', 'SIGTERM'].map(name => process.listenerCount(name));
  const before = listeners();
  for (const count of [0, 1, 2.5, '4', 17, NaN]) await assert.rejects(runSignedOutShards({ ...options, count }), /shard count/);
  await assert.rejects(runSignedOutShards({ ...options, plan: subset }), /full matrix/);
  await assert.rejects(runSignedOutShards({ ...options, plan: shardSignedOutPlan(plan, 1, 2) }), /full matrix/);
  for (const killAfterMs of [0, -1, Infinity, 2 ** 31]) await assert.rejects(runSignedOutShards({ ...options, killAfterMs }), /kill timeout/);
  await assert.rejects(runSignedOutShards({ ...options, endpoints: endpoints.slice(1) }), /transport endpoints/);
  await assert.rejects(runSignedOutShards({ ...options, shapes: [] }), /transport shapes/);
  await assert.rejects(runSignedOutShards({ ...options, plan: { ...plan, caseCount: 1 } }), /exactly once/);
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

test('all width failures are reported in plan order after the last teardown', async () => {
  const errors = [new Error('phone'), new Error('comparison'), new Error('desktop')];
  const closed = [];
  await assert.rejects(runSignedOutWidths(subset, async (width, part) => {
    if (width === 390 && part === 'matrix') await new Promise(resolve => setImmediate(resolve));
    closed.push([width, part]);
    if (width === 390) throw errors[part === 'matrix' ? 0 : 1];
    if (part === 'matrix') throw errors[2];
    return tagsFor(width, part);
  }, 6), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, errors);
    return true;
  });
  assert.deepEqual(closed, [[1440, 'matrix'], [390, 'comparisons'], [1440, 'comparisons'], [390, 'matrix']]);
});
