#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { validateContract, CONTRACTS } from '../contracts/index.mjs';
import { parseVersion } from '../release/versioning.mjs';

export const PROTECTED_READS = ['data.json', 'history.json', 'results.json', 'state.json', 'fleet-config.json', 'fleet-config/actions.json'];
// Every app response carries this stamp; the edge must preserve it and never
// add it to its own denials. A bare app's 401 is not SSO evidence.
export const APP_ORIGIN_HEADER = 'x-joedesk-origin';
const AUTH_STATUSES = [301, 302, 303, 307, 308, 401, 403];
const PROBE_BATCH_SIZE = 5;

function validRedirect(location, requestURL) {
  if (!location || !URL.canParse(location, requestURL)) return false;
  const target = new URL(location, requestURL);
  // Fragments never reach the edge. A redirect to the same request would
  // loop forever and cannot establish that the edge handed off to SSO.
  target.hash = '';
  return ['http:', 'https:'].includes(target.protocol) && !target.username && !target.password &&
    target.href !== requestURL.href;
}

// Always drain cancellation. Keep an existing exposure diagnostic and fail
// an otherwise successful probe if the response stream cannot be cancelled.
async function cancelBody(body, failure) {
  try { await body?.cancel(); }
  catch (cause) { throw new Error(failure ?? 'response_cancel_failed', { cause }); }
  if (failure) throw new Error(failure);
}

