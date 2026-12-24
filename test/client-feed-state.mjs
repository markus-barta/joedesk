import assert from 'node:assert/strict';
import { test } from 'node:test';
import { basename, join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { atomicWrite } from '../server/storage.mjs';
import { boardHttpFixture } from './board-http-fixture.mjs';
import { htmlDocument } from './fixtures/preview-dom.mjs';
import sample from '../fixtures/valid.json' with { type: 'json' };
// Start the signed-out feed/page matrix in the first pair of UI files,
// so its isolated workers can overlap the other renderer suites.
import './signed-out-pages.mjs';

const { createFeed } = await import('../public/joe/feed.js');
const { boardHealthPresentation, dataAge } = await import('../public/joe/health.js');
const { heroLeft, healthPop } = await import('../public/joe/desk.js');
const { statePhrase } = await import('../public/joe/ui.js');
const words = html => htmlDocument(html).textContent.replace(/\s+/g, ' ');
const details = ctx => words(healthPop(ctx, boardHealthPresentation(ctx.states, ctx.feeds, ctx.now)));
const start = Date.parse(sample.data.receivedAt);
const at = seconds => new Date(start + seconds * 1000).toISOString();

function testFeed(t) {
  const feed = createFeed(() => {});
  t.after(async () => { feed.stop(); await feed.whenIdle(); });
  return feed;
}

function globalForTest(t, name, value) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => { if (prior) Object.defineProperty(globalThis, name, prior); else delete globalThis[name]; });
}

test('replayed and invalid state reads cannot replace the clock or last-good panels', async t => {
  let elapsed = 0, body;
  t.mock.method(performance, 'now', () => elapsed);
  t.mock.method(globalThis, 'fetch', async () => Response.json(body));
  const feed = testFeed(t);
  const value = structuredClone(sample.data);
  value.desks[0].money.reasons = { equity: 'retained_values' };
  const key = 'desks.j.equity', prior = { value: value.desks[0].money.equity, valueReceivedAt: at(-10) };
  body = { serverNow: at(1), feeds: { data: { value, generatedAdvancedAt: at(0) } }, panels: { [key]: prior } };
  await feed.refreshState();
  const good = feed.feeds.data;
  assert.equal(good.reason, null);
  elapsed = 20000;
  for (const [data, reason] of [
    [{ value: { ...value, seq: value.seq - 1 } }, 'sequence_replayed'],
    [{ value: { ...value, seq: value.seq + 1, receivedAt: at(-1) } }, 'sequence_replayed'],
    [{ value: { ...value, desks: [] } }, 'contract_invalid'],
    [undefined, 'refresh_failed'],
  ]) {
    body = { serverNow: at(-60), feeds: { data }, panels: {} };
    await feed.refreshState();
    const ctx = feed.select();
    assert.equal(ctx.feeds.data.value, good.value);
    assert.equal(ctx.feeds.data.reason, reason);
    assert.equal(ctx.feeds.data.generatedAdvancedAt, at(0));
    assert.equal(ctx.now, at(21));
    assert.equal(ctx.states[key].valueReceivedAt, prior.valueReceivedAt);
    assert.deepEqual(ctx.states[key].value, prior.value);
  }
  body = { serverNow: at(22), feeds: { data: { value: sample.data } } };
  await feed.refreshState();
  assert.equal(feed.select().states[key].state, 'fresh');
  assert.equal(feed.feeds.data.value.receivedAt, at(0));
});

test('offline and stale responses age the original snapshot until an advancing poll recovers', async t => {
  let seconds = 0, online = true, value = sample.data;
  t.mock.method(performance, 'now', () => seconds * 1000);
  t.mock.method(globalThis, 'fetch', async () => {
    if (!online) throw new TypeError('offline');
    return Response.json({ feeds: { data: { value } } }, { headers: { 'X-Joe-Server-Now': at(seconds) } });
  });
  const feed = testFeed(t);
  const check = (tone, reason) => {
    const ctx = feed.select(), health = boardHealthPresentation(ctx.states, ctx.feeds, ctx.now);
    assert.deepEqual([health.tone, health.reason], [tone, reason]);
  };
  await feed.refreshState();
  check('green', 'board_ok');
  online = false; seconds = 15;
  await feed.refreshState();
  check('yellow', 'refresh_failed');
  seconds = 180;
  check('red', 'feed_disconnected');
  online = true;
  await feed.refreshState();
  check('red', 'feed_disconnected');
  value = structuredClone(sample.data);
  value.seq++;
  value.receivedAt = value.generatedAt = value.safety.gateway.checkedAt = at(seconds);
  await feed.refreshState();
  check('green', 'board_ok');
  seconds += 60;
  check('yellow', 'snapshot_stale');
});

