import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { wall as productionWall, NY, VIENNA, isRTH, marketSession, nyDay, viennaDay, viennaISOWeek, calendarDays, MARKET_CALENDAR,
  zonedInstant, sessionBounds, nextOpen, previousSession, sessionLabel, sessionDayName, zoneGap, USUAL_GAP_HOURS } from '../time.mjs';
import { REASONS } from '../contracts/index.mjs';
import { panelState, feedAge } from '../contracts/panel-state.mjs';

const { vectors } = JSON.parse(readFileSync(new URL('../fixtures/time-vectors.json', import.meta.url)));

// Test-only IANA oracle: verifies the hand-written vectors while the production
// time module remains assigned to P2. Do not import this into the product.
const formats = new Map();
function wall(utc, timeZone) {
  if (!formats.has(timeZone)) formats.set(timeZone, new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
    minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }));
  const p = Object.fromEntries(formats.get(timeZone).formatToParts(new Date(utc)).map(p => [p.type, p.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

for (const vector of vectors) test(`time vector: ${vector.id}`, () => {
  const ny = wall(vector.utc, 'America/New_York');
  const vienna = wall(vector.utc, 'Europe/Vienna');
  assert.equal(ny, vector.ny);
  assert.equal(vienna, vector.vienna);
  assert.equal(productionWall(vector.utc, NY), vector.ny);
  assert.equal(productionWall(vector.utc, VIENNA), vector.vienna);
  assert.equal(viennaDay(vector.utc), vector.vienna.slice(0, 10));
  assert.equal(isRTH(vector.utc), vector.rth);
  const offset = (Date.parse(vienna.replace(' ', 'T') + 'Z') - Date.parse(ny.replace(' ', 'T') + 'Z')) / 3600000;
  assert.equal(offset, vector.offsetHours);
  const weekday = new Date(`${ny.slice(0, 10)}T12:00:00Z`).getUTCDay();
  const time = ny.slice(11);
  assert.equal(weekday > 0 && weekday < 6 && time >= '09:30:00' && time < '16:00:00', vector.rth);
});

function checkWall(utc) {
  for (const zone of [NY, VIENNA]) assert.equal(productionWall(utc, zone), wall(utc, zone), `${utc} in ${zone}`);
}

test('time: wall keeps interleaved zones and exact UTC inputs distinct across folds and rollovers', () => {
  const instants = [
    // Vienna 02:30 on consecutive dates, twice on the second date.
    '2026-10-24T00:30:00.123Z', '2026-10-25T00:30:00.123Z', '2026-10-25T01:30:00.123Z',
    // New York 01:30 twice on the first date, then again the next day.
    '2026-11-01T05:30:00.456Z', '2026-11-01T06:30:00.456Z', '2026-11-02T06:30:00.456Z',
    '2028-03-01T04:59:59.000Z', '2028-03-01T04:59:59.999Z', '2028-03-01T05:00:00.000Z',
    '2026-12-31T22:59:59.999Z', '2026-12-31T23:00:00.000Z', '2026-12-31T23:00:00.001Z',
    // Intl year parts need not have four digits.
    '0000-01-01T00:00:00.000Z', '0099-12-31T23:59:59.999Z', '9999-12-31T23:59:59.999Z',
  ];
  for (const utc of instants) checkWall(utc);
  for (const utc of instants.toReversed()) checkWall(utc);
});

test('time: wall rejects malformed and coercible inputs even after valid calls in both zones', () => {
  const utc = '2026-03-01T00:00:00.000Z';
  const error = { name: 'TypeError', message: 'Explicit supported zone and UTC instant required' };
  checkWall(utc);
  for (const zone of [NY, VIENNA]) {
    for (const bad of [
      '2026-02-29T00:00:00.000Z', '2026-02-28T24:00:00.000Z', '2026-03-01T00:00:00Z',
      '2026-03-01T00:00:00.0000Z', '2026-03-01T01:00:00.000+01:00', utc + ' ',
      undefined, null, Date.parse(utc), new Date(utc), new String(utc), [utc], { [Symbol.toPrimitive]: () => utc }, Symbol(utc),
    ]) assert.throws(() => productionWall(bad, zone), error);
    for (const bad of ['UTC', 'US/Eastern', zone.toLowerCase(), null, undefined, new String(zone), [zone],
      { [Symbol.toPrimitive]: () => zone }, Symbol(zone)]) assert.throws(() => productionWall(utc, bad), error);
  }
  checkWall(utc);
});

test('time: wall matches uncached Intl through repeated evictions and revisits', () => {
  const start = Date.UTC(2026, 0, 1);
  const instant = i => new Date(start + i * (6 * 3600000 + 1)).toISOString();
  for (let i = 0; i < 2048; i++) checkWall(instant(i));
  for (const i of [0, 1024, 2047, 1, 0]) checkWall(instant(i));
});

test('time: pinned holidays and early closes are closed at the exact boundary', () => {
  for (const day of MARKET_CALENDAR.holidays) assert.equal(isRTH(`${day}T16:00:00.000Z`), false, day);
  for (const day of Object.keys(MARKET_CALENDAR.earlyCloses)) {
    const utcHour = day.endsWith('07-03') ? '17' : '18';
    assert.equal(isRTH(`${day}T${String(Number(utcHour) - 1)}:59:59.999Z`), true, day);
    assert.equal(isRTH(`${day}T${utcHour}:00:00.000Z`), false, day);
  }
  assert.equal(isRTH('2027-12-31T16:00:00.000Z'), true);
  assert.equal(isRTH('2029-01-02T16:00:00.000Z'), false);
});

test('time: 2027 spring mismatch spans US 14 March through EU 28 March', () => {
  for (const [utc, ny, vienna] of [
    ['2027-03-14T06:59:59.000Z', '2027-03-14 01:59:59', '2027-03-14 07:59:59'],
    ['2027-03-14T07:00:00.000Z', '2027-03-14 03:00:00', '2027-03-14 08:00:00'],
    ['2027-03-15T13:30:00.000Z', '2027-03-15 09:30:00', '2027-03-15 14:30:00'],
    ['2027-03-28T00:59:59.000Z', '2027-03-27 20:59:59', '2027-03-28 01:59:59'],
    ['2027-03-28T01:00:00.000Z', '2027-03-27 21:00:00', '2027-03-28 03:00:00'],
    ['2027-03-29T13:30:00.000Z', '2027-03-29 09:30:00', '2027-03-29 15:30:00'],
  ]) { assert.equal(productionWall(utc, NY), ny); assert.equal(productionWall(utc, VIENNA), vienna); }
});

test('time: the next local midnight ends a 23- or 25-hour day in each zone', () => {
  for (const [zone, day, next, hours, utcMidnight] of [
    [NY, '2026-03-08', '2026-03-09', 23, '2026-03-08T05:00:00.000Z'],
    [VIENNA, '2026-03-29', '2026-03-30', 23, '2026-03-28T23:00:00.000Z'],
    [VIENNA, '2026-10-25', '2026-10-26', 25, '2026-10-24T22:00:00.000Z'],
    [NY, '2026-11-01', '2026-11-02', 25, '2026-11-01T04:00:00.000Z'],
  ]) {
    const start = zonedInstant(day, '00:00:00', zone);
    const end = zonedInstant(next, '00:00:00', zone);
    assert.equal(start, utcMidnight, day);
    assert.equal(feedAge({ receivedAt: start }, end), hours * 3600, day);
    const last = new Date(Date.parse(end) - 1).toISOString();
    assert.equal(productionWall(last, zone), `${day} 23:59:59`);
    assert.equal(productionWall(end, zone), `${next} 00:00:00`);
    const dateOf = zone === NY ? nyDay : viennaDay;
    assert.deepEqual([dateOf(last), dateOf(end)], [day, next]);
  }
});

test('time: Vienna midnight and ISO week are independent of NY accounting day', () => {
  const before = '2026-10-25T22:59:59.999Z', after = '2026-10-25T23:00:00.000Z';
  assert.equal(viennaDay(before), '2026-10-25'); assert.equal(viennaDay(after), '2026-10-26');
  assert.equal(nyDay(before), '2026-10-25'); assert.equal(nyDay(after), '2026-10-25');
  assert.equal(viennaISOWeek(before), '2026-W43'); assert.equal(viennaISOWeek(after), '2026-W44');
  assert.equal(viennaISOWeek('2027-01-01T12:00:00.000Z'), '2026-W53');
  assert.deepEqual([...calendarDays('2026-10-24', '2026-10-27')], ['2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27']);
});

test('time: repeated NY 01:xx instants remain distinct; extended hours after 18 NY stay outside RTH', () => {
  const a = '2026-11-01T05:30:00.000Z', b = '2026-11-01T06:30:00.000Z';
  assert.equal(productionWall(a, NY), productionWall(b, NY));
  assert.notEqual(productionWall(a, VIENNA), productionWall(b, VIENNA));
  assert.equal(feedAge({ receivedAt: a }, b), 3600);
  const late = '2026-10-27T23:30:00.000Z';
  assert.equal(productionWall(late, NY), '2026-10-27 19:30:00');
  assert.equal(nyDay(late), '2026-10-27'); assert.equal(viennaDay(late), '2026-10-28'); assert.equal(isRTH(late), false);
});

test('time: every market-session reason is closed and accepted by browser selectors', () => {
  for (const [instant, expected] of [
    ['2026-10-14T15:00:00.000Z', { day: '2026-10-14', rth: true, reason: null, close: '16:00:00' }],
    ['2026-10-17T15:00:00.000Z', { day: '2026-10-17', rth: false, reason: 'market_closed', close: null }],
    ['2026-12-25T15:00:00.000Z', { day: '2026-12-25', rth: false, reason: 'market_closed', close: null }],
    ['2026-11-27T18:00:00.000Z', { day: '2026-11-27', rth: false, reason: null, close: '13:00:00' }],
    ['2029-01-02T16:00:00.000Z', { day: '2029-01-02', rth: false, reason: 'calendar_unavailable', close: null }],
  ]) {
    const session = marketSession(instant);
    assert.deepEqual(session, expected);
    if (session.reason) assert.ok(REASONS.includes(session.reason));
    assert.doesNotThrow(() => panelState({ receivedAt: instant }, session, session.reason, instant));
  }
});

test('time: session bounds follow both zones through the five-hour week and early closes', () => {
  for (const [instant, open, close, openVienna, closeVienna] of [
    ['2026-10-14T17:42:22.000Z', '2026-10-14T13:30:00.000Z', '2026-10-14T20:00:00.000Z', '15:30:00', '22:00:00'],
    ['2026-10-28T15:00:00.000Z', '2026-10-28T13:30:00.000Z', '2026-10-28T20:00:00.000Z', '14:30:00', '21:00:00'],
    ['2026-11-04T15:00:00.000Z', '2026-11-04T14:30:00.000Z', '2026-11-04T21:00:00.000Z', '15:30:00', '22:00:00'],
    ['2026-11-27T15:00:00.000Z', '2026-11-27T14:30:00.000Z', '2026-11-27T18:00:00.000Z', '15:30:00', '19:00:00'],
    ['2027-03-15T15:00:00.000Z', '2027-03-15T13:30:00.000Z', '2027-03-15T20:00:00.000Z', '14:30:00', '21:00:00'],
  ]) {
    const bounds = sessionBounds(instant);
    assert.equal(bounds.openAt, open); assert.equal(bounds.closeAt, close);
    assert.equal(productionWall(bounds.openAt, VIENNA).slice(11), openVienna);
    assert.equal(productionWall(bounds.closeAt, VIENNA).slice(11), closeVienna);
  }
  assert.deepEqual(sessionBounds('2026-10-17T15:00:00.000Z'), { day: '2026-10-17', rth: false, reason: 'market_closed', close: null, openAt: null, closeAt: null });
  assert.equal(zonedInstant('2026-11-01', '09:30:00', NY), '2026-11-01T14:30:00.000Z');
  assert.equal(zonedInstant('2026-10-25', '06:00:00', VIENNA), '2026-10-25T05:00:00.000Z');
});

test('time: next regular open skips weekends, holidays and a finished session', () => {
  assert.equal(nextOpen('2026-10-17T15:00:00.000Z'), '2026-10-19T13:30:00.000Z');
  assert.equal(nextOpen('2026-10-14T12:00:00.000Z'), '2026-10-14T13:30:00.000Z');
  assert.equal(nextOpen('2026-10-14T20:30:00.000Z'), '2026-10-15T13:30:00.000Z');
  assert.equal(nextOpen('2026-11-25T22:00:00.000Z'), '2026-11-27T14:30:00.000Z');
  assert.equal(nextOpen('2028-12-30T12:00:00.000Z'), null);
});

// JOED-153 M1: the session Desk's first figure names, from the pinned calendar.
test('time: the previous session is the last one closed at or before the instant, over weekends, holidays and early closes', () => {
  for (const [instant, day] of [
    ['2026-10-14T17:42:22.000Z', '2026-10-13'], // in the session: the day before
    ['2026-10-14T19:59:59.999Z', '2026-10-13'], // one millisecond before the close
    ['2026-10-14T20:00:00.000Z', '2026-10-14'], // at the close it has closed
    ['2026-10-15T03:59:59.000Z', '2026-10-14'], // after the close, before New York midnight
    ['2026-10-17T15:00:00.000Z', '2026-10-16'], // Saturday
    ['2026-10-19T12:00:00.000Z', '2026-10-16'], // Monday before the open
    ['2026-11-26T15:00:00.000Z', '2026-11-25'], // Thanksgiving
    ['2026-11-27T18:00:00.000Z', '2026-11-27'], // the early close at 13:00 New York
    ['2026-09-08T12:00:00.000Z', '2026-09-04'], // after Labor Day weekend
    ['2026-04-06T12:00:00.000Z', '2026-04-02'], // Good Friday and the weekend
  ]) {
    const s = previousSession(instant);
    assert.equal(s.day, day, instant);
    assert.deepEqual(s, { day, ...(({ openAt, closeAt }) => ({ openAt, closeAt }))(sessionBounds(zonedInstant(day, '12:00:00', NY))) }, instant);
    assert.ok(Date.parse(s.closeAt) <= Date.parse(instant));
  }
  // Never assumed outside the calendar: walking back from its first days stops.
  assert.equal(previousSession('2026-01-02T12:00:00.000Z'), null);
  assert.equal(previousSession('2029-01-02T15:00:00.000Z'), null);
  assert.equal(previousSession('2026-01-05T12:00:00.000Z').day, '2026-01-02');
});

test('time: the session label is live in the session, closed until New York midnight, else the last session, through both clock changes', () => {
  for (const [instant, phase, day, text] of [
    ['2026-10-14T13:29:59.999Z', 'last', '2026-10-13', 'Last session · Tue 13 Oct'],
    ['2026-10-14T13:30:00.000Z', 'live', '2026-10-14', 'Today · Wed 14 Oct'],
    ['2026-10-14T20:00:00.000Z', 'closed', '2026-10-14', 'Wed 14 Oct · session closed'],
    ['2026-10-15T03:59:59.999Z', 'closed', '2026-10-14', 'Wed 14 Oct · session closed'],
    ['2026-10-15T04:00:00.000Z', 'last', '2026-10-14', 'Last session · Wed 14 Oct'],
    // The five-hour week: Vienna has left summer time (25 Oct), New York not yet (1 Nov).
    ['2026-10-29T13:30:00.000Z', 'live', '2026-10-29', 'Today · Thu 29 Oct'],
    ['2026-10-30T03:30:00.000Z', 'closed', '2026-10-29', 'Thu 29 Oct · session closed'],
    ['2026-10-30T04:30:00.000Z', 'last', '2026-10-29', 'Last session · Thu 29 Oct'],
    // New York's own change: midnight is 04:00 UTC before it and 05:00 after it.
    ['2026-11-02T04:30:00.000Z', 'last', '2026-10-30', 'Last session · Fri 30 Oct'],
    ['2026-11-02T14:30:00.000Z', 'live', '2026-11-02', 'Today · Mon 2 Nov'],
    ['2026-11-03T04:30:00.000Z', 'closed', '2026-11-02', 'Mon 2 Nov · session closed'],
    ['2026-11-03T05:00:00.000Z', 'last', '2026-11-02', 'Last session · Mon 2 Nov'],
    // Weekends, holidays and an early close.
    ['2026-10-17T15:00:00.000Z', 'last', '2026-10-16', 'Last session · Fri 16 Oct'],
    ['2026-11-26T17:00:00.000Z', 'last', '2026-11-25', 'Last session · Wed 25 Nov'],
    ['2026-11-27T17:59:59.999Z', 'live', '2026-11-27', 'Today · Fri 27 Nov'],
    ['2026-11-27T18:00:00.000Z', 'closed', '2026-11-27', 'Fri 27 Nov · session closed'],
    // Spring: New York changes first (14 Mar 2027), Vienna on 28 Mar 2027.
    ['2027-03-15T13:30:00.000Z', 'live', '2027-03-15', 'Today · Mon 15 Mar'],
    ['2027-03-29T13:30:00.000Z', 'live', '2027-03-29', 'Today · Mon 29 Mar'],
  ]) {
    const label = sessionLabel(instant);
    assert.deepEqual([label.phase, label.day, label.text], [phase, day, text], instant);
    const own = sessionBounds(zonedInstant(day, '12:00:00', NY));
    assert.deepEqual([label.openAt, label.closeAt], [own.openAt, own.closeAt], `${instant}: the named session's own bounds`);
  }
  assert.equal(sessionLabel('2029-01-02T15:00:00.000Z'), null, 'outside the calendar no session is named');
  assert.equal(sessionDayName('2026-10-28'), 'Wed 28 Oct');
});

test('time: New York is 6 h behind Vienna except in the weeks the clocks change on different dates, and the gap says until when', () => {
  assert.equal(USUAL_GAP_HOURS, 6);
  for (const [instant, hours, until] of [
    ['2026-10-20T12:00:00.000Z', 6, null],
    ['2026-10-25T00:59:59.000Z', 6, null], // before Vienna's change at 01:00 UTC
    ['2026-10-25T01:00:00.000Z', 5, '2026-11-01'],
    ['2026-10-29T15:40:00.000Z', 5, '2026-11-01'],
    ['2026-11-01T05:59:59.000Z', 5, '2026-11-01'], // New York changes at 06:00 UTC that Sunday
    ['2026-11-01T06:00:00.000Z', 6, null],
    ['2027-03-14T06:59:59.000Z', 6, null],
    ['2027-03-14T07:00:00.000Z', 5, '2027-03-28'],
    ['2027-03-20T12:00:00.000Z', 5, '2027-03-28'],
    ['2027-03-28T01:00:00.000Z', 6, null],
  ]) assert.deepEqual(zoneGap(instant), { hours, until }, instant);
  assert.throws(() => zoneGap('2026-10-29T15:40:00Z'), TypeError);
});
