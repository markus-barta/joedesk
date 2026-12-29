import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { emptyContinuity } from '../public/joe/history-continuity.js';
import { historyEnvelope, measureHistory } from '../server/history.mjs';
import { ACTOR, NOW, at, valid } from '../scripts/browser/board.mjs';
import { withFixtureClock } from '../scripts/browser/board-run.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { press } from '../scripts/browser/history-controls.mjs';
import { configure, functionalWaits, load, waitFor } from '../scripts/browser/shots.mjs';
import { boardHttpFixture } from './board-http-fixture.mjs';

const first = 'Wed 14\u00a0Oct, 18:50 Vienna time\nJ €\u00a05.000,00 observed';
const estimated = 'Wed 14\u00a0Oct, 19:10 Vienna time\nJ €\u00a04.990,00 estimated between readings\nThinned or not reported: coverage unknown';
const observed = 'Wed 14\u00a0Oct, 19:30 Vienna time\nJ €\u00a04.980,00 observed';

async function readings(page, url, viewport) {
  const start = page.requests.length;
  await configure(page, viewport, 'light');
  await withFixtureClock(page, () => load(page, url, 'results?view=curve&range=fit&desk=j&mode=money', { direct: true }));
  await waitFor(page, 'document.querySelector("#histChart > svg")');
  await page.evaluate("document.getElementById('histChart').focus()");
  async function read(key) {
    await press(page, key);
    const { tip, live, ...view } = await readAfterPaint(page, '', `(() => {
      const tip = document.getElementById('histTip'), live = document.getElementById('histLive');
      return { width: innerWidth, height: innerHeight, worker: window.__joedesk.worker(),
        focus: document.activeElement.id, visible: tip.classList.contains('on') && tip.checkVisibility(),
        ariaLive: live.getAttribute('aria-live'), tip: tip.innerText, live: live.textContent };
    })()`);
    assert.deepEqual(view, { width: viewport.width, height: viewport.height, worker: true,
      focus: 'histChart', visible: true, ariaLive: 'polite' });
    assert.equal(live, tip);
    return tip;
  }
  assert.equal(await read('Home'), first);
  const next = await read('ArrowRight');
  assert.ok(page.requests.slice(start).some(r => r.worker && r.url === url + 'history-continuity.json'));
  return next;
}

test('Results Curve shows and announces unknown coverage for duplicate stored fields until a clean reopen', async t => {
  const browser = await launch({ commandTimeout: 30000 });
  t.after(() => browser.close());
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  const { dataDir, listen } = boardHttpFixture(t, 'joed-continuity-keys-browser-');
  const points = [[-52, '5000'], [-12, '4980'], [0, '4981.2']].map(([minutes, amount]) => ({
    t: at(NOW, minutes * 60), desks: { j: { money: { equity: { amount, currency: 'EUR' } } } }, totals: {},
  }));
  const history = { schema: valid.history.schema, seq: 3, generatedAt: NOW, receivedAt: NOW,
    compactedThrough: points[1].t, points };
  measureHistory(history);
  const original = Buffer.from(JSON.stringify(historyEnvelope(history)));
  const historyFile = join(dataDir, 'history-state.json'), file = join(dataDir, 'history-continuity.json');
  const proof = { ...emptyContinuity(3), intervals: [[points[0].t, points[1].t]] };
  const damaged = Buffer.from(`{"historySeq":4,${JSON.stringify(proof).slice(1)}`);
  writeFileSync(historyFile, original);

  async function open(body) {
    writeFileSync(file, body, { flag: 'wx' });
    const { origin, server } = await listen({ clock: () => NOW });
    const url = origin + '/joe/';
    const phone = await readings(page, url, { width: 360, height: 844, mobile: true });
    const desktop = await readings(page, url, { width: 1440, height: 900, mobile: false });
    assert.deepEqual(page.errors, []);
    assert.equal(page.requests.filter(r => r.method !== 'GET').length, 0);
    assert.ok(readFileSync(historyFile).equals(original));
    return { claims: server.readModel.historyContinuity().intervals.length, phone, desktop };
  }
  assert.deepEqual(await open(damaged), { claims: 0, phone: estimated, desktop: estimated });
  const copies = readdirSync(dataDir).filter(name => name.startsWith('history-continuity.json.damaged-'));
  assert.equal(copies.length, 1);
  assert.ok(readFileSync(join(dataDir, copies[0])).equals(damaged));
  assert.deepEqual(await open(JSON.stringify(proof)), { claims: 1, phone: observed, desktop: observed });
});
