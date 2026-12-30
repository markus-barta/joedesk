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
    run: () => exec(process.execPath, [script], { timeout: 10000, killSignal: 'SIGKILL' }).catch(error => {
      if (!Number.isInteger(error.code)) throw error;
      return error;
    }),
  };
}

// Overlap isolated CLIs. Mutations of the same fixture stay sequential.
describe('Board UI checks', { concurrency: 5 }, () => {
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
  });

  test('each literal layout marker is rejected in its own file', async t => {
    const { put, run } = fixture(t);
    put('probe.html', 'Stack GRIDSTACK');
    put('joe-version.js', '// phone-order ▲');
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
    const { read, put, run } = fixture(t);
    put('probe.js', `// "TODO"
const FIXME = 'TODO_more';
const a = "TO/* removed */DO";
const b = 'JOED-123';
const c = \`OPS-266\`;`);
    const result = await run();
    assert.equal(result.code, 1);
    assert.deepEqual(result.stderr.trimEnd().split('\n'), ['"TODO', "'JOED-123", '`OPS-266'].map(
      body => `check-joe-ui: probe.js: implementer string in copy (${body})`));
    put('probe.js', '');
    put('terms.js', read('terms.js') + "\nconst probes = ['OPS-2660', 'OPS-266 TODO', 'OPS-266'];");
    const terms = await run();
    assert.equal(terms.code, 1);
    assert.deepEqual(terms.stderr.trimEnd().split('\n'), ['OPS-2660', 'OPS-266 TODO'].map(
      body => `check-joe-ui: terms.js: implementer string in copy ('${body})`));
  });

  test('empty sources and malformed dictionary and host exports give stable, value-free failures', async t => {
    const { read, put, run } = fixture(t);
    for (const [name, content, message] of [
      ['index.html', ' \n', 'index.html: nonempty source required'],
      ['terms.js', 'export const TERMS = null;', 'terms.js: invalid term dictionary'],
      ['host.js', "throw new Error('private');", 'host.js: invalid UI module'],
      ['host.js', "export const isCanonicalJoeHost = () => { throw Error('private'); };", 'host.js: invalid host gate'],
      ['host.js', "export const isCanonicalJoeHost = name => name === 'example.com' ? 0 : 1;", 'host gate: the production host is canonical'],
    ]) {
      const original = read(name);
      put(name, content);
      const result = await run();
      assert.equal(result.code, 1);
      assert.equal(result.stdout, '');
      assert.equal(result.stderr, 'check-joe-ui: ' + message + '\n');
      put(name, original);
    }
  });

  test('standalone source errors follow filename order and terms need explanation text', async t => {
    const { read, put, run } = fixture(t);
    put('z.js', Buffer.from([255]));
    put('A.js', Buffer.from([255]));
    const invalid = await run();
    assert.equal(invalid.code, 1);
    assert.equal(invalid.stderr, 'check-joe-ui: A.js: invalid UTF-8\n');
    put('z.js', '');
    put('A.js', "term('probe')");
    put('terms.js', read('terms.js').replace('Object.freeze({', "Object.freeze({probe: ['label', '  '],"));
    const result = await run();
    assert.equal(result.code, 1);
    assert.equal(result.stderr, 'check-joe-ui: term "probe" has no explanation\n');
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
    assert.deepEqual(errors, [
      'check-joe-ui: probe.css: text glyph used as an icon (→)',
      'check-joe-ui: probe.html: text glyph used as an icon (★)',
    ]);
  });
});

async function rejectShell(board, html, problems) {
  board.put('index.html', html);
  const result = await board.run();
  assert.equal(result.code, 1, problems[0][1]);
  assert.equal(result.stdout, '');
  const expected = problems.map(([attribute, reason]) => {
    const at = html.indexOf(attribute);
    assert.notEqual(at, -1, attribute);
    const lines = html.slice(0, at).split('\n');
    return `check-joe-ui: index.html:${lines.length}:${lines.at(-1).length + 1}: ${reason}\n`;
  });
  assert.equal(result.stderr, expected.join(''));
}

test('shell references reject duplicate IDs with and without a dangling link', async t => {
  const board = fixture(t);
  const html = board.read('index.html');
  await rejectShell(board, html.replace('id="histFollowHelp"', 'id="histFollow"'), [
    ['aria-describedby="histFollowHelp"', 'missing aria-describedby target'],
    ['id="histFollow">', 'duplicate id'],
  ]);
  await rejectShell(board, html.replace('id="histLive"', 'id="histChart"'), [
    ['id="histChart" aria-live', 'duplicate id'],
  ]);
});

test('shell references reject broken accessible names, controls, labels and icons on the board', async t => {
  const board = fixture(t);
  const html = board.read('index.html');
  for (const [from, to, reason] of [
    ['aria-describedby="histFollowHelp"', 'aria-describedby="missingHelp"', 'missing aria-describedby target'],
    ['aria-controls="histControls"', 'aria-controls="missingControls"', 'missing aria-controls target'],
    ['aria-labelledby="privateTitle"', 'aria-labelledby="missingTitle"', 'missing aria-labelledby target'],
    ['for="histAxisMin"', 'for="missingMin"', 'missing label for target'],
    ['href="#i-logo"', 'href="#missingLogo"', 'missing use href target'],
    ['href="#i-logo"', 'href="#histLive"', 'use href target is not an SVG symbol'],
  ]) {
    assert.ok(html.includes(from), from);
    await rejectShell(board, html.replace(from, to), [[to, reason]]);
  }
});

