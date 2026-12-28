import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext, Script } from 'node:vm';
import { accountHeroChecks } from '../scripts/browser/account-hero.mjs';
import { accountScenario, largeScenario, NOW, preflightSnapshot, scenario } from '../scripts/browser/board.mjs';
import { fixedBoardWidths, readSweepLayout, withDocumentScript } from '../scripts/browser/board-run.mjs';
import { clickDeskDisclosures } from '../scripts/browser/desk-disclosures.mjs';
import { captureHeaderCrop } from '../scripts/browser/header-crop.mjs';
import { readHistoryState } from '../scripts/browser/history-controls.mjs';
import { mixedDesksOk } from '../scripts/browser/phase-b.mjs';
import { switchSetSnapshot } from '../scripts/browser/settings-fixtures.mjs';
import { afterStableLayout } from '../scripts/browser/settled-layout.mjs';
import { functionalWaits, MOUSE, runBoth, THEMES, TOUCH } from '../scripts/browser/shots.mjs';
import { parseBoardSweepArgs, createBoardSweepPlan, boardSweepErrors, boardSweepTable } from '../scripts/board-sweep-plan.mjs';

const p3 = readFileSync(new URL('../scripts/browser-p3.mjs', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/joe/app.css', import.meta.url), 'utf8');
const javascript = readdirSync(new URL('../public/joe/', import.meta.url)).filter(n => n.endsWith('.js'))
  .map(n => readFileSync(new URL(`../public/joe/${n}`, import.meta.url), 'utf8'));
const compact = Number(/const COMPACT = (\d+);/.exec(p3)[1]);
const plans = new Map();
function plan(mode) {
  if (!plans.has(mode)) plans.set(mode, createBoardSweepPlan({ mode, css, javascript, compact }));
  return structuredClone(plans.get(mode));
}
const keys = p => p.variants.flatMap(v => v.widths.map(width => `${v.theme}/${v.wide}/${v.screen}/${width}`));

test('Board sweep: CLI defaults to full and rejects ambiguous or unknown plans before browser startup', () => {
  assert.equal(parseBoardSweepArgs([]), 'full');
  assert.equal(parseBoardSweepArgs(['--full']), 'full');
  assert.equal(parseBoardSweepArgs(['--subset']), 'subset');
  for (const args of [['--ful'], ['--subset', '--full'], ['--subset', 'extra'], ['push']]) {
    assert.throws(() => parseBoardSweepArgs(args), /use --full or --subset/);
  }
  const parse = p3.indexOf('parseBoardSweepArgs(process.argv.slice(2))');
  assert.ok(parse >= 0 && parse < p3.indexOf('mkdirSync(QA_DIR'));
});

test('Board sweep rejects malformed sources and cannot silently omit an escaped breakpoint', () => {
  const options = { compact: 480, css: '@media (max-width: 480px) {}', javascript: [] };
  for (const javascript of [null, "matchMedia('(min-width: 731px)')", [undefined], [{}]]) {
    assert.throws(() => createBoardSweepPlan({ ...options, javascript }), /JavaScript source/);
  }
  for (const compact of [359, 1441, NaN, '480']) {
    assert.throws(() => createBoardSweepPlan({ ...options, compact, css: `@media (max-width: ${compact}px) {}` }), /COMPACT/);
  }
  assert.throws(() => createBoardSweepPlan({ ...options,
    javascript: [String.raw`matchMedia('(min-wid\x74h: 731px)')`] }), /Unsupported dynamic/);
});

test('Board sweep: full adds code-derived boundaries in both themes/fonts; every PR round is covered on main', () => {
  const full = plan('full'), subset = plan('subset');
  assert.deepEqual(subset.breakpoints, [382, 480, 700, 701, 900, 960, 1100, 1180, 1181]);
  assert.deepEqual(subset.boundaryWidths, [360, 372, 382, 392, 470, 480, 490, 690, 691, 700, 701, 710, 711,
    890, 900, 910, 950, 960, 970, 1024, 1090, 1100, 1110, 1170, 1171, 1180, 1181, 1190, 1191, 1440]);
  assert.equal(subset.variants.length, 16);
  assert.equal(full.gridWidths.length, 109);
  assert.ok(full.gridWidths.every((w, i) => w === 360 + i * 10));
  assert.deepEqual(full.fullWidths, [...new Set([...full.gridWidths, ...full.boundaryWidths])].sort((a, b) => a - b));
  assert.equal(full.fullWidths.length, 119);
  assert.ok(full.variants.every(v => v.widths === full.fullWidths));
  assert.ok(subset.variants.filter(v => v.theme === 'light').every(v => v.widths === subset.gridWidths));
  assert.ok(subset.variants.filter(v => v.theme === 'dark').every(v => v.widths === subset.boundaryWidths));
  const fullKeys = new Set(keys(full));
  assert.ok(keys(subset).every(key => fullKeys.has(key)), 'every PR theme/font/screen/width runs on main');
  for (const p of [full, subset]) {
    assert.equal(p.checks, 137);
    assert.equal(p.screenshots, 6);
    assert.ok(p.boundaryWidths.every(w => w >= 360 && w <= 1440));
  }
  assert.equal(full.rounds, 1904);
  assert.equal(subset.rounds, 1112);
  const future = createBoardSweepPlan({ mode: 'subset', compact, css: `${css}\n@media (max-width: 1230px) { .x { color: red; } }`,
    javascript: [...javascript, "matchMedia('(max-width: 810px)')"] });
  for (const w of [800, 810, 820, 1220, 1230, 1240]) {
    assert.ok(future.boundaryWidths.includes(w), `new breakpoint: ${w}`);
    assert.ok(future.fullWidths.includes(w), `new full-plan boundary: ${w}`);
  }
  assert.ok(!subset.breakpoints.includes(339.98), 'container width is not a viewport width');
  for (const query of ['(max-width: 60em)', '(width <= 800px)']) {
    assert.throws(() => createBoardSweepPlan({ css: `${css}\n@media ${query} { .x {} }`, javascript, compact }), /Unsupported viewport/);
  }
  assert.throws(() => createBoardSweepPlan({ css, javascript: [...javascript, 'matchMedia(dynamicQuery)'], compact }), /Unsupported dynamic/);
  assert.throws(() => createBoardSweepPlan({ css, javascript, compact: 1234 }), /COMPACT must match/);
});

test('Board sweep: repeated and reordered sources give identical plans, including optional calls', () => {
  const styles = ['@media (max-width: 700px) {}', '@media (min-width: 360.5px) {}'];
  const scripts = ["window.matchMedia?.('(max-width: 1439.5px)')", "matchMedia('(min-width: 800px)')"];
  for (const mode of ['full', 'subset']) {
    const make = (rules, javascript) => createBoardSweepPlan({ compact: 700, mode, css: rules.join('\n'), javascript });
    const expected = make(styles, scripts);
    assert.deepEqual(expected.breakpoints, [360.5, 700, 800, 1439.5]);
    assert.deepEqual(expected.boundaryWidths, [360, 361, 370, 371, 690, 700, 710, 790, 800, 810, 1024, 1429, 1430, 1439, 1440]);
    const actual = make([styles[1], ...styles], [scripts[1], ...scripts, scripts[0]]);
    assert.deepEqual(actual, expected);
    assert.deepEqual(keys(actual), keys(expected));
    assert.equal(boardSweepTable(actual, true), boardSweepTable(expected, true));
    assert.deepEqual(make(styles, [scripts[0], "mediaQuery('(min-width: 800px)')"]), expected);
    assert.throws(() => make(styles, [...scripts, 'matchMedia?.(dynamicQuery)']), /Unsupported dynamic/);
    assert.throws(() => make(styles, [...scripts, 'mediaQuery(dynamicQuery)']), /Unsupported dynamic/);
  }
});

test('Board sweep: actual-count reconciliation rejects missing/extra checks, captures and resize variants in both plans', () => {
  for (const mode of ['full', 'subset']) {
    const p = plan(mode), counts = { checks: p.checks, screenshots: p.screenshots, rounds: keys(p) };
    assert.deepEqual(boardSweepErrors(p, counts), []);
    assert.equal(boardSweepErrors(p, null).length, 3);
    for (const rounds of [undefined, null, { ...counts.rounds, length: p.rounds }]) {
      assert.match(boardSweepErrors(p, { ...counts, rounds }).join(), /missing or invalid resize rounds/);
    }
    for (const field of ['checks', 'screenshots']) for (const delta of [-1, 1]) {
      assert.equal(boardSweepErrors(p, { ...counts, [field]: counts[field] + delta }).length, 1);
    }
    for (const rounds of [counts.rounds.slice(1), [...counts.rounds, counts.rounds[0]],
      [counts.rounds[1], counts.rounds[0], ...counts.rounds.slice(2)]]) {
      assert.match(boardSweepErrors(p, { ...counts, rounds }).join(), /width\/theme\/font\/screen execution differs/);
    }
    assert.match(boardSweepTable(p, true), new RegExp(`Plan: \\*\\*${mode}\\*\\*; executed`));
    assert.match(boardSweepTable(p, false), /not selected/);
    assert.match(boardSweepTable(p, true), new RegExp(`Expected sweep: 137 checks, 6 screenshots, ${p.rounds} resize/measure rounds`));
    assert.match(boardSweepTable(p, true), /Boundary widths \(30\): 360, 372, 382, 392, 470/);
    assert.match(boardSweepTable(p, true), mode === 'full' ? /Light: 119 widths: the 109-width .* ∪ the boundary widths below/ : /Light: 109 widths, 360–1440 px in 10 px steps/);
  }
});

// Execute the real sweep block with synthetic CDP/audit replies. This proves
// loop selection, stable check identities, six captures and count wiring;
// no browser, server, clock delay or artifact directory is needed.
async function executeSweep(mode) {
  const sweepPlan = plan(mode), results = [], shots = [], sweepErrors = [], observed = [];
  let viewport, theme, font = '', screen = 'desk';
  const loads = [], refreshes = [], probes = new Map();
  const browser = {
    document: {
      documentElement: { dataset: {}, style: {
        setProperty: (_, value) => { font = value; }, getPropertyValue: () => font,
      } },
      fonts: { ready: Promise.resolve() },
      body: { get dataset() { return { screen: screen === 'history' ? 'results' : screen }; } },
      getElementById: id => ({ hidden: id === 'resultsSummary' ? screen === 'history' : screen !== 'history' }),
      querySelectorAll: () => [],
    },
    matchMedia: () => ({ matches: theme === 'dark' }),
    window: { __joedesk: { refresh: kind => refreshes.push(kind) } },
    __audit: { sweep(limit, light) {
      assert.equal(limit, compact);
      assert.equal(Boolean(light), screen === 'desk');
      observed.push(`${theme}/${Boolean(font)}/${screen}/${viewport.width}`);
      return { scroll: viewport.width, inner: viewport.width, past: [], header: [], nav: true, targets: [], icons: [], overlaps: [], labels: [], cards: [] };
    } },
  };
  const context = { sweepPlan, results, shots, sweepErrors, sweepRan: false, COMPACT: compact,
    THEMES, WIDE_FONT: 'wide', VIEWPORTS: [{ width: 1440 }], NOW: 'fixture', HEALTH_LINES: ['a', 'b', 'c', 'd'],
    boardSweepErrors, run: name => name === 'sweep', scenario: () => ({ snapshot: {}, history: {} }), at: () => 'fixture',
    fmt: { age: () => 'fixture' }, newBoard: async () => ({ setNow() {}, push: async () => ({ status: 200 }), url: 'fixture' }),
    configure: async (_, v, t) => { viewport = v; theme = t; },
    load: async (_, __, s) => { screen = s; font = ''; loads.push([viewport.width, theme, screen]); },
    go: async (_, s) => { screen = s; }, runBoth, readSweepLayout, clickDeskDisclosures,
    settle: async (_, action) => { if (action) await runInNewContext(`(async () => { ${action} })()`, browser); },
    TOUCH: 'touch', MOUSE: 'mouse',
    pointerMedia: async () => viewport.width <= 700 ? 'touch' : 'mouse',
    page: { evaluate: async source => {
      if (!source.includes('__audit.sweep(')) return; // staged final screenshot
      if (!probes.has(source)) probes.set(source, runInNewContext(`() => ${source}`, browser));
      return probes.get(source)();
    } },
    check: (ac, name, ok) => results.push({ ac, name, ok }),
    shot: async (_, __, name) => shots.push(name),
  };
  const start = p3.indexOf("  if (run('sweep')) {");
  const block = p3.slice(start, p3.indexOf("  if (run('history')) {", start));
  await runInNewContext(`(async () => { ${block} })()`, context);
  assert.equal(context.sweepRan, true);
  assert.equal(results.length, sweepPlan.checks);
  assert.ok(results.every(r => r.ok));
  assert.ok(results.some(r => r.name === 'sweep light desk: no horizontal page scroll at any of 109 widths from 360 to 1440 px'), 'retain the existing grid-based check name');
  assert.equal(shots.length, sweepPlan.screenshots);
  assert.deepEqual(loads, [[1440, 'light', 'desk'], [490, 'light', 'desk'], [600, 'dark', 'settings'],
    [820, 'light', 'desk'], [880, 'dark', 'history'], [1120, 'light', 'desk'], [490, 'light', 'desk']]);
  assert.deepEqual(refreshes, ['state', 'state', 'state']);
  assert.deepEqual(sweepErrors, []);
  assert.deepEqual(observed, keys(sweepPlan));
  return { results, shots };
}

test('Board sweep: executable full/subset loops reconcile and retain identical checks and screenshots', async () => {
  assert.deepEqual(await executeSweep('subset'), await executeSweep('full'));
});

test('one-point switch sets pass ingress while history grids require valid counts and outage bounds', () => {
  const data = switchSetSnapshot();
  assert.equal(preflightSnapshot('data', data, undefined, data.generatedAt).status, 200);
  assert.throws(() => scenario(NOW, { outage: [] }), /fixture outage/);
  for (const count of [0, -1, 1.5, '2', NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => largeScenario(NOW, count), /point count/);
  }
  assert.equal(largeScenario(NOW, 3).history.points.length, 3);
});

test('account closes follow Vienna calendar dates across short and long days near midnight', () => {
  for (const [now, expected] of [
    ['2026-03-29T22:15:00.000Z', ['2026-03-27', '2026-03-28', '2026-03-29']],
    ['2026-10-25T22:45:00.000Z', ['2026-10-22', '2026-10-23', '2026-10-24']],
  ]) {
    const { daily } = accountScenario(now, { closeDays: 4 });
    assert.deepEqual(daily.days.map(row => row.day), expected);
  }
});

function accountDrawings(step = 0) {
  // The design board's rounded minute, rolling day/month and two record starts.
  const end = Date.parse('2026-10-14T17:43:00Z'), month = Date.parse('2026-09-14T17:43:00Z');
  const short = Date.parse('2026-10-11T17:41:22Z'), daily = Date.parse('2026-09-05T20:00:00Z');
  const [initial, ...readings] = [
    ['1M', month], ['1D', Date.parse('2026-10-13T17:43:00Z')], ['5D', short], ['1M', month],
    ['6M', daily], ['YTD', daily], ['1Y', daily], ['All', daily], ['1M', month],
  ].map(([r, start], i) => {
    const source = r === '1D' || r === '5D' ? 'short' : 'daily';
    const advance = (i + 1) * step;
    const x0 = r === '1D' || r === '1M' ? start + advance : start;
    return { r, state: { range: r, pressed: [r], source, x0, x1: end + advance, gaps: r === '5D' ? 1 : 0 } };
  });
  return { initial: initial.state, readings };
}

// Feed the two real JOED-156 checks the initial state and ordered readings.
// Stop at the second verdict, before any tooltip or gesture input.
async function accountVerdicts({ initial, readings }) {
  const replies = [{ ...initial, hero: {}, desks: {}, others: [], chip: '1M', change: '+€1,00+1,00%1M',
    now: true, points: 30, pointer: {}, sub: '' }, true, { width: 900 }, readings];
  const verdicts = {}, done = Error('reached the range check');
  await assert.rejects(accountHeroChecks({
    viewport: {}, snapshot: { brokerAccount: { equity: { amount: '1.00' } } },
    page: { evaluate: () => replies.shift() }, rects: () => [], moves: () => [],
    check(ac, name, ok, detail) {
      if (ac !== 'JOED-156') return;
      if (name.includes('1M shows the daily closes')) verdicts.initial = { ok, detail };
      if (name.includes('1D and 5D draw')) {
        verdicts.ranges = { ok, detail };
        throw done;
      }
    },
  }), error => error === done);
  return verdicts;
}

test('JOED-156 accepts shared record starts and independently advancing minute ends', async () => {
  for (const step of [0, 60000]) {
    const { initial, ranges } = await accountVerdicts(accountDrawings(step));
    assert.equal(initial.ok, true);
    assert.equal(ranges.ok, true);
  }
});

test('JOED-156 rejects a shared daily start that skips the first close', async () => {
  const drawings = accountDrawings();
  for (const { r, state } of drawings.readings) {
    if (['6M', 'YTD', '1Y', 'All'].includes(r)) state.x0 += 864e5;
  }
  const { ranges } = await accountVerdicts(drawings);
  assert.equal(ranges.ok, false);
  assert.deepEqual(ranges.detail.map(w => w.visit), [3, 4, 5, 6]);
});

test('JOED-156 rejects each substituted start, including a bad first 1M followed by a correct return', async () => {
  for (const [visit, from] of [['initial', 'All'], [0, '5D'], [1, '1D'], [2, 'All'], [3, '1M'],
    [4, '1M'], [5, '1M'], [6, '1M'], [7, 'YTD']]) {
    const drawings = accountDrawings();
    const state = visit === 'initial' ? drawings.initial : drawings.readings[visit].state;
    const expected = { x0: state.x0, x1: state.x1 };
    state.x0 = drawings.readings.find(({ r }) => r === from).state.x0;
    const { initial, ranges } = await accountVerdicts(drawings);
    const label = `visit ${visit} ${state.range} using ${from}`;
    assert.equal(initial.ok, visit !== 'initial', label);
    assert.equal(ranges.ok, visit === 'initial', label);
    const failure = visit === 'initial' ? initial.detail : ranges.detail[0];
    assert.equal(failure.visit, visit, label);
    assert.equal(failure.range, state.range, label);
    assert.deepEqual(failure.expected, expected, label);
    assert.deepEqual(failure.observed, state, label);
  }
});

test('JOED-156 requires the 5D clamp and gap, the 1D tolerance and valid ordered bounds', async () => {
  const { initial, readings } = accountDrawings(60000);
  const changed = async (i, patch) => {
    const state = { ...readings[i].state, ...patch };
    return (await accountVerdicts({ initial, readings: readings.with(i, { ...readings[i], state }) })).ranges.ok;
  };
  assert.equal(await changed(0, { x0: readings[0].state.x0 + 1000 }), true);
  assert.equal(await changed(0, { x0: readings[0].state.x0 + 1001 }), false);
  assert.equal(await changed(1, { gaps: 0 }), false);
  assert.equal(await changed(1, { x0: readings[1].state.x1 - 5 * 864e5 }), false);
  for (const patch of [{ x0: null }, { x0: NaN }, { x1: Infinity }, { x1: readings[2].state.x0 },
    { x0: String(readings[2].state.x0) }, { x0: readings.at(-1).state.x0 }]) {
    assert.equal(await changed(2, patch), false);
  }
  assert.equal(await changed(6, { x1: readings[6].state.x0 + 1 }), false);
  const swapped = readings.with(3, readings[4]).with(4, readings[3]);
  assert.equal((await accountVerdicts({ initial, readings: swapped })).ranges.ok, false);
});

test('a missing mixed desk cannot satisfy the check for an omitted inline warning', () => {
  const name = 'Today: not exact · start-of-day value missing';
  const seen = { j: 'desk ledger not reconciled', joel: '+€5,00', joeDay: { name, title: name },
    joeStatus: null, joeBars: 'Last sessions' };
  assert.equal(mixedDesksOk(seen), false);
  assert.equal(mixedDesksOk({ ...seen, joe: 'Joe' }), true);
  assert.equal(mixedDesksOk({ ...seen, joe: 'Joe', joel: null }), false);
});

test('fixed boards paint during resize, drain both failures and reload after a mutated viewport or failed resize', async () => {
  let loads = 0, pointer = MOUSE, pending;
  const events = [], paint = Error('paint'), metrics = Error('metrics');
  const page = {
    s(method, params) {
      if (method === 'Emulation.setTouchEmulationEnabled') pointer = params.enabled ? TOUCH : MOUSE;
      if (method === 'Emulation.setDeviceMetricsOverride') return pending?.promise;
    },
    evaluate(source) {
      if (source.includes('matchMedia')) return pointer;
      return runInNewContext(source, {
        innerWidth: 1024, innerHeight: 900, devicePixelRatio: 1,
        document: { fonts: { get ready() { events.push('fonts'); return Promise.resolve(); } } },
        requestAnimationFrame(fn) { events.push('frame'); fn(); },
        setTimeout() { throw paint; },
      });
    },
  };
  functionalWaits(page);
  const show = fixedBoardWidths(page, 'light', () => loads++);
  const viewport = { width: 390, height: 900, mobile: true };
  await show(viewport);
  Object.assign(viewport, { width: 1440, mobile: false });
  assert.equal(await show(viewport), false);
  pending = Promise.withResolvers();
  const retry = show({ ...viewport, width: 1024 });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['fonts', 'frame', 'frame']);
  pending.reject(metrics);
  await assert.rejects(retry, { errors: [metrics, paint] });
  pending = null;
  assert.equal(await show(viewport), false);
  assert.equal(loads, 3);
});

test('document script cleanup retains a falsy fixture rejection alongside the removal error', async () => {
  const cleanup = Error('remove');
  const page = { s(method) {
    if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'fixture' };
    throw cleanup;
  } };
  await assert.rejects(withDocumentScript(page, '', () => Promise.reject(null)), { errors: [null, cleanup] });
});

