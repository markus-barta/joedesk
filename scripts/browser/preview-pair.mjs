import assert from 'node:assert/strict';
import fs from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';

// Chrome writes a 13-byte IHDR first and an empty IEND last. Check both
// boundaries without loading every compressed screenshot back into memory.
const pngStart = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');
function checkBytes(fd, position, expected, bytes, name) {
  for (let offset = 0; offset < bytes.length;) {
    const n = fs.readSync(fd, bytes, offset, bytes.length - offset, position + offset);
    assert.ok(n, `short PNG read: ${name}`);
    offset += n;
  }
  assert.ok(bytes.equals(expected), `invalid PNG: ${name}`);
}

export function readPreviewFiles(dir, pngNames) {
  const directory = fs.lstatSync(dir);
  assert.ok(directory.isDirectory());
  assert.equal(directory.mode & 0o777, 0o700);
  const names = ['summary.json', ...pngNames];
  const files = new Set(fs.readdirSync(dir));
  assert.ok(files.size === names.length && names.every(name => files.delete(name)), 'missing or unexpected capture/profile files');
  // The synchronous reader fills both buffers completely for every image.
  const start = Buffer.alloc(pngStart.length), end = Buffer.alloc(pngEnd.length);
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
        checkBytes(fd, 0, pngStart, start, name);
        checkBytes(fd, stat.size - pngEnd.length, pngEnd, end, name);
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
