// Settings under Node: every schema leaf key is shown, today's editability,
// validation, the candidate sent, the edit flow (Edit, Review changes,
// Confirm, Send) and its diff, the change log, and the one writer's guard.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { SETTINGS_SECTION_IDS, SYSTEM_SECTION_IDS, PHONE_SETTINGS_NOTE, fleetSettingsControls } from '../scripts/browser/settings-checks.mjs';
import { designFleet as design } from '../scripts/browser/settings-fixtures.mjs';
import { valid } from '../scripts/browser/board.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const M = await import('../public/joe/settings-model.js');
const { validateContract } = await import('../contracts/index.mjs');
const { withNextFleetRevision } = await import('../fleet-config.mjs');
const schema = JSON.parse(readFileSync(new URL('../contracts/fleet-config.schema.json', import.meta.url)));
const indexHtml = readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/joe/app.css', import.meta.url), 'utf8');
const actions = JSON.parse(readFileSync(new URL('../public/joe/fleet-config-actions.schema.json', import.meta.url)));
const auditNames = Object.freeze(actions.$defs.action.properties.changedKeys.items.enum);
const NB = '\u00a0'; // numbers never part from their units
// The page's window events under Node: Settings listens here before it is left.
const leaving = new Set();
for (const key of ['addEventListener', 'removeEventListener']) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, key);
  after(() => { if (prior) Object.defineProperty(globalThis, key, prior); else delete globalThis[key]; });
}
afterEach(() => leaving.clear());
globalThis.addEventListener = (type, fn) => { if (type === 'beforeunload') leaving.add(fn); };
globalThis.removeEventListener = (type, fn) => { if (type === 'beforeunload') leaving.delete(fn); };

const panels = '<nav id="setNav"></nav><main id="setMain"></main><nav id="systemNav"></nav><main id="systemMain"></main>';
const editor = panels + '<p id="fleetNotice" hidden></p><p id="setSub"></p><div id="editbar" hidden><p id="editNote"></p><button id="discardBtn"></button><button id="savePreview"></button><button id="reviewBtn"></button><button id="sendBtn"></button></div>';

// Draft changes repeatedly look up the same controls and descriptions.
// The preview DOM leaves parent pointers on detached children, so verify
// each link before reusing a hit after a field group has been rebuilt.
function settingsDocument(markup, decorate) {
  const doc = htmlDocument(markup), ids = new Map();
  function attached(node) {
    while (node !== doc) {
      if (!node.parentElement?.children.includes(node)) return false;
      node = node.parentElement;
    }
    return true;
  }
  function findId(parent, id) {
    for (const child of parent.children) {
      if (typeof child === 'string') continue;
      if (child.id === id) return child;
      const match = findId(child, id);
      if (match) return match;
    }
    return null;
  }
  if (decorate) {
    const selectAll = doc.querySelectorAll.bind(doc);
    doc.querySelectorAll = selector => selectAll(selector).map(decorate);
  }
  const query = doc.querySelector.bind(doc);
  doc.querySelector = selector => {
    if (!/^#[\w-]+$/.test(selector)) return query(selector);
    const id = selector.slice(1);
    let el = ids.get(id);
    if (!el || el.id !== id || !attached(el)) {
      el = findId(doc, id);
      if (el) ids.set(id, el);
      else ids.delete(id);
    }
    return el && decorate ? decorate(el) : el;
  };
  return doc;
}

function editorDocument(dialog = '', decorate) {
  const doc = settingsDocument(editor + dialog + '<div id="toast"></div>', decorate);
  doc.documentElement = { dataset: {} };
  doc.body = { dataset: {} };
  return doc;
}

test('Settings lookups follow replaced controls and do not cache misses', () => {
  const doc = settingsDocument('<div id="fields"><div><input id="amount"></div></div>');
  const fields = doc.getElementById('fields'), first = doc.getElementById('amount');
  fields.innerHTML = '<div><input id="amount"></div>';
  assert.notEqual(doc.getElementById('amount'), first);
  fields.innerHTML = '';
  assert.equal(doc.getElementById('amount'), null);
  fields.innerHTML = '<input id="amount">';
  assert.equal(doc.getElementById('amount'), fields.firstElementChild);
});

test('Settings and System keep every section, with canonical links and working Settings bookmarks', async () => {
  const previous = globalThis.document;
  const doc = settingsDocument(panels);
  doc.documentElement = { dataset: {} };
  globalThis.document = doc;
  try {
    const page = await builders('settings.js', ['buildSkeleton', 'renderFields']);
    const { addTerms } = await import('../public/joe/ui.js');
    addTerms(M.FIELD_TERMS);
    page.buildSkeleton();
    const main = doc.querySelector('#setMain');
    const { parseRoute } = await import('../public/joe/route.js');
    for (const [screen, prefix, ids] of [['settings', 'set', SETTINGS_SECTION_IDS], ['system', 'system', SYSTEM_SECTION_IDS]]) {
      const links = doc.querySelectorAll(`#${prefix}Nav a`);
      assert.deepEqual(doc.querySelectorAll(`#${prefix}Main .set-sec`).map(node => node.id), ids);
      assert.deepEqual(links.map(node => node.dataset.sec), ids);
      assert.deepEqual(links.map(node => node.getAttribute('href')), ids.map(id => `#${screen}/${id}`));
      for (const anchor of ids) {
        assert.deepEqual(parseRoute(`#settings/${anchor}?a=1`), { screen, anchor, query: 'a=1', known: true });
        assert.equal(doc.querySelectorAll(`#${anchor}`).length, 1);
      }
    }
    assert.equal(doc.querySelectorAll('#setNav a')[1].textContent, 'Account start');
    assert.equal(main.querySelector('#set-account .sec-head p').textContent,
      'The paper account’s starting balance in EUR includes cash and kept holdings.');
    assert.equal(main.querySelector('#set-desks .sec-head p').textContent,
      'Limits for paper desks and protection for kept holdings.');
    assert.equal(main.querySelector('#set-quota .sec-head p').textContent, 'Capacity kept free for monitoring and recovery.');
    assert.equal(doc.querySelector('#set-tools .sec-head p').textContent, 'Runtime state shows availability.');
    assert.equal(doc.querySelector('#set-how .sec-head p').textContent,
      'Fleet settings apply only to paper desks and cannot place trades.');
    assert.equal(doc.querySelector('#set-log .sec-head p').textContent,
      'Each send lists the sender and setting names. Secret values are never logged.');
    assert.ok(main.querySelector('#set-mode .mode-opt.locked .mode-label.live'));
    assert.equal(doc.querySelectorAll('#systemMain .src-tbl tbody tr').length, Object.keys(M.SOURCES).length);
    const notes = doc.querySelectorAll('#systemMain .src-tbl tbody td.ink2');
    assert.deepEqual(notes.map(note => note.textContent), Object.values(M.SOURCES));
    for (const note of notes) {
      const path = note.textContent.startsWith('trading-team/CONFIG.md');
      assert.equal(note.querySelectorAll('wbr').length, path ? 1 : 0);
      if (path) assert.equal(note.children[0], 'trading-team/');
    }

    // Render the real cold/unavailable fleet fields alongside the independent
    // account form. The old page-wide selector counted its four hidden inputs.
    page.renderFields(true);
    assert.equal(main.querySelector('[data-row="cadence.usOpenArm"] .f-h').textContent, '24-hour Vienna time.');
    assert.equal(main.querySelector('#set-amy .sec-head p').textContent, 'Check-in names don’t affect the schedule.');
    assert.equal(doc.querySelectorAll('#grp-quota .f-h').length, 0, 'capacity guidance appears once for the group');
    for (const field of M.FIELDS) {
      const row = doc.querySelector(`[data-row="${field.key}"]`);
      assert.equal(row.querySelector('.learn').dataset.term, `f:${field.key}`);
      assert.ok(row.querySelector(`[data-key="${field.key}"]`));
      assert.equal(row.querySelector('.f-h')?.textContent ?? '', field.help);
    }
    assert.deepEqual(main.querySelectorAll('input').map(node => node.id), [
      'accountStartAmount', 'accountStartDate', 'accountStartClear', 'accountStartConfirmed',
    ]);
    // The small Node DOM handles individual selectors; supply native union
    // semantics while running the exact function serialized by the browser gate.
    const root = { querySelectorAll: selector => [...new Set(selector.split(',').flatMap(part => doc.querySelectorAll(part.trim())))] };
    const scanControls = runInNewContext(`(${fleetSettingsControls.toString()})`);
    const controls = () => Array.from(scanControls(root));
    assert.equal(controls().length, 0);
    assert.equal(main.querySelectorAll('[data-value]').some(node => node.textContent === 'Not available'), true);

    // Hidden or disabled fleet controls still fail, across every control type.
    // Excluding only visible inputs would conceal a real outage regression.
    const group = doc.querySelector('#grp-desks');
    for (const html of [
      '<input id="unexpected" hidden disabled>', '<select id="unexpected" hidden disabled></select>',
      '<textarea id="unexpected" hidden disabled></textarea>', '<button id="unexpected" role="switch" hidden disabled></button>',
      '<button id="unexpected" data-bump="1" hidden disabled></button>', '<button id="unexpected" class="tog" hidden disabled></button>',
      '<button id="unexpected" data-wwdel="0" hidden disabled></button>', '<button id="wwAdd" hidden disabled></button>',
    ]) {
      group.insertAdjacentHTML('afterbegin', html);
      assert.equal(controls().length, 1, html);
      group.children[0].remove();
    }
    // A control outside the account section cannot evade the assertion by
    // reusing an account input id, or by being outside the usual fleet rows.
    doc.querySelector('#set-how').insertAdjacentHTML('afterbegin', '<input id="accountStartAmount">');
    assert.equal(controls().length, 1);
  } finally { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; }
});

test('phone Settings note exactly describes the independent account and appearance settings', () => {
  const doc = htmlDocument(indexHtml);
  assert.equal(doc.querySelector('.set-phone-note').textContent.trim(), PHONE_SETTINGS_NOTE);
});

test('About shows six recent releases and keeps the complete older ledger in a closed disclosure', async () => {
  const previous = globalThis.JoeVersion, previousDocument = globalThis.document;
  const releases = Array.from({ length: 8 }, (_, i) => ({
    version: `release-${8 - i}`,
    versionScheme: 'test',
    date: `2026-12-${String(8 - i).padStart(2, '0')}`,
    title: `Release title ${8 - i}`,
  }));
  globalThis.document = { documentElement: { dataset: {} } };
  globalThis.JoeVersion = { VERSION_HISTORY: releases };
  try {
    const page = await builders('settings.js', ['aboutSection'], 'about-history');
    const doc = htmlDocument(page.aboutSection());
    const recent = doc.querySelectorAll('.ver-recent li');
    const older = doc.querySelectorAll('.ver-older li');
    const disclosure = doc.querySelector('.ver-more');
    assert.deepEqual(recent.map(node => node.querySelector('.t').textContent), releases.slice(0, 6).map(v => v.version));
    assert.deepEqual(older.map(node => node.querySelector('.t').textContent), releases.slice(6).map(v => v.version));
    assert.equal(disclosure.tagName, 'details');
    assert.equal(disclosure.hasAttribute('open'), false);
    assert.equal(disclosure.querySelector('summary').textContent, 'Older releases (2)');
    assert.deepEqual(doc.querySelectorAll('[data-product-version]').map(node => node.dataset.productVersion), releases.map(v => v.version));
    assert.match(css, /\.ver-more:not\(\[open\]\) > \.ver \{ display: none; \}/,
      'a closed native disclosure explicitly removes old release text from layout');

    globalThis.JoeVersion = { VERSION_HISTORY: releases.slice(0, 6) };
    const short = htmlDocument(page.aboutSection());
    assert.equal(short.querySelectorAll('.ver-recent li').length, 6);
    assert.equal(short.querySelector('.ver-more'), null);
  } finally {
    if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
    if (previous === undefined) delete globalThis.JoeVersion; else globalThis.JoeVersion = previous;
  }
});

test('account start row shows the saved EUR amount/date or exact honest unset text with a reason', () => {
  const unset = "Not set: the whole account's 'Since start' stays hidden until you set it.";
  const accountStart = { amountEur: 12.34, date: '2024-02-29' };
  assert.deepEqual(M.accountStartRow({ accountStart, reason: null }), { text: `Account start: €${NB}12,34 on 2024-02-29`, note: '', editable: true });
  for (const reason of ['missing', 'invalid', 'unreadable', 'unset', 'loading', 'refresh_failed']) {
    const row = M.accountStartRow({ accountStart: null, reason });
    assert.equal(row.text, unset);
    assert.equal(row.editable, !['loading', 'refresh_failed'].includes(reason));
    if (reason !== 'unset') assert.ok(row.note);
  }
  assert.match(M.accountStartRow({ accountStart, reason: 'refresh_failed' }).text, /Not set/);
  assert.equal(M.accountStartRow({ accountStart: {}, reason: null }).editable, false);
  assert.deepEqual(M.accountStartDraft(null), { amount: '', date: '', clear: false }, 'no sample defaults');
  assert.deepEqual(M.accountStartDraft(accountStart), { amount: '12.34', date: '2024-02-29', clear: false });
});

test('account start review validates text without rounding, keeps calendar dates and permits a reviewed clear', () => {
  const snapshot = { accountStart: null, reason: 'missing' };
  const draft = { amount: '12,34', date: '2024-02-29', clear: false };
  const review = M.reviewAccountStart(draft, snapshot);
  assert.deepEqual(review.value, { accountStart: { amountEur: 12.34, date: '2024-02-29' } });
  assert.equal(review.base, 'null'); assert.match(review.before, /Not set/);
  assert.equal(review.after, `Account start: €${NB}12,34 on 2024-02-29`);
  for (const amount of ['', '0', '-1', '1.001', '1,001', '1.234,56', '1,234.56', '1e2', 'Infinity', '0x10']) assert.ok(M.reviewAccountStart({ ...draft, amount }, snapshot).error, amount);
  assert.ok(M.reviewAccountStart({ ...draft, date: '2023-02-29' }, snapshot).error);
  const saved = { ...review.value, reason: null };
  assert.match(M.reviewAccountStart(draft, saved).error, /matches the saved/);
  const clear = M.reviewAccountStart({ amount: '', date: '', clear: true }, saved);
  assert.deepEqual(clear.value, { accountStart: null }); assert.match(clear.after, /Not set/);
  for (const reason of ['loading', 'refresh_failed']) assert.match(M.reviewAccountStart(draft, { accountStart: null, reason }).error, /Refresh/);
  assert.equal(M.reviewAccountStart(draft, { accountStart: null, reason: 'invalid' }).error, undefined, 'a corrupt setting can be replaced');
});

test('account start review compares fields independent of key order and keeps diagnostics separate from display values', () => {
  const saved = { accountStart: { date: '2024-02-29', amountEur: 12.34 }, reason: null };
  const draft = Object.freeze({ amount: '12,34', date: '2024-02-29', clear: false });
  assert.match(M.reviewAccountStart(draft, saved).error, /matches the saved/);
  assert.deepEqual(M.reviewAccountStart({ ...draft, amount: '1' }, saved).changedFields, ['accountStart.amountEur']);
  assert.deepEqual(M.reviewAccountStart({ ...draft, date: '2024-03-01' }, saved).changedFields, ['accountStart.date']);
  assert.deepEqual(M.reviewAccountStart({ clear: true }, saved).changedFields, ['accountStart']);
  const refused = M.reviewAccountStart({ amount: 'private-test-value', date: '2024-02-30' }, saved);
  assert.deepEqual(refused.diagnostics, [
    { path: 'accountStart.amountEur', reason: refused.errors.amount },
    { path: 'accountStart.date', reason: refused.errors.date, value: '2024-02-30' },
  ]);
  assert.ok(!JSON.stringify(refused).includes('private-test-value'));
});

test('JOED-155 Low 2: reviewed unset replaces missing or damaged storage with an honest explanation', () => {
  for (const reason of ['missing', 'invalid', 'unreadable']) {
    const review = M.reviewAccountStart({ clear: true }, { accountStart: null, reason });
    assert.equal(review.error, undefined, reason);
    assert.deepEqual(review.value, { accountStart: null });
    assert.equal(review.before, `Replace the ${reason} account start with 'not set'.`);
    assert.match(review.after, /Not set/);
  }
  assert.match(M.reviewAccountStart({ clear: true }, { accountStart: null, reason: 'unset' }).error, /matches the saved/);
});

test('account start rendered form requires confirmation, invalidates edited/stale reviews and keeps failed drafts', async () => {
  const board = await import('../public/joe/board-settings.js');
  const realDocument = globalThis.document, realFetch = globalThis.fetch;
  let focused = null, calls = [], stored = { accountStart: null, reason: 'missing' }, fail = false;
  const doc = settingsDocument(panels, el => { el.focus = () => { focused = el.id; }; return el; });
  globalThis.document = doc;
  globalThis.fetch = async (_, init) => {
    calls.push(init);
    if (init.method === 'POST') {
      if (fail) return { status: 500, json: async () => ({ ok: false, error: 'fixture store failure' }) };
      const body = JSON.parse(init.body);
      stored = { ...body, reason: body.accountStart ? null : 'unset' };
      return { status: 200, json: async () => ({ ok: true, ...stored }) };
    }
    return { status: 200, json: async () => stored };
  };
  const $ = selector => doc.querySelector(selector);
  const event = { preventDefault() {} };
  try {
    await board.refreshBoardSettings();
    const page = await builders('settings.js', ['buildSkeleton', 'renderAccountStart', 'reviewAccountStart', 'saveAccountStart', 'resetAccountReview']);
    page.buildSkeleton(); page.renderAccountStart();
    assert.match($('#accountStartSummary').textContent, /Not set/);
    assert.equal($('#accountStartAmount').getAttribute('placeholder'), null);
    for (const [input, label] of [['accountStartAmount', 'Amount in EUR'], ['accountStartDate', 'Start date']]) {
      assert.match($(`label[for="${input}"]`).textContent, new RegExp(label));
    }
    assert.equal($('#accountStartSummary').getAttribute('aria-live'), 'polite');
    $('#accountStartForm').hidden = false;
    // Low 6: validate each field, describe its own error and focus the first failure.
    for (const [amount, date, invalid] of [
      ['', '', ['Amount', 'Date']], ['0', '2024-02-29', ['Amount']],
      ['1.001', '2024-02-29', ['Amount']], ['12.34', '2023-02-29', ['Date']],
      ['12.34', '', ['Date']],
    ]) {
      $('#accountStartAmount').value = amount; $('#accountStartDate').value = date;
      page.resetAccountReview(); page.reviewAccountStart();
      assert.equal(focused, `accountStart${invalid[0]}`);
      for (const field of ['Amount', 'Date']) {
        const input = $(`#accountStart${field}`), bad = invalid.includes(field);
        assert.equal(input.getAttribute('aria-invalid'), String(bad));
        const errorId = `accountStart${field}Error`;
        assert.equal(input.getAttribute('aria-describedby').split(/\s+/).includes(errorId), true);
        assert.equal(Boolean($(`#${errorId}`).textContent), bad);
      }
    }
    $('#accountStartClear').checked = true; page.resetAccountReview();
    for (const field of ['Amount', 'Date']) {
      assert.equal($(`#accountStart${field}`).getAttribute('aria-invalid'), 'false');
      assert.equal($(`#accountStart${field}Error`).textContent, '');
    }
    $('#accountStartClear').checked = false; page.resetAccountReview();
    $('#accountStartAmount').value = '12,34'; $('#accountStartDate').value = '2024-02-29';
    page.reviewAccountStart();
    assert.equal(focused, 'accountStartConfirmed');
    assert.equal($('#accountStartSave').disabled, true);
    const count = calls.length;
    await page.saveAccountStart(event);
    assert.equal(calls.length, count, 'unchecked review never writes');
    $('#accountStartConfirmed').checked = true;
    $('#accountStartAmount').value = '13.34';
    await page.saveAccountStart(event);
    assert.equal(calls.length, count, 'unannounced control changes never send the prior review');
    assert.match($('#accountStartMessage').textContent, /Review the current/);
    page.reviewAccountStart(); $('#accountStartConfirmed').checked = true;
    await page.saveAccountStart(event);
    assert.equal(calls.at(-1).method, 'POST');
    assert.deepEqual(JSON.parse(calls.at(-1).body), { accountStart: { amountEur: 13.34, date: '2024-02-29' } });
    assert.equal($('#accountStartForm').hidden, true);
    assert.equal(focused, 'accountStartEdit');
    assert.equal($('#accountStartSummary').textContent, `Account start: €${NB}13,34 on 2024-02-29`);
    assert.equal($('#accountStartMessage').textContent, 'Account start saved for this board.');

    $('#accountStartForm').hidden = false;
    $('#accountStartAmount').value = '14.34'; page.reviewAccountStart();
    $('#accountStartConfirmed').checked = true;
    stored = { accountStart: { date: '2024-02-29', amountEur: 13.34 }, reason: null };
    await board.refreshBoardSettings(); page.renderAccountStart();
    assert.equal($('#accountStartSave').disabled, false, 'a reordered refresh preserves the review');
    stored = { accountStart: { amountEur: 15.34, date: '2024-02-29' }, reason: null };
    await board.refreshBoardSettings(); page.renderAccountStart();
    assert.equal($('#accountStartSave').disabled, true);
    assert.equal($('#accountStartReviewBox').hidden, true);
    assert.match($('#accountStartMessage').textContent, /saved account start changed/);

    page.reviewAccountStart(); $('#accountStartConfirmed').checked = true; fail = true;
    await page.saveAccountStart(event);
    assert.equal($('#accountStartForm').hidden, false);
    assert.equal($('#accountStartAmount').value, '14.34');
    assert.equal($('#accountStartSave').disabled, true);
    assert.equal(focused, 'accountStartRetry');
    assert.match($('#accountStartMessage').textContent, /fixture store failure.*Refresh before retrying/);
    assert.equal(board.accountStart(), null);
    assert.match($('#accountStartReason').textContent, /could not be refreshed/);
    fail = false; await board.refreshBoardSettings();
    $('#accountStartClear').checked = true; page.resetAccountReview();
    assert.equal($('#accountStartAmount').disabled, true);
    page.reviewAccountStart(); $('#accountStartConfirmed').checked = true;
    await page.saveAccountStart(event);
    assert.deepEqual(JSON.parse(calls.at(-1).body), { accountStart: null });
    assert.equal(board.accountStart(), null);
    stored = { accountStart: null, reason: 'missing' }; await board.refreshBoardSettings();
    $('#accountStartForm').hidden = false; page.resetAccountReview(); page.reviewAccountStart();
    $('#accountStartConfirmed').checked = true;
    stored = { accountStart: null, reason: 'invalid' }; await board.refreshBoardSettings();
    const before = calls.length;
    await page.saveAccountStart(event);
    assert.equal(calls.length, before, 'a different reason for null needs a new review');
    assert.equal($('#accountStartConfirmed').checked, false);
    assert.equal($('#accountStartReviewBox').hidden, true);
    doc.body = { dataset: { screen: 'system' } };
    focused = null;
    for (const reason of ['missing', 'invalid', 'unreadable']) {
      stored = { accountStart: null, reason }; await board.refreshBoardSettings();
      $('#accountStartForm').hidden = false; page.resetAccountReview(); page.reviewAccountStart();
      assert.equal($('#accountStartBefore').textContent, `Before: Replace the ${reason} account start with 'not set'.`);
      $('#accountStartConfirmed').checked = true;
      const beforeSave = calls.length;
      await Promise.all([page.saveAccountStart(event), page.saveAccountStart(event)]);
      assert.equal(calls.length, beforeSave + 1, 'a rapid second submit cannot duplicate a write');
      assert.equal(focused, 'accountStartConfirmed', 'a response while on System cannot move focus to Settings');
      assert.deepEqual(JSON.parse(calls.at(-1).body), { accountStart: null });
      assert.deepEqual(board.boardSettingsState(), { accountStart: null, reason: 'unset' });
    }
  } finally {
    globalThis.fetch = realFetch;
    if (realDocument === undefined) delete globalThis.document; else globalThis.document = realDocument;
  }
});

test('P6 Saved captions: window and long symbol counts, complete strings for accessible ellipsis', () => {
  assert.equal(M.savedText(M.FIELD['cadence.wakeWindows'], '[]'), '0 wake windows');
  assert.equal(M.savedText(M.FIELD['desks.keep'], 'AAA,BBB,CCC,DDD,EEE'), '7 kept symbols');
  assert.equal(M.savedText(M.FIELD['desks.keep'], ''), 'SXR8, TSLA');
  assert.equal(M.savedText(M.FIELD['amy.routines.close'], 'x'.repeat(80)), 'x'.repeat(80));
});

test('schema keys: Settings shows every leaf key of fleet-config.schema.json, and only those', () => {
  const leaves = M.schemaLeafKeys(schema);
  // Derived from the schema file, never counted by hand: the leaves are exactly
  // the value paths of a valid settings file (an array of objects is listed
  // with its item keys). The spec's "39" adds three rows that have no schema
  // key: Routine health, File the board reads and Last sent.
  const paths = new Set();
  const walk = (v, path) => {
    if (Array.isArray(v)) { paths.add(path); for (const item of v) if (item && typeof item === 'object') for (const k of Object.keys(item)) paths.add(`${path}[].${k}`); return; }
    if (v && typeof v === 'object') { for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k); return; }
    paths.add(path);
  };
  walk(design(), '');
  assert.deepEqual([...paths].sort(), [...leaves].sort(), 'each leaf names one value of a valid settings file, and every value sits under a leaf');
  assert.deepEqual([...M.SHOWN_KEYS].sort(), [...leaves].sort());
  assert.equal(new Set(M.SHOWN_KEYS).size, M.SHOWN_KEYS.length, 'each key once in page order');
  assert.equal(M.SHOWN_KEYS[0], 'mode', 'Mode comes first');
  // An array's item keys show by their own names after the array's key.
  for (const [key, items] of Object.entries(M.ITEM_KEYS)) for (const item of items) assert.equal(`${key}[].${M.itemName(item)}`, item);
  assert.deepEqual(M.ITEM_KEYS['cadence.wakeWindows'].map(M.itemName), ['id', 'days', 'from', 'until', 'desks']);
  // Every leaf of the served (public) copy is the same set.
  const served = JSON.parse(readFileSync(new URL('../public/joe/fleet-config.schema.json', import.meta.url)));
  assert.deepEqual(M.schemaLeafKeys(served).sort(), [...leaves].sort());
});

