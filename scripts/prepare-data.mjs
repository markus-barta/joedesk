#!/usr/bin/env node
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { CONTRACTS } from '../contracts/index.mjs';
import { acceptSnapshot } from '../contracts/accept.mjs';
import { validInstant } from '../contracts/schema-validator.mjs';
import { backupStore, restoreStore, migrateToV2, verifyBackup, checkFleet } from '../release/data-migration.mjs';

// Opening a named pipe for reading can block before the store reader's fstat.
// The live preflight only needs its two inputs unless this is a full backup.
function checkSource(dir, fleetOnly = false) {
  if (!lstatSync(dir).isDirectory()) throw new Error('directory_required');
  const stat = name => lstatSync(join(dir, name), { throwIfNoEntry: false });
  if (fleetOnly) {
    const manifest = stat('backup-manifest.json');
    if (!manifest) {
      if (['fleet-config.json', 'fleet-config-actions.json'].some(name => stat(name)?.isFIFO())) throw new Error('backup_file_invalid');
      return;
    }
    if (!manifest.isFile()) throw new Error('backup_file_invalid');
  }
  if (readdirSync(dir, { withFileTypes: true }).some(entry => entry.isFIFO())) {
    throw new Error('backup_file_invalid');
  }
}

function readSnapshot(file, receivedAt) {
  const limit = CONTRACTS.limits.data;
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let snapshot;
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error('snapshot_file_invalid');
    if (stat.size > limit) throw new Error('snapshot_size_limit');
    // Bound the actual read too, even if the file grows after fstat.
    const bytes = Buffer.allocUnsafe(limit + 1);
    let size = 0;
    for (let n; (n = readSync(fd, bytes, size, bytes.length - size)) > 0;) {
      size += n;
      if (size > limit) throw new Error('snapshot_size_limit');
    }
    try { snapshot = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, size))); }
    catch { throw new Error('input_json_invalid'); }
  } finally { closeSync(fd); }
  // Catch receipt-dependent failures before migration creates the new store.
  if (!validInstant(receivedAt)) throw new Error('migration_receipt_required');
  const result = acceptSnapshot('data', snapshot, null, receivedAt);
  if (result.status !== 200) throw new Error(result.reason === 'clock_ahead' ? 'migration_acceptance_failed' : 'migration_requires_valid_v2_producer');
  return snapshot;
}

// Explicit offline opt-in and paths. No production defaults, switches or deletes.
const args = process.argv.slice(2);
const [command, offline, source, destination, schemaOrSnapshot, receivedAt] = args;
const errorList = errors => errors.map(({ path, rule }) => `${path}/${rule}`).join(', ');
try {
  if (args.some(arg => !arg.trim())) throw new Error('usage');
  if (command === 'check-fleet' && args.length === 2) {
    checkSource(offline, true);
    const result = checkFleet(offline);
    if (result.errors.length) {
      console.log(`fleet invalid: ${errorList(result.errors)}`);
    } else if (result.added.length) console.log(`fleet normalizable (keep: ${result.added.map(symbol => '+' + symbol).join(' ')})`);
    else console.log('fleet ok');
    console.log(result.actionsOk ? 'actions ok' : 'actions invalid');
    if (!result.ok) process.exitCode = 1;
  } else {
    if (offline !== '--offline') throw new Error('offline_writers_must_be_stopped');
    const arity = { backup: 5, restore: 5, 'migrate-v2': 6, verify: 3 };
    if (arity[command] !== args.length) throw new Error('usage');
    checkSource(source);
    let result;
    if (command === 'backup') {
      if (!['v1', 'v2'].includes(schemaOrSnapshot)) throw new Error('backup_schema_required');
      result = backupStore({ source, destination, boardSchema: schemaOrSnapshot });
    } else if (command === 'restore') {
      result = restoreStore({ backup: source, destination, boardSchema: schemaOrSnapshot });
    } else if (command === 'migrate-v2') {
      const snapshot = readSnapshot(schemaOrSnapshot, receivedAt);
      result = migrateToV2({ backup: source, destination, snapshot, receivedAt });
    } else {
      result = { boardSchema: verifyBackup(source).boardSchema, verified: true };
    }
    // Never print payloads, values, actor, filesystem paths or credentials.
    console.log(JSON.stringify(result));
  }
} catch (error) {
  // Raw JSON/OS exception messages can contain private bytes and paths. Only
  // application codes, fixed OS codes and validator path/rule pairs may escape.
  const code = /^[a-z][a-z0-9_]*$/.test(error.message) ? error.message
    : error instanceof SyntaxError ? 'input_json_invalid'
    : /^[A-Z][A-Z0-9_]*$/.test(error.code) ? error.code : 'data_preparation_failed';
  const detail = code === 'migration_fleet_invalid' ? `: ${errorList(error.detail)}` : '';
  console.error(`Data preparation failed: ${code}${detail}`);
  process.exitCode = 1;
}
