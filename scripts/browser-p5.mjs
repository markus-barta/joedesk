#!/usr/bin/env node
// P5 browser gate: Settings against Fleet Config fixtures (clean, edited,
// stale version, send failure, missing settings with the SXR8/TSLA floor),
// through the real board server, at 390/1024/1440 in light and dark (AC-22 to
// AC-29 and the Part A craft rules), plus the LIVE gate asserted at the
// network layer, Appearance (System follows the OS live), Tick's P4 focus
// carry-over and a width sweep. One browser per worker.
import { readFileSync, writeFileSync, mkdirSync, chmodSync, statSync } from 'node:fs';
import { availableParallelism, homedir, cpus } from 'node:os';
import { join } from 'node:path';
import * as nodeModule from 'node:module';
import { launch, openPage } from './browser/cdp.mjs';
import { startBoard, ACTOR, TOKEN, NOW, at } from './browser/board.mjs';
import { closeBoardRun } from './browser/board-run.mjs';
import { VIEWPORTS, THEMES, configure, go, load as loadPage, runBoth, settle, waitFor, functionalWaits, MOUSE, TOUCH, copyText } from './browser/shots.mjs';
import { clickDeskDisclosures, setDeskDisclosures, phoneDeskSnapshot, phoneAccountInView, collapsedMoneySummariesOk, deskRects, readDeskRects } from './browser/desk-disclosures.mjs';
import { createGate, createLiveGateView, readAfterPaint, shifted, tabThroughGate, WIDE_FONT } from './browser/gate.mjs';
import { designFleet, designActions, cashSessionSnapshot, switchSetSnapshot, longFleet } from './browser/settings-fixtures.mjs';
import { controlCentre, createSettingsFixtures, createSettingsSweep, settingsBatches, settingsPng } from './browser/settings-run.mjs';
import { SETTINGS_SECTION_IDS as SECTION_IDS, SYSTEM_SECTION_IDS, PHONE_SETTINGS_NOTE, fleetSettingsControls } from './browser/settings-checks.mjs';
import { designResults } from './browser/results.mjs';
import { pngColours } from './browser/pixels.mjs';
import { captureHeaderCrop } from './browser/header-crop.mjs';
import { afterStableLayout } from './browser/settled-layout.mjs';
import { phaseBChecks } from './browser/phase-b.mjs';
import { createGroupTiming } from './browser/group-timing.mjs';
import { startGroupWorkers } from './browser/group-workers.mjs';
import { P5_GROUPS, verifySettingsGroups, verifySettingsSweep } from './settings-sweep-plan.mjs';

// The page's own model, for the words and keys Settings must show.
const mapped = (specifier, parentURL) => (parentURL?.includes('/public/joe/') && !parentURL.includes('/public/joe/contracts/') &&
  (specifier === './time.mjs' || specifier === './market-calendar.json' || specifier.startsWith('./contracts/'))
  ? new URL(`../../${specifier.slice(2)}`, parentURL).href : specifier);
if (nodeModule.registerHooks) {
  nodeModule.registerHooks({ resolve: (specifier, context, next) => next(mapped(specifier, context.parentURL), context) });
} else {
  nodeModule.register(`data:text/javascript,${encodeURIComponent(`const mapped = ${mapped.toString()};
export async function resolve(specifier, context, next) { return next(mapped(specifier, context.parentURL), context); }`)}`, import.meta.url);
}
const M = await import('../public/joe/settings-model.js');
const { headerHealth } = await import('../public/joe/desk.js');
const { REASON_COPY } = await import('../public/joe/health.js');
const { age, dayDM, localDay, viennaTimeHM } = await import('../public/joe/format.js');

const ONLY = (process.env.JOED_P5_ONLY ?? '').split(',').map(name => name.trim()).filter(Boolean);
const parallelism = availableParallelism();
const entered = [];
const run = name => {
  if (!workers.owns(name) || (ONLY.length && !ONLY.includes(name))) return false;
  const duplicate = entered.includes(name);
  entered.push(name);
  // Report a duplicate after joining, without overwriting the first shots.
  if (duplicate) return false;
  timing.enter(name);
  return true;
};

function verifySelection(browsers = [entered]) {
  verifySettingsGroups(ONLY, parallelism, browsers);
}

// Reject a typo before launching Chrome or running any valid groups in
// the same filter. verifySelection also guards against a skipped group.
const groups = new Set(P5_GROUPS);
const unknown = ONLY.filter(name => !groups.has(name));
if (unknown.length) throw new Error(`Unknown JOED_P5_ONLY groups: ${unknown.join(', ')}`);
const QA_DIR = process.env.JOED_QA_DIR ?? join(homedir(), '.local/share/joedesk-qa/p5');
mkdirSync(QA_DIR, { recursive: true });
const AUDIT = readFileSync(new URL('./browser/audit.js', import.meta.url), 'utf8');
const { results, shots, check, shot, auditScreen } = createGate(QA_DIR);
const timing = createGroupTiming({ results, shots });

// The executor now has room for review-focus. On three browsers that
// frees the sweep worker to take long values off the main browser.
// Keep the one/two-browser plan unchanged. Filtered runs stay serial.
function p5Batches(only, cpus) {
  if (only.length) return [];
  const [sweep, cases] = settingsBatches(cpus);
  if (!cases) return [sweep];
  return [[...sweep.filter(name => name !== 'review-focus'), 'long'], [...cases, 'review-focus']];
}

async function load(page, url, screen = 'desk') {
  await loadPage(page, url, screen, { direct: true });
  if (screen === 'desk') await setDeskDisclosures(page, true);
}
const J = JSON.stringify;
const N = text => String(text ?? '').replace(/[\s ]+/g, ' ').trim();
const schema = JSON.parse(readFileSync(new URL('../contracts/fleet-config.schema.json', import.meta.url)));
const LEAVES = M.schemaLeafKeys(schema);
const HISTORY = (() => { const w = {}; new Function('window', readFileSync(new URL('../public/joe/joe-version.js', import.meta.url), 'utf8'))(w); return w.JoeVersion.VERSION_HISTORY; })();
const DESKTOP = VIEWPORTS.filter(v => !v.mobile);
const PHONE = VIEWPORTS.find(v => v.mobile);
const READS = ['/joe/state.json', '/joe/history.json', '/joe/account-history.json', '/joe/results.json', '/joe/fleet-config.json', '/joe/fleet-config/actions.json'];
const PROPAGATE = '/joe/fleet-config/propagate';

let browser, page, reference;
const boards = [];
let sends = 0;

// One answer for matching requests of the page (a status and body, or a
// failure); an answer may first do its own work (a promise).
let route = null;
function handleRequest(m) {
  if (m.method !== 'Fetch.requestPaused' || !page.owns(m.sessionId)) return;
  return answerRequest(m, route);
}
async function answerRequest(m, r) {
  const id = { requestId: m.params.requestId };
  try {
    if (!r || !m.params.request.url.includes(r.match)) return await browser.send('Fetch.continueRequest', id, m.sessionId);
    const a = await r.answer(m.params.request);
    if (a.fail) return await browser.send('Fetch.failRequest', { ...id, errorReason: a.fail }, m.sessionId);
    await browser.send('Fetch.fulfillRequest', { ...id, responseCode: a.status ?? 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, ...(a.headers ?? [])],
      body: Buffer.from(J(a.body)).toString('base64') }, m.sessionId);
  } catch (error) {
    // CDP observes listener rejections. An active request should fail
    // immediately with its fixture, not time out waiting for a render.
    if (page.owns(m.sessionId)) throw new Error(`P5 interception failed for ${r?.match ?? 'pass-through'}`, { cause: error });
  }
}
const intercept = async next => { route = next; await page.setFetch(next ? [{ urlPattern: `*${next.match}*` }] : null); };

// Serialized into Chrome. A manual read can join an automatic poll started
// before the cash fixture changed. Compare the resource timing against
// the native clock since the app's performance.now is frozen.
async function refreshCashState() {
  const start = Performance.prototype.now.call(performance);
  await window.__joedesk.refresh('state');
  const url = new URL('./state.json', location.href).href;
  const read = performance.getEntriesByName(url, 'resource').at(-1);
  if (read && read.startTime < start) await window.__joedesk.refresh('state');
}

const fixtures = createSettingsFixtures();
let designHistory;
async function designBoard({ fleet = designFleet(), actions = designActions(), raw = null, noFleet = false, snapshot: snap } = {}) {
  // startBoard writes its own store from this read-only seed. Keep a
  // private snapshot for every push, including the missing-fields case.
  const { snapshot, history } = !snap && designHistory ? { snapshot: fixtures.snapshot(), history: designHistory } : fixtures.board(snap);
  if (!snap) designHistory = history;
  const b = await startBoard({ history, fleetConfig: noFleet || raw !== null ? null : fleet, fleetConfigRaw: raw, fleetActions: actions });
  boards.push(b);
  b.setNow(NOW);
  const r = await b.push(snapshot);
  if (r.status !== 200) throw new Error(`design push failed: ${J(r.body)}`);
  b.setNow(at(NOW, 9));
  return b;
}
// Executor cases keep the same board time, generation, week and fleet.
// Every push, including the reset before each new visit, is a complete
// observation built from the healthy fixture. Only the sequence advances.
function executorFeed(board, snapshot) {
  let seq = snapshot.seq;
  const push = fields => board.push({
    ...snapshot, seq: ++seq,
    safety: { ...snapshot.safety, executor: { ...snapshot.safety.executor, ...fields } },
  });
  return {
    push,
    async reset() {
      if (seq === snapshot.seq) return; // designBoard already pushed the first baseline
      const result = await push({});
      if (result.status !== 200) throw new Error(`executor reset failed: ${result.status}`);
    },
  };
}

const served = async b => (await fetch(`${b.url}fleet-config.json`, { headers: { 'x-auth-request-user': ACTOR } })).json();

// Executor ends on System with the same fleet, log and week. The next
// visit still pushes a healthy state, with a new document for phone copy.
function executorVisits(board, feed) {
  let mobile;
  return async (viewport, theme) => {
    const reuse = mobile === viewport.mobile;
    mobile = undefined;
    if (reuse) {
      await runBoth(() => feed.reset(), () => configure(page, viewport, theme));
      await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
      await settle(page, `
        window.scrollTo(0, 0);
        await window.__joedesk.refresh('state');
        await document.fonts.ready;
      `);
    } else {
      await feed.reset();
      await openSettings(board, viewport, theme);
      await go(page, 'system');
    }
    if (!await ev(`document.body.dataset.screen === 'system' &&
      document.getElementById('hdrHealth').dataset.reason === 'board_ok' &&
      document.querySelector('#rtRows .rt-row:nth-child(4) .val')?.innerText.includes('Running')`)) {
      throw new Error(`${viewport.name} ${theme}: executor did not reset to healthy System`);
    }
    mobile = viewport.mobile;
  };
}

