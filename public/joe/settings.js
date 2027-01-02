// Settings keeps Mode first, followed by the editable groups. System shows
// the read-only sections. The edit flow is Edit, Review changes
// (dialog and review tick), Confirm, Send to the desks; fleet-write.js sends.
// The LIVE gate never sends anything and cannot change the mode.
import { $, $$, icon, term, learnBtn, st, ageSpan, patch, statePhrase, addTerms, openDialog, fromPointer, isPhone, cashCaption } from './ui.js';
import { esc, age, money, amountOf, timeHM, timeHMS, viennaTimeHM, localDay, dayDM, dateTimeFull, ledgerSize, NB } from './format.js';
import { boardHealthPresentation, brokerState, brokerCheckAge, dataAge, cellReason, executorPresentation, STALE_AFTER_S } from './health.js';
import { positionCounts } from './desk.js';
import { panelState } from './contracts/panel-state.mjs';
import { setTheme, storedTheme } from './theme.js';
import { validateContract } from './contracts/index.mjs';
import { sendFleetDraft } from './fleet-write.js';
import { boardSettingsState, refreshBoardSettings, onBoardSettingsChange } from './board-settings.js';
import { saveBoardSettings } from './board-settings-write.js';
import * as M from './settings-model.js';
import { boardSession } from './transport.js';
import { settingsScreen } from './route.js';

export const SECTIONS = Object.freeze([
  { id: 'set-mode', nav: M.keyName('mode'), icon: 'shield', render: modeSection },
  { id: 'set-account', nav: 'Account start', icon: 'wallet', render: accountStartSection },
  { id: 'set-runtime', nav: 'Runtime state', icon: 'gauge', render: runtimeSection },
  ...M.GROUPS.map(g => ({ id: `set-${g.id}`, nav: g.nav, icon: g.icon, render: () => groupSection(g) })),
  { id: 'set-how', nav: 'How fleet settings work', icon: 'help', render: howSection },
  { id: 'set-source', nav: 'Where this is defined', icon: 'file', render: sourceSection },
  { id: 'set-log', nav: 'Change log', icon: 'log', render: logSection },
  { id: 'set-appearance', nav: 'Appearance', icon: 'palette', render: appearanceSection },
  { id: 'set-about', nav: 'About', icon: 'about', render: aboutSection },
].map(s => ({ ...s, screen: settingsScreen(s.id) })));
const pages = {
  settings: { nav: '#setNav', main: '#setMain', sections: SECTIONS.filter(s => s.screen === 'settings') },
  system: { nav: '#systemNav', main: '#systemMain', sections: SECTIONS.filter(s => s.screen === 'system') },
};
const PHRASE = 'switch joe to live money';
const TOAST_MS = 4400;

let feed = null, tips = null, rerender = () => {};
let state = M.editState();
let restored = false, fieldsKey = null, lastCtx = null, pinnedSec = null, gateStep = 1, lastNote = null;
let accountReview = null, accountBusy = false;
let accountSaveGeneration = 0, accountSaveAbandoned = false;
boardSession.subscribe(() => {
  if (boardSession.signedOut()) {
    accountSaveGeneration++;
    accountSaveAbandoned = accountBusy;
    accountBusy = false;
    if (state.busy) state = { ...state, busy: false, reviewed: null, confirmed: null };
  }
});

