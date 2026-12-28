import assert from 'node:assert/strict';
import fs from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { VIEWPORTS } from './shots.mjs';

// Chrome writes a 13-byte IHDR first and an empty IEND last. Check both
// boundaries without loading every compressed screenshot back into memory.
const pngStart = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');
const depthsByColour = {
  0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16],
};

function readBytes(fd, position, bytes, name) {
  for (let offset = 0; offset < bytes.length;) {
    const n = fs.readSync(fd, bytes, offset, bytes.length - offset, position + offset);
    assert.ok(n, `short PNG read: ${name}`);
    offset += n;
  }
}

function checkHeader(bytes, name) {
  const match = /^(desk|results|settings|positions)-([1-9]\d{2,3})-(?:light|dark)\.png$/.exec(name);
  assert.ok(match, 'invalid preview PNG name');
  const [, screen, requestedWidth] = match;
  assert.ok(bytes.subarray(0, pngStart.length).equals(pngStart), `invalid PNG: ${name}`);
  const [depth, colour, compression, filter, interlace] = bytes.subarray(24, 29);
  const validCrc = crc32(bytes.subarray(12, 29)) === bytes.readUInt32BE(29);
  assert.ok(validCrc && depthsByColour[colour]?.includes(depth) && compression === 0 && filter === 0 && interlace <= 1,
    `invalid PNG header: ${name}`);

  // PNG reserves the high bit of each dimension. A signed read rejects it
  // together with zero, including on the clipped positions section.
  const width = bytes.readInt32BE(16), height = bytes.readInt32BE(20);
  const error = `invalid PNG dimensions: ${name}`;
  assert.ok(width > 0 && height > 0, error);
  if (screen === 'positions') return;
  const viewport = VIEWPORTS.find(v => v.width === Number(requestedWidth));
  assert.ok(viewport && width === viewport.width && height >= viewport.height, error);
}

export function readPreviewFiles(dir, pngNames) {
  const directory = fs.lstatSync(dir);
  assert.ok(directory.isDirectory());
  assert.equal(directory.mode & 0o777, 0o700);
  const names = ['summary.json', ...pngNames];
  const files = new Set(fs.readdirSync(dir));
  assert.ok(files.size === names.length && names.every(name => files.delete(name)), 'missing or unexpected capture/profile files');
  // The synchronous reader fills both buffers completely for every image.
  const start = Buffer.alloc(33), end = Buffer.alloc(pngEnd.length);
  let summary;
  for (const name of names) {
    const fd = fs.openSync(join(dir, name), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const stat = fs.fstatSync(fd);
      assert.ok(stat.isFile(), `regular file required: ${name}`);
      assert.equal(stat.nlink, 1, `linked capture file: ${name}`);
      assert.equal(stat.mode & 0o777, 0o600, name);
      if (name === 'summary.json') {
        const bytes = fs.readFileSync(fd);
        assert.equal(bytes.length, stat.size, 'summary.json changed during capture');
        try {
          summary = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
        } catch {
          // Syntax errors can include a snippet of the captured data.
          throw new Error('summary.json: invalid JSON');
        }
        assert.ok(summary && typeof summary === 'object' && !Array.isArray(summary), 'summary.json: expected object');
      } else {
        // Even a single pixel needs a nonempty IDAT (12 bytes of framing).
        assert.ok(stat.size >= 8 + 25 + 12 + 1 + pngEnd.length, `short PNG: ${name}`);
        readBytes(fd, 0, start, name);
        checkHeader(start, name);
        readBytes(fd, stat.size - pngEnd.length, end, name);
        assert.ok(end.equals(pngEnd), `invalid PNG: ${name}`);
      }
    } finally { fs.closeSync(fd); }
  }
  return summary;
}

export function runPreviewPair(proxy, actor, { negatives = [], ...options } = {}) {
  return runPreviewCaptures([proxy, actor, ...negatives], options);
}

// As in the functional gates, reserve two logical CPUs per browser and cap
// at three. Join every started capture before fixture cleanup, even on failure.
export async function runPreviewCaptures(plan, {
  cpus = availableParallelism(),
  write = text => process.stdout.write(text),
} = {}) {
  // Check the whole plan before starting Chrome. Spreading also exposes
  // holes and keeps a caller's later edits out of the running queue.
  const captures = [...plan];
  if (typeof write !== 'function') throw new TypeError('Expected a preview diagnostic writer');
  for (const [i, capture] of captures.entries()) {
    if (typeof capture !== 'function') throw new TypeError(`Invalid preview capture at index ${i}`);
  }
  if (!Number.isSafeInteger(cpus) || cpus < 4) {
    for (const capture of captures) await capture(write);
    return;
  }

  // The two full previews take much longer than a single injected case.
  // Refill each free slot until the first failure, then drain the others.
  const limit = Math.min(3, Math.floor(cpus / 2), captures.length);
  const logs = [], failures = [];
  let next = limit;
  async function worker(first) {
    for (let i = first; i < captures.length; i = next++) {
      logs[i] = '';
      try { await captures[i](text => { logs[i] += text; }); }
      catch (error) { failures.push({ i, error }); }
      if (failures.length) return;
    }
  }
  await Promise.all(Array.from({ length: limit }, (_, i) => worker(i)));
  const errors = failures.sort((a, b) => a.i - b.i).map(f => f.error);
  // A broken log sink must not mask a capture failure or silence its peers.
  for (const log of logs) {
    try { write(log); }
    catch (error) { errors.push(error); }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'Preview capture or diagnostic failures');
}
