import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { NOW, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { returnToDesk } from '../scripts/browser/board-run.mjs';
import { readAccountRanges } from '../scripts/browser/account-hero.mjs';
import { functionalWaits, load } from '../scripts/browser/shots.mjs';

test('board startup removes its private store after either a fixture or a listen failure', async t => {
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
  const failed = Error('cannot listen');
  t.mock.method(Server.prototype, 'listen', function () {
    assert.equal(readdirSync(root).length, 1);
    queueMicrotask(() => this.emit('error', failed));
    return this;
  });
  await assert.rejects(startBoard({ fleetConfigRaw: {} }), { code: 'ERR_INVALID_ARG_TYPE' });
  assert.deepEqual(readdirSync(root), []);
  await assert.rejects(startBoard(), failed);
  assert.deepEqual(readdirSync(root), []);
});

test('P3/P5 skip the blank only across origins and start a single font and paint wait on the new board', async () => {
  const url = 'http://fixture/joe/', events = [];
  const context = {
    location: new URL('http://previous/joe/#desk'),
    document: {
      readyState: 'complete', documentElement: { dataset: { ready: '1' } },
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
  const original = structuredClone(first);
  first.snapshot.desks[0].money.equity.amount = '0';
  first.history.points[0].desks.j.historyBasis = 'j.paper.v1';
  first.history.points.pop();

  const next = scenario(NOW);
  assert.deepEqual(next, original);
  assert.equal(next.snapshot.desks[0].money, next.history.points.at(-1).desks.j.money);
  assert.equal(next.snapshot.totals, next.history.points.at(-1).totals);

  const short = scenario(NOW, { historyFrom: at(NOW, -240), stepMinutes: 1 });
  assert.equal(short.history.points.length, 4);
  assert.equal(scenario(at(NOW, 60)).snapshot.generatedAt, at(NOW, 60));
  assert.deepEqual(scenario(), original);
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
