// JOED-206: the board against the snapshot shape the live v2 producer sends
// (joe-board-pusher, contract revision 11), which the older fixtures do not
// have: every desk's action is one of the pusher's valuation sentences, every
// position row carries a not-exact null Today's result beside its prices, and
// a short holding's quantity is the broker's signed position.
// Browser-free; synthetic money only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';
import { validateContract } from '../contracts/index.mjs';
import { PANELS } from '../contracts/panel-state.mjs';
// Start the independent imports together after preview-dom installs its hooks.
const [{ boardStates }, { cellReason }, { timeHMS },
  { PUSHER_STATUS, diffDesk, createObservedEvents, withoutPusherStatus, OBSERVED_EVENTS_KEY },
  { positionsHtml, keptHtml, positionSectionReason, disclosureProblem, rowProblems },
  { deskCard, sharedDayNote }] = await Promise.all([
  import('../public/joe/board-state.js'), import('../public/joe/health.js'), import('../public/joe/format.js'),
  import('../public/joe/events.js'), import('../public/joe/desk.js'), builders('desk.js', ['deskCard', 'sharedDayNote']),
]);
const valid = JSON.parse(readFileSync(new URL('../fixtures/valid.json', import.meta.url))).data;

// The sentences the producer writes into `action` (v2-exact-values.mjs
// exactDeskAction and the stage worker's two defaults).
const SENTENCES = ['Paper desk values are available.', 'Some paper desk values are unavailable.',
  'Valuation is not exact yet.', 'Valuation unavailable pending exact source validation.'];
const NB = ' ';
const words = node => node.textContent.replace(/\s+/g, ' ').replaceAll(NB, ' ').trim();

// One position row as the producer sends it: the broker's signed position,
// its price, worth and open result, and Today's result withheld as not exact.
function liveRow(symbol, desk, position, price, currency, scope = 'stage0') {
  return { symbol, side: position > 0 ? 'long' : 'short', desk, scope, quantity: String(position),
    mark: { amount: String(price), currency }, marketValue: { amount: (position * price).toFixed(2), currency },
    dayPnl: null, openPnl: { amount: (position * 0.31).toFixed(2), currency }, updatedAt: valid.receivedAt, reasons: { dayPnl: 'not_exact_yet' } };
}
// Build the common producer shape once. Edits and validation still run on
// independent, freshly parsed wire documents.
const liveText = (() => {
  const data = structuredClone(valid);
  data.source.label = 'hsb0 joe-board-pusher (paper Gateway projection)';
  for (const desk of data.desks) { desk.action = SENTENCES[0]; delete desk.learning; delete desk.heartbeatAt; }
  data.positions.rows = [liveRow('NVDA', 'j', 5, 181.2, 'USD'), liveRow('AMD', 'joel', -12, 142.07, 'USD'), liveRow('KO', 'joel', 3, 70.12, 'USD'),
    liveRow('SXR8', null, 20, 612.4, 'EUR', 'keep'), liveRow('TSLA', null, 1, 441.2, 'USD', 'keep')];
  return JSON.stringify(data);
})();
function liveSnapshot(edit = null) {
  const data = JSON.parse(liveText);
  if (edit) edit(data);
  const check = validateContract('data', data);
  assert.ok(check.ok, JSON.stringify(check.errors?.slice(0, 3)));
  return data;
}
function context(data = liveSnapshot(), now = data.receivedAt) {
  const feeds = { data: { value: data } };
  return { feeds, now, states: boardStates(feeds, now) };
}
const store = (events = null) => {
  const items = new Map(events ? [[OBSERVED_EVENTS_KEY, JSON.stringify({ schema: 'inspr.joe.observed-events.v1', events })]] : []);
  return { getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, value), saved: () => JSON.parse(items.get(OBSERVED_EVENTS_KEY) ?? 'null') };
};
const at = seconds => new Date(Date.parse(valid.generatedAt) + seconds * 1000).toISOString();
const snapshot = (seconds, desks) => ({ generatedAt: at(seconds), source: { label: 'paper' }, desks });

