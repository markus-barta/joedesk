import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { validateContract, CONTRACTS, REASONS } from '../contracts/index.mjs';
import { acceptSnapshot } from '../contracts/accept.mjs';
import { panelStates } from '../contracts/panel-state.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { createReadModel } from '../server/read-model.mjs';
import { atomicWrite } from '../server/storage.mjs';
import { boardStoreFactory } from './board-http-fixture.mjs';
import { cashSessionSnapshot, switchSetSnapshot } from '../scripts/browser/settings-fixtures.mjs';
import { heroWordingFixtures, nextDeskFixture } from '../scripts/browser/hero-wording-fixtures.mjs';
import { scenario, NOW, at, advance } from '../scripts/browser/board.mjs';
import { deskRankingSnapshot, mixedHeaderOk, mixedDesksOk, DETAIL_MONEY_SELECTOR } from '../scripts/browser/phase-b.mjs';
// Run the shared browser probes against their offline fixtures in CI.
import './browser-phase-b-speed.mjs';
import './browser-desk-sessions-speed.mjs';
import './browser-p3-helpers-speed.mjs';
import './browser-history-starts.mjs';
import './browser-audit-scans.mjs';
const { brokenJourneyTotalsOk } = await import('../scripts/browser/desk-checks.mjs');
const { heroLeft, positionsHtml, keptHtml, positionSectionReason, cellView, compactDesk, headerHealth, healthPop } = await import('../public/joe/desk.js');
const { deskCard } = await builders('desk.js', ['deskCard']);
const { todayPercent, sincePercent, rankDesks } = await import('../public/joe/performance.js');
const { cellReason, boardHealthPresentation } = await import('../public/joe/health.js');
const { boardStates, NOT_EXACT_REASONS } = await import('../public/joe/board-state.js');

const read = name => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url)));
const { exact, mixed } = read('phase-b');
const temporary = boardStoreFactory('joed-phase-b-');
const fields = ['equity', 'dayPnl', 'openPnl', 'totalPnl'];
const ingress = value => { const data = structuredClone(value); delete data.receivedAt; return data; };
const release33Store = file => {
  const stored = JSON.parse(readFileSync(file));
  for (const [name, cell] of Object.entries(stored.cells)) stored.cells[name] = {
    value: cell.value, valueReceivedAt: cell.valueReceivedAt,
  };
  writeFileSync(file, JSON.stringify(stored));
  return stored;
};
const context = data => {
  const feeds = { data: { value: data } }, now = data.receivedAt;
  return { feeds, now, states: panelStates(feeds, now) };
};

test('JOED-163: Phase B measures all nine detail amounts through mixed and recovered Results links', () => {
  for (const data of [mixed, exact]) {
    const ctx = context(data), cards = htmlDocument(['j', 'joe', 'joel'].map(id => deskCard(ctx, id)).join(''));
    const amounts = cards.querySelectorAll(DETAIL_MONEY_SELECTOR);
    assert.equal(amounts.length, 9, 'the browser geometry/containment selector includes linked amounts and dashes');
    assert.ok(amounts.some(el => el.parentElement.tagName === 'a'), 'real Results-linked amounts');
    assert.equal(amounts.some(el => el.textContent === '—'), data === mixed, 'the mixed view also has direct dashes');
  }
});
const rejects = (data, path, rule) => {
  const result = validateContract('data', data);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(e => e.path === path && e.rule === rule), JSON.stringify(result.errors));
};

for (const reason of NOT_EXACT_REASONS) test(`JOED-103: ${reason} equity keeps the rendered header green with a not-exact Details line`, () => {
  const data = structuredClone(exact);
  data.desks[0].money.equity = null;
  data.desks[0].money.reasons = { equity: reason };
  const ctx = context(data);
  ctx.states = boardStates(ctx.feeds, ctx.now);
  const health = boardHealthPresentation(ctx.states, ctx.feeds, ctx.now);
  assert.equal(health.tone, 'green');
  assert.match(headerHealth(ctx, health).html, /tone-ok/);
  const details = healthPop(ctx, health);
  assert.match(details, /Desk values are not exact(?! yet)/);
  assert.doesNotMatch(details, /money is unavailable/);
});

test('JOED-103: the shipped mixed Phase B snapshot is not red; unexplained missing equity is still red', () => {
  const ctx = context(mixed);
  ctx.states = boardStates(ctx.feeds, ctx.now);
  const health = boardHealthPresentation(ctx.states, ctx.feeds, ctx.now);
  // Amy's A3: the not-exact Today no longer warns; J's not-exact open result
  // keeps the existing regular-hours open-result warning.
  assert.equal(health.tone, 'yellow', 'the regular-hours open-result warning remains');
  assert.equal(health.reason, 'open_unavailable_rth');
  // Details states the not-exact Today once, in its "Today’s result" row.
  const details = htmlDocument(healthPop(ctx, health)), rows = details.querySelectorAll('dt').map(dt => dt.textContent);
  assert.equal(details.querySelectorAll('dd')[rows.indexOf('Today’s result')].textContent,
    'Exact for Joel; not exact for J · desk ledger not reconciled; not exact for Joe · start-of-day value missing');
  assert.doesNotMatch(details.textContent, /Today: not exact/);
  assert.match(headerHealth(ctx, health).html, /tone-warn/);
  assert.match(healthPop(ctx, health), /Desk values are not exact(?! yet)/);
  const fault = context(exact);
  fault.states['desks.j.equity'] = { state: 'broken', value: null, reason: null };
  const red = boardHealthPresentation(fault.states, fault.feeds, fault.now);
  assert.equal(red.tone, 'red');
  assert.match(headerHealth(fault, red).html, /tone-bad/);
});

test('JOED-105: the browser refresh changes the real ranking while J’s term and phone row markup stay stable', () => {
  const dataDir = temporary();
  let now = exact.generatedAt;
  const model = createReadModel({ dataDir, clock: () => now, write: () => {} });
  const data = ingress(exact);
  assert.equal(model.accept(data).status, 200);
  const view = () => {
    const v = model.view();
    return { feeds: v.feeds, now, states: boardStates(v.feeds, now, v.panels) };
  };
  const before = view();
  const order = ['j', 'joel', 'joe'];
  assert.deepEqual(rankDesks(before.states, order), order);
  const next = deskRankingSnapshot(data);
  now = next.generatedAt;
  assert.equal(model.accept(next).status, 200);
  const after = view();
  assert.deepEqual(rankDesks(after.states, order), ['joe', 'j', 'joel']);
  assert.equal(deskCard(after, 'j'), deskCard(before, 'j'));
  assert.equal(compactDesk(after, 'j'), compactDesk(before, 'j'));
});

