// Exercise the same list that renders on Results > Curve, including restored
// observations from earlier releases. All actions and timestamps are synthetic.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { createObservedEvents, filterTimeline, timelineCounts, OBSERVED_EVENTS_KEY, SHOWN_EVENTS } = await import('../public/joe/events.js');
const { patch } = await import('../public/joe/ui.js');
const { eventsHtml } = await builders('history.js', ['eventsHtml']);
const html = readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8');
const start = Date.parse('2026-10-25T00:30:00.000Z');
const at = seconds => new Date(start + seconds * 1000).toISOString();
const desk = { id: 'j', state: 'working', action: 'Watching' };
const snapshot = (seconds, ...desks) => ({ generatedAt: at(seconds), desks, source: { label: 'Paper book' } });

// Parse the real page once. The preview DOM has no cloneNode, so copy
// just the list's panel with fresh attributes, styles and parent links.
const panelTemplate = htmlDocument(html).getElementById('events').parentElement;
function copyPanel(node, parent) {
  if (typeof node === 'string') return node;
  const copy = new node.constructor(node.tagName, { ...node.attributes }, parent);
  copy.children = node.children.map(child => copyPanel(child, copy));
  return copy;
}
function timelineDocument() {
  const doc = htmlDocument('');
  doc.children.push(copyPanel(panelTemplate, doc));
  return doc;
}

function view(storage = null) {
  const list = timelineDocument().getElementById('events');
  const events = createObservedEvents(storage, list);
  return { events, list, title: () => list.parentElement.querySelector('h2').textContent,
    render() {
      list.innerHTML = eventsHtml({ events });
      return list.querySelectorAll('li');
    } };
}

function stored(events) {
  let value = JSON.stringify({ schema: 'inspr.joe.observed-events.v1', events });
  let writes = 0;
  return {
    getItem(key) { assert.equal(key, OBSERVED_EVENTS_KEY); return value; },
    setItem(key, next) { assert.equal(key, OBSERVED_EVENTS_KEY); value = next; writes++; },
    writes: () => writes,
    records: () => JSON.parse(value).events,
  };
}

// Exercise the immediate change handler and the regular History patch that
// follows it. The preview DOM does not implement native select defaults.
function interactiveView(t, storage) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => { if (saved) Object.defineProperty(globalThis, 'document', saved); else delete globalThis.document; });
  globalThis.document = timelineDocument();
  const list = document.getElementById('events'), events = createObservedEvents(storage);
  t.after(events.dispose);
  const render = () => patch(list, eventsHtml({ events }));
  render();
  const panel = list.parentElement;
  const [desk, kind] = panel.querySelectorAll('select[aria-controls="events"]');
  assert.equal(desk.getAttribute('aria-label'), 'Filter events by desk');
  assert.equal(kind.getAttribute('aria-label'), 'Filter events by kind');
  const controls = desk.parentElement;
  for (const select of [desk, kind]) select.value = select.firstElementChild.getAttribute('value');
  const buttons = () => controls.querySelectorAll('button[aria-controls="events"]');
  return { list, events, controls, render, title: () => panel.querySelector('h2').textContent,
    status: () => controls.querySelector('[role="status"]').textContent.replaceAll('\u00a0', ' '),
    buttons, range: () => controls.querySelector('nav [aria-live="polite"]')?.textContent,
    summaries: () => list.querySelectorAll('li').map(li => li.querySelector('div > div').textContent),
    turn(label) {
      const button = buttons().find(b => b.textContent === label);
      assert.equal(button?.disabled, false, `${label} is available`);
      button.onclick();
      assert.equal(render(), false, 'History keeps the selected page and escaped markup on its next tick');
      assert.ok(list.querySelectorAll('li').length <= SHOWN_EVENTS);
    },
    choose(deskId, eventKind) {
      desk.value = deskId;
      kind.value = eventKind;
      controls.onchange();
      if (!list.hidden) assert.equal(render(), false, 'History keeps the filter’s escaped markup on its next tick');
    } };
}

const changes = n => Array.from({ length: n }, (_, i) => ({
  deskId: 'j', snapshotAt: at(i + 1), sourceLabel: 'Paper book', kind: 'action', summary: `Change ${i + 1}`,
}));

