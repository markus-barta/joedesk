// Exercise the same list that renders on Results > Curve, including restored
// observations from earlier releases. All actions and timestamps are synthetic.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { createObservedEvents, OBSERVED_EVENTS_KEY, SHOWN_EVENTS } = await import('../public/joe/events.js');
const { eventsHtml } = await builders('history.js', ['eventsHtml']);
const html = readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8');
const at = seconds => new Date(Date.parse('2026-10-25T00:30:00.000Z') + seconds * 1000).toISOString();
const desk = { id: 'j', state: 'working', action: 'Watching' };
const snapshot = (seconds, ...desks) => ({ generatedAt: at(seconds), desks, source: { label: 'Paper book' } });

function view(storage = null) {
  const list = htmlDocument(html).getElementById('events');
  const events = createObservedEvents(storage, list);
  return { events, list, title: () => list.parentElement.querySelector('h2').textContent,
    render() {
      list.innerHTML = eventsHtml({ events });
      return list.querySelectorAll('li');
    } };
}

function stored(events) {
  let value = JSON.stringify({ schema: 'inspr.joe.observed-events.v1', events });
  return {
    getItem(key) { assert.equal(key, OBSERVED_EVENTS_KEY); return value; },
    setItem(key, next) { assert.equal(key, OBSERVED_EVENTS_KEY); value = next; },
    records: () => JSON.parse(value).events,
  };
}

test('decision timeline: report and explanation stay together at the observed Vienna time, newest first', () => {
  const storage = stored([]), page = view(storage);
  assert.match(page.render()[0].textContent, /Waiting for the first snapshot/);
  page.events.observe(snapshot(-30, desk));
  assert.match(page.render()[0].textContent, /Baseline recorded/);
  const learning = { status: 'iterating', headline: 'Shorter hold', detail: 'Compare exit times', iteration: 4 };
  page.events.observe(snapshot(0, { ...desk, action: 'Sold 5 BAC at the exit rule.', learning }));
  page.events.observe(snapshot(3600, { ...desk, state: 'sit-out', action: 'Spread too wide.', issues: ['market_closed'], learning }));
  page.events.observe(snapshot(60, desk)); // Replayed earlier update.
  const raw = storage.records();
  assert.deepEqual(raw.map(e => e.kind), ['action', 'learning', 'state', 'issues']);
  const [latest, trade, extra] = page.render();
  assert.equal(page.title(), 'Decision timeline');
  assert.equal(extra, undefined);
  assert.equal(latest.querySelector('div > div').textContent, 'Now sitting out: Spread too wide.\nIssue · Market closed');
  assert.match(latest.querySelector('.m').textContent, /Sun 25\sOct, 02:30 CET · J · state · Paper book/);
  assert.equal(trade.querySelector('div > div').textContent, 'Sold 5 BAC at the exit rule.\nLearning · Shorter hold · Compare exit times · round 4');
  assert.match(trade.querySelector('.m').textContent, /Sun 25\sOct, 02:30 CEST · J · what it does · Paper book/);
  assert.deepEqual(view(storage).events.recent(), page.events.recent());
  assert.deepEqual(storage.records(), raw, 'display never rewrites the four source events');
});

test('decision timeline: keep other desks, sources and instants separate, even in one displayed minute', () => {
  const base = { deskId: 'joe', snapshotAt: at(0), sourceLabel: 'Paper book' };
  const page = view(stored([
    { ...base, kind: 'issues', summary: 'Different instant', snapshotAt: at(10) },
    { ...base, kind: 'action', summary: 'Bought 2 DEMO.' },
    { ...base, kind: 'issues', summary: 'Other desk', deskId: 'joel' },
    { ...base, kind: 'learning', summary: 'Other source', sourceLabel: 'Older book' },
    { ...base, kind: 'issues', summary: 'Broker connection down' },
    null, { ...base, snapshotAt: 'bad time', kind: 'action', summary: 'Bad record' },
  ]));
  assert.deepEqual(page.events.recent().map(e => e.summary), [
    'Different instant', 'Bought 2 DEMO.\nIssue · Broker connection down', 'Other source', 'Other desk',
  ]);
  assert.equal(page.render().length, 4);
});

test('decision timeline: cap whole decisions, never invent a reason or promote a valuation or holding', () => {
  const page = view();
  page.events.observe(snapshot(0, desk));
  for (let i = 1; i <= SHOWN_EVENTS + 1; i++) {
    page.events.observe(snapshot(i, { ...desk, action: `Watching setup ${i}.`, issues: [i % 2 ? 'market_closed' : 'halt_on'] }));
  }
  const rows = page.events.recent();
  assert.equal(rows.length, SHOWN_EVENTS);
  assert.equal(rows.at(-1).summary, 'Watching setup 2.\nIssue · Emergency stop is on');
  assert.deepEqual(page.events.recent(1), [rows[0]]);
  page.events.observe({ ...snapshot(100, { ...desk, action: 'Paper desk values are available.' }),
    positions: { rows: ['SXR8', 'TSLA'].map(symbol => ({ scope: 'keep', symbol })) } });
  assert.deepEqual(page.events.recent(), rows);
  page.events.observe(snapshot(110, { ...desk, action: 'Sold 3 DEMO.' }));
  assert.equal(page.events.recent(1)[0].summary, 'Sold 3 DEMO.');
  assert.equal(page.render().length, SHOWN_EVENTS);
  assert.doesNotMatch(page.list.textContent, /SXR8|TSLA|Paper desk values/);
  assert.equal(page.list.querySelector('button, a, input'), null);
});

test('decision timeline: diagnostic echoes remain diagnostics and supplied text stays inert', () => {
  const page = view();
  page.events.observe(snapshot(0, desk));
  page.events.observe(snapshot(10, { ...desk, action: 'Market closed', issues: ['market_closed'] }));
  assert.equal(page.render().length, 2);
  assert.equal(page.title(), 'Desk changes');
  const action = 'Sold 2 DEMO. <button>More</button>';
  page.events.observe(snapshot(20, { ...desk, action, issues: ['<img src=x>'] }));
  const [entry] = page.render();
  assert.equal(entry.querySelector('div > div').textContent, `${action}\nIssue · <img src=x>`);
  assert.equal(page.list.querySelector('button, img, a, input'), null);
});

test('decision timeline: the heading follows visible decisions and returns to Desk changes for issues alone', () => {
  const page = view(), learning = { headline: 'Shorter hold', iteration: 1 };
  page.events.observe(snapshot(0, { ...desk, learning }));
  page.events.observe(snapshot(1, { ...desk, action: 'Watching the spread.' }));
  assert.equal(page.render()[0].querySelector('div > div').textContent, 'Watching the spread.\nLearning update not supplied');
  assert.equal(page.title(), 'Decision timeline');
  for (let i = 0; i < SHOWN_EVENTS; i++) {
    page.events.observe(snapshot(2 + i, { ...desk, action: 'Watching the spread.', issues: [i % 2 ? 'market_closed' : 'halt_on'] }));
  }
  assert.equal(page.render().length, SHOWN_EVENTS);
  assert.equal(page.title(), 'Desk changes');
  assert.match(page.list.parentElement.querySelector('.sub').textContent, /while JoeDesk was open/);
});