test('partial snapshots and malformed retained panels cannot supply fresh money or empty position counts', () => {
  const data = liveSnapshot(), now = data.receivedAt;
  const key = 'desks.j.equity';
  const partial = { ...data, desks: [{ ...data.desks[0], money: { equity: { amount: '', currency: 'EUR' } } }, null, data.desks[2]] };
  const states = context(partial).states;
  assert.equal(states[key].reason, 'contract_invalid');
  assert.equal(states[key].value, null);
  assert.equal(states['today.equity'].value, null);
  assert.equal(states['desks.joel.equity'].state, 'fresh');
  const unavailable = { ...data, safety: {} };
  const prior = { [key]: { value: data.desks[0].money.equity, valueReceivedAt: { toString: null } } };
  const untrusted = boardStates({ data: { value: unavailable } }, now, prior)[key];
  assert.equal(untrusted.valueReceivedAt, null);
  assert.equal(untrusted.ageSeconds, null);
  assert.equal(untrusted.value, null);
  for (const bad of [NaN, Infinity, {}, [null], Array(1), [{ symbol: '' }]]) {
    const previous = { positions: { value: bad, valueReceivedAt: now }, [key]: { value: bad, valueReceivedAt: now } };
    const selected = boardStates({ data: { value: unavailable } }, now, previous);
    for (const name of [key, 'positions']) {
      assert.equal(selected[name].value, null);
      assert.equal(selected[name].reason, 'contract_invalid');
    }
  }
  const empty = { ...data, positions: { ...data.positions, rows: [] } };
  assert.deepEqual(context(empty).states.positions.value, []);
  assert.equal(context({ ...data, positions: {} }).states.positions.value, null);
  assert.equal(data.positions.rows.length, 5);
});

test('partial feeds and invalid receipts leave every board panel with a finite or unknown age', () => {
  const now = valid.receivedAt;
  for (const data of [null, {}, { desks: [null, { id: 'j' }], positions: { rows: [null] } }]) {
    const states = boardStates({ data: { value: data }, 'fleet-config': { value: {} } }, now, null);
    assert.deepEqual(Object.keys(states), PANELS);
    for (const cell of Object.values(states)) assert.ok(cell.ageSeconds === null || Number.isFinite(cell.ageSeconds));
    assert.equal(states.positions.value, null);
    assert.equal(states['fleet-config'].state, 'broken');
  }
  for (const invalid of [NaN, '', null, '2026-02-30T00:00:00.000Z']) {
    const previous = { halt: { value: false, valueReceivedAt: invalid } };
    const retained = boardStates({ data: { reason: 'refresh_failed' } }, now, previous).halt;
    assert.equal(retained.ageSeconds, null);
    assert.equal(retained.valueReceivedAt, null);
    const halt = context({ ...valid, receivedAt: invalid, safety: { halt: false } }, now).states.halt;
    assert.equal(halt.state, 'broken');
    assert.equal(halt.value, null);
  }
  for (const halt of [NaN, Infinity]) {
    assert.equal(context({ ...valid, safety: { halt } }).states.halt.value, null);
    assert.equal(boardStates({ data: { reason: 'refresh_failed' } }, now, { halt: { value: halt, valueReceivedAt: now } }).halt.value, null);
  }
});