// Long keys may break after a dot or the file name, never inside a word.
const breakable = text => esc(text).replace(/([.#/])/g, '$1<wbr>');
const keyCode = key => `<code class="key" data-key="${esc(key)}">${breakable(key)}</code>`;
// An array's item key, by its own name ("id"); data-key holds the full key.
const leafCode = key => `<code class="leaf" data-key="${esc(key)}">${esc(M.itemName(key))}</code>`;
const fieldId = key => `f-${key.replace(/[^A-Za-z0-9]/g, '-')}`;
const loadedConfig = ctx => ctx?.feeds['fleet-config']?.value ?? null;

// ---------- Toast: one opaque line, bottom right, never pushing content ----------
export function toast(message) {
  if (boardSession.signedOut()) return;
  const el = $('#toast');
  if (!el) return;
  el.innerHTML = `${icon('info')}<span>${esc(message)}</span>`;
  el.classList.add('on');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    if (!boardSession.signedOut()) { el.classList.remove('on'); return; }
    const stop = boardSession.subscribe(() => {
      if (!boardSession.signedOut()) { stop(); el.classList.remove('on'); }
    });
  }, TOAST_MS);
}

// ---------- Static sections, built once ----------
const LOCK_ART = `<svg viewBox="0 0 132 132" role="img" aria-label="Paper trading, live trading locked">
  <circle cx="66" cy="66" r="62" fill="var(--accent-tint)"/>
  <g transform="rotate(-6 50 60)"><rect x="24" y="26" width="58" height="72" rx="8" fill="var(--surface)" stroke="var(--line-2)" stroke-width="1.5"/><path d="M34 44h30M34 54h38M34 64h26M34 74h34" stroke="var(--line-2)" stroke-width="3" stroke-linecap="round"/><rect x="34" y="82" width="22" height="7" rx="3.5" fill="var(--paper-bg)"/></g>
  <rect x="62" y="64" width="44" height="36" rx="8" fill="var(--ink)"/><path d="M72 64v-9a12 12 0 0 1 24 0v9" fill="none" stroke="var(--ink)" stroke-width="6" stroke-linecap="round"/><circle cx="84" cy="80" r="4" fill="var(--canvas)"/><path d="M84 83v7" stroke="var(--canvas)" stroke-width="3" stroke-linecap="round"/></svg>`;
const secHead = (ic, id, title, purpose) => `<div class="sec-head"><span class="ico-sq">${icon(ic)}</span><div><h2 id="${id}" tabindex="-1">${title}</h2><p style="text-wrap:balance">${purpose}</p></div></div>`;

function modeSection() {
  return `<section class="set-sec" id="set-mode" aria-labelledby="h-mode">
    <div class="card mode-panel">
      <div class="mode-art">${LOCK_ART}</div>
      <div class="mode-body">
        <h2 id="h-mode" tabindex="-1">Joe trades on paper. Live trading is locked.</h2>
        <p class="lede" id="modeLede"></p>
        <div class="mode-opts">
          <div class="mode-opt current">
            <div class="row opt-top"><span class="mode-label">${icon('paper')}PAPER</span><span class="st ok">${icon('ok')}<span>Current mode</span></span></div>
            <h3>Paper trading</h3><p>Practice orders on the paper account. This is the only mode in this phase.</p>
          </div>
          <div class="mode-opt locked">
            <div class="row opt-top"><span class="mode-label live">${icon('live')}LIVE</span><span class="st none">${icon('lock')}<span>Locked</span></span></div>
            <h3>Live trading</h3><p>Real orders with real money. Locked: the ${term('executor', 'paper executor')} is paper-only by design, and the ${term('fleet', 'fleet settings')} accept only paper.</p>
            <div class="row"><span class="sub">Needs Markus’s approval</span><button type="button" class="btn" id="liveOpen" aria-haspopup="dialog">${icon('lock')}Switch to LIVE…</button></div>
          </div>
        </div>
        <p class="mode-key">${keyCode('mode')} = "paper" · fixed by the settings format</p>
      </div>
    </div>
    ${feed ? freshnessSection() : ''}
  </section>`;
}

// Only the live board has a feed driving the one-second updates.
function freshnessSection() {
  const columns = 'grid-template-columns:clamp(6.6em,25%,12em) minmax(0,1fr)';
  return `<section class="card hcard" aria-labelledby="h-freshness">
    ${secHead('feed', 'h-freshness', 'Data &amp; broker checks', '<span class="res-state" id="freshnessSummary"></span>')}
    <dl class="facts-dl src-dl" id="freshnessRows" style="${columns}"></dl>
    <p class="sub">Fleet settings stay current until replaced.</p>
    <div role="group" id="recordCoverage" aria-labelledby="h-record-coverage">
      <h3 class="src-h" id="h-record-coverage" style="margin:16px 0 8px">Record coverage</h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,21em),1fr));gap:8px">
        <div class="res-state" id="historyCoverage"></div>
        <div class="res-state" id="resultsCoverage"></div>
      </div>
    </div>
  </section>
  <section class="card hcard" aria-labelledby="h-desk-status">
    ${secHead('desk', 'h-desk-status', 'Paper desks', '<span id="deskStatusSummary"></span>')}
    <dl class="facts-dl src-dl" id="deskStatusRows" style="${columns}"></dl>
  </section>`;
}

// A tick changes ages, but the underlying records only change on a new read.
const historyCoverage = new WeakMap(), resultsCoverage = new WeakMap();
function cachedCoverage(state, cache, summarize) {
  const value = state?.value;
  if (!value || typeof value !== 'object' || state.state === 'unavailable' || state.reason === 'auth_required') return null;
  if (!cache.has(value)) cache.set(value, summarize(state));
  return cache.get(value);
}

// Keep coverage separate from the most recent check. A complete record can
// still be late, and a fresh update can still contain gaps.
function coverageHtml(tone, label) {
  const [detail, range] = label.split('\n');
  const dates = range ? `\n<span class="sub" style="display:block">${esc(range)}</span>` : '';
  return `<div style="background:var(--sunken);border-radius:10px;padding:8px 10px;min-height:calc(2lh + 16px);height:100%;text-wrap:balance">
    ${st(tone, `<strong>${esc(detail)}</strong>${dates}`)}
  </div>`;
}

// Keep the same two-column divider when the phone's default facts stack.
const statusCell = 'display:flex;align-items:center;flex-wrap:wrap;gap:2px 8px;justify-content:space-between;border-top:1px solid var(--line);padding-top:9px;font-size:clamp(13px,3.55vw,14px)';

function renderFreshness(ctx) {
  const rows = M.freshnessRows(ctx);
  const { summary, tone, issues } = M.freshnessSummary(rows);
  // The rows already name each problem. Keep the full spoken summary too.
  const detail = issues ? `<span class="vh"> ${esc(issues.join(', '))}.</span>` : '';
  patch($('#freshnessSummary'), st(tone, esc(summary)) + detail);
  const signedOut = M.signedOut(ctx.feeds, ctx.states);
  const group = $('#recordCoverage');
  if (group && group.hidden !== signedOut) group.hidden = signedOut;
  const history = signedOut ? null : cachedCoverage(ctx.states?.history ?? ctx.feeds?.history, historyCoverage, M.historyCoverageSummary);
  const results = signedOut ? null : cachedCoverage(ctx.states?.results ?? ctx.feeds?.results, resultsCoverage, M.resultsCoverageSummary);
  // Both slots keep their two lines while the independent reads arrive.
  const historyTone = !history ? 'none' : history.gapCount ? 'warn' : 'ok';
  const resultsTone = results?.incomplete ? 'warn' : results?.count ? 'ok' : 'none';
  patch($('#historyCoverage'), signedOut ? '' : coverageHtml(historyTone, history?.label ?? 'History\nDates unavailable'));
  patch($('#resultsCoverage'), signedOut ? '' : coverageHtml(resultsTone, results?.label ?? 'Results\nTrade count unavailable'));
  patch($('#freshnessRows'), rows.map(row => {
    const when = ageSpan(`freshness.${row.key}`, row.age);
    const why = row.reason ? ` <span class="ink2" style="flex-basis:100%">${esc(row.reason)}</span>` : '';
    return `<dt>${esc(row.label)}</dt><dd style="${statusCell}">${st(row.tone, esc(row.state))} ${when}${why}</dd>`;
  }).join(''));
}

function renderDeskStatus(ctx) {
  const counts = Array.isArray(ctx.states.positions?.value) ? positionCounts(ctx.states) : null;
  const { summary, rows } = M.deskStatusSummary(ctx, counts);
  patch($('#deskStatusSummary'), esc(summary));
  patch($('#deskStatusRows'), rows.map(row => {
    const check = row.checkIn;
    const when = check?.age ? ` ${ageSpan(`checkIn.${row.key}`, check.age)}` : '';
    const status = check ? `<span style="display:flex;flex-wrap:wrap;align-items:center;gap:0 6px">${st(check.tone, esc(check.state))}${when}</span> ` : '';
    return `<dt style="display:flex;flex-wrap:wrap;align-items:center;gap:2px 8px;overflow-wrap:anywhere"><strong class="ink2" style="min-width:2.5em;font-size:14px">${esc(row.label)}</strong> ${st(row.tone, esc(row.state))}</dt>
      <dd style="${statusCell}">${status}<span class="ink2">${esc(row.positions)}</span></dd>`;
  }).join(''));
}

function runtimeSection() {
  return `<section class="set-sec" id="set-runtime" aria-labelledby="h-rt">
    ${secHead('gauge', 'h-rt', 'Runtime state', 'Read-only. Secrets, tokens and full account numbers stay hidden.')}
    <div class="rt" id="rtRows"></div>
  </section>`;
}

function accountStartSection() {
  return `<section class="set-sec" id="set-account" aria-labelledby="h-account">
    ${secHead('wallet', 'h-account', 'Account start', 'The paper account’s starting balance in EUR includes cash and kept holdings.')}
    <p id="accountStartSummary" class="account-start-summary" role="status" aria-live="polite"></p>
    <p id="accountStartReason" class="sub"></p>
    <div class="account-start-actions"><button type="button" class="btn" id="accountStartEdit" aria-expanded="false" aria-controls="accountStartForm">Edit account start</button>
      <button type="button" class="btn" id="accountStartRetry">Refresh account start</button></div>
    <form id="accountStartForm" class="account-start-form" hidden novalidate aria-label="Edit account start" aria-describedby="accountStartHelp accountStartMessage">
      <fieldset id="accountStartFields">
        <legend class="vh">Account start amount and date</legend>
        <p id="accountStartHelp" class="sub">Use a decimal point or comma, without thousands separators. Review the amount and date before saving.</p>
        <div class="account-start-inputs">
          <label for="accountStartAmount">Amount in EUR<input id="accountStartAmount" class="inp" inputmode="decimal" autocomplete="off" aria-invalid="false" aria-describedby="accountStartHelp accountStartAmountError" required><span id="accountStartAmountError" class="sub"></span></label>
          <label for="accountStartDate">Start date<input id="accountStartDate" class="inp" type="date" min="0001-01-01" max="9999-12-31" aria-invalid="false" aria-describedby="accountStartDateError" required><span id="accountStartDateError" class="sub"></span></label>
        </div>
        <label class="check"><input id="accountStartClear" type="checkbox">Leave account start unset and hide the whole account's 'Since start'</label>
        <div class="account-start-actions"><button type="button" class="btn" id="accountStartReview">Review changes</button>
          <button type="button" class="btn" id="accountStartCancel">Cancel</button></div>
        <div id="accountStartReviewBox" hidden>
          <p id="accountStartBefore"></p><p id="accountStartAfter"></p>
          <label class="check"><input id="accountStartConfirmed" type="checkbox">I reviewed the account start amount and date</label>
          <button type="submit" class="btn primary" id="accountStartSave" disabled>Save account start</button>
        </div>
      </fieldset>
    </form>
    <p id="accountStartMessage" class="sub" role="status" aria-live="polite"></p>
  </section>`;
}

function renderAccountStart() {
  if (boardSession.signedOut()) return;
  if (accountSaveAbandoned) {
    accountSaveAbandoned = false;
    resetAccountReview();
  }
  const snapshot = boardSettingsState(), row = M.accountStartRow(snapshot);
  patch($('#accountStartSummary'), esc(row.text));
  patch($('#accountStartReason'), esc(row.note));
  $('#accountStartEdit').disabled = accountBusy || !row.editable;
  $('#accountStartRetry').disabled = accountBusy;
  $('#accountStartFields').disabled = accountBusy;
  $('#accountStartReview').disabled = accountBusy || !row.editable;
  if (accountReview && (!row.editable || accountReview.baseReason !== snapshot.reason ||
      accountReview.base !== M.accountStartBase(snapshot.accountStart))) {
    accountReview = null;
    $('#accountStartReviewBox').hidden = true;
    $('#accountStartConfirmed').checked = false;
    $('#accountStartMessage').textContent = 'The saved account start changed or could not be checked. Review again before saving.';
  }
  $('#accountStartSave').disabled = accountBusy || !row.editable || !accountReview || !$('#accountStartConfirmed').checked;
}

const accountDraft = () => ({ amount: $('#accountStartAmount').value, date: $('#accountStartDate').value, clear: $('#accountStartClear').checked });
function accountStartErrors(errors = {}) {
  for (const [field, name] of [['amount', 'Amount'], ['date', 'Date']]) {
    $(`#accountStart${name}`).setAttribute('aria-invalid', String(Boolean(errors[field])));
    $(`#accountStart${name}Error`).textContent = errors[field] ?? '';
  }
}
function resetAccountReview() {
  accountStartErrors();
  accountReview = null;
  $('#accountStartReviewBox').hidden = true;
  $('#accountStartConfirmed').checked = false;
  $('#accountStartMessage').textContent = '';
  const clear = $('#accountStartClear').checked;
  $('#accountStartAmount').disabled = clear;
  $('#accountStartDate').disabled = clear;
  renderAccountStart();
}
function reviewAccountStart() {
  if (accountBusy) return;
  const result = M.reviewAccountStart(accountDraft(), boardSettingsState());
  accountStartErrors(result.errors);
  if (result.error) {
    accountReview = null;
    $('#accountStartReviewBox').hidden = true;
    $('#accountStartConfirmed').checked = false;
    $('#accountStartMessage').textContent = result.error;
    renderAccountStart();
    const first = result.errors?.amount ? 'Amount' : result.errors?.date ? 'Date' : null;
    if (first) $(`#accountStart${first}`).focus();
    return;
  }
  accountReview = result;
  $('#accountStartBefore').textContent = `Before: ${result.before}`;
  $('#accountStartAfter').textContent = `After: ${result.after}`;
  $('#accountStartConfirmed').checked = false;
  $('#accountStartReviewBox').hidden = false;
  $('#accountStartMessage').textContent = '';
  renderAccountStart();
  $('#accountStartConfirmed').focus();
}
async function saveAccountStart(event) {
  event.preventDefault();
  renderAccountStart();
  if (accountBusy || !accountReview || !$('#accountStartConfirmed').checked) return;
  // Rebuild from the controls so even an unannounced edit cannot send a
  // different value from the one the reader reviewed.
  const checked = M.reviewAccountStart(accountDraft(), boardSettingsState());
  if (checked.error || JSON.stringify(checked.value) !== JSON.stringify(accountReview.value)) {
    resetAccountReview(); $('#accountStartMessage').textContent = 'Review the current amount and date before saving.'; return;
  }
  accountBusy = true; renderAccountStart();
  $('#accountStartMessage').textContent = 'Saving account start…';
  const generation = ++accountSaveGeneration;
  const result = await saveBoardSettings(accountReview.value);
  if (generation !== accountSaveGeneration || result.abandoned) return;
  accountBusy = false;
  if (boardSession.signedOut()) return;
  accountReview = null;
  $('#accountStartConfirmed').checked = false;
  $('#accountStartReviewBox').hidden = true;
  if (result.ok) {
    $('#accountStartForm').hidden = true;
    $('#accountStartEdit').setAttribute('aria-expanded', 'false');
  }
  renderAccountStart();
  $('#accountStartMessage').textContent = result.ok ? 'Account start saved for this board.' : `Account start was not confirmed as saved: ${result.error} Refresh before retrying; your draft is kept.`;
  if (!document.body?.dataset.screen || document.body.dataset.screen === 'settings')
    (result.ok ? $('#accountStartEdit') : $('#accountStartRetry')).focus();
  rerender('board-settings');
}

function groupSection(g) {
  return `<section class="set-sec" id="set-${g.id}" aria-labelledby="h-${g.id}">
    ${secHead(g.icon, `h-${g.id}`, esc(g.title), esc(g.purpose))}
    <div class="fields" id="grp-${g.id}"></div>
  </section>`;
}

function howSection() {
  return `<section class="set-sec" id="set-how" aria-labelledby="h-how">
    ${secHead('help', 'h-how', 'How fleet settings work', `${term('fleet', 'Fleet settings')} apply only to paper desks and cannot place trades.`)}
    <ol class="how">
      <li><span class="n">1</span><span>On larger screens, edits in <b>Settings</b> start a draft. Learn explains each field.</span></li>
      <li><span class="n">2</span><span><b>Review changes</b> shows each value before and after the edit.</span></li>
      <li><span class="n">3</span><span>The checkbox enables <b>Confirm review</b> for this draft only.</span></li>
      <li><span class="n">4</span><span><b>${term('send')}</b> saves a new version. JoeDesk can’t confirm when Amy and the desks read it.</span></li>
      <li><span class="n">5</span><span><b>Save draft</b> keeps edits in this browser. <b>Discard</b> removes them. Your browser warns before you leave with unsaved edits.</span></li>
    </ol>
    <p class="sub how-end">Passwords, tokens, broker access and the ${term('halt', 'emergency stop')} stay outside JoeDesk. Themes stay in this browser.</p>
  </section>`;
}

function sourceSection() {
  const sources = Object.entries(M.SOURCES);
  // Hide the closed content box explicitly so the mounted cells still
  // expose their innerText in Chrome (the AC-27 source inventory).
  return `<section class="set-sec" id="set-source" aria-labelledby="h-src">
    ${secHead('file', 'h-src', 'Where this is defined', 'The file and version JoeDesk reads.')}
    <dl class="facts-dl src-dl" id="srcFacts"></dl>
    <style>
      #set-source details:not([open])::details-content { display: none; }
      #set-source summary { width: 100%; padding-inline: 8px; outline-offset: -2px; scroll-margin-block: 114px; }
      #set-source .src-h { display: inline; margin: 0; }
    </style>
    <details class="ver-more">
      <summary><h3 class="src-h" id="h-sources">One home per setting (${sources.length})</h3></summary>
      <p class="sub" id="source-note">Each setting comes from one key. The last column is for reference only.</p>
      <table class="tbl src-tbl" aria-labelledby="h-sources" aria-describedby="source-note"><thead><tr><th>Setting</th><th>Read from</th><th>Not an input</th></tr></thead><tbody>
        ${sources.map(([k, note]) => `<tr><td>${esc(M.FIELD[k].label)}</td><td><code>${breakable(`fleet-config.json#${k}`)}</code></td><td class="ink2">${esc(note).replaceAll('/', '/<wbr>')}</td></tr>`).join('')}
      </tbody></table>
    </details>
  </section>`;
}

function logSection() {
  return `<section class="set-sec" id="set-log" aria-labelledby="h-log">
    ${secHead('log', 'h-log', 'Change log', 'Each send lists the sender and setting names. Secret values are never logged.')}
    <ul class="log" id="log"></ul>
  </section>`;
}

function appearanceSection() {
  return `<section class="set-sec" id="set-appearance" aria-labelledby="h-app">
    ${secHead('palette', 'h-app', 'Appearance', 'Saved in this browser only.')}
    <div class="fields">
      <div class="field"><div><div class="f-l">Theme</div><p class="f-h">The header also switches between light and dark.</p></div>
        <div class="f-in"><div class="seg theme-seg" role="group" aria-label="Theme">
          <button type="button" data-themeopt="light" aria-pressed="false">${icon('sun')}Light</button><button type="button" data-themeopt="dark" aria-pressed="false">${icon('moon')}Dark</button><button type="button" data-themeopt="system" aria-pressed="false">${icon('monitor')}System</button>
        </div></div></div>
    </div>
  </section>`;
}

// Version history titles; a trade term in an old title keeps its explanation.
const versionTitle = text => esc(text).replace(/\bFleet Config\b/g, () => term('fleet', 'Fleet Config'));
const RECENT_RELEASES = 6;
const versionItems = (history, when) => history.map(v => `<li><span class="t${v.versionScheme ? ' product-version' : ''}"${v.versionScheme ? ` data-product-version="${esc(v.version)}" data-version-scheme="${esc(v.versionScheme)}"` : ''}>${esc(v.version)}</span>${when(v.date) ? ` <span class="m">${when(v.date)}</span>` : ''}<p>${versionTitle(v.title)}</p></li>`).join('');
function aboutSection() {
  const history = globalThis.JoeVersion?.VERSION_HISTORY ?? [];
  const when = date => (/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? `${Number(date.slice(8))}${NB}${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}` : '');
  const recent = history.slice(0, RECENT_RELEASES);
  const older = history.slice(RECENT_RELEASES);
  return `<section class="set-sec" id="set-about" aria-labelledby="h-about">
    ${secHead('about', 'h-about', 'About', 'JoeDesk is a read-only paper board: no broker access, no order placement.')}
    <ul class="ver ver-recent">${history.length ? versionItems(recent, when) : '<li><p>The version history is not available.</p></li>'}</ul>
    ${older.length ? `<details class="ver-more"><summary>Older releases (${older.length})</summary><ul class="ver ver-older">${versionItems(older, when)}</ul></details>` : ''}
  </section>`;
}

function buildSkeleton() {
  for (const { nav, main, sections } of Object.values(pages)) {
    const root = $(nav), list = `${root.id}Links`;
    const links = sections.map((s, i) => `<a href="#${s.screen}/${s.id}" data-sec="${s.id}"${i === 0 ? ' class="on" aria-current="true"' : ''}>${icon(s.icon)}<span>${esc(s.nav)}</span></a>`).join('');
    root.innerHTML = `<button type="button" class="set-jump" aria-expanded="false" aria-controls="${list}" hidden>
      <span>Sections</span><strong>${esc(sections[0].nav)}</strong>${icon('chev-d')}</button>
      <div class="set-links" id="${list}">${links}</div>`;
    $(main).innerHTML = sections.map(s => s.render()).join('');
  }
}

// ---------- Fleet setting fields ----------
const loaded = () => Boolean(state.config);
function readOnly(text, why, tone = 'lock') {
  return `<div class="ro">${icon(tone)}<span data-value>${text}</span></div>${why ? `<div class="ro-why">${why}</div>` : ''}`;
}
function fixedValue(f, v) {
  if (f.x.policy) return esc(M.POLICY[v] ?? v);
  return `<span class="mono">${breakable(v)}</span>`;
}
const phoneValue = html => `<div class="ro phone-only"><span data-value>${html}</span></div>`;
// Under a control: its Saved line, then what Review changes found wrong with it.
const savedHtml = f => `<div class="f-saved dsk" data-saved="${f.key}" aria-hidden="true"></div><span class="vh dsk" id="${fieldId(f.key)}-saved" hidden></span><p class="f-err dsk" data-error="${f.key}" hidden>${icon('stop')}<span id="${fieldId(f.key)}-error"></span></p>`;

function keepControl(f) {
  const floor = `<p class="kfloor">${icon('keep')}<span><span class="mono">SXR8</span> and <span class="mono">TSLA</span> are always kept</span></p>`;
  if (!loaded()) return `${floor}${readOnly('Other kept symbols are hidden', '', 'ring')}`;
  const shown = esc(M.display(f, state.base[f.key]));
  return `${floor}<label class="sub dsk f-sub" for="${fieldId(f.key)}">Other kept symbols, separated by commas</label>
    <input class="inp mono dsk" id="${fieldId(f.key)}" data-field="${f.key}" value="${esc(state.draft[f.key])}" autocomplete="off" spellcheck="false">
    ${phoneValue(shown)}${savedHtml(f)}`;
}

function controlHtml(f) {
  if (f.type === 'symbols') return keepControl(f);
  if (!loaded()) return readOnly('Not available', '', 'ring');
  const v = state.draft[f.key], id = fieldId(f.key), label = esc(f.label);
  const phone = phoneValue(esc(M.display(f, state.base[f.key])));
  const saved = savedHtml(f);
  if (f.type === 'int' || f.type === 'pct') {
    const unit = f.type === 'pct' ? '%' : esc(f.x.unit);
    const meter = f.type === 'pct' ? `<div class="meter dsk" role="img" aria-label="${esc(v)}${NB}% kept free" data-meter-box="${f.key}"><i data-meter="${f.key}" style="width:${Math.max(0, Math.min(100, Number(v) || 0))}%"></i></div>` : '';
    return `<div class="stepper dsk"><button type="button" data-bump="-1" data-for="${f.key}" aria-label="Lower ${label}">${icon('minus')}</button><input id="${id}" data-field="${f.key}" inputmode="numeric" value="${esc(v)}" aria-label="${label}" autocomplete="off"><span class="u">${unit}</span><button type="button" data-bump="1" data-for="${f.key}" aria-label="Raise ${label}">${icon('plus')}</button></div>${meter}${phone}${saved}`;
  }
  if (f.type === 'num') return `<div class="affix dsk"><span class="ax">€</span><input class="inp" id="${id}" data-field="${f.key}" inputmode="decimal" value="${esc(v)}" aria-label="${label}, in euros" autocomplete="off"></div>${phone}${saved}`;
  if (f.type === 'time') return `<div class="affix dsk time"><span class="ax">${icon('clock')}</span><input class="inp mono" id="${id}" data-field="${f.key}" value="${esc(v)}" aria-label="${label}, 24-hour Vienna time" autocomplete="off" spellcheck="false"></div>${phone}${saved}`;
  if (f.type === 'switch') return `<button type="button" role="switch" class="switch dsk" id="${id}" data-switch="${f.key}" aria-checked="${v === f.x.on}"><span class="tr" aria-hidden="true"></span><span>${esc(f.x.text)}</span></button>${phone}${saved}`;
  if (f.type === 'routine') return `<input class="inp mono dsk" id="${id}" data-field="${f.key}" value="${esc(v)}" aria-label="${label}" autocomplete="off" spellcheck="false">${phone}${saved}`;
  return `<input class="inp dsk" id="${id}" data-field="${f.key}" value="${esc(v)}" aria-label="${label}" autocomplete="off">${phone}${saved}`;
}

function readOnlyControl(f, config) {
  // The connections' line names their item keys, with or without the values.
  const perEntry = f.type === 'entries' ? `Read-only · ${M.ITEM_KEYS[f.key].map(leafCode).join(' and ')} per connection` : '';
  if (!config) return readOnly('Not available', perEntry, 'ring');
  const v = M.get(config, f.key);
  if (f.type === 'fixed') return readOnly(fixedValue(f, v), f.x.why ?? 'Fixed by the settings format');
  if (f.type === 'entries') return readOnly(v.map(e => `<span class="entry"><span class="mono">${esc(e.id)}</span> · ${esc(e.label)}</span>`).join(''), perEntry);
  if (f.type === 'refs') return readOnly(v.length ? v.map(r => `<span class="secret"><span class="mono">${esc(r)}</span><span class="redacted">${icon('lock')}redacted</span></span>`).join('') : 'None declared', 'Reference names only');
  return '';
}

// The wake windows' item keys follow their key: "· each window: id · days · …".
// The connections' item keys are named in their read-only line.
const fieldLeft = f => {
  const lab = f.x.dot ? st(f.x.dot, esc(f.label)) : `<span>${esc(f.label)}</span>`;
  const items = f.type === 'windows' ? ` <span class="key-each">· each window: ${M.ITEM_KEYS[f.key].map(leafCode).join(' · ')}</span>` : '';
  const hint = f.help ? `<p class="f-h">${esc(f.help)}</p>` : '';
  return `<div class="f-k"><div class="f-l">${lab}${learnBtn(`f:${f.key}`)}</div>${hint}${keyCode(f.key)}${items}</div>`;
};

// A desk can first appear in any window. Keep saved IDs available even if
// the draft removes their last assignment, so the operator can undo it.
function windowDesks(ws) {
  const saved = M.windowsOf(state.base['cadence.wakeWindows']) ?? [];
  return [...new Set([...M.DESK_IDS, ...saved.flatMap(w => w.desks), ...ws.flatMap(w => w.desks)])];
}
function windowsHtml(f) {
  const left = fieldLeft(f);
  if (!loaded()) return `<div class="field ww" data-row="${f.key}">${left}<div class="f-in">${readOnly('Not available', '', 'ring')}</div></div>`;
  const ws = M.windowsOf(state.draft[f.key]) ?? [];
  const desks = windowDesks(ws);
  const rows = ws.map((w, i) => {
    const n = i + 1;
    return `<div class="wrow dsk" data-wrow="${i}">
      <div class="wgrid">
        <div class="times">
          <input class="inp mono wn" data-ww="${i}" data-wk="id" value="${esc(w.id)}" aria-label="Wake window ${n} name" autocomplete="off" spellcheck="false">
          <input class="inp mono wt" data-ww="${i}" data-wk="from" value="${esc(w.from)}" aria-label="Wake window ${n} start, Vienna time" autocomplete="off" spellcheck="false"><span>to</span>
          <input class="inp mono wt" data-ww="${i}" data-wk="until" value="${esc(w.until)}" aria-label="Wake window ${n} end, Vienna time" autocomplete="off" spellcheck="false">
        </div>
        <div class="togs" role="group" aria-label="Wake window ${n} days">${M.DAYS.map(d => `<button type="button" class="tog" data-wday="${i}" data-d="${d}" aria-pressed="${w.days.includes(d)}">${M.DAY_NAME[d]}</button>`).join('')}</div>
        <div class="togs" role="group" aria-label="Wake window ${n} desks">${desks.map(d => `<button type="button" class="tog" data-wdesk="${i}" data-d="${esc(d)}" aria-pressed="${w.desks.includes(d)}">${esc(M.deskName(d))}</button>`).join('')}</div>
      </div>
      <button type="button" class="btn quiet" data-wwdel="${i}" aria-label="Remove wake window ${n}">${icon('trash')}Remove</button>
    </div>`;
  }).join('');
  // Phones: one tinted block per saved window, its name and times, then its days and desks.
  const saved = M.windowsOf(state.base[f.key]) ?? [];
  const shown = saved.length ? `<div class="phone-only ww-ph">${saved.map(w => { const l = M.windowLines(w); return `<p class="wph" data-value><span><b>${esc(l.id)}</b> · ${esc(l.times)}</span><span class="wph-2">${esc(l.rest)}</span></p>`; }).join('')}</div>`
    : phoneValue('No wake windows');
  return `<div class="field ww" data-row="${f.key}">${left}<div class="f-in ww-in" id="${fieldId(f.key)}" role="group" aria-label="${esc(f.label)}">
    ${shown}
    <div class="ww-list dsk">${rows || '<p class="ww-none">No wake windows yet.</p>'}</div>
    <div class="ww-add dsk"><button type="button" class="btn" id="wwAdd"${ws.length >= M.MAX_WINDOWS ? ' disabled' : ''}>${icon('plus')}Add wake window</button></div>
    ${savedHtml(f)}
  </div></div>`;
}

function fieldHtml(f, config) {
  if (f.type === 'windows') return windowsHtml(f);
  const right = M.EDITABLE.includes(f.key) ? controlHtml(f) : readOnlyControl(f, config);
  return `<div class="field" data-row="${f.key}">${fieldLeft(f)}<div class="f-in">${right}</div></div>`;
}
const routineHealth = () => `<div class="field" data-row="routine-health"><div class="f-k"><div class="f-l"><span>Routine health</span></div></div>
  <div class="f-in">${readOnly('Not reported yet', 'JoeDesk doesn’t receive run reports.', 'ring')}</div></div>`;

function windowsShape() {
  const ws = state.draft ? M.windowsOf(state.draft['cadence.wakeWindows']) : null;
  return ws && [ws.length, windowDesks(ws)];
}
function renderFields(force = false) {
  const config = state.config;
  const key = JSON.stringify([config?.rev ?? null, config ? 1 : 0, windowsShape(), state.base?.['desks.keep'] ?? null]);
  if (!force && key === fieldsKey) return false;
  fieldsKey = key;
  for (const g of M.GROUPS) {
    const html = g.fields.map(f => fieldHtml(f, config)).join('') + (g.id === 'cadence' ? routineHealth() : '');
    patch($(`#grp-${g.id}`), html);
  }
  syncDraft();
  return true;
}

// The draft's own marks: the Saved line, the reserve meters, the
// controls' values when they changed by a button, never under the caret.
// The Saved line always holds the saved value and is only shown when the
// draft differs, so its box is sized before any edit and showing it moves
// nothing. One line; the control describes the complete saved text to assistive tech.
function syncDraft() {
  if (!state.base) return;
  const ch = new Set(M.changes(state));
  for (const el of $$('#setMain [data-saved]')) {
    const k = el.dataset.saved, on = ch.has(k);
    const text = `${state.readAvailable ? 'Saved' : 'Last good'}: ${M.savedText(M.FIELD[k], state.base[k])}`;
    if (el.textContent !== text) el.textContent = text;
    el.title = text;
    if (el.classList.contains('on') !== on) el.classList.toggle('on', on);
    const description = document.getElementById(`${fieldId(k)}-saved`);
    if (description.textContent !== text) description.textContent = text;
    description.hidden = !on;
    describe(document.getElementById(fieldId(k)), '-saved', on ? description.id : null);
  }
  syncErrors();
  for (const el of $$('#setMain [data-field]')) {
    if (el !== document.activeElement && el.value !== state.draft[el.dataset.field]) el.value = state.draft[el.dataset.field];
  }
  for (const el of $$('#setMain [data-switch]')) el.setAttribute('aria-checked', String(state.draft[el.dataset.switch] === M.FIELD[el.dataset.switch].x.on));
  for (const el of $$('#setMain [data-meter]')) {
    const v = state.draft[el.dataset.meter], pct = /^\d+$/.test(String(v).trim()) ? Math.max(0, Math.min(100, Number(v))) : 0;
    el.style.width = `${pct}%`;
    el.parentElement.setAttribute('aria-label', `${String(v).trim()}${NB}% kept free`);
  }
  const ws = M.windowsOf(state.draft['cadence.wakeWindows']) ?? [];
  for (const el of $$('#setMain [data-ww]')) { const w = ws[Number(el.dataset.ww)]; if (w && el !== document.activeElement && el.value !== w[el.dataset.wk]) el.value = w[el.dataset.wk]; }
  for (const el of $$('#setMain [data-wday]')) { const w = ws[Number(el.dataset.wday)]; if (w) el.setAttribute('aria-pressed', String(w.days.includes(el.dataset.d))); }
  for (const el of $$('#setMain [data-wdesk]')) { const w = ws[Number(el.dataset.wdesk)]; if (w) el.setAttribute('aria-pressed', String(w.desks.includes(el.dataset.d))); }
}

// One description of a control by its id's ending ("-saved", "-error"), added
// or removed beside any other; unchanged attributes are left alone.
function describe(el, ending, id) {
  const old = el.getAttribute('aria-describedby') ?? '';
  const ids = old.split(/\s+/).filter(token => token && !token.endsWith(ending));
  // The error is read first: it is what the reader came to fix.
  if (id) ids[ending === '-error' ? 'unshift' : 'push'](id);
  const next = ids.join(' ');
  if (next === old) return;
  if (next) el.setAttribute('aria-describedby', next); else el.removeAttribute('aria-describedby');
}
// The control a refused value is fixed in. A wake window's error names its
// window and part; days and desks are fixed from their first button.
function errorControl(key, { at }) {
  if (!at) return document.getElementById(fieldId(key));
  return $(at.part === 'days' ? `#setMain [data-wday="${at.window}"]` : at.part === 'desks' ? `#setMain [data-wdesk="${at.window}"]`
    : `#setMain [data-ww="${at.window}"][data-wk="${at.part}"]`);
}
// Each refused field says what is wrong under its control until it is fixed.
let refused = new Set();
function syncErrors() {
  const now = new Set();
  for (const el of $$('#setMain [data-error]')) {
    const key = el.dataset.error, error = state.errors[key] ?? null, text = document.getElementById(`${fieldId(key)}-error`);
    if (text.textContent !== (error?.message ?? '')) text.textContent = error?.message ?? '';
    if (el.hidden !== !error) el.hidden = !error;
    const control = error && errorControl(key, error);
    if (!control) continue;
    now.add(control);
    describe(control, '-error', text.id);
    // A day or desk toggle is a button, which has no invalid state of its own.
    if (control.matches('input') && control.getAttribute('aria-invalid') !== 'true') control.setAttribute('aria-invalid', 'true');
  }
  for (const el of refused) if (!now.has(el)) { describe(el, '-error', null); el.removeAttribute('aria-invalid'); }
  refused = now;
}

// ---------- Runtime state (read-only, seven rows) ----------
const rtRow = (ic, label, value, source) => `<div class="rt-row"><div class="lab">${icon(ic)}<span>${label}</span></div><div class="val">${value}</div><div class="src"><code>${source}</code></div></div>`;
// Reserve the complete health report at the current width and font. Hidden
// text shares the visible cell, so changing health never moves later rows.
const rtReserve = (html, sizing) => `<div class="rt-reserve">${html}<span class="rt-sizing" aria-hidden="true">${st('none', esc(sizing))}</span></div>`;
// These short readings can each gain a line as seconds turn into hours.
const timedValue = html => `<div style="display:grid;align-content:center;min-height:2lh">${html}</div>`;
const EXECUTOR_SIZING = `Degraded · results capture failing — trading continues · ${ledgerSize({ ledgerBytes: 999900000000000, ledgerCapBytes: 999900000000000 }).text} · emergency stop on · broker not reachable · brakes off · checked 23:59:59`;
const ACCOUNT_SIZING = 'Account number not reported · total not reported · last update had an unknown format · checked 999 days ago · last good total, 999 days ago · last update repeated an old one';
// A value with its panel's own state: the fresh words, or the words plus the state.
function withState(cell, key, tone, html, held) {
  const p = statePhrase(cell, key, held);
  if (p.state === 'fresh') return st(tone, html);
  return st(tone === 'bad' ? 'bad' : p.tone, `${html} · ${p.text}`);
}
function runtimeHtml(ctx) {
  const { states, feeds, now } = ctx;
  const data = feeds.data?.value ?? null, fleet = loadedConfig(ctx);
  const rows = [];
  const mode = data && fleet ? 'the board data and the fleet settings both say paper' : data ? 'the board data says paper; the fleet settings have not reported'
    : fleet ? 'the fleet settings say paper; the board data has not reported' : 'fixed in this phase; neither the board data nor the fleet settings have reported';
  rows.push(rtRow('paper', 'Trading mode', `<span class="st">${icon('paper')}<span>Paper · ${mode}</span></span>`, 'mode'));
  const notReported = (cell) => st('none', `Not reported${cell?.reason && cell.reason !== 'feed_not_received' ? ` · ${esc(cellReason(cell.reason))}` : ''}`);
  const halt = states.halt;
  const stop = halt?.value == null ? notReported(halt)
    : halt.value ? st('bad', `On · ${esc(cellReason(data?.safety.haltReason ?? halt.reason ?? 'halt_on'))}`)
      : withState(halt, 'rt.halt', 'ok', 'Off · paper trading is not paused');
  rows.push(rtRow('stop', term('halt'), timedValue(stop), 'safety.halt'));
  let broker;
  if (!data || !states.gateway?.value) broker = notReported(states.gateway);
  else {
    const b = brokerState(states, data), g = data.safety.gateway, ago = brokerCheckAge(states, data);
    const words = b.word === 'OK' ? `Answering · checked ${ageSpan('rt.broker', `${age(ago)} ago`)} (${timeHMS(g.checkedAt)})`
      : b.word === 'down' ? `Down · ${esc(cellReason(g.reason))}` : b.word === 'degraded' ? `Unstable · ${esc(cellReason(g.reason))}`
        : `Not confirmed · ${ago == null ? 'no check-in time' : `last checked ${ageSpan('rt.broker', `${age(ago)} ago`)}`}`;
    broker = st(b.tone, words);
  }
  rows.push(rtRow('plug', term('broker'), timedValue(broker), 'safety.gateway'));
  const exCell = states.executor, ex = exCell?.value;
  let executor;
  if (!ex) executor = notReported(exCell);
  else {
    const { status, tone, reason } = executorPresentation(ex, data?.safety.halt), ledger = ledgerSize(ex);
    const healthReason = ['results_capture_failed', 'ledger_size_limit'].includes(ex.reason);
    const parts = [status, ...(reason && healthReason ? [esc(reason)] : []), ...(ledger ? [`<span role="group" title="${esc(ledger.title)}" aria-label="${esc(ledger.title)}">${esc(ledger.text)}</span>`] : []), ...(ex.halt ? ['emergency stop on'] : []), `broker ${ex.gatewayReachable ? 'reachable' : 'not reachable'}`, `${term('brakes', 'brakes')} ${ex.brakes ? 'on' : 'off'}`, `checked ${timeHMS(ex.checkedAt)}`];
    // Rank capture/ledger health here, with the feed still owning freshness.
    // Other executor reasons keep their existing panel-state copy and tone.
    const runtimeCell = healthReason ? panelState(feeds.data, ex, null, now) : exCell;
    executor = withState(runtimeCell, 'rt.executor', tone, parts.join(' · '));
  }
  rows.push(rtRow('cpu', term('executor'), rtReserve(executor, EXECUTOR_SIZING), 'GET /v1/health on hsb0'));
  let board;
  if (!data) board = st('none', `Not reported · ${esc(cellReason(feeds.data?.reason ?? 'feed_not_received'))}`);
  else {
    const { receipt, frozen } = dataAge(feeds, now);
    const failed = feeds.data.reason ? ` · ${esc(cellReason(feeds.data.reason))}` : '';
    const stuck = frozen !== null && frozen >= STALE_AFTER_S && frozen > (receipt ?? 0) ? ` · unchanged for ${ageSpan('rt.frozen', age(frozen))}` : '';
    const tone = failed || stuck || receipt >= STALE_AFTER_S ? 'warn' : 'ok';
    board = st(tone, `Last numbers ${timeHMS(data.generatedAt)} · ${ageSpan('rt.data', receipt == null ? 'age unknown' : `${age(receipt)} old`)} · refreshes every 15${NB}s${stuck}${failed}`);
  }
  rows.push(rtRow('feed', 'Board data', timedValue(board), 'generatedAt'));
  const health = boardHealthPresentation(states, feeds, now);
  rows.push(rtRow('gauge', term('boardok', 'Board status'), rtReserve(st(health.statusTone, `${esc(health.label)} · ${esc(health.explanation)}`), 'Broker unsure · the broker connection has not checked in — reload; if still old, tell Amy'), 'boardHealth'));
  const acct = states.paperAccount, hint = data?.brokerAccount?.accountHint;
  const who = hint ? term('account', hint) : 'Account number not reported';
  let account;
  if (acct?.value == null && !hint) account = notReported(acct);
  else if (acct?.value == null) account = st('none', `${who} · total not reported${acct?.reason ? ` · ${esc(cellReason(acct.reason))}` : ''}`);
  else account = withState(acct, 'rt.account', 'ok', `${who} · ${money(amountOf(acct.value), acct.value.currency)} · checked ${ageSpan('rt.account.age', `${age(acct.ageSeconds)} ago`)}`, 'last good total');
  rows.push(rtRow('wallet', term('paperacct'), `${rtReserve(account, ACCOUNT_SIZING)}<span class="account-cash-line">${cashCaption(states.paperCash, 'rt.cash')}</span>`, 'brokerAccount.accountHint'));
  return rows.join('');
}

// ---------- Where this is defined, change log ----------
// Both views use the whole accepted log, even when filters hide a year.
const logYear = at => localDay(at).split('-')[0];
function logSpansYears(entries) {
  const year = logYear(entries[0].at);
  return entries.some(e => logYear(e.at) !== year);
}

function logTimestamp(at, showYear, precision) {
  const date = dayDM(at) + (showYear ? NB + logYear(at) : '');
  const hm = viennaTimeHM(at);
  const clock = precision === 'seconds' ? timeHMS(at) + hm.slice(timeHM(at).length) : hm;
  // Wrap after the comma, keeping the repeated-hour suffix with its clock.
  return `${date}, ${clock.replace(' ', NB)}`;
}

function sourceHtml(ctx) {
  const loaded = loadedConfig(ctx), c = state.config ?? loaded, src = ctx.fleetSource, log = ctx.actions;
  const replaced = c && state.readAvailable && M.vnum(loaded?.rev) > M.vnum(c.rev);
  const na = '<span class="muted">Not available</span>';
  const file = src?.path ? `<span class="mono">${breakable(src.path)}</span> · ${src.kind === 'example' ? 'the starter file; nothing has been sent yet' : src.kind === 'stored' ? 'the shared file' : 'kind not reported'}` : 'Not reported';
  const last = log?.entries?.[0];
  const lastText = log?.entries == null ? (log ? 'Unknown · the change log is unavailable' : 'Loading') : last
    ? `${M.actionView(last).word} · ${logTimestamp(last.at, logSpansYears(log.entries), 'minutes')} Vienna · version ${M.vnum(last.revAfter ?? last.revBefore) ?? '—'}` : 'None recorded';
  return [
    ['State', c ? (!state.readAvailable ? 'Unavailable · showing last good' : replaced ? `Replaced · version ${M.vnum(loaded.rev)} is now saved` : 'Current · stays current until replaced') : na],
    ['Format', `${c ? `<span class="mono">${esc(c.$schema)}</span>` : na} ${keyCode('$schema')}`],
    ['Format name', `${c ? `<span class="mono">${esc(c.schema)}</span>` : na} ${keyCode('schema')}`],
    [`${c && !state.readAvailable ? 'Last good' : 'Saved'} ${term('version', 'version')}`, `${c ? `Version ${M.vnum(c.rev)} · <span class="mono">${esc(c.rev)}</span>` : na} ${keyCode('rev')}`],
    [c && !state.readAvailable ? 'Last good saved at' : 'Saved at', `${c ? `${dateTimeFull(c.updatedAt)} Vienna` : na} ${keyCode('updatedAt')}`],
    ['File the board reads', file],
    ['Last sent', lastText],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
}

// A changed setting by its name on this page, its exact key as the tooltip;
// a key this page has no name for shows as the key itself.
const logKey = key => (M.isNamed(key) ? `<span data-log-key="${esc(key)}" title="${esc(key)}">${esc(M.keyName(key))}</span>`
  : `<span class="mono" data-log-key="${esc(key)}">${esc(key)}</span>`);

// Test notices against the whole log, even when no rows match the filter.
function logHtml(ctx, rows = ctx.actions?.entries) {
  const log = ctx.actions;
  if (!log) return '<li class="log-empty">Loading the change log…</li>';
  if (log.entries == null) return `<li class="log-empty">${st('bad', `The change log is unavailable · ${esc(cellReason(log.reason))}`)}</li>`;
  const stale = log.reason ? `<li class="log-empty">${st('warn', `The change log could not be refreshed · ${esc(cellReason(log.reason))}; showing the last good log`)}</li>` : '';
  if (!log.entries.length) return `${stale}<li class="log-empty">Nothing has been sent to the desks yet.</li>`;
  const showYear = logSpansYears(log.entries);
  const arrow = icon('arrow', 'i arr');
  return stale + rows.map(e => {
    const v = M.actionView(e);
    const versions = `Version ${v.versions.from ?? '—'}${v.versions.to != null ? `${arrow}${v.versions.to}` : ''}${v.versions.note ? ` · ${v.versions.note}` : ''}`;
    // .keys is a flex row: one element around the whole list keeps its commas inline.
    const keys = v.keys.length ? `<span>${v.keys.map(logKey).join(', ')}</span>` : '';
    const what = [v.what ? esc(v.what) : '', keys].filter(Boolean).join(' · ');
    const when = logTimestamp(e.at, showYear, 'seconds');
    return `<li data-outcome="${esc(e.outcome)}">${st(v.tone, v.word)}<span class="num" style="white-space:normal">${when}</span><span>${versions}</span><span class="keys">${esc(v.actor)}${what ? ` · ${what}` : ''}</span></li>`;
  }).join('');
}

const logSettingName = key => key ? esc(M.keyName(key)) : 'All settings';
const logSettingStyle = 'min-width:44px;min-height:44px;height:auto;white-space:normal;overflow-wrap:anywhere';

function fitLogOptions(options, target) {
  if (!options.clientHeight) return;
  const inset = options.firstElementChild.offsetTop;
  const limit = Math.round(parseFloat(getComputedStyle(options).maxHeight));
  // Leave the top third of the next row showing. Grid offsets include gaps,
  // wrapped labels and any buttons sharing a row. Short lists size naturally.
  let height = 0;
  if (options.scrollHeight > limit) {
    for (const button of options.children) {
      const edge = button.offsetTop + Math.floor(button.offsetHeight / 3);
      if (edge > limit) break;
      if (button.offsetTop > inset) height = edge;
    }
  }
  options.style.height = height ? `${height}px` : '';
  if (!target) return;
  // Move just the grid, leaving room for the focus outline on either side.
  const top = target.offsetTop - inset, bottom = target.offsetTop + target.offsetHeight + inset;
  if (top < options.scrollTop) options.scrollTop = top;
  else if (bottom > options.scrollTop + options.clientHeight) options.scrollTop = bottom - options.clientHeight;
}

function resizeLogOptions() {
  if (boardSession.signedOut()) return;
  const options = $('#logSettings');
  if (options && !options.hidden) fitLogOptions(options, $(':focus', options));
}

// Use the full accepted log, even when the current outcome has no matches.
function renderLogOptions(entries, setting, opening = false) {
  const options = $('#logSettings');
  if (options.hidden) return;
  const keys = [...new Set(entries?.flatMap(e => e.changedKeys))];
  keys.sort((a, b) => M.keyName(a).localeCompare(M.keyName(b), 'en'));
  const focused = document.activeElement?.dataset.logSetting;
  const changed = patch(options, ['', ...keys].map(key => `<button type="button" class="btn${key === setting ? ' primary' : ''}"
    data-log-setting="${esc(key)}" aria-current="${key === setting}" aria-controls="log"
    style="${logSettingStyle};justify-content:flex-start;text-align:left">${logSettingName(key)}</button>`).join(''));
  if (!changed) return;
  let target;
  if (opening) target = $('[aria-current="true"]', options) ?? options.firstElementChild;
  else if (focused != null) {
    target = $$('button', options).find(button => button.dataset.logSetting === focused);
    (target ?? $('#logSetting')).focus({ preventScroll: true });
  }
  fitLogOptions(options, target);
}

function addLogFilter(list) {
  const section = list.parentElement;
  const choices = { all: 'All', success: 'Sent', failure: 'Not sent', pending: 'Pending' };
  section.insertAdjacentHTML('afterbegin', `<div id="logFilter" style="display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;margin-top:12px">
    <strong id="logFilterLabel">Send outcome</strong>
    <div class="seg" role="group" aria-labelledby="logFilterLabel" style="max-width:100%;flex-wrap:wrap">
      ${Object.entries(choices).map(([outcome, label]) => `<button type="button" data-log-outcome="${outcome}" aria-controls="log" style="min-width:44px;min-height:44px">${label}</button>`).join('')}
    </div>
    <div style="display:flex;align-items:center;gap:8px;max-width:100%;flex-basis:100%">
      <strong id="logSettingLabel">Setting</strong>
      <button type="button" class="btn" id="logSetting" aria-labelledby="logSettingLabel logSettingName"
        aria-expanded="false" aria-controls="logSettings" style="${logSettingStyle}">
        <span id="logSettingName"></span>${icon('chev-d')}
      </button>
    </div>
    <span class="sub" id="logCount" role="status" aria-atomic="true" style="flex-basis:100%"></span>
    <div id="logSettings" role="group" aria-labelledby="logSettingLabel" hidden></div>
  </div>`);
  const filter = section.firstElementChild;
  section.insertBefore(filter, list);
  const toggle = $('#logSetting'), options = $('#logSettings');
  const active = () => !boardSession.signedOut() && document.body.dataset.screen === 'system';
  function disclose(open) {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.querySelector('svg').style.transform = open ? 'rotate(180deg)' : '';
    toggle.focus({ preventScroll: true });
    options.hidden = !open;
    if (open) {
      renderLogOptions(lastCtx.actions?.entries, filter.dataset.setting ?? '', true);
      document.defaultView?.addEventListener('resize', resizeLogOptions);
    } else {
      document.defaultView?.removeEventListener('resize', resizeLogOptions);
      patch(options, '');
    }
  }
  filter.onclick = event => {
    const button = event.target.closest('button');
    if (!button || !active()) return;
    if (button === toggle) return disclose(options.hidden);
    if (button.hasAttribute('data-log-setting')) {
      if (options.hidden) return;
      filter.dataset.setting = button.dataset.logSetting;
      disclose(false);
    }
    renderLog(lastCtx, button.dataset.logOutcome);
  };
  filter.onkeydown = event => {
    if (event.key !== 'Escape' || options.hidden || !active()) return;
    event.preventDefault();
    disclose(false);
  };
  return filter;
}

// Keep both choices on the filter. Ticks and new reads can replace the rows
// without moving focus or going through the Settings edit flow.
function renderLog(ctx, choice) {
  const list = $('#log'), entries = ctx.actions?.entries;
  let filter = $('#logFilter');
  const outcome = choice ?? filter?.querySelector('[data-log-outcome][aria-pressed="true"]')?.dataset.logOutcome ?? 'all';
  const setting = filter?.dataset.setting ?? '';
  const filtered = outcome !== 'all' || !!setting;
  const rows = filtered ? entries?.filter(e => (outcome === 'all' || e.outcome === outcome) &&
    (!setting || e.changedKeys.includes(setting))) : entries;
  patch(list, logHtml(ctx, rows));
  if (!filtered && (entries?.length ?? 0) <= 20) {
    if (filter?.contains(document.activeElement)) $('#h-log').focus({ preventScroll: true });
    if (filter) document.defaultView?.removeEventListener('resize', resizeLogOptions);
    filter?.remove();
    return;
  }
  filter ??= addLogFilter(list);
  for (const button of $$('[data-log-outcome]', filter)) {
    const pressed = String(button.dataset.logOutcome === outcome);
    if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
  }
  patch($('#logSettingName'), logSettingName(setting));
  renderLogOptions(entries, setting);
  const count = entries ? `Showing ${rows.length} of ${entries.length}.` : '';
  const empty = entries?.length && !rows.length ? 'No matches.' : '';
  const clear = !setting ? 'Choose All to clear.' : outcome === 'all' ? 'Choose All settings to clear.'
    : 'Reset with All (outcome) or All settings.';
  patch($('#logCount'), [count, empty, filtered && clear].filter(Boolean).join(' '));
}

// ---------- The edit bar ----------
function renderBar(ctx) {
  const b = M.bar(state, { stored: draftStored() });
  // Inputs must not accept keystrokes that the locked draft would ignore.
  for (const group of M.GROUPS) {
    const fields = $(`#grp-${group.id}`);
    if (fields && fields.inert !== state.busy) fields.inert = state.busy;
  }
  guardLeaving();
  const toneIcon = { ok: 'ok', warn: 'half', bad: 'stop', none: 'ring' }[b.tone];
  const lead = b.state === 'unavailable' ? `${term('fleet', 'Fleet settings')} unavailable` : esc(b.lead);
  const note = `<span class="note-i tone-${b.tone}">${icon(toneIcon)}</span><span class="note-t"><b>${lead}</b>${b.rest ? ` · ${esc(b.rest)}` : ''}</span>`;
  const el = $('#editNote');
  if (lastNote !== note) { el.innerHTML = note; el.dataset.state = b.state; lastNote = note; }
  const set = (id, on) => { const btn = $(id); if (btn.disabled === on) btn.disabled = !on; };
  set('#discardBtn', b.buttons.discard); set('#savePreview', b.buttons.save); set('#reviewBtn', b.buttons.review); set('#sendBtn', b.buttons.send);
  const bar = $('#editbar'), notice = $('#fleetNotice');
  bar.dataset.state = b.state;
  bar.hidden = !M.hasUnsentChanges(state);
  // Keep the result of a send and any read failure visible without a toolbar.
  notice.hidden = !bar.hidden || b.state === 'clean';
  patch(notice, notice.hidden ? '' : note);
}

// ---------- The draft stored in this browser ----------
// Clear only the draft this tab restored or saved. A second tab may have
// replaced it while we were editing or waiting for the server.
let localDraft = null;
function forgetDraft() {
  try {
    if (localDraft !== null && localStorage.getItem(M.PREVIEW_KEY) === localDraft) localStorage.removeItem(M.PREVIEW_KEY);
    localDraft = null;
  } catch { /* storage unavailable */ }
}
function writeDraft() {
  const text = M.previewPayload(state);
  localStorage.setItem(M.PREVIEW_KEY, text);
  localDraft = text;
}
// Read from the storage itself each time: another tab may save or discard there.
let storedSeen = {};
function draftStored() {
  if (!M.isDirty(state)) return false;
  let text = null;
  try { text = localStorage.getItem(M.PREVIEW_KEY); } catch { /* storage unavailable: not saved */ }
  if (storedSeen.text !== text || storedSeen.state !== state) storedSeen = { text, state, stored: M.isStored(text, state) };
  return storedSeen.stored;
}
// Reloading or closing the page with changes that are neither saved here nor
// sent: the browser asks first, in its own words. It listens only while there
// is a draft, so a page without one stays in the browser's Back cache.
let guarding = false;
function askBeforeLeaving(event) {
  if (!M.isDirty(state) || draftStored()) return;
  event.preventDefault();
  event.returnValue = true; // browsers that do not yet read preventDefault here
}
function guardLeaving() {
  const on = M.isDirty(state);
  if (on === guarding) return;
  guarding = on;
  if (on) addEventListener('beforeunload', askBeforeLeaving); else removeEventListener('beforeunload', askBeforeLeaving);
}
// Read once, when the saved settings first arrive. A stranded draft is tried
// again on each other version, while nothing is being edited.
function restoreDraft() {
  const stranded = state.stranded;
  if (!state.config || (restored && !(stranded && stranded.at !== state.config.rev && !state.busy && !M.isDirty(state)))) return;
  restored = true;
  let text = null;
  try { text = localStorage.getItem(M.PREVIEW_KEY); } catch { /* storage unavailable: no draft */ }
  localDraft = text;
  const r = M.readPreview(text, state);
  state = r.s;
  if (r.dropped) {
    forgetDraft();
    toast('Draft discarded. The fields show the saved settings again.');
  } else if (r.spent) forgetDraft();
  else if (r.migrate) {
    // The stored draft stays as it was if this browser refuses the write.
    try { writeDraft(); } catch { /* kept as stored */ }
  } else if (r.movedFrom) toast(`Your saved draft was made on version ${M.vnum(r.movedFrom)}. Its changes are kept on version ${M.vnum(state.config.rev)}; review them before you send.`);
  else if (state.stranded && !stranded) toast(`Your saved draft is not shown: ${M.strandedWords(state)}. It is kept in this browser.`);
}

// ---------- Rendering ----------
export function renderSettings(ctx, screen = document.body.dataset.screen) {
  if (boardSession.signedOut()) return;
  lastCtx = ctx;
  const system = screen === 'system';
  const config = loadedConfig(ctx);
  const before = state;
  state = M.adopt(state, config, ctx.feeds['fleet-config']?.reason ?? null);
  if (!system) restoreDraft();
  const rebuilt = renderFields(state.config !== before.config);
  if (!rebuilt) syncDraft();
  if (system) {
    patch($('#rtRows'), runtimeHtml(ctx));
    patch($('#srcFacts'), sourceHtml(ctx));
    renderLog(ctx);
    markSection();
    return;
  }
  renderAccountStart();
  renderFreshness(ctx);
  renderDeskStatus(ctx);
  const hint = ctx.feeds.data?.value?.brokerAccount?.accountHint;
  patch($('#modeLede'), `Every order goes to the practice account${hint ? ` ${term('account', hint)}` : ' on Interactive Brokers'}. No real money moves, and nothing on JoeDesk can change that.`);
  const sub = state.config ? `${term('fleet', 'Fleet settings')} ${state.readAvailable ? '' : 'unavailable · last good '}version ${M.vnum(state.config.rev)} · paper only` : `${term('fleet', 'Fleet settings')} ${ctx.feeds['fleet-config']?.reason ? 'unavailable' : 'loading'} · paper only`;
  patch($('#setSub'), sub);
  syncTheme();
  renderBar(ctx);
  markSection();
}

export function syncTheme() {
  const mode = document.documentElement.dataset.theme ? storedTheme() : 'system';
  for (const b of $$('[data-themeopt]')) { const on = String(b.dataset.themeopt === mode); if (b.getAttribute('aria-pressed') !== on) b.setAttribute('aria-pressed', on); }
}

// Keep the section under the sticky header until the next one reaches the
// top fifth of the space below it. Stop at the first visible section start
// so a short section reached by a link can't be skipped.
function sectionInView(sections, nav) {
  const headerBottom = $(isPhone() ? nav : 'header.top').getBoundingClientRect().bottom;
  const line = headerBottom + (innerHeight - headerBottom) / 5;
  let current = sections[0].id;
  for (const { id } of sections) {
    const top = document.getElementById(id).getBoundingClientRect().top;
    if (top >= headerBottom) return top <= line ? id : current;
    current = id;
  }
  return current;
}

// Scroll only the shallow rail. A reader tabbing through it keeps their place
// even when a different section becomes current in the main column.
function revealSectionLink(link) {
  const rail = link.closest('.set-index');
  if (!rail || rail.scrollHeight <= rail.clientHeight) return;
  const box = rail.getBoundingClientRect(), item = link.getBoundingClientRect();
  if (item.top < box.top + 4) rail.scrollTop += item.top - box.top - 4;
  else if (item.bottom > box.bottom - 4) rail.scrollTop += item.bottom - box.bottom + 4;
}

const atPageEnd = () => innerHeight + scrollY >= document.documentElement.scrollHeight - 2;

export function markSection() {
  if (boardSession.signedOut()) return;
  const page = pages[document.body.dataset.screen];
  if (!page) return;
  const { sections, nav } = page;
  // Several links can land at the same scroll limit. Honour a chosen link
  // there, and let the next change of position decide everywhere else.
  const atEnd = atPageEnd();
  if (!atEnd || (pinnedSec && settingsScreen(pinnedSec) !== document.body.dataset.screen)) pinnedSec = null;
  const cur = pinnedSec ?? (atEnd && scrollY > 0 ? sections.at(-1).id : sectionInView(sections, nav));
  const root = $(nav), before = $('a.on', root);
  if (before.dataset.sec === cur) return;
  before.classList.remove('on');
  before.removeAttribute('aria-current');
  const link = $(`a[data-sec="${cur}"]`, root);
  link.classList.add('on');
  link.setAttribute('aria-current', 'true');
  $('.set-jump strong', root).textContent = link.textContent;
  if (!isPhone() && !root.contains(document.activeElement)) revealSectionLink(link);
}

// Going to a section takes the reader there, not only the page: its heading
// gets focus, so the next Tab goes on from there and a screen reader says the
// section, as a link to a place on a page does. The heading shows the page's
// own focus ring (app.css :focus-visible), so a click shows none.
export function showSection(id) {
  const el = document.getElementById(id);
  if (!el) return;
  pinnedSec = id;
  el.scrollIntoView({ block: 'start' });
  el.querySelector('h2[tabindex="-1"]')?.focus({ preventScroll: true });
  markSection();
}

// A narrower page can grow past the old scroll limit. Keep the chosen
// destination through that reflow without taking focus away from the list.
function alignPinnedSection() {
  if (!pinnedSec || boardSession.signedOut() || settingsScreen(pinnedSec) !== document.body.dataset.screen || atPageEnd()) return;
  const section = document.getElementById(pinnedSec);
  if (document.activeElement === $('h2', section) || document.activeElement?.closest('.set-nav'))
    section.scrollIntoView({ block: 'start' });
}

function fitSectionNav() {
  if (boardSession.signedOut()) return;
  const phone = isPhone();
  for (const { nav } of Object.values(pages)) {
    const root = $(nav), button = $('.set-jump', root), list = $('.set-links', root);
    const current = $('a.on', root), wasPhone = !button.hidden;
    // Transfer focus before hiding its old target at the breakpoint.
    if (phone !== wasPhone) {
      if (scrollY && root.contains(document.activeElement)) pinnedSec = current.dataset.sec;
      if (phone) {
        button.hidden = false;
        if (list.contains(document.activeElement)) button.focus({ preventScroll: true });
        list.hidden = true;
      } else {
        list.hidden = false;
        if (document.activeElement === button) current.focus({ preventScroll: true });
        button.hidden = true;
        button.setAttribute('aria-expanded', 'false');
      }
    }
    if (!phone) revealSectionLink(list.contains(document.activeElement) ? document.activeElement : current);
  }
  alignPinnedSection();
}

function initSectionNav() {
  fitSectionNav();
  for (const { nav } of Object.values(pages)) {
    const root = $(nav), button = $('.set-jump', root);
    const list = $('.set-links', root);
    const open = () => !button.hidden && !list.hidden;
    const expand = on => {
      button.setAttribute('aria-expanded', String(on));
      list.hidden = !on;
      // On short phones the button can start just above the bottom bar.
      if (on) {
        const bottom = $('.bottom-nav').getBoundingClientRect().top || innerHeight;
        const over = list.getBoundingClientRect().bottom + 6 - bottom;
        if (over > 0) scrollBy(0, over);
      }
    };
    root.addEventListener('click', e => {
      if (!button.hidden && button.contains(e.target)) {
        expand(!open());
        button.focus({ preventScroll: true });
        return;
      }
      const link = e.target.closest('a[data-sec]');
      if (!link || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      showSection(link.dataset.sec);
    });
    root.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || !open()) return;
      e.preventDefault();
      button.focus({ preventScroll: true });
      expand(false);
    });
    // A successful jump focuses the heading, just like tabbing out of the list.
    const dismiss = e => {
      if (open() && !root.contains(e.target)) expand(false);
    };
    document.addEventListener('click', dismiss);
    document.addEventListener('focusin', dismiss);
  }

  // Scroll covers wheel, touch, keyboard, scrollbar and scripted movement.
  let frame = 0;
  const queueMark = () => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; markSection(); });
  };
  addEventListener('scroll', queueMark, { passive: true });
  addEventListener('resize', () => { fitSectionNav(); queueMark(); });
  // The phone's visual viewport can finish fitting after the window resize.
  globalThis.visualViewport?.addEventListener('resize', () => {
    if (pinnedSec) requestAnimationFrame(alignPinnedSection);
  });
}

