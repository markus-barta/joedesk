import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { at, NOW, preflightSnapshot, scenario } from '../scripts/browser/board.mjs';
import { designResults, withTradeSummaries } from '../scripts/browser/results.mjs';

const { boardStates } = await import('../public/joe/board-state.js');
const { indexResults } = await import('../public/joe/results-model.js');
const { compactDesk, deskCard, positionsHtml, jumpToPosition } = await builders('desk.js', ['deskCard']);
const { snapshot, history } = scenario();
const record = designResults(NOW, { history });
delete record.receivedAt;
record.trades = record.trades.filter(trade => trade.desk !== 'joel');
const index = indexResults(preflightSnapshot('results', withTradeSummaries(record), null, NOW).value);
const data = preflightSnapshot('data', snapshot, null, NOW);

function context(now = NOW) {
  const feeds = { data, results: { value: { ...index.meta, index } } };
  return { feeds, now, states: boardStates(feeds, now) };
}

const card = (ctx, desk = 'j') => htmlDocument(deskCard(ctx, desk));
const jump = root => root.querySelector('button[data-position-jump]');
const summary = root => root.querySelector('.desk-summary').textContent.replace(/\s+/g, ' ');

test('the expanded normal and quiet cards link their own open paper row and keep the original words', () => {
  const ctx = context(), panel = htmlDocument(positionsHtml(ctx).html);
  for (const [desk, name, symbol] of [['j', 'J', 'BAC'], ['joel', 'Joel', 'KO']]) {
    const root = card(ctx, desk), button = jump(root);
    assert.equal(Boolean(root.querySelector('.drow')), desk === 'joel');
    assert.equal(root.querySelectorAll('[data-position-jump]').length, 1);
    assert.equal(button.getAttribute('type'), 'button');
    assert.ok(button.querySelector('svg[aria-hidden="true"]'));
    assert.ok(summary(root).endsWith(`Next, check the open ${symbol} position.`));
    const label = button.getAttribute('aria-label');
    assert.ok(label.startsWith(name + ' · ') && label.includes(symbol) && label.includes('Positions'));
    const row = panel.getElementById(button.getAttribute('aria-controls'));
    assert.equal(row.dataset.desk, desk);
    assert.equal(row.querySelector('.name b').textContent, symbol);
    assert.equal(row.getAttribute('tabindex'), '-1');
    assert.equal(root.querySelector('.card-go').getAttribute('href'), `#results?period=week&date=2026-10-14&desk=${desk}`);
    assert.equal(jump(htmlDocument(compactDesk(ctx, desk))), null);
  }
  assert.match(summary(card(ctx, 'joe')), /No open positions\. Watch for new trades in Results\./);
  assert.equal(jump(card(ctx, 'joe')), null);
});

test('missing, stale or retained Positions remove the jump even when Results knows a symbol', () => {
  const missing = context();
  delete missing.states.positions;
  assert.equal(jump(card(missing)), null);
  for (const fault of [
    { state: 'not reported', value: null }, { state: 'stale' }, { state: 'fresh', reason: 'position_stale' },
    { state: 'broken', retained: true, reason: 'refresh_failed' },
  ]) {
    const ctx = context();
    Object.assign(ctx.states.positions, fault);
    const root = card(ctx);
    assert.match(summary(root), /Last recorded trade.*Positions are (?:stale|unavailable)\. Check for an update\./);
    assert.equal(jump(root), null);
  }
  assert.equal(jump(card(context(at(NOW, 75)))), null);
  assert.equal(jump(card({ ...context(), now: null })), null);
});

test('Results can be stale or missing independently of a current position', () => {
  for (const fault of [{ state: 'stale' }, { state: 'not reported', value: null }]) {
    const ctx = context();
    Object.assign(ctx.states.results, fault);
    const root = card(ctx);
    assert.match(summary(root), /^Trade history is (?:stale|unavailable)\. Next, check the open BAC position\./);
    assert.equal(jump(root).dataset.positionJump, 'j');
  }
});

test('no destination from zero, unknown sizes, unrelated holdings or outside PAPER', () => {
  const ctx = context(), cell = ctx.states.positions;
  const j = cell.value.find(row => row.desk === 'j');
  for (const rows of [[], [{ ...j, quantity: '0' }], [{ ...j, desk: null }], [{ ...j, scope: 'legacy' }],
    [{ ...j, symbol: 'SXR8' }], [{ ...j, symbol: 'TSLA' }]]) {
    cell.value = rows;
    assert.equal(jump(card(ctx)), null);
  }
  for (const [reason, warning] of [['position_stale', 'stale'], ['source_unavailable', 'incomplete']]) {
    cell.value = [j, { ...j, symbol: 'OTHER', quantity: null, reasons: { quantity: reason } }];
    const root = card(ctx);
    assert.ok(summary(root).includes(`Position sizes are ${warning}.`));
    assert.equal(jump(root), null);
  }
  cell.value = [{ ...j, quantity: '-0.00000001', side: 'short' }];
  assert.ok(jump(card(ctx)));
  ctx.feeds.data = { value: { ...data.value, mode: 'LIVE' } };
  assert.equal(jump(card(ctx)), null);
});

test('resolve against the rendered list, skipping hidden rows and rejecting a withdrawn or changed target', t => {
  const ctx = context(), cell = ctx.states.positions;
  const j = cell.value.find(row => row.desk === 'j'), joel = cell.value.find(row => row.desk === 'joel');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  const calls = [];
  function render(reason) {
    assert.equal(reason, 'disclosure');
    globalThis.document = htmlDocument(`${deskCard(ctx, 'j')}<div id="positions">${positionsHtml(ctx).html}</div>`);
    for (const row of document.querySelectorAll('.prow[data-desk]')) {
      const symbol = row.querySelector('.name b').textContent;
      row.getClientRects = () => symbol === 'AAA' ? [] : [{}];
      row.focus = options => { document.activeElement = row; calls.push([row.dataset.desk, symbol, options.preventScroll]); };
      row.scrollIntoView = options => calls.push(options.block);
    }
    return true;
  }
  const original = jump(card(ctx));
  cell.value = [{ ...joel, symbol: 'BAC' }, { ...j, symbol: 'ZZZ' }, j, { ...j, symbol: 'AAA' }];
  const root = card(ctx);
  assert.match(summary(root), /Next, check the 3 open positions\./);
  jumpToPosition(jump(root), render);
  assert.deepEqual(calls, [['j', 'BAC', true], 'center']);
  calls.length = 0;
  cell.value = cell.value.slice(0, 2);
  jumpToPosition(original, render);
  cell.value = [j, joel];
  cell.state = 'stale';
  jumpToPosition(original, render);
  jumpToPosition(original, () => false);
  assert.deepEqual(calls, []);
});
