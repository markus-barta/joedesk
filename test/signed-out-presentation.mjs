import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { assertSignedOutPage, retainedDocument } from './fixtures/signed-out-cases.mjs';

const U = await import('../public/joe/ui.js');
const D = await import('../public/joe/desk.js');
const A = await import('../public/joe/account.js');
const H = await import('../public/joe/health.js');
const S = await import('../public/joe/settings-model.js');
const R = await import('../public/joe/results.js');
const { boardStates } = await import('../public/joe/board-state.js');
const { createBoardSession } = await import('../public/joe/transport.js');
const { createBoardFreeze } = await import('../public/joe/presentation.js');
const { toColumns } = await import('../public/joe/history-model.js');
const { indexResults } = await import('../public/joe/results-model.js');
const { statusLine } = await builders('history.js', ['statusLine']);
const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
if (!globalThis.document) globalThis.document = { documentElement: { dataset: {} } };
let runtimeHtml, sourceHtml, logHtml;
try { ({ runtimeHtml, sourceHtml, logHtml } = await builders('settings.js', ['runtimeHtml', 'sourceHtml', 'logHtml'])); }
finally { if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument); else delete globalThis.document; }
const { deskCard } = await builders('desk.js', ['deskCard']);
const { dayContent, heroSentence, renderStatus } = await builders('results.js', ['dayContent', 'heroSentence', 'renderStatus']);
const shell = readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8');
const start = { amountEur: 100000, date: '2026-01-01' };
const snapshotURL = new URL('./fixtures/presentation-non-auth.json', import.meta.url);
const failureReasons = Object.keys(H.CELL_REASON).filter(reason => reason !== 'auth_required');

test('JOED-173 fix12 cold Results explains expired sign-in once, with figures and populated records preserved', t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'document', previous); else delete globalThis.document; });
  for (const populated of [false, true]) {
    const doc = htmlDocument(shell);
    globalThis.document = doc;
    const ctx = context();
    if (!populated) { ctx.feeds.results = { value: null }; ctx.states.results = { value: null }; }
    const copy = populated ? 'The retained Results sentence.' : 'Results are unavailable: no data received yet.';
    doc.getElementById('rheroL').innerHTML = `<div class="display">—</div><p class="say">${copy}</p>`;
    const s = createBoardSession(), main = doc.getElementById('main');
    main.setAttribute('aria-describedby', 'rheroL');
    let cancellations = 0;
    const freeze = createBoardFreeze(doc, s, { cancelInteractions() { cancellations++; R.explainResultsSignIn(ctx); } });
    t.after(freeze.stop);
    freeze.rendered('2026-10-25T01:30:00.000Z');
    s.observe('/joe/results.json', { auth: true });
    assert.equal(doc.querySelector('#rheroL .say').textContent, populated ? copy : 'Results are unavailable: sign-in expired — reload.');
    assert.equal(doc.querySelector('#rheroL .display').textContent, '—');
    assert.equal(doc.getElementById('signedOutBanner').hidden, false);
    assert.equal(doc.getElementById('app').hasAttribute('inert'), true);
    const banner = doc.getElementById('signedOutBanner'), frozen = doc.getElementById('rheroL').innerHTML;
    assert.equal(banner.getAttribute('role'), 'status');
    assert.equal(banner.querySelector('[data-sign-in-reload]').closest('[inert]'), null);
    assert.equal(main.getAttribute('aria-describedby'), 'rheroL lastKnownLabel');
    assert.equal(banner.querySelector('#lastKnownLabel').textContent, 'Last known — signed out');
    freeze.rendered('2026-10-25T03:30:00.000Z');
    s.observe('/joe/results.json', { status: 503 }); freeze.sync();
    assert.equal(doc.getElementById('rheroL').innerHTML, frozen, 'later failures cannot rewrite the frozen placeholder');
    assert.equal(cancellations, 1);
    assert.equal(main.getAttribute('aria-describedby'), 'rheroL lastKnownLabel');
    assert.equal(banner.querySelector('strong').textContent, 'Signed out — data as of 02:30:00 (Vienna), not updating — reload to sign in');
  }
});

