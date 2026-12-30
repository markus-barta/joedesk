import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { at, NOW } from '../scripts/browser/board.mjs';
import { htmlDocument } from './fixtures/preview-dom.mjs';

const { positionsHtml } = await import('../public/joe/desk.js');
const source = readFileSync(new URL('../docs/desk-exposure/desk-exposure.html', import.meta.url), 'utf8');
const script = source.match(/<script>([\s\S]*?)<\/script>/)[1];
const words = element => element.textContent.replace(/\s+/g, ' ').trim();
const read = (root, selector) => words(root.querySelector(selector));
const join = (...parts) => parts.filter(Boolean).join(' ');

// Independently supply reported amounts to the real, fresh paper panel.
function reference(example, legacy) {
  const money = amount => ({ currency: 'EUR', amount });
  const row = (symbol, desk, side, amount, open, hours) => ({
    symbol, desk, side, scope: desk ? 'stage0' : 'legacy', quantity: side === 'short' ? '-1' : '1',
    marketValue: money(amount), openPnl: money(open), openedAt: at(NOW, -hours * 3600),
  });
  const rows = [
    row('ALP', 'j', 'long', example === 'over' ? '20.01' : '20', '3', 2),
    row('ALP', 'joe', 'short', '-15', '-4', 3),
    row('BIR', 'joel', 'short', '-33', '-1', 72),
    row('CED', 'j', 'long', example === 'over' ? '29.99' : '30', '2', 6),
    row('DOT', 'joe', 'short', '-2', '0', 1),
  ];
  if (example === 'missing') Object.assign(rows[2], { marketValue: null, reasons: { marketValue: 'position_stale' } });
  if (legacy) rows.push(row('OLD', null, 'long', '900', '0', 168));
  return htmlDocument(positionsHtml({
    now: NOW, feeds: { data: { value: { mode: 'PAPER' } } }, states: { positions: { state: 'fresh', value: rows } },
  }).html);
}