test('diagnostic-only pagination counts entries separately from desk updates and starts above 20 matches', t => {
  const storage = stored([]), page = interactiveView(t, storage);
  assert.equal(page.controls.querySelector('nav'), null);
  page.events.observe(snapshot(0, desk));
  for (let i = 1; i <= 20; i++) page.events.observe(snapshot(i, { ...desk, issues: [`Issue ${i}`] }));
  page.render();
  assert.equal(page.controls.hidden, true);
  assert.equal(page.controls.querySelector('nav'), null);
  assert.equal(page.summaries().length, 20);
  page.events.observe(snapshot(21, { ...desk, issues: ['Issue 21'], learning: { headline: 'Review', iteration: 1 } }));
  page.render();
  assert.equal(page.controls.hidden, false);
  assert.equal(page.range(), 'Entries 1–20 of 22');
  assert.equal(page.status(), '21 desk updates · Newest 20 entries shown\n0 decisions · 21 issues · 1 learning item');
  page.turn('Older');
  assert.equal(page.range(), 'Entries 21–22 of 22');
  assert.deepEqual(page.summaries(), ['Issue 2', 'Issue 1']);
  page.choose('all', 'issues');
  assert.equal(page.range(), 'Entries 1–20 of 21');
  assert.deepEqual(page.buttons().map(b => [b.textContent, b.disabled]), [['Newest', true], ['Newer', true], ['Older', false]]);
  page.turn('Older');
  assert.equal(page.range(), 'Entry 21 of 21');
  assert.deepEqual(page.summaries(), ['Issue 1']);
  assert.equal(page.status(), '21 desk updates\n0 decisions · 21 issues · 0 learning items');
  assert.deepEqual(page.buttons().map(b => b.disabled), [false, false, true]);
  page.turn('Newer');
  assert.equal(page.summaries()[0], 'Issue 21');
  page.choose('all', 'learning');
  assert.equal(page.controls.querySelector('nav'), null);
  assert.equal(storage.writes(), 21);
});

test('page through all matching decisions in both directions with their context and full counts', t => {
  const raw = changes(45).flatMap(row => [
    row, { ...row, kind: 'learning', summary: 'Review <button>why</button>' },
    { ...row, kind: 'issues', summary: 'Wide spread' }, { ...row, deskId: 'joe' },
  ]);
  const storage = stored(raw), page = interactiveView(t, storage);
  const expected = changes(45).reverse().map(e => `${e.summary}\nIssue · Wide spread\nLearning · Review <button>why</button>`);
  page.choose('j', 'issues');
  const first = page.summaries();
  page.turn('Older');
  const middle = page.summaries();
  assert.equal(page.range(), 'Entries 21–40 of 45');
  assert.equal(page.status(), '45 desk updates\n45 decisions · 45 issues · 45 learning items');
  assert.equal(page.list.querySelector('button'), null);
  assert.deepEqual(page.events.recent(20).map(e => e.summary), first);
  assert.deepEqual(page.events.recent(Infinity).map(e => e.summary), expected);
  assert.deepEqual(page.events.recent(0), []);
  assert.deepEqual(page.events.recent().map(e => e.summary), middle);
  page.turn('Older');
  assert.equal(page.range(), 'Entries 41–45 of 45');
  assert.deepEqual([...first, ...middle, ...page.summaries()], expected);
  page.turn('Newer');
  assert.deepEqual(page.summaries(), middle);
  page.turn('Newer');
  assert.deepEqual(page.summaries(), first);
  page.turn('Older');
  page.choose('all', 'decisions');
  assert.equal(page.range(), 'Entries 1–20 of 90');
  page.turn('Older');
  page.choose('j', 'issues');
  assert.deepEqual(page.summaries(), first);
  assert.equal(storage.writes(), 0);
  assert.deepEqual(storage.records(), raw);
});

test('older entries stay in place as matching and unrelated updates arrive, Newest resumes following', t => {
  const page = interactiveView(t, stored(changes(45)));
  page.choose('j', 'decisions');
  page.turn('Older');
  const middle = page.summaries();
  page.events.observe(snapshot(46, desk, { ...desk, id: 'joe' }));
  page.events.observe(snapshot(47, { ...desk, id: 'joe', action: 'Different desk' }));
  assert.equal(page.render(), false);
  assert.equal(page.range(), 'Entries 21–40 of 45');
  page.events.observe(snapshot(48, { ...desk, action: 'New arrival' }));
  assert.equal(page.render(), false);
  assert.equal(page.range(), 'Entries 22–41 of 46');
  assert.deepEqual(page.summaries(), middle);
  assert.equal(page.events.recent(1)[0].summary, 'New arrival');
  page.turn('Older');
  assert.deepEqual(page.summaries(), changes(5).reverse().map(e => e.summary));
  page.turn('Newer');
  assert.deepEqual(page.summaries(), middle);
  page.turn('Newest');
  assert.equal(page.summaries()[0], 'New arrival');
  assert.equal(page.range(), 'Entries 1–20 of 46');
  page.events.observe(snapshot(49, { ...desk, action: 'Following' }));
  page.render();
  assert.equal(page.summaries()[0], 'Following');
});

