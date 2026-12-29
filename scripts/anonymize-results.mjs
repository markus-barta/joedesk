#!/usr/bin/env node
// Offline only. Diagnostics contain paths/counts, never payloads or I/O errors.
import { constants, openSync, closeSync, fchmodSync, fstatSync, fsyncSync, linkSync, lstatSync,
  readSync, writeFileSync, realpathSync, unlinkSync } from 'node:fs';
import { isUtf8 } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, types } from 'node:util';
import { CONTRACTS, SCHEMAS, SCHEMA_FILES, validateContract } from '../contracts/index.mjs';
import { resolveRef } from '../contracts/schema-validator.mjs';

export class ResultsFixtureError extends Error {
  constructor(message, exitCode = 1) { super(message); this.exitCode = exitCode; }
}

const common = SCHEMA_FILES['common.schema.json'].$defs;
const trade = SCHEMAS.results.properties.trades.items.properties;
// Every free-form schema string needs an explicit decision. New strings do not
// silently become safe when a producer vendors a later contract revision.
const identifying = new Map([
  [trade.id, 'rt-anon'], [trade.company, 'company'],
  [trade.fx.properties.source, 'source'], [common.fx.properties.source, 'source'],
]);
const values = new Set([
  common.date, common.instant, common.decimal, common.money.properties.currency,
  common.fx.properties.base, common.fx.properties.rate,
  trade.symbol, trade.fx.properties.base, trade.fx.properties.rate,
]);

