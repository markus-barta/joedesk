import { CONTRACTS, REASONS, validateContract } from '../contracts/index.mjs';
import { MAX_CLOCK_AHEAD_MS } from '../contracts/accept.mjs';
import { feedAge, panelState } from '../contracts/panel-state.mjs';
import { gatewayCheckAgeMs, GATEWAY_CHECK_MAX_AGE_MS } from '../contracts/gateway.mjs';
import { validInstant } from '../contracts/schema-validator.mjs';
import { DESKS } from './history.mjs';
import { receiptAhead, validGatewayProgress } from './read-model.mjs';

const unknownReason = reason => reason != null && !REASONS.includes(reason);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Payloads are validated on acceptance. Check the envelope and desk identity
// here without walking years of history or results on every health request.
function validFeedValue(name, value) {
  if (!record(value) || value.schema !== CONTRACTS.contracts[name]) return false;
  if (name === 'fleet-config') return validateContract(name, value).ok;
  if (!validInstant(value.receivedAt) || !validInstant(value.generatedAt)) return false;
  if (name === 'history') return Array.isArray(value.points);
  if (name === 'results') return Array.isArray(value.days) && Array.isArray(value.trades);
  const check = value.safety?.gateway;
  return record(value.safety) && (check === undefined || (record(check) &&
    typeof check.apiSessionReady === 'boolean' && validInstant(check.checkedAt))) &&
    Array.isArray(value.desks) && value.desks.length === DESKS.length &&
    DESKS.every(id => value.desks.some(desk => desk?.id === id));
}

function feedHealth(name, feed, now) {
  if (feed == null || (record(feed) && feed.value == null && feed.reason == null)) return {
    state: 'not reported', ageSeconds: null, reason: 'feed_not_received' };
  const ageSeconds = feedAge(feed, now);
  if (ageSeconds !== null && receiptAhead(feed, now)) return {
    state: 'broken', ageSeconds: null, reason: 'clock_regressed' };
  // Keep one partial receipt or unrecognized diagnostic from invalidating
  // the entire public health document. Never forward arbitrary text.
  const anchor = feed.generatedAdvancedAt;
  if (!record(feed) || (feed.value != null && (ageSeconds === null || !validFeedValue(name, feed.value))) ||
      unknownReason(feed.reason) || unknownReason(feed.value?.reason) ||
      (anchor !== undefined && (!validInstant(anchor) || ageSeconds === null || anchor > (feed.value?.receivedAt ?? feed.receivedAt))) ||
      (name === 'data' && !validGatewayProgress(feed.value, feed.gatewayProgress)))
    return { state: 'broken', ageSeconds, reason: 'contract_invalid' };
  // Stored History is ordered. Like indexed History in Settings, judge the
  // newest observation against its own receipt even after the clock catches up.
  if (name === 'history' && feed.value?.points.length) {
    const { points, receivedAt, reason } = feed.value;
    const last = points.at(-1);
    const observedAt = record(last) && Object.hasOwn(last, 't') ? last.t : null;
    if (!validInstant(observedAt)) return { state: 'broken', ageSeconds, reason: 'contract_invalid' };
    if (Date.parse(observedAt) > Date.parse(receivedAt) + MAX_CLOCK_AHEAD_MS) {
      const failure = feed.reason ?? (reason === 'history_compacted' ? null : reason);
      return { state: 'broken', ageSeconds: null, reason: failure ?? 'clock_ahead' };
    }
  }
  // Configuration has no producer cadence. Its age describes the revision.
  if (name === 'fleet-config' && feed.value && !feed.reason) return { state: 'current', ageSeconds, reason: null };
  const panel = panelState(feed, feed.value, feed.value?.reason, now);
  return { state: panel.state, ageSeconds: panel.ageSeconds, reason: panel.reason };
}

// A retained or delayed panel may be older than the check, never younger.
// Producer times are relative to generation, server times to receipt.
function checkAgeSeconds(feed, gateway, now) {
  if (!Number.isFinite(gateway?.ageSeconds) || gateway.ageSeconds < 0) return null;
  const { value, generatedAdvancedAt = value.receivedAt, gatewayProgress } = feed;
  const elapsed = Date.parse(now) - Date.parse(generatedAdvancedAt);
  const age = gatewayCheckAgeMs(value.safety.gateway, value.generatedAt, elapsed);
  if (age === null) return null;
  const tracked = gatewayProgress
    ? gatewayProgress.initialAgeMs + (Date.parse(now) - Date.parse(gatewayProgress.advancedAt)) : 0;
  return Math.max(gateway.ageSeconds, age / 1000, tracked / 1000);
}

export function healthProjection(model, release, now) {
  const source = model.feeds() ?? {};
  const feeds = {};
  for (const name of ['data', 'history', 'results', 'fleet-config']) feeds[name] = feedHealth(name, source[name], now);

  const data = source.data?.value;
  const snapshotAgeSeconds = validInstant(data?.receivedAt) && !receiptAhead(source.data, now)
    ? feedAge(source.data, now) : null;
  const check = data?.safety?.gateway;
  const invalid = feeds.data.reason === 'contract_invalid';
  const gateway = data && !invalid ? model.panels?.(now)?.gateway : null;
  const age = snapshotAgeSeconds === null ? null : checkAgeSeconds(source.data, gateway, now);
  const confirmed = check?.apiSessionReady === true && feeds.data.state === 'fresh' && check.reason == null &&
    (gateway?.retained === undefined || gateway.retained === false) &&
    (gateway?.state === undefined || gateway.state === 'fresh') && gateway?.reason == null &&
    age !== null && age * 1000 < GATEWAY_CHECK_MAX_AGE_MS;
  const reason = invalid || unknownReason(gateway?.reason) || unknownReason(check?.reason)
    ? 'contract_invalid' : gateway?.reason ?? check?.reason ?? 'gateway_unconfirmed';
  const result = { schema: CONTRACTS.contracts.healthz, version: release.version, versionScheme: release.version_scheme,
    schemaVersion: CONTRACTS.schema, serverNow: now, snapshotAgeSeconds, feeds,
    gateway: { confirmed, checkAgeSeconds: age, reason: confirmed ? null : reason } };
  if (!validateContract('healthz', result).ok) throw new Error('contract_invalid');
  return result;
}