test('a replay can remove the last page of decisions without leaving an empty slice or stale controls', t => {
  const page = interactiveView(t, stored(changes(21)));
  page.choose('j', 'decisions');
  page.turn('Older');
  assert.deepEqual(page.summaries(), ['Change 1']);
  const buttons = page.buttons();
  page.events.observe(snapshot(0, desk));
  page.events.observe(snapshot(1, { ...desk, action: 'Replay' }));
  page.render();
  assert.deepEqual(page.summaries(), changes(21).reverse().slice(0, 20).map(e => e.summary));
  assert.equal(page.controls.querySelector('nav'), null);
  assert.ok(buttons.every(b => b.onclick === null));
  assert.equal(page.status(), '20 desk updates\n20 decisions · 0 issues · 0 learning items');
});

test('a page click between a replay and the next tick uses the regrouped result', t => {
  const page = interactiveView(t, stored(changes(21)));
  page.choose('j', 'decisions');
  page.events.observe(snapshot(0, desk));
  page.events.observe(snapshot(1, { ...desk, action: 'Replay' }));
  page.turn('Older');
  assert.equal(page.controls.querySelector('nav'), null);
  assert.equal(page.summaries().length, 20);
  assert.equal(page.summaries()[0], 'Change 21');
});

test('paging respects an inert board and retires handlers on remount and dispose', t => {
  const storage = stored(changes(40)), page = interactiveView(t, storage);
  const buttons = page.buttons();
  page.list.parentElement.setAttribute('inert', '');
  buttons.find(b => b.textContent === 'Older').onclick();
  assert.equal(page.range(), 'Entries 1–20 of 40');
  page.list.parentElement.removeAttribute('inert');
  page.turn('Older');
  assert.equal(page.range(), 'Entries 21–40 of 40');
  assert.equal(buttons.find(b => b.textContent === 'Older').disabled, true);
  const next = createObservedEvents(storage, page.list);
  t.after(next.dispose);
  assert.ok(buttons.every(b => b.onclick === null));
  patch(page.list, eventsHtml({ events: next }));
  const mounted = page.list.parentElement.querySelectorAll('button[aria-controls="events"]');
  assert.equal(mounted.length, 3);
  assert.equal(page.summaries()[0], 'Change 40');
  next.dispose();
  assert.ok(mounted.every(b => b.onclick === null));
  assert.equal(page.list.parentElement.querySelector('nav'), null);
});

test('decision timeline: filter grouped rows by desk and kind without parsing the desk’s words', () => {
  const base = { deskId: 'joe', snapshotAt: at(0), sourceLabel: 'Paper book' };
  const storage = stored([
    { ...base, kind: 'action', summary: 'Sold 2 DEMO.' },
    { ...base, kind: 'learning', summary: 'New rule · round 3' },
    { ...base, kind: 'issues', summary: 'Spread too wide' },
    { ...base, kind: 'state', summary: 'Now working: Issue · Learning ·', deskId: 'j' },
    { ...base, kind: 'issues', summary: 'Offline', sourceLabel: 'Other book' },
    { ...base, kind: 'learning', summary: 'Shorter hold', deskId: 'joel', snapshotAt: at(1) },
  ]);
  const rows = Object.freeze(createObservedEvents(storage, null).recent().map(Object.freeze));
  const [learning, issue, state, trade] = rows;
  assert.deepEqual(timelineCounts(rows), { moments: 4, decisions: 2, issues: 2, learning: 2 });
  assert.deepEqual(filterTimeline(rows, { deskId: 'joe' }), [issue, trade]);
  assert.deepEqual(filterTimeline(rows, { kind: 'decisions' }), [state, trade]);
  assert.deepEqual(filterTimeline(rows, { kind: 'issues' }), [issue, trade]);
  assert.deepEqual(filterTimeline(rows, { kind: 'learning' }), [learning, trade]);
  const match = filterTimeline(rows, { deskId: 'joe', kind: 'learning' });
  assert.deepEqual(match, [trade]);
  assert.deepEqual(timelineCounts(match), { moments: 1, decisions: 1, issues: 1, learning: 1 });
  assert.match(trade.summary, /Sold 2 DEMO\.\nIssue · Spread too wide\nLearning · New rule/);
  const empty = filterTimeline(rows, { deskId: 'joel', kind: 'issues' });
  assert.deepEqual(timelineCounts(empty), { moments: 0, decisions: 0, issues: 0, learning: 0 });
  assert.deepEqual(filterTimeline(rows), [learning, issue, state, trade]);
});

