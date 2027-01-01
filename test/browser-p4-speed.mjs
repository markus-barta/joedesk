import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { clickAndPaint } from '../scripts/browser/gate.mjs';
import { workerPlan } from '../scripts/browser/group-workers.mjs';
import { at, NOW, scenario } from '../scripts/browser/board.mjs';
import { createResultsFixtures, createResultsView, designResults } from '../scripts/browser/results.mjs';
import { MOUSE, TOUCH, VIEWPORTS } from '../scripts/browser/shots.mjs';
import { createP4Views, p4WorkerBatches, selectP4Views } from '../scripts/results-gate-plan.mjs';
import { realResultsFixtureNames } from '../scripts/results-fixtures.mjs';

const allViews = createP4Views(realResultsFixtureNames());
const groups = views => new Set(views.map(view => view.group));
const script = readFileSync(new URL('../scripts/browser-p4.mjs', import.meta.url), 'utf8');
const layout = script.slice(script.indexOf('const SHIFT ='), script.indexOf('function checkMetricGeometry('));

test('one P4 design read returns the results, glyph checks, bars, hidden calendar slots and sentence separately', () => {
  const expression = runInNewContext(`${layout}\ndesignRead`, { RES: '"results"' });
  const events = [];
  const result = runInNewContext(expression, {
    document: { querySelectorAll(selector) {
      events.push(selector);
      if (selector === '#tiles .tile') return [];
      assert.equal(selector, '#cal > *');
      return [{ getBoundingClientRect: () => ({ top: 1, left: 2, width: 3, height: 4 }) }];
    } },
    scrollY: 10,
    __audit: {
      bars(selector) { events.push(selector); return [42]; },
      rects(selectors) { events.push(selectors[0]); return [selectors[0]]; },
    },
  });
  assert.deepEqual(events, ['#tiles .tile', '#breakdown .track .b', '.res-tools', '#cal > *', '#rheroL .say']);
  assert.deepEqual(structuredClone(result), { result: 'results', geometry: [], bars: [42],
    rects: [['.res-tools', { key: 'slot#0', top: 11, left: 2, width: 3, height: 4 }], ['#rheroL .say']] });
});

test('one P4 stepper read pairs the selected date with its own results and hidden calendar slots', () => {
  const expression = runInNewContext(`${layout}\nbackRead`, { RES: '42' });
  const step = runInNewContext(expression, {
    document: {
      querySelector(selector) {
        assert.equal(selector, '#cal [data-day].sel');
        return { dataset: { day: '2026-10-12' } };
      },
      querySelectorAll: () => [{ getBoundingClientRect: () => ({ top: 3, left: 0, width: 0, height: 0 }) }],
    },
    scrollY: 7, __audit: { rects: () => ['outer'] },
  });
  assert.deepEqual(structuredClone(step), { result: 42, anchor: '2026-10-12',
    layout: ['outer', { key: 'slot#0', top: 10, left: 0, width: 0, height: 0 }] });
});

