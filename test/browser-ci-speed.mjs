import assert from 'node:assert/strict';
import childProcess, { execFileSync, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { boardSweepErrors, createBoardSweepPlan } from '../scripts/board-sweep-plan.mjs';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { parallelWidths, runSignedOutWidths, widthPlan } from '../scripts/browser/signed-out-widths.mjs';
import { functionalWaits, waitFor } from '../scripts/browser/shots.mjs';
import { verifySettingsGroups, verifySettingsSweep } from '../scripts/settings-sweep-plan.mjs';
import { planSignedOutMatrix, shardSignedOutPlan, signedOutCaseTags } from '../scripts/signed-out-plan.mjs';
import { nativeAuthShapes, reasons, screens, widths } from './fixtures/signed-out-cases.mjs';
import './ci-release-verification.mjs';
// Package CI discovers the standalone P5 and report checks through this scheduling entry.
import './browser-p5-batching.mjs';
import './browser-p5-speed.mjs';
import './browser-check-rows.mjs';

const endpoints = ['state.json', 'history.json', 'history-continuity.json', 'results.json',
  'fleet-config.json', 'fleet-config/actions.json', 'board-settings.json', 'account-history.json'];
const matrix = mode => planSignedOutMatrix({ mode, widths, shapes: nativeAuthShapes, reasons, screens, endpoints });
const subset = matrix('subset');
const expectedTags = new Map(widths.map(width => [width, signedOutCaseTags(widthPlan(subset, width))]));
const tagsFor = width => expectedTags.get(width).slice();

test('only the two-width PR plan can fan out, with two CPUs per browser and no nested workers', () => {
  const full = matrix('full');
  assert.equal(parallelWidths(subset, 3), false);
  assert.equal(parallelWidths(subset, 4), true);
  assert.equal(parallelWidths(full, 32), false);
  assert.equal(parallelWidths(shardSignedOutPlan(full, 1, 4), 32), false);
  assert.throws(() => widthPlan(full, 390), /Invalid/);
  assert.throws(() => widthPlan(subset, 1024), /Invalid/);
  for (const view of subset.views) {
    const plan = widthPlan(subset, view.width);
    assert.equal(parallelWidths(plan, 32), false);
    assert.deepEqual(plan.views, [view]);
    assert.deepEqual([plan.matrixCases, plan.opaqueCases, plan.invariantCases, plan.caseCount], [260, 40, 40, 340]);
    for (const screen of screens) assert.deepEqual(view.invariant.filter(sample => sample.screen === screen)
      .map(sample => sample.shape), nativeAuthShapes);
  }
  assert.deepEqual(widths.flatMap(tagsFor), signedOutCaseTags(subset));
});

test('both widths start together, finish in either order and report every case exactly once', async () => {
  const started = [], phone = Promise.withResolvers();
  const result = runSignedOutWidths(subset, width => {
    started.push(width);
    return width === 390 ? phone.promise : tagsFor(width);
  });
  assert.deepEqual(started, [390, 1440]);
  phone.resolve(tagsFor(390));
  assert.equal(await result, 680);
  for (const mutate of [tags => tags.slice(1), tags => tags.toReversed(), tags => tags.with(1, tags[0]), () => tagsFor(1440)]) {
    await assert.rejects(runSignedOutWidths(subset, width => width === 390 ? mutate(tagsFor(width)) : tagsFor(width)),
      /incomplete or reordered/);
  }
});

test('a failed width still waits for the other browser to close before reporting failure', async () => {
  const events = [];
  await assert.rejects(runSignedOutWidths(subset, async width => {
    if (width === 390) throw new Error('phone failed');
    await new Promise(resolve => setImmediate(resolve));
    events.push('desktop closed');
    return tagsFor(width);
  }), /phone failed/);
  assert.deepEqual(events, ['desktop closed']);
});

test('functional readiness polls promptly after navigation, then backs off and keeps the original deadline', async t => {
  let now = 0, readyAt = 155;
  const delays = [];
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => { delays.push(ms); now += ms; callback(); });
  const page = { evaluate: () => now >= readyAt };
  functionalWaits(page);
  await waitFor(page, 'ready');
  assert.ok(now >= readyAt && now - readyAt < 16);
  readyAt = Infinity;
  await assert.rejects(waitFor(page, 'still loading', 1000), /timed out waiting/);
  assert.ok(now >= 1155 && now <= 1270);
  assert.equal(delays.at(-1), 100);
  functionalWaits(page, false);
  delays.length = 0;
  readyAt = now + 155;
  await waitFor(page, 'ready');
  assert.deepEqual(delays, [100, 100], 'budget and preview cadence');
});