test('Board CI: only PRs choose subset; main pushes and workflow_dispatch choose full', () => {
  const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const modeBlock = /^          board_mode=.+\n[\s\S]*?(?=^          JOED_QA_DIR=.*node scripts\/browser-p3\.mjs "\$board_mode")/m.exec(workflow)?.[0];
  assert.ok(modeBlock, 'the Board phase must pass the selected mode');
  for (const event of ['pull_request', 'push', 'workflow_dispatch']) {
    const result = spawnSync('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c',
      `${modeBlock}\nprintf '%s' "$board_mode"`], {
      encoding: 'utf8', env: { GITHUB_EVENT_NAME: event }, timeout: 5000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(parseBoardSweepArgs([result.stdout]), event === 'pull_request' ? 'subset' : 'full');
  }
});

test('a concurrent header crop cannot capture or clean up another shot on the same page', async () => {
  const events = [], cleanup = Error('cleanup failed');
  let fail = true;
  const page = { evaluate(source) {
    if (source.includes('?.remove()')) {
      events.push('remove');
      if (fail) throw cleanup;
    } else events.push('mount');
  } };
  await assert.rejects(captureHeaderCrop(page, {}, async () => {
    await assert.rejects(captureHeaderCrop(page, {}, assert.fail), /already in progress/);
    assert.deepEqual(events, ['mount']);
    return Promise.reject(null);
  }), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [null, cleanup]);
    return true;
  });
  fail = false;
  await captureHeaderCrop(page, {}, () => events.push('capture'));
  assert.deepEqual(events, ['mount', 'remove', 'mount', 'capture', 'remove']);
});

