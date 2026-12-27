import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { htmlDocument } from './fixtures/preview-dom.mjs';

const { initCalendarKeys, renderCalendar, RS, showMonth } = await import('../public/joe/results.js');
const { periodOf, ymOf } = await import('../public/joe/results-model.js');
const shell = readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8');

// Exercise the actual renderer without a record. Chrome covers native focus,
// activation and refresh on the populated board.
function calendar(t, selected, today, width) {
  const state = { ...RS }, doc = htmlDocument(shell), cal = doc.getElementById('cal');
  t.after(() => Object.assign(RS, state));
  for (const [name, value] of Object.entries({
    document: doc, matchMedia: query => ({ matches: width <= Number(query.match(/(\d+)px/)[1]) }),
  })) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    globalThis[name] = value;
    t.after(() => { if (before) Object.defineProperty(globalThis, name, before); else delete globalThis[name]; });
  }
  const handlers = {};
  cal.addEventListener = (name, handler) => { handlers[name] = handler; };
  initCalendarKeys(cal, t.signal);
  Object.assign(RS, { sel: selected, anchor: selected, cal: ymOf(selected), period: 'day' });
  function render() {
    renderCalendar({ ix: null, reason: 'feed_not_received', today, trackingStart: null },
      periodOf('day', selected, today, null), ['j', 'joe', 'joel']);
    assert.doesNotMatch(cal.innerHTML, /tabindex/i, 'the raw render stays separate from live tab order');
    for (const day of cal.querySelectorAll('[data-day]')) {
      // Reflect the preview DOM's tabIndex property like a native button.
      day.setAttribute('tabindex', day.tabIndex);
      Object.defineProperty(day, 'tabIndex', {
        get: () => Number(day.getAttribute('tabindex')), set: value => day.setAttribute('tabindex', value),
      });
      day.focus = () => {
        assert.ok(!day.hasAttribute('disabled'));
        doc.activeElement = day;
        handlers.focusin({ target: day });
      };
    }
  }
  render();
  const stops = () => cal.querySelectorAll('[tabindex="0"]').map(button => button.dataset.day);
  function move(from, key, to, options = {}) {
    cal.querySelector(`[data-day="${from}"]`).focus();
    let prevented = false;
    handlers.keydown({ target: doc.activeElement, key, preventDefault() { prevented = true; }, ...options });
    assert.equal(doc.activeElement.dataset.day, to, `${from} ${key}`);
    assert.deepEqual(stops(), [to]);
    assert.equal(RS.sel, selected);
    return prevented;
  }
  return { render, stops, move, doc };
}

for (const width of [382, 383]) {
  test(`Results ${width}px: partial weeks, blank slots, week totals and future dates`, t => {
    const { move, stops } = calendar(t, '2026-10-08', '2026-10-14', width);
    assert.deepEqual(stops(), ['2026-10-08']);
    const check = (day, key, expected) => {
      const date = d => '2026-10-' + String(d).padStart(2, '0');
      assert.ok(move(date(day), key, date(expected)));
    };
    check(1, 'ArrowLeft', 1);
    check(1, 'ArrowUp', 1);
    check(1, 'End', width === 382 ? 3 : 4);
    check(3, 'Home', 1);
    check(4, 'ArrowRight', 5);
    check(5, 'ArrowLeft', 4);
    check(5, 'ArrowDown', width === 382 ? 8 : 12);
    check(11, 'ArrowUp', width === 382 ? 8 : 4);
    check(14, 'ArrowDown', 14);
    check(14, 'ArrowRight', 14);
    check(14, 'Home', width === 382 ? 13 : 12);
    check(13, 'End', 14);
  });
}

test('Results December and January stay in their own month, including the partial final row', t => {
  const dec = '2025-12-31', jan = '2026-01-01';
  const { render, stops, move, doc } = calendar(t, dec, '2026-02-01', 1440);
  assert.ok(move(dec, 'ArrowRight', dec));
  assert.ok(move(dec, 'ArrowDown', dec));
  assert.ok(move(dec, 'Home', '2025-12-29'));
  assert.ok(move('2025-12-29', 'End', dec));
  doc.activeElement = doc.getElementById('nextMonth');
  showMonth(1);
  render();
  assert.deepEqual(stops(), [jan]);
  assert.equal(doc.activeElement.id, 'nextMonth');
  assert.ok(move(jan, 'ArrowLeft', jan));
  assert.ok(move(jan, 'ArrowUp', jan));
  assert.ok(move('2026-01-04', 'Home', jan));
  doc.activeElement = doc.getElementById('prevMonth');
  showMonth(-1);
  render();
  assert.deepEqual(stops(), [dec]);
  assert.equal(doc.activeElement.id, 'prevMonth');
});

test('Results has no stop in an entirely disabled month and leaves native keys and shortcuts alone', t => {
  const day = '2024-02-29';
  const { render, stops, move, doc } = calendar(t, day, day, 360);
  assert.deepEqual(stops(), [day]);
  for (const key of ['Enter', ' ', 'Tab', 'PageUp', 'Escape']) assert.equal(move(day, key, day), false);
  for (const flag of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey', 'isComposing', 'defaultPrevented']) {
    assert.equal(move(day, 'ArrowLeft', day, { [flag]: true }), false, flag);
  }
  doc.activeElement = null;
  showMonth(1);
  render();
  assert.deepEqual(stops(), []);
  assert.equal(doc.activeElement, null);
});
