// The aggregate CLI and standalone checks share the same input safeguards.
import { isUtf8 } from 'node:buffer';
import { constants, lstatSync, realpathSync } from 'node:fs';
import { access, lstat, readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const directories = new Set(['.']), listings = new Map(), verified = new Set(), sources = new Map();

export function staticCheck(check) {
  function fail(message) {
    console.error(`${check}: ${message}`);
    process.exit(1);
  }
  function parseJSON(text, label) {
    try { return JSON.parse(text); }
    catch { fail(`${label}: invalid JSON`); }
  }
  // Check parents from the repository root outwards, including parents of
  // directory listings. A regular leaf alone cannot rule out a linked tree.
  function directory(rel) {
    if (directories.has(rel)) return;
    directory(dirname(rel));
    try {
      if (!lstatSync(join(root, rel)).isDirectory()) fail(`real directory required: ${rel}`);
    } catch (error) { fail(`missing or unreadable directory: ${rel} (${error.code})`); }
    directories.add(rel);
  }
  // Keep the immediate entries so another check can reuse the same snapshot.
  async function list(rel, options) {
    directory(rel);
    const shared = options?.withFileTypes && !options.recursive && !options.encoding;
    if (shared && listings.has(rel)) return listings.get(rel);
    try {
      const entries = await readdir(join(root, rel), options);
      if (shared) {
        entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
        listings.set(rel, entries);
      }
      return entries;
    } catch (error) { fail(`cannot list ${rel} (${error.code})`); }
  }
  async function verify(files) {
    const pending = [...new Set(files)].filter(rel => !verified.has(rel));
    for (const rel of pending) directory(dirname(rel));
    const problems = await Promise.all(pending.map(async rel => {
      const file = join(root, rel);
      try {
        const stat = await lstat(file);
        if (!stat.isFile() || !stat.size) return `nonempty regular file required: ${rel}`;
        await access(file, constants.R_OK);
      } catch (error) {
        return `missing or unreadable required file: ${rel} (${error.code})`;
      }
    }));
    if (problems.some(Boolean)) fail(problems.filter(Boolean).join(', '));
    for (const rel of pending) verified.add(rel);
  }
  // Preserve the preflight barrier and input order, even when multiple
  // reads fail. Package metadata is shared by the package and fleet checks.
  async function read(files) {
    await verify(files);
    const pending = [...new Set(files)].filter(rel => !sources.has(rel));
    const results = await Promise.allSettled(pending.map(rel =>
      readFile(join(root, rel), { flag: constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK })));
    for (const [i, result] of results.entries()) {
      const rel = pending[i];
      if (result.status === 'rejected') {
        const code = result.reason?.code;
        fail(`cannot read ${rel} (${/^E[A-Z0-9_]+$/.test(code) ? code : 'EIO'})`);
      }
      if (!result.value.length) fail(`nonempty regular file required: ${rel}`);
      if (!isUtf8(result.value)) fail(`${rel}: invalid UTF-8`);
      sources.set(rel, result.value.toString('utf8'));
    }
    return files.map(rel => sources.get(rel));
  }
  return { fail, list, parseJSON, read, verify };
}

// Keep the checks in one process, in order, and stop at the first failure.
// A check imports the helpers above, so let this module finish evaluating
// before awaiting the dynamic imports.
async function runChecks() {
  for (const check of ['check-package', 'check-joe-ui', 'check-fleet-config', 'check-position-contract']) {
    // A pending promise alone cannot keep Node alive. An unfinished check
    // must not turn an early event-loop exit into a green build.
    const incomplete = () => {
      console.error(`${check}: check did not finish`);
      process.exitCode = 1;
    };
    process.once('beforeExit', incomplete);
    try { await import(`./${check}.mjs`); }
    catch (error) {
      console.error(`${check}: ${error?.message ?? 'check failed'}`);
      process.exitCode = 1;
    } finally { process.off('beforeExit', incomplete); }
    if (process.exitCode) break;
  }
}

if (import.meta.main ?? (process.argv[1] && process.argv[1] !== '-' && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) runChecks();
