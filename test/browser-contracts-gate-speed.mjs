import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { Script } from 'node:vm';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { createP4ViewRecorder, createP4Views, p4WorkerBatches, parseResultsGateArgs,
  selectP4Views, summarizeP4Views } from '../scripts/results-gate-plan.mjs';
import { planZoneRuns } from '../scripts/run-results-gate.mjs';
import { resolve } from './browser-contract-loader.mjs';

test('only exact browser contract entries from UI parents map to the Node package', () => {
  const parentURL = new URL('../public/joe/transport.js', import.meta.url).href;
  function check(parent, specifier, expected = specifier) {
    const context = { parentURL: parent };
    const resolution = { url: expected };
    let calls = 0;
    const result = resolve(specifier, context, (next, received) => {
      calls++;
      assert.equal(next, expected, specifier);
      assert.strictEqual(received, context);
      return resolution;
    });
    assert.equal(calls, 1, specifier);
    assert.strictEqual(result, resolution);
  }
  for (const name of ['index.mjs', 'read.mjs', 'schema-validator.mjs']) {
    const relative = `./contracts/${name}`;
    const browser = new URL(relative, parentURL).href;
    const mapped = new URL(`../contracts/${name}`, import.meta.url).href;
    check(parentURL, relative, mapped);
    check(parentURL, browser, mapped);
    check(new URL('./nested/view.js', parentURL).href, `../contracts/${name}`, mapped);
    for (const specifier of [`contracts/${name}`, `./other/${name}`, `./contracts/other-${name}`,
      `${relative}?different`, `${relative}#other`, `${browser}?v=1`, `${browser}#fragment`]) {
      check(parentURL, specifier);
    }
    check(import.meta.url, browser);
    check(new URL('../joe-other/view.js', parentURL).href, browser);
    check(undefined, browser);
  }
  check(parentURL, './contracts/accept.mjs');
  check(parentURL, './contracts/manifest.json');
  check(parentURL, './board-settings.js');
});

test('contract smoke starts every browser read with storage unavailable and waits for all four', async () => {
  const script = readFileSync(new URL('../scripts/smoke-contracts-browser.mjs', import.meta.url), 'utf8');
  const [, source] = script.match(/<script type="module">([\s\S]*?)<\/script>/);
  const smoke = new Script(`(async () => { ${source.replaceAll('import(', 'request(')} })()`);
  const fixture = readFileSync(new URL('../fixtures/valid.json', import.meta.url), 'utf8');
  const paths = ['/contracts/accept.mjs', '/contracts/index.mjs', '/contracts/panel-state.mjs', '/fixtures/valid.json'];
  for (const [scenario, outcome] of [
    ['valid', 'contract-browser-ok'],
    ['invalid', 'FAILED: data rejected in browser'],
    ['missing', 'FAILED: fixture does not cover every contract'],
    ['extra', 'FAILED: fixture does not cover every contract'],
    ['http error', 'FAILED: fixture request failed'],
  ]) {
    const window = {}, document = { body: { textContent: 'pending' } };
    const started = [], ready = Promise.withResolvers();
    const request = async (path, options) => {
      assert.throws(() => window.localStorage, /unavailable/);
      started.push(path);
      await ready.promise;
      const url = new URL('..' + path, import.meta.url);
      if (path.endsWith('.mjs')) return import(url);
      assert.equal(options.redirect, 'error');
      const samples = JSON.parse(fixture);
      if (scenario === 'invalid') samples.data.schema = 'old.v0';
      if (scenario === 'missing') delete samples.history;
      if (scenario === 'extra') samples.extra = samples.history;
      return { ok: scenario !== 'http error', json: () => samples };
    };
    // Hold every request open. Serial imports would stall before the fixture fetch.
    const done = smoke.runInNewContext({
      window, document, structuredClone, request, fetch: request,
    });
    assert.deepEqual(started.sort(), paths);
    assert.equal(document.body.textContent, 'pending');
    ready.resolve();
    await done;
    assert.equal(document.body.textContent, outcome);
  }
});

function pipeBrowser(t) {
  const dir = scratch('joed-contract-smoke-', undefined, { removeOnDiscard: true });
  t.after(() => discard(dir, 'contract browser CLI fixture'));
  const browser = join(dir, 'browser');
  // Answer the real DevTools pipe so the CLI must wait for process exit after a good DOM.
  writeFileSync(browser, `#!/usr/bin/env node
const { Socket } = require('node:net');
const { writeSync } = require('node:fs');
let partial = '';
new Socket({ fd: 3 }).setEncoding('utf8').on('data', chunk => {
  const frames = (partial + chunk).split('\\0');
  partial = frames.pop();
  for (const frame of frames) {
    const { id, method, params } = JSON.parse(frame);
    if (method === 'Browser.close') process.exit(Number(process.env.EXIT_CODE));
    if (method === 'Runtime.evaluate' && process.env.DOM === 'broken') {
      writeSync(4, JSON.stringify({ id }) + '\\0');
      continue;
    }
    const result = method === 'Runtime.evaluate'
      ? { result: { value: params.expression === 'document.body.outerHTML' ? process.env.DOM : true } }
      : { targetId: 'target', sessionId: 'session' };
    writeSync(4, JSON.stringify({ id, result }) + '\\0');
  }
});
`, { mode: 0o700 });
  return { dir, browser };
}

describe('contract smoke requires both the exact DOM and a clean browser exit, then removes its profile', { concurrency: 4 }, () => {
  const valid = '<body>contract-browser-ok</body>';
  for (const [name, DOM, EXIT_CODE, expected] of [
    ['valid', valid, '0', 0], ['abnormal exit', valid, '7', 1], ['extra DOM', valid + 'junk', '0', 1], ['missing result', 'broken', '0', 1],
  ]) {
    test(name, async t => {
      const { dir, browser } = pipeBrowser(t);
      const child = spawn(process.execPath, ['scripts/smoke-contracts-browser.mjs'], {
        timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, CI: 'true', TMPDIR: dir, BROWSER_PATH: browser, DOM, EXIT_CODE },
      });
      let stdout = '', stderr = '';
      child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
      child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
      const [status, signal] = await once(child, 'close');
      assert.equal(child.killed, false, 'contract browser CLI exceeded its deadline');
      assert.equal(signal, null);
      assert.equal(status, expected, stderr);
      if (expected) assert.equal(stdout, '');
      else assert.match(stdout, /^contract-browser-ok:/);
      if (EXIT_CODE === '7') assert.match(stderr, /Browser exited 7/);
      if (DOM === 'broken') assert.match(stderr, /Invalid browser pipe message/);
      if (DOM === valid + 'junk') assert.match(stderr, /AssertionError/);
      assert.deepEqual(readdirSync(dir), ['browser']);
    });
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
