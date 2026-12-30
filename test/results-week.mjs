import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { validateContract } from '../contracts/index.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';
import { htmlDocument } from './fixtures/preview-dom.mjs';

// preview-dom installs the browser's module mapping before these imports.
const M = await import('../public/joe/results-model.js');
const { RS, renderCalendar, resultsToday } = await import('../public/joe/results.js');
const html = readFileSync(new URL('../docs/results-week/results-week.html', import.meta.url), 'utf8');
const desks = ['j', 'joe', 'joel'];
const names = { j: 'J', joe: 'Joe', joel: 'Joel' };
const monday = '2026-09-28';
const week = Array.from({ length: 7 }, (_, i) => M.addDays(monday, i));
const monthDates = { September: ['2026-09-24', ...week.slice(0, 3)], October: [...week.slice(3), '2026-10-05'] };
const tidy = text => text.replace(/\s+/g, ' ').trim();
const text = (node, selector) => tidy(node.querySelector(selector).textContent);

function referenceIndex() {
  const dates = [
    ['2026-09-24', 8, 2, null],
    ['2026-09-28', null, -80, null],
    ['2026-09-29', 30, null, null],
    ['2026-09-30', 10, -10, null],
    ['2026-10-01', 20, null, null],
    ['2026-10-02', null, 5, 5],
    ['2026-10-05', -4, null, 3],
  ];
  const eur = n => ({ amount: String(n), currency: 'EUR' });
  const at = '2026-10-14T17:40:00.000Z';
  const days = dates.map(([date]) => ({ date, desks: Object.fromEntries(desks.map(id => [id, { equityClose: null }])) }));
  const trades = dates.flatMap(([date, ...values]) => values.flatMap((net, i) => {
    if (net === null) return [];
    const desk = desks[i], closedAt = date + 'T15:00:00.000Z';
    return [{
      id: `rt-${desk}-${date}`, desk, symbol: 'KO', company: 'Coca-Cola', side: 'long', quantity: '1',
      openedAt: closedAt, closedAt, entryPrice: { amount: '70', currency: 'USD' }, exitPrice: { amount: '70', currency: 'USD' },
      grossEur: eur(net), feesEur: eur(0), netEur: eur(net),
      fx: { base: 'USD', quote: 'EUR', rate: '0.9', source: 'test-close-rate', observedAt: closedAt },
      method: 'execution-fifo-net-current-fx',
    }];
  }));
  const record = withTradeSummaries({
    schema: 'inspr.joe.household.results.v2', seq: 1, currency: 'EUR', timeZone: 'Europe/Vienna',
    trackingStart: '2026-09-10', generatedAt: at, receivedAt: at, days, trades, benchmark: null,
  });
  const checked = validateContract('results', record);
  assert.ok(checked.ok, JSON.stringify(checked.errors));
  const ix = M.indexResults(record);
  assert.equal(ix.trades.n, 11);
  assert.equal(ix.partialDays.size, 0);
  return ix;
}

function calendar(t, ix, month, selection) {
  const state = { ...RS }, previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    Object.assign(RS, state);
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  const sinks = new Map(['calTitle', 'prevMonth', 'nextMonth', 'calSum', 'cal', 'calLegend', 'daypanel', 'daySheet']
    .map(id => ['#' + id, { innerHTML: '', textContent: '', querySelectorAll: () => [] }]));
  globalThis.document = { querySelector: selector => sinks.get(selector), activeElement: null };
  const sel = month === 'September' ? monday : '2026-10-01';
  const today = resultsToday(ix.meta.receivedAt), { trackingStart } = ix.meta;
  Object.assign(RS, { cal: M.ymOf(sel), sel, period: 'week' });
  renderCalendar({ ix, today, trackingStart }, M.periodOf('week', sel, today, trackingStart), selection);
  const read = id => htmlDocument(sinks.get(id).innerHTML);
  const grid = read('#cal'), weeks = grid.querySelectorAll('.wk');
  const index = weeks.findIndex(w => w.getAttribute('aria-label') === 'Week of ' + M.fmtDay(monday));
  assert.ok(index >= 0);
  return {
    title: text(read('#calTitle'), '.cur'), summary: read('#calSum'), grid,
    week: weeks[index], cells: grid.querySelectorAll('.cell').slice(index * 7, index * 7 + 7),
  };
}

// Keep the real page's markup, calculations, button listeners and DOM writes together.
function example() {
  const document = htmlDocument(html);
  for (const button of document.querySelectorAll('button')) {
    button.addEventListener = (type, fn) => { assert.equal(type, 'click'); button.click = fn; };
  }
  const [script] = html.matchAll(/<script>([\s\S]*?)<\/script>/g);
  runInNewContext(script[1], { document }, { filename: 'results-week.html' });
  return document;
}
const click = (doc, selector) => doc.querySelector(selector).click();
const pressed = (doc, selector) => doc.querySelector(selector).getAttribute('aria-pressed');
const money = n => n === null ? '—' : `${n < 0 ? '−' : n > 0 ? '+' : ''}€${Math.abs(n)}`;
const days = n => `${n} day${n === 1 ? '' : 's'}`;