test('JOED-97 M1: replay the browser journey through the read model before asserting its Today wording', () => {
  const dataDir = temporary();
  let now = NOW;
  const model = createReadModel({ dataDir, clock: () => now, write: () => {} });
  const base = scenario(NOW).snapshot;
  assert.equal(model.accept(base).status, 200);
  const B = advance(base, at(NOW, 80), base.seq + 1);
  B.pnlSources.day.status = 'unavailable';
  for (const bag of [B.totals, ...B.desks.map(d => d.money)]) { bag.dayPnl = null; bag.reasons = { dayPnl: 'baseline_pending' }; }
  now = at(NOW, 80); assert.equal(model.accept(B).status, 200);
  const C = advance(B, at(NOW, 110), base.seq + 2);
  C.pnlSources.open.status = 'unavailable';
  for (const bag of [C.totals, ...C.desks.map(d => d.money)]) { bag.openPnl = null; bag.reasons = { dayPnl: 'baseline_pending', openPnl: 'open_pnl_unavailable' }; }
  C.desks[0].money.totalPnl = null; C.desks[0].money.reasons.totalPnl = 'retained_values';
  C.totals.totalPnl = null; C.totals.reasons.totalPnl = 'family_projection_unavailable';
  now = at(NOW, 110); assert.equal(model.accept(C).status, 200);
  now = at(NOW, 115);
  const view = model.view(), states = boardStates(view.feeds, now, view.panels), ctx = { feeds: view.feeds, now, states };
  const journey = readFileSync(new URL('../scripts/browser-p3.mjs', import.meta.url), 'utf8');
  const todayPattern = new RegExp(journey.match(/const today = \/(.+)\/, open = /)[1]);
  for (const id of ['j', 'joe', 'joel']) {
    const card = htmlDocument(deskCard(ctx, id));
    const lines = card.querySelectorAll('.card-status .st');
    const text = card.querySelector('.card-status').textContent;
    assert.ok(text.startsWith('Today: not exact · waiting on the start-of-day value'), text);
    assert.equal(states[`desks.${id}.dayPnl`].value, null);
    assert.equal(states[`desks.${id}.openPnl`].retained, true);
    assert.ok(todayPattern.test(lines[0].textContent), text);
  }
  const hero = htmlDocument(heroLeft(ctx));
  const cells = Object.fromEntries(hero.querySelectorAll('[data-cell]').map(c => [c.dataset.cell, { state: c.dataset.state, cap: (c.querySelector('.account-caption')?.children[0] ?? c.querySelector('.c')).textContent }]));
  const ui = { cells, say: hero.querySelector('.say').textContent, account: { state: states.paperAccount.state, line: null } };
  assert.equal(brokenJourneyTotalsOk(ui), true, JSON.stringify(ui));
  for (const [key, value] of [['hero.open', 'Unavailable · open result not available'], ['hero.since', 'Unavailable'], ['hero.day', 'Not exact']]) {
    const wrong = structuredClone(ui); wrong.cells[key].cap = value;
    assert.equal(brokenJourneyTotalsOk(wrong), false, `${key}: preserve the exact local state and reason`);
  }
  assert.equal(brokenJourneyTotalsOk({ ...ui, say: 'No desk has an exact result for today: waiting on the start-of-day value.' }), false, 'Today must not repeat its caption’s reason');
});

test('JOED-97 L2: first load of a release-33 store drops kept day/equity once, including behind a later outage', () => {
  const dataDir = temporary();
  let now = exact.receivedAt;
  let model = createReadModel({ dataDir, clock: () => now });
  assert.equal(model.accept(ingress(exact)).status, 200);
  const outage = ingress(exact); outage.seq++;
  now = outage.generatedAt = outage.safety.gateway.checkedAt = at(exact.receivedAt, 600);
  for (const bag of [outage.totals, ...outage.desks.map(d => d.money)]) for (const field of fields) {
    bag[field] = null; (bag.reasons ??= {})[field] = 'source_unavailable';
  }
  for (const sources of [outage.pnlSources, ...outage.desks.map(d => d.pnlSources)]) for (const source of Object.values(sources)) {
    Object.assign(source, { status: 'unavailable', method: null, observedAt: null, reason: 'source_unavailable' });
  }
  assert.equal(model.accept(outage).status, 200);
  // The release-33 shape has no provenance for distinguishing uncertain values.
  const file = join(dataDir, 'data-state.json'), stored = release33Store(file);
  model = createReadModel({ dataDir, clock: () => now });
  const cleared = Object.keys(stored.cells).filter(name => /\.(?:dayPnl|equity)$/.test(name));
  const initial = model.panels();
  for (const name of cleared) assert.equal(initial[name].value, null, name);
  assert.notEqual(initial['desks.j.openPnl'].value, null, 'unrelated last-good survives upgrade');
  assert.notEqual(initial.paperAccount.value, null, 'account observation survives upgrade');
  const upgradedBytes = readFileSync(file, 'utf8'), upgraded = JSON.parse(upgradedBytes);
  assert.deepEqual(upgraded.feed, stored.feed, 'sequence and accepted snapshot are unchanged');
  for (const name of cleared) assert.equal(upgraded.cells[name].value, null, 'cleanup is persisted before another snapshot');
  model = createReadModel({ dataDir, clock: () => now });
  assert.equal(readFileSync(file, 'utf8'), upgradedBytes, 'second startup does not repeat the upgrade');
  const restarted = model.panels();
  for (const name of cleared) assert.equal(restarted[name].value, null, 'restart cannot recover the old cells');
  now = outage.generatedAt = outage.safety.gateway.checkedAt = at(exact.receivedAt, 1200); outage.seq++;
  assert.equal(model.accept(outage).status, 200);
  model = createReadModel({ dataDir, clock: () => now });
  const retained = model.panels();
  for (const name of cleared) assert.equal(retained[name].value, null, 'cleanup survives subsequent retention and restart');
  const recovery = ingress(exact); recovery.seq = outage.seq + 1;
  now = recovery.generatedAt = recovery.safety.gateway.checkedAt = at(exact.receivedAt, 1230);
  assert.equal(model.accept(recovery).status, 200);
  now = outage.generatedAt = outage.safety.gateway.checkedAt = at(exact.receivedAt, 1260); outage.seq = recovery.seq + 1;
  assert.equal(model.accept(outage).status, 200);
  const recoveredBytes = readFileSync(file, 'utf8');
  model = createReadModel({ dataDir, clock: () => now });
  assert.equal(readFileSync(file, 'utf8'), recoveredBytes, 'release-34 provenance prevents another cleanup');
  const recovered = model.panels();
  for (const name of cleared) assert.notEqual(recovered[name].value, null, 'new exact values retain normally after upgrade');
});

