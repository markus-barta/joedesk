import assert from 'node:assert/strict';
import { test } from 'node:test';
import { at } from '../scripts/browser/board.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { positionsFor, positionsHtml } = await builders('desk.js', ['positionsFor']);
const before = '2026-10-15T03:59:59.000Z'; // 23:59:59 in New York
const money = amount => ({ currency: 'EUR', amount });
const position = {
  desk: 'joe', scope: 'stage0', symbol: 'ABC', company: '<b>One</b> & "Two"', side: 'long', quantity: '2',
  openedAt: at(before, -30), updatedAt: before, mark: money('25'), marketValue: money('50'), openPnl: money('2'),
};
const context = rows => ({
  feeds: { data: { value: { mode: 'PAPER', generatedAt: before } } },
  states: { positions: { state: 'fresh', value: rows, valueReceivedAt: before } }, now: before,
});

function check(ctx) {
  const cached = positionsFor(ctx), fresh = positionsHtml(ctx);
  for (const key of ['sub', 'html', 'dayNote', 'exposureNote']) assert.equal(cached[key], fresh[key], key);
  return htmlDocument(cached.html);
}

test('one accepted panel follows the New York date, age, faults and recovery', () => {
  const ctx = context([position]);
  const first = check(ctx);
  assert.match(first.querySelector('.name').textContent, /opened today/);
  assert.equal(first.querySelector('.position-updated'), null);
  ctx.now = at(before, 1);
  const tomorrow = check(ctx);
  assert.doesNotMatch(tomorrow.querySelector('.name').textContent, /opened today/);
  assert.equal(tomorrow.querySelector('.position-updated time').title, tomorrow.querySelector('.c-opened time').title);
  assert.match(tomorrow.querySelector('[data-open-concentration]').textContent, /31\s+s/);
  const current = ctx.states.positions;
  for (const ageSeconds of [80, 120]) {
    ctx.states.positions = { ...current, state: 'broken', retained: true, reason: 'refresh_failed', ageSeconds };
    const retained = check(ctx);
    assert.equal(retained.querySelector('details'), null);
    assert.equal(retained.querySelector('.vbar i'), null);
    assert.match(retained.querySelector('.pstate').textContent, /last good positions/i);
  }
  ctx.states.positions = current;
  assert.ok(check(ctx).querySelector('details'));
});

test('sorted desk rows preserve escaping, exact bar inputs, rounded results and missing-value explanations', () => {
  const other = { ...position, desk: 'j', marketValue: money('-100'), openPnl: money('-0.004') };
  const ctx = context([position, other]);
  const first = check(ctx);
  const rows = first.querySelectorAll('.prow[data-desk]');
  assert.deepEqual(rows.map(row => row.dataset.desk), ['j', 'joe']);
  assert.equal(rows[1].querySelectorAll('b').length, 1);
  assert.ok(rows[1].querySelector('.name').textContent.includes(position.company));
  assert.equal(rows[0].querySelector('.c-open').getAttribute('aria-label'), 'Open result: €\u00a00,00');
  assert.equal(rows[1].querySelector('.vbar i').getAttribute('style'), 'width:50%');
  ctx.states.positions.value = [{ ...other, marketValue: money('-200.00000001') }, position];
  const updated = check(ctx).querySelectorAll('.vbar i');
  assert.equal(updated[0].dataset.v, '-200.00000001');
  assert.equal(updated[1].getAttribute('style'), 'width:25%');
  ctx.states.positions.value = [{ ...position, mark: null, reasons: { mark: 'position_stale' } }];
  const missing = check(ctx);
  const price = missing.querySelector('.c-px .position-value');
  assert.match(price.title, /^Last price: /);
  assert.equal(missing.querySelector('.position-mobile .position-value').getAttribute('aria-label'), price.title);
});
