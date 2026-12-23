import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { runPreviewPair } from '../scripts/browser/preview-pair.mjs';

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

test('preview CI rejects aliased outputs before either browser can write', t => {
  const root = scratch('joed-preview-alias-');
  t.after(() => discard(root, 'preview output alias test'));
  const out = join(root, 'out');
  mkdirSync(out, { mode: 0o700 });
  symlinkSync('.', join(root, 'alias'));
  const cli = fileURLToPath(new URL('../scripts/preview-capture-ci.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, out, join(root, 'alias/out')], {
    encoding: 'utf8', env: { ...process.env, CI: 'true', BROWSER_PATH: join(root, 'no-browser') },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /require separate output directories/);
  assert.deepEqual(readdirSync(out), []);
});
