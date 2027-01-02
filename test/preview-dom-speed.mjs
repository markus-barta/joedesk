import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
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

test('Preview element reads only own data values once and creates class lists on demand', () => {
  // Count factory calls in a private copy, without hooks on the shared preview.
  const built = [], reads = [];
  const Element = runInNewContext(`(${htmlDocument('').constructor})`, {
    classList(node) { built.push(node); return {}; },
  });
  const attributes = {
    __proto__: { 'data-inherited': 'skip' },
    get class() { reads.push('class'); return 'row'; },
    get 'data-row-id'() { reads.push('id'); return '42'; },
  };
  const first = new Element('i', attributes), second = new Element('b');
  assert.deepEqual(reads, ['id']);
  assert.deepEqual(Object.entries(first.dataset), [['rowId', '42']]);
  // History's tooltip installs a stub before the first read.
  const tip = new Element('div'), stub = { add() {}, remove() {} };
  Object.assign(tip, { classList: stub });
  assert.equal(tip.classList, stub);
  assert.deepEqual(built, []);
  const list = first.classList;
  assert.equal(first.classList, list);
  assert.deepEqual(built, [first]);
  assert.notEqual(second.classList, list);
  first.classList = stub;
  assert.equal(first.classList, stub);
  assert.notEqual(second.classList, stub);
  assert.deepEqual(built, [first, second]);
});

test('Preview element class lists follow attribute edits and validate tokens before writing', () => {
  const doc = htmlDocument('<i class="old"></i><i></i>');
  const [node, sibling] = doc.children, list = node.classList;
  assert.equal(list.contains('old'), true);
  node.setAttribute('class', 'a\tb a');
  assert.equal(list.contains('old'), false);
  assert.equal(list.toggle('a', true), true);
  assert.equal(list.toggle('c', false), false);
  assert.equal(node.getAttribute('class'), 'a\tb a');
  list.add('b', 'c');
  list.remove('a', 'missing');
  assert.equal(node.getAttribute('class'), 'b c');
  assert.equal(list.toggle('c'), false);
  assert.equal(list.toggle('d'), true);
  assert.equal(list.toggle('b', false), false);
  assert.equal(list.toggle('e', true), true);
  assert.throws(() => list.add('f', ''), { name: 'SyntaxError' });
  assert.throws(() => list.remove('d', 'a b'), { name: 'InvalidCharacterError' });
  assert.throws(() => list.contains('\n'), { name: 'InvalidCharacterError' });
  assert.throws(() => list.toggle('', false), { name: 'SyntaxError' });
  assert.equal(node.getAttribute('class'), 'd e');
  node.removeAttribute('class');
  assert.equal(list.contains('e'), false);
  list.add('new');
  assert.equal(node.classList, list);
  assert.equal(node.getAttribute('class'), 'new');
  assert.equal(sibling.getAttribute('class'), null);
  doc.innerHTML = '<i class="replacement"></i>';
  assert.notEqual(doc.firstElementChild.classList, list);
  list.add('detached');
  assert.equal(doc.firstElementChild.getAttribute('class'), 'replacement');
});

test('Preview element datasets are ordered, independent snapshots with ordinary own properties', () => {
  const html = '<i data-row-id="first" data-label="A &amp; B" data-empty data-rowId="last" ' +
    'data-extra--flag="x" data-__proto__="plain" data-constructor="name"></i><b></b><b></b>';
  const doc = htmlDocument(html), [node, first, second] = doc.children;
  const expected = [['rowId', 'last'], ['label', 'A & B'], ['empty', ''], ['extra-Flag', 'x'],
    ['__proto__', 'plain'], ['constructor', 'name']];
  const data = node.dataset;
  node.setAttribute('data-rowId', 'changed');
  node.removeAttribute('data-label');
  assert.equal(node.dataset, data);
  assert.equal(Object.getPrototypeOf(data), Object.prototype);
  assert.deepEqual(Object.entries(data), expected);
  data.__proto__ = 'edited';
  delete data.constructor;
  assert.equal(data.__proto__, 'edited');
  assert.equal(data.constructor, Object);
  assert.equal(node.getAttribute('data-__proto__'), 'plain');
  first.dataset.extra = 'local';
  assert.deepEqual(second.dataset, {});
  doc.innerHTML = html;
  assert.deepEqual(Object.entries(doc.firstElementChild.dataset), expected);
  assert.deepEqual(doc.children[1].dataset, {});
  assert.equal(data.__proto__, 'edited');
});
