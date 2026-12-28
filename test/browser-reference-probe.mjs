import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { availableParallelism } from 'node:os';
import { test } from 'node:test';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { createContext, runInContext, runInNewContext } from 'node:vm';
import { runReferenceProbe, referenceProbeWorkload, captureReferenceProbe, probeCell } from '../scripts/browser/reference-probe.mjs';
import { attemptGuard, CI_GUARD, PROBE_CALIBRATION } from '../scripts/browser/ratio-guard.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { analyzeProbeCalibration } from '../scripts/probe-calibrate.mjs';

// The second workload runs this same module in an isolated worker.
function mainTest(name, body) {
  if (workerData !== 'repeat-probe') test(name, body);
}

const referenceSource = readFileSync(new URL('../scripts/budget-reference.mjs', import.meta.url), 'utf8');
const referenceRun = `(async () => { ${referenceSource.slice(referenceSource.indexOf('const device ='))} })()`;

mainTest('reference runner closes Chrome even on version failure and drains both boards after sequential measurements', async () => {
  for (const failVersion of [true, false]) {
    const events = [], first = Promise.withResolvers(), limits = {};
    const browser = {
      async send(method) { events.push(method); if (failVersion) throw Error('version failed'); return {}; },
      async close() { events.push('browser close'); },
    };
    const measure = name => async options => {
      assert.equal(options.limits, limits);
      events.push(name);
      await options.newBoard(name);
    };
    const run = runInNewContext(referenceRun, {
      hostname: () => 'fixture', launch: () => browser, openPage: () => ({}), ACTOR: 'test',
      REFERENCE_BUDGET: limits, REFERENCE_DEVICES: [], runBudget: measure('board'), runResultsBudget: measure('results'),
      startBoard: name => ({ async close() { events.push(name + ' close'); if (name === 'board') await first.promise; } }),
      closeBoardRun, cpus: () => { events.push('cpus'); return []; }, budgetTable: () => '', resultsBudgetTable: () => '',
      console: { log() {} }, process: { set exitCode(status) { events.push(status); } },
    });
    if (failVersion) {
      await assert.rejects(run, /version failed/);
      assert.deepEqual(events, ['Browser.getVersion', 'browser close']);
    } else {
      try {
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(events, ['Browser.getVersion', 'board', 'results', 'browser close', 'board close', 'results close']);
      } finally { first.resolve(); }
      await run;
      assert.deepEqual(events.slice(6), ['cpus', 0]);
    }
  }
});

mainTest('reference runner retains measurement and teardown failures together', async () => {
  const measurement = new Error('board failed'), cleanup = new Error('board cleanup failed');
  const run = runInNewContext(referenceRun, {
    hostname: () => 'fixture', launch: () => ({ send() {}, close() {} }), openPage: () => ({}), ACTOR: 'test',
    REFERENCE_BUDGET: {}, runBudget: async ({ newBoard }) => { await newBoard(); throw measurement; },
    startBoard: () => ({ close() { throw cleanup; } }), closeBoardRun,
  });
  await assert.rejects(run, error => {
    assert.equal(error.name, 'AggregateError');
    assert.deepEqual([...error.errors], [measurement, cleanup]);
    return true;
  });
});

mainTest('reference runner reports every cleanup failure in order after the original rejection', async () => {
  const chrome = new Error('Chrome'), board = new Error('board'), results = new Error('results');
  const run = runInNewContext(referenceRun, {
    hostname: () => 'fixture', launch: () => ({ send() {}, close() { throw chrome; } }), openPage: () => ({}), ACTOR: 'test',
    REFERENCE_BUDGET: {}, runBudget: ({ newBoard }) => newBoard(board),
    runResultsBudget: async ({ newBoard }) => { await newBoard(results); return Promise.reject(null); },
    startBoard: error => ({ close() { throw error; } }), closeBoardRun,
  });
  await assert.rejects(run, error => {
    assert.equal(error.name, 'AggregateError');
    assert.deepEqual([...error.errors], [null, chrome, board, results]);
    return true;
  });
});

mainTest('calibration validates and calculates the median and both extremes with one read per sample field', () => {
  const evidence = JSON.parse(readFileSync(new URL('./fixtures/probe-quiet.json', import.meta.url), 'utf8'));
  const row = evidence.traces[0];
  let reads = 0;
  for (const [i, value] of [19, 9, 11].entries()) {
    const probe = { ...row.probe, minMs: value - 1, maxMs: value + 1, get medianMs() { reads++; return value; } };
    evidence.traces.push({ ...row, probe, probeCapturedAt: new Date(Date.parse(row.probeCapturedAt) + 3 - i).toISOString() });
  }
  const { record, spread } = analyzeProbeCalibration([evidence]);
  assert.equal(record.quiet['1440']['board-live'].medianMs, 10.5);
  assert.deepEqual(spread['1440']['board-live'].medianMs, { min: 9, max: 19 });
  assert.equal(record.source.capturedAt, '2026-11-04T10:00:00.003Z');
  assert.equal(reads, 3);
});

