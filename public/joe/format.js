// Display formatting only: English words, Austrian digits, Vienna time, true
// minus. Money arrives as exact decimal strings and is formatted from BigInt
// units (10⁻⁸, contracts/decimal.mjs), rounded once, half away from zero.
// Number remains available for chart geometry and non-money display.
import { wall, VIENNA, NY } from './time.mjs';
import { decimalUnits, roundUnits, UNIT } from './contracts/decimal.mjs';
import common from './contracts/common.schema.json' with { type: 'json' };
import { validDate, validInstant } from './contracts/schema-validator.mjs';

export const MINUS = '−';
export const NB = ' ';
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SYMBOL = { EUR: '€', USD: '$' };

export const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const currencyCode = value => typeof value === 'string' && /^[A-Z]{3}$/.test(value);
// Check display and chart inputs against the wire grammar before coercion.
const decimal = common.$defs.decimal;
const decimalPattern = new RegExp(decimal.pattern);
export const isDecimal = value => typeof value === 'string' && value.length <= decimal.maxLength && decimalPattern.test(value);
export function amountOf(money) {
  return isDecimal(money?.amount) ? Number(money.amount) || 0 : null;
}
export const currencySymbol = currency => Object.hasOwn(SYMBOL, currency) ? SYMBOL[currency] : currency;

// Decimal MB/GB/TB, rounded half-even directly from integer bytes. Promote
// after rounding too, so 999,95 MB reads 1,0 GB rather than 1000,0 MB.
export function ledgerAmount(bytes) {
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw new TypeError('Nonnegative integer bytes required');
  const value = BigInt(bytes), units = ['MB', 'GB', 'TB'];
  for (let i = 0, step = 100000n; i < units.length; i++, step *= 1000n) {
    let tenths = value / step;
    const remainder = value % step, half = step / 2n;
    if (remainder > half || (remainder === half && tenths % 2n !== 0n)) tenths++;
    if (tenths >= 10000n && i < units.length - 1) continue;
    return `${tenths / 10n},${tenths % 10n}${NB}${units[i]}`;
  }
}

export function ledgerSize(executor) {
  if (executor?.ledgerBytes == null) return null;
  const { ledgerBytes: bytes, ledgerCapBytes: cap } = executor;
  return {
    text: `ledger ${ledgerAmount(bytes)}${cap == null ? '' : ` of ${ledgerAmount(cap)}`}`,
    title: `Ledger: ${bytes} bytes${cap == null ? '' : ` of ${cap} bytes`}`,
  };
}

// Round only the display from exact units. The broker's original decimal
// lexeme stays byte-for-byte in the tooltip and accessible name.
export function cashAmount(value) {
  if (!isDecimal(value?.amount) || !currencyCode(value.currency)) return { text: '—', title: 'Cash: —' };
  return { text: money(decimalUnits(value.amount), value.currency), title: `Cash: ${value.currency} ${value.amount}` };
}

function exactParts(units, d) {
  const abs = roundUnits(units < 0n ? -units : units, d);
  return [String(abs / UNIT), String(abs % UNIT).padStart(8, '0').slice(0, d)];
}
// Number.toFixed switches to exponent notation at 10²¹. Use fixed decimal
// places and the board's dot grouping even there, with ties away from zero.
const numberFormats = new Map();
export function digits(n, d = 2) {
  if (!known(n)) return '—';
  if (typeof n === 'number') {
    if (!numberFormats.has(d)) numberFormats.set(d, new Intl.NumberFormat('de-DE', {
      minimumFractionDigits: d, maximumFractionDigits: d,
    }));
    return numberFormats.get(d).format(Math.abs(n));
  }
  const [whole, fraction] = exactParts(n, d);
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (d ? `,${fraction}` : '');
}

