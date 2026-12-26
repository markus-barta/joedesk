import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs, { mkdirSync, readdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { crc32, deflateSync } from 'node:zlib';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { pngColours } from '../scripts/browser/pixels.mjs';
import { readPreviewFiles, runPreviewPair } from '../scripts/browser/preview-pair.mjs';
// Keep the capture and paint checks on the existing test:release path.
import './preview-capture-speed.mjs';

function temporary(t) {
  const dir = scratch('joed-preview-ci-', undefined, { removeOnDiscard: true });
  t.after(() => discard(dir, 'preview CI test'));
  return dir;
}

test('preview pair starts both browsers, retaining proxy then actor diagnostics even when actor finishes first', async () => {
  const started = [], logs = [], proxy = Promise.withResolvers();
  const pair = runPreviewPair(async write => {
    started.push('proxy');
    await proxy.promise;
    write('proxy checks\n');
    write('proxy passed\n');
  }, async write => {
    started.push('actor');
    write('actor checks\n');
    write('actor passed\n');
  }, { cpus: 4, write: text => logs.push(text) });
  assert.deepEqual(started, ['proxy', 'actor']);
  proxy.resolve();
  await pair;
  assert.equal(logs.join(''), 'proxy checks\nproxy passed\nactor checks\nactor passed\n');
});

test('preview pair runs serially with fewer than four CPUs and stops on a failed proxy', async () => {
  const events = [];
  const options = { cpus: 3, write: text => events.push(text) };
  const proxy = async write => {
    events.push('proxy started');
    await Promise.resolve();
    write('proxy closed');
  };
  const actor = async write => write('actor started');
  await runPreviewPair(proxy, actor, options);
  assert.deepEqual(events, ['proxy started', 'proxy closed', 'actor started']);
  events.length = 0;
  await assert.rejects(runPreviewPair(async () => { throw new Error('proxy failed'); }, actor, options), /proxy failed/);
  assert.deepEqual(events, []);
});

test('preview pair waits for the other browser to close before propagating either failure', async () => {
  for (const failed of [0, 1]) {
    const error = new Error('capture failed');
    let closed = false, log = '';
    const captures = [0, 1].map(i => async write => {
      if (i === failed) {
        write('failed');
        throw error;
      }
      await new Promise(resolve => setImmediate(resolve));
      closed = true;
      write('closed');
    });
    await assert.rejects(runPreviewPair(...captures, { cpus: 6, write: text => { log += text; } }), e => e === error);
    assert.ok(closed);
    assert.equal(log, failed === 0 ? 'failedclosed' : 'closedfailed');
  }
});

test('preview pair reports both errors in capture order', async () => {
  const errors = [new Error('proxy failed'), new Error('actor failed')];
  const captures = errors.map(error => () => { throw error; });
  await assert.rejects(runPreviewPair(...captures, { cpus: 8, write: () => {} }), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, errors);
    return true;
  });
});

test('a failed diagnostic write preserves capture errors and still flushes the other browser', async () => {
  const capture = Error('proxy failed'), sink = Error('write failed'), logs = [];
  await assert.rejects(runPreviewPair(
    async write => { write('proxy'); throw capture; },
    async write => { write('actor'); },
    { cpus: 4, write(text) { logs.push(text); if (text === 'proxy') throw sink; } },
  ), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [capture, sink]);
    return true;
  });
  assert.deepEqual(logs, ['proxy', 'actor']);
});

test('corrupt preview summaries fail without echoing any captured values', t => {
  const dir = temporary(t);
  for (const bytes of ['{"value":"PRIVATE"', Buffer.from([0x22, 0xff, 0x22]), 'null', '[]']) {
    fs.writeFileSync(join(dir, 'summary.json'), bytes, { mode: 0o600 });
    assert.throws(() => readPreviewFiles(dir, []), { message: /^summary\.json: (invalid JSON|expected object)$/ });
  }
});

test('preview negatives fill free slots without waiting for both full captures', async () => {
  const cases = ['proxy', 'actor', 'non-loopback', 'network', 'worker', 'nested worker', 'redirect',
    'errors', 'empty', 'post', 'worker post', 'nested worker post'];
  for (const cpus of [3, 4, 6]) {
    const started = [], logs = [], proxy = Promise.withResolvers(), actor = Promise.withResolvers();
    const capture = name => async write => {
      started.push(name);
      if (name === 'proxy') await proxy.promise;
      if (name === 'actor') await actor.promise;
      write(name);
    };
    const pending = runPreviewPair(capture('proxy'), capture('actor'), {
      cpus, negatives: cases.slice(2).map(capture), write: text => logs.push(text),
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(started, cpus === 3 ? ['proxy'] : cpus === 4 ? ['proxy', 'actor'] : cases);
    assert.deepEqual(logs, []);
    proxy.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(started, cpus === 3 ? ['proxy', 'actor'] : cases);
    actor.resolve();
    await pending;
    assert.deepEqual(started, cases);
    assert.deepEqual(logs, cases);
  }
});

test('a negative failure stops new captures and joins both previews before reporting errors in order', async () => {
  const hold = Promise.withResolvers(), started = [], logs = [];
  const actor = new Error('actor failed'), negative = new Error('negative failed');
  const pending = runPreviewPair(
    async write => { await hold.promise; write('proxy closed'); },
    async write => { await hold.promise; write('actor closed'); throw actor; },
    { cpus: 8, write: text => logs.push(text), negatives: [
      async write => { started.push(1); write('first'); },
      async write => { started.push(2); write('second'); throw negative; },
      () => started.push(3),
    ] });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, [1, 2]);
  assert.deepEqual(logs, []);
  hold.resolve();
  await assert.rejects(pending, error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [actor, negative]);
    return true;
  });
  assert.deepEqual(started, [1, 2]);
  assert.deepEqual(logs, ['proxy closed', 'actor closed', 'first', 'second']);
});

