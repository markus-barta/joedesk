import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fleetSettingsControls } from '../scripts/browser/settings-checks.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { acceptActions } = await import('../public/joe/settings-model.js');
const busy = 'desks.maxBusyDesks', wake = 'cadence.wakeWindows', secret = 'secretSlots.[redacted]';
const sent = (...changedKeys) => ({ changedKeys, outcome: 'success', reason: 'propagated' });
const failed = (...changedKeys) => ({ changedKeys, outcome: 'failure', reason: 'revision_conflict' });
const pending = (...changedKeys) => ({ changedKeys, outcome: 'pending', reason: 'write_started' });
const common = Array(20).fill(sent(busy));
const conflictAt = at => ({ ...failed(busy), at, actor: 'reader' });
const autumn = ['2026-10-25T00:30:12.000Z', '2026-10-25T01:30:12.000Z'];
const text = el => el.textContent.replaceAll('\u00a0', ' ');

function read(rows, reason = null) {
  const entries = acceptActions({ schema: 'inspr.joe.fleet-config.actions.v1', entries: rows.map((row, i) => ({
    id: `fa-${i}-aaaaaaaa`, actor: `reader${i}`, at: '2026-10-09T18:12:44.000Z',
    revBefore: 'fc-000011', revAfter: row.outcome === 'failure' ? 'fc-000011' : 'fc-000012', ...row,
  })) });
  assert.ok(entries);
  return { entries, reason };
}

async function changeLog(t) {
  const { logSection, show } = await builders('settings.js', ['logSection', 'show'], 'log-setting', `
    function show(actions) {
      lastCtx = { actions, feeds: {} };
      patch($('#srcFacts'), sourceHtml(lastCtx));
      renderLog(lastCtx);
    }`);
  const doc = htmlDocument(`<body data-screen="system"><dl id="srcFacts"></dl>${logSection()}</body>`);
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.document = doc;
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'document', previous); else delete globalThis.document; });
  const find = selector => doc.querySelector(selector);
  doc.body = find('body');
  const focus = function (options) {
    assert.equal(options.preventScroll, true);
    doc.activeElement = this;
  };
  find('#h-log').focus = focus;
  const click = selector => find('#logFilter').onclick({ target: find(selector) });
  const open = () => {
    find('#logSetting').focus = focus;
    click('#logSettingName');
  };
  return {
    doc, show, find, open, list: find('#log'),
    outcome: key => click(`[data-log-outcome="${key}"]`),
    setting: key => click(`[data-log-setting="${key}"]`),
    names: () => doc.querySelectorAll('#logSettings button').map(b => b.textContent),
    count: () => find('#logCount')?.textContent,
    rows: () => doc.querySelectorAll('#log li[data-outcome]').map(li => li.textContent),
    times: () => doc.querySelectorAll('#log li[data-outcome] .num').map(text),
    last: () => text(doc.querySelectorAll('#srcFacts dd').at(-1)),
  };
}

test('System log time keeps ordinary rows and Last sent compact within one Vienna year', async t => {
  const { show, times, last } = await changeLog(t);
  show(read([conflictAt('2025-12-31T23:00:00.000Z'), sent(busy)]));
  assert.deepEqual(times(), ['9 Oct, 20:12:44', '1 Jan, 00:00:00']);
  assert.equal(last(), 'Sent · 9 Oct, 20:12 Vienna · version 12');
});

test('System log time identifies either occurrence of the autumn hour even for a single attempt', async t => {
  const { show, times, last } = await changeLog(t);
  for (const [i, zone] of ['CEST', 'CET'].entries()) {
    show(read([conflictAt(autumn[i])]));
    assert.deepEqual(times(), [`25 Oct, 02:30:12 ${zone}`]);
    assert.equal(last(), `Not sent · 25 Oct, 02:30 ${zone} Vienna · version 11`);
  }
});