test('JOED-206 desk changes: the pusher’s valuation sentences are never a desk change', () => {
  assert.deepEqual([...PUSHER_STATUS], SENTENCES, 'the producer’s whole vocabulary, in one list');
  assert.doesNotMatch(readFileSync(new URL('../public/joe/desk.js', import.meta.url), 'utf8'), /Paper desk values are available/,
    'the desk cards use the same list (events.js), not a copy');
  const observed = createObservedEvents(store());
  observed.observe(snapshot(0, [{ id: 'j', state: 'working', action: SENTENCES[0] }, { id: 'joe', state: 'sit-out', action: SENTENCES[2] }]));
  // A money figure turns null and returns: every sentence in turn, no change of what the desks do.
  SENTENCES.forEach((sentence, i) => observed.observe(snapshot(30 * (i + 1), [{ id: 'j', state: 'working', action: sentence }, { id: 'joe', state: 'sit-out', action: SENTENCES[(i + 1) % 4] }])));
  assert.deepEqual(observed.recent(), [], 'valuation flips record nothing');
  // A real state change is recorded by its state alone.
  observed.observe(snapshot(200, [{ id: 'j', state: 'sit-out', action: SENTENCES[1] }, { id: 'joe', state: 'sit-out', action: SENTENCES[0] }]));
  assert.deepEqual(observed.recent().map(e => [e.deskId, e.kind, e.summary]), [['j', 'state', 'Now sitting out']]);
  for (const [state, word] of [['working', 'Now working'], ['sit-out', 'Now sitting out'], ['stuck', 'Now stuck']]) {
    for (const sentence of SENTENCES) {
      const events = diffDesk({ state: 'other', action: '', learning: '', issues: '' }, { id: 'j', state, action: sentence }, at(0), 'paper');
      assert.deepEqual(events.map(e => e.summary), [word], `${state}: ${sentence}`);
    }
  }
});

test('JOED-206 desk changes: a desk’s own activity sentence is still recorded, also beside a state change', () => {
  const observed = createObservedEvents(store()), desk = (state, action) => [{ id: 'j', state, action }];
  observed.observe(snapshot(0, desk('working', SENTENCES[0])));
  observed.observe(snapshot(30, desk('working', 'Holding 5 Bank of America (BAC) since 16:05.')));
  observed.observe(snapshot(60, desk('working', SENTENCES[1])));
  observed.observe(snapshot(90, desk('sit-out', 'The setup is not clean enough, so J is sitting out.')));
  assert.deepEqual(observed.recent().map(e => [e.kind, e.summary]), [
    ['state', 'Now sitting out: The setup is not clean enough, so J is sitting out.'],
    ['action', 'Holding 5 Bank of America (BAC) since 16:05.'],
  ], 'an activity is news; giving way to a valuation sentence is not');
  // The card shows the same: an activity sentence, and nothing for a valuation one.
  for (const [action, shown] of [['Holding 5 Bank of America (BAC) since 16:05.', true], ...SENTENCES.map(sentence => [sentence, false])]) {
    const card = htmlDocument(deskCard(context(liveSnapshot(data => { data.desks[0].action = action; })), 'j'));
    assert.equal(card.querySelector('.now')?.textContent ?? null, shown ? action : null, action);
  }
});

test('JOED-206 desk changes: a list stored by an earlier release is read without the valuation sentences', () => {
  const base = { deskId: 'j', snapshotAt: at(0), sourceLabel: 'paper' };
  const stored = [
    { ...base, kind: 'action', summary: 'Holding 5 Bank of America (BAC) since 16:05.' },
    { ...base, kind: 'action', summary: SENTENCES[0] },
    { ...base, kind: 'state', summary: `Now sitting out: ${SENTENCES[2]}` },
    { ...base, kind: 'learning', summary: 'Smaller first position · round 18' },
    { ...base, kind: 'action', summary: SENTENCES[1] },
    { ...base, kind: 'state', summary: 'Now working: Holding 3 Coca-Cola (KO).' },
    { ...base, kind: 'issues', summary: SENTENCES[3] },
    { ...base, kind: 'state', summary: `Now stuck: ${SENTENCES[3]}` },
  ];
  const memory = store(stored), observed = createObservedEvents(memory);
  assert.deepEqual(observed.recent().map(e => [e.kind, e.summary]), [
    ['state', 'Now stuck'],
    ['issues', SENTENCES[3]],
    ['state', 'Now working: Holding 3 Coca-Cola (KO).'],
    ['learning', 'Smaller first position · round 18'],
    ['state', 'Now sitting out'],
    ['action', 'Holding 5 Bank of America (BAC) since 16:05.'],
  ], 'newest first; only activity entries are dropped and only state entries are shortened');
  assert.deepEqual(observed.recent()[0], { ...base, kind: 'state', summary: 'Now stuck' }, 'every other field of an entry is kept');
  // The next recorded change saves the cleaned list.
  observed.observe(snapshot(30, [{ id: 'j', state: 'working', action: SENTENCES[0] }]));
  observed.observe(snapshot(60, [{ id: 'j', state: 'stuck', action: SENTENCES[0] }]));
  assert.deepEqual(memory.saved().events.map(e => e.summary), [...stored.filter((_, i) => ![1, 4].includes(i)).map(e =>
    e.kind === 'state' ? e.summary.replace(/: (Valuation .*)$/, '') : e.summary), 'Now stuck']);
  // Entries this board never wrote are passed through, never thrown on.
  const odd = [null, {}, { kind: 'action' }, { kind: 'action', summary: 7 }, { kind: 'other', summary: SENTENCES[0] }];
  assert.deepEqual(withoutPusherStatus(odd), odd);
});