test('editability: exactly today’s editable fields; everything else read-only with a reason', () => {
  // The legacy editor's fields with editable !== false (joe.js FLEET_CONFIG).
  const today = ['quota.grok.reservePct', 'quota.codex.reservePct', 'quota.behavior.amber', 'desks.maxBusyDesks', 'desks.stage0.capEur', 'desks.keep',
    'cadence.usOpenArm', 'cadence.wakeWindows', 'cadence.deskWatch', 'cadence.darwin', 'cadence.quotaGovernor', 'amy.routines.morning', 'amy.routines.review', 'amy.routines.close'];
  assert.deepEqual([...M.EDITABLE].sort(), today.sort());
  for (const f of M.FIELDS.filter(x => !M.EDITABLE.includes(x.key))) assert.ok(['fixed', 'entries', 'refs'].includes(f.type), f.key);
  assert.ok(!M.EDITABLE.includes('mode') && !M.EDITABLE.some(k => k.startsWith('tools') || k.startsWith('secretSlots') || k.startsWith('mac')));
  // Spec order of the groups.
  assert.deepEqual(M.GROUPS.map(g => g.id), ['desks', 'quota', 'cadence', 'amy', 'tools', 'secrets', 'mac']);
  // Each field's Learn tip: longer help, where it applies, the exact key.
  for (const f of M.FIELDS) {
    const [name, meaning, key] = M.FIELD_TERMS[`f:${f.key}`];
    assert.equal(name, f.label); assert.match(meaning, /Applies to: .+\.$/); assert.equal(key, f.key);
  }
  for (const k of Object.keys(M.SOURCES)) assert.ok(M.EDITABLE.includes(k), `source row ${k} is an editable setting`);
});

test('validation: today’s messages for every field type', () => {
  const msg = (key, raw) => { try { M.parseField(M.FIELD[key], raw); return null; } catch (e) { return e.message; } };
  assert.equal(M.parseField(M.FIELD['desks.maxBusyDesks'], ' 7 '), 7);
  assert.equal(msg('desks.maxBusyDesks', '4.5'), 'Busy desks at once must be a whole number.');
  assert.equal(msg('desks.maxBusyDesks', '33'), 'Busy desks at once must be from 1 to 32.');
  assert.equal(msg('quota.grok.reservePct', '-1'), 'Grok capacity kept free must be from 0 to 100.');
  assert.equal(M.parseField(M.FIELD['desks.stage0.capEur'], '250,5'), 250.5);
  assert.equal(msg('desks.stage0.capEur', '1000001'), 'Capital cap per desk must be from 0 to 1.000.000 euros.');
  assert.equal(msg('desks.stage0.capEur', 'lots'), 'Capital cap per desk must be a number of euros, for example 250.');
  assert.deepEqual(M.parseField(M.FIELD['desks.keep'], ' DEMO, SPY '), ['DEMO', 'SPY']);
  assert.equal(msg('desks.keep', 'demo'), 'Kept holdings must be unique uppercase symbols separated by commas.');
  assert.equal(msg('desks.keep', 'DEMO,DEMO'), 'Kept holdings must be unique uppercase symbols separated by commas.');
  assert.equal(msg('desks.keep', 'SXR8'), 'SXR8 and TSLA are always kept; list only the other symbols.');
  assert.equal(msg('cadence.usOpenArm', '25:00'), 'Earliest US-open start must use 24-hour time like 15:35.');
  assert.equal(msg('cadence.deskWatch', 'Desk Watch'), 'Desk watcher routine must be a lowercase routine name, for example desk-watch.');
  assert.equal(msg('amy.routines.morning', ''), 'Morning check-in must be 1 to 80 plain characters.');
  assert.equal(msg('amy.routines.morning', 'x'.repeat(81)), 'Morning check-in must be 1 to 80 plain characters.');
  assert.equal(msg('quota.behavior.amber', 'run_normally'), 'When capacity gets low is invalid.');
  const w = [{ id: 'a', days: ['tue', 'mon'], from: '09:00', until: '17:00', desks: ['j'] }];
  assert.deepEqual(M.parseField(M.FIELD['cadence.wakeWindows'], JSON.stringify(w))[0].days, ['mon', 'tue'], 'days in week order');
  assert.equal(msg('cadence.wakeWindows', JSON.stringify([{ ...w[0], days: [] }])), 'Wake window 1 needs at least one day.');
  assert.equal(msg('cadence.wakeWindows', JSON.stringify([{ ...w[0], desks: [] }])), 'Wake window 1 needs at least one desk.');
  assert.equal(msg('cadence.wakeWindows', JSON.stringify([{ ...w[0], id: 'Bad Name' }])), 'Wake window 1 needs a lowercase name, for example us-session.');
  assert.equal(msg('cadence.wakeWindows', JSON.stringify([{ ...w[0], until: '7pm' }])), 'Wake window 1 times must use 24-hour time like 15:25.');
  assert.equal(msg('cadence.wakeWindows', JSON.stringify(Array.from({ length: 33 }, (_, i) => ({ ...w[0], id: `w${i}` })))), 'Use at most 32 wake windows.');
});

test('pending changes use page order and compare kept symbols, windows and desk schedules by identity', () => {
  const config = design();
  config.desks.keep.push('SPY', 'OLD', 'DEMO');
  const [us, eu] = config.cadence.wakeWindows;
  const windows = [
    { ...eu, id: 'weekend', days: ['sun'], desks: ['joe', 'j'] },
    { ...us, from: '15:30', days: ['wed', 'mon'], desks: ['joel', 'j', 'desk-7'] },
    { ...eu, id: 'early', desks: ['j'] },
  ];
  const base = Object.freeze(M.valuesOf(config));
  const draft = Object.freeze({
    ...base, 'cadence.wakeWindows': JSON.stringify(windows), 'quota.codex.reservePct': ' 015 ',
    'desks.keep': 'ZZZ, SPY, AAA', 'desks.maxBusyDesks': ' 6 ', 'desks.stage0.capEur': '250,00',
    'secretSlots.agenix': 'private-test-value', 'tools.entries': 'private-test-value',
  });
  const snapshot = structuredClone({ base, draft, config });
  const summary = M.summarizeChanges(base, draft);
  assert.deepEqual(summary, {
    changedFields: ['desks.maxBusyDesks', 'desks.keep', 'cadence.wakeWindows'],
    keptSymbols: { added: ['AAA', 'ZZZ'], removed: ['DEMO', 'OLD'] },
    wakeWindows: {
      added: ['early', 'weekend'], removed: ['eu-morning'],
      changed: [{ id: 'us-session', fields: ['days', 'from', 'desks'] }],
    },
    deskOverrides: [
      { desk: 'desk-7', added: ['us-session'], removed: [], changed: [] },
      { desk: 'j', added: ['early', 'weekend'], removed: [], changed: ['us-session'] },
      { desk: 'joe', added: ['weekend'], removed: ['us-session'], changed: [] },
      { desk: 'joel', added: [], removed: ['eu-morning'], changed: ['us-session'] },
    ],
    diagnostics: [],
  });
  const reversed = Object.fromEntries(Object.entries(draft).reverse());
  reversed['cadence.wakeWindows'] = JSON.stringify([...windows].reverse());
  assert.deepEqual(M.summarizeChanges(base, reversed), summary);
  const review = M.review({ ...M.editState(config), base, draft });
  assert.deepEqual(review.summary, summary);
  assert.deepEqual(review.rows.map(row => row.key), summary.changedFields);
  assert.deepEqual({ base, draft, config }, snapshot);
  assert.ok(validateContract('fleet-config', M.buildCandidate(config, base, review.s.draft)).ok);
});

test('no-op edits, reordered windows and membership-only edits do not invent schedule changes', () => {
  const config = design(), base = M.valuesOf(config);
  const [us, eu] = config.cadence.wakeWindows;
  const clean = M.summarizeChanges(base, { ...base, 'desks.maxBusyDesks': ' 005 ' });
  assert.deepEqual(clean.changedFields, []);
  assert.deepEqual(clean.deskOverrides, []);
  const diff = windows => M.summarizeChanges(base, { ...base, 'cadence.wakeWindows': JSON.stringify(windows) });
  assert.deepEqual(diff([eu, us]).wakeWindows, clean.wakeWindows);
  assert.deepEqual(diff([eu, us]).deskOverrides, []);
  assert.deepEqual(diff([{ ...us, desks: ['joe', 'j'] }, eu]).deskOverrides, [
    { desk: 'joel', added: [], removed: ['us-session'], changed: [] },
  ]);
  assert.deepEqual(diff([]).wakeWindows.removed, ['eu-morning', 'us-session']);
  const newer = another(c => { c.desks.keep.push('NEW'); });
  const reviewed = M.review(M.adopt(M.edit(M.editState(config), 'desks.keep', 'SPY'), newer));
  assert.deepEqual(reviewed.summary.keptSymbols, { added: ['SPY'], removed: ['NEW'] });
  assert.deepEqual(reviewed.summary.changedFields, ['desks.keep']);
  assert.equal(reviewed.rows[0].overlap, true);
});

test('schedule comparison ignores JSON property order and permits repairing ambiguous saved lists', () => {
  const key = 'cadence.wakeWindows', config = design();
  const [us, eu] = config.cadence.wakeWindows;
  const canonical = JSON.stringify([us, eu]);
  config.cadence.wakeWindows[0] = Object.fromEntries(Object.entries(us).reverse());
  const unchanged = M.review(M.edit(M.editState(config), key, canonical));
  assert.deepEqual(unchanged.summary.changedFields, []);
  assert.equal(M.isDirty(unchanged.s), false);

  config.cadence.wakeWindows[1] = { ...eu, id: us.id };
  const fixed = M.review(M.edit(M.editState(config), key, canonical));
  assert.equal(fixed.error, null);
  assert.deepEqual(fixed.summary.changedFields, [key]);
  assert.equal(fixed.summary.diagnostics[0].source, 'base');
  assert.equal(fixed.summary.diagnostics[0].path, `${key}[1].id`);
  assert.equal(fixed.summary.wakeWindows, null);
  assert.equal(fixed.summary.deskOverrides, null);
  const unreadable = M.summarizeChanges({ ...fixed.s.base, [key]: '{private-test-value' }, fixed.s.draft);
  assert.equal(unreadable.diagnostics[0].source, 'base');
  assert.ok(!JSON.stringify(unreadable).includes('private-test-value'));
});

