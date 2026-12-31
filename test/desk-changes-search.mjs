import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { createObservedEvents, filterTimeline, OBSERVED_EVENTS_KEY } = await import('../public/joe/events.js');
const { patch } = await import('../public/joe/ui.js');
const { eventsHtml } = await builders('history.js', ['eventsHtml']);
const at = seconds => new Date(Date.parse('2026-10-14T12:00Z') + seconds * 1000).toISOString();
const entry = (i, summary = `Watching setup ${i}.`, kind = 'action', deskId = 'j') =>
  ({ snapshotAt: at(i), deskId, kind, sourceLabel: 'Paper book', summary });
const entries = n => Array.from({ length: n }, (_, i) => entry(i + 1));
const snapshot = (i, action) => ({
  generatedAt: at(i), source: { label: 'Paper book' }, desks: [{ id: 'j', state: 'working', action }],
});

function mount(t, records) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => { if (saved) Object.defineProperty(globalThis, 'document', saved); else delete globalThis.document; });
  globalThis.document = htmlDocument('<main><div class="sec-h"><h2>Desk changes</h2><span class="sub">Local</span></div><ul id="events"></ul></main>');
  const list = document.getElementById('events');
  const stored = JSON.stringify({ schema: 'inspr.joe.observed-events.v1', events: records });
  const writes = [];
  const storage = {
    getItem(key) { assert.equal(key, OBSERVED_EVENTS_KEY); return stored; },
    setItem(key, value) { writes.push([key, value]); },
  };
  const events = createObservedEvents(storage, list);
  t.after(events.dispose);
  const render = () => patch(list, eventsHtml({ events }));
  render();
  const [desk, kind] = document.querySelectorAll('select');
  desk.value = kind.value = 'all';
  const controls = desk.parentElement;
  const input = () => controls.querySelector('input');
  const clear = () => input().parentElement.querySelector('button');
  const stable = () => assert.equal(render(), false, 'History reuses the immediate escaped markup');
  return {
    list, events, storage, writes, render, controls, input, clear, desk, kind,
    range: () => controls.querySelector('nav span')?.textContent,
    status: () => controls.querySelector('[role="status"]').textContent.replaceAll('\u00a0', ' '),
    summaries: () => list.querySelectorAll('li').map(li => li.querySelector('div > div')?.textContent),
    find(value) { input().value = value; input().oninput(); stable(); },
    reset() {
      input().focus = () => { document.activeElement = input(); };
      clear().onclick();
      assert.equal(document.activeElement, input());
      assert.equal(input().value, '');
      assert.equal(clear().disabled, true);
      stable();
    },
    choose(id, type) { desk.value = id; kind.value = type; controls.onchange(); stable(); },
    turn(label) {
      const button = controls.querySelectorAll('nav button').find(node => node.textContent === label);
      assert.equal(button?.disabled, false);
      button.onclick();
      stable();
    },
  };
}

test('find the oldest of 101 changes, search only summary text and recover from a miss', t => {
  const raw = entries(101);
  raw[0].summary = 'Checking ALP after close.';
  const page = mount(t, raw);
  assert.equal(page.range(), 'Entries 1–20 of 101');
  assert.equal(page.summaries().includes(raw[0].summary), false);
  page.find('  aLp AFTER close.  ');
  assert.deepEqual(page.summaries(), [raw[0].summary]);
  assert.equal(page.status(), '1 desk update\n1 decision · 0 issues · 0 learning items');
  assert.equal(page.range(), undefined);
  for (const miss of ['Paper book', '.*', '<img src=x>', 'what it does']) {
    page.find(miss);
    assert.deepEqual(page.events.recent(Infinity), []);
    assert.ok(page.list.hidden);
    assert.equal(page.status(), 'No matching changes.\nTry different text or clear the search.');
  }
  page.find('    ');
  assert.equal(page.range(), 'Entries 1–20 of 101');
  page.find('alp');
  page.reset();
  assert.equal(page.list.hidden, false);
  assert.deepEqual(page.summaries(), raw.slice(-20).reverse().map(e => e.summary));
  assert.deepEqual(page.writes, []);
});

test('literal symbols and folded lines match the complete decision within both filters', t => {
  const issue = 'Gap [A+B].*? <button>Review</button> & "hold"';
  const learning = 'Repeat €5 check · round 4';
  const raw = [
    entry(0, 'Waiting'), entry(0, learning, 'learning'), entry(0, issue, 'issues'),
    entry(-1, issue, 'issues', 'joe'), entry(-2, issue), entry(-3, 'Other', 'issues'), ...entries(21),
  ];
  const page = mount(t, raw);
  const expected = `Waiting\nIssue · ${issue}\nLearning · ${learning}`;
  page.find('[a+b].*?');
  assert.deepEqual(page.summaries(), [expected, issue, issue]);
  page.choose('j', 'issues');
  assert.deepEqual(page.summaries(), [expected]);
  assert.equal(page.status(), '1 desk update\n1 decision · 1 issue · 1 learning item');
  assert.equal(page.list.querySelector('button'), null);
  page.find('learning · REPEAT €5');
  assert.deepEqual(page.summaries(), [expected]);
  page.choose('j', 'learning');
  page.find('<BUTTON>review</button> & "hold"');
  assert.deepEqual(page.summaries(), [expected]);
  assert.equal(filterTimeline(page.events.recent(), { query: '  ISSUE · Gap [a+b]  ' }).length, 1);
  page.choose('joe', 'learning');
  assert.ok(page.list.hidden);
  page.choose('j', 'issues');
  page.reset();
  assert.deepEqual([page.desk.value, page.kind.value], ['j', 'issues']);
  assert.deepEqual(page.summaries(), [expected, 'Other']);
  assert.deepEqual(page.writes, []);
});

