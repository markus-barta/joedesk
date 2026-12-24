// Independent browser oracle for the approved Change comparison. The caller
// checks the interval/basis and that both endpoints are actual chart points.
// Keep exact stored units: subtract before rounding to displayed cents.
import { age, dayDDM, viennaTimeHM, eur } from '../../public/joe/format.js';
import { validInstant } from '../../contracts/schema-validator.mjs';

const LABEL = new Map([['j', 'J'], ['joe', 'Joe'], ['joel', 'Joel']]);
const when = iso => `${dayDDM(iso)}, ${viennaTimeHM(iso)}`;

export function historyChangeText(result) {
  if (result?.ok === false) return null;
  const { ok, after, startAt, endAt, desks } = result ?? {};
  if (ok !== true || !validInstant(startAt) || !validInstant(endAt) || startAt >= endAt ||
      (after != null && !['incompatible-basis', 'gap', 'incomplete-coverage'].includes(after))) {
    throw new Error('Invalid History comparison interval or break reason');
  }
  if (!Array.isArray(desks) || desks.length < 2 || desks.length > LABEL.size) {
    throw new Error('History comparison requires distinct desks');
  }
  // Validate the entire comparison before formatting either endpoint.
  // Iterating by index also catches holes in a partially populated fixture.
  const changes = new Map();
  for (let i = 0; i < desks.length; i++) {
    const { id, startUnits, endUnits } = desks[i] ?? {};
    if (!LABEL.has(id) || typeof startUnits !== 'bigint' || typeof endUnits !== 'bigint') {
      throw new Error(`Invalid desk or inexact History comparison at index ${i} (${typeof id === 'string' ? id : 'invalid id'})`);
    }
    if (changes.has(id)) throw new Error('History comparison requires distinct desks');
    changes.set(id, endUnits - startUnits);
  }
  const lead = after
    ? `Change in the last ${age((Date.parse(endAt) - Date.parse(startAt)) / 1000)} ${after === 'incompatible-basis' ? 'on the current bookkeeping' : 'with continuous data'}, from ${when(startAt)}`
    : `Change from ${when(startAt)} to ${when(endAt)}`;
  const figures = Array.from(changes, ([id, change]) => `${LABEL.get(id)} ${eur(change, true)}`);
  return `${lead}: ${figures.join(' · ')}`;
}
