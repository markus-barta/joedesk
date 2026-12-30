import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { MIN, body, point, words } from './fixtures/account-fixtures.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { acceptAccountHistory, windowFigures } = await import('../public/joe/account-model.js');
const { accountSkeleton, windowHtml, maxDrawdownHtml } = await builders('account.js', ['windowHtml', 'maxDrawdownHtml']);
const hero = htmlDocument(accountSkeleton()).querySelector('#acctMaxDrawdown .term');
const euros = [100, 50, 300, 240, 400, 390, 400];
const times = ['10:00', '10:10', '10:20', '10:30', '10:40', '10:50', '11:00'];
const stamps = times.map((_, i) => Date.parse('2026-10-14T08:00:00Z') + i * 10 * MIN);
const { short, daily } = acceptAccountHistory(body(euros.map((value, i) => point(stamps[i], String(value))), []));
const file = new URL('../docs/account-drops/account-drops.html', import.meta.url);
const html = readFileSync(file, 'utf8');
const text = el => words(el.textContent).replace(/\s+/g, ' ').trim();
const contents = (doc, selector) => doc.querySelectorAll(selector).map(text);
const coords = indices => indices.map(i => (i * 10) + ',' + (400 - euros[i])).join(' ');

// Supply just event registration to the preview DOM. Drive the real inline
// script via its controls and read the resulting markup, including the SVG.
function example() {
  const doc = htmlDocument(html), events = new Map();
  for (const el of doc.querySelectorAll('button, select')) {
    el.addEventListener = (name, handler) => events.set(el.id + '.' + name, handler);
  }
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  runInNewContext(scripts[0][1], { document: doc }, { filename: file.pathname });
  const click = id => events.get(id + '.click')();
  const change = (id, value) => {
    doc.getElementById(id).value = value;
    events.get(id + '.change')();
  };
  return { doc, click, change };
}

// Account returns the change but no timestamps for the two ranked losses.
// In these seven snapshots each negative change identifies exactly one
// chronological pair. Search all pairs independently of the page's high scan.
function rankedPair(indices, figure) {
  if (!figure || figure.change === 0n) return [];
  const pairs = [];
  for (const a of indices) for (const b of indices) {
    if (a < b && short.u[b] - short.u[a] === figure.change) pairs.push([a, b]);
  }
  assert.equal(pairs.length, 1);
  assert.equal(figure.change * 10000n, figure.pct * short.u[pairs[0][0]]);
  return pairs[0];
}

function dashboard(first, last) {
  const shown = [stamps[first], stamps[last]];
  const { summary, maxDrawdown, fromHigh } = windowFigures(short, shown);
  const indices = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  assert.equal(summary.count, indices.length);
  const summaryDoc = htmlDocument(windowHtml(short, shown, daily, false));
  const item = el => [
    text(el.querySelector('.ink2')),
    contents(el, '.acct-fig, .muted').join(' · '),
  ];
  const pairs = [
    rankedPair(indices, maxDrawdown),
    rankedPair(indices, summary.drawdown),
    fromHigh ? [...new Set([stamps.indexOf(fromHigh.highAt), stamps.indexOf(fromHigh.t)])] : [],
  ];
  const figures = [
    [text(hero), text(htmlDocument(maxDrawdownHtml(maxDrawdown)))],
    item(summaryDoc.querySelectorAll('.acct-item').at(-1)),
    item(summaryDoc.querySelector('#acctFromHigh')),
  ];
  const timesFor = pair => {
    if (!pair.length) return summary.count === 1 ? '' : 'No fall';
    if (pair.length === 1) return times[pair[0]] + ' high & last';
    return pair.map(i => times[i]).join(' → ');
  };
  return { indices, pairs, figures, labels: pairs.map(timesFor), needsTwo: text(summaryDoc).includes('Drops need 2 values') };
}

function checkFigures(doc, expected) {
  const cards = doc.querySelectorAll('.metric');
  assert.deepEqual(cards.map(card => [text(card.querySelector('.name')), text(card.querySelector('.amount'))]), expected.figures);
  assert.deepEqual(contents(doc, '.times'), expected.labels);
  assert.equal(text(doc.querySelector('#window')).includes('Drops need 2 values'), expected.needsTwo);
  if (expected.needsTwo) {
    const [index] = expected.indices;
    assert.equal(text(doc.querySelector('#math')), times[index] + ' · €' + euros[index]);
  }
  assert.equal(doc.querySelector('#visible').getAttribute('points'), coords(expected.indices));
  for (const selector of ['.tick.outside span', 'tr.outside th']) {
    assert.deepEqual(contents(doc, selector), times.filter((_, i) => !expected.indices.includes(i)));
  }
}

