import assert from 'node:assert/strict';
import { test as nodeTest } from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { htmlDocument, builders } from './fixtures/preview-dom.mjs';
import { freshPageSession } from './fixtures/board-session.mjs';

function test(name, run) {
  return nodeTest(name, t => {
    t.after(freshPageSession());
    return run(t);
  });
}

const { createBoardSession, boardSession } = await import('../public/joe/transport.js');
const { createBoardFreeze } = await import('../public/joe/presentation.js');
const { sendFleetDraft } = await import('../public/joe/fleet-write.js');
const source = file => process.env.JOED_PRESENTATION_BASELINE
  ? execFileSync('git', ['show', `${process.env.JOED_PRESENTATION_BASELINE}:public/joe/${file}`], { encoding: 'utf8' })
  : readFileSync(new URL(`../public/joe/${file}`, import.meta.url), 'utf8');
const valid = JSON.parse(readFileSync(new URL('../fixtures/valid.json', import.meta.url)));
const shellHtml = source('index.html');
function accountDocument(t, account) {
  const doc = htmlDocument(`<div id="acctHero">${account.accountSkeleton()}</div><button id="outside"></button>`);
  const old = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'document', old);
    else delete globalThis.document;
  });
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
  return doc;
}

function shell(t) {
  const doc = htmlDocument(shellHtml);
  const session = createBoardSession(), freeze = createBoardFreeze(doc, session);
  t.after(freeze.stop);
  return { doc, session, freeze, expire: () => session.observe('test', { auth: true }) };
}
test('JOED-173 fix5 inert board blocks chart hover, focus, keyboard and History wheel as a region', t => {
  const p = shell(t); p.expire();
  assert.equal(p.doc.getElementById('app').hasAttribute('inert'), true);
  assert.equal(p.doc.getElementById('signedOutBanner').closest('[inert]'), null);
});
test('JOED-173 fix5 open modal cannot block banner Reload', t => {
  const p = shell(t), dialog = p.doc.getElementById('diffDlg');
  dialog.setAttribute('open', ''); let closes = 0;
  dialog.close = () => { closes++; dialog.removeAttribute('open'); };
  p.expire(); assert.equal(closes, 1); assert.equal(dialog.hasAttribute('open'), false);
});
test('JOED-173 fix5 account Controls and chart inspection close once at expiry', t => {
  const p = shell(t);
  p.doc.getElementById('acctHero').innerHTML = '<button id="acctCtl" aria-controls="acctPop" aria-expanded="true"></button><div id="acctPop"></div><div class="ctip on"></div>';
  p.expire();
  assert.equal(p.doc.getElementById('acctPop').hidden, true);
  assert.equal(p.doc.getElementById('acctCtl').getAttribute('aria-expanded'), 'false');
  assert.equal(p.doc.querySelector('.ctip.on'), null);
});
test('JOED-173 fix5 frozen timestamp is the last rendered server time in Vienna', t => {
  const p = shell(t); p.freeze.remember?.('2026-10-14T17:43:59.000Z'); p.expire();
  assert.equal(p.doc.querySelector('#signedOutBanner strong').textContent, 'Signed out — data as of 19:43:59 (Vienna), not updating — reload to sign in');
});
test('JOED-173 fix5 every value section is explicitly marked stale', t => {
  const p = shell(t); p.expire();
  for (const id of ['acctHero', 'deskHero', 'desk-j', 'desk-joe', 'desk-joel', 'positions', 'kept', 'rhero', 'tiles', 'breakdown', 'cal', 'daypanel', 'histChart', 'histCompare', 'jAcct', 'setMain', 'systemMain'])
    assert.equal(p.doc.getElementById(id).hasAttribute('data-frozen'), true, id);
});
test('JOED-173 fix15 validated responses cannot remove stale marking or inert state', t => {
  const p = shell(t);
  const hero = p.doc.getElementById('acctHero');
  hero.innerHTML = '<button aria-controls="details" aria-expanded="true">Details</button><div id="details" class="amount draw-in fade-in">€ 42</div>';
  p.expire();
  const before = p.doc.getElementById('app').innerHTML;
  const retained = () => {
    const value = p.doc.getElementById('details');
    assert.equal(value.textContent, '€ 42');
    assert.equal(value.getAttribute('class'), 'amount');
    assert.equal(value.getAttribute('data-frozen-motion'), 'amount draw-in fade-in');
    assert.ok(value.closest('[data-frozen]'));
    assert.equal(hero.querySelector('button').getAttribute('aria-expanded'), 'true');
  };
  retained();
  p.session.accept('/joe/state.json', { status: 200, payload: { feeds: { data: { value: valid.data } } } });
  p.freeze.rendered('2026-10-14T17:44:02.000Z');
  assert.equal(p.session.signedOut(), true);
  assert.equal(p.doc.getElementById('app').hasAttribute('inert'), true);
  assert.equal(p.doc.getElementById('app').innerHTML, before);
  retained();
});
for (const file of ['account.js', 'history.js']) test(`JOED-173 fix5 pre-expiry touch/long-press timer is cancelled: ${file}`, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const m = await builders(file, ['input'], 'fix5-cancel');
  if (file === 'account.js') accountDocument(t, m);
  let inspected = false;
  m.input.touch = { timer: setTimeout(() => { inspected = true; }, 350) };
  assert.equal(typeof m.cancelInteractions, 'function');
  m.cancelInteractions(); t.mock.timers.tick(500);
  assert.equal(inspected, false);
  assert.equal(m.input.touch, null);
});
for (const shape of ['401', 'opaque redirect', 'HTML']) test(`JOED-173 fix5 fleet write auth freezes before submission error UI: ${shape}`, async t => {
  t.after(() => boardSession.observe('/joe/fleet-config.json', { evidence: 'AUTHENTICATED', auth: false }));
  t.mock.method(globalThis, 'fetch', async () => shape === '401' ? new Response('{}', { status: 401 })
    : shape === 'HTML' ? new Response('<form>Sign in</form>') : { type: 'opaqueredirect', status: 0 });
  await sendFleetDraft(valid['fleet-config'].rev, valid['fleet-config']);
  assert.equal(boardSession.signedOut(), true);
});
test('JOED-173 fix15 address changes cannot render while frozen', () => {
  const app = source('app.js'), start = app.indexOf('  const follow = '), end = app.indexOf("  addEventListener('popstate'", start);
  const calls = [], state = { frozen: true, hash: '#results' };
  const scope = { places: { step: () => true, saved: () => 0 }, parseRoute: hash => ({ screen: hash.slice(1) }), location: state,
    sameRoute: () => false, shown: { screen: 'desk' }, freeze: { frozen: () => state.frozen },
    go: screen => { if (!state.frozen) calls.push(screen); }, queuedRoute: null };
  runInNewContext(app.slice(start, end) + '\nthis.follow = follow;', scope);
  scope.follow(); state.hash = '#history'; scope.follow();
  assert.deepEqual(calls, []);
});
test('JOED-173 fix5 system appearance callback cannot repaint a frozen version', () => {
  const text = source('version-display.js'), start = text.indexOf('export function paintVersions()');
  let reads = 0;
  const scope = { boardSession: { signedOut: () => true }, document: { querySelectorAll() { reads++; return []; } } };
  runInNewContext(text.slice(start, text.indexOf('export function initVersionDisplay', start)).replace('export ', '') + '\npaintVersions();', scope);
  assert.equal(reads, 0);
});