describe('preview CI output preflight', { concurrency: 2 }, () => {
  const execute = promisify(execFile);
  const cli = fileURLToPath(new URL('../scripts/preview-capture-ci.mjs', import.meta.url));
  const preflight = (root, proxy, actor) => execute(process.execPath, [cli, proxy, actor], {
    timeout: 10000, env: { ...process.env, CI: 'true', TMPDIR: root, BROWSER_PATH: join(root, 'no-browser') },
  });

  test('preview CI rejects aliased outputs before either browser can write', async t => {
    const root = temporary(t), out = join(root, 'out');
    mkdirSync(out, { mode: 0o700 });
    symlinkSync('.', join(root, 'alias'));
    await assert.rejects(preflight(root, out, join(root, 'alias/out')), { code: 1, stderr: /require separate output directories/ });
    assert.deepEqual(readdirSync(out), []);
  });

  test('preview CI preflights both output directories before launching any captures', async t => {
    const root = temporary(t), out = join(root, 'proxy'), actor = join(root, 'actor');
    for (const dir of [out, actor]) mkdirSync(dir, { mode: 0o700 });
    fs.writeFileSync(join(actor, 'unexpected.png'), 'keep');
    await assert.rejects(preflight(root, out, actor), { code: 1, stderr: /require empty output directories/ });
    assert.deepEqual(readdirSync(out), []);
    assert.deepEqual(readdirSync(actor), ['unexpected.png']);
    assert.equal(fs.readFileSync(join(actor, 'unexpected.png'), 'utf8'), 'keep');
  });
});

test('preview CI reads only PNG boundaries and rejects wrong names, modes, links and damaged captures', t => {
  const dir = temporary(t);
  const name = 'desk-390-light.png', file = join(dir, name);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  fs.writeFileSync(join(dir, 'summary.json'), '{"ok":true}', { mode: 0o600 });
  fs.writeFileSync(file, png, { mode: 0o600 });
  const read = () => readPreviewFiles(dir, [name]);
  const { readSync } = fs, ino = fs.statSync(file).ino;
  let bytes = 0;
  t.mock.method(fs, 'readSync', (fd, buffer, offset, length, position) => {
    if (fs.fstatSync(fd).ino !== ino) return readSync(fd, buffer, offset, length, position);
    const n = readSync(fd, buffer, offset, Math.min(5, length), position);
    bytes += n;
    return n;
  });
  assert.deepEqual(read(), { ok: true });
  assert.equal(bytes, 16 + 12);
  assert.throws(() => readPreviewFiles(dir, ['other.png']), /missing or unexpected/);
  fs.chmodSync(file, 0o644);
  assert.throws(read, /desk-390-light.png/);
  fs.chmodSync(file, 0o600);
  for (const broken of [png.subarray(0, 8), png.subarray(0, -1), Buffer.from(png).fill(0, 0, 1), Buffer.from(png).fill(0, 12, 16)]) {
    fs.writeFileSync(file, broken);
    assert.throws(read, /short PNG|invalid PNG/);
  }
  fs.unlinkSync(file);
  symlinkSync('summary.json', file);
  assert.throws(read, { code: 'ELOOP' });
});

test('flat Paeth and Up rows preserve one changed pixel and reject invalid PNG chunks even with valid checksums', () => {
  const chunk = (kind, data) => {
    const bytes = Buffer.alloc(data.length + 12);
    bytes.writeUInt32BE(data.length);
    bytes.write(kind, 4);
    data.copy(bytes, 8);
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
    return bytes;
  };
  const header = chunk('IHDR', Buffer.from('00000002000000040802000000', 'hex'));
  const pixels = chunk('IDAT', deflateSync(Buffer.from([
    0, 10, 20, 30, 10, 20, 30,
    4, 0, 0, 0, 0, 0, 0,
    2, 0, 0, 0, 0, 0, 0,
    4, 0, 0, 0, 0, 0, 1,
  ])));
  const palette = chunk('PLTE', Buffer.from([10, 20, 30]));
  const decode = (...parts) => pngColours(Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), header,
    ...parts, chunk('IEND', Buffer.alloc(0))]));
  assert.deepEqual([...decode(palette, pixels).colours], [['rgb(10, 20, 30)', 7], ['rgb(10, 20, 31)', 1]]);
  assert.throws(() => decode(chunk('ABCD', Buffer.alloc(0)), pixels), /critical PNG/);
  assert.throws(() => decode(chunk('abce', Buffer.alloc(0)), pixels), /chunk type/);
  assert.throws(() => decode(palette, palette, pixels), /palette/);
  assert.throws(() => decode(pixels, palette), /palette/);
});