test('signed-out date follows the last rendered Vienna instant and freezes with the board', t => {
  for (const [at, clock, date] of [
    ['2026-10-25T00:30:00.000Z', '02:30:00', 'Sun 25 Oct 2026 CEST'],
    ['2026-10-25T01:30:00.000Z', '02:30:00', 'Sun 25 Oct 2026 CET'],
    ['2026-10-26T01:30:00.000Z', '02:30:00', 'Mon 26 Oct 2026'],
    ['2026-12-31T23:30:00.000Z', '00:30:00', 'Fri 1 Jan 2027'],
    ['2027-01-01T23:30:00.000Z', '00:30:00', 'Sat 2 Jan 2027'],
    ['2026-07-14T11:04:05.123Z', '13:04:05', 'Tue 14 Jul 2026'],
    ['2026-02-30T12:00:00.000Z', 'unknown', ''],
    ['2026-10-25T02:30:00', 'unknown', ''],
    [Object.create(null), 'unknown', ''],
    [undefined, 'unknown', ''],
  ]) {
    const doc = htmlDocument(shell), session = createBoardSession();
    doc.body = doc.querySelector('body');
    doc.getElementById('heroL').innerHTML = '<div class="display">€ 42</div>';
    const main = doc.getElementById('main'), banner = doc.getElementById('signedOutBanner');
    main.setAttribute('aria-describedby', 'heroL');
    const stamp = banner.querySelector('time');
    // The preview DOM keeps the original innerHTML, so read the live text and attributes.
    const status = () => [banner, ...banner.querySelectorAll('*')].map(n => [n.tagName, { ...n.attributes }, n.textContent]);
    const initialStatus = status();
    const freeze = createBoardFreeze(doc, session);
    t.after(freeze.stop);
    if (at !== undefined) {
      freeze.rendered('2025-01-01T00:00:00.000Z');
      freeze.rendered(at);
    }
    session.observe('offline', { status: 503 });
    const before = retainedDocument(doc);
    assert.deepEqual(status(), initialStatus);
    assert.equal(before.headline, 'Signed out — reload to sign in');
    assert.equal(before.inert, false);
    assert.ok(banner.hidden && stamp.hidden);
    assert.equal(stamp.textContent, '');
    assert.equal(stamp.getAttribute('datetime'), null);

    session.observe('expired', { auth: true });
    const frozen = retainedDocument(doc);
    assertSignedOutPage(frozen, before, date || clock);
    assert.equal(frozen.headline, `Signed out — data as of ${clock} (Vienna), not updating — reload to sign in`);
    assert.equal(banner.getAttribute('role'), 'status');
    assert.equal(main.getAttribute('aria-describedby'), 'heroL lastKnownLabel');
    assert.equal(stamp.hidden, !date);
    assert.equal(stamp.textContent.replaceAll('\u00a0', ' '), date);
    assert.equal(stamp.getAttribute('datetime'), date ? at : null);
    assert.equal(stamp.closest('[aria-hidden="true"]'), null);
    assert.equal(doc.querySelectorAll('[data-sign-in-reload]').length, 1);
    assert.equal(banner.querySelector('[data-sign-in-reload]').closest('[inert]'), null);

    const first = status();
    freeze.rendered('2028-07-01T10:00:00.000Z');
    session.observe('expired again', { status: 401 });
    freeze.sync();
    assert.deepEqual(status(), first);
    assert.deepEqual(retainedDocument(doc), frozen);
  }
});

