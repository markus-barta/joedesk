import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const check = 'scripts/check-browser-links.mjs';
const entries = [
  'scripts/browser-p3.mjs', 'scripts/browser/signed-out-pages.mjs', 'scripts/run-results-gate.mjs',
  'scripts/browser-p4.mjs', 'scripts/browser-p5.mjs', 'scripts/preview-capture.mjs',
  'scripts/preview-capture-ci.mjs', 'scripts/browser-p6.mjs',
];

function run(cwd, failure) {
  const args = ['--experimental-vm-modules', '--no-warnings', check];
  const result = spawnSync(process.execPath, args, {
    cwd, encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 4096,
  });
  assert.ifError(result.error);
  assert.equal(result.status, failure ? 1 : 0, `node ${args.join(' ')}\n${result.stderr}`);
  assert.equal(result.stderr, failure ? `check-browser-links: ${failure}\n` : '');
  if (failure) return assert.equal(result.stdout, '');
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.linked, entries);
  return report;
}

test('browser entry links check all eight repository roots in order', () => {
  const { files, builtins } = run(root);
  assert.ok(files > entries.length && builtins > 0);
});

// Only the first test traverses the repository. Exercise the same CLI on tiny graphs.
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'joe-browser-links-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'scripts/browser'), { recursive: true });
  copyFileSync(join(root, check), join(dir, check));
  const write = (file, source) => writeFileSync(join(dir, file), source);
  for (const entry of entries) write(entry, 'export {};');
  return { dir, write };
}

test('browser entry links share aliases, re-exports, cycles and JSON without execution', t => {
  const { dir, write } = fixture(t);
  write(entries[0], `
    import { alias as value, data } from './browser/signed-out-pages.mjs';
    import os from 'node:os';
    throw new Error('entry executed');
  `);
  write(entries[1], `
    export { value as alias } from '../helper.js';
    export { default as data } from '../../data.json' with { type: 'json' };
  `);
  write('scripts/helper.js', `
    import { alias } from './browser/signed-out-pages.mjs';
    export const value = () => alias;
    throw new Error('helper executed');
  `);
  write('data.json', '{"key":1}');
  write(entries[7], `
    import { homedir as home } from 'node:os';
    import { value } from './helper.js';
    import data from '../data.json' with { type: 'json' };
    await import('./absent-dynamic.mjs');
  `);
  assert.deepEqual(run(dir), { linked: entries, files: entries.length + 2, builtins: 1 });
});

test('browser entry links identify a broken transitive re-export without quoting values', t => {
  const { dir, write } = fixture(t);
  write(entries[7], "import { view } from './browser/view.mjs';");
  write('scripts/browser/view.mjs', "export { 'private value' as view } from '../plan.mjs';");
  write('scripts/plan.mjs', 'export const plan = 1;');
  run(dir, 'scripts/browser-p6.mjs: missing or ambiguous export from ../plan.mjs');
});

test('browser entry links reject missing built-in exports', t => {
  const { dir, write } = fixture(t);
  write(entries[4], "import { absent as homedir } from 'node:os';");
  run(dir, 'scripts/browser-p5.mjs: missing or ambiguous export from node:os');
});

test('browser entry links report one safe diagnostic for two failed sibling imports', t => {
  const { dir, write } = fixture(t);
  write(entries[3], "import './browser/plan.mjs'; import 'private-package';");
  write('scripts/browser/plan.mjs', 'export const privateValue = ;');
  run(dir, 'scripts/browser-p4.mjs: scripts/browser/plan.mjs: invalid module syntax');
});

test('browser entry links require the JSON type on every import of a cached file', t => {
  const { dir, write } = fixture(t);
  write('data.json', '{}');
  write(entries[0], "import data from '../data.json' with { type: 'json' };");
  write(entries[1], "import data from '../../data.json';");
  run(dir, 'scripts/browser/signed-out-pages.mjs: data.json: invalid import attributes');
});
