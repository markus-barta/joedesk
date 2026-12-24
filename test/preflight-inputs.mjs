import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkAdoption, validateAdoption } from '../scripts/check-adoption.mjs';

function temporary(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'joed-preflight-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('bad preparation arguments and sources fail before loading any store or contract code', t => {
  const dir = temporary(t), cli = join(dir, 'prepare-data.mjs');
  fs.copyFileSync(new URL('../scripts/prepare-data.mjs', import.meta.url), cli);
  for (const [args, reason] of [
    [['verify', dir], 'offline_writers_must_be_stopped'],
    [['constructor', '--offline', dir], 'usage'],
    [['check-fleet', cli], 'directory_required'],
    [['backup', '--offline', dir, join(dir, 'out'), 'unknown'], 'backup_schema_required'],
  ]) {
    const run = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
    assert.equal(run.stderr, 'Data preparation failed: ' + reason + '\n');
  }
  assert.deepEqual(fs.readdirSync(dir), ['prepare-data.mjs']);
});

test('aggregate UI checks read shared package sources exactly once', () => {
  const preload = `
    import io from 'node:fs/promises';
    import { syncBuiltinESMExports } from 'node:module';
    const read = io.readFile, seen = new Set();
    io.readFile = (file, ...args) => {
      if (typeof file === 'string' && /public\\/joe\\/(?:app\\.js|index\\.html)$/.test(file)) {
        if (seen.has(file)) throw Error('repeated UI read');
        seen.add(file);
      }
      return read(file, ...args);
    };
    syncBuiltinESMExports();
    process.on('exit', () => { if (seen.size !== 2) process.exitCode = 1; });
  `;
  const run = spawnSync(process.execPath, ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64'),
    'scripts/check-static.mjs'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /"terms":/);
});

test('standalone UI checks reject linked or malformed sources and inherited term names', t => {
  const root = temporary(t), cli = join(root, 'scripts/check-joe-ui.mjs'), board = join(root, 'public/joe');
  fs.cpSync(new URL('../scripts/check-joe-ui.mjs', import.meta.url), cli);
  fs.cpSync(new URL('../public/joe/', import.meta.url), board, { recursive: true });
  const file = join(board, 'probe.js');
  const fails = pattern => {
    const run = spawnSync(process.execPath, [cli], { encoding: 'utf8', timeout: 5000 });
    assert.equal(run.status, 1);
    assert.match(run.stderr, pattern);
  };
  fs.symlinkSync('host.js', file);
  fails(/probe.js: regular file required/);
  fs.unlinkSync(file);
  fs.writeFileSync(file, Buffer.from([255]));
  fails(/probe.js: invalid UTF-8/);
  fs.writeFileSync(file, "term('constructor')");
  fails(/term "constructor" has no explanation/);
});

test('adoption rejects a sparse decision list and a dangling Git marker cannot bypass source verification', t => {
  const root = temporary(t), dir = join(root, 'adoption');
  const at = '2026-10-19T16:00:00Z';
  const record = {
    schema: 'joedesk.adoption.v1', version: 'test', version_scheme: 'test', release_channel: 'test', release_sequence: 1,
    source: { commit: 'a'.repeat(40), tree: 'b'.repeat(40) }, contract_set_sha256: 'c'.repeat(64),
    release_set_sha256: 'd'.repeat(64), image_digest: 'sha256:' + 'e'.repeat(64), validation_run_id: '1',
    decisions: ['d4509143-261d-4bd4-8de0-439fe0d80b2b'],
    deployment: { deployed_at: at, operator_ticket: 'OPS-1', rollback_reference: 'test' },
    live_checks: Object.fromEntries(['joed_live_check', 'ops_t76_live', 'smoke_release', 'spoof_check']
      .map(key => [key, { status: 'pass', checked_at: at }])),
    markus_ui_look: { status: 'confirmed', checked_at: at }, adopted_at: at,
  };
  assert.throws(() => validateAdoption({ ...record, decisions: Array(1) }), /adoption_decisions_invalid/);
  fs.mkdirSync(dir);
  fs.writeFileSync(join(dir, 'test.json'), JSON.stringify(record));
  const check = () => checkAdoption({ root, active: record, reservation: record, contractSet: record.contract_set_sha256 });
  assert.deepEqual(check(), record);
  fs.symlinkSync('absent', join(root, '.git'));
  assert.throws(check, /adoption_source_commit_invalid/);
});
