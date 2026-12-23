// Optional provenance beside the unchanged History contract. Claims name an
// exact adjacent pair of kept observations, never an inferred cadence.
export const CONTINUITY_SCHEMA = 'joedesk.history-continuity.v1';
export const CONTINUITY_CAP = 1024 * 1024;
export const emptyContinuity = (historySeq = null) => ({ schema: CONTINUITY_SCHEMA, historySeq, intervals: [] });
const instant = t => typeof t === 'string' && t.length === 24 && Number.isFinite(Date.parse(t)) && new Date(t).toISOString() === t;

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
