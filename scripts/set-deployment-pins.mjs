#!/usr/bin/env node
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, readSync,
  realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isUtf8 } from 'node:buffer';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const validPin = value => typeof value === 'string' && /^[a-fA-F0-9]{40}$/.test(value);

export function setDeploymentPins(manifest, args) {
  return preparePins(manifest, args).output;
}

function preparePins(manifest, args) {
  const names = { '--producer': 'producer', '--pusher': 'pusher', '--executor': 'executor' };
  const pins = new Map();
  const usage = 'pin_usage: expected at least one of --producer <sha40>, --pusher <sha40>, --executor <sha40>; each pin must be a 40-hex nixcfg commit';
  if (!Array.isArray(args) || !args.length || args.length % 2 || !args.every(arg => typeof arg === 'string')) throw new Error(usage);
  for (let i = 0; i < args.length; i += 2) {
    const name = Object.hasOwn(names, args[i]) ? names[args[i]] : null, sha = args[i + 1];
    if (!name || pins.has(name) || !validPin(sha)) throw new Error(usage);
    pins.set(name, sha);
  }
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (manifest?.schema !== 'joedesk.release-contracts.v1' || !object(manifest.participants))
    throw new Error('pin_manifest: expected release-contracts.v1 with participants');
  const output = structuredClone(manifest);
  let changed = false;
  for (const [name, deployment_pin] of pins) {
    // The release validator permits an additional participant. Only the Results
    // producer is introduced here; existing participants must never be invented.
    if (name === 'producer' && !Object.hasOwn(output.participants, name)) {
      if (typeof output.contract_set_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(output.contract_set_sha256))
        throw new Error('pin_manifest: producer requires the active contract_set_sha256');
      output.participants.producer = {
        required_contract_set_sha256: output.contract_set_sha256,
        required_data_schema: 'inspr.joe.household.results.v2',
        deployment_pin: null,
        status: 'Amy JOED-20 real producer rehearsal/sign-off required',
      };
    }
    if (!Object.hasOwn(output.participants, name) || !object(output.participants[name]) ||
        !Object.hasOwn(output.participants[name], 'deployment_pin') ||
        (output.participants[name].deployment_pin !== null && !validPin(output.participants[name].deployment_pin)))
      throw new Error(`pin_manifest: missing or invalid participants.${name}`);
    if (output.participants[name].deployment_pin !== deployment_pin) changed = true;
    output.participants[name].deployment_pin = deployment_pin;
  }
  return { output, changed };
}

export function main(args, file = new URL('../release/contracts.json', import.meta.url)) {
  if (file instanceof URL) file = fileURLToPath(file);
  const dir = dirname(file);
  if (realpathSync.native(dir) !== resolve(dir)) throw new Error('invalid_directory');
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let original, manifest;
  try {
    original = fstatSync(fd, { bigint: true });
    if (!original.isFile() || original.nlink !== 1n) throw new Error('invalid_manifest');
    const bytes = readFileSync(fd);
    if (BigInt(bytes.length) !== original.size || !isUtf8(bytes)) throw new Error('invalid_manifest');
    manifest = JSON.parse(bytes.toString('utf8'));
  } finally { closeSync(fd); }
  const { output, changed } = preparePins(manifest, args);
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
  const staged = openSync(tmp, 'wx+', 0o600);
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
      const actual = Buffer.alloc(body.length);
      if (verified.size !== BigInt(body.length) || (verified.mode & 0o7777n) !== (original.mode & 0o777n) ||
          readSync(staged, actual, 0, actual.length, 0) !== actual.length || !actual.equals(body))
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

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (error) {
    console.error(`pins: ${/^pin_(usage|manifest):/.test(error.message) ? error.message : 'manifest read or update failed'}`);
    process.exitCode = 1;
  }
}
