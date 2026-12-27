// JOED-154: the vertical axis every time chart shares (chart.js): Auto, Max
// and Custom with their checks and per-viewer memory, labels that keep 56 px
// apart, the eased re-fit, and the first-visit hint. Pure functions and the
// real SVG renderer on the Node test DOM, no browser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { htmlDocument } from './fixtures/preview-dom.mjs';

const chart = await import('../public/joe/chart.js');
const { axis, fixedAxis, eurAxis, changeAxis, axisChoice, axisBound, customAxis, createAxisMode, chartHintSeen, dismissChartHint, forgetChartMemory,
  drawChart, AXIS_MODES, AXIS_LIMIT, CHART_AXES_KEY, CHART_HINT_KEY, DRAWN_SLACK } = chart;
const NB = ' ', MINUS = '−';

// A single range sweep builds dozens of independent canvases. Save the
// original globals once so cleanup cannot reinstall an earlier fixture.
const fixtures = new WeakSet();
function saveGlobals(t) {
  if (fixtures.has(t)) return;
  fixtures.add(t);
  for (const key of ['window', 'document', 'matchMedia']) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => { if (saved) Object.defineProperty(globalThis, key, saved); else delete globalThis[key]; });
  }
}

// A browser's storage for one test: a Map, or one that throws like a blocked
// or full storage. Charts read it through window, as a page does.
function withStorage(t, store = new Map(), { throws = false } = {}) {
  saveGlobals(t);
  const localStorage = {
    getItem: key => { if (throws) throw new Error('blocked'); return store.has(key) ? store.get(key) : null; },
    setItem: (key, value) => { if (throws) throw new Error('full'); store.set(key, String(value)); },
    removeItem: key => { store.delete(key); },
  };
  Object.defineProperty(globalThis, 'window', { value: { localStorage }, configurable: true, writable: true });
  forgetChartMemory();
  t.after(forgetChartMemory);
  return store;
}
// Labels stay at least `gap` px apart on `px` of axis.
const spacing = (a, px) => px * a.step / (a.hi - a.lo);

test('JOED-154 axis choice: Auto, Max and Custom, checked; anything else is Auto', () => {
  assert.deepEqual(AXIS_MODES, ['auto', 'max', 'custom']);
  assert.deepEqual(axisChoice(undefined), { mode: 'auto' });
  assert.deepEqual(axisChoice({ mode: 'max', min: 1, max: 2 }), { mode: 'max' }, 'Max has no bounds of its own');
  assert.deepEqual(axisChoice({ mode: 'custom', min: -25, max: 40.5 }), { mode: 'custom', min: -25, max: 40.5 });
  for (const bad of [{ mode: 'custom', min: 5, max: 5 }, { mode: 'custom', min: 6, max: 5 }, { mode: 'custom', min: NaN, max: 5 }, { mode: 'custom', min: 0, max: AXIS_LIMIT * 2 },
    { mode: 'custom' }, { mode: 'live' }, { mode: 'max ' }, 'max', null, []]) assert.deepEqual(axisChoice(bad), { mode: 'auto' }, JSON.stringify(bad));
});

test('JOED-154 axis bounds: typed euros with a point or a comma, without grouping; both, in order, within the limit', () => {
  for (const [raw, n] of [['4950', 4950], ['4950,5', 4950.5], ['4950.50', 4950.5], ['-25', -25], [`${MINUS}25`, -25], ['–25', -25], ['+40', 40], [' 7 ', 7], ['0', 0], [12.345, 12.345]]) {
    assert.equal(axisBound(raw), n, JSON.stringify(raw));
  }
  for (const raw of ['', '4.950,00', '4,950.00', '1e3', '12,345', '€ 20', '20 €', '--5', '5-', 'NaN', 'Infinity', String(AXIS_LIMIT * 10), Infinity, NaN, null, undefined]) {
    assert.equal(axisBound(raw), null, JSON.stringify(raw));
  }
  assert.deepEqual(customAxis('-25', '40,5'), { ok: true, min: -25, max: 40.5 });
  assert.deepEqual(customAxis(4900, 5100), { ok: true, min: 4900, max: 5100 }, 'Numbers from a chart pass as they are');
  assert.deepEqual(customAxis('', '10'), { ok: false, field: 'min', error: 'Enter both a bottom and a top.' });
  assert.deepEqual(customAxis('10', ' '), { ok: false, field: 'max', error: 'Enter both a bottom and a top.' });
  const grouped = customAxis('4.950,00', '5100');
  assert.deepEqual([grouped.ok, grouped.field], [false, 'min']);
  assert.match(grouped.error, /^Enter euros as a number, for example −25 or 4950,50, without grouping and within 10\.000\.000\.$/);
  assert.deepEqual(customAxis('20', '20'), { ok: false, field: 'max', error: 'The top must be above the bottom.' });
  assert.deepEqual(customAxis('30', '-30'), { ok: false, field: 'max', error: 'The top must be above the bottom.' });
});

test('JOED-154 axis memory: one choice per chart and viewer, saved in this browser, read again after a reload', t => {
  const store = withStorage(t);
  const history = createAxisMode('history.change'), account = createAxisMode('account');
  assert.deepEqual(history.get(), { mode: 'auto' }, 'Auto until a viewer chooses');
  assert.deepEqual(history.setAxisMode({ mode: 'max' }), { ok: true, choice: { mode: 'max' } });
  assert.deepEqual(account.get(), { mode: 'auto' }, 'each chart its own');
  assert.deepEqual(account.setAxisMode({ mode: 'custom', min: '4.900', max: '5100' }).ok, false, 'a refused custom axis changes nothing');
  assert.deepEqual(account.get(), { mode: 'auto' });
  assert.deepEqual(account.setAxisMode({ mode: 'custom', min: '4900', max: '5100,50' }), { ok: true, choice: { mode: 'custom', min: 4900, max: 5100.5 } });
  assert.deepEqual(JSON.parse(store.get(CHART_AXES_KEY)), { 'history.change': { mode: 'max' }, account: { mode: 'custom', min: 4900, max: 5100.5 } });
  forgetChartMemory();
  assert.deepEqual([createAxisMode('history.change').get(), createAxisMode('account').get()], [{ mode: 'max' }, { mode: 'custom', min: 4900, max: 5100.5 }], 'a reload reads both back');
  createAxisMode('history.change').setAxisMode({ mode: 'auto' });
  assert.deepEqual(JSON.parse(store.get(CHART_AXES_KEY)), { account: { mode: 'custom', min: 4900, max: 5100.5 } }, 'Auto is the default and is not kept');
  // Saved values are checked again on reading: a damaged entry is Auto, the rest stays.
  store.set(CHART_AXES_KEY, JSON.stringify({ a: { mode: 'custom', min: 9, max: 1 }, b: { mode: 'max' }, c: 'max' }));
  forgetChartMemory();
  assert.deepEqual(['a', 'b', 'c'].map(id => createAxisMode(id).get().mode), ['auto', 'max', 'auto']);
  store.set(CHART_AXES_KEY, '{not json');
  forgetChartMemory();
  assert.deepEqual(createAxisMode('b').get(), { mode: 'auto' }, 'unreadable storage is Auto everywhere');
});

