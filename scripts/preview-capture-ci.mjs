#!/usr/bin/env node
// CI only: synthetic rev 9 data through a trusted proxy and a direct tunnel.
// Never point this helper at an OPS store or use its fixture identity on a host.
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { readPreviewFiles, runPreviewPair } from './browser/preview-pair.mjs';
import { scratch, discard } from './browser/scratch.mjs';
import { assertValueFree, passed, privateOutput } from './preview-capture.mjs';

if (process.env.CI !== 'true') throw new Error('Synthetic preview browser smoke is CI-only');
if (process.argv.length !== 4) throw new Error('Usage: node scripts/preview-capture-ci.mjs EXISTING_PRIVATE_PROXY_OUTPUT EXISTING_PRIVATE_ACTOR_OUTPUT');
// Check identities, including aliases via parent directories or bind mounts,
// before loading the board server and its fixtures.
const outputs = process.argv.slice(2).map(arg => privateOutput(resolve(arg), []));
const [{ dir: out }, { dir: actorOut }] = outputs;
const [proxyStat, actorStat] = outputs.map(({ dir }) => statSync(dir, { bigint: true }));
assert.ok(out !== actorOut && (proxyStat.dev !== actorStat.dev || proxyStat.ino !== actorStat.ino),
  'Preview captures require separate output directories');
