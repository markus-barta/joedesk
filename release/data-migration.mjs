// Offline preparation only. Never mutates the source store or restores into
// an existing directory. OPS stops writers and selects compatible pins first.
import fs from 'node:fs';
import path from 'node:path';
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { CONTRACTS, REASONS, validateContract } from '../contracts/index.mjs';
import { acceptSnapshot } from '../contracts/accept.mjs';
import { DATA_PANELS } from '../contracts/panel-state.mjs';
import { viennaDay } from '../contracts/vienna-date.mjs';
import { createReadModel } from '../server/read-model.mjs';
import { DESKS, HISTORY_CAP, storedHistory } from '../server/history.mjs';
import { validateBoardSettings, BOARD_SETTINGS_MAX_BYTES } from '../server/board-settings.mjs';
import { CONTINUITY_CAP } from '../public/joe/history-continuity.js';
import { validStoredContinuity } from '../server/history-continuity.mjs';
import { exactEUR, validateAccountHistory, ACCOUNT_HISTORY_FORMAT, ACCOUNT_HISTORY_CAP,
  validateAccountCloses, ACCOUNT_CLOSES_FORMAT, ACCOUNT_CLOSES_CAP } from '../server/account-history.mjs';
import { validInstant } from '../contracts/schema-validator.mjs';
import { inspectFleetConfig, normalizeFleetConfig, fleetInvalid, validateFleetActions,
  appendFleetNormalizationAudit } from '../server/fleet-normalization.mjs';

const CAP = 16 * 1024 * 1024;
const DAMAGED_MAX = 64;
const SERIES_STORES = [
  ['account-history-state.json', ACCOUNT_HISTORY_FORMAT, ACCOUNT_HISTORY_CAP, validateAccountHistory],
  ['account-history.json', ACCOUNT_HISTORY_FORMAT, ACCOUNT_HISTORY_CAP, validateAccountHistory],
  ['account-closes-state.json', ACCOUNT_CLOSES_FORMAT, ACCOUNT_CLOSES_CAP, validateAccountCloses],
  ['desk-closes-state.json', 'joedesk.desk-closes-store.v1', 2 * 1024 * 1024, validateDeskCloses],
];
const FILES = {
  v1: ['data.json', 'history.json', 'fleet-config.json', 'fleet-config-actions.json'],
  v2: ['data-state.json', 'history-state.json', 'results-state.json', 'feed-rejections.json', 'fleet-receipt.json', 'fleet-config.json', 'fleet-config-actions.json',
    'board-settings.json', 'history-continuity.json', ...SERIES_STORES.flatMap(([name]) => [name, `${name}.discontinuity.json`])],
};
const knownSchema = key => typeof key === 'string' && Object.hasOwn(FILES, key);
const keysOnly = (value, names) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(key => names.includes(key));

// Mirror server.mjs's private close ledger. A missing desk is legitimate,
// but every recorded close needs its own exact value, Vienna date and basis.
function validateDeskCloses(value) {
  if (!keysOnly(value, ['schema', 'timeZone', 'days']) || value.schema !== 'inspr.joe.desk-closes.v1' ||
      value.timeZone !== 'Europe/Vienna' || !Array.isArray(value.days) || value.days.length > 2196) throw new Error('contract_invalid');
  let previous;
  for (const day of value.days) {
    if (!keysOnly(day, ['date', 'desks']) || !keysOnly(day.desks, DESKS) || !Object.keys(day.desks).length ||
        (previous && day.date <= previous)) throw new Error('contract_invalid');
    for (const close of Object.values(day.desks)) {
      if (!keysOnly(close, ['equityClose', 'observedAt', 'basis']) || !exactEUR(close.equityClose) ||
          !validInstant(close.observedAt) || viennaDay(close.observedAt) !== day.date ||
          typeof close.basis !== 'string' || close.basis.length > 512) throw new Error('contract_invalid');
      let parts;
      try { parts = JSON.parse(close.basis); } catch { throw new Error('contract_invalid'); }
      if (!Array.isArray(parts) || parts.length !== 3 || !parts.every(p => p === null || typeof p === 'string')) throw new Error('contract_invalid');
    }
    previous = day.date;
  }
}
function damagedCopy(name) {
  if (typeof name !== 'string') return false;
  const series = /^([a-z-]+\.json)\.damaged-(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)(?:-[1-9][0-9]*)?$/.exec(name);
  if (series?.[0] === name && SERIES_STORES.some(([store]) => store === series[1]) && validInstant(series[2])) return true;
  const continuity = /^history-continuity\.json\.damaged-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.exec(name);
  return continuity?.[0] === name;
}
// Failed atomic writes are evidence, never replacement state. Match one
// exact retry name per known v2 store; share the damaged-copy budget.
const evidenceCopy = name => damagedCopy(name) ||
  (typeof name === 'string' && name.endsWith('.next') && FILES.v2.includes(name.slice(0, -5)));
