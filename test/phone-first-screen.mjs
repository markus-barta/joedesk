// JOED-79: small, browser-free checks of summary truth and disclosure state.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { panelStates } from '../contracts/panel-state.mjs';
import { cashSessionSnapshot, designSnapshot, switchSetSnapshot } from '../scripts/browser/settings-fixtures.mjs';
import { preflightSnapshot } from '../scripts/browser/board.mjs';
import { collapsedMoneySummariesOk } from '../scripts/browser/desk-disclosures.mjs';
import { copyText } from '../scripts/browser/shots.mjs';
const { compactDesk, disclosureProblem, rowProblems, syncDeskDisclosures, toggleDeskDisclosure, heroLeft } = await import('../public/joe/desk.js');
const { boardStates } = await import('../public/joe/board-state.js');
// JOED-156: the whole-account block has its own slot in the page.
const A = await import('../public/joe/account.js');
const valid = JSON.parse(readFileSync(new URL('../fixtures/valid.json', import.meta.url)));
const cell = (state, reason = null, value = null, retained = false) => ({ state, reason, value, retained });
function context() {
  const feeds = { data: { value: structuredClone(valid.data) } }, now = valid.data.receivedAt;
  return { feeds, now, states: panelStates(feeds, now) };
}

function phoneLayout() {
  const css = readFileSync(new URL('../public/joe/app.css', import.meta.url), 'utf8');
  const phone = [...css.matchAll(/@media \(max-width: 480px\) \{[\s\S]*?\n\}/g)].find(([block]) => block.includes('#scr-desk.on'))[0];
  return { css, phone };
}