test('decision timeline: count each instant, desk and source once without promoting echoes or replays', () => {
  const base = { deskId: 'j', snapshotAt: at(0), sourceLabel: 'Paper book' };
  const rows = createObservedEvents(stored([
    { ...base, kind: 'action', summary: 'Market closed', decision: true, contextKinds: ['learning'] },
    { ...base, kind: 'issues', summary: 'Market closed' },
    { ...base, kind: 'action', summary: 'Watching', snapshotAt: at(1) },
    { ...base, kind: 'state', summary: 'Now working', snapshotAt: at(1) },
    { ...base, kind: 'learning', summary: 'Compare prices', snapshotAt: at(1) },
    { ...base, kind: 'action', summary: 'Paper desk values are available.', snapshotAt: at(2) },
    { ...base, kind: 'learning', summary: 'Bad instant', snapshotAt: 'bad' },
  ]), null).recent();
  assert.equal(rows.length, 5);
  assert.deepEqual(timelineCounts(rows), { moments: 2, decisions: 0, issues: 1, learning: 1 });
  assert.deepEqual(filterTimeline(rows, { kind: 'decisions' }), []);
  assert.deepEqual(filterTimeline(rows, { kind: 'issues' }).map(e => e.kind), ['issues']);
  assert.deepEqual(filterTimeline(rows, { kind: 'learning' }).map(e => e.kind), ['learning']);
});

test('decision timeline: filter before the cap, count all matches and keep Vienna’s repeated hour in UTC order', t => {
  const base = { deskId: 'j', snapshotAt: at(0), sourceLabel: '<img src=x>' };
  const raw = [
    { ...base, snapshotAt: at(3600), kind: 'state', summary: 'Now sitting out' },
    ...Array.from({ length: SHOWN_EVENTS + 1 }, (_, i) => ({
      ...base, deskId: 'joe', snapshotAt: at(7200 - i), kind: 'issues', summary: `Issue ${i}`,
    })),
    { ...base, kind: 'action', summary: 'Sold <button>DEMO</button>' },
    { ...base, kind: 'learning', summary: 'Review exit' },
    { ...base, snapshotAt: at(3600), kind: 'issues', summary: 'Closed' },
  ];
  const storage = stored(raw), page = interactiveView(t, storage);
  assert.equal(page.list.querySelectorAll('li').length, SHOWN_EVENTS);
  assert.equal(page.list.querySelector('div > div').textContent, 'Issue 0');
  assert.equal(page.title(), 'Desk changes');
  assert.equal(page.status(), '23 desk updates · Newest 20 entries shown\n2 decisions · 22 issues · 1 learning item');
  page.choose('j', 'decisions');
  assert.equal(page.title(), 'Desk changes');
  assert.equal(page.status(), '2 desk updates\n2 decisions · 1 issue · 1 learning item');
  const [later, earlier] = page.list.querySelectorAll('li');
  assert.match(later.textContent, /Issue · Closed.*02:30 CET · J · state/);
  assert.match(earlier.textContent, /Learning · Review exit.*02:30 CEST · J · what it does/);
  assert.equal(page.list.querySelector('img, button'), null);
  assert.equal(page.events.recent(1)[0].snapshotAt, at(3600));
  page.choose('j', 'learning');
  assert.equal(page.title(), 'Desk changes');
  assert.equal(page.status(), '1 desk update\n1 decision · 0 issues · 1 learning item');
  assert.equal(page.list.querySelector('div > div').textContent, 'Sold <button>DEMO</button>\nLearning · Review exit');
  page.choose('all', 'issues');
  assert.equal(page.title(), 'Desk changes');
  assert.equal(page.status(), '22 desk updates · Newest 20 entries shown\n1 decision · 22 issues · 0 learning items');
  assert.equal(page.events.recent().at(-1).summary, 'Issue 19');
  page.choose('all', 'all');
  assert.equal(page.events.recent(100).length, SHOWN_EVENTS + 3);
  assert.equal(storage.writes(), 0);
  assert.deepEqual(storage.records(), raw);
});

