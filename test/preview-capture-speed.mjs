import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { runPreviewCaptures } from '../scripts/browser/preview-pair.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { assertValueFree, capture, parseArgs } from '../scripts/preview-capture.mjs';

test('all nine injected captures run once, with two CPUs per browser and at most three browsers', async () => {
  for (const [cpus, limit] of [[1, 1], [3, 1], [4, 2], [5, 2], [6, 3], [64, 3]]) {
    let active = 0, peak = 0, output = '';
    const cases = Array.from({ length: 9 }, (_, i) => async write => {
      peak = Math.max(peak, ++active);
      write(`start ${i}\n`);
      await new Promise(resolve => setImmediate(resolve));
      write(`done ${i}\n`);
      active--;
    });
    await runPreviewCaptures(cases, { cpus, write: text => { output += text; } });
    assert.equal(peak, limit);
    assert.equal(active, 0);
    assert.equal(output, cases.map((_, i) => `start ${i}\ndone ${i}\n`).join(''));
  }
});

test('a failed batch joins every running browser, reports in case order and stops before the next batch', async () => {
  const events = [], first = new Error('first'), third = new Error('third');
  await assert.rejects(runPreviewCaptures([
    async write => {
      await new Promise(resolve => setImmediate(resolve));
      events.push('closed');
      write('one');
      throw first;
    },
    async write => { write('two'); },
    write => { write('three'); throw third; },
    () => events.push('unexpected fourth browser'),
  ], { cpus: 6, write: text => events.push(text) }), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [first, third]);
    return true;
  });
  assert.deepEqual(events, ['closed', 'one', 'two', 'three']);
});

test('CI keeps both paint frames, every health read and all full-page and clipped PNGs', async t => {
  const previous = process.env.CI;
  const dirs = [];
  t.after(async () => {
    if (previous === undefined) delete process.env.CI; else process.env.CI = previous;
    for (const dir of dirs) await discard(dir, 'preview speed test');
  });
  const { version } = JSON.parse(readFileSync(new URL('../release.json', import.meta.url)));
  const captures = [];
  for (const ci of ['false', 'true']) {
    process.env.CI = ci;
    const dir = scratch('joed-preview-speed-'); dirs.push(dir);
    const options = parseArgs(['--base-url', 'http://127.0.0.1:8080/joe/', '--out', dir]);
    const shots = [], waits = [];
    let mobile = false, reads = 0;
    const leaf = { textContent: 'synthetic', getAttribute: () => null };
    const document = { querySelector: () => ({ ...leaf, querySelectorAll: () => [leaf] }) };
    const browser = {
      on() {}, off() {}, close() {},
      async send(method, params) {
        if (method === 'Emulation.setTouchEmulationEnabled') mobile = params.enabled;
        if (method === 'Page.captureScreenshot') {
          if (params.clip?.width !== 1) shots.push(params); // Ignore the pointer reset.
          return { data: 'iVBORw0KGgo=' };
        }
        if (method !== 'Runtime.evaluate') return {};
        const source = params.expression;
        let value = true;
        if (source.includes('inspectSections(')) value = runInNewContext(source, { document });
        else if (source.includes('const response = await fetch')) {
          reads++;
          value = { version, schemaVersion: 'joedesk.contracts.v2' };
        } else if (source.includes('matchMedia')) value = mobile ? 'no hover, coarse' : 'hover, fine';
        else if (source.includes('scrollHeight')) value = 1400;
        else if (source.includes('getBoundingClientRect')) value = { x: 5, y: 10, width: 350, height: 300, scale: 1 };
        else if (source.includes('requestAnimationFrame')) {
          let frames = 0;
          await runInNewContext(source, {
            requestAnimationFrame(fn) { frames++; fn(); },
            setTimeout(fn, delay) { waits.push([frames, delay]); fn(); },
          });
        }
        return { result: { value } };
      },
    };
    assert.equal(await capture(options, { launchBrowser: async () => browser, log: () => {} }), 0);
    assert.equal(reads, 16);
    assert.ok(waits.length >= 16);
    assert.ok(waits.every(([frames, delay]) => frames === 2 && delay === (ci === 'true' ? 0 : 30)));
    assert.equal(shots.length, 16);
    assert.equal(shots.filter(s => s.clip).length, 4);
    assert.ok(shots.every(s => s.format === 'png' && s.optimizeForSpeed === (ci === 'true' ? true : undefined)));
    const summary = JSON.parse(readFileSync(join(dir, 'summary.json')));
    assertValueFree(summary);
    assert.equal(summary.checks.length, 16);
    assert.equal(summary.checks.flatMap(c => c.sections).length, 112);
    const names = summary.checks.map(c => `${c.screen}-${c.width}-${c.theme}.png`);
    assert.deepEqual(readdirSync(dir).sort(), [...names, 'summary.json'].sort());
    captures.push({ summary, settles: waits.length, clips: shots.map(s => s.clip) });
  }
  assert.deepEqual(captures[1], captures[0]);
});
