import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { anonymizeResults, assertAlreadyAnonymous, readResults } from '../scripts/anonymize-results.mjs';

const script = fileURLToPath(new URL('../scripts/anonymize-results.mjs', import.meta.url));
const sample = new URL('../fixtures/results/exact-decimals.json', import.meta.url);
function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'anonymous #-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, 'input.json'), output = join(dir, 'output.json');
  fs.copyFileSync(sample, input);
  function run(fault, expected, args = [input, output]) {
    const preload = `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const [input, output] = process.argv.slice(2);
      ${fault}
      syncBuiltinESMExports();`;
    const result = spawnSync(process.execPath, ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64'),
      script, ...args], { encoding: 'utf8', timeout: 10000 });
    assert.ifError(result.error);
    assert.equal(result.status, expected ? 1 : 0, result.stderr || fault);
    assert.equal(result.stderr, expected ? expected + ' at $\n' : '');
    if (expected) assert.equal(result.stdout, '');
    assert.ok(fs.readdirSync(dir).every(name => !name.startsWith('.anonymize-')));
  }
  return { dir, input, output, run };
}

test('canonical token collisions, repeated sources and late identifiers report the first exact path', () => {
  const source = readResults(sample);
  source.trades[0].id = 'rt-anon-2';
  source.trades[1].id = 'rt-anon-1';
  source.trades.forEach((v, i) => { v.fx.source = i % 2 ? 'source-1' : 'source-2'; });
  const { output, replacements } = anonymizeResults(source);
  assert.deepEqual(output.trades.map(v => v.fx.source), ['source-1', 'source-2', 'source-1', 'source-2']);
  assert.ok(replacements >= 8);
  assert.equal(assertAlreadyAnonymous(output), true);
  assert.equal(anonymizeResults(output).replacements, 0);
  output.trades[3].fx.source = 'private-source';
  assert.throws(() => assertAlreadyAnonymous(output), { message: 'identifier at $.trades[3].fx.source', exitCode: 1 });
  output.trades[3].company = 'private-company';
  output.trades[2].id = 'rt-private';
  assert.throws(() => assertAlreadyAnonymous(output), { message: 'identifier at $.trades[2].id', exitCode: 1 });
});

test('a non-index array property cannot mask a missing trade', () => {
  const value = readResults(sample);
  // An unreported day does not constrain the missing trade through a rollup.
  value.days = [];
  delete value.trades[2];
  value.trades.private = 'private';
  assert.equal(Object.keys(value.trades).length, value.trades.length);
  assert.throws(() => anonymizeResults(value), { message: 'invalid results contract at $', exitCode: 2 });
});

test('short reads are assembled, early EOF and concurrent grow or rewrite fail without publishing', t => {
  const { input, output, run } = fixture(t);
  const original = fs.readFileSync(input);
  const hook = `
    const open = fs.openSync, read = fs.readSync;
    let inputFd;
    fs.openSync = (path, ...args) => {
      const fd = open(path, ...args);
      if (path === input) inputFd = fd;
      return fd;
    };`;
  for (const change of ["fs.appendFileSync(input, ' ')", "fs.writeFileSync(input, Buffer.alloc(bytes.length, 32))", 'return 0']) {
    run(`${hook}
      fs.readSync = (fd, bytes, ...rest) => {
        const n = read(fd, bytes, ...rest);
        if (fd !== inputFd) return n;
        ${change};
        return n;
      };`, 'input read failed');
    assert.equal(fs.existsSync(output), false);
    fs.writeFileSync(input, original);
  }
  run(`${hook}
    fs.readSync = (fd, bytes, offset, length, pos) =>
      read(fd, bytes, offset, fd === inputFd ? Math.min(7, length) : length, pos);`);
  assert.equal(assertAlreadyAnonymous(readResults(output)), true);
});

test('only synced output becomes visible and a racing destination is never unlinked', t => {
  const { output, run } = fixture(t);
  run(`const write = fs.writeFileSync;
    fs.writeFileSync = fd => write(fd, 'short');`, 'output write failed');
  assert.equal(fs.existsSync(output), false);
  run("fs.fsyncSync = () => { throw new Error('private error'); };", 'output write failed');
  assert.equal(fs.existsSync(output), false);
  run(`fs.fsyncSync = () => fs.writeFileSync(output, 'other writer', { flag: 'wx' });`, 'output write failed');
  assert.equal(fs.readFileSync(output, 'utf8'), 'other writer');
  fs.unlinkSync(output);
  run(`const sync = fs.fsyncSync;
    fs.fsyncSync = fd => {
      if (fs.existsSync(output)) throw new Error('premature publication');
      sync(fd);
    };`);
  assert.equal(fs.statSync(output).mode & 0o777, 0o600);
  assert.deepEqual(readResults(output), anonymizeResults(readResults(sample)).output);
});

test('neither side of the anonymizer follows a symlinked directory', t => {
  const { dir, input, output, run } = fixture(t);
  const link = join(dir, 'alias');
  fs.symlinkSync(dir, link);
  run('', 'input read failed', ['--check', join(link, 'input.json')]);
  run('', 'output write failed', [input, join(link, 'output.json')]);
  assert.equal(fs.existsSync(output), false);
  assert.deepEqual(fs.readFileSync(input), fs.readFileSync(sample));
});