test('review reports indexed schedule errors together, keeps focus and rejects duplicate IDs before sending', () => {
  const s = M.editState(design()), key = 'cadence.wakeWindows';
  const [us, eu] = s.config.cadence.wakeWindows;
  const windows = [us, { ...eu, id: us.id, days: ['mon', 'mon', 'bad'], from: ['08:55'], until: '24:00',
    desks: ['joe', 'joe', { token: 'private-test-value' }] }];
  const draft = M.edit(s, key, JSON.stringify(windows));
  const result = M.review(draft);
  assert.deepEqual(result.s.errors[key].at, { window: 1, part: 'id' });
  assert.match(result.error, /same name as wake window 1.*unique/);
  const { diagnostics } = result.summary;
  assert.deepEqual(diagnostics.map(d => d.path), ['id', 'days[1]', 'days[2]', 'from', 'until', 'desks[1]', 'desks[2]']
    .map(part => `${key}[1].${part}`));
  assert.deepEqual(diagnostics.map(d => d.value), [undefined, 'mon', undefined, undefined, '24:00', 'joe', undefined]);
  assert.match(diagnostics[1].reason, /duplicate/);
  assert.match(diagnostics[2].reason, /mon, tue/);
  assert.match(diagnostics[6].reason, /lowercase desk ID/);
  assert.ok(!JSON.stringify(result.summary).includes('private-test-value'));
  assert.deepEqual(result.s.draft, draft.draft);
  assert.deepEqual(result.rows, []);
  assert.equal(M.canSend(M.confirm(result.s, true)), false);
  const duplicateOnly = JSON.stringify([us, { ...eu, id: us.id }]);
  assert.throws(() => M.buildCandidate(s.config, s.base, { ...s.draft, [key]: duplicateOnly }), /unique name/);
  const fixed = M.edit(result.s, key, JSON.stringify([us, { ...eu, id: 'fixed' }]));
  assert.deepEqual(fixed.errors, {});
  assert.deepEqual(M.review(fixed).summary.diagnostics, []);
});

test('numeric bounds, array indices and malformed schedules use only safe diagnostic context', () => {
  const base = M.valuesOf(design()), key = 'cadence.wakeWindows', secret = 'private-test-value';
  const draft = { ...base, 'amy.routines.morning': secret.repeat(10), 'cadence.usOpenArm': '25:01',
    'quota.grok.reservePct': '101', 'desks.stage0.capEur': '-0,01', 'desks.maxBusyDesks': '0',
    'desks.keep': 'ABC,ABC', [key]: secret, 'secretSlots.janus': secret };
  const summary = M.summarizeChanges(base, draft);
  assert.deepEqual(summary.diagnostics.map(({ path, value }) => [path, value]), [
    ['desks.maxBusyDesks', 0], ['desks.stage0.capEur', -0.01], ['desks.keep[3]', undefined],
    ['quota.grok.reservePct', 101], ['cadence.usOpenArm', '25:01'], [key, undefined], ['amy.routines.morning', undefined],
  ]);
  assert.match(summary.diagnostics[0].reason, /from 1 to 32/);
  assert.match(summary.diagnostics[1].reason, /from 0 to 1.000.000/);
  assert.match(summary.diagnostics[3].reason, /from 0 to 100/);
  assert.ok(!JSON.stringify(summary).includes(secret));
  const [w] = design().cadence.wakeWindows;
  for (const [windows, path, reason] of [
    [{ token: secret }, key, /list/],
    [[null], `${key}[0]`, /object/],
    [[{ ...w, [secret]: secret }], `${key}[0]`, /accepts only/],
    [[{ ...w, desks: { j: secret } }], `${key}[0].desks`, /list of desks/],
    [[{ ...w, id: 'BAD ' + secret }], `${key}[0].id`, /lowercase/],
    [[{ ...w, desks: Array(33).fill(secret) }], `${key}[0].desks`, /at most 32/],
  ]) {
    const invalid = M.summarizeChanges(base, { ...base, [key]: JSON.stringify(windows) });
    assert.equal(invalid.diagnostics[0].path, path);
    assert.match(invalid.diagnostics[0].reason, reason);
    assert.ok(!JSON.stringify(invalid).includes(secret));
  }
});

test('diff model: Before and After in plain words; the kept floor always shows', () => {
  const s = M.editState(design());
  assert.equal(s.base['desks.keep'], '', 'only the symbols beyond the floor are editable');
  assert.equal(M.display(M.FIELD['desks.keep'], ''), 'SXR8, TSLA');
  assert.equal(M.display(M.FIELD['desks.keep'], 'DEMO'), 'SXR8, TSLA, DEMO');
  assert.equal(M.display(M.FIELD['desks.maxBusyDesks'], '1'), `1${NB}desk`);
  assert.equal(M.display(M.FIELD['desks.maxBusyDesks'], '6'), `6${NB}desks`);
  assert.equal(M.display(M.FIELD['desks.stage0.capEur'], '1250'), `€${NB}1.250`);
  assert.equal(M.display(M.FIELD['quota.codex.reservePct'], '15'), `15${NB}%`);
  assert.equal(M.display(M.FIELD['quota.behavior.amber'], 'slow_nonessential'), 'Nonessential work slows down');
  assert.equal(M.display(M.FIELD['quota.behavior.amber'], 'park_nonessential'), 'Nonessential work is parked');
  assert.equal(M.display(M.FIELD['cadence.usOpenArm'], '15:35'), '15:35 Vienna time');
  assert.equal(M.display(M.FIELD['cadence.wakeWindows'], s.base['cadence.wakeWindows']),
    'us-session: Mon, Tue, Wed, Thu, Fri, 15:25 to 22:05, desks J, Joe, Joel; eu-morning: Mon, Tue, Wed, Thu, Fri, 08:55 to 11:30, desks Joel');
  assert.equal(M.display(M.FIELD['cadence.wakeWindows'], '[]'), 'No wake windows');
  assert.equal(M.display(M.FIELD['amy.routines.close'], ' '), '(empty)');
});

test('phone wake windows: one block each, the name and times, then the days and desks', () => {
  const [us, eu] = M.windowsOf(M.editState(design()).base['cadence.wakeWindows']);
  assert.deepEqual(M.windowLines(us), { id: 'us-session', times: '15:25 to 22:05', rest: 'Mon, Tue, Wed, Thu, Fri · desks J, Joe, Joel' });
  assert.deepEqual(M.windowLines(eu), { id: 'eu-morning', times: '08:55 to 11:30', rest: 'Mon, Tue, Wed, Thu, Fri · desks Joel' });
  assert.equal(M.windowLines({ id: 'x', days: ['sat'], from: '09:00', until: '10:00', desks: ['desk-7'] }).rest, 'Sat · desks desk-7', 'an unknown desk keeps its id');
});

test('candidate: changed fields only; paper, version, read-only values and the kept floor are the saved ones', () => {
  const config = design();
  config.desks.keep = ['TSLA', 'SXR8', 'OLD'];
  let s = M.editState(config);
  assert.equal(s.base['desks.keep'], 'OLD');
  s = M.edit(s, 'desks.maxBusyDesks', '6');
  s = M.edit(s, 'desks.keep', 'OLD, DEMO');
  s = M.edit(s, 'quota.behavior.amber', 'park_nonessential');
  const c = M.buildCandidate(s.config, s.base, s.draft);
  assert.equal(c.mode, 'paper'); assert.equal(c.rev, 'fc-000012'); assert.equal(c.updatedAt, config.updatedAt);
  assert.equal(c.desks.maxBusyDesks, 6);
  assert.deepEqual(c.desks.keep, ['TSLA', 'SXR8', 'OLD', 'DEMO'], 'the floor keeps its saved order and is never dropped');
  assert.equal(c.quota.behavior.amber, 'park_nonessential');
  assert.deepEqual(c.tools, config.tools); assert.deepEqual(c.secretSlots, config.secretSlots); assert.deepEqual(c.mac, config.mac);
  assert.ok(validateContract('fleet-config', c).ok, 'the server would accept the candidate');
  assert.ok(validateContract('fleet-config', withNextFleetRevision(c, c.rev)).ok, 'and its next version');
  // An unchanged keep keeps the saved array exactly.
  const plain = M.buildCandidate(config, M.valuesOf(config), M.valuesOf(config));
  assert.deepEqual(plain, config);
  // No input can remove the floor or change the mode.
  const tampered = { ...s.draft, 'desks.keep': '' };
  assert.deepEqual(M.buildCandidate(s.config, s.base, tampered).desks.keep, ['TSLA', 'SXR8']);
  assert.throws(() => M.buildCandidate({ ...config, mode: 'live' }, s.base, s.draft), /not loaded/);
  assert.throws(() => M.buildCandidate(null, s.base, s.draft), /not loaded/);
});

test('edit flow: draft, review (dialog rows), tick and confirm, send; each state’s edit bar', () => {
  let s = M.editState(design());
  assert.deepEqual(M.bar(s), { tone: 'ok', state: 'clean', lead: 'No changes', rest: 'version 12 is current', buttons: { discard: false, save: false, review: false, send: false } });
  s = M.edit(s, 'desks.maxBusyDesks', ' 6');
  s = M.edit(s, 'quota.codex.reservePct', '20');
  let b = M.bar(s);
  assert.equal(b.state, 'dirty'); assert.equal(`${b.lead} · ${b.rest}`, '2 changes in your draft · not saved in this browser; review before you send');
  assert.deepEqual(b.buttons, { discard: true, save: true, review: true, send: false });
  const r = M.review(s);
  assert.equal(r.error, null);
  assert.deepEqual(r.rows, [
    { key: 'desks.maxBusyDesks', label: 'Busy desks at once', before: `5${NB}desks`, after: `6${NB}desks`, overlap: false },
    { key: 'quota.codex.reservePct', label: 'Codex capacity kept free', before: `15${NB}%`, after: `20${NB}%`, overlap: false },
  ]);
  s = r.s;
  assert.equal(s.draft['desks.maxBusyDesks'], '6', 'review keeps the parsed form');
  assert.equal(M.confirm(s, false), s, 'no tick, no confirmation');
  const edited = M.edit(s, 'amy.routines.close', 'Close recap!');
  assert.equal(M.confirm(edited, true), edited, 'an edit after review needs a new review');
  s = M.confirm(s, true);
  b = M.bar(s);
  assert.equal(`${b.lead} · ${b.rest}`, '2 changes reviewed · ready to send as version 13');
  assert.ok(b.buttons.send && M.canSend(s));
  assert.ok(!M.canSend(M.edit(s, 'desks.maxBusyDesks', '7')), 'any edit withdraws the confirmation');
  s = M.start(s);
  b = M.bar(s);
  assert.equal(b.state, 'writing'); assert.equal(b.lead, 'Writing version 13…'); assert.deepEqual(Object.values(b.buttons), [false, false, false, false]);
  const written = withNextFleetRevision(M.buildCandidate(s.config, s.base, s.draft), 'fc-000012', new Date('2026-10-14T17:42:40.000Z'));
  const ok = M.sendOutcome(200, { ok: true, rev: written.rev, config: written, action: { changedKeys: ['quota.codex.reservePct', 'desks.maxBusyDesks'] } }, M.changes(s));
  assert.deepEqual(ok.keys, ['quota.codex.reservePct', 'desks.maxBusyDesks']);
  s = M.finish(s, ok);
  b = M.bar(s);
  assert.equal(`${b.lead} · ${b.rest}`, 'Sent version 13 · saved to the shared file. The desks’ reload is not confirmed.');
  assert.equal(s.config.rev, 'fc-000013'); assert.ok(!M.isDirty(s));
  // An older read still in flight never replaces the version just written.
  assert.equal(M.adopt(s, design()), s);
  const newer = { ...written };
  assert.equal(M.adopt(s, newer).config, newer);
  // The outcome stays until the next edit.
  assert.equal(M.bar(M.edit(s, 'desks.maxBusyDesks', '8')).state, 'dirty');
});

// Version 13 as another reader saved it: Codex 15 → 25 %, the watcher renamed.
const another = (change = () => {}) => {
  const config = { ...design(), rev: 'fc-000013' };
  config.quota.codex.reservePct = 25;
  config.cadence.deskWatch = 'desk-watch-two';
  change(config);
  return config;
};

test('newer version under a draft: the edit bar says so at once, the review compares with it, and only the reader’s changes are sent', () => {
  const config = design(), newer = another();
  let s = M.confirm(M.review(M.edit(M.editState(config), 'desks.maxBusyDesks', '6')).s, true);
  assert.ok(M.canSend(s));
  s = M.adopt(s, newer);
  assert.equal(s.config, config, 'nothing moves under the reader');
  assert.equal(s.draft['desks.maxBusyDesks'], '6'); assert.equal(s.draft['quota.codex.reservePct'], '15');
  assert.ok(!M.canSend(s), 'a send that would be refused is not offered');
  assert.deepEqual(M.bar(s), { tone: 'warn', state: 'outdated', lead: 'Version 13 was saved meanwhile', rest: 'your change is kept; review it against version 13',
    buttons: { discard: true, save: true, review: true, send: false } });
  assert.equal(M.bar(M.edit(s, 'amy.routines.close', 'Recap')).rest, 'your 2 changes are kept; review them against version 13');
  assert.equal(M.adopt(s, newer), s, 'the same version again changes nothing');
  assert.equal(M.adopt(s, config), s, 'nor does an older read');
  const latest = another(c => { c.rev = 'fc-000014'; });
  assert.equal(M.bar(M.adopt(s, latest)).lead, 'Version 14 was saved meanwhile');
  const r = M.review(s);
  assert.equal(r.error, null);
  assert.deepEqual(r.rows, [{ key: 'desks.maxBusyDesks', label: 'Busy desks at once', before: `5${NB}desks`, after: `6${NB}desks`, overlap: false }], 'only the reader’s own change');
  s = M.confirm(r.s, true);
  assert.equal(`${M.bar(s).lead} · ${M.bar(s).rest}`, '1 change reviewed · ready to send as version 14');
  assert.ok(M.canSend(s));
  const candidate = M.buildCandidate(s.config, s.base, s.draft);
  assert.deepEqual(candidate, { ...newer, desks: { ...newer.desks, maxBusyDesks: 6 } }, 'the other save is kept whole');
  // Reverting the edit leaves a clean draft, which takes the newer version.
  const reverted = M.adopt(M.edit(M.adopt(M.edit(M.editState(config), 'desks.maxBusyDesks', '6'), newer), 'desks.maxBusyDesks', '5'), newer);
  assert.equal(reverted.config, newer); assert.equal(reverted.latest, null); assert.equal(M.bar(reverted).rest, 'version 13 is current');
});

test('newer version under a draft: a setting both changed is marked in the review, until the draft is sent or discarded', () => {
  const newer = another();
  const edited = raw => M.adopt(M.edit(M.edit(M.editState(design()), 'quota.codex.reservePct', raw), 'desks.maxBusyDesks', '6'), newer);
  let r = M.review(edited('20'));
  assert.deepEqual(r.rows.map(row => [row.key, row.before, row.after, row.overlap]), [
    ['desks.maxBusyDesks', `5${NB}desks`, `6${NB}desks`, false],
    ['quota.codex.reservePct', `25${NB}%`, `20${NB}%`, true],
  ]);
  r = M.review(r.s);
  assert.deepEqual(r.rows.map(row => row.overlap), [false, true], 'a second review still says so');
  assert.deepEqual(M.discard(r.s, newer).overlap, []);
  // The same value in both: nothing is left to send for it.
  assert.deepEqual(M.review(edited('25')).rows.map(row => row.key), ['desks.maxBusyDesks']);
  const same = M.review(M.adopt(M.edit(M.editState(design()), 'quota.codex.reservePct', '25'), newer));
  assert.equal(same.error, 'Your draft matches the saved settings.');
  assert.equal(same.s.config, newer); assert.ok(!M.isDirty(same.s));
  // A refused value keeps its message, on the newer version.
  const wrong = M.review(M.adopt(M.edit(M.editState(design()), 'desks.maxBusyDesks', '40'), newer));
  assert.equal(wrong.invalid, 'desks.maxBusyDesks'); assert.equal(wrong.s.config, newer); assert.equal(M.bar(wrong.s).state, 'invalid');
});

test('stale version: the conflict names the version saved meanwhile and keeps the draft to review against it', () => {
  let s = M.confirm(M.review(M.edit(M.editState(design()), 'desks.maxBusyDesks', '6')).s, true);
  s = M.start(s);
  const out = M.sendOutcome(409, { ok: false, error: 'fleet config revision conflict', currentRev: 'fc-000013', action: { outcome: 'failure' } }, M.changes(s));
  assert.deepEqual(out, { ok: false, keys: ['desks.maxBusyDesks'], reason: 'version 13 was saved meanwhile', currentRev: 'fc-000013' });
  s = M.finish(s, out);
  const b = M.bar(s);
  assert.equal(`${b.lead} · ${b.rest}`, 'Not sent · version 13 was saved meanwhile. Your change is kept; review it against version 13.');
  assert.equal(s.draft['desks.maxBusyDesks'], '6', 'the draft is kept');
  assert.ok(!M.canSend(s), 'a new review is needed');
  assert.deepEqual(b.buttons, { discard: true, save: true, review: false, send: false }, 'the review waits until version 13 is read');
  // Version 13 arrives: the same words, and the review opens on it.
  const read = M.adopt(s, another());
  assert.deepEqual(M.bar(read), { ...b, buttons: { ...b.buttons, review: true } });
  const again = M.review(read);
  assert.equal(again.s.config.rev, 'fc-000013'); assert.equal(again.s.outcome, null);
  assert.equal(M.bar(M.confirm(again.s, true)).rest, 'ready to send as version 14');
  // Discard takes the newest saved settings.
  const fresh = M.discard(s, { ...design(), rev: 'fc-000013' });
  assert.equal(fresh.config.rev, 'fc-000013'); assert.ok(!M.isDirty(fresh)); assert.equal(fresh.outcome, null);
  // Other failures. Only a 409 is a revision conflict.
  assert.equal(M.sendOutcome(422, { ok: false, error: 'schema validation failed', errors: ['/desks/keep: contains'] }, []).reason, '/desks/keep: contains');
  assert.deepEqual(M.sendOutcome(500, { ok: false, error: 'fleet config store failed' }, ['cadence.deskWatch']), { ok: false, keys: ['cadence.deskWatch'], reason: 'fleet config store failed' });
  assert.deepEqual(M.sendOutcome(409, { ok: false, error: 'fleet config revision conflict' }, []), { ok: false, keys: [], reason: 'fleet config revision conflict' });
  assert.deepEqual(M.sendOutcome(422, { ok: false, error: 'schema validation failed', currentRev: 'fc-000013' }, []), { ok: false, keys: [], reason: 'schema validation failed' }, 'a version named by another failure is no conflict');
  assert.equal(M.sendOutcome(0, null, []).reason, 'the board server did not answer');
  assert.equal(M.sendOutcome(302, null, []).reason, 'sign-in expired — reload');
  assert.equal(M.sendOutcome(200, { ok: true }, []).ok, false, 'an answer without the written settings is not a success');
});