test('P4 partial calendars and handoffs match standalone reads of each render, including content and hidden slots', () => {
  const probes = script.slice(script.indexOf('function inspectCells('), script.indexOf('const noteLayout ='));
  const partialTrade = '2026-10-15', other = '2026-10-14';
  const reads = runInNewContext(`${layout}\n${probes}
    ({ baselineRead, partialRead, handoffRead, dayRead, monthRead, revealRead, revealGeometry,
       outer: rectSource(SHIFT), content: rectSource(contentSlots), cells: '(' + inspectCells + ')()' })`,
    { RES: 'result', partialTrade });
  let state = 'full', top = 3, probesInPage = 0;
  const box = () => ({ top, left: 0, width: 0, height: 0 });
  const marker = { getBoundingClientRect: box, querySelector: key => key === 'svg' || key === 'use[href="#i-half"]' };
  const cells = [other, partialTrade].map(day => ({
    dataset: { day }, className: 'cell', getBoundingClientRect: box,
    getAttribute: () => day + state,
    querySelectorAll: key => key === '.day-warning' && day === partialTrade ? [marker] : [],
    querySelector: key => key === '.n' ? { textContent: state } : key === '.v' ? { innerText: '−1' } : null,
  }));
  const document = {
    body: { append() { probesInPage++; } },
    createElement: () => ({ style: {}, remove() { probesInPage--; } }),
    querySelectorAll: key => key === '#cal > *' ? [{ getBoundingClientRect: box }] : cells,
    getElementById: key => key === 'daySheet' ? { getBoundingClientRect: box } : {
      textContent: state, innerText: state, parentElement: {}, classList: { contains: () => false },
      querySelector: selector => selector === '.st.warn' ? { innerText: 'incl. 3 partial days' } : null,
      getBoundingClientRect: box,
    },
  };
  const read = expression => structuredClone(runInNewContext(expression, {
    document, scrollY: 6, result: { status: state }, getComputedStyle: () => ({ color: 'red' }),
    __audit: { visible: () => state !== 'hidden', rects: selectors => selectors.map(key => ({ key, top })) },
    window: { __joedesk: { worker: () => state === 'Partial' } },
  }));
  const geometry = () => ({ outer: read(reads.outer), content: read(reads.content) });
  const baseline = read(reads.baselineRead);
  assert.deepEqual(baseline, { ...geometry(), result: { status: 'full' } });
  assert.equal(baseline.outer.at(-1).top, 9);
  assert.deepEqual(baseline.content.map(r => r.key), ['#cal .cell .d', '#cal .cell .v', '#cal .cell .n']);
  for (state of ['Stale', 'Partial', 'hidden']) {
    top++;
    const all = read(reads.cells), cell = all.find(c => c.day === partialTrade);
    assert.deepEqual(all.map(c => [c.day, c.markers, c.half, c.note]), [[other, 0, false, state], [partialTrade, 1, true, state]]);
    const month = read(reads.monthRead);
    assert.equal(month.hint, 'incl. 3 partial days');
    assert.equal(month.visible, state !== 'hidden');
    assert.deepEqual(read(reads.partialRead), { result: { status: state }, cells: all, ...geometry(),
      month, worker: state === 'Partial' });
    assert.deepEqual(read(reads.handoffRead), { ...geometry(), cell });
    assert.deepEqual(read(reads.dayRead), cell);
    assert.equal(cell.noteVisible, state !== 'hidden');
    assert.equal(probesInPage, 0);
  }
  const before = read(reads.revealRead);
  assert.equal(reads.revealGeometry(before, read(reads.revealRead)).unchanged, true);
  top++;
  const moved = reads.revealGeometry(before, read(reads.revealRead));
  assert.equal(moved.unchanged, false);
  assert.equal(moved.sheet.delta.top, 1);
  assert.equal(moved.aboveMoved.filter(r => r.key.includes('nth-child')).length, 2);
  assert.equal(moved.outerMoved.at(-1).key, 'slot#0');
});

function periodHintDriver(page) {
  const block = script.slice(script.indexOf("if (run('period-hint'))"), script.indexOf("if (run('partial-days'))"));
  const probes = block.slice(block.indexOf('const fixed ='), block.indexOf('const crop ='));
  const start = block.indexOf('for (const [period, count]');
  const loop = block.slice(start, block.indexOf('await selectResults(', start));
  return runInNewContext(`${layout}
    ${script.match(/^const DESK_CHOICES = .+$/m)[0]}
    ${probes}
    ({ baselineRead, hintRead, chartRead, hintLayoutRead, cropRead, clickDeskAndRead,
       rectangles: rectSource(fixed), sweep: async (geometry, check) => { ${loop} } })`,
    { page, click: clickAndPaint, baseline: { seq: 1 }, RES: 'null', viewport: VIEWPORTS[0], tag: 'vm' });
}