test('count before paging by 20, keep older matches anchored and scan only arrivals on ticks', t => {
  const raw = [...entries(43), entry(44, 'Waiting'), entry(45, 'Watching another desk', 'action', 'joe')];
  const page = mount(t, raw);
  page.choose('j', 'decisions');
  const oldest = page.events.recent(Infinity).at(-1);
  let reads = 0;
  Object.defineProperty(oldest, 'summary', { get() { reads++; return raw[0].summary; } });
  page.find('watching');
  assert.equal(reads, 1);
  assert.equal(page.range(), 'Entries 1–20 of 43');
  assert.equal(page.status(), '43 desk updates · Newest 20 entries shown\n43 decisions · 0 issues · 0 learning items');
  page.turn('Older');
  const middle = raw.slice(3, 23).reverse().map(e => e.summary);
  assert.deepEqual(page.summaries(), middle);
  page.find(' Watching  ');
  page.controls.onchange({ target: page.input() });
  assert.equal(page.range(), 'Entries 21–40 of 43');
  page.events.observe(snapshot(46, 'Baseline'));
  page.events.observe(snapshot(47, 'Different'));
  assert.equal(page.render(), false);
  assert.equal(page.range(), 'Entries 21–40 of 43');
  page.events.observe(snapshot(48, 'Watching arrival'));
  assert.equal(page.render(), false);
  assert.equal(page.range(), 'Entries 22–41 of 44');
  assert.deepEqual(page.summaries(), middle);
  assert.equal(page.events.recent(1)[0].summary, 'Watching arrival');
  assert.equal(page.input().value, ' Watching  ');
  assert.equal(reads, 1);
  page.turn('Older');
  assert.deepEqual(page.summaries(), raw.slice(0, 3).reverse().map(e => e.summary));
  page.turn('Newer');
  assert.deepEqual(page.summaries(), middle);
  page.find('setup');
  assert.equal(page.range(), 'Entries 1–20 of 43');
  page.turn('Older');
  page.reset();
  assert.equal(page.range(), 'Entries 1–20 of 46');
  assert.equal(page.summaries()[0], 'Watching arrival');
  assert.equal(page.writes.length, 2);
});

test('replay invalidates search matches, keeps source order and counts one moment for ambiguous rows', t => {
  const page = mount(t, [...entries(21), { ...entry(1, 'Watching elsewhere'), sourceLabel: 'Other' }]);
  page.choose('j', 'decisions');
  page.find('watching setup');
  page.turn('Older');
  page.events.observe(snapshot(0, 'Baseline'));
  page.events.observe(snapshot(1, 'Watching setup replay'));
  page.render();
  assert.equal(page.range(), undefined);
  assert.equal(page.status(), '20 desk updates\n20 decisions · 0 issues · 0 learning items');
  assert.equal(page.summaries().length, 20);
  page.choose('j', 'all');
  page.find('watching');
  page.turn('Older');
  assert.equal(page.range(), 'Entries 21–23 of 23');
  assert.equal(page.status(), '22 desk updates\n21 decisions · 0 issues · 0 learning items');
  assert.deepEqual(page.summaries(), ['Watching setup replay', 'Watching setup 1.', 'Watching elsewhere']);
});

test('empty and short logs stay simple until the grouped log grows past one page', t => {
  const page = mount(t, []);
  assert.ok(page.controls.hidden);
  assert.equal(page.input(), null);
  page.events.observe(snapshot(0, 'Baseline'));
  for (let i = 1; i <= 20; i++) page.events.observe(snapshot(i, `Setup ${i}`));
  page.render();
  assert.equal(page.controls.hidden, false);
  assert.equal(page.input(), null);
  page.choose('joel', 'issues');
  page.events.observe(snapshot(21, 'Setup 21'));
  page.render();
  assert.ok(page.input());
  assert.ok(page.list.hidden);
  page.find('setup');
  page.choose('all', 'all');
  assert.equal(page.range(), 'Entries 1–20 of 21');
});

test('inert controls cannot search or clear, and remount and dispose retire the field and handlers', t => {
  const page = mount(t, entries(21));
  const field = page.input(), clear = page.clear(), panel = page.list.parentElement;
  page.find('setup 21');
  panel.setAttribute('inert', '');
  clear.onclick();
  assert.equal(field.value, 'setup 21');
  field.value = 'ignored';
  field.oninput();
  assert.deepEqual(page.events.recent().map(e => e.summary), ['Watching setup 21.']);
  panel.removeAttribute('inert');
  const next = createObservedEvents(page.storage, page.list);
  t.after(next.dispose);
  patch(page.list, eventsHtml({ events: next }));
  assert.equal(field.oninput, null);
  assert.equal(clear.onclick, null);
  assert.equal(field.value, '');
  assert.equal(page.events.recent().length, 20, 'retired selection forgets the query');
  assert.equal(next.recent().length, 20);
  page.events.dispose();
  const mounted = panel.querySelectorAll('input');
  assert.equal(mounted.length, 1);
  assert.notEqual(mounted[0], field);
  const button = mounted[0].parentElement.querySelector('button');
  next.dispose();
  assert.equal(mounted[0].oninput, null);
  assert.equal(button.onclick, null);
  assert.equal(panel.querySelector('input'), null);
  assert.deepEqual(page.writes, []);
});