test('partial polls cannot extend account retention by a millisecond or replace the Results index', async t => {
  let ms = 0, body = { serverNow: at(0), feeds: { data: { value: sample.data } } };
  t.mock.method(performance, 'now', () => ms);
  t.mock.method(globalThis, 'fetch', async url => Response.json(url.endsWith('results.json') ? sample.results : body));
  const feed = testFeed(t);
  await feed.refreshState();
  await feed.refreshResults();
  const { data, results } = feed.feeds;
  assert.ok(results.value.index);
  ms = 3599999;
  body = { serverNow: at(7200), feeds: { results: { reason: 'refresh_failed' } } };
  await feed.refreshState();
  const before = feed.select();
  assert.equal(before.now, at(3599.999));
  assert.equal(before.feeds.data.value, data.value);
  assert.equal(before.feeds.results, results);
  const account = before.states.paperAccount;
  assert.deepEqual([account.value, account.retained, account.ageSeconds, account.reason],
    [sample.data.brokerAccount.equity, true, 3599.999, 'refresh_failed']);
  ms++;
  const expired = feed.select().states.paperAccount;
  assert.deepEqual([expired.value, expired.retained, expired.ageSeconds, expired.outageExpired], [null, false, 3600, true]);
  assert.equal(feed.feeds.data.value.receivedAt, at(0));
  const value = structuredClone(sample.data);
  value.seq++;
  value.generatedAt = value.receivedAt = value.safety.gateway.checkedAt = value.brokerAccount.observedAt = at(3600);
  body = { serverNow: at(3600), feeds: { data: { value } } };
  await feed.refreshState();
  const recovered = feed.select().states.paperAccount;
  assert.deepEqual([recovered.state, recovered.value, recovered.valueReceivedAt], ['fresh', value.brokerAccount.equity, at(3600)]);
  assert.equal(feed.feeds.results, results);
});

test('new receipts cannot reset a frozen producer at the stale and stopped boundaries', async t => {
  let ms = 0, generatedAdvancedAt = at(0);
  const value = structuredClone(sample.data);
  t.mock.method(performance, 'now', () => ms);
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    serverNow: at(ms / 1000), feeds: { data: { value, generatedAdvancedAt } },
  }));
  const feed = testFeed(t);
  const check = (elapsed, age, state, reason, tone, warning) => {
    ms = elapsed;
    const ctx = feed.select(), cell = ctx.states['desks.j.equity'];
    const health = boardHealthPresentation(ctx.states, ctx.feeds, ctx.now);
    assert.equal(ctx.now, at(ms / 1000));
    assert.equal(ctx.feeds.data.value.receivedAt, value.receivedAt);
    assert.equal(cell.ageSeconds, age);
    assert.deepEqual([cell.state, cell.reason, health.tone, health.reason], [state, reason, tone, warning]);
  };
  const receive = async receipt => {
    ms = receipt * 1000;
    value.seq++;
    value.receivedAt = at(receipt);
    await feed.refreshState();
  };
  await feed.refreshState();
  check(0, 0, 'fresh', null, 'green', 'board_ok');
  await receive(50);
  check(59999, 9.999, 'fresh', null, 'green', 'board_ok');
  check(60000, 60, 'stale', 'producer_frozen', 'yellow', 'snapshot_stale');
  await receive(170);
  check(179999, 179.999, 'stale', 'producer_frozen', 'yellow', 'snapshot_stale');
  check(180000, 180, 'stale', 'producer_frozen', 'red', 'producer_stuck');
  generatedAdvancedAt = value.generatedAt = value.safety.gateway.checkedAt = at(180);
  await receive(180);
  check(180000, 0, 'fresh', null, 'green', 'board_ok');
});