test('JOED-206 desk changes: a v2 issue code reads in the board’s words; an older feed’s sentence stays', () => {
  const previous = { state: 'working', action: '', learning: '', issues: '' }, desk = issues => ({ id: 'j', state: 'working', action: SENTENCES[0], issues });
  const summary = issues => diffDesk(previous, desk(issues), at(0), 'paper').map(e => [e.kind, e.summary]);
  assert.deepEqual(summary(['ledger_unreconciled', 'sod_missing']), [['issues', 'Desk ledger not reconciled · start-of-day value missing']]);
  assert.deepEqual(summary(['halt_on']), [['issues', `${cellReason('halt_on')[0].toUpperCase()}${cellReason('halt_on').slice(1)}`]]);
  assert.deepEqual(summary(['HALT is on', 'Gateway down']), [['issues', 'HALT is on · Gateway down']], 'a v1 feed’s own words');
  assert.deepEqual(summary(['constructor']), [['issues', 'Constructor']], 'never an inherited property');
  assert.deepEqual(summary([]), []);
});

test('JOED-206 positions: priced rows whose only null is Today’s result keep the section’s own state', () => {
  const ctx = context(), observed = timeHMS(ctx.feeds.data.value.positions.observedAt);
  assert.equal(ctx.states.positions.state, 'fresh');
  assert.equal(positionSectionReason(ctx.states.positions), null);
  assert.equal(positionSectionReason(ctx.states.kept), null);
  const { html, dayNote } = positionsHtml(ctx);
  const positions = htmlDocument(html), kept = htmlDocument(keptHtml(ctx));
  assert.equal(words(positions.querySelector('.pstate')), `Up to date · prices from ${observed}`);
  assert.equal(words(kept.querySelector('.pstate')), 'Worth € 12.248,00 and $ 441,20 now.');
  for (const doc of [positions, kept]) {
    assert.doesNotMatch(doc.textContent, /Prices unavailable/);
    assert.equal(doc.querySelector('.pstate').dataset.state, 'fresh');
    assert.equal(doc.querySelector('.pstate .st').getAttribute('class'), 'st ok', 'the panel’s own tick');
  }
  assert.match(dayNote, /Today’s result is not exact for any holding in this list/);
  assert.equal(sharedDayNote(ctx.states.kept, ctx.states.kept.value), dayNote);
  const rows = [...positions.querySelectorAll('.prow[data-desk]'), ...kept.querySelectorAll('.prow[data-keep]')];
  assert.equal(rows.length, 5);
  for (const row of rows) {
    assert.equal(row.querySelector('.position-reasons'), null, 'no repetition of the common caveat');
    assert.equal(row.querySelector('.position-day'), null);
    assert.equal(row.querySelectorAll('.position-value').length, 0, 'every shown figure is a value');
  }
  // One row or five: the section reads the same.
  const one = context(liveSnapshot(data => { data.positions.rows.splice(1, 2); }));
  assert.equal(htmlDocument(positionsHtml(one).html).querySelector('.pstate').textContent, positions.querySelector('.pstate').textContent);
});