test('JOED-173 fix5 account-history automatic polling stops while signed out; the single auth probe owns retries', async t => {
  const A = await builders('account.js', ['store'], 'fix5-poll');
  let reads = 0;
  t.mock.method(globalThis, 'fetch', async () => { reads++; return new Response('{}', { status: 401 }); });
  t.after(() => boardSession.observe('/joe/account-history.json', { evidence: 'AUTHENTICATED', auth: false }));
  boardSession.observe('/joe/account-history.json', { auth: true }); A.store.next = 0;
  assert.equal(typeof A.pollAccountHistory, 'function');
  await A.pollAccountHistory(); assert.equal(reads, 0);
  A.store.next = 0; await A.pollAccountHistory(); assert.equal(reads, 0);
});
for (const kind of ['history', 'results']) test(`JOED-173 fix5 ${kind} worker discards successful documents while frozen`, async t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'self');
  t.after(() => { if (old) Object.defineProperty(globalThis, 'self', old); else delete globalThis.self; });
  let resolve, refused = false, seq = valid[kind].seq;
  globalThis.self = { postMessage: data => resolve(data) };
  await import(`../public/joe/history-worker.js?fix5-first-${kind}`);
  const handle = self.onmessage;
  t.mock.method(globalThis, 'fetch', async url => refused ? new Response('{}', { status: 401 }) : new Response(JSON.stringify(
    String(url).includes('continuity') ? {} : { ...valid[kind], seq }), { headers: { 'X-Joe-Feed-Reason': 'contract_invalid' } }));
  const poll = () => new Promise(done => { resolve = done; handle({ data: kind === 'history' ? 'poll' : 'results' }); });
  await poll(); refused = true; await poll(); handle({ data: { frozen: true } });
  refused = false; seq++; const first = await poll();
  assert.equal(first.kind, 'blocked');
  assert.equal(first.feed, kind);
  assert.equal(first.meta, undefined); assert.equal(first.index, undefined);
});