// A DOM recorder exercises the serialized page workload itself, not a second
// implementation. No browser, JoeDesk data, wall-clock timing or layout engine.
function fixture({ layoutError = false, readings } = {}) {
  const created = [], roots = [], connected = new Set();
  let layouts = 0, ticks = 0;
  const layoutDurations = [9, 2, 7, 4, 6, 1, 3];
  const jsDurations = [1, 8, 2, 6, 3, 7, 4];
  // Share methods across all 16,384 cells as a browser DOM would.
  class Element {
    constructor(tag) { this.tag = tag; this.style = {}; this.children = []; }
    append(child) { this.children.push(child); }
    attachShadow(options) {
      assert.deepEqual(JSON.parse(JSON.stringify(options)), { mode: 'closed' });
      const root = new Element('shadow');
      roots.push(root);
      return root;
    }
    getBoundingClientRect() {
      assert.equal(connected.size, 1, 'layout occurs on the connected synthetic DOM');
      layouts++;
      if (layoutError) throw new Error('layout failed');
      return { width: 1024, height: 6144 };
    }
    remove() { assert.equal(connected.delete(this), true); }
  }
  const document = {
    documentElement: { append(host) { connected.add(host); } },
    createElement(tag) {
      const node = new Element(tag);
      created.push(node);
      return node;
    },
  };
  const context = createContext({ document, performance: { now() {
    const tick = ticks++;
    if (readings) return readings[tick];
    const rep = Math.floor(tick / 3), part = tick % 3;
    return rep * 100 + (part ? layoutDurations[rep] : 0) + (part === 2 ? jsDurations[rep] : 0);
  } } });
  // Keep the counter on one VM-local object. Updating a captured variable
  // in this hot loop is much costlier on V8. Still count every multiplication.
  const loops = runInContext(`(() => {
    const imul = Math.imul, counter = { calls: 0 };
    Math.imul = (a, b) => { counter.calls++; return imul(a, b); };
    return () => counter.calls;
  })()`, context);
  const page = { calls: 0, s() {}, async evaluate(source) { this.calls++; return runInContext(source, context); } };
  return { page, created, roots, connected, get ticks() { return ticks; }, counts: () => ({ layouts, loops: loops() }) };
}

async function verifyWorkload() {
  const f = fixture();
  const result = await runReferenceProbe(f.page);
  assert.equal(f.page.calls, 1, 'warm-up and all seven timed repetitions use one evaluate');
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { layoutMedianMs: 4, jsMedianMs: 4, medianMs: 9, minMs: 7, maxMs: 10, reps: 7 });
  assert.deepEqual(f.counts(), { layouts: 8, loops: 80000000 });
  assert.equal(f.connected.size, 0, 'no probe DOM survives');
  assert.equal(f.created.filter(n => n.tag === 'div').length, 8);
  assert.equal(f.created.filter(n => n.tag === 'style').length, 8);
  assert.equal(f.roots.length, 8);
  for (const root of f.roots) {
    assert.equal(root.children[0].tag, 'style');
    const table = root.children[1];
    assert.equal(table.tag, 'table');
    assert.equal(table.children.length, 256);
    assert.ok(table.children.every(row => row.tag === 'tr' && row.children.length === 8));
    assert.ok(table.children.flatMap(row => row.children).every(td => td.tag === 'td' && td.textContent === 'Reference 012345'));
  }
  const hosts = f.created.filter(n => n.tag === 'div');
  assert.equal(new Set(hosts.map(h => h.style.cssText)).size, 1);
  assert.match(hosts[0].style.cssText, /left:-10000px/);
  assert.match(hosts[0].style.cssText, /contain:strict/);
  assert.doesNotMatch(hosts[0].style.cssText, /display:none|content-visibility/);
  assert.equal(new Set(f.roots.map(root => root.children[0].textContent)).size, 1);
}

if (workerData === 'repeat-probe') {
  await verifyWorkload();
  parentPort.postMessage('verified');
}

