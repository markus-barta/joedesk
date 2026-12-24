import { CONTRACTS, REASONS } from './index.mjs';
import { validInstant } from './schema-validator.mjs';
import { gatewayReason, gatewayCheckAgeMs, validProgress, GATEWAY_CHECK_MAX_AGE_MS } from './gateway.mjs';

export const MONEY_FIELDS = Object.freeze(['equity', 'dayPnl', 'openPnl', 'totalPnl']);
export const DATA_PANELS = Object.freeze([
  ...MONEY_FIELDS.map(f => `today.${f}`), 'paperAccount', 'paperCash',
  ...['j', 'joe', 'joel'].flatMap(id => MONEY_FIELDS.map(f => `desks.${id}.${f}`)),
  'positions', 'kept', 'gateway', 'halt', 'executor',
]);
export const PANELS = Object.freeze([...DATA_PANELS, 'history', 'results', 'fleet-config']);
const elapsed = (instant, nowMs) => validInstant(instant) ? Math.max(0, nowMs - Date.parse(instant)) : null;
const seconds = ms => ms === null ? null : ms / 1000;

export function feedAge(feed, now) {
  return validInstant(now) ? seconds(elapsed(feed?.value?.receivedAt ?? feed?.receivedAt, Date.parse(now))) : null;
}

// A board tick has one receipt and progress clock per feed. Compute them
// once for the whole set of data panels, including unavailable fields.
function timing(feed, nowMs) {
  const receivedAt = feed?.value?.receivedAt ?? feed?.receivedAt ?? null;
  const receiptMs = elapsed(receivedAt, nowMs);
  const generationElapsedMs = feed?.generatedAdvancedAt === undefined ? receiptMs : elapsed(feed.generatedAdvancedAt, nowMs);
  return { nowMs, receivedAt: receiptMs === null ? null : receivedAt, age: seconds(receiptMs),
    frozenAge: seconds(generationElapsedMs), generationElapsedMs };
}

// Per-field pure selector, with optional prior accepted value for null/error
// retention. Presence, errors and freshness stay independent for every cell.
export function panelState(feed, value, reason, now, lastGood = null, lastGoodReceivedAt = null) {
  if (!validInstant(now)) throw new TypeError('A current instant is required');
  if (reason && !REASONS.includes(reason)) throw new TypeError('Unknown panel reason');
  return selectCell(feed, value, reason, timing(feed, Date.parse(now)), lastGood, lastGoodReceivedAt);
}

function selectCell(feed, value, reason, clock, lastGood = null, lastGoodReceivedAt = null) {
  const { age, frozenAge, receivedAt, nowMs } = clock;
  if (typeof value === 'number' && !Number.isFinite(value)) {
    value = null;
    reason = 'contract_invalid';
  }
  // Older P2 history envelopes used a reason for successful compaction.
  // Compaction is metadata; its presence cannot hide receipt age or a stall.
  if (reason === 'history_compacted' && feed?.value?.schema === CONTRACTS.contracts.history) reason = null;
  if (value != null && !reason && (age === null || frozenAge === null)) reason = 'contract_invalid';
  const failure = feed?.reason ?? reason;
  const reported = failure != null && !REASONS.includes(failure) ? 'contract_invalid' : failure;
  if (value == null && feed?.reason === 'feed_not_received') return {
    state: 'not reported', ageSeconds: null, reason: 'feed_not_received', value: null, retained: false, valueReceivedAt: null,
  };
  if (reported) {
    if (value == null && typeof lastGood === 'number' && !Number.isFinite(lastGood)) return {
      state: 'broken', ageSeconds: null, reason: 'contract_invalid', value: null, retained: false, valueReceivedAt: null,
    };
    const shown = value ?? lastGood;
    const valueReceivedAt = value == null && shown != null
      ? (validInstant(lastGoodReceivedAt) ? lastGoodReceivedAt : null) : receivedAt;
    const retained = shown != null && (Boolean(feed?.reason) || value == null);
    return {
      // Non-identical replays are advisory; exact duplicates never set a feed
      // rejection. Explicit field/session failures and failed writes are broken.
      state: feed?.reason === 'sequence_replayed' && !reason && shown != null ? 'stale' : 'broken',
      ageSeconds: retained && value == null ? seconds(elapsed(valueReceivedAt, nowMs)) : age,
      reason: reported, value: shown, retained, valueReceivedAt,
    };
  }
  if (value == null) return { state: 'not reported', ageSeconds: null, reason: null, value: null, retained: false, valueReceivedAt: null };
  const frozen = frozenAge >= 60 && frozenAge > age;
  return {
    state: frozen || age >= 60 ? 'stale' : 'fresh', ageSeconds: frozen ? frozenAge : age,
    reason: frozen ? 'producer_frozen' : age >= 60 ? 'snapshot_stale' : null,
    value, retained: false, valueReceivedAt: receivedAt,
  };
}

export const positionRows = rows => Array.isArray(rows) && !rows.includes(undefined) &&
  rows.every(row => typeof row?.symbol === 'string' && row.symbol.length) ? rows : null;