test('stored, change log unfinished: a 500 naming the new version is written, never "Not sent", never a clean success', () => {
  let s = M.confirm(M.review(M.edit(M.editState(design()), 'cadence.deskWatch', 'desk-watch-two')).s, true);
  s = M.start(s);
  // The server stored version 13, then could not finish its change-log entry.
  const out = M.sendOutcome(500, { ok: false, error: 'fleet config stored but action log finalization failed', currentRev: 'fc-000013' }, M.changes(s));
  assert.deepEqual(out, { ok: false, stored: true, rev: 'fc-000013', keys: ['cadence.deskWatch'], reason: 'the change log could not record it' });
  s = M.finish(s, out);
  const b = M.bar(s);
  assert.deepEqual({ tone: b.tone, state: b.state, text: `${b.lead} · ${b.rest}` },
    { tone: 'warn', state: 'stored', text: 'Sent version 13 · saved to the shared file, but the change log could not record it. The desks’ reload is not confirmed.' });
  assert.ok(!/Not sent/.test(`${b.lead} ${b.rest}`));
  assert.deepEqual(b.buttons, { discard: false, save: false, review: false, send: false }, 'nothing left to send');
  assert.ok(!M.isDirty(s), 'what was written shows as saved');
  assert.equal(s.base['cadence.deskWatch'], 'desk-watch-two');
  // The written version replaces the view when it is read back; an older read in flight never does.
  assert.equal(M.adopt(s, design()), s);
  const written = { ...design(), rev: 'fc-000013', cadence: { ...design().cadence, deskWatch: 'desk-watch-two' } };
  const read = M.adopt(s, written);
  assert.equal(read.config, written); assert.ok(!M.isDirty(read));
  assert.equal(M.bar(read).state, 'stored', 'the outcome stays until the next edit');
  assert.equal(M.bar(M.edit(read, 'cadence.darwin', 'darwin-two')).state, 'dirty');
});

test('review: an invalid field stops at its message; a draft equal to the saved settings has nothing to review', () => {
  const s = M.edit(M.editState(design()), 'cadence.usOpenArm', '9:30');
  const r = M.review(s);
  assert.equal(r.error, 'Earliest US-open start must use 24-hour time like 15:35.');
  assert.equal(r.s.reviewed, null);
  const same = M.review(M.edit(M.editState(design()), 'desks.maxBusyDesks', ' 5 '));
  assert.equal(same.error, 'Your draft matches the saved settings.');
  assert.ok(!M.isDirty(same.s));
});

test('JOED-208 review: every refused field keeps its own error, and the edit bar the next one, until it is fixed', () => {
  let s = M.editState(design());
  s = M.edit(s, 'cadence.usOpenArm', '9:30');
  s = M.edit(s, 'desks.maxBusyDesks', '40');
  s = M.edit(s, 'amy.routines.close', 'Close of day recap');
  assert.deepEqual(s.errors, {}, 'typing alone never shows an error');
  assert.equal(M.bar(s).state, 'dirty');
  const r = M.review(s);
  assert.equal(r.invalid, 'desks.maxBusyDesks', 'the first in page order, not in typing order');
  assert.equal(r.error, 'Busy desks at once must be from 1 to 32.');
  assert.deepEqual(r.rows, []);
  assert.equal(r.s.reviewed, null);
  assert.deepEqual(r.s.draft, s.draft, 'the draft is kept as typed');
  assert.deepEqual(r.s.errors, {
    'desks.maxBusyDesks': { message: 'Busy desks at once must be from 1 to 32.', at: null },
    'cadence.usOpenArm': { message: 'Earliest US-open start must use 24-hour time like 15:35.', at: null },
  });
  s = r.s;
  const text = x => { const b = M.bar(x); return `${b.state}/${b.tone}: ${b.lead} · ${b.rest}`; };
  assert.equal(text(s), 'invalid/bad: 2 settings need fixing · Busy desks at once must be from 1 to 32.');
  assert.deepEqual(M.bar(s).buttons, { discard: true, save: true, review: true, send: false });
  // Another field's edit leaves them; a refused field's error follows its value.
  s = M.edit(s, 'amy.routines.review', 'Desk review two');
  assert.equal(Object.keys(s.errors).length, 2);
  s = M.edit(s, 'desks.maxBusyDesks', '');
  assert.equal(text(s), 'invalid/bad: 2 settings need fixing · Busy desks at once must be a whole number.');
  s = M.edit(s, 'desks.maxBusyDesks', '8');
  assert.equal(text(s), 'invalid/bad: 1 setting needs fixing · Earliest US-open start must use 24-hour time like 15:35.');
  // The saved value again, a valid value, Discard and newly saved settings all end it.
  assert.deepEqual(M.edit(s, 'cadence.usOpenArm', '15:35').errors, {});
  assert.deepEqual(M.discard(s, design()).errors, {});
  s = M.edit(s, 'cadence.usOpenArm', '15:40');
  assert.deepEqual(s.errors, {});
  assert.equal(text(s), 'dirty/warn: 4 changes in your draft · not saved in this browser; review before you send');
  const ok = M.review(s);
  assert.equal(ok.error, null); assert.equal(ok.rows.length, 4);
  assert.ok(M.canSend(M.confirm(ok.s, true)));
  // A failed read still leads the bar; the field keeps its error.
  const refused = M.review(M.edit(M.editState(design()), 'desks.maxBusyDesks', '40')).s;
  const outage = M.adopt(refused, design(), 'refresh_failed');
  assert.equal(M.bar(outage).state, 'last-good');
  assert.ok(outage.errors['desks.maxBusyDesks']);
});

test('JOED-208 review: a wake window’s error names the window and the control that fixes it', () => {
  const at = change => {
    const ws = design().cadence.wakeWindows;
    change(ws[1]);
    return M.review(M.edit(M.editState(design()), 'cadence.wakeWindows', JSON.stringify(ws))).s.errors['cadence.wakeWindows'];
  };
  assert.deepEqual(at(w => { w.id = 'EU'; }), { message: 'Wake window 2 needs a lowercase name, for example us-session.', at: { window: 1, part: 'id' } });
  assert.deepEqual(at(w => { w.days = []; }), { message: 'Wake window 2 needs at least one day.', at: { window: 1, part: 'days' } });
  assert.deepEqual(at(w => { w.from = '8:55'; }).at, { window: 1, part: 'from' });
  assert.deepEqual(at(w => { w.until = '24:00'; }).at, { window: 1, part: 'until' });
  assert.deepEqual(at(w => { w.desks = []; }), { message: 'Wake window 2 needs at least one desk.', at: { window: 1, part: 'desks' } });
});

