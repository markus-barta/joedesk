// One Chrome session, fresh loopback boards reading the same private store.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, ingress, valid } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { openResultsBoard } from '../scripts/browser/results.mjs';
import { configure, functionalWaits, waitFor } from '../scripts/browser/shots.mjs';
import { createReadModel } from '../server/read-model.mjs';
import { boardHttpFixture } from './board-http-fixture.mjs';

const phone = { width: 360, height: 844, mobile: true }, desktop = { width: 1440, height: 900, mobile: false };

function readResults() {
  const screen = document.querySelector('#scr-results');
  return {
    viewport: [innerWidth, innerHeight], screen: document.body.dataset.screen, worker: window.__joedesk.worker(),
    closed: /Closed trades\s+−€\s*1,00\b/.test(screen.innerText),
    rejected: document.body.innerText.includes('Results are unavailable: last update was rejected.'),
    // Include hidden content so a stale total cannot survive behind the alert.
    amount: /€\s*(?:1|12),00/.test(screen.textContent),
  };
}

test('Results replaces the closed-trade total on an ambiguous store and restores it on phone and desktop', async t => {
  const browser = await launchDeskBrowser();
  t.after(() => closeBoardRun(browser, []));
  const { dataDir, listen } = boardHttpFixture(t, 'joed-results-chrome-');
  const clock = () => NOW, file = join(dataDir, 'results-state.json');
  assert.equal(createReadModel({ dataDir, clock }).accept(ingress(valid.data)).ok, true);
  const clean = JSON.stringify({ format: 'joedesk.results-store.v2',
    feed: { value: valid.results, generatedAdvancedAt: valid.results.receivedAt } });
  const conflict = clean.replace('"netEur":{', '"netEur":{"amount":"12",');
  assert.notEqual(conflict, clean);

  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  const methods = new Set(), actual = [], expected = [];
  for (const [stage, raw] of [['clean', clean], ['conflict', conflict], ['restored', clean]]) {
    writeFileSync(file, raw);
    const { server, origin } = await listen({ clock });
    const statuses = [];
    server.on('request', (req, res) => {
      methods.add(req.method);
      if (new URL(req.url, origin).pathname === '/joe/results.json') {
        res.on('finish', () => statuses.push(res.statusCode));
      }
    });
    for (const viewport of [phone, desktop]) {
      const start = statuses.length;
      await configure(page, viewport, 'light');
      await withFixtureClock(page, () => openResultsBoard(page, origin + '/joe/', 'results'));
      const view = '(' + readResults + ')()';
      await waitFor(page, '((r) => r.closed || r.rejected)(' + view + ')');
      const rendered = await readAfterPaint(page, '', view);
      const rejected = stage === 'conflict';
      actual.push({ stage, ...rendered, statuses: [...new Set(statuses.slice(start))] });
      expected.push({ stage, viewport: [viewport.width, viewport.height], screen: 'results', worker: true,
        closed: !rejected, rejected, amount: !rejected, statuses: [rejected ? 503 : 200] });
    }
    assert.deepEqual(readFileSync(file), Buffer.from(raw), stage);
  }
  assert.deepEqual([...methods], ['GET']);
  assert.deepEqual(page.errors, []);
  assert.deepEqual(actual, expected);
});