function checkHighlight(doc, expected, metric) {
  const pair = expected.pairs[metric], marked = pair.map(i => times[i]);
  const selected = doc.querySelectorAll('.metric[aria-pressed="true"]');
  assert.equal(selected.length, 1);
  assert.equal(text(selected[0].querySelector('.name')), expected.figures[metric][0]);
  assert.deepEqual(contents(doc, '.tick.marked span'), marked);
  assert.deepEqual(contents(doc, 'tr.marked th'), marked);
  assert.deepEqual(contents(doc, '.tick b'), times.map((_, i) => i === pair[0] ? 'A' : i === pair[1] ? 'B' : ''));
  const labels = pair.length === 1 ? ['A · High & last'] : metric === 2 ? ['A · High', 'B · Last'] : ['A · Peak', 'B · Trough'];
  assert.deepEqual(doc.querySelectorAll('tbody tr').map(row => text(row.querySelectorAll('td')[1])),
    times.map((_, i) => labels[pair.indexOf(i)] ?? (expected.indices.includes(i) ? 'Yes' : 'Outside')));
  const trace = doc.querySelector('#trace');
  assert.equal(trace.getAttribute('points'), pair.length === 2 ? coords(pair) : '');
  assert.equal(trace.classList.contains('tie'), pair.length === 2 && euros[pair[0]] === euros[pair[1]]);
  if (pair.length) {
    const [label, amounts] = expected.figures[metric];
    const [primary, detail] = amounts.split(' · ');
    const [money, pct] = metric === 0 ? [detail, primary] : [primary, detail];
    const change = money === 'At high' ? '€0' : money.replace(' ', '').replace(',00', '');
    assert.equal(text(doc.querySelector('#math')), label + ' · ' + change + ' ÷ €' + euros[pair[0]] + ' = ' + pct);
  }
}

test('the offline file explains the opening window and recovery without running the script', () => {
  const doc = htmlDocument(html), opening = dashboard(0, 5);
  assert.match(readFileSync(new URL('README.md', file), 'utf8'), /\]\(\.\/account-drops\.html\)/);
  assert.doesNotMatch(html, /\b(?:src|href|action)\s*=|@import|\b(?:import|fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|clipboard|location)\b/i);
  assert.ok(doc.querySelector('#controls').hidden);
  assert.equal(doc.querySelectorAll('.metric[disabled]').length, 3);
  assert.match(text(doc.querySelector('noscript')), /11:00.*At high · 0 %/);
  assert.match(text(doc.querySelector('.intro')), /Divide each loss by its starting high/);
  assert.equal(text(doc.querySelector('#window')), '10:00–10:50 · 6 snapshots');
  assert.deepEqual(contents(doc, 'tbody th'), times);
  assert.deepEqual(doc.querySelectorAll('tbody tr').map(row => text(row.querySelector('td'))), euros.map(n => '€' + n));
  assert.deepEqual(contents(doc, '.tick span'), times);
  assert.equal(doc.querySelector('.context').getAttribute('points'), coords([...times.keys()]));
  doc.querySelectorAll('.tick').forEach((tick, i) => assert.equal(tick.getAttribute('style'), '--minute:' + i * 10 + ';--equity:' + euros[i]));
  checkFigures(doc, opening);
  checkHighlight(doc, opening, 0);
});

for (let first = 0; first < times.length; first++) for (let last = first; last < times.length; last++) {
  test('Account match and all three highlights for ' + times[first] + '–' + times[last], () => {
    const { doc, change, click } = example(), expected = dashboard(first, last);
    change('end', times[last]);
    change('start', times[first]);
    assert.deepEqual(contents(doc, '#start option'), times);
    assert.deepEqual(contents(doc, '#end option'), times);
    assert.deepEqual(doc.querySelectorAll('#start option').map(o => o.disabled), times.map((_, i) => i > last));
    assert.deepEqual(doc.querySelectorAll('#end option').map(o => o.disabled), times.map((_, i) => i < first));
    const band = doc.querySelector('.band').style;
    assert.equal(band.left, first / 6 * 100 + '%');
    assert.equal(band.right, (6 - last) / 6 * 100 + '%');
    checkFigures(doc, expected);
    checkHighlight(doc, expected, 0);
    for (const [i, id] of ['max', 'biggest', 'from'].entries()) {
      click(id);
      checkFigures(doc, expected);
      checkHighlight(doc, expected, i);
      const status = text(doc.querySelector('#status'));
      for (const part of [...expected.figures[i], expected.labels[i] || 'Drops need 2 values']) assert.ok(status.includes(part), status);
      assert.ok(status.length < 110);
    }
  });
}

test('recovery keeps the first high, invalid edges revert, reset clears even a singleton', () => {
  const { doc, change, click } = example();
  const bounds = () => [doc.getElementById('start').value, doc.getElementById('end').value];
  assert.deepEqual(bounds(), ['10:00', '10:50']);
  click('from');
  checkHighlight(doc, dashboard(0, 5), 2);
  click('extend');
  assert.deepEqual(bounds(), ['10:00', '11:00']);
  assert.deepEqual(contents(doc, '.amount'), ['−50,00 % · −€ 50,00', '−€ 60,00 · −20,00 %', 'At high · 0 %']);
  assert.deepEqual(contents(doc, '.tick.marked span'), ['10:40', '11:00']);
  change('start', '10:50');
  assert.deepEqual(contents(doc, '.amount'), ['0,00 % · € 0,00', 'None · 0 %', 'At high · 0 %']);
  change('end', '10:50');
  for (const [id, value] of [['start', '11:00'], ['end', '10:20'], ['end', '10:51'], ['start', '']]) {
    change(id, value);
    assert.deepEqual(bounds(), ['10:50', '10:50']);
    checkFigures(doc, dashboard(5, 5));
    checkHighlight(doc, dashboard(5, 5), 2);
  }
  click('reset');
  assert.deepEqual(bounds(), ['10:00', '10:50']);
  checkFigures(doc, dashboard(0, 5));
  checkHighlight(doc, dashboard(0, 5), 0);
});
