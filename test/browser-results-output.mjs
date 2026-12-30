import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { runResultsGate } from '../scripts/run-results-gate.mjs';

const mixed = ['--full', 'Europe/Vienna', '--subset', 'UTC', 'America/New_York'];
const positional = ['UTC', 'Europe/Vienna', 'America/New_York'];
const markerText = 'private scratch contents';

function temporary(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'joed-results-output-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  return dir;
}

function reporter(calls, pass, failZone) {
  return (_command, args, { env }) => {
    const { TZ: zone, JOED_QA_DIR: dir } = env;
    calls.push([zone, dir, ...args.slice(1)]);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(join(dir, 'index.md'), `${pass} ${zone}`);
    return { status: zone === failZone ? 23 : 0 };
  };
}

for (const [name, args, zones] of [
  ['mixed', mixed, ['Europe/Vienna', 'UTC', 'America/New_York']],
  ['positional full', positional, positional],
]) {
  test(`Results output keeps distinct reports on clean ${name} runs and reruns`, t => {
    const dir = temporary(t), alias = join(dir, 'alias');
    fs.mkdirSync(join(dir, 'tmp'));
    fs.symlinkSync(join(dir, 'tmp'), alias, 'dir');
    const path = join(alias, 'missing', 'p4');
    const qaRoot = args === mixed ? relative(process.cwd(), path) : path;
    for (const pass of ['first', 'second']) {
      const calls = [];
      assert.equal(runResultsGate(args, { qaRoot, env: {}, spawn: reporter(calls, pass) }), 0);
      const index = fs.readFileSync(join(qaRoot, 'index.md'), 'utf8');
      assert.deepEqual(calls, zones.map(zone => [
        zone, join(qaRoot, zone.replaceAll('/', '-')),
        ...(args === mixed && zone !== 'Europe/Vienna' ? ['--zone-subset'] : []),
      ]));
      for (const [zone, output] of calls) {
        assert.equal(fs.readFileSync(join(output, 'index.md'), 'utf8'), `${pass} ${zone}`);
        assert.ok(index.includes(`| passed | [zone index](${zone.replaceAll('/', '-')}/index.md) |`));
      }
    }
  });
}

for (const [problem, component, install] of [
  ['a file in place of a directory', 'directory', path => fs.writeFileSync(path, markerText)],
  ['a shared directory symlink', 'directory', (path, target) => fs.symlinkSync(target, path, 'dir')],
  ['a dangling directory symlink', 'directory', path => fs.symlinkSync(path + '.missing', path, 'dir')],
  ['a directory at index.md', 'index.md', path => fs.mkdirSync(path)],
  ['a symlinked report', 'index.md', (path, _target, marker) => fs.symlinkSync(marker, path)],
  ['a dangling report symlink', 'index.md', path => fs.symlinkSync(path + '.missing', path)],
  ['a hard-linked report', 'index.md', (path, _target, marker) => fs.linkSync(marker, path)],
]) {
  test(`Results output rejects ${problem} at the root or last zone before any launch`, t => {
    for (const [owner, args] of [['root', mixed], ['America/New_York', mixed], ['America/New_York', positional]]) {
      const dir = temporary(t), marker = join(dir, 'marker'), root = join(dir, 'p4');
      const prior = owner === 'root' ? [dir] : [root, join(root, 'Europe-Vienna'), join(root, 'UTC')];
      const output = owner === 'root' ? root : join(root, 'America-New_York');
      fs.writeFileSync(marker, markerText);
      for (const out of prior) {
        fs.mkdirSync(out, { recursive: true });
        fs.writeFileSync(join(out, 'index.md'), `old ${out}`);
      }
      if (component === 'index.md') fs.mkdirSync(output);
      const path = component === 'index.md' ? join(output, component) : output;
      install(path, prior.at(-1), marker);
      const original = fs.lstatSync(path);
      const calls = [];
      const options = { qaRoot: root + sep, env: {}, spawn: reporter(calls, 'new') };
      assert.throws(() => runResultsGate(args, options), error => {
        assert.ok(error.message.includes(owner), error.message);
        assert.ok(error.message.includes(component), error.message);
        assert.ok(!error.message.includes(markerText));
        return true;
      });
      assert.deepEqual(calls, []);
      assert.equal(fs.lstatSync(path).ino, original.ino);
      if (original.isFile()) assert.equal(fs.readFileSync(path, 'utf8'), markerText);
      assert.equal(fs.existsSync(path + '.missing'), false);
      for (const out of prior) assert.equal(fs.readFileSync(join(out, 'index.md'), 'utf8'), `old ${out}`);
      assert.equal(fs.readFileSync(marker, 'utf8'), markerText);
    }
  });
}

test('Results output validates the plan and focus before creating a missing root', t => {
  const qaRoot = join(temporary(t), 'missing'), calls = [];
  for (const [args, env] of [[['UTC', 'Invalid/Zone'], {}], [mixed, { JOED_P4_ONLY: 'unknown-view' }]]) {
    assert.throws(() => runResultsGate(args, { qaRoot, env, spawn: reporter(calls, 'new') }));
    assert.deepEqual(calls, []);
    assert.equal(fs.existsSync(qaRoot), false);
  }
});

test('Results output ignores unselected zones and unrelated entries', t => {
  const qaRoot = temporary(t), marker = join(qaRoot, 'America-New_York');
  fs.writeFileSync(marker, markerText);
  fs.mkdirSync(join(qaRoot, 'UTC'));
  fs.symlinkSync(marker, join(qaRoot, 'UTC', 'other'));
  const calls = [];
  assert.equal(runResultsGate(['UTC'], { qaRoot, env: {}, spawn: reporter(calls, 'new') }), 0);
  assert.deepEqual(calls, [['UTC', join(qaRoot, 'UTC')]]);
  assert.equal(fs.readlinkSync(join(qaRoot, 'UTC', 'other')), marker);
  assert.equal(fs.readFileSync(marker, 'utf8'), markerText);
});

test('Results output records a later child failure and leaves the remaining report alone', t => {
  const qaRoot = temporary(t), calls = [];
  const last = join(qaRoot, 'America-New_York');
  fs.mkdirSync(last);
  fs.writeFileSync(join(last, 'index.md'), 'previous');
  assert.equal(runResultsGate(mixed, { qaRoot, env: {}, spawn: reporter(calls, 'new', 'UTC') }), 23);
  assert.deepEqual(calls.map(([zone]) => zone), ['Europe/Vienna', 'UTC']);
  const index = fs.readFileSync(join(qaRoot, 'index.md'), 'utf8');
  assert.match(index, /\| Europe\/Vienna \| full .*\| passed \|/);
  assert.match(index, /\| UTC \| subset .*\| failed \|/);
  assert.match(index, /\| America\/New_York \| subset .*\| not run \|/);
  assert.equal(fs.readFileSync(join(qaRoot, 'UTC', 'index.md'), 'utf8'), 'new UTC');
  assert.equal(fs.readFileSync(join(last, 'index.md'), 'utf8'), 'previous');
});