test('JOED-97: upgrade failures start from identical release-33 files', async t => {
  const seed = temporary();
  let now = exact.receivedAt;
  const model = createReadModel({ dataDir: seed, clock: () => now });
  assert.equal(model.accept(ingress(exact)).status, 200);
  const outage = ingress(exact); outage.seq++;
  now = outage.generatedAt = outage.safety.gateway.checkedAt = at(now, 20);
  for (const bag of [outage.totals, ...outage.desks.map(d => d.money)]) {
    bag.dayPnl = bag.equity = null;
    bag.reasons = { dayPnl: 'source_unavailable', equity: 'source_unavailable' };
  }
  for (const sources of [outage.pnlSources, ...outage.desks.map(d => d.pnlSources)]) {
    Object.assign(sources.day, { status: 'unavailable', method: null, observedAt: null, reason: 'source_unavailable' });
  }
  assert.equal(model.accept(outage).status, 200);
  const legacy = release33Store(join(seed, 'data-state.json'));
  for (const committed of [false, true]) for (const code of ['ENOSPC', 'EACCES', undefined, null]) {
    await t.test(`JOED-97 fix3 L1: upgrade write failure (committed=${committed}, code=${code}) keeps the cleaned store and accepts snapshots`,
      t => checkUpgradeFailure(t, seed, legacy, committed, code));
  }
});

function checkUpgradeFailure(t, seed, legacy, committed, code) {
  // Copy every store, including history, before injecting a real write failure.
  const dataDir = temporary();
  cpSync(seed, dataDir, { recursive: true });
  const file = join(dataDir, 'data-state.json'), outage = ingress(legacy.feed.value);
  let now = legacy.feed.value.receivedAt;
  const dropped = Object.keys(legacy.cells).filter(name => /\.(?:dayPnl|equity)$/.test(name));
  for (const name of dropped) assert.notEqual(legacy.cells[name].value, null, 'fixture has an older last-good');
  const logs = [], logger = t.mock.method(console, 'error', (...args) => logs.push(args));
  let writes = 0;
  const model = createReadModel({ dataDir, clock: () => now, write: (...args) => {
    if (++writes === 1) {
      if (committed) atomicWrite(...args);
      if (code === null) throw null; // even a non-Error failure stays best effort
      throw Object.assign(new Error('private write detail must not be logged'), { committed, code });
    }
    return atomicWrite(...args);
  } });
  logger.mock.restore();
  assert.deepEqual(logs, [['read-model: upgrade_write_failed', code ?? 'unknown']], 'one value-free diagnostic with the error code, never the message or path');
  const loaded = model.view();
  assert.deepEqual(model.panels(), loaded.panels);
  assert.deepEqual(loaded.feeds.data.value, legacy.feed.value, 'valid snapshot stays loaded');
  assert.equal(loaded.feeds.data.reason, null);
  for (const name of dropped) assert.equal(loaded.panels[name].value, null, 'cleaned memory survives the failure');
  assert.deepEqual(loaded.panels['desks.j.openPnl'].value, legacy.cells['desks.j.openPnl'].value);
  now = outage.generatedAt = outage.safety.gateway.checkedAt = at(now, 20); outage.seq++;
  assert.equal(model.accept(outage).status, 200, 'upgrade failure does not block acceptance');
  const persisted = JSON.parse(readFileSync(file));
  for (const name of dropped) assert.equal(persisted.cells[name].value, null, 'next acceptance persists the cleaned cells');
  const restarted = createReadModel({ dataDir, clock: () => now });
  assert.equal(restarted.view().feeds.data.value.seq, outage.seq);
  const panels = restarted.panels();
  for (const name of dropped) assert.equal(panels[name].value, null, 'dropped cells stay gone after restart');
}

test('JOED-97 fix3 L2: legacy cleanup uses receipt identity independently of clock and gateway progress', () => {
  const dataDir = temporary();
  let now = exact.receivedAt;
  const model = createReadModel({ dataDir, clock: () => now });
  assert.equal(model.accept(ingress(exact)).status, 200);
  const skewed = ingress(exact); skewed.seq++;
  skewed.generatedAt = at(now, 1); // advancing producer, frozen gateway check
  now = at(now, 61);
  assert.equal(model.accept(skewed).status, 200);
  const today = model.panels()['today.dayPnl'];
  assert.equal(today.reason, 'gateway_unconfirmed');
  assert.equal(today.valueReceivedAt, exact.receivedAt);
  const file = join(dataDir, 'data-state.json'), legacy = release33Store(file);
  // A current observation must survive even if the boot clock is regressed
  // or a session problem would make the live selector call it retained.
  const current = 'desks.j.equity';
  legacy.cells[current].valueReceivedAt = legacy.feed.value.receivedAt;
  const bytes = JSON.stringify(legacy);
  for (const bootTime of [exact.receivedAt, now, at(now, 3600)]) {
    writeFileSync(file, bytes);
    let clockCalls = 0;
    createReadModel({ dataDir, clock: () => { clockCalls++; return bootTime; } });
    assert.equal(clockCalls, 0, 'startup cleanup never consults the clock');
    const upgraded = JSON.parse(readFileSync(file));
    assert.deepEqual(upgraded.feed, legacy.feed);
    assert.deepEqual(upgraded.gatewayProgress, legacy.gatewayProgress);
    assert.deepEqual(upgraded.cells[current], legacy.cells[current], 'current receipt survives');
    for (const name of Object.keys(legacy.cells).filter(name => /\.(?:dayPnl|equity)$/.test(name) && name !== current)) {
      assert.equal(upgraded.cells[name].value, null, name);
      assert.equal(upgraded.cells[name].valueReceivedAt, null, name);
    }
    assert.deepEqual(upgraded.cells['desks.j.openPnl'], legacy.cells['desks.j.openPnl'], 'unrelated last-good survives');
  }
});

