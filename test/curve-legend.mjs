import assert from 'node:assert/strict';
import { test } from 'node:test';
import { htmlDocument } from './fixtures/preview-dom.mjs';

const { HS, chooseHistoryDesk, historyChart, historyQuery, initHistoryControls, readHistoryRoute, renderHistory, toggleFollow } =
  await import('../public/joe/history.js');
const { toColumns } = await import('../public/joe/history-model.js');
const { boardSession } = await import('../public/joe/transport.js');
const ids = ['j', 'joe', 'joel'];
const point = (t, amounts) => ({ t, totals: {}, desks: Object.fromEntries(ids.map((id, i) =>
  [id, { money: { equity: { amount: amounts[i], currency: 'EUR' } } }])) });
const points = [point('2026-10-14T17:38:00.000Z', ['5000.01', '5100', '4990']),
  point('2026-10-14T17:42:00.000Z', ['4999.99', '5101', '4990.05'])];
const ctx = { now: points[1].t, states: { history: { state: 'fresh', value: { columns: toColumns(points) } } },
  feeds: {}, events: { recent: () => [], baseline: () => false } };

function curve(t) {
  const saved = { ...HS }, previous = globalThis.document;
  t.after(() => {
    Object.assign(HS, saved);
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  globalThis.document = htmlDocument(`<div id="histDesks"></div><div id="histLegend"></div>
    <p id="histCompare"></p><div id="histChart"><div class="ctip"></div></div><div id="histLive"></div>
    <div id="histDrawdown"></div><div class="hist-help"></div>`);
  const chart = document.getElementById('histChart'), legend = document.getElementById('histLegend');
  Object.assign(chart, { clientWidth: 678, clientHeight: 250 });
  const scheduled = [];
  initHistoryControls({ schedule: reason => scheduled.push(reason) });
  const render = () => { renderHistory(ctx); historyChart(ctx); };
  render();
  const keys = legend.querySelectorAll('button[data-line-desk]');
  function check(desk, range = 'week', mode = 'change') {
    render();
    const selected = desk === 'all' ? ids : desk === 'none' ? [] : desk.split(',');
    assert.deepEqual(HS.desks, selected);
    assert.equal(historyQuery(), `range=${range}&desk=${desk}&mode=${mode}`);
    assert.deepEqual(document.querySelectorAll('#histDesks [aria-pressed="true"]').map(b => b.dataset.hdesk),
      desk === 'all' ? ['all'] : selected);
    assert.deepEqual(keys.map(b => b.dataset.lineDesk), ids);
    for (const key of keys) {
      const id = key.dataset.lineDesk, shown = selected.includes(id);
      assert.equal(legend.querySelector(`[data-line-desk="${id}"]`), key, 'keep the same focus target');
      assert.equal(key.getAttribute('aria-pressed'), String(shown));
      assert.equal(key.querySelector('use').getAttribute('href'), shown ? '#i-ok' : '#i-ring');
      assert.equal(key.querySelector('line').getAttribute('stroke'), `var(--desk-${id})`);
    }
    assert.deepEqual(chart.querySelectorAll('path:not([data-estimate])').map(p => p.getAttribute('stroke')),
      selected.map(id => `var(--desk-${id})`));
    return document.getElementById('histCompare').textContent.replace(/\s+/g, ' ');
  }
  return { legend, chart, scheduled, check, click: target => legend.onclick({ target }) };
}

test('Curve keys stay in desk order on every deep-linked selection, before both glossary buttons', t => {
  const { legend, check } = curve(t);
  const group = legend.querySelector('[role="group"]');
  assert.equal(group.getAttribute('aria-label'), 'Show desk lines');
  assert.deepEqual(group.querySelectorAll('button[type="button"]').map(b => b.textContent.trim()), ['J', 'Joe', 'Joel']);
  assert.deepEqual(legend.querySelectorAll('button').map(b => b.dataset.lineDesk ?? b.dataset.term), [...ids, 'estimate', 'nodata']);
  for (const desk of ['j', 'joe', 'joel', 'j,joe', 'j,joel', 'joe,joel', 'none', 'all']) {
    readHistoryRoute(`range=week&desk=${desk.split(',').reverse().join(',')}&mode=change`);
    check(desk);
  }
});

test('Curve keys toggle a single line from All or J, including none, without moving a parked Money window', t => {
  const { legend, chart, scheduled, click, check } = curve(t);
  const toggle = id => click(legend.querySelector(`[data-line-desk="${id}"] line`));
  toggle('joe');
  const pair = check('j,joel');
  assert.match(pair, /: J −€ 0,02 · Joel \+€ 0,05$/);
  toggle('joe');
  check('all');
  chooseHistoryDesk('j');
  assert.match(check('j'), /Showing J only/);
  toggle('joel');
  assert.equal(check('j,joel'), pair);
  assert.deepEqual(scheduled, Array(3).fill('history-desks'));

  readHistoryRoute('range=day&desk=j,joel&mode=money');
  check('j,joel', 'day', 'money');
  toggleFollow();
  const parked = HS.shown.slice();
  toggle('j');
  check('joel', 'day', 'money');
  toggle('joel');
  assert.match(check('none', 'day', 'money'), /No desks selected.*All desks/);
  assert.equal(chart.onkeydown, null);
  assert.match(chart.textContent, /Choose a desk/);
  chooseHistoryDesk('all');
  check('all', 'day', 'money');
  assert.deepEqual(HS.view, parked);
  assert.deepEqual(HS.shown, parked);
  assert.equal(HS.follow, false);
});

test('glossary clicks and a frozen board cannot change Curve lines or queue a redraw', t => {
  const { legend, click, scheduled, check } = curve(t);
  for (const term of legend.querySelectorAll('[data-term]')) click(term);
  t.mock.method(boardSession, 'signedOut', () => true);
  click(legend.querySelector('[data-line-desk="j"] use'));
  assert.deepEqual(scheduled, []);
  check('all');
});
