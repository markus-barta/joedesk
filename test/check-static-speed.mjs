import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const checks = ['package', 'joe-ui', 'fleet-config', 'position-contract'];
const browserEntries = [
  'scripts/browser-p3.mjs', 'scripts/browser/signed-out-pages.mjs', 'scripts/run-results-gate.mjs',
  'scripts/browser-p4.mjs', 'scripts/browser-p5.mjs', 'scripts/preview-capture.mjs',
  'scripts/preview-capture-ci.mjs', 'scripts/browser-p6.mjs',
];
const sample = 'docs/examples/joe-data.sample.json';
const fleet = 'public/joe/fleet-config.schema.json', actions = 'public/joe/fleet-config-actions.schema.json';

function fixture(t, { validatorsOnly = false } = {}) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'paper checks #% '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = name => join(dir, name);
  const assets = validatorsOnly ? [fleet, actions, 'public/joe/fleet-config.example.json', sample] :
    ['release.json', 'release/preparation.json', 'Dockerfile', 'default.nix', 'server.mjs', 'time.mjs',
      'market-calendar.json', 'contracts', 'public/joe', 'docs/examples'];
  for (const name of [...assets, 'package.json', 'fleet-config.mjs', 'validate.mjs',
    'docs/joe-fleet-config-secrets.md', 'docs/fleet-config-human.md', 'docs/fleet-config-scatter-map.md',
    ...['static', ...checks].map(name => 'scripts/check-' + name + '.mjs')]) {
    fs.cpSync(join(root, name), file(name), { recursive: true });
  }
  if (!validatorsOnly) {
    fs.mkdirSync(file('scripts/browser'));
    for (const name of browserEntries) fs.writeFileSync(file(name), 'export const entry = 1;\n');
  }
  async function run(check, { fail, preload } = {}) {
    const options = preload ? ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64')] : [];
    const child = spawn(process.execPath, [...options, file('scripts/check-' + check + '.mjs')], {
      timeout: 10000, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
    });
    const output = ['', '', '', ''];
    for (const fd of [1, 2, 3]) child.stdio[fd].setEncoding('utf8').on('data', chunk => { output[fd] += chunk; });
    const [status] = await once(child, 'close');
    const result = { status, stdout: output[1], stderr: output[2], output };
    assert.equal(result.status, fail ? 1 : 0, result.stderr);
    if (fail) {
      assert.match(result.stderr, fail);
      assert.equal(result.stderr.trimEnd().split('\n').length, 1);
      if (check !== 'static') assert.equal(result.stdout, '');
    } else assert.equal(result.stderr, '');
    return result;
  }
  const source = name => fs.readFileSync(join(root, name), 'utf8');
  function change(name, mutate) {
    const value = JSON.parse(source(name));
    mutate(value);
    fs.writeFileSync(file(name), JSON.stringify(value));
  }
  return { file, source, run, change };
}