test('decision timeline: distinguish no match from no observations and keep filters across snapshots', t => {
  const storage = stored([]), page = interactiveView(t, storage);
  assert.equal(page.controls.hidden, true);
  assert.match(page.list.textContent, /Waiting for the first snapshot/);
  const joel = { ...desk, id: 'joel' };
  page.events.observe(snapshot(0, desk, joel));
  page.render();
  assert.equal(page.controls.hidden, true);
  assert.match(page.list.textContent, /Baseline recorded/);
  page.events.observe(snapshot(1, { ...desk, action: 'Watching the spread' }, joel));
  page.render();
  assert.equal(page.controls.hidden, false);
  page.choose('joel', 'all');
  assert.equal(page.status(), 'No changes for Joel.\nTry All desks.');
  page.choose('all', 'learning');
  assert.equal(page.status(), 'No learning updates.\nTry All events.');
  page.choose('joel', 'issues');
  assert.equal(page.title(), 'Desk changes');
  assert.deepEqual(page.events.recent(), []);
  assert.equal(page.status(), 'No issues for Joel.\nTry All desks or All events.');
  page.render();
  assert.equal(page.list.hidden, true, 'the baseline message must stay out of the filtered view');
  assert.equal(page.controls.hidden, false);
  assert.equal(storage.writes(), 1);
  page.events.observe(snapshot(2, desk, { ...joel, issues: ['market_closed'] }));
  page.render();
  assert.equal(page.list.hidden, false);
  assert.equal(page.status(), '1 desk update\n0 decisions · 1 issue · 0 learning items');
  assert.match(page.list.textContent, /Market closed.*Joel/);
  page.choose('all', 'all');
  assert.equal(page.list.querySelectorAll('li').length, 3);
  assert.equal(page.title(), 'Desk changes');
  assert.equal(storage.writes(), 2);
  assert.deepEqual(storage.records().map(e => e.kind), ['action', 'action', 'issues']);
});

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
  assert.equal(page.title(), 'Desk changes');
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
  const controls = page.list.parentElement.querySelector('select').parentElement;
  assert.equal(controls.hidden, true, 'diagnostic echoes alone do not open a decision timeline');
  const action = 'Sold 2 DEMO. <button>More</button>';
  page.events.observe(snapshot(20, { ...desk, action, issues: ['<img src=x>'] }));
  const [entry] = page.render();
  assert.equal(controls.hidden, false);
  assert.equal(entry.querySelector('div > div').textContent, `${action}\nIssue · <img src=x>`);
  assert.equal(page.list.querySelector('button, img, a, input'), null);
});

test('decision timeline: Desk changes stays the heading as issues push decisions out of view', () => {
  const page = view(), learning = { headline: 'Shorter hold', iteration: 1 };
  page.events.observe(snapshot(0, { ...desk, learning }));
  page.events.observe(snapshot(1, { ...desk, action: 'Watching the spread.' }));
  assert.equal(page.render()[0].querySelector('div > div').textContent, 'Watching the spread.\nLearning update not supplied');
  assert.equal(page.title(), 'Desk changes');
  for (let i = 0; i < SHOWN_EVENTS; i++) {
    page.events.observe(snapshot(2 + i, { ...desk, action: 'Watching the spread.', issues: [i % 2 ? 'market_closed' : 'halt_on'] }));
  }
  assert.equal(page.render().length, SHOWN_EVENTS);
  assert.equal(page.title(), 'Desk changes');
  assert.match(page.list.parentElement.querySelector('.sub').textContent, /This browser · Vienna time · Newest first/);
});

