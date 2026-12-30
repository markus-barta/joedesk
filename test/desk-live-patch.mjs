import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { positionsFor, positionsHtml, patchPositions } = await builders('desk.js', ['positionsFor', 'patchPositions']);
const now = '2026-12-30T15:00:00.000Z';
const eur = amount => ({ amount: String(amount), currency: 'EUR' });
const holding = (desk, symbol, price, entry) => ({
  desk, symbol, scope: 'stage0', side: 'long', quantity: '2', updatedAt: now,
  mark: eur(price), marketValue: eur(2 * price), openPnl: eur(2 * (price - entry)),
});
function snapshot(j, joe, joel) {
  // The first input sorts last, after both rows whose prices change on fallback.
  const value = [holding('joel', 'AAA', joel, 5), holding('j', 'ZZZ', j, 35), holding('joe', 'MID', joe, 30)];
  return {
    now, feeds: { data: { value: { mode: 'PAPER', generatedAt: now } } },
    states: { positions: { state: 'fresh', value, valueReceivedAt: now } },
  };
}

// The preview DOM stores text as strings. Route Text.data writes back into
// those children so the same textContent reads work on mounted and fresh rows.
function wireMount(breakdown, rows) {
  const siblings = breakdown.parentElement.children;
  breakdown.nextElementSibling = siblings.slice(siblings.indexOf(breakdown) + 1).find(n => n.tagName);
  for (const row of rows) {
    for (const el of row.querySelectorAll('.position-mobile, .c-open')) {
      el.lastElementChild = el.children.findLast(n => n.tagName);
    }
    for (const el of row.querySelectorAll('.c-px, .c-worth .num, .position-mobile > span, .c-open .pl')) {
      const index = el.children.length - 1;
      assert.equal(typeof el.children[index], 'string');
      el.lastChild = { set data(text) { el.children[index] = text; } };
      if (index === 0) el.firstChild = el.lastChild;
    }
  }
}

function reading(row) {
  const text = selector => row.querySelector(selector).textContent;
  const bar = row.querySelector('.vbar i');
  return {
    desk: row.dataset.desk, symbol: text('.name b'), price: text('.c-px'), worth: text('.c-worth .num'),
    phone: text('.position-mobile'), result: text('.c-open .pl'), label: row.querySelector('.c-open').getAttribute('aria-label'),
    amount: bar.getAttribute('data-v'), currency: bar.getAttribute('data-cur'), width: bar.getAttribute('style'),
  };
}

const parts = '.sym, .name, .position-mobile, .position-mobile > span, .c-px, .c-worth .num, .vbar i, .c-open, .c-open .pl, .c-opened time';
function mount(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  globalThis.document = htmlDocument('<div id="positions"></div>');
  const root = document.firstElementChild;
  const writes = t.mock.setter(root, 'innerHTML').mock;
  const rows = el => el.querySelectorAll('.prow[data-desk]');
  const details = el => el.querySelector('#positionBreakdown');
  function apply(ctx, expectedWrites) {
    const panel = positionsFor(ctx);
    assert.ok(panel.refresh, 'eligible for in-place updates');
    patchPositions(root, panel);
    assert.equal(writes.callCount(), expectedWrites, 'Positions root innerHTML writes');
    const fresh = htmlDocument(positionsHtml(ctx).html);
    assert.deepEqual(rows(root).map(reading), rows(fresh).map(reading), 'mounted readings vs fresh Positions');
    assert.equal(details(root).textContent, details(fresh).textContent, 'breakdown vs fresh Positions');
    return { panel, rows: rows(root), breakdown: details(root) };
  }
  const first = apply(snapshot(40, 20, 8), 1);
  assert.equal(first.rows.length, 3);
  first.breakdown.open = true;
  wireMount(first.breakdown, first.rows);
  const children = first.rows.map(row => row.querySelectorAll(parts));
  function push(ctx, rebuild = false) {
    const next = apply(ctx, rebuild ? 2 : 1);
    assert.equal(next.breakdown.open, true, 'breakdown stayed open');
    if (!rebuild) {
      assert.ok(next.breakdown === first.breakdown, 'breakdown retained');
      next.rows.forEach((row, i) => {
        assert.ok(row === first.rows[i], `row ${i} retained`);
        for (const child of children[i]) {
          assert.ok(row.contains(child), `row ${i} retained ${child.getAttribute('class') ?? child.tagName}`);
        }
      });
    }
    return next;
  }
  return { rows: first.rows, push };
}

test('Desk live patch keeps rows and updates phone, desktop, open results and bars together', t => {
  const { push } = mount(t);
  const first = push(snapshot(50, 24, 12));
  assert.deepEqual(first.rows.map(reading).map(r => [r.desk, r.amount, r.width]), [
    ['j', '100', 'width:100%'], ['joe', '48', 'width:48%'], ['joel', '24', 'width:24%'],
  ]);
  assert.match(first.breakdown.textContent, /Gross value €\s172,00/);
  const ctx = snapshot(60, 25, 10);
  const next = push(ctx);
  assert.deepEqual(reading(next.rows[1]), {
    desk: 'joe', symbol: 'MID', price: '€\u00a025,00', worth: '€\u00a050,00',
    phone: 'Long 2 · last price €\u00a025,00 · worth €\u00a050,00',
    result: '−€\u00a010,00', label: 'Open result: −€\u00a010,00',
    amount: '50', currency: 'EUR', width: 'width:41.667%',
  });
  assert.match(next.breakdown.textContent, /Gross value €\s190,00/);
  assert.ok(push(ctx).panel === next.panel, 'unchanged panel reused');
});

test('Desk live patch preserves exact worth below display precision', t => {
  const { rows, push } = mount(t);
  const before = reading(rows[1]);
  const ctx = snapshot(40, 20, 8);
  ctx.states.positions.value[2].marketValue = eur('40.00000001');
  assert.deepEqual(reading(push(ctx).rows[1]), { ...before, amount: '40.00000001' });
});

test('Desk live patch rebuilds on a late holding change before writing earlier rows', t => {
  const { push } = mount(t);
  const { rows } = push(snapshot(50, 24, 12));
  const before = rows.map(reading);
  const ctx = snapshot(60, 25, 10);
  ctx.states.positions.value[0].symbol = 'NEW';
  const next = push(ctx, true);
  assert.deepEqual(rows.map(reading), before, 'detached rows were never partially patched');
  assert.deepEqual(next.rows.map(row => reading(row).symbol), ['ZZZ', 'MID', 'NEW']);
  next.rows.forEach((row, i) => assert.ok(row !== rows[i], `row ${i} rebuilt`));
});