test('JOED-206 positions: a reason the prices share still leads the section; Today’s result then keeps its dash or its own reason', () => {
  // Two stale callbacks: their four fields share one reason; Today's result keeps its own.
  const stale = context(liveSnapshot(data => {
    for (const row of data.positions.rows.slice(0, 2)) {
      for (const field of ['quantity', 'mark', 'marketValue', 'openPnl']) { row[field] = null; row.reasons[field] = 'position_stale'; }
    }
  }));
  const doc = htmlDocument(positionsHtml(stale).html);
  assert.equal(positionSectionReason(stale.states.positions), cellReason('position_stale'));
  assert.equal(words(doc.querySelector('.pstate')), 'Prices unavailable · position update is old');
  const rows = doc.querySelectorAll('.prow[data-desk]');
  assert.deepEqual(rows.map(row => row.querySelector('.name b').textContent), ['NVDA', 'AMD', 'KO'],
    'both stale callbacks and the priced holding are shown');
  for (const row of rows) assert.equal(words(row.querySelector('.position-reasons')), 'Today’s result: not exact');
  // Every field withheld for one reason (an outage, or the feed before exact
  // values): the reason is the section's, and each row keeps "Today’s result: —".
  const withheld = context(liveSnapshot(data => {
    for (const row of data.positions.rows) {
      for (const field of ['quantity', 'mark', 'marketValue', 'openPnl']) { row[field] = null; row.reasons[field] = 'not_exact_yet'; }
    }
  }));
  for (const [name, html] of [['positions', positionsHtml(withheld).html], ['kept', keptHtml(withheld)]]) {
    const section = htmlDocument(html);
    assert.equal(positionSectionReason(withheld.states[name]), 'not exact', name);
    assert.match(words(section.querySelector('.pstate')), /^Prices unavailable · not exact/, name);
    assert.equal(section.querySelectorAll('.position-reasons').length, 0, name);
    for (const day of section.querySelectorAll('.position-day')) {
      assert.equal(words(day), 'Today’s result: —');
      assert.equal(day.querySelector('.position-value').getAttribute('aria-label'), 'Today’s result: not exact');
    }
    assert.ok(section.querySelectorAll('.position-day').length >= 2, name);
  }
});