test('Board sweep keeps repeated queries, rejects mixed dynamic calls and identifies the first divergent round', () => {
  const css = '@media (max-width: 480px) {} @media (max-width: 480px) {}';
  const calls = "matchMedia('(max-width: 480px)'); matchMedia ( `(min-width: 810.5px)` )";
  const plan = javascript => createBoardSweepPlan({ compact: 480, css, javascript: [javascript], mode: 'subset' });
  assert.throws(() => plan(calls + '; matchMedia(query)'), /Unsupported dynamic/);
  assert.throws(() => plan(`matchMedia('(min-width: ${'9'.repeat(320)}px)')`), /Unsupported viewport/);
  const sweep = plan(calls);
  assert.deepEqual(sweep.breakpoints, [480, 810.5]);
  const rounds = sweep.variants.flatMap(v => v.widths.map(w => `${v.theme}/${v.wide}/${v.screen}/${w}`));
  const errors = observed => boardSweepErrors(sweep, { checks: sweep.checks, screenshots: sweep.screenshots, rounds: observed });
  assert.deepEqual(errors(rounds), []);
  assert.match(errors(rounds.with(1, rounds[0]))[0], /round 2: expected light\/false\/desk\/370, observed light\/false\/desk\/360/);
  assert.match(errors(rounds.slice(0, -1))[0], /expected dark\/true\/settings\/1440, observed missing/);
  assert.match(errors([...rounds, rounds[0]])[0], /unexpected light\/false\/desk\/360/);
});