test('JOED-97 fix3 L2: upgrading a current legacy Today estimate preserves its source, date and next-outage mark', () => {
  const dataDir = temporary();
  const fixture = read('failures/b-session-open-estimate');
  let now = at(fixture.receivedAt, 5);
  let model = createReadModel({ dataDir, clock: () => now });
  assert.equal(model.accept(fixture.payload).status, 200);
  const file = join(dataDir, 'data-state.json'), legacy = release33Store(file);
  model = createReadModel({ dataDir, clock: () => now });
  const upgraded = JSON.parse(readFileSync(file));
  for (const name of Object.keys(upgraded.cells).filter(name => name.endsWith('.dayPnl'))) {
    assert.deepEqual(upgraded.cells[name].value, legacy.cells[name].value);
    assert.equal(upgraded.cells[name].valueReceivedAt, now);
    assert.equal(upgraded.cells[name].valueObservedAt, fixture.payload.pnlSources.day.observedAt);
    assert.deepEqual(upgraded.cells[name].valueSource, fixture.payload.pnlSources.day);
  }
  const outage = structuredClone(fixture.payload); outage.seq++;
  now = outage.generatedAt = outage.safety.gateway.checkedAt = at(now, 20);
  for (const bag of [outage.totals, ...outage.desks.map(d => d.money)]) {
    bag.dayPnl = null; (bag.reasons ??= {}).dayPnl = 'source_unavailable';
  }
  Object.assign(outage.pnlSources.day, { status: 'unavailable', observedAt: null, reason: 'source_unavailable' });
  assert.equal(model.accept(outage).status, 200);
  model = createReadModel({ dataDir, clock: () => now });
  const view = model.view(), ctx = { feeds: view.feeds, now, states: boardStates(view.feeds, now, view.panels) };
  for (const id of ['j', 'joe', 'joel']) {
    const cell = ctx.states[`desks.${id}.dayPnl`];
    assert.equal(cell.retained, true);
    assert.equal(cell.valueObservedAt, fixture.payload.pnlSources.day.observedAt);
    assert.deepEqual(cell.valueSource, fixture.payload.pnlSources.day);
    for (const html of [deskCard(ctx, id), compactDesk(ctx, id)]) {
      assert.equal(htmlDocument(html).querySelectorAll('.estimate-mark').length, 1);
    }
  }
});

test('JOED-97 L4: retained estimates keep their original source and mark through outage and restart, until expiry or exact recovery', () => {
  const dataDir = temporary();
  const fixture = read('failures/b-session-open-estimate');
  let now = fixture.receivedAt;
  let model = createReadModel({ dataDir, clock: () => now });
  assert.equal(model.accept(fixture.payload).status, 200);
  const outage = structuredClone(fixture.payload); outage.seq++;
  now = outage.generatedAt = outage.safety.gateway.checkedAt = at(fixture.receivedAt, 20);
  for (const bag of [outage.totals, ...outage.desks.map(d => d.money)]) {
    bag.dayPnl = null; (bag.reasons ??= {}).dayPnl = 'source_unavailable';
  }
  Object.assign(outage.pnlSources.day, { status: 'unavailable', observedAt: null, reason: 'source_unavailable' });
  assert.equal(model.accept(outage).status, 200);
  model = createReadModel({ dataDir, clock: () => now });
  const render = () => {
    const view = model.view();
    return { feeds: view.feeds, now, states: boardStates(view.feeds, now, view.panels) };
  };
  const ctx = render();
  for (const id of ['j', 'joe', 'joel']) {
    assert.equal(ctx.states[`desks.${id}.dayPnl`].retained, true);
    assert.deepEqual(ctx.states[`desks.${id}.dayPnl`].valueSource, fixture.payload.pnlSources.day);
    for (const html of [deskCard(ctx, id), compactDesk(ctx, id)]) assert.equal(htmlDocument(html).querySelectorAll('.estimate-mark').length, 1);
  }
  now = at(fixture.receivedAt, 3600);
  assert.equal(htmlDocument(compactDesk(render(), 'j')).querySelectorAll('.estimate-mark').length, 0, 'expired estimate is a dash');
  const recovery = ingress(exact); recovery.seq = outage.seq + 1;
  recovery.generatedAt = recovery.safety.gateway.checkedAt = now;
  assert.equal(model.accept(recovery).status, 200);
  const recovered = render();
  assert.equal(htmlDocument(compactDesk(recovered, 'j')).querySelectorAll('.estimate-mark').length, 0, 'exact recovery clears the mark');
  assert.notEqual(recovered.states['desks.j.dayPnl'].value, null);
});

for (const reason of NOT_EXACT_REASONS) test(`JOED-98 ${reason}: uncertain observations clear durable last-good, with and without an older exact value`, () => {
  const dataDir = temporary();
  let now = exact.receivedAt, seq = exact.seq;
  let model = createReadModel({ dataDir, clock: () => now });
  const names = ['paperAccount', 'paperCash', ...fields.flatMap(field => [`today.${field}`, ...['j', 'joe', 'joel'].map(id => `desks.${id}.${field}`)])];
  function push(data, seconds) {
    now = new Date(Date.parse(exact.receivedAt) + seconds * 1000).toISOString();
    const payload = ingress(data); payload.seq = ++seq;
    payload.generatedAt = payload.safety.gateway.checkedAt = now;
    const accepted = model.accept(payload);
    assert.equal(accepted.status, 200, JSON.stringify(accepted));
  }
  const unsure = structuredClone(exact);
  unsure.brokerAccount.reason = reason; unsure.brokerAccount.reasons = { cash: reason };
  for (const bag of [unsure.totals, ...unsure.desks.map(d => d.money)]) {
    bag.reasons = Object.fromEntries(fields.map(f => [f, reason]));
    // Rev 10 already rejects value + these three reasons in money bags.
    // The rev-9 reasons still allow values, the latent JOED-93 failure.
    if (['sod_missing', 'ledger_unreconciled', 'position_stale'].includes(reason)) for (const field of fields) bag[field] = null;
  }
  if (unsure.totals.dayPnl == null) for (const sources of [unsure.pnlSources, ...unsure.desks.map(d => d.pnlSources)]) {
    for (const source of Object.values(sources)) Object.assign(source, { status: 'unavailable', method: null, observedAt: null, reason });
  }
  const outage = structuredClone(exact);
  outage.brokerAccount.equity = outage.brokerAccount.cash = null;
  outage.brokerAccount.reason = 'source_unavailable'; outage.brokerAccount.reasons = { cash: 'source_unavailable' };
  for (const bag of [outage.totals, ...outage.desks.map(d => d.money)]) for (const field of fields) {
    bag[field] = null; (bag.reasons ??= {})[field] = 'source_unavailable';
  }
  for (const sources of [outage.pnlSources, ...outage.desks.map(d => d.pnlSources)]) for (const source of Object.values(sources)) {
    Object.assign(source, { status: 'unavailable', method: null, observedAt: null, reason: 'source_unavailable' });
  }
  for (const start of [0, 1200]) {
    if (start) push(exact, start); // exact → unsure → outage, as well as cold unsure → outage
    push(unsure, start + 10);
    const stored = JSON.parse(readFileSync(join(dataDir, 'data-state.json')));
    for (const name of names) assert.deepEqual(stored.cells[name], { value: null, valueReceivedAt: null,
      ...(name.endsWith('.dayPnl') ? { valueObservedAt: null, valueSource: null } : {}) }, name);
    model = createReadModel({ dataDir, clock: () => now });
    push(outage, start + 610);
    for (const m of [model, createReadModel({ dataDir, clock: () => now })]) {
      const view = m.view(), shown = boardStates(view.feeds, now, view.panels);
      for (const name of names) {
        assert.equal(view.panels[name].value, null, name);
        assert.equal(shown[name].value, null, name);
        assert.equal(shown[name].retained, false, name);
        assert.equal(shown[name].reason, 'source_unavailable', name);
      }
    }
  }
  push(exact, 2400); push(outage, 3000);
  const view = model.view(), shown = boardStates(view.feeds, now, view.panels);
  for (const name of ['paperAccount', 'paperCash', 'desks.j.equity', 'desks.j.dayPnl']) {
    assert.notEqual(shown[name].value, null, name);
    assert.equal(shown[name].retained, true, name);
    assert.match(cellView(shown[name]).caption, /Last good value.*10\smin ago/);
  }
});

