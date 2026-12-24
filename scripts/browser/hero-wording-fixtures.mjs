import { validInstant } from '../../contracts/schema-validator.mjs';

// All derived Desk cases start with one new observation 30 s after the
// original receipt. Check it 9 s later, including any older retained values.
export function nextDeskFixture(snapshot) {
  if (!validInstant(snapshot?.receivedAt)) throw new TypeError('Desk fixture needs a valid receivedAt');
  if (!Number.isSafeInteger(snapshot.seq) || snapshot.seq < 1 || snapshot.seq === Number.MAX_SAFE_INTEGER) {
    throw new RangeError('Desk fixture needs an incrementable sequence');
  }
  const received = Date.parse(snapshot.receivedAt) + 30000;
  const receivedAt = new Date(received).toISOString(), now = new Date(received + 9000).toISOString();
  if (!validInstant(now)) throw new RangeError('Desk fixture time exceeds the contract range');
  const payload = structuredClone(snapshot);
  delete payload.receivedAt;
  payload.seq++;
  payload.generatedAt = payload.safety.gateway.checkedAt = receivedAt;
  for (const source of Object.values(payload.pnlSources ?? {})) {
    if (source.status === 'available') source.observedAt = receivedAt;
  }
  return { feed: 'data', payload, receivedAt, now, expectedStatus: 200 };
}

// Three small accepted snapshots for the hero's local/shared/mixed captions.
// Kept separate from the browser runner so Node-only tests verify their shape.
export function heroWordingFixtures(snapshot) {
  const make = reasons => () => {
    const fixture = nextDeskFixture(snapshot), { payload } = fixture;
    const bags = [payload.totals, ...payload.desks.map(d => d.money)];
    for (const [field, reason] of Object.entries(reasons)) {
      const period = field === 'dayPnl' ? 'day' : 'open';
      if (!payload.pnlSources?.[period]) throw new TypeError(`Hero fixture needs a ${period} source`);
      for (const bag of bags) {
        bag[field] = null; (bag.reasons ??= {})[field] = reason;
      }
      // Desk overrides are optional per period. An unavailable day cannot
      // retain FX evidence for the previous exact observation.
      for (const scope of [payload, ...payload.desks]) {
        const source = scope.pnlSources?.[period];
        if (!source) continue;
        delete source.fx;
        Object.assign(source, { status: 'unavailable', method: null, observedAt: null, reason });
      }
    }
    return fixture;
  };
  return {
    'p3-not-exact-yet': make({ dayPnl: 'not_exact_yet' }),
    'p3-shared-not-exact': make({ dayPnl: 'baseline_pending', openPnl: 'baseline_pending' }),
    'p3-mixed-not-exact-fault': make({ dayPnl: 'not_exact_yet', openPnl: 'source_unavailable' }),
  };
}
