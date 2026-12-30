// node --experimental-vm-modules --no-warnings scripts/check-browser-links.mjs
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// Keep the order of the independent syntax checks in check-static.mjs.
const entries = [
  'scripts/browser-p3.mjs', 'scripts/browser/signed-out-pages.mjs', 'scripts/run-results-gate.mjs',
  'scripts/browser-p4.mjs', 'scripts/browser-p5.mjs', 'scripts/preview-capture.mjs',
  'scripts/preview-capture-ci.mjs', 'scripts/browser-p6.mjs',
];
const checkout = fileURLToPath(new URL('../', import.meta.url));
const modules = new Map(), requests = new Set(), linked = [];
const utf8 = new TextDecoder('utf-8', { fatal: true });
const maxFileBytes = 2 * 1024 * 1024, maxModules = 512, maxPath = 256;
let remainingBytes = 16 * 1024 * 1024, builtins = 0;

class CheckError extends Error {
  constructor(id, reason) {
    super(reason);
    this.id = id;
  }
}

function read(id) {
  let fd;
  try {
    let parent = checkout;
    for (const part of id.split('/').slice(0, -1)) {
      parent = join(parent, part);
      if (!lstatSync(parent).isDirectory()) throw new CheckError(id, 'real directory required');
    }
    const file = join(checkout, id);
    const stat = lstatSync(file);
    if (!stat.isFile() || !stat.size) throw new CheckError(id, 'nonempty regular file required');
    if (stat.nlink !== 1) throw new CheckError(id, 'linked file');
    if (stat.size > maxFileBytes || stat.size > remainingBytes) throw new CheckError(id, 'input size limit exceeded');
    remainingBytes -= stat.size;
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const opened = fstatSync(fd);
    if (opened.dev !== stat.dev || opened.ino !== stat.ino || opened.nlink !== 1) {
      throw new CheckError(id, 'file changed');
    }
    const bytes = Buffer.alloc(stat.size + 1);
    if (readSync(fd, bytes) !== stat.size) throw new CheckError(id, 'incomplete or changed file');
    try { return utf8.decode(bytes.subarray(0, stat.size)); }
    catch { throw new CheckError(id, 'invalid UTF-8'); }
  } catch (error) {
    if (error instanceof CheckError) throw error;
    throw new CheckError(id, 'missing or unreadable file');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function nodeBuiltin(id) {
  return id.startsWith('node:') && isBuiltin(id);
}

function createModule(id) {
  const options = { identifier: id };
  // Synthetic modules only need export names during linking.
  if (nodeBuiltin(id)) {
    builtins++;
    return import(id).then(namespace => new vm.SyntheticModule(Object.keys(namespace), () => {}, options));
  }
  const source = read(id);
  if (id.endsWith('.json')) {
    try { JSON.parse(source); }
    catch { throw new CheckError(id, 'invalid JSON'); }
    return new vm.SyntheticModule(['default'], () => {}, options);
  }
  if (!vm.SourceTextModule) throw new CheckError(id, 'use --experimental-vm-modules');
  try { return new vm.SourceTextModule(source, options); }
  catch { throw new CheckError(id, 'invalid module syntax'); }
}

function getModule(id, attributes = {}) {
  // Attributes belong to each request, even when another root already linked the file.
  const count = Object.keys(attributes).length;
  if (id.endsWith('.json') ? count !== 1 || attributes.type !== 'json' : count !== 0) {
    throw new CheckError(id, 'invalid import attributes');
  }
  if (!modules.has(id)) {
    if (modules.size >= maxModules) throw new CheckError(id, 'module limit exceeded');
    modules.set(id, createModule(id));
  }
  return modules.get(id);
}

// Always return a promise. A synchronous throw can strand a previous
// request's rejection while vm.Module.link is collecting sibling imports.
async function resolveImport(specifier, { identifier }, { attributes }) {
  let id = specifier;
  if (!nodeBuiltin(specifier)) {
    if (specifier.length > maxPath || !/^\.{1,2}\/[\w./-]+\.(?:m?js|json)$/.test(specifier)) {
      throw new CheckError(identifier, 'unsupported static import');
    }
    id = posix.join(posix.dirname(identifier), specifier);
    if (id.startsWith('../') || id.length > maxPath || id.split('/').includes('node_modules')) {
      throw new CheckError(identifier, 'repository import required');
    }
  }
  requests.add(specifier);
  return getModule(id, attributes);
}

function diagnostic(root, error) {
  if (error instanceof CheckError) {
    return error.id === root ? error.message : `${error.id}: ${error.message}`;
  }
  // V8 errors can contain arbitrary source and quoted export names. Only
  // report a specifier already accepted by the resolver.
  const request = /^The requested module '([^']+)' /.exec(error?.message)?.[1];
  return requests.has(request) ? `missing or ambiguous export from ${request}` : 'module linking failed';
}

for (const root of entries) {
  try {
    const entry = getModule(root);
    if (entry.status === 'unlinked') await entry.link(resolveImport);
    if (entry.status !== 'linked') throw new CheckError(root, 'linking incomplete');
    linked.push(root);
  } catch (error) {
    console.error(`check-browser-links: ${root}: ${diagnostic(root, error)}`);
    process.exitCode = 1;
    break;
  }
}
if (linked.length === entries.length) {
  console.log(JSON.stringify({ linked, files: modules.size - builtins, builtins }));
}
