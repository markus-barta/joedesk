import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { DESK_IDS, observedInterval, sharedWindowCompare, toColumns } = await import('../public/joe/history-model.js');
// Keep the real chart and the private comparison builder on the same HS instance.
const { HS, historyChart, compareLine } = await builders('history.js', ['compareLine']);
const file = new URL('../docs/examples/curve-comparison.html', import.meta.url);
const html = readFileSync(file, 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const minute = 60_000, start = Date.parse('2026-10-14T08:00:00Z'), end = start + 60 * minute;
const time = m => m === 60 ? '11:00' : '10:' + String(m).padStart(2, '0');
const euros = n => '€' + n.toLocaleString('en-US');
const text = el => el.textContent.replace(/\s+/g, ' ').trim();
const warning = 'Comparison needs two readings in a row after the gap.';
const examples = [
  { set: 'gap', rows: [[0, 4900], [10, 4910], [50, 5000], [60, 5010]], from: 50, gap: 40 },
  { set: 'add', rows: [[0, 4900], [10, 4910], [30, 4955], [50, 5000], [60, 5010]], from: 0, gap: 0 },
  { set: 'omit', rows: [[0, 4900], [10, 4910], [60, 5010]], from: null, gap: 50 },
];

function checkTable(doc, rows) {
  const values = doc.querySelectorAll('tbody tr').map(row => row.children.map(text));
  assert.deepEqual(values, rows.map(([m, j]) => [time(m), euros(j), '€5,000', '€5,000']));
}

test('Curve example opens from the relative README link with the four-reading explanation before scripting', () => {
  const readme = readFileSync(new URL('README.md', file), 'utf8');
  assert.match(readme, /download.*\.html.*open.*browser/is);
  const links = [...readme.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)].map(m => m[1]);
  assert.deepEqual(links, ['./curve-comparison.html']);
  assert.equal(new URL(links[0], new URL('README.md', file)).href, file.href);

  const doc = htmlDocument(html);
  assert.equal(doc.querySelector('#controls').hidden, true);
  assert.match(text(doc.querySelector('main')), /Results → Curve.*Change since.*from.*14 October 2026 · Vienna time \(UTC\+2\)/);
  assert.match(text(doc.querySelector('#results')), /J at chart end \+€110 10:00 to 11:00 €5,010 − €4,900 J in comparison \+€10 10:50 to 11:00 €5,010 − €5,000/);
  assert.match(text(doc.querySelector('#rule')), /visible left edge.*latest uninterrupted stretch shared by all selected desks/);
  assert.match(text(doc.querySelector('#explanation')), /40-minute gap.*10:10.*10:50.*doesn’t mean the balance stayed flat/);
  checkTable(doc, examples[0].rows);
  assert.equal(doc.querySelectorAll('a, link, form, [src], [href]').length, 0);
  assert.deepEqual(doc.querySelectorAll('input').map(el => el.getAttribute('type')), Array(5).fill('radio'));
  assert.doesNotMatch(script, /\b(?:location|URLSearchParams|import|fetch|XMLHttpRequest|navigator|localStorage|sessionStorage|cookie|clipboard)\b/);
});

// Supply just the radio behaviour missing from the preview DOM. Run the
// unmodified inline script, including its initial render and change listeners.
function examplePage() {
  const document = htmlDocument(html);
  const radios = document.querySelectorAll('input');
  for (const radio of radios) {
    radio.defaultChecked = radio.hasAttribute('checked');
    radio.value = radio.getAttribute('value');
    radio.addEventListener = (event, fn) => { radio['on' + event] = fn; };
  }
  const query = document.querySelector.bind(document);
  document.querySelector = selector => selector.endsWith(':checked')
    ? document.querySelectorAll(selector.slice(0, -8)).find(el => el.checked) : query(selector);
  const context = { document };
  runInNewContext(script, context);
  assert.equal(query('#controls').hidden, false);
  assert.equal(query('#diagram').hidden, false);
  return { document, query, lastGap: context.lastGap, choose(value) {
    const target = radios.find(el => el.value === value);
    for (const el of radios) if (el.getAttribute('name') === target.getAttribute('name')) el.checked = el === target;
    target.onchange();
  } };
}

function point(ms, balance) {
  return { t: new Date(ms).toISOString(), totals: {}, desks: Object.fromEntries(DESK_IDS.map(id => [id, {
    historyBasis: id + '.v1', money: { equity: { amount: String(id === 'j' ? balance : 5000), currency: 'EUR' } },
  }])) };
}

test('Curve example and board both accept 20 minutes and break immediately above it without a continuity claim', () => {
  const { lastGap } = examplePage();
  for (const span of [20 * minute - 1, 20 * minute, 20 * minute + 1, 40 * minute]) {
    const cols = toColumns([point(start, 4900), point(start + span, 4910)]);
    const continuous = observedInterval(cols, 1);
    assert.equal(continuous, span <= 20 * minute);
    assert.equal(lastGap([[0, 4900], [span / minute, 4910]]) === 0, continuous);
  }
});

