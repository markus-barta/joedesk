import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { boardSweepErrors, boardSweepTable, createBoardSweepPlan } from '../scripts/board-sweep-plan.mjs';

const directory = new URL('../public/joe/', import.meta.url);
const source = name => readFileSync(new URL(name, directory), 'utf8');
const css = source('app.css');
const javascript = readdirSync(directory).filter(name => name.endsWith('.js')).map(source);
const screens = ['desk', 'results', 'history', 'settings'];

// P3 looks up each view in runner order. It never uses the plan's totals or
// iterates the variant array to decide which screens to visit.
function observe({ variants }) {
  const rounds = [];
  let checks = 1;
  for (const theme of ['light', 'dark']) for (const wide of [false, true]) {
    for (const screen of screens) {
      const view = variants.find(v => v.theme === theme && v.wide === wide && v.screen === screen);
      for (const width of view.widths) rounds.push(`${theme}/${wide}/${screen}/${width}`);
      checks += screen === 'desk' ? 10 : 8;
    }
  }
  return { checks, screenshots: 6, rounds };
}

const grid = Array.from({ length: 109 }, (_, i) => 360 + 10 * i);
const boundaries = [360, 372, 382, 392, 470, 480, 490, 690, 691, 700, 701, 710, 711,
  890, 900, 910, 950, 960, 970, 1024, 1090, 1100, 1110, 1170, 1171, 1180, 1181, 1190, 1191, 1440];

function checkInventory(plan, breakpoints, boundaryWidths) {
  const { mode } = plan;
  const fullWidths = [...new Set([...grid, ...boundaryWidths])].sort((a, b) => a - b);
  const variants = [['light', false], ['light', true], ['dark', false], ['dark', true]].flatMap(([theme, wide]) =>
    screens.map(screen => ({ theme, wide, screen,
      widths: mode === 'full' ? fullWidths : theme === 'light' ? grid : boundaryWidths })));
  const rounds = mode === 'full' ? 16 * fullWidths.length : 8 * (grid.length + boundaryWidths.length);
  assert.deepEqual(plan, { mode, gridWidths: grid, fullWidths, boundaryWidths, breakpoints, variants,
    checks: 137, screenshots: 6, rounds });
  assert.deepEqual(boardSweepErrors(plan, observe(plan)), []);
}

