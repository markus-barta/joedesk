import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { htmlDocument } from './fixtures/preview-dom.mjs';

const { HS, cancelInteractions, historyChart, initHistoryInput } = await import('../public/joe/history.js');
const { toColumns } = await import('../public/joe/history-model.js');
const { forgetChartMemory } = await import('../public/joe/chart.js');
const folder = new URL('../docs/curve-keys/', import.meta.url);
const html = readFileSync(new URL('curve-keys.html', folder), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const trials = [
  // Key, label, plot cursor, plot interval, slider interval, words for each action.
  ['PageUp', 'Page Up', 35, [30, 60], [60, 90], /earlier/, /later/],
  ['PageDown', 'Page Down', 55, [30, 60], [0, 30], /later/, /earlier/],
  ['Home', 'Home', 30, [30, 60], [0, 30], /first/, /oldest/],
  ['End', 'End', 60, [30, 60], [60, 90], /last/, /newest/],
  ['Shift+ArrowLeft', 'Shift + Left', 45, [27, 57], [35, 55], /earlier/, /narrowed/],
];

const at = minute => Date.parse('2026-10-14T08:00:00Z') + minute * 60000;
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit' });
const time = minute => clock.format(at(minute));
const money = minute => '€' + (4900 + minute).toLocaleString('en-GB');
const interval = bounds => bounds.map(time).join('–');
const columns = toColumns(Array.from({ length: 91 }, (_, i) => ({
  t: new Date(at(i)).toISOString(),
  desks: { j: { money: { equity: { amount: String(4900 + i), currency: 'EUR' } } } },
})));

function events(element) {
  const handlers = new Map();
  element.addEventListener = (name, fn) => {
    if (!handlers.has(name)) handlers.set(name, []);
    handlers.get(name).push(fn);
  };
  return (name, properties = {}) => {
    const event = { target: element, currentTarget: element, preventDefault() { this.defaultPrevented = true; }, ...properties };
    element['on' + name]?.(event);
    for (const handler of handlers.get(name) ?? []) handler(event);
    return Boolean(event.defaultPrevented);
  };
}

const keyEvent = command => command === 'Shift+ArrowLeft' ? { key: 'ArrowLeft', shiftKey: true } : { key: command };

function practice() {
  const document = htmlDocument(html);
  const find = selector => document.querySelector(selector);
  for (const button of document.querySelectorAll('button')) {
    button.send = events(button);
    button.focus = () => {
      if (document.activeElement === button) return;
      document.activeElement = button;
      button.send('focus');
    };
    button.click = () => { button.focus(); button.send('click'); };
  }
  runInNewContext(script, { document }, { filename: 'curve-keys.html' });
  assert.equal(find('.interactive').hidden, false);
  const view = () => ({
    reading: find('.reading').textContent,
    interval: find('.interval').textContent,
    follow: find('.follow').textContent,
  });
  const result = () => find('[role="status"]').textContent;
  return { document, find, view, result };
}

// Use both real key listeners. Inspection lives on chart.onkeydown, panning
// on the chart listener and the middle slider's bubbling keys on the track.
function board(t, target, command) {
  const saved = { ...HS };
  for (const key of ['document', 'matchMedia']) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => { if (prior) Object.defineProperty(globalThis, key, prior); else delete globalThis[key]; });
  }
  t.after(() => { cancelInteractions(); Object.assign(HS, saved); forgetChartMemory(); });
  globalThis.matchMedia = query => ({ matches: query === '(prefers-reduced-motion: reduce)' });
  globalThis.document = htmlDocument(`
    <div id="histChart"><div class="ctip" id="histTip"></div></div><div id="histLive"></div>
    <div id="histMini"><div id="histTrack"><div id="histMiniPlot"></div>
      <div id="histWin" role="slider"></div>
      <div data-edge="from"><i></i></div><div data-edge="to"><i></i></div>
    </div></div><div id="histControls"><span class="mod-key"></span></div>`);
  const chart = document.getElementById('histChart'), live = document.getElementById('histLive');
  const track = document.getElementById('histTrack'), win = document.getElementById('histWin');
  Object.assign(chart, { clientWidth: 678, clientHeight: 250 });
  Object.assign(track, { clientWidth: 600, clientHeight: 64 });
  events(document);
  const chartEvent = events(chart), trackEvent = events(track);
  const closest = win.closest.bind(win);
  win.closest = selector => selector.split(',').map(part => closest(part.trim())).find(Boolean) ?? null;
  Object.assign(HS, { desks: ['j'], view: [at(30), at(60)], follow: false, measure: 'money' });
  const context = { now: new Date(at(90)).toISOString(), states: { history: { value: { columns } } } };
  initHistoryInput({ schedule() {} });
  historyChart(context);
  assert.deepEqual(HS.full, [at(0), at(90)]);
  assert.deepEqual(HS.shown, [at(30), at(60)]);
  document.activeElement = chart;
  const press = key => assert.ok(chartEvent('keydown', keyEvent(key)), key);
  press('Home');
  for (let i = 0; i < 15; i++) press('ArrowRight');
  assert.match(live.textContent, /10:45 Vienna time\nJ €\s4\.945,00 observed/);

  let reading = 'No point selected';
  if (target === 'slider') {
    chart.onblur();
    document.activeElement = win;
    assert.ok(trackEvent('keydown', { target: win, ...keyEvent(command) }), command);
    assert.equal(live.textContent, '');
  } else {
    press(command);
    let text = live.textContent;
    if (command === 'Shift+ArrowLeft') {
      historyChart(context);
      // The window announcement takes precedence in the live region during a pan.
      assert.match(live.textContent, /Showing .*10:27 to .*10:57 Vienna time/);
      text = chart.querySelector('.ctip').textContent;
    }
    const match = text.match(/(\d\d:\d\d) Vienna time\s*J €\s(\d)\.(\d{3}),00 observed/);
    assert.ok(match, text);
    reading = match[1] + ' · €' + match[2] + ',' + match[3];
  }
  return { reading, interval: HS.view.map(ms => clock.format(ms)).join('–'), follow: HS.follow ? 'Follow on' : 'Follow off' };
}