test('retained observations survive many appends, a storage outage and a reload with their context intact', () => {
  const storage = stored([]), events = createObservedEvents(storage, null);
  const write = storage.setItem;
  events.observe(snapshot(0, desk));
  for (let i = 1; i <= 350; i++) {
    if (i === 100) storage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
    if (i === 300) storage.setItem = write;
    events.observe(snapshot(i, { ...desk, action: `Change ${i}`, issues: [`Issue ${i}`] }));
    assert.equal(events.recent(1)[0].summary, `Change ${i}\nIssue · Issue ${i}`);
  }
  assert.equal(events.recent().length, SHOWN_EVENTS);
  assert.deepEqual(events.recent(0), []);
  assert.equal(storage.records().length, 700);
  const restored = createObservedEvents(storage, null).recent(Infinity);
  assert.equal(restored.length, 350);
  assert.equal(restored.at(-1).summary, 'Change 1\nIssue · Issue 1');
  assert.deepEqual(events.recent(Infinity), restored);
});

test('sparse snapshots skip holes, preserve the last valid baseline and avoid no-change writes', () => {
  const storage = stored([]), events = createObservedEvents(storage, null);
  for (const data of [{ generatedAt: at(1) }, snapshot(2, null, {}, { ...desk, state: 'unknown' }),
    { ...snapshot(3, desk), generatedAt: '2026-02-31T12:00:00.000Z' }]) events.observe(data);
  assert.equal(events.baseline(), false);
  events.observe(snapshot(1, desk));
  events.observe(snapshot(2, null, desk));
  events.observe(snapshot(5, null));
  assert.equal(storage.writes(), 0);
  events.observe(snapshot(3, undefined, { ...desk, action: 'New', issues: ['a|b'] }));
  events.observe(snapshot(4, { ...desk, action: 'New', issues: ['a', 'b'] }));
  assert.deepEqual(events.recent().map(e => e.summary), ['A · b', 'New\nIssue · A|b']);
  const rows = [, null, ...events.recent(), undefined];
  assert.deepEqual(filterTimeline(rows), events.recent());
  assert.deepEqual(timelineCounts(rows), { moments: 2, decisions: 1, issues: 2, learning: 0 });
});

test('large sparse timeline keeps old matches across rapid switches and regroups a replay', t => {
  const base = { deskId: 'j', snapshotAt: at(1), sourceLabel: 'Paper book' };
  const raw = Array.from({ length: 10000 }, (_, i) => i % 2 ? null :
    { ...base, deskId: 'joe', snapshotAt: at(i + 10), kind: 'issues', summary: String(i) });
  raw.push({ ...base, kind: 'action', summary: 'Earliest' }, { ...base, kind: 'issues', summary: 'Wide spread' });
  const page = interactiveView(t, stored(raw));
  for (let i = 0; i < 5; i++) {
    page.choose('joe', 'issues');
    assert.match(page.status(), /^5000 desk updates · Newest 20 entries shown\n0 decisions · 5000 issues/);
    page.turn('Older');
    assert.equal(page.range(), 'Entries 21–40 of 5000');
    assert.equal(page.summaries()[0], '9958');
    page.choose('joel', 'learning');
    assert.ok(page.list.hidden);
    page.choose('j', 'decisions');
    assert.equal(page.list.querySelector('div > div').textContent, 'Earliest\nIssue · Wide spread');
  }
  page.events.observe(snapshot(0, desk));
  page.events.observe(snapshot(1, { ...desk, action: 'Replay' }));
  page.render();
  assert.ok(page.list.hidden);
  page.choose('j', 'all');
  assert.match(page.status(), /^1 desk update\n0 decisions · 1 issue/);
  assert.deepEqual(page.events.recent().map(e => e.summary), ['Replay', 'Wide spread', 'Earliest']);
  page.events.observe(snapshot(20000, { ...desk, action: 'Latest' }));
  page.choose('all', 'decisions');
  assert.deepEqual(page.events.recent().map(e => e.summary), ['Latest']);
});

test('remounting the events panel retires its previous filters and keeps the original heading', t => {
  const page = interactiveView(t, stored([]));
  page.events.observe(snapshot(0, desk));
  page.events.observe(snapshot(1, { ...desk, action: 'Waiting' }));
  page.render();
  assert.equal(page.title(), 'Desk changes');
  const next = createObservedEvents(null, page.list);
  assert.equal(page.title(), 'Desk changes');
  assert.equal(page.controls.onchange, null);
  page.events.observe(snapshot(2, desk));
  page.events.recent();
  page.events.dispose();
  const selectors = () => page.list.parentElement.querySelectorAll('select[aria-controls="events"]').length;
  assert.equal(selectors(), 2);
  assert.equal(page.title(), 'Desk changes');
  next.dispose();
  next.dispose();
  assert.equal(selectors(), 0);
});