mainTest('JOED-186 (a): serialized reference probe repeats exactly the same isolated DOM and CPU shape without public imports', async () => {
  const source = readFileSync(new URL('../scripts/browser/reference-probe.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bimport\s|public\/|__joedesk|Math\.random/);
  assert.doesNotMatch(referenceProbeWorkload.toString(), /Date\./);
  if (availableParallelism() < 2) {
    await verifyWorkload();
    await verifyWorkload();
    return;
  }
  const worker = new Worker(new URL(import.meta.url), { workerData: 'repeat-probe' });
  const messages = [];
  worker.on('message', value => messages.push(value));
  try {
    const [[code]] = await Promise.all([once(worker, 'exit'), verifyWorkload()]);
    assert.equal(code, 0);
    assert.deepEqual(messages, ['verified']);
  } finally { await worker.terminate(); }
});

mainTest('JOED-186 (a): reference probe removes its DOM even when forced layout throws', async () => {
  const f = fixture({ layoutError: true });
  await assert.rejects(runReferenceProbe(f.page), /layout failed/);
  assert.equal(f.connected.size, 0);
});

const probeReadings = [18, 18, 18, 36, 36, 36, 36].flatMap((duration, i) =>
  [100 * i, 100 * i + duration / 2, 100 * i + duration]);

mainTest('JOED-186: the serialized workload rejects bad clock readings before coercion or aggregation', async () => {
  const object = { valueOf() { assert.fail('clock readings must never be coerced'); } };
  for (const [tick, value] of [
    [0, -1], [0, null], [0, '0'], [0, NaN],
    [1, object], [1, '9'], [10, -Infinity],
    [2, undefined], [2, '18'], [2, Infinity], [2, 8],
  ]) {
    const f = fixture({ readings: probeReadings.with(tick, value) });
    await assert.rejects(runReferenceProbe(f.page), { message: 'Invalid reference probe clock' });
    assert.equal(f.connected.size, 0);
  }
});

mainTest('JOED-187: one damaged repetition keeps both 1440 px guards absolute until a fresh valid probe', async t => {
  const readings = [];
  const f = fixture({ readings });
  const capture = async (last = probeReadings.slice(-3)) => {
    readings.push(...probeReadings.slice(0, -3), ...last);
    const at = new Date(readings.length);
    const result = await captureReferenceProbe(f.page, runReferenceProbe, () => {}, () => at);
    assert.equal(f.page.calls, readings.length / 21);
    assert.equal(f.ticks, readings.length);
    assert.equal(f.connected.size, 0);
    if (result.probe) assert.equal(result.probeCapturedAt, at.toISOString());
    return result;
  };
  const guard = (kind, result) => attemptGuard(CI_GUARD, true, PROBE_CALIBRATION, '1440', kind, result, PROBE_CALIBRATION.source);
  const valid = await capture();
  assert.deepEqual(valid.probe, { layoutMedianMs: 18, jsMedianMs: 18, medianMs: 36, minMs: 18, maxMs: 36, reps: 7 });
  assert.equal(valid.probeMs, 36);
  for (const kind of ['board-live', 'results']) {
    const scaled = guard(kind, valid);
    const k = 36 / PROBE_CALIBRATION.quiet['1440'][kind].medianMs;
    assert.ok(k > 1);
    assert.equal(scaled.k, k);
    assert.deepEqual(scaled.limitMs, { patchMs: 40 * k, historyMs: 125 * k, taskMs: 125 * k });
  }

  // The sixth repetition ends at 536. A regression can leave all seven durations positive.
  for (const last of [
    [600, NaN, 636], [600, Infinity, 636], [600, 599, 636],
    [600, 600, 636], [600, 636, 636], [510, 528, 546],
  ]) {
    await t.test(`last timestamps ${last.join(', ')}`, async () => {
      const failed = await capture(last);
      assert.deepEqual(failed, { probe: null, probeMs: null, probeReason: 'Invalid reference probe clock' });
      for (const kind of ['board-live', 'results']) {
        const absolute = guard(kind, failed);
        assert.equal(absolute.k, 1);
        assert.match(absolute.ratioReason, /probe unavailable/);
        assert.deepEqual(absolute.limitMs, { patchMs: 40, historyMs: 125, taskMs: 125 });
      }
    });
  }

  const recovered = await capture([536, 536.25, 552.5]);
  assert.deepEqual(recovered.probe, { layoutMedianMs: 9, jsMedianMs: 16.25, medianMs: 18, minMs: 16.5, maxMs: 36, reps: 7 });
  assert.equal(recovered.probeMs, 18);
});

mainTest('JOED-186 L1/L2: capture waits for a neutral document and tolerates navigation, readiness and probe errors', async () => {
  for (const failure of [null, 'navigation', 'readiness', 'probe']) {
    const events = [];
    const result = { layoutMedianMs: 5, jsMedianMs: 7, medianMs: 12, minMs: 10, maxMs: 14, reps: 7 };
    const fail = stage => { if (failure === stage) throw new Error(`${stage}|\n${'x'.repeat(80)}`); };
    const page = { async s(method, params) {
      assert.equal(method, 'Page.navigate');
      assert.deepEqual(params, { url: 'about:blank' });
      events.push('navigation');
      fail('navigation');
    } };
    const captured = await captureReferenceProbe(page, async receivedPage => {
      assert.equal(receivedPage, page);
      events.push('probe');
      fail('probe');
      return result;
    }, async (receivedPage, expression) => {
      assert.equal(receivedPage, page);
      assert.equal(expression, "location.href === 'about:blank' && document.readyState === 'complete'");
      events.push('readiness');
      fail('readiness');
    }, () => { events.push('timestamp'); return new Date('2026-11-04T10:00:00.000Z'); });
    const stages = ['navigation', 'readiness', 'timestamp', 'probe'];
    assert.deepEqual(events, failure ? stages.slice(0, stages.indexOf(failure) + 1) : stages);
    if (failure) {
      assert.equal(captured.probe, null);
      assert.equal(captured.probeMs, null);
      assert.equal(captured.probeReason.length, 60);
      assert.doesNotMatch(captured.probeReason, /[|\r\n]/);
      assert.equal(probeCell(captured), `unavailable (${captured.probeReason})`);
    } else {
      assert.deepEqual(captured, { probe: result, probeMs: 12, probeCapturedAt: '2026-11-04T10:00:00.000Z' });
      assert.equal(probeCell(captured), '5.0 / 7.0');
    }
  }
});

mainTest('JOED-187: malformed probe results become unavailable inside capture, before tables or ratio decisions', async () => {
  const good = { layoutMedianMs: 5, jsMedianMs: 7, medianMs: 12, minMs: 10, maxMs: 14, reps: 7 };
  for (const field of Object.keys(good)) {
    for (const invalid of [undefined, null, '12', NaN, Infinity]) {
      const captured = await captureReferenceProbe({ async s() {} }, async () => ({ ...good, [field]: invalid }), async () => {});
      assert.equal(captured.probe, null, `${field}: ${invalid}`);
      assert.equal(captured.probeMs, null);
      assert.match(captured.probeReason, /finite numbers/);
      assert.match(probeCell(captured), /unavailable/);
    }
  }
});

mainTest('failed blank navigation skips the readiness timeout and cannot reuse a previous probe', async () => {
  const result = await captureReferenceProbe({ s: () => ({ errorText: 'navigation failed' }) }, assert.fail, assert.fail);
  assert.deepEqual(result, { probe: null, probeMs: null, probeReason: 'navigation failed' });
});

mainTest('unprintable probe failures and inherited samples cannot escape capture', async () => {
  const page = { s() {} };
  for (const reason of [Object.create(null), { get message() { throw Error('unreadable'); } }, Error(' |\n')]) {
    const result = await captureReferenceProbe(page, () => Promise.reject(reason), () => {});
    assert.deepEqual(result, { probe: null, probeMs: null, probeReason: 'probe failed' });
  }
  const sample = Object.create({ layoutMedianMs: 5, jsMedianMs: 7, medianMs: 12, minMs: 10, maxMs: 14, reps: 7 });
  const result = await captureReferenceProbe(page, () => sample, () => {});
  assert.equal(result.probe, null);
  assert.match(result.probeReason, /finite numbers/);
});

mainTest('missing or partial records cannot break the probe column or replace a full capture', async () => {
  for (const probe of [undefined, null, {}, { medianMs: 16 }, { layoutMedianMs: '5', jsMedianMs: 7 }]) {
    assert.equal(probeCell({ probe }), 'unavailable');
    const result = await captureReferenceProbe({ s() {} }, () => probe, () => {});
    assert.equal(result.probe, null);
    assert.equal(result.probeMs, null);
    assert.match(result.probeReason, /finite numbers/);
  }
  const medians = { layoutMedianMs: 5, jsMedianMs: 7, medianMs: 12 };
  const result = await captureReferenceProbe({ s() {} }, () => medians, () => {});
  assert.equal(result.probe, null);
  assert.match(result.probeReason, /finite numbers/);
});

mainTest('only seven positive and consistently ordered probe samples can scale CI limits', async () => {
  const good = { layoutMedianMs: 5, jsMedianMs: 7, medianMs: 12, minMs: 10, maxMs: 14, reps: 7 };
  for (const change of [{ reps: 6 }, { reps: 7.5 }, { minMs: 0 }, { minMs: 13 }, { maxMs: 11 },
    { layoutMedianMs: -1 }, { layoutMedianMs: 13 }, { jsMedianMs: 0 }, { jsMedianMs: 13 }]) {
    const result = await captureReferenceProbe({ s() {} }, () => ({ ...good, ...change }), () => {});
    assert.equal(result.probe, null, JSON.stringify(change));
    assert.equal(result.probeMs, null);
    assert.match(result.probeReason, /inconsistent sample/);
  }
});