function compare(doc, board, ix, month, selection) {
  const result = date => M.dayResult(ix, date, selection);
  const max = M.maxAbsDay(ix, selection);
  const total = dates => {
    const recorded = dates.map(result).filter(r => r.count);
    return { n: recorded.length, value: recorded.length ? recorded.reduce((sum, r) => sum + r.net, 0) : null };
  };
  const inMonth = monthDates[month];
  const full = total(week), current = total(inMonth);
  const extra = inMonth.find(date => !week.includes(date));
  const amount = n => money(n).replace('€', '') + ',00';
  const rows = selector => doc.querySelectorAll(selector + ' .row').map(row => [text(row, 'span'), text(row, 'strong')]);
  const pair = ({ n, value }) => [days(n), money(value)];
  const portions = [total(week.slice(0, 3)), total(week.slice(3, 5))];
  const weekRows = [...portions, full].map(pair);
  const monthRows = [total(inMonth.filter(date => date !== extra)), total([extra]), current].map(pair);

  assert.equal(text(doc, '#title'), board.title);
  assert.equal(pressed(doc, `[data-month="${month}"]`), 'true');
  assert.deepEqual(doc.querySelectorAll('[data-desk][aria-pressed="true"]').map(el => el.dataset.desk), selection.map(id => names[id]));
  assert.equal(text(doc, '#month-heading'), month + ' only');
  const neighbor = month === 'September' ? 'October' : 'September';
  assert.ok(text(doc, '#rule').includes('dashed ' + neighbor + ' cells'));
  const labels = selector => doc.querySelectorAll(selector + ' .row').map(row => row.children[0]);
  assert.deepEqual(labels('#week-math'), ['28–30 Sep', '1–2 Oct', 'Week']);
  assert.deepEqual(labels('#month-math'), [month === 'September' ? '28–30 Sep' : '1–2 Oct', tidy(M.fmtDM(extra)), month]);
  for (const { value } of [...portions, full]) {
    if (value !== null) assert.ok(text(doc, '#answer').includes(money(value)), 'answer includes ' + money(value));
  }
  const wed = result(week[2]);
  assert.ok(text(doc, '#count').includes(wed.count ? money(wed.net) : 'no close on 30 Sep'));
  assert.equal(text(doc, '#count').includes('flat'), wed.count === 2);
  assert.equal(text(board.week, '.v'), amount(full.value));
  assert.equal(tidy(board.week.firstElementChild.textContent), days(full.n));
  if (current.n) {
    const direction = current.value > 0 ? 'Up' : 'Down';
    assert.equal(tidy(board.summary.children[0]), `${direction} € ${Math.abs(current.value)},00`);
    assert.equal(text(board.summary, '.month-short'), 'in ' + days(current.n));
    assert.equal(text(doc, '#balance'), `${money(current.value)} over ${days(current.n)}`);
    for (const id of selection) {
      const part = M.dayResult(ix, extra, [id]);
      if (part.count) assert.ok(text(doc, '#other').includes(money(part.net)));
    }
  } else {
    assert.equal(board.summary.textContent, 'No trades this month');
    assert.equal(text(doc, '#balance'), board.summary.textContent);
    assert.match(text(doc, '#other'), /^No trades this month/);
  }
  const largest = ix.dates.find(date => Math.abs(result(date).net) === M.unitsCents(max));
  assert.ok(text(doc, '#shade').includes(`${money(result(largest).net)} on ${tidy(M.fmtDM(largest))}`));
  assert.ok(text(doc, '#shade').includes(`quarter of €${M.unitsCents(max)} (`));
  const sample = result(week[3]).count ? week[3] : week[4];
  assert.equal(text(doc, '#sample strong'), money(result(sample).net));
  assert.equal(text(doc, '#sample span'), 'g' + M.tintStep(result(sample).units, max));

  function checkDay(date, tile) {
    const { count, net, units } = result(date);
    const tint = !count ? (M.isWeekend(date) ? 'we' : 'none') : !net ? 'flat' : (net > 0 ? 'g' : 'l') + M.tintStep(units, max);
    assert.ok(tile.classList.contains(tint), `${date} ${tint}`);
    if (inMonth.includes(date)) {
      const actual = board.grid.querySelector(`[data-day="${date}"]`);
      assert.ok(actual.classList.contains(tint), `Results ${date} ${tint}`);
      assert.equal(text(actual, '.v').length > 0, Boolean(count));
      if (count) assert.equal(text(actual, '.vl'), amount(net));
    }
    const value = money(count ? net : null);
    if (date === extra) {
      assert.equal(tile.textContent, value);
      return;
    }
    assert.equal(tile.querySelector('time').getAttribute('datetime'), date);
    assert.equal(text(tile, 'time'), tidy(M.fmtDM(date)));
    assert.equal(text(tile, 'strong'), value);
    const parts = selection.flatMap(id => {
      const r = M.dayResult(ix, date, [id]);
      return r.count ? [names[id] + (count > 1 ? ' ' + money(r.net) : '')] : [];
    });
    assert.deepEqual(tile.querySelectorAll('small').map(s => s.textContent), count ? parts : [M.isWeekend(date) ? 'Weekend' : 'No close']);
  }

  for (const revealed of [false, true]) {
    assert.equal(doc.querySelector('#reveal').getAttribute('aria-expanded'), String(revealed));
    assert.equal(text(doc, '.week strong'), money(full.value));
    assert.equal(text(doc, '.week span'), days(full.n));
    assert.deepEqual(rows('#week-math'), weekRows);
    assert.deepEqual(rows('#month-math'), monthRows);
    checkDay(extra, doc.querySelector('#month-math .extra'));
    const tiles = doc.querySelectorAll('#calendar .tile');
    assert.equal(tiles.length, 8);
    week.forEach((date, i) => {
      const actual = board.cells[i], outside = !inMonth.includes(date);
      assert.equal(actual.classList.contains('out'), outside);
      const tile = tiles[i];
      if (outside && !revealed) {
        assert.equal(tile.textContent, '');
        assert.equal(tile.getAttribute('aria-hidden'), actual.getAttribute('aria-hidden'));
        assert.ok(tile.classList.contains('out'));
      } else {
        assert.equal(tile.classList.contains('neighbor'), outside);
        if (!outside) assert.equal(actual.dataset.day, date);
        checkDay(date, tile);
      }
    });
    click(doc, '#reveal');
  }
  assert.equal(doc.querySelectorAll('.out').length, board.cells.filter(cell => cell.classList.contains('out')).length);
}