test('Curve keys opens from the README and gives both outcomes without JavaScript', () => {
  const readme = readFileSync(new URL('README.md', folder), 'utf8');
  assert.match(readme, /\]\(\.\/curve-keys\.html\)/);
  assert.match(readme, /download/i);
  assert.match(readme, /double-click/i);
  const document = htmlDocument(html);
  assert.equal(document.querySelector('[src], [href], [action]'), null);
  assert.doesNotMatch(html, /https?:|@import|\b(?:import|fetch|localStorage|sessionStorage|indexedDB|location|clipboard|cookie|sendBeacon|XMLHttpRequest|WebSocket)\b/i);
  assert.equal(document.querySelector('.interactive').hidden, true);
  assert.match(document.querySelector('.start').textContent, /10:30–11:00.*Follow off.*10:45.*€4,945/);
  assert.match(document.querySelector('.data').textContent, /91 synthetic readings.*14 October 2026.*Vienna/);
  assert.match(document.querySelector('.challenge').textContent, /11:00–11:30 and Follow on/);
  const rows = document.querySelectorAll('tbody tr');
  assert.equal(rows.length, trials.length);
  for (const [command, label, point, plot, slider] of trials) {
    const row = rows.find(row => row.querySelector('th').textContent === label);
    assert.deepEqual(row.querySelectorAll('td span').map(cell => cell.textContent),
      [command === 'Shift+ArrowLeft' ? interval(plot) : time(point), interval(slider)], label);
  }
});

function checkLine(line, width) {
  const points = line.getAttribute('points').split(' ');
  assert.equal(points.length, width + 1);
  points.forEach((pair, i) => {
    const [x, y] = pair.split(',').map(Number);
    assert.ok(Math.abs(x - 100 * i / width) < 1e-8 && Math.abs(y - (100 - x)) < 1e-8, pair);
  });
}

function checkDrawing({ document, find }, [from, to], point) {
  const close = (percent, fraction) => assert.ok(Math.abs(parseFloat(percent) / 100 - fraction) < 1e-6, percent);
  checkLine(find('.track polyline'), 90);
  checkLine(find('.graph polyline'), to - from);
  close(find('.band').style.left, from / 90);
  close(find('.band').style.width, (to - from) / 90);
  assert.equal(find('.cursor').hidden, point === null);
  if (point !== null) {
    close(find('.cursor').style.left, (point - from) / (to - from));
    close(find('.point').style.top, (to - point) / (to - from));
  }
  const ticks = [from, (from + to) / 2, to];
  assert.deepEqual(document.querySelectorAll('.graph .tick').map(node => node.textContent), ticks.map(time));
  assert.deepEqual(document.querySelectorAll('.price').map(node => node.textContent), ticks.reverse().map(money));
}

