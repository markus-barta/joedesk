import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { pngColours } from '../scripts/browser/pixels.mjs';

function chunk(kind, data) {
  const bytes = Buffer.alloc(12 + data.length);
  bytes.writeUInt32BE(data.length);
  bytes.write(kind, 4);
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

function png(bytes, { type = 2, width = 3, height = 5, split = false } = {}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = type;
  const data = deflateSync(Buffer.from(bytes));
  const parts = split ? [data.subarray(0, 3), data.subarray(3)] : [data];
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    ...parts.map(part => chunk('IDAT', part)), chunk('IEND', Buffer.alloc(0))]);
}

// Each row permutes the same three colours. All five PNG filters, including
// wrapping differences and Paeth's left, above and upper-left predictions.
const rgb = [
  0, 250, 0, 10, 0, 255, 140, 50, 60, 70,
  1, 0, 255, 140, 50, 61, 186, 200, 196, 196,
  2, 50, 61, 186, 206, 195, 70, 0, 0, 0,
  3, 225, 226, 231, 181, 189, 251, 106, 225, 100,
  4, 6, 255, 130, 250, 1, 126, 56, 61, 0,
];
const rgba = [
  0, 250, 0, 10, 0, 0, 255, 140, 100, 50, 60, 70, 255,
  1, 0, 255, 140, 0, 50, 61, 186, 100, 200, 196, 196, 155,
  2, 50, 61, 186, 0, 206, 195, 70, 0, 0, 0, 0, 0,
  3, 225, 226, 231, 0, 181, 189, 251, 50, 106, 225, 100, 78,
  4, 6, 255, 130, 0, 250, 1, 126, 0, 56, 61, 0, 0,
];

test('RGB and RGBA preserve every colour count and first-seen order across scanlines and IDAT boundaries', () => {
  for (const split of [false, true]) for (const type of [2, 6]) {
    const bytes = png(type === 2 ? rgb : rgba, { type, split }), before = Buffer.from(bytes);
    const { width, height, colours } = pngColours(bytes);
    assert.deepEqual([width, height], [3, 5]);
    assert.deepEqual([...colours], [['rgb(250, 0, 10)', 5], ['rgb(0, 255, 140)', 5], ['rgb(50, 60, 70)', 5]]);
    assert.deepEqual(bytes, before);
  }
});

test('a single IDAT needs no compressed copy or full decoded pixel allocation', t => {
  const bytes = png(rgb);
  const concat = t.mock.method(Buffer, 'concat'), alloc = t.mock.method(Buffer, 'alloc');
  pngColours(bytes);
  assert.equal(concat.mock.callCount(), 0);
  assert.equal(alloc.mock.calls.some(c => c.arguments[0] === 3 * 3 * 5), false);
});

test('invalid screenshot data cannot decode to a false single-colour pass', () => {
  assert.throws(() => pngColours(png([5, 0, 0, 0], { width: 1, height: 1 })), /filter/);
  assert.throws(() => pngColours(png(rgb.slice(0, -1))), /scanline/);
  assert.throws(() => pngColours(png([...rgb, 0])), { code: 'ERR_BUFFER_TOO_LARGE' });
  assert.throws(() => pngColours(png(rgb).subarray(0, -12)), /incomplete/);
  assert.throws(() => pngColours(png(rgb).subarray(0, -1)), /truncated/);
});
