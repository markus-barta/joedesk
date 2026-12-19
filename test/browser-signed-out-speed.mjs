import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

// Exercise the real check and its injected capture code with controlled
// documents. Count work at the CDP boundary instead of timing a CI host.
const script = readFileSync(new URL('../scripts/browser/signed-out-pages.mjs', import.meta.url), 'utf8');
const driver = script.slice(script.indexOf('  // A case reads the whole body'), script.indexOf('  const prepareWidth ='));

async function runCase(fault) {
  const bodies = [], settlements = [], checks = [], tags = [];
  let tab, refreshes = 0;
  function load(source, generation) {
    const document = {
      dom: `document ${generation}`, marked: false,
      querySelectorAll() {
        if (fault === 'late mutation') document.dom += ' changed';
        return [];
      },
    };
    const window = {
      __pageGeneration: generation, __boardTime: 0, __boardIntervals: new Map(),
      __joedesk: { renders: 0, refresh() { document.marked = true; } },
      __probeTimers: new Map([[1, () => load(source, generation + (fault === 'double reload' ? 2 : 1))]]),
    };
    tab = { document, window, location: {}, setTimeout: fn => fn() };
    runInNewContext(source, tab);
  }
  const page = {
    s(method, { source }) {
      assert.equal(method, 'Page.addScriptToEvaluateOnNewDocument');
      load(source, 1);
    },
    evaluate(expression) {
      const result = structuredClone(runInNewContext(expression, tab));
      if (result && Object.hasOwn(result, 'dom')) bodies.push(result.dom);
      return result;
    },
  };
  const context = {
    assert, page, tags, only: 'state.json',
    retainedDocument: document => ({ dom: document.dom, marked: document.marked }),
    waitFor() {}, interact() {}, frozenVisuals() {},
    assertSignedOutPage(after, before, tag) {
      assert.deepEqual(after, { ...before, marked: true });
      checks.push(tag);
    },
    settle() { settlements.push(tab.window.__pageGeneration); },
    refresh() {
      refreshes++;
      if (tab.window.__pageGeneration === 1) return;
      if (fault === 'still marked') tab.document.marked = true;
      if (fault !== 'no render') tab.window.__joedesk.renders++;
    },
  };
  const capture = await runInNewContext(`(async () => {
    let checked = 0, expired = false, fail503 = false, stage = '';
    const failures = [];
    page.errors = [];
    ${driver}
    await check('settings', 'case');
    return capture;
  })()`, context);
  return { bodies, settlements, refreshes, checks, tags, capture };
}

test('one case retains every frozen comparison and probe, without duplicate snapshots or post-render waits', async () => {
  const { bodies, settlements, refreshes, checks, tags, capture } = await runCase();
  assert.deepEqual(tags, ['case']);
  assert.deepEqual(checks, ['case', 'case/interactions', 'case/503 and paused timers']);
  assert.equal(refreshes, 5);
  assert.deepEqual(settlements, [1, 1, 1], 'screen, paused timers and successful reads on the frozen page');
  assert.deepEqual(bodies, ['document 1', null, null, null, null]);
  assert.equal((await capture()).dom, 'document 2');
  assert.equal(bodies.at(-1), 'document 2', 'reading the recovery mark must not prime the next body comparison');
});

test('a late DOM change, extra reload, stale mark or stalled render still fails recovery', async () => {
  await assert.rejects(runCase('late mutation'), /leave the old page frozen/);
  await assert.rejects(runCase('double reload'), /exactly one fresh page load/);
  await assert.rejects(runCase('still marked'), /authenticated responses recover/);
  await assert.rejects(runCase('no render'), /recovery resumes renders/);
});