for (const [dir, stat] of [[out, proxyStat], [actorOut, actorStat]]) {
  assert.equal(stat.mode & 0o777n, 0o700n);
  assert.equal(readdirSync(dir).length, 0, 'Preview captures require empty output directories');
}
const [{ startBoard, ACTOR, NOW, at, read }, { designFleet, designActions, designSnapshot }] = await Promise.all([
  import('./browser/board.mjs'), import('./browser/settings-fixtures.mjs'),
]);
const { snapshot, history } = designSnapshot();
snapshot.positions.rows.push(read('fixtures/positions-unmapped.json'));
assert.ok(snapshot.positions.rows.some(row => row.scope === 'keep'));
assert.ok(snapshot.positions.rows.some(row => row.reasons?.desk === 'desk_unmapped'));
let board;
let egress = 0;
let writes = 0;
let foreign;
const external = createServer((_req, res) => { egress++; res.end('synthetic'); });
// Each capture owns its loopback origin, including its worker scripts. Only
// the frozen board and the two cumulative leak counters are shared.
const createProxy = (injection, workerInjection) => createServer((req, res) => {
  if (!['GET', 'HEAD'].includes(req.method)) writes++;
  if (req.url === '/joe/preview-nested-worker.js') {
    res.writeHead(200, { 'content-type': 'application/javascript' });
    res.end('new Worker("/joe/preview-worker.js");');
    return;
  }
  if (req.url === '/joe/preview-worker.js') {
    res.writeHead(200, { 'content-type': 'application/javascript' });
    res.end(workerInjection || `fetch(${JSON.stringify(foreign)}).catch(() => {});`);
    return;
  }
  if (req.url === '/joe/preview-redirect') {
    res.writeHead(302, { location: foreign }); res.end(); return;
  }
  // Keep the original no-actor smoke behind a synthetic trusted proxy. The
  // actor smoke below talks directly to the board, without this boundary.
  const upstream = request(new URL(req.url, board.url), { method: req.method, headers: { ...req.headers, 'x-auth-request-user': ACTOR } }, answer => {
    const headers = { ...answer.headers };
    if (req.url === '/joe/' && injection) delete headers['content-length'];
    res.writeHead(answer.statusCode, headers);
    if (req.url === '/joe/' && injection) {
      const chunks = [];
      answer.on('data', chunk => chunks.push(chunk));
      answer.on('end', () => res.end(Buffer.concat(chunks).toString().replace('</head>', `<script>${injection}</script></head>`)));
    } else answer.pipe(res);
  });
  upstream.on('error', () => { res.writeHead(502); res.end(); });
  req.pipe(upstream);
});
async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
}
const close = server => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
async function runProxy(dir, extra, { write, injection, workerInjection }) {
  const proxy = createProxy(injection, workerInjection);
  try {
    await listen(proxy);
    return await run(dir, extra, { baseUrl: `http://127.0.0.1:${proxy.address().port}/joe/`, write });
  } finally { await close(proxy); }
}
async function run(dir, extra, { baseUrl, write = text => process.stdout.write(text) }) {
  const cli = fileURLToPath(new URL('./preview-capture.mjs', import.meta.url));
  const child = spawn(process.execPath, [cli, '--base-url', baseUrl, '--out', dir, ...extra], {
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, TMPDIR: browserTemp, JOED_PREVIEW_FROZEN_BOARD: '1' },
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', text => { output += text; });
  const [code, signal] = await once(child, 'close');
  assert.ok(!output.includes('SYNTHETIC_PRIVATE'), 'page/console/URL data must not reach CLI output');
  write(output);
  if (signal) throw new Error(`Preview CLI terminated by ${signal}`);
  return code;
}
function checkCapture(dir, actor) {
  const screens = ['desk', 'positions', 'settings', 'results'], widths = [1440, 390], themes = ['light', 'dark'];
  const pngNames = screens.flatMap(screen => widths.flatMap(width => themes.map(theme => `${screen}-${width}-${theme}.png`)));
  const summary = readPreviewFiles(dir, pngNames);
  assertValueFree(summary);
  assert.ok(passed(summary));
  assert.deepEqual(summary.screens, screens);
  assert.deepEqual(summary.widths, widths);
  assert.deepEqual(summary.themes, themes);
  assert.equal(summary.actor, actor);
  assert.equal(summary.counts.writeBlocked, 0);
  assert.equal(summary.checks.length, 16);
  assert.ok(summary.checks.every(c => c.sections.every(s => s.ok)));
  assert.ok(summary.checks.filter(c => c.screen === 'desk').every(c => c.sections.find(s => s.id === 'history').nonEmpty));
  assert.ok(summary.checks.filter(c => c.screen === 'results').every(c => c.sections.find(s => s.id === 'results').allowedEmpty));
}
const scratchDirs = [];
const failures = [];
let browserTemp;
try {
  board = await startBoard({ history, fleetConfig: designFleet(), fleetActions: designActions() });
  board.setNow(NOW);
  // Chrome can leave temporary downloads outside its user-data directory.
  // Keep them under a run-owned root, separate from both output directories.
  // Keep the prefix short. Chromium appends /org.chromium.Chromium.XXXXXX/SingletonSocket
  // to TMPDIR and the full path must fit in 107 bytes on Linux.
  browserTemp = scratch('joed-');
  scratchDirs.push(browserTemp);
  await listen(external);
  assert.equal((await board.push(snapshot)).status, 200);
  board.setNow(at(NOW, 9));
  // No results push: feed_not_received is the sole allowed empty record.
  const proxy = async write => {
    outputs[0].verify();
    assert.equal(await runProxy(out, [], { write }), 0, 'proxy preview failed');
    outputs[0].verify();
    checkCapture(out, null);
    write('synthetic preview: 16 PNGs, Results not received, value-free summary and 0600 files: ok\n');
  };
  const actor = async write => {
    outputs[1].verify();
    assert.equal(await run(actorOut, ['--actor', 'joedesk-qa'], { baseUrl: board.url, write }), 0, 'actor preview failed');
    outputs[1].verify();
    checkCapture(actorOut, 'joedesk-qa');
    write('synthetic actor tunnel: direct board, every section including worker History, Results not received: ok\n');
  };

  const nonLoopback = async write => {
    const dir = scratch('joed-preview-non-loopback-'); scratchDirs.push(dir);
    assert.equal(await run(dir, ['--actor', 'joedesk-qa'], { baseUrl: 'http://example.invalid/joe/', write }), 2);
    assert.deepEqual(readdirSync(dir), []);
  };

  // Real CDP negatives on the runner; these files are never uploaded.
  foreign = `http://127.0.0.1:${external.address().port}/?account=SYNTHETIC_PRIVATE`;
  const negatives = {
    network: `fetch(${JSON.stringify(foreign)}).catch(() => {});`,
    worker: 'new Worker("/joe/preview-worker.js");',
    nestedWorker: 'new Worker("/joe/preview-nested-worker.js");',
    redirect: 'fetch("/joe/preview-redirect").catch(() => {});',
    errors: 'console.error("SYNTHETIC_PRIVATE"); setTimeout(() => { throw new Error("SYNTHETIC_PRIVATE"); }, 0);',
    empty: 'addEventListener("DOMContentLoaded", () => { document.getElementById("kept").remove(); });',
  };
  const negativeArgs = ['--screens', 'positions', '--widths', '390', '--themes', 'light'];
  function checkRejected(dir) {
    const rejected = readPreviewFiles(dir, ['positions-390-light.png']);
    assertValueFree(rejected);
    assert.equal(rejected.counts.checkErrors, 0, 'injected case must finish capture');
    return rejected;
  }
  const checks = Object.entries(negatives).map(([negative, injection]) => async write => {
    const dir = scratch('joed-preview-negative-'); scratchDirs.push(dir);
    assert.equal(await runProxy(dir, negativeArgs, { write, injection }), 1, `expected rejection: ${negative}`);
    const rejected = checkRejected(dir);
    if (['network', 'worker', 'nestedWorker', 'redirect'].includes(negative)) { assert.ok(rejected.counts.blockedRequests > 0); assert.equal(egress, 0); }
    if (negative === 'errors') { assert.ok(rejected.counts.pageErrors > 0); assert.ok(rejected.counts.consoleErrors > 0); }
    if (negative === 'empty') assert.ok(rejected.counts.failingSections > 0);
  });
  const post = 'fetch("/joe/preview-write", { method: "POST", body: "SYNTHETIC_PRIVATE" }).catch(() => {});';
  const writeChecks = [post, negatives.worker, negatives.nestedWorker].map(injection => async write => {
    const dir = scratch('joed-preview-write-'); scratchDirs.push(dir);
    assert.equal(await runProxy(dir, ['--actor', 'joedesk-qa', ...negativeArgs], { write, injection, workerInjection: post }), 1);
    const rejected = checkRejected(dir);
    assert.equal(rejected.actor, 'joedesk-qa');
    assert.ok(rejected.counts.writeBlocked >= 1);
    assert.equal(writes, 0, 'no write may reach the proxy or board');
  });
  await runPreviewPair(proxy, actor, { negatives: [nonLoopback, ...checks, ...writeChecks] });
  assert.equal(egress, 0, 'no request may reach the foreign origin');
  assert.equal(writes, 0, 'no write may reach the proxy or board');
  console.log('synthetic actor negatives: non-loopback exit 2 with no files; page/worker/nested-worker POST blocked with exit 1: ok');
} catch (error) { failures.push(error); }
// Every started capture has joined. Independent stores can now drain
// together, even if a sibling cleanup or the original assertion failed.
const closed = await Promise.allSettled([close(external), board?.close(),
  ...scratchDirs.map(dir => discard(dir, 'synthetic preview'))]);
for (const result of closed) if (result.status === 'rejected') failures.push(result.reason);
if (failures.length === 1) throw failures[0];
if (failures.length) throw new AggregateError(failures, 'Preview checks or cleanup failed');