test('signed-out date is optional on a partial shell with a valid render time', t => {
  const doc = htmlDocument('<main id="main"></main><div id="signedOutBanner" hidden><strong></strong></div>');
  const session = createBoardSession(), freeze = createBoardFreeze(doc, session);
  t.after(freeze.stop);
  freeze.rendered('2026-10-25T00:30:00.000Z');
  session.observe('expired', { auth: true });
  assert.equal(doc.getElementById('signedOutBanner').hidden, false);
  assert.equal(doc.querySelector('strong').textContent, 'Signed out — data as of 02:30:00 (Vienna), not updating — reload to sign in');
  assert.ok(doc.getElementById('main').hasAttribute('inert'));
});

// Build the real indexes and selectors once. Clone the whole graph together
// so the feed and selected rows stay linked within a case and isolated across cases.
const initial = initialContext();
const context = () => structuredClone(initial);
function initialContext() {
  const fixture = JSON.parse(readFileSync(new URL('../fixtures/valid.json', import.meta.url)));
  const feeds = Object.fromEntries(['data', 'history', 'results', 'fleet-config'].map(name => [name, { value: fixture[name], reason: null }]));
  feeds.history.value.columns = toColumns(feeds.history.value.points);
  feeds.results.value.index = indexResults(feeds.results.value);
  const now = new Date(Date.parse(fixture.data.receivedAt) + 75000).toISOString();
  return { feeds, now, states: boardStates(feeds, now), actions: { entries: [], reason: null } };
}
function inject(ctx, reason, { signedOut = true, missing = false } = {}) {
  if (signedOut) ctx.states.session = 'signed-out';
  for (const cell of Object.values(ctx.states)) {
    if (!cell || typeof cell !== 'object') continue;
    Object.assign(cell, { state: 'broken', reason, retained: !missing, ageSeconds: 125, signedOut });
    if (missing) cell.value = null;
  }
  for (const name of ['positions', 'kept']) for (const row of ctx.states[name]?.value ?? []) {
    row.mark = null;
    row.reasons = { ...row.reasons, mark: reason };
  }
  ctx.actions = { entries: missing ? null : [], reason };
  return ctx;
}
// Exercise the actual render builders, including accessible names, titles,
// compact rows, chart status, and the header/phone status adapter. These are
// the seams used by the page renderers; no hand-written substitute renderer.
function surfaces(ctx, facts) {
  const cell = ctx.states.paperAccount, view = R.resultsView(ctx), health = H.statusPresentation(ctx);
  const settings = S.accountStartRow({ accountStart: null, reason: 'auth_required' }, ctx);
  const parts = A.subParts(ctx, start, { reason: null });
  const day = view.today;
  return {
    'Desk hero': D.heroLeft(ctx, facts),
    'Desk cards': ['j', 'joe', 'joel'].map(id => deskCard(ctx, id, facts)).join(''),
    'Desk compact rows': ['j', 'joe', 'joel'].map(id => D.compactDesk(ctx, id, facts)).join(''),
    Positions: D.positionsHtml(ctx).html,
    'Kept holdings': D.keptHtml(ctx),
    'Whole account': A.valueHtml(cell),
    'Account state': JSON.stringify(A.stateLine(cell)),
    'Account subline': Object.values(parts).join(''),
    Cash: A.cashPart(ctx.states.paperCash),
    'Settings Cash': U.cashCaption(ctx.states.paperCash, 'test'),
    'Settings Cash figure': U.cashCaption(ctx.states.paperCash, 'test', { figure: true }),
    'Settings runtime': runtimeHtml(ctx),
    'Settings source': sourceHtml(ctx),
    'Settings log': logHtml(ctx),
    'Settings account start': JSON.stringify(settings),
    History: statusLine(ctx.states.history),
    'Results sentence': heroSentence(view, { phrase: 'today' }, { empty: true }, 0),
    'Results day': JSON.stringify(dayContent(view, day, ['j', 'joe', 'joel'])),
    'Results state': JSON.stringify(D.disclosureProblem([['Results', D.resultsFeedProblem(view)]])),
    'Results chart status': resultsStatus(view),
    'Header and phone bar': D.headerHealth(ctx, health).html,
    'Board status': JSON.stringify(health),
  };
}
function resultsStatus(view) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const doc = htmlDocument('<div id="resStatus"></div>');
  globalThis.document = doc;
  try { renderStatus(view); return doc.querySelector('#resStatus').innerHTML; }
  finally { if (previous) Object.defineProperty(globalThis, 'document', previous); else delete globalThis.document; }
}
function nonAuthSnapshot() {
  const result = {};
  for (const reason of failureReasons) for (const missing of [false, true]) {
    const ctx = inject(context(), reason, { signedOut: false, missing });
    // The page shares one set of desk facts across all seven builders.
    const output = surfaces(ctx, D.deskFacts(ctx));
    // Auth settings are tested separately; status JSON includes diagnostic
    // objects rather than rendered text and is still snapshotted byte-for-byte.
    delete output['Settings account start'];
    for (const [name, html] of Object.entries(output)) (result[name] ??= []).push([reason, missing, html]);
  }
  return Object.fromEntries(Object.entries(result).map(([name, samples]) => [name, createHash('sha256').update(JSON.stringify(samples)).digest('hex')]));
}

