import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { functionalWaits, screenshot, setPointer, waitFor } from '../scripts/browser/shots.mjs';
import { readPreviewFiles, runPreviewCaptures } from '../scripts/browser/preview-pair.mjs';
import { SECTIONS, assertValueFree, capture, passed, restrictOrigin, serializeSummary } from '../scripts/preview-capture.mjs';
// Include Results report preflight in the browser scheduling checks.
import './browser-results-output.mjs';

function temporary(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'joed-capture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('scratch cleanup refuses replacements, joins concurrent removals and never removes an unowned path', async t => {
  const before = process.env.CI;
  t.after(() => { if (before === undefined) delete process.env.CI; else process.env.CI = before; });
  process.env.CI = 'true';
  const root = temporary(t), dir = scratch('profile-', root), original = join(root, 'original');
  const remove = () => discard(dir, 'profile', { strict: true });
  fs.renameSync(dir, original);
  fs.mkdirSync(dir);
  await assert.rejects(remove(), /directory changed/);
  fs.rmdirSync(dir);
  fs.symlinkSync(original, dir);
  await assert.rejects(remove(), /directory changed/);
  fs.unlinkSync(dir);
  fs.renameSync(original, dir);
  await Promise.all([remove(), remove()]);
  assert.deepEqual(fs.readdirSync(root), []);
  fs.mkdirSync(dir);
  await remove();
  await discard(root, 'unowned');
  assert.ok(fs.statSync(dir).isDirectory());
});

test('missing CPU information cannot silently skip preview cases', async () => {
  const seen = [];
  await runPreviewCaptures([1, 2, 3].map(id => async () => seen.push(id)), { cpus: NaN });
  assert.deepEqual(seen, [1, 2, 3]);
});

async function failedPreview(root, browser, args = []) {
  const outputs = ['proxy', 'actor'].map(name => join(root, name));
  for (const dir of outputs) fs.mkdirSync(dir, { mode: 0o700 });
  const group = process.platform !== 'win32';
  const child = spawn(process.execPath, [...args, 'scripts/preview-capture-ci.mjs', ...outputs], {
    detached: group, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CI: 'true', TMPDIR: root, BROWSER_PATH: browser },
  });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  // The runner starts its own capture processes. Kill the owned group on
  // timeout and wait for the output pipes to close before deleting its root.
  const timeout = setTimeout(() => {
    if (group) {
      try { process.kill(-child.pid, 'SIGKILL'); }
      catch (error) { if (error.code !== 'ESRCH') throw error; }
    } else child.kill('SIGKILL');
  }, 20000);
  try {
    const [code, signal] = await once(child, 'close');
    assert.equal(signal, null);
    assert.equal(code, 1, stderr);
    return { stdout, stderr, outputs };
  } finally { clearTimeout(timeout); }
}

describe('isolated preview failures', { concurrency: 2 }, () => {
  test('preview CI leaves room for the Chromium singleton socket and removes browser leftovers', async t => {
    const root = temporary(t), browser = join(root, 'browser');
    fs.writeFileSync(browser, `#!/bin/sh
echo "$TMPDIR" >> "$0.dirs"
: > "$TMPDIR/download-$$"
exit 1
`, { mode: 0o700 });
    await failedPreview(root, browser);
    assert.deepEqual(fs.readdirSync(root).sort(), ['actor', 'browser', 'browser.dirs', 'proxy']);
    for (const dir of fs.readFileSync(`${browser}.dirs`, 'utf8').trim().split('\n')) {
      assert.equal(dirname(dir), root);
      assert.ok(!fs.existsSync(dir));
      // Model agm2's 40-byte RUNNER_TEMP regardless of the test host's temp path.
      const socket = join('x'.repeat(40), basename(dir), 'org.chromium.Chromium.XXXXXX', 'SingletonSocket');
      assert.ok(Buffer.byteLength(socket) < 108, 'Chromium socket must fit Linux sun_path including the trailing NUL');
    }
  });

  test('preview CI drains temporary files even when browser launch and board cleanup both fail', async t => {
    const root = temporary(t);
    const preload = `
      import io from 'node:fs/promises';
      import { syncBuiltinESMExports } from 'node:module';
      import { basename } from 'node:path';
      const remove = io.rm;
      io.rm = async (dir, options) => {
        await remove(dir, options);
        if (basename(dir).startsWith('joed-p3-board-')) throw Error('board cleanup failed');
      };
      syncBuiltinESMExports();
    `;
    const run = await failedPreview(root, join(root, 'missing'), [
      '--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64'),
    ]);
    assert.match(run.stdout, /step=launch/);
    assert.match(run.stderr, /AssertionError/);
    assert.match(run.stderr, /board cleanup failed/);
    assert.deepEqual(fs.readdirSync(root).sort(), ['actor', 'proxy']);
    for (const dir of run.outputs) assert.ok(fs.readdirSync(dir).every(name => name === 'summary.json'));
  });
});