// A value to show: a finite Number or exact units.
export const known = n => typeof n === 'bigint' || Number.isFinite(n);
// Only magnitudes strictly below half a cent round to zero.
const HALF_CENT = UNIT / 200n;
export const isZero = n => (typeof n === 'bigint' ? n > -HALF_CENT && n < HALF_CENT : Number.isFinite(n) && Math.abs(n) < 0.005);
export const tone = n => (!known(n) || isZero(n) ? '' : n > 0 ? 'gain' : 'loss');
export const arrowOf = n => (!known(n) ? null : isZero(n) ? 'flat' : n > 0 ? 'up' : 'down');
const signOf = (n, signed, magnitude) => /^0(?:,0+)?$/.test(magnitude) ? '' : n < 0 ? MINUS : signed ? '+' : '';

export function money(n, currency = 'EUR', signed = false, d = 2) {
  if (!known(n)) return '—';
  const magnitude = digits(n, d);
  return `${signOf(n, signed, magnitude)}${currencySymbol(currency)}${NB}${magnitude}`;
}
export const eur = (n, signed = false, d = 2) => money(n, 'EUR', signed, d);
export function pct(n, d = 0, signed = false) {
  if (n == null || !Number.isFinite(n)) return '—';
  const magnitude = digits(n, d);
  return `${signOf(n, signed, magnitude)}${magnitude}${NB}%`;
}

// Exact per-currency sums for native values (Kept holdings never convert).
export function sumByCurrency(values) {
  if (!Array.isArray(values)) return null;
  const sums = new Map();
  for (const value of values) {
    if (!isDecimal(value?.amount) || !currencyCode(value.currency)) return null;
    sums.set(value.currency, (sums.get(value.currency) ?? 0n) + decimalUnits(value.amount));
  }
  return [...sums].map(([currency, units]) => ({ currency, units }));
}

export function quantity(value) {
  // Keep every accepted digit, including fractional precision, without a float.
  if (!isDecimal(value)) return '—';
  const [whole, fraction] = value.replace(/^-(?=0(?:\.0+)?$)/, '').split('.');
  return whole.replace('-', MINUS).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (fraction === undefined ? '' : `,${fraction}`);
}