test('shell references accept the shipped Account heading, forward lists, repeated targets and benign lookalikes', async t => {
  const { read, put, run } = fixture(t);
  const html = read('index.html');
  assert.match(html, /<section [^>]*id="acctHero" aria-labelledby="acctTitle"><\/section>/);
  const clean = await run();
  assert.equal(clean.code ?? 0, 0, clean.stderr);
  assert.equal(clean.stderr, '');
  const summary = JSON.parse(clean.stdout);
  assert.equal(summary.ok, true);
  assert.ok(summary.files > 0 && summary.terms > 0);

  put('index.html', html.replace('id="acctHero" aria-labelledby="acctTitle"', "aria-labelledby='acctTitle'\n id='acctHero'") + `
    <!-- <div id="histLive" aria-controls="missing"><use href="#unknown"> -->
    <SCRIPT data-text=">">const x = '<p id="histLive" aria-describedby="missing">';</SCRIPT>
    <style>.sample::before { content: '<label for="missing" id="histLive">'; }</style>
    <div title='> <b id="histLive" aria-controls="missing">' data-id="histLive"
         data-aria-labelledby="unknown" data-aria-describedby="unknown" data-aria-controls="unknown"
         ARIA-LABELLEDBY = 'first  Second\tfirst' aria-describedby=" Second
           first " aria-controls='first Second'></div>
    <label data-for="missing" for = 'first'></label><input id="first"><p ID='Second'></p>
    <label-extra for="missing"></label-extra><div for="missing"></div><a href="#missing"></a>
    <svg><use data-href="#missing" href='#later'/><use href="other.svg#unknown"/>
      <use-extra href="#missing"/><symbol id='later'/></svg>`);
  const result = await run();
  assert.equal(result.code ?? 0, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, clean.stdout);
});

test('shell references resolve every ARIA list member case-sensitively in source order', async t => {
  const board = fixture(t);
  await rejectShell(board, `<button title="a > b"
    aria-labelledby = 'first Second last'
    aria-describedby="FIRST\tfirst\n last missing"
    aria-controls='first last hidden'></button>
    <p id="first"></p><p id="second"></p><p id="last"></p>`, [
    ['aria-labelledby', 'missing aria-labelledby target (item 2)'],
    ['aria-describedby', 'missing aria-describedby target (item 1)'],
    ['aria-describedby', 'missing aria-describedby target (item 4)'],
    ['aria-controls', 'missing aria-controls target (item 3)'],
  ]);
});

test('shell references limit the dynamic heading to the Account section and its naming attribute', async t => {
  const board = fixture(t);
  for (const [tag, id, attribute, reason] of [
    ['div', 'acctHero', 'aria-labelledby="acctTitle"', 'missing aria-labelledby target'],
    ['section', 'acctHero2', 'aria-labelledby="acctTitle"', 'missing aria-labelledby target'],
    ['section', 'acctHero', 'aria-labelledby="accttitle"', 'missing aria-labelledby target'],
    ['section', 'acctHero', 'aria-describedby="acctTitle"', 'missing aria-describedby target'],
    ['section', 'acctHero', 'aria-controls="acctTitle"', 'missing aria-controls target'],
    ['section', 'acctHero', 'aria-labelledby="acctTitle absent"', 'missing aria-labelledby target (item 2)'],
  ]) {
    await rejectShell(board, `<${tag} id="${id}" ${attribute}></${tag}>`, [[attribute, reason]]);
  }
});

test('shell references reject empty declarations, lists, single targets and local fragments', async t => {
  await rejectShell(fixture(t), `<p id=""></p><p id='  '></p><p id></p>
    <label for=' '></label><div aria-labelledby="" aria-controls aria-describedby="\n "></div>
    <svg><use href=""/><use href='#'/><use href="  "/></svg>`, [
    ['id=""', 'empty id'], ["id='  '", 'empty id'], ['id>', 'empty id'],
    ['for=', 'empty label for'], ['aria-labelledby', 'empty aria-labelledby'],
    ['aria-controls', 'empty aria-controls'], ['aria-describedby', 'empty aria-describedby'],
    ['href=""', 'empty use href'], ["href='#'", 'empty use href'], ['href="  "', 'empty use href'],
  ]);
});

test('shell references ignore declarations in lookalikes, raw text and other sources', async t => {
  const board = fixture(t);
  board.put('probe.js', `const template = '<div id="fromJs"></div>';`);
  await rejectShell(board, `<!-- <p id="comment"> -->
    <script>const text = '<p id="script">';</script>
    <style>p::after { content: '<p id="style">'; }</style>
    <p data-id="data" title="> id='title'"></p>
    <label for="fromJs"></label>
    <div aria-controls="comment script style data title"></div>
    <symbol id="outside"></symbol>
    <svg><symbol-extra id="other"/><use href="#outside"/><use href="#other"/></svg>`, [
    ['for="fromJs"', 'missing label for target'],
    ...[1, 2, 3, 4, 5].map(i => ['aria-controls', `missing aria-controls target (item ${i})`]),
    ['href="#outside"', 'use href target is not an SVG symbol'],
    ['href="#other"', 'use href target is not an SVG symbol'],
  ]);
});

test('shell references follow existing diagnostics without echoing source text', async t => {
  const { put, run } = fixture(t);
  put('index.html', '<!-- gridstack -->\n<label for="private > value">Bottom</label>');
  const result = await run();
  assert.equal(result.code, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, 'check-joe-ui: no layout manager or layout storage\n' +
    'check-joe-ui: index.html:2:8: missing label for target\n');
});
