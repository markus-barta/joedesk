import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { deskScopeText, phoneAccountInView, setDeskDisclosures } from '../scripts/browser/desk-disclosures.mjs';
import { functionalWaits } from '../scripts/browser/shots.mjs';
import './fixtures/preview-dom.mjs';

const { historyChangeText } = await import('../scripts/browser/history-compare.mjs');

test('only changed Desk disclosures paint and both capture modes retain their delay', async () => {
  for (const functional of [true, false]) {
    const events = [], expanded = [true, false, false];
    const document = { querySelectorAll: () => expanded.map((open, i) => ({
      getAttribute: () => String(open),
      click() { expanded[i] = !open; events.push(i); },
    })) };
    const page = { async evaluate(source) {
      events.push('evaluate');
      return runInNewContext(source, {
        document, requestAnimationFrame(fn) { events.push('frame'); fn(); },
        setTimeout(fn, delay) { events.push(delay); fn(); },
      });
    } };
    functionalWaits(page, functional);
    await setDeskDisclosures(page, true);
    assert.deepEqual(events.splice(0), ['evaluate', 1, 2, 'evaluate', 'frame', 'frame', functional ? 0 : 30]);
    await setDeskDisclosures(page, true);
    assert.deepEqual(events.splice(0), ['evaluate']);
    await setDeskDisclosures(page, false);
    assert.deepEqual(events.splice(0), ['evaluate', 0, 1, 2, 'evaluate', 'frame', 'frame', functional ? 0 : 30]);
    await assert.rejects(setDeskDisclosures(page, 'false'), /boolean/);
    expanded[0] = undefined;
    await assert.rejects(setDeskDisclosures(page, true), /aria-expanded/);
    assert.deepEqual(events, ['evaluate', 'evaluate']);
  }
});

test('Desk restores scroll and closes the scope tip even when measurement fails', async () => {
  const events = [];
  const button = { click() { events.push('toggle'); } };
  const document = {
    querySelector(selector) {
      if (selector === '#desksEyebrow .scope-info') return button;
      throw new Error('tip failure');
    },
    getElementById: () => ({
      scrollIntoView() { events.push('center'); },
      getBoundingClientRect() { throw new Error('layout failure'); },
    }),
  };
  const page = { evaluate: source => runInNewContext(source, {
    document, scrollY: 123, window: { scrollTo: ({ top }) => events.push(top) },
  }) };
  await assert.rejects(deskScopeText(page), /tip failure/);
  await assert.rejects(phoneAccountInView(page), /layout failure/);
  assert.deepEqual(events, ['toggle', 'toggle', 'center', 123]);
});

test('History rejects malformed successful comparisons before they can become expected copy', () => {
  const desk = { id: 'j', startUnits: 0n, endUnits: 500000n };
  const other = { ...desk, id: 'joe' };
  const result = { ok: true, startAt: '2026-10-14T13:00:00.000Z', endAt: '2026-10-14T13:01:00.000Z', desks: [desk, other] };
  assert.match(historyChangeText(result), /J \+€\s0,01 · Joe \+€\s0,01$/);
  for (const change of [{ ok: 'true' }, { startAt: 'bad' }, { endAt: result.startAt }, { startAt: result.endAt, endAt: result.startAt },
    { after: 'other' }, { after: 'gap', endAt: '2026-10-14T13:01:00' }]) {
    assert.throws(() => historyChangeText({ ...result, ...change }), /interval or break reason/);
  }
  for (const desks of [[], [desk], [desk, desk], [desk, { ...other, id: 'constructor' }],
    [desk, { ...other, startUnits: 0, endUnits: 500000 }], [desk, { ...other, endUnits: null }]]) {
    assert.throws(() => historyChangeText({ ...result, desks }), /distinct desks|Invalid desk/);
  }
  assert.equal(historyChangeText({ ok: false }), null);
});
