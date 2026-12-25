import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { pngColours } from '../scripts/browser/pixels.mjs';
import { configure, functionalWaits, screenshot } from '../scripts/browser/shots.mjs';

const viewport = { width: 390, height: 844, mobile: true };
const clip = { x: 14, y: 30, width: 362, height: 410, scale: 1 };

test('a tall capture restores the original metrics during decoding and joins both errors', async () => {
  const original = { ...viewport }, events = [], restore = Promise.withResolvers();
  const failure = Error('restore failed');
  const page = {
    evaluate: source => source.includes('scrollHeight') ? 1500 : undefined,
    s(method, params) {
      if (method === 'Page.captureScreenshot') {
        Object.assign(original, { height: 600, width: 900, mobile: false });
        return { get data() { events.push('decode'); return 'AB=='; } };
      }
      assert.equal(method, 'Emulation.setDeviceMetricsOverride');
      events.push(params);
      if (params.height === viewport.height) return restore.promise;
    },
  };
  functionalWaits(page);
  const pending = assert.rejects(screenshot(page, original), error => {
    assert.ok(error instanceof AggregateError);
    assert.match(error.errors[0].message, /Invalid screenshot encoding/);
    assert.equal(error.errors[1], failure);
    return true;
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, [{ ...viewport, height: 1500, deviceScaleFactor: 1 },
    { ...viewport, deviceScaleFactor: 1 }, 'decode']);
  restore.reject(failure);
  await pending;
});

test('flat Sub rows preserve the neighbour for Up, including a one-pixel difference', () => {
  function chunk(name, data) {
    const bytes = Buffer.alloc(data.length + 12);
    bytes.writeUInt32BE(data.length);
    bytes.write(name, 4);
    data.copy(bytes, 8);
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
    return bytes;
  }
  const png = width => {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width);
    header.writeUInt32BE(3, 4);
    header.set([8, 2], 8);
    return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
      chunk('IDAT', deflateSync(Buffer.from([
        1, 21, 22, 23, 0, 0, 0, 0, 0, 0,
        2, 0, 0, 0, 0, 0, 0, 0, 0, 1,
        1, 21, 22, 23, 0, 0, 0, 0, 0, 1,
      ]))), chunk('IEND', Buffer.alloc(0))]);
  };
  assert.deepEqual([...pngColours(png(3)).colours], [['rgb(21, 22, 23)', 7], ['rgb(21, 22, 24)', 2]]);
  assert.throws(() => pngColours(png(100_000_000)), /invalid PNG dimensions/);
});

test('malformed viewport and document metrics cannot resize or capture a different screen', async () => {
  const page = { s: assert.fail };
  for (const fields of [{ width: 0 }, { width: '390' }, { height: NaN }, { height: 844.5 }, { mobile: 1 }]) {
    await assert.rejects(configure(page, { ...viewport, ...fields }, 'dark'), /Invalid viewport/);
  }
  for (const scale of [0, NaN, Infinity]) await assert.rejects(configure(page, viewport, 'dark', { scale }), /Invalid viewport/);
  for (const height of [0, null, NaN, Infinity, -1]) {
    await assert.rejects(screenshot({ ...page, evaluate: () => height }, viewport), /document height/);
  }
});

test('an empty functional capture restores even a short viewport and retains both failures', async () => {
  const heights = [], restore = Error('restore failed');
  const page = {
    evaluate: source => source.includes('scrollHeight') ? viewport.height : undefined,
    s(method, params) {
      if (method === 'Page.captureScreenshot') return { data: '' };
      heights.push(params.height);
      if (heights.length === 2) throw restore;
    },
  };
  functionalWaits(page);
  await assert.rejects(screenshot(page, viewport), error => {
    assert.ok(error instanceof AggregateError);
    assert.match(error.errors[0].message, /Empty screenshot/);
    assert.equal(error.errors[1], restore);
    return true;
  });
  assert.deepEqual(heights, [844, 844]);
});

for (const selector of [null, '#panel']) {
  test(`only functional ${selector ? 'section' : 'full-page'} captures use the fast PNG encoder`, async () => {
    const captures = [], heights = [];
    const page = {
      evaluate(source) {
        if (source.includes('scrollHeight')) return 1700;
        if (source.includes('getBoundingClientRect')) return clip;
      },
      s(method, params) {
        if (method === 'Emulation.setDeviceMetricsOverride') {
          heights.push(params.height);
          return;
        }
        assert.equal(method, 'Page.captureScreenshot');
        captures.push(params);
        return { data: 'AQID' };
      },
    };
    const capture = () => screenshot(page, viewport, undefined, { selector });
    await capture();
    functionalWaits(page);
    assert.deepEqual(await capture(), Buffer.from([1, 2, 3]));
    functionalWaits(page, false);
    await capture();
    const normal = { format: 'png', captureBeyondViewport: Boolean(selector), ...(selector ? { clip } : {}) };
    assert.deepEqual(captures, [normal, { ...normal, optimizeForSpeed: true }, normal]);
    assert.deepEqual(heights, selector ? [] : [1700, 844, 1700, 844, 1700, 844]);
  });
}
