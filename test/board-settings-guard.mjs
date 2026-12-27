import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { compileFunction, createContext } from 'node:vm';
import { test } from 'node:test';
import './register-browser-contracts.mjs';
import { resolve as resolveBrowserContract } from './browser-contract-loader.mjs';

const root = new URL('../public/joe/', import.meta.url);
const files = Object.fromEntries(readdirSync(root).filter(name => name.endsWith('.js'))
  .map(name => [name, readFileSync(new URL(name, root), 'utf8')]));
const source = readFileSync(new URL('../scripts/check-joe-ui.mjs', import.meta.url), 'utf8');
// Compile the real guard once in an isolated realm. Each call gets fresh
// local bindings and its own file map, without rebuilding the VM per mutation.
const start = source.indexOf('const WRITER =');
const end = source.indexOf('for (const [name, text] of modules) {\n  required(!/\\bmode', start);
assert.ok(start >= 0 && end > start, 'locate the complete writer guard in check-joe-ui');
const guard = compileFunction(source.slice(start, end), ['files', 'modules', 'required'],
  { parsingContext: createContext() });
function failures(modules = files) {
  // Scan the full tree once. The loop checks each module independently,
  // while the facade and both writers always need the complete file map.
  const errors = [];
  guard({ ...files, ...modules }, Object.entries(modules),
    (ok, message) => { if (!ok) errors.push(message); });
  return errors;
}

test('JOED-155 Low 5: real writer import guard rejects factory, aliases, namespaces and re-exports outside Settings', () => {
  assert.deepEqual(failures(), []);
  for (const text of [
    "import { createBoardSettings } from './board-settings.js'; createBoardSettings().save({accountStart:null});",
    "import { createBoardSettings as make } from './board-settings-write.js'; make().save({accountStart:null});",
    "import * as board from './board-settings-write.js'; board.createBoardSettings().save({accountStart:null});",
    "const board = await import('./board-settings-write.js'); board.createBoardSettings().save({accountStart:null});",
    "export { createBoardSettings as make } from './board-settings-write.js';",
    "export * from './board-settings-write.js';",
    "export { saveBoardSettings as refresh } from './board-settings.js';",
    "await import('./board-settings-write.js?cache=1');",
  ]) {
    for (const name of ['other.js', 'fleet-write.js']) {
      assert.ok(failures({ [name]: text }).includes(`${name}: only Settings may import the board display writer`), `${name}: ${text}`);
    }
  }
});

test('the display writer must validate same-origin requests and stay off feed and policy routes', () => {
  const name = 'board-settings-write.js', writer = files[name];
  for (const [from, to, diagnostic] of [
    ["credentials: 'same-origin'", "credentials: 'include'", 'validated same-origin display writes'],
    ['validateBoardSettings(value)', 'null', 'validated same-origin display writes'],
    ["request('POST', value)", "request('PUT', value)", 'display writes stay on the board settings route through the shared transport'],
    ['./board-settings.json', './other.json', 'display writes stay on the board settings route through the shared transport'],
    ['./board-settings.json', './inbox', 'display settings never write feeds or fleet policy'],
    ['./board-settings.json', './fleet-config/propagate', 'display settings never write feeds or fleet policy'],
  ]) {
    assert.ok(failures({ [name]: writer.replace(from, to) }).includes(`${name}: ${diagnostic}`), from + ' → ' + to);
  }
});

test('Settings may import the writers but cannot bypass them or send a feed request', () => {
  for (const text of ["fetch('./board-settings.json', { method: 'pOsT' })", "fetch('./inbox')",
    "fetch('./fleet-config/propagate')"]) {
    assert.deepEqual(failures({ 'settings.js': text }), ['settings.js: the board only reads']);
  }
  assert.deepEqual(failures({ 'settings.js': files['settings.js'] }), []);
});

test('plain Node maps transport contract URLs to the real contracts package', async () => {
  const parentURL = new URL('../public/joe/transport.js', import.meta.url).href;
  const nextResolve = async specifier => ({ url: String(specifier) });
  for (const name of ['index.mjs', 'read.mjs', 'schema-validator.mjs']) {
    const resolved = await resolveBrowserContract(`./contracts/${name}`, { parentURL }, nextResolve);
    assert.equal(resolved.url, new URL(`../contracts/${name}`, import.meta.url).href);
  }
  const untouched = await resolveBrowserContract('./board-settings.js', { parentURL }, nextResolve);
  assert.equal(untouched.url, './board-settings.js');
  for (const [specifier, parent] of [
    ['./contracts/index.mjs?other', parentURL], ['./contracts/accept.mjs', parentURL],
    [new URL('./contracts/index.mjs', parentURL).href, import.meta.url],
  ]) {
    assert.equal(resolveBrowserContract(specifier, { parentURL: parent }, url => url), specifier);
  }
});

test('JOED-155 Low 5: page facade exports no writable client or save capability', async () => {
  const board = await import('../public/joe/board-settings.js');
  assert.deepEqual(Object.keys(board).sort(), ['accountStart', 'boardSettingsState', 'onBoardSettingsChange', 'refreshBoardSettings', 'validateBoardSettings'].sort());
  for (const extra of ['*', '{ saveBoardSettings as refresh }', '{ createBoardSettings }']) {
    const facade = files['board-settings.js'] + `\nexport ${extra} from './board-settings-write.js';`;
    assert.deepEqual(failures({ 'board-settings.js': facade }), [
      'board-settings.js: only Settings may access saves; the page facade exports only the named read APIs and validation',
    ]);
  }
});