function periodHintPage(failAt) {
  const events = [], clicks = [], state = { top: 1, hint: null, month: null };
  const failure = new Error(failAt === 'reply' ? 'Runtime.evaluate: Promise was collected' : failAt);
  const record = step => { events.push(step); if (step === failAt) throw failure; };
  const box = { top: 0, left: 4, right: 304, bottom: 36, width: 300, height: 36 };
  const bounds = { getBoundingClientRect: () => box, getClientRects: () => [box] };
  const warning = text => text && {
    ...bounds, textContent: text, previousSibling: { textContent: 'Result ' },
    getBoundingClientRect: () => ({ ...box, top: 18, height: 18 }),
    querySelector: key => key === 'svg' && { querySelector: key => key === 'use[href="#i-half"]' },
  };
  const context = {
    document: {
      createRange: () => ({ ...bounds, selectNodeContents() {} }),
      getElementById: () => ({ ...bounds, textContent: 'Month', querySelector: () => warning(state.month) }),
      querySelector(selector) {
        if (selector === '#curve > svg') { record('chart'); return { outerHTML: `<svg height="${state.top}"/>` }; }
        if (selector === '#tiles' || selector === '#breakdown') return { textContent: '' };
        if (selector === '#rheroL .say') {
          record('sentence');
          const hint = warning(state.hint);
          return { ...bounds, parentElement: bounds, firstChild: {}, querySelector: () => hint,
            textContent: hint ? 'Result ' + hint.textContent : 'Result.' };
        }
        return { click() {
          clicks.push(selector);
          record('click');
          queueMicrotask(() => events.push('microtask'));
        } };
      },
    },
    getComputedStyle: () => ({ lineHeight: '18px', whiteSpace: 'nowrap', color: 'rgb(0,0,0)', backgroundColor: 'rgb(255,255,255)' }),
    __audit: { rects(keys) {
      record('geometry');
      return keys.map((key, i) => ({ key: key + '#0', top: state.top + i, left: 4, width: 300, height: 36 }));
    } },
    requestAnimationFrame(fn) {
      record('request');
      queueMicrotask(() => { events.push('frame'); fn(); });
    },
    setTimeout(fn, ms) {
      assert.equal(ms, 0);
      record('timer');
      queueMicrotask(() => { events.push('task'); state.paint?.(clicks.at(-1)); fn(); });
    },
  };
  const driver = periodHintDriver({
    async evaluate(source, options) {
      record('evaluate');
      assert.equal(options?.retrySafe ?? false, false);
      const value = await runInNewContext(source, context);
      record('reply');
      return structuredClone(value);
    },
  });
  const read = source => structuredClone(runInNewContext(source, context));
  return { driver, state, read, events, clicks, failure };
}

test('P4 period-hint baseline, paired reads and 1024 wrap match standalone fields on each render', () => {
  const { driver, state, read, events } = periodHintPage();
  const partial = 'incl. 2 partial days';
  for (const [hint, month] of [[null, null], [partial, partial], [null, partial]]) {
    Object.assign(state, { hint, month, top: state.top + 1 });
    const reserve = read(driver.hintRead), geometry = read(driver.rectangles), baselineChart = read(driver.chartRead);
    assert.equal(reserve.monthHint, month);
    assert.equal(reserve.contrast, hint ? 21 : null);
    assert.equal(reserve.hintLine, hint ? 2 : null);
    events.length = 0;
    assert.deepEqual(read(driver.baselineRead), { geometry, reserve, baselineChart });
    assert.deepEqual(events.splice(0), ['geometry', 'sentence', 'chart']);
    assert.deepEqual(read(driver.hintLayoutRead), [reserve, geometry]);
    assert.deepEqual(events.splice(0), ['sentence', 'geometry']);
    assert.deepEqual(read(driver.cropRead({ name: '1024' })), { chart: baselineChart, wrapped: reserve });
    assert.deepEqual(events.splice(0), ['chart', 'sentence']);
    assert.deepEqual(read(driver.cropRead({ name: '390' })), { chart: baselineChart });
    assert.deepEqual(events, ['chart']);
  }
});

const hintPaint = ['evaluate', 'click', 'request', 'microtask', 'frame', 'timer', 'task'];
const periodEvents = [...hintPaint, 'reply'];
const deskEvents = [...hintPaint, 'sentence', 'geometry', 'reply'];

test('P4 period-hint sweep keeps five separate period paints and one evaluation per desk with all 120 checks', async () => {
  const { driver, read, state, events, clicks } = periodHintPage();
  const geometry = read(driver.rectangles);
  events.length = 0;
  state.paint = selector => {
    if (selector.startsWith('#periodSeg')) state.month = state.hint = selector.includes('"day"') ? null : 'incl. 2 partial days';
  };
  let checks = 0;
  await driver.sweep(geometry, (group, name, ok) => {
    assert.equal(group, 'period-hint');
    assert.ok(ok, name);
    checks++;
  });
  assert.equal(checks, 120);
  for (const period of ['month', 'day', 'week', 'ytd', 'all']) {
    assert.equal(clicks.shift(), `#periodSeg [data-period="${period}"]`);
    assert.deepEqual(events.splice(0, periodEvents.length), periodEvents);
    for (const desk of ['all', 'j', 'joe', 'joel']) {
      assert.equal(clicks.shift(), `#deskSeg [data-desk="${desk}"]`);
      assert.deepEqual(events.splice(0, deskEvents.length), deskEvents);
    }
  }
  assert.deepEqual([clicks, events], [[], []]);
});