function allowedFiles(boardSchema, names) {
  const allowed = FILES[boardSchema];
  return allowed && names.length <= allowed.length + (boardSchema === 'v2' ? DAMAGED_MAX : 0) &&
    names.filter(evidenceCopy).length <= DAMAGED_MAX &&
    names.every(name => allowed.includes(name) || (boardSchema === 'v2' && evidenceCopy(name)));
}
// account-store's validMarker is private. Check its persisted three-field shape
// with the shared instant validator and the exact names its writer generates.
function checkMarker(marker, store) {
  if (!marker || Object.keys(marker).length !== 3 || !validInstant(marker.at) ||
      marker.reason !== 'contract_invalid' || !damagedCopy(marker.preservedAs) ||
      !marker.preservedAs.startsWith(`${store}.damaged-${marker.at}`)) throw new Error('backup_schema_mismatch');
}
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function parseJson(bytes) {
  if (!isUtf8(bytes)) throw new SyntaxError('invalid_utf8');
  return JSON.parse(bytes);
}
function read(file) {
  const cap = path.basename(file) === 'history-state.json' ? HISTORY_CAP : CAP;
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > cap) throw new Error('backup_file_invalid');
    const bytes = fs.readFileSync(fd);
    if (bytes.length !== stat.size) throw new Error('backup_file_invalid');
    return bytes;
  } finally { fs.closeSync(fd); }
}
function directory(dir) {
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('directory_required');
  return fs.realpathSync.native(dir);
}
function separateDestination(source, destination) {
  // Resolve the existing parent too: an ancestor symlink must not put a new
  // backup/stage inside the very store or backup it promises to preserve.
  const actual = path.join(fs.realpathSync.native(path.dirname(destination)), path.basename(destination));
  const relative = path.relative(source, actual);
  if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) throw new Error('destination_overlaps_source');
  return actual;
}
function createDestination(dir, populate) {
  // Keep the exclusive create outside cleanup. Never remove an existing path.
  fs.mkdirSync(dir, { mode: 0o700 });
  try {
    const result = populate();
    const fd = fs.openSync(dir, 'r');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    return result;
  } catch (error) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}