test('JOED-206 phone summary: a not-exact Today’s result never leads a closed section; its real problems do', () => {
  const summary = (ctx, name, label) => disclosureProblem([[label, ctx.states[name]], ...rowProblems(ctx.states[name])]);
  const fresh = context();
  assert.equal(summary(fresh, 'positions', 'Positions'), null, 'a current, priced section has no warning line');
  assert.equal(summary(fresh, 'kept', 'Kept holdings'), null);
  assert.deepEqual(rowProblems(fresh.states.positions), []);
  // The panel goes stale: that is the section's line, with nothing ahead of it.
  const data = liveSnapshot(), late = context(data, new Date(Date.parse(data.receivedAt) + 90000).toISOString());
  for (const [name, label] of [['positions', 'Positions'], ['kept', 'Kept holdings']]) {
    const problem = summary(late, name, label);
    assert.equal(late.states[name].state, 'stale');
    assert.deepEqual([problem.tone, problem.icon, problem.text, problem.detail], ['warn', 'half', `${label}: stale · updates are late`, `${label}: stale · updates are late`]);
  }
  // A missing price, an unmatched desk and a faulty Today's result stay warnings.
  const cell = { state: 'fresh', reason: null, value: [
    { symbol: 'AAA', reasons: { dayPnl: 'not_exact_yet', mark: 'position_stale', desk: 'desk_unmapped' } },
    { symbol: 'BBB', reasons: { dayPnl: 'sod_missing' } }, { symbol: 'CCC', reasons: { dayPnl: 'source_unavailable' } },
  ] };
  assert.deepEqual(rowProblems(cell).map(([label, problem]) => [label, problem.reason]),
    [['AAA Last price', 'position_stale'], ['AAA desk', 'desk_unmapped'], ['CCC Today’s result', 'source_unavailable']]);
  // One kept holding is not exact, the other is not reported by the broker.
  // The header shares the reason the body states, so the open header keeps the
  // warning the body does not state instead of repeating the body's line.
  const mixed = context(liveSnapshot(snapshot => {
    // The producer writes a withheld row's reasons in this field order.
    const fields = ['quantity', 'mark', 'marketValue', 'dayPnl', 'openPnl'];
    for (const [row, reason] of [[snapshot.positions.rows.at(-2), 'not_exact_yet'], [snapshot.positions.rows.at(-1), 'source_unavailable']]) {
      for (const field of fields) row[field] = null;
      row.reasons = Object.fromEntries(fields.map(field => [field, reason]));
    }
  }));
  const kept = summary(mixed, 'kept', 'Kept holdings'), body = htmlDocument(keptHtml(mixed));
  assert.match(words(body.querySelector('.pstate')), /^Prices unavailable · not exact/);
  assert.equal(positionSectionReason(mixed.states.kept), 'not exact');
  assert.equal(kept.sharedReason, 'not exact');
  assert.equal(kept.text, 'TSLA Quantity: unavailable · not reported by the broker');
  assert.equal(kept.expanded.text, kept.text, 'the open header keeps the other holding’s warning');
  assert.doesNotMatch(kept.detail, /SXR8 Today’s result/);
  assert.match(kept.detail, /SXR8 Quantity: not exact.*TSLA Today’s result: unavailable|TSLA Today’s result: unavailable.*SXR8 Quantity: not exact/);
});

test('JOED-206 positions: a short holding reads “Short 12”, as Results writes a short trade, never “Short −12”', () => {
  const side = (row, selector = '.side') => words(row.querySelector(selector));
  const ctx = context(liveSnapshot(data => { data.positions.rows.push(liveRow('MSFT', 'joe', -12.5, 410, 'USD')); }));
  const rows = Object.fromEntries(htmlDocument(positionsHtml(ctx).html).querySelectorAll('.prow[data-desk]').map(row => [row.querySelector('.name b').textContent, row]));
  assert.equal(ctx.states.positions.value.find(row => row.symbol === 'AMD').quantity, '-12', 'the feed’s signed position is untouched');
  assert.equal(side(rows.AMD), 'Short 12');
  assert.equal(side(rows.MSFT), 'Short 12,5');
  assert.equal(side(rows.NVDA), 'Long 5');
  assert.equal(side(rows.AMD, '.position-mobile'), 'Short 12 · last price $ 142,07 · worth −$ 1.704,84', 'the worth keeps its sign');
  // A sign the side does not explain is shown; a short without one is unchanged.
  const odd = { state: 'fresh', reason: null, value: [
    { ...liveRow('ODD', 'j', 3, 10, 'USD'), quantity: '-3' }, { ...liveRow('ABS', 'j', -4, 10, 'USD'), quantity: '4' },
    { ...liveRow('BIG', 'j', -1234567, 1, 'USD') }] };
  const shown = Object.fromEntries(htmlDocument(positionsHtml({ states: { positions: odd }, feeds: {}, now: valid.receivedAt }).html)
    .querySelectorAll('.prow[data-desk]').map(row => [row.querySelector('.name b').textContent, side(row)]));
  assert.deepEqual(shown, { ODD: 'Long −3', ABS: 'Short 4', BIG: 'Short 1.234.567' });
  // Kept holdings use the same words.
  const kept = { state: 'fresh', reason: null, value: [{ ...liveRow('TSLA', null, -2, 441.2, 'USD', 'keep') }] };
  const keptRow = htmlDocument(keptHtml({ states: { kept } })).querySelector('.prow[data-keep]');
  assert.equal(side(keptRow), 'Short 2');
  assert.equal(side(keptRow, '.position-summary'), 'Short 2 · last price $ 441,20');
});

