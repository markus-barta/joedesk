import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { ingress, preflightSnapshot, valid } from '../scripts/browser/board.mjs';
import { withTradeSummaries } from '../scripts/browser/results.mjs';

const M = await import('../public/joe/results-model.js');
const { dayState, renderHero, resultsToday } = await builders('results.js', ['dayState']);
const html = readFileSync(new URL('../docs/results-reconciliation/results-reconciliation.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]+?)<\/script>/)[1];
const text = node => node.textContent.replace(/\s+/g, ' ').trim();
const amounts = ['gross', 'fees', 'closed', 'end', 'start', 'result', 'splitClosed', 'open', 'splitResult'];
const fields = ['scope', 'question', 'answer', 'count', ...amounts, 'explain', 'sum', 'notes'];
const values = (doc, ids) => ids.map(id => text(doc.getElementById(id)));
const ledger = doc => doc.querySelectorAll('tbody tr').map(row => row.querySelectorAll('th,td').map(text));

// Run the file's inline script against its own markup. Supply just the native
// radio selection and event hooks missing from the preview DOM.
function companion() {
  const document = htmlDocument(html);
  const get = id => document.getElementById(id);
  let selected;
  for (const radio of document.querySelectorAll('input[name="desk"]')) {
    radio.value = radio.getAttribute('value');
    Object.defineProperty(radio, 'checked', {
      get: () => radio === selected,
      set: checked => { if (checked) selected = radio; },
    });
  }
  for (const control of document.querySelectorAll('input,button')) {
    control.addEventListener = (name, listener) => { control[name] = listener; };
  }
  const calculate = runInNewContext(script + '\nreconcile', { document });
  return {
    document, get,
    select(id) { get(id).checked = true; get(id).change(); },
    toggle() { get('missing').checked = !get('missing').checked; get('missing').change(); },
    reset() { get('reset').click(); },
    amounts() { return calculate(selected.value, get('missing').checked); },
    snapshot() { return [values(document, [...fields, 'status']), ledger(document), get('trades').hidden,
      selected.id, get('missing').checked, document.querySelector('main').classList.contains('incomplete')]; },
  };
}

const now = '2026-10-14T17:42:22.000Z', day = '2026-10-13', start = '2026-10-12';
const eur = amount => ({ amount: String(amount), currency: 'EUR' });
function close(desk, symbol, closedAt, gross, fees) {
  return { id: 'rt-paper-' + desk, desk, symbol, quantity: '1', side: 'long', method: 'execution-fifo-net-current-fx',
    openedAt: day + 'T13:45:00.000Z', closedAt, entryPrice: eur(100), exitPrice: eur(100 + gross),
    fx: { base: 'EUR', quote: 'EUR', rate: '1', source: 'synthetic', observedAt: closedAt },
    grossEur: eur(gross), feesEur: eur(fees), netEur: eur(gross - fees) };
}
function boundary(date, j, joe, joel) {
  return { date, desks: { j: { equityClose: j === null ? null : eur(j) },
    joe: { equityClose: eur(joe) }, joel: { equityClose: eur(joel) } } };
}
function viewFor(missing) {
  const record = withTradeSummaries({ ...ingress(valid.results), generatedAt: now, trackingStart: start,
    days: [boundary(start, 5000, 5000, 5000), boundary(day, missing ? null : 4993, 5006, 4998)],
    trades: [close('j', 'ALP', '2026-10-13T14:00:00.000Z', 14, 2),
      close('joe', 'BIR', '2026-10-13T15:00:00.000Z', -3, 1)] });
  const ix = M.indexResults(preflightSnapshot('results', record, null, now).value);
  return { ix, trackingStart: ix.meta.trackingStart, today: resultsToday(now), nowMs: Date.parse(now) };
}
function hero(view, period, desks, rollup) {
  const before = globalThis.document;
  const doc = htmlDocument('<div id="rheroL"></div>');
  try {
    globalThis.document = doc;
    renderHero(view, period, desks, rollup);
  } finally {
    if (before === undefined) delete globalThis.document;
    else globalThis.document = before;
  }
  return doc;
}

// Whole euros on the companion, exact 10⁻⁸ units in Results.
const units = euros => euros === null ? null : euros * 100_000_000n;
const compact = value => value.replace(/€\s*/g, '€').replaceAll(',00', '').replace('—', 'Unknown');
const equity = value => value === null ? 'Unknown' : '€' + (value / units(1n)).toLocaleString('en-GB');
const scopes = { all: 'All desks', j: 'J', joe: 'Joe', joel: 'Joel' };

for (const missing of [false, true]) for (const [id, label] of Object.entries(scopes)) {
  test(`Results reconciliation · ${label} · ${missing ? 'missing J close' : 'exact closes'}`, () => {
    const page = companion(), doc = page.document;
    if (missing) page.toggle();
    page.select(id);
    const view = viewFor(missing), { ix, today } = view;
    const desks = id === 'all' ? M.DESK_IDS : [id];
    const period = M.periodOf('day', day, today, view.trackingStart);
    const roll = M.rollup(ix, period, desks, M.moneyContext(ix, view, period, desks));
    const cal = M.dayResult(ix, day, desks);
    const tile = dayState(view, day, desks, M.maxAbsDay(ix, desks));
    const panel = hero(view, period, desks, roll);
    const actual = page.amounts(), u = roll.units;
    assert.deepEqual(['gross', 'fees', 'closed', 'start', 'end', 'result', 'open'].map(key => units(actual[key])),
      [u.gross, u.fees, u.realised, u.startE, u.endE, u.net, u.unreal]);
    assert.deepEqual([actual.rows.length, units(actual.closed)], [cal.count, cal.units]);
    assert.equal(roll.trades, cal.count);
    const [scope, count, closed] = values(doc, ['scope', 'count', 'closed']);
    assert.equal(scope, label);
    assert.equal(count, tile.note.replaceAll('\u00a0', ' '));
    assert.equal(cal.count ? closed + ' from ' + count : count, compact(tile.aria.replaceAll('\u00a0', ' ')));
    assert.equal(text(panel.querySelector('.hero-k')), `Result · ${scope} · Tue 13 Oct`);
    assert.deepEqual(panel.querySelectorAll('.split dt').map(text), ['Closed trades', 'Still open', 'Before fees', 'Fees']);
    const [realised, open, before, cost] = panel.querySelectorAll('.split dd').map(node => compact(text(node)));
    const result = compact(text(panel.querySelector('.display')));
    assert.deepEqual(values(doc, amounts), [before, cost.replace(/^−/, ''), realised, equity(u.endE), equity(u.startE),
      result, realised, open, result]);
    const absent = missing && (id === 'all' || id === 'j');
    assert.equal(/no exact desk close .*Tue 13 Oct/.test(text(panel.querySelector('.say'))), absent);
    assert.equal(/J’s exact equity close is missing for Tue 13 Oct/.test(text(page.get('answer'))), absent);
    assert.equal(page.get('trades').hidden, !cal.count);
    assert.equal(ledger(doc).length, cal.count);
  });
}

test('Results reconciliation · the standalone opening works without script', () => {
  const fallback = htmlDocument(html), page = companion();
  assert.equal(fallback.getElementById('controls').hidden, true);
  assert.equal(page.get('controls').hidden, false);
  assert.match(text(fallback.querySelector('header')), /Results → Summary.*Synthetic paper data/);
  assert.match(text(fallback.querySelector('.date')), /Tuesday 13 October 2026 · Vienna All desks/);
  assert.match(text(fallback.querySelector('.card .equation')), /Before fees.*Fees \(cost\).*Closed trades/);
  assert.match(text(fallback.querySelector('.card .requires-close')), /End equity, 13 Oct close.*Start equity, 12 Oct close/);
  assert.match(text(fallback.querySelector('.split p')), /Still open measures the day’s movement/);
  assert.deepEqual(values(fallback, fields), values(page.document, fields));
  assert.deepEqual(ledger(fallback), ledger(page.document));
  assert.deepEqual(values(fallback, amounts), ['+€11', '€3', '+€8', '€14,997', '€15,000', '−€3', '+€8', '−€11', '−€3']);
  assert.doesNotMatch(html, /\b(?:src|href)\s*=|@import|url\(|\b(?:fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|clipboard|sendBeacon)\b/i);
});

test('Results reconciliation · the missing close persists across desk switches until recovery or Reset', () => {
  const page = companion(), initial = page.snapshot();
  page.toggle();
  const absent = page.snapshot();
  for (let cycle = 0; cycle < 2; cycle++) {
    for (const id of ['j', 'joel', 'joe', 'j', 'all']) {
      page.select(id);
      assert.equal(page.get('missing').checked, true);
      assert.equal(page.amounts().result === null, id === 'j' || id === 'all');
      assert.ok(text(page.get('status')).startsWith(scopes[id] + ','));
    }
    assert.deepEqual(page.snapshot(), absent);
    page.toggle();
    assert.deepEqual(page.snapshot(), initial);
    page.toggle();
  }
  page.select('j');
  page.toggle();
  assert.deepEqual(values(page.document, ['scope', 'end', 'open', 'result']), ['J', '€4,993', '−€19', '−€7']);
  page.toggle();
  page.reset();
  assert.deepEqual(page.snapshot(), initial);
});
