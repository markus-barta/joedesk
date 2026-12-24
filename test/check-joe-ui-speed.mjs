import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';

// Exercise the real CLI and its exit status against a disposable board.
const exec = promisify(execFile);
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'check-joe-ui-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const board = join(root, 'public/joe');
  const script = join(root, 'scripts/check-joe-ui.mjs');
  cpSync(new URL('../public/joe/', import.meta.url), board, { recursive: true });
  cpSync(new URL('../scripts/check-joe-ui.mjs', import.meta.url), script);
  return {
    read: name => readFileSync(join(board, name), 'utf8'),
    put: (name, text) => writeFileSync(join(board, name), text),
    run: () => exec(process.execPath, [script], { timeout: 10000 }).catch(error => {
      if (!Number.isInteger(error.code)) throw error;
      return error;
    }),
  };
}

// Overlap isolated CLIs. Mutations of the same fixture stay sequential.
describe('Board UI checks', { concurrency: 3 }, () => {
  test('layout markers match literally within each source and never across files', async t => {
    const { put, run } = fixture(t);
    const baseline = await run();
    assert.equal(baseline.code ?? 0, 0, baseline.stderr);
    const { files, terms } = JSON.parse(baseline.stdout);
    put('probe.css', 'Grid');
    put('probe.html', 'Stack GRIDSTACK');
    put('joe-version.js', '// phone-order ▲');
    const clean = await run();
    assert.equal(clean.code ?? 0, 0, clean.stderr);
    assert.deepEqual(JSON.parse(clean.stdout), { ok: true, files: files + 2, terms });
    for (const [file, marker] of [
      ['probe.css', 'GridStack'], ['probe.html', 'gridstack'],
      ['probe.js', 'layout-v1'], ['probe.js', 'phone-order'],
    ]) {
      put(file, marker);
      const result = await run();
      assert.equal(result.code, 1, marker);
      assert.equal(result.stderr, 'check-joe-ui: no layout manager or layout storage\n', marker);
      put(file, '');
    }
  });

  test('copy scan keeps comment stripping, quote boundaries and the terms-only exception', async t => {
    const { put, run } = fixture(t);
    put('probe.js', `// "TODO"
const FIXME = 'TODO_more';
const a = "TO/* removed */DO";
const b = 'JOED-123';
const c = \`OPS-266\`;`);
    const result = await run();
    assert.equal(result.code, 1);
    assert.deepEqual(result.stderr.trimEnd().split('\n'), ['"TODO', "'JOED-123", '`OPS-266'].map(
      body => `check-joe-ui: probe.js: implementer string in copy (${body})`));
  });

  test('the facade must export both read APIs and inert rows must include their opening tag', async t => {
    const { read, put, run } = fixture(t);
    const desk = read('desk.js');
    const validation = "export { validateBoardSettings } from './board-settings-validation.js';\n";
    put('board-settings.js', validation.repeat(2));
    put('desk.js', desk.replace('<div class="prow" data-keep=', '<button class="prow" data-keep='));
    const result = await run();
    assert.equal(result.code, 1);
    assert.match(result.stderr, /page facade exports only/);
    assert.match(result.stderr, /kept rows stay inert/);
    put('desk.js', desk.replace('data-keep=', 'data-renamed='));
    const renamed = await run();
    assert.equal(renamed.code, 1);
    assert.match(renamed.stderr, /kept rows stay inert/);
  });

  test('one diagnostic per file names its first glyph and layout errors still follow', async t => {
    const { put, run } = fixture(t);
    put('probe.css', '/* → ▲ */');
    put('probe.html', '<p>★ →</p>');
    put('probe.js', '// gridstack and phone-order');
    const result = await run();
    assert.equal(result.code, 1);
    assert.equal(result.stdout, '');
    const errors = result.stderr.trimEnd().split('\n');
    assert.equal(errors.pop(), 'check-joe-ui: no layout manager or layout storage');
    assert.deepEqual(errors.sort(), [
      'check-joe-ui: probe.css: text glyph used as an icon (→)',
      'check-joe-ui: probe.html: text glyph used as an icon (★)',
    ]);
  });
});
