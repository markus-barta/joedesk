#!/usr/bin/env node
// Offline only. Diagnostics contain paths/counts, never payloads or I/O errors.
import { constants, openSync, closeSync, fchmodSync, fstatSync, readFileSync, writeFileSync, realpathSync, unlinkSync } from 'node:fs';
import { isUtf8 } from 'node:buffer';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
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

function schemaPolicies() {
  const policies = new Map(), paths = new Set();
  function visit(schema, root, path) {
    paths.add(path);
    if (schema.$ref) {
      const ref = resolveRef(schema.$ref, root, SCHEMA_FILES);
      visit(ref.schema, ref.root, path);
    }
    if (schema.type === 'string' || typeof schema.const === 'string' || schema.enum?.some(v => typeof v === 'string')) {
      const policy = identifying.get(schema) ??
        (values.has(schema) || schema.enum || typeof schema.const === 'string' ? 'keep' : 'unknown');
      policies.set(path, policy);
    }
    for (const [key, field] of Object.entries(schema.properties ?? {})) visit(field, root, `${path}.${key}`);
    if (schema.items) visit(schema.items, root, `${path}[]`);
    for (const branch of [...schema.anyOf ?? [], ...schema.allOf ?? []]) visit(branch, root, path);
  }
  visit(SCHEMAS.results, SCHEMAS.results, '$');
  return { policies, paths };
}

const { policies, paths } = schemaPolicies();
export function resultsStringPolicies() { return new Map(policies); }
const invalidContract = () => new ResultsFixtureError('invalid results contract at $', 2);
function walk(value, string, path = '$', shape = '$') {
  if (typeof value === 'string') return string(value, path, shape);
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length) throw invalidContract();
    return value.map((v, i) => walk(v, string, `${path}[${i}]`, `${shape}[]`));
  }
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, v]) =>
    [key, walk(v, string, `${path}.${key.replace(/[^a-zA-Z0-9_-]/g, '_')}`, `${shape}.${key}`)]));
  return value;
}

function validate(value) {
  // The producer emits ingress; captured board responses carry a server receipt.
  const stage = Object.hasOwn(value ?? {}, 'receivedAt') ? 'served' : 'ingress';
  let result;
  try { result = validateContract('results', value, { stage }); }
  catch { throw invalidContract(); }
  if (result.errors.some(e => e.rule === 'json' || e.rule === 'maxBytes')) throw invalidContract();
  // Unknown strings take precedence over the contract rejection so the operator
  // gets the precise unclassified path. Unknown numeric fields remain invalid.
  walk(value, (v, path, shape) => {
    if (!paths.has(shape) || policies.get(shape) === 'unknown')
      throw new ResultsFixtureError(`unclassified string at ${path}`);
    return v;
  });
  if (!result.ok) throw invalidContract();
}

export function nonIdentifyingProjection(value) {
  return walk(value, (v, path, shape) => {
    const policy = policies.get(shape);
    if (!policy || policy === 'unknown') throw new ResultsFixtureError(`unclassified string at ${path}`);
    return policy === 'keep' ? v : null;
  });
}

export function anonymizeResults(value) {
  validate(value);
  const tokens = new Map();
  let replacements = 0;
  const output = walk(value, (v, path, shape) => {
    const policy = policies.get(shape);
    if (policy === 'keep') return v;
    if (!tokens.has(policy)) tokens.set(policy, new Map());
    const group = tokens.get(policy);
    if (!group.has(v)) group.set(v, `${policy}-${group.size + 1}`);
    const token = group.get(v);
    if (v !== token) replacements++;
    return token;
  });
  validate(output);
  if (!isDeepStrictEqual(nonIdentifyingProjection(value), nonIdentifyingProjection(output)))
    throw new ResultsFixtureError('projection mismatch at $');
  return { output, replacements };
}

export function assertAlreadyAnonymous(value) {
  // A closed schema plus exact canonical tokens is stronger than attempting to
  // enumerate account masks, broker ids, personal names and host name patterns.
  const { output } = anonymizeResults(value);
  walk(value, (v, path, shape) => {
    if (policies.get(shape) !== 'keep' && !isDeepStrictEqual(v, getAtShape(output, path)))
      throw new ResultsFixtureError(`identifier at ${path}`);
    return v;
  });
  return true;
}

function getAtShape(value, path) {
  return path.slice(2).replace(/\[(\d+)\]/g, '.$1').split('.').reduce((v, key) => v?.[key], value);
}

// JSON.parse keeps only the last occurrence. A private identifier hidden
// behind a second, canonical id must never pass --check in the original file.
function checkUniqueKeys(text) {
  const objects = [];
  // Syntax is already validated. Skip complete string literals (including
  // escaped quotes) and compare decoded member names in their own objects.
  for (const [token, colon] of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}]/g)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (colon) {
      const key = JSON.parse(token.slice(0, -colon.length));
      const seen = objects.at(-1);
      if (seen.has(key)) throw new ResultsFixtureError('duplicate JSON key at $', 2);
      seen.add(key);
    }
  }
}

export function readResults(file) {
  let bytes;
  try {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile()) throw new ResultsFixtureError('input read failed at $');
      // Allow indentation of the CLI's own output while bounding raw input.
      if (stat.size > 4 * CONTRACTS.limits.results) throw invalidContract();
      bytes = readFileSync(fd);
      if (bytes.length !== stat.size) throw new ResultsFixtureError('input read failed at $');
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
  if (args.length === 2 && args[0] === '--check' && !args[1].startsWith('--')) {
    assertAlreadyAnonymous(readResults(args[1]));
    console.log('anonymous check passed at $');
    return;
  }
  if (args.length !== 2 || args.some(a => a.startsWith('--')))
    throw new ResultsFixtureError('usage: anonymize-results.mjs <in.json> <out.json> | --check <in.json>');
  const { output, replacements } = anonymizeResults(readResults(args[0]));
  let fd;
  try {
    // Refuse existing outputs, symlinks and accidental in-place sanitization.
    fd = openSync(args[1], 'wx', 0o600);
    try {
      fchmodSync(fd, 0o600);
      writeFileSync(fd, JSON.stringify(output, null, 2) + '\n');
    } finally { closeSync(fd); }
  } catch {
    if (fd !== undefined) try { unlinkSync(args[1]); } catch { /* keep diagnostics value-free */ }
    throw new ResultsFixtureError('output write failed at $');
  }
  console.log(`anonymized strings: ${replacements}`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (error) {
    console.error(error instanceof ResultsFixtureError ? error.message : 'anonymization failed at $');
    process.exitCode = error instanceof ResultsFixtureError ? error.exitCode : 1;
  }
}
