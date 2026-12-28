import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { historyDesignChecks } from '../scripts/browser/history-controls.mjs';

// Synthetic segments rounded to tenths like drawChart. At x=64 these give
// the observed phone and desktop heights, without needing a running board.
const sizes = [
  { width: 390, zeroY: 161.3, expected: [161.3375, 161.3625, 161.3],
    lines: ['M63.7 161.3 L64.5 161.4', 'M63.5 161.3 L64.3 161.4', 'M63.5 161.3 L64.3 161.3'] },
  { width: 1440, zeroY: 164, expected: [164 + 0.1 / 30, 164 - 1.1 / 30, 164 + 1 / 30],
    lines: ['M63.9 164.0 L66.9 164.1', 'M62.9 164.0 L65.9 163.9', 'M63.0 164.0 L66.0 164.1'] },
];

function element(parentElement, attrs = {}) {
  return {
    parentElement, attrs, dataset: {},
    style: { display: 'inline', visibility: 'visible', opacity: '1', stroke: 'rgb(20, 40, 60)',
      strokeWidth: '1.8px', strokeOpacity: '1', strokeDasharray: 'none' },
    getAttribute: name => attrs[name] ?? null,
    hasAttribute: name => Object.hasOwn(attrs, name),
    closest(selector) {
      assert.equal(selector, 'g[clip-path="url(#cl-histChart)"]');
      return attrs['clip-path'] === 'url(#cl-histChart)' ? this : parentElement?.closest(selector) ?? null;
    },
  };
}

