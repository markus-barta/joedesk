// Independent browser oracle for the approved Change comparison. The caller
// checks the interval/basis and that both endpoints are actual chart points.
// Keep exact stored units: subtract before rounding to displayed cents.
import { age, dayDDM, viennaTimeHM, eur } from '../../public/joe/format.js';
import { validInstant } from '../../contracts/schema-validator.mjs';

const LABEL = new Map([['j', 'J'], ['joe', 'Joe'], ['joel', 'Joel']]);
const breaks = ['incompatible-basis', 'gap', 'incomplete-coverage'];
const unavailable = [...breaks, 'insufficient-selection', 'insufficient-points'];
const when = iso => `${dayDDM(iso)}, ${viennaTimeHM(iso)}`;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function historyChangeText(result) {
  if (!record(result) || !Object.hasOwn(result, 'ok')) throw new Error('Invalid History comparison interval or break reason');
  const { ok, after, startAt, endAt, desks, reason } = result;
  if (ok === false) {
    if ((reason !== undefined && (!Object.hasOwn(result, 'reason') || !unavailable.includes(reason))) ||
        [startAt, endAt, after, desks].some(value => value !== undefined)) {
      throw new Error('Invalid unavailable History comparison');
    }
    return null;
  }
  if (ok !== true || reason !== undefined || !['startAt', 'endAt', 'desks'].every(key => Object.hasOwn(result, key)) ||
      !validInstant(startAt) || !validInstant(endAt) || startAt >= endAt ||
      (after != null && (!Object.hasOwn(result, 'after') || !breaks.includes(after)))) {
    throw new Error('Invalid History comparison interval or break reason');
  }
  if (!Array.isArray(desks) || desks.length < 2 || desks.length > LABEL.size) {
    throw new Error('History comparison requires distinct desks');
  }
  // Validate the entire comparison before formatting either endpoint.
  // Iterating by index also catches holes in a partially populated fixture.
  const changes = new Map();
  for (let i = 0; i < desks.length; i++) {
    const desk = Object.hasOwn(desks, i) ? desks[i] : null;
    const { id, startUnits, endUnits } = desk ?? {};
    if (!record(desk) || !['id', 'startUnits', 'endUnits'].every(key => Object.hasOwn(desk, key)) ||
        !LABEL.has(id) || typeof startUnits !== 'bigint' || typeof endUnits !== 'bigint') {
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
