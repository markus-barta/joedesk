import { CONTRACTS, REASONS, validateContract } from '../contracts/index.mjs';
import { feedAge, panelState } from '../contracts/panel-state.mjs';
import { gatewayCheckAgeMs, GATEWAY_CHECK_MAX_AGE_MS } from '../contracts/gateway.mjs';
import { validInstant } from '../contracts/schema-validator.mjs';
import { receiptAhead, validGatewayProgress } from './read-model.mjs';

const unknownReason = reason => reason != null && !REASONS.includes(reason);

function feedHealth(name, feed, now) {
  if (!feed?.value && !feed?.reason) return {
    state: 'not reported', ageSeconds: null, reason: 'feed_not_received' };
  const ageSeconds = feedAge(feed, now);
  if (ageSeconds !== null && receiptAhead(feed, now)) return {
    state: 'broken', ageSeconds: null, reason: 'clock_regressed' };
  // Keep one partial receipt or unrecognized diagnostic from invalidating
  // the entire public health document. Never forward arbitrary text.
  const anchor = feed.generatedAdvancedAt;
  if ((feed.value && ageSeconds === null) || unknownReason(feed.reason) || unknownReason(feed.value?.reason) ||
      (anchor !== undefined && (!validInstant(anchor) || anchor > (feed.value?.receivedAt ?? feed.receivedAt))) ||
      (name === 'data' && !validGatewayProgress(feed.value, feed.gatewayProgress)))
    return { state: 'broken', ageSeconds, reason: 'contract_invalid' };
  // Configuration has no producer cadence. Its age describes the revision.
  if (name === 'fleet-config' && feed.value && !feed.reason) return validateContract(name, feed.value).ok
    ? { state: 'current', ageSeconds, reason: null }
    : { state: 'broken', ageSeconds, reason: 'contract_invalid' };
  const panel = panelState(feed, feed.value, feed.value?.reason, now);
  return { state: panel.state, ageSeconds: panel.ageSeconds, reason: panel.reason };
}

export function healthProjection(model, release, now) {
  const source = model.feeds();
  const feeds = {};
  for (const name of ['data', 'history', 'results', 'fleet-config']) feeds[name] = feedHealth(name, source[name], now);

  const data = source.data?.value;
  const snapshotAgeSeconds = !data || receiptAhead(source.data, now) ? null : feedAge(source.data, now);
  const check = data?.safety?.gateway;
  const gateway = data && model.panels(now)?.gateway;
  const progress = source.data?.gatewayProgress;
  // A saved check cannot have advanced after the snapshot that recorded
  // it. Waiting for the wall clock to catch up cannot fix this ordering.
  const invalidProgress = !validGatewayProgress(data, progress) || feeds.data.reason === 'contract_invalid';
  const age = !invalidProgress && snapshotAgeSeconds !== null && gatewayCheckAgeMs(check, data.generatedAt) !== null &&
    Number.isFinite(gateway?.ageSeconds) && gateway.ageSeconds >= 0 ? gateway.ageSeconds : null;
  const confirmed = check?.apiSessionReady === true && feeds.data.state === 'fresh' && check.reason == null &&
    !gateway?.retained && (gateway?.state === undefined || gateway.state === 'fresh') && gateway?.reason == null &&
    age !== null && age * 1000 < GATEWAY_CHECK_MAX_AGE_MS;
  const reason = invalidProgress || unknownReason(gateway?.reason) || unknownReason(check?.reason)
    ? 'contract_invalid' : gateway?.reason ?? check?.reason ?? 'gateway_unconfirmed';
  const result = { schema: CONTRACTS.contracts.healthz, version: release.version, versionScheme: release.version_scheme,
    schemaVersion: CONTRACTS.schema, serverNow: now, snapshotAgeSeconds, feeds,
    gateway: { confirmed, checkAgeSeconds: age, reason: confirmed ? null : reason } };
  if (!validateContract('healthz', result).ok) throw new Error('contract_invalid');
  return result;
}
