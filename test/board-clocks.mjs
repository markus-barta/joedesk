import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { NY, VIENNA, nyDay, viennaDay, wall } from '../time.mjs';

const file = new URL('../docs/board-clocks.html', import.meta.url);
const html = readFileSync(file, 'utf8');
const [, source] = html.match(/<script id="conversion">([\s\S]*?)<\/script>/);
const { compare, isoOffset } = runInNewContext(`${source}\n({ compare, isoOffset })`, {}, { filename: file.pathname });

// Start from a Vienna reading and require the complete ordered set of UTC
// instants. Check both wall clocks and both date keys against the board.
function check(input, ...utcMinutes) {
  const { readings, error } = compare(...input.split(' '));
  assert.ok(readings, `${input}: ${error}`);
  assert.deepEqual(Array.from(readings, r => r.instant), utcMinutes.map(t => t + ':00.000Z'), input);
  for (const { instant, vienna, newYork } of readings) {
    assert.equal(vienna.date, viennaDay(instant), instant);
    assert.equal(newYork.date, nyDay(instant), instant);
    for (const [zone, local] of [[VIENNA, vienna], [NY, newYork]]) {
      const expected = wall(instant, zone);
      assert.equal(`${local.date} ${local.time}:00`, expected, `${instant} in ${zone}`);
      const timestamp = `${local.date}T${local.time}${isoOffset(local.offset)}`;
      assert.equal(new Date(timestamp).toISOString(), instant, `${timestamp} in ${zone}`);
    }
  }
  return readings;
}

test('board clocks: the two examples and the week when New York is five hours behind', () => {
  check('2026-10-15 00:30', '2026-10-14T22:30');
  check('2026-10-15 06:30', '2026-10-15T04:30');
  const [reading] = check('2026-10-30 00:30', '2026-10-29T23:30');
  assert.equal(reading.newYork.time, '19:30');
  assert.equal(isoOffset(reading.vienna.offset), '+01:00');
  assert.equal(isoOffset(reading.newYork.offset), '-04:00');
});

test('board clocks: each date changes at its own midnight', () => {
  check('2026-10-14 23:59', '2026-10-14T21:59');
  check('2026-10-15 00:00', '2026-10-14T22:00');
  check('2026-10-15 05:59', '2026-10-15T03:59');
  check('2026-10-15 06:00', '2026-10-15T04:00');
});

test('board clocks: Vienna skips the spring hour and repeats the autumn hour in order', () => {
  check('2026-03-29 01:59', '2026-03-29T00:59');
  for (const time of ['02:00', '02:30', '02:59']) {
    const gap = compare('2026-03-29', time);
    assert.equal(gap.field, 'time');
    assert.match(gap.error, /does not exist in Vienna/);
    assert.equal(gap.readings, undefined);
  }
  check('2026-03-29 03:00', '2026-03-29T01:00');
  check('2026-10-25 01:59', '2026-10-24T23:59');
  check('2026-10-25 02:00', '2026-10-25T00:00', '2026-10-25T01:00');
  check('2026-10-25 02:30', '2026-10-25T00:30', '2026-10-25T01:30');
  check('2026-10-25 02:59', '2026-10-25T00:59', '2026-10-25T01:59');
  check('2026-10-25 03:00', '2026-10-25T02:00');
});

test('board clocks: New York spring jump and both New York 01:30 readings', () => {
  check('2026-03-08 07:59', '2026-03-08T06:59');
  check('2026-03-08 08:00', '2026-03-08T07:00');
  check('2026-11-01 06:30', '2026-11-01T05:30');
  check('2026-11-01 06:59', '2026-11-01T05:59');
  check('2026-11-01 07:00', '2026-11-01T06:00');
  check('2026-11-01 07:30', '2026-11-01T06:30');
});

test('board clocks: leap day, year rollover and the first and last supported Vienna minutes', () => {
  check('2000-01-01 00:00', '1999-12-31T23:00');
  check('2024-02-29 00:00', '2024-02-28T23:00');
  check('2024-02-29 23:59', '2024-02-29T22:59');
  check('2027-01-01 00:00', '2026-12-31T23:00');
  check('2099-12-31 23:59', '2099-12-31T22:59');
});

test('board clocks: no normalization of partial, impossible or out-of-range entries', () => {
  for (const date of ['', '2026-01-', '2026-2-03', '2026-02-29', '2026-04-31', '2026-00-01', '2026-13-01',
    '2026-01-00', '1999-12-31', '2100-01-01', '15/10/2026', '2026-10-15Z', null]) {
    const invalid = compare(date, '12:00');
    assert.equal(invalid.field, 'date', date);
    assert.equal(invalid.readings, undefined);
  }
  for (const time of ['', '02:', '2:30', '02:3', '24:00', '00:60', '12:30:45', '12:30Z', '12:30+01:00', null]) {
    const invalid = compare('2026-10-15', time);
    assert.equal(invalid.field, 'time', time);
    assert.equal(invalid.readings, undefined);
  }
});

test('board clocks: Daily account closes links directly to the self-contained local HTML', () => {
  const guide = new URL('../docs/joe-history-contract.md', import.meta.url);
  const text = readFileSync(guide, 'utf8');
  const section = text.split('## Daily account closes\n')[1].split('\n## ')[0];
  const [, link] = section.match(/\[[^\]]+\]\((board-clocks\.html)\)/);
  assert.equal(new URL(link, guide).href, file.href);
  assert.match(section, /open the\s+HTML file locally/i);
  assert.equal(text.split(link).length, 2);
  assert.doesNotMatch(html, /\b(?:src|href|action)\s*=|@import\b|\burl\s*\(/i);
  assert.doesNotMatch(html, /\b(?:location|fetch|XMLHttpRequest|WebSocket|navigator|localStorage|sessionStorage|indexedDB|FileReader)\b/);
});