function compare(page, example, legacy) {
  const panel = reference(example, legacy);
  const summary = panel.querySelector('.position-summary');
  const value = name => read(page, `[data-${name}]`);
  const warning = summary.querySelector('summary .tone-warn');
  assert.equal(value('warning'), warning ? words(warning) : '');
  assert.equal(page.querySelector('[data-warning]').hidden, !warning);
  assert.equal(join(value('total-label'), value('total'), value('warning'), 'Open result', value('breadth')),
    read(summary, '[data-open-exposure]'));
  const net = page.querySelector('[data-net] strong') ?? page.querySelector('[data-net]');
  assert.equal(join(value('long'), value('short'), 'Net exposure', words(net)), read(summary, '[data-open-direction]'));
  const note = join(page.querySelector('[data-legacy]') && value('scope'), value('largest'), value('oldest'));
  assert.equal(note, read(summary, '[data-open-concentration]'));
  assert.equal(join(value('count'), note), read(summary, '[data-open-composition]'));
  assert.equal(value('movers'), read(summary, '[data-open-pnl]'));

  const names = { j: 'J', joe: 'Joe', joel: 'Joel', '': 'Legacy' };
  const rendered = panel.querySelectorAll('.prow:not(.hd)').map(row => [
    join(read(row, '.name b'), names[row.dataset.desk], read(row, '.side').split(' ')[0]),
    read(row, '.c-worth .num'), read(row, '.c-open .pl'),
  ]);
  const rows = page.querySelectorAll('tbody tr').map(row => row.querySelectorAll('th, td').map(words));
  assert.deepEqual(rows.map(row => row.slice(0, 3)).sort(), rendered.sort());
  assert.deepEqual(rows.map(row => row[3]), ['2 h', '3 h', '3 days', '6 h', '1 h', ...(legacy ? ['7 days'] : [])]);
  assert.equal(value('oldest'), 'Oldest BIR (Joel) · 3 days');
  assert.equal(value('breadth'), `2 up · 2 down · ${legacy ? 2 : 1} flat`);
  assert.equal(value('movers'), 'Best ALP +€ 3,00 Worst ALP −€ 4,00');
  const explanation = join(value('title'), value('intro'), read(page, '.compare'), value('age-note'));
  if (!legacy) assert.doesNotMatch(explanation, /\bOLD\b|€ (?:1\.000|950|900),00/);
  if (example !== 'over') assert.doesNotMatch(explanation, /35,01|20,01|29,99|>35|concentrated/i);
  for (const chart of page.querySelectorAll('.chart')) assert.equal(chart.hidden, example === 'missing');

  if (example === 'missing') {
    assert.equal(value('stage'), 'Unavailable');
    assert.equal(value('largest'), '');
    assert.equal(value('share'), '');
    assert.equal(value('net'), 'unavailable');
    assert.match(value('intro'), /position_stale/);
    assert.match(page.querySelector('tbody [aria-label]').getAttribute('aria-label'), /unavailable/);
    assert.doesNotMatch(explanation, /€|%/);
    assert.equal(page.querySelector('.chart i'), null);
    assert.equal(page.querySelector('.key b'), null);
    return;
  }

  const over = example === 'over';
  const alp = over ? '20,01' : '20,00', ced = over ? '29,99' : '30,00';
  const largest = over ? '35,01' : '35,00';
  assert.equal(value('stage'), '€ 100,00');
  assert.equal(value('longs'), `ALP (J) € ${alp} + CED € ${ced}` + (legacy ? ' + OLD € 900,00' : ''));
  assert.equal(value('shorts'), 'ALP (Joe) € 15,00 + BIR € 33,00 + DOT € 2,00');
  assert.equal(value('add'), legacy ? 'Gross value € 950,00 + € 50,00 = € 1.000,00' : 'Gross value € 50,00 + € 50,00 = € 100,00');
  assert.equal(value('net'), legacy ? '€ 950,00 − € 50,00 = +€ 900,00' : '€ 50,00 − € 50,00 = € 0,00');
  assert.equal(value('alp'), `J € ${alp} + Joe € 15,00 = € ${largest}`);
  assert.equal(value('base'), `First stage € ${largest} + € 33,00 + € ${ced} + € 2,00 = € 100,00`);
  assert.equal(value('share'), `Exact share € ${largest} ÷ € 100,00 = ${largest} %`);
  assert.equal(value('largest'), over ? 'Largest ALP € 35,01 (>35 %)' : 'Largest ALP € 35,00 (35 %)');
  assert.equal(value('warning'), over ? legacy ? 'First stage concentrated' : 'Concentrated' : '');
  const key = chart => page.querySelectorAll(`.${chart} .key div`).map(item => [read(item, 'b'), read(item, 'span')]);
  assert.deepEqual(key('all'), [['First stage', '€ 100,00'], ...(legacy ? [['OLD (legacy)', '€ 900,00']] : [])]);
  assert.deepEqual(key('stage'), [['ALP', '€ ' + largest], ['BIR', '€ 33,00'], ['CED', '€ ' + ced], ['DOT', '€ 2,00']]);
  assert.doesNotMatch(read(page, '.compare'), /unavailable|missing/i);
  assert.equal(page.querySelector('tbody [aria-label]'), null);
}

test('the offline document opens on the complete one-cent example without running scripts', () => {
  const page = htmlDocument(source);
  assert.ok(page.querySelector('.tools').hidden);
  assert.match(read(page, 'h1'), /€ 35,01.*35 %/);
  assert.match(read(page, '[data-intro]'), /€ 1\.000,00.*OLD.*€ 100,00/);
  assert.match(read(page, 'noscript'), /Exactly 35 % gives no warning/);
  assert.doesNotMatch(source, /\b(?:src|href)\s*=|@import|\burl\s*\(/i);
  assert.doesNotMatch(script, /\b(?:import|fetch|location|localStorage|sessionStorage|clipboard|cookie|XMLHttpRequest|WebSocket)\b/);
  compare(page, 'over', true);
});

for (const legacy of [true, false]) {
  for (const example of ['over', 'exact', 'missing']) {
    test(`paper exposure matches positionsHtml for ${example} ${legacy ? 'with' : 'without'} OLD`, () => {
      const page = htmlDocument(source);
      runInNewContext(script, { document: page });
      assert.equal(page.querySelector('.tools').hidden, false);
      const choose = next => {
        // The lightweight document does not implement native radio exclusivity.
        const selected = page.querySelector(`[value="${next}"]`);
        for (const input of page.querySelectorAll('[type="radio"]')) input.checked = input === selected;
        selected.onchange();
      };
      const toggle = page.querySelector('[type="checkbox"]');
      toggle.checked = legacy;
      toggle.onchange();
      // Exercise both directions of the transition on the same document.
      if (example !== 'missing') choose('missing');
      choose(example);
      compare(page, example, legacy);
    });
  }
}
