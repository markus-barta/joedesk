import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { anonymizeResults, assertAlreadyAnonymous, main, readResults } from '../scripts/anonymize-results.mjs';

const script = fileURLToPath(new URL('../scripts/anonymize-results.mjs', import.meta.url));
const sample = new URL('../fixtures/results/exact-decimals.json', import.meta.url);
const sampleBytes = fs.readFileSync(sample);
const exec = promisify(execFile);
function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'anonymous #-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, 'input.json'), output = join(dir, 'output.json');
  fs.writeFileSync(input, sampleBytes);
  async function run(fault, expected, args = [input, output]) {
    const preload = `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const [input, output] = process.argv.slice(2);
      ${fault}
      syncBuiltinESMExports();`;
    const result = await exec(process.execPath, ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64'),
      script, ...args], { encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL' }).catch(error => {
      if (!Number.isInteger(error.code)) throw error;
      return error;
    });
    assert.equal(result.code ?? 0, expected ? 1 : 0, result.stderr || fault);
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

test('hidden identifiers, accessors and malformed cyclic roots cannot pass either anonymizer mode', () => {
  const anonymous = anonymizeResults(readResults(sample)).output;
  for (const change of [
    v => Object.defineProperty(v.trades[0], 'company', { value: 'private', enumerable: false }),
    v => Object.defineProperty(v.trades[1], 'id', { get: () => 'rt-anon-2' }),
    v => Object.defineProperty(v.trades, 'extra', { value: 'private' }),
    v => { v.trades[0][Symbol('private')] = 'private'; },
    v => { delete v.schema; v.loop = v; },
  ]) {
    const value = structuredClone(anonymous);
    change(value);
    for (const check of [anonymizeResults, assertAlreadyAnonymous]) {
      assert.throws(() => check(value), { message: 'invalid results contract at $', exitCode: 2 });
    }
  }
});

test('malformed bytes and escaped duplicate names in nested objects have value-free parse errors', t => {
  const { input, output } = fixture(t);
  for (const args of [['--check', ''], [' ', output], [input, '\t']])
    assert.throws(() => main(args), /^Error: usage: anonymize-results/);
  for (const [body, reason] of [
    ['', 'invalid JSON'],
    ['['.repeat(9000) + ']'.repeat(9000), 'invalid results contract'],
    [Buffer.from([0x22, 0xc3, 0x22]), 'invalid JSON'],
    ['{"private":', 'invalid JSON'],
    [String.raw`{"trades":[{"fx":{"source":"private","sour\u0063e":"source-1"}}]}`, 'duplicate JSON key'],
  ]) {
    fs.writeFileSync(input, body);
    for (const args of [[input, output], ['--check', input]])
      assert.throws(() => main(args), { message: reason + ' at $', exitCode: 2 });
  }
  assert.equal(fs.existsSync(output), false);
});

// Overlap isolated CLIs. Mutations of the same fixture stay sequential.
describe('Anonymizer CLI', { concurrency: 5 }, () => {
  const hook = `
      const open = fs.openSync, read = fs.readSync;
      let inputFd;
      fs.openSync = (path, ...args) => {
        const fd = open(path, ...args);
        if (path === input) inputFd = fd;
        return fd;
      };`;
  test('concurrent grow or rewrite fails without publishing', async t => {
    const { input, output, run } = fixture(t);
    const original = fs.readFileSync(input);
    for (const change of ["fs.appendFileSync(input, ' ')", "fs.writeFileSync(input, Buffer.alloc(bytes.length, 32))"]) {
      await run(`${hook}
        fs.readSync = (fd, bytes, ...rest) => {
          const n = read(fd, bytes, ...rest);
          if (fd !== inputFd) return n;
          ${change};
          return n;
        };`, 'input read failed');
      assert.equal(fs.existsSync(output), false);
      fs.writeFileSync(input, original);
    }
  });

  test('early EOF fails without publishing and short reads are assembled on retry', async t => {
    const { output, run } = fixture(t);
    await run(`${hook}
      fs.readSync = (fd, ...args) => {
        const n = read(fd, ...args);
        return fd === inputFd ? 0 : n;
      };`, 'input read failed');
    assert.equal(fs.existsSync(output), false);
    await run(`${hook}
      fs.readSync = (fd, bytes, offset, length, pos) =>
        read(fd, bytes, offset, fd === inputFd ? Math.min(7, length) : length, pos);`);
    assert.equal(assertAlreadyAnonymous(readResults(output)), true);
  });

  test('short writes and sync failures leave no partial output', async t => {
    const { output, run } = fixture(t);
    await run(`const write = fs.writeFileSync;
      fs.writeFileSync = fd => write(fd, 'short');`, 'output write failed');
    assert.equal(fs.existsSync(output), false);
    await run("fs.fsyncSync = () => { throw new Error('private error'); };", 'output write failed');
    assert.equal(fs.existsSync(output), false);
  });

  test('only synced output becomes visible and a racing destination is never unlinked', async t => {
    const { output, run } = fixture(t);
    await run(`fs.fsyncSync = () => fs.writeFileSync(output, 'other writer', { flag: 'wx' });`, 'output write failed');
    assert.equal(fs.readFileSync(output, 'utf8'), 'other writer');
    fs.unlinkSync(output);
    await run(`const sync = fs.fsyncSync;
      fs.fsyncSync = fd => {
        if (fs.existsSync(output)) throw new Error('premature publication');
        sync(fd);
      };`);
    assert.equal(fs.statSync(output).mode & 0o777, 0o600);
    assert.deepEqual(readResults(output), anonymizeResults(readResults(sample)).output);
  });

  test('neither side of the anonymizer follows a symlinked directory', async t => {
    const { dir, input, output, run } = fixture(t);
    const link = join(dir, 'alias');
    fs.symlinkSync(dir, link);
    await run('', 'input read failed', ['--check', join(link, 'input.json')]);
    await run('', 'output write failed', [input, join(link, 'output.json')]);
    assert.equal(fs.existsSync(output), false);
    assert.deepEqual(fs.readFileSync(input), fs.readFileSync(sample));
  });

  test('a long literal cannot exhaust the key scanner or hide a later duplicate', t => {
    const { input } = fixture(t);
    const literal = 'x'.repeat(8 * 1024 * 1024) + '" : {\\}';
    const member = JSON.stringify(literal);
    fs.writeFileSync(input, '{"note":' + member + '}');
    assert.equal(readResults(input).note, literal);
    fs.truncateSync(input, fs.statSync(input).size - 1);
    fs.appendFileSync(input, ',"no\\u0074e" \r\n :0}');
    assert.throws(() => readResults(input), { message: 'duplicate JSON key at $', exitCode: 2 });
  });
});