test('P5 rejects a missing group, duplicate entry and repeated width even at the same count', () => {
  const cli = readFileSync(new URL('../scripts/browser-p5.mjs', import.meta.url), 'utf8');
  const groups = [...cli.matchAll(/if \(run\('([^']+)'\)\)/g)].map(match => match[1]);
  verifySettingsGroups([], 1, [groups]);
  assert.throws(() => verifySettingsGroups([], 1, [groups.filter(name => name !== 'sweep')]), /missing group sweep/);
  assert.throws(() => verifySettingsGroups([], 1, [groups.with(-1, 'design')]), /duplicate group design/);
  const rounds = ['light', 'dark'].flatMap(theme => ['normal', 'wide'].flatMap(font =>
    ['system', 'settings'].flatMap(screen => Array.from({ length: 106 }, (_, i) => `${theme}/${font}/${screen}/${390 + 10 * i}`))));
  assert.throws(() => verifySettingsSweep({ rounds: rounds.with(1, rounds[0]) }), /round 2 expected light\/normal\/system\/400/);
});

test('direct removal verifies that the owned path disappeared before releasing it', async t => {
  const dir = scratch('joed-cleanup-', undefined, { removeOnDiscard: true });
  const cleanup = () => discard(dir, 'temporary directory', { strict: true });
  t.after(cleanup);
  const removal = t.mock.method(fsPromises, 'rm', async () => {});
  syncBuiltinESMExports();
  try {
    await assert.rejects(cleanup(), /still present after cleanup/);
    assert.ok(existsSync(dir));
  } finally {
    removal.mock.restore();
    syncBuiltinESMExports();
  }
  await cleanup();
  assert.equal(existsSync(dir), false);
});

test('a timed-out Trash helper drains once, preserves strict failures and leaves cleanup retryable', async t => {
  const root = scratch('joed-cleanup-', undefined, { removeOnDiscard: true });
  t.after(() => discard(root, 'cleanup test'));
  const dir = scratch('profile-', root), helper = new EventEmitter();
  const { CI } = process.env;
  const spawn = t.mock.method(childProcess, 'spawn', () => helper);
  const log = t.mock.method(console, 'error', () => {});
  syncBuiltinESMExports();
  try {
    process.env.CI = 'false';
    const loose = discard(dir, 'temporary profile');
    const strict = assert.rejects(discard(dir, 'private profile', { strict: true }), /profile cleanup failed/);
    assert.equal(spawn.mock.callCount(), 1);
    assert.deepEqual(spawn.mock.calls[0].arguments, ['trash', [dir], { stdio: 'ignore', timeout: 10000, killSignal: 'SIGKILL' }]);
    helper.emit('close', null, 'SIGKILL');
    await Promise.all([loose, strict]);
    assert.equal(log.mock.callCount(), 1);
    assert.ok(existsSync(dir));
    process.env.CI = 'true';
    await discard(dir, 'private profile', { strict: true });
    assert.equal(existsSync(dir), false);
    assert.equal(spawn.mock.callCount(), 1);
  } finally {
    spawn.mock.restore();
    syncBuiltinESMExports();
    if (CI === undefined) delete process.env.CI; else process.env.CI = CI;
  }
});

function lockFixture(t) {
  const dir = scratch('joed-lock-guard-', undefined, { removeOnDiscard: true });
  t.after(() => discard(dir, 'browser lock guard'));
  const lock = join(dir, 'lock'), wrapper = join(dir, 'wrapper.sh'), summary = join(dir, 'summary');
  const source = readFileSync(new URL('../scripts/with-browser-lock.sh', import.meta.url), 'utf8');
  const local = source.replace('lock_path=/run/joedesk-browser/browser.lock', 'lock_path="$TEST_LOCK"');
  assert.notEqual(local, source);
  writeFileSync(wrapper, local);
  function run(flock) {
    writeFileSync(join(dir, 'flock'), '#!/bin/sh\nset -e\n' + flock, { mode: 0o700 });
    const result = spawnSync('bash', [wrapper, '--shared', '-c', 'echo PHASE_STARTED'], {
      encoding: 'utf8', timeout: 5000, env: { ...process.env, RUNNER_ENVIRONMENT: 'self-hosted',
        TEST_LOCK: lock, GITHUB_STEP_SUMMARY: summary, PATH: dir + ':' + process.env.PATH },
    });
    assert.ifError(result.error);
    assert.doesNotMatch(result.stdout + result.stderr, /PHASE_STARTED|UNLOCKED/);
    return result;
  }
  return { lock, summary, run };
}

test('browser lock refuses a FIFO or symlink before waiting and detects a replacement while queued', t => {
  const { lock, summary, run } = lockFixture(t);
  const replaced = run('mv "$TEST_LOCK" "$TEST_LOCK.old"\necho replacement > "$TEST_LOCK"');
  assert.equal(replaced.status, 1, replaced.stderr);
  assert.match(readFileSync(summary, 'utf8'), /Lock file changed while waiting/);
  assert.equal(readFileSync(lock, 'utf8'), 'replacement\n');
  const fifo = lockFixture(t);
  execFileSync('mkfifo', [fifo.lock]);
  const link = lockFixture(t);
  symlinkSync(lock, link.lock);
  for (const fixture of [fifo, link]) {
    const result = fixture.run('exit 0');
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Expected a regular lock file/);
  }
});

test('loss of the step summary during cancellation preserves the signal status and reaps flock', t => {
  const { lock, run } = lockFixture(t);
  const result = run(`echo "$$" > "$TEST_LOCK.pid"
    mv "$GITHUB_STEP_SUMMARY" "$GITHUB_STEP_SUMMARY.old"
    mkdir "$GITHUB_STEP_SUMMARY"
    kill -HUP "$PPID"
    exec sleep 10`);
  assert.equal(result.status, 129, result.stderr);
  assert.match(result.stderr, /acquisition failed.*exit 129.*no browser phases started/);
  assert.throws(() => process.kill(Number(readFileSync(lock + '.pid', 'utf8')), 0), { code: 'ESRCH' });
});