// Overlap isolated CLIs. Mutations of the same fixture stay sequential.
describe('Static checks', { concurrency: 4 }, () => {
  test('browser entry syntax accepts independent modules without linking or executing them', async t => {
    const { file, run } = fixture(t);
    fs.appendFileSync(file('scripts/browser-p3.mjs'), 'throw new Error("ENTRY_EXECUTED");');
    fs.writeFileSync(file('scripts/browser-p6.mjs'), `#!/usr/bin/env node
      import data from './absent.json' with { type: 'json' };
      export const entry = await Promise.resolve(data);
    `);
    const clean = await run('static');
    fs.unlinkSync(file('scripts/browser/signed-out-pages.mjs'));
    let output = '';
    for (const check of checks) output += (await run(check)).stdout;
    assert.equal(clean.stdout, output);
    const missing = await run('static', {
      fail: /^check-browser-syntax: missing or unreadable required file: scripts\/browser\/signed-out-pages\.mjs \(ENOENT\)\n$/,
    });
    assert.equal(missing.stdout, output);
  });

  test('browser entry syntax rejects broken final declarations in order without revealing source', async t => {
    const { file, run } = fixture(t);
    for (const name of browserEntries) fs.appendFileSync(file(name), 'const PRIVATE_SYNTAX_SENTINEL = ;\n');
    for (const name of browserEntries) {
      const result = await run('static', { fail: /invalid module syntax/ });
      assert.equal(result.stderr, `check-browser-syntax: ${name}: invalid module syntax\n`);
      fs.writeFileSync(file(name), 'export {};');
    }
  });

  test('browser entry syntax rejects empty, malformed, linked and nonregular inputs', async t => {
    const { file, run } = fixture(t);
    const target = file('scripts/preview-capture.mjs');
    const invalid = /^check-browser-syntax: nonempty regular file required: scripts\/preview-capture\.mjs\n$/;
    fs.writeFileSync(target, '');
    await run('static', { fail: invalid });
    fs.writeFileSync(target, Buffer.from([47, 47, 255]));
    await run('static', { fail: /^check-browser-syntax: scripts\/preview-capture\.mjs: invalid UTF-8\n$/ });
    fs.unlinkSync(target);
    fs.symlinkSync(file('scripts/preview-capture-ci.mjs'), target);
    await run('static', { fail: invalid });
    fs.unlinkSync(target);
    fs.mkdirSync(target);
    await run('static', { fail: invalid });
    fs.rmdirSync(target);
    fs.writeFileSync(target, 'export {};');
    fs.linkSync(target, target + '.alias');
    await run('static', { fail: /^check-browser-syntax: linked file: scripts\/preview-capture\.mjs\n$/ });
    fs.unlinkSync(target + '.alias');
    const directory = file('scripts/browser');
    fs.renameSync(directory, directory + '-real');
    fs.symlinkSync(directory + '-real', directory);
    await run('static', {
      fail: /^check-browser-syntax: scripts\/browser\/signed-out-pages\.mjs: real directory required: scripts\/browser\n$/,
    });
  });

  test('browser entry syntax parses the single checked read of every entry', async t => {
    const { run } = fixture(t);
    const result = await run('static', { fail: /^check-browser-syntax: scripts\/browser-p6\.mjs: invalid module syntax\n$/, preload: `
      import fs from 'node:fs';
      import io from 'node:fs/promises';
      import { syncBuiltinESMExports } from 'node:module';
      import { dirname, relative } from 'node:path';
      const root = dirname(dirname(process.argv[1])), reads = [], read = io.readFile;
      io.readFile = (file, ...args) => {
        if (typeof file === 'string') {
          const rel = relative(root, file);
          if (rel.startsWith('scripts/')) reads.push(rel);
          if (rel === 'scripts/browser-p6.mjs') return Promise.resolve(Buffer.from('const PRIVATE_SENTINEL = ;'));
        }
        return read(file, ...args);
      };
      syncBuiltinESMExports();
      process.on('exit', () => fs.writeSync(3, JSON.stringify(reads)));
    ` });
    assert.deepEqual(JSON.parse(result.output[3]).sort(), [...browserEntries].sort());
  });

  test('browser entry syntax fails closed on an unfinished read or unavailable parser', async t => {
    const { run } = fixture(t);
    await run('static', { fail: /^check-browser-syntax: check did not finish\n$/, preload: `
      import io from 'node:fs/promises';
      import { syncBuiltinESMExports } from 'node:module';
      const read = io.readFile;
      io.readFile = (file, ...args) => typeof file === 'string' && file.endsWith('/scripts/browser-p6.mjs')
        ? new Promise(() => {}) : read(file, ...args);
      syncBuiltinESMExports();
    ` });
    await run('static', { fail: /^check-browser-syntax: scripts\/browser-p3\.mjs: module parser failed\n$/, preload: `
      process.execPath = process.argv[1] + '.MISSING_PARSER_SENTINEL';
    ` });
  });

  test('browser entry syntax requires a complete response from a bounded parser even on exit zero', async t => {
    const { run } = fixture(t);
    const result = await run('static', { fail: /^check-browser-syntax: scripts\/browser-p3\.mjs: module parser failed\n$/, preload: `
      import child from 'node:child_process';
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const spawn = child.spawnSync;
      child.spawnSync = (file, args, options) => {
        fs.writeSync(3, JSON.stringify({ timeout: options.timeout, killSignal: options.killSignal }));
        return spawn(file, ['-e', 'process.stdin.resume(); console.error("PRIVATE_PARSER_SENTINEL");'], options);
      };
      syncBuiltinESMExports();
    ` });
    const { timeout, killSignal } = JSON.parse(result.output[3]);
    assert.ok(timeout > 0 && timeout < 10000);
    assert.equal(killSignal, 'SIGKILL');
  });

  test('one ordered static run overlaps independent reads, checks each required asset once and shares package metadata', async t => {
    const { run } = fixture(t);
    let output = '';
    for (const check of checks) output += (await run(check)).stdout;
    const aggregate = await run('static', { preload: `
      import fs from 'node:fs';
      import io from 'node:fs/promises';
      import { syncBuiltinESMExports } from 'node:module';
      import { dirname, relative } from 'node:path';
      const root = dirname(dirname(process.argv[1]));
      const calls = { readFile: [], readdir: [], lstat: [], access: [] };
      const active = new Set(), overlaps = [];
      for (const key of Object.keys(calls)) {
        const original = io[key];
        io[key] = async (file, ...rest) => {
          if (typeof file !== 'string') return original(file, ...rest);
          const rel = relative(root, file);
          calls[key].push(rel);
          if (key !== 'readFile') return original(file, ...rest);
          active.add(rel);
          if (active.has('package.json')) overlaps.push(rel);
          try { return await original(file, ...rest); }
          finally { active.delete(rel); }
        };
      }
      syncBuiltinESMExports();
      process.on('exit', () => fs.writeSync(3, JSON.stringify({ calls, overlaps })));
    ` });
    assert.equal(aggregate.stdout, output);
    const { calls, overlaps } = JSON.parse(aggregate.output[3]);
    for (const rel of ['server.mjs', 'public/joe/index.html', 'contracts/accept.mjs', 'Dockerfile', 'default.nix'])
      assert.ok(overlaps.includes(rel), rel);
    for (const rel of ['package.json', 'contracts/index.mjs', 'public/joe/joe-version.js', sample, actions, 'public/joe/terms.js', 'public/joe/host.js']) {
      for (const method of ['lstat', 'access', 'readFile'])
        assert.equal(calls[method].filter(name => name === rel).length, 1, method + ' ' + rel);
    }
    assert.equal(calls.readdir.filter(name => name === 'public').length, 1);
    assert.equal(calls.readdir.filter(name => name === 'public/joe').length, 1);
    assert.equal(calls.readdir.filter(name => name === 'public/joe/vendor/calver').length, 1);
  });

  test('read failures are reported in input order without paths or later success output', async t => {
    const { run } = fixture(t);
    const result = await run('static', { fail: /^check-package: cannot read release.json \(EIO\)\n$/, preload: `
      import io from 'node:fs/promises';
      import { syncBuiltinESMExports } from 'node:module';
      const read = io.readFile;
      io.readFile = async (file, ...rest) => {
        if (typeof file === 'string' && file.endsWith('/release.json')) {
          await new Promise(resolve => setImmediate(resolve));
          throw Object.assign(new Error('private path'), { code: 'EIO' });
        }
        if (typeof file === 'string' && file.endsWith('/Dockerfile')) throw new Error('other error');
        return read(file, ...rest);
      };
      syncBuiltinESMExports();
    ` });
    assert.equal(result.stdout, '');
  });

  test('an empty read after successful preflight cannot silently remove a required module', async t => {
    const { run } = fixture(t);
    const result = await run('static', { fail: /^check-joe-ui: nonempty regular file required: public\/joe\/chart.js\n$/, preload: `
      import io from 'node:fs/promises';
      import { syncBuiltinESMExports } from 'node:module';
      const read = io.readFile;
      io.readFile = (file, ...args) => typeof file === 'string' && file.endsWith('/public/joe/chart.js')
        ? Promise.resolve(Buffer.alloc(0)) : read(file, ...args);
      syncBuiltinESMExports();
    ` });
    assert.equal(JSON.parse(result.stdout).name, 'joedesk');
  });

  test('the UI executes the host gate from the checked source snapshot', async t => {
    const { run } = fixture(t);
    const result = await run('static', { fail: /^check-joe-ui: host gate: the production host is canonical\n$/, preload: `
      import io from 'node:fs/promises';
      import { syncBuiltinESMExports } from 'node:module';
      const read = io.readFile;
      io.readFile = async (file, ...args) => typeof file === 'string' && file.endsWith('/public/joe/host.js')
        ? Buffer.from('export const isCanonicalJoeHost = () => false;') : read(file, ...args);
      syncBuiltinESMExports();
    ` });
    assert.equal(JSON.parse(result.stdout).name, 'joedesk');
  });

  test('package preflight rejects linked directory trees, hidden public links and unlisted modules', async t => {
    const { file, run } = fixture(t);
    for (const name of ['contracts', 'public/joe/vendor', 'docs/examples']) {
      fs.renameSync(file(name), file(name + '-real'));
      fs.symlinkSync(file(name + '-real'), file(name));
      await run('package', { fail: new RegExp('^check-package: real directory required: ' + name + '\\n$') });
      fs.unlinkSync(file(name));
      fs.renameSync(file(name + '-real'), file(name));
    }
    fs.symlinkSync(file('docs/examples'), file('public/nested'));
    await run('package', { fail: /^check-package: unexpected file type under public: nested/ });
    fs.unlinkSync(file('public/nested'));
    fs.writeFileSync(file('public/joe/extra.mjs'), 'export {};');
    await run('package', { fail: /^check-package: public\/joe files without a route or check: extra.mjs/ });
    fs.unlinkSync(file('public/joe/extra.mjs'));
    fs.writeFileSync(file('public/joe/vendor/sample.json'), '{}');
    await run('package', { fail: /^check-package: sample data under public\/: joe\/vendor\/sample.json/ });
  });

  test('package requires a real fallback id, matching sequence and valid version module', async t => {
    const { file, source, change, run } = fixture(t);
    const version = 'public/joe/joe-version.js', index = 'public/joe/index.html';
    change('release.json', value => { value.release_sequence++; });
    await run('package', { fail: /release_sequence matching JoeVersion.RELEASE_SEQUENCE/ });
    fs.writeFileSync(file('release.json'), source('release.json'));
    fs.writeFileSync(file(version), "throw new Error('private path');");
    await run('package', { fail: /^check-package: public\/joe\/joe-version.js: invalid version module\n$/ });
    fs.writeFileSync(file(version), source(version));
    fs.writeFileSync(file(index), source(index).replace('id="appVersion"', 'data-id="appVersion"'));
    await run('package', { fail: /missing static #appVersion fallback/ });
    fs.writeFileSync(file(index), source(index).replace(/<span id="appVersion".*?<\/span>/, '<!--$&-->'));
    await run('package', { fail: /missing static #appVersion fallback/ });
    fs.writeFileSync(file(index), source(index).replace('id="appVersion"', 'id="APPVERSION"'));
    await run('package', { fail: /missing static #appVersion fallback/ });
    fs.writeFileSync(file(index), source(index) + "<script type='importmap'>{}</script>");
    await run('package', { fail: /exactly one import map/ });
  });

  test('the final Docker stage must run the release checker and propagate failure', async t => {
    const { file, source, run } = fixture(t);
    const docker = source('Dockerfile');
    for (const bad of [docker + '\nFROM scratch\n', docker.replace('RUN node', '# RUN node'), docker.replace('FROM node', '# FROM node'),
      docker.replace('check-release.mjs &&', 'check-release.mjs || true &&'),
      docker.replace('mkdir -p', 'true || mkdir -p')]) {
      fs.writeFileSync(file('Dockerfile'), bad);
      await run('package', { fail: /^check-package: Docker must verify/ });
    }
  });

  test('standalone fleet verification rejects open schemas and malformed slots', async t => {
    const { change, run } = fixture(t, { validatorsOnly: true });
    for (const [mutate, fail] of [
      [s => { s.additionalProperties = true; }, /paper-only/],
      [s => { s.properties.mode.const = 'other'; }, /paper-only/],
      [s => { s.properties.secretSlots.properties.janus = {}; }, /reference-only/],
      [s => { s.properties.secretSlots.properties.extra = {}; }, /reference-only/],
      [s => { delete s.$defs.secretRefs.maxItems; }, /reference-only/],
      [s => { s.$defs.secretRefs.items.type = 'object'; }, /reference-only/],
      [s => { s.$defs.secretRefs.items.pattern = '.*'; }, /reference-only/],
    ]) {
      change(fleet, mutate);
      await run('fleet-config', { fail });
    }
  });

  test('standalone fleet verification rejects unredacted or unbounded audit changes', async t => {
    const { change, run } = fixture(t, { validatorsOnly: true });
    for (const [mutate, fail] of [
      [a => { delete a.required; }, /must require redacted/],
      [a => { a.properties.changedKeys.uniqueItems = false; }, /bounded, unique and redacted/],
      [a => { a.properties.changedKeys.maxItems++; }, /bounded, unique and redacted/],
      [a => { a.properties.changedKeys.items.enum.push('secretSlots.janus'); }, /bounded, unique and redacted/],
      [a => { a.properties.changedKeys.items.enum.pop(); }, /bounded, unique and redacted/],
      [a => { a.properties.outcome.enum.push('unknown'); }, /outcomes are invalid/],
    ]) {
      change(actions, s => mutate(s.$defs.action));
      await run('fleet-config', { fail });
    }
  });

  test('standalone fixture reads reject malformed UTF-8, broken JSON, symlinks and non-regular inputs', async t => {
    const { file, source, run } = fixture(t, { validatorsOnly: true });
    for (const [check, name] of [['fleet-config', fleet], ['position-contract', sample]]) {
      const target = file(name), original = source(name);
      fs.writeFileSync(target, Buffer.concat([Buffer.from(original), Buffer.from([255])]));
      await run(check, { fail: /invalid UTF-8/ });
      fs.writeFileSync(target, 'private malformed JSON');
      await run(check, { fail: /invalid JSON/ });
      fs.writeFileSync(target, original);
      fs.renameSync(target, target + '.saved');
      fs.symlinkSync(target + '.saved', target);
      await run(check, { fail: /nonempty regular file required/ });
      fs.unlinkSync(target);
      fs.mkdirSync(target);
      await run(check, { fail: /nonempty regular file required/ });
    }
  });

  test('position gate catches validators that accept a bad second row, skip a hole or relax calendar checks', async t => {
    const { file, run } = fixture(t, { validatorsOnly: true });
    const output = JSON.parse((await run('position-contract')).stdout);
    assert.ok(output.checks >= 115);
    assert.equal(output.accepted.multiplePositions, true);
    assert.ok(output.rejected.includes('sparse top-level positions'));
    fs.renameSync(file('validate.mjs'), file('original.mjs'));
    for (const [relax, fail] of [
      ['s.positions?.length === 2', /second position desk: expected rejection/],
      ['s.positions?.length === 3', /sparse top-level position row: expected rejection/],
      ['false', /non-leap century/],
    ]) {
      fs.writeFileSync(file('validate.mjs'), `
        import * as original from './original.mjs';
        export const validIsoTimestamp = t => (${relax === 'false'} && t.startsWith('2100-02-29')) || original.validIsoTimestamp(t);
        export const validateHouseholdSnapshot = s => ${relax} ? { ok: true, errors: [] } : original.validateHouseholdSnapshot(s);
      `);
      await run('position-contract', { fail });
    }
  });

  test('an unfinished check or a nonzero exit code prevents later imports', async t => {
    const { file, run } = fixture(t);
    fs.writeFileSync(file('scripts/check-package.mjs'), 'await new Promise(() => {});');
    const stalled = await run('static', { fail: /^check-package: check did not finish\n$/ });
    assert.equal(stalled.stdout, '');
    fs.writeFileSync(file('scripts/check-package.mjs'), 'console.error("stopped"); process.exitCode = 1;');
    const stopped = await run('static', { fail: /^stopped\n$/ });
    assert.equal(stopped.stdout, '');
  });

  test('standalone checks refuse linked validator modules before importing code', async t => {
    const { file, run } = fixture(t, { validatorsOnly: true });
    for (const [check, name] of [['position-contract', 'validate.mjs'], ['fleet-config', 'fleet-config.mjs']]) {
      const target = file(name);
      fs.renameSync(target, target + '.mjs');
      fs.symlinkSync(target + '.mjs', target);
      await run(check, { fail: /nonempty regular file required/ });
    }
  });
});
