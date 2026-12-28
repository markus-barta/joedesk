import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { NOW, accountScenario, at, ingress, scenario, startBoard, valid } from '../scripts/browser/board.mjs';
import { returnToDesk, withDocumentScript } from '../scripts/browser/board-run.mjs';
import { readAccountRanges } from '../scripts/browser/account-hero.mjs';
import { functionalWaits, go, load } from '../scripts/browser/shots.mjs';
import { ACCOUNT_CLOSES_DAYS, validateAccountCloses, validateAccountHistory } from '../server/account-history.mjs';
import { isImmutableJson } from '../server/account-store.mjs';

function boardRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'board-start-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [key, value] of Object.entries({ TMPDIR: root, CI: 'true' })) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }
  return root;
}

test('board startup removes its private store after either a fixture or a listen failure', async t => {
  const root = boardRoot(t);
  const failed = Error('cannot listen');
  const listener = t.mock.method(Server.prototype, 'listen', function () {
    assert.equal(readdirSync(root).length, 1);
    queueMicrotask(() => this.emit('error', failed));
    return this;
  });
  await assert.rejects(startBoard({ fleetConfigRaw: {} }), { code: 'ERR_INVALID_ARG_TYPE' });
  assert.deepEqual(readdirSync(root), []);
  await assert.rejects(startBoard(), failed);
  assert.deepEqual(readdirSync(root), []);
  listener.mock.restore();

  // A failure after bind must close the socket before discarding the store.
  let bound;
  const address = t.mock.method(Server.prototype, 'address', function () {
    bound = this;
    return null;
  });
  await assert.rejects(startBoard(), /did not bind a port/);
  assert.equal(bound.listening, false);
  assert.deepEqual(readdirSync(root), []);
  address.mock.restore();

  const board = await startBoard();
  try {
    board.setNow(NOW);
    assert.throws(() => board.setNow('bad clock'), /board clock/);
    assert.equal(board.clock(), NOW);
    board.setNow(valid.data.receivedAt);
    const fetch = t.mock.method(globalThis, 'fetch', () => Response.json(null));
    await assert.rejects(board.push(ingress(valid.data)), /inbox: invalid response/);
    fetch.mock.restore();
    assert.equal((await board.push(ingress(valid.data))).status, 200);
  } finally {
    await Promise.all([board.close(), board.close()]);
  }
  assert.deepEqual(readdirSync(root), []);
  await assert.rejects(board.push({}), /Board is closing/);

  const broken = await startBoard();
  const close = Server.prototype.close;
  t.mock.method(Server.prototype, 'close', function (done) {
    return close.call(this, () => done(Error('close failed')));
  });
  await assert.rejects(broken.close(), /close failed/);
  assert.deepEqual(readdirSync(root), []);
});

test('a failed connection drain waits for shutdown and preserves both failures', async t => {
  const root = boardRoot(t);
  const board = await startBoard();
  const drain = Error('drain'), shutdown = Error('shutdown');
  const close = Server.prototype.close, stopped = Promise.withResolvers();
  t.mock.method(Server.prototype, 'close', function (done) {
    return close.call(this, () => stopped.resolve(done));
  });
  t.mock.method(Server.prototype, 'closeAllConnections', () => { throw drain; });
  const closing = assert.rejects(board.close(), { errors: [drain, shutdown] });
  const done = await stopped.promise;
  assert.equal(readdirSync(root).length, 1);
  done(shutdown);
  await closing;
  assert.deepEqual(readdirSync(root), []);
});

test('a document script must have a removal identifier before running the fixture', async () => {
  for (const identifier of [undefined, '', '  ', 1]) {
    const calls = [];
    const page = { s(method) { calls.push(method); return { identifier }; } };
    await assert.rejects(withDocumentScript(page, 'script', assert.fail), /Missing document script identifier/);
    assert.deepEqual(calls, ['Page.addScriptToEvaluateOnNewDocument']);
  }
});