// JOED-207: up to 700 px the Positions header row is hidden, so the one
// figure at a row's right (its Open result) names itself; wider, the header
// column names it and the label is for screen readers only.
test('JOED-207 positions: every desk row names its Open result figure; kept rows do not', () => {
  const ctx = context(liveSnapshot(data => {
    const ko = data.positions.rows.find(r => r.symbol === 'KO');
    ko.openPnl = null; ko.reasons.openPnl = 'open_pnl_unavailable';
  }));
  const doc = htmlDocument(positionsHtml(ctx).html);
  const rows = [...doc.querySelectorAll('.prow:not(.hd)')];
  const symbols = rows.map(r => r.querySelector('.name b').textContent);
  assert.deepEqual(symbols, ['NVDA', 'AMD', 'KO']);
  const open = new Map();
  for (const [i, row] of rows.entries()) {
    const cells = row.querySelectorAll('.c-open');
    assert.equal(cells.length, 1, `${symbols[i]} must have one Open result cell`);
    open.set(symbols[i], cells[0]);
    const cap = cells[0].firstElementChild;
    assert.equal(cap.getAttribute('class'), 'open-cap', 'the label leads the cell');
    assert.equal(cap.textContent, 'Open result');
    assert.equal(cap.getAttribute('aria-hidden'), 'true', 'the figure or reasoned dash owns the accessible name');
  }
  const cell = symbol => open.get(symbol);
  const names = el => [el, ...el.querySelectorAll('[aria-label]')]
    .filter(node => node.getAttribute('aria-label')?.startsWith('Open result:'));
  assert.equal(cell('NVDA').getAttribute('role'), 'img');
  assert.equal(cell('NVDA').getAttribute('aria-label'), `Open result: +$${NB}1,55`, 'the figure reads with its label and amount');
  assert.equal(names(cell('NVDA')).length, 1, 'one complete Open result name');
  // A labelled dash already owns the complete name: the cell and caption stay silent beside it.
  const dash = cell('KO').querySelector('.position-value');
  assert.match(dash.getAttribute('aria-label'), /^Open result: /);
  assert.equal(cell('KO').getAttribute('aria-label'), null);
  assert.equal(cell('KO').querySelector('.open-cap').getAttribute('aria-hidden'), 'true');
  assert.equal(names(cell('KO')).length, 1, 'one complete unavailable name');
  // The header row keeps its own column label and gains no caption.
  assert.equal(doc.querySelector('.prow.hd .open-cap'), null);
  assert.equal(htmlDocument(keptHtml(ctx)).querySelector('.open-cap'), null, 'kept holdings have no Open result column');
  // CSS: no hidden box above phone width, and a real caption in the phone block.
  const css = readFileSync(new URL('../public/joe/app.css', import.meta.url), 'utf8');
  const base = css.match(/\n\.prow \.open-cap \{ ([^}]*) \}/);
  assert.ok(base, 'a base rule exists');
  assert.equal(base[1].trim(), 'display: none;', 'a desktop caption contributes no clipped layout box');
  const phoneStart = css.indexOf('/* ---------- Phone ---------- */\n@media (max-width: 700px) {');
  const phoneEnd = css.indexOf('\n}', phoneStart);
  assert.ok(phoneStart > 0 && phoneEnd > phoneStart, 'the 700 px phone block exists');
  const block = css.slice(phoneStart, phoneEnd);
  const phone = block.match(/\n  \.prow \.open-cap \{ ([^}]*) \}/);
  assert.ok(phone, 'the caption rule sits in the 700 px block');
  const hidden = block.indexOf('  .prow.hd { display: none; }');
  assert.ok(hidden >= 0 && hidden < phone.index, 'the hidden header row precedes the caption');
  for (const decl of ['display: block;', 'color: var(--ink-3);', 'font-size: 12px;', 'white-space: nowrap;']) assert.ok(phone[1].includes(decl), decl);
});
