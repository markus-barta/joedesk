import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { acceptSnapshot } from '../contracts/accept.mjs';
import { at, ingress } from '../scripts/browser/board.mjs';
import { WIDE_FONT } from '../scripts/browser/gate.mjs';
import { deskRankingInitial, deskRankingSnapshot, phaseBViews, showPhaseB } from '../scripts/browser/phase-b.mjs';
import { functionalWaits } from '../scripts/browser/shots.mjs';

const fixtures = JSON.parse(readFileSync(new URL('../fixtures/phase-b.json', import.meta.url)));

test('Phase B keeps both fonts and themes at every width, isolating mixed recoveries and the phone layout', () => {
  const expected = [1440, 1024, 390, 360].flatMap(width =>
    ['light', 'dark'].flatMap(theme => [null, WIDE_FONT].map(font => [width, theme, font])));
  for (const mixed of [false, true]) {
    const views = phaseBViews(mixed);
    assert.deepEqual(views.map(v => [v.viewport.width, v.theme, v.font]), expected);
    const fixture = mixed ? fixtures.mixed : fixtures.exact;
    let previous = null;
    for (const [index, { data, reuse }] of views.entries()) {
      assert.equal(reuse, !mixed && index !== 0 && index !== 8);
      if (!reuse) previous = null;
      previous = acceptSnapshot('data', data, previous, fixture.receivedAt);
      assert.equal(previous.status, 200);
      assert.deepEqual(previous.value, { ...fixture, seq: fixture.seq + (mixed ? 0 : index % 8) });
    }
  }
});

test('each ranking interaction restores Joe before a fresh ten-second change on the same board', () => {
  const original = ingress(fixtures.exact);
  assert.deepEqual(deskRankingInitial(0), original);
  let previous = null;
  // The phone runs three interactions per theme, the longest sequence.
  for (let i = 0; i < 6; i++) {
    const initial = deskRankingInitial(i), next = deskRankingSnapshot(initial);
    assert.equal(initial.desks.find(d => d.id === 'joe').money.totalPnl.amount, '-25');
    assert.equal(next.desks.find(d => d.id === 'joe').money.totalPnl.amount, '300');
    assert.equal(initial.pnlSources.day.periodStart, original.pnlSources.day.periodStart);
    assert.equal(initial.safety.gateway.checkedAt, initial.generatedAt);
    assert.ok(initial.positions.rows.every(row => row.updatedAt === initial.generatedAt));
    assert.equal(next.generatedAt, at(initial.generatedAt, 10));
    for (const data of [initial, next]) {
      previous = acceptSnapshot('data', data, previous, data.generatedAt);
      assert.equal(previous.status, 200, previous.reason);
    }
  }
});

test('Phase B waits for the intended document, resets the wide font and settles both fresh and reused views', async () => {
  const url = 'http://fixture/joe/', events = [];
  let open = false;
  const button = { getAttribute: () => String(open), click() { open = true; events.push('open'); } };
  const context = {
    location: { href: 'http://previous/joe/#desk' },
    document: {
      readyState: 'complete',
      documentElement: { dataset: { ready: '1' }, style: { setProperty: (key, value) => events.push([key, value]) } },
      fonts: { get ready() { events.push('fonts'); return Promise.resolve(); } },
      querySelector: () => open ? null : button, querySelectorAll: () => [button],
    },
    window: { scrollTo: (x, y) => events.push([x, y]), __joedesk: { refresh: kind => events.push(kind) } },
    requestAnimationFrame(fn) { events.push('frame'); fn(); },
    setTimeout(fn) { fn(); },
  };
  const page = {
    async s(method, params) { if (method === 'Page.navigate') events.push(params.url); },
    async evaluate(source) {
      const value = await runInNewContext(source, context);
      if (value === false && context.location.href !== url + '#desk') {
        events.push('previous document rejected');
        context.location.href = url + '#desk';
      }
      return value;
    },
  };
  functionalWaits(page);
  await showPhaseB(page, url, { reuse: false, font: WIDE_FONT });
  assert.deepEqual(events.splice(0), [url + '#desk', 'previous document rejected', [0, 0],
    ['--font', WIDE_FONT], 'fonts', 'open', 'frame', 'frame']);
  await showPhaseB(page, url, { reuse: true, font: null });
  assert.deepEqual(events, [[0, 0], ['--font', ''], 'state', 'fonts', 'frame', 'frame']);
});