for (const [command, label, point, plot, slider, plotWords, sliderWords] of trials) {
  for (const target of ['plot', 'slider']) {
    test('Curve keys matches the board and touch button for ' + label + ' on the ' + target, t => {
      const expected = board(t, target, command);
      const bounds = target === 'plot' ? plot : slider;
      const cursor = target === 'plot' ? point : null;
      assert.deepEqual(expected, {
        reading: cursor === null ? 'No point selected' : time(cursor) + ' · ' + money(cursor),
        interval: interval(bounds), follow: bounds[1] === 90 ? 'Follow on' : 'Follow off',
      });
      const page = practice();
      const { find, view, result } = page;
      const control = find('.' + target);
      control.focus();
      assert.ok(control.send('keydown', keyEvent(command)));
      assert.deepEqual(view(), expected);
      const feedback = result();
      assert.ok(feedback.startsWith(label), feedback);
      assert.match(feedback, target === 'plot' ? plotWords : sliderWords);
      checkDrawing(page, bounds, cursor);
      find('.reset').click();
      control.click();
      const button = find('[data-key="' + command + '"]');
      assert.equal(button.textContent, label);
      button.click();
      assert.deepEqual(view(), expected);
      assert.equal(result(), feedback);
      checkDrawing(page, bounds, cursor);
    });
  }
}

test('Curve keys resets on a switch, retires the reading and replays bounded single presses', () => {
  const page = practice();
  const { document, find, view, result } = page;
  const plot = find('.plot'), slider = find('.slider');
  const start = { reading: '10:45 · €4,945', interval: '10:30–11:00', follow: 'Follow off' };
  assert.deepEqual(view(), start);
  assert.equal(document.activeElement, null);
  assert.equal(find('[role="status"]').getAttribute('aria-live'), 'polite');
  plot.focus();
  plot.send('keydown', { key: 'Home' });
  assert.equal(view().reading, '10:30 · €4,930');
  plot.send('keydown', { key: 'PageUp' });
  assert.equal(view().reading, '10:35 · €4,935', 'new trial starts at 10:45');
  slider.focus();
  assert.deepEqual(view(), { ...start, reading: 'No point selected' });
  assert.doesNotMatch(result(), /10:35|€/);
  assert.equal(plot.getAttribute('aria-pressed'), 'false');
  assert.equal(slider.getAttribute('aria-pressed'), 'true');
  checkDrawing(page, [30, 60], null);
  for (const key of ['PageUp', 'PageUp', 'PageDown', 'PageDown']) {
    slider.send('keydown', { key });
    checkDrawing(page, key === 'PageUp' ? [60, 90] : [0, 30], null);
  }
  plot.focus();
  assert.deepEqual(view(), start);
  assert.doesNotMatch(result(), /11:30|10:00|Page Down/);
  slider.click();
  find('[data-key="End"]').click();
  assert.equal(view().follow, 'Follow on');
  find('.reset').click();
  assert.deepEqual(view(), start);
  assert.equal(document.activeElement, plot);
  assert.equal(plot.getAttribute('aria-pressed'), 'true');
  assert.equal(slider.getAttribute('aria-pressed'), 'false');
  assert.match(result(), /Reset.*10:45.*€4,945/);
  assert.doesNotMatch(result(), /11:30|Follow on/);
  checkDrawing(page, [30, 60], 45);
});

test('Curve keys leaves Tab, scrolling elsewhere, other keys and modified shortcuts alone', () => {
  const { find, view, result } = practice();
  for (const control of [find('.plot'), find('.slider')]) {
    control.focus();
    const before = [view(), result()];
    for (const properties of [
      { key: 'Tab' }, { key: 'Tab', shiftKey: true }, { key: 'ArrowLeft' }, { key: ' ' }, { key: 'Escape' },
      { key: 'Home', shiftKey: true }, { key: 'PageUp', ctrlKey: true }, { key: 'End', altKey: true },
      { key: 'ArrowLeft', shiftKey: true, metaKey: true }, { key: 'PageDown', isComposing: true },
      { key: 'PageDown', target: find('.label') },
    ]) assert.equal(control.send('keydown', properties), false);
    const outside = find('[data-key="Home"]');
    outside.focus();
    assert.equal(outside.send('keydown', { key: 'PageDown' }), false);
    assert.equal(control.send('keydown', { key: 'PageDown' }), false);
    assert.deepEqual([view(), result()], before);
  }
});
