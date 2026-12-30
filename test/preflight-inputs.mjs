import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { checkAdoption, validateAdoption } from '../scripts/check-adoption.mjs';

function temporary(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'joed-preflight-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const exec = promisify(execFile);
const script = name => fileURLToPath(new URL('../scripts/' + name + '.mjs', import.meta.url));
const rejected = (cli, args, reason) => assert.rejects(
  exec(process.execPath, [cli, ...args], { timeout: 5000 }),
  { code: 1, stdout: '', stderr: 'Data preparation failed: ' + reason + '\n' },
);

// Drain every child before changing or removing the shared read-only fixture,
// including when an assertion fails.
async function rejectCases(cli, cases) {
  for (let i = 0; i < cases.length; i += 3) {
    const results = await Promise.allSettled(cases.slice(i, i + 3).map(([args, reason]) => rejected(cli, args, reason)));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }
}

describe('Input preflight', { concurrency: 4 }, () => {
  test('bad preparation arguments and sources fail before loading any store or contract code', async t => {
    const dir = temporary(t), cli = join(dir, 'prepare-data.mjs');
    fs.copyFileSync(script('prepare-data'), cli);
    await rejectCases(cli, [
      [['verify', dir], 'offline_writers_must_be_stopped'],
      [['constructor', '--offline', dir], 'usage'],
      [['check-fleet', cli], 'directory_required'],
      [['backup', '--offline', dir, join(dir, 'out'), 'unknown'], 'backup_schema_required'],
      [['restore', '--offline', dir, join(dir, 'out'), 'constructor'], 'rollback_data_incompatible'],
      [['migrate-v2', '--offline', dir, '  ', cli, 'private'], 'usage'],
      [['verify', '--offline', dir, 'extra'], 'usage'],
      [['__proto__', '--offline', dir], 'usage'],
      [['backup', '--offline', dir, join(dir, 'out'), 'v1 '], 'backup_schema_required'],
    ]);
    assert.deepEqual(fs.readdirSync(dir), ['prepare-data.mjs']);
  });

  test('preflight rejects source aliases and non-regular live or backup inputs before importing store code', async t => {
    const dir = temporary(t), cli = join(dir, 'prepare-data.mjs'), source = join(dir, 'store');
    fs.copyFileSync(script('prepare-data'), cli);
    fs.mkdirSync(source);
    fs.symlinkSync(source, join(dir, 'alias'));
    fs.symlinkSync(cli, join(source, 'fleet-config-actions.json'));
    await rejectCases(cli, [
      [['check-fleet', join(dir, 'alias') + '/.'], 'directory_required'],
      [['check-fleet', source], 'backup_file_invalid'],
      [['verify', '--offline', source], 'backup_file_invalid'],
    ]);
    fs.mkdirSync(join(source, 'backup-manifest.json'));
    await rejected(cli, ['check-fleet', source], 'backup_file_invalid');
    assert.deepEqual(fs.readdirSync(source).sort(), ['backup-manifest.json', 'fleet-config-actions.json']);
    fs.unlinkSync(join(source, 'fleet-config-actions.json'));
    await rejected(cli, ['check-fleet', source], 'backup_file_invalid');
    assert.deepEqual(fs.readdirSync(source), ['backup-manifest.json']);
  });

  test('aggregate UI checks read shared package sources exactly once', async () => {
    const shared = ['package.json', 'public/joe/app.js', 'public/joe/index.html']
      .map(path => fileURLToPath(new URL('../' + path, import.meta.url)));
    const preload = `
      import io from 'node:fs/promises';
      import { syncBuiltinESMExports } from 'node:module';
      const read = io.readFile, seen = new Set(), shared = new Set(${JSON.stringify(shared)});
      io.readFile = (file, ...args) => {
        if (shared.has(file)) {
          if (seen.has(file)) throw Error('repeated UI read');
          seen.add(file);
        }
        return read(file, ...args);
      };
      syncBuiltinESMExports();
      process.on('exit', () => { if (seen.size !== shared.size) process.exitCode = 1; });
    `;
    const run = await exec(process.execPath, ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64'),
      script('check-static')], { timeout: 10000 });
    assert.equal(run.stderr, '');
    assert.match(run.stdout, /"terms":/);
  });

  test('standalone UI checks reject linked or malformed sources and inherited term names', async t => {
    const root = temporary(t), cli = join(root, 'scripts/check-joe-ui.mjs'), board = join(root, 'public/joe');
    fs.cpSync(script('check-joe-ui'), cli);
    fs.cpSync(new URL('../public/joe/', import.meta.url), board, { recursive: true });
    const file = join(board, 'probe.js');
    const fails = pattern => assert.rejects(exec(process.execPath, [cli], { timeout: 5000 }),
      { code: 1, stderr: pattern, stdout: '' });
    fs.symlinkSync('host.js', file);
    await fails(/probe.js: regular file required/);
    fs.unlinkSync(file);
    fs.writeFileSync(file, Buffer.from([255]));
    await fails(/probe.js: invalid UTF-8/);
    fs.writeFileSync(file, "term('constructor')");
    await fails(/term "constructor" has no explanation/);
    fs.renameSync(board, board + '-actual');
    fs.symlinkSync(board + '-actual', board);
    await fails(/public\/joe: real directory required/);
  });

  test('an invalid migration receipt fails before opening a missing private snapshot', async t => {
    const dir = temporary(t);
    await rejectCases(script('prepare-data'), ['2026-02-29T12:00:00.000Z', '2024-02-29T24:00:00.000Z',
      '2024-02-29T23:59:59.999'].map(receipt => [
      ['migrate-v2', '--offline', dir, join(dir, 'out'), join(dir, 'private'), receipt], 'migration_receipt_required',
    ]));
    assert.deepEqual(fs.readdirSync(dir), []);
  });
});

