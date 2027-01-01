import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { body, close, HOUR, words } from './fixtures/account-fixtures.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { acceptAccountHistory, dailySummary, rangeChange, pctText } = await import('../public/joe/account-model.js');
const { changeHtml, spanChip, windowHtml, windowMoney } = await builders('account.js', ['spanChip', 'windowHtml', 'windowMoney']);
const html = readFileSync(new URL('../docs/account-daily-gaps/account-daily-gaps.html', import.meta.url), 'utf8');
const when = day => `2026-10-${day}T${day < 25 ? '18' : '19'}:00:00.000Z`;
const at = day => Date.parse(when(day));
const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
const read = (root, selector) => text(root.querySelector(selector));
const signed = units => words(windowMoney(units, true));
const equation = change => words(`${windowMoney(change.endUnits)} − ${windowMoney(change.startUnits)} = ${signed(change.change)}`);

function history(reading) {
  const rows = ['1000', '1020', '1000', '950', '960'].map((amount, i) =>
    close('2026-10-' + (23 + i), when(23 + i), amount));
  if (reading === 'missing') rows.splice(2, 1);
  if (reading === 'cash') Object.assign(rows[2], {
    equity: null, equityAt: null, cash: { amount: '42', currency: 'EUR' }, cashAt: when(25),
  });
  return acceptAccountHistory(body([], rows)).daily;
}

function openExample() {
  const document = htmlDocument(html);
  runInNewContext(html.match(/<script>([\s\S]+?)<\/script>/)[1], { document }, { filename: 'account-daily-gaps.html' });
  assert.equal(document.querySelector('#controls').hidden, false);
  return document;
}

function press(doc, selector) {
  const button = doc.querySelector(selector);
  assert.ok(button && !button.hasAttribute('disabled'), selector);
  button.onclick();
  assert.equal(button.getAttribute('aria-pressed'), selector === '#reset' ? null : 'true');
}

function checkFigures(doc, series, shown) {
  const range = rangeChange(series, shown);
  const change = htmlDocument(changeHtml(range, spanChip([range.from, range.to], 'daily', false), 'Change'));
  assert.equal(read(doc, '#amount'), read(change, '.bn'));
  assert.equal(read(doc, '#percent'), read(change, '.acct-pct'));
  assert.equal(read(doc, '#dates'), read(change, '.acct-rng'));
  assert.equal(read(doc, '#equation'), equation(range));

  const { changes, cadence } = dailySummary(series, shown);
  assert.equal(read(doc, '#counts'), `${changes.up} up · ${changes.down} down`);
  const fall = read(change, '.bn').replace(/^−/, '').replace(/,00$/, '');
  assert.equal(read(doc, 'h1'), `Down ${fall} with ${changes.up} up and ${changes.down} down?`);
  for (const narrow of [false, true]) {
    const view = htmlDocument(windowHtml(series, shown, series, narrow));
    assert.equal(Boolean(view.querySelector('#acctDays')), narrow);
    assert.equal(text(view.querySelector('#acctWindowTitle').parentElement), 'Visible window · ' + read(doc, '#values'));
    assert.equal(text(view.querySelector('#acctDailyTitle').parentElement), 'Daily changes· ' + read(doc, '#counts'));
    assert.deepEqual(doc.querySelectorAll('#extremes p').map(text),
      view.querySelectorAll('#acctDaily p').map(p => text(p).replace(' · ', ' ')));
    for (const [id, accountId] of [['averages', 'acctAverages'], ['cadence', 'acctCadence']]) {
      assert.equal(doc.getElementById(id).hidden, cadence === null);
      assert.equal(text(doc.getElementById(id)), text(view.getElementById(accountId)));
    }
  }
}

function checkSelection(doc, day, detail) {
  assert.deepEqual(doc.querySelectorAll('.edge').map(row => [row.id, read(row, '.mark')]),
    [['day' + (day - 1), 'From'], ['day' + day, 'To']]);
  assert.deepEqual(doc.querySelectorAll('.pair[aria-pressed="true"]').map(b => b.closest('tr').id), ['day' + day]);
  assert.equal(read(doc, '#pair-title'), `${day - 1}–${day} Oct · ${detail ? 'Counted' : 'Not counted'}`);
  if (detail) assert.equal(read(doc, '#pair-math'), `${equation(detail)} (${words(pctText(detail.pct))})`);
  else assert.match(read(doc, '#pair-math'), /no reading on 25 Oct|25 Oct has no equity close/);
  assert.ok(read(doc, '#status').endsWith(read(doc, '#pair-title') + '. ' + read(doc, '#pair-math')));
}

