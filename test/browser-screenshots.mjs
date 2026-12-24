import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configure, functionalWaits, screenshot } from '../scripts/browser/shots.mjs';

const viewport = { width: 390, height: 844, mobile: true };
const clip = { x: 14, y: 30, width: 362, height: 410, scale: 1 };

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