test('P4 repeated desk clicks read fresh wording and geometry only after the post-paint task', async () => {
  const { driver, state, read, events, clicks } = periodHintPage();
  const selector = '#deskSeg [data-desk="joe"]';
  state.paint = () => { state.top++; state.hint = state.hint ? null : 'incl. 2 partial days'; };
  for (const top of [2, 3]) {
    const result = await driver.clickDeskAndRead(selector);
    assert.deepEqual(events.splice(0), deskEvents);
    assert.equal(result[0].hint, top === 2 ? 'incl. 2 partial days' : null);
    assert.equal(result[1][0].top, top);
    assert.deepEqual(result, [read(driver.hintRead), read(driver.rectangles)]);
    events.length = 0;
  }
  assert.deepEqual(clicks, [selector, selector]);
});

test('P4 period-hint click, paint, read and lost reply failures reject without replaying the desk action', async () => {
  const selector = '#deskSeg [data-desk="joel"]';
  for (const step of ['evaluate', 'click', 'request', 'timer', 'sentence', 'geometry', 'reply']) {
    const { driver, failure, events, clicks } = periodHintPage(step);
    await assert.rejects(driver.clickDeskAndRead(selector), error => error === failure);
    assert.deepEqual(clicks, step === 'evaluate' ? [] : [selector]);
    const expected = deskEvents.slice(0, deskEvents.indexOf(step) + 1);
    // The click already queued its microtask when frame registration fails.
    if (step === 'request') expected.push('microtask');
    assert.deepEqual(events, expected);
  }
});

test('retained-midnight gets the same independent DATA as a new Friday scenario before Joe edits', async () => {
  const setup = script.slice(script.indexOf('const partialNow ='), script.indexOf('const { dates, baseline, partial, empty, missing, large'));
  const { freshSnapshot, board } = await runInNewContext(`(async () => { ${setup} return { freshSnapshot, board }; })()`, {
    structuredClone,
    designBoard(now, config, edit) {
      const fixture = scenario(now, { historyFrom: at(now, -7 * 86400) });
      edit(fixture);
      return { board: fixture.snapshot };
    },
  });
  assert.deepEqual(freshSnapshot, scenario('2026-10-16T12:00:00.000Z').snapshot);
  assert.notEqual(freshSnapshot.positions.rows, board.positions.rows);
  assert.ok(board.positions.rows.filter(p => p.scope === 'stage0').every(p => p.desk === 'joe'));
});

test('P4 synchronous controls get one CDP call and a complete frame per click, including repeats', async () => {
  const events = [], selector = '#deskSeg [data-desk="joe"]';
  const page = {
    async evaluate(source) {
      events.push('evaluate');
      return runInNewContext(source, {
        document: { querySelector(key) {
          assert.equal(key, selector);
          return { click() {
            events.push('click');
            queueMicrotask(() => events.push('text'));
          } };
        } },
        requestAnimationFrame(fn) { queueMicrotask(() => { events.push('frame'); fn(); }); },
        setTimeout(fn, ms) { assert.equal(ms, 0); queueMicrotask(() => { events.push('task'); fn(); }); },
      });
    },
  };
  for (let i = 0; i < 2; i++) {
    await clickAndPaint(page, selector);
    assert.deepEqual(events.splice(0), ['evaluate', 'click', 'text', 'frame', 'task']);
  }
});