// ---------- The edit flow ----------
const editing = () => state.config && !state.busy && !isPhone();
function update(next) { if (next === state) return; state = next; syncDraft(); renderBar(lastCtx); }
function editWindows(fn) {
  const ws = M.windowsOf(state.draft['cadence.wakeWindows']);
  if (!ws) return;
  fn(ws);
  update(M.edit(state, 'cadence.wakeWindows', JSON.stringify(ws)));
  renderFields();
}
function toggleWindow({ wday, wdesk, d }) {
  const days = wday != null, i = Number(days ? wday : wdesk);
  const ws = M.windowsOf(state.draft['cadence.wakeWindows']);
  if (!ws?.[i]) return;
  const list = days ? 'days' : 'desks', order = days ? M.DAYS : windowDesks(ws);
  if (!order.includes(d)) return;
  const current = ws[i][list];
  if (!days && !current.includes(d) && current.length >= M.MAX_WINDOW_DESKS) {
    toast(`A wake window can have at most ${M.MAX_WINDOW_DESKS} desks.`);
    return;
  }
  ws[i][list] = current.includes(d) ? current.filter(x => x !== d) : order.filter(x => x === d || current.includes(x));
  update(M.edit(state, 'cadence.wakeWindows', JSON.stringify(ws)));
}

