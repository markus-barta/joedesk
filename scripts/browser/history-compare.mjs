// Independent browser oracle for the approved Change comparison. The caller
// checks the interval/basis and that both endpoints are actual chart points.
// Keep exact stored units: subtract before rounding to displayed cents.
import { age, dayDDM, viennaTimeHM, eur } from '../../public/joe/format.js';
import { validInstant } from '../../contracts/schema-validator.mjs';

const LABEL = { j: 'J', joe: 'Joe', joel: 'Joel' };
const when = iso => `${dayDDM(iso)}, ${viennaTimeHM(iso)}`;

export function historyChangeText(result) {
  if (result?.ok === false) return null;
  const { ok, after, startAt, endAt, desks } = result ?? {};
  if (ok !== true || !validInstant(startAt) || !validInstant(endAt) || startAt >= endAt ||
      (after != null && !['incompatible-basis', 'gap', 'incomplete-coverage'].includes(after))) {
    throw new Error('Invalid History comparison interval or break reason');
  }
  if (!Array.isArray(desks) || desks.length < 2 || new Set(desks.map(d => d?.id)).size !== desks.length) {
    throw new Error('History comparison requires distinct desks');
  }
  const lead = after
    ? `Change in the last ${age((Date.parse(endAt) - Date.parse(startAt)) / 1000)} ${after === 'incompatible-basis' ? 'on the current bookkeeping' : 'with continuous data'}, from ${when(startAt)}`
    : `Change from ${when(startAt)} to ${when(endAt)}`;
  let text = `${lead}: `;
  for (let i = 0; i < desks.length; i++) {
    const desk = desks[i];
    if (typeof desk?.id !== 'string' || !Object.hasOwn(LABEL, desk.id) || typeof desk.startUnits !== 'bigint' || typeof desk.endUnits !== 'bigint') {
      throw new Error(`Invalid desk or inexact History comparison at index ${i} (${typeof desk?.id === 'string' ? desk.id : 'invalid id'})`);
    }
    if (i) text += ' · ';
    text += `${LABEL[desk.id]} ${eur(desk.endUnits - desk.startUnits, true)}`;
  }
  return text;
}