test('JOED-94: durable Today observation dates survive later receipts, outages and restart across NY midnight', () => {
  const dataDir = temporary();
  const before = '2026-10-15T03:59:50.000Z', after = '2026-10-15T04:00:10.000Z';
  let now = before;
  const model = createReadModel({ dataDir, clock: () => now });
  const first = ingress(exact); first.generatedAt = first.safety.gateway.checkedAt = before;
  for (const sources of [first.pnlSources, ...first.desks.map(d => d.pnlSources)]) sources.day.observedAt = before;
  assert.equal(model.accept(first).status, 200);
  // A late receipt with the original observation cannot move Today into tomorrow.
  now = after; const late = structuredClone(first); late.seq++; late.generatedAt = late.safety.gateway.checkedAt = after;
  assert.equal(model.accept(late).status, 200);
  const outage = structuredClone(late); outage.seq++;
  for (const bag of [outage.totals, ...outage.desks.map(d => d.money)]) {
    bag.dayPnl = null; (bag.reasons ??= {}).dayPnl = 'source_unavailable';
  }
  for (const sources of [outage.pnlSources, ...outage.desks.map(d => d.pnlSources)]) {
    Object.assign(sources.day, { status: 'unavailable', method: null, observedAt: null, reason: 'source_unavailable' });
  }
  assert.equal(model.accept(outage).status, 200);
  const restarted = createReadModel({ dataDir, clock: () => now });
  for (const m of [model, restarted]) {
    const view = m.view(), states = boardStates(view.feeds, now, view.panels);
    for (const id of ['j', 'joe', 'joel']) {
      const name = `desks.${id}.dayPnl`;
      assert.equal(view.panels[name].valueObservedAt, before);
      assert.equal(view.panels[name].retained, true, 'contract retention stays unchanged');
      assert.equal(states[name].value, null, 'board rejects the previous NY day');
      assert.equal(states[name].reason, 'source_unavailable');
      assert.notEqual(states[`desks.${id}.totalPnl`].value, null, 'Since start remains current');
    }
  }
});

test('JOED-98: scoped source exactness still clears last-good when a bag reason masks it', () => {
  const dataDir = temporary();
  let now = exact.receivedAt;
  const model = createReadModel({ dataDir, clock: () => now });
  assert.equal(model.accept(ingress(exact)).status, 200);
  const unsure = ingress(exact); unsure.seq++;
  now = unsure.generatedAt = unsure.safety.gateway.checkedAt = '2026-10-14T17:42:32.000Z';
  for (const bag of [unsure.totals, ...unsure.desks.map(d => d.money)]) (bag.reasons ??= {}).dayPnl = 'source_unavailable';
  for (const sources of [unsure.pnlSources, ...unsure.desks.map(d => d.pnlSources)]) sources.day.reason = 'not_exact_yet';
  assert.equal(model.accept(unsure).status, 200);
  const stored = JSON.parse(readFileSync(join(dataDir, 'data-state.json')));
  const states = boardStates(model.feeds(), now, model.panels());
  for (const name of ['today.dayPnl', ...['j', 'joe', 'joel'].map(id => `desks.${id}.dayPnl`)]) {
    assert.equal(stored.cells[name].value, null);
    assert.equal(states[name].value, null);
  }
});

test('rev 10 is additive: rev 9 exact, null switch-set and reasoned-position payloads still validate', () => {
  assert.equal(CONTRACTS.revision, 12);
  assert.deepEqual(REASONS.slice(34), ['sod_missing', 'ledger_unreconciled', 'position_stale']);
  for (const data of [read('valid').data, read('positions-null'), switchSetSnapshot()]) {
    assert.equal(validateContract('data', ingress(data), { stage: 'ingress' }).ok, true);
  }
});

test('switch-set snapshots keep the requested clock, masking and unmapped desk independently', () => {
  const first = switchSetSnapshot();
  assert.equal(first.generatedAt, '2026-10-14T21:05:00.000Z');
  first.positions.rows.pop();
  first.brokerAccount.cash.amount = '0';
  const next = switchSetSnapshot(NOW);
  assert.equal(next.generatedAt, NOW);
  assert.equal(next.safety.gateway.checkedAt, at(NOW, -9));
  assert.equal(next.brokerAccount.accountHint, 'DU…0597');
  assert.equal(next.brokerAccount.cash.amount, '12345.67890123');
  assert.equal(next.positions.rows.length, 4);
  assert.deepEqual(next.positions.rows.map(row => row.desk), [null, 'joel', null, null]);
  assert.equal(next.positions.rows[0].reasons.desk, 'desk_unmapped');
  for (const bag of [next.totals, ...next.desks.map(d => d.money)]) for (const field of fields) {
    assert.equal(bag[field], null);
    assert.equal(bag.reasons[field], 'not_exact_yet');
  }
});

test('derived Desk fixtures reject invalid clocks and sequence overflow before advancing', () => {
  for (const receivedAt of [undefined, null, '2026-02-29T00:00:00.000Z', '2026-10-14', 'bad']) {
    assert.throws(() => nextDeskFixture({ ...exact, receivedAt }), /receivedAt/);
  }
  for (const seq of [undefined, '1', 0, 1.5, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => nextDeskFixture({ ...exact, seq }), /sequence/);
  }
  const last = nextDeskFixture({ ...exact, seq: Number.MAX_SAFE_INTEGER - 1, receivedAt: '9999-12-31T23:59:20.999Z' });
  assert.equal(last.payload.seq, Number.MAX_SAFE_INTEGER);
  assert.equal(last.now, '9999-12-31T23:59:59.999Z');
  assert.throws(() => nextDeskFixture({ ...exact, receivedAt: '9999-12-31T23:59:21.000Z' }), /contract range/);
  assert.throws(heroWordingFixtures({ ...exact, pnlSources: {} })['p3-not-exact-yet'], /day source/);
});

