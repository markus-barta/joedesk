import assert from 'node:assert/strict';
import { test } from 'node:test';
import { htmlDocument } from './fixtures/preview-dom.mjs';

const { dismissChartHint, forgetChartMemory } = await import('../public/joe/chart.js');
const { HS, chooseHistoryDesk, historyChart, historyPreset, readHistoryRoute, renderHistory, toggleFollow } =
  await import('../public/joe/history.js');
const { toColumns } = await import('../public/joe/history-model.js');

const now = '2026-10-14T17:42:31.000Z';
const parked = ['2026-10-13T15:18:31.000Z', '2026-10-14T15:18:31.000Z'].map(Date.parse);
const columns = (...times) => toColumns(times.map(t => ({ t, desks: { j: { money: { equity: { amount: '5000', currency: 'EUR' } } } } })));
const history = columns('2026-10-12T00:00:00.000Z', '2026-10-14T12:15:00.000Z');

function curve(t) {
  const saved = { ...HS }, previous = globalThis.document;
  t.after(() => {
    Object.assign(HS, saved);
    forgetChartMemory();
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  globalThis.document = htmlDocument(`<div id="histChart"><div class="ctip"></div></div><div id="histLive"></div>
    <p id="histCompare"></p><div class="hist-foot"><p id="histHint"></p><button id="histCtl">Controls</button></div>
    <div id="histDrawdown"></div><div class="hist-help"></div>`);
  const chart = document.getElementById('histChart');
  Object.assign(chart, { clientWidth: 338, clientHeight: 233 });
  readHistoryRoute('range=day&desk=j&mode=money');
  return (clock = now, data = history) => {
    const ctx = { now: clock, states: { history: { state: 'fresh', value: { columns: data } } },
      feeds: {}, events: { recent: () => [], baseline: () => false } };
    renderHistory(ctx);
    historyChart(ctx);
    return document.getElementById('histWindowCaption')?.textContent.replace(/\s+/g, ' ') ?? '';
  };
}

test('Curve names Vienna days, years and repeated hours at the plotted minute', t => {
  const draw = curve(t);
  dismissChartHint();
  for (const [a, b, text] of [
    ['2026-10-14T06:09:59.999Z', '2026-10-14T06:17:23.000Z', 'Vienna · 14 Oct 08:09 to 08:17'],
    ['2026-10-14T21:59:51.000Z', '2026-10-14T22:04:59.999Z', 'Vienna · 14 Oct 23:59 to 15 Oct 00:04'],
    ['2026-12-31T22:58:00.000Z', '2026-12-31T23:06:00.000Z', 'Vienna · 31 Dec 2026 23:58 to 1 Jan 2027 00:06'],
    ['2026-12-31T23:58:00.000Z', '2027-01-01T00:06:00.000Z', 'Vienna · 1 Jan 00:58 to 01:06'],
    ['2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z', 'Vienna · 25 Oct 02:30 CEST to 02:30 CET'],
  ]) {
    HS.view = [Date.parse(a), Date.parse(b)];
    HS.follow = false;
    assert.equal(draw(b), text);
    assert.deepEqual(HS.shown, HS.view);
  }
});

test('Curve keeps the first hint and only captions an adjusted window with desks and a usable plot', t => {
  const draw = curve(t), hint = document.getElementById('histHint');
  assert.equal(draw(), '');
  const words = hint.textContent;
  assert.match(words, /Pinch to zoom/);
  toggleFollow();
  assert.equal(draw(), '', 'pausing cannot cover a visible hint');
  dismissChartHint();
  historyPreset('1d');
  assert.equal(draw(), '', 'a retired hint alone is not a manual window');
  Object.assign(HS, { view: parked, follow: false });
  const text = 'Vienna · 13 Oct 17:18 to 14 Oct 17:18';
  assert.equal(draw(), text);
  const caption = document.getElementById('histWindowCaption');
  assert.equal(caption.parentElement, hint.parentElement);
  assert.equal(hint.textContent, words);
  assert.ok(hint.hasAttribute('data-seen'));
  assert.equal(document.getElementById('histCompare').textContent, 'Showing J only. Choose All desks to compare.');
  chooseHistoryDesk('j', true);
  assert.equal(draw(), '');
  chooseHistoryDesk('all');
  assert.equal(draw(), text);
  assert.equal(draw('bad clock'), '');
  assert.equal(draw(), text);
  assert.equal(draw(now, columns()), '');
  assert.equal(draw(), text);
  assert.equal(draw(now, columns(now)), '');
  assert.equal(draw(), text);
  const chart = document.getElementById('histChart');
  chart.clientWidth = 0;
  assert.equal(draw(), '', 'no scale');
  chart.clientWidth = 338;
  assert.equal(draw(), text);
  historyPreset('1d');
  assert.equal(draw(), '');
  assert.deepEqual(document.querySelectorAll('#histWindowCaption'), [caption]);
});

test('Curve captions the resolved bounds across gaps, clamping, Follow and a later board clock', t => {
  const draw = curve(t);
  dismissChartHint();
  Object.assign(HS, { view: parked, follow: false });
  const short = columns('2026-10-14T12:15:00.000Z');
  assert.equal(draw(now, short), 'Vienna · 14 Oct 14:15 to 19:42');
  assert.notDeepEqual(HS.shown, HS.view);
  assert.equal(draw(), 'Vienna · 13 Oct 17:18 to 14 Oct 17:18');
  assert.ok(document.querySelector('#histChart [data-estimate]'));
  toggleFollow();
  assert.equal(draw(), 'Vienna · 13 Oct 19:42 to 14 Oct 19:42');
  assert.equal(draw('2026-10-14T19:01:00.000Z'), 'Vienna · 13 Oct 21:01 to 14 Oct 21:01');
  readHistoryRoute('range=week');
  assert.equal(draw(), '');
});