const fieldSuffix = key => `.${key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

function schemaPolicies() {
  const policies = new Map(), paths = new Map();
  function visit(schema, root, path) {
    // References and branches can contribute different fields at the same path.
    if (!paths.has(path)) paths.set(path, { fields: new Map(), item: null });
    const steps = paths.get(path);
    if (schema.$ref) {
      const ref = resolveRef(schema.$ref, root, SCHEMA_FILES);
      visit(ref.schema, ref.root, path);
    }
    if (schema.type === 'string' || typeof schema.const === 'string' || schema.enum?.some(v => typeof v === 'string')) {
      const policy = identifying.get(schema) ??
        (values.has(schema) || schema.enum || typeof schema.const === 'string' ? 'keep' : 'unknown');
      policies.set(path, policy);
    }
    for (const [key, field] of Object.entries(schema.properties ?? {})) {
      const shape = `${path}.${key}`;
      steps.fields.set(key, { shape, suffix: fieldSuffix(key) });
      visit(field, root, shape);
    }
    if (schema.items) {
      steps.item = { shape: `${path}[]` };
      visit(schema.items, root, steps.item.shape);
    }
    for (const branch of [...schema.anyOf ?? [], ...schema.allOf ?? []]) visit(branch, root, path);
  }
  visit(SCHEMAS.results, SCHEMAS.results, '$');
  return { policies, paths };
}

const { policies, paths } = schemaPolicies();
export function resultsStringPolicies() { return new Map(policies); }
const invalidContract = () => new ResultsFixtureError('invalid results contract at $', 2);
function walk(value, string, path = '$', shape = '$', ancestors = new Set()) {
  if (typeof value === 'string') return string(value, path, shape);
  if (value === null || typeof value === 'boolean' || Number.isFinite(value)) return value;
  if (typeof value !== 'object' || types.isProxy(value)) throw invalidContract();
  // Programmatic callers can supply fields that JSON would silently drop.
  // Reject hidden identifiers, accessors and holes. No Results path
  // approaches this depth, even in a full record.
  if (ancestors.size >= 64 || ancestors.has(value)) throw invalidContract();
  ancestors.add(value);
  const array = Array.isArray(value), prototype = Object.getPrototypeOf(value);
  if (prototype !== (array ? Array.prototype : Object.prototype) && prototype !== null) throw invalidContract();
  const keys = Reflect.ownKeys(value);
  if (array && (keys.pop() !== 'length' || keys.length !== value.length)) throw invalidContract();
  const output = array ? [] : {}, steps = paths.get(shape);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i], field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || key === '__proto__' || !field?.enumerable || !Object.hasOwn(field, 'value') ||
        (array && key !== String(i))) throw invalidContract();
    // Only reuse schema steps. Keep indexes and unfamiliar keys local to this walk.
    const step = array ? steps?.item : steps?.fields.get(key);
    const next = array ? `${path}[${i}]` : path + (step?.suffix ?? fieldSuffix(key));
    const childShape = step?.shape ?? (array ? `${shape}[]` : `${shape}.${key}`);
    const child = walk(field.value, string, next, childShape, ancestors);
    output[key] = child;
  }
  ancestors.delete(value);
  return output;
}

function validate(value, unknown) {
  // The producer emits ingress; captured board responses carry a server receipt.
  const stage = Object.hasOwn(value ?? {}, 'receivedAt') ? 'served' : 'ingress';
  let result;
  try { result = validateContract('results', value, { stage }); }
  catch { throw invalidContract(); }
  if (result.ok) return;
  if (result.errors.some(e => e.rule === 'json' || e.rule === 'maxBytes')) throw invalidContract();
  // Keep the precise diagnostic for an unknown field, while a string
  // in a known numeric field is an ordinary contract error.
  if (unknown) throw new ResultsFixtureError(`unclassified string at ${unknown}`);
  throw invalidContract();
}

export function nonIdentifyingProjection(value) {
  return walk(value, (v, path, shape) => {
    const policy = policies.get(shape);
    if (!policy || policy === 'unknown') throw new ResultsFixtureError(`unclassified string at ${path}`);
    return policy === 'keep' ? v : null;
  });
}

function transform(value, checkOnly) {
  const tokens = new Map();
  let replacements = 0, firstIdentifier, unclassified, unknown;
  // Inspect descriptors before the validator serializes the original.
  // A getter or toJSON method must never run during either operation.
  const output = walk(value, (v, path, shape) => {
    const policy = policies.get(shape);
    if (!policy || policy === 'unknown') {
      unclassified ??= path;
      if (!paths.has(shape) || policy === 'unknown') unknown ??= path;
      return v;
    }
    if (policy === 'keep') return v;
    if (!tokens.has(policy)) tokens.set(policy, new Map());
    const group = tokens.get(policy);
    if (!group.has(v)) group.set(v, `${policy}-${group.size + 1}`);
    const token = group.get(v);
    if (v !== token) { replacements++; firstIdentifier ??= path; }
    return token;
  });
  validate(value, unknown);
  if (unclassified) throw new ResultsFixtureError(`unclassified string at ${unclassified}`);
  if (replacements) validate(output);
  // Canonical inputs (in particular every passing --check) can compare all
  // fields directly, without allocating two additional redacted copies.
  const preserved = replacements === 0 ? isDeepStrictEqual(value, output) :
    isDeepStrictEqual(nonIdentifyingProjection(value), nonIdentifyingProjection(output));
  if (!preserved)
    throw new ResultsFixtureError('projection mismatch at $');
  if (checkOnly && firstIdentifier) throw new ResultsFixtureError(`identifier at ${firstIdentifier}`);
  return { output, replacements };
}

export function anonymizeResults(value) {
  return transform(value, false);
}

export function assertAlreadyAnonymous(value) {
  // A closed schema plus exact canonical tokens is stronger than attempting to
  // enumerate account masks, broker ids, personal names and host name patterns.
  transform(value, true);
  return true;
}

// JSON.parse keeps only the last occurrence. A private identifier hidden
// behind a second, canonical id must never pass --check in the original file.
function checkUniqueKeys(text) {
  const objects = [], boundary = /["\\]/g;
  // JSON.parse already checked syntax. Scan once without a regexp stack
  // proportional to the longest string, and decode only escaped keys.
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') {
      if (objects.length >= 64) throw invalidContract();
      objects.push(new Set());
    }
    else if (text[i] === '}') objects.pop();
    else if (text[i] === '"') {
      const start = i;
      let escaped = false;
      boundary.lastIndex = i + 1;
      while (boundary.test(text)) {
        i = boundary.lastIndex - 1;
        if (text[i] === '"') break;
        escaped = true;
        boundary.lastIndex++; // skip the escaped character
      }
      let next = i + 1;
      while (text.charCodeAt(next) <= 32) next++;
      if (text[next] !== ':') continue;
      const key = escaped ? JSON.parse(text.slice(start, i + 1)) : text.slice(start + 1, i);
      const seen = objects.at(-1);
      if (seen.has(key)) throw new ResultsFixtureError('duplicate JSON key at $', 2);
      seen.add(key);
    }
  }
}

export function readResults(file) {
  let bytes;
  try {
    if (file instanceof URL) file = fileURLToPath(file);
    if (realpathSync.native(dirname(file)) !== resolve(dirname(file))) throw new ResultsFixtureError('input read failed at $');
    const before = lstatSync(file, { bigint: true });
    if (!before.isFile()) throw new ResultsFixtureError('input read failed at $');
    const unchanged = stat => stat.dev === before.dev && stat.ino === before.ino &&
      stat.size === before.size && stat.ctimeNs === before.ctimeNs && stat.mtimeNs === before.mtimeNs;
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd, { bigint: true });
      if (!unchanged(stat)) throw new ResultsFixtureError('input read failed at $');
      // Allow indentation of the CLI's own output while bounding raw input.
      if (stat.size > 4 * CONTRACTS.limits.results) throw invalidContract();
      bytes = Buffer.allocUnsafe(Number(stat.size));
      for (let offset = 0; offset < bytes.length;) {
        const n = readSync(fd, bytes, offset, bytes.length - offset, offset);
        if (!n) throw new ResultsFixtureError('input read failed at $');
        offset += n;
      }
      // The descriptor may still be readable after the input path was
      // replaced. Never certify a different file under the same name.
      if (!unchanged(fstatSync(fd, { bigint: true })) || !unchanged(lstatSync(file, { bigint: true })))
        throw new ResultsFixtureError('input read failed at $');
    } finally { closeSync(fd); }
  } catch (error) {
    if (error instanceof ResultsFixtureError) throw error;
    throw new ResultsFixtureError('input read failed at $');
  }
  if (!isUtf8(bytes)) throw new ResultsFixtureError('invalid JSON at $', 2);
  const text = bytes.toString('utf8');
  let value;
  try { value = JSON.parse(text); }
  catch { throw new ResultsFixtureError('invalid JSON at $', 2); }
  checkUniqueKeys(text);
  return value;
}

export function main(args) {
  const check = args[0] === '--check';
  if (args.length !== 2 || args.some(arg => !arg.trim()) || args[1].startsWith('--') || (!check && args[0].startsWith('--')))
    throw new ResultsFixtureError('usage: anonymize-results.mjs <in.json> <out.json> | --check <in.json>');
  if (check) {
    assertAlreadyAnonymous(readResults(args[1]));
    console.log('anonymous check passed at $');
    return;
  }
  const { output, replacements } = anonymizeResults(readResults(args[0]));
  try {
    // Publish only the complete private file. A hard link, unlike rename,
    // also refuses a destination created while the output was being synced.
    const dir = dirname(args[1]);
    if (realpathSync.native(dir) !== resolve(dir)) throw new Error();
    const tmp = join(dir, `.anonymize-${randomUUID()}`);
    const body = JSON.stringify(output, null, 2) + '\n';
    const fd = openSync(tmp, 'wx', 0o600);
    let owned;
    const ours = stat => owned && stat?.dev === owned.dev && stat.ino === owned.ino;
    try {
      try {
        owned = fstatSync(fd, { bigint: true });
        fchmodSync(fd, 0o600);
        writeFileSync(fd, body);
        owned = fstatSync(fd, { bigint: true });
        fsyncSync(fd);
      } catch (error) {
        // A transient failure of the first stat still leaves an open
        // descriptor from which cleanup can establish ownership.
        try { owned ??= fstatSync(fd, { bigint: true }); } catch { /* Leave an unproven entry alone. */ }
        throw error;
      } finally { closeSync(fd); }
      const ready = lstatSync(tmp, { bigint: true });
      if (!ours(ready) || ready.ctimeNs !== owned.ctimeNs || ready.mtimeNs !== owned.mtimeNs || ready.nlink !== 1n ||
          (ready.mode & 0o777n) !== 0o600n || ready.size !== BigInt(Buffer.byteLength(body))) throw new Error();
      linkSync(tmp, args[1]);
    } finally {
      if (ours(lstatSync(tmp, { bigint: true, throwIfNoEntry: false }))) unlinkSync(tmp);
    }
  } catch {
    throw new ResultsFixtureError('output write failed at $');
  }
  console.log(`anonymized strings: ${replacements}`);
}

if (import.meta.main ?? (process.argv[1] && process.argv[1] !== '-' && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); }
  catch (error) {
    console.error(error instanceof ResultsFixtureError ? error.message : 'anonymization failed at $');
    process.exitCode = error instanceof ResultsFixtureError ? error.exitCode : 1;
  }
}
