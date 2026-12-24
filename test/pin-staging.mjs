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
  const root = scratch('joed-pin-staging-');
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
  for (const [fault, replaced] of [
    ["fs.writeFileSync(tmp, fs.readFileSync(tmp, 'utf8').replace('pending', 'changed'))", false],
    ['fs.chmodSync(tmp, 0o777)', false],
    ["fs.renameSync(tmp, tmp + '.old'); fs.writeFileSync(tmp, 'foreign')", true],
  ]) {
    // Confine the injected filesystem fault to a child with a synthetic manifest.
    const source = `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      import assert from 'node:assert/strict';
      import { main } from ${JSON.stringify(module)};
      const file = process.argv[1], tmp = file + '.next';
      const sync = fs.fsyncSync;
      fs.fsyncSync = fd => { sync(fd); ${fault}; };
      syncBuiltinESMExports();
      assert.throws(() => main(['--pusher', process.argv[2]], file), { message: 'manifest_changed' });
    `;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', source, file, pin], { encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
    if (replaced) assert.equal(fs.readFileSync(file + '.next', 'utf8'), 'foreign');
    else assert.equal(fs.existsSync(file + '.next'), false);
  }
});
