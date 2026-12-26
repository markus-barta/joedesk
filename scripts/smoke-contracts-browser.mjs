#!/usr/bin/env node
import assert from 'node:assert/strict';
import { isUtf8 } from 'node:buffer';
import { channel } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { constants, lstatSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { launch, openPage } from './browser/cdp.mjs';
import { functionalWaits, waitFor } from './browser/shots.mjs';

const contracts = ['index.mjs', 'schema-validator.mjs', 'semantics.mjs', 'vienna-date.mjs', 'decimal.mjs', 'gateway.mjs', 'accept.mjs', 'panel-state.mjs',
  'manifest.json', 'data.schema.json', 'history.schema.json', 'results.schema.json',
  'fleet-config.schema.json', 'healthz.schema.json', 'common.schema.json', 'reason.schema.json'];
const paths = [...contracts.map(name => '/contracts/' + name), '/fixtures/valid.json'];
// Read the small, fixed list in declaration order before opening a listener or
// creating a browser profile. A pipe or linked tree must never be served.
function loadFiles() {
  for (const dir of ['contracts', 'fixtures']) {
    if (!lstatSync(new URL('../' + dir, import.meta.url)).isDirectory()) throw new Error(`Real directory required: ${dir}`);
  }
  const files = new Map();
  for (const path of paths) {
    const url = new URL('..' + path, import.meta.url);
    const stat = lstatSync(url);
    if (!stat.isFile() || !stat.size) throw new Error(`Nonempty regular file required: ${path}`);
    const bytes = readFileSync(url, { flag: constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK });
    if (!isUtf8(bytes)) throw new Error(`Invalid UTF-8 in contract fixture ${path}`);
    if (path.endsWith('.json')) {
      try { JSON.parse(bytes.toString('utf8')); }
      catch { throw new Error(`Invalid JSON in contract fixture ${path}`); }
    }
    files.set(path, bytes);
  }
  return files;
}
const files = loadFiles();
const page = `<!doctype html><body>pending<script type="module">
try {
  // Product telemetry modules must not depend on layout or storage access.
  Object.defineProperty(window, 'localStorage', {get() {throw new Error('unavailable');}});
  const [{CONTRACTS, validateContract}, {acceptSnapshot}, {panelStates}, samples] = await Promise.all([
    import('/contracts/index.mjs'),
    import('/contracts/accept.mjs'),
    import('/contracts/panel-state.mjs'),
    fetch('/fixtures/valid.json', {redirect: 'error'}).then(response => {
      if (!response.ok) throw new Error('fixture request failed');
      return response.json();
    }),
  ]);
  const kinds = ['data', 'history', 'results', 'fleet-config', 'healthz'];
  const coversAll = value => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === kinds.length && kinds.every(kind => Object.hasOwn(value, kind));
  if (!coversAll(CONTRACTS.contracts) || !coversAll(samples))
    throw new Error('fixture does not cover every contract');
  const accepted = result => result.status === 200 && result.reason === null && Array.isArray(result.errors) && result.errors.length === 0;
  const valid = result => result.ok === true && accepted(result);
  for (const kind of kinds) {
    const payload = samples[kind];
    if (!valid(validateContract(kind, payload))) throw new Error(kind + ' rejected in browser');
    const old = validateContract(kind, {...payload, schema:'old.v0'});
    if (old.ok !== false || old.status !== 422 || old.reason !== 'schema_unsupported' ||
        !old.errors.some(e => e.rule === 'const' && e.path === '$.schema')) throw new Error(kind + ' old schema rule missing');
  }
  const results = structuredClone(samples.results); delete results.days[0].desks.j;
  const missingDesk = validateContract('results', results);
  if (missingDesk.ok !== false || missingDesk.status !== 422 || missingDesk.reason !== 'contract_invalid' ||
      !missingDesk.errors.some(e => e.path === '$.days[0].desks.j' &&
      e.rule === 'dayDeskRequired')) throw new Error('full-day trading desk was not required');
  results.days[0].coverage = 'partial';
  if (!valid(validateContract('results', results))) throw new Error('partial day was reconciled');
  results.days = [];
  if (!valid(validateContract('results', results))) throw new Error('unreported date was reconciled');
  const payload = structuredClone(samples.data); delete payload.receivedAt;
  const feed = acceptSnapshot('data', payload, null, samples.data.receivedAt);
  if (!accepted(feed) || feed.value?.receivedAt !== samples.data.receivedAt || feed.value.seq !== payload.seq)
    throw new Error('initial snapshot was not accepted');
  const rejected = acceptSnapshot('data', {...payload, schema:'old.v0'}, feed, samples.data.receivedAt);
  if (rejected.status !== 422 || rejected.reason !== 'schema_unsupported' || rejected.value !== feed.value ||
      !rejected.errors.some(e => e.rule === 'const' && e.path === '$.schema')) throw new Error('last-good/schema rule lost');
  const replay = acceptSnapshot('data', payload, feed, samples.data.receivedAt);
  if (replay.status !== 422 || replay.reason !== 'sequence_replayed' || replay.value !== feed.value ||
      !replay.errors.some(e => e.rule === 'sequenceReplayed' && e.path === '$.seq')) throw new Error('last-good/replay rule lost');
  if (panelStates({data:feed}, samples.data.receivedAt).gateway.state !== 'fresh') throw new Error('panel failed');
  document.body.textContent = 'contract-browser-ok';
} catch (error) { document.body.textContent = 'FAILED: ' + error.message; }
</script>`;
const server = createServer((req, res) => {
  if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }); res.end(); return; }
  const path = req.url;
  if (path === '/') { res.writeHead(200, {'Content-Type':'text/html'}); res.end(page); return; }
  const file = files.get(path);
  if (!file) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, {'Content-Type': path.endsWith('.mjs') ? 'text/javascript' : 'application/json'});
  res.end(file);
});
let phase = 'starting the fixture server';
async function verify(browser, url) {
  phase = 'opening the page';
  const tab = await openPage(browser);
  functionalWaits(tab);
  phase = 'navigating to the contract fixture';
  const navigation = await tab.s('Page.navigate', { url });
  if (!navigation || navigation.errorText) throw new Error(`Browser navigation failed: ${navigation?.errorText || 'missing response'}`);
  phase = 'waiting for the module result';
  await waitFor(tab, `location.href === ${JSON.stringify(url)} && document.readyState === 'complete' &&
    (document.body.textContent === 'contract-browser-ok' || document.body.textContent.startsWith('FAILED:'))`);
  phase = 'checking the contract DOM and browser errors';
  assert.equal(await tab.evaluate('document.body.outerHTML'), '<body>contract-browser-ok</body>');
  assert.deepEqual(tab.errors, []);
}

