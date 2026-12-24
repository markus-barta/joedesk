import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { main } from '../scripts/set-deployment-pins.mjs';

const original = JSON.stringify({ schema: 'joedesk.release-contracts.v1', participants: {
  pusher: { deployment_pin: null, status: 'pending' },
} });
const pin = 'a'.repeat(40);

function fixture(t) {
  const root = scratch('joed-pin-staging-', undefined, { removeOnDiscard: true });
  t.after(() => discard(root, 'deployment pin staging test'));
  const file = join(fs.realpathSync(root), 'contracts.json');
  fs.writeFileSync(file, original);
  return file;
}

test('pin updates reject a shared manifest before creating a staging file', t => {
  const file = fixture(t);
  fs.linkSync(file, file + '.link');
  assert.throws(() => main(['--pusher', pin], file), { message: 'invalid_manifest' });
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.equal(fs.existsSync(file + '.next'), false);
});

test('pin staging detects same-size edits, changed permissions and swapped files without deleting a replacement', t => {
  const file = fixture(t);
  const module = new URL('../scripts/set-deployment-pins.mjs', import.meta.url).href;
  // Keep the fs override confined to one child. Verify each failure and its
  // cleanup before reusing the synthetic manifest for the next fault.
  const source = `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import assert from 'node:assert/strict';
    import { main } from ${JSON.stringify(module)};
    const file = process.argv[1], tmp = file + '.next', original = fs.readFileSync(file, 'utf8');
    const sync = fs.fsyncSync;
    for (const [fault, message = 'manifest_changed', replaced = false] of [
      [() => fs.writeFileSync(tmp, fs.readFileSync(tmp, 'utf8').replace('pending', 'changed'))],
      [() => fs.chmodSync(tmp, 0o777)],
      [() => fs.truncateSync(tmp, 0)],
      [() => { throw new Error('fsync_failed'); }, 'fsync_failed'],
      [() => { fs.renameSync(tmp, tmp + '.old'); fs.writeFileSync(tmp, 'foreign'); }, 'manifest_changed', true],
    ]) {
      fs.fsyncSync = fd => { sync(fd); fault(); };
      syncBuiltinESMExports();
      assert.throws(() => main(['--pusher', process.argv[2]], file), { message });
      assert.equal(fs.readFileSync(file, 'utf8'), original);
      if (replaced) assert.equal(fs.readFileSync(tmp, 'utf8'), 'foreign');
      else assert.equal(fs.existsSync(tmp), false);
    }
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', source, file, pin], { encoding: 'utf8', timeout: 5000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.equal(fs.readFileSync(file + '.next', 'utf8'), 'foreign');
});

test('pin staging leaves an interrupted writer and a malformed manifest untouched', t => {
  const file = fixture(t), tmp = file + '.next';
  fs.writeFileSync(tmp, 'in progress');
  const update = () => main(['--pusher', pin], file);
  assert.throws(update, { code: 'EEXIST' });
  assert.equal(fs.readFileSync(tmp, 'utf8'), 'in progress');
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  fs.unlinkSync(tmp);
  const invalidUtf8 = Buffer.from(original);
  invalidUtf8[invalidUtf8.indexOf('pending')] = 255;
  for (const bytes of [Buffer.from('PRIVATE_INVALID_JSON'), invalidUtf8]) {
    fs.writeFileSync(file, bytes);
    assert.throws(update, { message: 'invalid_manifest' });
    assert.deepEqual(fs.readFileSync(file), bytes);
    assert.equal(fs.existsSync(tmp), false);
  }
});