test('hero and cash outages clear scoped FX evidence without inventing missing overrides or mutating the source', () => {
  const base = structuredClone(exact);
  base.desks[0].pnlSources.day.fx = read('day-fx').fx;
  delete base.desks[1].pnlSources.day;
  delete base.desks[2].pnlSources.open;
  assert.equal(validateContract('data', base).ok, true);
  const original = structuredClone(base);
  for (const make of Object.values(heroWordingFixtures(base))) {
    const { payload, receivedAt } = make();
    const accepted = acceptSnapshot('data', payload, null, receivedAt);
    assert.equal(accepted.status, 200, JSON.stringify(accepted.errors));
    assert.equal(Object.hasOwn(payload.desks[0].pnlSources.day, 'fx'), false);
    assert.equal(Object.hasOwn(payload.desks[1].pnlSources, 'day'), false);
    assert.equal(Object.hasOwn(payload.desks[2].pnlSources, 'open'), false);
  }
  const outage = cashSessionSnapshot(base);
  assert.equal(validateContract('data', outage).ok, true);
  assert.equal(outage.brokerAccount.cash, null);
  for (const scope of [outage, ...outage.desks]) for (const source of Object.values(scope.pnlSources)) {
    assert.equal(source.status, 'unavailable');
    assert.equal(source.reason, 'gateway_unconfirmed');
    assert.equal(source.observedAt, null);
    assert.equal(Object.hasOwn(source, 'fx'), false);
  }
  assert.deepEqual(base, original);
  for (const name of ['brokerAccount', 'positions', 'pnlSources']) delete base[name];
  const partial = cashSessionSnapshot(base);
  for (const name of ['brokerAccount', 'positions', 'pnlSources']) assert.equal(Object.hasOwn(partial, name), false);
  assert.equal(validateContract('data', partial).ok, true);
});

for (const [name, fixture] of Object.entries({ exact, mixed })) test(`Phase B ${name}: ingress and served acceptance preserve exact bytes, provenance and nulls`, () => {
  const accepted = acceptSnapshot('data', ingress(fixture), null, fixture.receivedAt);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.errors));
  assert.deepEqual(accepted.value, fixture);
  assert.equal(validateContract('data', accepted.value).ok, true);
  assert.equal(accepted.value.brokerAccount.cash.amount, '12345.67890123');
  assert.deepEqual(accepted.value.positions.rows.filter(p => p.scope === 'keep').map(p => [p.symbol, p.desk]), [['SXR8', null], ['TSLA', null]]);
  assert.ok(fixture.desks.every(d => !Object.hasOwn(d.money, 'cash')));
});

test('J conversion reuses money.fx: the used rate, direction, source and instant survive validation', () => {
  for (const field of fields) assert.deepEqual(exact.desks[0].money[field].fx, {
    base: 'USD', quote: 'EUR', rate: '0.92', source: 'Synthetic broker FX used by FIFO valuation', observedAt: exact.generatedAt,
  });
  for (const missing of ['rate', 'observedAt', 'source']) {
    const data = structuredClone(exact); delete data.desks[0].money.equity.fx[missing];
    rejects(data, '$.desks[0].money.equity', 'anyOf');
  }
  const zero = structuredClone(exact); zero.desks[0].money.equity.fx.rate = '0';
  rejects(zero, '$.desks[0].money.equity', 'anyOf');
});

test('scoped evidence permits independent exact desks without presenting a partial aggregate', () => {
  const { states } = context(mixed);
  assert.equal(states['desks.joe.openPnl'].state, 'fresh');
  assert.equal(states['desks.joel.dayPnl'].state, 'fresh');
  assert.equal(states['desks.joel.dayPnl'].reason, null, 'aggregate ledger failure must not mask an exact desk');
  assert.equal(states['desks.j.dayPnl'].reason, 'ledger_unreconciled');
  assert.equal(states['desks.joe.dayPnl'].reason, 'sod_missing');
  const later = structuredClone(mixed);
  later.generatedAt = later.receivedAt = '2026-10-14T17:42:52.000Z';
  assert.equal(validateContract('data', later).ok, true);
  const expired = panelStates({ data: { value: later } }, '2026-10-14T17:43:23.000Z', context(exact).states);
  assert.equal(expired['desks.j.equity'].reason, 'gateway_unconfirmed');
  assert.equal(expired['desks.j.equity'].value, null, 'session expiry cannot restore an invalidated ledger result');
  assert.equal(expired['desks.joe.dayPnl'].value, null, 'session expiry cannot restore a missing SOD result');
  for (const field of fields) {
    assert.equal(states[`today.${field}`].value, null);
    const partial = { ...mixed, totals: { ...mixed.totals, [field]: exact.totals[field] } };
    rejects(partial, `$.totals.${field}`, 'incompleteDeskSum');
  }
  const missing = structuredClone(mixed); delete missing.desks[2].pnlSources.day;
  rejects(missing, '$.pnlSources.day', 'evidenceRequired');
  const noBaseline = structuredClone(exact); delete noBaseline.desks[0].pnlSources.day.periodStart;
  rejects(noBaseline, '$.desks[0].pnlSources.day.periodStart', 'baselineRequired');
  for (const method of ['session-open-estimate', 'ib-daily-pnl']) {
    const estimate = structuredClone(exact); estimate.desks[0].pnlSources.day.method = method;
    rejects(estimate, '$.desks[0].pnlSources.day.method', 'exactDeskMethod');
  }
});

test('new failures withhold older exact cells, including after durable restart; session expiry keeps scoped served evidence valid', () => {
  const dataDir = temporary();
  let now = exact.receivedAt;
  const model = createReadModel({ dataDir, clock: () => now });
  assert.equal(model.accept(ingress(exact)).status, 200);
  now = '2026-10-14T17:42:32.000Z';
  const next = ingress(mixed); next.seq++; next.generatedAt = now;
  assert.equal(model.accept(next).status, 200);
  for (const view of [model.view(), createReadModel({ dataDir, clock: () => now }).view()]) {
    assert.equal(validateContract('data', view.data).ok, true);
    assert.equal(view.panels['desks.j.equity'].value, null);
    assert.equal(view.panels['desks.joe.dayPnl'].value, null);
    assert.equal(view.panels['desks.joel.dayPnl'].state, 'fresh');
  }
  // The envelope still advances, but its original API check expires.
  const expired = ingress(exact); expired.seq += 2; expired.generatedAt = '2026-10-14T17:43:12.000Z'; now = expired.generatedAt;
  assert.equal(model.accept(expired).status, 200);
  const view = model.view('2026-10-14T17:43:23.000Z');
  assert.equal(view.data.desks[0].money.dayPnl, null);
  assert.equal(view.data.desks[0].pnlSources.day.status, 'unavailable');
  assert.equal(validateContract('data', view.data).ok, true);
});