test('P4 builds the fixed scenario once and isolates board and record edits', () => {
  let builds = 0, original, expected;
  const fixtures = createResultsFixtures(now => {
    assert.equal(now, NOW);
    builds++;
    original = scenario(now);
    // Take the independent reference before the fixture cache can change
    // anything. This also avoids parsing a second complete week.
    expected = designResults(NOW, { history: original.history });
    return original;
  });
  assert.equal(builds, 0);
  const { snapshot, history } = fixtures.board();
  assert.equal(snapshot.desks[0].money, history.points.at(-1).desks.j.money);
  snapshot.desks[0].money.equity = null;
  history.points[0].desks.j.historyBasis = 'j.paper.v1';
  const record = fixtures.record();
  delete record.receivedAt;
  record.trades[0].netEur.amount = '999';
  const next = fixtures.board();
  assert.equal(next.snapshot.desks[0].money, next.history.points.at(-1).desks.j.money);
  assert.notEqual(next.snapshot.desks[0].money, snapshot.desks[0].money);
  assert.ok(next.snapshot.desks[0].money.equity);
  assert.equal(next.history.points[0].desks.j.historyBasis, 'j.paper.v2');
  assert.notEqual(original.history, history);
  assert.notEqual(original.history, next.history);
  assert.deepEqual(original.snapshot.desks[0].money, next.snapshot.desks[0].money);
  assert.equal(original.history.points[0].desks.j.historyBasis, 'j.paper.v2');
  assert.deepEqual(fixtures.record(), expected);
  assert.equal(builds, 1);
});

test('P4 reuses settled fixtures across themes and desktop widths, isolating phone text and sheets', async () => {
  const [wide, narrow, phone] = VIEWPORTS;
  const visits = [[wide, 'light'], [wide, 'dark'], [narrow, 'dark'], [phone, 'light'], [phone, 'dark'], [wide, 'light']];
  const url = 'http://fixture/joe/';
  for (const opensDay of [false, true]) {
    const events = [];
    let mobile;
    const page = {
      async s(method, params) {
        if (method === 'Emulation.setDeviceMetricsOverride') {
          mobile = params.mobile;
          events.push(params.width);
        }
        if (method === 'Emulation.setEmulatedMedia') events.push(params.features.find(f => f.name === 'prefers-color-scheme').value);
        if (method === 'Page.navigate') events.push(params.url);
      },
      async evaluate(source) {
        if (source.includes('matchMedia')) { events.push('pointer'); return mobile ? TOUCH : MOUSE; }
        if (source.includes('refresh(')) {
          assert.match(source, /refresh\('state'\)/);
          events.push('state');
        }
        if (source.includes('document.fonts.ready')) events.push('fonts');
        if (source.includes('requestAnimationFrame')) events.push('settled');
        return true;
      },
    };
    const show = createResultsView(page, url, { opensDay });
    const fresh = [true, false, false, true, opensDay, true];
    for (const [i, [viewport, theme]] of visits.entries()) {
      assert.equal(await show(viewport, theme), fresh[i]);
      assert.deepEqual(events.splice(0), [viewport.width, theme, 'pointer',
        ...(fresh[i] ? ['about:blank', url + '#results'] : ['state']), 'fonts', 'settled']);
    }
    // The next record on this same origin must start from a clean document.
    assert.equal(await createResultsView(page, url)(wide, 'dark'), true);
    assert.ok(events.includes(url + '#results'));
  }
});

test('P4 reloads after failed reuse or navigation and snapshots the previous pointer mode', async () => {
  const url = 'http://fixture/joe/', viewport = { ...VIEWPORTS[0] };
  let navigations = 0, failNavigation = false, failRefresh = false;
  const page = {
    async s(method) {
      if (method === 'Page.navigate') {
        navigations++;
        if (failNavigation) return { errorText: 'interrupted' };
      }
    },
    async evaluate(source) {
      if (source.includes('matchMedia')) return viewport.mobile ? TOUCH : MOUSE;
      if (source.includes('location.origin')) return false;
      if (source.includes('refresh(') && failRefresh) throw new Error('render failed');
      return true;
    },
  };
  const show = createResultsView(page, url);
  assert.equal(await show(viewport, 'light'), true);
  failRefresh = true;
  await assert.rejects(show(viewport, 'dark'), /render failed/);
  assert.equal(await show(viewport, 'dark'), true);
  failRefresh = false;
  assert.equal(await show(viewport, 'light'), false);
  Object.assign(viewport, VIEWPORTS[2]);
  failNavigation = true;
  await assert.rejects(show(viewport, 'light'), /interrupted/);
  Object.assign(viewport, VIEWPORTS[0]);
  failNavigation = false;
  assert.equal(await show(viewport, 'light'), true);
  assert.equal(navigations, 4);
});

