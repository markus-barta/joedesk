import { validInstant } from './schema-validator.mjs';

const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit',
});

function dayFromParts(ms) {
  const parts = Object.fromEntries(formatter.formatToParts(ms).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// Check field order once with distinct month and day. Even YYYY-DD-MM
// would pass the shape check used for individual dates.
const probe = Date.UTC(2001, 1, 3, 12);
const formatsDayKey = formatter.format(probe) === dayFromParts(probe);
const dayKey = /^\d{4}-\d{2}-\d{2}$/;

// Contract day keys need the explicit zone, never the market calendar.
export function viennaDay(instant) {
  if (!validInstant(instant)) throw new TypeError('Explicit UTC instant required');
  const ms = Date.parse(instant);
  if (formatsDayKey) {
    const key = formatter.format(ms);
    if (dayKey.test(key)) return key;
  }
  return dayFromParts(ms);
}

// Diagnostics use the server's acceptance date, not the producer's clock or
// the host zone. A reported partial day is present and therefore covered.
export function missingResultsDays(value, receivedAt) {
  const today = viennaDay(receivedAt);
  const covered = new Set(value.days.map(day => day.date));
  const missing = new Set();
  for (const trade of value.trades) {
    const day = viennaDay(trade.closedAt);
    if (day < today && !covered.has(day)) missing.add(day);
  }
  return [...missing].sort();
}
