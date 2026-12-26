import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { listenFixture } from '../scripts/run-server-contract.mjs';

test('fixture shutdown waits for fetch sockets to close before a port can be reused', async t => {
  const server = createServer((req, res) => res.end(req.method));
  const { base, close } = await listenFixture(server);
  t.after(close);
  const { port } = server.address();
  const connections = channel('undici:client:connected');
  let opened = 0, closed = 0;
  const observe = ({ socket }) => {
    if (socket.remotePort !== port) return;
    opened++;
    socket.once('close', () => closed++);
  };
  connections.subscribe(observe);
  t.after(() => connections.unsubscribe(observe));
  const responses = await Promise.all(['GET', 'POST'].map(async method => (await fetch(base, { method })).text()));
  assert.deepEqual(responses, ['GET', 'POST']);
  assert.ok(opened > 0);
  await Promise.all([close(), close()]);
  assert.equal(server.listening, false);
  assert.equal(closed, opened);
});

const smoke = fileURLToPath(new URL('../scripts/smoke-contracts-browser.mjs', import.meta.url));

function fixture(t) {
  const dir = scratch('joed-contract-interrupt-');
  t.after(() => discard(dir, 'browser interruption fixture'));
  const browser = join(dir, 'browser');
  async function run(signal) {
    const result = await new Promise(resolve => execFile(process.execPath, [smoke], {
      encoding: 'utf8', timeout: 15000, killSignal: 'SIGKILL',
      env: { ...process.env, CI: 'true', TMPDIR: dir, BROWSER_PATH: browser, FIXTURE_SIGNAL: signal },
    }, (error, stdout, stderr) => resolve({
      status: error?.code ?? 0, stdout, stderr,
      error: error && !Number.isInteger(error.code) ? error : null,
    })));
    assert.ifError(result.error);
    assert.equal(result.stdout, '', 'an incomplete smoke cannot report success');
    return result;
  }
  return { dir, browser, run };
}

// Each child has its own browser executable, profile and signal target.
describe('isolated browser CLI failures', { concurrency: 3 }, () => {
  test('contract browser reports a failed launch and removes its unused profile', async t => {
    const { dir, run } = fixture(t);
    const result = await run();
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /launching Chrome/);
    assert.match(result.stderr, /ENOENT/);
    assert.deepEqual(readdirSync(dir), []);
  });

  for (const [signal, status] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    test(`contract browser drains an in-flight command and removes its profile on ${signal}`, async t => {
      const { dir, browser, run } = fixture(t);
      // Signal only the CLI, after it owns a live browser. Hold the first CDP
      // request open until the CLI asks for shutdown on that same pipe.
      writeFileSync(browser, `#!/usr/bin/env node
const { Socket } = require('node:net');
const { writeFileSync } = require('node:fs');
let pending = '';
new Socket({ fd: 3 }).setEncoding('utf8').on('data', chunk => {
  const frames = (pending + chunk).split('\\0');
  pending = frames.pop();
  for (const frame of frames) {
    const { method } = JSON.parse(frame);
    if (method === 'Target.createTarget') process.kill(process.ppid, process.env.FIXTURE_SIGNAL);
    if (method === 'Browser.close') {
      writeFileSync(process.env.TMPDIR + '/closed', method);
      process.exit(0);
    }
  }
});
`, { mode: 0o700 });
      const result = await run(signal);
      assert.equal(result.status, status, result.stderr);
      assert.equal(readFileSync(join(dir, 'closed'), 'utf8'), 'Browser.close');
      assert.deepEqual(readdirSync(dir).sort(), ['browser', 'closed']);
    });
  }
});