test('P3/P5 skip the blank only across origins and start a single font and paint wait on the new board', async t => {
  const url = 'http://fixture/joe/', events = [];
  const delays = [];
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { delays.push(ms); setImmediate(fn); });
  const context = {
    location: new URL('http://previous/joe/#desk'),
    document: {
      readyState: 'complete', documentElement: { dataset: { ready: '1' } },
      body: { dataset: { screen: 'results' } },
      getElementById: id => ({ hidden: id !== 'resultsCurve' }),
      fonts: { get ready() { events.push('fonts'); return Promise.resolve(); } },
    },
    requestAnimationFrame(fn) { events.push('frame'); fn(); },
    setTimeout(fn, ms) { events.push(ms); fn(); },
  };
  const page = {
    async s(method, params) {
      if (method === 'Input.dispatchMouseEvent') { events.push('mouse'); return; }
      assert.equal(method, 'Page.navigate');
      events.push(params.url);
      if (params.url === 'about:blank') context.location = new URL(params.url);
    },
    async evaluate(source) {
      if (source.includes('document.fonts.ready')) assert.match(source, /requestAnimationFrame/);
      const value = await runInNewContext(source, context);
      if (source.includes('dataset.ready') && !value) {
        events.push('pending');
        context.location = new URL(url + '#results?view=curve');
      }
      return value;
    },
  };
  functionalWaits(page);
  const paint = ['pending', 'fonts', 'frame', 'frame', 0];
  await load(page, url, 'history', { direct: true });
  assert.deepEqual(events.splice(0), ['mouse', url + '#history', ...paint]);
  await load(page, url, 'history', { direct: true });
  assert.deepEqual(events, ['mouse', 'about:blank', url + '#history', ...paint]);
  assert.deepEqual(delays, [10, 10]);
});

test('fast preview waits keep clicks separate while P3 can batch the last click with both frames', async () => {
  const events = [];
  const page = {
    evaluate(source) {
      events.push('evaluate');
      return runInNewContext(source, {
        document: { querySelector: selector => ({ click() { events.push(selector); } }) },
        requestAnimationFrame(fn) { events.push('frame'); fn(); },
        setTimeout(fn, delay) { events.push(delay); fn(); },
      });
    },
  };
  functionalWaits(page);
  for (const [screen, clicks] of [
    ['desk', ['.top-in [data-go="desk"]']],
    ['settings', ['.top-in [data-go="settings"]']],
    ['results', ['.top-in [data-go="results"]', '#resultsViews [data-view="summary"]']],
    ['history', ['.top-in [data-go="results"]', '#resultsViews [data-view="curve"]']],
  ]) {
    const navigation = clicks.flatMap(selector => ['evaluate', selector]);
    await go(page, screen);
    assert.deepEqual(events.splice(0), [...navigation, 'evaluate', 'frame', 'frame', 0]);
    await go(page, screen, { batchClick: true });
    assert.deepEqual(events.splice(0), [...navigation, 'frame', 'frame', 0]);
  }
  functionalWaits(page, false);
  await go(page, 'desk', { batchClick: true });
  assert.deepEqual(events, ['evaluate', '.top-in [data-go="desk"]', 'evaluate', 'frame', 'frame', 30]);
});

test('a ready target still needs its requested screen and visible Results pane', async t => {
  const url = 'http://fixture/joe/', polls = [];
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  const context = {
    location: new URL('about:blank'),
    document: {
      readyState: 'complete', documentElement: { dataset: { ready: '1' } },
      body: { dataset: { screen: 'desk' } }, getElementById: id => ({ hidden: id !== 'resultsCurve' || polls.length < 2 }),
      fonts: { get ready() { assert.deepEqual(polls, [false, false, true]); return Promise.resolve(); } },
    },
    requestAnimationFrame: fn => fn(), setTimeout: fn => fn(),
  };
  const page = {
    s(method, params) { if (method === 'Page.navigate') context.location = new URL(params.url); },
    evaluate(source) {
      const value = runInNewContext(source, context);
      if (source.startsWith('Boolean(')) {
        polls.push(value);
        context.document.body.dataset.screen = 'results';
      }
      return value;
    },
  };
  await load(page, url, 'history?range=week', { direct: true });
  assert.deepEqual(polls, [false, false, true]);
});

