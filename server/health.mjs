import { CONTRACTS, validateContract } from '../contracts/index.mjs';
import { feedAge, panelState } from '../contracts/panel-state.mjs';
import { gatewayCheckAgeMs } from '../contracts/gateway.mjs';
import { receiptAhead } from './read-model.mjs';

export function healthProjection(model, release, now) {
  const source = model.feeds();
  const feeds = {};
  for (const name of ['data', 'history', 'results', 'fleet-config']) {
    const feed = source[name];
    let state = panelState(feed, feed.value, feed.value?.reason, now);
    if (!feed.value && !feed.reason) state = {
      state: 'not reported', ageSeconds: null, reason: feed.reason ?? 'feed_not_received' };
    // Configuration remains current until rejected or replaced. Its receipt
    // age describes the stored revision, not a producer update cadence, so do
    // not call an arbitrarily old revision "fresh".
    if (name === 'fleet-config' && feed.value && !feed.reason && validateContract(name, feed.value).ok) state = {
      state: 'current', ageSeconds: feedAge(feed, now), reason: null };
    if (receiptAhead(feed, now)) state = {
      state: 'broken', ageSeconds: null, reason: 'clock_regressed' };
    feeds[name] = { state: state.state, ageSeconds: state.ageSeconds, reason: state.reason };
  }
  const gateway = model.panels(now).gateway;
  const data = source.data.value;
  const snapshotAgeSeconds = receiptAhead(source.data, now) ? null : feedAge(source.data, now);
  const age = snapshotAgeSeconds === null || gatewayCheckAgeMs(data?.safety.gateway, data?.generatedAt) === null ? null : gateway.ageSeconds;
  const confirmed = Boolean(source.data.value?.safety.gateway?.apiSessionReady &&
    !gateway.reason && age !== null && age < 60);
  const result = { schema: CONTRACTS.contracts.healthz, version: release.version, versionScheme: release.version_scheme,
    schemaVersion: CONTRACTS.schema, serverNow: now, snapshotAgeSeconds, feeds,
    gateway: { confirmed, checkAgeSeconds: age, reason: confirmed ? null : !data ? 'gateway_unconfirmed' : gateway.reason ?? 'gateway_unconfirmed' } };
  if (!validateContract('healthz', result).ok) throw new Error('contract_invalid');
  return result;
}