test('System log time distinguishes matching January dates and both October attempts in log order', async t => {
  const { show, times, last } = await changeLog(t);
  const instants = ['2025-01-01T00:17:12.000Z', '2026-01-01T00:17:12.000Z', ...autumn];
  show(read(instants.map(conflictAt)));
  assert.deepEqual(times(), ['25 Oct 2026, 02:30:12 CET', '25 Oct 2026, 02:30:12 CEST',
    '1 Jan 2026, 01:17:12', '1 Jan 2025, 01:17:12']);
  assert.equal(last(), 'Not sent · 25 Oct 2026, 02:30 CET Vienna · version 11');
});

test('System log time follows Vienna New Year on refresh across setting and outcome filters', async t => {
  const { doc, show, find, open, setting, outcome, count, times, last, list } = await changeLog(t);
  const before = [...common.map(row => ({ ...row, at: '2025-10-09T18:12:44.000Z' })),
    { ...sent(wake), at: '2025-12-31T22:59:59.000Z' }];
  show(read(before));
  open();
  setting(wake);
  assert.deepEqual(times(), ['31 Dec, 23:59:59']);
  assert.equal(last(), 'Sent · 31 Dec, 23:59 Vienna · version 12');
  const next = read([...before, conflictAt('2025-12-31T23:00:00.000Z')]);
  show(next);
  assert.equal(doc.activeElement, find('#logSetting'));
  assert.equal(count(), 'Showing 1 of 22. Choose All settings to clear.');
  assert.deepEqual(times(), ['31 Dec 2025, 23:59:59']);
  assert.equal(last(), 'Not sent · 1 Jan 2026, 00:00 Vienna · version 11');
  open();
  setting('');
  outcome('failure');
  assert.deepEqual(times(), ['1 Jan 2026, 00:00:00']);
  show({ ...next, reason: 'refresh_failed' });
  assert.match(list.firstElementChild.textContent, /showing the last good log/);
  assert.equal(count(), 'Showing 1 of 22. Choose All to clear.');
  assert.deepEqual(times(), ['1 Jan 2026, 00:00:00']);
  assert.equal(last(), 'Not sent · 1 Jan 2026, 00:00 Vienna · version 11');
});

test('System log time clears unavailable and empty reads and recomputes years on recovery', async t => {
  const { show, times, last } = await changeLog(t);
  // Read order determines the latest attempt, even if an earlier record has a later clock.
  show(read([conflictAt(autumn[1]), conflictAt('2025-01-01T00:17:12.000Z'), { ...pending(wake), at: autumn[0] }]));
  assert.deepEqual(times(), ['25 Oct 2026, 02:30:12 CEST', '1 Jan 2025, 01:17:12', '25 Oct 2026, 02:30:12 CET']);
  assert.equal(last(), 'Pending · 25 Oct 2026, 02:30 CEST Vienna · version 12');
  for (const [actions, fact] of [
    [null, 'Loading'],
    [{ entries: null, reason: 'contract_invalid' }, 'Unknown · the change log is unavailable'],
    [read([]), 'None recorded'],
  ]) {
    show(actions);
    assert.deepEqual(times(), []);
    assert.equal(last(), fact);
  }
  show(read([sent(busy)]));
  assert.deepEqual(times(), ['9 Oct, 20:12:44']);
  assert.equal(last(), 'Sent · 9 Oct, 20:12 Vienna · version 12');
});

