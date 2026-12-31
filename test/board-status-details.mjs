import assert from 'node:assert/strict';
import { test } from 'node:test';
import { htmlDocument } from './fixtures/preview-dom.mjs';
import valid from '../fixtures/valid.json' with { type: 'json' };
import rates from '../fixtures/day-fx.json' with { type: 'json' };

const { boardStates } = await import('../public/joe/board-state.js');
const { boardHealthPresentation } = await import('../public/joe/health.js');
const { healthPop } = await import('../public/joe/desk.js');
const { indexResults } = await import('../public/joe/results-model.js');

function context(data = structuredClone(valid.data), now = valid.data.receivedAt) {
  const feeds = { data: { value: data } };
  return { feeds, now, states: boardStates(feeds, now) };
}

function rows(root) {
  const values = root.querySelectorAll('dd');
  const keys = root.querySelectorAll('dt');
  assert.equal(keys.length, values.length);
  return Object.fromEntries(keys.map((key, i) => [key.textContent, values[i].textContent]));
}

// Remove the disclosure so a warning somewhere in the HTML cannot pass for
// information available on first opening the dialog.
function read(ctx) {
  const health = boardHealthPresentation(ctx.states, ctx.feeds, ctx.now);
  const doc = htmlDocument(healthPop(ctx, health));
  const notes = doc.querySelectorAll('details');
  assert.ok(notes.length <= 1);
  if (notes.length) {
    assert.equal(notes[0].hasAttribute('open'), false);
    assert.equal(notes[0].querySelector('summary').textContent, 'How figures are calculated');
    assert.ok(notes[0].querySelector('dt'));
    notes[0].remove();
  }
  return { doc, reason: health.reason, visible: rows(doc), calculations: notes.length ? rows(notes[0]) : {} };
}

test('healthy status keeps the four facts, diagnostics, check-ins and guidance beside the reader controls', () => {
  const { doc, reason, visible, calculations } = read(context());
  assert.equal(reason, 'board_ok');
  assert.equal(doc.querySelector('h3').textContent, 'Board status details');
  assert.equal(doc.querySelector('.status-sentence').textContent, 'Updated 0\u00a0s ago');
  assert.match(doc.querySelector('.health-facts').textContent, /Numbers up to date/);
  assert.match(doc.textContent, /No current problems\./);
  assert.match(doc.textContent, /If a light turns yellow or red: reload once\. If it stays, tell Amy what the light says and how old the data is\./);
  assert.deepEqual(doc.querySelectorAll('[data-term]').map(el => el.dataset.term), ['broker', 'halt', 'datafrom', 'heartbeat']);
  assert.ok(doc.querySelector('button[type="button"][aria-label="Close"] use[href="#i-x"]'));
  assert.equal(doc.querySelector('button[data-go="history"][data-anchor="j-accounting"]').textContent, 'J’s bookkeeping');
  assert.deepEqual(visible, {
    Data: '14\u00a0Oct 2026, 19:42:22 · 0\u00a0s old · refreshes every 15\u00a0s',
    'Broker connection': 'Answering · checked 19:42:22',
    'Emergency stop': 'Off',
    'Checked in': 'J: 0\u00a0s ago · Joe: 0\u00a0s ago · Joel: 0\u00a0s ago',
  });
  assert.deepEqual(calculations, {
    'Today’s result': 'Counted from 06:00 (midnight in New York)',
    'Open positions': 'Valued from the desks’ own purchases at the last price',
    Source: 'Synthetic paper API projection · paper only',
  });
});

test('both conversion times accompany an exact method, while estimates stay in sight even on green', () => {
  const data = structuredClone(valid.data);
  data.desks[0].pnlSources = { day: { ...data.pnlSources.day, fx: rates.fx } };
  const conversion = 'converted at the start-of-day rate from 05:59 and the current rate from 19:42';
  assert.equal(read(context(data)).calculations['J Today conversion'], conversion);
  data.pnlSources.day.method = 'session-open-estimate';
  const estimate = read(context(data));
  assert.equal(estimate.reason, 'board_ok');
  assert.equal(estimate.visible['Today’s result'], 'Estimated from the session open at 06:00');
  assert.equal(estimate.visible['J Today conversion'], conversion);
});

