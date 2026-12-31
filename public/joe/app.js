// JoeDesk shell: navigation, theme, the header light, the footer and one
// render per animation frame. Settings saves reviewed paper fleet drafts and
// board display values through separate authenticated routes.
import { isCanonicalJoeHost } from './host.js';
import { SCREENS, curveQuery, parseRoute, routeHash, sameRoute, historyStep, linkRoute, onRoute, applyRoute, onAddress, writeRoute, createPlaces } from './route.js';
import { $, $$, icon, initTips, isPhone, trapDialogs, fromPointer, patch, fitStatusLine } from './ui.js';
import { createFeed } from './feed.js';
import { boardSession, startAuthProbe } from './transport.js';
import { createBoardFreeze } from './presentation.js';
import { createObservedEvents } from './events.js';
import { renderDesk, headerHealth, healthPop, forgetCharts, toggleDeskDisclosure, jumpToPosition, initBarTaps, cancelBarInteractions } from './desk.js';
import { initAccount, renderAccount, pollAccountHistory, cancelInteractions as cancelAccountInteractions } from './account.js';
import { renderHistory, historyChart, HS, chooseHistoryDesk, historyPreset, toggleFollow, initHistoryInput, initHistoryControls, historyQuery, readHistoryRoute, cancelInteractions as cancelHistoryInteractions } from './history.js';
import { renderResults, showResultsView, RS, stepPeriod, stepFeePage, choosePeriod, chooseDesk, selectDay, showMonth, initCalendarKeys, resultsView, openDaySheet, toggleDayReasons, forgetResults, copyDayText, requestResultsRoute, resultsUrl, explainResultsSignIn } from './results.js';
import { boardHealthPresentation } from './health.js';
import { sinceStarts } from './performance.js';
import { setTheme, toggleTheme, syncThemeButton } from './theme.js';
import { initSettings, renderSettings, showSection, SECTIONS as SETTINGS_SECTIONS } from './settings.js';
import { NB, joinUnits } from './format.js';
import { initVersionDisplay } from './version-display.js';

const root = document.documentElement;
let screen = 'desk';
const timings = [];
window.__joedesk = { timings, renders: 0 };

if (!isCanonicalJoeHost(location.hostname)) {
  $('#privateGate').hidden = false;
  $('#app').hidden = true;
  root.dataset.ready = 'private';
} else {
  start();
}

