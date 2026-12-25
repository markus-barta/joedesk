// Test-only: the colours of a screenshot region, read from the PNG Chrome
// writes (8-bit RGB or RGBA, not interlaced), to prove a region paints
// nothing but its background. No dependencies.
import { crc32, inflateSync } from 'node:zlib';

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function paeth(a, b, c) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function pngColours(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.subarray(0, 8).equals(signature)) throw new Error('invalid PNG signature');
  let pos = 8, width = 0, height = 0, depth = 0, type = 0, ended = false, dataEnded = false, palette = false;
  const idat = [];
  while (pos < buffer.length) {
    if (pos + 12 > buffer.length) throw new Error('truncated PNG chunk');
    const length = buffer.readUInt32BE(pos), kind = buffer.toString('latin1', pos + 4, pos + 8);
    if (pos + 12 + length > buffer.length) throw new Error('truncated PNG chunk');
    if (crc32(buffer.subarray(pos + 4, pos + 8 + length)) !== buffer.readUInt32BE(pos + 8 + length)) {
      throw new Error('invalid PNG chunk checksum');
    }
    if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(kind)) throw new Error('invalid PNG chunk type');
    if (pos === 8 && kind !== 'IHDR') throw new Error('invalid PNG header');
    const data = buffer.subarray(pos + 8, pos + 8 + length);
    if (kind === 'IHDR') {
      if (pos !== 8 || length !== 13 || data[10] || data[11]) throw new Error('invalid PNG header');
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9];
      if (data[12]) throw new Error('interlaced PNG');
    } else if (kind === 'PLTE') {
      if (palette || idat.length || !length || length > 768 || length % 3) throw new Error('invalid PNG palette');
      palette = true;
    } else if (kind === 'IDAT') {
      if (dataEnded) throw new Error('nonconsecutive PNG data chunks');
      idat.push(data);
    } else if (kind === 'IEND') {
      if (length || pos + 12 !== buffer.length) throw new Error('invalid PNG end');
      ended = true;
      break;
    } else {
      if (kind[0] <= 'Z') throw new Error('unsupported critical PNG chunk');
      if (idat.length) dataEnded = true;
    }
    pos += 12 + length;
  }
  if (!ended || !width || !height || !idat.length) throw new Error('incomplete PNG');
  if (depth !== 8 || ![2, 6].includes(type)) throw new Error(`unsupported PNG (bit depth ${depth}, colour type ${type})`);
  const bpp = type === 6 ? 4 : 3, stride = width * bpp, size = height * (stride + 1);
  // This probe reads a cropped control. Bound inflation even when a
  // corrupt header claims a huge but arithmetically valid scanline count.
  if (!Number.isSafeInteger(size) || size > 128 * 1024 * 1024) throw new Error('invalid PNG dimensions');
  const compressed = idat.length === 1 ? idat[0] : Buffer.concat(idat);
  const { buffer: raw, engine } = inflateSync(compressed, { maxOutputLength: size, info: true });
  if (engine.bytesWritten !== compressed.length) throw new Error('trailing PNG image data');
  if (raw.length !== size) throw new Error('invalid PNG scanline length');

  // Undo the filters in the inflated bytes. A row only needs its own
  // decoded prefix and the previous row. Leave the caller's PNG untouched.
  const counts = new Map();
  // The hidden-control check expects a single background. Count a run
  // across row boundaries, still inspecting each pixel for even one speck.
  let last, run = 0, previous = 0, zeros;
  for (let pos = 0; pos < size; pos += stride + 1) {
    const filter = raw[pos], start = pos + 1, end = start + stride;
    if (filter > 4) throw new Error(`invalid PNG filter ${filter}`);
    // A flat previous row can extend the run only after an exact byte
    // comparison. Zero deltas reproduce that row for Up and Paeth: once
    // left equals upper-left, Paeth predicts above exactly. Keep pointing
    // at the decoded bytes for the next row's filter.
    if (run >= width && (
      (filter === 0 && raw.compare(raw, previous, previous + stride, start, end) === 0) ||
      ((filter === 2 || filter === 4) && raw.compare(zeros ??= Buffer.alloc(stride), 0, stride, start, end) === 0)
    )) {
      run += width;
      continue;
    }
    // A flat Sub row stores just the first pixel and zero deltas. Restore
    // all channels for the next filter but count the row in one step.
    let flat = false;
    // Sub and Up each have one neighbour. The missing left pixel or
    // previous row is zero and needs no reconstruction.
    if (filter === 1) {
      flat = raw.compare(zeros ??= Buffer.alloc(stride), 0, stride - bpp, start + bpp, end) === 0;
      if (flat) raw.fill(raw.subarray(start, start + bpp), start + bpp, end);
      else for (let i = start + bpp; i < end; i++) raw[i] += raw[i - bpp];
    } else if (filter === 2) {
      if (pos) for (let i = start; i < end; i++) raw[i] += raw[previous + i - start];
    } else if (filter) for (let i = start; i < end; i++) {
      const left = i >= start + bpp, above = previous + i - start;
      const a = left ? raw[i - bpp] : 0, b = pos ? raw[above] : 0;
      raw[i] += filter === 3 ? (a + b) >> 1 : paeth(a, b, pos && left ? raw[above - bpp] : 0);
    }
    previous = start;
    const step = flat ? stride : bpp;
    for (let i = start; i < end; i += step) {
      const rgb = raw[i] << 16 | raw[i + 1] << 8 | raw[i + 2];
      if (last !== rgb) {
        if (run) counts.set(last, (counts.get(last) ?? 0) + run);
        last = rgb;
        run = 0;
      }
      run += flat ? width : 1;
    }
  }
  counts.set(last, (counts.get(last) ?? 0) + run);
  // Format once per distinct colour, in first-pixel order.
  const colours = new Map();
  for (const [rgb, count] of counts) colours.set(`rgb(${rgb >> 16}, ${rgb >> 8 & 255}, ${rgb & 255})`, count);
  return { width, height, colours };
}