test('new unavailability reasons require nulls; stale callbacks cannot carry a fresh value', () => {
  const badDesk = structuredClone(mixed); badDesk.desks[1].money.dayPnl = structuredClone(exact.desks[1].money.dayPnl);
  rejects(badDesk, '$.desks[1].money.dayPnl', 'unavailableValue');
  const badLedger = structuredClone(mixed); badLedger.desks[0].money.equity = structuredClone(exact.desks[0].money.equity);
  rejects(badLedger, '$.desks[0].money.equity', 'unavailableValue');
  for (const field of ['quantity', 'mark', 'marketValue', 'openPnl']) {
    const bad = structuredClone(mixed); bad.positions.rows[1][field] = structuredClone(exact.positions.rows[1][field]);
    rejects(bad, `$.positions.rows[1].${field}`, 'unavailableValue');
    const unreasoned = structuredClone(mixed); delete unreasoned.positions.rows[1].reasons[field];
    rejects(unreasoned, `$.positions.rows[1].${field}`, 'reasonRequired');
  }
});

test('unknown since-start base withholds the result, while KEEP and desk cash stay outside desk money', () => {
  const data = structuredClone(exact);
  data.desks[0].money.totalPnl = null; data.desks[0].money.reasons = { totalPnl: 'not_exact_yet' };
  data.totals.totalPnl = null; data.totals.reasons = { totalPnl: 'not_exact_yet' };
  assert.equal(validateContract('data', data).ok, true);
  assert.equal(sincePercent(context(data).states), null);
  const cash = structuredClone(exact); cash.desks[0].money.cash = { amount: '1', currency: 'EUR' };
  rejects(cash, '$.desks[0].money', 'additionalProperties');
  const keep = structuredClone(exact); keep.positions.rows[2].desk = 'j';
  rejects(keep, '$.positions.rows[2]', 'keepExcluded');
});

test('exact money renders through the real selectors, with Today and Since start percentages', () => {
  const ctx = context(exact), doc = htmlDocument(heroLeft(ctx));
  assert.equal(todayPercent(ctx.states, exact.pnlSources.day), 33n);
  assert.equal(sincePercent(ctx.states), 100n);
  assert.equal(doc.querySelectorAll('.performance-pct').length, 2);
  assert.equal(doc.querySelector('[data-cell="hero.day"] .bn').textContent, '+€50,00');
  assert.equal(doc.querySelector('[data-cell="hero.since"] .bn').textContent, '+€150,00');
  assert.match(htmlDocument(deskCard(ctx, 'j')).textContent, /\+€4,60/);
  const positions = htmlDocument(positionsHtml(ctx).html);
  assert.match(positions.textContent, /\$\s*20,01/);
  assert.match(positions.textContent, /\$\s*40,01/);
  assert.match(positions.textContent, /\+\$\s*5,01/);
  const kept = htmlDocument(keptHtml(ctx));
  assert.equal(kept.querySelectorAll('[data-keep]').length, 2);
  for (const row of kept.querySelectorAll('[data-keep]')) assert.equal(row.querySelectorAll('button, a, input, [tabindex]').length, 0);
});

test('JOED-97 fix4: detail sizing counts the displayed signed amount, including grouping and rounding', () => {
  for (const [amount, digits] of [['150', 9], ['-1234567.895', 15], ['0', 6], [null, 1]]) {
    const data = structuredClone(exact);
    data.desks[0].money.totalPnl = amount === null ? null : { amount, currency: 'EUR' };
    if (amount === null) data.desks[0].money.reasons = { totalPnl: 'source_unavailable' };
    const doc = htmlDocument(deskCard(context(data), 'j'));
    const value = doc.querySelectorAll('.dnums .v')[2];
    assert.equal(value.getAttribute('style'), `--digits:${digits}`, `width budget for ${amount}`);
    assert.equal(value.querySelectorAll('.bn').length, 1);
  }
});

test('position and KEEP money round exact decimal units once, including signed ties and large amounts', () => {
  for (const [amount, expected, signed] of [
    ['1.00500000', '$ 1,01', '+$ 1,01'],
    ['-1.00500000', '−$ 1,01', '−$ 1,01'],
    ['1.00499999', '$ 1,00', '+$ 1,00'],
    ['-1.00499999', '−$ 1,00', '−$ 1,00'],
    ['1.00500001', '$ 1,01', '+$ 1,01'],
    ['0.00499999', '$ 0,00', '$ 0,00'],
    ['-0.00499999', '$ 0,00', '$ 0,00'],
    ['0.00500000', '$ 0,01', '+$ 0,01'],
    ['-0.00500000', '−$ 0,01', '−$ 0,01'],
    ['9007199254740993.00500000', '$ 9.007.199.254.740.993,01', '+$ 9.007.199.254.740.993,01'],
    ['-9007199254740993.00500000', '−$ 9.007.199.254.740.993,01', '−$ 9.007.199.254.740.993,01'],
  ]) {
    const data = structuredClone(exact);
    const row = data.positions.rows[0], keep = data.positions.rows.find(r => r.symbol === 'TSLA');
    for (const field of ['mark', 'marketValue', 'openPnl']) row[field] = { amount, currency: 'USD' };
    for (const field of ['mark', 'marketValue']) keep[field] = { amount, currency: 'USD' };
    data.brokerAccount.equity.amount = amount;
    assert.equal(validateContract('data', data).ok, true, amount);
    const ctx = context(data), position = htmlDocument(positionsHtml(ctx).html).querySelector('[data-desk="j"]');
    assert.equal(position.querySelector('.c-px').textContent, expected, amount);
    assert.equal(position.querySelector('.c-worth .num').textContent, expected, amount);
    assert.equal(position.querySelector('.pl').textContent, signed, amount);
    assert.ok(position.querySelector('.position-mobile').textContent.includes(`last price ${expected} · worth ${expected}`));
    if (signed === '$ 0,00') assert.equal(position.querySelector('.pl .i'), null, 'rounded zero has no arrow');
    const kept = htmlDocument(keptHtml(ctx)), holding = kept.querySelector('[data-keep="TSLA"]');
    assert.equal(holding.querySelector('.c-px').textContent, expected, amount);
    assert.equal(holding.querySelector('.c-worth').textContent, expected, amount);
    assert.ok(holding.querySelector('.position-mobile').textContent.includes(`Worth ${expected}`));
    assert.ok(kept.querySelector('.pstate').textContent.includes(expected), amount);
    assert.ok(kept.querySelector('.keep-cap').textContent.includes(expected.replace('$', '€')), amount);
  }
});