// Package runs first in the aggregate. Only its inputs are needed to prove
// a broken shell stops both CLIs before any success output.
function startupFixture(t) {
  const root = temporary(t);
  for (const name of ['scripts/check-static.mjs', 'scripts/check-package.mjs', 'package.json', 'release.json',
    'release/preparation.json', 'Dockerfile', 'default.nix', 'server.mjs', 'time.mjs', 'market-calendar.json',
    'fleet-config.mjs', 'validate.mjs', 'contracts', 'public/joe', 'docs/examples']) {
    fs.cpSync(new URL('../' + name, import.meta.url), join(root, name), { recursive: true });
  }
  const index = join(root, 'public/joe/index.html');
  const html = fs.readFileSync(index, 'utf8');
  const { version } = JSON.parse(fs.readFileSync(join(root, 'package.json'), 'utf8'));
  const base = '<base href="/joe/">';
  const map = '<script type="importmap">';
  const css = `<link rel="stylesheet" href="./app.css?v=${version}">`;
  const classic = `<script defer src="./joe-version.js?v=${version}"></script>`;
  const app = `<script type="module" src="./app.js?v=${version}"></script>`;
  const run = name => exec(process.execPath, [join(root, 'scripts/check-' + name + '.mjs')], { timeout: 5000 });
  async function fails(changed, reason, aggregate = false) {
    assert.ok(changed !== html, 'missing mutation for ' + reason);
    fs.writeFileSync(index, changed);
    for (const name of aggregate ? ['package', 'static'] : ['package']) {
      await assert.rejects(run(name), { code: 1, stdout: '', stderr: 'check-package: ' + reason + '\n' });
    }
  }
  async function passes(changed) {
    fs.writeFileSync(index, changed);
    const { stdout, stderr } = await run('package');
    assert.equal(stderr, '');
    assert.equal(JSON.parse(stdout).version, version);
    return stdout;
  }
  return { html, version, base, map, css, classic, app, fails, passes };
}