function review(event) {
  if (!editing()) return;
  const r = M.review(state), moved = r.s.config !== state.config;
  state = r.s;
  // Reviewed against a newer saved version: the fields show its values too.
  if (moved) { renderFields(true); rerender('fleet'); } else syncDraft();
  renderBar(lastCtx);
  if (r.invalid) {
    // Refused: the field and the edit bar say why until it is fixed. Go to the
    // first one, clear of the header and the edit bar.
    const control = errorControl(r.invalid, state.errors[r.invalid]);
    pinnedSec = null;
    control?.scrollIntoView({ block: 'center' });
    control?.focus({ preventScroll: true });
    return;
  }
  if (r.error) { toast(r.error); return; }
  $('#diffBase').textContent = `Version ${M.vnum(state.config.rev)}`;
  // Wake windows read one window per line.
  const lines = (row, text) => (row.key === 'cadence.wakeWindows' ? esc(text).replace(/; /g, '<br>') : esc(text));
  $('#diffList').innerHTML = r.rows.map(row => `<li><div class="d-k"><strong>${esc(row.label)}</strong> <code class="key" data-key="${esc(row.key)}">${esc(row.key)}</code></div>
    <div class="ba${row.key === 'cadence.wakeWindows' ? ' stack' : ''}"><span>Before: <span data-value>${lines(row, row.before)}</span></span>${icon('arrow')}<span>After: <b data-value>${lines(row, row.after)}</b></span></div>${row.overlap ? `
    <p class="d-also">${st('warn', 'Another save changed this too. Sending replaces that value with yours.')}</p>` : ''}</li>`).join('');
  $('#diffReviewed').checked = false;
  $('#diffConfirm').disabled = true;
  tips?.hide();
  openDialog($('#diffDlg'), { pointer: fromPointer(event), scrollBody: $('#diffBody') });
}