test('JOED-208 rendered Settings: a refused review marks, describes and focuses the field, without a toast, until it is fixed', async () => {
  const realDocument = globalThis.document, realMatchMedia = globalThis.matchMedia;
  let focused = null, scrolled = null;
  const doc = editorDocument('', el => {
    el.focus = () => { focused = el; }; el.scrollIntoView = options => { scrolled = [el, options.block]; };
    return el;
  });
  globalThis.document = doc;
  globalThis.matchMedia = () => ({ matches: false });
  let page;
  try {
    page = await builders('settings.js', ['buildSkeleton', 'update', 'review'], 'joed-208');
    const { addTerms } = await import('../public/joe/ui.js');
    addTerms(M.FIELD_TERMS);
    page.buildSkeleton();
    const config = design();
    page.renderSettings({ feeds: { 'fleet-config': { value: config, reason: null } }, states: {}, now: valid.data.receivedAt });
    const $ = selector => doc.querySelector(selector);
    const busy = () => $('#f-desks-maxBusyDesks'), error = key => $(`[data-error="${key}"]`);
    const ids = el => (el.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
    assert.ok(doc.querySelectorAll('[data-error]').every(el => el.hidden), 'nothing is marked before a review');
    let draft = M.edit(M.edit(M.editState(config), 'desks.maxBusyDesks', '40'), 'cadence.usOpenArm', '9:30');
    page.update(draft);
    assert.equal(error('desks.maxBusyDesks').hidden, true, 'typing alone marks nothing');
    page.review({});
    assert.equal(error('desks.maxBusyDesks').hidden, false);
    assert.equal(error('desks.maxBusyDesks').textContent, 'Busy desks at once must be from 1 to 32.');
    assert.equal(error('cadence.usOpenArm').textContent, 'Earliest US-open start must use 24-hour time like 15:35.');
    assert.equal(doc.querySelectorAll('[data-error]').filter(el => !el.hidden).length, 2);
    for (const key of ['desks-maxBusyDesks', 'cadence-usOpenArm']) {
      assert.equal($(`#f-${key}`).getAttribute('aria-invalid'), 'true');
      assert.deepEqual(ids($(`#f-${key}`)), [`f-${key}-error`, `f-${key}-saved`], 'the error, then the saved value');
    }
    assert.equal(focused.id, 'f-desks-maxBusyDesks');
    assert.deepEqual([scrolled[0].id, scrolled[1]], ['f-desks-maxBusyDesks', 'center']);
    assert.equal($('#editNote').dataset.state, 'invalid');
    assert.equal($('#editNote').textContent, '2 settings need fixing · Busy desks at once must be from 1 to 32.');
    assert.equal($('#toast').classList.contains('on'), false, 'the message does not leave on a timer');
    // Fixing the first clears only its marks.
    draft = M.edit(M.review(draft).s, 'desks.maxBusyDesks', '8');
    page.update(draft);
    assert.equal(error('desks.maxBusyDesks').hidden, true);
    assert.equal(busy().getAttribute('aria-invalid'), null);
    assert.deepEqual(ids(busy()), ['f-desks-maxBusyDesks-saved']);
    assert.equal($('#f-cadence-usOpenArm').getAttribute('aria-invalid'), 'true');
    assert.match($('#editNote').textContent, /^1 setting needs fixing · Earliest US-open start/);
    // A wake window without days: its first day button, not the whole group.
    const ws = design().cadence.wakeWindows;
    ws[1].days = [];
    draft = M.edit(M.edit(draft, 'cadence.usOpenArm', '15:40'), 'cadence.wakeWindows', JSON.stringify(ws));
    page.update(draft);
    page.review({});
    assert.equal(focused.dataset.wday, '1');
    assert.equal(focused.dataset.d, 'mon');
    assert.deepEqual(ids(focused), ['f-cadence-wakeWindows-error']);
    assert.equal(focused.getAttribute('aria-invalid'), null, 'a button has no invalid state');
    assert.deepEqual(ids($('#f-cadence-wakeWindows')), ['f-cadence-wakeWindows-saved']);
    assert.equal(error('cadence.wakeWindows').textContent, 'Wake window 2 needs at least one day.');
    // Discard forgets every error.
    page.update(M.discard(draft, config));
    assert.ok(doc.querySelectorAll('[data-error]').every(el => el.hidden));
    assert.equal(doc.querySelectorAll('[aria-describedby]').some(el => ids(el).some(id => id.startsWith('f-') && id.endsWith('-error'))), false);
    assert.equal($('#editNote').dataset.state, 'clean');
  } finally {
    clearTimeout(page?.toast.timer);
    if (realMatchMedia === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = realMatchMedia;
    if (realDocument === undefined) delete globalThis.document; else globalThis.document = realDocument;
  }
});

// The real page and the real click handler: a link in the section list, and a
// link from another screen (app.js calls showSection), must bring focus along.
for (const [screen, nav, ids] of [['settings', 'setNav', SETTINGS_SECTION_IDS], ['system', 'systemNav', SYSTEM_SECTION_IDS]]) test(`${screen} section links move focus and the highlight follows scrolling and resize`, async () => {
  const names = ['document', 'matchMedia', 'fetch', 'setInterval', 'addEventListener', 'requestAnimationFrame', 'innerHeight', 'scrollY'];
  const before = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const doc = settingsDocument(indexHtml);
  const proto = Object.getPrototypeOf(doc), listeners = new Map(), calls = [];
  let spacing = 300, frame;
  const starts = new Map();
  const top = id => starts.get(id) ?? 150 + ids.indexOf(id) * spacing;
  const added = { focus(options) { doc.activeElement = this; calls.push(['focus', this.id, options]); },
    scrollIntoView(options) {
      globalThis.scrollY = Math.min(top(this.id) - 74, doc.documentElement.scrollHeight - innerHeight);
      calls.push(['scroll', this.id, options]);
    },
    addEventListener(type, fn) { const key = `${this.id}:${type}`; listeners.set(key, [...(listeners.get(key) ?? []), fn]); } };
  Object.assign(proto, added);
  doc.documentElement = { dataset: {}, get scrollHeight() { return 220 + ids.length * spacing; } };
  doc.querySelector('header.top').clientHeight = 58;
  doc.body = { dataset: { screen } };
  Object.assign(globalThis, { document: doc, matchMedia: () => ({ matches: false }), fetch: async () => { throw new Error('offline'); },
    setInterval: () => 0, addEventListener: (type, fn) => listeners.set(type, fn),
    requestAnimationFrame: fn => { frame = fn; return 1; }, innerHeight: 900, scrollY: 0 });
  try {
    const page = await builders('settings.js', ['buildSkeleton'], `section-focus-${screen}`);
    page.initSettings({ feed: {}, tips: { hide() {} }, schedule() {} });
    for (const id of ids) doc.getElementById(id).getBoundingClientRect = () => ({ top: top(id) - scrollY });
    await (await import('../public/joe/board-settings.js')).refreshBoardSettings();
    page.renderSettings({ feeds: { 'fleet-config': { value: design(), reason: null } }, states: {}, now: valid.data.receivedAt });
    const links = doc.querySelectorAll(`#${nav} a`);
    const marked = id => {
      assert.deepEqual(links.filter(a => a.classList.contains('on')).map(a => a.dataset.sec), [id]);
      assert.deepEqual(links.filter(a => a.getAttribute('aria-current') === 'true').map(a => a.dataset.sec), [id]);
    };
    const fire = type => { frame = null; listeners.get(type)(); frame(); };
    marked(ids[0]);
    assert.equal(links.length, ids.length);
    assert.deepEqual(fleetSettingsControls(doc.querySelector('#scr-system')), []);
    const tabbable = () => doc.querySelector(`#scr-${screen}`).querySelectorAll('*').filter(el => ['a', 'button', 'input', 'h2'].includes(el.tagName));
    for (const link of links) {
      const id = link.dataset.sec, section = doc.querySelector(`#${id}`);
      link.focus(); calls.length = 0;
      let prevented = false;
      for (const fn of listeners.get(`${nav}:click`)) fn({ target: link, preventDefault: () => { prevented = true; } });
      const heading = doc.activeElement;
      assert.equal(prevented, true);
      assert.equal(heading.id, section.getAttribute('aria-labelledby'), `${id}: its heading has focus`);
      assert.equal(heading.getAttribute('tabindex'), '-1', `${id}: the heading takes focus but is no Tab stop`);
      // Scrolled once, to the section; focus never scrolls the page again.
      assert.deepEqual(calls, [['scroll', id, { block: 'start' }], ['focus', heading.id, { preventScroll: true }]]);
      fire('scroll');
      marked(id);
      // What follows the heading in the page is its own section's, never the list.
      const order = tabbable(), next = order[order.indexOf(heading) + 1];
      if (section.querySelectorAll('button, input, a').length) assert.ok(section.contains(next), `${id}: the next stop is in the section`);
    }
    const [anchor, target] = screen === 'settings' ? ['set-account', 'h-account'] : ['set-source', 'h-src'];
    page.showSection(anchor);
    assert.equal(doc.activeElement.id, target);
    page.showSection('set-nothing');
    assert.equal(doc.activeElement.id, target, 'an unknown section moves nothing');
    // A scroll can happen without any wheel, key or touch event. Even if the
    // selected heading stays visible, the one at the header must take over.
    page.showSection(ids[2]);
    marked(ids[2]);
    globalThis.scrollY = top(ids[1]) - 74;
    fire('scroll');
    marked(ids[1]);
    globalThis.scrollY = top(ids[2]) - 100;
    fire('scroll');
    marked(ids[2]);
    spacing = 450;
    fire('resize');
    marked(ids[1]);
    globalThis.scrollY = doc.documentElement.scrollHeight - innerHeight;
    fire('scroll');
    marked(ids.at(-1));
    if (screen === 'settings') {
      // A short Account start followed by a much longer Desk limits.
      starts.set('set-account', 600);
      starts.set('set-desks', 820);
      starts.set('set-quota', 1420);
      for (const height of [1000, 768]) {
        globalThis.innerHeight = height;
        page.showSection('set-mode');
        marked('set-mode');
        // Account start is closer to the header but its heading is offscreen.
        globalThis.scrollY = top('set-desks') - 185;
        fire('scroll');
        marked('set-desks');
        // AI capacity is closer now, but still well down the page.
        globalThis.scrollY = top('set-quota') - 320;
        fire('scroll');
        marked('set-desks');
        globalThis.scrollY = top('set-quota') - 74;
        fire('scroll');
        marked('set-quota');
      }
    }
  } finally {
    for (const name of Object.keys(added)) delete proto[name];
    for (const [name, descriptor] of before) if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  }
  // The ring is the page's own: no rule may hide it on a section's heading.
  assert.match(css, /^:focus-visible \{ outline: 2px solid var\(--focus\);/m);
  assert.doesNotMatch(css, /\.(?:sec-head|mode-panel) h2:focus(?:-visible)?[^{]*\{[^}]*outline: none/);
});

test('load states: loading and unavailable disable every button', () => {
  const none = M.editState();
  assert.deepEqual(M.bar(none), { tone: 'none', state: 'loading', lead: 'Loading the fleet settings', rest: '', buttons: { discard: false, save: false, review: false, send: false } });
  const failed = M.bar(none, { failed: true });
  assert.equal(failed.state, 'unavailable'); assert.equal(failed.rest, 'values are hidden and editing is disabled. Reopen Settings to retry.');
  assert.equal(M.edit(none, 'desks.maxBusyDesks', '6'), none, 'nothing to edit before the settings arrive');
});

test('JOED-117 warm refresh failure: last-good settings keep the draft but cannot be reviewed or sent', () => {
  const config = design();
  for (const [reason, words] of [['refresh_failed', 'refresh failed'], ['auth_required', 'sign-in required'], ['contract_invalid', 'contract invalid']]) {
    let s = M.adopt(M.editState(), config);
    const clean = M.adopt(s, config, reason);
    assert.equal(M.bar(clean).state, 'last-good');
    assert.match(M.bar(clean).lead, /last good/i);
    assert.doesNotMatch(M.bar(clean).rest, /is current/);
    assert.ok(M.bar(clean).rest.includes(words));
    s = M.confirm(M.review(M.edit(s, 'desks.maxBusyDesks', '6')).s, true);
    assert.ok(M.canSend(s));
    const failed = M.adopt(s, config, reason);
    assert.equal(failed.readReason, reason);
    assert.equal(failed.readAvailable, false);
    assert.deepEqual(failed.draft, s.draft);
    assert.equal(failed.config, config);
    assert.equal(M.canSend(failed), false);
    assert.deepEqual(M.bar(failed).buttons, { discard: true, save: true, review: false, send: false });
    assert.equal(M.review(failed).rows.length, 0);
    assert.equal(M.canSend(M.confirm(failed, true)), false);
    const duringWrite = M.adopt(M.start(s), config, reason);
    const finished = M.finish(duringWrite, { ok: true, config, keys: M.changes(s) });
    assert.equal(finished.readAvailable, false, 'a completed write cannot erase a failed refresh');
    assert.equal(M.bar(finished).state, 'last-good');
    const discarded = M.discard(failed, config);
    assert.equal(M.bar(discarded).state, 'last-good', 'discard cannot revalidate the read');
    const recovered = M.adopt(failed, config);
    assert.equal(recovered.readAvailable, true);
    assert.deepEqual(recovered.draft, s.draft);
    assert.equal(M.canSend(recovered), false, 'recovery requires a new review');
    assert.ok(M.canSend(M.confirm(M.review(recovered).s, true)));
  }
});

test('JOED-117 fleet transport: same-revision 304 clears feed rejection without proving sign-in or freshening the receipt', async t => {
  t.mock.method(performance, 'now', () => 0);
  const { createFeed } = await import('../public/joe/feed.js');
  const realFetch = globalThis.fetch;
  const config = design(), tag = `"${config.rev}"`, receipt = valid.data.receivedAt;
  const body = JSON.stringify(config);
  const later = new Date(Date.parse(receipt) + 60000).toISOString();
  let answer, requestedTag;
  const notifications = [];
  globalThis.fetch = async (_url, init) => { requestedTag = init.headers?.['If-None-Match']; return answer(); };
  try {
    for (const status of [503, 401, 0]) {
      const feed = createFeed(key => notifications.push(key));
      t.after(() => feed.stop());
      answer = () => new Response(body, { headers: { ETag: tag, 'X-Joe-Server-Now': receipt, 'X-Joe-Received-At': receipt } });
      await feed.refreshFleet();
      let saved = feed.feeds['fleet-config'].value;
      answer = () => { if (!status) throw new TypeError('offline'); return new Response('{}', { status }); };
      await feed.refreshFleet();
      assert.equal(feed.feeds['fleet-config'].reason, status === 401 ? null : 'refresh_failed');
      const frozen = status === 401 ? feed.select() : null;
      answer = () => new Response(null, { status: 304, headers: { ETag: tag, 'X-Joe-Server-Now': later, 'X-Joe-Received-At': later } });
      const before = notifications.length;
      await feed.refreshFleet();
      if (status === 401) {
        assert.equal(feed.signedOut(), true, '304 has no validated body and cannot prove a new sign-in');
        assert.equal(notifications.length, before, 'no recovery notification without authentication evidence');
        answer = () => new Response(body, { headers: {
          ETag: tag, 'X-Joe-Server-Now': later, 'X-Joe-Received-At': receipt,
        } });
        await feed.refreshFleet();
        assert.equal(feed.signedOut(), true, 'a validated 200 cannot reopen this document; the probe must reload it');
        assert.equal(feed.feeds['fleet-config'].value, saved);
        assert.equal(feed.feeds['fleet-config'].receivedAt, receipt);
        assert.equal(feed.select(), frozen, 'valid bodies and later HTTP clocks cannot alter the frozen selection');
        assert.deepEqual(notifications.slice(before), [], 'no in-place recovery notification or fleet update');
        continue;
      }
      assert.equal(requestedTag, tag);
      assert.equal(feed.feeds['fleet-config'].reason, null);
      assert.equal(feed.feeds['fleet-config'].value, saved);
      assert.equal(feed.feeds['fleet-config'].receivedAt, receipt);
      const { states } = feed.select();
      assert.equal(states['fleet-config'].state, 'stale', 'revalidation does not reset receipt age');
      assert.equal(states['fleet-config'].ageSeconds, 60);
      assert.deepEqual(notifications.slice(before), ['fleet'], 'normal revalidation redraws only Fleet');
      assert.equal(states.session, undefined, 'normal revalidation leaves the signed-in session live');
      answer = () => new Response(null, { status: 304, headers: { ETag: '"unrelated"' } });
      await feed.refreshFleet();
      assert.equal(feed.feeds['fleet-config'].reason, 'refresh_failed', 'an unrelated 304 cannot validate the saved value');
      answer = () => new Response(JSON.stringify({ ...config, mode: 'live' }), {
        headers: { ETag: '"invalid"', 'X-Joe-Received-At': later },
      });
      await feed.refreshFleet();
      assert.equal(feed.feeds['fleet-config'].reason, 'contract_invalid');
      answer = () => new Response(null, { status: 304, headers: { ETag: tag } });
      await feed.refreshFleet();
      assert.equal(requestedTag, tag, 'a rejected 200 cannot replace the validated conditional tag');
      assert.equal(feed.feeds['fleet-config'].reason, null);
      assert.equal(feed.feeds['fleet-config'].value, saved);
      assert.equal(feed.feeds['fleet-config'].receivedAt, receipt);
    }
    const cold = createFeed(() => {});
    t.after(() => cold.stop());
    answer = () => new Response(null, { status: 304, headers: { ETag: tag } });
    await cold.refreshFleet();
    assert.equal(cold.feeds['fleet-config'].value, null);
    assert.equal(cold.feeds['fleet-config'].reason, 'refresh_failed');
  } finally { globalThis.fetch = realFetch; }
});

test('JOED-117 send outcomes precede the last-good note, with review and send blocked throughout the outage', () => {
  const config = design();
  const reviewed = M.confirm(M.review(M.edit(M.editState(config), 'desks.maxBusyDesks', '6')).s, true);
  const written = withNextFleetRevision(M.buildCandidate(config, reviewed.base, reviewed.draft), config.rev);
  for (const result of [
    { ok: false, reason: 'fleet config unavailable', keys: M.changes(reviewed) },
    { ok: true, config: written, keys: M.changes(reviewed) },
    { ok: false, stored: true, rev: written.rev, reason: 'the change log could not record it', keys: M.changes(reviewed) },
  ]) {
    const expected = M.bar(M.finish(M.start(reviewed), result));
    for (const reason of ['refresh_failed', 'auth_required', 'contract_invalid']) {
      // A read can fail either during the write or after its answer arrives.
      for (const duringWrite of [true, false]) {
        const s = duringWrite
          ? M.finish(M.adopt(M.start(reviewed), config, reason), result)
          : M.adopt(M.finish(M.start(reviewed), result), config, reason);
        const b = M.bar(s);
        assert.equal(b.state, 'last-good');
        assert.equal(b.lead, expected.lead);
        assert.equal(b.rest, `${expected.rest} Fleet settings unavailable · showing last good.`);
        assert.equal(b.tone, result.ok || result.stored ? 'warn' : 'bad');
        assert.deepEqual(b.buttons, { discard: !result.ok && !result.stored, save: !result.ok && !result.stored, review: false, send: false });
        assert.equal(M.canSend(s), false);
        const recovered = M.bar(M.adopt(s, result.ok ? written : config));
        assert.equal(recovered.state, expected.state);
        assert.equal(recovered.rest, expected.rest);
      }
    }
  }
});

test('JOED-117 fleet transport: healthy matching 304s preserve the feed object and emit no redraw', async () => {
  const { createFeed } = await import('../public/joe/feed.js');
  const realFetch = globalThis.fetch;
  const config = design(), tag = `"${config.rev}"`, receipt = valid.data.receivedAt;
  const notifications = [];
  const feed = createFeed(key => notifications.push(key));
  try {
    globalThis.fetch = async () => new Response(JSON.stringify(config), { headers: { ETag: tag, 'X-Joe-Server-Now': receipt, 'X-Joe-Received-At': receipt } });
    await feed.refreshFleet();
    const saved = feed.feeds['fleet-config'];
    assert.equal(saved.reason, null);
    notifications.length = 0;
    globalThis.fetch = async (_url, init) => {
      assert.equal(init.headers['If-None-Match'], tag);
      return new Response(null, { status: 304, headers: { ETag: tag } });
    };
    for (let poll = 0; poll < 3; poll++) {
      await feed.refreshFleet();
      assert.equal(feed.feeds['fleet-config'], saved);
      assert.equal(feed.feeds['fleet-config'].receivedAt, receipt);
    }
    assert.deepEqual(notifications, []);
  } finally { feed.stop(); globalThis.fetch = realFetch; }
});

test('JOED-117 rendered Settings: failed reads label last-good values and a newer revision labels an unsent draft base replaced', async () => {
  const realDocument = globalThis.document;
  // Only the DOM operations used by the real render/update path; no browser.
  const decorated = new WeakSet();
  const decorate = el => {
    if (!el || decorated.has(el)) return el;
    decorated.add(el);
    el.disabled = el.getAttribute('disabled') !== null;
    el.removeAttribute = key => { delete el.attributes[key]; };
    if (el.tagName === 'dialog') el.close = () => el.removeAttribute('open');
    return el;
  };
  const doc = editorDocument('<dialog id="diffDlg" open><input id="diffReviewed" type="checkbox"></dialog>', decorate);
  globalThis.document = doc;
  let page;
  try {
    page = await builders('settings.js', ['buildSkeleton', 'update', 'confirmReview']);
    const { addTerms } = await import('../public/joe/ui.js');
    addTerms(M.FIELD_TERMS);
    page.buildSkeleton();
    const config = design();
    config.desks.stage0.capEur = 1.001;
    const ctx = { feeds: { 'fleet-config': { value: config, reason: null } }, states: {}, now: valid.data.receivedAt };
    const renderBoth = () => {
      page.renderSettings(ctx, 'system');
      page.renderSettings(ctx, 'settings');
    };
    renderBoth();
    assert.match(doc.querySelector('#editNote').textContent, /version 12 is current/);
    assert.match(doc.querySelector('#srcFacts').textContent, /StateCurrent · stays current until replaced/);
    assert.equal(doc.querySelector('[data-row="desks.stage0.capEur"] .phone-only').textContent, `€${NB}1,001`);
    let draft = M.edit(M.editState(config), 'desks.stage0.capEur', '1.002');
    draft = M.confirm(M.review(draft).s, true);
    page.update(draft);
    assert.equal(doc.querySelector('#sendBtn').disabled, false);
    ctx.feeds['fleet-config'].reason = 'refresh_failed';
    renderBoth();
    assert.equal(doc.querySelector('#editNote').dataset.state, 'last-good');
    assert.match(doc.querySelector('#editNote').textContent, /showing last good.*refresh failed/);
    assert.match(doc.querySelector('#setSub').textContent, /unavailable · last good version 12/);
    assert.match(doc.querySelector('#srcFacts').textContent, /StateUnavailable · showing last good/);
    assert.match(doc.querySelector('#srcFacts').textContent, /Last good version/);
    assert.equal(doc.querySelector('[data-saved="desks.stage0.capEur"]').textContent, `Last good: €${NB}1,001`);
    assert.equal(page.settingsState().draft['desks.stage0.capEur'], '1.002');
    assert.equal(doc.querySelector('#sendBtn').disabled, true);
    assert.equal(doc.querySelector('#reviewBtn').disabled, true);
    doc.querySelector('#diffReviewed').checked = true;
    const beforeConfirm = page.settingsState();
    page.confirmReview();
    assert.deepEqual(page.settingsState(), beforeConfirm, 'outage confirmation keeps the draft unconfirmed');
    assert.equal(doc.querySelector('#diffDlg').getAttribute('open'), null, 'close the invalidated review so the toast is visible above its former backdrop');
    assert.equal(doc.querySelector('#toast').textContent, 'The current fleet settings could not be checked. Reopen Settings to retry; your draft is kept.');
    assert.ok(doc.querySelector('#toast').classList.contains('on'));
    ctx.feeds['fleet-config'].reason = null;
    renderBoth();
    assert.equal(doc.querySelector('#editNote').dataset.state, 'dirty');
    assert.equal(doc.querySelector('#reviewBtn').disabled, false);
    assert.equal(doc.querySelector('#sendBtn').disabled, true, 'a new review is still required');
    assert.equal(doc.querySelector('[data-saved="desks.stage0.capEur"]').textContent, `Saved: €${NB}1,001`);
    const newer = structuredClone(config);
    newer.rev = 'fc-000013';
    newer.updatedAt = '2026-10-10T18:12:44.000Z';
    ctx.feeds['fleet-config'].value = newer;
    renderBoth();
    assert.equal(page.settingsState().config.rev, 'fc-000012', 'the unsent draft keeps its base revision');
    assert.equal(page.settingsState().draft['desks.stage0.capEur'], '1.002');
    assert.match(doc.querySelector('#srcFacts').textContent, /StateReplaced · version 13 is now saved/);
    assert.doesNotMatch(doc.querySelector('#srcFacts').textContent, /StateCurrent/);
    assert.equal(doc.querySelector('#editNote').dataset.state, 'outdated');
    assert.equal(doc.querySelector('#editNote').textContent, 'Version 13 was saved meanwhile · your change is kept; review it against version 13');
    assert.equal(doc.querySelector('#sendBtn').disabled, true);
  } finally {
    clearTimeout(page?.toast.timer);
    if (realDocument === undefined) delete globalThis.document; else globalThis.document = realDocument;
  }
});

test('rendered Settings: a draft under a newer version is reviewed against it, says what both changed, and survives a version saved during the review', async () => {
  const realDocument = globalThis.document, realMatchMedia = globalThis.matchMedia;
  const doc = editorDocument('<dialog id="diffDlg"><h2 tabindex="-1"></h2><span id="diffBase"></span><ul id="diffList"></ul><input id="diffReviewed" type="checkbox"><button id="diffConfirm"></button></dialog>', el => {
    el.focus = () => {}; el.scrollIntoView = () => {};
    if (el.tagName === 'dialog') { el.showModal = () => { el.open = true; }; el.close = () => { el.open = false; }; }
    return el;
  });
  doc.querySelector('#diffDlg h2').focus = () => {};
  for (const button of doc.querySelectorAll('button')) button.disabled = true; // as index.html has them
  globalThis.document = doc;
  globalThis.matchMedia = () => ({ matches: false });
  let page;
  try {
    page = await builders('settings.js', ['buildSkeleton', 'update', 'review', 'confirmReview'], 'newer-version');
    const { addTerms } = await import('../public/joe/ui.js');
    addTerms(M.FIELD_TERMS);
    page.buildSkeleton();
    const $ = selector => doc.querySelector(selector), config = design();
    const ctx = { feeds: { 'fleet-config': { value: config, reason: null } }, states: {}, now: valid.data.receivedAt };
    page.renderSettings(ctx);
    page.update(M.edit(M.edit(M.editState(config), 'quota.codex.reservePct', '20'), 'desks.maxBusyDesks', '6'));
    ctx.feeds['fleet-config'].value = another();
    page.renderSettings(ctx);
    assert.equal($('#f-cadence-deskWatch').getAttribute('value'), 'desk-watch', 'nothing moves before the review');
    page.review({ pointerType: 'mouse' });
    assert.equal($('#diffDlg').open, true);
    assert.equal($('#diffBase').textContent, 'Version 13');
    const rows = doc.querySelectorAll('#diffList li').map(li => li.textContent.replace(/\s+/g, ' ').trim());
    assert.deepEqual(rows, ['Busy desks at once desks.maxBusyDesks Before: 5 desksAfter: 6 desks',
      'Codex capacity kept free quota.codex.reservePct Before: 25 %After: 20 % Another save changed this too. Sending replaces that value with yours.']);
    assert.equal($('#f-cadence-deskWatch').getAttribute('value'), 'desk-watch-two', 'the fields show version 13');
    assert.equal($('#f-desks-maxBusyDesks').getAttribute('value'), '6', 'with the reader’s changes');
    assert.equal($('[data-saved="quota.codex.reservePct"]').textContent, `Saved: 25${NB}%`);
    // Version 14 is saved while the dialog is open: its Before values are no longer true.
    ctx.feeds['fleet-config'].value = another(c => { c.rev = 'fc-000014'; });
    page.renderSettings(ctx);
    $('#diffReviewed').checked = true;
    page.confirmReview();
    assert.equal($('#diffDlg').open, false);
    assert.equal($('#toast').textContent, 'Version 14 was saved while you were reviewing. Your draft is kept; review it again.');
    assert.equal($('#sendBtn').disabled, true);
    assert.match($('#editNote').textContent, /^Version 14 was saved meanwhile · your 2 changes are kept/);
    page.review({ pointerType: 'mouse' });
    $('#diffReviewed').checked = true;
    page.confirmReview();
    assert.equal($('#editNote').textContent, '2 changes reviewed · ready to send as version 15');
    assert.equal($('#sendBtn').disabled, false);
  } finally {
    clearTimeout(page?.toast.timer);
    if (realMatchMedia === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = realMatchMedia;
    if (realDocument === undefined) delete globalThis.document; else globalThis.document = realDocument;
  }
});

test('JOED-117 cap review and saved displays preserve every normalized accepted digit', () => {
  const field = M.FIELD['desks.stage0.capEur'];
  for (const [before, after, expectedBefore, expectedAfter] of [
    [1.001, '1.0020', '1,001', '1,002'],
    [1000.0000000000001, '1000.0000000000002', '1.000,0000000000001', '1.000,0000000000002'],
    [0.0000001, '0.0000002', '0,0000001', '0,0000002'],
    [0, '0.' + '0'.repeat(323) + '5', '0', '0,' + '0'.repeat(323) + '5'],
  ]) {
    const config = design();
    config.desks.stage0.capEur = before;
    const r = M.review(M.edit(M.editState(config), field.key, after));
    assert.equal(r.error, null);
    assert.equal(r.rows[0].before, `€${NB}${expectedBefore}`);
    assert.equal(r.rows[0].after, `€${NB}${expectedAfter}`);
    assert.notEqual(r.rows[0].before, r.rows[0].after);
    assert.equal(M.savedText(field, String(before)), r.rows[0].before);
    assert.equal(M.display(field, r.s.draft[field.key]), r.rows[0].after, 'phone and review use the same complete value');
    const candidate = M.buildCandidate(config, r.s.base, r.s.draft);
    assert.ok(validateContract('fleet-config', candidate).ok);
    assert.equal(candidate.desks.stage0.capEur, Number(after));
  }
});

test('browser draft: restored for its version or moved to a newer one, and only whole and well shaped; a malformed draft is dropped', () => {
  let s = M.editState(design());
  s = M.edit(s, 'desks.maxBusyDesks', '7');
  const text = M.previewPayload(s);
  assert.deepEqual(JSON.parse(text), { baseRev: 'fc-000012', base: s.base, values: s.draft, overlap: [] });
  const fresh = M.editState(design());
  const back = M.readPreview(text, fresh);
  assert.equal(back.dropped, false); assert.equal(back.s.draft['desks.maxBusyDesks'], '7');
  assert.equal(back.movedFrom, undefined);
  // A newer version was saved since: only the reader's own changes come back, on it.
  const newer = M.editState(another());
  const moved = M.readPreview(text, newer);
  assert.equal(moved.dropped, false); assert.equal(moved.movedFrom, 'fc-000012');
  assert.deepEqual(M.changes(moved.s), ['desks.maxBusyDesks']);
  assert.equal(moved.s.draft['desks.maxBusyDesks'], '7'); assert.equal(moved.s.draft['cadence.deskWatch'], 'desk-watch-two');
  assert.deepEqual(moved.s.overlap, []);
  const both = M.readPreview(M.previewPayload(M.edit(s, 'quota.codex.reservePct', '20')), newer);
  assert.deepEqual(M.review(both.s).rows.map(row => [row.key, row.overlap]), [['desks.maxBusyDesks', false], ['quota.codex.reservePct', true]]);
  // Made on a later version than the saved one (the file was put back): the same rule.
  const back14 = M.readPreview(JSON.stringify({ ...JSON.parse(text), baseRev: 'fc-000014' }), newer);
  assert.equal(back14.movedFrom, 'fc-000014'); assert.deepEqual(M.changes(back14.s), ['desks.maxBusyDesks']);
  // Every change of it is saved already: nothing is left to restore.
  assert.deepEqual(M.readPreview(M.previewPayload(M.edit(M.editState(design()), 'quota.codex.reservePct', '25')), newer), { s: newer, dropped: false });
  assert.deepEqual(M.readPreview(null, fresh), { s: fresh, dropped: false }, 'no draft');
  // An in-progress value of the right shape comes back; Review changes judges it.
  const typing = M.readPreview(JSON.stringify({ baseRev: 'fc-000012', values: { 'cadence.usOpenArm': '9:3', 'cadence.wakeWindows': JSON.stringify([{ id: 'Late Night', days: [], from: '9', until: '', desks: ['j'] }]) } }), fresh);
  assert.equal(typing.dropped, false); assert.equal(typing.s.draft['cadence.usOpenArm'], '9:3');
  assert.equal(M.review(typing.s).error, 'Earliest US-open start must use 24-hour time like 15:35.');
  // Malformed: dropped whole, the saved settings stay.
  const windows = raw => JSON.stringify({ baseRev: 'fc-000012', values: { 'desks.maxBusyDesks': '7', 'cadence.wakeWindows': raw } });
  const w = { id: 'a', days: ['mon'], from: '09:00', until: '17:00', desks: ['j'] };
  const malformed = {
    'not JSON': '{bad',
    'no values': JSON.stringify({ baseRev: 'fc-000012' }),
    'values a list': JSON.stringify({ baseRev: 'fc-000012', values: ['7'] }),
    'no version': JSON.stringify({ values: { 'desks.maxBusyDesks': '7' } }),
    'a version that is none': JSON.stringify({ baseRev: 'twelve', values: { 'desks.maxBusyDesks': '7' } }),
    'overlap not a list': JSON.stringify({ ...JSON.parse(text), overlap: 'desks.maxBusyDesks' }),
    'overlap naming a key that is not editable': JSON.stringify({ ...JSON.parse(text), overlap: ['mode'] }),
    'wake windows null': windows('null'),
    'wake windows an object': windows('{"id":"a"}'),
    'wake windows unreadable': windows('[{'),
    'a window null': windows('[null]'),
    'a window without desks': windows(JSON.stringify([{ ...w, desks: undefined }])),
    'a window with another key': windows(JSON.stringify([{ ...w, extra: 1 }])),
    'a window name not text': windows(JSON.stringify([{ ...w, id: 7 }])),
    'a day not a day': windows(JSON.stringify([{ ...w, days: ['mon', 'someday'] }])),
    'desks not a list': windows(JSON.stringify([{ ...w, desks: 'j' }])),
    'too many windows': windows(JSON.stringify(Array.from({ length: 33 }, () => w))),
    'a number, not text': JSON.stringify({ baseRev: 'fc-000012', values: { 'desks.maxBusyDesks': 7 } }),
    'a control character': JSON.stringify({ baseRev: 'fc-000012', values: { 'desks.maxBusyDesks': '\u0007' } }),
    'the switch off its two values': JSON.stringify({ baseRev: 'fc-000012', values: { 'quota.behavior.amber': 'run_normally' } }),
    'a key that is not editable': JSON.stringify({ baseRev: 'fc-000012', values: { 'desks.maxBusyDesks': '7', mode: 'live' } }),
    'too long': JSON.stringify({ baseRev: 'fc-000012', values: { 'amy.routines.close': 'x'.repeat(1201) } }),
  };
  for (const [why, raw] of Object.entries(malformed)) assert.deepEqual(M.readPreview(raw, fresh), { s: fresh, dropped: true }, why);
  // The shape the page draws: a list of windows, or nothing.
  assert.deepEqual(M.windowsOf(JSON.stringify([w])), [w]);
  assert.equal(M.windowsOf('null'), null);
  assert.equal(M.windowsOf(undefined), null);
});

test('browser draft: a setting both changed stays marked through Save draft and a reload, and through a later version', () => {
  const marks = s => M.review(s).rows.map(row => [row.key, row.before, row.overlap]);
  const reviewed = M.review(M.adopt(M.edit(M.edit(M.editState(design()), 'quota.codex.reservePct', '20'), 'desks.maxBusyDesks', '6'), another())).s;
  const expected = [['desks.maxBusyDesks', `5${NB}desks`, false], ['quota.codex.reservePct', `25${NB}%`, true]];
  assert.deepEqual(marks(reviewed), expected);
  const text = M.previewPayload(reviewed);
  assert.equal(JSON.parse(text).baseRev, 'fc-000013');
  const back = M.readPreview(text, M.editState(another()));
  assert.equal(back.dropped, false); assert.equal(back.movedFrom, undefined);
  assert.deepEqual(marks(back.s), expected, 'the same version');
  assert.deepEqual(marks(M.readPreview(M.previewPayload(back.s), M.editState(another())).s), expected, 'saved and reloaded again');
  // Version 14 leaves Codex alone and changes the busy desks: both are marked now.
  const later = another(c => { c.rev = 'fc-000014'; c.desks.maxBusyDesks = 9; });
  const both = [['desks.maxBusyDesks', `9${NB}desks`, true], ['quota.codex.reservePct', `25${NB}%`, true]];
  assert.deepEqual(marks(M.readPreview(text, M.editState(later)).s), both, 'reloaded on version 14');
  assert.deepEqual(marks(M.adopt(back.s, later)), both, 'version 14 read after the reload');
  // Saved before the review, while version 13 waits: the mark is found on reload.
  const waiting = M.adopt(M.edit(M.editState(design()), 'quota.codex.reservePct', '20'), another());
  assert.deepEqual(marks(M.readPreview(M.previewPayload(waiting), M.editState(another())).s), [expected[1]]);
});

// A draft as release 56 stored it: no record of the values it was made on.
const legacyDraft = (key = 'desks.maxBusyDesks', value = '7') => JSON.stringify({ baseRev: 'fc-000012', values: { ...M.valuesOf(design()), [key]: value } });

test('browser draft of release 56: completed while its version is the saved one, then it moves; on another version it is kept and named', () => {
  const r = M.readPreview(legacyDraft(), M.editState(design()));
  assert.equal(r.migrate, true); assert.equal(r.dropped, false); assert.deepEqual(M.changes(r.s), ['desks.maxBusyDesks']);
  const text = M.previewPayload(r.s);
  assert.deepEqual(JSON.parse(text).base, M.valuesOf(design()));
  assert.equal(M.readPreview(text, M.editState(design())).migrate, undefined, 'completed once');
  const moved = M.readPreview(text, M.editState(another()));
  assert.equal(moved.movedFrom, 'fc-000012');
  assert.deepEqual(M.changes(moved.s), ['desks.maxBusyDesks'], 'only the reader’s change, not version 13’s taken back');
  // Already on version 13: its changes cannot be told from the other save's.
  const late = M.readPreview(legacyDraft(), M.editState(another()));
  assert.equal(late.dropped, false); assert.equal(late.migrate, undefined);
  assert.ok(!M.isDirty(late.s), 'nothing is guessed');
  assert.deepEqual(M.bar(late.s), { tone: 'warn', state: 'stranded', lead: 'Saved draft not shown',
    rest: 'made on version 12 without a record of its changes, so it cannot move to version 13. Kept in this browser until you discard or replace it.',
    buttons: { discard: true, save: false, review: false, send: false } });
  // An edit works as ever; discarding it leaves the stored draft, discarding again does not.
  const edited = M.edit(late.s, 'desks.maxBusyDesks', '8');
  assert.equal(M.bar(edited).state, 'dirty');
  const once = M.discard(edited, another());
  assert.equal(M.bar(once).state, 'stranded');
  assert.equal(M.bar(M.discard(once, another())).state, 'clean');
  // The same when the recorded base is unusable or lacks a value of the draft.
  for (const base of [null, [], { ...M.valuesOf(design()), 'cadence.wakeWindows': 'null' }, { 'cadence.darwin': 'darwin' }]) {
    const raw = JSON.stringify({ ...JSON.parse(legacyDraft()), base });
    assert.deepEqual(M.readPreview(raw, M.editState(another())).s.stranded, { rev: 'fc-000012', at: 'fc-000013' });
    assert.equal(M.readPreview(raw, M.editState(design())).migrate, true);
  }
  // Every value of it is the saved one: nothing is withheld, and the page forgets it.
  const same = M.editState({ ...design(), rev: 'fc-000013' });
  assert.deepEqual(M.readPreview(legacyDraft('desks.maxBusyDesks', '5'), same), { s: same, dropped: false, spent: true });
});

test('a stored draft that is not shown: named in every state of the edit bar, with Discard within reach', () => {
  const NOTE = 'Saved draft from version 12 not shown.';
  const clean = M.readPreview(legacyDraft(), M.editState(another())).s;
  const one = { discard: true, save: false, review: false, send: false };
  const dirty = M.edit(clean, 'cadence.darwin', 'darwin-two'), reviewed = M.confirm(M.review(dirty).s, true), keys = M.changes(reviewed);
  const written = withNextFleetRevision(M.buildCandidate(reviewed.config, reviewed.base, reviewed.draft), reviewed.config.rev);
  const results = {
    sent: { ok: true, config: written, keys },
    stored: { ok: false, stored: true, rev: written.rev, reason: 'the change log could not record it', keys },
  };
  for (const [state, result] of Object.entries(results)) {
    const s = M.finish(M.start(reviewed), result), alone = M.bar({ ...s, stranded: null }), b = M.bar(s);
    assert.equal(b.state, state); assert.equal(b.lead, 'Sent version 14');
    assert.equal(b.rest, `${alone.rest} ${NOTE}`, 'the send’s answer first, then the stored draft');
    assert.deepEqual(b.buttons, one);
    // Read back, or the read fails: still both.
    assert.equal(M.bar(M.adopt(s, written)).rest, b.rest);
    const outage = M.bar(M.adopt(s, s.config, 'refresh_failed'));
    assert.equal(outage.rest, `${alone.rest} Fleet settings unavailable · showing last good. ${NOTE}`);
    assert.deepEqual(outage.buttons, one);
    // Discard then takes only the stored draft. The settings last read may still
    // be version 13: the page keeps what was written and its answer.
    const gone = M.discard(s, another());
    assert.deepEqual(gone, { ...s, stranded: null });
    assert.deepEqual(M.bar(gone), alone);
    assert.equal(alone.buttons.discard, false);
  }
  const failed = M.finish(M.start(reviewed), M.sendOutcome(0, null, keys));
  const states = {
    dirty: [dirty, 'not saved in this browser; review before you send.'],
    reviewed: [reviewed, 'ready to send as version 14.'],
    writing: [M.start(reviewed), ''],
    invalid: [M.review(M.edit(dirty, 'desks.maxBusyDesks', '40')).s, 'Busy desks at once must be from 1 to 32.'],
    outdated: [M.adopt(dirty, another(c => { c.rev = 'fc-000014'; })), 'your change is kept; review it against version 14.'],
    failed: [failed, 'version 13 was not confirmed as written: the board server did not answer.'],
  };
  for (const [state, [s, rest]] of Object.entries(states)) {
    assert.equal(M.bar(s).state, state);
    assert.equal(M.bar(s).rest, `${rest} ${NOTE}`.trim(), state);
    assert.deepEqual(M.bar(s).buttons, M.bar({ ...s, stranded: null }).buttons, `${state}: no button changes`);
  }
  const unread = 'version 13 could not be revalidated: refresh failed.';
  const idle = M.bar(M.adopt(clean, clean.config, 'refresh_failed'));
  assert.equal(idle.state, 'last-good'); assert.equal(idle.rest, `${unread} Reopen Settings to retry. ${NOTE}`); assert.deepEqual(idle.buttons, one);
  assert.equal(M.bar(M.adopt(dirty, clean.config, 'refresh_failed')).rest, `${unread} Your changes are kept; reopen Settings to retry. ${NOTE}`);
});

test('newer version beside another note: a failed send, a refused value and an outage name it too', () => {
  const reviewed = M.confirm(M.review(M.edit(M.editState(design()), 'desks.maxBusyDesks', '6')).s, true);
  const failed = M.finish(M.start(reviewed), M.sendOutcome(0, null, M.changes(reviewed)));
  const alone = 'version 12 was not confirmed as written: the board server did not answer.';
  assert.equal(M.bar(failed).rest, alone);
  const s = M.adopt(failed, another());
  assert.deepEqual(M.bar(s), { tone: 'bad', state: 'failed', lead: 'Not sent', rest: `${alone} Version 13 was saved meanwhile; review your change against it.`,
    buttons: { discard: true, save: true, review: true, send: false } });
  const two = M.finish(M.start(M.confirm(M.review(M.edit(reviewed, 'cadence.darwin', 'darwin-two')).s, true)), M.sendOutcome(500, { ok: false, error: 'fleet config store failed' }, []));
  assert.match(M.bar(M.adopt(two, another())).rest, /store failed\. Version 13 was saved meanwhile; review your 2 changes against it\.$/);
  assert.equal(M.bar(M.adopt(s, another(), 'refresh_failed')).rest, `${alone} Version 13 was saved meanwhile. Fleet settings unavailable · showing last good.`, 'no review is offered during an outage');
  assert.equal(M.bar(M.confirm(M.review(s).s, true)).rest, 'ready to send as version 14');
  const refused = M.adopt(M.review(M.edit(M.editState(design()), 'desks.maxBusyDesks', '40')).s, another());
  assert.equal(M.bar(refused).rest, 'Busy desks at once must be from 1 to 32. Version 13 was saved meanwhile.');
  const outage = M.adopt(M.adopt(M.edit(M.editState(design()), 'desks.maxBusyDesks', '6'), another()), another(), 'refresh_failed');
  assert.match(M.bar(outage).rest, /^version 13, saved meanwhile, could not be revalidated: refresh failed\./);
});

test('rendered Settings: a release 56 draft is stored again complete; one that cannot move is named, and only Discard or Save draft removes it', async () => {
  const real = Object.fromEntries(['document', 'matchMedia', 'localStorage', 'fetch'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const put = (key, value) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const store = new Map();
  put('localStorage', { getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, String(value)); }, removeItem: key => { store.delete(key); } });
  put('matchMedia', () => ({ matches: false }));
  const { addTerms } = await import('../public/joe/ui.js');
  addTerms(M.FIELD_TERMS);
  const pages = [];
  // One load of the page: a fresh document and module, the same browser storage.
  const open = async (config, systemFirst = false) => {
    const doc = editorDocument();
    for (const button of doc.querySelectorAll('button')) button.disabled = true;
    put('document', doc);
    const page = await builders('settings.js', ['buildSkeleton', 'update', 'saveDraft', 'discardDraft', 'send'], `stored-draft-${pages.length}`);
    pages.push(page);
    page.buildSkeleton();
    const ctx = { feeds: { 'fleet-config': { value: config, reason: null } }, states: {}, now: valid.data.receivedAt };
    if (systemFirst) {
      const saved = store.get(key);
      page.renderSettings(ctx, 'system');
      assert.deepEqual(fleetSettingsControls(doc.querySelector('#systemMain')), []);
      assert.equal(store.get(key), saved, 'opening System leaves the saved draft untouched');
      assert.equal(page.settingsState().draft['desks.maxBusyDesks'], '5');
    }
    page.renderSettings(ctx);
    // The page's state accessor names only the version; an edit needs the settings.
    const change = then => page.update(then(M.edit({ ...page.settingsState(), config: ctx.feeds['fleet-config'].value }, 'cadence.darwin', 'darwin-two')));
    return { page, change, read: next => { ctx.feeds['fleet-config'].value = next; page.renderSettings(ctx); }, busy: () => page.settingsState().draft['desks.maxBusyDesks'],
      barShown: () => !doc.querySelector('#editbar').hidden, notice: () => doc.querySelector('#fleetNotice').hidden ? null : doc.querySelector('#fleetNotice').textContent,
      note: () => doc.querySelector('#editNote').textContent, toast: () => doc.querySelector('#toast').textContent, discardOn: () => !doc.querySelector('#discardBtn').disabled };
  };
  const key = M.PREVIEW_KEY, stored = () => JSON.parse(store.get(key)), version14 = another(c => { c.rev = 'fc-000014'; });
  const NOT_SHOWN = v => `Saved draft not shown · made on version 12 without a record of its changes, so it cannot move to version ${v}. Kept in this browser until you discard or replace it.`;
  try {
    // Opened on its own version: completed at once, without Save draft; version 13 then takes it over.
    store.set(key, legacyDraft());
    let p = await open(design(), true);
    assert.ok(p.barShown());
    assert.equal(p.busy(), '7'); assert.deepEqual(stored().base, M.valuesOf(design())); assert.deepEqual(stored().overlap, []);
    p = await open(another());
    assert.equal(p.busy(), '7');
    assert.equal(p.toast(), 'Your saved draft was made on version 12. Its changes are kept on version 13; review them before you send.');
    // First opened on version 13: said, kept, and still kept on version 14 and through another edit's discard.
    store.set(key, legacyDraft());
    p = await open(another());
    assert.equal(p.busy(), '5'); assert.equal(p.note(), NOT_SHOWN(13)); assert.ok(p.discardOn());
    assert.equal(p.toast(), 'Your saved draft is not shown: made on version 12 without a record of its changes, so it cannot move to version 13. It is kept in this browser.');
    p.read(version14);
    assert.equal(p.note(), NOT_SHOWN(14));
    p.change(s => s);
    p.page.discardDraft();
    assert.equal(store.get(key), legacyDraft()); assert.equal(p.note(), NOT_SHOWN(14));
    // Another change sent meanwhile does not take it along.
    p.change(s => M.confirm(M.review(s).s, true));
    const written = { ...structuredClone(version14), rev: 'fc-000015' };
    written.cadence.darwin = 'darwin-two';
    put('fetch', async () => new Response(JSON.stringify({ ok: true, rev: written.rev, config: written, action: { changedKeys: ['cadence.darwin'] } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    await p.page.send();
    assert.equal(p.page.settingsState().config.rev, 'fc-000015', p.toast());
    assert.equal(store.get(key), legacyDraft());
    const SENT = 'Sent version 15 · saved to the shared file. The desks’ reload is not confirmed.', BESIDE = ' Saved draft from version 12 not shown.';
    assert.equal(p.note(), SENT + BESIDE); assert.ok(p.discardOn());
    assert.ok(p.barShown(), 'an unsent older draft still needs Discard'); assert.equal(p.notice(), null);
    p.read(written);
    assert.equal(p.note(), SENT + BESIDE, 'still named once version 15 is read'); assert.ok(p.discardOn());
    p.page.discardDraft();
    assert.equal(store.has(key), false); assert.equal(p.note(), SENT); assert.equal(p.discardOn(), false);
    assert.equal(p.barShown(), false); assert.equal(p.notice(), SENT);
    // Written, but its change-log entry failed: the same, and Discard before
    // version 14 is read does not put version 13's values back.
    store.set(key, legacyDraft());
    p = await open(another());
    p.change(s => M.confirm(M.review(s).s, true));
    put('fetch', async () => new Response(JSON.stringify({ ok: false, currentRev: 'fc-000014' }), { status: 500, headers: { 'Content-Type': 'application/json' } }));
    await p.page.send();
    const STORED = 'Sent version 14 · saved to the shared file, but the change log could not record it. The desks’ reload is not confirmed.';
    assert.equal(store.get(key), legacyDraft()); assert.equal(p.note(), STORED + BESIDE); assert.ok(p.discardOn());
    p.page.discardDraft();
    assert.equal(store.has(key), false); assert.equal(p.note(), STORED); assert.equal(p.discardOn(), false);
    assert.equal(p.barShown(), false); assert.equal(p.notice(), STORED);
    assert.equal(p.page.settingsState().draft['cadence.darwin'], 'darwin-two');
    // Another save brings every value of it: nothing is left to keep, so it goes.
    store.set(key, legacyDraft());
    p = await open(another());
    p.read({ ...design(), rev: 'fc-000014', desks: { ...design().desks, maxBusyDesks: 7 } });
    assert.equal(store.has(key), false); assert.equal(p.note(), 'No changes · version 14 is current');
    store.set(key, legacyDraft());
    // Its own version is the saved one again: it comes back, and is completed.
    p = await open(another());
    p.read(design());
    assert.equal(p.busy(), '7'); assert.deepEqual(stored().base, M.valuesOf(design()));
    // Save draft replaces it, and says so.
    store.set(key, legacyDraft());
    p = await open(another());
    p.change(s => s);
    assert.equal(p.note(), `1 change in your draft · not saved in this browser; review before you send.${BESIDE}`);
    p.page.saveDraft();
    assert.equal(p.toast(), 'Draft saved in this browser for version 13. It replaces the one made on version 12.');
    assert.equal(p.note(), '1 change in your draft · saved in this browser; review before you send', 'replaced: no longer named');
    assert.equal(stored().baseRev, 'fc-000013');
    // Nothing else to discard: Discard removes it.
    store.set(key, legacyDraft());
    p = await open(another());
    p.page.discardDraft();
    assert.equal(store.has(key), false); assert.equal(p.note(), 'No changes · version 13 is current');
  } finally {
    for (const page of pages) clearTimeout(page.toast.timer);
    for (const [name, descriptor] of Object.entries(real)) if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  }
});

test('a draft is called saved only when a reload would bring back exactly the changes on the page', () => {
  const clean = M.editState(design()), one = M.edit(clean, 'desks.maxBusyDesks', '6'), text = M.previewPayload(one);
  const words = (s, stored) => { const b = M.bar(s, { stored }); return `${b.lead} · ${b.rest}`; };
  assert.equal(M.isStored(text, one), true);
  assert.equal(words(one, true), '1 change in your draft · saved in this browser; review before you send');
  assert.equal(words(one, false), '1 change in your draft · not saved in this browser; review before you send');
  assert.deepEqual(M.bar(one, { stored: true }).buttons, M.bar(one).buttons, 'the words change, no button does');
  // Nothing stored, nothing readable, or nothing changed.
  for (const none of [null, '', 'not json', '{}', M.previewPayload(clean)]) assert.equal(M.isStored(none, one), false, String(none));
  assert.equal(M.isStored(text, clean), false, 'no draft, so none is saved');
  // One more change, another value, or one change taken back is a different draft; the same value again is not.
  const two = M.edit(one, 'cadence.darwin', 'darwin-two');
  assert.equal(M.isStored(text, two), false);
  assert.equal(M.isStored(M.previewPayload(two), one), false);
  assert.equal(M.isStored(text, M.edit(one, 'desks.maxBusyDesks', '7')), false);
  assert.equal(M.isStored(text, M.edit(M.edit(one, 'desks.maxBusyDesks', '7'), 'desks.maxBusyDesks', '6')), true);
  // Reviewed, or read beside a newer version: still the stored draft. Moved onto
  // that version too: a reload lays the same changes over it.
  assert.equal(M.isStored(text, M.review(one).s), true);
  const newer = M.adopt(one, another());
  assert.equal(M.isStored(text, newer), true);
  assert.equal(M.isStored(text, M.review(newer).s), true);
  // A release 56 draft returns on its own version only; elsewhere it is kept but not shown.
  const legacy = legacyDraft('desks.maxBusyDesks', '6');
  assert.equal(M.isStored(legacy, one), true);
  assert.equal(M.isStored(legacy, M.edit(M.editState(another()), 'desks.maxBusyDesks', '6')), false);
});

test('rendered Settings: the page says whether the draft is saved, and is not left with an unsaved one without asking', async () => {
  const real = Object.fromEntries(['document', 'matchMedia', 'localStorage'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const put = (key, value) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const store = new Map();
  let refuse = false;
  put('localStorage', { getItem: key => store.get(key) ?? null, removeItem: key => { store.delete(key); },
    setItem: (key, value) => { if (refuse) throw new Error('QuotaExceededError'); store.set(key, String(value)); } });
  put('matchMedia', () => ({ matches: false }));
  const doc = editorDocument();
  put('document', doc);
  // What a reload does: every listener may ask; none listening asks nothing.
  const asks = () => {
    const event = { prevented: false, returnValue: undefined, preventDefault() { this.prevented = true; } };
    for (const fn of leaving) fn(event);
    assert.equal(event.prevented, event.returnValue === true);
    return event.prevented;
  };
  let page;
  try {
    const { addTerms } = await import('../public/joe/ui.js');
    addTerms(M.FIELD_TERMS);
    page = await builders('settings.js', ['buildSkeleton', 'update', 'saveDraft', 'discardDraft'], 'leave-guard');
    page.buildSkeleton();
    const ctx = { feeds: { 'fleet-config': { value: design(), reason: null } }, states: {}, now: valid.data.receivedAt };
    const note = () => doc.querySelector('#editNote').textContent;
    const set = value => page.update(M.edit({ ...page.settingsState(), config: ctx.feeds['fleet-config'].value }, 'desks.maxBusyDesks', value));
    const UNSAVED = '1 change in your draft · not saved in this browser; review before you send';
    const SAVED = '1 change in your draft · saved in this browser; review before you send';
    page.renderSettings(ctx);
    assert.ok(doc.querySelector('#editbar').hidden);
    assert.ok(doc.querySelector('#fleetNotice').hidden);
    assert.equal(leaving.size, 0, 'a page without a draft has no leave listener'); assert.equal(asks(), false);
    set('6');
    assert.equal(note(), UNSAVED); assert.equal(asks(), true);
    page.renderSettings(ctx, 'system');
    page.renderSettings(ctx, 'settings');
    assert.equal(page.settingsState().draft['desks.maxBusyDesks'], '6', 'visiting System preserves unsent changes');
    assert.equal(asks(), true);
    assert.equal(doc.querySelector('#editbar').hidden, false);
    // A browser that refuses the write: not saved, and still said so.
    refuse = true; page.saveDraft(); refuse = false;
    assert.equal(doc.querySelector('#toast').textContent, 'The draft could not be saved in this browser.');
    assert.equal(note(), UNSAVED); assert.equal(asks(), true);
    page.saveDraft();
    assert.equal(note(), SAVED); assert.equal(asks(), false);
    assert.equal(doc.querySelector('#editbar').hidden, false, 'saved locally still needs review and send');
    // Edited again, the stored draft is an older one.
    set('7');
    assert.equal(note(), UNSAVED); assert.equal(asks(), true);
    page.saveDraft();
    assert.equal(note(), SAVED); assert.equal(asks(), false);
    // Another tab discards it: asked at once, said at the next render.
    store.delete(M.PREVIEW_KEY);
    assert.equal(asks(), true);
    page.renderSettings(ctx);
    assert.equal(note(), UNSAVED);
    // Back at the saved value, or discarded: nothing to lose.
    set('5');
    assert.ok(doc.querySelector('#editbar').hidden, 'manual revert');
    assert.equal(leaving.size, 0); assert.equal(asks(), false);
    set('6'); assert.equal(leaving.size, 1);
    page.discardDraft();
    assert.ok(doc.querySelector('#editbar').hidden, 'discard');
    assert.equal(note(), 'No changes · version 12 is current'); assert.equal(leaving.size, 0);
    page.renderSettings({ ...ctx, feeds: { 'fleet-config': { value: null, reason: 'not_received' } } });
    assert.ok(doc.querySelector('#editbar').hidden);
    assert.equal(doc.querySelector('#fleetNotice').hidden, false);
    assert.match(doc.querySelector('#fleetNotice').textContent, /Fleet settings unavailable · showing last good/);
    assert.doesNotMatch(doc.querySelector('#fleetNotice').textContent, /local draft is kept/);
  } finally {
    clearTimeout(page?.toast.timer);
    for (const [name, descriptor] of Object.entries(real)) if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  }
});

test('change log: newest first; outcomes in plain words; malformed logs are refused', () => {
  const entries = [
    { id: 'fa-1-aaaaaaaa', at: '2026-10-09T18:12:44.000Z', actor: 'markus', revBefore: 'fc-000011', revAfter: 'fc-000012', changedKeys: ['desks.maxBusyDesks', 'desks.stage0.capEur'], outcome: 'success', reason: 'propagated' },
    { id: 'fa-2-bbbbbbbb', at: '2026-10-09T18:20:00.000Z', actor: 'markus', revBefore: 'fc-000012', revAfter: 'fc-000012', changedKeys: ['desks.keep'], outcome: 'failure', reason: 'revision_conflict' },
    { id: 'fa-3-cccccccc', at: '2026-10-09T18:21:00.000Z', actor: 'markus', revBefore: 'fc-000012', revAfter: 'fc-000013', changedKeys: ['tools.[read-only]', 'secretSlots.[redacted]'], outcome: 'pending', reason: 'write_started' },
  ];
  const log = M.acceptActions({ schema: 'inspr.joe.fleet-config.actions.v1', entries });
  assert.deepEqual(log.map(e => e.id), ['fa-3-cccccccc', 'fa-2-bbbbbbbb', 'fa-1-aaaaaaaa']);
  assert.deepEqual(M.actionView(entries[0]), { tone: 'ok', word: 'Sent', versions: { from: 11, to: 12 }, actor: 'markus', keys: ['desks.maxBusyDesks', 'desks.stage0.capEur'], what: null });
  // Every audit name the server can log is accepted.
  assert.ok(M.acceptActions({ schema: 'inspr.joe.fleet-config.actions.v1', entries: [{ ...entries[0], changedKeys: auditNames }] }), 'all audit names');
  assert.deepEqual(M.actionView(entries[1]), { tone: 'bad', word: 'Not sent', versions: { from: 12, to: null, note: 'not changed' }, actor: 'markus', keys: ['desks.keep'], what: 'the version had changed' });
  assert.equal(M.actionView(entries[2]).versions.note, 'not confirmed');
  assert.equal(M.acceptActions({ schema: 'other', entries }), null);
  assert.equal(M.acceptActions({ schema: 'inspr.joe.fleet-config.actions.v1', entries: [{ ...entries[0], actor: 'x y' }] }), null);
  assert.equal(M.acceptActions({ schema: 'inspr.joe.fleet-config.actions.v1', entries: Array.from({ length: 201 }, () => entries[0]) }), null);
});

test('change log and send messages name every key the server can log as the page does; an unknown key stays as it is', () => {
  for (const key of auditNames) assert.ok(M.isNamed(key) && M.keyName(key) !== key, key);
  for (const f of M.FIELDS) assert.equal(M.keyName(f.key), f.label);
  assert.deepEqual(['mode', 'tools.[read-only]', 'secretSlots.[redacted]'].map(M.keyName), ['Mode', 'Connections', 'Secret references']);
  for (const key of ['desks.futureKey', 'constructor', 'toString']) { assert.equal(M.keyName(key), key); assert.equal(M.isNamed(key), false); }

  const keys = ['desks.maxBusyDesks', 'quota.codex.reservePct', 'desks.futureKey'], named = 'Busy desks at once, Codex capacity kept free, desks.futureKey';
  const next = 'Amy and the desks pick it up on their next read; this board cannot confirm that.';
  assert.equal(M.sendMessage({ ok: true, rev: 'fc-000013', keys }, 'fc-000012'), `Sent version 13 to the desks: ${named}. ${next}`);
  assert.equal(M.sendMessage(M.sendOutcome(500, { currentRev: 'fc-000013' }, keys), 'fc-000012'),
    `Sent version 13 to the desks: ${named}. The change log could not record it and shows it as pending. ${next}`);
  assert.equal(M.sendMessage(M.sendOutcome(409, { currentRev: 'fc-000013' }, keys), 'fc-000012'),
    `Sending failed for version 12 (${named}): version 13 was saved meanwhile.`);
});

test('the rendered change log shows page names with the exact key as tooltip, and an unknown key in mono', async () => {
  const { logHtml, SECTIONS } = await builders('settings.js', ['logHtml']);
  assert.equal(SECTIONS.find(s => s.id === 'set-mode').nav, M.keyName('mode'));
  const entry = { id: 'fa-1-aaaaaaaa', at: '2026-10-09T18:12:44.000Z', actor: 'markus', revBefore: 'fc-000011', revAfter: 'fc-000011',
    changedKeys: ['desks.maxBusyDesks', 'secretSlots.[redacted]', 'desks.futureKey'], outcome: 'failure', reason: 'revision_conflict' };
  const rendered = e => htmlDocument(`<ul>${logHtml({ actions: { entries: [e], reason: null } })}</ul>`).querySelector('.keys');
  const line = rendered(entry);
  assert.equal(line.textContent, 'markus · the version had changed · Busy desks at once, Secret references, desks.futureKey');
  assert.deepEqual(line.querySelectorAll('[data-log-key]').map(e => [e.textContent, e.getAttribute('title') ?? null, e.getAttribute('class') ?? null]),
    [['Busy desks at once', 'desks.maxBusyDesks', null], ['Secret references', 'secretSlots.[redacted]', null], ['desks.futureKey', null, 'mono']]);
  // .keys is a flex row and each child node becomes a flex item: the text before the list, then the whole list as one.
  assert.deepEqual(line.children.map(n => n.textContent ?? n), ['markus · the version had changed · ', 'Busy desks at once, Secret references, desks.futureKey']);
  assert.deepEqual(rendered({ ...entry, changedKeys: [] }).children, ['markus · the version had changed']);
});

function logRead(outcomes, reason = null) {
  const reasons = { success: 'propagated', failure: 'revision_conflict', pending: 'write_started' };
  const entries = M.acceptActions({ schema: actions.properties.schema.const, entries: outcomes.map((outcome, i) => ({
    id: `fa-${i}-aaaaaaaa`, actor: `reader${i}`, at: '2026-10-09T18:12:44.000Z',
    revBefore: 'fc-000011', revAfter: outcome === 'failure' ? 'fc-000011' : 'fc-000012',
    changedKeys: ['desks.maxBusyDesks', 'secretSlots.[redacted]'], outcome, reason: reasons[outcome],
  })) });
  assert.ok(entries);
  return { entries, reason };
}

async function changeLog(t) {
  const { logSection, renderLog } = await builders('settings.js', ['logSection', 'renderLog']);
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const doc = htmlDocument(logSection());
  globalThis.document = doc;
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'document', previous); else delete globalThis.document; });
  const find = selector => doc.querySelector(selector);
  return {
    find, list: find('#log'), show: (actions, outcome) => renderLog({ actions }, outcome),
    count: () => find('#logCount')?.textContent,
    selected: () => doc.querySelectorAll('#logFilter [aria-pressed="true"]').map(b => b.textContent),
    rows: () => doc.querySelectorAll('#log li[data-outcome]').map(li => [li.dataset.outcome, li.textContent]),
  };
}

test('change log filters accepted rows in place at 21 through 200 and returns to plain rows at 20', async t => {
  const { find, list, show, count, selected, rows } = await changeLog(t);
  const sent = Array(20).fill('success'), short = logRead(sent);
  show(short);
  assert.equal(find('#logFilter'), null);
  assert.equal(rows().length, 20);
  const original = list.innerHTML;
  const long = logRead([...sent, 'pending']);
  show(long);
  assert.deepEqual(selected(), ['All']);
  assert.equal(count(), 'Showing 21 of 21.');
  assert.equal(find('#log button'), null);
  show(long, 'pending');
  const pending = find('[data-log-outcome="pending"]');
  assert.match(list.textContent, /Pending.*Version 11.*12 · not confirmed.*writing started; no outcome recorded.*Secret references/);
  assert.equal(count(), 'Showing 1 of 21. Choose All to clear.');
  show(short);
  assert.equal(find('[data-log-outcome="pending"]'), pending);
  assert.deepEqual(selected(), ['Pending']);
  assert.equal(count(), 'Showing 0 of 20. No matches. Choose All to clear.');
  assert.deepEqual(rows(), []);
  show(short, 'all');
  assert.equal(find('#logFilter'), null);
  assert.equal(list.innerHTML, original);

  const mixed = logRead(Array.from({ length: 200 }, (_, i) => ['success', 'failure', 'pending'][i % 3]));
  const before = structuredClone(mixed);
  show(mixed);
  const all = rows();
  assert.equal(all.length, 200);
  assert.match(all[0][1], /reader199 · the version had changed/);
  assert.match(all.at(-1)[1], /reader0 · Busy desks at once, Secret references/);
  for (const [outcome, label, n] of [['success', 'Sent', 67], ['failure', 'Not sent', 67], ['pending', 'Pending', 66]]) {
    show(mixed, outcome);
    assert.deepEqual(selected(), [label]);
    assert.equal(count(), `Showing ${n} of 200. Choose All to clear.`);
    assert.deepEqual(rows(), all.filter(([kind]) => kind === outcome));
  }
  show(mixed, 'all');
  assert.deepEqual(rows(), all);
  assert.deepEqual(mixed, before);
  show(short);
  assert.equal(find('#logFilter'), null);
});

test('change log keeps notices separate from matches as pending entries resolve and reads recover', async t => {
  const { find, list, show, count, selected, rows } = await changeLog(t);
  const sent = Array(20).fill('success');
  for (const final of ['success', 'failure']) {
    show(logRead([...sent, 'pending']), 'pending');
    assert.equal(rows().length, 1);
    show(logRead([...sent, final]));
    assert.equal(count(), 'Showing 0 of 21. No matches. Choose All to clear.');
    assert.deepEqual(rows(), []);
    show(logRead([...sent, final]), final);
    assert.match(rows()[0][1], /reader20/);
    assert.equal(rows().length, final === 'success' ? 21 : 1);
  }
  const stale = logRead([...sent, 'failure'], 'refresh_failed');
  show(stale);
  assert.match(list.firstElementChild.textContent, /could not be refreshed.*showing the last good log/);
  assert.match(rows()[0][1], /Version 11 · not changed/);
  assert.equal(count(), 'Showing 1 of 21. Choose All to clear.');
  show(stale, 'pending');
  assert.match(list.textContent, /showing the last good log/);
  assert.match(count(), /No matches/);
  for (const [read, notice] of [
    [null, /Loading the change log/],
    [{ entries: null, reason: 'contract_invalid' }, /unavailable.*last update was rejected/],
    [logRead([], 'refresh_failed'), /showing the last good log.*Nothing has been sent/],
  ]) {
    show(read);
    assert.match(list.textContent, notice);
    assert.doesNotMatch(count(), /No matches/);
    assert.deepEqual(selected(), ['Pending']);
    assert.deepEqual(rows(), []);
  }
  const pending = logRead(Array(21).fill('pending'));
  show(pending);
  assert.equal(find('#log .log-empty'), null);
  assert.equal(rows().length, 21);
  assert.equal(count(), 'Showing 21 of 21. Choose All to clear.');
  const failed = logRead(Array(21).fill('failure'));
  show(failed);
  assert.deepEqual(rows(), []);
  show(failed, 'failure');
  assert.equal(rows().length, 21);
  assert.equal(count(), 'Showing 21 of 21. Choose All to clear.');
});

test('change log clicks leave the confirmed draft, permissions, source and storage alone', async t => {
  const config = design();
  const { page, doc, ctx, store } = await openFleetEditor(t, config, 'read-only-log');
  const send = doc.querySelector('#sendBtn');
  send.disabled = true; // Supply the native boolean missing from the preview DOM.
  const draft = M.edit(M.editState(config), 'desks.maxBusyDesks', '8');
  page.update(M.confirm(M.review(draft).s, true));
  page.renderSettings({ ...ctx, actions: logRead(Array(21).fill('success')) }, 'system');
  const before = page.settingsState(), source = doc.querySelector('#srcFacts').innerHTML;
  assert.ok(M.isConfirmed(before) && M.canSend(before));
  assert.equal(send.disabled, false);
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected request'));
  doc.body.dataset.screen = 'system';
  const choose = outcome => doc.querySelector('#logFilter').onclick({ target: doc.querySelector(`[data-log-outcome="${outcome}"]`) });
  choose('failure');
  assert.match(doc.querySelector('#logCount').textContent, /No matches/);
  assert.deepEqual(page.settingsState(), before);
  assert.equal(doc.querySelector('#srcFacts').innerHTML, source);
  choose('all');
  assert.equal(doc.querySelectorAll('#log li').length, 21);
  assert.deepEqual(page.settingsState(), before);
  assert.equal(doc.querySelector('#srcFacts').innerHTML, source);
  assert.equal(send.disabled, false);
  assert.equal(store.size, 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test('writer: a non-paper draft, or one not based on the version it names, is refused before any request', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return { type: 'basic', status: 200, json: async () => ({ ok: true }) }; };
  try {
    const { sendFleetDraft } = await import('../public/joe/fleet-write.js');
    const c = design();
    await assert.rejects(sendFleetDraft('fc-000012', { ...c, mode: 'live' }), /refused/);
    await assert.rejects(sendFleetDraft('fc-000011', c), /refused/);
    await assert.rejects(sendFleetDraft('fc-000012', null), /refused/);
    assert.equal(calls.length, 0, 'no request for any refused draft');
    const answer = await sendFleetDraft('fc-000012', c);
    assert.deepEqual(answer, { status: 200, body: { ok: true } });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, './fleet-config/propagate');
    assert.equal(calls[0].init.method, 'POST');
    assert.deepEqual(JSON.parse(calls[0].init.body), { baseRev: 'fc-000012', config: c });
  } finally { globalThis.fetch = realFetch; }
});


test('JOED-158 p6: Saved-description refusal evaluates all whitespace-separated ID tokens', () => {
  const source = readFileSync(new URL('../scripts/browser-p6.mjs', import.meta.url), 'utf8');
  // Select the actual evaluated assertion, including its template escaping.
  const expression = source.split('discarding clears Saved descriptions')[1]?.match(/page\.evaluate\(`([^`]+)`\)/)?.[1];
  assert.ok(expression);
  const evaluated = runInNewContext('`' + expression + '`');
  for (const value of ['f-saved\tother', 'other\nf-saved', 'other\r\nf-saved', 'f-saved  other', 'other\nf-saved\nextra']) {
    const document = { querySelectorAll: selector => selector.includes('[aria-describedby]')
      ? [{ getAttribute: () => value }] : [{ hidden: true }] };
    assert.equal(runInNewContext(evaluated, { document }), false, JSON.stringify(value));
  }
  assert.equal(runInNewContext(evaluated, { document: { querySelectorAll: () => [] } }), true);
});

test('Account and cap reviews refuse decimals that would silently round or underflow', () => {
  const snapshot = { accountStart: null, reason: 'unset' }, date = '2024-02-29';
  for (const amount of ['70368744177664.01', '90071992547409,91']) {
    const refused = M.reviewAccountStart({ amount, date: '2023-02-29' }, snapshot);
    assert.deepEqual(Object.keys(refused.errors), ['amount', 'date']);
    assert.match(refused.errors.amount, /exact cents/);
    assert.equal(refused.value, undefined);
  }
  for (const amount of ['00000001,00', '000.01', '12.30', '90071992547409.90', '70368744177664,02']) {
    assert.equal(M.reviewAccountStart({ amount, date }, snapshot).value.accountStart.amountEur, Number(amount.replace(',', '.')));
  }
  const key = 'desks.stage0.capEur';
  for (const amount of ['1000000.00000000001', '0.100000000000000001', '0.' + '0'.repeat(324) + '1']) {
    const r = M.review(M.edit(M.editState(design()), key, amount));
    assert.equal(r.invalid, key);
    assert.equal(r.s.draft[key], amount);
    assert.match(r.error, /rounding/);
    assert.equal(M.canSend(M.confirm(r.s, true)), false);
  }
  assert.equal(M.parseField(M.FIELD[key], '1000000,0000'), 1000000);
});

test('Settings ages partial feeds independently at the late and stopped boundaries', () => {
  const feeds = {
    data: { value: { receivedAt: valid.data.receivedAt, generatedAt: valid.data.generatedAt } },
    history: { reason: 'refresh_failed' },
    results: { value: valid.results },
    'fleet-config': { value: design() },
  };
  const states = {
    results: { state: 'fresh', ageSeconds: 0 },
    'fleet-config': { state: 'stale', ageSeconds: 86400, reason: 'snapshot_stale' },
  };
  for (const [ms, state, tone] of [[59999, 'Fresh', 'ok'], [60000, 'Late', 'warn'],
    [179999, 'Late', 'warn'], [180000, 'Stopped', 'bad']]) {
    const now = new Date(Date.parse(valid.data.receivedAt) + ms).toISOString();
    const rows = M.freshnessRows({ feeds, states, now });
    assert.deepEqual(rows.map(r => [r.key, r.state, r.tone]), [
      ['data', state, tone], ['history', 'Missing', 'bad'], ['results', 'Fresh', 'ok'],
      ['fleet-config', 'Current', 'ok'], ['gateway', 'Unsure', 'warn'],
    ], now);
    assert.equal(rows[1].age, '—');
    assert.equal(rows[4].reason, 'no check reported');
    assert.deepEqual(M.freshnessSummary(rows), {
      summary: `${ms < 60000 ? 3 : 2} of 5 checks current.`,
      tone: 'bad',
      issues: ms === 180000 ? ['Board data stopped', 'History missing'] : ['History missing'],
    });
  }
});

test('Settings rejects malformed coverage bounds and unusable histories without losing sparse days', () => {
  const closedAt = '2026-10-14T15:00:00.000Z', trades = [{ desk: 'joe', closedAt }];
  for (const bad of [{ trackingStart: '2026-02-30' }, { generatedAt: 'bad' }, { receivedAt: null }, { generatedAt: '' }]) {
    assert.equal(M.resultsCoverageSummary({ ...bad, trades }), null);
    assert.equal(M.resultsCoverageSummary({ index: { meta: bad, trades: { n: 1, closedAt: [Date.parse(closedAt)], desk: [1] } } }), null);
  }
  assert.equal(M.resultsCoverageSummary({ trades }).count, 1);
  const times = ['2000-01-01T10:00:00.000Z', closedAt];
  const history = { value: { points: times.map(t => ({ t })) } };
  assert.equal(M.historyCoverageSummary(history).days, 2);
  assert.equal(M.historyCoverageSummary({ ...history, reason: 'auth_required' }), null);
  assert.equal(M.historyCoverageSummary({ ...history, state: 'unavailable' }), null);
  history.value.points.reverse();
  assert.equal(M.historyCoverageSummary(history), null);
  history.value.points[0] = history.value.points[1];
  assert.equal(M.historyCoverageSummary(history), null);
  const [first, last] = times.map(Date.parse);
  for (const t of [[first], [first, NaN], [first, Infinity], [first, first], [last, first]]) {
    const columns = { n: 2, t: new Float64Array(t), continuous: new Uint8Array([0, 1]) };
    assert.equal(M.historyCoverageSummary({ value: { columns } }), null, `invalid History times ${t}`);
  }
});

test('Conflicts and stored writes require the named version even after another edit or discard', () => {
  const key = 'desks.maxBusyDesks', config = design();
  const ready = M.confirm(M.review(M.edit(M.editState(config), key, '6')).s, true);
  const busy = M.start(ready);
  assert.equal(M.start(busy), busy);
  assert.equal(M.discard(busy, another()), busy);
  assert.equal(M.edit(busy, key, '8'), busy);
  assert.equal(M.start(M.editState(config)).busy, false);
  for (const status of [409, 500]) {
    const result = M.sendOutcome(status, { currentRev: 'fc-000013' }, [key]);
    const sent = M.finish(busy, result);
    const edited = M.adopt(M.edit(sent, key, '8'), structuredClone(config));
    assert.equal(M.bar(edited).buttons.review, false);
    assert.match(M.review(edited).error, /version 13/);
    assert.equal(M.canSend(M.confirm(M.review(edited).s, true)), false);
    const discarded = M.discard(edited, config);
    assert.equal(discarded.draft[key], status === 500 ? '6' : '5');
    assert.equal(M.bar(M.edit(discarded, key, '9')).buttons.review, false);
    const current = another(c => { c.desks.maxBusyDesks = 6; });
    const retry = M.review(M.adopt(edited, current));
    assert.equal(retry.error, null);
    assert.equal(retry.s.config.rev, current.rev);
    assert.equal(retry.s.draft[key], '8');
    assert.equal(M.canSend(M.confirm(retry.s, true)), true);
  }
  const exhausted = M.edit(M.editState({ ...config, rev: 'fc-999999' }), key, '8');
  assert.equal(M.nextRev('fc-999999'), null);
  assert.match(M.review(exhausted).error, /limit/);
  assert.equal(M.canSend(M.confirm(M.review(exhausted).s, true)), false);
});

test('A fleet refresh received during a write survives its older receipt, failure or discard', () => {
  const key = 'desks.maxBusyDesks', ready = M.confirm(M.review(M.edit(M.editState(design()), key, '6')).s, true);
  const newer = another(c => { c.rev = 'fc-000014'; c.desks.maxBusyDesks = 8; });
  const busy = M.adopt(M.adopt(M.start(ready), newer), another());
  assert.equal(busy.config.rev, 'fc-000012');
  assert.equal(busy.latest, newer);
  const written = another(c => { c.desks.maxBusyDesks = 6; });
  for (const response of [{ ok: true, config: written }, { ok: false, stored: true, rev: written.rev }]) {
    const s = M.finish(busy, { ...response, keys: [key] });
    assert.equal(s.config, newer);
    assert.equal(s.base[key], '8');
    assert.equal(s.outcome.rev, written.rev);
    assert.equal(M.adopt(s, written).config, newer, 'a late refresh cannot put the POST version back');
    assert.equal(s.busy, false);
    assert.equal(M.isDirty(s), false);
  }
  const failed = M.finish(busy, M.sendOutcome(0, null, [key]));
  assert.equal(M.review(failed).s.config, newer);
  assert.equal(M.review(failed).rows[0].overlap, true);
  assert.equal(M.discard(failed, design()).config, newer);
});

async function openFleetEditor(t, config, name) {
  const doc = editorDocument();
  const store = new Map(), globals = {
    document: doc, matchMedia: () => ({ matches: false }), fetch: globalThis.fetch,
    localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) },
  };
  for (const [key, value] of Object.entries(globals)) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => { if (saved) Object.defineProperty(globalThis, key, saved); else delete globalThis[key]; });
  }
  const page = await builders('settings.js', ['buildSkeleton', 'toggleWindow', 'update', 'saveDraft', 'discardDraft', 'send', 'fleetReceipt'], name);
  t.after(() => clearTimeout(page.toast.timer));
  const { addTerms } = await import('../public/joe/ui.js');
  addTerms(M.FIELD_TERMS);
  page.buildSkeleton();
  const ctx = { feeds: { 'fleet-config': { value: config } }, states: {}, now: valid.data.receivedAt };
  page.renderSettings(ctx);
  return { page, doc, ctx, store };
}

test('Wake windows can add a desk from a different window and undo its final removal after a tab switch', async t => {
  const config = design(), key = 'cadence.wakeWindows';
  config.cadence.wakeWindows[0].desks.push('east-2', 'constructor');
  const { page, doc, ctx } = await openFleetEditor(t, config, 'new-desks');
  const change = (i, d) => page.toggleWindow({ wdesk: String(i), d });
  const windows = () => M.windowsOf(page.settingsState().draft[key]);
  const button = () => doc.querySelector('[data-wdesk="1"][data-d="east-2"]');
  assert.equal(button().getAttribute('aria-pressed'), 'false');
  assert.equal(doc.querySelector('[data-wdesk="0"][data-d="constructor"]').textContent, 'constructor');
  change(1, 'east-2');
  assert.deepEqual(windows()[1].desks, ['joel', 'east-2']);
  assert.equal(button().getAttribute('aria-pressed'), 'true');
  change(0, 'east-2'); change(1, 'east-2');
  page.renderSettings(ctx, 'system'); page.renderSettings(ctx, 'settings');
  assert.equal(button().getAttribute('aria-pressed'), 'false');
  change(1, 'east-2');
  assert.deepEqual(windows()[1].desks, ['joel', 'east-2']);
  const reviewed = M.review({ ...page.settingsState(), config });
  assert.match(reviewed.rows[0].after, /constructor/);
  assert.match(M.windowLines(windows()[0]).rest, /constructor/);
  assert.deepEqual(reviewed.summary.deskOverrides, [{ desk: 'east-2', added: ['eu-morning'], removed: ['us-session'], changed: [] }]);

  const full = design();
  full.cadence.wakeWindows[0].desks = Array.from({ length: 32 }, (_, i) => 'desk-' + i);
  page.update(M.editState(full));
  change(0, 'j');
  assert.deepEqual(windows(), full.cadence.wakeWindows);
  assert.match(doc.querySelector('#toast').textContent, /at most 32/);
  change(0, 'desk-0'); change(0, 'j');
  assert.equal(windows()[0].desks.length, 32);
  assert.ok(windows()[0].desks.includes('j'));
});

test('Fleet send locks controls, rejects mismatched receipts and keeps another tab’s draft during retry', async t => {
  const config = design(), key = 'desks.maxBusyDesks';
  const { page, doc, ctx, store } = await openFleetEditor(t, config, 'concurrent-send');
  const draft = M.edit(M.editState(config), key, '7');
  const ready = M.confirm(M.review(draft).s, true);
  const candidate = M.buildCandidate(config, ready.base, ready.draft);
  const written = withNextFleetRevision(candidate, config.rev);
  const receipt = { ok: true, rev: written.rev, config: written };
  const check = (body, status = 200) => page.fleetReceipt({ status, body }, candidate, [key]);
  for (const bad of [{ ...receipt, rev: 'fc-000014' }, { ...receipt, config }, { ...receipt, config: another() },
    { ...receipt, config: { ...written, updatedAt: 'bad' } }]) assert.equal(check(bad).ok, false);
  assert.equal(check({ currentRev: config.rev }, 500).stored, undefined);
  const reordered = Object.fromEntries(Object.entries(written).reverse());
  assert.equal(check({ ...receipt, config: reordered }).ok, true);
  assert.deepEqual(check({ ...receipt, action: { changedKeys: [null] } }).keys, [key]);

  const calls = [];
  globalThis.fetch = (_, init) => new Promise(resolve => calls.push({ init, resolve }));
  page.update(ready); page.saveDraft();
  const first = page.send();
  await page.send();
  assert.equal(calls.length, 1);
  assert.equal(doc.querySelector('#grp-desks').inert, true);
  assert.deepEqual(JSON.parse(calls[0].init.body), { baseRev: config.rev, config: candidate });
  calls[0].resolve(Response.json({ ...receipt, config: another() }));
  await first;
  assert.equal(doc.querySelector('#grp-desks').inert, false);
  assert.equal(page.settingsState().draft[key], '7');
  assert.equal(page.settingsState().confirmed, null);
  assert.equal(page.settingsState().outcome.ok, false);
  assert.ok(store.has(M.PREVIEW_KEY));
  await page.send();
  assert.equal(calls.length, 1, 'the retry requires review');
  page.update(M.confirm(M.review({ ...page.settingsState(), config }).s, true));
  const retry = page.send();
  page.renderSettings(ctx, 'system');
  const other = M.previewPayload(M.edit(M.editState(config), key, '8'));
  store.set(M.PREVIEW_KEY, other);
  calls[1].resolve(Response.json(receipt));
  await retry;
  assert.equal(page.settingsState().outcome.ok, true);
  assert.equal(page.settingsState().config.rev, written.rev);
  assert.equal(store.get(M.PREVIEW_KEY), other);
  page.update(M.edit(M.editState(written), key, '9'));
  page.discardDraft();
  assert.equal(store.get(M.PREVIEW_KEY), other);
});

// Register these in order after the Settings tests. The section tests temporarily
// replace addEventListener and need to restore the function installed above.
await import('./settings-section-jump.mjs');
await import('./system-log-setting.mjs');
await import('./system-source-disclosure.mjs');
await import('./account-review-guidance.mjs');