if (process.argv.includes('--capture-non-auth')) {
  process.stdout.write(`${JSON.stringify(nonAuthSnapshot(), null, 2)}\n`);
} else {
  test('JOED-173 fix2 snapshot: every non-auth reason keeps exact existing renderer output', () => {
    assert.deepEqual(nonAuthSnapshot(), JSON.parse(readFileSync(snapshotURL)), 'frozen at fa6db1d; compare actual markup, accessible names and status text');
  });

  test('signed-out account figures distinguish last good values from missing data on every render', () => {
    for (const missing of [true, false]) {
      const ctx = inject(context(), 'auth_required', { missing });
      const output = surfaces(ctx, D.deskFacts(ctx));
      assert.deepEqual(output, surfaces(ctx), 'standalone builders agree with the shared desk facts');
      assert.equal(htmlDocument(output['Whole account']).textContent, missing ? '—' : '€28.000,00');
      const state = JSON.parse(output['Account state']);
      assert.equal(state.text, (missing ? 'Unavailable' : 'Last good value, 2\u00a0min ago') + ' · sign-in expired — reload');
      assert.equal(state.tone, missing ? 'bad' : 'warn');
      assert.equal(JSON.parse(output['Settings account start']).editable, false);
      for (const name of ['Positions', 'Kept holdings', 'History', 'Results state'])
        assert.match(output[name], /sign-in expired — reload/, name);
    }
  });
}