function write(dir, name, bytes) {
  const fd = fs.openSync(path.join(dir, name), 'wx', 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function checkFeed(kind, stored) {
  const feed = stored?.feed;
  if (stored?.format !== `joedesk.${kind}-store.v2` || !validateContract(kind, feed?.value).ok ||
      !validInstant(feed.generatedAdvancedAt) || feed.generatedAdvancedAt > feed.value.receivedAt) throw new Error('backup_schema_mismatch');
}

function checkData(stored) {
  checkFeed('data', stored);
  const { cells, gatewayProgress } = stored;
  // The read model also accepts pre-cash snapshots with the original panels.
  const legacy = !Object.hasOwn(stored.feed.value.brokerAccount ?? {}, 'cash') && !Object.hasOwn(cells ?? {}, 'paperCash');
  const panels = legacy ? DATA_PANELS.filter(name => name !== 'paperCash') : DATA_PANELS;
  if (!keysOnly(cells, panels) || panels.some(name => {
    const cell = cells[name];
    return !cell || !Object.hasOwn(cell, 'value') || !Object.hasOwn(cell, 'valueReceivedAt') ||
      (cell.value != null && (!validInstant(cell.valueReceivedAt) || cell.valueReceivedAt > stored.feed.value.receivedAt));
  }) || (gatewayProgress && (!validInstant(gatewayProgress.checkedAt) || !validInstant(gatewayProgress.advancedAt) ||
      !Number.isFinite(gatewayProgress.initialAgeMs) || gatewayProgress.initialAgeMs < 0))) throw new Error('backup_schema_mismatch');
}

function checkStoreSchema(boardSchema, files) {
  const dataName = boardSchema === 'v1' ? 'data.json' : 'data-state.json';
  if (!files[dataName]) throw new Error('backup_snapshot_required');
  const boundedJson = (name, cap) => {
    if (files[name].length > cap) throw new Error('backup_schema_mismatch');
    return parseJson(files[name]);
  };
  if (boardSchema === 'v1') {
    if (parseJson(files[dataName])?.schema !== 'inspr.joe.household.v1') throw new Error('backup_schema_mismatch');
    if (files['history.json'] && parseJson(files['history.json'])?.schema !== 'inspr.joe.household.history.v1') throw new Error('backup_schema_mismatch');
    return;
  }
  checkData(boundedJson(dataName, 2 * 1024 * 1024));
  if (files['results-state.json']) checkFeed('results', boundedJson('results-state.json', CONTRACTS.limits.results + 4096));
  if (files['feed-rejections.json']) {
    const reasons = boundedJson('feed-rejections.json', 16384);
    if (!keysOnly(reasons, ['data', 'results', 'history']) || Object.values(reasons).some(r => !REASONS.includes(r))) throw new Error('backup_schema_mismatch');
  }
  if (files['fleet-receipt.json']) {
    const receipt = boundedJson('fleet-receipt.json', CONTRACTS.limits['fleet-config'] + 4096);
    if (!validInstant(receipt?.receivedAt) || !validateContract('fleet-config', receipt.value).ok) throw new Error('backup_schema_mismatch');
  }
  if (files['board-settings.json'] && validateBoardSettings(boundedJson('board-settings.json', BOARD_SETTINGS_MAX_BYTES))) throw new Error('backup_schema_mismatch');
  if (files['history-continuity.json'] && !validStoredContinuity(boundedJson('history-continuity.json', CONTINUITY_CAP))) throw new Error('backup_schema_mismatch');
  const present = name => files[name] || files[`${name}.discontinuity.json`];
  if (present('account-history.json') && present('account-history-state.json')) throw new Error('backup_schema_mismatch');
  for (const [name, format, cap, validate] of SERIES_STORES) {
    let embedded;
    if (files[name]) {
      const stored = boundedJson(name, cap);
      if (stored?.format !== format || !keysOnly(stored, ['format', 'value', 'discontinuity'])) throw new Error('backup_schema_mismatch');
      validate(stored.value);
      embedded = stored.discontinuity;
      if (embedded !== undefined) checkMarker(embedded, name);
    }
    const journal = `${name}.discontinuity.json`;
    if (files[journal]) {
      const marker = boundedJson(journal, 4096);
      checkMarker(marker, name);
      if (embedded && embedded.preservedAs !== marker.preservedAs) throw new Error('backup_schema_mismatch');
    }
  }
}

function checkHistory(bytes) {
  // Use the startup validator, including the measured envelope, page
  // boundaries and strict ordering of multi-page v3 history.
  const history = parseJson(bytes);
  try { storedHistory(history); } catch { throw new Error('backup_schema_mismatch'); }
  return history.format;
}

function readPayloads(source, boardSchema, entries, verify = false) {
  const payloads = {};
  let total = 0;
  for (const entry of entries) {
    const { name } = entry;
    const bytes = read(path.join(source, name));
    if (verify && (bytes.length !== entry.size || digest(bytes) !== entry.sha256)) throw new Error('backup_digest_mismatch');
    payloads[name] = bytes;
    // Only validated v3 History has its own 32 MiB budget. Existing v2
    // stores and all evidence (including .next) retain the original caps.
    if (name === 'history-state.json' && checkHistory(bytes) === 'joedesk.history-store.v3') continue;
    if (bytes.length > CAP) throw new Error('backup_file_invalid');
    total += bytes.length;
    if (total > 2 * CAP) throw new Error('backup_size_limit');
  }
  checkStoreSchema(boardSchema, payloads);
  return payloads;
}

export function backupStore({ source, destination, boardSchema }) {
  source = directory(source);
  destination = separateDestination(source, destination);
  if (!knownSchema(boardSchema)) throw new Error('backup_schema_required');
  const names = fs.readdirSync(source).sort();
  if (!names.length || !allowedFiles(boardSchema, names)) throw new Error('backup_unexpected_file');
  const payloads = readPayloads(source, boardSchema, names.map(name => ({ name })));
  return createDestination(destination, () => {
    const files = names.map(name => {
      const bytes = payloads[name];
      write(destination, name, bytes);
      return { name, size: bytes.length, sha256: digest(bytes) };
    });
    const manifest = { schema: 'joedesk.data-backup.v1', boardSchema, files };
    write(destination, 'backup-manifest.json', JSON.stringify(manifest, null, 2) + '\n');
    return manifest;
  });
}

// Restore and migration consume exactly the bytes whose digests we checked.
function readBackup(backup) {
  const manifest = parseJson(read(path.join(backup, 'backup-manifest.json')));
  if (manifest?.schema !== 'joedesk.data-backup.v1' || !knownSchema(manifest.boardSchema) ||
      !Array.isArray(manifest.files) || !manifest.files.length ||
      new Set(manifest.files.map(f => f?.name)).size !== manifest.files.length ||
      !allowedFiles(manifest.boardSchema, manifest.files.map(f => f?.name))) throw new Error('backup_manifest_invalid');
  const expected = ['backup-manifest.json', ...manifest.files.map(f => f.name)].sort();
  if (JSON.stringify(fs.readdirSync(backup).sort()) !== JSON.stringify(expected)) throw new Error('backup_closure_mismatch');
  return { manifest, payloads: readPayloads(backup, manifest.boardSchema, manifest.files, true) };
}

export function verifyBackup(backup) {
  return readBackup(directory(backup)).manifest;
}

export function restoreStore({ backup, destination, boardSchema }) {
  backup = directory(backup);
  const { manifest, payloads } = readBackup(backup);
  destination = separateDestination(backup, destination);
  if (boardSchema !== manifest.boardSchema) throw new Error('rollback_data_incompatible');
  return createDestination(destination, () => {
    for (const f of manifest.files) write(destination, f.name, payloads[f.name]);
    return { boardSchema, files: manifest.files.length };
  });
}

function parseFleet(bytes) {
  try { return parseJson(bytes); }
  catch { throw fleetInvalid([{ path: '$', rule: 'json' }]); }
}

function parseFleetActions(bytes) {
  let log;
  try { log = parseJson(bytes); }
  catch { throw new Error('migration_fleet_actions_invalid'); }
  validateFleetActions(log);
  return log;
}

// Live-store preflight is deliberately read-only and needs no offline opt-in.
// A backup still has to pass its complete existing integrity checks.
export function checkFleet(source) {
  source = directory(source);
  let payloads;
  if (fs.lstatSync(path.join(source, 'backup-manifest.json'), { throwIfNoEntry: false })) {
    const backup = readBackup(source);
    if (backup.manifest.boardSchema !== 'v1') throw new Error('migration_requires_v1_backup');
    payloads = backup.payloads;
  }
  const bytes = payloads ? payloads['fleet-config.json'] : read(path.join(source, 'fleet-config.json'));
  if (!bytes) throw new Error('migration_fleet_required');
  let config, result;
  try { config = parseFleet(bytes); result = inspectFleetConfig(config); }
  catch (error) { result = { ok: false, added: [], errors: error.detail }; }
  let actionsOk = true;
  try {
    let log = { schema: 'inspr.joe.fleet-config.actions.v1', entries: [] };
    try {
      const actions = payloads ? payloads['fleet-config-actions.json'] : read(path.join(source, 'fleet-config-actions.json'));
      if (actions) log = parseFleetActions(actions);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (result.ok && result.added.length) {
      // Exercise the migration's exact normalization/audit validation in memory.
      // Reusing the stored receipt here does not write or freshen any evidence.
      const normalized = normalizeFleetConfig(config, config.updatedAt);
      appendFleetNormalizationAudit(log, config, normalized.value, normalized.value.updatedAt);
    }
  } catch { actionsOk = false; }
  return { ok: result.ok && actionsOk, added: result.added, errors: result.errors, actionsOk };
}

export function migrateToV2({ backup, destination, snapshot, receivedAt }) {
  backup = directory(backup);
  const { manifest, payloads } = readBackup(backup);
  destination = separateDestination(backup, destination);
  if (manifest.boardSchema !== 'v1') throw new Error('migration_requires_v1_backup');
  if (!validInstant(receivedAt)) throw new Error('migration_receipt_required');
  const accepted = acceptSnapshot('data', snapshot, null, receivedAt);
  if (accepted.status !== 200 || !validateContract('data', accepted.value).ok) throw new Error('migration_requires_valid_v2_producer');

  let fleetBytes = payloads['fleet-config.json'], actions = payloads['fleet-config-actions.json'];
  const log = actions ? parseFleetActions(actions) : { schema: 'inspr.joe.fleet-config.actions.v1', entries: [] };
  let fleet;
  if (fleetBytes) {
    const original = parseFleet(fleetBytes);
    const normalized = normalizeFleetConfig(original, receivedAt);
    fleet = normalized.value;
    if (normalized.added.length) {
      // Only a new revision changes the original config and audit bytes.
      fleetBytes = JSON.stringify(fleet, null, 2) + '\n';
      actions = JSON.stringify(appendFleetNormalizationAudit(log, original, fleet, receivedAt), null, 2) + '\n';
    }
  }
  return createDestination(destination, () => {
    // Legacy money, history and receipt ages cannot be proven under v2.
    // Leave those bytes in the verified v1 backup.
    if (fleet) write(destination, 'fleet-config.json', fleetBytes);
    if (actions) write(destination, 'fleet-config-actions.json', actions);
    const options = { dataDir: destination, clock: () => receivedAt };
    const model = createReadModel(options);
    if (fleet && !model.observeFleet(fleet).ok) throw new Error('migration_fleet_failed');
    const result = model.accept(snapshot);
    const account = model.accountHistory();
    if (!result.ok || result.historyReason || account.reason ||
        (result.accountClosesReason && result.accountClosesReason !== 'feed_not_received')) throw new Error('migration_acceptance_failed');
    const restarted = createReadModel(options);
    const feeds = restarted.feeds();
    if (feeds.data.reason || feeds.data.value.seq !== snapshot.seq || feeds.history.reason ||
        feeds.history.value.points[0]?.t !== snapshot.generatedAt || (fleet && feeds['fleet-config'].reason) ||
        !isDeepStrictEqual(restarted.accountHistory(), account)) throw new Error('migration_restart_failed');
    return { schema: CONTRACTS.contracts.data, seq: snapshot.seq, legacyHistory: 'preserved-in-v1-backup-only' };
  });
}