function checkWindow(doc, windowKey, reading) {
  const series = history(reading);
  const [from, to] = windowKey.split('-').map(Number);
  const shown = [at(from), at(to)];
  checkFigures(doc, series, shown);
  assert.deepEqual(doc.querySelectorAll('[data-window][aria-pressed="true"]').map(b => b.dataset.window), [windowKey]);
  assert.deepEqual(doc.querySelectorAll('[data-reading][aria-pressed="true"]').map(b => b.dataset.reading), [reading]);
  const sunday = { missing: 'No reading', cash: 'Cash only', exact: '€ 1.000,00' }[reading];
  assert.equal(read(doc, '#sunday'), sunday);
  assert.equal(doc.querySelector('#day25').classList.contains('missing'), reading !== 'exact');
  assert.equal(read(doc, '#answer').includes('€42'), reading === 'cash');
  assert.equal(doc.querySelector('#gap').hidden, reading === 'exact');
  assert.equal(read(doc, '#gap'), reading === 'exact' ? '' : 'Gap · 24–26 Oct −€ 70,00');
  const message = '25 Oct ' + (reading === 'cash' ? '€42 cash only, no equity close' : sunday);
  assert.ok(read(doc, '#status').startsWith(`${read(doc, '#dates')}. ${message}. Range ${read(doc, '#amount')} ${read(doc, '#percent')}. Daily changes ${read(doc, '#counts')}. `));

  let measured = 0n;
  for (let day = 23; day <= 27; day++) {
    const row = doc.getElementById('day' + day);
    const i = series.t.indexOf(at(day));
    if (i !== -1) assert.equal(read(row, 'td'), words(windowMoney(series.u[i])));
    assert.equal(read(row, '.mark') === 'Outside', day < from || day > to);
    if (day === 23) continue;
    const button = row.querySelector('button');
    const outside = day <= from || day > to;
    const bounds = [Math.max(at(day - 1), shown[0]), Math.min(at(day), shown[1])];
    const pair = dailySummary(series, bounds);
    assert.equal(button.hasAttribute('disabled'), outside);
    assert.equal(button.getAttribute('data-state'), pair ? 'counted' : outside ? 'outside' : 'gap');
    assert.equal(read(button, 'span'), `${day - 1}–${day} Oct`);
    assert.equal(read(button, 'b'), pair ? signed(pair.changes.best.change) : outside ? 'Outside' : 'Gap');
    if (outside) continue;
    press(doc, `#day${day} button`);
    checkSelection(doc, day, rangeChange(series, bounds));
    if (pair) measured += pair.changes.best.change;
  }
  assert.equal(read(doc, '#total'), signed(measured));
  assert.equal(rangeChange(series, shown).change, measured + (reading === 'exact' ? 0n : rangeChange(series, [at(24), at(26)]).change));
}

test('paper Account explains the opening gap and positive worst day even without scripts', () => {
  const doc = htmlDocument(html);
  assert.ok(doc.querySelector('#controls').hidden);
  assert.match(read(doc, 'header'), /Synthetic paper data/);
  assert.match(read(doc, '#answer'), /€70 fall from 24 to 26 Oct.*can’t split.*€30/);
  assert.match(read(doc, '#explanation'), /smallest measured change.*Both were gains/);
  assert.equal(read(doc, '#total'), '+€ 30,00');
  assert.deepEqual(doc.querySelectorAll('.pair b').map(text), ['+€ 20,00', 'Gap', 'Gap', '+€ 10,00']);
  checkFigures(doc, history('missing'), [at(23), at(27)]);
  assert.doesNotMatch(html, /\b(?:href|src|action)=|fetch\(|XMLHttpRequest|localStorage|sessionStorage|clipboard|document\.cookie/i);
});

test('paper Account matches the model and both dashboard layouts for all nine windows and Sunday readings', () => {
  const doc = openExample();
  for (const reading of ['missing', 'cash', 'exact']) {
    press(doc, `[data-reading="${reading}"]`);
    for (const key of ['23-27', '23-26', '24-27']) {
      press(doc, `[data-window="${key}"]`);
      checkWindow(doc, key, reading);
    }
  }
});

test('paper Account follows a selected pair across the 25-hour Sunday, cash, a clipped edge and reset', () => {
  const doc = openExample();
  const opening = read(doc, 'main');
  assert.deepEqual(doc.querySelectorAll('time').map(t => new Date(t.getAttribute('datetime')).toISOString()), [23, 24, 25, 26, 27].map(when));
  assert.equal(at(25) - at(24), 25 * HOUR);
  assert.deepEqual(history('missing'), history('cash'));
  press(doc, '#day25 button');
  checkSelection(doc, 25, null);
  assert.match(read(doc, '#pair-math'), /no reading/);
  press(doc, '[data-window="23-26"]');
  press(doc, '[data-reading="exact"]');
  checkSelection(doc, 25, rangeChange(history('exact'), [at(24), at(25)]));
  assert.equal(read(doc, '#cadence'), 'Up 1 of 3 days · 2 down in a row');
  press(doc, '[data-reading="cash"]');
  checkSelection(doc, 25, null);
  assert.match(read(doc, '#pair-math'), /€42 cash/);
  assert.equal(read(doc, '#averages') + read(doc, '#cadence'), '');
  assert.doesNotMatch(read(doc, '#status'), /−€ 20,00|Counted|1\.000,00/);
  press(doc, '#day24 button');
  press(doc, '[data-window="24-27"]');
  checkSelection(doc, 27, rangeChange(history('cash'), [at(26), at(27)]));
  press(doc, '[data-reading="exact"]');
  press(doc, '#day26 button');
  press(doc, '#reset');
  assert.equal(read(doc, 'main'), opening);
  checkWindow(doc, '23-27', 'missing');
});