export async function smokeRelease(baseURL, expected, { fetcher = fetch, maxSnapshotAgeSeconds = 60, allowUnreported = false,
  maxWaitSeconds = 150, clock = () => performance.now(), wait = sleep } = {}) {
  parseVersion(expected);
  if (!Number.isInteger(maxWaitSeconds) || maxWaitSeconds < 0 || maxWaitSeconds > 600) throw new Error('smoke_wait_invalid');
  if (!Number.isFinite(maxSnapshotAgeSeconds) || maxSnapshotAgeSeconds <= 0 || typeof allowUnreported !== 'boolean') throw new Error('smoke_readiness_invalid');
  // URL parsing normalizes dot segments, backslashes and some whitespace.
  // Require the literal route too, before any health or spoof probe is sent.
  const raw = baseURL instanceof URL ? baseURL.href : baseURL;
  if (typeof raw !== 'string' || !/^https?:\/\/[^/?#@\\\s]+\/joe\/$/i.test(raw) || !URL.canParse(raw))
    throw new Error('smoke_base_invalid');
  const base = new URL(raw);
  if (!['http:', 'https:'].includes(base.protocol) || base.href !== `${base.origin}/joe/`) throw new Error('smoke_base_invalid');
  // No cookie jar or authorization. Identity is sent only as an explicit
  // synthetic spoof probe. Never follow an SSO redirect or log response bodies.
  const request = (url, headers = {}, timeout = 10000) => fetcher(url, { redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(timeout), headers: { accept: 'application/json', ...headers } });
  // Readiness polls are serial. Only decode bytes written by the current poll.
  const bytes = Buffer.allocUnsafe(CONTRACTS.limits.healthz);
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const readHealth = async timeout => {
    const response = await request(new URL('healthz', base), {}, timeout);
    if (AUTH_STATUSES.includes(response.status)) return cancelBody(response.body, 'auth_required');
    if (response.status !== 200 || response.redirected) return cancelBody(response.body, 'health_unavailable');
    if (response.headers.get(APP_ORIGIN_HEADER) !== 'app') return cancelBody(response.body, 'app_origin_not_proven');
    if (!response.body) throw new Error('health_contract_invalid');
    // Fetch exposes decoded bytes. Only compare an unencoded length here,
    // and still enforce the streaming limit when the header is absent or low.
    if (!response.headers.has('content-encoding') && Number(response.headers.get('content-length')) > bytes.length)
      return cancelBody(response.body, 'health_size_limit');
    let size = 0;
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        if (size + value.byteLength > bytes.length) await cancelBody(reader, 'health_size_limit');
        bytes.set(value, size);
        size += value.byteLength;
      }
    } finally { reader.releaseLock(); }
    let health;
    try { health = JSON.parse(decoder.decode(bytes.subarray(0, size))); }
    catch { throw new Error('health_contract_invalid'); }
    if (!validateContract('healthz', health).ok) throw new Error('health_contract_invalid');
    if (health.version !== expected.version || health.versionScheme !== expected.version_scheme || health.schemaVersion !== CONTRACTS.schema) throw new Error('release_mismatch');
    return health;
  };
  const deadline = clock() + maxWaitSeconds * 1000;
  let health, gatewayConfirmed = false;
  for (;;) {
    const remaining = deadline - clock();
    if (health && remaining < 0) throw new Error('feeds_not_ready');
    try { health = await readHealth(allowUnreported || maxWaitSeconds === 0 ? 10000 : Math.max(1, Math.min(10000, Math.ceil(remaining)))); }
    catch (error) {
      if (error.name === 'TimeoutError' && !allowUnreported && maxWaitSeconds > 0 && clock() >= deadline) throw new Error('feeds_not_ready');
      throw error;
    }
    gatewayConfirmed ||= health.gateway.confirmed;
    const feedsReady = health.snapshotAgeSeconds !== null && health.snapshotAgeSeconds < maxSnapshotAgeSeconds &&
      ['data', 'history'].every(k => health.feeds[k].state === 'fresh' && health.feeds[k].ageSeconds !== null && health.feeds[k].ageSeconds < maxSnapshotAgeSeconds) &&
      health.feeds['fleet-config'].state === 'current' && health.feeds['fleet-config'].reason === null;
    if (allowUnreported || (feedsReady && gatewayConfirmed && (maxWaitSeconds === 0 || clock() <= deadline))) break;
    const delay = deadline - clock();
    if (delay <= 0) throw new Error('feeds_not_ready');
    await wait(Math.min(10000, delay));
  }
  const routes = [...PROTECTED_READS, '', `app.js?v=${encodeURIComponent(expected.version)}`, 'healthz/', 'healthz-extra'];
  async function probe(route, spoof) {
    const url = new URL(route, base);
    const read = await request(url, spoof ? {
      'x-auth-request-user': 'joedesk-smoke-spoof', 'x-forwarded-user': 'joedesk-smoke-spoof',
    } : {});
    let failure;
    try {
      if (!AUTH_STATUSES.includes(read.status) || read.redirected) {
        failure = spoof ? 'spoofed_identity_exposed' : PROTECTED_READS.includes(route) ? 'protected_read_exposed' : 'protected_ui_exposed';
      } else if (read.headers.has(APP_ORIGIN_HEADER) || (read.status < 400 && !validRedirect(read.headers.get('location'), url))) {
        failure = 'sso_not_proven';
      }
    } finally { await cancelBody(read.body, failure); }
  }
  // Finish anonymous probes before spoofing. Drain the entire batch, including
  // body cancellations, and report the first failure in the original route order.
  for (const spoof of [false, true]) {
    for (let i = 0; i < routes.length; i += PROBE_BATCH_SIZE) {
      const batch = routes.slice(i, i + PROBE_BATCH_SIZE);
      const results = await Promise.allSettled(batch.map(route => probe(route, spoof)));
      const failure = results.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
    }
  }
  return { ok: true, version: health.version, versionScheme: health.versionScheme, schemaVersion: health.schemaVersion,
    snapshotAgeSeconds: health.snapshotAgeSeconds, feeds: health.feeds, protectedReads: 'sso-rejected', protectedUI: 'sso-rejected',
    spoofedIdentity: 'sso-rejected', healthException: 'exact-path', results: health.feeds.results.state };
}
if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try {
    const [base, version_scheme, version, ...flags] = process.argv.slice(2);
    if (flags.length && (flags.length !== 2 || flags[0] !== '--max-wait-seconds' || !/^(?:0|[1-9]\d*)$/.test(flags[1]))) throw new Error('smoke_usage');
    const options = flags.length ? { maxWaitSeconds: Number(flags[1]) } : {};
    console.log(JSON.stringify(await smokeRelease(base, { version_scheme, version }, options)));
  }
  catch (error) {
    const diagnostics = ['auth_required', 'release_mismatch', 'feeds_not_ready', 'protected_read_exposed', 'protected_ui_exposed',
      'spoofed_identity_exposed', 'sso_not_proven', 'app_origin_not_proven', 'health_unavailable', 'health_contract_invalid', 'health_size_limit',
      'response_cancel_failed'];
    console.error(diagnostics.includes(error.message) ? error.message : 'release_smoke_failed');
    process.exitCode = 1;
  }
}