function saveDraft() {
  if (!editing()) return;
  const replaced = state.stranded;
  try { writeDraft(); } catch { toast('The draft could not be saved in this browser.'); return; }
  if (replaced) state = { ...state, stranded: null };
  renderBar(lastCtx);
  toast(`Draft saved in this browser for version ${M.vnum(state.config.rev)}.${replaced ? ` It replaces the one made on version ${M.vnum(replaced.rev)}.` : ''}`);
}

// Discard takes the changes on the page first; a stored draft that could not
// be shown stays until Discard is pressed for it.
function discardDraft() {
  if (!editing()) return;
  state = M.discard(state, loadedConfig(lastCtx) ?? state.config);
  if (!state.stranded) forgetDraft();
  toast('Draft discarded. The fields show the saved settings again.');
  restoreDraft();
  renderFields(true); renderBar(lastCtx);
}

function confirmReview() {
  if (!state.readAvailable) {
    $('#diffDlg').close();
    toast('The current fleet settings could not be checked. Reopen Settings to retry; your draft is kept.');
    return;
  }
  if (state.latest) {
    $('#diffDlg').close();
    toast(`Version ${M.vnum(state.latest.rev)} was saved while you were reviewing. Your draft is kept; review it again.`);
    return;
  }
  const next = M.confirm(state, $('#diffReviewed').checked);
  if (next === state) return;
  state = next;
  $('#diffDlg').close();
  renderBar(lastCtx);
  toast(`Review confirmed for version ${M.vnum(state.config.rev)}.`);
}

