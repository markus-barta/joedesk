import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { checkAdoption, validateAdoption } from '../scripts/check-adoption.mjs';

function temporary(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'joed-preflight-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const exec = promisify(execFile);
const script = name => fileURLToPath(new URL('../scripts/' + name + '.mjs', import.meta.url));
const rejected = (cli, args, reason) => assert.rejects(
  exec(process.execPath, [cli, ...args], { timeout: 5000 }),
  { code: 1, stdout: '', stderr: 'Data preparation failed: ' + reason + '\n' },
);

// Drain every child before changing or removing the shared read-only fixture,
// including when an assertion fails.
async function rejectCases(cli, cases) {
  for (let i = 0; i < cases.length; i += 3) {
    const results = await Promise.allSettled(cases.slice(i, i + 3).map(([args, reason]) => rejected(cli, args, reason)));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }
}

describe('Input preflight', { concurrency: 4 }, () => {
  test('bad preparation arguments and sources fail before loading any store or contract code', async t => {
    const dir = temporary(t), cli = join(dir, 'prepare-data.mjs');
    fs.copyFileSync(script('prepare-data'), cli);
    await rejectCases(cli, [
      [['verify', dir], 'offline_writers_must_be_stopped'],
      [['constructor', '--offline', dir], 'usage'],
      [['check-fleet', cli], 'directory_required'],
      [['backup', '--offline', dir, join(dir, 'out'), 'unknown'], 'backup_schema_required'],
      [['restore', '--offline', dir, join(dir, 'out'), 'constructor'], 'rollback_data_incompatible'],
      [['migrate-v2', '--offline', dir, '  ', cli, 'private'], 'usage'],
      [['verify', '--offline', dir, 'extra'], 'usage'],
      [['__proto__', '--offline', dir], 'usage'],
      [['backup', '--offline', dir, join(dir, 'out'), 'v1 '], 'backup_schema_required'],
    ]);
    assert.deepEqual(fs.readdirSync(dir), ['prepare-data.mjs']);
  });

  test('preflight rejects source aliases and non-regular live or backup inputs before importing store code', async t => {
    const dir = temporary(t), cli = join(dir, 'prepare-data.mjs'), source = join(dir, 'store');
    fs.copyFileSync(script('prepare-data'), cli);
    fs.mkdirSync(source);
    fs.symlinkSync(source, join(dir, 'alias'));
    fs.symlinkSync(cli, join(source, 'fleet-config-actions.json'));
    await rejectCases(cli, [
      [['check-fleet', join(dir, 'alias') + '/.'], 'directory_required'],
      [['check-fleet', source], 'backup_file_invalid'],
      [['verify', '--offline', source], 'backup_file_invalid'],
    ]);
    fs.mkdirSync(join(source, 'backup-manifest.json'));
    await rejected(cli, ['check-fleet', source], 'backup_file_invalid');
    assert.deepEqual(fs.readdirSync(source).sort(), ['backup-manifest.json', 'fleet-config-actions.json']);
    fs.unlinkSync(join(source, 'fleet-config-actions.json'));
    await rejected(cli, ['check-fleet', source], 'backup_file_invalid');
    assert.deepEqual(fs.readdirSync(source), ['backup-manifest.json']);
  });

  test('aggregate UI checks read shared package sources exactly once', async () => {
    const shared = ['package.json', 'public/joe/app.js', 'public/joe/index.html']
      .map(path => fileURLToPath(new URL('../' + path, import.meta.url)));
    const preload = `
      import io from 'node:fs/promises';
      import { syncBuiltinESMExports } from 'node:module';
      const read = io.readFile, seen = new Set(), shared = new Set(${JSON.stringify(shared)});
      io.readFile = (file, ...args) => {
        if (shared.has(file)) {
          if (seen.has(file)) throw Error('repeated UI read');
          seen.add(file);
        }
        return read(file, ...args);
      };
      syncBuiltinESMExports();
      process.on('exit', () => { if (seen.size !== shared.size) process.exitCode = 1; });
    `;
    const run = await exec(process.execPath, ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64'),
      script('check-static')], { timeout: 10000 });
    assert.equal(run.stderr, '');
    assert.match(run.stdout, /"terms":/);
  });

  test('standalone UI checks reject linked or malformed sources and inherited term names', async t => {
    const root = temporary(t), cli = join(root, 'scripts/check-joe-ui.mjs'), board = join(root, 'public/joe');
    fs.cpSync(script('check-joe-ui'), cli);
    fs.cpSync(new URL('../public/joe/', import.meta.url), board, { recursive: true });
    const file = join(board, 'probe.js');
    const fails = pattern => assert.rejects(exec(process.execPath, [cli], { timeout: 5000 }),
      { code: 1, stderr: pattern, stdout: '' });
    fs.symlinkSync('host.js', file);
    await fails(/probe.js: regular file required/);
    fs.unlinkSync(file);
    fs.writeFileSync(file, Buffer.from([255]));
    await fails(/probe.js: invalid UTF-8/);
    fs.writeFileSync(file, "term('constructor')");
    await fails(/term "constructor" has no explanation/);
    fs.renameSync(board, board + '-actual');
    fs.symlinkSync(board + '-actual', board);
    await fails(/public\/joe: real directory required/);
  });

  test('an invalid migration receipt fails before opening a missing private snapshot', async t => {
    const dir = temporary(t);
    await rejectCases(script('prepare-data'), ['2026-02-29T12:00:00.000Z', '2024-02-29T24:00:00.000Z',
      '2024-02-29T23:59:59.999'].map(receipt => [
      ['migrate-v2', '--offline', dir, join(dir, 'out'), join(dir, 'private'), receipt], 'migration_receipt_required',
    ]));
    assert.deepEqual(fs.readdirSync(dir), []);
  });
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
