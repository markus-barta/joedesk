#!/usr/bin/env node
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, openSync, readSync,
  realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isUtf8 } from 'node:buffer';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const validPin = value => typeof value === 'string' && /^[a-fA-F0-9]{40}$/.test(value);
const validContractSet = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const names = { '--producer': 'producer', '--pusher': 'pusher', '--executor': 'executor' };
const MAX_BYTES = 16 * 1024 * 1024;

// Bound the read by the size we inspected. A short read need not be EOF.
function readExact(fd, size, reason) {
  const bytes = Buffer.allocUnsafe(size);
  for (let offset = 0; offset < size;) {
    const n = readSync(fd, bytes, offset, size - offset, offset);
    if (!n) throw new Error(reason);
    offset += n;
  }
  return bytes;
}

function parsePins(args) {
  const pins = new Map();
  const usage = 'pin_usage: expected at least one of --producer <sha40>, --pusher <sha40>, --executor <sha40>; each pin must be a 40-hex nixcfg commit';
  if (!Array.isArray(args) || !args.length || args.length % 2 || !args.every(arg => typeof arg === 'string')) throw new Error(usage);
  for (let i = 0; i < args.length; i += 2) {
    const name = Object.hasOwn(names, args[i]) ? names[args[i]] : null, sha = args[i + 1];
    if (!name || pins.has(name) || !validPin(sha)) throw new Error(usage);
    pins.set(name, sha);
  }
  return pins;
}

export function setDeploymentPins(manifest, args) {
  const pins = parsePins(args);
  return preparePins(structuredClone(manifest), pins).output;
}

// Mutate only a private copy or the CLI's freshly parsed document.
function preparePins(manifest, pins) {
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (manifest?.schema !== 'joedesk.release-contracts.v1' || !object(manifest.participants))
    throw new Error('pin_manifest: expected release-contracts.v1 with participants');
  if (Object.hasOwn(manifest, 'contract_set_sha256') && !validContractSet(manifest.contract_set_sha256))
    throw new Error('pin_manifest: invalid contract_set_sha256');
  // Rewriting the whole file must not carry a damaged sibling pin forward.
  for (const name of Object.values(names)) {
    if (!Object.hasOwn(manifest.participants, name)) continue;
    const participant = manifest.participants[name];
    if (!object(participant) || !Object.hasOwn(participant, 'deployment_pin') ||
        (participant.deployment_pin !== null && !validPin(participant.deployment_pin)))
      throw new Error(`pin_manifest: missing or invalid participants.${name}`);
    if (Object.hasOwn(participant, 'required_contract_set_sha256') &&
        (!validContractSet(manifest.contract_set_sha256) || participant.required_contract_set_sha256 !== manifest.contract_set_sha256))
      throw new Error(`pin_manifest: participants.${name}.required_contract_set_sha256 must match the active contract set`);
  }
  let changed = false;
  for (const [name, deployment_pin] of pins) {
    // The release validator permits an additional participant. Only the Results
    // producer is introduced here; existing participants must never be invented.
    if (name === 'producer' && !Object.hasOwn(manifest.participants, name)) {
      if (!validContractSet(manifest.contract_set_sha256))
        throw new Error('pin_manifest: producer requires the active contract_set_sha256');
      manifest.participants.producer = {
        required_contract_set_sha256: manifest.contract_set_sha256,
        required_data_schema: 'inspr.joe.household.results.v2',
        deployment_pin: null,
        status: 'Amy JOED-20 real producer rehearsal/sign-off required',
      };
    }
    if (!Object.hasOwn(manifest.participants, name))
      throw new Error(`pin_manifest: missing or invalid participants.${name}`);
    if (manifest.participants[name].deployment_pin !== deployment_pin) changed = true;
    manifest.participants[name].deployment_pin = deployment_pin;
  }
  return { output: manifest, changed };
}

export function main(args, file = new URL('../release/contracts.json', import.meta.url)) {
  const pins = parsePins(args);
  if (file instanceof URL) file = fileURLToPath(file);
  const dir = dirname(file);
  if (realpathSync.native(dir) !== resolve(dir)) throw new Error('invalid_directory');
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let original, manifest;
  try {
    original = fstatSync(fd, { bigint: true });
    if (!original.isFile() || original.nlink !== 1n || original.size > MAX_BYTES) throw new Error('invalid_manifest');
    const bytes = readExact(fd, Number(original.size), 'invalid_manifest');
    if (!isUtf8(bytes)) throw new Error('invalid_manifest');
    try { manifest = JSON.parse(bytes.toString('utf8')); }
    catch { throw new Error('invalid_manifest'); }
  } finally { closeSync(fd); }
  const { output, changed } = preparePins(manifest, pins);
  const stat = path => lstatSync(path, { bigint: true, throwIfNoEntry: false });
  const same = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino;
  function unchanged() {
    const current = stat(file);
    if (!same(original, current) || original.ctimeNs !== current.ctimeNs || original.size !== current.size)
      throw new Error('manifest_changed');
  }
  unchanged();
  if (!changed) {
    console.log('deployment pins unchanged');
    return;
  }
  // Never truncate the active manifest. Refuse an interrupted or concurrent
  // update, and preserve the original file permissions on replacement.
  const body = Buffer.from(JSON.stringify(output, null, 2) + '\n'), tmp = file + '.next';
  if (body.length > MAX_BYTES) throw new Error('invalid_manifest');
  let staged;
  try { staged = openSync(tmp, 'wx+', 0o600); }
  catch (error) {
    if (error.code === 'EEXIST') throw Object.assign(new Error('pin_manifest: staging file already exists, check for an interrupted or concurrent update'), { code: 'EEXIST' });
    throw error;
  }
  let owned, verified;
  try {
    try {
      owned = fstatSync(staged, { bigint: true });
      writeFileSync(staged, body);
      fchmodSync(staged, Number(original.mode & 0o777n));
      fsyncSync(staged);
      // Check the bytes through our own descriptor. A size check alone
      // cannot detect a same-length change to a staged pin.
      verified = fstatSync(staged, { bigint: true });
      if (verified.size !== BigInt(body.length) || (verified.mode & 0o7777n) !== (original.mode & 0o777n) ||
          !readExact(staged, body.length, 'manifest_changed').equals(body))
        throw new Error('manifest_changed');
    } finally { closeSync(staged); }
    const ready = stat(tmp);
    if (!same(owned, ready) || ready.nlink !== 1n || ready.size !== verified.size || ready.ctimeNs !== verified.ctimeNs)
      throw new Error('manifest_changed');
    unchanged();
    renameSync(tmp, file);
  } catch (error) {
    if (same(owned, stat(tmp))) unlinkSync(tmp);
    throw error;
  }
  console.log('deployment pins updated; next release closure must be prepared');
}

if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); }
  catch (error) {
    const reason = /^pin_(usage|manifest):/.test(error.message) ? error.message :
      error.message === 'manifest_changed' ? 'manifest or staged update changed, refusing replacement' :
      error.message === 'invalid_manifest' ? 'invalid manifest file or JSON' : 'manifest read or update failed';
    console.error(`pins: ${reason}`);
    process.exitCode = 1;
  }
}