function start() {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const freeze = createBoardFreeze(document, boardSession, { cancelInteractions: () => {
    explainResultsSignIn(context());
    $('#healthPop').removeEventListener('pointerover', keepPopTip);
    cancelAccountInteractions(); cancelHistoryInteractions(); cancelBarInteractions(); tips.cancel();
  } });
  // Keep reading/scrolling available, but a frozen board cannot edit a draft,
  // open a live explanation or navigate into a renderer until the page reloads.
  const blockFrozenInput = event => {
    if (!freeze.frozen() || !event.target.closest?.('#app')) return;
    event.preventDefault(); event.stopImmediatePropagation();
  };
  for (const type of ['click', 'beforeinput', 'paste', 'cut', 'drop', 'input', 'change', 'submit', 'pointerdown', 'pointerup', 'pointercancel', 'pointermove', 'pointerover', 'pointerout', 'pointerleave', 'focus', 'blur', 'focusin', 'focusout', 'wheel', 'gesturestart', 'gesturechange', 'gestureend', 'keydown', 'keyup'])
    document.addEventListener(type, blockFrozenInput, { capture: true, signal });
  // The header keeps one row. While its last control, the theme button, does
  // not fit, add the next step (app.css: the wordmark goes, the nav drops its
  // icons, gaps tighten, the nav keeps only its icons, then the light may
  // narrow), keeping the earlier ones. Each pass starts from none, and only
  // the viewport and the fonts decide the steps, never the light's words, so
  // no tick or state change moves the header and refitting cannot oscillate.
  const header = $('.top-in'), themeBtn = $('#themeBtn');
  const FIT = ['word', 'labels', 'tight', 'icons', 'squeeze'];
  const overflows = () => themeBtn.getBoundingClientRect().right > header.getBoundingClientRect().right - parseFloat(getComputedStyle(header).paddingRight) + 0.02;
  const fitHeader = () => {
    if (signal.aborted || freeze.frozen()) return;
    let steps = 0;
    header.dataset.fit = '';
    while (steps < FIT.length && overflows()) header.dataset.fit = FIT.slice(0, ++steps).join(' ');
    fitStatusLine($('#hdrHealth'), $('#statusAlert'));
  };
  // Apply size changes in the next frame, outside ResizeObserver delivery.
  let headerFrame = 0;
  const queueHeaderFit = () => {
    if (!signal.aborted && !headerFrame) headerFrame = requestAnimationFrame(() => { headerFrame = 0; fitHeader(); });
  };
  const headerFit = new ResizeObserver(queueHeaderFit);
  for (const el of [header, $('#modeLabel'), header.querySelector('.brand .word > span'), header.querySelector('.nav'), $('#hdrHealth')]) headerFit.observe(el);
  document.fonts.addEventListener('loadingdone', queueHeaderFit, { signal });
  fitHeader();
  const stopDialogs = trapDialogs();
  initAccount();
  const accountPoll = setInterval(pollAccountHistory, 15000);
  const events = createObservedEvents();
  const waiting = new Set();
  let lastData = null, frame = 0, pending = null, dirtyHistory = true, resized = false;
  function observe(data) {
    if (!data || data === lastData) return;
    events.observe(data);
    lastData = data;
  }
  const feed = createFeed(kind => {
    if (signal.aborted) return;
    // A background tab can receive several snapshots between paint frames.
    if (kind === 'data' && feed.now()) guard('events', () => observe(feed.feeds.data?.value));
    if (kind === 'history') dirtyHistory = true;
    schedule(kind);
  }, (reason, ms) => { timings.push({ reason, ms, at: performance.now() }); if (timings.length > 200) timings.shift(); }, globalThis.JoeVersion.APP_VERSION,
  { actionsWanted: () => screen === 'system', session: boardSession });
  const tips = initTips({ now: () => feed.now(), since: () => sinceStarts(feed.feeds) });
  initBarTaps();
  // Read-only refresh hooks; a named read also allows transport isolation.
  window.__joedesk.refresh = async kind => {
    if (signal.aborted) return;
    const read = { __proto__: null, state: feed.refreshState, history: feed.refreshHistory, results: feed.refreshResults, fleet: feed.refreshFleet, actions: feed.refreshActions }[kind];
    await (read ? read() : Promise.all([feed.refresh(), feed.refreshActions()]));
    // Feed acceptance schedules the visible state for the next frame. A
    // completed manual refresh must expose that state, not the prior render.
    if (frame) await new Promise(resolve => waiting.add(resolve));
  };
  window.__joedesk.worker = () => feed.usesWorker();

  // Every render has a selection: before the server's clock is known, each
  // panel still shows its own state and reason, and nothing needs an age.
  const context = () => ({ ...feed.select(), events });

  function guard(name, fn) {
    try { return fn(); } catch (error) {
      renderFailed = true;
      console.error(`render ${name} failed`, error);
      return null;
    }
  }

  let announcedStatus = null, renderFailed = false;
  function renderHeader(ctx) {
    const health = boardHealthPresentation(ctx.states, ctx.feeds, ctx.now);
    const head = headerHealth(ctx, health);
    const btn = $('#hdrHealth');
    patch(btn, head.html);
    if (btn.getAttribute('aria-label') !== head.label) btn.setAttribute('aria-label', head.label);
    if (btn.dataset.tone !== health.statusTone) btn.dataset.tone = health.statusTone;
    if (btn.dataset.reason !== health.reason) btn.dataset.reason = health.reason;
    if (btn.getAttribute('title') !== head.title) {
      if (head.title) btn.setAttribute('title', head.title);
      else btn.removeAttribute('title');
    }
    if (root.dataset.joeState !== health.statusTone) root.dataset.joeState = health.statusTone;
    const alert = $('#statusAlert');
    if (alert.dataset.reason !== health.reason) alert.dataset.reason = health.reason;
    if (alert.dataset.tone !== health.statusTone) alert.dataset.tone = health.statusTone;
    const use = alert.querySelector('use'), href = health.statusTone === 'warn' ? '#i-half' : '#i-stop';
    if (use.getAttribute('href') !== href) use.setAttribute('href', href);
    const alertText = $('#statusAlertText');
    if (alertText.textContent !== head.alert) alertText.textContent = head.alert;
    if (alertText.title !== head.alert) alertText.title = head.alert;
    fitStatusLine(btn, alert);
    patchPop(healthPop(ctx, health));
    if (announcedStatus !== head.announcementKey) {
      $('#statusAnnouncement').textContent = head.announcement;
      announcedStatus = head.announcementKey;
    }
  }

  function clearFrame() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0; pending = null;
    // Awaiters resume after the synchronous render, even when navigation
    // takes over the frame or the page goes away during a manual refresh.
    for (const resolve of waiting) resolve();
    waiting.clear();
  }
  function render(reason) {
    clearFrame();
    if (signal.aborted) return;
    if (freeze.sync()) { root.dataset.ready = '1'; return; }
    if (resized) {
      resized = false;
      forgetCharts(); forgetResults(); dirtyHistory = true;
    }
    renderFailed = false;
    const started = performance.now();
    const ctx = context();
    guard('events', () => observe(ctx.feeds.data?.value));
    guard('header', () => renderHeader(ctx));
    // Desk's whole account (JOED-156) renders first, in the slot above the desk hero.
    if (screen === 'desk') { guard('account', () => renderAccount(ctx)); guard('desk', () => renderDesk(ctx)); }
    // Curve's address names its preset, desks and measure: a correction in
    // place (no history entry), never over an address still waiting for follow().
    if (screen === 'results' && curve) {
      const moved = guard('history', () => renderHistory(ctx))?.redraw;
      if (moved || dirtyHistory || !['tick', 'results'].includes(reason)) { guard('history chart', () => historyChart(ctx)); dirtyHistory = false; }
      writeRoute('results', curveQuery(historyQuery()));
    } else if (screen === 'results') {
      const url = guard('results', () => renderResults(ctx));
      if (url) writeRoute('results', parseRoute(url).query);
    }
    if (screen === 'settings' || screen === 'system') guard(screen, () => renderSettings(ctx, screen));
    window.__joedesk.renders++;
    if (reason !== 'tick') {
      timings.push({ reason, ms: performance.now() - started, at: started });
      if (timings.length > 200) timings.shift();
    }
    if (feed.settled()) root.dataset.ready = '1';
    if (!renderFailed) freeze.rendered(ctx.feeds.data?.value?.generatedAt ?? ctx.now);
    return !renderFailed;
  }

  function schedule(reason = 'tick') {
    if (signal.aborted) return;
    // A tick or Results reply must not swallow a pending Curve redraw.
    if (frame && (reason === 'tick' || (reason === 'results' && pending !== 'tick'))) return;
    pending = reason;
    if (frame) return;
    const id = frame = requestAnimationFrame(() => {
      if (frame !== id) return;
      frame = 0;
      render(pending);
    });
  }
  // Every way onto a screen ends here (route.js). The reader's own navigation
  // (push) adds a history entry; the first load, Back and Forward only
  // correct the address. Each entry keeps the reader's place (createPlaces,
  // which makes every history call within one budget): saved while reading
  // and on every departure, restored on return and after a reload. The
  // address keeps the screen and its query, which the screen's route reader
  // gets before it renders; an anchor only scrolls.
  let shown = { screen, query: '' }, curve = false, sheetFrom = null;
  window.__joedesk.route = () => ({ ...shown });
  const places = createPlaces(window);
  addEventListener('scroll', places.scrolled, { passive: true, signal });
  addEventListener('scrollend', places.scrolled, { signal });
  addEventListener('pagehide', places.flush, { signal });
  // The reader's own scrolling ends a return still waiting for the page to grow.
  for (const type of ['wheel', 'touchstart', 'keydown', 'mousedown']) addEventListener(type, places.abandon, { passive: true, signal });
  // The one address path: go() and a shown screen writing its own query
  // (route.js writeRoute) take the same history step through the same places,
  // so every write counts against the one budget.
  function address(target, push) {
    try {
      const step = historyStep(location.hash, target, push), url = `${location.pathname}${location.search}${routeHash(target)}`;
      if (step === 'push') { if (!places.push(url)) places.step(); } else if (step === 'replace') places.replace(url);
    } catch { places.step(); /* file or sandboxed context: keep the entry it is on */ }
    shown = target;
  }
  // A shown screen's own query: the reader's change pushes, a correction
  // replaces. Neither overwrites an address that changed
  // outside the page and still waits for follow().
  onAddress((target, push) => {
    if (freeze.frozen() || target.screen !== screen || location.hash !== routeHash(shown)) return false;
    address(target, push);
    return true;
  });
  // Keyboard navigation and Back do not trigger the charts' outside presses.
  function leaveChart(id) {
    const control = document.getElementById(`${id}Ctl`);
    const panel = control && document.getElementById(control.getAttribute('aria-controls'));
    if (panel && !panel.hidden) {
      panel.hidden = true;
      control.setAttribute('aria-expanded', 'false');
    }
    document.getElementById(`${id}Chart`)?.classList.remove('panning');
  }
  function go(next, { anchor = null, query = '', push = false, scroll = 0 } = {}) {
    if (freeze.frozen()) return;
    if (next === 'history') { next = 'results'; query = curveQuery(query); }
    if (!SCREENS.includes(next)) { next = 'desk'; anchor = null; query = ''; }
    // The reader's own way onto the screen already shown (its nav button, the
    // gear, a bare link or anchor) asks for that screen as it is: it keeps the
    // query the screen gave its address, so no entry repeats the shown view.
    // Nothing in the address changed, so the screen's reader does not run
    // again and its state stays (Results' browsed month); only the scroll or
    // the anchor applies.
    const asIs = push && next === shown.screen && (!query || (next === 'results' && curve && query === curveQuery()));
    if (asIs) query = shown.query;
    const target = { screen: next, query };
    // The address first, while the page still shows the place being left:
    // hiding a screen, closing a dialog or rendering may move it.
    address(target, push);
    if (screen === 'desk' && next !== 'desk') {
      cancelAccountInteractions();
      leaveChart('acct');
    }
    if (screen === 'results' && curve && !asIs) {
      cancelHistoryInteractions();
      leaveChart('hist');
    }
    sheetFrom = null;
    screen = next;
    tips.hide();
    for (const s of SCREENS) $(`#scr-${s}`).classList.toggle('on', s === next);
    document.body.dataset.screen = next;
    // Both pages under the gear leave the reading nav unselected.
    const current = next === 'system' ? 'settings' : next;
    $$('.top-in [data-go], .bottom-nav [data-go]').forEach(b => { if (b.dataset.go === current) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    closePop();
    for (const dialog of $$('dialog[open]')) dialog.close();
    dirtyHistory = true; forgetCharts(); forgetResults();
    if (next === 'system') feed.refreshActions();
    if (!asIs) guard('route', () => applyRoute(target));
    const rendered = render('screen');
    if (SETTINGS_SECTIONS.some(s => s.screen === next && s.id === anchor)) { places.abandon(); showSection(anchor); }
    else if (anchor) {
      places.abandon();
      const section = document.getElementById(anchor);
      const counted = section?.closest('#howCounted');
      if (counted) counted.open = true;
      section?.scrollIntoView({ block: 'start' });
    } else places.arrive(scroll);
    return rendered;
  }

  // The board details are a dialog: opening moves focus into it, Tab stays
  // inside. Escape returns focus; outside clicks keep their own destination.
  let popFrom = $('#hdrHealth'), showCalculations = false;
  function keepPopTip(event) {
    // When patch replaces the children under a stationary mouse, Chrome
    // reports a new hover from the dialog itself. Leave a focused tip alone.
    // The shared pointermove handler still follows actual mouse movement.
    if (event.relatedTarget === event.currentTarget && document.activeElement.matches('#healthPop [data-term][aria-describedby="tip"]'))
      event.stopPropagation();
  }
  function patchPop(html) {
    const pop = $('#healthPop');
    if (!pop.classList.contains('on')) return patch(pop, html);
    // :active includes a press on any child. Keep the original click target
    // until release, then the next tick applies the latest snapshot.
    if (pop.matches(':active')) return;
    // A snapshot without routine notes can temporarily remove the disclosure.
    showCalculations = $('details', pop)?.open ?? showCalculations;
    const top = pop.scrollTop, focused = pop.contains(document.activeElement);
    if (!patch(pop, html)) return;
    // patch hands focus and tips back by identity. If that control vanished
    // (e.g. check-ins stopped being reported), keep focus in the dialog.
    if (showCalculations) $('details', pop)?.setAttribute('open', '');
    if (focused && !pop.contains(document.activeElement)) pop.focus({ preventScroll: true });
    pop.scrollTop = top;
  }
  function openPop(from = $('#hdrHealth')) {
    tips.hide();
    popFrom = from;
    showCalculations = false;
    const pop = $('#healthPop');
    $('details', pop)?.removeAttribute('open');
    pop.addEventListener('pointerover', keepPopTip, { signal });
    pop.style.scrollbarGutter = 'stable';
    pop.classList.add('on');
    pop.setAttribute('aria-modal', 'true');
    pop.scrollTop = 0;
    $('#hdrHealth').setAttribute('aria-expanded', 'true');
    $('#statusAlertControl').setAttribute('aria-expanded', 'true');
    pop.focus({ preventScroll: true });
  }
  function closePop(returnFocus = false) {
    const pop = $('#healthPop');
    const wasOpen = pop.classList.contains('on');
    pop.removeEventListener('pointerover', keepPopTip);
    pop.classList.remove('on');
    if (wasOpen) tips.hide(pop);
    pop.removeAttribute('aria-modal');
    $('#hdrHealth').setAttribute('aria-expanded', 'false');
    $('#statusAlertControl').setAttribute('aria-expanded', 'false');
    if (wasOpen && returnFocus) {
      const from = popFrom.id === 'statusAlertControl' && $('#statusAlert').getAttribute('aria-hidden') === 'true' ? $('#hdrHealth') : popFrom;
      from.focus({ preventScroll: true });
    }
  }
  const focusables = el => $$('button, summary, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])', el)
    .filter(n => !n.disabled && n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden');

  document.addEventListener('click', e => {
    if (e.target.closest('[data-sign-in-reload]')) { location.reload(); return; }
    const jump = e.target.closest('[data-position-jump]');
    if (screen === 'desk' && jump) {
      tips.hide();
      jumpToPosition(jump, render);
      return;
    }
    const disclosure = e.target.closest('[data-desk-disclosure]');
    if (disclosure) {
      tips.hide();
      toggleDeskDisclosure(disclosure.dataset.deskDisclosure);
      render('disclosure');
      return;
    }
    const goEl = e.target.closest('[data-go]');
    if (goEl) { go(goEl.dataset.go, { anchor: goEl.dataset.anchor, query: goEl.dataset.query, push: true }); return; }
    const route = linkRoute(e, e.target.closest('a[href]'));
    if (route) { e.preventDefault(); go(route.screen, { anchor: route.anchor, query: route.query, push: true }); return; }
    const pop = $('#healthPop');
    if (e.target.closest('#healthClose')) { closePop(true); return; }
    const statusControl = e.target.closest('#hdrHealth, #statusAlertControl');
    if (statusControl) {
      if (pop.classList.contains('on')) closePop(true); else openPop(statusControl);
      return;
    }
    if (pop.classList.contains('on') && !e.target.closest('#healthPop')) closePop();
    if (e.target.closest('#histRetry')) feed.refreshHistory();
  }, { signal });
  document.addEventListener('keydown', e => {
    const pop = $('#healthPop');
    if (!pop.classList.contains('on')) return;
    if (e.key === 'Escape') { e.preventDefault(); closePop(true); return; }
    if (e.key !== 'Tab') return;
    const items = focusables(pop);
    const active = document.activeElement;
    if (!items.length) { e.preventDefault(); pop.focus(); return; }
    const [close, firstTerm = close] = items, last = items.at(-1);
    // Let native focus scrolling clear the heading, even when its text wraps.
    pop.style.scrollPaddingTop = `${close.parentElement.offsetHeight}px`;
    // Close now precedes the terms in the DOM. Keep the first Tab on the broker.
    if (active === pop || !pop.contains(active)) { e.preventDefault(); (e.shiftKey ? close : firstTerm).focus(); }
    else if (e.shiftKey && active === close) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); close.focus(); }
  }, { signal });

  $('#themeBtn').addEventListener('click', () => { toggleTheme(); schedule('theme'); }, { signal });
  window.__joedesk.setTheme = setTheme;

  // Summary's calendar and Curve's rolling window survive view switches.
  onRoute('results', (params, route) => {
    curve = params.get('view') === 'curve';
    showResultsView(curve);
    if (curve) readHistoryRoute(params);
    else requestResultsRoute(route.query);
  });
  $('#resultsViews').addEventListener('click', e => {
    const b = e.target.closest('[data-view]');
    if (b && b.getAttribute('aria-pressed') !== 'true') go('results', { query: `view=${b.dataset.view}`, push: true });
  }, { signal });

  // Curve controls: desk filter, Change | Money, the window presets and
  // Follow; the chart and its overview strip take their own pointer, wheel
  // and keys. History reads its link (range, desk, mode) before it renders.
  $('#histDesks').addEventListener('click', e => {
    const b = e.target.closest('[data-hdesk]');
    if (!b) return;
    // A tap selects the named desk just as it does on Summary. A modified
    // click can still toggle individual lines for a Curve comparison.
    chooseHistoryDesk(b.dataset.hdesk, e.ctrlKey || e.metaKey || e.shiftKey);
    dirtyHistory = true; render('history-desks');
  }, { signal });
  $('#histRange').addEventListener('click', e => {
    const b = e.target.closest('[data-range]');
    if (!b) return;
    historyPreset(b.dataset.range); dirtyHistory = true; render('history-range');
  }, { signal });
  // Change | Money: what the lines measure (the window and the desks stay).
  $('#histMeasure').addEventListener('click', e => {
    const b = e.target.closest('[data-measure]');
    if (!b || b.dataset.measure === HS.measure) return;
    HS.measure = b.dataset.measure; dirtyHistory = true; render('history-measure');
  }, { signal });
  // Follow and its phone copy (index.html) are one toggle.
  for (const b of $$('[data-follow]')) b.addEventListener('click', () => { toggleFollow(); dirtyHistory = true; render('history-follow'); }, { signal });
  initHistoryInput({ schedule });
  initHistoryControls({ schedule });

  // Results: the period and desk switches, the stepper, the month arrows and
  // a day drive every number; on a phone a day opens its trades in a sheet.
  for (const root of [$('#daypanel'), $('#daySheet')]) root.addEventListener('copy', copyDayText, { signal });
  const view = () => resultsView(context());
  // Results reads its link before it renders (route.js onRoute); a link that
  // waits for the record keeps its address until Results applies it once
  // (results.js). Each change of the view pushes its address (writeRoute).
  const commit = () => writeRoute('results', parseRoute(resultsUrl(view())).query, { push: true });
  $('#periodSeg').addEventListener('click', e => {
    const b = e.target.closest('[data-period]');
    if (!b) return;
    choosePeriod(b.dataset.period, view());
    commit();
    render('results-period');
  }, { signal });
  $('#deskSeg').addEventListener('click', e => { const b = e.target.closest('[data-desk]'); if (b) { chooseDesk(b.dataset.desk); commit(); render('results-desk'); } }, { signal });
  $('#prevPer').addEventListener('click', () => { stepPeriod(-1, view()); commit(); render('results-step'); }, { signal });
  $('#nextPer').addEventListener('click', () => { stepPeriod(1, view()); commit(); render('results-step'); }, { signal });
  $('#symbolFees').addEventListener('toggle', () => { if (screen === 'results' && !curve) schedule('results-fees'); }, { signal });
  $('#prevFees').addEventListener('click', () => stepFeePage(-1), { signal });
  $('#nextFees').addEventListener('click', () => stepFeePage(1), { signal });
  // The month on show is not part of the link: a day selects, a month only browses.
  $('#prevMonth').addEventListener('click', () => { showMonth(-1); render('results-month'); }, { signal });
  $('#nextMonth').addEventListener('click', () => { showMonth(1); render('results-month'); }, { signal });
  initCalendarKeys($('#cal'), signal);
  $('#cal').addEventListener('click', e => {
    const c = e.target.closest('[data-day]');
    if (!c || c.disabled) return;
    const v = view();
    if (!selectDay(c.dataset.day, v)) return;
    commit();
    render('results-day');
    if (isPhone()) {
      sheetFrom = { day: RS.sel, opener: document.activeElement };
      openDaySheet(v, RS.sel, { pointer: fromPointer(e) });
    }
  }, { signal });
  // The sheet closes with its × button, Escape or a tap outside; focus goes back to the day.
  const sheet = $('#daySheet');
  sheet.addEventListener('click', e => {
    const more = e.target.closest('.dp-reasons-more');
    if (more) toggleDayReasons(more);
    if (e.target.closest('[data-close]') || e.target === sheet) sheet.close();
  }, { signal });
  sheet.addEventListener('close', () => {
    if (sheet.open || freeze.frozen() || !sheetFrom) return;
    // Native focus return precedes the queued close event. An arrow or Tab
    // may already have taken the reader elsewhere by the time it arrives.
    // A refresh can also replace the opener, leaving focus in the closed sheet.
    const active = document.activeElement;
    if (active === document.body || active === sheetFrom.opener || sheet.contains(active)) {
      document.querySelector(`#cal [data-day="${sheetFrom.day}"]:not([disabled])`)?.focus({ preventScroll: true });
    }
    sheetFrom = null;
  }, { signal });

  // Back, Forward, a typed address or a link the browser followed itself:
  // the entry left keeps the place the page still shows; show what the
  // address says, where the reader last was on it (a new entry: its top).
  // Back and Forward fire both events; the second finds the entry taken up.
  const follow = () => {
    const moved = places.step(), next = parseRoute(location.hash);
    if (freeze.frozen()) return;
    if (!moved && next.known && !next.anchor && sameRoute(next, shown)) return;
    go(next.screen, { anchor: next.anchor, query: next.query, scroll: places.saved() });
  };
  addEventListener('popstate', follow, { signal });
  addEventListener('hashchange', follow, { signal });
  addEventListener('resize', () => { resized = true; schedule('resize'); }, { signal });
  // With System chosen the page follows the OS live (CSS); the header button's words follow too.
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (!boardSession.signedOut()) { syncThemeButton(); schedule('theme'); } }, { signal });

  // Numbers never part from their units, in static and rendered text alike.
  const fixUnits = (node, phone) => {
    if (node.nodeType === 3) {
      let fixed = joinUnits(node.nodeValue, { joinDot: phone });
      // A separator may start the next inline element (the exact-key line).
      if (phone && / $/.test(fixed) && node.nextSibling?.textContent?.startsWith('·')) fixed = fixed.slice(0, -1) + NB;
      if (fixed !== node.nodeValue) node.nodeValue = fixed;
      return;
    }
    if (node.nodeType !== 1) return;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) fixUnits(t, phone);
  };
  // A synchronous delivery has one viewport, including a large positions patch.
  const units = new MutationObserver(list => {
    const phone = isPhone();
    for (const m of list) {
      if (m.target?.isConnected === false) continue;
      if (m.type === 'characterData') fixUnits(m.target, phone);
      else m.addedNodes.forEach(node => { if (node.isConnected !== false) fixUnits(node, phone); });
    }
  });
  units.observe(document.body, { childList: true, subtree: true, characterData: true });
  fixUnits(document.body, isPhone());

  syncThemeButton();
  initSettings({ feed, tips, schedule });
  const stopVersion = initVersionDisplay();
  $('#footShield').innerHTML = `${icon('shield')}Read-only paper board · nothing here can place a trade`;
  // go() puts each screen back where the reader left it; the browser need not.
  try { history.scrollRestoration = 'manual'; } catch { /* go() still scrolls */ }
  // A reload returns to the entry's place once the page has grown to it.
  places.step();
  const first = parseRoute(location.hash || '#desk');
  go(first.screen, { anchor: first.anchor, query: first.query, scroll: places.saved() });
  const stopProbe = startAuthProbe(boardSession);
  addEventListener('pagehide', event => { if (event.persisted === true) stopProbe.pause(); else stopProbe(); }, { signal });
  addEventListener('pageshow', event => { if (event.persisted === true) stopProbe.resume(); }, { signal });
  feed.start();
  addEventListener('pagehide', event => {
    if (event.persisted) return;
    lifetime.abort();
    clearFrame();
    if (headerFrame) cancelAnimationFrame(headerFrame);
    clearInterval(accountPoll);
    headerFit.disconnect(); units.disconnect();
    feed.stop(); freeze.stop(); stopVersion(); stopDialogs();
    cancelAccountInteractions(); cancelHistoryInteractions(); cancelBarInteractions();
    places.abandon(); tips.cancel(); events.dispose();
    onRoute('results', null); onAddress(null);
  }, { signal });
}
