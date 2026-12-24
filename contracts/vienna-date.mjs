import { validInstant } from './schema-validator.mjs';

const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit',
});

// Contract day keys need the explicit zone, never the market calendar.
export function viennaDay(instant) {
  if (!validInstant(instant)) throw new TypeError('Explicit UTC instant required');
  const parts = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// Keep v2's existing trade-summary grouping above. Coverage diagnostics
// must use wire date keys, including leading zeroes and astronomical year
// zero. Vienna is east of UTC, so the local year can only roll forward.
export function coverageDay(instant) {
  const day = viennaDay(instant);
  if (day.length >= 10) return day;
  const rollover = instant.slice(5, 7) === '12' && day.endsWith('-01-01');
  const year = Number(instant.slice(0, 4)) + Number(rollover);
  return String(year).padStart(4, '0') + day.slice(-6);
}

// Wire days have four-digit years. Compare the length first for the one
// possible five-digit local day at the upper instant boundary.
export const beforeDay = (a, b) => a.length === b.length ? a < b : a.length < b.length;

// Diagnostics use the server's acceptance date, not the producer's clock or
// the host zone. A reported partial day is present and therefore covered.
export function missingResultsDays(value, receivedAt) {
  const today = coverageDay(receivedAt);
  const covered = new Set(value.days.map(day => day.date));
  const missing = new Set();
  for (const trade of value.trades) {
    const day = coverageDay(trade.closedAt);
    if (beforeDay(day, today) && !covered.has(day)) missing.add(day);
  }
  return [...missing].sort();
}
