// Test-only: the fleet settings of the approved design (version 12, two wake
// windows, one host secret reference), its change log, and the snapshot with
// the producer-masked paper account hint. Never shipped, never under public/.
import { valid, scenario, NOW, at } from './board.mjs';
import { SCHEMAS, validateContract } from '../../contracts/index.mjs';

const ACCOUNT_HINT = 'DU…0597';
const maskedHint = new RegExp(SCHEMAS.data.properties.brokerAccount.properties.accountHint.pattern);

// Callers edit nested fields and wake windows. Keep the validated template
// private and give every board, including longFleet, its own copy.
let fleetTemplate;
export function designFleet() {
  fleetTemplate ??= buildDesignFleet();
  return structuredClone(fleetTemplate);
}

function buildDesignFleet() {
  const c = structuredClone(valid['fleet-config']);
  Object.assign(c, { rev: 'fc-000012', updatedAt: '2026-10-09T18:12:44.000Z' });
  c.quota.codex.reservePct = 15;
  c.cadence.wakeWindows = [
    { id: 'us-session', days: ['mon', 'tue', 'wed', 'thu', 'fri'], from: '15:25', until: '22:05', desks: ['j', 'joe', 'joel'] },
    { id: 'eu-morning', days: ['mon', 'tue', 'wed', 'thu', 'fri'], from: '08:55', until: '11:30', desks: ['joel'] },
  ];
  c.secretSlots.agenix = ['joe-board-push-token'];
  const checked = validateContract('fleet-config', c);
  if (!checked.ok) throw new Error(`design fleet settings invalid: ${JSON.stringify(checked.errors.slice(0, 3))}`);
  return c;
}

// The longest values the settings format accepts (test-only): 64 kept
// holdings of 16 characters (a 1.133-character Saved line), 64-character
// routine names and 80-character check-in names.
export function longFleet() {
  const c = designFleet();
  c.desks.keep = ['SXR8', 'TSLA', ...Array.from({ length: 62 }, (_, i) => `LONGSYMBOL${String(i).padStart(2, '0')}.XYZ`)];
  c.cadence.deskWatch = 'desk-watch-routine-for-the-paper-learning-desks-on-the-host-zero';
  c.cadence.darwin = 'learning-review-routine-for-what-the-paper-desks-learned-in-day';
  c.amy.routines.morning = 'Morning check-in: the limits for today, the work that matters and any guardrails';
  c.amy.routines.close = 'Close of day: the useful result of each desk, without a noisy activity feed here';
  const checked = validateContract('fleet-config', c);
  if (!checked.ok) throw new Error(`long fleet settings invalid: ${JSON.stringify(checked.errors.slice(0, 3))}`);
  return c;
}

// The log the design shows: two sends, a conflict that was not sent, an older send.
export function designActions() {
  return [
    { id: 'fa-1758902520000-0a1b2c3d', at: '2026-09-26T07:02:00.000Z', actor: 'markus', revBefore: 'fc-000009', revAfter: 'fc-000010', changedKeys: ['desks.stage0.capEur', 'desks.keep'], outcome: 'success', reason: 'propagated' },
    { id: 'fa-1759423260000-1b2c3d4e', at: '2026-10-02T16:41:00.000Z', actor: 'markus', revBefore: 'fc-000010', revAfter: 'fc-000011', changedKeys: ['cadence.wakeWindows'], outcome: 'success', reason: 'propagated' },
    { id: 'fa-1760033400000-2c3d4e5f', at: '2026-10-09T18:10:00.000Z', actor: 'markus', revBefore: 'fc-000011', revAfter: 'fc-000011', changedKeys: ['desks.maxBusyDesks'], outcome: 'failure', reason: 'revision_conflict' },
    { id: 'fa-1760033564000-3d4e5f60', at: '2026-10-09T18:12:44.000Z', actor: 'markus', revBefore: 'fc-000011', revAfter: 'fc-000012', changedKeys: ['desks.maxBusyDesks', 'quota.codex.reservePct'], outcome: 'success', reason: 'propagated' },
  ];
}

