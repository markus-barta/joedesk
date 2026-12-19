import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { acceptSnapshot } from '../contracts/accept.mjs';
import { WIDE_FONT } from '../scripts/browser/gate.mjs';
import { readHistorySwitches } from '../scripts/browser/history-controls.mjs';
import { phaseBFonts } from '../scripts/browser/phase-b.mjs';
import './fixtures/preview-dom.mjs';

const { sessionViews } = await import('../scripts/browser/desk-sessions.mjs');

test('History reads each switch after its frame, including a transient shift and both All clicks', async () => {
  const clicks = [], location = { hash: '' };
  let frame = 0;
  const context = {
    location, URLSearchParams,
    MouseEvent: class { constructor(type, options) { Object.assign(this, { type }, options); } },
    document: { querySelector(selector) {
      return { dispatchEvent(event) {
        assert.equal(event.type, 'click');
        assert.equal(event.bubbles, true);
        assert.equal(clicks.length, frame);
        const [, kind, value] = selector.match(/^\.hist-tools \[data-(range|hdesk)="(\w+)"\]$/);
        clicks.push(`${event.shiftKey ? 'Shift+' : ''}${kind}:${value}`);
      } };
    } },
    requestAnimationFrame(done) {
      location.hash = `#results?view=curve&desk=observed-${++frame}`;
      done();
    },
    __audit: { rects: selectors => selectors.map(key => ({ key, top: frame === 7 ? 3 : 0 })) },
  };
  const readings = structuredClone(await runInNewContext(`(${readHistorySwitches})(['#histChart'])`, context));
  assert.deepEqual(clicks, [
    'range:1d', 'range:all', 'range:1m', 'range:ytd', 'hdesk:j', 'hdesk:joel', 'Shift+hdesk:j',
    'hdesk:all', 'hdesk:joe', 'Shift+hdesk:joe', 'hdesk:all', 'hdesk:all', 'range:1w',
  ]);
  assert.deepEqual(readings.map(r => r.desk), clicks.map((_, i) => `observed-${i + 1}`));
  assert.deepEqual(readings.map(r => r.expected).filter(Boolean), ['j', 'joel', 'j,joel', 'all', 'joe', 'none', 'all', 'all']);
  assert.deepEqual(readings.filter(r => r.boxes[0].top).map(r => r.step), ['[data-hdesk="j"]']);
});

test('each Desk session starts fresh, isolates phone navigation and retains every viewport and theme', () => {
  const names = ['1440', '1024', '390', '360'].flatMap(width => [`${width}-light`, `${width}-dark`]);
  const name = v => `${v.viewport.name}-${v.theme}`;
  for (const live of [true, false]) {
    const views = sessionViews(live);
    assert.deepEqual(views.map(name), names);
    assert.deepEqual(views.filter(v => v.touch).map(name), live ? names.slice(4) : []);
    assert.deepEqual(views.filter(v => v.reload).map(name), live ? ['1440-light', ...names.slice(4)] : ['1440-light', '390-light']);
  }
});

test('Phase B submits both fonts and shares only the unchanged exact fixture', () => {
  const fixtures = JSON.parse(readFileSync(new URL('../fixtures/phase-b.json', import.meta.url)));
  for (const mixed of [false, true]) {
    const fixture = mixed ? fixtures.mixed : fixtures.exact;
    const fonts = phaseBFonts(mixed);
    assert.deepEqual(fonts.map(f => [f.font, f.reuse]), [[null, false], [WIDE_FONT, !mixed]]);
    let previous;
    for (const { data, reuse } of fonts) {
      const accepted = acceptSnapshot('data', data, reuse ? previous : null, fixture.receivedAt);
      assert.equal(accepted.status, 200);
      assert.deepEqual(accepted.value, { ...fixture, seq: fixture.seq + Number(reuse) });
      previous = accepted;
    }
  }
});
