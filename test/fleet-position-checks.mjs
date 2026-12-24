import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

// Keep each CLI's real preflight and diagnostics while changing one input
// at a time in a minimal, disposable checkout.
function fixture(t, name, inputs) {
  const dir = mkdtempSync(join(tmpdir(), 'paper checks-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path => join(dir, path);
  const script = `scripts/check-${name}.mjs`;
  for (const path of ['scripts/check-static.mjs', script, ...inputs]) {
    mkdirSync(dirname(file(path)), { recursive: true });
    copyFileSync(new URL('../' + path, import.meta.url), file(path));
  }
  function refuses(expected) {
    const result = spawnSync(process.execPath, [file(script)], { encoding: 'utf8', timeout: 10000 });
    assert.ifError(result.error);
    assert.equal(result.status, 1, expected);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr.trim(), `check-${name}: ${expected}`);
  }
  return { file, refuses };
}

test('fleet check rejects extra audit fields, weakened revision types and revision rollover', t => {
  const actions = 'public/joe/fleet-config-actions.schema.json';
  const { file, refuses } = fixture(t, 'fleet-config', ['package.json', 'fleet-config.mjs', actions,
    'public/joe/fleet-config.schema.json', 'public/joe/fleet-config.example.json',
    'docs/joe-fleet-config-secrets.md', 'docs/fleet-config-human.md', 'docs/fleet-config-scatter-map.md']);
  const original = readFileSync(file(actions));
  for (const [change, message] of [
    [a => { a.properties.extra = {}; }, 'Fleet action schema must require exactly the eight audit fields'],
    [a => { a.properties.revAfter.type.push('number'); }, 'Fleet action revAfter must allow only null or a six-digit revision'],
    [a => { a.properties.changedKeys.items.enum.push(' '); }, 'Fleet action changed keys must be bounded, unique and redacted'],
  ]) {
    const schema = JSON.parse(original);
    change(schema.$defs.action);
    writeFileSync(file(actions), JSON.stringify(schema));
    refuses(message);
  }
  writeFileSync(file(actions), original);
  renameSync(file('fleet-config.mjs'), file('original.mjs'));
  writeFileSync(file('fleet-config.mjs'), `
    export * from './original.mjs';
    import { nextFleetRevision as next } from './original.mjs';
    export const nextFleetRevision = rev => rev === 'fc-999999' ? 'fc-000000' : next(rev);
  `);
  refuses('Fleet Config must reject advancing revision fc-999999');
});

test('position check catches a validator that skips nested holes or contradicts its own errors', t => {
  const { file, refuses } = fixture(t, 'position-contract', ['validate.mjs', 'docs/examples/joe-data.sample.json']);
  renameSync(file('validate.mjs'), file('original.mjs'));
  for (const [replacement, message] of [
    ['{ ok: true, errors: [] }', 'expected rejection'],
    ['{ ok: false, errors: [] }', 'validator must return a boolean ok consistent with its errors array'],
  ]) {
    writeFileSync(file('validate.mjs'), `
      export { validIsoTimestamp } from './original.mjs';
      import { validateHouseholdSnapshot as check } from './original.mjs';
      export const validateHouseholdSnapshot = value => {
        const rows = value.desks[0].positions;
        return rows?.length === 3 && !(1 in rows) ? ${replacement} : check(value);
      };
    `);
    refuses('hole between per-desk positions: ' + message);
  }
});
