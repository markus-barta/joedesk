import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { NOW, ingress, preflightSnapshot, valid } from '../scripts/browser/board.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';

const M = await import('../public/joe/results-model.js');
const { findFeeSymbol, feeReportHtml, renderSymbolFees, stepFeePage, forgetResults } =
  await builders('results.js', ['findFeeSymbol', 'feeReportHtml', 'renderSymbolFees']);
const today = '2026-10-14', desks = M.DESK_IDS;
const week = M.periodOf('week', today, today, valid.results.trackingStart);
const symbols = [...Array.from({ length: 40 }, (_, i) => 'SYM' + String(i).padStart(2, '0')), 'ZED'];
const eur = amount => ({ amount, currency: 'EUR' });
function view(names = symbols) {
  const record = ingress(valid.results);
  Object.assign(record.days[0], { coverage: 'partial', partialReasons: ['history_gap'] });
  record.trades = names.map((symbol, i) => ({
    ...record.trades[0], id: 'rt-fee-' + i, symbol,
    grossEur: eur('0'), feesEur: eur('1.00499999'), netEur: eur('-1.00499999'),
  }));
  const ix = M.indexResults(preflightSnapshot('results', withTradeSummaries(record), null, NOW).value);
  return { ix, today, trackingStart: record.trackingStart };
}

test('whole symbols ignore case and outer spaces only, treating punctuation as text', () => {
  const rows = ['BRKXB', 'BRK.B', 'A-B', 'ABC', 'ABCD'].map(symbol => ({ symbol }));
  assert.deepEqual(findFeeSymbol(rows, ' \tbrK.b  '), { index: 1, symbol: 'BRK.B' });
  assert.deepEqual(findFeeSymbol(rows, 'a-b'), { index: 2, symbol: 'A-B' });
  assert.deepEqual(findFeeSymbol(rows, '  '), { error: 'Enter a symbol.' });
  for (const miss of ['BRK', 'A B', '.*', 'AB', 'BRK..B', 'ABC]', '"><img src=x>']) {
    assert.match(findFeeSymbol(rows, miss).error, /No exact match/);
  }
});

test('lookup uses the grouped fee order, including sub-cent ties and repeated closes, without changing totals or coverage', () => {
  const report = M.feesBySymbol(view([...symbols, 'ZED']).ix, week, desks, today);
  const before = structuredClone(report);
  assert.deepEqual(findFeeSymbol(report.rows, 'zed'), { index: 0, symbol: 'ZED' });
  const hit = findFeeSymbol(report.rows, 'sym22');
  assert.equal(hit.index, 23);
  const doc = htmlDocument(feeReportHtml(report, 'All desks', 16, hit.index));
  assert.deepEqual(doc.querySelectorAll('tbody th').map(el => el.textContent.split(' ')[0]), symbols.slice(15, 23));
  assert.equal(doc.querySelectorAll('tr[aria-current="true"]').length, 1);
  assert.match(doc.querySelector('#feeMatch th').textContent, /^SYM22 /);
  assert.deepEqual(doc.querySelectorAll('tfoot th, tfoot td').map(el => el.textContent.replace(/\s+/g, ' ').trim()),
    ['Total 42 trades', '€ 0,00', '−€ 42,21', '−€ 42,21']);
  assert.equal(doc.querySelector('table').getAttribute('aria-describedby'), 'feeOrder feeGap');
  assert.match(doc.querySelector('#feeGap').textContent, /trades may be missing/);
  assert.deepEqual(report, before);
});

// Exercise the real render cache and pager. The preview DOM needs just the
// sibling insertion for the field. Chrome covers submission, focus and scroll.
function disclosure(t) {
  const doc = htmlDocument(`<details id="symbolFees"><div id="feeReport"></div>
    <div id="feePages"><button id="prevFees"></button><span id="feeRange"></span><button id="nextFees"></button></div></details>`);
  const get = selector => doc.querySelector(selector);
  const report = get('#feeReport');
  report.insertAdjacentHTML = (where, html) => {
    assert.equal(where, 'beforebegin');
    report.parentElement.insertBefore(htmlDocument(html).firstElementChild, report);
  };
  globalThis.document = doc;
  t.after(() => {
    renderSymbolFees(null, null, null, null);
    delete globalThis.document;
  });
  return get;
}

test('no work while closed, no trade reads for a lookup or unchanged render, and no stale hit after a reordering', t => {
  const get = disclosure(t);
  const data = view();
  renderSymbolFees(null, null, null, null);
  assert.equal(get('#feeFind'), null);
  renderSymbolFees(data, week, desks, '');
  const field = get('#feeSymbol');
  field.value = 'sym04';
  Object.defineProperty(data.ix, 'trades', { get() { assert.fail('rescanned the trade record'); } });
  renderSymbolFees(data, week, desks, '');
  stepFeePage(0, { index: 4, symbol: 'SYM04' });
  assert.match(get('#feeMatch').textContent, /SYM04/);
  forgetResults();
  renderSymbolFees(view(), week, desks, '');
  assert.equal(get('#feeSymbol'), field);
  assert.match(get('#feeMatch').textContent, /SYM04/);
  renderSymbolFees(view([...symbols, 'ZED']), week, desks, '');
  assert.equal(get('#feeMatch'), null);
  assert.equal(get('#feeSymbol').value, 'sym04');
  assert.equal(get('#feeRange').textContent, '1–8 of 41');
  renderSymbolFees(null, null, null, null);
  assert.equal(get('#feeFind'), null);
  assert.equal(get('#feeReport').textContent, '');
});

test('the finder belongs only to usable multi-page reports and resets on scope changes', t => {
  const get = disclosure(t);
  const data = view(symbols.slice(0, 9));
  renderSymbolFees(data, week, desks, '');
  get('#feeSymbol').value = 'SYM08';
  renderSymbolFees(data, week, ['j'], '');
  assert.equal(get('#feeSymbol').value ?? '', '');
  for (const count of [8, 1, 0]) {
    renderSymbolFees(view(symbols.slice(0, count)), week, ['j'], '');
    assert.equal(get('input'), null);
    assert.ok(get('#feePages').hidden);
    if (!count) assert.match(get('#feeReport').textContent, /No closed trades recorded/);
  }
  for (const problem of ['Results are stale.', 'Closed trades unavailable.']) {
    renderSymbolFees(data, week, desks, '');
    assert.ok(get('#feeFind'));
    renderSymbolFees(data, week, desks, problem);
    assert.equal(get('input'), null);
    assert.equal(get('table'), null);
    assert.equal(get('#feeReport').textContent, problem);
  }
});
