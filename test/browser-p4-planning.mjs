import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { NOW, scenario } from '../scripts/browser/board.mjs';
import { createResultsFixtures, designResults, largeResults, openResultsBoard } from '../scripts/browser/results.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { createP4Views, parseResultsGateArgs, selectP4Views, summarizeP4Views } from '../scripts/results-gate-plan.mjs';
import { planZoneRuns, runResultsGate } from '../scripts/run-results-gate.mjs';

test('one validation covers all zone modes, with fresh validation on every new plan', () => {
  const zones = parseResultsGateArgs(['--full', 'Europe/Vienna', '--subset', 'UTC', 'America/New_York']);
  const views = createP4Views(['real-1']);
  let reads = 0;
  const tracked = views.map(v => ({ ...v, get coverage() { reads++; return v.coverage; } }));
  const options = { only: ['design', 'fixtures', 'budget'], deferBudget: true };
  selectP4Views(options, tracked);
  const oneValidation = reads;
  assert.ok(oneValidation >= views.length);
  reads = 0;
  const { plan, subset } = planZoneRuns(zones, tracked, options);
  assert.equal(reads, oneValidation);
  assert.deepEqual(subset, summarizeP4Views(selectP4Views({ zoneSubset: true }, views), views));
  for (const run of plan) {
    const selected = selectP4Views({ ...options, zoneSubset: run.mode === 'subset' }, views);
    assert.deepEqual(run.summary, summarizeP4Views(selected, views));
    assert.deepEqual(run.listing.split('\n').map(line => line.split('`')[1]), selected.map(v => v.name));
  }
  tracked.at(-1).checks = -1;
  assert.throws(() => planZoneRuns(zones, tracked, options), /Invalid check count/);
});

test('a thrown spawn error marks the failing zone and leaves later zones unstarted', async t => {
  const qaRoot = scratch('joed-p4-launch-');
  t.after(() => discard(qaRoot, 'Results gate launch test'));
  const errors = [], launched = [];
  t.mock.method(console, 'error', line => errors.push(line));
  const status = runResultsGate(['UTC', 'Europe/Vienna', 'America/New_York'], {
    qaRoot, spawn(command, args, options) {
      launched.push(options.env.TZ);
      if (launched.length === 2) throw new Error('spawn failed');
      return { status: 0 };
    },
  });
  assert.equal(status, 1);
  assert.deepEqual(launched, ['UTC', 'Europe/Vienna']);
  assert.match(errors.join('\n'), /Europe\/Vienna.*spawn failed/);
  const index = readFileSync(join(qaRoot, 'index.md'), 'utf8');
  assert.match(index, /UTC .*\| passed \|/);
  assert.match(index, /Europe\/Vienna .*\| failed \|/);
  assert.match(index, /America\/New_York .*\| not run \|/);
});

test('default boards and records are independent even when an edited board comes first', () => {
  const fixtures = createResultsFixtures();
  const first = fixtures.board();
  first.snapshot.desks[0].money.equity.amount = '1';
  first.history.points[0].desks.j.money.equity.amount = '2';
  const next = fixtures.board();
  assert.equal(next.snapshot.desks[0].money, next.history.points.at(-1).desks.j.money);
  assert.notEqual(next.snapshot.desks[0].money.equity.amount, '1');
  assert.notEqual(next.history.points[0].desks.j.money.equity.amount, '2');
  fixtures.record().trades[0].fx.rate = '0';
  assert.deepEqual(fixtures.record(), designResults(NOW, { history: next.history }));
});

test('Results overlaps pointer reset and origin lookup but waits for both before navigating', async () => {
  for (const sameBoard of [false, true]) {
    const pointer = Promise.withResolvers(), origin = Promise.withResolvers(), calls = [];
    const page = {
      s(method, params) {
        if (method === 'Input.dispatchMouseEvent') { calls.push('pointer'); return pointer.promise; }
        assert.equal(method, 'Page.navigate');
        calls.push(params.url);
        return { errorText: 'net::ERR_FAILED' };
      },
      evaluate(source) {
        assert.match(source, /location.origin/);
        calls.push('origin');
        return origin.promise;
      },
    };
    const opening = openResultsBoard(page, 'http://fixture/joe/', 'results');
    const [first, last] = sameBoard ? [pointer, origin] : [origin, pointer];
    first.resolve(sameBoard);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ['pointer', 'origin']);
    last.resolve(sameBoard);
    await assert.rejects(opening, /Page.navigate failed: net::ERR_FAILED/);
    assert.deepEqual(calls, ['pointer', 'origin', sameBoard ? 'about:blank' : 'http://fixture/joe/#results']);
  }
});

test('budget trades reuse session starts while retaining independent amounts, prices and FX', t => {
  const { history } = scenario();
  const base = designResults(NOW, { history });
  const clone = t.mock.method(globalThis, 'structuredClone');
  const count = 4 * base.trades.length;
  const record = largeResults(NOW, count, history);
  assert.ok(clone.mock.callCount() < base.trades.length);
  assert.equal(record.trades.length, count);
  for (const [i, trade] of record.trades.entries()) {
    const original = base.trades[i % base.trades.length];
    const day = record.days[Math.floor(i * record.days.length / count)];
    assert.equal(trade.closedAt.slice(0, 10), day.date);
    assert.equal(Date.parse(trade.closedAt) - Date.parse(trade.openedAt), 600000);
    assert.deepEqual(trade, { ...original, id: `rt-big-${i}`, openedAt: trade.openedAt,
      closedAt: trade.closedAt, fx: { ...original.fx, observedAt: trade.closedAt } });
    if (i < base.trades.length) continue;
    for (const [key, value] of Object.entries(trade)) {
      if (value && typeof value === 'object') assert.notEqual(value, record.trades[i - base.trades.length][key]);
    }
  }
});