// A signal to this CLI alone must still close Chrome and discard its profile.
// Resolve even on an early signal so launch can finish transferring ownership.
const interrupted = Promise.withResolvers();
function interrupt(signal) {
  process.exitCode ||= signal === 'SIGINT' ? 130 : 143;
  interrupted.resolve();
}
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);
let browser, chrome, timer;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  // The shared client waits for exit but does not expose the exit status.
  // Observe only the one child created during this CLI's browser launch.
  phase = 'launching Chrome';
  const children = channel('child_process');
  const track = ({ process }) => { chrome ??= process; };
  children.subscribe(track);
  try { browser = await launch({ profileParent: tmpdir(), commandTimeout: 20000 }); }
  finally { children.unsubscribe(track); }
  // Wait for the actual module result. Chrome can leave --dump-dom pending
  // even after every module and the fixture have finished loading.
  await Promise.race([
    interrupted.promise,
    verify(browser, `http://127.0.0.1:${server.address().port}/`),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Browser smoke timed out')), 20000); }),
  ]);
} catch (cause) {
  throw new Error(`Browser smoke failed while ${phase}`, { cause });
} finally {
  clearTimeout(timer);
  try {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await Promise.all([closed, browser?.close()]);
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}
if (!process.exitCode) {
  if (chrome.exitCode !== 0) throw new Error(`Browser exited ${chrome.signalCode ?? chrome.exitCode}`);
  console.log('contract-browser-ok: five schemas, full-day/partial/unreported dates, 422 + last-good, panel selectors, storage unavailable');
}
