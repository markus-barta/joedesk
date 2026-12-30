// JOED-132: accepted synthetic holdings through the actual board and renderers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { validateContract } from '../contracts/index.mjs';
import phaseB from '../fixtures/phase-b.json' with { type: 'json' };
import empty from '../fixtures/results/empty.json' with { type: 'json' };
import decimals from '../fixtures/results/exact-decimals.json' with { type: 'json' };
import valid from '../fixtures/valid.json' with { type: 'json' };
// Package CI discovers these open-position summaries through ui-modules.mjs.
import './desk-open-exposure.mjs';
import './desk-open-pnl.mjs';
import './desk-open-breadth.mjs';
import './desk-directional-exposure.mjs';

const [{ boardStates }, { positionsHtml, keptHtml, renderDesk }, { accountSkeleton }, { indexResults },
  { quantity }, { resultsView, dayContent, dayNote }] = await Promise.all([
  import('../public/joe/board-state.js'), import('../public/joe/desk.js'), import('../public/joe/account.js'),
  import('../public/joe/results-model.js'), import('../public/joe/format.js'), builders('results.js', ['dayContent', 'dayNote']),
]);
const ALL = ['j', 'joe', 'joel'], DAY = '2026-10-14';
function snapshot(q = '1') {
  const data = structuredClone(phaseB.exact);
  const row = data.positions.rows.find(p => p.scope === 'stage0');
  row.quantity = q;
  row.openedAt = `${DAY}T15:00:00.000Z`;
  data.positions.rows = [row];
  if (q != null && /^-?0(?:\.0+)?$/.test(q)) {
    for (const field of ['marketValue', 'dayPnl', 'openPnl']) if (row[field]) row[field].amount = '0';
  }
  return data;
}
function context(data, reason = null, seconds = 0) {
  const checked = validateContract('data', data);
  assert.ok(checked.ok, JSON.stringify(checked.errors));
  const now = new Date(Date.parse(data.receivedAt) + seconds * 1000).toISOString();
  const feeds = { data: { value: data, reason } }, states = boardStates(feeds, now);
  const record = { ...empty, receivedAt: data.receivedAt, generatedAt: data.receivedAt };
  assert.ok(validateContract('results', record).ok);
  states.results = { state: 'fresh', value: { index: indexResults(record) }, reason: null };
  return { feeds, states, now };
}
const notes = (ctx, desks = ALL) => {
  const day = dayContent(resultsView(ctx), DAY, desks);
  return [false, true].map(phone => htmlDocument(dayNote(day, phone)).textContent);
};

test('JOED-132 zero: actual Desk title follows the same open eligibility as its list', t => {
  const doc = htmlDocument(readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8'));
  const CSS = { escape(id) { assert.match(id, /^[a-zA-Z][\w-]*$/); return id; } };
  for (const [key, value] of Object.entries({ document: doc, CSS })) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => { if (prior) Object.defineProperty(globalThis, key, prior); else delete globalThis[key]; });
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  // The preview DOM collects every match. Stop at the first ID in the
  // current tree since renderDesk moves and replaces disclosure nodes.
  function byId(parent, id) {
    for (const node of parent.children) {
      if (typeof node === 'string') continue;
      if (node.id === id) return node;
      const child = byId(node, id);
      if (child) return child;
    }
    return null;
  }
  const query = doc.querySelector.bind(doc);
  doc.querySelector = selector => /^#[\w-]+$/.test(selector) ? byId(doc, selector.slice(1)) : query(selector);
  const grid = doc.querySelector('#desks');
  grid.children = grid.children.filter(n => n.tagName);
  doc.querySelector('#acctHero').innerHTML = accountSkeleton();
  // Exercise an update on the same page, including the return to zero.
  for (const [q, count] of [['0', 0], ['0.00000001', 1], ['-0', 0]]) {
    renderDesk(context(snapshot(q)));
    assert.equal(doc.querySelector('#positionsTitle').textContent, `Positions · ${count} open`);
    assert.equal(doc.querySelector('#positions').querySelectorAll('.prow:not(.hd)').length, count);
  }
});

