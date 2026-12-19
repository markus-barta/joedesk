import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { NOW, at, scenario } from '../scripts/browser/board.mjs';
import { returnToDesk } from '../scripts/browser/board-run.mjs';
import { readAccountRanges } from '../scripts/browser/account-hero.mjs';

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