// All fixture amounts are whole euros. Translate only the board's separators
// and zero cents so the observed and compared amounts can be matched directly.
const english = value => value.replaceAll('\u00a0', ' ').replace(/€ ([\d.]+),00/g, (_, n) => '€' + n.replaceAll('.', ','));

function inspectBoard(t, rows, measure) {
  const saved = { ...HS };
  t.after(() => { Object.assign(HS, saved); });
  for (const key of ['document', 'matchMedia']) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => { if (prior) Object.defineProperty(globalThis, key, prior); else delete globalThis[key]; });
  }
  globalThis.document = htmlDocument('<div id="histChart"><div class="ctip"></div></div><div id="histLive"></div>');
  globalThis.matchMedia = () => ({ matches: true });
  const chart = document.querySelector('#histChart');
  Object.assign(chart, { clientWidth: 678, clientHeight: 250 });
  Object.assign(HS, { desks: DESK_IDS.slice(), preset: 'all', follow: true, view: null, measure });
  const columns = toColumns(rows.map(([m, j]) => point(start + m * minute, j)));
  historyChart({ now: new Date(end).toISOString(), states: { history: { value: { columns } } } });
  assert.deepEqual(HS.shown, [start, end]);
  chart.onkeydown({ key: 'End', target: chart, preventDefault() {} });
  return {
    announcement: english(document.querySelector('#histLive').textContent),
    comparison: english(compareLine(columns, HS.shown, end, measure).text),
    shared: sharedWindowCompare(columns, HS.desks, HS.shown, end),
  };
}

for (const { set, rows, from, gap } of examples) for (const measure of ['change', 'money']) {
  test(`Curve example matches chart End and comparison for ${rows.length} readings in ${measure}`, t => {
    const { document, query, choose } = examplePage();
    choose(set);
    choose(measure);
    checkTable(document, rows);
    const change = measure === 'change';
    const board = inspectBoard(t, rows, measure);
    const value = text(query('#chartValue'));
    assert.equal(value, change ? '+€110' : '€5,010');
    assert.equal(text(query('#chartRange')), change ? '10:00 to 11:00' : 'At 11:00');
    assert.equal(text(query('#chartDetail')), change ? '€5,010 − €4,900' : 'Window from 10:00');
    const other = change ? '€0' : '€5,000';
    assert.equal(board.announcement, [
      'Wed 14 Oct, 11:00 Vienna time', ...(change ? ['Change since Wed 14 Oct, 10:00'] : []),
      `J ${value} observed`, `Joe ${other} observed`, `Joel ${other} observed`,
    ].join('\n'));

    assert.deepEqual(document.querySelectorAll('.point').map(text), rows.map(([, j]) => euros(j)));
    assert.deepEqual(document.querySelectorAll('.tick').map(text), rows.map(([m]) => time(m)));
    assert.deepEqual(document.querySelectorAll('.gap').map(text), gap ? [gap + ' min gap'] : []);
    const segments = document.querySelectorAll('.plot line').map(el => ['x1', 'x2'].map(k => Number(el.getAttribute(k))));
    assert.deepEqual(segments, rows.slice(1).map(([m], i) => [rows[i][0], m]).filter(([a, b]) => b - a <= 20));

    if (from === null) {
      assert.deepEqual(board.shared, { ok: false, reason: 'gap' });
      assert.equal(board.comparison, warning);
      assert.equal(text(query('#shared')), board.comparison);
      assert.equal(query('#shared .value, #shared .range, #shared .detail, .available, .compared'), null);
      return;
    }
    const { startAt, endAt, after, desks } = board.shared;
    assert.deepEqual([startAt, endAt, after], [new Date(start + from * minute).toISOString(),
      new Date(end).toISOString(), gap ? 'gap' : null]);
    assert.deepEqual(desks.map(d => [d.id, d.start, d.end]), [
      ['j', gap ? 5000 : 4900, 5010], ['joe', 5000, 5000], ['joel', 5000, 5000],
    ]);
    const result = text(query('#shared .value'));
    const base = euros(desks[0].start);
    assert.equal(result, change ? (gap ? '+€10' : '+€110') : base + ' to €5,010');
    assert.equal(text(query('#shared .range')), time(from) + ' to 11:00');
    if (change) assert.equal(text(query('#shared .detail')), '€5,010 − ' + base);
    else assert.equal(query('#shared .detail'), null);
    assert.equal(text(query('.compared')), 'Comparison · ' + (60 - from) + ' min');
    const lead = gap ? (change ? 'Change in the last' : 'Last') + ' 10 min with continuous data, from Wed 14 Oct, 10:50'
      : (change ? 'Change from' : 'From') + ' Wed 14 Oct, 10:00 to Wed 14 Oct, 11:00';
    const flat = change ? '€0' : '€5,000 to €5,000';
    assert.equal(board.comparison, `${lead}: J ${result} · Joe ${flat} · Joel ${flat}`);
  });
}