const ix = referenceIndex();
for (const month of Object.keys(monthDates)) {
  for (let mask = 1; mask < 8; mask++) {
    const selection = desks.filter((_, i) => mask & (1 << i));
    test(`Offline week matches Results for ${month} · ${selection.map(id => names[id]).join(' + ')}`, t => {
      const board = calendar(t, ix, month, selection);
      const doc = example();
      for (const id of desks) if (!selection.includes(id)) click(doc, `[data-desk="${names[id]}"]`);
      click(doc, `[data-month="${month}"]`);
      compare(doc, board, ix, month, selection);
    });
  }
}

test('Switching months preserves the revealed week and selection, the last desk stays on, and Reset restores October', () => {
  const doc = example();
  click(doc, '#reveal');
  assert.equal(text(doc, '.flat strong'), '€0');
  assert.equal(text(doc, '.we strong'), '—');
  click(doc, '[data-desk="J"]');
  click(doc, '[data-desk="Joe"]');
  click(doc, '[data-desk="Joel"]');
  assert.equal(pressed(doc, '[data-desk="Joel"]'), 'true');
  assert.match(text(doc, '#status'), /at least one desk/);
  click(doc, '[data-month="September"]');
  assert.equal(doc.querySelectorAll('.out').length, 0);
  assert.equal(text(doc, '.week strong'), '+€5');
  assert.equal(text(doc, '.week span'), '1 day');
  assert.match(text(doc, '#status'), /Joel.*September.*No trades.*October dates revealed/);
  click(doc, '#reset');
  assert.equal(text(doc, '#title'), 'October 2026');
  assert.equal(doc.querySelectorAll('.out').length, 3);
  assert.equal(doc.querySelectorAll('[data-desk][aria-pressed="true"]').length, 3);
  assert.equal(text(doc, '.week strong'), '−€20');
  assert.equal(text(doc, '#month-math .total strong'), '+€29');
});

test('The saved file has a complete all-desk example without scripts or external resources', () => {
  const initial = htmlDocument(html), interactive = example();
  assert.ok(initial.querySelector('#controls').hidden && initial.querySelector('#reveal').hidden);
  assert.ok(!interactive.querySelector('#controls').hidden && !interactive.querySelector('#reveal').hidden);
  for (const selector of ['#title', '#balance', '#answer', '#calendar li', '#rule', '#week-math .row', '#month-math .row', '#count', '#other', '#sample', '#shade']) {
    const values = doc => doc.querySelectorAll(selector).map(node => tidy(node.textContent));
    assert.deepEqual(values(initial), values(interactive), selector);
  }
  assert.match(text(initial, 'noscript'), /28 Sep .*−€80.*29 Sep .*\+€30.*30 Sep .*\+€10.*−€10.*−€50/);
  assert.match(text(initial, 'noscript'), /24 Sep .*\+€10.*−€40 over four days/);
  assert.match(text(initial, '#count'), /flat €0 day counts once/);
  assert.deepEqual(initial.querySelectorAll('tbody tr').map(row => row.querySelectorAll('td').map(td => td.textContent)), [
    ['+€48', '+€60', '+€16'], ['−€88', '−€85', '+€5'], ['No trades', '+€5', '+€8'],
  ]);
  assert.doesNotMatch(html, /\b(?:src|href|action)\s*=|@import|url\(|\b(?:fetch|import|localStorage|sessionStorage|indexedDB|clipboard|location|XMLHttpRequest|WebSocket|sendBeacon)\b/i);
  assert.match(html, /default-src 'none'/);
});