// The server changes exactly the revision and update timestamp. Compare
// JSON values by key so a reordered object cannot invalidate a receipt.
function sameValue(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && sameValue(a[k], b[k]));
}
function fleetReceipt(answer, candidate, keys) {
  const outcome = M.sendOutcome(answer.status, answer.body, keys);
  const validRev = outcome.rev === M.nextRev(candidate.rev);
  if ((outcome.stored && !validRev) || (outcome.ok && (!validRev || !validateContract('fleet-config', outcome.config).ok ||
      !sameValue(outcome.config, { ...candidate, rev: outcome.rev, updatedAt: outcome.config.updatedAt })))) {
    return { ok: false, keys, reason: 'the written settings could not be checked; reload before retrying' };
  }
  return outcome;
}
async function send() {
  if (!M.canSend(state) || isPhone()) return;
  const keys = M.changes(state), baseRev = state.config.rev;
  let candidate;
  try { candidate = M.buildCandidate(state.config, state.base, state.draft); } catch (error) { toast(error.message); return; }
  state = M.start(state);
  renderBar(lastCtx);
  let outcome;
  try {
    const answer = await sendFleetDraft(baseRev, candidate);
    if (boardSession.signedOut() || answer.abandoned) return;
    outcome = fleetReceipt(answer, candidate, keys);
  } catch {
    if (boardSession.signedOut()) return;
    outcome = M.sendOutcome(0, null, keys);
  }
  state = M.finish(state, outcome);
  renderFields(true);
  renderBar(lastCtx);
  // What was sent is no draft any more; a stranded one was not sent.
  if ((outcome.ok || outcome.stored) && !state.stranded) forgetDraft();
  toast(M.sendMessage(outcome, baseRev));
  feed?.refreshFleet();
  feed?.refreshActions();
  rerender('fleet');
}