test('JOED-154 axis memory: without storage, or with storage that throws, a choice holds for this page', t => {
  withStorage(t, new Map(), { throws: true });
  const yAxis = createAxisMode('history.money');
  assert.deepEqual(yAxis.get(), { mode: 'auto' });
  assert.deepEqual(yAxis.setAxisMode({ mode: 'max' }), { ok: true, choice: { mode: 'max' } });
  assert.deepEqual(createAxisMode('history.money').get(), { mode: 'max' }, 'kept for this page');
  delete globalThis.window;
  forgetChartMemory();
  assert.deepEqual(createAxisMode('history.money').get(), { mode: 'auto' }, 'no window: nothing saved, nothing thrown');
  assert.deepEqual(createAxisMode('x').setAxisMode({ mode: 'custom', min: 1, max: 2 }).ok, true);
});

test('Account and Curve offer one zoom hint per pointer with the platform modifier', t => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => { if (saved) Object.defineProperty(globalThis, 'navigator', saved); else delete globalThis.navigator; });
  for (const [platform, key] of [['Linux x86_64', 'Ctrl'], ['Win32', 'Ctrl'], ['MacIntel', '⌘'], ['iPad', '⌘']]) {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { platform } });
    const hint = htmlDocument(chart.chartHintHtml());
    assert.deepEqual(hint.querySelectorAll('.hint-fine').map(el => el.textContent), [`${key} + scroll to zoom`], platform);
    assert.deepEqual(hint.querySelectorAll('.hint-touch').map(el => el.textContent), ['Pinch to zoom'], platform);
  }
});

test('JOED-154 first-visit hint: shown until the first gesture, then never again in this browser', t => {
  const store = withStorage(t);
  assert.equal(chartHintSeen(), false);
  assert.equal(dismissChartHint(), true, 'the first gesture retires it');
  assert.equal(dismissChartHint(), false, 'later ones change nothing');
  assert.equal(store.get(CHART_HINT_KEY), '1');
  forgetChartMemory();
  assert.equal(chartHintSeen(), true, 'remembered after a reload');
  withStorage(t, new Map(), { throws: true });
  assert.equal(chartHintSeen(), false);
  assert.equal(dismissChartHint(), true);
  assert.equal(chartHintSeen(), true, 'blocked storage: gone for this page');
});

test('JOED-154 ticks: with the axis length in pixels labels keep at least 56 px apart, at every height and range', () => {
  for (const px of [120, 180, 224, 260, 300, 340, 600]) {
    for (const [lo, hi, base, zero] of [[4998, 5003, 5000, false], [-37.2, 23.4, 5000, true], [0, 1, 0, true], [-0.4, 0.3, 0, true], [4870, 5130, 0, false], [-1234, 98765, 0, false], [14990, 15004, 15000, false]]) {
      const a = axis(lo, hi, 5, base, zero, { px, gap: 56 });
      assert.ok(spacing(a, px) >= 56 - 1e-9, `${lo}…${hi} on ${px} px: ${spacing(a, px).toFixed(1)} px between labels`);
      assert.ok(a.lo <= lo && a.hi >= hi && (!zero || (a.lo <= 0 && a.hi >= 0)), 'the data and zero stay inside');
      if (base) assert.ok(a.hi - a.lo >= Math.abs(base) * 0.01 - 1e-9, 'the ±0,5 % floor holds');
      assert.equal(a.ticks.length, Math.round((a.hi - a.lo) / a.step) + 1);
    }
  }
});