test('only the phone layout puts Today and the desk rows before the whole account, ranges and chart', () => {
  const { css, phone } = phoneLayout();
  assert.match(phone, /#scr-desk\.on \{ display: flex; flex-direction: column;/);
  assert.match(phone, /#deskHero, #heroL \{ display: contents;/);
  const order = new Map([...phone.matchAll(/^  (.+?) \{ order: (\d+);/gm)].map(([, selector, n]) => [selector, Number(n)]));
  const sections = ['#heroL .hero-primary', '.desks-heading', '#desks', '#acctHero', '.account-section'];
  assert.ok(sections.every((s, i) => !i || order.get(sections[i - 1]) < order.get(s)));
  assert.doesNotMatch(css.replace(phone, ''), /(?:#acctHero|\.acct-hero)\s*\{[^}]*\border:/);

  const doc = htmlDocument(readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8'));
  const ids = doc.querySelector('#scr-desk').children.map(el => el.id).filter(id => ['acctHero', 'deskHero', 'desks'].includes(id));
  assert.deepEqual(ids, ['acctHero', 'deskHero', 'desks'], 'desktop source order');
  doc.querySelector('#acctHero').innerHTML = A.accountSkeleton();
  assert.equal(doc.querySelectorAll('#acctHero #acctRanges [data-acct-range]').length, 7);
  assert.ok(doc.querySelector('#acctHero #acctChart'));
});

test('the phone session label wraps and only an empty board warning collapses', () => {
  const { phone } = phoneLayout();
  assert.match(phone, /#heroL \.hero-k \{ height: auto; min-height: 36px;/);
  assert.match(phone, /#heroL \.hero-k > \.term > \.cut-line \{ height: auto;[^}]*white-space: normal;[^}]*overflow: visible; text-overflow: clip;/);
  assert.match(phone, /#heroL \.board-caption \{ height: auto; min-height: 36px;/);
  assert.match(phone, /#heroL \.board-caption:empty \{ display: none; \}/);
  const ctx = context();
  assert.match(heroLeft(ctx), /<p class="board-caption"><\/p>/, 'the fresh caption matches :empty');
  ctx.now = new Date(Date.parse(ctx.now) + 75000).toISOString();
  ctx.states = boardStates(ctx.feeds, ctx.now);
  const warning = htmlDocument(heroLeft(ctx)).querySelector('.board-caption');
  assert.match(warning.textContent, /updates are late/);
  assert.ok(warning.querySelector('.st'));
});

test('JOED-163: switch-set collapsed summaries keep attributed faults and one complete accessible reason', () => {
  for (const reason of ['not_exact_yet', 'source_unavailable', 'not_exact_yet']) {
    const data = switchSetSnapshot(); data.receivedAt = data.generatedAt;
    for (const bag of [data.totals, ...data.desks.map(d => d.money)]) for (const field of Object.keys(bag.reasons)) bag.reasons[field] = reason;
    for (const source of Object.values(data.pnlSources)) source.reason = reason;
    const feeds = { data: { value: data } }, now = data.generatedAt, ctx = { feeds, now, states: boardStates(feeds, now) };
    const controls = ['account', 'j', 'joe', 'joel'].map(key => {
      const doc = htmlDocument(key === 'account' ? heroLeft(ctx) : compactDesk(ctx, key));
      const summary = doc.querySelector('.disclosure-warning .summary-text');
      return { key, hidden: true, visible: false, expanded: 'false', warning: summary.textContent, detail: summary.getAttribute('title'),
        accessible: doc.querySelector('.disclosure-warning .vh').textContent, icon: doc.querySelector('.disclosure-warning use').getAttribute('href') };
    });
    const snapshot = copyText({ controls, horizontal: { scroll: 390, inner: 390 } }), neutral = reason === 'not_exact_yet';
    assert.equal(collapsedMoneySummariesOk(snapshot, neutral), true, JSON.stringify(snapshot.controls));
    const reject = mutate => { const bad = structuredClone(snapshot); mutate(bad); assert.equal(collapsedMoneySummariesOk(bad, neutral), false); };
    reject(s => { s.controls[0].detail = s.controls[0].warning; s.controls[0].accessible = ''; });
    reject(s => { s.controls[0].warning = 'Open result: unavailable'; });
    reject(s => { s.controls[0].icon = '#i-check'; });
    reject(s => { s.controls[1].visible = true; });
    reject(s => { s.controls[1].key = 'account'; });
    reject(s => { s.horizontal.scroll++; });
    if (!neutral) {
      reject(s => { s.controls[0].detail = s.controls[0].warning; s.controls[0].accessible = s.controls[0].detail; });
      reject(s => { s.controls[0].detail += ' · not reported by the broker'; s.controls[0].accessible = s.controls[0].detail; });
    }
  }
});

test('summary selects the worst actual state and retains every independent reason', () => {
  assert.equal(disclosureProblem([['Cash', cell('fresh', null, {})]]), null);
  const p = disclosureProblem([
    ['History', cell('not reported', 'feed_not_received')],
    ['Today', cell('stale', 'snapshot_stale', {})],
    ['Broker', cell('broken', 'gateway_unconfirmed')],
  ]);
  assert.equal(p.tone, 'bad');
  assert.equal(p.icon, 'stop');
  assert.equal(p.text, 'Broker: unavailable · broker connection not confirmed');
  assert.match(p.detail, /History: not reported · no data received yet/);
  assert.match(p.detail, /Today: stale · updates are late/);
  assert.equal(disclosureProblem([['Today', cell('broken', 'baseline_pending', {}, true)]]).tone, 'warn');
  assert.equal(disclosureProblem([['Today', cell('broken', 'not_exact_yet')]]).icon, 'info');
});

test('opened not-exact desk summaries leave shared reasons in the body and keep independent problems', () => {
  for (const reason of ['not_exact_yet', 'sod_missing']) {
    const candidates = ['Today', 'Open positions', 'Since start'].map(label => [label, cell('broken', reason)]);
    const p = disclosureProblem(candidates);
    assert.equal(p.icon, 'info');
    assert.equal(p.expanded, null, `${reason}: no repeated detail in the expanded header`);
    assert.equal(p.sharedReason, reason === 'not_exact_yet' ? 'not exact' : 'start-of-day value missing');
    assert.equal(p.text, reason === 'not_exact_yet' ? 'Today: not exact' : 'Today: not exact · start-of-day value missing');
    const mixed = disclosureProblem([...candidates, ['History', cell('stale', 'snapshot_stale', {})]]);
    assert.equal(mixed.expanded.detail, 'History: stale · updates are late');
  }
});

test('one-line summaries expose every independent reason in the accessible button text', () => {
  const ctx = context();
  ctx.states['today.openPnl'] = cell('broken', 'not_exact_yet');
  ctx.states['today.equity'] = cell('stale', 'snapshot_stale', { amount: '12.34', currency: 'EUR' });
  const doc = htmlDocument(heroLeft(ctx)), warning = doc.querySelector('.disclosure-warning');
  const summary = warning.querySelector('.summary-text'), accessible = warning.querySelector('.vh');
  assert.equal(summary.getAttribute('aria-hidden'), 'true', 'do not announce the short reason twice');
  assert.equal(accessible.textContent, summary.getAttribute('title'));
  assert.doesNotMatch(accessible.textContent, /not exact yet/);
  // The phone disclosure is for the desks' money. The whole account has its own card.
  assert.equal(doc.querySelector('[data-desk-disclosure="account"] span').textContent, 'Desks’ money');
  for (const label of ['Open result: not exact', 'Desks’ money: stale']) assert.ok(accessible.textContent.includes(label), label);
  assert.doesNotMatch(accessible.textContent, /Paper account|Cash/);
});

test('the whole account stays open on a phone and states its figures with their reasons', () => {
  const ctx = context();
  ctx.states.paperAccount = cell('stale', 'snapshot_stale', { amount: '12.34', currency: 'EUR' });
  ctx.states.paperCash = cell('broken', 'gateway_unconfirmed');
  // The value keeps its own state words: never shown as current.
  const value = htmlDocument(A.valueHtml(ctx.states.paperAccount)).querySelector('.bn');
  assert.equal(value.textContent, '€12,34');
  const state = A.stateLine(ctx.states.paperAccount);
  assert.equal(state.tone, 'warn');
  assert.match(state.text, /updates are late/);
  // Cash keeps its own reason beside its dash, in the phone's Since start · Cash line too.
  const parts = A.subParts(ctx, null, { reason: 'missing' });
  for (const html of [parts.wide, parts.narrow]) {
    const cash = htmlDocument(html).querySelector('[data-cash="acct.cash"]');
    assert.equal(cash.textContent.replace(/\s+/g, ' ').trim(), 'Cash — · broker connection not confirmed');
    assert.equal(cash.getAttribute('aria-label'), 'Cash broker connection not confirmed');
    assert.equal(cash.dataset.state, 'broken');
  }
  // Scrolling to the account needs no disclosure to see the problems.
  assert.equal(htmlDocument(A.accountSkeleton()).querySelectorAll('[data-desk-disclosure]').length, 0);
});

test('cash session fixture passes real ingress while preserving desk content and withholding current money', () => {
  const base = designSnapshot().snapshot;
  base.brokerAccount.cash = { amount: '12345.67890123', currency: 'EUR' };
  const before = structuredClone(base);
  const session = cashSessionSnapshot(base);
  const accepted = preflightSnapshot('data', session, null, session.generatedAt);
  assert.equal(accepted.status, 200);
  assert.deepEqual(base, before, 'the baseline is immutable');
  for (const [i, desk] of session.desks.entries()) {
    const { money, moneyEvidence, ...content } = desk;
    const { money: oldMoney, moneyEvidence: oldEvidence, ...oldContent } = base.desks[i];
    assert.deepEqual(content, oldContent, 'actions, learning and other desk content remain identical');
    assert.equal(moneyEvidence, undefined);
    for (const field of ['equity', 'dayPnl', 'openPnl', 'totalPnl']) assert.equal(money[field], null);
  }
  assert.equal(session.brokerAccount.equity, null);
  assert.equal(session.brokerAccount.cash, null);
  for (const [i, row] of session.positions.rows.entries()) {
    const { mark, marketValue, dayPnl, openPnl, ...content } = row;
    const { mark: oldMark, marketValue: oldValue, dayPnl: oldDay, openPnl: oldOpen, ...oldContent } = base.positions.rows[i];
    assert.deepEqual(content, oldContent, 'position identities and quantities remain identical');
    assert.ok([mark, marketValue, dayPnl, openPnl].every(value => value == null));
  }
  const states = panelStates({ data: accepted }, session.generatedAt);
  assert.equal(states.gateway.state, 'broken');
  assert.equal(states.gateway.reason, 'gateway_unconfirmed');
});

test('fresh position panels expose null-field and unmatched-desk problems in the summary', () => {
  const c = cell('fresh', null, [{ symbol: 'AAA', reasons: { marketValue: 'not_exact_yet', desk: 'desk_unmapped' } }]);
  const p = disclosureProblem([['Positions', c], ...rowProblems(c)]);
  assert.equal(p.tone, 'bad');
  assert.match(p.text, /AAA desk: unavailable/);
  assert.match(p.detail, /AAA Worth: not exact(?! yet)/);
  assert.deepEqual(rowProblems(cell('broken')), []);
});

test('missing Cash keeps the figure’s default reason in the whole account', () => {
  const ctx = context();
  for (const absent of [undefined, cell('not reported')]) {
    ctx.states.paperCash = absent;
    const cash = htmlDocument(A.subParts(ctx, null, { reason: 'missing' }).narrow).querySelector('[data-cash="acct.cash"]');
    assert.equal(cash.querySelector('b.muted').textContent, '—');
    assert.equal(cash.textContent.replace(/\s+/g, ' ').trim(), 'Cash — · no data received yet');
    assert.equal(cash.getAttribute('aria-label'), 'Cash no data received yet');
    assert.doesNotMatch(heroLeft(ctx), /data-cash=/, 'Cash is not a desk figure');
  }
});

test('unavailable money leads an old check-in without losing its neutral not-exact icon', () => {
  const ctx = context(), desk = ctx.feeds.data.value.desks[0];
  desk.heartbeatAt = new Date(Date.parse(ctx.now) - 120000).toISOString();
  ctx.states.history = cell('fresh', null, {});
  for (const reason of ['not_exact_yet', 'source_unavailable', 'not_exact_yet']) {
    for (const name of ['dayPnl', 'openPnl', 'totalPnl']) ctx.states[`desks.${desk.id}.${name}`] = cell('broken', reason);
    const doc = htmlDocument(compactDesk(ctx, desk.id));
    const summary = doc.querySelector('.disclosure-warning .summary-text');
    assert.match(summary.textContent, reason === 'not_exact_yet' ? /Today: not exact(?! yet)/ : /Today: unavailable · not reported by the broker/);
    assert.equal(doc.querySelector('.disclosure-warning use').getAttribute('href'), reason === 'not_exact_yet' ? '#i-info' : '#i-stop');
    assert.match(summary.getAttribute('title'), /Check-in: stale/);
  }
});

test('compact rows preserve exact signed money, state word, stale markers and the existing card target', () => {
  const ctx = context();
  ctx.states['desks.j.dayPnl'] = cell('stale', 'snapshot_stale', { amount: '-0.01', currency: 'EUR' });
  ctx.states['desks.j.totalPnl'] = cell('fresh', null, { amount: '12.34', currency: 'EUR' });
  ctx.states.history = cell('fresh', null, {});
  const doc = htmlDocument(compactDesk(ctx, 'j')), button = doc.querySelector('button');
  assert.equal(button.getAttribute('aria-controls'), 'detail-j');
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(doc.querySelector('[data-compact-value="dayPnl"] .bn').textContent, '−€0,01');
  assert.equal(doc.querySelector('[data-compact-value="totalPnl"] .bn').textContent, '+€12,34');
  assert.equal(doc.querySelectorAll('.compact-state').length, 1);
  assert.match(doc.querySelector('.compact-word').textContent, /Working|Sitting out|Stuck/);
  assert.match(doc.querySelector('.disclosure-warning').textContent, /stale · updates are late/);
  assert.match(doc.querySelector('.bn').getAttribute('class'), /loss/);
});

test('compact summaries expose stuck desks, blocked learning and old check-ins', () => {
  const ctx = context(), desk = ctx.feeds.data.value.desks[0];
  ctx.states.history = cell('fresh', null, {});
  desk.state = 'stuck'; desk.learning = { status: 'blocked' };
  desk.heartbeatAt = new Date(Date.parse(ctx.now) - 120000).toISOString();
  const doc = htmlDocument(compactDesk(ctx, desk.id));
  const detail = doc.querySelector('.summary-text').getAttribute('title');
  assert.match(detail, /Desk stuck/);
  assert.match(detail, /Learning blocked/);
  assert.match(detail, /Check-in: stale/);
});

test('untrusted desk names stay escaped and absent values stay dashes', () => {
  const ctx = context(); ctx.feeds.data.value.desks[0].label = '<img src=x>';
  delete ctx.states['desks.j.dayPnl'];
  const html = compactDesk(ctx, 'j');
  assert.ok(html.includes('&lt;img src=x&gt;'));
  assert.ok(!html.includes('<img'));
  assert.equal(htmlDocument(html).querySelector('[data-compact-value="dayPnl"] .bn').textContent, '—');
});

test('all phone sections default collapsed, toggle independently and remain expanded on desktop without storage', () => {
  const doc = htmlDocument(readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8'));
  const hero = htmlDocument(heroLeft(context()));
  const keys = ['account', 'chart', 'j', 'joe', 'joel', 'positions', 'kept'];
  const bodies = new Map(), controls = keys.map(key => {
    const body = { hidden: false }, attrs = { 'aria-controls': `test-${key}` };
    bodies.set(`test-${key}`, body);
    return { dataset: { deskDisclosure: key }, getAttribute: k => attrs[k], setAttribute: (k, v) => { attrs[k] = v; } };
  });
  assert.equal(doc.querySelectorAll('[data-desk-disclosure]').length, 3);
  assert.equal(hero.querySelector('[data-desk-disclosure]').dataset.deskDisclosure, 'account');
  const previous = globalThis.document;
  globalThis.document = { querySelectorAll: () => controls, querySelector: selector => hero.querySelector(selector), getElementById: id => bodies.get(id) };
  try {
    syncDeskDisclosures(true);
    assert.equal(hero.querySelector('.desk-scope').textContent, 'Desk figures never include the kept holdings. The whole account, with them, is just above.');
    assert.ok(controls.every(c => c.getAttribute('aria-expanded') === 'false'));
    assert.ok([...bodies.values()].every(b => b.hidden));
    toggleDeskDisclosure('j'); syncDeskDisclosures(true);
    assert.equal(controls[2].getAttribute('aria-expanded'), 'true');
    assert.ok(!bodies.get('test-j').hidden && bodies.get('test-joe').hidden);
    syncDeskDisclosures(false);
    assert.equal(hero.querySelector('.desk-scope').textContent, 'Desk figures never include the kept holdings. The whole account, with them, is at the top.');
    assert.ok([...bodies.values()].every(b => !b.hidden));
    syncDeskDisclosures(true);
    assert.ok(!bodies.get('test-j').hidden && bodies.get('test-account').hidden);
    toggleDeskDisclosure('j'); syncDeskDisclosures(true);
    assert.ok([...bodies.values()].every(b => b.hidden));
  } finally { globalThis.document = previous; }
});

test('native disclosure clicks use the real tooltip API and toggle the matching body without losing focus', async t => {
  const { initTips } = await builders('ui.js', []);
  const app = readFileSync(new URL('../public/joe/app.js', import.meta.url), 'utf8');
  const click = app.match(/  document.addEventListener\('click', e => \{[\s\S]*?^  \}\);/m)?.[0];
  assert.ok(click, 'exercise the production click handler');
  const body = {}, tip = { parentElement: body, classList: { remove() {} } };
  const control = { dataset: { deskDisclosure: 'j' }, attributes: { 'aria-controls': 'detail-j' },
    getAttribute(key) { return this.attributes[key]; }, setAttribute(key, value) { this.attributes[key] = value; },
  };
  const detail = { hidden: false };
  const doc = { body, activeElement: control, addEventListener() {},
    querySelector: selector => selector === '#tip' ? tip : null,
    querySelectorAll: () => [control], getElementById: () => detail,
  };
  for (const [key, value] of Object.entries({ document: doc, addEventListener() {} })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; });
  }
  const tips = initTips(), listeners = [];
  let renders = 0;
  runInNewContext(click, { document: { addEventListener: (_name, fn) => listeners.push(fn) }, tips, toggleDeskDisclosure,
    render: () => { renders++; syncDeskDisclosures(true); } });
  syncDeskDisclosures(true);
  for (const open of [true, false]) {
    // Enter, Space and pointer activation all dispatch this native click path.
    listeners[0]({ target: { closest: selector => selector === '[data-desk-disclosure]' ? control : null } });
    assert.equal(control.getAttribute('aria-expanded'), String(open));
    assert.equal(detail.hidden, !open);
    assert.equal(doc.activeElement, control);
  }
  assert.equal(renders, 2);
});

test('real patches retain disclosure visibility and pin/focus on a rebuilt visible Account term', async t => {
  const { initTips, patch } = await builders('ui.js', []);
  const doc = htmlDocument('<div id="heroL"></div>'), root = doc.querySelector('#heroL');
  const listeners = new Map(), classes = new Set(), measuredVisibility = [];
  const emit = (type, target) => {
    for (const fn of listeners.get(type) ?? []) fn({ target, preventDefault() {}, stopImmediatePropagation() {} });
  };
  const body = { append(el) { el.parentElement = body; } };
  const tip = { style: {}, parentElement: body, offsetWidth: 200, offsetHeight: 80,
    classList: { add(...names) { names.forEach(n => classes.add(n)); }, remove(...names) { names.forEach(n => classes.delete(n)); },
      toggle(name, yes) { if (yes) classes.add(name); else classes.delete(name); } } };
  const nativeQuery = doc.querySelector.bind(doc);
  Object.assign(doc, { body, getElementById: id => nativeQuery(`#${id}`),
    querySelector: selector => selector === '#tip' ? tip : nativeQuery(selector === '#heroL .say > span' ? '#heroL .say span' : selector),
    addEventListener(type, fn) { listeners.set(type, [...listeners.get(type) ?? [], fn]); },
  });
  // Add the small native DOM surface used by patch/initTips to parsed markup.
  // Geometry is a fixed test input; browser CI owns actual pixels and scrolling.
  const decorate = node => {
    node.hidden = node.getAttribute('hidden') !== null;
    node.hasAttribute = key => node.getAttribute(key) !== null;
    node.removeAttribute = key => { delete node.attributes[key]; };
    node.contains = other => node === other || node.children.some(child => typeof child !== 'string' && child.contains(other));
    const closest = node.closest.bind(node);
    node.closest = selector => selector.includes(',') ? selector.split(',').map(s => closest(s.trim())).find(Boolean) ?? null : closest(selector);
    node.getBoundingClientRect = () => {
      measuredVisibility.push(doc.getElementById('accountDetail')?.hidden);
      return { left: 50, right: 100, top: 80, bottom: 100 };
    };
    node.focus = () => { if (doc.activeElement !== node) { doc.activeElement = node; emit('focus', node); } };
    for (const child of node.children) if (typeof child !== 'string') decorate(child);
  };
  const html = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(root), 'innerHTML');
  Object.defineProperty(root, 'innerHTML', {
    get() { return html.get.call(root); },
    set(value) { html.set.call(root, value); decorate(root); },
  });
  for (const [key, value] of Object.entries({ document: doc, CSS: { escape: value => value }, innerWidth: 390, innerHeight: 844,
    requestAnimationFrame() {},
    addEventListener: (type, fn) => doc.addEventListener(type, fn) })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; });
  }
  const tips = initTips(), ctx = context();
  patch(root, heroLeft(ctx)); syncDeskDisclosures(true);
  t.after(() => { if (!doc.getElementById('accountDetail').hidden) toggleDeskDisclosure('account'); });
  // A closed body must remain closed before the primary term is measured.
  // Then the same handoff must work for a visible term inside the open body.
  for (const open of [false, true]) {
    if (open) { toggleDeskDisclosure('account'); syncDeskDisclosures(true); }
    const old = doc.querySelector(open ? '#accountDetail .term' : '.hero-primary .term');
    old.focus(); emit('click', old);
    assert.ok(classes.has('pinned'));
    measuredVisibility.length = 0;
    ctx.states['today.dayPnl'] = cell('fresh', null, { amount: open ? '2' : '1', currency: 'EUR' });
    assert.ok(patch(root, heroLeft(ctx)));
    const again = doc.activeElement;
    assert.notEqual(again, old);
    assert.ok(!root.contains(old) && root.contains(again));
    assert.equal(again.dataset.term, old.dataset.term);
    assert.equal(Boolean(again.closest('#accountDetail')), open);
    assert.equal(doc.getElementById('accountDetail').hidden, !open);
    assert.deepEqual(measuredVisibility, [!open], 'tip geometry must see the restored disclosure layout');
    assert.ok(classes.has('on') && classes.has('pinned'), 'focus handoff must not unpin the explanation');
    assert.equal(again.getAttribute('aria-expanded'), 'true');
    assert.equal(again.getAttribute('aria-describedby'), 'tip');
    assert.equal(tip.style.left, '50px');
    assert.equal(tip.style.top, '108px');
    emit('scroll', doc);
    assert.ok(classes.has('pinned'), 'an unchanged rebuilt anchor survives the scroll check');
    tips.hide();
  }
});

test('an expanded, measured session line plots observed points on the first render and names its last one', async t => {
  const { drawHeroChart } = await builders('desk.js', ['drawHeroChart']);
  const ctx = context();
  const doc = htmlDocument('<div id="heroChart"><div class="ctip"></div></div><div id="sessAxis"></div>');
  const chart = doc.querySelector('#heroChart');
  for (const [key, value] of Object.entries({ document: doc, matchMedia: () => ({ matches: true }) })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; });
  }
  // Two observed points inside the open session (synthetic values).
  const { toColumns } = await import('../public/joe/history-model.js');
  const point = (t, amount) => ({ t, totals: { dayPnl: { amount, currency: 'EUR' } } });
  const history = { columns: toColumns([point('2026-10-14T14:00:00.000Z', '-1'), point('2026-10-14T17:30:00.000Z', '2')]), seq: 2 };
  assert.equal(drawHeroChart(ctx, history), true, 'a line exists');
  assert.equal(doc.querySelectorAll('svg').length, 0, 'a collapsed box cannot be measured or cached as drawn');
  chart.clientWidth = 322; chart.clientHeight = 28;
  drawHeroChart(ctx, history);
  assert.equal(doc.querySelectorAll('svg').length, 1);
  assert.equal(chart.hidden, false);
  assert.equal(doc.querySelector('svg').getAttribute('data-zero'), '1', 'a result line includes zero');
  assert.equal(doc.querySelector('#sessAxis .sl-v').textContent, '+€\u00a02,00 at 19:30', 'the last observed point, with its time; never called now');
  assert.equal(doc.querySelector('#sessAxis .sl-v').getAttribute('class'), 'sl-v gain');
  assert.deepEqual(doc.querySelectorAll('#sessAxis span').map(s => s.textContent), ['15:30', '+€\u00a02,00 at 19:30', '22:00']);
});

// JOED-148 P0-6: no empty chart box. Without a line the box is hidden and
// holds nothing; the market block already says when the session runs.
test('Today’s chart renders only with a line: no clock, a day without a session, before the open and no points leave no box', async t => {
  const { drawHeroChart } = await builders('desk.js', ['drawHeroChart']);
  const { toColumns } = await import('../public/joe/history-model.js');
  const doc = htmlDocument('<div id="heroChart"><div class="ctip"></div></div>'), chart = doc.querySelector('#heroChart');
  // Reduced motion: the synthetic DOM has no path geometry for the draw-in.
  for (const [key, value] of Object.entries({ document: doc, matchMedia: query => ({ matches: query.includes('reduced-motion') }) })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; });
  }
  chart.clientWidth = 600; chart.clientHeight = 28;
  const point = (t, amount) => ({ t, totals: { dayPnl: { amount, currency: 'EUR' } } });
  // Tuesday's whole session and Wednesday's first hours, as History holds them at 17:42 New York time.
  const session = { columns: toColumns([point('2026-10-13T15:00:00.000Z', '3'), point('2026-10-13T19:00:00.000Z', '4'),
    point('2026-10-14T14:00:00.000Z', '-1'), point('2026-10-14T17:30:00.000Z', '2')]), seq: 4 };
  const tuesday = { columns: toColumns([point('2026-10-13T15:00:00.000Z', '3'), point('2026-10-13T19:00:00.000Z', '4')]), seq: 2 };
  const ctx = now => ({ ...context(), now });
  // Wed 14 Oct: during the session the line draws; a later redraw after the line vanishes removes the box.
  assert.equal(drawHeroChart(ctx('2026-10-14T17:42:22.000Z'), session), true);
  assert.equal(chart.hidden, false);
  assert.equal(chart.querySelectorAll(':scope > svg').length, 1);
  assert.equal(drawHeroChart(ctx('2026-10-14T22:00:00.000Z'), session), true, 'after the close the session keeps its line');
  for (const [why, view, history] of [
    ['no clock', { ...context(), now: null }, session],
    ['before the open', ctx('2026-10-14T12:00:00.000Z'), tuesday],
    ['a weekend day', ctx('2026-10-17T15:00:00.000Z'), session],
    ['no result points', ctx('2026-10-14T17:42:22.000Z'), { columns: toColumns([]), seq: 0 }],
    ['no history', ctx('2026-10-14T17:42:22.000Z'), null],
  ]) {
    assert.equal(drawHeroChart(view, history), false, why);
    assert.equal(chart.hidden, true, `${why}: the box takes no space`);
    assert.equal(chart.querySelectorAll(':scope > svg').length, 0, `${why}: no empty chart text`);
    assert.equal(drawHeroChart(ctx('2026-10-14T17:42:22.000Z'), session), true, `${why}: the line returns`);
    assert.equal(chart.hidden, false);
  }
  // The static page starts without the box, so a phase without a line never shows one.
  const page = htmlDocument(readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8'));
  assert.notEqual(page.querySelector('#heroChart').getAttribute('hidden'), null);
  assert.equal(page.querySelector('#chartTitle').textContent, 'New York market');
  // JOED-153 M3: the line's room exists only in the session and after the close.
  assert.ok(page.querySelector('#sessSlot #heroChart'), 'the chart sits in its reserved slot');
  const css = readFileSync(new URL('../public/joe/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.sess-slot \{ display: none; \}/);
  assert.match(css, /#deskHero\[data-phase="live"\] \.sess-slot, #deskHero\[data-phase="closed"\] \.sess-slot \{ display: block; height: 46px;/);
});

// JOED-205: the phone market section's state is its own line, never glued to
// the title ("New York marketOpen"), and its text keeps a separator.
test('JOED-205: the phone market title puts its state on a separate, separated line', async () => {
  const { marketBlock, marketTitle } = await import('../public/joe/desk.js');
  for (const [now, expected] of [
    ['2026-10-14T17:42:31.000Z', /^Open · closes 22:00 · 2\sh\s17\smin left$/],
    ['2026-10-17T15:00:00.000Z', /^Closed for the weekend · next Mon\s19\sOct, 15:30$/],
    [null, /^Time not known$/],
  ]) {
    const { summary } = marketBlock(now);
    assert.match(summary, expected, `${now}: the market summary`);
    const doc = htmlDocument(`<span id="chartTitle">${marketTitle(summary)}</span>`), title = doc.querySelector('#chartTitle');
    assert.equal(title.textContent, `New York market · ${summary}`, `${now}: the text and accessible name keep a separator`);
    assert.doesNotMatch(title.textContent, /market[A-Z]/);
    const sub = doc.querySelector('#chartTitle > .dis-sub');
    assert.equal(sub.querySelector('.vh').textContent, ' · ', 'the separator is visually hidden; the line break separates on screen');
    assert.equal(sub.textContent, ` · ${summary}`);
  }
  assert.equal(htmlDocument(`<span id="t">${marketTitle('<b>x</b>')}</span>`).querySelector('#t b'), null, 'the summary is escaped');
  const desk = readFileSync(new URL('../public/joe/desk.js', import.meta.url), 'utf8');
  assert.match(desk, /patch\(\$\('#chartTitle'\), marketTitle\(market\.summary\)\);/, 'the Desk renders the title through marketTitle');
  // The phone block (≤ 480 px, the only width with the disclosure) gives the state a quiet line of its own.
  const css = readFileSync(new URL('../public/joe/app.css', import.meta.url), 'utf8');
  const phone = css.slice(css.indexOf('/* JOED-79: wrappers keep the existing grid/flex items above 480 px. */'));
  const rule = phone.match(/\n  #chartTitle \.dis-sub \{ ([^}]*) \}/);
  assert.ok(rule && phone.indexOf('@media (max-width: 480px) {') < rule.index, 'the rule sits in the phone block');
  assert.match(rule[1], /display: block;/);
  assert.match(rule[1], /font-weight: 400;/);
  assert.match(rule[1], /color: var\(--ink-2\);/);
  // Signed out, the last-known mark still follows the state.
  assert.match(css, /#app\[data-last-known\] #chartTitle \.dis-sub::after,/);
});
