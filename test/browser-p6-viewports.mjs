import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runP6Viewports } from '../scripts/browser/p6-viewports.mjs';

const tags = ['1440-light', '1440-dark', '390-light', '390-dark'];
const names = views => views.map(({ viewport, theme }) => `${viewport.name}-${theme}`);
const report = views => ({
  checks: names(views),
  shots: names(views).map(tag => `${tag}.png`),
  errors: [],
});

test('P6 reserves two CPUs per browser and splits only the phone themes at six CPUs', async () => {
  const desktop = [tags.slice(0, 2), 0];
  const plans = [
    [[1, 2, 3], [[tags, 0]]],
    [[4, 5], [desktop, [tags.slice(2), 2]]],
    [[6, 8, 64], [desktop, [['390-light'], 2], [['390-dark'], 3]]],
  ];
  for (const [tier, expected] of plans) for (const cpus of tier) {
    const calls = [];
    const result = await runP6Viewports((views, offset) => {
      calls.push([names(views), offset]);
      return report(views);
    }, cpus);
    assert.deepEqual(calls, expected, `cpus=${cpus}`);
    assert.deepEqual(result, {
      browsers: calls.length,
      checks: [...tags, 'no browser errors'],
      shots: tags.map(tag => `${tag}.png`),
    });
  }
});

test('P6 overlaps both phone confirmations and preserves report order when dark finishes first', async () => {
  const started = [], light = Promise.withResolvers();
  const result = runP6Viewports(async (views, offset) => {
    started.push(offset);
    if (offset === 2) await light.promise;
    return report(views);
  }, 6);
  assert.deepEqual(started, [0, 2, 3]);
  light.resolve();
  assert.deepEqual(await result, {
    browsers: 3, checks: [...tags, 'no browser errors'], shots: tags.map(tag => `${tag}.png`),
  });
});

test('P6 overlaps the browsers but writes the desktop report first even when the phone finishes first', async () => {
  const started = [], desktop = Promise.withResolvers();
  const result = runP6Viewports((views, offset) => {
    started.push(offset);
    return offset ? report(views) : desktop.promise.then(() => report(views));
  }, 4);
  assert.deepEqual(started, [0, 2]);
  desktop.resolve();
  assert.deepEqual((await result).checks, [...tags, 'no browser errors']);
  assert.deepEqual((await result).shots, tags.map(tag => `${tag}.png`));
});

test('P6 waits for sibling teardown and preserves the original failures in plan order', async () => {
  const desktop = new Error('desktop failed'), phone = new Error('phone failed');
  let closed = false;
  await assert.rejects(runP6Viewports(async (views, offset) => {
    if (!offset) throw desktop;
    await new Promise(resolve => setImmediate(resolve));
    closed = true;
    return report(views);
  }, 4), error => error === desktop);
  assert.ok(closed);
  await assert.rejects(runP6Viewports((views, offset) => {
    throw offset ? phone : desktop;
  }, 4), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [desktop, phone]);
    return true;
  });
});

test('P6 waits for both phone browsers on failure and keeps their errors in theme order', async () => {
  const light = new Error('light'), dark = new Error('dark');
  await assert.rejects(runP6Viewports(async (views, offset) => {
    if (offset === 3) throw dark;
    if (offset === 2) {
      await new Promise(resolve => setImmediate(resolve));
      throw light;
    }
    return report(views);
  }, 6), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [light, dark]);
    return true;
  });
});

test('P6 rejects browser errors from any page and duplicate screenshot names', async () => {
  for (const [cpus, failed] of [[4, 0], [4, 2], [6, 0], [6, 2], [6, 3]]) {
    await assert.rejects(runP6Viewports((views, offset) => ({
      ...report(views), errors: offset === failed ? ['page error'] : [],
    }), cpus), /no browser errors/);
  }
  await assert.rejects(runP6Viewports(views => ({
    ...report(views), shots: ['same.png'],
  }), 4), /duplicate P6 screenshot/);
});