// axis() as it was before JOED-154, for the charts that pass no pixels.
function legacyAxis(lo, hi, n = 4, base = 0, zero = false) {
  const niceStep = raw => { const p = 10 ** Math.floor(Math.log10(raw)), f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
  if (zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (base) { const c = (lo + hi) / 2, h = Math.max(Math.abs(base) * 0.005, (hi - lo) / 2); lo = c - h; hi = c + h; }
  if (hi - lo < 1) { if (zero) hi = Math.max(hi, lo + 1); else { lo -= 0.5; hi += 0.5; } }
  const step = niceStep((hi - lo) / n), a = Math.floor(lo / step + 1e-9) * step, b = Math.ceil(hi / step - 1e-9) * step, ticks = [];
  for (let v = a; v <= b + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
  return { lo: a, hi: b, ticks, step };
}
test('JOED-154 ticks: without pixels the step count is exactly the old one, for the charts that did not ask', () => {
  let seed = 154;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < 500; i++) {
    const lo = (rand() - 0.5) * 10 ** Math.floor(rand() * 6), hi = lo + rand() * 10 ** Math.floor(rand() * 6), n = 2 + Math.floor(rand() * 4);
    const base = rand() < 0.5 ? 0 : 5000, zero = rand() < 0.5;
    assert.deepEqual(axis(lo, hi, n, base, zero), legacyAxis(lo, hi, n, base, zero), `${lo}…${hi}, ${n}, ${base}, ${zero}`);
    assert.deepEqual(axis(lo, hi, n, base, zero, null), legacyAxis(lo, hi, n, base, zero));
  }
});

test('JOED-154 ticks: a fixed range keeps its exact bounds and labels at least 56 px apart inside it', () => {
  for (const px of [150, 224, 300]) {
    for (const [lo, hi] of [[-25, 40.5], [4900, 5100], [4937, 5061], [0.1, 0.7], [-1e6, 1e6]]) {
      const a = fixedAxis(lo, hi, { px, gap: 56 });
      assert.deepEqual([a.lo, a.hi], [lo, hi]);
      assert.ok(a.ticks.length >= 1 && a.ticks.every(v => v >= lo - 1e-9 && v <= hi + 1e-9), `${lo}…${hi}: ${a.ticks}`);
      assert.ok(spacing(a, px) >= 56 - 1e-9 || a.ticks.length <= 1, `${lo}…${hi} on ${px} px`);
    }
  }
});

test('JOED-154 axis labels: Money and Change euros; a 2,5 step keeps its decimal', () => {
  assert.deepEqual([20, 0, -20].map(v => eurAxis(v, 10)), [`€${NB}20`, `€${NB}0`, `${MINUS}€${NB}20`]);
  assert.deepEqual([20, 0, -20].map(v => changeAxis(v, 10)), [`+€${NB}20`, `€${NB}0`, `${MINUS}€${NB}20`]);
  assert.deepEqual([2.5, 7.5].map(v => changeAxis(v, 2.5)), [`+€${NB}2,5`, `+€${NB}7,5`]);
  assert.equal(eurAxis(0.25, 0.25), `€${NB}0,25`);
});

// drawChart remembers first draws by element ID, even across documents.
let chartId = 0;
function canvas(t, { reduce = true, height = 300 } = {}) {
  saveGlobals(t);
  globalThis.document = htmlDocument(`<div id="axisChart${++chartId}"><div class="ctip"></div></div>`);
  const motion = { reduce };
  globalThis.matchMedia = query => ({ matches: /reduce/.test(query) ? motion.reduce : false });
  const el = document.querySelector('div');
  Object.assign(el, { clientWidth: 600, clientHeight: height, getBoundingClientRect: () => ({ left: 0, top: 0 }) });
  Object.assign(el.querySelector('.ctip'), { offsetWidth: 80, offsetHeight: 40 });
  const svg = () => el.querySelector(':scope > svg');
  function range() {
    const plot = svg();
    return [Number(plot.getAttribute('data-ylo')), Number(plot.getAttribute('data-yhi'))];
  }
  return { el, motion, svg, range };
}
const line = (values, x0 = 0) => [{ pts: values.map((v, i) => ({ x: x0 + i, v })), color: 'var(--desk-j)', area: false }];

test('JOED-167 drawChart: a measured box draws the same SVG without another layout read', t => {
  const c = canvas(t), options = { series: line([0, 12, -5, 8]), xDomain: [0, 3], zero: true, yFmt: changeAxis };
  drawChart(c.el, options);
  const expected = c.el.innerHTML;
  for (const name of ['clientWidth', 'clientHeight']) Object.defineProperty(c.el, name, {
    get() { throw new Error(`unexpected layout read: ${name}`); },
  });
  drawChart(c.el, { ...options, size: { w: 600, h: 300 } });
  assert.equal(c.el.innerHTML, expected);
  drawChart(c.el, { ...options, size: { w: 420, h: 180 } });
  assert.equal(c.svg().getAttribute('viewBox'), '0 0 420 180');
  const svg = c.svg();
  assert.equal(drawChart(c.el, { ...options, size: { w: 0, h: 0 } }), null);
  assert.equal(c.svg(), svg, 'a hidden chart is left alone');
});

test('JOED-154 drawChart: without an axis choice it draws as before; Auto fits the shown values, Max every loaded value', t => {
  const c = canvas(t);
  const shown = [5000, 5010, 4995, 5020];
  drawChart(c.el, { series: line(shown), xDomain: [0, 3], base: 5000, margin: 0.08, yFmt: eurAxis, ticks: 5 });
  const before = c.range();
  assert.equal(c.svg().getAttribute('data-axis'), null, 'no choice, no data-axis');
  assert.equal(c.svg().getAttribute('data-base'), '5000');
  drawChart(c.el, { series: line(shown), xDomain: [0, 3], base: 5000, margin: 0.08, yFmt: eurAxis, ticks: 5, axis: { mode: 'auto' } });
  assert.deepEqual(c.range(), before, 'Auto is the same fit');
  assert.equal(c.svg().getAttribute('data-axis'), 'auto');
  drawChart(c.el, { series: line(shown), xDomain: [0, 3], base: 5000, margin: 0.08, yFmt: eurAxis, ticks: 5, axis: { mode: 'max' }, maxValues: [4800, 5300] });
  const [lo, hi] = c.range();
  assert.ok(lo <= 4800 && hi >= 5300 && hi - lo > before[1] - before[0], `Max fits all loaded values: ${lo}…${hi}`);
  assert.equal(c.svg().getAttribute('data-axis'), 'max');
  drawChart(c.el, { series: line([5100, 5101]), xDomain: [0, 1], base: 5000, margin: 0.08, yFmt: eurAxis, ticks: 5, axis: { mode: 'max' }, maxValues: [4800, 5300] });
  assert.deepEqual(c.range(), [lo, hi], 'other shown values, the same Max axis');
  drawChart(c.el, { series: line(shown), xDomain: [0, 3], base: 5000, margin: 0.08, yFmt: eurAxis, ticks: 5, axis: { mode: 'max' } });
  assert.deepEqual(c.range(), before, 'Max without loaded values falls back to the shown ones');
});

test('JOED-154 drawChart: Custom is exactly its bounds, says so on the chart and where values lie beyond it', t => {
  const c = canvas(t);
  const draw = (values, min, max) => drawChart(c.el, { series: line(values), xDomain: [0, values.length - 1], base: 5000, zero: true, yFmt: changeAxis, tickGap: 56, axis: { mode: 'custom', min, max } });
  const scale = draw([0, 5, -3, 12], -10, 20);
  assert.deepEqual(c.range(), [-10, 20]);
  assert.deepEqual([c.svg().getAttribute('data-zero'), c.svg().getAttribute('data-base'), c.svg().getAttribute('data-axis')], [null, null, 'custom'],
    'a custom axis is the reader’s: it makes neither automatic promise (zero inside, the ±0,5 % floor)');
  const notes = () => c.el.querySelectorAll('[data-axis-note]').map(n => n.textContent);
  assert.deepEqual(notes(), ['Custom axis']);
  assert.ok(scale.ax.ticks.every(v => v >= -10 && v <= 20) && spacing(scale.ax, scale.ph) >= 56);
  draw([0, 25, -3, 12], -10, 20);
  assert.deepEqual(notes(), ['Custom axis · some values lie above it']);
  draw([0, 25, -30, 12], -10, 20);
  assert.deepEqual(notes(), ['Custom axis · some values lie above it', 'Some values lie below it']);
  drawChart(c.el, { series: line([1, 2]), xDomain: [0, 1], yFmt: eurAxis, axis: { mode: 'custom', min: 9, max: 1 } });
  assert.equal(c.svg().getAttribute('data-axis'), 'auto', 'a broken custom choice draws as Auto');
  assert.deepEqual(notes(), []);
});

test('JOED-154 drawChart: a new range glides over the ease time, landing exactly; reduced motion, the first drawing and a new key land at once', t => {
  const c = canvas(t, { reduce: true });
  const clock = { now: 1000 };
  t.mock.method(performance, 'now', () => clock.now);
  let again = 0;
  const draw = (values, key = 'change') => drawChart(c.el, { series: line(values), xDomain: [0, values.length - 1], zero: true, yFmt: changeAxis, tickGap: 56, ease: 180, easeKey: key, again: () => { again++; } });
  const first = draw([0, 10]).target;
  assert.deepEqual(c.range(), [first.lo, first.hi], 'the first drawing lands at once');
  c.motion.reduce = false;
  const wide = draw([0, 100, -100]).target;
  assert.deepEqual(c.range(), [first.lo, first.hi], 'a new target starts from the range on screen');
  assert.equal(again, 1, 'and asks for the next frame');
  clock.now += 90;
  const mid = draw([0, 100, -100]);
  assert.ok(mid.ax.lo < first.lo && mid.ax.lo > wide.lo && mid.ax.hi > first.hi && mid.ax.hi < wide.hi, `half-way: ${mid.ax.lo}…${mid.ax.hi}`);
  assert.ok(spacing(mid.ax, mid.ph) >= 56 - 1e-9, 'labels keep 56 px apart while it glides');
  assert.equal(again, 2);
  clock.now += 90;
  draw([0, 100, -100]);
  assert.deepEqual(c.range(), [wide.lo, wide.hi], 'after the ease time it lands exactly');
  assert.equal(again, 2, 'and stops asking');
  draw([0, 4000], 'money');
  const money = c.range();
  assert.ok(money[1] >= 4000 && again === 2, 'another key (Change to Money) lands at once');
  c.motion.reduce = true;
  draw([0, 10], 'money');
  assert.deepEqual(c.range(), [first.lo, first.hi], 'with reduced motion every change lands at once');
  assert.equal(again, 2);
});

// ---------- Fix round 1 (the Codex gate on 5451d58) ----------
const pathPoints = d => [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(m => [Number(m[1]), Number(m[2])]);
// A money label as drawn ("+€ 2,5", "−€ 1.000.000") read back as a number.
const amount = text => Number(text.replace(/[€+\s\u00a0]/g, '').replace(MINUS, '-').replace(/\./g, '').replace(',', '.'));
// The drawn money labels, top to bottom: their y, words, value, and the value
// at the height of their own grid line.
function drawnLabels(el, scale) {
  const lines = el.querySelectorAll('line').filter(l => l.getAttribute('x1') === String(scale.pad.l) && l.getAttribute('y1') === l.getAttribute('y2'));
  return el.querySelectorAll('text').filter(n => n.getAttribute('text-anchor') === 'end' && Number(n.getAttribute('x')) < scale.pad.l).map(n => {
    const y = Number(n.getAttribute('y')), line = lines.find(l => Math.abs(Number(l.getAttribute('y1')) + 3.5 - y) <= 0.11);
    const at = line ? scale.ax.hi - (Number(line.getAttribute('y1')) - scale.pad.t) / scale.ph * (scale.ax.hi - scale.ax.lo) : NaN;
    return { y, text: n.textContent, value: amount(n.textContent), at };
  }).sort((a, b) => a.y - b.y);
}

// The zero grid lines drawn: full-width horizontal lines at zero, in the zero style.
const zeroLines = (el, scale) => el.querySelectorAll('line').filter(l => l.getAttribute('x1') === String(scale.pad.l) && l.getAttribute('y1') === l.getAttribute('y2') &&
  Math.abs(Number(l.getAttribute('y1')) - scale.Y(0)) <= 0.06 && ['1.2', '1.4'].includes(l.getAttribute('stroke-width')));

test('JOED-154 fix 1: a value beyond a custom axis never puts a dot outside the plot; the newest is a chevron at the edge it lies past', t => {
  const c = canvas(t);
  const series = [{ pts: [{ x: 0, v: 0 }, { x: 1, v: 3 }, { x: 2, v: -100 }], color: 'var(--desk-j)', area: false, live: true }];
  const scale = drawChart(c.el, { series, xDomain: [0, 2], zero: true, yFmt: changeAxis, tickGap: 56, axis: { mode: 'custom', min: -5, max: 5 }, tipFmt: () => ({ html: 'J', text: 'J' }) });
  const inside = y => y >= scale.pad.t - 0.5 && y <= scale.pad.t + scale.ph + 0.5, placed = () => c.el.querySelectorAll('circle').filter(d => d.getAttribute('cy') !== null);
  assert.deepEqual(placed().filter(d => !inside(Number(d.getAttribute('cy')))).map(d => d.getAttribute('cy')), [], 'no end dot off the plot (it was at cy 2784 on 5451d58)');
  const marks = c.el.querySelectorAll('[data-beyond]');
  assert.deepEqual(marks.map(m => m.getAttribute('data-beyond')), ['below'], 'the newest value is marked below the axis');
  assert.ok(pathPoints(marks[0].getAttribute('d')).every(([x, y]) => inside(y) && Math.abs(x - scale.X(2)) <= 4), 'inside the plot, at its time');
  assert.ok(c.el.querySelectorAll('[data-axis-note]').some(n => /below it/.test(n.textContent)), 'as the note says');
  // Inspecting the newest point: its words go to the tip, no dot leaves the plot.
  scale.inspectAt(scale.X(2));
  const dot = c.el.querySelector('.xd');
  assert.equal(dot.getAttribute('visibility'), 'hidden');
  scale.inspectAt(scale.X(1));
  assert.ok(dot.getAttribute('visibility') === 'visible' && inside(Number(dot.getAttribute('cy'))), 'a value inside the axis keeps its dot');
  // Above the axis too, and an automatic fit is unchanged: its newest dot stays.
  drawChart(c.el, { series: [{ ...series[0], pts: [{ x: 0, v: 0 }, { x: 1, v: 80 }] }], xDomain: [0, 1], zero: true, yFmt: changeAxis, tickGap: 56, axis: { mode: 'custom', min: -5, max: 5 } });
  assert.deepEqual(c.el.querySelectorAll('[data-beyond]').map(m => m.getAttribute('data-beyond')), ['above']);
  drawChart(c.el, { series, xDomain: [0, 2], zero: true, yFmt: changeAxis, tickGap: 56, axis: { mode: 'auto' } });
  assert.equal(c.el.querySelectorAll('[data-beyond]').length, 0);
  assert.ok(placed().length === 1 && inside(Number(placed()[0].getAttribute('cy'))), 'Auto holds the value, so its dot is drawn');
});

test('JOED-154 fix 2: custom ranges draw neighbouring labels at least 56 px apart, each a different, true value, tiny ranges included', t => {
  assert.deepEqual(fixedAxis(0, 0.01, { px: 200, gap: 56 }).ticks, [0, 0.01], 'the gate’s case: two cents, two labels (5451d58 drew 0,01 twice)');
  for (const height of [140, 200, 236, 300, 340]) {
    for (const [min, max] of [[0, 0.01], [0, 0.03], [-0.05, 0.05], [0.01, 0.09], [0, 0.004], [4999.99, 5000.01], [4937, 5061], [-25, 40.5], [-12, 30.5], [0, 1], [-1e6, 1e6]]) {
      const c = canvas(t, { height });
      const scale = drawChart(c.el, { series: line([min, max]), xDomain: [0, 1], zero: true, yFmt: changeAxis, tickGap: 56, axis: { mode: 'custom', min, max } });
      const labels = drawnLabels(c.el, scale), at = `${min}…${max} on ${scale.ph} px`;
      labels.forEach((l, i) => {
        if (i) assert.ok(l.y - labels[i - 1].y >= 56, `${at}: ${labels[i - 1].text} and ${l.text} drawn ${(l.y - labels[i - 1].y).toFixed(1)} px apart`);
        assert.ok(Math.abs(l.value - l.at) <= 0.005 + 0.06 * (max - min) / scale.ph, `${at}: ${l.text} sits on its own value (${l.at})`);
      });
      assert.equal(new Set(labels.map(l => l.text)).size, labels.length, `${at}: no label twice`);
      assert.ok(labels.length >= (max - min >= 0.01 && scale.ph >= 56 ? 2 : 1), `${at}: ${labels.map(l => l.text)}`);
      assert.equal(zeroLines(c.el, scale).length, min <= 0 && max >= 0 ? 1 : 0, `${at}: the zero line when zero is in view`);
    }
  }
  // The same holds while a range glides, and in Auto and Max.
  for (const mode of ['auto', 'max']) {
    const c = canvas(t, { height: 236 });
    const scale = drawChart(c.el, { series: line([-37, 23]), xDomain: [0, 1], zero: true, base: 5000, margin: 0.08, yFmt: changeAxis, tickGap: 56, axis: { mode }, maxValues: [-60, 41] });
    const labels = drawnLabels(c.el, scale);
    assert.ok(labels.length >= 2 && labels.every((l, i) => !i || l.y - labels[i - 1].y >= 56) && labels.some(l => l.text === `€${NB}0`), `${mode}: ${labels.map(l => l.text)}`);
  }
  assert.equal(DRAWN_SLACK, 0.1, 'labels are planned a tenth of a pixel wider, as they are drawn');
});

test('JOED-154 fix 5: every chart’s money labels state the value of their own line, a 2,5 step included (before JOED-154, 2,5 read "3")', t => {
  // The call shapes of Desk's day chart (desk.js), the Results curve (results.js), and History in Money and Change (history.js).
  const shapes = {
    desk: { zero: true, ticks: 3, yFmt: eurAxis, pad: { l: 52 } },
    results: { zero: true, strongZero: true, yFmt: eurAxis, ticks: 4 },
    money: { base: 5000, margin: 0.08, yFmt: eurAxis, ticks: 5, tickGap: 56, axis: { mode: 'auto' } },
    change: { zero: true, base: 5000, margin: 0.08, yFmt: changeAxis, ticks: 5, tickGap: 56, axis: { mode: 'auto' } },
  };
  let twoAndAHalf = 0;
  for (const [name, o] of Object.entries(shapes)) {
    for (const values of [[0, 7.4], [0, 9.9], [-3, 6], [0, 0.6], [4990, 5010], [-37, 23], [0, 120], [2.5, 12.4]]) {
      const c = canvas(t, { height: name === 'desk' ? 160 : 300 });
      const scale = drawChart(c.el, { series: line(values), xDomain: [0, 1], ...o });
      const labels = drawnLabels(c.el, scale), at = `${name} ${values}`;
      assert.ok(labels.length >= 2, at);
      for (const l of labels) assert.ok(Math.abs(l.value - l.at) <= 1e-6 + 0.06 * (scale.ax.hi - scale.ax.lo) / scale.ph, `${at}: "${l.text}" states the value of its line, ${l.at}`);
      if (scale.ax.step === 2.5) { twoAndAHalf++; assert.ok(labels.some(l => /2,5$/.test(l.text)) || labels.some(l => /7,5$/.test(l.text)), `${at}: ${labels.map(l => l.text)}`); }
    }
  }
  assert.ok(twoAndAHalf > 0, 'a 2,5 step was drawn');
  // Desk's day chart from € 0 to € 7,40: the labels read 2,5 and 7,5, not 3 and 8.
  const c = canvas(t, { height: 160 });
  drawChart(c.el, { series: line([0, 7.4]), xDomain: [0, 1], ...shapes.desk });
  assert.deepEqual(c.el.querySelectorAll('text').filter(n => n.getAttribute('text-anchor') === 'end').map(n => n.textContent), [`€${NB}0,0`, `€${NB}2,5`, `€${NB}5,0`, `€${NB}7,5`]);
});

// ---------- Fix round 2 (the Codex re-gate on cccf6de) ----------
test('JOED-154 fix 6: an isolated value beyond a custom axis is no dot off the plot but a chevron at its edge, and the lines are clipped to the plot', t => {
  const c = canvas(t);
  // The re-gate's case: a 300 px chart, Custom −5 to 5, an observation at 5,1 alone between two gaps; another alone at 4,9.
  const pts = [{ x: 0, v: 0 }, { x: 1, v: 1 }, { x: 2, v: null }, { x: 3, v: 5.1 }, { x: 4, v: null }, { x: 5, v: 4.9 }, { x: 6, v: null }, { x: 7, v: 2 }, { x: 8, v: 3 }];
  const scale = drawChart(c.el, { series: [{ pts, color: 'var(--desk-j)', area: false }], xDomain: [0, 8], zero: true, yFmt: changeAxis, tickGap: 56, axis: { mode: 'custom', min: -5, max: 5 } });
  const inside = y => y >= scale.pad.t - 0.5 && y <= scale.pad.t + scale.ph + 0.5;
  const dots = c.el.querySelectorAll('circle').filter(d => d.getAttribute('cy') !== null);
  assert.deepEqual(dots.filter(d => !inside(Number(d.getAttribute('cy')))).map(d => d.getAttribute('cy')), [], 'no dot off the plot (cccf6de drew the 5,1 at cy 9,4, above the plot at 12)');
  assert.ok(dots.some(d => d.getAttribute('r') === '2' && Math.abs(Number(d.getAttribute('cx')) - scale.X(5)) < 0.11 && inside(Number(d.getAttribute('cy')))), 'the isolated 4,9 keeps its dot');
  const marks = c.el.querySelectorAll('[data-beyond]');
  assert.deepEqual(marks.map(m => [m.getAttribute('data-beyond'), Math.round(pathPoints(m.getAttribute('d'))[1][0])]), [['above', Math.round(scale.X(3))]], 'the isolated 5,1 is a chevron above the axis, at its time');
  assert.ok(pathPoints(marks[0].getAttribute('d')).every(([, y]) => inside(y)));
  const clip = c.el.querySelector('clippath rect'), top = Number(clip.getAttribute('y')), bottom = top + Number(clip.getAttribute('height'));
  assert.ok(top >= scale.pad.t - 1 && bottom <= scale.pad.t + scale.ph + 1, `the lines' clip is the plot box plus half a line: ${top}…${bottom} for ${scale.pad.t}…${scale.pad.t + scale.ph}`);
  // An isolated newest value beyond the axis is one chevron, not two.
  drawChart(c.el, { series: [{ pts: [{ x: 0, v: 0 }, { x: 1, v: null }, { x: 2, v: -9 }], color: 'var(--desk-j)', area: false }], xDomain: [0, 2], zero: true, yFmt: changeAxis, tickGap: 56, axis: { mode: 'custom', min: -5, max: 5 } });
  assert.deepEqual(c.el.querySelectorAll('[data-beyond]').map(m => m.getAttribute('data-beyond')), ['below']);
  assert.deepEqual(c.el.querySelectorAll('circle').filter(d => d.getAttribute('cy') !== null).map(d => [d.getAttribute('r'), d.getAttribute('cx')]), [['2', scale.X(0).toFixed(1)]],
    'only the isolated 0 at the start is a dot');
  // An automatic fit holds every value: isolated dots are drawn as before.
  drawChart(c.el, { series: [{ pts, color: 'var(--desk-j)', area: false }], xDomain: [0, 8], zero: true, yFmt: changeAxis, tickGap: 56, axis: { mode: 'auto' } });
  assert.equal(c.el.querySelectorAll('circle').filter(d => d.getAttribute('r') === '2').length, 2);
  assert.equal(c.el.querySelectorAll('[data-beyond]').length, 0);
});

test('JOED-154 fix 7: the zero line is drawn whenever zero is in view, whichever labels are kept (Custom −0,99 to 0,99 on 200 px)', t => {
  assert.deepEqual(fixedAxis(-0.99, 0.99, { px: 200, gap: 56 + DRAWN_SLACK }).ticks, [-0.99, 0, 0.99], 'the bounds and zero, 100 px apart (cccf6de kept only the bounds)');
  assert.deepEqual(fixedAxis(-0.99, 0.99, { px: 100, gap: 56 + DRAWN_SLACK }).ticks, [-0.99, 0.99], 'on 100 px zero has no room for a label');
  const draw = (height, min, max, more = {}) => {
    const c = canvas(t, { height });
    const scale = drawChart(c.el, { series: line([min, max]), xDomain: [0, 1], zero: true, yFmt: changeAxis, tickGap: 56, axis: { mode: 'custom', min, max }, ...more });
    return { c, scale, zero: zeroLines(c.el, scale), labels: drawnLabels(c.el, scale) };
  };
  for (const [height, labelled] of [[236, true], [136, false]]) {
    const { scale, zero, labels } = draw(height, -0.99, 0.99);
    assert.equal(zero.length, 1, `${scale.ph} px: one zero line`);
    assert.ok(Math.abs(Number(zero[0].getAttribute('y1')) - scale.Y(0)) <= 0.06 && zero[0].getAttribute('stroke-width') === '1.2', `${scale.ph} px: at zero, in the zero style`);
    assert.equal(labels.some(l => l.value === 0), labelled, `${scale.ph} px: ${labels.map(l => l.text)}`);
  }
  assert.equal(draw(236, -0.99, 0.99, { zero: false }).zero.length, 0, 'no zero line unless the chart asks for one');
  assert.equal(draw(236, 0.5, 0.99).zero.length, 0, 'none when zero is not in view');
  assert.equal(draw(236, -12, 30.5).zero.length, 1, 'one, not two, when a label sits at zero');
  // Auto in Change and the zero-based Desk and Results shapes keep theirs.
  for (const o of [{ axis: { mode: 'auto' }, base: 5000, margin: 0.08, tickGap: 56 }, { ticks: 3, pad: { l: 52 } }, { strongZero: true, ticks: 4 }]) {
    const c = canvas(t, { height: 236 });
    const scale = drawChart(c.el, { series: line([-3, 7.4]), xDomain: [0, 1], zero: true, yFmt: changeAxis, ...o });
    assert.equal(zeroLines(c.el, scale).length, 1, JSON.stringify(o));
  }
});

// ---------- Fix round 3 (the Codex re-gate on 3cae300) ----------
// Every dot's and chevron's ink: circles by radius, half their stroke and the
// halo's widest breath (×2,2); chevrons by their points and half their stroke.
function inkOutside(el, scale) {
  const top = scale.pad.t, bottom = scale.pad.t + scale.ph, out = [];
  for (const d of el.querySelectorAll('circle')) {
    if (d.getAttribute('cy') === null || d.getAttribute('visibility') === 'hidden') continue;
    const cy = Number(d.getAttribute('cy')), r = Number(d.getAttribute('r')) * (d.getAttribute('class') === 'dot-live' ? 2.2 : 1) + Number(d.getAttribute('stroke-width') ?? 0) / 2;
    if (cy - r < top - 1e-6 || cy + r > bottom + 1e-6) out.push({ circle: d.getAttribute('class') ?? `r${d.getAttribute('r')}`, from: cy - r, to: cy + r });
  }
  for (const m of el.querySelectorAll('path').filter(p => p.getAttribute('data-beyond') !== null || (p.getAttribute('class') === 'xc' && p.getAttribute('visibility') === 'visible'))) {
    for (const [x, y] of pathPoints(m.getAttribute('d'))) if (y - 1 < top - 1e-6 || y + 1 > bottom + 1e-6 || x - 1 < 0 || x + 1 > scale.W) out.push({ chevron: m.getAttribute('d'), x, y });
  }
  return out;
}

test('JOED-154 fix 8: a dot is drawn only where all its ink fits in the plot; 5,01 and 4,99 on Custom −5 to 5 at 300 px, History’s line width, are chevrons', t => {
  const c = canvas(t);
  // History's series: line width 1,8, live (a breathing halo once motion is on). Isolated 5,01, 4,99, 4 and −4,99; the newest 4,99.
  const pts = [{ x: 0, v: 0 }, { x: 1, v: 1 }, { x: 2, v: null }, { x: 3, v: 5.01 }, { x: 4, v: null }, { x: 5, v: 4.99 }, { x: 6, v: null }, { x: 7, v: 4 }, { x: 8, v: null },
    { x: 9, v: -4.99 }, { x: 10, v: null }, { x: 11, v: 2 }, { x: 12, v: 4.99 }];
  const series = [{ pts, color: 'var(--desk-j)', w: 1.8, live: true, area: false }];
  const o = { series, xDomain: [0, 12], zero: true, yFmt: changeAxis, tickGap: 56, axis: { mode: 'custom', min: -5, max: 5 }, tipFmt: () => ({ html: 'J', text: 'J' }) };
  drawChart(c.el, o);
  c.motion.reduce = false;
  const scale = drawChart(c.el, o);
  assert.deepEqual(inkOutside(c.el, scale), [], 'no ink outside the plot (3cae300 drew 5,01 at cy 11,7 and 4,99 up to 10,3, above the plot at 12)');
  const marks = c.el.querySelectorAll('[data-beyond]').map(m => [m.getAttribute('data-beyond'), Math.round(pathPoints(m.getAttribute('d'))[1][0])]);
  assert.deepEqual(marks, [['above', Math.round(scale.X(3))], ['above', Math.round(scale.X(5))], ['below', Math.round(scale.X(9))], ['above', Math.round(scale.X(12))]],
    '5,01, 4,99 and −4,99 alone, and the newest 4,99, are chevrons at the edges they reach');
  assert.ok(c.el.querySelectorAll('circle').some(d => d.getAttribute('r') === '2' && Math.abs(Number(d.getAttribute('cx')) - scale.X(7)) < 0.11), 'the isolated 4 keeps its dot');
  // Inspecting the newest 4,99, whose dot would not fit: no dot, and its own chevron marks it (no second one); one that fits shows its dot.
  scale.inspectAt(scale.X(12));
  assert.deepEqual([c.el.querySelector('.xd').getAttribute('visibility'), c.el.querySelector('.xc').getAttribute('visibility')], ['hidden', 'hidden']);
  assert.deepEqual(inkOutside(c.el, scale), []);
  scale.inspectAt(scale.X(11));
  assert.deepEqual([c.el.querySelector('.xd').getAttribute('visibility'), c.el.querySelector('.xc').getAttribute('visibility')], ['visible', 'hidden']);
  assert.deepEqual(inkOutside(c.el, scale), []);
  // A newest value whose ring fits but whose halo would not: the ring alone.
  const near = scale.ax.hi - (7 / scale.ph) * (scale.ax.hi - scale.ax.lo);
  drawChart(c.el, { ...o, series: [{ ...series[0], pts: [{ x: 0, v: 0 }, { x: 12, v: near }] }] });
  assert.deepEqual(c.el.querySelectorAll('circle').filter(d => d.getAttribute('cy') !== null).map(d => d.getAttribute('class') ?? 'ring'), ['ring']);
  assert.deepEqual(inkOutside(c.el, scale), []);
  // An automatic fit holds its values: an edge value keeps its newest dot, as before.
  drawChart(c.el, { ...o, axis: { mode: 'auto' } });
  assert.equal(c.el.querySelectorAll('[data-beyond]').length, 0);
  assert.ok(c.el.querySelectorAll('circle').some(d => d.getAttribute('r') === '4' && d.getAttribute('cy') !== null));
});

test('JOED-154 fix 9: every chevron is drawn once, outside the clipped lines, whole: an isolated newest value at 600 px keeps both wings', t => {
  const c = canvas(t);
  const draw = (pts, more = {}) => drawChart(c.el, { series: [{ pts, color: 'var(--desk-j)', w: 1.8, area: false }], xDomain: [0, 2], zero: true, yFmt: changeAxis, tickGap: 56, axis: { mode: 'custom', min: -5, max: 5 }, ...more });
  // The re-gate's case: the newest value follows a gap and sits at the window's end.
  let scale = draw([{ x: 0, v: 0 }, { x: 1, v: null }, { x: 2, v: 9 }]);
  let marks = c.el.querySelectorAll('[data-beyond]');
  assert.equal(marks.length, 1, 'one chevron, not two');
  assert.equal(marks[0].closest('g[clip-path]'), null, 'outside the clipped group (3cae300 drew it inside, its right wing cut at 586)');
  const wings = pathPoints(marks[0].getAttribute('d')).map(([x]) => x);
  assert.deepEqual(wings.map(x => Math.round(x)), [582, 586, 590], 'both wings, centred on its time at 586');
  assert.deepEqual(inkOutside(c.el, scale), []);
  // Where a time sits at the chart's very edge, the chevron moves in just enough to stay whole.
  for (const [pad, x] of [[{ r: 0 }, 2], [{ l: 0 }, 0]]) {
    scale = draw([{ x: 0, v: x === 0 ? 9 : 0 }, { x: 1, v: null }, { x: 2, v: x === 2 ? 9 : 0 }], { pad });
    marks = c.el.querySelectorAll('[data-beyond]');
    assert.equal(marks.length, 1);
    assert.deepEqual(inkOutside(c.el, scale), [], `pad ${JSON.stringify(pad)}: whole inside the chart`);
  }
});

// ---------- Fix round 4 (the Codex re-gate on 9d98a06) ----------
test('JOED-154 fix 10: an inspected value beyond a custom axis is marked by one chevron: its own when it has one, else the inspection’s', t => {
  const c = canvas(t);
  // The chevrons on show: the drawn ones and the inspection's when visible, by where their tips are.
  const shown = () => c.el.querySelectorAll('path').filter(p => p.getAttribute('data-beyond') !== null || (p.getAttribute('class') === 'xc' && p.getAttribute('visibility') === 'visible'))
    .map(p => Math.round(pathPoints(p.getAttribute('d'))[1][0]));
  const draw = pts => drawChart(c.el, { series: [{ pts, color: 'var(--desk-j)', w: 1.8, area: false }], xDomain: [0, pts.length - 1], zero: true, yFmt: changeAxis, tickGap: 56,
    axis: { mode: 'custom', min: -5, max: 5 }, tipFmt: () => ({ html: 'J', text: 'J' }) });
  // The re-gate's case: points 0 and 9, the newest inspected. 9d98a06 showed two identical chevrons.
  let scale = draw([{ x: 0, v: 0 }, { x: 1, v: 9 }]);
  scale.inspectAt(scale.X(1));
  assert.deepEqual(shown(), [Math.round(scale.X(1))], 'one visible chevron for the newest value');
  // A value beyond the axis inside a line has no chevron of its own: inspecting it shows the inspection's.
  scale = draw([{ x: 0, v: 0 }, { x: 1, v: 9 }, { x: 2, v: 1 }]);
  assert.deepEqual(shown(), [], 'nothing marked before inspection: the line is cut at the edge');
  scale.inspectAt(scale.X(1));
  assert.deepEqual(shown(), [Math.round(scale.X(1))], 'one chevron while it is inspected');
  scale.inspectAt(scale.X(2));
  assert.deepEqual(shown(), [], 'and none once a value that fits is inspected');
  assert.equal(c.el.querySelector('.xd').getAttribute('visibility'), 'visible');
});

test('axis fits sparse arrays above the argument limit and nearly equal large balances', () => {
  const values = new Float64Array(200000).fill(NaN);
  values[0] = -36;
  values[values.length - 1] = 123;
  for (const fit of [chart.chartAxis({}, values, 220),
    chart.chartAxis({ axis: { mode: 'max' }, maxValues: values }, [1], 220)]) {
    assert.ok(fit.lo <= -36 && fit.hi >= 123);
  }
  for (const series of [[], [NaN, null, Infinity], [1e30], [1e16, 1e16 + 2]]) {
    const fit = chart.chartAxis({ margin: 0.08 }, series, 220);
    assert.ok(Number.isFinite(fit.hi - fit.lo) && fit.hi > fit.lo);
    assert.ok(fit.ticks.length && fit.ticks.every(Number.isFinite));
    for (const v of series.filter(Number.isFinite)) assert.ok(fit.lo <= v && v <= fit.hi);
  }
});

test('Max redraws distinguish a flat zero line, an empty series and extreme values', t => {
  const c = canvas(t);
  const draw = values => drawChart(c.el, { series: line(values), xDomain: [0, 2],
    axis: { mode: 'max' }, maxValues: [NaN, null, -Infinity], zero: true, tickGap: 56 });
  const zero = draw([0, -0, 0]);
  assert.ok(zero.ax.lo <= 0 && zero.ax.hi > 0);
  assert.equal(zero.ax.ticks.filter(v => v === 0).length, 1);
  assert.equal(Number(c.svg().querySelector('circle[r="4"]').getAttribute('cy')), Number(zero.Y(0).toFixed(1)));
  assert.equal(draw([]), null);
  assert.equal(c.svg().getAttribute('aria-label'), 'No data');
  assert.equal(c.svg().querySelector('circle'), null);
  for (const limit of [2 ** 54, 1e30]) {
    const { ax, Y, pad, ph } = draw([-limit, 0, limit]);
    // At 1e30 the rounded tick step can put the bound one float below the
    // sample. Check both endpoints at the renderer's tenth-pixel precision.
    const tolerance = limit === 1e30 ? limit * Number.EPSILON : 0;
    assert.ok(ax.lo <= -limit + tolerance && ax.hi >= limit - tolerance);
    assert.ok(Number(Y(limit).toFixed(1)) >= pad.t && Number(Y(-limit).toFixed(1)) <= pad.t + ph);
    assert.ok(ax.ticks.includes(0) && ax.ticks.every((v, i) => Number.isFinite(v) && (!i || v > ax.ticks[i - 1])));
    assert.doesNotMatch(c.svg().textContent, /NaN|Infinity|No data/);
    assert.doesNotMatch(c.svg().querySelector('path').getAttribute('d'), /NaN|Infinity/);
  }
});

test('invalid samples break paths and never become endpoints, axis values or hover targets', t => {
  const c = canvas(t);
  const pts = [{ x: 0, v: 5 }, null, { x: 1, v: NaN }, { x: 2, v: 2 }, { x: NaN, v: 1e6 },
    { x: 4, v: 7 }, { x: 5, v: Infinity }];
  const scale = drawChart(c.el, { series: [{ pts, color: 'red' }], xDomain: [0, 5], tipFmt: ([p]) => String(p.v) });
  assert.doesNotMatch(c.svg().innerHTML, /NaN|Infinity/);
  assert.ok(scale.ax.hi < 100);
  assert.equal(c.svg().querySelectorAll('path').length, 0);
  assert.equal(c.svg().querySelectorAll('circle[r="2"]').length, 3);
  assert.equal(Number(c.svg().querySelector('circle[r="4"]').getAttribute('cx')), Number(scale.X(4).toFixed(1)));
  assert.equal(scale.inspectAt(scale.X(5)), true);
  assert.equal(c.el.querySelector('.ctip').textContent, '7');
  drawChart(c.el, { series: line([NaN, null]), xDomain: [0, 1] });
  assert.equal(c.svg().textContent, 'No data');
  assert.equal(c.el.querySelector('.ctip').classList.contains('on'), false);
  assert.equal(c.el.onpointermove, null);
});

test('hover stops at plot edges, clears missing hits and survives a temporarily undersized plot', t => {
  const c = canvas(t), tip = c.el.querySelector('.ctip');
  const o = { series: line([1, 2]), xDomain: [0, 1], hitTest: x => [x === 0 ? { x, v: 1 } : null],
    tipFmt: ([p]) => String(p.x) };
  const scale = drawChart(c.el, o);
  assert.ok(scale.inspectAt(scale.X(0) - 3));
  assert.equal(tip.textContent, '0');
  assert.equal(scale.inspectAt(NaN), false);
  assert.equal(scale.inspectAt(scale.X(1)), false);
  assert.equal(tip.classList.contains('on'), false);
  assert.equal(c.el.querySelector('.xh').getAttribute('visibility'), 'hidden');
  for (const size of [{ w: 78, h: 300 }, { w: 600, h: 20 }]) {
    drawChart(c.el, o);
    assert.equal(drawChart(c.el, { ...o, size }), null);
    assert.equal(c.el.onpointermove, null);
    assert.equal(c.svg(), null);
  }
  assert.ok(drawChart(c.el, o).inspectAt(scale.X(0)));
  assert.equal(drawChart(c.el, { ...o, xDomain: [0, NaN] }), null);
  assert.equal(c.svg().textContent, 'No data');
});

test('Results summary tips clear the warning without moving tips on other charts', t => {
  const { el } = canvas(t, { height: 196 }), tip = el.querySelector('.ctip');
  el.clientWidth = 296;
  Object.assign(tip, { offsetWidth: 296, offsetHeight: 67 });
  el.insertAdjacentHTML('afterbegin', '<div id="resStatus">Stale</div>');
  const inspect = () => {
    const scale = drawChart(el, { series: line([0, 1]), xDomain: [0, 1], pad: { t: 68 }, tipFmt: () => 'Several closes' });
    assert.ok(scale.inspectAt(scale.X(1)));
    return [tip.style.left, tip.style.top];
  };
  assert.deepEqual(inspect(), ['0px', '0px']);
  el.setAttribute('id', 'curve');
  assert.deepEqual(inspect(), ['0px', '68px']);
  el.querySelector('#resStatus').textContent = '';
  assert.deepEqual(inspect(), ['0px', '0px']);
});

test('a redraw without keyboard stops retires the previous cursor and live announcement', t => {
  const { el } = canvas(t), live = { textContent: '' };
  const draw = points => drawChart(el, { series: line([4, 5]), xDomain: [0, 1],
    inspect: { points, live }, tipFmt: ([p]) => ({ text: String(p.v), html: String(p.v) }) });
  document.activeElement = el;
  draw([0, 1]);
  el.onkeydown({ target: el, key: 'End', preventDefault() {} });
  assert.equal(live.textContent, '5');
  draw([null, NaN, 2]);
  assert.equal(live.textContent, '');
  assert.equal(el.getAttribute('tabindex'), '-1');
  assert.equal(el.onkeydown, null);
  draw([0, 1]);
  assert.equal(live.textContent, '');
  assert.equal(el.querySelector('.ctip').classList.contains('on'), false);
});