test('invalid header geometry fails before cloning and still attempts cleanup', async () => {
  for (const width of [0, -1, Infinity, NaN, '390']) {
    let cleanups = 0;
    const live = { getBoundingClientRect: () => ({ left: 0, width }), cloneNode: assert.fail };
    const document = { querySelector: selector => selector === 'header.top' ? live : { remove() { cleanups++; } } };
    const page = { evaluate: source => runInNewContext(source, { document }) };
    await assert.rejects(captureHeaderCrop(page, {}, assert.fail), /invalid header.top geometry/);
    assert.equal(cleanups, 1);
  }
});

const auditScript = new Script(readFileSync(new URL('../scripts/browser/audit.js', import.meta.url), 'utf8'));
function pageAudit(context = {}) {
  const window = {};
  auditScript.runInNewContext({ window, ...context });
  return window.__audit;
}

test('a targeted header clamp reads only that label, even with an identical visible prefix elsewhere', () => {
  let boxes = 0, scans = 0;
  class Element {
    isConnected = true;
    dataset = { clamp: '1' };
    innerText = 'x'.repeat(60) + ' suffix';
    title = this.innerText;
    matches() { return false; }
    closest() { return this; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    getBoundingClientRect() { boxes++; return { width: 30, height: 16, bottom: 16 }; }
  }
  const other = new Element(), health = new Element();
  health.title = 'short';
  const audit = pageAudit({ Element, document: {
    querySelectorAll() { scans++; return [other, health]; },
    createRange: () => ({ selectNodeContents() {}, getClientRects: () => [] }),
  }, getComputedStyle: () => ({ opacity: 1, lineHeight: '16px', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflowX: 'hidden' }) });
  assert.equal(audit.clamps([health])[0].ok, false);
  assert.deepEqual([boxes, scans], [1, 0]);
  assert.deepEqual(Array.from(audit.clamps(), c => c.ok), [true, false]);
  health.title = health.innerText;
  assert.equal(audit.clamps([health])[0].ok, true);
  assert.deepEqual([boxes, scans], [4, 1]);
});

test('layout skips changing fonts and needs two fresh nonempty numeric reads after a bad sample', async () => {
  let frame = 0;
  const reads = [], ready = Promise.resolve();
  const page = {
    document: {
      fonts: { ready, get status() { return frame === 6 ? 'loading' : 'loaded'; } },
      documentElement: { clientWidth: 1024, scrollWidth: 1024 },
    },
    Performance: { prototype: { now: () => frame * 100 } }, performance: {},
    requestAnimationFrame(fn) { frame++; assert.ok(frame <= 8); fn(); },
    __audit: { rects() {
      reads.push(frame);
      return frame < 3 ? [] : [{ key: 'header#0', left: 10, width: frame < 5 ? null : 100 }];
    } },
  };
  const result = await runInNewContext(`(${afterStableLayout})(['header'])`, page);
  assert.deepEqual(reads, [1, 2, 3, 4, 5, 7, 8]);
  assert.equal(result.boxes[0].width, 100);
});

test('sweep finds the same text pairs in DOM order while skipping vertically distant rows', () => {
  const audit = pageAudit();
  const box = (text, top, bottom, left = 0, right = 10, layer = false, node = text) =>
    ({ text, node, layer, q: { left, right, top, bottom } });
  const boxes = [
    box('last', 30, 45), box('tall', 0, 100), box('line', 1, 25), box('line', 2, 26),
    box('short', 5, 7), box('other layer', 5, 23, 0, 10, true), box('edge', 28, 32, 9, 15),
    box('fractional', 27.5, 32.5, 8.75, 15), box('line', 4, 20, 0, 10, false, 'different node'),
  ];
  const expected = [];
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
    if (a.layer === b.layer && a.node !== b.node &&
        Math.min(a.q.right, b.q.right) - Math.max(a.q.left, b.q.left) > 1 &&
        Math.min(a.q.bottom, b.q.bottom) - Math.max(a.q.top, b.q.top) > 2) expected.push(`${a.text} × ${b.text}`);
  }
  assert.deepEqual([...audit.textOverlaps(boxes)], expected);
  let reads = 0;
  const rows = Array.from({ length: 500 }, (_, i) => {
    const row = box(i, i * 20, i * 20 + 15);
    Object.defineProperty(row.q, 'bottom', { get() { reads++; return i * 20 + 15; } });
    return row;
  });
  assert.deepEqual([...audit.textOverlaps(rows)], []);
  assert.ok(reads <= rows.length, `${reads} bottom reads for ${rows.length} separate rows`);
});

