import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { NOW, scenario } from '../scripts/browser/board.mjs';
import { createResultsFixtures } from '../scripts/browser/results.mjs';
import { MOUSE, VIEWPORTS } from '../scripts/browser/shots.mjs';
import './fixtures/preview-dom.mjs';

const { quietJoelResults, readSessionView, sessionViews } = await import('../scripts/browser/desk-sessions.mjs');

test('Desk checks stale bars once at 1440 light, between the last live desktop and a fresh phone', () => {
  const views = sessionViews(true);
  const index = views.findLastIndex(view => !view.viewport.mobile);
  assert.deepEqual(views.filter(view => view.staleAfter), [views[index]]);
  assert.deepEqual(views[index].staleAfter, { viewport: VIEWPORTS[0], theme: 'light', reload: false });
  assert.equal(views[index + 1].reload, true);
  assert.ok(!sessionViews(false).some(view => view.staleAfter));
});

test('Desk reuses settled loads, settles resizes and waits for late layouts before measuring', async () => {
  const events = [], url = 'http://fixture/joe/';
  let expanded = false, late = false;
  const button = {
    getAttribute: () => String(expanded),
    click() { expanded = true; events.push('click'); },
  };
  const context = {
    document: { querySelector: () => expanded ? null : button, querySelectorAll: () => [button] },
    window: {
      scrollTo(x, y) { events.push([x, y]); },
      __joedesk: { refresh(kind) { events.push(kind); } },
    },
    ready() {
      events.push('ready');
      if (late) { late = false; return false; }
      return true;
    },
    measure() { events.push('measure'); return expanded; },
  };
  const page = {
    async s(method, params) {
      if (method === 'Page.navigate') events.push(params.url);
      if (method === 'Emulation.setDeviceMetricsOverride') events.push(params.width);
      if (method === 'Emulation.setEmulatedMedia') events.push(params.features[0].value);
    },
    async evaluate(source) {
      if (source.includes('matchMedia')) return MOUSE;
      if (source.includes('location.origin')) return false;
      if (source.includes('location.href') || source.includes('dataset.ready')) return true;
      if (source.includes('document.fonts.ready')) return events.push('fonts');
      if (source.includes('requestAnimationFrame')) return events.push('settle');
      if (source.includes('ready()') && source.includes('measure()')) events.push('combined');
      return runInNewContext(source, context);
    },
  };
  const [first, dark, narrow] = sessionViews(true);
  const show = view => readSessionView(page, url, view, 'ready()', 'measure()');
  assert.equal(await show(first), true);
  assert.deepEqual(events.splice(0), [1440, 'light', url + '#desk', 'fonts', 'click', 'settle', 'combined', 'ready', 'measure']);
  assert.equal(await show(dark), true);
  assert.deepEqual(events.splice(0), [1440, 'dark', [0, 0], 'state', 'settle', 'combined', 'ready', 'measure']);
  late = true;
  assert.equal(await show(narrow), true);
  assert.deepEqual(events, [1024, 'light', [0, 0], 'state', 'settle', 'combined', 'ready', 'ready', 'settle', 'measure']);
});

test('quiet Joel reuses the live design without rewriting its trade summaries', () => {
  let builds = 0;
  const fixtures = createResultsFixtures(when => { builds++; return scenario(when); });
  const live = fixtures.record();
  const quiet = quietJoelResults(NOW, when => {
    assert.equal(when, NOW);
    return { ...fixtures.record(), seq: live.seq + 1 };
  });
  assert.equal(quiet.seq, live.seq + 1);
  assert.ok(live.days.some(day => day.desks.joel.trades > 0));
  assert.deepEqual(quiet.trades, live.trades.filter(trade => trade.desk !== 'joel'));
  assert.ok(quiet.days.every(day => day.desks.joel.trades === 0 && day.desks.joel.realisedNet.amount === '0' && day.desks.joel.fees.amount === '0'));
  assert.deepEqual(fixtures.record(), live);
  assert.equal(builds, 1);
});