// Keep only the wire bodies. Both readers still parse and index all rows,
// and the worker transfers its own buffers.
let sparseBodies;
function sparseHistory() {
  const points = Array.from({ length: 10000 }, (_, i) => ({ t: at(i - 9999), desks: {}, totals: {} }));
  points.at(-1).desks.j = sample.history.points[0].desks.j;
  const history = { ...sample.history, points };
  const sidecar = { schema: 'joedesk.history-continuity.v1', historySeq: history.seq,
    intervals: [[points[0].t, points[1].t]] };
  return { history: JSON.stringify(history), sidecar: JSON.stringify(sidecar), count: points.length };
}

for (const path of ['page', 'worker']) test(`failed ${path} reads preserve sparse history columns and continuity at the point limit`, async t => {
  if (path === 'worker') {
    let worker;
    globalForTest(t, 'self', { postMessage(data, transfer) { worker.onmessage({ data: structuredClone(data, { transfer }) }); } });
    await import('../public/joe/history-worker.js?client-feed-history');
    globalForTest(t, 'Worker', class {
      constructor() { worker = this; }
      postMessage(data) { self.onmessage({ data }); }
    });
  } else globalForTest(t, 'Worker', undefined);
  const { history, sidecar, count } = sparseBodies ??= sparseHistory();
  let failed = false;
  t.mock.method(globalThis, 'fetch', async url => failed ? new Response(null, { status: 503 })
    : new Response(url.includes('continuity') ? sidecar : history, { headers: { 'Content-Type': 'application/json', 'X-Joe-Server-Now': at(0) } }));
  const feed = testFeed(t);
  assert.equal(feed.usesWorker(), path === 'worker');
  await feed.refreshHistory();
  const good = feed.select().states.history.value;
  assert.equal(good.points, count);
  assert.equal(good.points, 10000);
  assert.equal(good.columns.continuous[1], 1);
  assert.ok(Number.isNaN(good.columns.desks.joel.equity.at(-1)));
  failed = true;
  await feed.refreshHistory();
  const cell = feed.select().states.history;
  assert.equal(cell.reason, 'refresh_failed');
  assert.equal(cell.value.columns.continuous[1], 1);
  assert.ok(cell.value === good, 'keep the original 10,000-row index');
});

// Use real HTTP responses, including conditional reads. Only the fixture
// clock and the choice of which account store can write are controlled here.
async function board(t, { allFeeds = false, newerAccountStore = false } = {}) {
  // Only the injected server clock advances, including intentional rollbacks.
  t.mock.method(performance, 'now', () => 0);
  const feed = testFeed(t);
  const { dataDir: dir, listen } = boardHttpFixture(t, 'joed-client-feed-');
  if (newerAccountStore) writeFileSync(join(dir, 'account-history-state.json'), JSON.stringify({ format: 'joedesk.account-history.v2' }));
  const time = { ms: 0, fail: null };
  const clock = () => new Date(start + time.ms).toISOString();
  const { server, origin } = await listen({ clock, write(file, ...args) {
    if (basename(file) === time.fail) throw new Error('fixture write failure');
    atomicWrite(file, ...args);
  } });
  const base = `${origin}/joe/`, request = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, init) => request(new URL(url, base), {
    ...init, headers: { 'x-auth-request-user': 'synthetic-reader', ...init?.headers },
  }));
  let seq = 100;
  const snapshot = field => {
    const data = structuredClone(sample.data);
    delete data.receivedAt;
    data.seq = ++seq;
    data.generatedAt = data.safety.gateway.checkedAt = data.brokerAccount.observedAt = clock();
    if (field) data.desks[0].money.reasons = { [field]: 'retained_values' };
    assert.equal(server.readModel.accept(data).status, 200);
  };
  snapshot();
  // Only the clock rollback cases need cached Results, history and Fleet.
  // The Desk and Account tests read state and the separate account endpoint.
  if (allFeeds) {
    const { receivedAt, ...results } = sample.results;
    assert.equal(server.readModel.acceptResults(structuredClone(results)).status, 200);
    await feed.refresh();
  } else await feed.refreshState();
  assert.equal(feed.feeds.data.value?.seq, seq, 'the initial state poll accepted this snapshot');
  return { feed, time, snapshot };
}

