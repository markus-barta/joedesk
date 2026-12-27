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