test('a green board after the close still shows a missing start time and an Open price wait', () => {
  const data = structuredClone(valid.data);
  data.generatedAt = data.receivedAt = data.safety.gateway.checkedAt = '2026-10-14T21:00:00.000Z';
  delete data.pnlSources.day.periodStart;
  for (const bag of [data.totals, ...data.desks.map(desk => desk.money)]) {
    bag.openPnl = null;
    bag.reasons = { openPnl: 'open_pnl_unavailable' };
  }
  const { visible, reason } = read(context(data, data.receivedAt));
  assert.equal(reason, 'board_ok');
  assert.equal(visible['Today’s result'], 'Counted from the start of the day');
  assert.equal(visible['Open positions'], 'J, Joe and Joel: waiting on prices');
});

test('a green header cannot hide incomplete figures, start dates, missing sources or executor problems', () => {
  const data = structuredClone(valid.data);
  data.totals.dayPnl = null;
  data.totals.reasons = { dayPnl: 'sod_missing' };
  data.desks[0].money.equity = null;
  data.desks[0].money.reasons = { equity: 'not_exact_yet' };
  data.desks[0].heartbeatAt = null;
  data.safety.executor = { status: 'degraded', reason: 'results_capture_failed' };
  delete data.source;
  const ctx = context(data);
  ctx.feeds.results = { value: { trackingStart: '2026-09-12' } };
  const { doc, visible, reason } = read(ctx);
  assert.equal(reason, 'board_ok');
  assert.equal(visible['Today’s result'], 'Household not exact · start-of-day value missing; each desk exact');
  assert.equal(visible.Source, 'Not reported · paper only');
  assert.match(visible['Checked in'], /J: not reported/);
  assert.match(doc.textContent, /Desk values are not exact/);
  assert.match(doc.textContent, /Since start dates differ: Results start on 12\sSep/);
  assert.match(doc.textContent, /Paper executor degraded: results capture failing/);
});

test('Open price waits, retained desk amounts and safety conditions stay out of the calculation notes', () => {
  const ctx = context();
  Object.assign(ctx.states['desks.j.openPnl'], { reason: 'open_pnl_unavailable', value: null });
  Object.assign(ctx.states['desks.joe.openPnl'], { state: 'broken', retained: true, reason: 'retained_values' });
  ctx.feeds.data.value.safety.halt = ctx.states.halt.value = true;
  ctx.feeds.data.value.safety.haltReason = 'executor_broker_disagreement';
  const { doc, visible, reason } = read(ctx);
  assert.equal(reason, 'halt_on');
  assert.equal(doc.querySelector('.status-sentence').textContent, 'Emergency stop is ON');
  assert.equal(visible['Emergency stop'], 'On: executor and broker disagree');
  assert.match(visible['Open positions'], /J: waiting on prices/);
  assert.match(visible['Open positions'], /Joe: last good/);
});

test('an earlier Results record keeps its last-good qualifier before the open', () => {
  const ctx = context(structuredClone(valid.data), '2026-10-15T12:00:00.000Z');
  const index = indexResults(valid.results);
  ctx.states.results = { value: { ...index.meta, index }, state: 'broken', retained: true, reason: 'contract_invalid', ageSeconds: 300 };
  assert.match(read(ctx).visible['Last session'], /Last good results, 5\smin ago · last update was rejected/);
});

test('unknown times and a missing board have no misleading calculation fallback', () => {
  const data = structuredClone(valid.data);
  delete data.generatedAt;
  delete data.safety.gateway.checkedAt;
  delete data.pnlSources;
  delete data.source;
  const { visible, calculations } = read(context(data));
  assert.match(visible.Data, /Data time unknown · age unknown/);
  assert.match(visible['Broker connection'], /no check reported/);
  assert.match(visible['Today’s result'], /Not available/);
  assert.deepEqual(calculations, {});
  const { doc } = read(context(null));
  assert.match(doc.textContent, /No numbers have reached the board yet/);
  assert.equal(doc.querySelector('summary'), null);
  assert.ok(doc.querySelector('#healthClose'));
});