for (const field of ['equity', 'dayPnl', 'openPnl', 'totalPnl']) {
  test(`Desk explains a withheld ${field} total without losing a sibling observation`, async t => {
    const { feed, time, snapshot } = await board(t);
    const key = `today.${field}`;
    time.ms = 1000;
    snapshot(field);
    const response = await fetch('state.json');
    assert.equal(response.status, 200);
    const wire = await response.json();
    assert.equal(wire.panels[key].reason, 'family_projection_unavailable');
    assert.equal(wire.data.totals[field], null);
    assert.ok(wire.feeds.data.value.totals[field]);
    await feed.refreshState();
    const ctx = feed.select(), total = ctx.states[key];
    assert.equal(ctx.feeds.data.value.seq, wire.feeds.data.value.seq);
    assert.deepEqual([total.value, total.retained, total.reason], [null, false, wire.panels[key].reason]);
    assert.equal(ctx.states[`desks.joe.${field}`].state, 'fresh');
    assert.match(words(heroLeft(ctx)), /desk total incomplete/);
    assert.match(details(ctx), /desk total incomplete/);
    time.ms += 1000;
    snapshot();
    await feed.refreshState();
    const restored = feed.select();
    assert.equal(restored.states[key].state, 'fresh');
    assert.doesNotMatch(details(restored), /desk total incomplete/);
  });
}

test('Clock rollback never dates future board, gateway, history or results receipts as zero seconds old', async t => {
  const { feed, time } = await board(t, { allFeeds: true });
  time.ms = -80000;
  // The state clock moves on a 15 s poll. Cached records have a 30 s
  // cadence and may not have received their own failure headers yet.
  await feed.refreshState();
  const rolled = feed.select();
  for (const key of ['history', 'results', 'fleet-config']) {
    assert.equal(rolled.states[key].reason, 'clock_regressed', key);
  }
  await feed.refresh();
  const ctx = feed.select();
  assert.equal(ctx.feeds.data.reason, 'clock_regressed');
  assert.equal(dataAge(ctx.feeds, ctx.now).receipt, null);
  for (const key of ['gateway', 'paperAccount', 'desks.j.equity', 'history', 'results']) {
    const cell = ctx.states[key];
    assert.deepEqual([cell.state, cell.reason, cell.ageSeconds], ['broken', 'clock_regressed', null], key);
    assert.doesNotMatch(words(statePhrase(cell, key).text), /0 s ago/);
  }
  const explanation = details(ctx);
  assert.match(explanation, /clock behind/);
  assert.doesNotMatch(explanation, /0 s (old|ago)/);
  const caption = htmlDocument(heroLeft(ctx)).querySelector('.board-caption').textContent;
  assert.match(caption, /unavailable.*clock behind/i);
  assert.doesNotMatch(caption, /last good/i);
  time.ms = 0;
  await feed.refresh();
  const restored = feed.select();
  for (const key of ['gateway', 'paperAccount', 'desks.j.equity', 'history', 'results']) {
    assert.equal(restored.states[key].state, 'fresh', key);
  }
});

test('A feed that sees rollback before state uses its own clock to reject a future age', async t => {
  const { feed, time } = await board(t, { allFeeds: true });
  time.ms = -80000;
  await Promise.all([feed.refreshHistory(), feed.refreshResults(), feed.refreshFleet()]);
  const { states } = feed.select();
  for (const key of ['history', 'results', 'fleet-config']) {
    assert.equal(states[key].reason, 'clock_regressed', key);
    assert.equal(states[key].ageSeconds, null, key);
  }
  assert.equal(states.paperAccount.state, 'fresh', 'the other reads cannot move the state clock');
});

test('Clock rollback survives both cached and cold fleet settings reads until a clean confirmation', async t => {
  const { feed, time } = await board(t, { allFeeds: true });
  time.ms = -80000;
  const cold = testFeed(t);
  for (const page of [feed, cold]) {
    await page.refreshFleet();
    const config = page.feeds['fleet-config'];
    assert.equal(config.reason, 'clock_regressed');
    assert.equal(config.receivedAt, sample.data.receivedAt);
    assert.ok(config.value);
  }
  time.ms = 0;
  for (const page of [feed, cold]) {
    await page.refreshFleet();
    assert.equal(page.feeds['fleet-config'].reason, null);
  }
});