test('JOED-132 zero: confirmed decimal zero is absent from open counts, rows and both Results notes', () => {
  for (const q of ['0', '-0', '0.00000000', '-0.00000000']) {
    const ctx = context(snapshot(q)), rendered = positionsHtml(ctx);
    assert.match(rendered.sub, /^0 open/, q);
    const doc = htmlDocument(rendered.html);
    assert.equal(doc.querySelector('.prow:not(.hd)'), null, q);
    assert.match(doc.textContent, /No open positions\./);
    for (const note of notes(ctx)) assert.equal(note, '', q);
  }
});

test('quantity length and precision are checked before a position can contribute to Results', () => {
  const max = '1'.repeat(32);
  for (const note of notes(context(snapshot(max)))) assert.match(note, /DEMO, J.*is still open/);
  for (const q of [max + '0', '0.000000001', '1e-8', '00', 0, null]) {
    const result = validateContract('data', snapshot(q));
    assert.equal(result.ok, false);
    assert.equal(result.status, 422);
    assert.deepEqual(result.errors, [{ path: '$.positions.rows[0].quantity', rule: q === null ? 'reasonRequired' : 'anyOf' }]);
  }
});

test('JOED-132 zero: mixed lists retain unknown and smallest nonzero quantities with honest counts', () => {
  const data = snapshot('0'), [base] = data.positions.rows;
  data.positions.rows.push({ ...base, symbol: 'TINY', quantity: '0.00000001' },
    { ...base, symbol: 'SHORT', quantity: '-0.00000001', side: 'short' },
    { ...base, symbol: 'UNKNOWN', quantity: null, reasons: { quantity: 'source_unavailable' } });
  const ctx = context(data), rendered = positionsHtml(ctx), doc = htmlDocument(rendered.html);
  assert.match(rendered.sub, /^3 open/);
  assert.equal(doc.querySelectorAll('.prow:not(.hd)').length, 3);
  const text = doc.textContent;
  assert.match(text, /TINY/);
  assert.match(text, /SHORT/);
  assert.match(text, /UNKNOWN/);
  assert.doesNotMatch(text, /Long 0(?:\s|$)/);
  for (const note of notes(ctx)) {
    assert.match(note, /TINY/);
    assert.match(note, /SHORT/);
    assert.doesNotMatch(note, /DEMO|UNKNOWN/);
  }
  const unknownCtx = context({ ...data, positions: { ...data.positions, rows: [data.positions.rows.at(-1)] } });
  const unknown = htmlDocument(positionsHtml(unknownCtx).html);
  assert.match(unknown.textContent, /Quantity: not reported/);
  for (const note of notes(unknownCtx)) assert.equal(note, '', 'unknown quantity is no verified current contribution');
});

test('Results claims a short only on the opening Vienna day, for its desk and while fresh', () => {
  const data = snapshot('-0.00000001');
  const [short] = data.positions.rows;
  Object.assign(short, { side: 'short', openedAt: '2026-10-13T22:00:00.000Z' });
  data.positions.rows.push({ ...short, symbol: 'PRIOR', openedAt: '2026-10-13T21:59:59.999Z' },
    { ...short, symbol: 'UNMAPPED', desk: null, reasons: { desk: 'desk_unmapped' } });
  const fresh = context(data, null, 59.999);
  for (const note of notes(fresh, ['j'])) {
    assert.match(note, /DEMO, J.*is still open/);
    assert.doesNotMatch(note, /PRIOR|UNMAPPED/);
  }
  assert.deepEqual(notes(fresh, ['joe']), ['', '']);
  const stale = context(data, null, 60);
  assert.equal(stale.states.positions.reason, 'snapshot_stale');
  assert.deepEqual(notes(stale), ['', '']);
  const retained = context(data, 'refresh_failed', 3599.999);
  assert.equal(retained.states.positions.retained, true);
  assert.deepEqual(notes(retained), ['', '']);
  const expired = context(data, 'refresh_failed', 3600);
  assert.equal(expired.states.positions.outageExpired, true);
  assert.equal(expired.states.positions.value, null);
  assert.deepEqual(notes(expired), ['', '']);
});