// Wall-clock parts per instant and zone. A position list repeats the same few
// instants hundreds of times, so the last ones are kept (display only).
const seen = new Map();
const parts = (instant, zone = VIENNA) => {
  if (typeof instant !== 'string') return null;
  const key = `${zone}|${instant}`;
  const hit = seen.get(key);
  if (hit) return hit;
  if (!validInstant(instant)) return null;
  const [calendar, hms] = wall(instant, zone).split(' '), [h, m] = hms.split(':');
  // Intl's year is unpadded and has no era. Keep the UTC instant's
  // astronomical year, adjusting for a local December/January rollover.
  const [, month, day] = calendar.split('-'), shift = Number(month) - Number(instant.slice(5, 7));
  const year = Number(instant.slice(0, 4)) + (shift === 11 ? -1 : shift === -11 ? 1 : 0);
  const y = (year < 0 ? '-' : '') + String(Math.abs(year)).padStart(4, '0');
  const date = new Date(0);
  date.setUTCFullYear(year, Number(month) - 1, Number(day));
  const p = { day: `${y}-${month}-${day}`, midnight: date.getTime(), dow: DOW[date.getUTCDay()],
    d: Number(day), mon: MON[date.getUTCMonth()], y, hm: `${h}:${m}`, hms };
  if (seen.size >= 512) seen.clear();
  seen.set(key, p);
  return p;
};
export const localDay = (instant, zone = VIENNA) => parts(instant, zone)?.day ?? null;
export const timeHM = (instant, zone) => parts(instant, zone)?.hm ?? '—';
// A Vienna wall time identifies an instant except during the repeated hour
// when summer time ends. Name that hour's offset so two real instants never
// both read as, for example, "02:30". Ordinary times stay just as compact.
const exactViennaTimes = new Map(), HOUR_MS = 3600000;
export function viennaTimeHM(instant) {
  const key = instant, cached = exactViennaTimes.get(key);
  if (cached) return cached;
  const p = parts(instant, VIENNA);
  if (!p) return '—';
  const at = Date.parse(instant), minute = `${p.day} ${p.hm}`;
  const repeated = [-HOUR_MS, HOUR_MS].some(by => {
    const other = parts(new Date(at + by).toISOString(), VIENNA);
    return other && `${other.day} ${other.hm}` === minute;
  });
  let text = p.hm;
  if (repeated) {
    const local = p.midnight + Date.parse(`1970-01-01T${p.hms}Z`);
    const offset = Math.round((local - at) / 60000);
    if (offset === 120) text += ' CEST';
    else if (offset === 60) text += ' CET';
    else {
      const sign = offset < 0 ? '−' : '+', absolute = Math.abs(offset);
      text += ` UTC${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`;
    }
  }
  if (exactViennaTimes.size >= 512) exactViennaTimes.clear();
  exactViennaTimes.set(key, text);
  return text;
}
export const timeHMS = (instant, zone) => parts(instant, zone)?.hms ?? '—';
export const dayDM = (instant, zone) => { const p = parts(instant, zone); return p ? `${p.d}${NB}${p.mon}` : '—'; };
export const dayDDM = (instant, zone) => { const p = parts(instant, zone); return p ? `${p.dow} ${p.d}${NB}${p.mon}` : '—'; };
export const dayFull = (instant, zone) => { const p = parts(instant, zone); return p ? `${p.dow} ${p.d}${NB}${p.mon} ${p.y}` : '—'; };
export const dateTimeFull = (instant, zone = VIENNA) => {
  const p = parts(instant, zone);
  if (!p) return '—';
  // Keep the seconds and reuse just the suffix of the Vienna minute label.
  const suffix = zone === VIENNA ? viennaTimeHM(instant).slice(p.hm.length) : '';
  return `${p.d}${NB}${p.mon} ${p.y}, ${p.hms}${suffix}`;
};
export const nyDayDM = instant => dayDM(instant, NY);

// A row's last update, short enough for a table column and never a bare time
// from another day. `today` is the New York session day the board already uses
// for "opened today"; the clock and weekday stay Vienna's. Same day: 19:42.
// One to six days before: Fri 21:59. Older, later or no known today: 13 Nov 21:59.
const dayNumber = day => Date.parse(`${day}T00:00:00Z`) / 86400000;
export function updatedShort(instant, today) {
  const p = parts(instant);
  if (!p) return '—';
  const gap = validDate(today) ? dayNumber(today) - parts(instant, NY).midnight / 86400000 : null;
  if (gap === 0) return p.hm;
  if (gap >= 1 && gap <= 6) return `${p.dow}${NB}${p.hm}`;
  return `${p.d}${NB}${p.mon}${NB}${p.hm}`;
}

// Ages read as plain words with joined units: 9 s, 4 min, 2 h 18 min, 3 days.
export function age(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return 'unknown';
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s}${NB}s`;
  if (s < 3600) return `${Math.floor(s / 60)}${NB}min`;
  if (s < 86400) {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return m ? `${h}${NB}h${NB}${m}${NB}min` : `${h}${NB}h`;
  }
  const days = Math.floor(s / 86400);
  return `${days}${NB}day${days === 1 ? '' : 's'}`;
}

// Numbers never part from their units, in any text the board writes.
const UNIT_FIX = [
  [/(\d)[ ](s|min|h|ms|%|desks?|trades?|days?|sessions?|units?)(?![\w])/g, `$1${NB}$2`],
  [/([€$])[ ](?=[−+\-]?\d)/g, `$1${NB}`],
  [/(\d) h (\d)/g, `$1${NB}h${NB}$2`],
];
export function joinUnits(text, { joinDot = false } = {}) {
  let out = text;
  for (const [pattern, replacement] of UNIT_FIX) out = out.replace(pattern, replacement);
  return joinDot ? out.replace(/ (?=·)/g, NB) : out;
}
