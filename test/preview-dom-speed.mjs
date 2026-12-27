import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { htmlDocument } from './fixtures/preview-dom.mjs';

// The original list query searched each selector separately, then deduplicated
// in selector order. Compare node identities, including the first match.
function compareQueries(root, selector) {
  const expected = [...new Set(selector.split(',').flatMap(s => root.querySelectorAll(s.trim())))];
  const actual = root.querySelectorAll(selector);
  assert.equal(actual.length, expected.length, selector);
  expected.forEach((node, i) => assert.equal(actual[i], node, selector));
  assert.equal(root.querySelector(selector), expected[0] ?? null, selector);
}

test('live ID and class queries agree with separate full walks on the shell and a changed shell', () => {
  const shell = readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8');
  const changed = shell.replace('</body>', '<div id="extra" class="tip on"><i class="pop on"></i></div></body>');
  assert.notEqual(changed, shell);
  for (const html of [shell, changed]) {
    const doc = htmlDocument(html);
    for (const selector of ['#app', '#extra', '#daySheet', '.screen, .dlg, .page, .screen',
      '.pop.on, .ctip.on, .tip.on, .bars-tap, .tapped, .panning', '#app .screen, dialog[open]']) {
      compareQueries(doc, selector);
    }
    assert.equal(doc.querySelector('#extra')?.tagName, html === changed ? 'div' : undefined);
    assert.throws(() => doc.querySelectorAll('.screen, .tip:unknown'), /Unsupported test DOM selector/);
  }
});

test('edits, duplicate IDs and form values stay local to each live tree', () => {
  const html = '<main><label class="row">A &amp; B<input id="item" data-field-name="a" class="on"></label><input id="item" class="row"></main>';
  const a = htmlDocument(html), b = htmlDocument(html);
  const [first, second] = a.querySelectorAll('#item'), other = b.querySelector('#item');
  compareQueries(a, '#item');
  assert.notEqual(first, other);
  first.value = 'alpha';
  first.checked = true;
  first.classList.add('row');
  first.dataset.fieldName = 'edited';
  other.value = 'beta';
  other.checked = false;
  other.setAttribute('title', 'other');
  assert.equal(first.title, '');
  assert.equal(other.dataset.fieldName, 'a');
  assert.equal(other.getAttribute('class'), 'on');
  assert.equal(other.closest('label').textContent, 'A & B');
  const main = a.querySelector('main');
  main.insertBefore(second, first.parentElement);
  assert.equal(a.querySelector('#item'), second);
  second.remove();
  assert.equal(main.querySelector('#item'), first);
  assert.deepEqual([first.value, first.checked], ['alpha', true]);
  main.innerHTML = '<div id="item" class="row\ton on">new</div>';
  assert.equal(a.querySelector('#item').textContent, 'new');
  assert.equal(b.querySelector('#item'), other);
  assert.deepEqual([other.value, other.checked], ['beta', false]);
  other.removeAttribute('id');
  assert.equal(b.querySelector('#item'), b.querySelector('main > input'));
  for (const doc of [a, b]) {
    compareQueries(doc, '#item');
    compareQueries(doc, '.row.on, .on, .row');
  }
});

test('a class list reads each class once and an ID lookup stops at the first match', () => {
  const doc = htmlDocument('<b class="on"></b><i id="x" class="tip on"></i><b id="x" class="on"></b>');
  const nodes = doc.querySelectorAll('*'), reads = [];
  for (const node of nodes) {
    const get = node.getAttribute.bind(node);
    node.getAttribute = key => { reads.push(key); return get(key); };
  }
  assert.equal(doc.querySelector('#x'), nodes[1]);
  assert.deepEqual(reads, ['id', 'id']);
  reads.length = 0;
  assert.deepEqual(doc.querySelectorAll('.tip.on, .on, .tip'), [nodes[1], nodes[0], nodes[2]]);
  assert.deepEqual(reads, ['class', 'class', 'class']);
});