// Stop at the first real JOED-154 verdict. Mutations happen in the Day
// click so sampling the old SVG or adding a second evaluation fails here.
async function verdict({ width, zeroY, lines }, mutate = () => {}) {
  const chart = element(null);
  const svg = element(chart, { 'data-zero': '1', 'aria-hidden': 'true' });
  svg.dataset = { measure: 'change', axis: 'auto', ylo: '-20', yhi: '20', x0: '1', x1: '86400001' };
  svg.getBoundingClientRect = () => ({ top: 1250, width, height: 330 });
  const clip = element(svg, { x: '64', y: '23.1', width: String(width - 78), height: '283.8' });
  const group = element(svg, { 'clip-path': 'url(#cl-histChart)' });
  const zero = element(svg, { 'data-zero-line': '1', 'stroke-width': '1.2',
    x1: '64', x2: String(width - 14), y1: String(zeroY), y2: String(zeroY) });
  const grid = [zero];
  const paths = ['j', 'joe', 'joel'].map((desk, i) => element(group, { stroke: `var(--desk-${desk})`, d: lines[i] }));
  const [j, joe, joel] = paths;
  const estimate = element(group, { stroke: 'var(--est)', 'data-estimate': '1', d: `M50 ${zeroY} L78 ${zeroY}` });
  estimate.style.strokeDasharray = '5px, 4px';
  paths.push(estimate);
  svg.querySelectorAll = selector => {
    if (selector === 'line[data-zero-line="1"]') return grid.filter(l => l.attrs['data-zero-line'] === '1');
    if (selector === 'path:not([data-estimate])') return paths.filter(p => !p.hasAttribute('data-estimate'));
    assert.fail(selector);
  };
  svg.querySelector = selector => {
    assert.equal(selector, '#cl-histChart > rect');
    return clip;
  };
  let clicks = 0, calls = 0, result;
  const pressed = { '#histMeasure [data-measure]': { measure: 'change' }, '#histRange [data-range]': { range: '1d' },
    '#histDesks [data-hdesk]': { hdesk: 'all' }, '#histAxis [data-axis]': { axis: 'auto' } };
  const document = {
    documentElement: { scrollWidth: width, clientWidth: width },
    querySelector(selector) {
      if (selector === '#histRange [data-range="1d"]') return { click() {
        clicks++;
        mutate({ chart, svg, clip, group, zero, grid, paths, j, joe, joel, pressed });
      } };
      assert.equal(selector, '#histChart > svg');
      assert.equal(clicks, 1);
      return svg;
    },
    querySelectorAll: selector => pressed[selector] ? [{ dataset: pressed[selector], getAttribute: () => 'true' }] : [],
    getElementById: id => ({ ...element(null), innerText: '', value: '', hidden: true,
      textContent: id === 'histSub' ? 'Change from the start of the range · Paper desks in EUR · Excludes kept holdings' : '' }),
  };
  const page = { evaluate(script) {
    calls++;
    const reading = runInNewContext(script, { document, getComputedStyle: el => el.style, window: { scrollTo() {} },
      location: { origin: 'http://127.0.0.1', pathname: '/joe/', hash: '#results?view=curve&range=day&desk=all&mode=change' } });
    const serialized = JSON.stringify(reading.starts);
    assert.doesNotMatch(serialized, /M-?\d/);
    assert.ok(serialized.length < 500);
    const snapshot = JSON.parse(JSON.stringify(reading));
    assert.deepEqual(snapshot.starts, structuredClone(reading.starts));
    return snapshot;
  } };
  const stop = Error('first verdict');
  await assert.rejects(historyDesignChecks({ page, viewport: { name: String(width), mobile: width === 390 }, theme: 'light',
    check(id, label, ok, { starts }) {
      assert.equal(id, 'JOED-154');
      assert.match(label, /every desk's line starts at 0/);
      result = { ok, starts };
      throw stop;
    },
  }), error => error === stop);
  assert.equal(calls, 1);
  assert.equal(clicks, 1);
  return result;
}

for (const size of sizes) {
  test(`History Change accepts the rounded starts at ${size.width} px`, async () => {
    const { ok, starts } = await verdict(size);
    assert.equal(ok, true);
    assert.equal(starts.zero.y1, size.zeroY);
    assert.deepEqual(starts.desks.map(d => d.desk), ['j', 'joe', 'joel']);
    starts.desks.forEach(({ y }, i) => assert.ok(Math.abs(y - size.expected[i]) < 1e-8));
  });

  for (const [name, mutate] of [
    ['J replacing Joel', ({ j, joel }) => { joel.attrs.stroke = j.attrs.stroke; }],
    ['a duplicate Joe', ({ paths, joe, group }) => paths.push(element(group, { ...joe.attrs }))],
    ['transparent J', ({ j }) => { j.style.opacity = '0'; }],
    ['a sloped zero', ({ zero }) => { zero.attrs.y2 = String(size.zeroY + 30); }],
    ['disconnected moves', ({ joe }) => { joe.attrs.d = `M50 0 M78 ${2 * size.zeroY}`; }],
    ['a missing desk', ({ paths }) => paths.splice(2, 1)],
    ['a height off by 1.1 px', ({ joe }) => { joe.attrs.d = `M64 ${size.zeroY + 1.1} L78 181`; }],
  ]) test(`History Change rejects ${name} at ${size.width} px`, async () => {
    const { ok, starts } = await verdict(size, mutate);
    assert.equal(ok, false, JSON.stringify(starts));
  });
}

test('History Change accepts real crossings after a break and at either endpoint within one pixel', async () => {
  const { ok, starts } = await verdict(sizes[1], ({ j, joe, joel, paths, zero, grid, svg }) => {
    j.attrs.d = 'M-4 50 L20 120 M40 130 L50 140 L78 188 L98 210';
    joe.attrs.d = 'M64 163 L65 158';
    joel.attrs.d = 'M50 0 L64 165 L95 160';
    paths.reverse();
    j.style.stroke = 'rgb(255, 0, 0)';
    zero.attrs['stroke-width'] = '1.4';
    grid.unshift(element(svg, { 'stroke-width': '1.2', y1: '30', y2: '30' }));
  });
  assert.equal(ok, true);
  assert.deepEqual(starts.desks.map(d => d.y), [164, 163, 165]);
});

test('History Change reports absent and duplicate desks and rejects foreign or estimated paths', async () => {
  const { ok, starts } = await verdict(sizes[0], ({ j, joel }) => { joel.attrs.stroke = j.attrs.stroke; });
  assert.equal(ok, false);
  assert.deepEqual(starts.desks.filter(d => d.count !== undefined), [{ desk: 'j', count: 2 }, { desk: 'joel', count: 0 }]);
  for (const mutate of [
    ({ paths, j, group }) => paths.push(element(group, { ...j.attrs, stroke: 'var(--desk-jon)' })),
    ({ j }) => { j.attrs.stroke = 'var(--desk-J)'; },
    ({ joe }) => { joe.attrs['data-estimate'] = '1'; },
    ({ joel }) => { joel.style.strokeDasharray = '5px, 4px'; },
  ]) assert.equal((await verdict(sizes[0], mutate)).ok, false, String(mutate));
});

test('History Change rejects gaps, isolated points and malformed coordinates without joining across them', async () => {
  for (const d of [null, '', 'M64 164', 'M64 164 L64 164', 'M50 0 L60 100 M68 228 L78 328',
    'M50 164 M64 164 M78 164', 'M50 164 L78 164 M60 164 L68 164', 'M50 164 LNaN 164 L78 164',
    'M50 164 L61 Infinity L78 164', 'M50 164 L60 L78 164', 'M50 164 L78 164 L90 1e999']) {
    const { ok, starts } = await verdict(sizes[1], ({ joe }) => { joe.attrs.d = d; });
    assert.equal(ok, false, String(d));
    assert.equal(starts.desks[1].y, null);
  }
});

test('History Change requires a single horizontal marked zero covering the visible plot edge', async () => {
  for (const mutate of [
    ({ zero }) => { delete zero.attrs['data-zero-line']; },
    ({ grid, zero }) => grid.push(zero),
    ({ zero }) => { delete zero.attrs.x1; },
    ({ zero }) => { zero.attrs.x1 = ' '; },
    ({ zero }) => { zero.attrs.x1 = '0x40'; },
    ({ zero }) => { zero.attrs.x1 = '65'; },
    ({ zero }) => { zero.attrs.x2 = '64'; },
    ({ zero }) => { zero.attrs.x2 = 'Infinity'; },
    ({ zero }) => { zero.attrs.y1 = 'NaN'; },
    ({ zero }) => { delete zero.attrs.y2; },
    ({ group }) => { delete group.attrs['clip-path']; },
    ({ clip }) => { clip.attrs.x = '65'; },
    ({ clip }) => { clip.attrs.y = '200'; },
    ({ clip }) => { clip.attrs.width = '0'; },
    ({ clip }) => { delete clip.attrs.height; },
  ]) assert.equal((await verdict(sizes[0], mutate)).ok, false, String(mutate));
});

test('History Change rejects hidden strokes, zero and ancestors even when the SVG has a box', async () => {
  const { ok, starts } = await verdict(sizes[1], ({ group }) => { group.style.opacity = '0'; });
  assert.equal(ok, false);
  assert.equal(starts.zero.issue, null);
  assert.deepEqual(starts.desks.map(d => d.issue), ['transparent', 'transparent', 'transparent']);
  for (const mutate of [
    ({ zero }) => { zero.style.visibility = 'hidden'; },
    ({ zero }) => { zero.style.opacity = '0'; },
    ({ zero }) => { zero.style.stroke = 'none'; },
    ({ joel }) => { joel.style.stroke = 'rgba(0, 0, 0, 0)'; },
    ({ j }) => { j.style.strokeWidth = '0px'; },
    ({ joe }) => { joe.style.strokeOpacity = '0'; },
    ({ group }) => { group.style.visibility = 'hidden'; },
    ({ svg }) => { svg.style.display = 'none'; },
    ({ chart }) => { chart.hidden = true; },
  ]) assert.equal((await verdict(sizes[0], mutate)).ok, false, String(mutate));
});

test('History Change requires All desks, Day, the measure, zero flag and finite bounds around zero', async () => {
  for (const mutate of [
    ({ pressed }) => { pressed['#histDesks [data-hdesk]'].hdesk = 'joe'; },
    ({ pressed }) => { pressed['#histRange [data-range]'].range = '1w'; },
    ({ pressed }) => { pressed['#histMeasure [data-measure]'].measure = 'money'; },
    ({ svg }) => { svg.dataset.measure = 'money'; },
    ({ svg }) => { delete svg.attrs['data-zero']; },
    ({ svg }) => { delete svg.dataset.ylo; },
    ({ svg }) => { svg.dataset.yhi = ' '; },
    ({ svg }) => { svg.dataset.ylo = '-Infinity'; },
    ({ svg }) => { svg.dataset.ylo = '1'; },
    ({ svg }) => { svg.dataset.yhi = '-1'; },
  ]) assert.equal((await verdict(sizes[0], mutate)).ok, false, String(mutate));
});