// ---------- The LIVE gate: three fixed-size steps; it never sends or sets anything ----------
const phraseOk = () => $('#gatePhrase').value.trim().toLowerCase() === PHRASE;
function gateTrack() {
  const items = [['lock', 'Locked'], ['type', 'Phrase typed'], ['clock', 'Markus’s approval · out of band']];
  const cur = gateStep - 1;
  $('#gateTrack').innerHTML = items.map(([ic, t], i) => `${i ? `<li class="sep" aria-hidden="true">${icon('chev-r')}</li>` : ''}<li class="${i < cur ? 'done' : i === cur ? 'cur' : ''}"${i === cur ? ' aria-current="step"' : ''}>${icon(i < cur ? 'ok' : ic)}<span>${t}</span></li>`).join('');
}
function gateMatch() {
  const v = $('#gatePhrase').value.trim();
  $('#gateMatch').innerHTML = !v ? '' : phraseOk() ? `${icon('ok')}<span>Phrase matches.</span>` : '<span>Phrase does not match yet.</span>';
  $('#gateNext').disabled = gateStep === 2 && !phraseOk();
}
function gateShow(n) {
  gateStep = n;
  for (const s of $$('#gateDlg .gate-step')) s.hidden = Number(s.dataset.step) !== n;
  gateTrack();
  $('#gateBack').style.visibility = n === 2 ? 'visible' : 'hidden';
  $('#gateNext').style.visibility = n === 3 ? 'hidden' : 'visible';
  $('#gateNext').disabled = n === 2 && !phraseOk();
  $('#gateCancel').textContent = n === 3 ? 'Cancel request' : 'Cancel';
  if (n === 2) $('#gatePhrase').focus({ preventScroll: true });
  if (n === 3) $('#gateDlg h2').focus({ preventScroll: true });
}

