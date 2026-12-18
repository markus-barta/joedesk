import assert from 'node:assert/strict';
import { test } from 'node:test';
import { functionalWaits, screenshot } from '../scripts/browser/shots.mjs';

const viewport = { width: 390, height: 844, mobile: true };
const clip = { x: 14, y: 30, width: 362, height: 410, scale: 1 };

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
