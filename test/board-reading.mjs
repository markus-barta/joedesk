import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { at, boardFeeds, now } from './board-http-fixture.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { boardStates } = await import('../public/joe/board-state.js');
const { toColumns } = await import('../public/joe/history-model.js');

const file = new URL('../docs/board-reading.html', import.meta.url);
const html = readFileSync(file, 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const flat = text => text.replace(/\s+/g, ' ').trim();

function guide() {
  const document = htmlDocument(html);
  const el = id => document.getElementById(id);
  const text = id => flat(el(id).textContent);
  // Supply the native form properties absent from the markup-only fixture.
  for (const select of document.querySelectorAll('select')) {
    const options = select.querySelectorAll('option');
    Object.defineProperty(select, 'selectedOptions', {
      get: () => options.filter(option => option.getAttribute('value') === select.value),
    });
  }
  const radios = document.querySelectorAll('input');
  for (const radio of radios) radio.value = radio.getAttribute('value');
  runInNewContext(script, { document }, { filename: file.pathname });

  function select(id, value) {
    const control = el(id);
    control.value = value;
    assert.equal(control.selectedOptions.length, 1);
    control.onchange();
  }
  function choose(value) {
    for (const radio of radios) radio.checked = radio.value === value;
    radios.find(radio => radio.checked).onchange();
  }
  const lines = () => ({
    summary: text('summary'),
    history: flat(text('historyLabel') + ' ' + text('historyDates')),
    results: flat(text('resultsLabel') + ' ' + text('resultsDates')),
  });
  return { document, el, text, lines, select, choose, click: id => el(id).onclick() };
}

// Render the actual Settings section over in-memory observations only.
async function settings(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const doc = htmlDocument('');
  globalThis.document = doc;
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  const { freshnessSection, renderFreshness } = await builders('settings.js', ['freshnessSection', 'renderFreshness']);
  doc.innerHTML = freshnessSection();
  const content = id => doc.getElementById(id).textContent.trim();
  return (feeds, signedOut = false) => {
    const states = boardStates(feeds, now);
    if (signedOut) states.session = 'signed-out';
    renderFreshness({ feeds, states, now });
    const labels = doc.querySelectorAll('#freshnessRows dt');
    const values = doc.querySelectorAll('#freshnessRows dd .st');
    const rows = Object.fromEntries(labels.map((label, i) => [label.textContent, values[i].textContent]));
    const history = content('historyCoverage'), results = content('resultsCoverage');
    return {
      rows, history, results,
      lines: { summary: flat(content('freshnessSummary')), history: flat(history), results: flat(results) },
    };
  };
}

function sample({ readings = [-60, 0], historyAge = 0, resultsAge = 0, incomplete = false, empty = false } = {}) {
  const feeds = boardFeeds();
  const columns = toColumns(readings.map(seconds => ({ t: at(now, seconds) })));
  Object.assign(feeds.history.value, { points: columns.n, columns, receivedAt: at(now, -historyAge) });
  const results = feeds.results.value;
  results.receivedAt = at(now, -resultsAge);
  if (incomplete) results.missingDays = [results.trackingStart];
  if (empty) results.trades = [];
  return feeds;
}

const gap = { readings: [-86400, 0], incomplete: true };
const late = { readings: [-120, -60], historyAge: 60 };

test('The recovery note links once to the self-contained local guide', () => {
  const note = new URL('gateway-flap-recovery.md', file);
  const md = readFileSync(note, 'utf8');
  assert.equal(md.match(/board-reading\.html/g)?.length, 1);
  const link = md.match(/\[[^\]]+\]\((board-reading\.html)\)/);
  assert.equal(new URL(link[1], note).href, file.href);
  assert.match(md, /save .*board-reading\.html.*open it locally/i);
  const doc = htmlDocument(html);
  assert.equal(doc.querySelector('html').getAttribute('lang'), 'en');
  assert.equal(doc.querySelectorAll('[href], [src], [srcset], form, textarea, [contenteditable], input:not([type="radio"])').length, 0);
  assert.doesNotMatch(html, /<script\s|@import|url\(|https?:\/\//i);
  assert.match(doc.querySelector('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'), /default-src 'none'/);
  assert.doesNotMatch(script, /\b(fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|location|URL|window|navigator|clipboard|localStorage|sessionStorage|indexedDB|cookie|FileReader|import)\b/);
});

test('The five examples match Settings headlines, update rows, Vienna dates, desk and recorded closes', async t => {
  const render = await settings(t);
  const page = guide();
  assert.deepEqual(page.lines(), render(sample(gap)).lines);
  assert.match(page.text('intro'), /five checks are current.*fresh update alone can’t fill a gap/);
  for (const [id, input, name] of [
    ['continuous', {}, 'History'],
    ['gap', gap, 'History'],
    ['empty', { ...gap, empty: true }, 'Results'],
    ['late', late, 'History'],
    ['stopped', { ...gap, resultsAge: 180 }, 'Results'],
  ]) {
    const actual = render(sample(input));
    page.click(id);
    assert.deepEqual(page.lines(), actual.lines, id);
    assert.equal(page.text('row'), name + ' · ' + actual.rows[name]);
    assert.deepEqual(page.document.querySelectorAll('[aria-pressed="true"]').map(el => el.id), [id]);
    assert.match(page.text('source'), /Example headline/);
  }
  page.click('reset');
  assert.deepEqual(page.lines(), render(sample(gap)).lines);
});

test('Changing one row never supplies a headline or dates, and age works both ways with coverage', async t => {
  const page = guide(), render = await settings(t);
  assert.match(page.text('meaning'), /recent, yet History has a gap/);
  assert.match(page.text('intervals'), /Vienna dates with readings.*continuity is unknown/);
  assert.match(page.text('closes'), /date range cover only recorded closes.*actual total is unknown/);
  page.select('history', 'continuous');
  page.choose('close');
  for (const [row, input] of [
    ['history-late', late],
    ['history-stopped', { readings: [-240, -180], historyAge: 180 }],
    ['results-late', { resultsAge: 60 }],
    ['results-stopped', { resultsAge: 180 }],
  ]) {
    const actual = render(sample(input));
    page.select('update', row);
    const name = row.startsWith('history') ? 'History' : 'Results';
    assert.equal(page.text('summary'), name + ' · ' + actual.rows[name]);
    assert.equal(page.text('historyLabel'), flat(actual.history.split('\n')[0]));
    assert.equal(page.text('resultsLabel'), flat(actual.results.split('\n')[0]));
    assert.match(page.text('meaning'), /overdue, even though History reports no gaps/);
    assert.match(page.text('intervals'), /nothing about when History last advanced/);
    assert.match(page.text('source'), /total unknown/);
    assert.equal(page.text('historyDates') + page.text('resultsDates'), '');
    assert.equal(page.document.querySelectorAll('[aria-pressed="true"]').length, 0);
  }
  page.select('update', 'results-fresh');
  page.select('history', 'gap');
  page.choose('partial');
  assert.match(page.text('meaning'), /Results update is recent, yet History has a gap.*missing others/);
  assert.equal(page.text('summary'), 'Results · Fresh');
  assert.equal(page.text('historyDates') + page.text('resultsDates'), '');
});

test('One reading, empty and incomplete empty records, and unavailable lines stay distinct', async t => {
  const page = guide(), render = await settings(t);
  page.select('history', 'single');
  page.choose('none');
  const ordinary = render(sample({ readings: [0], empty: true }));
  assert.equal(page.text('historyLabel'), flat(ordinary.history.split('\n')[0]));
  assert.match(page.text('intervals'), /takes two readings.*interval/);
  assert.doesNotMatch(page.text('meaning'), /no gaps/);
  assert.equal(page.text('resultsLabel'), flat(ordinary.results));
  assert.match(page.text('closes'), /zero closes with no incomplete warning/);

  page.choose('missing');
  const incomplete = render(sample({ readings: [0], incomplete: true, empty: true }));
  assert.equal(page.text('resultsLabel'), flat(incomplete.results));
  assert.match(page.text('meaning'), /No closes are recorded, but some may be missing/);
  assert.match(page.text('closes'), /zero closes.*hide activity.*unknown/);

  const feeds = sample({ readings: [] });
  delete feeds.results.value.trades;
  const unknown = render(feeds);
  page.select('history', 'unknown');
  assert.equal(page.lines().history, flat(unknown.history));
  assert.equal(page.lines().results, flat(incomplete.results));
  page.choose('unknown');
  assert.equal(page.lines().results, flat(unknown.results));
  assert.match(page.text('intervals'), /dates and continuity are unknown/);
  assert.match(page.text('closes'), /missing count is different from zero/);
  assert.doesNotMatch(page.text('meaning'), /zero|no gaps|no closes|missing others/i);
});

test('Signed out clears previous choices, figures and interpretations just as Settings hides both lines', async t => {
  const page = guide(), render = await settings(t);
  const feeds = sample({ ...gap, resultsAge: 180 });
  page.click('stopped');
  assert.deepEqual(page.lines(), render(feeds).lines);
  page.click('out');
  assert.deepEqual(page.lines(), render(feeds, true).lines);
  assert.equal(page.text('summary'), 'Signed out');
  assert.equal(page.el('update').value + page.el('history').value, '');
  assert.ok(page.document.querySelectorAll('input').every(el => !el.checked));
  assert.ok(page.document.querySelectorAll('.choice').every(el => el.hidden));
  assert.ok(page.document.querySelectorAll('.reading h3, .reading p').every(el => !el.textContent));
  assert.deepEqual(page.document.querySelectorAll('button').filter(el => !el.hidden).map(el => el.id), ['out', 'reset']);
  page.click('reset');
  assert.deepEqual(page.lines(), render(sample(gap)).lines);
});
