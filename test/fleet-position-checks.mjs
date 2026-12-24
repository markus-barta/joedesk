import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { promisify } from 'node:util';

const run = promisify(execFile);

// One isolated checkout per mutation, so the real CLIs can overlap without
// a later edit racing an earlier preflight. execFile settles on child close.
function fixture(t, name, inputs) {
  const dir = mkdtempSync(join(tmpdir(), 'paper checks-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path => join(dir, path);
  const script = `scripts/check-${name}.mjs`;
  for (const path of ['scripts/check-static.mjs', script, ...inputs]) {
    mkdirSync(dirname(file(path)), { recursive: true });
    copyFileSync(new URL('../' + path, import.meta.url), file(path));
  }
  async function refuses(expected) {
    await assert.rejects(run(process.execPath, [file(script)], { timeout: 10000 }), error => {
      assert.equal(error.killed, false);
      assert.equal(error.signal, null);
      assert.equal(error.code, 1, expected);
      assert.equal(error.stdout, '');
      assert.equal(error.stderr.trim(), `check-${name}: ${expected}`);
      return true;
    });
  }
  return { file, refuses };
}

const actions = 'public/joe/fleet-config-actions.schema.json';
const fleet = t => fixture(t, 'fleet-config', ['package.json', 'fleet-config.mjs', actions,
  'public/joe/fleet-config.schema.json', 'public/joe/fleet-config.example.json',
  'docs/joe-fleet-config-secrets.md', 'docs/fleet-config-human.md', 'docs/fleet-config-scatter-map.md']);

describe('fleet and position preflight', { concurrency: 3 }, () => {
  const keysError = 'Fleet action changed keys must be bounded, unique and redacted';
  for (const [name, change, message] of [
    ['extra field', a => { a.properties.extra = {}; }, 'Fleet action schema must require exactly the eight audit fields'],
    ['numeric revision', a => { a.properties.revAfter.type.push('number'); }, 'Fleet action revAfter must allow only null or a six-digit revision'],
    ['blank key', a => { a.properties.changedKeys.items.enum.push(' '); }, keysError],
    ['duplicate keys allowed', a => { a.properties.changedKeys.uniqueItems = false; }, keysError],
  ]) test(`fleet check rejects an invalid audit schema (${name})`, async t => {
    const { file, refuses } = fleet(t);
    const schema = JSON.parse(readFileSync(file(actions)));
    change(schema.$defs.action);
    writeFileSync(file(actions), JSON.stringify(schema));
    await refuses(message);
  });

  test('fleet check rejects revision rollover', async t => {
    const { file, refuses } = fleet(t);
    renameSync(file('fleet-config.mjs'), file('original.mjs'));
    writeFileSync(file('fleet-config.mjs'), `
      export * from './original.mjs';
      import { nextFleetRevision as next } from './original.mjs';
      export const nextFleetRevision = rev => rev === 'fc-999999' ? 'fc-000000' : next(rev);
    `);
    await refuses('Fleet Config must reject advancing revision fc-999999');
  });

  const hole = 'rows?.length === 3 && !(1 in rows)';
  for (const [condition, replacement, message] of [
    [hole, '{ ok: true, errors: [] }', 'hole between per-desk positions: expected rejection'],
    [hole, '{ ok: false, errors: [] }', 'hole between per-desk positions: validator must return a boolean ok consistent with its errors array'],
    ["rows?.[1]?.desk === 'joel'", '{ ok: true, errors: [] }', 'second position mismatches its parent desk: expected rejection'],
  ]) test(`position check catches ${message}`, async t => {
    const { file, refuses } = fixture(t, 'position-contract', ['validate.mjs', 'docs/examples/joe-data.sample.json']);
    renameSync(file('validate.mjs'), file('original.mjs'));
    writeFileSync(file('validate.mjs'), `
      export { validIsoTimestamp } from './original.mjs';
      import { validateHouseholdSnapshot as check } from './original.mjs';
      export const validateHouseholdSnapshot = value => {
        const rows = value.desks[0].positions;
        return ${condition} ? ${replacement} : check(value);
      };
    `);
    await refuses(message);
  });
});
