// All derived Desk cases start with one new observation 30 s after the
// original receipt. Check it 9 s later, including any older retained values.
export function nextDeskFixture(snapshot) {
  const payload = structuredClone(snapshot);
  delete payload.receivedAt;
  payload.seq++;
  const received = Date.parse(snapshot.receivedAt) + 30000;
  const receivedAt = new Date(received).toISOString();
  payload.generatedAt = payload.safety.gateway.checkedAt = receivedAt;
  for (const source of Object.values(payload.pnlSources)) source.observedAt = receivedAt;
  return { feed: 'data', payload, receivedAt, now: new Date(received + 9000).toISOString(), expectedStatus: 200 };
}

// Three small accepted snapshots for the hero's local/shared/mixed captions.
// Kept separate from the browser runner so Node-only tests verify their shape.
export function heroWordingFixtures(snapshot) {
  const make = reasons => () => {
    const fixture = nextDeskFixture(snapshot), { payload } = fixture;
    const bags = [payload.totals, ...payload.desks.map(d => d.money)];
    const sources = [payload.pnlSources, ...payload.desks.map(d => d.pnlSources)].filter(Boolean);
    for (const [field, reason] of Object.entries(reasons)) {
      for (const bag of bags) {
        bag[field] = null; (bag.reasons ??= {})[field] = reason;
      }
      for (const source of sources) {
        Object.assign(source[field === 'dayPnl' ? 'day' : 'open'], {
          status: 'unavailable', method: null, observedAt: null, reason,
        });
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
