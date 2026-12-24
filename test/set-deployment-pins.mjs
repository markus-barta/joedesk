import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setDeploymentPins } from '../scripts/set-deployment-pins.mjs';

const sha = 'a'.repeat(40);
const manifest = { schema: 'joedesk.release-contracts.v1', contract_set_sha256: 'b'.repeat(64),
  participants: { pusher: { deployment_pin: null, status: 'pending' } } };
function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'offline pins #-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'release/contracts.json'), script = join(dir, 'scripts/set-deployment-pins.mjs');
  fs.cpSync(new URL('../scripts/set-deployment-pins.mjs', import.meta.url), script);
  fs.mkdirSync(join(dir, 'release'));
  fs.writeFileSync(file, JSON.stringify(manifest), { mode: 0o640 });
  function run(fault = '', success = false) {
    const preload = `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      ${fault}
      syncBuiltinESMExports();`;
    const result = spawnSync(process.execPath, ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64'),
      script, '--pusher', sha], { cwd: dir, encoding: 'utf8', timeout: 10000 });
    assert.ifError(result.error);
    assert.equal(result.status, success ? 0 : 1, result.stderr);
    assert.equal(result.stderr, success ? '' : 'pins: manifest read or update failed\n');
    if (!success) assert.equal(result.stdout, '');
    return result.stdout;
  }
  return { file, run };
}

test('pin validation rejects array coercion and damaged existing pins', () => {
  for (const args of [null, [['--pusher'], sha], ['--pusher', [sha]]])
    assert.throws(() => setDeploymentPins(manifest, args), /pin_usage/);
  const bad = structuredClone(manifest);
  bad.participants.pusher.deployment_pin = [sha];
  bad.contract_set_sha256 = [manifest.contract_set_sha256];
  assert.throws(() => setDeploymentPins(bad, ['--pusher', sha]), /pin_manifest/);
  assert.throws(() => setDeploymentPins(bad, ['--producer', sha]), /pin_manifest/);
});

test('partial writes, failed sync, interrupted updates and concurrent changes cannot overwrite the manifest', t => {
  const { file, run } = fixture(t);
  const before = fs.readFileSync(file);
  for (const fault of [
    "const write = fs.writeFileSync; fs.writeFileSync = fd => write(fd, 'partial');",
    "fs.fsyncSync = () => { throw new Error('private error'); };",
    "fs.renameSync = () => { throw new Error('rename failed'); };",
  ]) {
    run(fault);
    assert.deepEqual(fs.readFileSync(file), before);
    assert.equal(fs.existsSync(file + '.next'), false);
  }
  fs.symlinkSync(file, file + '.next');
  run();
  assert.equal(fs.readlinkSync(file + '.next'), file);
  assert.deepEqual(fs.readFileSync(file), before);
  fs.unlinkSync(file + '.next');
  run("fs.fsyncSync = () => fs.writeFileSync('release/contracts.json', 'other writer');");
  assert.equal(fs.readFileSync(file, 'utf8'), 'other writer');
  assert.equal(fs.existsSync(file + '.next'), false);
});

test('manifest updates preserve mode, skip unchanged bytes and refuse malformed UTF-8 or linked files', t => {
  const { file, run } = fixture(t);
  fs.chmodSync(file, 0o640);
  run('', true);
  const next = JSON.parse(fs.readFileSync(file));
  assert.deepEqual(next, setDeploymentPins(manifest, ['--pusher', sha]));
  assert.equal(fs.statSync(file).mode & 0o777, 0o640);
  const compact = JSON.stringify(next);
  fs.writeFileSync(file, compact);
  const inode = fs.statSync(file).ino;
  assert.match(run('', true), /unchanged/);
  assert.equal(fs.statSync(file).ino, inode);
  assert.equal(fs.readFileSync(file, 'utf8'), compact);
  const invalid = Buffer.from(JSON.stringify(manifest));
  invalid[invalid.indexOf('pending')] = 255;
  fs.writeFileSync(file, invalid);
  run();
  assert.deepEqual(fs.readFileSync(file), invalid);
  fs.renameSync(file, file + '.original');
  fs.writeFileSync(file + '.original', JSON.stringify(manifest));
  fs.symlinkSync(file + '.original', file);
  run();
  assert.equal(fs.readlinkSync(file), file + '.original');
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), manifest);
});