test('preview inventory rejects duplicate expectations and hard links', t => {
  const dir = temporary(t), file = join(dir, 'summary.json');
  fs.writeFileSync(file, '{}', { mode: 0o600 });
  fs.linkSync(file, join(dir, 'alias'));
  assert.throws(() => readPreviewFiles(dir, ['summary.json']), /missing or unexpected/);
  assert.throws(() => readPreviewFiles(dir, ['alias']), /linked capture file/);
});

test('projection indexes checks once in width order and rejects an empty or duplicate width list', () => {
  const widths = Array.from({ length: 64 }, (_, i) => 320 + i);
  let reads = 0;
  const checks = widths.map(width => ({ screen: 'desk', theme: 'dark', get width() { reads++; return width; },
    pageErrors: width, sections: [] })).reverse();
  const serialize = widths => serializeSummary({ widths, themes: ['dark'], screens: ['desk'] }, {}, checks);
  const summary = JSON.parse(serialize(widths));
  assert.deepEqual(summary.checks.map(c => c.pageErrors), widths);
  assert.equal(reads, widths.length);
  for (const invalid of [[], [390, 390], [319], [3841], [320, , 3840], [390.5], ['390']]) {
    assert.throws(() => serialize(invalid), /invalid summary width/);
  }
  assert.deepEqual(JSON.parse(serialize([320, 3840])).widths, [320, 3840]);
});

test('invalid programmatic preview requests fail before launch or any output write', async t => {
  const out = temporary(t);
  const options = { out, baseUrl: 'http://localhost/joe/', screens: ['desk'], themes: ['dark'], widths: [390] };
  let launches = 0;
  for (const invalid of [{ widths: [319] }, { themes: ['light,dark'] }, { screens: ['desk', 'desk'] }]) {
    await assert.rejects(capture({ ...options, ...invalid }, { launchBrowser() { launches++; } }), { exitCode: 2 });
  }
  assert.equal(launches, 0);
  assert.deepEqual(fs.readdirSync(out), []);
  assert.equal(passed({ permissionsValid: true, counts: { failingSections: 0 } }), false);
});

test('strict interception setup failure unregisters the request listener', async () => {
  const listeners = new Set(), failure = Error('cannot enable');
  const browser = { on: f => listeners.add(f), off: f => listeners.delete(f) };
  const page = { setFetch() { assert.equal(listeners.size, 1); throw failure; } };
  await assert.rejects(restrictOrigin(browser, page, 'http://localhost/joe/', {}), e => e === failure);
  assert.equal(listeners.size, 0);
});

test('missing, malformed and ambiguous preview evidence fails without exporting unknown values', () => {
  const options = { screens: ['results'], widths: [320], themes: ['dark'] };
  const health = { version: '26.12.24', schemaVersion: 'joedesk.contracts.v2' };
  const sections = SECTIONS.filter(s => s.screens.includes('results')).map(({ id }) =>
    ({ id, present: true, nonEmpty: false, allowedEmpty: true, states: ['not reported'] }));
  const check = { screen: 'results', width: 320, theme: 'dark', sections };
  const project = checks => {
    const text = serializeSummary(options, health, checks, { permissionsValid: true });
    assert.doesNotMatch(text, /PRIVATE/);
    const summary = JSON.parse(text);
    assertValueFree(summary);
    return summary;
  };
  assert.equal(passed(project([check])), true);
  for (const checks of [undefined, [null], [check, check], [{ ...check, sections: {} }],
    [{ ...check, sections: [null, ...sections.slice(1)] }], [{ ...check, sections: [...sections, sections[0]] }]]) {
    assert.equal(passed(project(checks)), false);
  }
  for (const invalid of [{ nonEmpty: undefined }, ...[null, 'fresh PRIVATE', {}, 1, [, 'fresh'], ['stale', 'PRIVATE']].map(states => ({ states }))]) {
    const summary = project([{ ...check, sections: [{ ...sections[0], ...invalid }, ...sections.slice(1)] }]);
    assert.equal(summary.counts.failingSections, 1);
    assert.equal(summary.checks[0].sections[0].ok, false);
    assert.equal(passed(summary), false);
  }
});

