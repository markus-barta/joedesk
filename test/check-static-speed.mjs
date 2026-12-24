import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const checks = ['package', 'joe-ui', 'fleet-config', 'position-contract'];
const sample = 'docs/examples/joe-data.sample.json';
const fleet = 'public/joe/fleet-config.schema.json', actions = 'public/joe/fleet-config-actions.schema.json';

function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'paper checks #% '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = name => join(dir, name);
  for (const name of ['package.json', 'release.json', 'release/preparation.json', 'Dockerfile', 'default.nix',
    'fleet-config.mjs', 'validate.mjs', 'server.mjs', 'time.mjs', 'market-calendar.json', 'contracts', 'public/joe',
    'docs/examples', 'docs/joe-fleet-config-secrets.md', 'docs/fleet-config-human.md', 'docs/fleet-config-scatter-map.md',
    ...['static', ...checks].map(name => 'scripts/check-' + name + '.mjs')]) {
    fs.cpSync(join(root, name), file(name), { recursive: true });
  }
  function run(check, { fail, preload } = {}) {
    const options = preload ? ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64')] : [];
    const result = spawnSync(process.execPath, [...options, file('scripts/check-' + check + '.mjs')], {
      encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
    });
    assert.ifError(result.error);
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

test('one ordered static run overlaps independent reads, checks each required asset once and shares package metadata', t => {
  const { run } = fixture(t);
  const output = checks.map(check => run(check).stdout).join('');
  const aggregate = run('static', { preload: `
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
  for (const rel of ['package.json', 'contracts/index.mjs', 'public/joe/joe-version.js', sample, actions]) {
    for (const method of ['lstat', 'access', 'readFile'])
      assert.equal(calls[method].filter(name => name === rel).length, 1, method + ' ' + rel);
  }
  assert.equal(calls.readdir.filter(name => name === 'public').length, 1);
  assert.equal(calls.readdir.filter(name => name === 'public/joe').length, 1); // check-joe-ui only
});

test('read failures are reported in input order without paths or later success output', t => {
  const { run } = fixture(t);
  const result = run('static', { fail: /^check-package: cannot read release.json \(EIO\)\n$/, preload: `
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

test('package preflight rejects linked directory trees, hidden public links and unlisted modules', t => {
  const { file, run } = fixture(t);
  for (const name of ['contracts', 'public/joe/vendor', 'docs/examples']) {
    fs.renameSync(file(name), file(name + '-real'));
    fs.symlinkSync(file(name + '-real'), file(name));
    run('package', { fail: new RegExp('^check-package: real directory required: ' + name + '\\n$') });
    fs.unlinkSync(file(name));
    fs.renameSync(file(name + '-real'), file(name));
  }
  fs.symlinkSync(file('docs/examples'), file('public/nested'));
  run('package', { fail: /^check-package: unexpected file type under public: nested/ });
  fs.unlinkSync(file('public/nested'));
  fs.writeFileSync(file('public/joe/extra.mjs'), 'export {};');
  run('package', { fail: /^check-package: public\/joe files without a route or check: extra.mjs/ });
  fs.unlinkSync(file('public/joe/extra.mjs'));
  fs.writeFileSync(file('public/joe/vendor/sample.json'), '{}');
  run('package', { fail: /^check-package: sample data under public\/: joe\/vendor\/sample.json/ });
});

test('package requires a real fallback id, matching sequence, valid version module and verified final Docker stage', t => {
  const { file, source, change, run } = fixture(t);
  const version = 'public/joe/joe-version.js', index = 'public/joe/index.html';
  change('release.json', value => { value.release_sequence++; });
  run('package', { fail: /release_sequence matching JoeVersion.RELEASE_SEQUENCE/ });
  fs.writeFileSync(file('release.json'), source('release.json'));
  fs.writeFileSync(file(version), "throw new Error('private path');");
  run('package', { fail: /^check-package: public\/joe\/joe-version.js: invalid version module\n$/ });
  fs.writeFileSync(file(version), source(version));
  fs.writeFileSync(file(index), source(index).replace('id="appVersion"', 'data-id="appVersion"'));
  run('package', { fail: /missing static #appVersion fallback/ });
  fs.writeFileSync(file(index), source(index));
  const docker = source('Dockerfile');
  for (const bad of [docker + '\nFROM scratch\n', docker.replace('RUN node', '# RUN node'), docker.replace('FROM node', '# FROM node')]) {
    fs.writeFileSync(file('Dockerfile'), bad);
    run('package', { fail: /^check-package: Docker must verify/ });
  }
});

test('standalone fleet verification rejects open schemas, malformed slots and unredacted or unbounded audit changes', t => {
  const { file, source, change, run } = fixture(t);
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
    run('fleet-config', { fail });
  }
  fs.writeFileSync(file(fleet), source(fleet));
  for (const [mutate, fail] of [
    [a => { delete a.required; }, /must require redacted/],
    [a => { a.properties.changedKeys.uniqueItems = false; }, /bounded, unique and redacted/],
    [a => { a.properties.changedKeys.maxItems++; }, /bounded, unique and redacted/],
    [a => { a.properties.changedKeys.items.enum.push('secretSlots.janus'); }, /bounded, unique and redacted/],
    [a => { a.properties.changedKeys.items.enum.pop(); }, /bounded, unique and redacted/],
    [a => { a.properties.outcome.enum.push('unknown'); }, /outcomes are invalid/],
  ]) {
    change(actions, s => mutate(s.$defs.action));
    run('fleet-config', { fail });
  }
});

test('standalone fixture reads reject malformed UTF-8, broken JSON, symlinks and non-regular inputs', t => {
  const { file, source, run } = fixture(t);
  for (const [check, name] of [['fleet-config', fleet], ['position-contract', sample]]) {
    const target = file(name), original = source(name);
    fs.writeFileSync(target, Buffer.concat([Buffer.from(original), Buffer.from([255])]));
    run(check, { fail: /invalid UTF-8/ });
    fs.writeFileSync(target, 'private malformed JSON');
    run(check, { fail: /invalid JSON/ });
    fs.writeFileSync(target, original);
    fs.renameSync(target, target + '.saved');
    fs.symlinkSync(target + '.saved', target);
    run(check, { fail: /nonempty regular file required/ });
    fs.unlinkSync(target);
    fs.mkdirSync(target);
    run(check, { fail: /nonempty regular file required/ });
  }
});

test('position gate catches validators that accept a bad second row, skip a hole or relax calendar checks', t => {
  const { file, run } = fixture(t);
  const output = JSON.parse(run('position-contract').stdout);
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
    run('position-contract', { fail });
  }
});

test('an unfinished check or a nonzero exit code prevents later imports', t => {
  const { file, run } = fixture(t);
  fs.writeFileSync(file('scripts/check-package.mjs'), 'await new Promise(() => {});');
  const stalled = run('static', { fail: /^check-package: check did not finish\n$/ });
  assert.equal(stalled.stdout, '');
  fs.writeFileSync(file('scripts/check-package.mjs'), 'console.error("stopped"); process.exitCode = 1;');
  const stopped = run('static', { fail: /^stopped\n$/ });
  assert.equal(stopped.stdout, '');
});

test('standalone checks refuse linked validator modules before importing code', t => {
  const { file, run } = fixture(t);
  for (const [check, name] of [['position-contract', 'validate.mjs'], ['fleet-config', 'fleet-config.mjs']]) {
    const target = file(name);
    fs.renameSync(target, target + '.mjs');
    fs.symlinkSync(target + '.mjs', target);
    run(check, { fail: /nonempty regular file required/ });
  }
});
