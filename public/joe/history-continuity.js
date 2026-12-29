// Optional provenance beside the unchanged History contract. Claims name an
// exact adjacent pair of kept observations, never an inferred cadence.
export const CONTINUITY_SCHEMA = 'joedesk.history-continuity.v1';
export const CONTINUITY_CAP = 1024 * 1024;
export const emptyContinuity = (historySeq = null) => ({ schema: CONTINUITY_SCHEMA, historySeq, intervals: [] });

// Check the canonical UTC form and Gregorian date without a Date round trip per endpoint.
const instantPattern = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z$/;
const monthDays = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function instant(t) {
  if (typeof t !== 'string' || t.length !== 24 || !instantPattern.test(t)) return false;
  const month = Number(t.slice(5, 7)), day = Number(t.slice(8, 10));
  if (month < 1 || month > 12 || day < 1) return false;
  if (month !== 2 || day !== 29) return day <= monthDays[month - 1];
  const year = Number(t.slice(0, 4));
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function validContinuity(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.schema !== CONTINUITY_SCHEMA ||
      Object.keys(value).length !== 3 || !['schema', 'historySeq', 'intervals'].every(k => Object.hasOwn(value, k)) ||
      !Array.isArray(value.intervals) || value.intervals.length > 10000) return false;
  if (value.historySeq === null) return value.intervals.length === 0;
  if (!Number.isSafeInteger(value.historySeq) || value.historySeq <= 0) return false;
  let previous = null;
  for (const pair of value.intervals) {
    if (!Array.isArray(pair) || pair.length !== 2 || !instant(pair[0]) || !instant(pair[1]) || pair[0] >= pair[1] ||
        (previous !== null && pair[0] < previous)) return false;
    previous = pair[1];
  }
  return true;
}

export function continuityClaims(value, historySeq = value?.historySeq) {
  const claims = new Set();
  if (value?.historySeq !== historySeq || !validContinuity(value)) return claims;
  for (const [a, b] of value.intervals) claims.add(`${a}/${b}`);
  return claims;
}