test('audit checks shared ancestor styles once per scan and rechecks them after a change', () => {
  class Element {
    constructor(parentElement, width) {
      this.isConnected = true;
      this.parentElement = parentElement;
      this.childNodes = [];
      this.nodeType = 1;
      this.getBoundingClientRect = () => ({ width, height: 10 });
      this.closest = () => null;
    }
  }
  const body = new Element(null, 0);
  for (const word of ['first', 'second']) {
    const child = new Element(body, 20);
    child.childNodes.push({ nodeType: 3, nodeValue: word, parentElement: child });
    body.childNodes.push(child);
  }
  let reads = 0, opacity = 1;
  const audit = pageAudit({ Element, document: { body }, getComputedStyle(el) {
    if (el === body) reads++;
    return { opacity: el === body ? opacity : 1 };
  } });
  assert.deepEqual(Array.from(audit.text(), part => part.text), ['first', 'second']);
  assert.equal(reads, 1);
  opacity = 0;
  assert.equal(audit.text().length, 0);
  assert.equal(reads, 2);
});

test('History reads one painted snapshot per attempt and never replays input on a delayed draw', async t => {
  let now = 0, calls = 0, frames = 0, paints = 0;
  t.mock.method(performance, 'now', () => now);
  const el = { dataset: {}, getAttribute: () => '', querySelectorAll: () => [], matches: () => false,
    querySelector: () => el, getBoundingClientRect: () => ({}) };
  const page = { evaluate(source) {
    calls++;
    return runInNewContext(source, {
      document: { getElementById: () => el, querySelector: () => el, querySelectorAll: () => [], documentElement: {} },
      requestAnimationFrame(fn) { frames++; fn(); },
      setTimeout(fn, ms) { assert.equal(ms, 0); el.dataset.x0 = ++paints; now += 500; fn(); },
      scrollY: 0, innerWidth: 1440,
    });
  } };
  const first = await readHistoryState(page, s => s.x0 === 1, assert.fail, true);
  assert.equal(first.x0, 1);
  assert.deepEqual([calls, frames, paints], [1, 1, 1]);
  const late = await readHistoryState(page, s => s.x0 === 3, assert.fail, true);
  assert.equal(late.x0, 3);
  assert.deepEqual([calls, frames, paints], [3, 3, 3]);
  let failure;
  const last = await readHistoryState(page, () => false, (_, seen) => { failure = seen; }, true);
  assert.equal(last, failure);
  assert.equal(last.x0, 7, 'a stuck draw reports the last snapshot at the two-second host deadline');
});

test('sweep plans bracket fractional boundaries with real viewport widths and catch unsupported syntax', () => {
  const options = { compact: 700, css: '@MEDIA (MAX-WIDTH: 700PX) {}', javascript: ["matchMedia('(Min-Width: 812.5px)')"] };
  for (const mode of ['full', 'subset']) {
    const sweep = createBoardSweepPlan({ ...options, mode });
    assert.deepEqual(sweep.breakpoints, [700, 812.5]);
    assert.ok(sweep.variants.every(variant => variant.widths.every(Number.isInteger)));
    for (const width of [802, 803, 812, 813, 822, 823]) assert.ok(sweep.boundaryWidths.includes(width));
  }
  assert.throws(() => createBoardSweepPlan({ ...options, javascript: ['matchMedia(`${query}`)'] }), /Unsupported dynamic/);
  assert.throws(() => createBoardSweepPlan({ ...options, javascript: ["matchMedia('(WIDTH >= 900px)')"] }), /Unsupported viewport/);
  assert.throws(() => createBoardSweepPlan({ ...options, css: '@media (min-width: 700px) {}',
    javascript: ["matchMedia('(max-width: 700px)')"] }), /COMPACT must match/);
});