test('KEEP worth sums full precision per currency before rounding, including cancellation', () => {
  for (const [amounts, expected] of [
    [['0.50249999', '0.50250001'], '€ 1,01'],
    [['0.004', '0.004'], '€ 0,01'],
    [['-0.50249999', '-0.50250001'], '−€ 1,01'],
    [['9007199254740993.00500000', '-9007199254740992'], '€ 1,01'],
  ]) {
    const data = structuredClone(exact);
    data.positions.rows.filter(r => r.scope === 'keep').forEach((row, i) => {
      for (const field of ['mark', 'marketValue']) row[field] = { amount: amounts[i], currency: 'EUR' };
    });
    assert.equal(validateContract('data', data).ok, true);
    const ctx = context(data);
    const kept = ctx.states.kept;
    for (const [state, reason] of [['fresh', null], ['stale', 'snapshot_stale'], ['broken', 'snapshot_stale'], ['broken', 'source_unavailable']]) {
      ctx.states.kept = { ...kept, state, reason, ageSeconds: 90 };
      const prefix = state === 'fresh' ? 'Worth' : 'worth';
      const worth = htmlDocument(keptHtml(ctx)).querySelector('.pstate').textContent;
      if (reason === 'snapshot_stale') {
        assert.match(worth, /worth —/);
        assert.ok(!worth.includes(expected), `${state}: stale worth is withheld`);
      } else assert.ok(worth.includes(`${prefix} ${expected}`), `${state}: ${amounts.join(' + ')}`);
    }
  }
});

test('position worth bars use exact magnitudes on independent native-currency scales', () => {
  for (const [amounts, widths] of [
    [['9007199254740993.00500000', '-4503599627370496.50250000'], ['100', '50']],
    [['0.00000001', '-0.00000003'], ['33.333', '100']],
    [['0', '0'], [null, null]],
  ]) {
    const data = structuredClone(exact);
    data.positions.rows.filter(r => r.desk).forEach((row, i) => { row.marketValue.amount = amounts[i]; });
    const rows = htmlDocument(positionsHtml(context(data)).html).querySelectorAll('.prow[data-desk]');
    rows.forEach((row, i) => {
      const bar = row.querySelector('.vbar i');
      if (widths[i] === null) assert.equal(bar, null);
      else {
        assert.equal(bar.getAttribute('style'), `width:${widths[i]}%`);
        assert.equal(bar.dataset.v, amounts[i], 'data attribute preserves the source decimal');
      }
    });
    data.positions.rows[1].mark.currency = data.positions.rows[1].marketValue.currency = data.positions.rows[1].openPnl.currency = 'EUR';
    for (const row of htmlDocument(positionsHtml(context(data)).html).querySelectorAll('.prow[data-desk]')) {
      assert.equal(row.querySelector('.vbar i')?.getAttribute('style') ?? null, widths[0] === null ? null : 'width:100%');
    }
  }
});

test('mixed rendering keeps exact desks visible, explains each failure and shares repeated reasons once', () => {
  const ctx = context(mixed), hero = htmlDocument(heroLeft(ctx));
  assert.equal(hero.querySelectorAll('.performance-pct').length, 0);
  const j = htmlDocument(deskCard(ctx, 'j'));
  assert.equal(j.textContent.match(/desk ledger not reconciled/g)?.length, 1);
  // JOED-148: Joe's lone not-exact Today keeps its reason on its own dash and
  // info icon; the card adds no line that would repeat it.
  const joe = htmlDocument(deskCard(ctx, 'joe')), joeDay = joe.querySelector('.dnums .bn');
  assert.equal(joe.querySelector('.card-status'), null, 'no status line covers the bars');
  assert.equal(joe.querySelector('.dnums .c').textContent, 'Not exact today', 'the dash says its state, not again its reason');
  assert.equal(joe.querySelector('.dnums .c').getAttribute('aria-hidden'), 'true', 'a screen reader hears the dash’s own name once');
  assert.doesNotMatch(joe.textContent, /start-of-day value missing/);
  assert.equal(joeDay.getAttribute('aria-label'), 'Today: not exact · start-of-day value missing');
  assert.equal(joeDay.getAttribute('title'), joeDay.getAttribute('aria-label'));
  assert.equal(joe.querySelector('.dnums .cell-state').getAttribute('title'), 'Not exact · start-of-day value missing');
  assert.equal(htmlDocument(deskCard(ctx, 'joel')).querySelectorAll('.dnums .v .bn').length, 3);
  const positions = htmlDocument(positionsHtml(ctx).html);
  assert.equal(positionSectionReason(ctx.states.positions), cellReason('position_stale'));
  assert.equal(positions.textContent.match(/position update is old/g)?.length, 1);
  for (const dash of positions.querySelectorAll('.position-value')) {
    assert.equal(dash.textContent, '—');
    assert.match(dash.getAttribute('aria-label'), /position update is old/);
    assert.equal(dash.getAttribute('title'), dash.getAttribute('aria-label'));
  }
  assert.match(positions.textContent, /\$\s*40,01/, 'fresh callbacks remain exact beside the stale row');
});

// JOED-148 fix round 1 (gate finding 3): the Phase B browser evidence must hold
// at 390/360 px, where the page joins "·" to the word before it with a
// no-break space, and at desktop widths, where it does not.
test('JOED-148: Phase B mixed browser evidence accepts the phone’s no-break space before “·”', () => {
  const phone = text => text.replace(/ ·/g, ' ·');
  const desktop = {
    headerTone: 'warn', headerReason: 'open_unavailable_rth',
    details: 'Desk values are not exact Today’s resultExact for Joel; not exact for J · desk ledger not reconciled; not exact for Joe · start-of-day value missing',
    j: 'Numbers: not exact · desk ledger not reconciled', joe: 'Joe Sitting out · no positions Results Today — Not exact today Last sessions', joel: '+€5,00€5.025,00',
    joeDay: { name: 'Today: not exact · start-of-day value missing', title: 'Today: not exact · start-of-day value missing' },
    joeStatus: null, joeBars: 'Last sessions',
  };
  const onPhone = { ...desktop, details: phone(desktop.details), j: phone(desktop.j), joe: phone(desktop.joe), joeBars: phone(desktop.joeBars) };
  for (const result of [desktop, onPhone]) {
    assert.equal(mixedHeaderOk(result), true);
    assert.equal(mixedDesksOk(result), true);
  }
  // The checks still reject the old copy and a repeated Today line.
  assert.equal(mixedDesksOk({ ...onPhone, joeStatus: 'Today: not exact · start-of-day value missing' }), false);
  assert.equal(mixedDesksOk({ ...onPhone, joeBars: undefined }), false);
  assert.equal(mixedHeaderOk({ ...onPhone, details: `${onPhone.details} Today: not exact for J and Joe` }), false);
  assert.equal(mixedDesksOk({ ...desktop, joeDay: { ...desktop.joeDay, title: 'Today: not reported · start-of-day value missing' } }), false);
});