const baseError = 'index.html needs one <base href="/joe/"> before relative loads';
const cssError = 'index.html needs an enabled app.css stylesheet link';
const classicError = 'index.html needs a deferred classic joe-version.js script';
const moduleError = 'index.html needs an app.js module script without async or nomodule';
const orderError = 'index.html app.js must follow the import map and joe-version.js';

test('package startup rejects the nine broken dashboard loads', async t => {
  const { html, version, base, map, css, classic, app, fails } = startupFixture(t);
  const missingApp = `index.html must load ./app.js?v=${version}`;
  await fails(html.replace(base, '<base href="/other/">'), baseError, true);
  await fails(html.replace(app, app.replace('src=', 'data-src=')), missingApp);
  await fails(html.replace(app, app.replace('module', 'application/json')), moduleError);
  await fails(html.replace(app, app.replace(version, version + 'x')), missingApp, true);
  await fails(html.replace(css, css.replace('stylesheet', 'preload')), cssError);
  await fails(html.replace(css, css.replace('<link', '<link disabled')), cssError, true);
  await fails(html.replace(classic, ''), `index.html must load ./joe-version.js?v=${version}`, true);
  await fails(html.replace(app, app + app), 'index.html needs exactly one app.js script');
  await fails(html.replace(app, '').replace(map, app + map), orderError, true);
});

test('package startup preserves missing, commented and import map diagnostics', async t => {
  const { html, version, map, css, app, fails } = startupFixture(t);
  for (const replacement of ['', `<!-- ${app} -->`]) {
    await fails(html.replace(app, replacement), `index.html must load ./app.js?v=${version}`, true);
  }
  await fails(html.replace(css, ''), `index.html must load ./app.css?v=${version}`);
  await fails(html.replace(map, '<script data-type="importmap">'), 'index.html needs exactly one import map');
  await fails(html.replace(map, '<script src="PRIVATE" type="importmap">'), 'index.html import map must be inline');
  await fails(html.replace('/joe/app.js?v=', '/joe/app.js?v=stale').replace(app, app.replace('<script', '<script src="PRIVATE"')),
    `import map must pin /joe/app.js to version ${version}`, true);
});

test('package startup rejects late, duplicate and conflicting declarations', async t => {
  const { html, version, base, map, css, classic, app, fails } = startupFixture(t);
  await fails(html.replace(base, '').replace(css, css + base), baseError);
  await fails(html.replace(base, '<base href="/other/">' + base), baseError);
  await fails(html.replace(base, '<base href="/joe/" HREF="/other/">'), 'index.html <base> has duplicate attributes');
  await fails(html.replace(css, css + css.replace(version, 'old')), 'index.html needs exactly one app.css link');
  await fails(html.replace(css, css.replace('<link', '<link rel="preload"')), 'index.html <link> has duplicate attributes');
  await fails(html.replace(classic, classic + classic), 'index.html needs exactly one joe-version.js script');
  await fails(html.replace(app, app.replace('<script', '<script SRC="PRIVATE"')), 'index.html <script> has duplicate attributes');
  await fails(html.replace(app, app.replace('" src=', '"async src=')), 'index.html <script> has invalid attributes');
  await fails(html.replace(app, '').replace(classic, app + classic), orderError);
  await fails(html.replace(classic, '').replace(app, '').replace(map, classic + app + map), orderError);
});