test('interception drains late requests and counts both synchronous and delayed reply failures', async () => {
  const first = Promise.withResolvers(), late = Promise.withResolvers();
  const counts = { interceptionErrors: 0 }, listeners = new Set();
  const browser = {
    on: fn => listeners.add(fn), off: fn => listeners.delete(fn),
    send(method, { requestId }) {
      if (requestId === 'throw') throw Error('detached');
      return requestId === 'first' ? first.promise : late.promise;
    },
  };
  const page = { owns: () => true, setFetch() {} };
  const url = 'http://localhost/joe/';
  const send = requestId => {
    for (const listener of listeners) listener({ method: 'Fetch.requestPaused', params: { requestId, request: { url } } });
  };
  const restriction = await restrictOrigin(browser, page, url, counts);
  send('throw');
  send('first');
  let done = false;
  const draining = restriction.drain().then(() => { done = true; });
  send('late');
  first.resolve();
  await setImmediate();
  assert.equal(done, false);
  late.reject(Error('closed'));
  await draining;
  restriction.dispose();
  assert.equal(counts.interceptionErrors, 2);
  assert.equal(listeners.size, 0);
});

test('permanent CDP errors stop readiness polling, a failed pointer reset is retried', async () => {
  for (const reason of ['Browser disconnected', 'Invalid browser pipe message', 'Runtime.evaluate: browser session detached']) {
    let calls = 0;
    const failure = Error(reason);
    await assert.rejects(waitFor({ evaluate() { calls++; throw failure; } }, 'ready', 0), e => e === failure);
    assert.equal(calls, 1);
  }
  let resets = 0;
  const page = { s(method) { if (method === 'Page.captureScreenshot' && ++resets === 1) throw Error('failed'); } };
  await setPointer(page, true);
  await assert.rejects(setPointer(page, false), /failed/);
  await setPointer(page, false);
  await setPointer(page, false);
  assert.equal(resets, 2);
});

const viewport = { width: 390, height: 844, mobile: true };

test('a failed paint waits for outstanding metrics before restoring, and never writes a PNG', async t => {
  const file = join(temporary(t), 'shot.png');
  const heights = [], resize = Promise.withResolvers();
  const page = {
    s(method, { height }) {
      assert.equal(method, 'Emulation.setDeviceMetricsOverride');
      heights.push(height);
      if (height === 1200) return resize.promise;
    },
    evaluate(source) {
      if (source.includes('scrollHeight')) return 1200;
      if (heights.length === 1) throw Error('paint failed');
    },
  };
  functionalWaits(page);
  const failed = assert.rejects(screenshot(page, viewport, file), /paint failed/);
  await setImmediate();
  assert.deepEqual(heights, [1200]);
  resize.resolve();
  await failed;
  assert.deepEqual(heights, [1200, 844]);
  assert.equal(fs.existsSync(file), false);
});

test('cropped shots reject invalid coordinates and empty replies before writing, and create missing parents', async t => {
  const file = join(temporary(t), 'nested', 'shot.png');
  const clip = { x: 0, y: 1, width: 2, height: 3, scale: 1 };
  let captures = 0, data = '';
  const page = { evaluate: () => clip, s() { captures++; return { data }; } };
  const capture = () => screenshot(page, viewport, file, { selector: '#positions' });
  for (const field of ['x', 'y', 'width', 'height']) {
    const saved = clip[field];
    clip[field] = NaN;
    await assert.rejects(capture(), /missing or empty/);
    clip[field] = saved;
  }
  assert.equal(captures, 0);
  await assert.rejects(capture(), /Empty screenshot/);
  assert.equal(fs.existsSync(file), false);
  for (data of ['AQID', 'BAUG']) {
    assert.deepEqual(await capture(), Buffer.from(data, 'base64'));
    assert.deepEqual(fs.readFileSync(file), Buffer.from(data, 'base64'));
  }
});
