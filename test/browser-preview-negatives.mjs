import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { inspect, isDeepStrictEqual } from 'node:util';
import { runInNewContext } from 'node:vm';
import { assertPreviewNegative } from '../scripts/browser/preview-negative.mjs';
import { readPreviewFiles } from '../scripts/browser/preview-pair.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { assertValueFree, SECTIONS, serializeSummary } from '../scripts/preview-capture.mjs';

const blocked = { blockedRequests: 2 };
const errors = { pageErrors: 2, consoleErrors: 3 };
const absent = { present: false, nonEmpty: false, states: [] };
const removed = { sections: { kept: absent } };
const post = { actor: 'joedesk-qa', events: { writeBlocked: 2 } };
const cases = [
  ['network', { events: blocked }], ['worker', { events: blocked }],
  ['nestedWorker', { events: blocked }], ['redirect', { events: blocked }],
  ['errors', { events: errors }], ['empty', removed],
  ['post', post], ['workerPost', post], ['nestedWorkerPost', post],
];

function summary({ screens = ['positions'], widths = [390], themes = ['light'], actor = null,
  permissionsValid = true, events, totals, sections } = {}) {
  const health = { version: '26.12.29', schemaVersion: 'joedesk.contracts.v2' };
  const checks = screens.flatMap(screen => widths.flatMap(width => themes.map(theme => ({
    screen, width, theme, ...events,
    sections: SECTIONS.filter(s => s.screens.includes(screen)).map(({ id }) =>
      ({ id, present: true, nonEmpty: true, states: ['fresh'], ...sections?.[id] })),
  }))));
  const evidence = JSON.parse(serializeSummary({ screens, widths, themes, actor }, health, checks, { permissionsValid, ...totals }));
  assertValueFree(evidence);
  return evidence;
}

