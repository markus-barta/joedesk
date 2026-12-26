#!/usr/bin/env node
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// Loading the migration modules and checking a snapshot can take time.
// Recheck both directory identities before handing paths to the writer.
function guardDirectory(dir, reason) {
  const directory = lstatSync(dir, { bigint: true });
  if (!directory.isDirectory() || realpathSync.native(dir) !== resolve(dir)) throw new Error(reason);
  return () => {
    const current = lstatSync(dir, { bigint: true });
    if (current.dev !== directory.dev || current.ino !== directory.ino || realpathSync.native(dir) !== resolve(dir))
      throw new Error('directory_changed');
  };
}

// Opening a named pipe for reading can block before the store reader's fstat.
// The live preflight only needs its two inputs unless this is a full backup.
function checkSource(dir, fleetOnly = false) {
  const recheck = guardDirectory(dir, 'directory_required');
  if (fleetOnly) {
    const regular = name => {
      const stat = lstatSync(join(dir, name), { throwIfNoEntry: false });
      if (stat && !stat.isFile()) throw new Error('backup_file_invalid');
      return stat;
    };
    if (!regular('backup-manifest.json')) {
      regular('fleet-config.json');
      regular('fleet-config-actions.json');
      return recheck;
    }
  }
  if (readdirSync(dir, { withFileTypes: true }).some(entry => !entry.isFile())) {
    throw new Error('backup_file_invalid');
  }
  return recheck;
}

async function readSnapshot(file, receivedAt) {
  const { validInstant } = await import('../contracts/schema-validator.mjs');
  if (!validInstant(receivedAt)) throw new Error('migration_receipt_required');
  const parent = dirname(file);
  if (realpathSync.native(parent) !== resolve(parent)) throw new Error('snapshot_file_invalid');
  const [{ CONTRACTS }, { readJson }] = await Promise.all([
    import('../contracts/index.mjs'), import('../server/storage.mjs'),
  ]);
  // The store reader bounds allocation by the actual file size and rejects
  // changes during the read. Keep the offline CLI's snapshot diagnostics.
  let snapshot;
  try { snapshot = readJson(file, CONTRACTS.limits.data); }
  catch (error) {
    if (error.message === 'storage_not_regular') throw new Error('snapshot_file_invalid');
    if (error.message === 'storage_size_limit') throw new Error('snapshot_size_limit');
    if (error.message === 'storage_changed') throw new Error('snapshot_changed');
    if (error instanceof SyntaxError) throw new Error('input_json_invalid');
    throw error;
  }
  // Catch receipt-dependent failures before migration creates the new store.
  const { acceptSnapshot } = await import('../contracts/accept.mjs');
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
  // Reject bad invocations and unsafe sources before loading the read model
  // and its schemas. Keep the offline preflight ahead of every writer.
  if (command === 'check-fleet' && args.length === 2) {
    const recheck = checkSource(offline, true);
    const { checkFleet } = await import('../release/data-migration.mjs');
    recheck();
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
    if (!Object.hasOwn(arity, command) || arity[command] !== args.length) throw new Error('usage');
    if (['backup', 'restore'].includes(command) && !['v1', 'v2'].includes(schemaOrSnapshot))
      throw new Error(command === 'backup' ? 'backup_schema_required' : 'rollback_data_incompatible');
    const recheck = checkSource(source);
    // The writer creates a new directory exclusively. Do not silently
    // redirect private output through an alias of its existing parent.
    const checkDestination = destination && guardDirectory(dirname(destination), 'destination_directory_invalid');
    const snapshot = command === 'migrate-v2' ? await readSnapshot(schemaOrSnapshot, receivedAt) : null;
    const { backupStore, restoreStore, migrateToV2, verifyBackup } = await import('../release/data-migration.mjs');
    recheck();
    checkDestination?.();
    let result;
    if (command === 'backup') {
      result = backupStore({ source, destination, boardSchema: schemaOrSnapshot });
    } else if (command === 'restore') {
      result = restoreStore({ backup: source, destination, boardSchema: schemaOrSnapshot });
    } else if (command === 'migrate-v2') {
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