test('package startup rejects ineffective attributes and misleading URLs', async t => {
  const { html, version, base, css, classic, app, fails } = startupFixture(t);
  await fails(html.replace(base, '<base data-href="/joe/">'), baseError);
  for (const rel of ['data-rel="stylesheet"', 'rel="alternate stylesheet"', 'rel="stylesheet" disabled="false"',
    'rel="stylesheet" media="print"', 'rel="stylesheet" type="text/plain"']) {
    await fails(html.replace(css, css.replace('rel="stylesheet"', rel)), cssError);
  }
  await fails(html.replace(css, css.replace('href=', 'data-href=')), `index.html must load ./app.css?v=${version}`);
  await fails(html.replace(css, css.replace(version, version + '#x')), `index.html must load ./app.css?v=${version}`);
  for (const attrs of ['data-defer', 'defer async', 'defer nomodule', 'defer type="module"']) {
    await fails(html.replace(classic, classic.replace('defer', attrs)), classicError);
  }
  await fails(html.replace(classic, classic.replace(version, version + '&x')), `index.html must load ./joe-version.js?v=${version}`);
  for (const attrs of ['data-type="module"', 'type="module" async', 'type="module" nomodule']) {
    await fails(html.replace(app, app.replace('type="module"', attrs)), moduleError);
  }
  await fails(html.replace(app, `<script type="module" title='> src="./app.js?v=${version}"'></script>`),
    `index.html must load ./app.js?v=${version}`);
});

test('package startup ignores inert markup and accepts multiline, reordered and quoted attributes', async t => {
  const { html, version, base, map, css, classic, app, fails, passes } = startupFixture(t);
  const clean = await passes(html);
  const decoys = `<!-- ${base}${css}${app} -->
    <meta name="example" content='> ${app}'>
    <script>const text = '${base}${css}${app.split('</script>')[0]}';</script>
    <style>/* ${map}{}${app}${css} */</style>
    <template><template>${base}</template><script>"</template>"</script>${map}{}</script>${classic}${css}${app}</template>`;
  await fails(html.replace(app, decoys), `index.html must load ./app.js?v=${version}`);
  const formatted = html.replace(map, `<script data-hint=">"\n TYPE = 'importmap'>`)
    .replace(css, `<link href='./app.css?v=${version}'\n data-note="disabled >" REL = 'stylesheet' />`)
    .replace(classic, `<script src='./joe-version.js?v=${version}'\n type="text/javascript" defer=""></script>`)
    .replace(app, `<SCRIPT data-async="true"\n SRC = './app.js?v=${version}' type='module'></SCRIPT>`)
    .replace(base, `${decoys}<BASE href = '/joe/'>`);
  assert.equal(await passes(formatted), clean);
});

test('adoption rejects a sparse decision list and a dangling Git marker cannot bypass source verification', t => {
  const root = temporary(t), dir = join(root, 'adoption');
  const at = '2026-10-19T16:00:00Z';
  const record = {
    schema: 'joedesk.adoption.v1', version: 'test', version_scheme: 'test', release_channel: 'test', release_sequence: 1,
    source: { commit: 'a'.repeat(40), tree: 'b'.repeat(40) }, contract_set_sha256: 'c'.repeat(64),
    release_set_sha256: 'd'.repeat(64), image_digest: 'sha256:' + 'e'.repeat(64), validation_run_id: '1',
    decisions: ['d4509143-261d-4bd4-8de0-439fe0d80b2b'],
    deployment: { deployed_at: at, operator_ticket: 'OPS-1', rollback_reference: 'test' },
    live_checks: Object.fromEntries(['joed_live_check', 'ops_t76_live', 'smoke_release', 'spoof_check']
      .map(key => [key, { status: 'pass', checked_at: at }])),
    markus_ui_look: { status: 'confirmed', checked_at: at }, adopted_at: at,
  };
  assert.throws(() => validateAdoption({ ...record, decisions: Array(1) }), /adoption_decisions_invalid/);
  fs.mkdirSync(dir);
  fs.writeFileSync(join(dir, 'test.json'), JSON.stringify(record));
  const check = () => checkAdoption({ root, active: record, reservation: record, contractSet: record.contract_set_sha256 });
  assert.deepEqual(check(), record);
  fs.symlinkSync('absent', join(root, '.git'));
  assert.throws(check, /adoption_source_commit_invalid/);
});
