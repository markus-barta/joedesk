import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createP4ViewRecorder, createP4Views, p4WorkerBatches, parseResultsGateArgs,
  selectP4Views, summarizeP4Views } from '../scripts/results-gate-plan.mjs';
import { planZoneRuns } from '../scripts/run-results-gate.mjs';

test('contract smoke starts every browser read with storage unavailable and waits for all four', async () => {
  const script = readFileSync(new URL('../scripts/smoke-contracts-browser.mjs', import.meta.url), 'utf8');
  const [, source] = script.match(/<script type="module">([\s\S]*?)<\/script>/);
  const paths = ['/contracts/accept.mjs', '/contracts/index.mjs', '/contracts/panel-state.mjs', '/fixtures/valid.json'];
  for (const invalid of [false, true]) {
    const window = {}, document = { body: { textContent: 'pending' } };
    const started = [], ready = Promise.withResolvers();
    const request = async path => {
      assert.throws(() => window.localStorage, /unavailable/);
      started.push(path);
      await ready.promise;
      const url = new URL('..' + path, import.meta.url);
      if (path.endsWith('.mjs')) return import(url);
      const samples = JSON.parse(readFileSync(url));
      if (invalid) samples.data.schema = 'old.v0';
      return { json: () => samples };
    };
    // Hold every request open. Serial imports would stall before the fixture fetch.
    const done = runInNewContext(`(async () => { ${source.replaceAll('import(', 'request(')} })()`, {
      window, document, structuredClone, request, fetch: request,
    });
    assert.deepEqual(started.sort(), paths);
    assert.equal(document.body.textContent, 'pending');
    ready.resolve();
    await done;
    assert.equal(document.body.textContent, invalid ? 'FAILED: data rejected in browser' : 'contract-browser-ok');
  }
});

test('zones share each mode inventory within a run, keeping focus and deferred budgets out of the static subset', () => {
  const zones = parseResultsGateArgs(['--full', 'UTC', 'Europe/Vienna', '--subset', 'America/New_York', 'Asia/Tokyo']);
  const all = createP4Views(['real-1', 'real-2']);
  const baseline = summarizeP4Views(selectP4Views({ zoneSubset: true }, all), all);
  for (const options of [{}, { deferBudget: true }, { only: ['fixtures', 'budget'] }]) {
    const { plan, subset } = planZoneRuns(zones, all, options);
    assert.deepEqual(subset, baseline);
    for (const i of [0, 2]) {
      const views = selectP4Views({ ...options, zoneSubset: i === 2 }, all);
      assert.deepEqual(plan[i].summary, summarizeP4Views(views, all));
      assert.equal(plan[i].summary, plan[i + 1].summary);
      assert.deepEqual(plan[i].listing.split('\n').map(line => line.split('`')[1]), views.map(v => v.name));
      assert.equal(plan[i].listing, plan[i + 1].listing);
      plan[i].status = 'failed';
      assert.equal(plan[i + 1].status, 'not run');
    }
    if (!options.only) assert.equal(plan[2].summary, subset);
  }
});

test('report rows reuse a read-only count snapshot until a new view or check arrives', () => {
  const recorder = createP4ViewRecorder([{ name: 'first', checks: 2 }, { name: 'gallery', checks: 0 }]);
  recorder.enter('first');
  recorder.record();
  const one = recorder.counts();
  assert.equal(recorder.counts(), one);
  assert.throws(() => { one.first = 2; }, TypeError);
  assert.ok(recorder.errors().length);
  recorder.enter('gallery');
  assert.deepEqual(recorder.counts(), { first: 1, gallery: 0 });
  recorder.enter('first');
  recorder.record();
  assert.deepEqual(recorder.counts(), { first: 2, gallery: 0 });
  assert.deepEqual(one, { first: 1 });
  assert.deepEqual(recorder.errors(), []);
});

test('full P4 balances the current group timings across both worker tiers', () => {
  // Local UTC seconds after fixture and navigation reuse, excluding the isolated budget.
  const seconds = { design: 47.0, fixtures: 17.8, states: 18.5, vienna: 5.5, cards: 3.7, r1: 20.2,
    'trade-amount': 8.1, 'phone-calendar': 5.6, ingress: 14.4, 'period-hint': 22.8, 'partial-days': 56.1, 'missing-days': 7.9 };
  const names = Object.keys(seconds);
  for (const cpus of [4, 6]) {
    const batches = p4WorkerBatches({ cpus, zoneSubset: false }, new Set(names));
    const parent = names.filter(name => !batches.flat().includes(name));
    const loads = [parent, ...batches].map(batch => batch.reduce((sum, name) => sum + seconds[name], 0));
    assert.equal(loads.length, cpus / 2);
    assert.ok(Math.max(...loads) - Math.min(...loads) < 2, `cpus=${cpus} seconds=${loads}`);
  }
});