// ---------- Page helpers ----------
const ev = expr => page.evaluate(expr).then(copyText);
const click = sel => settle(page, `document.querySelector(${J(sel)}).click()`);
async function mouseAt(p) {
  await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
  await page.s('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
  await page.s('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 });
  await settle(page);
}
const mouse = async (sel, scroll = true) => mouseAt(await controlCentre(page, sel, scroll));
async function tap(sel) {
  const p = await controlCentre(page, sel);
  await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
  await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await settle(page);
}
const press = async (viewport, sel) => (viewport.mobile ? tap(sel) : mouse(sel));
const CODES = { Escape: 27, Enter: 13, Tab: 9, End: 35 };
async function key(name, shift = false) {
  const base = { key: name, code: name, windowsVirtualKeyCode: CODES[name], modifiers: shift ? 8 : 0 };
  await page.s('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  if (name === 'Enter') await page.s('Input.dispatchKeyEvent', { type: 'char', ...base, text: '\r' });
  await page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await settle(page);
}
async function type(sel, text) {
  await ev(`(() => { const e = document.querySelector(${J(sel)}); e.focus(); e.select?.(); })()`);
  await page.s('Input.insertText', { text });
  await settle(page);
}
const viewShot = async (name, what, selector) => {
  writeFileSync(join(QA_DIR, `${name}.png`), await settingsPng(page, selector));
  shots.push({ file: `${name}.png`, what });
};
// Absolute boxes of the page (scroll-independent) and viewport boxes of the fixed bar.
// The sticky header is left out: the page scrolls between steps; boxes are absolute.
const SHIFT = ['.set-sec', '.set-sec .sec-head', '.mode-panel', '.rt-row', '.field', '.field .f-k', '.field .f-in', '.wrow', '.tbl', 'footer.foot'];
const ABOVE_LOG = ['#set-mode', '#set-account', '#set-runtime', '.rt-row', ...M.GROUPS.map(g => `#set-${g.id}`), '.set-main [data-row]', '.set-main [data-row] .f-in', '#set-how', '#set-source .sec-head'];
const rects = list => page.evaluate(`__audit.rects(${J(list)})`);
// Serialized into the page for both real-ingress and synchronous label checks.
function headerLayout() {
  return __audit.headerLayout();
}
function checkHeaderLayout(ac, tag, layout) {
  check(ac, `${tag}: the status is exactly one line box`, layout.status.lines === 1 && layout.status.nowrap === 'nowrap' && Math.abs(layout.status.height - layout.status.lineHeight) < 0.02, layout.status);
  check(ac, `${tag}: the icon stays inside its target without text overlap; ages use tabular numerals`, layout.status.iconInside && !layout.status.iconOverlap && layout.status.tabular, layout.status);
  check(ac, `${tag}: brand, PAPER, status and theme are visible, inside the header and do not overlap; no horizontal overflow`,
    layout.paper === 'PAPER' && layout.inRow && !layout.overlaps.length && !layout.wordmarkClipped && !layout.overflow && layout.horizontal.scroll <= layout.horizontal.client, layout);
}
// Keep the full set of boxes in the document. Read both the page and its
// fixed edit bar in the same task and send back only actual movements.
function watchDraft(selectors, shifted) {
  const base = __audit.rects(selectors);
  let baseBar;
  window.__draftMoves = () => {
    const moved = shifted(base, __audit.rects(selectors));
    const boxes = [...document.querySelectorAll('#editbar, #editNote, .edit-btns, #editbar .btn')].map((e, i) => {
      const { top, left, height, width } = e.getBoundingClientRect();
      return { key: (e.id || e.className) + '#' + i, top, left, height, width };
    });
    if (boxes[0].height) {
      baseBar ??= boxes;
      moved.push(...shifted(baseBar, boxes));
    }
    return moved;
  };
}
async function measureDraft() {
  await page.evaluate(`(${watchDraft})(${J(SHIFT)}, ${shifted})`);
  return () => page.evaluate('window.__draftMoves()');
}
const note = () => ev(`({ state: document.getElementById('editNote').dataset.state, text: document.getElementById('editNote').innerText.trim(),
  bar: __audit.visible(document.getElementById('editbar')), notice: __audit.visible(document.getElementById('fleetNotice')) ? document.getElementById('fleetNotice').innerText.trim() : '',
  buttons: ['discardBtn', 'savePreview', 'reviewBtn', 'sendBtn'].map(id => !document.getElementById(id).disabled) })`);
const toastText = () => ev(`(() => { const t = document.getElementById('toast'); return t.classList.contains('on') ? t.innerText.trim() : null; })()`);
const posts = since => page.requests.slice(since).filter(r => r.method !== 'GET');
// The board server runs in this process and logs its own failures. A fixture
// that makes one on purpose counts the line it expects (by its message and
// error) instead of printing it; every other line still prints.
async function serverLog(message, expected, during) {
  const print = console.error, seen = [];
  console.error = (...args) => { if (args[0] === message && expected(args[1])) seen.push(args[1]); else print(...args); };
  try { await during(); } finally { console.error = print; }
  return seen;
}
const fieldSel = key => `#setMain [data-field="${key}"]`;
const setFont = font => settle(page, font ? `document.documentElement.style.setProperty('--font', ${J(font)})` : `document.documentElement.style.removeProperty('--font')`);
const resetToast = () => ev(`document.getElementById('toast').classList.remove('on')`);

async function openSettings(b, viewport, theme, { font = null } = {}) {
  await configure(page, viewport, theme);
  await load(page, b.url, 'settings');
  await waitFor(page, `document.querySelector('#grp-amy [data-row]') && document.getElementById('editNote').dataset.state !== 'loading'`);
  if (font) await setFont(font);
  // Both load and setFont already settled. Only scrolling needs new frames.
  if (await ev('scrollX !== 0 || scrollY !== 0')) {
    await settle(page, 'window.scrollTo(0, 0)');
  }
}

// Read the actual visible page, including its layout and accessible controls.
async function onSystem(read) {
  await go(page, 'system');
  try { return await read(); }
  finally { await click('#scr-system a[href="#settings"]'); }
}
const beforeLog = async () => [...await rects(ABOVE_LOG), ...await onSystem(() => rects(ABOVE_LOG))];
// Capture any other System evidence on this same visit, once the expected
// log entry is visible. Settings boxes must still be read after returning.
const systemFacts = (expected, extra = '{}') => onSystem(async () => {
  if (expected) await waitFor(page, expected);
  return ev(`({ ...${extra}, where: Object.fromEntries([...document.querySelectorAll('#srcFacts dt')].map(d => [d.innerText.trim(), d.nextElementSibling.innerText.trim()])),
    log: [...document.querySelectorAll('#log li')].map(l => l.innerText.replace(/\\s+/g, ' ').trim()) })`);
});

// A new send uses the server clock and may be in a different Vienna year from the fixture.
function expectedLastSent(board, outcome) {
  const { entries } = JSON.parse(readFileSync(join(board.dataDir, 'fleet-config-actions.json'), 'utf8'));
  const { at } = entries.at(-1);
  const year = localDay(at).slice(0, 4);
  const showYear = entries.some(entry => localDay(entry.at).slice(0, 4) !== year);
  return N(`${outcome} · ${dayDM(at)}${showYear ? ' ' + year : ''}, ${viennaTimeHM(at)} Vienna · version 13`);
}

// ---------- Checks shared by the screens ----------
const SCREEN_KEYS = `({ keys: [...document.querySelectorAll('.screen.on .set-main [data-key]')].filter(__audit.visible)
    .map(e => ({ key: e.dataset.key, text: e.textContent, mono: /mono|Menlo|Consolas|monospace/i.test(getComputedStyle(e).fontFamily) })),
    order: [...document.querySelectorAll('.screen.on .set-main > .set-sec')].map(s => s.id) })`;
async function keyChecks(tag, system) {
  const settings = await ev(SCREEN_KEYS);
  system ??= await onSystem(() => ev(SCREEN_KEYS));
  const keys = [...settings.keys, ...system.keys];
  // An array's item keys read as their own names ("id"); data-key holds the full key.
  const missing = LEAVES.filter(k => !keys.some(e => e.key === k && (e.text === k || (k.includes('[].') && e.text === M.itemName(k))) && e.mono));
  check('AC-22', `${tag}: all ${LEAVES.length} leaf keys of fleet-config.schema.json appear as data-key with visible mono text`, !missing.length, missing);
  check('AC-22', `${tag}: Settings starts with Mode and Account start, System with Runtime state`, J(settings.order) === J(SECTION_IDS) && J(system.order) === J(SYSTEM_SECTION_IDS), [settings.order, system.order]);
}

const SCREEN_CONTROLS = `[...document.querySelectorAll('.screen.on .set-main [data-row]')].map(r => ({ key: r.dataset.row,
    controls: [...r.querySelectorAll('input, select, textarea, [role=switch], [data-bump], .tog, #wwAdd, [data-wwdel]')].filter(__audit.visible).length,
    lock: [...r.querySelectorAll('.ro use')].some(u => /#i-(lock|ring)$/.test(u.getAttribute('href')) && __audit.visible(u.closest('.ro'))), why: r.querySelector('.ro-why')?.textContent.trim() ?? '' }))`;
async function editabilityChecks(tag, viewport, fleet, systemRows) {
  if (viewport.mobile) {
    const ph = await ev(`({ inputs: [...document.querySelectorAll('#scr-settings input, #scr-settings select, #scr-settings textarea, #scr-settings [role=switch], #scr-settings [data-bump], #scr-settings .tog, #scr-settings [data-wwdel], #wwAdd')].filter(__audit.visible).length,
      note: __audit.visible(document.querySelector('.set-phone-note')) ? document.querySelector('.set-phone-note').innerText.trim() : null, bar: __audit.visible(document.getElementById('editbar')),
      values: Object.fromEntries([...document.querySelectorAll('#setMain [data-row]')].map(r => [r.dataset.row, [...r.querySelectorAll('.phone-only [data-value], .ro:not(.phone-only) [data-value]')].filter(__audit.visible).map(e => e.innerText.trim()).join(' | ')])) })`);
    check('AC-23', `${tag}: phones name the separate Account start and appearance settings; the closed page has no visible inputs or fleet edit bar`, ph.inputs === 0 && ph.note === PHONE_SETTINGS_NOTE && !ph.bar, ph);
    const base = M.valuesOf(fleet), wrong = [];
    for (const k of M.EDITABLE) {
      const f = M.FIELD[k];
      const want = f.type === 'windows' ? JSON.parse(base[k]).map(w => { const l = M.windowLines(w); return `${l.id} · ${l.times} ${l.rest}`; }).join(' | ') : M.display(f, base[k]);
      if (N(ph.values[k]).replace(/ /g, '') !== N(want).replace(/ /g, '')) wrong.push({ k, got: ph.values[k], want });
    }
    check('AC-23', `${tag}: phones show every editable value read-only, as saved`, !wrong.length, wrong);
    return;
  }
  const rows = [...await ev(SCREEN_CONTROLS), ...systemRows];
  const bad = rows.filter(r => r.key !== 'routine-health' && (M.EDITABLE.includes(r.key) ? r.controls === 0 : r.controls > 0 || !r.lock || !r.why));
  check('AC-23', `${tag}: today's ${M.EDITABLE.length} editable settings have controls; every other one is read-only with a lock and its reason`, !bad.length && rows.length === M.FIELDS.length + 1, bad);
}

const RT_LABELS = ['Trading mode', 'Emergency stop', 'Broker connection', 'Paper executor', 'Board data', 'Board status', 'Paper account'];
const runtime = () => ev(`[...document.querySelectorAll('#rtRows .rt-row')].map(r => ({ lab: r.querySelector('.lab').innerText.trim(), val: r.querySelector('.val').innerText.trim(), src: r.querySelector('.src').innerText.trim() }))`);
async function leakChecks(tag) {
  const leak = await ev(`(() => { const html = document.documentElement.outerHTML, text = document.body.innerText;
    return { token: html.includes(${J(TOKEN)}), fullAccount: /DU[0-9]{3,}/.test(html), env: /\\b[A-Z][A-Z0-9_]{2,}=[^\\s]/.test(text), long: text.match(/[A-Za-z0-9+_=-]{40,}/g) ?? [], refs: [...document.querySelectorAll('.secret')].map(s => s.innerText.trim()) }; })()`);
  check('AC-25', `${tag}: no secret, token, full account number or environment content anywhere (the account hint is masked)`, !leak.token && !leak.fullAccount && !leak.env && !leak.long.length && leak.refs.every(r => /redacted$/.test(r)), leak);
}

// Tick's visual check of 2d29200 (A–C, E): the wake windows on a phone, the
// item keys' line, the expected connections, and no caption under a reserve.
const MONO = /mono|Menlo|Consolas|monospace/i;
const CONNECTIONS = `(() => {
    const mono = e => ${MONO}.test(getComputedStyle(e).fontFamily);
    const why = document.querySelector('#systemMain [data-row="tools.entries"] .ro-why');
    return { why: why.innerText.trim(), whyMono: mono(why), whyLeaves: [...why.querySelectorAll('[data-key]')].map(e => [e.dataset.key, e.textContent, mono(e)]),
      entries: [...document.querySelectorAll('#systemMain [data-row="tools.entries"] .entry')].map(e => ({ text: e.innerText.replace(/\\s+/g, ' ').trim(), id: e.querySelector('.mono').textContent, idMono: mono(e.querySelector('.mono')), restMono: mono(e), display: getComputedStyle(e).display })) };
  })()`;
async function settingFormChecks(tag, viewport, theme, fleet, connections) {
  const f = await ev(`(() => { const mono = e => ${MONO}.test(getComputedStyle(e).fontFamily);
    const probe = v => { const i = document.createElement('i'); i.style.color = v; document.body.append(i); const c = getComputedStyle(i).color; i.remove(); return c; };
    const ww = document.querySelector('#setMain [data-row="cadence.wakeWindows"]'), key = ww.querySelector('.f-k code.key'), each = ww.querySelector('.key-each');
    const tops = [key, ...each.querySelectorAll('[data-key]')].map(e => e.getBoundingClientRect().top);
    const firstRow = id => {
      const section = document.getElementById(id), row = section.querySelector('.field');
      return { gap: row.getBoundingClientRect().top - section.querySelector('.sec-head p').getBoundingClientRect().bottom,
        border: getComputedStyle(row).borderTopWidth };
    };
    return { keyLine: (key.textContent + ' ' + each.innerText).replace(/\\s+/g, ' ').trim(), eachMono: mono(each), rows: tops.filter((t, i) => tops.findIndex(u => Math.abs(u - t) < 4) === i).length,
      appearance: firstRow('set-appearance'), desks: firstRow('set-desks'),
      leaves: [...each.querySelectorAll('[data-key]')].map(e => [e.dataset.key, e.textContent, mono(e)]),
      phone: [...ww.querySelectorAll('.wph')].filter(__audit.visible).map(p => { const [l1, l2] = p.children; return { l1: l1.innerText.trim(), l2: l2.innerText.trim(), id: l1.querySelector('b').textContent, weight: Number(getComputedStyle(l1.querySelector('b')).fontWeight), l1Colour: getComputedStyle(l1).color, l2Colour: getComputedStyle(l2).color, bg: getComputedStyle(p).backgroundColor, l1Mono: mono(l1), l2Mono: mono(l2) }; }),
      ink: probe('var(--ink)'), ink2: probe('var(--ink-2)'), sunken: (() => { const i = document.createElement('i'); i.style.backgroundColor = 'var(--sunken)'; document.body.append(i); const c = getComputedStyle(i).backgroundColor; i.remove(); return c; })(),
      caption: /of every 100/.test(document.getElementById('set-quota').innerText) || Boolean(document.querySelector('#setMain [data-example], #setMain .f-ex')) }; })()`);
  const names = ['id', 'days', 'from', 'until', 'desks'];
  check('AC-27', `${tag}: Theme has the same space below the introduction as Desk limits, with no first-row divider`,
    f.appearance.gap > 0 && f.appearance.gap === f.desks.gap && f.appearance.border === '0px', f.appearance);
  check('AC-22', `${tag}: the wake windows' keys read "cadence.wakeWindows · each window: id · days · from · until · desks" (each item key a mono data-key, the words in the body font), on ${viewport.name === '1440' ? 'one line' : 'at most two lines'}`,
    f.keyLine === 'cadence.wakeWindows · each window: id · days · from · until · desks' && !f.eachMono && J(f.leaves) === J(names.map(n => [`cadence.wakeWindows[].${n}`, n, true])) && f.rows <= (viewport.name === '1440' ? 1 : 2), { keyLine: f.keyLine, rows: f.rows, leaves: f.leaves });
  check('AC-22', `${tag}: Expected connections reads "Read-only · id and label per connection", id and label as mono data-keys`,
    connections.why === 'Read-only · id and label per connection' && !connections.whyMono && J(connections.whyLeaves) === J([['tools.entries[].id', 'id', true], ['tools.entries[].label', 'label', true]]), { why: connections.why, leaves: connections.whyLeaves });
  const entries = fleet.tools.entries.map(e => `${e.id} · ${e.label}`);
  check('AC-22', `${tag}: each expected connection reads "id · label": the id mono, the dot and the label in the body font, on one line of text`,
    J(connections.entries.map(e => e.text)) === J(entries) && connections.entries.every((e, i) => e.id === fleet.tools.entries[i].id && e.idMono && !e.restMono && e.display === 'block'), connections.entries);
  check('AC-24', `${tag}: no caption under a capacity reserve repeats its %`, !f.caption);
  if (viewport.mobile) {
    const want = M.windowsOf(J(fleet.cadence.wakeWindows)).map(M.windowLines);
    check('AC-23', `${tag}: phones show one tinted block per wake window: the name in semibold and its times, then its days and desks in ink-2`,
      f.phone.length === want.length && f.phone.every((p, i) => p.l1 === `${want[i].id} · ${want[i].times}` && p.l2 === want[i].rest && p.id === want[i].id && p.weight >= 600 &&
        p.l1Colour === f.ink && p.l2Colour === f.ink2 && p.bg === f.sunken && p.bg !== 'rgba(0, 0, 0, 0)' && !p.l1Mono && !p.l2Mono), { phone: f.phone, ink2: f.ink2, sunken: f.sunken });
    await settle(page, `document.querySelector('#setMain [data-row="cadence.wakeWindows"]').scrollIntoView({ block: 'center' })`);
    await viewShot(`390-${theme}-settings-wake-windows`, 'Settings on a phone: one tinted block per wake window (name and times, then days and desks); the keys line "cadence.wakeWindows · each window: …"');
    await settle(page, 'window.scrollTo(0, 0)');
  }
}

// ---------- 1 · Clean: the design settings at every viewport and theme ----------
const workers = startGroupWorkers(import.meta.url, p5Batches(ONLY, parallelism), { timing, results, shots, cpus: parallelism });
const runErrors = [];
const report = { groups: entered };
let listening = false;
try {
  // Launch alongside the workers and cover partial setup with the same teardown.
  browser = await launch({ hostRules: 'MAP joedesk.example.test 127.0.0.1', commandTimeout: 60000 });
  const engine = await browser.send('Browser.getVersion');
  reference = `${engine.product} (headless, ${process.platform} ${process.arch}), ${cpus()[0]?.model ?? 'unknown CPU'}, Node ${process.version}`;
  page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await page.s('Page.addScriptToEvaluateOnNewDocument', { source: AUDIT });
  // The same page on every runner. The page's clock is the server's, anchored to
  // its own monotonic timer (feed.js), so between a read and a check its ages
  // kept running: on a slower runner "checked 18 s ago" read "19 s ago" (the
  // Linux CI run of 2d29200). The board's clock is frozen (setNow), and here the
  // page's timer stands still too, so the page's now is exactly the board's.
  // Locale and time zone are fixed: the page writes Vienna time and its own
  // digits, and UTC is the zone in which a slip to the browser's zone would show.
  await page.s('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const t = performance.now(); Object.defineProperty(performance, 'now', { value: () => t, configurable: true }); })();` });
  await page.s('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
  await page.s('Emulation.setLocaleOverride', { locale: 'en-US' });
  browser.on(handleRequest);
  listening = true;
  if (run('design')) {
    const fleet = designFleet();
    const b = await designBoard({ fleet });
    let bare;
    for (const viewport of VIEWPORTS) for (const theme of THEMES) {
      const tag = `${viewport.name} ${theme}`;
      await openSettings(b, viewport, theme);
      await auditScreen(page, viewport, theme, 'settings');
      await shot(page, viewport, `${viewport.name}-${theme}-settings`, 'Settings, design fleet settings (version 12): clean');
      // Collect all three reads while System is visible on the same board.
      const fields = await onSystem(() => ev(`({ keys: ${SCREEN_KEYS}, rows: ${viewport.mobile ? '[]' : SCREEN_CONTROLS},
        connections: ${CONNECTIONS} })`));
      await keyChecks(tag, fields.keys);
      await editabilityChecks(tag, viewport, fleet, fields.rows);
      await settingFormChecks(tag, viewport, theme, fleet, fields.connections);
      await leakChecks(tag);
      const settings = await ev(`({ app: [...document.querySelectorAll('#set-appearance [data-themeopt]')].map(b => [b.innerText.trim(), b.getAttribute('aria-pressed')]),
        appIntro: document.querySelector('#set-appearance .sec-head p').innerText.trim(), sub: document.getElementById('setSub').innerText.trim() })`);
      await press(viewport, '#scr-settings a[href="#system"]');
      await waitFor(page, `document.querySelector('#log li[data-outcome]')`);
      const system = await ev(`({ hash: location.hash, current: document.querySelector('.top-in [aria-current="page"]')?.dataset.go,
        bar: __audit.visible(document.getElementById('editbar')), inputs: (${fleetSettingsControls.toString()})(document.getElementById('scr-system')).length })`);
      check('AC-23', `${tag}: System is read-only under the gear`, system.hash === '#system' && system.current === 'settings' && !system.bar && !system.inputs, system);
      const rt = await runtime();
      // The audit and capture can run during the real frozen-clock interval.
      const tick = viewport === VIEWPORTS[0] && theme === 'light' ? performance.now() + 1500 : null;
      await auditScreen(page, viewport, theme, 'system');
      await shot(page, viewport, `${viewport.name}-${theme}-system`, 'System, runtime state and read-only fleet details');
      const want = ['Paper · the board data and the fleet settings both say paper', 'Off · paper trading is not paused', 'Answering · checked 18 s ago (19:42:13)',
        'Running · broker reachable · brakes off · checked 19:42:13', 'Last numbers 19:42:22 · 9 s old · refreshes every 15 s', 'Board OK · numbers are up to date', 'DU…0597 · € 31.482,75 · checked 9 s ago Cash cash · as the broker reports it no data received yet'];
      const srcs = ['mode', 'safety.halt', 'safety.gateway', 'GET /v1/health on hsb0', 'generatedAt', 'boardHealth', 'brokerAccount.accountHint'];
      check('AC-25', `${tag}: Runtime state shows the seven rows with their sources`, J(rt.map(r => r.lab)) === J(RT_LABELS) && rt.every((r, i) => N(r.val) === N(want[i]) && r.src === srcs[i]), rt);
      if (tick) {
        // Prepare the independent missing-fields board during the remaining
        // real tick interval. The visible board and its clock stay untouched.
        bare = await designBoard({ fleet, snapshot: { hint: null, executor: false } });
        const remaining = tick - performance.now();
        if (remaining > 0) await new Promise(resolve => setTimeout(resolve, Math.ceil(remaining)));
        await settle(page);
        const later = await runtime();
        check('AC-25', `${tag}: with the board's and the page's clocks frozen, the ages read the same 1.5 s later (any runner speed)`, J(later) === J(rt), later.map(r => r.val));
      }
      await leakChecks(tag);
      // AC-27: the § 8.5 sections and their copy.
      const copy = await ev(`({ how: [...document.querySelectorAll('#set-how .how li')].map(l => l.innerText.trim()), howEnd: document.querySelector('#set-how .how-end').innerText.trim(),
        where: Object.fromEntries([...document.querySelectorAll('#srcFacts dt')].map(d => [d.innerText.trim(), d.nextElementSibling.innerText.trim()])),
        sources: [...document.querySelectorAll('#set-source tbody tr')].map(r => [...r.cells].map(c => c.innerText.trim())),
        log: [...document.querySelectorAll('#log li')].map(l => l.innerText.replace(/\\s+/g, ' ').trim()), logIntro: document.querySelector('#set-log .sec-head p').innerText.trim(),
        logKeys: [...document.querySelectorAll('#log li:first-child [data-log-key]')].map(e => [e.innerText.trim(), e.title]),
        about: [...document.querySelectorAll('#set-about .ver li')].map(l => l.textContent.replace(/\\s+/g, ' ').trim()), aboutRendered: document.getElementById('set-about').innerText,
        aboutDisclosure: (() => { const d = document.querySelector('#set-about .ver-more'), s = d?.querySelector('summary'); return d ? { open: d.open, summary: s.innerText.trim(), tag: d.tagName, tabIndex: s.tabIndex } : null; })(),
        aboutVersion: document.querySelector('#set-about [data-product-version]')?.dataset.canonical, aboutIntro: document.querySelector('#set-about .sec-head p').innerText.trim() })`);
      check('AC-27', `${tag}: How fleet settings work has its five steps and closing line`, copy.how.length === 5 && /^1\s*On larger screens, edits in Settings start a draft\./.test(copy.how[0]) &&
        /Review changes/.test(copy.how[1]) && /checkbox enables Confirm review for this draft only/.test(copy.how[2]) && /Send to the desks/.test(copy.how[3]) && /Save draft/.test(copy.how[4]) && /Passwords, tokens, broker access/.test(copy.howEnd), copy.how);
      check('AC-27', `${tag}: Where this is defined lists the state, file, version and last send, and Sources has one home per setting`, J(Object.keys(copy.where)) === J(['State', 'Format', 'Format name', 'Saved version', 'Saved at', 'File the board reads', 'Last sent']) &&
        N(copy.where.State) === 'Current · stays current until replaced' && N(copy.where['Saved version']) === 'Version 12 · fc-000012 rev' && N(copy.where['Saved at']) === '9 Oct 2026, 20:12:44 Vienna updatedAt' && / · the shared file$/.test(N(copy.where['File the board reads'])) && N(copy.where['Last sent']) === 'Sent · 9 Oct, 20:12 Vienna · version 12' &&
        copy.sources.length === Object.keys(M.SOURCES).length && copy.sources.every(([, from], i) => from === `fleet-config.json#${Object.keys(M.SOURCES)[i]}`), { where: copy.where, sources: copy.sources.length });
      check('AC-27', `${tag}: the change log lists every send newest first, attributed, with changed settings only, named as on the page with the exact key as tooltip`, copy.log.length === 4 && /^Sent 9 Oct, 20:12:44 Version 11 ?12 markus · Busy desks at once, Codex capacity kept free$/.test(N(copy.log[0])) &&
        /^Not sent 9 Oct, 20:10:00 Version 11 · not changed markus · the version had changed · Busy desks at once$/.test(N(copy.log[1])) && /secret values are never logged/i.test(copy.logIntro) &&
        J(copy.logKeys) === J([['Busy desks at once', 'desks.maxBusyDesks'], ['Codex capacity kept free', 'quota.codex.reservePct']]), { log: copy.log, logKeys: copy.logKeys });
      check('AC-27', `${tag}: Appearance offers Light, Dark and System (System chosen with nothing stored), saved in this browser only`, J(settings.app) === J([['Light', 'false'], ['Dark', 'false'], ['System', 'true']]) && settings.appIntro === 'Saved in this browser only.', settings.app);
      const recentReleases = Math.min(6, HISTORY.length), olderReleases = Math.max(0, HISTORY.length - recentReleases);
      const renderedReleases = HISTORY.filter(v => copy.aboutRendered.includes(v.title)).map(v => v.title);
      check('AC-27', `${tag}: About shows the newest ${recentReleases} releases and keeps all ${olderReleases} older releases in a closed native disclosure`,
        copy.aboutIntro === 'JoeDesk is a read-only paper board: no broker access, no order placement.' && copy.about.length === HISTORY.length && J(renderedReleases) === J(HISTORY.slice(0, recentReleases).map(v => v.title)) &&
        copy.aboutVersion === HISTORY[0].version && N(copy.about[0]).endsWith(HISTORY[0].title) && copy.aboutDisclosure?.tag === 'DETAILS' && !copy.aboutDisclosure.open &&
        copy.aboutDisclosure.summary === `Older releases (${olderReleases})` && copy.aboutDisclosure.tabIndex === 0, { renderedReleases, total: copy.about.length, disclosure: copy.aboutDisclosure });
      await ev(`(() => { const s = document.querySelector('#set-about .ver-more summary'); s.scrollIntoView({ block: 'center' }); s.focus(); })()`); await key('Enter');
      const expandedHistory = await ev(`(() => { const d = document.querySelector('#set-about .ver-more'), s = d.querySelector('summary'), rendered = document.getElementById('set-about').innerText; return { open: d.open, active: document.activeElement === s, renderedOlder: [...d.querySelectorAll('.ver-older li p')].filter(e => rendered.includes(e.innerText)).length, overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth }; })()`);
      check('AC-27', `${tag}: keyboard Enter opens every older release without horizontal overflow and keeps focus on the disclosure`, expandedHistory.open && expandedHistory.active && expandedHistory.renderedOlder === olderReleases && !expandedHistory.overflow, expandedHistory);
      await key('Enter');
      check('AC-27', `${tag}: keyboard Enter closes the older releases again`, !(await ev(`document.querySelector('#set-about .ver-more').open`)));
      check('AC-22', `${tag}: the title's line names the fleet settings version and paper only`, N(settings.sub) === 'Fleet settings version 12 · paper only', settings.sub);
      await press(viewport, '#scr-system a[href="#settings"]');
      check('AC-26', `${tag}: the return link brings back Settings`, await ev(`location.hash === '#settings' && document.body.dataset.screen === 'settings'`));
      // AC-39: a field's Learn tip gives the longer help, where it applies and the key.
      const learn = '#set-desks [data-term="f:desks.maxBusyDesks"]';
      if (viewport.mobile) await tap(learn); else { await ev(`document.querySelector(${J(learn)}).scrollIntoView({ block: 'center' })`); await ev(`document.querySelector(${J(learn)}).focus()`); await settle(page); }
      const tip = await ev(`(() => { const t = document.getElementById('tip'); return { on: t.classList.contains('on'), text: t.innerText, ...__audit.opaque(t) }; })()`);
      check('AC-39', `${tag}: a setting's Learn shows its longer help, where it applies and its exact key on an opaque tip`, tip.on && /A whole number from 1 to 32/.test(tip.text) && /Applies to: Paper learning-desk fleet\./.test(tip.text) && /Term: desks\.maxBusyDesks/.test(tip.text) && tip.bgAlpha === 1 && tip.opacity === 1, tip);
      if (!viewport.mobile) { await mouse(learn); check('AC-39', `${tag}: a click pins the Learn tip`, await ev(`document.getElementById('tip').classList.contains('pinned')`)); }
      await key('Escape');
      check('AC-39', `${tag}: Escape closes the Learn tip`, !(await ev(`document.getElementById('tip').classList.contains('on')`)));
      // AC-26: the sub-nav reaches every section and marks the one in view; nothing moves.
      if (!viewport.mobile) for (const [screen, navId, ids] of [['settings', 'setNav', SECTION_IDS], ['system', 'systemNav', SYSTEM_SECTION_IDS]]) {
        if (screen === 'system') await go(page, 'system');
        // Move from the first section by wheel alone, independently of the
        // scripted jumps below. Allow the compositor to finish scrolling.
        const target = screen === 'settings' ? 'set-desks' : 'set-tools';
        const deltaY = await readAfterPaint(page, 'window.scrollTo(0, 0)',
          `Math.round(document.getElementById('${target}').getBoundingClientRect().top - document.querySelector('header.top').getBoundingClientRect().bottom - 16)`);
        await page.s('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 48, y: 400, deltaX: 0, deltaY });
        await waitFor(page, `Math.abs(scrollY - ${deltaY}) <= 2`, 5000);
        const markedLinks = `[...document.querySelectorAll('#${navId} a[aria-current="true"]')].map(a => a.dataset.sec)`;
        const sectionMark = `({ current: ${markedLinks}, highlighted: [...document.querySelectorAll('#${navId} a.on')].map(a => a.dataset.sec), scrollY })`;
        const wheel = await readAfterPaint(page, '', sectionMark);
        check('AC-26', `${tag} ${screen}: wheel scrolling to ${target} updates the highlight and aria-current`,
          wheel.scrollY > 0 && J(wheel.current) === J([target]) && J(wheel.highlighted) === J([target]), wheel);
        if (screen === 'settings') {
          // Keep reading Desk limits with AI capacity visible farther down.
          const within = await readAfterPaint(page,
            `window.scrollBy(0, document.getElementById('set-quota').getBoundingClientRect().top - document.querySelector('header.top').getBoundingClientRect().bottom - 220)`, sectionMark);
          check('AC-26', `${tag}: Desk limits stays highlighted while scrolling through its fields`,
            within.scrollY > wheel.scrollY && J(within.current) === J([target]) && J(within.highlighted) === J([target]), within);
        }
        // The sticky header and sub-nav are measured in the window, the rest on the page.
        const navBoxes = `[...document.querySelectorAll('#${navId} a')].map(a => {
          const { top, left, height, width } = a.getBoundingClientRect();
          return { key: a.dataset.sec, top, left, height, width };
        })`;
        const { before, navBefore } = await readAfterPaint(page, 'window.scrollTo(0, 0)',
          `({ before: __audit.rects(${J(SHIFT)}), navBefore: ${navBoxes} })`);
        check('AC-26', `${tag} ${screen}: the sub-nav lists every section in order`, J(navBefore.map(n => n.key)) === J(ids), navBefore.map(n => n.key));
        const faults = [];
        let navMoved = [];
        for (const id of ids) {
          await mouse(`#${navId} a[data-sec="${id}"]`, false);
          const { nav, ...r } = await ev(`({ nav: ${navBoxes}, marked: ${markedLinks}, inner: innerHeight,
            top: document.getElementById(${J(id)}).getBoundingClientRect().top, header: document.querySelector('header.top').getBoundingClientRect().bottom })`);
          if (J(r.marked) !== J([id]) || r.top < r.header - 1 || r.top > r.inner - 60) faults.push({ id, ...r });
          navMoved = navMoved.concat(shifted(navBefore, nav, ['left', 'height', 'width']), nav.filter(n => Math.abs(n.top - nav[0].top - (navBefore.find(b => b.key === n.key).top - navBefore[0].top)) > 0.5));
        }
        check('AC-26', `${tag} ${screen}: each of the ${ids.length} sub-nav links brings its section into view below the header and marks it`, !faults.length, faults);
        const pageMoved = shifted(before, await rects(SHIFT));
        const stuck = await ev(`(() => { const n = document.getElementById('${navId}').getBoundingClientRect(); return n.top; })()`);
        check('AC-26', `${tag} ${screen}: the sub-nav keeps its links and sticks below the header; section changes move nothing (±0.5 px)`, !navMoved.length && !pageMoved.length && Math.abs(stuck - 78) <= 0.5, { nav: navMoved.slice(0, 3), page: pageMoved.slice(0, 3), stuck });
        // A section link takes the reader along: its heading has focus, with the
        // ring only from the keyboard, and the next Tab stays in the section.
        if (screen === 'settings') {
          const reached = () => ev(`(() => { const a = document.activeElement, o = getComputedStyle(a), r = a.getBoundingClientRect(); return { id: a.id, section: a.closest('.set-sec')?.id ?? null, ring: o.outlineStyle !== 'none', under: r.top < document.querySelector('header.top').getBoundingClientRect().bottom }; })()`);
          await mouse('#setNav a[data-sec="set-amy"]', false);
          const clicked = await reached();
          check('AC-26', `${tag} ${screen}: a clicked sub-nav link moves focus to its section's heading without a ring`, clicked.id === 'h-amy' && !clicked.ring && !clicked.under, clicked);
          const lost = [];
          for (const [id, heading] of [['set-mode', 'h-mode'], ['set-amy', 'h-amy'], ['set-appearance', 'h-app']]) {
            await ev(`document.querySelector('#${navId} a[data-sec="${id}"]').focus({ preventScroll: true })`);
            await key('Enter');
            const at = await reached();
            await key('Tab');
            const next = await reached();
            if (at.id !== heading || !at.ring || at.under || next.section !== id) lost.push({ id, at, next });
          }
          check('AC-26', `${tag} ${screen}: Enter on a sub-nav link focuses the section's heading with its ring, and Tab goes to that section's first control`, !lost.length, lost);
        }
        // Scripted movement must work without a preceding input event.
        const spy = [];
        for (const id of ids) {
          // Keep the pre-scroll cap calculation and both frames for markSection.
          const { capped, marked } = await readAfterPaint(page, `
            const s = document.getElementById(${J(id)});
            const want = s.getBoundingClientRect().top + scrollY - document.querySelector('header.top').getBoundingClientRect().bottom - 12;
            const max = document.documentElement.scrollHeight - innerHeight;
            window.scrollTo(0, want)`, `({ capped: want >= max - 2, marked: ${markedLinks} })`);
          const expected = capped ? ids.at(-1) : id;
          if (J(marked) !== J([expected])) spy.push({ id, marked, expected });
        }
        check('AC-26', `${tag} ${screen}: scripted scrolling marks the section in view (the last one once the page ends)`, !spy.length, spy);
        await settle(page, 'window.scrollTo(0, 0)');
      }
    }
    // Absent proposed fields: no executor report and no account hint read "Not reported".
    for (const [viewport, theme] of [[VIEWPORTS[0], 'light'], [PHONE, 'dark']]) {
      const tag = `${viewport.name} ${theme} without executor or account hint`;
      await openSettings(bare, viewport, theme);
      await go(page, 'system');
      const rt = await runtime();
      check('AC-25', `${tag}: absent proposed fields show "Not reported"`, rt[3].val === 'Not reported' && N(rt[6].val) === 'Account number not reported · € 31.482,75 · checked 9 s ago Cash cash · as the broker reports it no data received yet', rt);
      await auditScreen(page, viewport, theme, 'system (not reported)');
      await leakChecks(tag);
      if (viewport.name === '1440') await shot(page, viewport, `${viewport.name}-${theme}-settings-not-reported`, 'System without the executor report or the account hint: "Not reported"');
    }
  }

  if (run('phase-b')) await phaseBChecks({ page, check, shot, auditScreen, mixed: true,
    newBoard: async () => { const b = await startBoard({ fleetConfig: designFleet() }); boards.push(b); return b; } });

  // JOED-57: rev-9 switch-set values are deliberately uncaptured. Use a cold
  // page after hours, so no old values are retained and RTH warnings stay intact.
  // Browser execution and crops belong to PR CI; never launch locally on Mac.
  if (run('not-exact')) {
    const base = switchSetSnapshot();
    const crop = (selector, name) => viewShot(name, `Rev-9 desk values not exact: ${name}`, selector);
    const boxes = ['header.top', '.top-in > :not(nav)', '#hdrHealth .lbl', '#hdrHealth b', '#statusAlert', '#acctHero', '#deskHero', '#desks', '.dcard', '.dcard .dnums', '.dcard .spark'];
    for (const viewport of [...VIEWPORTS, { ...PHONE, name: '360', width: 360 }]) for (const theme of THEMES) {
      const b = await startBoard({ fleetConfig: designFleet() }); boards.push(b);
      b.setNow(base.generatedAt);
      const accepted = await b.push(structuredClone(base));
      const tag = `${viewport.name} ${theme} not-exact switch set`;
      check('not-exact', `${tag}: real ingress accepts null desk values and account NAV/cash`, accepted.status === 200, accepted);
      b.setNow(at(base.generatedAt, 9));
      await configure(page, viewport, theme); await load(page, b.url, 'desk');
      await waitFor(page, `document.querySelectorAll('.card-status .st').length === 3`);
      const baseline = await deskRects(page, boxes);
      for (const [i, reason] of ['not_exact_yet', 'source_unavailable', 'not_exact_yet'].entries()) {
        if (i) {
          const next = structuredClone(base);
          next.seq += i; next.generatedAt = at(base.generatedAt, i * 30);
          next.safety.gateway.checkedAt = next.generatedAt;
          for (const bag of [next.totals, ...next.desks.map(d => d.money)]) {
            for (const field of Object.keys(bag.reasons)) bag.reasons[field] = reason;
          }
          for (const source of Object.values(next.pnlSources)) source.reason = reason;
          b.setNow(next.generatedAt);
          await b.push(next);
          b.setNow(at(next.generatedAt, 9));
          await settle(page, "await window.__joedesk.refresh('state')");
        }
        const neutral = reason === 'not_exact_yet';
        if (viewport.width <= 480) {
          await setDeskDisclosures(page, false);
          const collapsed = await phoneDeskSnapshot(page).then(copyText);
          const moneySections = collapsed.controls.filter(c => ['j', 'joe', 'joel', 'account'].includes(c.key));
          check('phone-first', `${tag} ${i}: collapsed desk/account summaries expose unavailable money with the true icon and reason`,
            collapsedMoneySummariesOk(collapsed, neutral), moneySections);
          await setDeskDisclosures(page, true);
        }
        const seen = await ev(`(() => {
          const probe = token => { const e = document.createElement('span'); e.style.color = 'var(' + token + ')'; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; };
          const h = document.getElementById('hdrHealth'), hi = h.querySelector('svg');
          return { word: h.title, headerIcon: hi.querySelector('use').getAttribute('href'), headerColour: getComputedStyle(hi).color,
            ok: probe('--ok'), bad: probe('--bad'), neutral: probe('--ink-3'),
            cards: [...document.querySelectorAll('.card-status .st')].map(e => ({ text: e.textContent.trim(), tone: e.className,
              icon: e.querySelector('use').getAttribute('href'), colour: getComputedStyle(e.querySelector('svg')).color, style: getComputedStyle(e).fontStyle })),
            nulls: [...document.querySelectorAll('.dnums .bn')].every(e => e.textContent === '—'),
            headerLayout: (${headerLayout.toString()})(), horizontal: __audit.horizontal(), clipping: __audit.clipping(), gui: __audit.gui27() };
        })()`);
        const caption = neutral ? 'Numbers: not exact' : 'Numbers: unavailable · not reported by the broker';
        check('not-exact', `${tag} ${i}: header word, tone and icon reflect the actual null reason`,
          (neutral ? /^Updated \d+\ss ago$/.test(seen.word) : seen.word === 'Board numbers are missing') && seen.headerIcon === (neutral ? '#i-check' : '#i-stop') && seen.headerColour === (neutral ? seen.ok : seen.bad), seen);
        checkHeaderLayout('not-exact', `${tag} ${i} ${seen.word}`, seen.headerLayout);
        check('not-exact', `${tag} ${i}: all three desk cards use the neutral info icon only for not-exact values`, seen.cards.length === 3 && seen.nulls && seen.cards.every(c =>
          c.text === caption && c.tone === `st ${neutral ? 'none' : 'bad'}` && c.icon === (neutral ? '#i-info' : '#i-stop') && c.colour === (neutral ? seen.neutral : seen.bad) && c.style === 'normal'), seen.cards);
        check('not-exact', `${tag} ${i}: no overflow, clipping, italics or coloured edge accents`, seen.horizontal.scroll <= seen.horizontal.inner && !seen.clipping.length && !seen.gui.italics.length && !seen.gui.borders.length, seen);
        const after = await deskRects(page, boxes);
        check('not-exact', `${tag} ${i}: header, hero and desk boxes stay fixed apart from their warnings`, J(baseline) === J(after), { before: baseline, after });
        await click('#hdrHealth');
        const details = await ev(`(() => {
          const pop = document.getElementById('healthPop');
          const notes = [...pop.querySelectorAll('.st')].filter(e => /^(Desk values are not exact|Today: not exact)/.test(e.textContent.trim()));
          const today = [...pop.querySelectorAll('dt')].find(dt => dt.textContent === 'Today’s result')?.nextElementSibling?.textContent ?? null;
          return { open: pop.classList.contains('on'), text: pop.innerText, today, notes: notes.map(e => ({ text: e.textContent.trim(), tone: e.className, icon: e.querySelector('use').getAttribute('href'), style: getComputedStyle(e).fontStyle })) };
        })()`);
        // One neutral line for the desk values; the "Today’s result" row states the not-exact Today once (Amy's A3).
        check('not-exact', `${tag} ${i}: Details has one neutral sentence, one Today row and no false missing-money alarms`, details.open && (neutral
          ? J(details.notes.map(n => n.text)) === J(['Desk values are not exact']) && details.today === 'Not exact for J, Joe and Joel' &&
            details.notes.every(n => n.tone === 'st none' && n.icon === '#i-info' && n.style === 'normal') && !details.text.includes('money is unavailable')
          : details.notes.length === 0 && details.text.includes('money is unavailable')), details);
        await key('Escape');
        if (i === 0) {
          await crop('header.top', `header-not-exact-${viewport.name}-${theme}`);
          await crop('#desks', `desk-not-exact-${viewport.name}-${theme}`);
        }
      }
    }
  }

  // JOED-49: one real account observation through ingress, shared selectors
  // and both surfaces. Browser execution/crops belong to PR CI.
  if (run('cash')) {
    // Desk's Cash also at 320 px, the narrowest phone its line is held for (JOED-156).
    const viewports = [...VIEWPORTS, { ...PHONE, name: '360', width: 360 }, { ...PHONE, name: '320', width: 320 }];
    const amount = '12345.67890123';
    const crop = (selector, name) => viewShot(name, `Paper-account cash: ${name}`, selector);
    for (const viewport of viewports) for (const theme of THEMES) {
      const base = fixtures.snapshot();
      const b = await startBoard({ fleetConfig: designFleet() }); boards.push(b);
      let seq = base.seq, offset = 0;
      const push = async (phase, seconds) => {
        b.setNow(at(NOW, offset + seconds));
        const next = phase === 'session' ? cashSessionSnapshot(base) : structuredClone(base);
        next.seq = ++seq; next.generatedAt = b.clock(); next.safety.gateway.checkedAt = b.clock();
        if (['null', 'session', 'not-exact'].includes(phase)) {
          next.brokerAccount.cash = null;
          next.brokerAccount.reasons = { cash: phase === 'session' ? 'gateway_unconfirmed' : phase === 'not-exact' ? 'not_exact_yet' : 'source_unavailable' };
        } else if (phase !== 'rev7') next.brokerAccount.cash = { amount, currency: 'EUR' };
        const accepted = await b.push(next);
        check('paper-cash', `${viewport.name} ${theme} ${phase}: real ingress accepts the snapshot`, accepted.status === 200, accepted);
      };
      for (const screen of viewport.width === 320 ? ['desk'] : ['desk', 'system']) {
        offset = screen === 'desk' ? 0 : 300;
        await push('value', 0);
        b.setNow(at(NOW, offset + 9));
        await configure(page, viewport, theme);
        await load(page, b.url, screen);
        if (screen === 'system') await waitFor(page, `document.querySelector('#rtRows [data-cash="rt.cash"]')`);
        // On Desk, Cash is in the whole account's Since start · Cash line.
        // Phones show the short line, wider screens the long one.
        const selector = screen === 'desk' ? '#acctHero' : '#rtRows .rt-row:last-child';
        const cashKey = screen === 'desk' ? 'acct.cash' : 'rt.cash';
        const surface = screen === 'desk' ? 'desk-account-cash' : 'settings-account-cash';
        // The boxes around Cash: on Desk the whole account's rows (the line's
        // text changes width inside its fixed box) and the desk hero;
        // in System the row, its reserve and the value.
        const deskBoxes = ['#acctHero', '#acctHero .acct-sub', '#acctHero .acct-eyebrow', '#acctChange', '#acctChart', '#deskHero', '#heroL .say'];
        const measure = screen === 'desk' ? `(${readDeskRects})(${J(deskBoxes)})` : `(() => {
          const parent = document.querySelector(${J(selector)}), p = parent.getBoundingClientRect();
          const nodes = [['row', parent], ['reserve', parent.querySelector('.cash-reserve')], ['cash', parent.querySelector('[data-cash]')]];
          return nodes.map(([key, e]) => { const r = e.getBoundingClientRect(); return { key, top: r.top - p.top, left: r.left - p.left, width: r.width, height: r.height }; });
        })()`;
        const baseline = await ev(measure);
        for (const phase of ['value', 'stale', 'null', 'not-exact', 'session', 'rev7', 'recovered']) {
          if (phase === 'stale') b.setNow(at(NOW, offset + 90));
          else if (phase !== 'value') await push(phase === 'recovered' ? 'value' : phase, 120 + ['null', 'not-exact', 'session', 'rev7', 'recovered'].indexOf(phase) * 30);
          // Await the real refresh, then read the cash label and surrounding
          // geometry together after both frames, before a tick can intervene.
          const { after, ...seen } = await readAfterPaint(page, `await (${refreshCashState})()`, `(() => {
            const e = [...document.querySelectorAll('[data-cash="${cashKey}"]')].find(__audit.visible), parent = document.querySelector(${J(selector)});
            const r = e.getBoundingClientRect(), p = parent.getBoundingClientRect(), range = document.createRange(); range.selectNodeContents(e);
            const glyphs = [...range.getClientRects()].map(g => ({ left: g.left, right: g.right, top: g.top, bottom: g.bottom }));
            const cs = getComputedStyle(e);
            const block = e.closest('.cash-block');
            return { text: e.innerText.trim(), label: block?.querySelector('.cash-label').innerText ?? null, caption: block?.querySelector('.cash-caption').innerText ?? null, state: e.dataset.state, title: e.title, name: e.getAttribute('aria-label'),
              section: [document.querySelector('#heroL .board-caption')?.innerText ?? '', document.querySelector('#acctChange [data-clamp]')?.innerText ?? ''].join(' '),
              fits: glyphs.every(g => g.left >= p.left - 0.5 && g.right <= p.right + 0.5 && g.top >= p.top - 0.5 && g.bottom <= p.bottom + 0.5),
              clipped: e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight, style: cs.fontStyle,
              horizontal: __audit.horizontal(), clipping: __audit.clipping(), after: ${measure} };
          })()`).then(copyText);
          const tag = `${viewport.name} ${theme} ${screen} cash ${phase}`;
          const hasValue = ['value', 'stale', 'recovered'].includes(phase);
          const why = phase === 'stale' ? 'updates are late' : phase === 'session' ? 'broker connection not confirmed'
            : phase === 'rev7' ? 'no data received yet' : phase === 'not-exact' ? 'not exact' : 'not reported by the broker';
          const brokerCaption = 'cash · as the broker reports it';
          // On Desk a reason the account value shares (a stale snapshot, a lost
          // session) is said once, in the whole account's change line.
          const shared = screen === 'desk' && ['stale', 'session'].includes(phase);
          // JOED-148: a not-exact Cash is named "not exact" like every other dash, on Desk and in System.
          const missing = shared ? '' : why;
          const cashState = hasValue ? phase === 'stale' && !shared ? ` · ${why}` : '' : missing ? ` · ${missing}` : '';
          // Desk (the whole account's line, as designed): "Cash", the amount or a dash, its state. System shows the account row's figure.
          const expected = screen === 'desk' ? `Cash ${hasValue ? '€ 12.345,68' : '—'}${cashState}`
            : hasValue ? `€ 12.345,68${phase === 'stale' ? ` · ${why}` : ''}` : phase === 'not-exact' ? 'not exact' : why;
          const exact = hasValue ? `Cash: EUR ${amount}${phase === 'stale' ? ` · ${why}` : ''}` : phase === 'not-exact' ? 'Cash: not exact' : `Cash ${why}`;
          const labelled = screen === 'desk' ? seen.label === null : seen.label === 'Cash' && N(seen.caption) === brokerCaption;
          check('paper-cash', `${tag}: two-decimal display, exact accessible lexeme and reason locally or once in the section`, N(seen.text) === expected && labelled && seen.title === exact && seen.name === exact && (!shared || seen.section.includes(why)) && seen.state === (phase === 'stale' ? 'stale' : hasValue ? 'fresh' : phase === 'rev7' ? 'not reported' : 'broken'), seen);
          // Cash's own text, and then the screen around it: each fault is named
          // where it is (the page-wide audit lists another block's clipping too).
          check('paper-cash', `${tag}: Cash's text is whole: no italics, overflow or clipping`, seen.fits && !seen.clipped && seen.style === 'normal', seen);
          check('paper-cash', `${tag}: nothing on the screen scrolls sideways or clips`, seen.horizontal.scroll <= seen.horizontal.inner && !seen.clipping.length, { horizontal: seen.horizontal, clipping: seen.clipping });
          const expectedBoxes = baseline;
          const moved = expectedBoxes.flatMap((r, i) => ['top', 'left', 'width', 'height'].filter(k => r[k] !== after[i]?.[k]).map(k => ({ key: r.key, k, from: r[k], to: after[i]?.[k] })));
          check('paper-cash', `${tag}: only visible warnings change the layout of the hero and Cash`,
            (screen !== 'desk' || baseline.length === deskBoxes.length) && expectedBoxes.length === after.length && !moved.length, { moved, expectedBoxes, after });
          if (screen === 'desk' && viewport.width <= 480) {
            // Opening just the account shows the full Cash reason even when every other section is closed.
            // Both disclosure changes are synchronous. Paint the final state
            // after reopening the account, then measure the visible reason.
            await settle(page, `
              (${clickDeskDisclosures})(false);
              document.querySelector('[data-desk-disclosure="whole"]').click();
            `);
            const collapsed = await phoneDeskSnapshot(page).then(copyText);
            const account = collapsed.account;
            check('phone-first', `${tag}: scrolling to the open whole account shows every non-green cash reason`,
              collapsed.controls.filter(c => !c.hidden).map(c => c.key).join() === 'whole' && N(account?.cash?.text) === expected &&
              account.cash.top >= account.top && account.cash.bottom <= account.bottom && await phoneAccountInView(page) &&
              (phase === 'value' || phase === 'recovered' || N(`${account.cash.text} ${account.line ?? ''}`).includes(why)) && collapsed.horizontal.scroll <= collapsed.horizontal.inner, account);
            await setDeskDisclosures(page, true);
          }
          if (phase === 'value' || phase === 'null') await crop(screen === 'desk' ? '#acctHero' : selector, `${viewport.name}-${theme}-${surface}-${phase}`);
        }
      }
    }
  }

  // Revs 8/9: partial observations and unmapped desk identity stay explicit;
  // KEEP stays inert. Browser execution and crops belong to PR CI.
  if (run('positions')) {
    const nulls = JSON.parse(readFileSync(new URL('../fixtures/positions-null.json', import.meta.url)));
    const unmapped = JSON.parse(readFileSync(new URL('../fixtures/positions-unmapped.json', import.meta.url)));
    for (const viewport of [...VIEWPORTS, { ...PHONE, name: '360', width: 360 }]) for (const theme of THEMES) {
      const snapshot = fixtures.snapshot();
      snapshot.positions.rows = structuredClone(nulls.positions.rows);
      for (const row of snapshot.positions.rows) row.updatedAt = NOW;
      const b = await startBoard({ fleetConfig: designFleet() }); boards.push(b); b.setNow(NOW);
      const accepted = await b.push(snapshot);
      const tag = `${viewport.name} ${theme} nullable positions`;
      check('positions', `${tag}: real ingress accepts per-field null reasons`, accepted.status === 200, accepted);
      b.setNow(at(NOW, 9));
      await configure(page, viewport, theme); await load(page, b.url, 'desk');
      await waitFor(page, `document.querySelectorAll('#kept [data-keep]').length === 2`);
      if (viewport.width <= 480) {
        await setDeskDisclosures(page, false);
        const collapsed = await phoneDeskSnapshot(page).then(copyText);
        const sections = collapsed.controls.filter(c => ['positions', 'kept'].includes(c.key));
        check('phone-first', `${tag}: fresh panels with partial rows retain warnings and row reasons when collapsed`, sections.length === 2 && sections.every(c => c.hidden && Boolean(c.icon) && /not exact|not reported by the broker/.test(c.warning)), sections);
        await setDeskDisclosures(page, true);
      }
      const figureSelectors = ['#acctHero', '#acctValue', '#acctChange', '#deskHero', '#heroL .kpi', '#desks', '.dcard'];
      // A new position moves only the account below the list by the list's growth.
      const measureFigures = async () => {
        const [positions, ...figures] = await rects(['.positions-section', ...figureSelectors]);
        return figures.map(r => r.key.startsWith('#acct') ? { ...r, top: r.top - positions.height } : r);
      };
      const figureBoxes = await measureFigures();
      const figures = () => ev(`({ values: [...document.querySelectorAll('#heroL .display, #heroL .kpi dd .bn, #heroL .kpi .c, #acctValue, #acctHero [data-cash], .dcard .dnums .v')].map(e => e.innerText), count: document.getElementById('posSub').innerText })`);
      const before = await figures();
      snapshot.seq++;
      snapshot.positions.rows.unshift({ ...structuredClone(unmapped), updatedAt: NOW });
      const withUnmapped = await b.push(snapshot);
      check('desk-unmapped', `${tag}: real ingress accepts a null desk with its own reason`, withUnmapped.status === 200, withUnmapped);
      await settle(page, "await window.__joedesk.refresh('state')");
      await waitFor(page, `document.querySelector('#positions [data-desk=""] .name > span[aria-label]')`);
      const after = await figures();
      check('desk-unmapped', `${tag}: desk cards, Today and account figures exclude the unmapped row`, J(before.values) === J(after.values), { before, after });
      check('desk-unmapped', `${tag}: open count includes every listed row and names the unmatched row`,
        N(before.count) === '1 open' &&
        N(after.count) === '2 open · 1 not matched to a desk', { before: before.count, after: after.count });
      const afterBoxes = await measureFigures();
      const figureMovement = figureBoxes.flatMap((r, i) => ['top', 'left', 'width', 'height'].filter(k => r[k] !== afterBoxes[i]?.[k]).map(k => ({ key: r.key, k, from: r[k], to: afterBoxes[i]?.[k] })));
      if (figureBoxes.length !== afterBoxes.length) figureMovement.push({ count: [figureBoxes.length, afterBoxes.length] });
      check('desk-unmapped', `${tag}: cash, KPI reserves and desk cards have exactly 0 px shift`, !figureMovement.length, figureMovement);
      const seen = await ev(`(() => ({
        kept: [...document.querySelectorAll('#kept [data-keep]')].map(row => ({ symbol: row.dataset.keep,
          text: row.innerText, reasons: row.querySelector('.position-reasons')?.innerText,
          dashes: [...row.querySelectorAll('[aria-label]')].map(e => ({ text: e.innerText, title: e.title, name: e.getAttribute('aria-label') })),
          interactive: row.querySelectorAll('button, a, input, [tabindex]').length, tracks: row.querySelectorAll('.vbar').length })),
        worth: document.querySelector('#kept .pstate').innerText, positionState: document.querySelector('#positions .pstate').innerText,
        desk: document.querySelector('#positions [data-desk="j"]')?.innerText,
        unmapped: (() => { const row = document.querySelector('#positions [data-desk=""]'), label = row.querySelector('.name > span[aria-label]');
          const track = row.querySelector('.vbar'), targets = [row, ...row.children, track];
          const boxes = () => targets.map(e => { const r = e.getBoundingClientRect(); return [r.top, r.left, r.width, r.height]; });
          const visibility = getComputedStyle(track).visibility, original = track.style.visibility, hiddenBoxes = boxes();
          track.style.visibility = 'visible'; const visibleBoxes = boxes(); track.style.visibility = original;
          return { text: row.innerText, reason: row.querySelector('.position-reasons')?.innerText, label: label.innerText, title: label.title, name: label.getAttribute('aria-label'),
            worthTrack: { visibility, hiddenBoxes, visibleBoxes },
            colour: row.querySelector('.sym').getAttribute('style'), marks: row.querySelectorAll('.im, .dmark').length,
            dashes: [...row.querySelectorAll('.position-value')].map(e => ({ text: e.textContent, title: e.title, name: e.getAttribute('aria-label') })) }; })(),
        order: [...document.querySelectorAll('#positions .prow:not(.hd) .name > b')].map(e => e.innerText),
        mark: [...document.querySelectorAll('#positions [aria-label]')].some(e => e.getAttribute('aria-label') === 'Last price: not reported by the broker' && e.title === e.getAttribute('aria-label') && e.textContent === '—'),
        horizontal: __audit.horizontal(), clipping: __audit.clipping()
      }))()`);
      for (const row of seen.kept) {
        // JOED-148: a not-exact dash is named "not exact", never "not reported".
        const why = row.symbol === 'SXR8' ? 'not exact' : 'not reported by the broker', dashName = why;
        check('positions', `${tag} ${row.symbol}: quantity and values visibly explain their nulls`,
          ['Quantity', 'Last price', 'Worth', 'Today’s result', 'Open result'].every(label => row.reasons?.includes(`${label}: ${why}`) || seen.worth.includes(why)) &&
          ['Quantity', 'Last price', 'Worth'].every(label => row.dashes.some(d => d.text === '—' && d.title === `${label}: ${dashName}` && d.name === d.title)), row);
        check('KEEP', `${tag} ${row.symbol}: no interactive element inside the kept row`, row.interactive === 0, row);
        check('positions', `${tag} ${row.symbol}: unknown KEEP worth has no bar track`, row.tracks === 0, row);
      }
      check('positions', `${tag}: a stage0 null mark has its accessible and visible reason`, seen.mark && seen.desk?.includes('Last price: not reported by the broker'), seen);
      const deskLabel = 'No desk · not matched to a desk', u = seen.unmapped;
      check('desk-unmapped', `${tag}: unknown worth hides the track with exactly 0 px row, cell or track shift`,
        u.worthTrack.visibility === 'hidden' && J(u.worthTrack.hiddenBoxes) === J(u.worthTrack.visibleBoxes), u.worthTrack);
      check('desk-unmapped', `${tag}: visible name line, title and accessible name carry the desk reason without a desk colour or mark`,
        u.label === deskLabel && u.title === deskLabel && u.name === deskLabel && !u.colour && u.marks === 0 && J(seen.order) === J(['DEMO', 'AAA']), seen);
      check('desk-unmapped', `${tag}: all null values stay dashes with their own reasons`,
        ['Quantity', 'Last price', 'Worth', 'Today’s result', 'Open result'].every(label => u.reason?.includes(`${label}: not exact`) || seen.positionState.includes('not exact')) &&
        ['Quantity', 'Last price', 'Worth', 'Open result'].every(label => u.dashes.some(d => d.text === '—' && d.title === `${label}: not exact` && d.name === d.title)), u);
      check('positions', `${tag}: no partial kept worth is presented as complete and both reasons stay visible`, /worth not available/i.test(N(seen.worth)) &&
        ['not exact', 'not reported by the broker'].every(why => seen.worth.includes(why) || seen.kept.some(row => row.reasons?.includes(why))) &&
        !/worth [€$]/i.test(N(seen.worth)), seen.worth);
      check('positions', `${tag}: no overflow or clipping`, seen.horizontal.scroll <= seen.horizontal.inner && !seen.clipping.length, seen);
      await viewShot(`${viewport.name}-${theme}-desk-kept-null`, `Nullable KEEP rows and unavailable worth: ${tag}`, '#kept');
      await viewShot(`${viewport.name}-${theme}-desk-unmapped`, `Unmapped desk position with its visible reason: ${tag}`, '#positions [data-desk=""]');
    }
  }

  // JOED-44: real ingress -> shared selectors -> runtime row and header.
  // CI owns browser execution and emits the crops for the coordinator's gate.
  if (run('executor')) {
    await page.s('DOM.enable');
    await page.s('CSS.enable');
    // Only the executor in state.json changes between pushes. Keep the
    // full initial load and post-crop refresh, but don't refetch the whole
    // week of history for every executor transition.
    const refreshExecutor = () => ev(`window.__joedesk.refresh('state').then(() => true)`);
    const crop = (selector, name) => viewShot(name, `Executor health: ${name}`, selector);
    // The longest label reserves the status width; every header component and
    // the reserved System rows keep their boxes across state changes.
    const geometrySelectors = ['header.top', '.top-in', '.top-in > *', '#hdrHealth .lbl', '#hdrHealth b', '#systemMain > .set-sec', '#rtRows .rt-row'];
    const geometry = read => ev(`(${afterStableLayout})(${J(geometrySelectors)}, layout => { ${read} })`);
    const exactMoves = (before, after) => before.flatMap((a, i) => {
      const b = after[i];
      return !b || a.key !== b.key ? [{ key: a.key, missing: true }]
        : ['top', 'left', 'width', 'height'].filter(k => a[k] !== b[k]).map(k => ({ key: a.key, k, from: a[k], to: b[k] }));
    }).concat(before.length === after.length ? [] : [{ count: [before.length, after.length] }]);
    const healthCases = Object.entries(REASON_COPY).map(([reason, explanation]) => ({
      reason, explanation,
      label: reason === 'board_ok' ? 'Board OK' : reason === 'snapshot_stale' ? `Stale ${age(179)}`
          : reason === 'gateway_unconfirmed' ? 'Broker unsure'
            : ['halt_on', 'ledger_size_limit', 'gateway_down', 'feed_disconnected', 'equity_unavailable', 'producer_stuck', 'day_unavailable_rth', 'no_snapshot'].includes(reason) ? 'Needs fix' : 'Data delayed',
      statusTone: reason === 'board_ok' ? 'ok'
        : ['halt_on', 'ledger_size_limit', 'gateway_down', 'feed_disconnected', 'equity_unavailable', 'producer_stuck', 'day_unavailable_rth', 'no_snapshot'].includes(reason) ? 'bad' : 'warn',
    }));
    const headerCrops = new Map([
      ['board_ok', 'board-ok'], ['ledger_size_limit', 'needs-fix'],
      ['refresh_failed', 'data-delayed'], ['gateway_unconfirmed', 'broker-unsure'], ['snapshot_stale', 'stale'],
    ]);
    const executorViewports = [...VIEWPORTS, { ...PHONE, name: '360', width: 360 }];
    const b = await designBoard(), snapshot = fixtures.snapshot();
    const executor = executorFeed(b, snapshot);
    const showExecutor = executorVisits(b, executor);
    for (const viewport of executorViewports) for (const theme of THEMES) {
      await showExecutor(viewport, theme);
      // Measure the font Chrome actually renders on this runner; the CSS
      // family list alone would hide a Linux fallback behind SF Pro.
      const { root } = await page.s('DOM.getDocument');
      const { nodeId } = await page.s('DOM.querySelector', { nodeId: root.nodeId, selector: '#hdrHealth b' });
      const { fonts } = await page.s('CSS.getPlatformFontsForNode', { nodeId });
      check('executor-health', `${viewport.name} ${theme}: rendered font is recorded (Linux uses its installed font)`, fonts.some(f => f.glyphCount > 0) && (process.platform !== 'linux' || fonts.every(f => !/SF Pro/i.test(f.familyName))), fonts);
      console.log(`executor-font ${viewport.name} ${theme}: ${J(fonts)}`);
      const { baseline, headerClass, brokerWord } = await geometry(`
        return { baseline: layout.boxes, headerClass: document.getElementById('hdrHealth').className,
          brokerWord: document.querySelector('#healthPop [data-term="broker"]').parentElement.textContent };`);
      const cases = [
        { name: 'degraded-no-reason', fields: { status: 'degraded' }, tone: 'warn', label: 'Board OK', headerTone: 'ok', start: 'Degraded · broker reachable', ledger: null, problem: null },
        { name: 'capture-degraded', fields: { status: 'degraded', reason: 'results_capture_failed', ledgerBytes: 3250000, ledgerCapBytes: 8000000 }, tone: 'warn', label: 'Board OK', headerTone: 'ok', start: 'Degraded · results capture failing — trading continues · ledger 3,2 MB of 8,0 MB', ledger: 'Ledger: 3250000 bytes of 8000000 bytes', problem: 'Paper executor degraded: results capture failing, trading continues (ledger 3,2 MB of 8,0 MB).' },
        { name: 'ledger-full', fields: { status: 'degraded', reason: 'ledger_size_limit', ledgerBytes: 9000000, ledgerCapBytes: 8000000 }, tone: 'bad', label: 'Needs fix', headerTone: 'bad', start: 'Degraded · trade record is full — new orders refused · ledger 9,0 MB of 8,0 MB', ledger: 'Ledger: 9000000 bytes of 8000000 bytes', problem: 'Trade record is full: new orders refused (ledger 9,0 MB of 8,0 MB).' },
        { name: 'capture-bytes-only', fields: { status: 'degraded', reason: 'results_capture_failed', ledgerBytes: 3350000 }, tone: 'warn', label: 'Board OK', headerTone: 'ok', start: 'Degraded · results capture failing — trading continues · ledger 3,4 MB · broker reachable', ledger: 'Ledger: 3350000 bytes', problem: 'Paper executor degraded: results capture failing, trading continues (ledger 3,4 MB).' },
        { name: 'capture-no-ledger', fields: { status: 'degraded', reason: 'results_capture_failed' }, tone: 'warn', label: 'Board OK', headerTone: 'ok', start: 'Degraded · results capture failing — trading continues · broker reachable', ledger: null, problem: 'Paper executor degraded: results capture failing, trading continues.' },
        { name: 'healthy', fields: {}, tone: 'ok', label: 'Board OK', headerTone: 'ok', start: 'Running · broker reachable · brakes off · checked 19:42:13', ledger: null, problem: null },
      ];
      for (const c of cases) {
        const tag = `${viewport.name} ${theme} executor ${c.name}`;
        const pushed = await executor.push(c.fields);
        check('executor-health', `${tag}: the real inbox accepts the state`, pushed.status === 200, pushed);
        await refreshExecutor();
        await waitFor(page, `document.getElementById('hdrHealth').dataset.tone === ${J(c.headerTone)} && document.querySelector('#rtRows .rt-row:nth-child(4) .val').innerText.includes(${J(c.start.split(' · ')[0])})`);
        // Read text and clipping in the same frame as the settled boxes.
        const { boxes, bounds, ...seen } = await geometry(`
          const row = document.querySelector('#rtRows .rt-row:nth-child(4)'), status = row.querySelector('.rt-reserve > .st'), h = document.getElementById('hdrHealth'), ledger = row.querySelector('[role="group"]');
          const probe = document.createElement('span'); probe.style.color = 'var(--${c.tone === 'ok' ? 'ok' : c.tone === 'bad' ? 'bad' : 'warn'})'; document.body.append(probe); const want = getComputedStyle(probe).color; probe.remove();
          probe.style.color = 'var(--${c.headerTone})'; document.body.append(probe); const headerWant = getComputedStyle(probe).color; probe.remove();
          return { boxes: layout.boxes, bounds: { horizontal: __audit.horizontal(), clipping: __audit.clipping() },
            text: row.querySelector('.val').innerText.trim(), tone: status.className, colour: getComputedStyle(status.querySelector('.i')).color, want, headerWant,
            label: h.title, brokerWord: document.querySelector('#healthPop [data-term="broker"]').parentElement.textContent, headerTone: h.querySelector('svg').getAttribute('class'), headerColour: getComputedStyle(h.querySelector('svg')).color, headerClass: h.className,
            name: h.getAttribute('aria-label'), title: h.getAttribute('title'), ledger: ledger && { title: ledger.title, name: ledger.getAttribute('aria-label') } };
        `);
        const text = N(seen.text);
        const title = seen.label;
        check('executor-health', `${tag}: row copy, semantic tone and header label/tone`, text.startsWith(c.start) && text.endsWith(' · brakes off · checked 19:42:13') && seen.tone === `st ${c.tone}` && seen.colour === seen.want && (c.headerTone === 'ok' ? /^Updated \d+\ss ago$/.test(seen.label) : seen.label === 'Trade record is full') && seen.headerTone.includes(`tone-${c.headerTone}`), seen);
        check('executor-health', `${tag}: complete status sentence in the accessible name and title`, seen.name === `${c.headerTone === 'ok' ? 'Numbers are up to date' : seen.label}. Open status details.` && seen.title === title, seen);
        check('executor-health', `${tag}: header keeps board health's semantic colour`, seen.headerColour === seen.headerWant, seen);
        check('executor-health', `${tag}: exact bytes in the ledger title and accessible name, only when reported`, c.ledger ? seen.ledger?.title === c.ledger && seen.ledger?.name === c.ledger : seen.ledger === null && !text.includes('ledger'), seen.ledger);
        if (c.name === 'healthy') check('executor-health', `${tag}: healthy copy is unchanged`, text === c.start, seen);
        const moved = exactMoves(baseline, boxes);
        check('executor-health', `${tag}: exactly 0 px shift including the reserved status in the same page and broker state; header keeps its class`, !moved.length && seen.headerClass === headerClass && seen.brokerWord === brokerWord, { moved, brokerWord, seen: seen.brokerWord });
        check('executor-health', `${tag}: no overflow or clipping`, bounds.horizontal.scroll <= bounds.horizontal.client && !bounds.clipping.length, bounds);
        if (['capture-degraded', 'ledger-full'].includes(c.name)) {
          if (viewport.width !== 360) await auditScreen(page, viewport, theme, `system executor ${c.name}`);
          await crop('#rtRows .rt-row:nth-child(4)', `${viewport.name}-${theme}-settings-executor-${c.name}`);
          await crop('header.top', `${viewport.name}-${theme}-header-executor-${c.name}`);
        }
        // Navigation renders synchronously. Settle the destination with
        // Details open, and again after returning through Settings to System.
        const desk = await readAfterPaint(page, `
          document.querySelector('.nav [data-go="desk"]').click();
          document.querySelector('#hdrHealth').click()`, `(() => {
          const pop = document.getElementById('healthPop');
          // The status summary comes first; keep checking the diagnostic paragraph.
          return { open: pop.classList.contains('on'), problem: pop.querySelector('p:not(.status-sentence)').textContent, headerTone: document.documentElement.dataset.joeState,
            horizontal: __audit.horizontal(), clipping: __audit.clipping() };
        })()`).then(copyText);
        check('executor-health', `${tag}: Desk explains executor health without changing the board tone`, desk.open && N(desk.problem) === (c.problem ?? 'No current problems.') && desk.headerTone === c.headerTone, desk);
        check('executor-health', `${tag}: Desk explanation has no overflow or clipping`, desk.horizontal.scroll <= desk.horizontal.client && !desk.clipping.length, desk);
        if (['capture-degraded', 'ledger-full'].includes(c.name)) await crop('#healthPop', `${viewport.name}-${theme}-desk-executor-${c.name}`);
        await ev(`document.querySelector('#settingsBtn').click()`);
        await go(page, 'system');
      }
      // The production status renderer: every ranked reason, in the same
      // viewport/font. Fixed geometry, complete title/name, and one-line clamp.
      const ctx = { feeds: { data: { value: snapshot, receivedAt: NOW, generatedAdvancedAt: NOW } },
        states: { gateway: { state: 'fresh', ageSeconds: 179 } }, now: at(NOW, 9) };
      const reference = headerHealth(ctx, { reason: 'board_ok', tone: 'green', statusTone: 'ok' });
      const views = healthCases.map(h => headerHealth(ctx, { ...h,
        tone: h.statusTone === 'ok' ? 'green' : h.statusTone === 'bad' ? 'red' : 'yellow' }));
      // One stable live layout per viewport/theme. Compare each pair in
      // that same frame, then restore the live button before any crop or tick.
      async function measureHeaders(view) {
        const measured = await ev(`(${afterStableLayout.toString()})(${J(geometrySelectors)}, () => {
          const button = document.getElementById('hdrHealth'), views = ${J(view)};
          const html = button.innerHTML, title = button.getAttribute('title'), name = button.getAttribute('aria-label');
          const restore = (key, value) => value === null ? button.removeAttribute(key) : button.setAttribute(key, value);
          const measure = view => {
            button.innerHTML = ${J(reference.html)};
            const before = __audit.rects(${J(geometrySelectors)});
            button.innerHTML = view.html;
            button.title = view.title; button.setAttribute('aria-label', view.label);
            const after = __audit.rects(${J(geometrySelectors)}), label = button.querySelector('b');
            const row = document.querySelector('.top-in'), rowBox = row.getBoundingClientRect();
            const first = row.querySelector('.brand').getBoundingClientRect(), last = document.getElementById('themeBtn').getBoundingClientRect();
            const css = getComputedStyle(row), headerLayout = (${headerLayout.toString()})();
            return { before, after, headerLayout, clamps: __audit.clamps([label]),
              title: button.title, name: button.getAttribute('aria-label'), icon: button.querySelector(':scope > svg use').getAttribute('href'),
              height: { header: rowBox.height, button: button.getBoundingClientRect().height },
              inset: { left: first.left - rowBox.left, right: rowBox.right - last.right, paddingLeft: css.paddingLeft, paddingRight: css.paddingRight },
              horizontal: headerLayout.horizontal, clipping: __audit.clipping() };
          };
          try { return Array.isArray(views) ? views.map(measure) : measure(views); }
          finally {
            button.innerHTML = html;
            restore('title', title);
            restore('aria-label', name);
          }
        })`);
        return measured;
      }
      const measurements = await measureHeaders(views);
      for (const [index, h] of healthCases.entries()) {
        const measured = measurements[index], view = views[index];
        check('executor-health', `${viewport.name} ${theme} ${h.reason}: one line with complete accessible sentence and no overflow`,
          measured.clamps.length === 1 && measured.clamps.every(c => c.ok) && measured.title === view.sentence && measured.name === view.label &&
          measured.horizontal.scroll <= measured.horizontal.client && !measured.clipping.length, measured);
        checkHeaderLayout('executor-health', `${viewport.name} ${theme} ${h.reason}`, measured.headerLayout);
        check('executor-health', `${viewport.name} ${theme} ${h.reason}: header and button retain their heights`,
          measured.height.header === (viewport.width <= 960 ? 54 : 58) && measured.height.button === (viewport.width <= 960 ? 44 : 34), measured.height);
        check('executor-health', `${viewport.name} ${theme} ${h.reason}: exactly 0 px movement`, !exactMoves(measured.before, measured.after).length, measured);
        if (viewport.width === 360) check('executor-health', `${theme} ${h.reason}: 16 px phone inset`, measured.inset.left === 16 && measured.inset.right === 16, measured.inset);
        if (viewport.mobile && headerCrops.has(h.reason)) await captureHeaderCrop(page, view,
          selector => crop(selector, `${viewport.name}-${theme}-header-${headerCrops.get(h.reason)}`));
      }
      const rendersBefore = await ev('(() => { const before = window.__joedesk.renders; return window.__joedesk.refresh().then(() => before); })()');
      let renderWait = null;
      try { await waitFor(page, `window.__joedesk.renders > ${rendersBefore}`, 5000); } catch (error) { renderWait = error.message; }
      const rendersAfter = await ev('window.__joedesk.renders');
      check('executor-health', `${viewport.name} ${theme}: board keeps rendering after the header crops`, renderWait === null && rendersAfter > rendersBefore, { rendersBefore, rendersAfter, renderWait });
      // Compare every real board-health sentence with the hidden reserve in
      // this font/column, then restore the real healthy sentence.
      const reserve = await ev(`(() => {
        const row = document.querySelector('#rtRows .rt-row:nth-child(6)'), text = row.querySelector('.rt-reserve > .st > span'), original = text.innerHTML;
        const sizing = row.querySelector('.rt-sizing .st > span'), height = sizing.getBoundingClientRect().height;
        const sentences = ${J(healthCases)}.map(h => { text.textContent = h.label + ' · ' + h.explanation; return { reason: h.reason, height: text.getBoundingClientRect().height }; });
        text.innerHTML = original;
        const executor = document.querySelector('#rtRows .rt-row:nth-child(4) .rt-sizing').textContent;
        return { height, sentences, executor };
      })()`);
      check('executor-health', `${viewport.name} ${theme}: board-status reserve is the true longest health sentence`, reserve.sentences.every(s => s.height <= reserve.height) && reserve.sentences.some(s => s.height === reserve.height), reserve);
      check('executor-health', `${viewport.name} ${theme}: executor reserves 999,9 TB per value and the real longest flags`, N(reserve.executor) === 'Degraded · results capture failing — trading continues · ledger 999,9 TB of 999,9 TB · emergency stop on · broker not reachable · brakes off · checked 23:59:59', reserve.executor);
      // Beyond the normal reserve, TB values remain truthful and may add
      // lines. Check containment/accessibility rather than forbidding growth.
      const large = await executor.push({ status: 'degraded', reason: 'results_capture_failed',
        ledgerBytes: Number.MAX_SAFE_INTEGER, ledgerCapBytes: Number.MAX_SAFE_INTEGER });
      check('executor-health', `${viewport.name} ${theme}: very large ledger is accepted`, large.status === 200, large);
      await refreshExecutor();
      // refresh finishes the reads; System still renders on its next frame.
      // Wait for this ledger's exact bytes, rather than a frame or an old row.
      const exactLedger = 'Ledger: 9007199254740991 bytes of 9007199254740991 bytes';
      let ledgerWait = null;
      try {
        await waitFor(page, `(() => { const ledger = document.querySelector('#rtRows .rt-row:nth-child(4) [role="group"]'); return ledger?.title === ${J(exactLedger)} && ledger?.getAttribute('aria-label') === ${J(exactLedger)}; })()`, 5000);
      } catch (error) { ledgerWait = error.message; }
      await settle(page);
      const largeView = await ev(`(() => { const ledger = document.querySelector('#rtRows .rt-row:nth-child(4) [role="group"]'); return { present: Boolean(ledger), text: ledger?.textContent ?? null, title: ledger?.title ?? null, name: ledger?.getAttribute('aria-label') ?? null, horizontal: __audit.horizontal(), clipping: __audit.clipping() }; })()`);
      const conditions = { rendered: largeView.present, exactBytesReady: ledgerWait === null, formattedTB: N(largeView.text) === 'ledger 9007,2 TB of 9007,2 TB',
        exactTitle: largeView.title === exactLedger, exactAccessibleName: largeView.name === exactLedger,
        noOverflow: largeView.horizontal.scroll <= largeView.horizontal.client, noClipping: !largeView.clipping.length };
      const failed = Object.keys(conditions).filter(k => !conditions[k]);
      check('executor-health', `${viewport.name} ${theme}: very large TB values wrap without clipping and preserve exact bytes`, !failed.length, { failed, conditions, ledgerWait, ...largeView });
    }
  }

  // One changed day can put the review tick far below the fold: Before and
  // After each show the full list of wake windows.
  if (run('review-focus')) {
    const fleet = designFleet(), [session] = fleet.cadence.wakeWindows;
    fleet.cadence.wakeWindows = Array.from({ length: 16 }, (_, i) => ({ ...session, id: `session-${i}` }));
    await openSettings(await designBoard({ fleet }), VIEWPORTS[1], 'light');
    await click('[data-wday="0"][data-d="sat"]');
    await ev(`document.getElementById('reviewBtn').focus()`);
    const reviewFocus = () => ev(`(() => {
      const body = document.querySelector('#diffDlg .dlg-b'), a = document.activeElement;
      const box = body.getBoundingClientRect(), r = a.getBoundingClientRect();
      return { active: a.id, body: a === body, ring: a.matches(':focus-visible') && getComputedStyle(a).outlineStyle !== 'none',
        named: body.matches('[role="region"]') && Boolean(body.getAttribute('aria-label')?.trim()),
        top: r.top, bottom: r.bottom, visible: r.top >= Math.max(0, box.top) && r.bottom <= Math.min(innerHeight, box.bottom),
        scroll: body.scrollTop, overflow: body.scrollHeight - body.clientHeight };
    })()`);
    await key('Enter');
    const start = await reviewFocus();
    check('AC-33', 'A long keyboard review starts with visible focus at the top of the named comparison region',
      start.overflow > 0 && start.scroll === 0 && start.body && start.named && start.ring && start.visible, start);
    await key('End');
    await waitFor(page, `(() => { const b = document.querySelector('#diffDlg .dlg-b'); return b.scrollTop > 0 && b.scrollHeight - b.clientHeight - b.scrollTop <= 1; })()`);
    await key('Tab');
    const tick = await reviewFocus();
    check('AC-33', 'End scrolls the comparison and Tab reaches the visible review checkbox',
      tick.active === 'diffReviewed' && tick.ring && tick.visible && tick.scroll > 0, tick);
    await key('Escape');
    await key('Enter');
    const again = await reviewFocus();
    check('AC-33', 'Escape returns to Review changes and reopening starts at the top again',
      again.body && again.ring && again.scroll === 0, again);
    await key('Tab');
    const next = await reviewFocus();
    check('AC-33', 'Tab from the top brings the checkbox into view even without manually scrolling',
      next.active === 'diffReviewed' && next.visible && next.ring, next);
    await key('Escape');
    await click('[data-wday="0"][data-d="sat"]');
    await click('[data-bump="1"][data-for="desks.maxBusyDesks"]');
    await ev(`document.getElementById('reviewBtn').focus()`);
    await key('Enter');
    const short = await reviewFocus();
    check('AC-33', 'A review that fits still goes straight to the visible checkbox',
      short.overflow === 0 && short.active === 'diffReviewed' && short.visible && short.ring, short);
    await key('Escape');
    await click('#discardBtn');
  }

  // ---------- 2 · Edited: Edit, Review changes, Confirm, Send; nothing moves ----------
  if (run('edit')) {
    const combos = [[VIEWPORTS[0], 'light', null], [VIEWPORTS[0], 'dark', null], [VIEWPORTS[1], 'light', null], [VIEWPORTS[1], 'dark', null], [VIEWPORTS[0], 'light', WIDE_FONT], [VIEWPORTS[1], 'dark', WIDE_FONT]];
    for (const [viewport, theme, font] of combos) {
      const tag = `${viewport.name} ${theme}${font ? ' wide font' : ''}`;
      const b = await designBoard();
      await openSettings(b, viewport, theme, { font });
      const clean = await note();
      check('AC-24', `${tag}: no draft bar before a change and every action disabled`, !clean.bar && !clean.notice && N(clean.text) === 'No changes · version 12 is current' && clean.buttons.every(x => !x), clean);
      const movements = await measureDraft();
      let moved = [];
      const still = async what => { const m = await movements(); if (m.length) moved.push({ what, m: m.slice(0, 3) }); };
      // Edit six settings by their own controls.
      await mouse('[data-bump="1"][data-for="desks.maxBusyDesks"]'); await still('stepper');
      await type(fieldSel('quota.codex.reservePct'), '20'); await still('reserve');
      await mouse('[data-switch="quota.behavior.amber"]'); await still('switch');
      await type(fieldSel('desks.keep'), 'DEMO'); await still('kept holdings');
      await type(fieldSel('cadence.usOpenArm'), '15:40'); await still('time');
      await mouse('[data-wday="0"][data-d="sat"]'); await still('wake window day');
      const dirty = await note();
      const saved = await ev(`Object.fromEntries([...document.querySelectorAll('#setMain [data-saved]')].map(e => [e.dataset.saved, __audit.visible(e) ? e.textContent : '']))`);
      check('AC-24', `${tag}: six changes in the draft, not saved in this browser; review before you send`, dirty.bar && N(dirty.text) === '6 changes in your draft · not saved in this browser; review before you send' && J(dirty.buttons) === J([true, true, true, false]), dirty);
      check('AC-24', `${tag}: each changed setting shows its saved value; the reserve's meter follows the draft, and no caption repeats its %`,
        N(saved['desks.maxBusyDesks']) === 'Saved: 5 desks' && N(saved['quota.codex.reservePct']) === 'Saved: 15 %' && N(saved['quota.behavior.amber']) === 'Saved: Nonessential work slows down' && N(saved['desks.keep']) === 'Saved: SXR8, TSLA' &&
        N(saved['cadence.usOpenArm']) === 'Saved: 15:35 Vienna time' && N(saved['cadence.wakeWindows']) === 'Saved: 2 wake windows' && saved['quota.grok.reservePct'] === '' &&
        !(await ev(`/of every 100/.test(document.getElementById('set-quota').innerText)`)) && (await ev(`document.querySelector('[data-meter="quota.codex.reservePct"]').style.width`)) === '20%', saved);
      // Review changes: the dialog with Before and After, the review tick, then Confirm.
      await mouse('#reviewBtn');
      const dlg = await ev(`(() => { const d = document.getElementById('diffDlg'); return { open: d.open, head: d.querySelector('h2').innerText, base: document.getElementById('diffBase').innerText, rows: [...d.querySelectorAll('#diffList li')].map(l => l.innerText.replace(/\\s+/g, ' ').trim()),
        confirm: document.getElementById('diffConfirm').disabled, ticked: document.getElementById('diffReviewed').checked, active: document.activeElement?.id, outline: getComputedStyle(document.activeElement).outlineStyle, ...__audit.opaque(d) }; })()`);
      const rowsWant = [['Busy desks at once', 'desks.maxBusyDesks', '5 desks', '6 desks'], ['Capital cap per desk'], ['Kept holdings', 'desks.keep', 'SXR8, TSLA', 'SXR8, TSLA, DEMO']];
      check('AC-24', `${tag}: Review changes opens "Check what will change" for version 12 with every Before and After; Confirm waits for the tick`, dlg.open && dlg.head === 'Check what will change' && dlg.base === 'Version 12' && dlg.rows.length === 6 &&
        N(dlg.rows[0]) === 'Busy desks at once desks.maxBusyDesks Before: 5 desks After: 6 desks' && dlg.rows.some(r => N(r) === 'Kept holdings desks.keep Before: SXR8, TSLA After: SXR8, TSLA, DEMO') &&
        dlg.rows.some(r => N(r) === 'When capacity gets low quota.behavior.amber Before: Nonessential work slows down After: Nonessential work is parked') && dlg.confirm && !dlg.ticked && dlg.bgAlpha === 1, { dlg, rowsWant: rowsWant.length });
      check('AC-33', `${tag}: opened by the pointer, focus is in the dialog's heading without a ring`, dlg.active === 'diffTitle' && dlg.outline === 'none', dlg);
      await still('review dialog');
      if (viewport.name === '1440' && !font) await viewShot(`${viewport.name}-${theme}-settings-review`, 'Settings: Review changes, Before and After of six settings, the review tick');
      await mouse('#diffDlg .check');
      check('AC-24', `${tag}: the review tick enables Confirm review`, !(await ev(`document.getElementById('diffConfirm').disabled`)));
      await mouse('#diffConfirm');
      const confirmed = await note();
      check('AC-24', `${tag}: Confirm review closes the dialog: six changes reviewed, ready to send as version 13`, !(await ev(`document.getElementById('diffDlg').open`)) && N(confirmed.text) === '6 changes reviewed · ready to send as version 13' && J(confirmed.buttons) === J([true, true, true, true]) &&
        (await toastText()) === 'Review confirmed for version 12.', confirmed);
      await still('confirm and toast');
      // Section changes from the sub-nav, in this font too.
      for (const id of ['set-desks', 'set-cadence', 'set-appearance', 'set-mode']) {
        await mouse(`#setNav a[data-sec="${id}"]`, false);
        const marked = await ev(`document.querySelector('#setNav a[aria-current="true"]')?.dataset.sec`);
        if (marked !== id) moved.push({ what: `section ${id} not marked`, marked });
        await still(`section ${id}`);
      }
      check('no-shift', `${tag}: edits, the Saved lines, the review dialog, the confirmation, the toast and section changes move nothing (±0.5 px)`, !moved.length, moved);
      if (viewport.name === '1440' && !font) await viewShot(`${viewport.name}-${theme}-settings-reviewed`, 'Settings: six changes reviewed, ready to send as version 13 (edit bar, toast)');
      // Send to the desks: one POST, a paper draft of version 12; version 13 is written.
      const since = page.requests.length;
      const aboveLog = await beforeLog();
      await mouse('#sendBtn'); sends++;
      await waitFor(page, `document.getElementById('editNote').dataset.state === 'sent'`);
      const sent = posts(since);
      const body = sent[0]?.postData ? JSON.parse(sent[0].postData) : null;
      const c = body?.config;
      check('AC-24', `${tag}: Send to the desks makes exactly one POST to ${PROPAGATE}: { baseRev, config }, paper, kept floor intact`, sent.length === 1 && new URL(sent[0].url).pathname === PROPAGATE && body.baseRev === 'fc-000012' && c.rev === 'fc-000012' && c.mode === 'paper' &&
        J(c.desks.keep) === J(['SXR8', 'TSLA', 'DEMO']) && c.desks.maxBusyDesks === 6 && c.quota.codex.reservePct === 20 && c.quota.behavior.amber === 'park_nonessential' && c.cadence.usOpenArm === '15:40' &&
        J(c.cadence.wakeWindows[0].days) === J(['mon', 'tue', 'wed', 'thu', 'fri', 'sat']) && J(c.tools) === J(designFleet().tools) && J(c.secretSlots) === J(designFleet().secretSlots), { sent: sent.map(r => r.url), body });
      const after = await note();
      const tst = await toastText();
      const { where, log, systemBoxes } = await systemFacts(`document.querySelector('#log li')?.innerText.includes('${ACTOR}')`,
        `{ systemBoxes: __audit.rects(${J(ABOVE_LOG)}) }`);
      const page2 = await ev(`({ sub: document.getElementById('setSub').innerText.trim(), saved: [...document.querySelectorAll('#setMain [data-saved]')].filter(__audit.visible).map(e => e.textContent).join(''),
        busy: document.querySelector('${fieldSel('desks.maxBusyDesks')}').value })`);
      check('AC-24', `${tag}: sent: the bar closes and the status says version 13 is saved and the desks' reload is not confirmed; the toast names the settings as the page does`, !after.bar && N(after.notice) === 'Sent version 13 · saved to the shared file. The desks’ reload is not confirmed.' &&
        /^Sent version 13 to the desks: (?!.*desks\.maxBusyDesks).*Busy desks at once.*\. Amy and the desks pick it up on their next read; this board cannot confirm that\.$/.test(N(tst)) && J(after.buttons) === J([false, false, false, false]), { after, tst });
      check('AC-24', `${tag}: the page shows version 13: values saved, the change log attributes the send, Where this is defined updates`, N(page2.sub) === 'Fleet settings version 13 · paper only' && page2.saved === '' && page2.busy === '6' &&
        new RegExp(`^Sent .* Version 12 ?13 ${ACTOR} · `).test(N(log[0])) && /Busy desks at once/.test(log[0]) && N(where['Last sent']) === expectedLastSent(b, 'Sent') && N(where['Saved version']) === 'Version 13 · fc-000013 rev', { page2, log, where });
      const stored = await served(b);
      check('AC-24', `${tag}: the board server holds version 13, paper, with the reviewed changes`, stored.rev === 'fc-000013' && stored.mode === 'paper' && stored.desks.maxBusyDesks === 6 && J(stored.desks.keep) === J(['SXR8', 'TSLA', 'DEMO']), { rev: stored.rev });
      const afterLog = shifted(aboveLog, [...await rects(ABOVE_LOG), ...systemBoxes]);
      check('no-shift', `${tag}: sending moves nothing above the change log (±0.5 px)`, !afterLog.length, afterLog.slice(0, 4));
      if (viewport.name === '1440' && !font) {
        await viewShot(`${viewport.name}-${theme}-settings-sent`, 'Settings: sent as version 13 (send status, toast)');
        await auditScreen(page, viewport, theme, 'settings (sent)');
      }
      await resetToast();
    }
    // Save draft, reload, Discard; an invalid value stops at its message.
    {
      const viewport = VIEWPORTS[1], tag = `${viewport.name} light draft`;
      const b = await designBoard();
      await openSettings(b, viewport, 'light');
      await type(fieldSel('amy.routines.close'), 'Close of day recap');
      const unsaved = await note();
      await mouse('#savePreview');
      const savedBar = await note(), asked = page.leavePrompts.length;
      check('AC-24', `${tag}: the edit bar says whether the draft is saved in this browser`, unsaved.bar && savedBar.bar && N(unsaved.text) === '1 change in your draft · not saved in this browser; review before you send' &&
        N(savedBar.text) === '1 change in your draft · saved in this browser; review before you send' && J(savedBar.buttons) === J(unsaved.buttons), { unsaved, savedBar });
      check('AC-24', `${tag}: Save draft keeps the draft in this browser for version 12`, (await toastText()) === 'Draft saved in this browser for version 12.' &&
        JSON.parse(await ev(`localStorage.getItem('joe-fleet-config-preview-v1')`)).baseRev === 'fc-000012');
      await load(page, b.url, 'settings');
      await waitFor(page, `document.querySelector('${fieldSel('amy.routines.close')}')?.value === 'Close of day recap'`);
      const restored = await note();
      check('AC-24', `${tag}: after a reload, which asks nothing, the saved draft is back, still to be reviewed`, page.leavePrompts.length === asked && restored.bar && N(restored.text) === '1 change in your draft · saved in this browser; review before you send' && N(await ev(`document.querySelector('[data-saved="amy.routines.close"]').textContent`)) === 'Saved: Close recap', restored);
      await mouse('#discardBtn');
      const discarded = await note();
      check('AC-24', `${tag}: Discard restores the saved settings and forgets the draft`, (await toastText()) === 'Draft discarded. The fields show the saved settings again.' && !discarded.bar && N(discarded.text) === 'No changes · version 12 is current' &&
        (await ev(`document.querySelector('${fieldSel('amy.routines.close')}').value`)) === 'Close recap' && (await ev(`localStorage.getItem('joe-fleet-config-preview-v1')`)) === null, discarded);
      const since = page.requests.length;
      await resetToast();
      // JOED-208: a refused review stays at its field and in the edit bar.
      const refusal = () => ev(`(() => { const e = document.querySelector('${fieldSel('cadence.usOpenArm')}'), p = document.querySelector('[data-error="cadence.usOpenArm"]'), r = e.getBoundingClientRect(), m = p.getBoundingClientRect();
        return { shown: __audit.visible(p), text: p.innerText.trim(), whole: p.scrollWidth <= p.clientWidth, focused: document.activeElement === e, invalid: e.getAttribute('aria-invalid'),
          described: (e.getAttribute('aria-describedby') ?? '').split(' ').map(id => document.getElementById(id)?.textContent ?? ''), below: m.top >= r.bottom - 1,
          clear: r.top >= document.querySelector('header.top').getBoundingClientRect().bottom && m.bottom <= document.getElementById('editbar').getBoundingClientRect().top,
          others: [...document.querySelectorAll('[data-error]')].filter(__audit.visible).length }; })()`);
      await type(fieldSel('cadence.usOpenArm'), '9:30');
      const typing = await refusal();
      check('AC-24', `${tag}: typing alone marks nothing as wrong`, !typing.shown && typing.invalid === null, typing);
      await mouse('#reviewBtn');
      const refusedAt = await refusal(), refusedBar = await note(), wrong = 'Earliest US-open start must use 24-hour time like 15:35.';
      check('AC-24', `${tag}: an invalid value is named under its field and in the edit bar; no dialog, no toast, no request`, refusedAt.shown && refusedAt.whole && refusedAt.below && N(refusedAt.text) === wrong && refusedAt.others === 1 &&
        refusedBar.state === 'invalid' && N(refusedBar.text) === `1 setting needs fixing · ${wrong}` && J(refusedBar.buttons) === J([true, true, true, false]) && (await toastText()) === null && !(await ev(`document.getElementById('diffDlg').open`)) && !posts(since).length, { refusedAt, refusedBar });
      check('AC-33', `${tag}: the refused field has the focus, says it is invalid and why, clear of the header and the edit bar`, refusedAt.focused && refusedAt.invalid === 'true' && refusedAt.described[0] === wrong && refusedAt.clear, refusedAt);
      await viewShot('1024-light-settings-invalid', 'Settings: Review changes refused one value; the message stays at its field and in the edit bar');
      await auditScreen(page, viewport, 'light', 'settings (invalid)');
      await type(fieldSel('cadence.usOpenArm'), '15:40');
      const fixed = await refusal(), fixedBar = await note();
      check('AC-24', `${tag}: a valid value clears the message at once`, !fixed.shown && fixed.invalid === null && N(fixedBar.text) === '1 change in your draft · not saved in this browser; review before you send', { fixed, fixedBar });
      // Left without saving: the browser asks once. Without a draft it asks nothing.
      const prompts = page.leavePrompts.length;
      await load(page, b.url, 'settings');
      await waitFor(page, `document.getElementById('editNote').dataset.state === 'clean'`);
      const left = page.leavePrompts.length - prompts;
      await load(page, b.url, 'settings');
      await waitFor(page, `document.getElementById('editNote').dataset.state === 'clean'`);
      check('AC-24', `${tag}: leaving with an unsaved draft asks once; leaving without one asks nothing`, left === 1 && page.leavePrompts.length === prompts + 1, { left, total: page.leavePrompts.length - prompts });
      await resetToast();
    }
  }

  // ---------- 3 · Stale version: another send wins; the conflict is surfaced and audited ----------
  if (run('stale')) {
    for (const viewport of DESKTOP) for (const theme of THEMES) {
      const tag = `${viewport.name} ${theme} stale`;
      const b = await designBoard();
      await openSettings(b, viewport, theme);
      await mouse('[data-bump="1"][data-for="desks.maxBusyDesks"]');
      await mouse('#reviewBtn'); await mouse('#diffDlg .check'); await mouse('#diffConfirm');
      // Another reviewer sends the next version first.
      const otherSend = async change => {
        const config = await served(b), baseRev = config.rev;
        change(config);
        const r = await fetch(`${b.url}fleet-config/propagate`, { method: 'POST', headers: { 'x-auth-request-user': 'amy', origin: `http://127.0.0.1:${b.port}`, 'content-type': 'application/json' }, body: J({ baseRev, config }) });
        return r.status;
      };
      const reviewed = () => ev(`(() => { const d = document.getElementById('diffDlg'), also = [...d.querySelectorAll('.d-also')], box = d.getBoundingClientRect();
        return { open: d.open, base: document.getElementById('diffBase').innerText, rows: [...d.querySelectorAll('#diffList li')].map(l => l.innerText.replace(/\\s+/g, ' ').trim()),
          whole: also.every(p => { const r = document.createRange(); r.selectNodeContents(p); const t = r.getBoundingClientRect(); return t.left >= box.left && t.right <= box.right && d.scrollWidth <= d.clientWidth; }) }; })()`);
      const first = await otherSend(c => { c.quota.codex.reservePct = 25; });
      check('AC-24', `${tag}: another send writes version 13 first`, first === 200, first);
      const since = page.requests.length;
      await mouse('#sendBtn'); sends++;
      await waitFor(page, `document.getElementById('editNote').dataset.state === 'failed'`);
      await waitFor(page, `!document.getElementById('reviewBtn').disabled`);
      const failed = await note(), tst = await toastText();
      const body = JSON.parse(posts(since)[0]?.postData ?? 'null');
      check('AC-24', `${tag}: the stale send names the version saved meanwhile in the edit bar and the toast, and says the draft is kept`, N(failed.text) === 'Not sent · version 13 was saved meanwhile. Your change is kept; review it against version 13.' &&
        N(tst) === 'Sending failed for version 12 (Busy desks at once): version 13 was saved meanwhile.' && posts(since).length === 1 && body?.baseRev === 'fc-000012' && body.config.mode === 'paper', { failed, tst });
      const { log } = await systemFacts(`document.querySelector('#log li')?.innerText.includes('the version had changed')`);
      // The server lists every key in which the stale draft differs from the current version.
      check('AC-24', `${tag}: the conflict is audited: "Not sent · the version had changed", attributed, below it the other send`, new RegExp(`^Not sent .* Version 13 · not changed ${ACTOR} · the version had changed · (Codex capacity kept free, )?Busy desks at once$`).test(N(log[0])) && /^Sent .* Version 12 ?13 amy · Codex capacity kept free$/.test(N(log[1])), log);
      const current = await served(b);
      check('AC-24', `${tag}: the draft is kept to be reviewed again; nothing of it was written`, (await ev(`document.querySelector('${fieldSel('desks.maxBusyDesks')}').value`)) === '6' && J(failed.buttons) === J([true, true, true, false]) &&
        current.desks.maxBusyDesks === 5 && current.rev === 'fc-000013');
      if (viewport.name === '1440') await viewShot(`${viewport.name}-${theme}-settings-stale`, 'Settings: a send refused because version 13 was saved meanwhile; the draft is kept');
      await auditScreen(page, viewport, theme, 'settings (stale version)');
      // The kept draft is reviewed against version 13 and sent as version 14, the other send's change included.
      await mouse('#reviewBtn');
      const again = await reviewed();
      check('AC-24', `${tag}: the review is against version 13 and lists only the reader's own change`, again.open && again.base === 'Version 13' && J(again.rows.map(N)) === J(['Busy desks at once desks.maxBusyDesks Before: 5 desks After: 6 desks']) &&
        (await ev(`document.querySelector('${fieldSel('quota.codex.reservePct')}').value`)) === '25', again);
      await mouse('#diffDlg .check'); await mouse('#diffConfirm');
      await mouse('#sendBtn'); sends++;
      await waitFor(page, `document.getElementById('editNote').dataset.state === 'sent'`);
      const merged = await served(b);
      check('AC-24', `${tag}: the retry is sent as version 14 and keeps the other send's change`, N((await note()).text).startsWith('Sent version 14') && merged.rev === 'fc-000014' && merged.desks.maxBusyDesks === 6 && merged.quota.codex.reservePct === 25, merged);
      await resetToast();
      // Another send while the reader edits: the edit bar says so before any send, and the review marks what both changed.
      await type(fieldSel('quota.codex.reservePct'), '20');
      await type(fieldSel('amy.routines.close'), 'Close of day recap');
      await mouse('#savePreview');
      const second = await otherSend(c => { c.quota.codex.reservePct = 30; });
      await ev(`window.__joedesk.refresh('fleet').then(() => true)`);
      const outdated = await note();
      check('AC-24', `${tag}: a version saved while editing is named in the edit bar at once; the draft stays and can be reviewed, not sent`, second === 200 && outdated.state === 'outdated' && N(outdated.text) === 'Version 15 was saved meanwhile · your 2 changes are kept; review them against version 15' &&
        J(outdated.buttons) === J([true, true, true, false]) && (await ev(`document.querySelector('${fieldSel('quota.codex.reservePct')}').value`)) === '20', { second, outdated });
      await auditScreen(page, viewport, theme, 'settings (newer version while editing)');
      await mouse('#reviewBtn');
      const both = await reviewed();
      check('AC-24', `${tag}: the review marks the setting both changed, whole inside the dialog`, both.base === 'Version 15' && both.whole && J(both.rows.map(N)) === J(['Codex capacity kept free quota.codex.reservePct Before: 30 % After: 20 % Another save changed this too. Sending replaces that value with yours.',
        'Close of day amy.routines.close Before: Close recap After: Close of day recap']), both);
      if (viewport.name === '1440') await viewShot(`${viewport.name}-${theme}-settings-newer-review`, 'Settings: a draft reviewed against a version saved meanwhile; a setting both changed says so');
      await mouse('#diffCancel');
      // The draft saved before version 15 comes back on it after a reload.
      await resetToast();
      await load(page, b.url, 'settings');
      await waitFor(page, `document.querySelector('${fieldSel('amy.routines.close')}')?.value === 'Close of day recap'`);
      const moved = await note(), movedToast = await toastText();
      check('AC-24', `${tag}: after a reload the saved draft is kept on version 15 and the page says so`, N(moved.text) === '2 changes in your draft · saved in this browser; review before you send' &&
        N(movedToast) === 'Your saved draft was made on version 14. Its changes are kept on version 15; review them before you send.', { moved, movedToast });
      // Saved again once it is on version 15, the draft still says what both changed after another reload.
      await mouse('#reviewBtn'); await mouse('#diffCancel');
      await mouse('#savePreview');
      await resetToast();
      await load(page, b.url, 'settings');
      await waitFor(page, `document.querySelector('${fieldSel('amy.routines.close')}')?.value === 'Close of day recap'`);
      await mouse('#reviewBtn');
      const kept = await reviewed();
      check('AC-24', `${tag}: saved on version 15 and reloaded, the review still marks the setting both changed`, kept.base === 'Version 15' && J(kept.rows) === J(both.rows), kept);
      await mouse('#diffCancel');
      await mouse('#discardBtn');
      check('AC-24', `${tag}: Discard takes the newest saved version`, N((await note()).text) === 'No changes · version 15 is current' && (await ev(`document.querySelector('${fieldSel('quota.codex.reservePct')}').value`)) === '30');
      await resetToast();
    }
  }

  // ---------- 4 · Send failures: the store fails, the server is gone, the settings cannot be read ----------
  if (run('failure')) {
    for (const viewport of DESKTOP) for (const theme of THEMES) {
      const tag = `${viewport.name} ${theme} failure`;
      const b = await designBoard();
      await openSettings(b, viewport, theme);
      const ready = async () => { await mouse('#reviewBtn'); await mouse('#diffDlg .check'); await mouse('#diffConfirm'); };
      await type(fieldSel('cadence.deskWatch'), 'desk-watch-two');
      await ready();
      await intercept({ match: 'fleet-config/propagate', answer: () => ({ status: 500, body: { ok: false, error: 'fleet config store failed' } }) });
      await mouse('#sendBtn'); sends++;
      await waitFor(page, `document.getElementById('editNote').dataset.state === 'failed'`);
      check('AC-24', `${tag}: a failed write (a plain 500): "version 12 was not confirmed as written: fleet config store failed"; the draft stays`, N((await note()).text) === 'Not sent · version 12 was not confirmed as written: fleet config store failed.' &&
        N(await toastText()) === 'Sending failed for version 12 (Desk watcher routine): fleet config store failed.' && (await ev(`document.querySelector('${fieldSel('cadence.deskWatch')}').value`)) === 'desk-watch-two');
      if (viewport.name === '1440') await viewShot(`${viewport.name}-${theme}-settings-failed`, 'Settings: the send failed, the draft stays');
      await auditScreen(page, viewport, theme, 'settings (send failed)');
      await ready();
      await intercept({ match: 'fleet-config/propagate', answer: () => ({ fail: 'ConnectionRefused' }) });
      await mouse('#sendBtn'); sends++;
      await waitFor(page, `document.getElementById('editNote').dataset.state === 'failed' && document.getElementById('editNote').innerText.includes('did not answer')`);
      check('AC-24', `${tag}: no answer: "the board server did not answer"`, N((await note()).text) === 'Not sent · version 12 was not confirmed as written: the board server did not answer.');
      await intercept(null);
      // A real, audited failure: the server cannot read its stored settings.
      if (process.getuid?.() !== 0) {
        await ready();
        const file = join(b.dataDir, 'fleet-config.json'), mode = statSync(file).mode;
        chmodSync(file, 0o000);
        let logged, failureLog;
        try {
          logged = await serverLog('fleet config read failed', error => error?.code === 'EACCES' && error.path === file, async () => {
            await mouse('#sendBtn'); sends++;
            await waitFor(page, `document.getElementById('editNote').dataset.state === 'last-good' && document.getElementById('editNote').innerText.includes('fleet config unavailable')`);
            failureLog = await systemFacts(`document.querySelector('#log li')?.innerText.includes('could not be read')`);
          });
          check('AC-24', `${tag}: the server's own failure is surfaced and audited ("the saved settings could not be read")`, N((await note()).text) === 'Not sent · version 12 was not confirmed as written: fleet config unavailable. Fleet settings unavailable · showing last good.' &&
            new RegExp(`^Not sent .* ${ACTOR} · the saved settings could not be read`).test(N(failureLog.log[0])));
          check('AC-24', `${tag}: the board server logged this fixture's unreadable file once ("fleet config read failed", EACCES); nothing else`, logged.length === 1, logged.length);
        } finally {
          chmodSync(file, mode);
          await ev('window.__joedesk.refresh().then(() => true)');
          await waitFor(page, `document.getElementById('editNote').dataset.state !== 'last-good' && !document.getElementById('reviewBtn').disabled`);
        }
      }
      // Stored, change log unfinished: the board server writes version 13 but
      // cannot finish its change-log entry (it stays pending) and answers 500
      // naming the version stored. Written: never "Not sent", never a clean success.
      await ready();
      await intercept({ match: 'fleet-config/propagate', answer: async req => {
        const r = await fetch(`${b.url}fleet-config/propagate`, { method: 'POST', headers: { 'x-auth-request-user': ACTOR, origin: `http://127.0.0.1:${b.port}`, 'content-type': 'application/json' }, body: req.postData });
        const done = await r.json();
        const file = join(b.dataDir, 'fleet-config-actions.json'), log = JSON.parse(readFileSync(file, 'utf8'));
        log.entries[log.entries.length - 1] = { ...log.entries.at(-1), outcome: 'pending', reason: 'write_started' };
        writeFileSync(file, J(log));
        return { status: 500, body: { ok: false, error: 'fleet config stored but action log finalization failed', currentRev: done.rev } };
      } });
      const aboveLog = await beforeLog();
      await mouse('#sendBtn'); sends++;
      await waitFor(page, `document.getElementById('editNote').dataset.state === 'stored'`);
      const stored = await note(), storedToast = await toastText();
      await waitFor(page, `document.getElementById('setSub').innerText.includes('version 13')`);
      const { where, log, systemBoxes } = await systemFacts(`document.querySelector('#log li')?.dataset.outcome === 'pending'`,
        `{ systemBoxes: __audit.rects(${J(ABOVE_LOG)}) }`);
      const back = await ev(`({ sub: document.getElementById('setSub').innerText.trim(),
        value: document.querySelector('${fieldSel('cadence.deskWatch')}').value, saved: [...document.querySelectorAll('#setMain [data-saved]')].filter(__audit.visible).map(e => e.textContent).join(''), note: document.getElementById('fleetNotice').innerText.trim() })`);
      check('AC-24', `${tag}: stored but the change log unfinished (a 500 naming fc-000013): "Sent version 13 · saved to the shared file, but the change log could not record it", never "Not sent"`,
        !stored.bar && N(stored.notice) === 'Sent version 13 · saved to the shared file, but the change log could not record it. The desks’ reload is not confirmed.' && J(stored.buttons) === J([false, false, false, false]) &&
        N(storedToast) === 'Sent version 13 to the desks: Desk watcher routine. The change log could not record it and shows it as pending. Amy and the desks pick it up on their next read; this board cannot confirm that.' &&
        !/Not sent|failed/.test(`${stored.text} ${storedToast}`), { stored, storedToast });
      const current = await served(b);
      check('AC-24', `${tag}: stored: the page reads version 13 back, the outcome stays, and the change log shows the send pending, attributed`, N(back.sub) === 'Fleet settings version 13 · paper only' && back.value === 'desk-watch-two' && back.saved === '' && N(back.note) === N(stored.notice) &&
        new RegExp(`^Pending .* Version 12 ?13 · not confirmed ${ACTOR} · writing started; no outcome recorded · .*Desk watcher routine`).test(N(log[0])) && N(where['Last sent']) === expectedLastSent(b, 'Pending') &&
        current.rev === 'fc-000013' && current.cadence.deskWatch === 'desk-watch-two', back);
      const moved = shifted(aboveLog, [...await rects(ABOVE_LOG), ...systemBoxes]);
      check('no-shift', `${tag}: the stored outcome moves nothing above the change log (±0.5 px)`, !moved.length, moved.slice(0, 4));
      if (viewport.name === '1440') await viewShot(`${viewport.name}-${theme}-settings-stored`, 'Settings: stored as version 13, but the change log could not record it (warn outcome, toast; the log shows it pending)');
      await auditScreen(page, viewport, theme, 'settings (stored, change log unfinished)');
      await intercept(null);
      await resetToast();
    }
  }

  // ---------- 5a · Long saved values: the Saved box is sized before any edit ----------
  if (run('long')) {
    const fleet = longFleet(), b = await designBoard({ fleet });
    const KEEP_SAVED = `Saved: ${M.display(M.FIELD['desks.keep'], M.keepExtras(fleet.desks.keep).join(','))}`;
    // Each regular-font case starts fresh and finishes back on the same
    // clean Settings form after Discard or Escape. Reuse it for its wide
    // font pass only. All screenshot cases still get a fresh document.
    let previous;
    const showLong = async (viewport, theme, font) => {
      if (!font || previous !== viewport) await openSettings(b, viewport, theme, { font });
      else {
        await configure(page, viewport, theme);
        await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
        await ev('document.activeElement?.blur(); window.scrollTo(0, 0)');
        await setFont(font);
        await waitFor(page, `document.body.dataset.screen === 'settings' && document.querySelector('#grp-amy [data-row]') &&
          document.getElementById('editNote').dataset.state !== 'loading' && !__audit.visible(document.getElementById('editbar'))`);
      }
      previous = viewport;
    };
    const combos = [[VIEWPORTS[0], 'light', null], [VIEWPORTS[0], 'dark', WIDE_FONT], [VIEWPORTS[1], 'dark', null], [VIEWPORTS[1], 'light', WIDE_FONT]];
    for (const [viewport, theme, font] of combos) {
      const tag = `${viewport.name} ${theme}${font ? ' wide font' : ''} long values`;
      await showLong(viewport, theme, font);
      const movements = await measureDraft();
      const moved = [];
      const still = async what => { const m = await movements(); if (m.length) moved.push({ what, m: m.slice(0, 3) }); };
      // For the visual check, in the regular font: Desk limits before and while editing.
      const desksShot = async (suffix, what) => { if (font) return; await settle(page, `document.getElementById('set-desks').scrollIntoView({ block: 'start' })`); await viewShot(`${viewport.name}-${theme}-settings-long-values${suffix}`, what); };
      await desksShot('-before', 'Settings with the longest values, before editing: 64 kept holdings in the field; the Saved box is reserved, still hidden');
      // The 64 kept holdings lose one; the longest routine and check-in names get short.
      await type(fieldSel('desks.keep'), M.keepExtras(fleet.desks.keep).slice(0, -1).join(',')); await still('64 kept holdings');
      await desksShot('', 'Settings with the longest values, while editing: one of the 64 kept holdings removed; the Saved box shows the count on one line; nothing moved');
      await still('the editing screenshot');
      await type(fieldSel('cadence.deskWatch'), 'desk-watch'); await still('64-character routine name');
      await type(fieldSel('amy.routines.close'), 'Close recap'); await still('80-character check-in name');
      const boxes = await ev(`[...document.querySelectorAll('#setMain [data-saved]')].filter(__audit.visible).map(e => { const r = e.getBoundingClientRect(), lh = parseFloat(getComputedStyle(e).lineHeight);
        const control = document.getElementById('f-' + e.dataset.saved.replace(/[^A-Za-z0-9]/g, '-')), description = document.getElementById(control.getAttribute('aria-describedby'));
        return { key: e.dataset.saved, text: e.textContent, height: r.height, lines: r.height / lh, clipped: e.scrollWidth > e.clientWidth + 1, focusable: e.hasAttribute('tabindex'), title: e.title, description: description?.textContent, hidden: description?.hidden, descriptionWidth: description?.getBoundingClientRect().width, overflow: getComputedStyle(e).textOverflow }; })`);
      const keep = boxes.find(x => x.key === 'desks.keep');
      check('no-shift', `${tag}: the Saved lines show the kept count and complete strings`, boxes.length === 3 && keep?.text === `Saved: ${fleet.desks.keep.length} kept symbols` &&
        boxes.find(x => x.key === 'cadence.deskWatch')?.text === `Saved: ${fleet.cadence.deskWatch}` && boxes.find(x => x.key === 'amy.routines.close')?.text === `Saved: ${fleet.amy.routines.close}`, boxes.map(x => ({ ...x, text: x.text.slice(0, 60) })));
      check('no-shift', `${tag}: every Saved box is one line with ellipsis; the control describes the full text without an extra tab stop`, boxes.every(x => Math.abs(x.lines - 1) < 0.02 && !x.focusable && x.title === x.text && x.description === x.text && !x.hidden && x.descriptionWidth === 1 && x.overflow === 'ellipsis'), boxes.map(x => ({ ...x, text: undefined })));
      await mouse('#reviewBtn'); await still('review dialog');
      const rows = await ev(`[...document.querySelectorAll('#diffList li')].map(l => l.innerText.replace(/\\s+/g, ' ').trim())`);
      check('AC-24', `${tag}: Review changes shows the long Before values whole`, rows.length === 3 && rows.some(r => r.includes(`Before: ${KEEP_SAVED.slice('Saved: '.length)}`)), rows.map(r => r.slice(0, 80)));
      await mouse('#diffDlg .check'); await mouse('#diffConfirm'); await still('confirm and toast');
      for (const id of ['set-amy', 'set-desks']) { await mouse(`#setNav a[data-sec="${id}"]`, false); await still(`section ${id}`); }
      await auditScreen(page, viewport, theme, 'settings (long values edited)');
      await mouse('#discardBtn'); await still('discard');
      check('no-shift', `${tag}: editing the longest values, their Saved lines, the review, the confirmation, the toast, section changes and Discard move nothing (±0.5 px)`, !moved.length, moved);
      await resetToast();
    }
    // Phones: the long values are shown whole, read-only; the gate and its toast move nothing.
    for (const [theme, font] of [['light', null], ['dark', WIDE_FONT]]) {
      const tag = `390 ${theme}${font ? ' wide font' : ''} long values`;
      await showLong(PHONE, theme, font);
      const shown = await ev(`Object.fromEntries([...document.querySelectorAll('#setMain [data-row]')].map(r => [r.dataset.row, [...r.querySelectorAll('.phone-only [data-value]')].filter(__audit.visible).map(e => e.innerText.trim()).join('')]))`);
      check('AC-23', `${tag}: phones show the long values whole, read-only`, N(shown['desks.keep']) === N(KEEP_SAVED.slice('Saved: '.length)) && shown['cadence.deskWatch'] === fleet.cadence.deskWatch && shown['amy.routines.close'] === fleet.amy.routines.close, Object.fromEntries(Object.entries(shown).map(([k, v]) => [k, v.slice(0, 60)])));
      await auditScreen(page, PHONE, theme, 'settings (long values)');
      const base = await rects(SHIFT);
      await tap('#liveOpen'); await key('Escape');
      const toastNow = await toastText();
      const moved = shifted(base, await rects(SHIFT));
      check('no-shift', `${tag}: opening and closing the LIVE gate, and its toast, move nothing (±0.5 px)`, toastNow === 'Still on PAPER. Nothing was sent and the mode did not change.' && !moved.length, moved.slice(0, 3));
      if (!font) {
        await shot(page, PHONE, `390-${theme}-settings-long-values`, 'Settings on a phone with the longest values, read-only and whole');
        await settle(page, `document.getElementById('set-desks').scrollIntoView({ block: 'start' })`);
        await viewShot(`390-${theme}-settings-long-values-before`, 'Settings on a phone with 64 kept holdings: read-only and whole (phones do not edit)');
      }
      await resetToast();
    }
  }

  // ---------- 5b · A malformed browser draft: dropped with the discard words; every group renders ----------
  if (run('draft')) {
    const b = await designBoard();
    const bad = { 'wake windows "null"': { 'desks.maxBusyDesks': '7', 'cadence.wakeWindows': 'null' }, 'a window without desks': { 'cadence.wakeWindows': J([{ id: 'a', days: ['mon'], from: '09:00', until: '17:00' }]) }, 'a key that is not editable': { mode: 'live' } };
    const cases = [[VIEWPORTS[0], 'light', 'wake windows "null"'], [VIEWPORTS[1], 'dark', 'a window without desks'], [PHONE, 'light', 'wake windows "null"'], [PHONE, 'dark', 'a key that is not editable']];
    // Enter this board's origin once. Each case seeds its draft from the
    // preceding document and still gets a fresh Settings load to read it.
    await openSettings(b, VIEWPORTS[0], 'light');
    const reopen = async (viewport, theme, text) => {
      await ev(`localStorage.setItem('joe-fleet-config-preview-v1', ${J(text)})`);
      await openSettings(b, viewport, theme);
      await waitFor(page, `document.querySelector('#grp-mac [data-row]') && document.querySelector('#grp-amy [data-field]')`);
    };
    for (const [viewport, theme, which] of cases) {
      const tag = `${viewport.name} ${theme} draft with ${which}`;
      await reopen(viewport, theme, J({ baseRev: 'fc-000012', values: bad[which] }));
      const s = await ev(`({ groups: Object.fromEntries([...document.querySelectorAll('.set-main .fields[id^="grp-"]')].map(g => [g.id, g.querySelectorAll('[data-row]').length])), toast: document.getElementById('toast').classList.contains('on') ? document.getElementById('toast').innerText.trim() : null,
        stored: localStorage.getItem('joe-fleet-config-preview-v1'), note: document.getElementById('editNote').innerText.trim(), windows: document.querySelectorAll('#setMain [data-wrow]').length, busy: document.querySelector('${fieldSel('desks.maxBusyDesks')}')?.value ?? null })`);
      const want = Object.fromEntries(M.GROUPS.map(g => [`grp-${g.id}`, g.fields.length + (g.id === 'cadence' ? 1 : 0)]));
      check('AC-24', `${tag}: the draft is dropped with "Draft discarded. The fields show the saved settings again."`, s.toast === 'Draft discarded. The fields show the saved settings again.' && s.stored === null && (viewport.mobile || (N(s.note) === 'No changes · version 12 is current' && s.busy === '5' && s.windows === 2)), s);
      check('AC-22', `${tag}: every group renders all its settings`, J(s.groups) === J(want), { got: s.groups, want });
      await keyChecks(tag);
      await resetToast();
    }
    // A draft as release 56 stored it, without the values it was made on.
    for (const [viewport, theme] of [[VIEWPORTS[0], 'light'], [VIEWPORTS[1], 'dark']]) {
      const tag = `${viewport.name} ${theme} release 56 draft`, stored = () => ev(`localStorage.getItem('joe-fleet-config-preview-v1')`);
      const legacy = baseRev => J({ baseRev, values: { ...M.valuesOf(designFleet()), 'desks.maxBusyDesks': '7' } });
      const busy = () => ev(`document.querySelector('${fieldSel('desks.maxBusyDesks')}').value`);
      await reopen(viewport, theme, legacy('fc-000012'));
      const completed = JSON.parse(await stored());
      check('AC-24', `${tag}: on its own version it comes back and is stored again with the values it was made on`, (await busy()) === '7' && J(completed.base) === J(M.valuesOf(designFleet())) && completed.values['desks.maxBusyDesks'] === '7', completed);
      await resetToast();
      await reopen(viewport, theme, legacy('fc-000011'));
      const kept = await note(), said = await toastText();
      check('AC-24', `${tag}: on another version it is kept, not shown, and the edit bar and the toast say so`, (await busy()) === '5' && (await stored()) === legacy('fc-000011') && kept.bar && kept.state === 'stranded' && J(kept.buttons) === J([true, false, false, false]) &&
        N(kept.text) === 'Saved draft not shown · made on version 11 without a record of its changes, so it cannot move to version 12. Kept in this browser until you discard or replace it.' &&
        N(said) === 'Your saved draft is not shown: made on version 11 without a record of its changes, so it cannot move to version 12. It is kept in this browser.', { kept, said });
      await auditScreen(page, viewport, theme, 'settings (stored draft not shown)');
      await mouse('#discardBtn');
      check('AC-24', `${tag}: Discard removes it`, (await stored()) === null && N((await note()).text) === 'No changes · version 12 is current');
      await resetToast();
    }
  }

  // ---------- 5 · Missing settings: the starter file, and unreadable settings with the SXR8/TSLA floor ----------
  if (run('missing')) {
    const starter = await designBoard({ noFleet: true, actions: [] });
    for (const [viewport, theme] of [[VIEWPORTS[0], 'light'], [PHONE, 'dark']]) {
      const tag = `${viewport.name} ${theme} starter file`;
      await openSettings(starter, viewport, theme);
      const { where, log, keys } = await systemFacts(null, `{ keys: ${SCREEN_KEYS} }`);
      const facts = await ev(`({ sub: document.getElementById('setSub').innerText.trim(), floor: document.querySelector('#set-desks .kfloor').innerText.trim() })`);
      check('AC-27', `${tag}: without a stored file the board reads the starter file (version 0); nothing sent yet`, N(facts.sub) === 'Fleet settings version 0 · paper only' && /the starter file; nothing has been sent yet$/.test(N(where['File the board reads'])) && where['Last sent'] === 'None recorded' && log[0] === 'Nothing has been sent to the desks yet.' && facts.floor === 'SXR8 and TSLA are always kept', facts);
      await keyChecks(tag, keys);
      await auditScreen(page, viewport, theme, 'settings (starter file)');
      await shot(page, viewport, `${viewport.name}-${theme}-settings-starter`, 'Settings with no stored file: the starter file, version 0');
    }
    const broken = await designBoard({ raw: '{ "schema": ', actions: [] });
    for (const viewport of VIEWPORTS) for (const theme of THEMES) {
      const tag = `${viewport.name} ${theme} settings unavailable`;
      await configure(page, viewport, theme);
      await load(page, broken.url, 'settings');
      await waitFor(page, `document.getElementById('setSub').innerText.includes('unavailable')`);
      const hidden = await onSystem(() => ev(`({ keys: ${SCREEN_KEYS},
          inputs: (${fleetSettingsControls.toString()})(document.getElementById('systemMain')).length,
          values: [...document.querySelectorAll('#systemMain .field .ro [data-value]')].filter(__audit.visible).map(e => e.innerText.trim()) })`));
      const s = await ev(`({ sub: document.getElementById('setSub').innerText.trim(), bar: __audit.visible(document.getElementById('editbar')),
        note: document.getElementById('fleetNotice').innerText.trim(), buttons: ['discardBtn', 'savePreview', 'reviewBtn', 'sendBtn'].map(id => document.getElementById(id).disabled),
        inputs: (${fleetSettingsControls.toString()})(document.getElementById('setMain')).length, floor: document.querySelector('#set-desks .kfloor').innerText.trim(),
        values: [...document.querySelectorAll('#setMain .field .ro [data-value]')].filter(__audit.visible).map(e => e.innerText.trim()), mode: document.getElementById('modeLabel').innerText.trim() })`);
      check('AC-24', `${tag}: fleet settings are unavailable: fleet values hidden, no fleet controls, every fleet edit-bar button off`, N(s.sub) === 'Fleet settings unavailable · paper only' && !s.bar && s.inputs === 0 && hidden.inputs === 0 && s.buttons.every(Boolean) &&
        N(s.note) === 'Fleet settings unavailable · values are hidden and editing is disabled. Reopen Settings to retry.' && [...s.values, ...hidden.values].every(v => /^(Not available|Other kept symbols are hidden|Not reported yet)$/.test(v)), s);
      check('KEEP', `${tag}: SXR8 and TSLA are named as always kept`, s.floor === 'SXR8 and TSLA are always kept' && s.mode === 'PAPER', s.floor);
      await keyChecks(tag, hidden.keys);
      await auditScreen(page, viewport, theme, 'settings (unavailable)');
      await shot(page, viewport, `${viewport.name}-${theme}-settings-unavailable`, 'Settings when the stored fleet settings cannot be read: values hidden, editing off, the SXR8/TSLA floor named');
      // Desk keeps the safety floor: SXR8 and TSLA only under Kept holdings.
      await ev(`document.querySelector('.nav [data-go="desk"]')?.click() ?? document.querySelector('.bottom-nav [data-go="desk"]').click()`);
      await settle(page);
      await setDeskDisclosures(page, true);
      const desk = await ev(`({ kept: [...document.querySelectorAll('#kept [data-keep]')].map(r => r.dataset.keep), positions: document.getElementById('positions').innerText })`);
      check('KEEP', `${tag}: with the settings unavailable, Desk still keeps SXR8 and TSLA under Kept holdings only`, J(desk.kept.sort()) === J(['SXR8', 'TSLA']) && !/\b(SXR8|TSLA)\b/.test(desk.positions), desk.kept);
    }
  }

  // ---------- 6 · The LIVE gate: never a request, never a mode change ----------
  if (run('gate')) {
    const b = await designBoard();
    const show = createLiveGateView(page, (viewport, theme) => openSettings(b, viewport, theme));
    const gate = () => ev(`(() => { const d = document.getElementById('gateDlg'), r = d.getBoundingClientRect(), a = document.activeElement;
      return { open: d.open, w: r.width, h: r.height, step: [...d.querySelectorAll('.gate-step')].findIndex(s => !s.hidden) + 1,
        trail: [...d.querySelectorAll('#gateTrack li:not(.sep)')].map(l => ({ t: l.innerText.trim(), cur: l.classList.contains('cur'), done: l.classList.contains('done'), weight: getComputedStyle(l).fontWeight, ok: Boolean(l.querySelector('use[href="#i-ok"]')) })),
        next: [document.getElementById('gateNext').disabled, getComputedStyle(document.getElementById('gateNext')).visibility], back: getComputedStyle(document.getElementById('gateBack')).visibility, cancel: document.getElementById('gateCancel').innerText.trim(),
        final: document.getElementById('liveFinal').disabled, match: document.getElementById('gateMatch').innerText.trim(), phrase: document.getElementById('gatePhrase').value,
        active: a?.id || (a?.matches('[data-close]') ? 'close' : a?.tagName), ring: a ? a.matches(':focus-visible') && getComputedStyle(a).outlineStyle !== 'none' : false, outline: a ? getComputedStyle(a).outlineStyle : null,
        mode: document.getElementById('modeLabel').innerText.trim(), header: document.querySelector('header.top').innerText, text: d.innerText, ...__audit.opaque(d) }; })()`);
    const storage = () => ev(`JSON.stringify(Object.fromEntries(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])))`);
    for (const viewport of VIEWPORTS) for (const theme of THEMES) {
      const tag = `${viewport.name} ${theme} LIVE gate`;
      await show(viewport, theme);
      const since = page.requests.length, stored = await storage(), revBefore = (await served(b)).rev;
      const before = await rects(SHIFT);
      let moved = [];
      await press(viewport, '#liveOpen');
      const s1 = await gate();
      check('AC-3', `${tag}: step 1 "LIVE means real orders with real money"; Continue`, s1.open && s1.step === 1 && /LIVE means real orders with real money/.test(s1.text) && !s1.next[0] && s1.next[1] === 'visible' && s1.back === 'hidden' && s1.cancel === 'Cancel', s1);
      check('AC-37', `${tag}: the trail has exactly three steps, the current one bold, and no "Active" step`, J(s1.trail.map(t => t.t)) === J(['Locked', 'Phrase typed', 'Markus’s approval · out of band']) && s1.trail[0].cur && Number(s1.trail[0].weight) >= 600 && !/Active/.test(s1.text), s1.trail);
      check('AC-33', `${tag}: opened by ${viewport.mobile ? 'a tap' : 'the pointer'}, focus is on the dialog's heading without a visible ring`, s1.active === 'gateTitle' && s1.outline === 'none', s1);
      check('AC-41', `${tag}: the gate dialog is opaque`, s1.bgAlpha === 1 && s1.opacity === 1, s1);
      moved = moved.concat(shifted(before, await rects(SHIFT)));
      // A term inside the dialog explains itself above the dialog; Escape closes only the tip.
      await ev(`document.querySelector('#gateDlg [data-term="executor"]').focus()`); await settle(page);
      // The tip ignores the pointer; it is probed with pointer events on for a moment.
      const tip = await ev(`(() => { const t = document.getElementById('tip'), r = t.getBoundingClientRect(); t.style.pointerEvents = 'auto'; const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); t.style.pointerEvents = ''; return { on: t.classList.contains('on'), inDialog: Boolean(t.closest('#gateDlg')), top: Boolean(hit?.closest('#tip')), text: t.innerText }; })()`);
      check('AC-39', `${tag}: a term inside the gate shows its explanation above the dialog`, tip.on && tip.inDialog && tip.top && /Paper executor/.test(tip.text), tip);
      await key('Escape');
      check('AC-39', `${tag}: Escape closes the tip and keeps the gate open`, !(await ev(`document.getElementById('tip').classList.contains('on')`)) && (await gate()).open);
      await press(viewport, '#gateNext');
      const s2 = await gate();
      check('AC-3', `${tag}: step 2 asks for the phrase; Continue stays disabled until it matches`, s2.step === 2 && s2.next[0] && s2.active === 'gatePhrase' && s2.back === 'visible' && /Type switch joe to live money exactly\./.test(N(s2.text)), s2);
      await type('#gatePhrase', 'switch joe to live');
      const wrong = await gate();
      await ev(`(() => { const b = document.getElementById('gateNext'); b.disabled = false; b.click(); })()`); await settle(page);
      const forced = await gate();
      check('AC-3', `${tag}: any other text keeps Continue disabled, even clicked programmatically`, wrong.match === 'Phrase does not match yet.' && wrong.next[0] && forced.step === 2, { wrong: wrong.match, forced: forced.step });
      await type('#gatePhrase', '  Switch Joe To Live Money ');
      const right = await gate();
      check('AC-3', `${tag}: the exact phrase (case and spaces aside) matches`, right.match === 'Phrase matches.' && !right.next[0], right.match);
      await press(viewport, '#gateNext');
      const s3 = await gate();
      check('AC-3', `${tag}: step 3 waits for Markus's approval out of band; "Switch to LIVE" is disabled`, s3.step === 3 && s3.final && s3.next[1] === 'hidden' && s3.cancel === 'Cancel request' &&
        /JoeDesk does not send this request and cannot change the mode\./.test(s3.text) && s3.trail[0].done && s3.trail[1].done && s3.trail[0].ok && s3.trail[2].cur, s3);
      await ev(`(() => { const b = document.getElementById('liveFinal'); b.disabled = false; b.click(); b.disabled = true; })()`); await settle(page);
      const pushed = await gate();
      check('AC-3', `${tag}: a click on "Switch to LIVE" changes nothing`, pushed.open && pushed.step === 3 && pushed.mode === 'PAPER', pushed.step);
      check('AC-4', `${tag}: the gate keeps one size on all three steps (±0.5 px)`, [s2, s3].every(s => Math.abs(s.w - s1.w) <= 0.5 && Math.abs(s.h - s1.h) <= 0.5), [s1, s2, s3].map(s => [s.w, s.h]));
      if (viewport.mobile) {
        // Continue was just tapped and is hidden on step 3: its slot shows the dialog's own surface, nothing else.
        const slot = await ev(`(() => { const r = document.getElementById('gateNext').getBoundingClientRect(); return { x: r.left + scrollX + 1, y: r.top + scrollY + 1, width: r.width - 2, height: r.height - 2, bg: getComputedStyle(document.getElementById('gateDlg')).backgroundColor }; })()`);
        const { data } = await page.s('Page.captureScreenshot', { format: 'png', clip: { x: slot.x, y: slot.y, width: slot.width, height: slot.height, scale: 1 } });
        const px = pngColours(Buffer.from(data, 'base64'));
        check('touch', `${tag}: at step 3 nothing paints in the hidden Continue slot after the tap (no tap flash, no hover)`, px.colours.size === 1 && px.colours.has(slot.bg), { bg: slot.bg, colours: [...px.colours].slice(0, 4) });
      }
      moved = moved.concat(shifted(before, await rects(SHIFT)));
      if (viewport.name !== '1024') await viewShot(`${viewport.name}-${theme}-settings-gate-step3`, 'Settings: the LIVE gate, step 3 (approval out of band; Switch to LIVE disabled)');
      await press(viewport, '#gateCancel');
      const toast1 = await toastText(), closed = await gate();
      check('AC-3', `${tag}: Cancel request returns to PAPER with "Still on PAPER. Nothing was sent and the mode did not change."`, !closed.open && toast1 === 'Still on PAPER. Nothing was sent and the mode did not change.' && closed.phrase === '' && closed.mode === 'PAPER', { toast1, closed: closed.open });
      await resetToast();
      // From the keyboard: the close button takes focus with its ring; × closes.
      await ev(`document.getElementById('liveOpen').focus()`); await key('Enter');
      const kb = await gate();
      check('AC-33', `${tag}: opened from the keyboard, the first control has focus with a visible ring`, kb.open && kb.step === 1 && kb.active === 'close' && kb.ring, kb);
      // Tab stays in the dialog.
      const trapped = await tabThroughGate(page);
      check('AC-33', `${tag}: Tab stays inside the gate`, trapped.every(Boolean), trapped);
      await press(viewport, '#gateDlg [data-close]');
      check('AC-3', `${tag}: × returns to PAPER with the toast`, !(await gate()).open && (await toastText()) === 'Still on PAPER. Nothing was sent and the mode did not change.');
      await resetToast();
      // Escape mid-way resets the phrase and the step.
      await press(viewport, '#liveOpen'); await press(viewport, '#gateNext'); await type('#gatePhrase', 'switch joe');
      await key('Escape');
      const esc = await gate();
      check('AC-3', `${tag}: Escape returns to PAPER with the toast`, !esc.open && (await toastText()) === 'Still on PAPER. Nothing was sent and the mode did not change.', esc.open);
      await press(viewport, '#liveOpen');
      const again = await gate();
      check('AC-3', `${tag}: reopened, the gate is back on step 1 with an empty phrase`, again.step === 1 && again.phrase === '' && again.match === '', again);
      // A click on the backdrop closes it.
      await mouseAt({ x: 4, y: 4 });
      check('AC-3', `${tag}: the backdrop returns to PAPER with the toast`, !(await gate()).open && (await toastText()) === 'Still on PAPER. Nothing was sent and the mode did not change.');
      await resetToast();
      moved = moved.concat(shifted(before, await rects(SHIFT)));
      check('AC-4', `${tag}: nothing behind the gate moves while it is open or after it closes (±0.5 px)`, !moved.length, moved.slice(0, 4));
      // The network layer: no request of any kind but the board's own reads.
      const reqs = page.requests.slice(since);
      const odd = reqs.filter(r => r.method !== 'GET' || !READS.includes(new URL(r.url).pathname));
      check('AC-3', `${tag}: no request at any step: ${reqs.length} requests, all the board's periodic reads (GET), none a write or a mode change`, !odd.length && !reqs.some(r => /live/i.test(r.url + (r.postData ?? ''))), odd);
      const after = await gate(), storedAfter = await storage(), now = await served(b);
      check('AC-3', `${tag}: no state is stored and the mode did not change (header PAPER, settings paper, ${now.rev})`, storedAfter === stored && after.mode === 'PAPER' && !/LIVE/.test(after.header) && now.mode === 'paper' && now.rev === revBefore, { stored, storedAfter });
    }
  }

  // ---------- 7 · Appearance: Light, Dark, System; System follows the OS live ----------
  if (run('appearance')) {
    const b = await designBoard();
    for (const viewport of VIEWPORTS) {
      const tag = `${viewport.name} appearance`;
      await openSettings(b, viewport, 'light');
      await ev(`localStorage.removeItem('joe-board-theme-v1'); delete document.documentElement.dataset.theme`);
      await settle(page, `document.getElementById('set-appearance').scrollIntoView({ block: 'center' })`);
      const before = await rects(SHIFT);
      const look = () => ev(`({ theme: document.documentElement.dataset.theme ?? null, stored: localStorage.getItem('joe-board-theme-v1'), pressed: [...document.querySelectorAll('[data-themeopt]')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.themeopt),
        canvas: getComputedStyle(document.body).backgroundColor, label: document.getElementById('themeBtn').getAttribute('aria-label') })`);
      await press(viewport, '[data-themeopt="dark"]');
      const dark = await look();
      check('AC-31', `${tag}: Dark sets data-theme dark and saves it`, dark.theme === 'dark' && dark.stored === 'dark' && J(dark.pressed) === J(['dark']) && dark.canvas === 'rgb(18, 20, 17)' && dark.label === 'Switch to light theme', dark);
      await press(viewport, '[data-themeopt="light"]');
      const light = await look();
      check('AC-31', `${tag}: Light sets data-theme light and saves it`, light.theme === 'light' && light.stored === 'light' && J(light.pressed) === J(['light']) && light.canvas === 'rgb(246, 245, 241)', light);
      await press(viewport, '[data-themeopt="system"]');
      const system = await look();
      await page.s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
      await settle(page);
      const osDark = await look();
      await page.s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
      await settle(page);
      const osLight = await look();
      check('AC-31', `${tag}: System follows the OS live: dark, then light, without a reload`, system.theme === null && system.stored === 'system' && J(system.pressed) === J(['system']) && osDark.canvas === 'rgb(18, 20, 17)' && osDark.label === 'Switch to light theme' &&
        osLight.canvas === 'rgb(246, 245, 241)' && osLight.label === 'Switch to dark theme' && J(osDark.pressed) === J(['system']), { system, osDark, osLight });
      await click('#themeBtn');
      const header = await look();
      check('AC-31', `${tag}: the header button switches to dark and Appearance follows`, header.theme === 'dark' && header.stored === 'dark' && J(header.pressed) === J(['dark']), header);
      const moved = shifted(before, await rects(SHIFT));
      check('AC-31', `${tag}: switching theme moves nothing (±0.5 px)`, !moved.length, moved.slice(0, 3));
      // Only the chosen option is tinted. A tap leaves the browser's hover
      // state on what it touched; on a phone that state must paint nothing.
      const tints = () => ev(`[...document.querySelectorAll('[data-themeopt]')].map(b => ({ opt: b.dataset.themeopt, pressed: b.getAttribute('aria-pressed'), bg: getComputedStyle(b).backgroundColor, hoverState: b.matches(':hover') }))`);
      const only = (list, opt) => list.every(t => (t.opt === opt) === (t.bg !== 'rgba(0, 0, 0, 0)')) && list.every(t => (t.opt === opt) === (t.pressed === 'true'));
      if (!viewport.mobile) {
        // With a mouse the hover style is live: the option under the pointer
        // is tinted while the pointer is there, and only then.
        await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await controlCentre(page, '[data-themeopt="system"]', false) }); await settle(page);
        const over = await tints();
        await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 }); await settle(page);
        const away = await tints(), system = over.find(t => t.opt === 'system');
        check('touch', `${tag}: with a mouse, the hover style applies: System is tinted while the pointer is over it, and only Dark once the pointer leaves`, system.hoverState && system.pressed !== 'true' && system.bg !== 'rgba(0, 0, 0, 0)' && only(away, 'dark'), { over, away });
      }
      if (viewport.mobile) {
        // Tick's evidence: System was tapped last, then the header button chose Dark.
        const sticky = await tints();
        check('touch', `${tag}: System tapped last, Dark chosen by the header button: only Dark is tinted, though System keeps the tap's hover state`, only(sticky, 'dark') && sticky.find(t => t.opt === 'system').hoverState, sticky);
        await viewShot(`${viewport.name}-dark-settings-appearance`, 'Settings on a phone: Appearance, Dark chosen by the header button after tapping System (System is not tinted)');
        // Tick's sequence: tap System, then Dark.
        await tap('[data-themeopt="system"]');
        const afterSystem = await tints();
        await viewShot(`${viewport.name}-light-settings-appearance-tap-system`, 'Settings on a phone: Appearance after tapping System (the tap sequence, 1 of 2): only System is tinted');
        await tap('[data-themeopt="dark"]');
        const afterDark = await tints();
        await viewShot(`${viewport.name}-dark-settings-appearance-tap-dark`, 'Settings on a phone: Appearance after tapping System, then Dark (2 of 2): only Dark is tinted');
        check('touch', `${tag}: with touch, tapping System tints only System; tapping Dark next tints only Dark`, only(afterSystem, 'system') && only(afterDark, 'dark'), { afterSystem, afterDark });
      }
      // Every :hover rule applies only where a pointer can hover, and no control flashes on a tap.
      const touch = await ev(`(() => { const loose = []; const walk = (rules, guarded) => { for (const r of rules) {
          if (r instanceof CSSMediaRule) walk(r.cssRules, guarded || /\\(hover: hover\\)/.test(r.conditionText));
          else if (r instanceof CSSStyleRule) { if (/:hover/.test(r.selectorText) && !guarded) loose.push(r.selectorText); }
          else if (r.cssRules) walk(r.cssRules, guarded); } };
        let rules = 0; for (const sheet of document.styleSheets) { walk(sheet.cssRules, false); rules += sheet.cssRules.length; }
        const flash = [...document.querySelectorAll('a, button, input, select, textarea, label, summary, [role=switch], [tabindex]')].filter(e => getComputedStyle(e).getPropertyValue('-webkit-tap-highlight-color') !== 'rgba(0, 0, 0, 0)').map(e => e.id || e.className || e.tagName);
        const hovers = [...document.styleSheets].flatMap(sh => [...sh.cssRules]).filter(r => r instanceof CSSMediaRule && /\\(hover: hover\\)/.test(r.conditionText)).length;
        return { loose, flash: flash.slice(0, 5), flashCount: flash.length, hovers, rules, hoverMatches: matchMedia('(hover: hover)').matches,
          pointer: matchMedia('(pointer: fine)').matches ? 'fine' : matchMedia('(pointer: coarse)').matches ? 'coarse' : 'none' }; })()`);
      check('touch', `${tag}: every :hover rule sits in @media (hover: hover) (${touch.hovers} blocks), and no control has a tap flash (${viewport.mobile ? 'touch: no hover, a coarse pointer' : 'a mouse: hover, a fine pointer'})`,
        !touch.loose.length && !touch.flashCount && touch.hovers > 0 && touch.hoverMatches === !viewport.mobile && touch.pointer === (viewport.mobile ? 'coarse' : 'fine'), touch);
      await ev(`localStorage.removeItem('joe-board-theme-v1'); window.__joedesk.setTheme('system'); localStorage.removeItem('joe-board-theme-v1')`);
    }
  }

  // ---------- 8 · Tick's P4 carry-over: the day sheet's focus at 390 ----------
  if (run('focus')) {
    const b = await designBoard();
    const record = designResults(NOW);
    await intercept({ match: 'results.json', answer: () => ({ status: 200, body: { ...record, receivedAt: at(b.clock(), -18) }, headers: [{ name: 'X-Joe-Server-Now', value: b.clock() }] }) });
    for (const theme of THEMES) {
      const tag = `390 ${theme} day sheet`;
      await configure(page, PHONE, theme);
      await load(page, b.url, 'results');
      await waitFor(page, `document.querySelector('#tiles .tile .tval .num')`);
      const day = await ev(`[...document.querySelectorAll('#cal [data-day]')].filter(c => /from\\s\\d+\\strade/.test(c.getAttribute('aria-label'))).at(-1).dataset.day`);
      await tap(`#cal [data-day="${day}"]`);
      const tapped = await ev(`(() => { const a = document.activeElement; return { open: document.getElementById('daySheet').open, active: a?.id, outline: getComputedStyle(a).outlineStyle, visible: a.matches(':focus-visible') }; })()`);
      check('P4-carry-over', `${tag}: a tap opens the sheet with focus on its heading and no visible ring`, tapped.open && tapped.active === 'sheetTitle' && tapped.outline === 'none', tapped);
      await viewShot(`390-${theme}-results-sheet-tap`, 'Results on a phone: the day sheet opened by a tap, focus on the heading without a ring');
      await key('Escape');
      check('P4-carry-over', `${tag}: Escape closes the sheet and focus returns to the day`, !(await ev(`document.getElementById('daySheet').open`)) && (await ev(`document.activeElement?.dataset?.day`)) === day);
      await ev(`document.querySelector('#cal [data-day="${day}"]').focus()`);
      await key('Enter');
      const kb = await ev(`(() => { const a = document.activeElement; return { open: document.getElementById('daySheet').open, close: a?.matches('[data-close]'), ring: a.matches(':focus-visible'), outline: getComputedStyle(a).outlineStyle, width: getComputedStyle(a).outlineWidth }; })()`);
      check('P4-carry-over', `${tag}: opened from the keyboard, the close button has focus with its ring`, kb.open && kb.close && kb.ring && kb.outline === 'solid' && kb.width === '2px', kb);
      await key('Escape');
    }
    await intercept(null);
  }

  // ---------- 9 · Sweep: every width from 390 to 1440 px, both fonts, both themes ----------
  if (run('sweep')) {
    const firstCheck = results.length, firstShot = shots.length, rounds = [];
    const b = await designBoard();
    const widths = Array.from({ length: (1440 - 390) / 10 + 1 }, (_, i) => 390 + i * 10);
    // Long outcomes, including a stored write alongside the last-good read note.
    const LONGEST = [['Not sent', 'version 13 was saved meanwhile. Your 14 changes are kept; review them against version 13.'],
      ['Not sent', 'version 12 was not confirmed as written: the board server did not answer. Version 13 was saved meanwhile; review your 14 changes against it.'],
      ['Saved draft not shown', 'made on version 12 without a record of its changes, so it cannot move to version 13. Kept in this browser until you discard or replace it.'],
      ['Sent version 13', 'saved to the shared file, but the change log could not record it. The desks’ reload is not confirmed.'],
      ['Sent version 13', 'saved to the shared file, but the change log could not record it. The desks’ reload is not confirmed. Fleet settings unavailable · showing last good.'],
      // The same beside a stored draft that is not shown.
      ['Not sent', 'version 13 was not confirmed as written: the board server did not answer. Version 14 was saved meanwhile; review your 14 changes against it. Saved draft from version 12 not shown.'],
      ['Sent version 14', 'saved to the shared file, but the change log could not record it. The desks’ reload is not confirmed. Fleet settings unavailable · showing last good. Saved draft from version 12 not shown.'],
      ['Fleet settings unavailable · showing last good', 'version 14, saved meanwhile, could not be revalidated: sign-in required. Your changes are kept; reopen Settings to retry. Saved draft from version 12 not shown.']];
    // Probe the edit bar in the same task as the width audit. Reuse the
    // nodes, but measure everything again after each change of copy.
    function editBarFaults(notes) {
      const note = document.querySelector('#editNote .note-t'), keep = [...note.childNodes];
      const toolbar = document.getElementById('editbar'), nav = document.querySelector('.bottom-nav');
      const buttons = [...toolbar.querySelectorAll('.btn')], range = document.createRange(), faults = [];
      try {
        for (const [lead, rest] of notes) {
          note.innerHTML = '<b>' + lead + '</b> · ' + rest;
          range.selectNodeContents(note);
          const bar = toolbar.getBoundingClientRect(), text = range.getBoundingClientRect();
          const nr = nav.getBoundingClientRect(), navOn = getComputedStyle(nav).display !== 'none';
          const btns = buttons.map(b => b.getBoundingClientRect());
          if (text.top < bar.top - 0.5 || text.bottom > bar.bottom + 0.5 || text.right > bar.right + 0.5) faults.push(lead + ': note leaves the bar');
          if (bar.left < -0.5 || bar.right > innerWidth + 0.5 || bar.bottom > innerHeight + 0.5) faults.push(lead + ': bar leaves the window');
          if (navOn && bar.bottom > nr.top + 0.5) faults.push(lead + ': bar over the bottom bar');
          if (btns.some(b => b.left < bar.left - 0.5 || b.right > bar.right + 0.5 || b.top < bar.top - 0.5 || b.bottom > bar.bottom + 0.5)) faults.push(lead + ': a button leaves the bar');
          if (btns.some((b, i) => i && b.left < btns[i - 1].right - 0.5 && b.top < btns[i - 1].bottom - 0.5)) faults.push(lead + ': buttons overlap');
        }
        return faults;
      } finally { note.replaceChildren(...keep); }
    }
    const barProbe = `(${editBarFaults.toString()})(${J(LONGEST)})`;
    const sweepScreen = async (theme, font, screen, resize) => {
      const tag = `${theme}${font ? ' wide font' : ''} ${screen}`;
      const fail = { scroll: [], past: [], header: [], nav: [], targets: [], overlaps: [], bar: [], pointer: [] };
      for (const width of widths) {
        // The pointer right after the resize, the phone↔desktop changes included.
        const media = await resize(width);
        if (media !== (width <= 700 ? TOUCH : MOUSE)) fail.pointer.push({ width, media });
        const fit = screen === 'settings' && width > 700 ? barProbe : '[]';
        const r = await ev(`({ ...__audit.sweep(480, null), height: innerHeight, scale: devicePixelRatio, fit: ${fit},
          screen: document.body.dataset.screen, font: document.documentElement.style.getPropertyValue('--font'),
          theme: document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') })`);
        if (r.inner !== width || r.height !== 900 || r.scale !== 1) {
          throw new Error(`P5 sweep round ${rounds.length + 1} expected ${tag} ${width}×900 at 1×`);
        }
        if (r.scroll > r.inner) fail.scroll.push({ width, scroll: r.scroll });
        if (r.past.length) fail.past.push({ width, past: r.past.slice(0, 3) });
        if (r.header.length) fail.header.push({ width, header: r.header });
        if (!r.nav) fail.nav.push(width);
        if (r.targets.length) fail.targets.push({ width, targets: r.targets });
        if (r.overlaps.length) fail.overlaps.push({ width, overlaps: r.overlaps.slice(0, 3) });
        if (r.fit.length) fail.bar.push({ width, fit: r.fit });
        const measuredFont = r.font === '' ? 'normal' : r.font === WIDE_FONT ? 'wide' : 'unknown';
        rounds.push(`${r.theme}/${measuredFont}/${r.screen}/${r.inner}`);
      }
      const n = `${widths.length} widths from 390 to 1440 px`;
      check('AC-28', `sweep ${tag}: no horizontal page scroll at any of ${n}`, !fail.scroll.length, fail.scroll.slice(0, 6));
      check('AC-28', `sweep ${tag}: nothing reaches past the page's right edge at any of ${n}`, !fail.past.length, fail.past.slice(0, 4));
      check('header', `sweep ${tag}: the header stays in its row; one nav (Desk, Results, History) at every width, with Settings as the header's gear and the shown screen current`, !fail.header.length && !fail.nav.length, { header: fail.header.slice(0, 3), nav: fail.nav.slice(0, 6) });
      check('AC-30', `sweep ${tag}: every header control's real hit region (elementFromPoint) is whole, 44 px each way and shared with no neighbour at every width, and so is each bottom-bar button's`, !fail.targets.length, fail.targets.slice(0, 3));
      check('AC-36', `sweep ${tag}: no text overlaps other text at any of ${n}`, !fail.overlaps.length, fail.overlaps.slice(0, 4));
      if (screen === 'settings') check('no-shift', `sweep ${tag}: from 710 px the edit bar holds its longest notes and its buttons inside it, inside the window and above the bottom bar`, !fail.bar.length, fail.bar.slice(0, 4));
      check('touch', `sweep ${tag}: read right after each resize, the pointer is touch up to 700 px (no hover, coarse) and a mouse above (hover, fine) at every one of ${n}`, !fail.pointer.length, fail.pointer.slice(0, 8));
    };
    for (const theme of THEMES) for (const font of [null, WIDE_FONT]) {
      // One fresh document per theme/font. Exercise System before editing so
      // neither the draft nor its discard toast can cover a measured control.
      await openSettings(b, VIEWPORTS[0], theme, { font });
      const resize = await createSettingsSweep(page, theme);
      await onSystem(() => sweepScreen(theme, font, 'system', resize));
      await configure(page, VIEWPORTS[0], theme);
      await click('[data-switch="quota.behavior.amber"]');
      await sweepScreen(theme, font, 'settings', resize);
      await configure(page, VIEWPORTS[0], theme);
      await click('#discardBtn');
    }
    // For the visual check: the edit bar above the bottom bar at a tablet width.
    await openSettings(b, { name: '820', width: 820, height: 1000, mobile: false }, 'light');
    await mouse('[data-bump="1"][data-for="desks.maxBusyDesks"]');
    await viewShot('820-light-settings-tablet-editbar', 'Settings at 820 px: the edit bar floats at the bottom (two rows); the nav stays in the header');
    await mouse('#discardBtn');
    report.sweep = { rounds, results: results.slice(firstCheck).map(({ ac, name }) => ({ ac, name })), shots: shots.slice(firstShot) };
  }

  // ---------- 10 · Every write the page made, across the whole run ----------
  timing.enter('network');
  {
    const writes = page.requests.filter(r => r.method !== 'GET' && r.method !== 'HEAD');
    const bad = writes.filter(r => { const path = new URL(r.url).pathname; let body = null; try { body = JSON.parse(r.postData ?? 'null'); } catch { /* not JSON */ }
      return r.method !== 'POST' || path !== PROPAGATE || body?.config?.mode !== 'paper' || !/^fc-\d{6}$/.test(body.baseRev ?? ''); });
    check('AC-5', `network: all ${writes.length} writes of the run were Send to the desks (${sends} sends): POST ${PROPAGATE}, a paper draft of a named version; nothing to the inbox`, !bad.length && writes.length === sends && !page.requests.some(r => /\/joe\/inbox/.test(r.url)), bad.slice(0, 3));
  }
} catch (error) {
  runErrors.push(error);
} finally {
  timing.enter('cleanup');
  if (listening) {
    try { if (route) await intercept(null); }
    catch (error) { runErrors.push(error); }
    try { browser.off(handleRequest); }
    catch (error) { runErrors.push(error); }
  }
  await closeBoardRun(browser, boards, { workers, runErrors });
}
// The same finalized rows go to workers.finish(). A guard alone cannot
// establish that its body ran. Shared setup, cleanup and joins have no checks.
const rows = timing.finish().groups;
report.checked = rows.filter(row => row.checks).map(row => row.name);
report.network = rows.find(row => row.name === 'network')?.checks === 1 &&
  results.at(-1)?.ac === 'AC-5' && results.at(-1).name.startsWith('network: ');
const reports = [report];
const timePerGroup = workers.finish(report, child => reports.push(child));

// Keep the ordinary failures and QA index even when coverage is incomplete.
let inventoryError, sweep;
try {
  verifySelection(reports.map(browser => browser?.groups));
  for (const [i, browser] of reports.entries()) {
    const empty = browser.groups.find(name => !browser.checked.includes(name));
    if (empty) throw new Error(`browser ${i + 1} no checks for ${empty}`);
    if (browser.groups.includes('sweep')) {
      sweep = browser.sweep;
      verifySettingsSweep(sweep);
    } else if (browser.sweep) throw new Error(`browser ${i + 1} unexpected sweep`);
    if (!browser.network) throw new Error(`browser ${i + 1} expected one network check`);
  }
} catch (error) {
  inventoryError = `P5 inventory failed: ${error.message}`;
  console.error(inventoryError);
}
const groupCount = reports.reduce((n, r) => n + (r?.groups?.length ?? 0), 0);
const coverage = inventoryError ?? `P5 verified ${groupCount} functional group${groupCount === 1 ? '' : 's'} in ${reports.length} browser${reports.length === 1 ? '' : 's'}. ` +
  (sweep ? `The sweep completed ${sweep.rounds.length} rounds, ${sweep.results.length} checks, ${sweep.shots.length} screenshot.` : 'JOED_P5_ONLY excluded the sweep.');

const failed = results.filter(r => !r.ok);
const byAc = new Map();
for (const r of results) { const e = byAc.get(r.ac) ?? { pass: 0, fail: 0 }; e[r.ok ? 'pass' : 'fail']++; byAc.set(r.ac, e); }
const lines = [...byAc].sort().map(([ac, e]) => `| ${ac} | ${e.pass} | ${e.fail} |`);
writeFileSync(join(QA_DIR, 'index.md'), `# JoeDesk P5 · Settings · browser gate screenshots (JOED-25)

Generated by \`node scripts/browser-p5.mjs\` against the real board server with
an injected clock (Wed 14 Oct 2026, 19:42:31 Vienna), the P3 test-only
scenario for state and history, and test-only Fleet Config fixtures
(\`scripts/browser/settings-fixtures.mjs\`): the approved design's settings
(version 12, two wake windows, one host secret reference), its change log,
the snapshot with the producer-masked hint \`DU…0597\`. Fixtures: clean,
edited (sent as version 13), stale version (another send wrote version 13
first: a 409), send failures (the store fails: a plain 500; no answer; the
server cannot read its settings), stored with the change log unfinished (the
server writes version 13, its change-log entry stays pending, and it answers
500 naming fc-000013), missing settings (no stored file: the starter file; an
unreadable stored file: values hidden with the SXR8/TSLA floor), the longest
values the format accepts (64 kept holdings of 16 characters: a 1.133-character
Saved line; 64-character routine names; 80-character check-in names), and
malformed browser drafts. Each worker uses a separate browser with
reduced motion for stable geometry. The board's clock and
the page's timer are both frozen, the browser runs in UTC with the en-US
locale, so every age and time reads the same on any runner. The pointer is
fixed too: desktop widths have a mouse that hovers, phones are touch screens,
whatever pointer the host has. Browser: ${reference}.
Compare with \`joed-19-joedesk-approved.html\` (Settings).

${coverage}

## Changed in fix round 6 (Codex r5 of c09d1ea)

- **Every case asserts its pointer, in every suite.** P4's 390 → 1024 → 1440
  cases went through \`configure\` but never read the pointer after a change.
  \`configure\` (\`shots.mjs\`) now reads \`(hover)\` and \`(pointer)\` right
  after setting the media and throws unless a phone has touch ("no hover,
  coarse") and any other viewport a mouse ("hover, fine"), so P3, P4, P5 and
  the budget runs are covered by construction; the sweep checks below stay.
  With touch emulation dropped, \`configure\` at 390 throws ("hover, fine",
  not "no hover, coarse"). Test-only; every other check is unchanged.

## Changed in fix round 4 (Codex delta r3 of d8304a5)

- **A desktop width after a phone, in the same page, had the host's
  pointer.** Turning touch emulation off hands the live page the host's
  pointer until Chrome sends it its preferences again (a new page does). The
  sweep resizes one page from 390 to 1440 px, so on Linux every width from
  710 px had no hover and no pointer. \`Emulation.setEmulatedMedia\` cannot
  set them (Chrome overrides no \`hover\` or \`pointer\` feature: Chrome 151
  Linux and 153 macOS change nothing), so one helper (\`setPointer\` in
  \`shots.mjs\`, called by \`configure\` in P3, P4 and P5) turns touch on for
  a phone, turns it off only when a desktop case follows a phone, and then
  takes a 1×1 screenshot beyond the viewport: Chrome sends the preferences
  again and the same page has its mouse back. Both sweeps (P3 and P5) read
  the pointer right after every resize (\`touch\`, "read right after each
  resize"): touch up to 700 px, a mouse above. Proven on Linux (Playwright
  noble, Chrome 151, \`TZ=UTC\`): with d8304a5's helper the new check fails
  from 710 px ("no hover, no pointer") in all 4 P5 and 16 P3 sweeps; with
  this round they pass. Test-only; every other check is unchanged.

## Changed in fix round 3 (Linux CI of c942831)

- **Linux CI (\`touch\`, "every :hover rule sits in @media (hover: hover)")**
  failed at 1440 and 1024. The product CSS was right; the test took the
  host's pointer. Chrome asks the operating system for a mouse: a Mac always
  reports one, a Linux runner none, so \`(hover: hover)\` did not match at
  desktop widths there. \`Emulation.setEmulatedMedia\` ignores \`hover\` and
  \`pointer\`, so the browser is launched with a fine, hovering pointer
  (\`--blink-settings\`), and the phone cases keep touch emulation (no hover,
  a coarse pointer). The check also asserts each case's pointer, and a new
  desktop check moves the mouse over System: it takes the hover tint and loses
  it when the pointer leaves. Proven under \`TZ=UTC\` on a Linux host without a
  hover pointer (c942831 fails the same two checks; this round passes) and on
  macOS with a Chrome flag that removes the hover pointer. No product file
  changed, and every screenshot shows the same content: the pixel differences
  against the previous run are run noise (temporary folder names, a few
  anti-aliased corner pixels that differ between two runs of c942831 too).

## Changed in fix round 2 (Tick's visual check of 2d29200, Linux CI)

Every screenshot was taken again. What changed, per fix:

- **A · Wake windows on a phone.** One tinted block per window, as in the
  approved design: the name in semibold and its times ("us-session · 15:25 to
  22:05"), then its days and desks in ink-2 ("Mon, Tue, Wed, Thu, Fri · desks
  J, Joe, Joel"). The design's doubled "to" is not copied. New
  \`390-light-settings-wake-windows.png\`, \`390-dark-settings-wake-windows.png\`;
  also visible in \`390-*-settings.png\` (\`AC-23\`).
- **B · Item keys.** Back to the approved form: \`cadence.wakeWindows · each
  window: id · days · from · until · desks\`, each item key a mono
  \`<code data-key="cadence.wakeWindows[].id">id</code>\`; one line at 1440, at
  most two below. Expected connections reads "Read-only · id and label per
  connection" with \`id\` and \`label\` as data-keys. Every leaf key is still
  a data-key with visible mono text (\`AC-22\` reads data-key; an item key
  shows its own name). In every \`*-settings.png\`.
- **C · Expected connections.** The id stays mono; " · " and the label use the
  body font, on one line of text, so the dot no longer reads as a full stop
  (\`AC-22\`, every \`*-settings.png\`).
- **D · Phones: no sticky hover, no tap flash.** Every \`:hover\` rule sits in
  \`@media (hover: hover)\`, and links, buttons and controls have
  \`-webkit-tap-highlight-color: transparent\`; \`:active\` and the pressed
  states give the feedback. At 390 with touch, tapping System and then Dark
  leaves only Dark tinted (new \`390-light-settings-appearance-tap-system.png\`,
  \`390-dark-settings-appearance-tap-dark.png\`; \`390-dark-settings-appearance.png\`
  no longer tints System). On the LIVE gate's step 3 nothing paints in the
  hidden Continue slot (\`390-*-settings-gate-step3.png\`; checked on the
  screenshot's pixels). \`touch\` checks.
- **E · AI capacity.** The caption "Keeps 10 of every 100 units free" is gone
  (it repeated the %); the meter stays. The AI capacity rows are one line
  shorter in every \`*-settings*.png\`.
- **Long kept holdings (Codex r1's reserved height).** New
  \`1440-light-settings-long-values-before.png\` and
  \`1024-dark-settings-long-values-before.png\` (64 kept holdings, before
  editing), \`1440-light-settings-long-values.png\` and
  \`1024-dark-settings-long-values.png\` (while editing: the Saved box shows
  the kept-symbol count on one line; nothing moved), and
  \`390-light-settings-long-values-before.png\` (phones are read-only).
- **Linux CI (AC-25, "Runtime state shows the seven rows").** The rows were
  right; the ages were not deterministic. The page dates everything by the
  board's clock anchored to its own monotonic timer, and that timer kept
  running between the read and the check: on the slower runner "checked 18 s
  ago" and "9 s old" read "19 s" and "10 s". Not the locale ("€ 31.482,75" is
  the page's own formatting) and not the time zone ("19:42:13" was right). The
  gate now freezes the page's timer as well as the board's clock, and fixes the
  browser's locale (en-US) and time zone (UTC); a check reads the rows again
  after 1.5 s and finds them unchanged. Proven with \`TZ=UTC\` locally.
- **The "fleet config read failed … EACCES" lines** in that CI log are the
  intended fixture (the stored file made unreadable, four desktop runs). The
  gate now counts that one line per run by its message and error instead of
  printing it (\`AC-24\`); every other server line still prints.

## Changed in fix round 1 (Codex gate r1)

- **New \`1440-light-settings-stored.png\`, \`1440-dark-settings-stored.png\`.** A
  send the server stored as version 13 but whose change-log entry it could not
  finish (HTTP 500 naming fc-000013) used to read "Not sent". It now reads
  "Sent version 13 · saved to the shared file, but the change log could not
  record it. The desks’ reload is not confirmed." with the warning icon; the
  change log shows the send pending. Only an HTTP 409 reads as a stale version
  (\`*-settings-stale.png\`); a plain 500 still reads "Not sent"
  (\`*-settings-failed.png\`). Neither changed.
- **New \`1440-light-settings-long-values.png\`, \`390-light-settings-long-values.png\`.**
  The longest values the format accepts. The Saved box reserves one line
  before any edit; a 64-symbol kept list uses its count and long strings
  ellipsise with complete accessible text. Neither moves later sections (\`no-shift\` at 1440 and 1024
  in both fonts; 390 is read-only).
- **Malformed browser drafts** (wake windows \`null\`, a window without desks, a
  key that is not editable) are dropped with the discard words, and every group
  renders (\`AC-24\`/\`AC-22\` at 1440, 1024 and 390; no new screenshot).
- **Every other screenshot** shows the same content as before this round:
  short saved values keep their one-line box. Pixel differences against the
  previous run are run noise only (temporary folder names, a clock second).
- **Keys.** The key count comes from the schema file; no test hard-codes it.

## For the visual check

- **Settings** opens with Mode and Account start, followed by Desk limits,
  AI capacity, Wake times, Amy’s check-ins and Appearance.
- **System** shows Runtime state, Connections, Secret references, Old Mac
  paths, How fleet settings work, Where this is defined, Change log and About.
  On both pages the sticky sub-nav follows the section under the header
  until the next section reaches the top fifth of the space below it.
  At the bottom, where several links may share a scroll position, the
  selected link stays marked until the reader scrolls away.
  Phones have no sub-nav, as in the approved design.
- **Keys.** Every leaf key of \`contracts/fleet-config.schema.json\` shows in
  mono under its setting: ${LEAVES.length} keys, derived from the schema file (the spec's
  "39" adds three rows that have no schema key: Routine health, File the board
  reads, Last sent). Long keys break after a dot, never inside a word. An
  array's item keys read by their own names after the array's key
  ("cadence.wakeWindows · each window: id · days · …"; the connections'
  "Read-only · id and label per connection").
- **Change log and send messages.** Both name a setting as the page does
  ("Busy desks at once"); in the change log the exact key is the tooltip.
- **Kept holdings.** SXR8 and TSLA are named as always kept (inert text, no
  control); only the other symbols are editable. The candidate always starts
  with the floor in its saved order.
- **Edit bar.** Only unsent fleet changes show the bar on Settings. It takes
  one row above 1180 px and two rows from 961 to 1180 px. From 701 to 960 px
  it floats at the bottom, clear of the safe area (\`820-light-settings-tablet-editbar.png\`).
  The note keeps two lines' room, so no state changes the bar.
- **Saved line (P6 carry-over).** Under a changed control, always one line
  reserved before editing. Long kept lists and wake windows use counts;
  a long string ends in an ellipsis, keeps its complete title and accessible
  description on the field control, without its own tab stop. Review changes lists every difference.
- **A refused value (JOED-208).** Review changes names every invalid setting
  under its own control, moves focus to the first one, and the edit bar reads
  "1 setting needs fixing · …". No toast: the message stays until the value is
  valid or the draft is discarded. Typing alone never marks a field. It is
  the one state that adds a line under a control (\`1024-light-settings-invalid.png\`).
- **Stored, change log unfinished.** When the server writes the version but
  cannot finish its change-log entry (a 500 naming the new version), the Settings
  notice reads "Sent version 13 · saved to the shared file, but the change log
  could not record it. The desks’ reload is not confirmed." with the warning
  icon, the toast says the change log shows it as pending, and the change log
  does (\`1440-light-settings-stored.png\`). Only a 409 is a stale version.
- **A version saved meanwhile.** While the reader edits, the edit bar names it
  ("Version 15 was saved meanwhile · your 2 changes are kept; …") and Send is
  off. Review changes compares only the reader's changes with that version and
  marks a setting both changed (\`1440-light-settings-newer-review.png\`).
- **Malformed browser draft.** A saved draft with a value of the wrong shape
  (for example wake windows \`null\`) or a key that is not editable is dropped
  with "Draft discarded. The fields show the saved settings again."; every
  group renders.
- **Wake windows** take the whole row (label above, one row per window). On
  a phone each window is one tinted block: name and times, then days and desks.
- **Phones** show no hover state and no tap flash; :active gives the feedback.
  With a mouse, the hover tint shows while the pointer is over a control.
- **Adding or removing a wake window** changes the list itself (the one edit
  that adds height); every other edit, the review, the confirmation, the
  toast and a section change move nothing (\`no-shift\`, both fonts).
- **Dialogs.** Opened by a pointer, focus goes to the dialog's heading
  without a ring; from the keyboard, to its first control with the ring. The
  same rule now opens the phone day sheet (Tick's P4 carry-over). A term's tip
  inside a dialog shows above it; Escape closes the tip first, then the dialog.
- **Runtime state** reads the shared panel states: each row carries its own
  freshness words when not fresh, and absent proposed fields read "Not reported".

## Acceptance criteria → tests

| AC | Browser (this gate) | Node |
| --- | --- | --- |
| AC-22 Settings starts with Mode and Account start, System with Runtime state; all leaf keys as data-key with visible mono text, against the schema file | \`AC-22\` (clean, starter file, unavailable; six combos) | \`schema keys\`, \`Settings browser expectations\` (\`test/settings-model.mjs\`) |
| AC-23 today's editable/read-only split; phone fleet settings read-only with the note, no visible inputs before opening Account start | \`AC-23\` | \`editability\`, \`phone Settings note\` |
| AC-24 Edit → Review changes (dialog + tick) → Confirm → Send; edit-bar states and toasts; a version saved meanwhile is named, the draft kept and reviewed against it; audited | \`AC-24\` (edited, draft, stale = 409 and newer version while editing, failure = plain 500 / no answer / unreadable, stored = 500 naming the version, malformed draft, long values, unavailable) | \`edit flow\`, \`stale version\`, \`stored, change log unfinished\`, \`review\`, \`load states\`, \`browser draft\`, \`candidate\`, \`validation\`, \`diff model\`; server: \`Fleet Config propagates one atomic paper revision…\` |
| AC-25 seven rows; "Not reported"; no secrets, tokens, full account numbers or env content | \`AC-25\` (frozen clocks: the same on any runner) | — |
| AC-26 sub-nav reaches every section, including Account start, and marks the one in view | \`AC-26\` (clicks and scrolling; nothing moves) | \`Settings browser expectations\` |
| AC-27 How it works, Where this is defined with Sources, Change log, Appearance, About | \`AC-27\` | \`change log\` |
| AC-28 no horizontal scroll 390–1440 | \`AC-28\` (audit at six combos; sweep in 10 px steps, both fonts and themes) | — |
| AC-29 contrast ≥ 4.5:1 | \`AC-29\` (every audited state, both themes) | — |
| AC-3 / AC-4 / AC-37 the LIVE gate: three steps, phrase, disabled switch, every close route, no request, no state, one size | \`AC-3\`, \`AC-4\`, \`AC-37\` (network layer at six combos) | \`writer\` (refuses a non-paper draft before any request) |
| AC-5 no control acts on money; the only write is a paper draft to propagate | \`AC-5\` (audit; every write of the run) | \`check-joe-ui\` (one writer, one route, paper guard) |
| AC-31 Light / Dark / System; System follows the OS live; moves nothing | \`AC-31\` | — |
| AC-33 focus, trap, Escape, labels | \`AC-33\` | — |
| AC-39 Learn tips on settings and terms in dialogs | \`AC-39\` | \`editability\` (each field's Learn) |
| KEEP SXR8/TSLA floor | \`KEEP\` (unavailable settings; Desk keeps them under Kept holdings) | \`candidate\`, \`validation\` |
| Tick's P4 carry-over | \`P4-carry-over\` (tap: heading, no ring; keyboard: close button with ring) | — |
| Tick's visual check of 2d29200: A phone wake windows, B item keys, C connections, E no reserve caption | \`AC-23\` (A), \`AC-22\` (B, C), \`AC-24\` (E) | \`phone wake windows\`, \`schema keys\` (item names) |
| Tick D: no sticky hover, no tap flash on phones | \`touch\` (every :hover guarded; no tap highlight; System then Dark tints only Dark; the hidden Continue slot's pixels) | — |
| Linux CI: the pointer is the test's, not the host's | \`touch\` (each case's hover and pointer: a mouse at 1440 and 1024, touch at 390; with a mouse, System takes the hover tint and loses it) | — |
| Codex delta r3: a desktop width after a phone keeps the test's mouse | \`touch\` (the sweep reads the pointer right after each resize: touch up to 700 px, a mouse above) | — |
| Codex r5: every case of every suite asserts its pointer | every \`configure\` call (P3, P4, P5: throws unless a phone has touch and any other viewport a mouse) | — |
| Linux CI: deterministic ages | \`AC-25\` (frozen board clock and page timer, en-US, UTC; the rows unchanged 1.5 s later) | — |
| Part A craft on Settings | AC-1, 2, 5, 28–30, 32, 33, 36, 38, 40, 42–44, 47 (\`auditScreen\`) | — |
| No layout shift on edit, review, toast or section change (both fonts) | \`no-shift\` (edited; long values at 1440 and 1024 in both fonts, 390 in both fonts; stored outcome; sweep) | — |

## Checks

| Criterion | Passed | Failed |
| --- | --- | --- |
${lines.join('\n')}

${failed.length ? `### Failures\n\n${failed.map(f => `- ${f.ac} ${f.name}: \`${J(f.detail)?.slice(0, 300)}\``).join('\n')}\n` : inventoryError ? '' : 'All checks passed.\n'}
## Screenshots (\`<viewport>-<theme>-<surface>.png\`)

${shots.map(s => `- \`${s.file}\` — ${s.what}`).join('\n')}

${timePerGroup}
`);
console.log(`${results.length - failed.length}/${results.length} browser checks passed; screenshots and index.md in ${QA_DIR}`);
console.log(timePerGroup);
if (!inventoryError) console.log(coverage);
process.exit(failed.length || inventoryError ? 1 : 0);