test('System combines exact settings and outcomes, retaining complete entries, order and unkeyed sends', async t => {
  const { doc, show, find, open, outcome, setting, names, count, rows } = await changeLog(t);
  const log = read([...common, sent(wake, busy, secret), failed(busy), pending(wake, 'tools.[read-only]'), failed(wake), sent()]);
  const before = structuredClone(log);
  show(log);
  const all = rows();
  assert.equal(all.length, 25);
  assert.match(all[0], /reader24$/);
  assert.match(all[4], /reader20 · When desks may wake, Busy desks at once, Secret references/);
  assert.equal(find('#logSettings').hidden, true);
  assert.equal(find('#logSettingName').textContent, 'All settings');
  outcome('success');
  assert.equal(count(), 'Showing 22 of 25. Choose All to clear.');
  open();
  assert.deepEqual(names(), ['All settings', 'Busy desks at once', 'Connections', 'Secret references', 'When desks may wake']);
  assert.deepEqual(fleetSettingsControls(doc), []);
  assert.equal(find('form, [contenteditable]'), null);
  setting(wake);
  assert.equal(find('#logSettingName').textContent, 'When desks may wake');
  assert.equal(find('#logSettings').hidden, true);
  assert.deepEqual(rows(), [all[4]]);
  outcome('failure');
  assert.deepEqual(rows(), [all[1]]);
  outcome('pending');
  assert.deepEqual(rows(), [all[2]]);
  outcome('all');
  assert.deepEqual(rows(), [all[1], all[2], all[4]]);
  assert.equal(count(), 'Showing 3 of 25. Choose All settings to clear.');
  open();
  assert.equal(find('#logSettings [aria-current="true"]').dataset.logSetting, wake);
  setting(secret);
  assert.deepEqual(rows(), [all[4]]);
  outcome('failure');
  assert.deepEqual(rows(), []);
  assert.match(count(), /Showing 0 of 25\. No matches\..*All .*All settings/);
  open();
  setting('');
  assert.equal(count(), 'Showing 2 of 25. Choose All to clear.');
  assert.deepEqual(rows(), [all[1], all[3]]);
  outcome('all');
  assert.deepEqual(rows(), all);
  assert.deepEqual(log, before);
});

test('System keeps both choices across a resolved send, stale notices, missing reads and recovery', async t => {
  const { show, find, list, open, outcome, setting, count, rows } = await changeLog(t);
  show(read([...common, pending(wake)]));
  outcome('pending');
  open();
  setting(wake);
  assert.equal(rows().length, 1);
  const toggle = find('#logSetting');
  show(read([...common, failed(wake)], 'refresh_failed'));
  assert.deepEqual(rows(), []);
  assert.match(count(), /Showing 0 of 21\. No matches/);
  assert.match(list.textContent, /could not be refreshed.*showing the last good log/);
  outcome('failure');
  assert.match(rows()[0], /reader20 · the version had changed · When desks may wake/);
  assert.match(list.firstElementChild.textContent, /showing the last good log/);
  for (const [actions, notice] of [
    [null, /Loading the change log/],
    [{ entries: null, reason: 'contract_invalid' }, /unavailable.*last update was rejected/],
    [read([], 'refresh_failed'), /showing the last good log.*Nothing has been sent/],
  ]) {
    show(actions);
    assert.equal(find('#logSetting'), toggle);
    assert.equal(find('#logSettingName').textContent, 'When desks may wake');
    assert.match(list.textContent, notice);
    assert.doesNotMatch(count(), /No matches/);
  }
  show(read([...common, failed(busy), failed(wake), sent(wake)]));
  assert.equal(find('.log-empty'), null);
  assert.match(count(), /^Showing 1 of 23\./);
  assert.match(rows()[0], /reader21/);
});

test('System keeps a vanished setting clearable on a shorter read and ignores inactive controls', async t => {
  const { doc, show, find, list, open, setting, names, count } = await changeLog(t);
  show(read(common));
  const short = list.innerHTML;
  assert.equal(find('#logFilter'), null);
  show(read([...common, sent(wake)]));
  open();
  doc.body.dataset.screen = 'settings';
  setting(wake);
  assert.equal(find('#logSettingName').textContent, 'All settings');
  assert.equal(find('#logSettings').hidden, false);
  doc.body.dataset.screen = 'system';
  setting(wake);
  open();
  show(read(common));
  assert.deepEqual(names(), ['All settings', 'Busy desks at once']);
  assert.equal(find('#logSettingName').textContent, 'When desks may wake');
  assert.equal(count(), 'Showing 0 of 20. No matches. Choose All settings to clear.');
  setting('');
  assert.equal(find('#logFilter'), null);
  assert.equal(doc.activeElement, find('#h-log'));
  assert.equal(list.innerHTML, short);
});