for (const mode of ['full', 'subset']) {
  const original = createBoardSweepPlan({ mode, compact: 480, css, javascript });
  const clean = observe(original);
  const total = mode === 'full' ? 1904 : 1112;
  const shared = mode === 'full' ? 16 : 8;

  test(`Board sweep ${mode} retains the real inventory and report on ordinary copies`, () => {
    assert.equal(clean.rounds.length, total);
    const coverage = mode === 'full'
      ? [`Light: ${total / 16} widths: the 109-width 360–1440 px grid in 10 px steps ∪ the boundary widths below.`,
        'Dark: the same grid ∪ boundary widths.']
      : ['Light: 109 widths, 360–1440 px in 10 px steps.', `Dark: ${boundaries.length} boundary widths only.`];
    for (const plan of [original, structuredClone(original), JSON.parse(JSON.stringify(original))]) {
      checkInventory(plan, [382, 480, 700, 701, 900, 960, 1100, 1180, 1181], boundaries);
      for (const ran of [true, false]) {
        const table = boardSweepTable(plan, ran);
        assert.equal(table, boardSweepTable(original, ran));
        assert.deepEqual(table.split('\n').slice(2, 6), [
          `Plan: **${mode}**; ${ran ? 'executed' : 'not selected (JOED_P3_ONLY)'}. Both fonts and all four screens.`,
          ...coverage, `Boundary widths (${boundaries.length}): ${boundaries.join(', ')} px.`,
        ]);
        assert.ok(table.includes(`Expected sweep: 137 checks, 6 screenshots, ${total} resize/measure rounds.`));
      }
    }
  });

  test(`Board sweep ${mode} protects all generated lists and views from mutation`, () => {
    for (const part of [original, original.breakpoints, original.gridWidths, original.fullWidths,
      original.boundaryWidths, original.variants, ...original.variants, ...original.variants.map(v => v.widths)]) {
      assert.ok(Object.isFrozen(part));
    }
    assert.throws(() => original.variants[0].widths.pop(), TypeError);
  });

  test(`Board sweep ${mode} accepts future fractional boundaries and clips both ends`, () => {
    const future = createBoardSweepPlan({ mode, compact: 480,
      css: '@media (max-width: 480px) {} @media (min-width: 360.5px) {} @media (max-width: 731.25px) {}',
      javascript: ["matchMedia('(max-width: 351.5px)')", "matchMedia('(min-width: 1439.75px)')"] });
    checkInventory(structuredClone(future), [351.5, 360.5, 480, 731.25, 1439.75],
      [360, 361, 362, 370, 371, 470, 480, 490, 721, 722, 731, 732, 741, 742, 1024, 1429, 1430, 1439, 1440]);
  });

  for (const [damage, lost, change] of [
    ['701 missing from dark wide History', 1, view => { view.widths = view.widths.filter(w => w !== 701); }],
    ['701 missing across shared views', shared, view => view.widths.splice(view.widths.indexOf(701), 1)],
    ['701 missing with recomputed rounds', shared, (view, plan) => {
      view.widths.splice(view.widths.indexOf(701), 1);
      plan.rounds = plan.variants.reduce((n, v) => n + v.widths.length, 0);
    }],
    ['700 duplicated in place of 701', 0, view => { view.widths[view.widths.indexOf(701)] = 700; }],
    ['700 and 701 swapped', 0, view => view.widths.splice(view.widths.indexOf(700), 2, 701, 700)],
    ['a light grid point missing', shared, (_, plan) => {
      const { widths } = plan.variants[0];
      widths.splice(widths.indexOf(680), 1);
    }],
  ]) {
    test(`Board sweep ${mode} rejects matching plan and observations with ${damage}`, () => {
      const plan = structuredClone(original);
      change(plan.variants.find(v => v.theme === 'dark' && v.wide && v.screen === 'history'), plan);
      const actual = observe(plan);
      assert.equal(actual.rounds.length, total - lost);
      const i = clean.rounds.findIndex((key, index) => key !== actual.rounds[index]);
      assert.notEqual(i, -1);
      const errors = boardSweepErrors(plan, actual);
      const detail = `${total}-round plan (observed ${actual.rounds.length}); round ${i + 1}: expected ${clean.rounds[i]}, observed ${actual.rounds[i]}`;
      assert.ok(errors.some(error => error.includes(detail)), `${detail} — got ${JSON.stringify(errors)}`);
      assert.ok(boardSweepErrors(plan, clean).length, 'damaged plan alone must also fail');
    });
  }

  test(`Board sweep ${mode} validates view order and uniqueness even when lookups still succeed`, () => {
    for (const change of [views => views.reverse(), views => views.push({ ...views[0] })]) {
      const plan = structuredClone(original);
      change(plan.variants);
      const actual = observe(plan);
      assert.deepEqual(actual, clean);
      assert.ok(boardSweepErrors(plan, actual).length);
    }
    const plan = structuredClone(original);
    plan.variants[1] = { ...plan.variants[0] };
    assert.ok(boardSweepErrors(plan, clean).length);
  });

  test(`Board sweep ${mode} rejects malformed copies even when the observed keys are unchanged`, () => {
    for (const fields of [{ mode: 'other' }, { mode: mode === 'full' ? 'subset' : 'full' },
      { breakpoints: null }, { breakpoints: [...original.breakpoints, NaN] },
      { breakpoints: [...original.breakpoints].reverse() }, { variants: null }]) {
      assert.ok(boardSweepErrors({ ...original, ...fields }, clean).length);
    }
    const plan = structuredClone(original);
    const view = plan.variants.at(-1);
    view.widths = ['360', ...view.widths.slice(1)];
    assert.deepEqual(observe(plan), clean);
    assert.ok(boardSweepErrors(plan, clean).length);
    view.widths = null;
    assert.ok(boardSweepErrors(plan, clean).length);
  });

  test(`Board sweep ${mode} checks detached inventories and totals independently`, () => {
    for (const field of ['gridWidths', 'boundaryWidths', 'fullWidths', 'breakpoints']) {
      const plan = structuredClone(original);
      plan[field] = plan[field].slice(1);
      assert.ok(boardSweepErrors(plan, observe(plan)).length, field);
    }
    for (const field of ['checks', 'screenshots', 'rounds']) {
      const plan = structuredClone(original);
      plan[field]--;
      assert.ok(boardSweepErrors(plan, clean).length, field);
      if (field !== 'rounds') {
        const errors = boardSweepErrors(plan, { ...clean, [field]: plan[field] });
        assert.ok(errors.some(error => error.includes(`expected ${clean[field]} ${field}; observed ${plan[field]}`)), field);
      }
    }
  });

  test(`Board sweep ${mode} rejects isolated observation damage and collects independent errors`, () => {
    const plan = structuredClone(original);
    assert.equal(boardSweepErrors(plan, null).length, 3);
    assert.equal(boardSweepErrors(plan, { checks: 136, screenshots: 5, rounds: {} }).length, 3);
    const rounds = clean.rounds;
    for (const changed of [rounds.slice(1), [...rounds, rounds[0]], [rounds[1], rounds[0], ...rounds.slice(2)]]) {
      const errors = boardSweepErrors(plan, { ...clean, rounds: changed });
      assert.equal(errors.length, 1);
      assert.match(errors[0], /width\/theme\/font\/screen execution differs/);
    }
    for (const field of ['checks', 'screenshots']) for (const delta of [-1, 1]) {
      assert.equal(boardSweepErrors(plan, { ...clean, [field]: clean[field] + delta }).length, 1);
    }
  });
}