// ---------- Wiring ----------
export function initSettings(options) {
  ({ feed, tips } = options);
  rerender = options.schedule ?? rerender;
  addTerms(M.FIELD_TERMS);
  buildSkeleton();
  renderFields(true);
  renderAccountStart();
  onBoardSettingsChange(() => { renderAccountStart(); rerender('board-settings'); });
  refreshBoardSettings();
  // Keep the accessor current even while Desk is selected. Hidden pages do
  // no background work; returning to the page rechecks the saved value.
  setInterval(() => { if (!document.hidden) refreshBoardSettings(); }, 30000);
  addEventListener('focus', () => refreshBoardSettings());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshBoardSettings(); });
  $('#accountStartEdit').addEventListener('click', () => {
    if (accountBusy || !M.accountStartRow(boardSettingsState()).editable) return;
    const draft = M.accountStartDraft(boardSettingsState().accountStart);
    $('#accountStartAmount').value = draft.amount;
    $('#accountStartDate').value = draft.date;
    $('#accountStartClear').checked = false;
    $('#accountStartForm').hidden = false;
    $('#accountStartEdit').setAttribute('aria-expanded', 'true');
    resetAccountReview();
    $('#accountStartAmount').focus();
  });
  $('#accountStartRetry').addEventListener('click', () => refreshBoardSettings());
  $('#accountStartForm').addEventListener('input', resetAccountReview);
  // The confirmation tick changes only send eligibility, not the draft.
  $('#accountStartConfirmed').addEventListener('input', event => event.stopPropagation());
  $('#accountStartConfirmed').addEventListener('change', renderAccountStart);
  $('#accountStartReview').addEventListener('click', reviewAccountStart);
  $('#accountStartForm').addEventListener('submit', saveAccountStart);
  $('#accountStartCancel').addEventListener('click', () => {
    if (accountBusy) return;
    resetAccountReview();
    $('#accountStartForm').hidden = true;
    $('#accountStartEdit').setAttribute('aria-expanded', 'false');
    $('#accountStartEdit').focus();
  });
  initSectionNav();

  const main = $('#scr-settings');
  main.addEventListener('input', e => {
    const t = e.target;
    if (!editing()) return;
    if (t.dataset.field) update(M.edit(state, t.dataset.field, t.value));
    else if (t.dataset.ww != null) {
      const i = Number(t.dataset.ww), k = t.dataset.wk, value = t.value.trim();
      const ws = M.windowsOf(state.draft['cadence.wakeWindows']);
      if (!ws?.[i]) return;
      ws[i][k] = value;
      update(M.edit(state, 'cadence.wakeWindows', JSON.stringify(ws)));
    }
  });
  main.addEventListener('click', e => {
    const opt = e.target.closest('[data-themeopt]');
    if (opt) { setTheme(opt.dataset.themeopt); syncTheme(); rerender('theme'); return; }
    if (e.target.closest('#liveOpen')) {
      $('#gatePhrase').value = '';
      gateShow(1); gateMatch();
      tips?.hide();
      openDialog($('#gateDlg'), { pointer: fromPointer(e) });
      return;
    }
    if (!editing()) return;
    const bump = e.target.closest('[data-bump]');
    if (bump) {
      const f = M.FIELD[bump.dataset.for], n = Number.parseInt(state.draft[f.key], 10);
      const next = Math.max(f.x.min, Math.min(f.x.max, (Number.isFinite(n) ? n : f.x.min) + Number(bump.dataset.bump)));
      update(M.edit(state, f.key, String(next)));
      return;
    }
    const sw = e.target.closest('[data-switch]');
    if (sw) { const f = M.FIELD[sw.dataset.switch]; update(M.edit(state, f.key, state.draft[f.key] === f.x.on ? f.x.off : f.x.on)); return; }
    const tog = e.target.closest('[data-wday], [data-wdesk]');
    if (tog) { toggleWindow(tog.dataset); return; }
    const del = e.target.closest('[data-wwdel]');
    if (del) { const i = Number(del.dataset.wwdel); editWindows(ws => ws.splice(i, 1)); $('#wwAdd')?.focus({ preventScroll: true }); return; }
    if (e.target.closest('#wwAdd')) {
      let added = -1;
      editWindows(ws => { if (ws.length < M.MAX_WINDOWS) { ws.push({ id: `window-${ws.length + 1}`, days: ['mon', 'tue', 'wed', 'thu', 'fri'], from: '09:00', until: '17:00', desks: ['j'] }); added = ws.length - 1; } });
      if (added >= 0) $(`[data-ww="${added}"][data-wk="id"]`)?.focus({ preventScroll: true });
    }
  });

  // Edit bar.
  $('#discardBtn').addEventListener('click', discardDraft);
  $('#savePreview').addEventListener('click', saveDraft);
  $('#reviewBtn').addEventListener('click', review);
  $('#sendBtn').addEventListener('click', send);

  // Review dialog.
  $('#diffReviewed').addEventListener('change', e => { $('#diffConfirm').disabled = !e.target.checked; });
  $('#diffCancel').addEventListener('click', () => $('#diffDlg').close());
  $('#diffConfirm').addEventListener('click', confirmReview);

  // LIVE gate.
  $('#gatePhrase').addEventListener('input', gateMatch);
  $('#gateNext').addEventListener('click', () => {
    if (gateStep === 1) gateShow(2);
    else if (gateStep === 2 && phraseOk()) gateShow(3);
  });
  $('#gateBack').addEventListener('click', () => gateShow(1));
  $('#gateCancel').addEventListener('click', () => $('#gateDlg').close());
  $('#liveFinal').addEventListener('click', e => e.preventDefault());
  $('#gateDlg').addEventListener('close', () => {
    gateStep = 1;
    $('#gatePhrase').value = '';
    gateShow(1); gateMatch();
    tips?.hide();
    toast('Still on PAPER. Nothing was sent and the mode did not change.');
  });
  for (const d of ['#gateDlg', '#diffDlg']) {
    const dialog = $(d);
    dialog.addEventListener('click', e => { if (e.target.closest('[data-close]') || e.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => tips?.hide());
  }
}

// Test hook: the edit state as plain data (read-only).
export const settingsState = () => structuredClone({ ...state, config: state.config ? { rev: state.config.rev } : null });