// JOED-206: the frozen board's "Stale · not updating" label is a ::before of
// every frozen section and header. Where that element is a grid, a plain block
// label is one more cell: it moved every Results tile and calendar day one
// place on, put each week's total beside the next week and, in a phone desk
// row, pushed Since out of its column. The rules below give it a line of its
// own; scripts/browser/signed-out-pages.mjs measures the result in Chrome.
test('JOED-206 frozen label: a line of its own in every grid, never one more cell', () => {
  const css = readFileSync(new URL('../public/joe/app.css', import.meta.url), 'utf8');
  const presentation = readFileSync(new URL('../public/joe/presentation.js', import.meta.url), 'utf8');
  const gate = readFileSync(new URL('../scripts/browser/signed-out-pages.mjs', import.meta.url), 'utf8');
  const frozen = css.split('\n').filter(line => line.includes('[data-frozen]'));
  // The sections that are grids, and the phone headers that are grids too.
  for (const id of ['deskHero', 'rhero', 'tiles', 'breakdown', 'cal']) assert.match(presentation, new RegExp(`'${id}'`), `${id} is frozen`);
  for (const selector of ['.hero', '.rhero', '.tiles', '.bdcard', '.cal']) assert.match(css, new RegExp(`\\n\\${selector} \\{[^}\\n]*display: grid;`), `${selector} is a grid`);
  assert.match(presentation, /const headers = '\.sec-h, \.sec-head, \.scr-h, \.desk-disclosure';/);
  assert.match(css, /\n\.desk-disclosure \{ display: grid; grid-template-columns: minmax\(0, 1fr\) 16px;/);
  assert.match(css, /\n#desks \.desk-row \{ [^}\n]*grid-template-columns: 24px minmax\(0, 1fr\) 96px 82px 12px; grid-template-rows: 36px 14px;/);
  // One label rule: a block that spans the row of any grid it is in.
  assert.deepEqual(frozen.filter(line => /\[data-frozen\]::before \{ content:/.test(line)),
    ['#app[data-last-known] [data-frozen]::before { content: "Stale · not updating"; display: block; grid-column: 1 / -1; color: var(--ink-2); font-size: 12px; font-weight: 600; line-height: 20px; }']);
  // A phone header keeps its label in the title's column, beside the chevron
  // (the chevron holds row 1 of column 2, so a spanning label would drop below it).
  assert.ok(frozen.includes('#app[data-last-known] .desk-disclosure[data-frozen]::before { grid-column: 1; text-align: left; }'));
  assert.match(css, /\n\.desk-disclosure > \.disclosure-chevron \{ grid-column: 2; grid-row: 1;/);
  // A phone desk row leaves the label to its card, which gets the row's inset.
  assert.ok(frozen.includes('#app[data-last-known] .desk-row[data-frozen]::before { display: none; }'));
  assert.match(css, /\n@media \(max-width: 480px\) \{\n  #app\[data-last-known\] #desks \.dcard\[data-frozen\]::before \{ padding: 8px 10px 0; \}\n\}/);
  assert.match(css, /\n#desks \.dcard \{ grid-column: 1; padding: 0; gap: 0; \}/, 'the phone card has no padding of its own');
  // The header was never a flex container: no flex rule pretends to place its label.
  for (const line of frozen.filter(line => line.includes('.desk-disclosure'))) assert.doesNotMatch(line, /flex/, line);
  // A Settings section head is a flex row of an icon and its words. The label
  // takes the line above both; as a third item it wrapped beside the icon.
  assert.match(css, /\n\.sec-head \{ display: flex; align-items: flex-start; gap: 12px; \}/);
  assert.match(readFileSync(new URL('../public/joe/settings.js', import.meta.url), 'utf8'), /`<div class="sec-head"><span class="ico-sq">\$\{icon\(ic\)\}<\/span><div><h2 /, 'an icon and one block of words');
  for (const rule of ['#app[data-last-known] .sec-head[data-frozen] { flex-wrap: wrap; row-gap: 0; }', '#app[data-last-known] .sec-head[data-frozen]::before { flex: 0 0 100%; }',
    '#app[data-last-known] .sec-head[data-frozen] > div { flex: 1 1 0; min-width: 0; }']) assert.ok(frozen.includes(rule), rule);
  // The browser gate counts a label only where it is drawn and measures both layouts.
  assert.match(gate, /const drawn = n => \{ const label = getComputedStyle\(n, '::before'\); return label\.content\.includes\('Stale'\) && label\.display !== 'none'; \};/);
  assert.match(gate, /labelRows: sections\.filter\(n => n\.matches\('\.sec-head'\) \|\| \(getComputedStyle\(n\)\.display === 'grid' && !n\.matches\('\.desk-disclosure'\)\)\)\.every\(/);
  assert.match(gate, /deskRows: \[\.\.\.app\.querySelectorAll\('\.desk-row'\)\]\.filter\(n => n\.getClientRects\(\)\.length\)\.every\(sideBySide\)/);
  assert.match(gate, /assert\.ok\(view\.sections && view\.labels && view\.labelRows && view\.deskRows && view\.headers && /);
});