async function renderHistory(t, feed, worker) {
  const account = await import(`../public/joe/account.js?client-feed-${t.name}`);
  t.after(async () => {
    try { await account.accountHistoryIdle(); } finally { account.forgetAccountWorker(); }
  });
  const doc = htmlDocument(`<section id="acctHero">${account.accountSkeleton()}</section>`);
  globalForTest(t, 'document', doc);
  globalForTest(t, 'matchMedia', query => ({ matches: /reduce/.test(query) }));
  Object.assign(doc.querySelector('#acctChart'), { clientWidth: 900, clientHeight: 230 });
  const replies = [];
  if (worker) {
    globalForTest(t, 'self', {});
    const { readAccount } = await import(`../public/joe/account-worker.js?client-feed-${t.name}`);
    globalForTest(t, 'JoeVersion', { APP_VERSION: 'fixture' });
    globalForTest(t, 'Worker', class {
      async postMessage({ have }) {
        const { message, transfer } = await readAccount(have);
        replies.push(message.kind);
        this.onmessage({ data: structuredClone(message, { transfer }) });
      }
    });
  }
  const note = () => doc.querySelector('#acctNote').textContent;
  account.renderAccount(feed.select());
  await account.accountHistoryIdle();
  return { account, doc, note, replies };
}

test('Account History identifies an unreadable 1D / 5D store while showing healthy daily closes', async t => {
  const { feed } = await board(t, { newerAccountStore: true });
  const { doc, note } = await renderHistory(t, feed, false);
  assert.match(note(), /1D.*5D.*newer format/);
  assert.equal(doc.querySelector('#acctChart svg').dataset.source, 'daily');
});

for (const worker of [false, true]) {
  const path = worker ? 'worker' : 'page';
  test(`Account History scopes write failures to the affected ranges on the ${path} path`, async t => {
    const { feed, time, snapshot } = await board(t);
    const { account, doc, note } = await renderHistory(t, feed, worker);
    const update = async fail => {
      time.ms += 30000;
      time.fail = fail;
      snapshot();
      await feed.refreshState();
      account.renderAccount(feed.select());
      await account.refreshAccountHistory();
    };
    await update('account-history-state.json');
    const failed = await fetch('account-history.json');
    assert.equal(failed.headers.get('X-Joe-Feed-Reason'), 'history_write_failed');
    assert.equal(failed.headers.get('X-Joe-Received-At'), sample.data.receivedAt);
    assert.equal((await failed.json()).dailyCloses.reason, null);
    assert.match(note(), /1D.*5D.*could not be saved/i);
    assert.equal(doc.querySelector('#acctChart svg').dataset.source, 'daily');
    account.AS.range = '1D';
    account.renderAccount(feed.select());
    assert.match(note(), /could not be saved/);
    await update(null);
    assert.doesNotMatch(note(), /saved|failed/);
    await update('account-closes-state.json');
    assert.doesNotMatch(note(), /saved|failed/);
    account.AS.range = '1M';
    account.renderAccount(feed.select());
    assert.match(note(), /could not be saved/);
    assert.equal(doc.querySelector('#acctHero').dataset.history, 'history_write_failed');
  });

  test(`Account History shows and clears a header-only rollback on the ${path} path`, async t => {
    const { feed, time } = await board(t);
    const { account, doc, note, replies } = await renderHistory(t, feed, worker);
    const healthy = await (await fetch('account-history.json')).text();
    time.ms = -80000;
    const rolled = await fetch('account-history.json');
    assert.equal(rolled.headers.get('X-Joe-Feed-Reason'), 'clock_regressed');
    assert.equal(await rolled.text(), healthy);
    await account.refreshAccountHistory();
    assert.match(note(), /clock behind/);
    assert.equal(doc.querySelector('#acctHero').dataset.history, 'clock_regressed');
    time.ms = 0;
    await account.refreshAccountHistory();
    assert.doesNotMatch(note(), /clock behind/);
    assert.equal(doc.querySelector('#acctHero').dataset.history, 'ok');
    if (worker) assert.deepEqual(replies, ['account', 'unchanged', 'unchanged']);
  });
}
