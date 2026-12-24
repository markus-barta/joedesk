import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext, runInNewContext } from 'node:vm';
import { runReferenceProbe, referenceProbeWorkload, captureReferenceProbe, probeCell } from '../scripts/browser/reference-probe.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { analyzeProbeCalibration } from '../scripts/probe-calibrate.mjs';

const referenceSource = readFileSync(new URL('../scripts/budget-reference.mjs', import.meta.url), 'utf8');
const referenceRun = `(async () => { ${referenceSource.slice(referenceSource.indexOf('const device ='))} })()`;

test('reference runner closes Chrome even on version failure and drains both boards after sequential measurements', async () => {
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

test('reference runner retains measurement and teardown failures together', async () => {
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

test('calibration validates and calculates the median and both extremes with one read per sample field', () => {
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
function fixture({ layoutError = false } = {}) {
  const created = [], roots = [], connected = new Set();
  let layouts = 0, ticks = 0;
  const layoutDurations = [9, 2, 7, 4, 6, 1, 3];
  const jsDurations = [1, 8, 2, 6, 3, 7, 4];
  const document = {
    documentElement: { append(host) { connected.add(host); } },
    createElement(tag) {
      const node = { tag, style: {}, children: [],
        append(child) { this.children.push(child); },
        attachShadow(options) {
          assert.deepEqual(JSON.parse(JSON.stringify(options)), { mode: 'closed' });
          const root = { children: [], append(child) { this.children.push(child); } };
          roots.push(root);
          return root;
        },
        getBoundingClientRect() {
          assert.equal(connected.size, 1, 'layout occurs on the connected synthetic DOM');
          layouts++;
          if (layoutError) throw new Error('layout failed');
          return { width: 1024, height: 6144 };
        },
        remove() { assert.equal(connected.delete(this), true); },
      };
      created.push(node);
      return node;
    },
  };
  const context = createContext({ document, performance: { now() {
    const tick = ticks++;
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
  const page = { calls: 0, async evaluate(source) { this.calls++; return runInContext(source, context); } };
  return { page, created, roots, connected, counts: () => ({ layouts, loops: loops() }) };
}

test('JOED-186 (a): serialized reference probe repeats exactly the same isolated DOM and CPU shape without public imports', async () => {
  const source = readFileSync(new URL('../scripts/browser/reference-probe.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bimport\s|public\/|__joedesk|Math\.random/);
  assert.doesNotMatch(referenceProbeWorkload.toString(), /Date\./);
  for (let run = 0; run < 2; run++) {
    const f = fixture();
    const result = await runReferenceProbe(f.page);
    assert.equal(f.page.calls, 1, 'warm-up and all seven timed repetitions use one evaluate');
    assert.deepEqual(JSON.parse(JSON.stringify(result)), { layoutMedianMs: 4, jsMedianMs: 4, medianMs: 9, minMs: 7, maxMs: 10, reps: 7 });
    assert.deepEqual(f.counts(), { layouts: 8, loops: 80000000 });
    assert.equal(f.connected.size, 0, 'no probe DOM survives');
    assert.equal(f.created.filter(n => n.tag === 'div').length, 8);
    assert.equal(f.created.filter(n => n.tag === 'style').length, 8);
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
});

test('JOED-186 (a): reference probe removes its DOM even when forced layout throws', async () => {
  const f = fixture({ layoutError: true });
  await assert.rejects(runReferenceProbe(f.page), /layout failed/);
  assert.equal(f.connected.size, 0);
});

test('JOED-186 L1/L2: capture waits for a neutral document and tolerates navigation, readiness and probe errors', async () => {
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

test('JOED-187: malformed probe results become unavailable inside capture, before tables or ratio decisions', async () => {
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

test('failed blank navigation skips the readiness timeout and cannot reuse a previous probe', async () => {
  const result = await captureReferenceProbe({ s: () => ({ errorText: 'navigation failed' }) }, assert.fail, assert.fail);
  assert.deepEqual(result, { probe: null, probeMs: null, probeReason: 'navigation failed' });
});

test('missing or partial records cannot break the probe column or replace a full capture', async () => {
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

test('only seven positive and consistently ordered probe samples can scale CI limits', async () => {
  const good = { layoutMedianMs: 5, jsMedianMs: 7, medianMs: 12, minMs: 10, maxMs: 14, reps: 7 };
  for (const change of [{ reps: 6 }, { reps: 7.5 }, { minMs: 0 }, { minMs: 13 }, { maxMs: 11 },
    { layoutMedianMs: -1 }, { layoutMedianMs: 13 }, { jsMedianMs: 0 }, { jsMedianMs: 13 }]) {
    const result = await captureReferenceProbe({ s() {} }, () => ({ ...good, ...change }), () => {});
    assert.equal(result.probe, null, JSON.stringify(change));
    assert.equal(result.probeMs, null);
    assert.match(result.probeReason, /inconsistent sample/);
  }
});