test('JOED-173 fix5 account focusout cannot change retained Controls after expiry', async t => {
  const A = await builders('account.js', ['bindControls'], 'fix5-focusout');
  const doc = accountDocument(t, A);
  t.after(() => boardSession.observe('focusout', { evidence: 'AUTHENTICATED', auth: false }));
  const foot = doc.querySelector('.acct-foot'), outside = doc.getElementById('outside');
  const button = doc.getElementById('acctCtl'), pop = doc.getElementById('acctPop');
  assert.ok(outside);
  assert.equal(foot.contains(outside), false);
  for (const node of [doc, ...doc.querySelectorAll('*')]) node.addEventListener = (type, fn) => { (node.listeners ??= {})[type] = fn; };
  A.bindControls();
  const focusout = t.mock.method(foot.listeners, 'focusout');
  button.listeners.click();
  assert.equal(pop.hidden, false);
  foot.listeners.focusout({ relatedTarget: outside });
  assert.equal(pop.hidden, true);

  button.listeners.click();
  assert.equal(pop.hidden, false);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  boardSession.observe('focusout', { auth: true });
  assert.equal(boardSession.signedOut(), true);
  foot.listeners.focusout({ relatedTarget: outside });
  assert.equal(focusout.mock.callCount(), 2);
  assert.equal(doc.getElementById('acctPop').hidden, false);
  assert.equal(doc.getElementById('acctCtl').getAttribute('aria-expanded'), 'true');
});
for (const id of ['acctChart', 'histChart', 'heroChart', 'curve']) test(`JOED-173 fix5 chart hover/focus/keyboard cannot rewrite the frozen inspector: ${id}`, async t => {
  const oldDoc = Object.getOwnPropertyDescriptor(globalThis, 'document'), oldMedia = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
  const doc = htmlDocument(`<div id="${id}"><div class="ctip"></div></div><div id="live"></div>`);
  globalThis.document = doc; globalThis.matchMedia = () => ({ matches: true });
  t.after(() => {
    for (const [key, old] of [['document', oldDoc], ['matchMedia', oldMedia]]) { if (old) Object.defineProperty(globalThis, key, old); else delete globalThis[key]; }
    boardSession.observe('chart-input', { evidence: 'AUTHENTICATED', auth: false });
  });
  const { drawChart, changeAxis } = await import('../public/joe/chart.js');
  const el = doc.getElementById(id); Object.assign(el, { clientWidth: 600, clientHeight: 300 });
  const matches = el.matches.bind(el); el.matches = selector => selector === ':focus-visible' || matches(selector);
  let tips = 0;
  const scale = drawChart(el, { series: [{ pts: [{ x: 0, v: 1 }, { x: 1, v: 2 }], color: 'red' }], xDomain: [0, 1], zero: true, yFmt: changeAxis,
    tipFmt: () => { tips++; return { html: 'inspected', text: 'inspected' }; }, inspect: { points: [0, 1], live: doc.getElementById('live') } });
  boardSession.observe('chart-input', { auth: true }); el.setAttribute('inert', '');
  scale.inspectAt(300); el.onpointermove({ clientX: 300, target: el });
  el.onfocus(); el.onkeydown({ target: el, key: 'ArrowRight', preventDefault() {} });
  assert.equal(tips, 0); assert.equal(doc.querySelector('.ctip').textContent, '');
});

for (const malformed of [false, true]) test(`JOED-173 fix15 state response never leaves signed-out: malformed=${malformed}`, async t => {
  const { createFeed } = await import('../public/joe/feed.js');
  const session = createBoardSession();
  const feed = createFeed(() => {}, () => {}, '', { session }); t.after(feed.stop);
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ serverNow: valid.data.receivedAt,
    feeds: { data: { value: malformed ? {} : valid.data, reason: 'contract_invalid' } } })));
  session.observe('/joe/state.json', { auth: true });
  const frozen = structuredClone(feed.select());
  await feed.refreshState();
  assert.equal(session.signedOut(), true); assert.deepEqual(feed.select(), frozen);
});