test('JOED-132 retained: Results withholds current holding claims on retained and stopped-feed observations', () => {
  const data = snapshot(), fresh = context(data);
  for (const note of notes(fresh)) assert.match(note, /is still open; it counts as Still open and on Desk/);
  for (const [reason, seconds] of [['refresh_failed', 90], [null, 90], [null, 301], ['refresh_failed', 3600]]) {
    const ctx = context(data, reason, seconds);
    assert.ok(ctx.states.positions.retained || ctx.states.positions.reason === 'snapshot_stale' || ctx.states.positions.value === null);
    for (const note of notes(ctx)) assert.equal(note, '', `${reason} at ${seconds}s`);
  }
  // Recovery may reuse the row identities: the current eligibility must recover too.
  for (const note of notes(fresh)) assert.match(note, /is still open/);
});

test('JOED-132 scope: legacy and kept holdings never claim a desk Results contribution', () => {
  for (const scope of ['legacy', 'keep']) {
    const data = snapshot();
    data.positions.rows[0].scope = scope;
    if (scope === 'keep') data.positions.rows[0].desk = null;
    const ctx = context(data);
    for (const note of notes(ctx)) assert.equal(note, '', scope);
  }
  // A current KEEP policy also excludes an old desk-tagged observation.
  const ctx = context(snapshot());
  const policy = structuredClone(valid['fleet-config']);
  policy.desks.keep.push(ctx.states.positions.value[0].symbol);
  assert.ok(validateContract('fleet-config', policy).ok);
  ctx.feeds['fleet-config'] = { value: policy };
  for (const note of notes(ctx)) assert.equal(note, '', 'accepted KEEP policy');
});

test('JOED-132 quantity: exact accepted decimals share one display across Desk, KEEP and Results', () => {
  for (const [q, expected] of [
    ['9007199254740993', '9.007.199.254.740.993'],
    ['999999999999.99999999', '999.999.999.999,99999999'],
    ['1000000000.00000001', '1.000.000.000,00000001'],
    ['1234.50000000', '1.234,50000000'],
    ['-1234.00000001', '−1.234,00000001'],
    ['0.00000001', '0,00000001'],
  ]) {
    const data = structuredClone(phaseB.exact);
    for (const row of data.positions.rows) row.quantity = q;
    const ctx = context(data);
    assert.equal(quantity(q), expected);
    const desk = htmlDocument(positionsHtml(ctx).html), kept = htmlDocument(keptHtml(ctx));
    for (const [doc, selector] of [[desk, '.c-side:not(.sub)'], [desk, '.position-mobile'],
      [kept, '.c-side'], [kept, '.position-summary']]) {
      const nodes = doc.querySelectorAll(selector);
      assert.equal(nodes.length, 2, selector);
      for (const node of nodes) assert.ok(node.textContent.includes(expected), node.textContent);
    }
    const record = structuredClone(decimals);
    // Closed trade quantities are positive; short direction is a separate field.
    record.trades[0].quantity = q.replace(/^-/, '');
    if (q.startsWith('-')) record.trades[0].side = 'short';
    const valid = validateContract('results', record);
    assert.ok(valid.ok, JSON.stringify(valid.errors));
    ctx.states.results.value.index = indexResults(record);
    const day = dayContent(resultsView(ctx), record.trades[0].closedAt.slice(0, 10), ALL);
    const result = htmlDocument(day.body).querySelector(`[data-trade="${record.trades[0].id}"] .meta`);
    assert.ok(result.textContent.includes(expected.replace(/^−/, '')), result.textContent);
  }
});
