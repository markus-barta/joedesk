import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR } from '../scripts/browser/board.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { startSettingsTest } from '../scripts/browser/settings-run.mjs';
import { configure, functionalWaits, load, settle, waitFor } from '../scripts/browser/shots.mjs';

const zero = 'Zero does not clear the starting balance. Enter a positive EUR amount or check “Leave account start unset”, then choose “Review changes”.';
const large = 'This amount is too large to keep the cents exact. Enter a smaller positive EUR amount.';
const incomplete = 'Enter a complete calendar date.';
const yearRange = 'Enter a calendar date with a year from 0001 to 9999.';
const validDate = '2026-10-12';

// Runs in the page. Measure the actual lines as well as the containers so
// clipping a long message cannot make it look like it fits on the phone.
function readReview() {
  const get = name => document.getElementById('accountStart' + name);
  const message = get('Message');
  const field = name => {
    const input = get(name), error = get(name + 'Error');
    return {
      value: input.value, disabled: input.disabled, error: error.textContent,
      invalid: input.getAttribute('aria-invalid'),
      described: input.getAttribute('aria-describedby').split(/\s+/).includes(error.id),
    };
  };
  const overflow = [], wrapped = [];
  for (const node of [get('AmountError'), get('DateError'), message]) {
    if (!node.textContent) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const lines = [...range.getClientRects()];
    if (lines.length > 1) wrapped.push(node.id);
    const box = (node.closest('label') ?? node).getBoundingClientRect();
    if (!node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || !lines.length ||
        node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1 ||
        lines.some(r => r.width <= 0 || r.height <= 0 || r.left < 0 || r.right > innerWidth ||
          r.left < box.left - 1 || r.right > box.right + 1)) overflow.push(node.id);
  }
  return {
    viewport: [innerWidth, innerHeight], overflow, wrapped, scrollWidth: document.documentElement.scrollWidth,
    amount: field('Amount'), date: field('Date'), clear: get('Clear').checked,
    status: [message.getAttribute('role'), message.getAttribute('aria-live'), message.textContent],
    focused: document.activeElement.id, hidden: get('ReviewBox').hidden,
    confirmed: get('Confirmed').checked, saveDisabled: get('Save').disabled, after: get('After').textContent,
  };
}

async function checkReview(page, viewport, { amount, date, amountError = '', dateError = '', clear = false }) {
  await settle(page, `
    const get = name => document.getElementById('accountStart' + name);
    const fill = (name, value) => {
      const input = get(name);
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    if (${clear}) get('Clear').click();
    else {
      fill('Amount', ${JSON.stringify(amount)});
      fill('Date', ${JSON.stringify(date)});
    }
    get('Review').focus();
    get('Review').click();
  `);
  const state = await page.evaluate(`(${readReview})()`);
  const first = amountError || dateError;
  assert.deepEqual(state.viewport, [viewport.width, viewport.height]);
  assert.ok(state.scrollWidth <= viewport.width);
  assert.deepEqual(state.overflow, []);
  for (const [field, value, error] of [['amount', amount, amountError], ['date', date, dateError]]) {
    assert.deepEqual(state[field], { value, disabled: clear, error, invalid: String(Boolean(error)), described: true });
  }
  assert.equal(state.clear, clear);
  assert.deepEqual(state.status, ['status', 'polite', first]);
  if (viewport.mobile && amountError === zero) {
    assert.ok(state.wrapped.includes('accountStartAmountError'));
    assert.ok(state.wrapped.includes('accountStartMessage'));
  }
  assert.equal(state.focused, amountError ? 'accountStartAmount' : dateError ? 'accountStartDate' : 'accountStartConfirmed');
  assert.equal(state.hidden, Boolean(first));
  assert.equal(state.confirmed, false);
  assert.equal(state.saveDisabled, true);
  return state.after;
}

test('Account start shows field guidance and requires fresh confirmation for corrections and unset', async t => {
  const { browser, board, snapshot } = await startSettingsTest(t);
  await board.push(snapshot);
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  for (const viewport of [{ width: 360, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }]) {
    await configure(page, viewport, 'light');
    await load(page, board.url, 'settings', { direct: true });
    await waitFor(page, `document.querySelector('#accountStartEdit:enabled')`);
    await page.evaluate(`document.getElementById('accountStartEdit').click()`);
    await waitFor(page, `document.activeElement.id === 'accountStartAmount'`);
    const review = draft => checkReview(page, viewport, draft);
    await review({ amount: '0,00', date: validDate, amountError: zero });
    await review({ amount: '0', date: '', amountError: zero, dateError: incomplete });
    await review({ amount: '100.00', date: '10000-01-01', dateError: yearRange });
    await review({ amount: '100.00', date: '', dateError: incomplete });
    await review({ amount: '100000000000000.00', date: validDate, amountError: large });

    const corrected = await review({ amount: '100,00', date: validDate });
    assert.match(corrected, /€\s100,00 on 2026-10-12$/);
    // A previous confirmation must not carry over to an edit or a clear.
    await page.evaluate(`document.getElementById('accountStartConfirmed').click()`);
    assert.equal(await page.evaluate(`document.getElementById('accountStartSave').disabled`), false);
    await review({ amount: '-0.00', date: validDate, amountError: zero });
    const unset = await review({ amount: '-0.00', date: validDate, clear: true });
    assert.match(unset, /^After: Not set/);
    assert.deepEqual(page.requests.filter(r => r.method !== 'GET'), []);
    assert.deepEqual(page.errors, []);
  }
});
