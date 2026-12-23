// Independent browser oracle for the approved Change comparison. The caller
// checks the interval/basis and that both endpoints are actual chart points.
// Keep exact stored units: subtract before rounding to displayed cents.
import { age, dayDDM, viennaTimeHM, eur } from '../../public/joe/format.js';

const LABEL = { j: 'J', joe: 'Joe', joel: 'Joel' };
const when = iso => `${dayDDM(iso)}, ${viennaTimeHM(iso)}`;

export function historyChangeText(result) {
  if (!result.ok) return null;
  const { after, startAt, endAt, desks } = result;
  const lead = after
    ? `Change in the last ${age((Date.parse(endAt) - Date.parse(startAt)) / 1000)} ${after === 'incompatible-basis' ? 'on the current bookkeeping' : 'with continuous data'}, from ${when(startAt)}`
    : `Change from ${when(startAt)} to ${when(endAt)}`;
  let text = `${lead}: `;
  for (let i = 0; i < desks.length; i++) {
    const desk = desks[i];
    if (i) text += ' · ';
    text += `${LABEL[desk.id]} ${eur(desk.endUnits - desk.startUnits, true)}`;
  }
  return text;
}