// The design snapshot with the paper account hint, masked by the producer.
export function designSnapshot(now = NOW, { hint = ACCOUNT_HINT, executor = true } = {}) {
  // Reject malformed overrides before building the week. Avoid including
  // the supplied account number in any diagnostic.
  if (hint !== null && (typeof hint !== 'string' || !maskedHint.test(hint))) throw new TypeError('Expected a masked Settings account hint or null');
  if (typeof executor !== 'boolean') throw new TypeError('Expected a boolean Settings executor flag');
  const { snapshot, history } = scenario(now);
  if (hint) snapshot.brokerAccount.accountHint = hint;
  if (!executor) delete snapshot.safety.executor;
  return { snapshot, history };
}

// A dead broker session withholds current money and evidence. Keep the same
// desks/actions/learnings so unrelated content cannot move the cash probe.
export function cashSessionSnapshot(base) {
  const next = structuredClone(base);
  const reason = 'gateway_unconfirmed';
  Object.assign(next.safety.gateway, { apiSessionReady: false, reason });
  for (const desk of next.desks) delete desk.moneyEvidence;
  for (const bag of [next.totals, ...next.desks.map(desk => desk.money)]) {
    for (const field of ['equity', 'dayPnl', 'openPnl', 'totalPnl']) {
      if (!Object.hasOwn(bag, field)) continue;
      bag[field] = null;
      (bag.reasons ??= {})[field] = reason;
    }
  }
  for (const scope of [next, ...next.desks]) for (const source of Object.values(scope.pnlSources ?? {})) {
    delete source.fx;
    Object.assign(source, { status: 'unavailable', method: null, observedAt: null, reason });
  }
  if (next.brokerAccount) Object.assign(next.brokerAccount, { equity: null, reason });
  if (next.brokerAccount && Object.hasOwn(next.brokerAccount, 'cash')) {
    next.brokerAccount.cash = null;
    (next.brokerAccount.reasons ??= {}).cash = reason;
  }
  if (next.positions) next.positions.reason = reason;
  for (const row of next.positions?.rows ?? []) {
    for (const field of ['mark', 'marketValue', 'dayPnl', 'openPnl']) {
      if (Object.hasOwn(row, field)) row[field] = null;
    }
  }
  return next;
}

// Rev-9 switch set: no partial desk totals, while account NAV/cash are known.
// After hours, the existing regular-session result warnings do not apply.
export function switchSetSnapshot(now = '2026-10-14T21:05:00.000Z') {
  // Only the latest observation is used. All history-derived desk amounts
  // are withheld below, so avoid building and validating a discarded week.
  const { snapshot } = scenario(now, { historyFrom: at(now, -60), outage: [now, now] });
  snapshot.brokerAccount.accountHint = ACCOUNT_HINT;
  const fields = ['equity', 'dayPnl', 'openPnl', 'totalPnl'];
  for (const bag of [snapshot.totals, ...snapshot.desks.map(desk => desk.money)]) {
    for (const field of fields) bag[field] = null;
    bag.reasons = Object.fromEntries(fields.map(field => [field, 'not_exact_yet']));
  }
  for (const source of Object.values(snapshot.pnlSources)) Object.assign(source, {
    status: 'unavailable', method: null, observedAt: null, reason: 'not_exact_yet',
  });
  snapshot.brokerAccount.cash = { amount: '12345.67890123', currency: 'EUR' };
  for (const row of snapshot.positions.rows) {
    row.reasons = {};
    for (const field of ['quantity', 'mark', 'marketValue', 'dayPnl', 'openPnl']) if (Object.hasOwn(row, field)) {
      row[field] = null;
      row.reasons[field] = 'not_exact_yet';
    }
  }
  const unmapped = snapshot.positions.rows.find(row => row.scope === 'stage0');
  if (!unmapped) throw new Error('Settings switch set needs a stage0 position to unmap');
  unmapped.desk = null; unmapped.reasons.desk = 'desk_unmapped';
  const checked = validateContract('data', snapshot, { stage: 'ingress' });
  if (!checked.ok) throw new Error(`switch set invalid: ${JSON.stringify(checked.errors.slice(0, 5))}`);
  return snapshot;
}

export { at, NOW };