for (const zoneSubset of [false, true]) {
  const mode = zoneSubset ? 'subset' : 'full';
  test(`P4 ${mode} keeps low-CPU and focused runs sequential`, () => {
    const selected = groups(selectP4Views({ zoneSubset }, allViews));
    for (const cpus of [undefined, NaN, Infinity, '8', -1, 0, 1, 2, 3, 4.5])
      assert.deepEqual(p4WorkerBatches({ cpus, zoneSubset }, selected), []);
    for (const cpus of [4, 6, 32]) assert.deepEqual(p4WorkerBatches({ cpus, zoneSubset, focused: true }, selected), []);
  });

  test(`P4 ${mode} assigns each selected view once and keeps measurements on the parent`, () => {
    for (const deferBudget of [false, true]) {
      const views = selectP4Views({ zoneSubset, deferBudget }, allViews);
      const selected = groups(views);
      for (const [cpus, count] of [[3, 0], [4, 1], [5, 1], [6, 2], [8, 2], [64, 2]]) {
        const batches = p4WorkerBatches({ cpus, zoneSubset }, selected);
        assert.equal(batches.length, count);
        assert.deepEqual(workerPlan(batches, cpus), batches);
        const delegated = batches.flat();
        for (const batch of batches) assert.ok(batch.length && batch.every(name => selected.has(name)));
        for (const name of ['budget', 'phone-calendar', 'host-timezone']) assert.ok(!delegated.includes(name));
        const parent = [...selected].filter(name => !delegated.includes(name));
        const scheduled = [parent, ...batches].flatMap(batch => views.filter(v => batch.includes(v.group)));
        assert.deepEqual(scheduled.map(v => v.name).sort(), views.map(v => v.name).sort());
      }
    }
  });
}

function browserSeconds(seconds, cpus, zoneSubset) {
  const names = Object.keys(seconds);
  const batches = p4WorkerBatches({ cpus, zoneSubset }, new Set(names));
  const delegated = batches.flat();
  const parent = names.filter(name => !delegated.includes(name));
  return [parent, ...batches].map(batch => batch.reduce((sum, name) => sum + seconds[name], 0));
}

test('P4 balances the measured functional work for both CPU tiers and both zone modes', () => {
  // Local group seconds from the original three-browser gate. Replay the
  // profile without depending on CI load, budget retries or wall-clock sleeps.
  const full = { design: 52.0, fixtures: 26.0, states: 19.9, vienna: 5.3, cards: 6.1, r1: 27.8,
    'trade-amount': 7.7, 'phone-calendar': 6.0, ingress: 18.7, 'period-hint': 32.1, 'partial-days': 80.7, 'missing-days': 15.0 };
  const subset = { design: 10.9, fixtures: 2.9, states: 4.9, vienna: 3.1, r1: 11.1,
    'trade-amount': 1.8, ingress: 9.4, 'period-hint': 3.6, 'partial-days': 12.8, 'missing-days': 2.5 };
  for (const [zoneSubset, seconds] of [[false, full], [true, subset]]) {
    for (const cpus of [4, 6]) {
      const loads = browserSeconds(seconds, cpus, zoneSubset);
      const average = loads.reduce((a, b) => a + b) / loads.length;
      assert.ok(Math.max(...loads) <= 1.05 * average, `cpus=${cpus} subset=${zoneSubset} seconds=${loads}`);
    }
  }
});

test('P4 three-browser subsets keep the measured UTC and New York workloads within one second', () => {
  // Replay local group seconds, excluding startup, worker join and teardown.
  const profiles = [
    { design: 11.19, fixtures: 2.80, states: 5.69, vienna: 3.53, r1: 8.57, 'trade-amount': 2.04,
      ingress: 8.59, 'period-hint': 3.62, 'partial-days': 11.86, 'missing-days': 2.03 },
    { design: 11.09, fixtures: 2.04, states: 4.98, vienna: 3.52, r1: 8.63, 'trade-amount': 1.79,
      ingress: 8.19, 'period-hint': 3.41, 'partial-days': 11.79, 'missing-days': 2.05 },
  ];
  for (const seconds of profiles) {
    const loads = browserSeconds(seconds, 6, true);
    assert.equal(loads.length, 3);
    assert.ok(Math.max(...loads) - Math.min(...loads) < 1, `subset seconds=${loads}`);
  }
});
