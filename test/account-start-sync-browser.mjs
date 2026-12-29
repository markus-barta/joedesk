import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR } from '../scripts/browser/board.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { startSettingsTest } from '../scripts/browser/settings-run.mjs';
import { configure, functionalWaits, go, load, waitFor } from '../scripts/browser/shots.mjs';

const unset = "Not set: the whole account's 'Since start' stays hidden until you set it.";
const saved = 'Account start: € 15.000,00 on 2026-10-12';
const stale = 'The saved account start changed or could not be checked. Review again before saving.';
const route = '/joe/board-settings.json';

async function openSettings(browser, url, view) {
  // Separate top-level windows in the same disposable profile. Strip network
  // events down to method and path before the page harness records them.
  const { origin } = new URL(url);
  let receive;
  const page = await openPage({
    send: (method, params, session) => browser.send(method,
      method === 'Target.createTarget' ? { ...params, newWindow: true } : params, session),
    on(handler) {
      receive = event => {
        if (event.method !== 'Network.requestWillBeSent') return handler(event);
        const { method, url } = event.params.request, target = new URL(url);
        if (method === 'GET' && target.protocol === 'data:') return;
        const request = { method, url: target.origin === origin ? target.pathname : 'off-origin' };
        return handler({ method: event.method, sessionId: event.sessionId, params: { request } });
      };
      browser.on(receive);
    },
    off() { browser.off(receive); },
  }, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await configure(page, view, 'light');
  await load(page, url, 'settings', { direct: true });
  await waitFor(page, "document.querySelector('#accountStartEdit:enabled')");
  assert.deepEqual(await page.evaluate('[innerWidth, innerHeight]'), [view.width, view.height]);
  return page;
}

const form = page => page.evaluate(`(() => {
  const field = name => document.getElementById('accountStart' + name);
  const text = name => field(name).textContent.replace(/\\s+/g, ' ').trim();
  return {
    summary: text('Summary'), message: text('Message'), open: !field('Form').hidden,
    amount: field('Amount').value, date: field('Date').value, clear: field('Clear').checked,
    reviewed: !field('ReviewBox').hidden, confirmed: field('Confirmed').checked,
    enabled: field('Save').matches(':enabled')
  };
})()`);

async function review(page, before) {
  await page.evaluate("document.getElementById('accountStartReview').click()");
  const draft = await form(page);
  assert.equal(draft.reviewed, true);
  assert.equal(draft.confirmed, false);
  assert.equal(draft.enabled, false);
  assert.equal(await page.evaluate("document.getElementById('accountStartBefore').textContent.replace(/\\s+/g, ' ')"), `Before: ${before}`);
  await page.evaluate("document.getElementById('accountStartConfirmed').click()");
  assert.deepEqual(await form(page), { ...draft, confirmed: true, enabled: true });
}

async function prepare(page, amount) {
  await page.evaluate(`(() => {
    document.getElementById('accountStartEdit').click();
    for (const [id, value] of [['Amount', '${amount}'], ['Date', '2026-10-12']]) {
      const input = document.getElementById('accountStart' + id);
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  })()`);
  await review(page, unset);
  assert.deepEqual(await form(page), { summary: unset, message: '', open: true, amount, date: '2026-10-12',
    clear: false, reviewed: true, confirmed: true, enabled: true });
}

function requests(page) {
  assert.equal(page.errors.length, 0);
  assert.equal(page.leavePrompts.length, 0);
  return page.requests.filter(r => r.method !== 'GET' || r.url === route || r.url === 'off-origin')
    .map(r => [r.method, r.url]);
}

async function saveAndCheck(desktop, phone, summary, count) {
  for (const page of [phone, desktop]) assert.equal(await page.evaluate('document.visibilityState'), 'visible');
  await desktop.evaluate("document.getElementById('accountStartSave').click()");
  await waitFor(desktop, "document.getElementById('accountStartForm').hidden", 4000);
  const receipt = await form(desktop);
  assert.equal(receipt.message, 'Account start saved for this board.');
  assert.equal(receipt.summary, summary);
  // Wait on publication, well before the ordinary 30 s visible-page poll.
  try {
    await waitFor(phone, `document.getElementById('accountStartSummary').textContent.replace(/\\s+/g, ' ') === ${JSON.stringify(summary)}`, 4000);
  } catch (error) {
    throw new Error(`Phone after save: ${JSON.stringify(await form(phone))}, requests: ${JSON.stringify(requests(phone))}`, { cause: error });
  }
  assert.deepEqual(await form(phone), { summary, message: stale, open: true, amount: '14000', date: '2026-10-12',
    clear: false, reviewed: false, confirmed: false, enabled: false });
  assert.deepEqual(await phone.evaluate('[document.visibilityState, window.syncEvents]'), ['visible', []]);
  assert.equal(await desktop.evaluate('document.visibilityState'), 'visible');
  assert.deepEqual(requests(phone), Array(count + 1).fill(['GET', route]));
  assert.deepEqual(requests(desktop), [['GET', route], ...Array(count).fill(['POST', route])]);
}

async function checkSince(phone, expected) {
  const since = "document.querySelector('#acctSubN .acct-item')";
  await waitFor(phone, `document.body.dataset.screen === 'desk' &&
    ${since}?.innerText.replace(/\\s+/g, ' ') === ${JSON.stringify(expected)}`, 4000);
  assert.ok(await phone.evaluate(`(() => {
    ${since}.scrollIntoView({ block: 'center' });
    const box = ${since}.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
  })()`), 'the phone shows the whole account result inside the viewport');
}

test('confirmed Account start saves and clears refresh another visible window and invalidate only its review', async t => {
  const { browser, board, snapshot } = await startSettingsTest(t);
  assert.equal((await board.push(snapshot)).status, 200);
  const phone = await openSettings(browser, board.url, { width: 360, height: 844, mobile: true });
  const desktop = await openSettings(browser, board.url, { width: 1440, height: 900, mobile: false });
  await prepare(phone, '14000');
  await prepare(desktop, '15000');
  await phone.evaluate(`window.syncEvents = [];
    addEventListener('focus', () => syncEvents.push('focus'));
    document.addEventListener('visibilitychange', () => syncEvents.push(document.visibilityState))`);
  for (const page of [phone, desktop]) assert.deepEqual(requests(page), [['GET', route]]);
  await saveAndCheck(desktop, phone, saved, 1);
  await review(phone, saved);

  // Leave the reader on Desk during the clear. Its existing hero uses the
  // same saved basis as the Settings review, including the unset fallback.
  await go(phone, 'desk');
  await phone.evaluate(`document.querySelector('[data-desk-disclosure="whole"]').click()`);
  await waitFor(phone, "document.getElementById('wholeDetail').hidden === false", 4000);
  await checkSince(phone, 'Since start +€ 16.482,75 (+109,89 %)');
  await desktop.evaluate("document.getElementById('accountStartEdit').click(); document.getElementById('accountStartClear').click()");
  await review(desktop, saved);
  assert.equal((await form(desktop)).clear, true);
  await saveAndCheck(desktop, phone, unset, 2);
  await checkSince(phone, 'No account start · set in Settings');
  await go(phone, 'settings');
  assert.equal(await phone.evaluate('document.body.dataset.screen'), 'settings');
  await review(phone, unset);
  assert.deepEqual(requests(phone), [['GET', route], ['GET', route], ['GET', route]]);
  assert.deepEqual(requests(desktop), [['GET', route], ['POST', route], ['POST', route]]);
});