// Only evaluate the two groups of callbacks. Stand in for the capture process
// while exercising the runner's file reader and rejection checks.
function runner(t) {
  const dir = scratch('joed-preview-negative-test-', undefined, { removeOnDiscard: true });
  t.after(() => discard(dir, 'negative preview test'));
  // A one-pixel black RGB crop.
  writeFileSync(join(dir, 'positions-390-light.png'), Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC', 'base64'), { mode: 0o600 });
  const script = readFileSync(new URL('../scripts/preview-capture-ci.mjs', import.meta.url), 'utf8');
  const source = script.slice(script.indexOf('  const negatives ='), script.indexOf('  await runPreviewPair('));
  const requests = [];
  const callbacks = runInNewContext(`${source}\n[...checks, ...writeChecks]`, {
    assert, assertPreviewNegative, readPreviewFiles, foreign: 'http://127.0.0.1/', egress: 0, writes: 0,
    scratch: () => dir, scratchDirs: [], runProxy: async (_, args) => { requests.push([...args]); return 1; },
  });
  assert.equal(callbacks.length, cases.length);
  return async (name, evidence) => {
    writeFileSync(join(dir, 'summary.json'), JSON.stringify(evidence), { mode: 0o600 });
    const index = cases.findIndex(([key]) => key === name);
    const actor = cases[index][1].actor;
    const args = ['--screens', 'positions', '--widths', '390', '--themes', 'light'];
    if (actor) args.unshift('--actor', actor);
    try { await callbacks[index](() => {}); }
    finally { assert.ok(isDeepStrictEqual(requests.splice(0), [args]), 'unexpected negative capture request'); }
  };
}

test('preview runner checks the requested view, actor and failure on all nine exit-1 paths', async t => {
  const run = runner(t);
  for (const [name, options] of cases) {
    await run(name, summary(options));
    const actor = options.actor ? null : 'joedesk-qa';
    await assert.rejects(run(name, summary({ ...options, actor })), /actor/);
    await assert.rejects(run(name, summary({ ...options, permissionsValid: false })), /permissions/);
    await assert.rejects(run(name, summary({ ...options, totals: { checkErrors: 1 } })), /finish capture/);
    const events = options.events?.blockedRequests ? errors : blocked;
    await assert.rejects(run(name, summary({ actor: options.actor, events })), /blocked preview|both page and console|kept section/);
  }

  for (const [label, change] of [
    ['History', { screens: ['history'] }], ['1024px', { widths: [1024] }], ['dark', { themes: ['dark'] }],
    ['unexpected actor', { actor: 'joedesk-qa' }], ['invalid permissions', { permissionsValid: false }],
    ['extra width', { widths: [390, 1024] }], ['extra theme', { themes: ['light', 'dark'] }],
    ['extra screen', { screens: ['positions', 'history'] }],
  ]) {
    await t.test(`rejects a blocked request from the wrong capture (${label})`, async () => {
      await assert.rejects(run('network', summary({ events: blocked, ...change })), /requested view|actor|permissions/);
    });
  }
  await t.test('rejects a missing positions section with kept healthy', async () => {
    await assert.rejects(run('empty', summary({ sections: { positions: absent } })), /populated positions/);
  });
});

test('preview negatives accept late events and totals larger than the individual check', () => {
  assertPreviewNegative(summary({ totals: blocked }), 'blocked');
  assertPreviewNegative(summary({ events: { consoleErrors: 1 }, totals: errors }), 'errors');
  assertPreviewNegative(summary({ actor: post.actor, totals: post.events }), 'write');
});

test('preview negatives require each signal even if other events would reject the capture', () => {
  for (const events of [{}, { ...errors, ...post.events, interceptionErrors: 1 }]) {
    assert.throws(() => assertPreviewNegative(summary({ events }), 'blocked'), /blocked preview request/);
  }
  for (const events of [{}, { ...blocked, pageErrors: 1 }, { ...blocked, consoleErrors: 1 }]) {
    assert.throws(() => assertPreviewNegative(summary({ events }), 'errors'), /both page and console/);
  }
  for (const events of [{}, { ...blocked, ...errors }]) {
    assert.throws(() => assertPreviewNegative(summary({ actor: post.actor, events }), 'write'), /blocked preview write/);
  }
  assert.throws(() => assertPreviewNegative(summary({ events: { ...blocked, checkErrors: 1 } }), 'blocked'), /finish capture/);
  assert.throws(() => assertPreviewNegative(summary({ events: blocked }), 'unknown'), /Unknown negative/);
});

test('preview negatives distinguish removal from empty, invalid or unrelated section failures', () => {
  for (const sections of [{}, { kept: { nonEmpty: false } }, { kept: { invalidStates: 1 } },
    { kept: { ...absent, nonEmpty: true } }, { kept: { ...absent, states: ['fresh'] } },
    { kept: { ...absent, invalidStates: 1 } }, { kept: absent, positions: absent },
    { kept: absent, positions: { nonEmpty: false } }, { kept: absent, positions: { invalidStates: 1 } }]) {
    assert.throws(() => assertPreviewNegative(summary({ sections }), 'empty'), /kept section|populated positions/);
  }
  for (const [expected, options] of [['blocked', { events: blocked }], ['errors', { events: errors }], ['write', post]]) {
    assert.throws(() => assertPreviewNegative(summary({ ...options, ...removed }), expected), /section failure/);
  }
});

test('preview negatives reject missing, duplicate and mismatched checks and sections', () => {
  const evidence = summary({ events: blocked });
  const [check] = evidence.checks;
  const [positions, kept] = check.sections;
  for (const checks of [[], [check, check], [{ ...check, screen: 'history' }], [{ ...check, width: 1024 }],
    [{ ...check, theme: 'dark' }], [{ ...check, sections: [positions] }], [{ ...check, sections: [positions, positions] }],
    [{ ...check, sections: [positions, kept, kept] }], [{ ...check, sections: [kept, positions] }]]) {
    assert.throws(() => assertPreviewNegative({ ...evidence, checks }, 'blocked'), /Invalid negative preview summary/);
  }
});

test('preview negatives keep malformed evidence and valid but unexpected actor values out of diagnostics', () => {
  const sentinel = 'synthetic-private-sentinel';
  function expectRedacted(evidence, expected) {
    let failure;
    try { assertPreviewNegative(evidence, expected); } catch (error) { failure = error; }
    assert.ok(failure instanceof Error);
    assert.ok(!inspect(failure, { showHidden: true, depth: null }).includes(sentinel), 'captured value leaked');
  }
  expectRedacted(summary({ ...post, actor: sentinel }), 'write');
  const good = summary({ events: blocked });
  const [check] = good.checks;
  for (const evidence of [null, [], {}, summary({ events: blocked, actor: sentinel }),
    { ...good, [sentinel]: true }, { ...good, widths: [sentinel] }, { ...good, permissionsValid: sentinel },
    { ...good, counts: { ...good.counts, blockedRequests: sentinel } }, { ...good, checks: [null] },
    { ...good, checks: [{ ...check, sections: [{ id: sentinel }] }] }]) {
    expectRedacted(evidence, 'blocked');
  }
});