test('a stalled board reports the screen, document state and render reasons at the existing deadline', async t => {
  const url = 'http://fixture/joe/';
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const context = {
    location: new URL('about:blank'),
    document: { readyState: 'complete', documentElement: { dataset: { ready: '0' } } },
    window: { __joedesk: { renders: 1, timings: [{ reason: 'data-accept' }] } },
  };
  const page = {
    async s(method, params) { if (method === 'Page.navigate') context.location = new URL(params.url); },
    async evaluate(source) {
      if (source.startsWith('Boolean(')) now += 15001;
      return runInNewContext(source, context);
    },
  };
  await assert.rejects(load(page, url, 'settings', { direct: true }),
    /#settings: timed out waiting.*"target":true.*"document":"complete".*"ready":"0".*"renders":1.*data-accept/);
});

test('the fixed board week is isolated per case, including the snapshot’s shared last point', () => {
  const first = scenario();
  const original = JSON.stringify(first);
  const method = first.snapshot.desks[0].accounting.method;
  first.snapshot.desks[0].money.equity.amount = '0';
  first.history.points[0].desks.j.historyBasis = 'j.paper.v1';
  first.history.points[1].desks.joe.money.openPnl.amount = 'changed';
  first.history.points[2].desks.joel.money.dayPnl.currency = 'USD';
  first.history.points[3].totals.totalPnl.amount = 'changed';
  first.history.points.pop();

  const next = scenario(NOW);
  assert.ok(JSON.stringify(next) === original, 'every field of the next week is independent');
  assert.equal(next.snapshot.desks[0].money, next.history.points.at(-1).desks.j.money);
  assert.equal(next.snapshot.totals, next.history.points.at(-1).totals);

  const short = scenario(NOW, { historyFrom: at(NOW, -240), stepMinutes: 1 });
  assert.equal(short.history.points.length, 4);
  const later = scenario(at(NOW, 60));
  assert.equal(later.snapshot.generatedAt, at(NOW, 60));
  assert.equal(later.snapshot.safety.gateway.checkedAt, at(NOW, 51));
  assert.equal(later.history.generatedAt, next.history.generatedAt);
  assert.equal(later.snapshot.desks[0].accounting, later.history.points[0].desks.j.accounting);
  later.snapshot.desks[0].accounting.method = 'changed';
  assert.equal(next.snapshot.desks[0].accounting.method, method);
  assert.ok(JSON.stringify(scenario()) === original, 'neither week shares the cached accounting record');
});

test('board history keeps the grid across outages and rejects unusable steps, dates and empty windows', () => {
  const historyFrom = at(NOW, -240);
  const { history } = scenario(NOW, { historyFrom, stepMinutes: 1, outage: [at(NOW, -181), at(NOW, -120)] });
  assert.deepEqual(history.points.map(p => p.t), [-240, -120, -60].map(seconds => at(NOW, seconds)));
  const options = { historyFrom, stepMinutes: 4 };
  assert.equal(scenario(at(NOW, 29), options).history.generatedAt, historyFrom);
  assert.equal(scenario(at(NOW, 30), options).history.generatedAt, NOW);
  for (const stepMinutes of [0, -1, NaN, Infinity, '1', 1e-10]) {
    assert.throws(() => scenario(NOW, { historyFrom, stepMinutes }), /history step/);
  }
  assert.throws(() => scenario(NOW, { historyFrom: NOW }), /history start/);
  for (const make of [scenario, accountScenario]) {
    assert.throws(() => make('invalid'), /scenario time/);
    for (const outage of [null, [], [NOW], ['bad', NOW], [NOW, historyFrom]]) {
      assert.throws(() => make(NOW, { outage }), /fixture outage/);
    }
    assert.throws(() => make(NOW, { outage: [at(NOW, -8 * 86400), NOW] }), /history points outside outage/);
  }
  assert.throws(() => accountScenario(NOW, { closeDays: Infinity }), /close days/);
});

test('the largest Account fixture preserves the budget data and shares read-only rows across validations', () => {
  const options = { largest: true };
  const fixture = accountScenario(NOW, options);
  const { short, daily } = fixture;
  assert.equal(short.points.length, 9990);
  assert.equal(daily.days.length, ACCOUNT_CLOSES_DAYS);
  // Full serialized fixture at fdca5b90, including row order and decimal strings.
  const json = JSON.stringify(fixture);
  assert.equal(Buffer.byteLength(json), 7273473);
  assert.equal(createHash('sha256').update(json).digest('hex'), '346b3722b3e4f4d798b0af7d56172a3c5f2a46ca9871293e3422c526ac766612');

  assert.ok(!Object.isFrozen(options));
  for (const value of [fixture, short, short.points, daily, daily.days]) assert.ok(Object.isFrozen(value));
  assert.ok(short.points.every(isImmutableJson));
  assert.ok(daily.days.every(isImmutableJson));
  assert.throws(() => { short.points[0].account.cash.amount = '0'; }, TypeError);
  assert.throws(() => { daily.days.at(-1).equity.amount = '0'; }, TypeError);
  for (let pass = 0; pass < 3; pass++) {
    assert.equal(validateAccountHistory(short), short);
    assert.equal(validateAccountCloses(daily), daily);
  }
  assert.ok(JSON.stringify(fixture) === json);

  // Even previously validated rows must fit the current envelope and sequence.
  assert.throws(() => validateAccountHistory({ ...short, receivedAt: NOW }), /contract_invalid/);
  assert.throws(() => validateAccountCloses({ ...daily, timeZone: 'UTC' }), /contract_invalid/);
  assert.throws(() => validateAccountHistory({ ...short, points: short.points.slice(0, 2).reverse() }), /contract_invalid/);
  assert.throws(() => validateAccountCloses({ ...daily, days: daily.days.slice(0, 2).reverse() }), /contract_invalid/);
});

test('default and custom Account fixtures stay independent and boards recheck edits and row order', async t => {
  const root = boardRoot(t);
  const custom = { closeDays: 3, outage: [NOW, NOW] };
  for (const options of [undefined, custom]) {
    const accountHistory = accountScenario(NOW, options);
    const original = JSON.stringify(accountHistory);
    const { short: { points }, daily: { days } } = accountHistory;
    const open = async () => {
      const board = await startBoard({ accountHistory });
      await board.close();
    };
    await open();
    for (const [rows, cell] of [[points, points[0].account.equity], [days, days[0].cash]]) {
      cell.currency = 'USD';
      await assert.rejects(open, /contract_invalid/);
      cell.currency = 'EUR';
      rows.reverse();
      await assert.rejects(open, /contract_invalid/);
      rows.reverse();
    }
    points[0].account.cash.amount = '0';
    days[0].equity.amount = '0';
    days.pop();
    assert.ok(JSON.stringify(accountScenario(NOW, options)) === original);
  }
  assert.ok(!Object.isFrozen(custom) && !Object.isFrozen(custom.outage));
  assert.deepEqual(readdirSync(root), []);
});

test('each Account range gets its own drawing and layout, including both visits to 1M', async () => {
  const clicks = [];
  let frame = 0;
  const context = {
    document: { querySelector(selector) {
      const [, range] = selector.match(/^#acctRanges \[data-acct-range="(\w+)"\]$/);
      return { click() {
        assert.equal(frame, 2 * clicks.length);
        clicks.push(range);
      } };
    } },
    requestAnimationFrame(done) { done(++frame); },
    read(view) {
      assert.equal(view, 'range');
      return { range: clicks.at(-1), frame };
    },
    __audit: { rects: selectors => selectors.map(key => ({ key, top: frame === 6 ? 4 : 0 })) },
  };
  const readings = structuredClone(await runInNewContext(`(${readAccountRanges})(['#acctChart'], read)`, context));
  assert.deepEqual(clicks, ['1D', '5D', '1M', '6M', 'YTD', '1Y', 'All', '1M']);
  assert.deepEqual(readings.map(row => row.r), clicks);
  assert.deepEqual(readings.map(row => row.state), clicks.map((range, i) => ({ range, frame: 2 * (i + 1) })));
  assert.deepEqual(readings.map(row => row.boxes[0].top), [0, 0, 4, 0, 0, 0, 0, 0]);
});

test('returning from Settings uses Desk navigation and settles only changed disclosures', async () => {
  const events = [], body = { dataset: { screen: 'settings' } };
  let expanded = false, navigates = true;
  const document = {
    body,
    querySelector(selector) {
      if (selector === '#scr-desk.on') return body.dataset.screen === 'desk' ? {} : null;
      assert.equal(selector, '.top-in [data-go="desk"]');
      return { click() { if (navigates) body.dataset.screen = 'desk'; events.push('desk'); } };
    },
    querySelectorAll(selector) {
      assert.equal(selector, '[data-desk-disclosure]');
      return [{ getAttribute: () => String(expanded), click() { expanded = !expanded; events.push('open'); } }];
    },
  };
  const page = {
    async s(method, params) {
      assert.equal(method, 'Input.dispatchMouseEvent');
      assert.deepEqual(params, { type: 'mouseMoved', x: 0, y: 0 });
      events.push('away');
    },
    evaluate: source => runInNewContext(source, {
      document, requestAnimationFrame(done) { events.push('frame'); done(); }, setTimeout: done => done(),
    }),
  };
  await returnToDesk(page);
  assert.deepEqual(events, ['away', 'desk', 'frame', 'frame', 'open', 'frame', 'frame']);
  events.length = 0;
  body.dataset.screen = 'settings';
  await returnToDesk(page);
  assert.deepEqual(events, ['away', 'desk', 'frame', 'frame']);

  navigates = false;
  body.dataset.screen = 'settings';
  await assert.rejects(returnToDesk(page), /Desk did not reopen/);
});