export function panelStates(feeds, now, previousValues = {}, keepSymbols = feeds?.['fleet-config']?.value?.desks?.keep) {
  if (!validInstant(now)) throw new TypeError('A current instant is required');
  feeds ??= {};
  const nowMs = Date.parse(now);
  const clock = timing(feeds.data, nowMs);
  const data = feeds.data?.value;
  const output = {};
  // Fleet policy owns routing. The mandatory safety floor also applies before
  // policy is available. Producer scope is evidence to check, not authority.
  const keep = new Set(['SXR8', 'TSLA', ...(Array.isArray(keepSymbols) ? keepSymbols : [])]);
  const safeRows = positionRows(data?.positions?.rows);
  const mismatched = safeRows?.filter(p => keep.has(p.symbol) !== (p.scope === 'keep') ||
    (keep.has(p.symbol) && p.desk !== null)) ?? [];
  const affectedDesks = new Set(mismatched.flatMap(p => p.desk ? [p.desk] : ['j', 'joe', 'joel']));
  const scopeReason = mismatched.length ? 'source_not_authoritative' : null;
  const sourceReason = (field, desk) => {
    const kind = field === 'dayPnl' ? 'day' : field === 'openPnl' ? 'open' : '';
    return (desk?.pnlSources?.[kind] ?? data?.pnlSources?.[kind])?.reason;
  };
  const { generationElapsedMs } = clock;
  const invalidTiming = data && (!validInstant(data.receivedAt) || generationElapsedMs === null ||
    feeds.data.generatedAdvancedAt > data.receivedAt);
  // Only an otherwise fresh feed needs independent expiry between receipts.
  // Generation-time gateway failures apply at every feed age; stale/frozen
  // feeds otherwise keep their values and freshness reasons.
  const freshFeed = !invalidTiming && clock.age < 60 && generationElapsedMs < GATEWAY_CHECK_MAX_AGE_MS;
  const progress = feeds.data?.gatewayProgress;
  const invalidProgress = progress != null && !validProgress(progress);
  const trackedAgeMs = progress && !invalidProgress
    ? progress.initialAgeMs + Math.max(0, nowMs - Date.parse(progress.advancedAt)) : null;
  const regressed = data && !invalidTiming && !invalidProgress && (now < data.receivedAt || (progress && now < progress.advancedAt));
  const gateway = data?.safety?.gateway;
  const sessionReason = data ? (
    invalidTiming || invalidProgress ? 'contract_invalid' : regressed ? 'clock_regressed' : gatewayReason(gateway, data.generatedAt) ||
      (freshFeed ? gatewayReason(gateway, data.generatedAt, generationElapsedMs) ||
        (trackedAgeMs !== null && trackedAgeMs >= GATEWAY_CHECK_MAX_AGE_MS ? 'gateway_unconfirmed' : null) : null)
  ) : null;
  const select = (name, feed, value, reason, fieldReason = reason) => {
    // Phase B failures invalidate this calculation's basis. An older DAY or
    // unreconciled ledger result cannot fill an explicitly unavailable cell.
    const prior = ['sod_missing', 'ledger_unreconciled', 'position_stale'].includes(fieldReason) ? null : previousValues?.[name];
    output[name] = selectCell(feed, value, reason, feed === feeds.data ? clock : timing(feed, nowMs), prior?.value, prior?.valueReceivedAt);
  };
  for (const field of MONEY_FIELDS) select(`today.${field}`, feeds.data, sessionReason || scopeReason ? null : data?.totals?.[field],
    sessionReason || scopeReason || data?.totals?.reasons?.[field] || sourceReason(field), data?.totals?.reasons?.[field] || sourceReason(field));
  select('paperAccount', feeds.data, sessionReason ? null : data?.brokerAccount?.equity, sessionReason || data?.brokerAccount?.reason);
  select('paperCash', feeds.data, sessionReason ? null : data?.brokerAccount?.cash, sessionReason || data?.brokerAccount?.reasons?.cash);
  for (const id of ['j', 'joe', 'joel']) {
    const desk = Array.isArray(data?.desks) ? data.desks.find(d => d?.id === id) : null;
    for (const field of MONEY_FIELDS) select(`desks.${id}.${field}`, feeds.data, sessionReason || affectedDesks.has(id) ? null : desk?.money?.[field],
      sessionReason || (affectedDesks.has(id) ? scopeReason : desk?.money?.reasons?.[field] || sourceReason(field, desk)),
      desk?.money?.reasons?.[field] || sourceReason(field, desk));
  }
  const positionReason = sessionReason || data?.positions?.reason || scopeReason;
  const rows = sessionReason && safeRows?.some(p =>
    ['mark', 'marketValue', 'dayPnl', 'openPnl'].some(field => p[field] != null)) ? null : safeRows;
  select('positions', feeds.data, rows?.filter(p => !keep.has(p.symbol)), positionReason);
  select('kept', feeds.data, rows?.filter(p => keep.has(p.symbol)), positionReason);
  select('gateway', feeds.data, gateway, sessionReason || gateway?.reason);
  if (gateway) {
    const checkAgeMs = gatewayCheckAgeMs(gateway, data.generatedAt, generationElapsedMs);
    output.gateway.ageSeconds = invalidProgress || checkAgeMs === null ? null : Math.max(checkAgeMs, trackedAgeMs ?? 0) / 1000;
  }
  select('halt', feeds.data, data?.safety?.halt, data?.safety?.halt ? data.safety.haltReason : null);
  const executor = data?.safety?.executor;
  select('executor', feeds.data, executor, executor?.reason);
  for (const name of ['history', 'results', 'fleet-config']) {
    select(name, feeds[name], feeds[name]?.value, feeds[name]?.value?.reason);
  }
  return output;
}

export function stateTable(states) {
  return Object.fromEntries(Object.entries(states).map(([k, { state, ageSeconds, reason, retained }]) => [k, { state, ageSeconds, reason, retained }]));
}
