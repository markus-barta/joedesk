// Test-only: the colours of a screenshot region, read from the PNG Chrome
// writes (8-bit RGB or RGBA, not interlaced), to prove a region paints
// nothing but its background. No dependencies.
import { inflateSync } from 'node:zlib';

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function paeth(a, b, c) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function pngColours(buffer) {
  if (!buffer.subarray(0, 8).equals(signature)) throw new Error('invalid PNG signature');
  let pos = 8, width = 0, height = 0, depth = 0, type = 0, ended = false;
  const idat = [];
  while (pos < buffer.length) {
    const length = buffer.readUInt32BE(pos), kind = buffer.toString('ascii', pos + 4, pos + 8);
    if (pos + 12 + length > buffer.length) throw new Error('truncated PNG chunk');
    const data = buffer.subarray(pos + 8, pos + 8 + length);
    if (kind === 'IHDR') {
      if (pos !== 8 || length !== 13 || data[10] || data[11]) throw new Error('invalid PNG header');
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9];
      if (data[12]) throw new Error('interlaced PNG');
    } else if (kind === 'IDAT') idat.push(data);
    else if (kind === 'IEND') { ended = true; break; }
    pos += 12 + length;
  }
  if (!ended || !width || !height || !idat.length) throw new Error('incomplete PNG');
  if (depth !== 8 || ![2, 6].includes(type)) throw new Error(`unsupported PNG (bit depth ${depth}, colour type ${type})`);
  const bpp = type === 6 ? 4 : 3, stride = width * bpp, size = height * (stride + 1);
  const raw = inflateSync(idat.length === 1 ? idat[0] : Buffer.concat(idat), { maxOutputLength: size });
  if (raw.length !== size) throw new Error('invalid PNG scanline length');

  // Undo the filters in the inflated bytes. A row only needs its own
  // decoded prefix and the previous row. Leave the caller's PNG untouched.
  const counts = new Map();
  let up;
  for (let pos = 0; pos < size; pos += stride + 1) {
    const filter = raw[pos], row = raw.subarray(pos + 1, pos + 1 + stride);
    if (filter > 4) throw new Error(`invalid PNG filter ${filter}`);
    if (filter) for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? row[x - bpp] : 0, b = up ? up[x] : 0;
      row[x] += filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1
        : paeth(a, b, up && x >= bpp ? up[x - bpp] : 0);
    }
    for (let x = 0; x < stride; x += bpp) {
      const rgb = row[x] << 16 | row[x + 1] << 8 | row[x + 2];
      counts.set(rgb, (counts.get(rgb) ?? 0) + 1);
    }
    up = row;
  }
  // Format once per distinct colour, in first-pixel order.
  const colours = new Map();
  for (const [rgb, count] of counts) colours.set(`rgb(${rgb >> 16}, ${rgb >> 8 & 255}, ${rgb & 255})`, count);
  return { width, height, colours };
}
