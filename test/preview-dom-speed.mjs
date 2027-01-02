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

test('Preview class lists keep compound matches in selector order across live, independent trees', () => {
  const html = '<main class="pop on"><b class="tapped"></b><i class="pre-pop pop-up on"></i>' +
    '<div class="tapped\u00a0pop\u2003on on"><i class="on\tpop"></i></div><b class="pop only"></b></main>';
  const a = htmlDocument(html).firstElementChild, b = htmlDocument(html).firstElementChild;
  const selector = ' .pop.on, .tapped, .pop.on, .pop.on.on ';
  compareQueries(a, selector);
  compareQueries(b, selector);
  const [early, lookalike, both, partial] = a.children;
  early.removeAttribute('class');
  lookalike.setAttribute('class', 'on\npop');
  both.remove();
  partial.classList.add('tapped');
  compareQueries(a, selector);
  compareQueries(b, selector);
  a.innerHTML = '<i class="pop"></i><b class="on pop-up untapped"></b>';
  compareQueries(a, selector);
});

test('Preview class lists keep oversized selectors and propagate a later class read failure', () => {
  const name = 'x'.repeat(2048);
  const doc = htmlDocument(`<b class="pop on"></b><i class="${name}"></i><em></em>`);
  const failure = new Error('late class read');
  const last = doc.children.at(-1);
  const selectors = ['.pop.on, .tip', `.${name}, .pop.on, .tip`];
  for (const selector of selectors) compareQueries(doc, selector);
  Object.defineProperty(last.attributes, 'class', { get() { throw failure; } });
  for (const selector of selectors) {
    assert.throws(() => doc.querySelectorAll(selector), error => error === failure);
    assert.throws(() => doc.querySelector(selector), error => error === failure);
  }
});

test('Preview class lists skip splitting 512 misses and still check whole-token candidates', t => {
  // Observe only the private Element's splits, leaving the test runner's strings alone.
  const { Element, strings } = runInNewContext(`({ Element: (${htmlDocument('').constructor}), strings: String.prototype })`);
  const root = new Element();
  const misses = Array.from({ length: 512 }, (_, i) => `row ${i} pre-pop pop-up on tip-off pre-tip`);
  const candidates = ['row tip', 'row pop only', 'row on\u2003pop'];
  const classes = [...misses, ...candidates], reads = [];
  root.children = classes.map(value => new Element('i', { get class() { reads.push(value); return value; } }, root));
  const splits = t.mock.method(strings, 'split');
  const actual = root.querySelectorAll('.pop.on, .tip');
  const splitClasses = splits.mock.calls.map(call => call.this).filter(value => value.startsWith('row '));
  assert.deepEqual(reads, classes);
  assert.equal(splitClasses.length, candidates.length);
  assert.deepEqual(splitClasses, candidates);
  assert.equal(actual.length, 2);
  assert.equal(actual[0], root.children.at(-1));
  assert.equal(actual[1], root.children.at(-3));
});

function checkMixed(root, selector, expected) {
  compareQueries(root, selector);
  const actual = root.querySelectorAll(selector);
  assert.equal(actual.length, expected.length, selector);
  expected.forEach((node, i) => assert.equal(actual[i], node, selector));
}

test('Preview mixed lists keep the first matching selector, then tree order within each selector', () => {
  const doc = htmlDocument('<b class="hit"></b><i class="next\t on on\nhit" data-n></i>' +
    '<i class="on\u00a0next"></i><b data-n="0"></b><u class="next"></u>');
  const [early, both, late, attr, partial] = doc.children;
  checkMixed(doc, ' .absent, .next.on.on ,\n[data-n], .hit, .next.on.on, .next, b ', [both, late, attr, early, partial]);
  checkMixed(doc, '[data-n], .next.on, .hit, [data-n]', [both, attr, late, early]);
});

test('Preview mixed chains restrict results to descendants but can match ancestors above the root', () => {
  const doc = htmlDocument('<main class="outer"><section class="zone" data-show><b class="digit"></b>' +
    '<div class="tile on"><i class="digit"></i><em><b class="digit hot"></b></em></div></section>' +
    '<b class="digit" data-show></b></main>');
  const root = doc.firstElementChild.firstElementChild;
  const [plain, tile] = root.children, [inner, wrapper] = tile.children, deep = wrapper.firstElementChild;
  checkMixed(root, '.outer\t.zone  .tile.on\n b, .tile .digit, .digit, [data-show]', [deep, inner, plain]);
  checkMixed(root, '[data-show] em .digit.hot, .tile .tile b, .missing', [deep]);
  checkMixed(root, '.tile .tile b, .missing .digit, [data-show]', []);
});

test('Preview mixed queries see edits, removal and replacement independently in each document', () => {
  const html = '<div class="box"><i class="row on"></i><b data-x></b></div>';
  const a = htmlDocument(html), b = htmlDocument(html), box = a.firstElementChild;
  const [first, second] = box.children, [other, sibling] = b.firstElementChild.children;
  const selector = '.box .row.on, [data-x]';
  checkMixed(a, selector, [first, second]);
  checkMixed(b, selector, [other, sibling]);
  first.classList.remove('on');
  second.removeAttribute('data-x');
  checkMixed(a, selector, []);
  first.setAttribute('data-x', '');
  second.classList.add('row', 'on');
  checkMixed(a, selector, [second, first]);
  second.remove();
  checkMixed(a, selector, [first]);
  a.innerHTML = html;
  const [replacement, next] = a.firstElementChild.children;
  assert.notEqual(replacement, first);
  checkMixed(a, selector, [replacement, next]);
  checkMixed(b, selector, [other, sibling]);
});

test('Preview mixed fallback keeps child, scope, negation and lazy selector failures', () => {
  const doc = htmlDocument('<div><svg></svg><b class="skip"></b><b data-x="yes"></b></div><svg></svg>');
  const [parent, direct] = doc.children, [nested, skip, keep] = parent.children;
  checkMixed(doc, ':scope > svg, div > b, svg', [direct, skip, keep, nested]);
  checkMixed(doc, 'b:not(.skip), [data-x="yes"], .skip', [keep, skip]);
  checkMixed(doc, '.skip, ', [skip, parent, nested, keep, direct]);
  checkMixed(doc, '.bad:unknown .missing, [absent]', []);
  for (const [selector, invalid] of [
    ['.skip, .bad:unknown', '.bad:unknown'], ['.bad:unknown b, [data-x]', '.bad:unknown'], ['b, [broken', '[broken'],
  ]) {
    const message = `Unsupported test DOM selector: ${invalid}`;
    assert.throws(() => doc.querySelectorAll(selector), { message });
    assert.throws(() => doc.querySelector(selector), { message });
    checkMixed(htmlDocument(''), selector, []);
  }
});

test('Preview mixed lists still report a later read failure on an already matched node', () => {
  const doc = htmlDocument('<b class="hit"></b>');
  const failure = new Error('failed attribute read');
  Object.defineProperty(doc.firstElementChild.attributes, 'data-x', { get() { throw failure; } });
  assert.throws(() => doc.querySelectorAll('[data-x]'), failure);
  assert.throws(() => doc.querySelectorAll('.hit, [data-x]'), failure);
  assert.throws(() => doc.querySelector('.hit, [data-x]'), failure);
});

test('Preview mixed lists read each child collection once across all selectors', () => {
  const doc = htmlDocument('<section class="row">text<i class="num on"></i><em><b data-x></b></em></section>');
  const parts = ['.missing', '.num.on', '[data-x]', '.row .num', '.row em b', '.num', 'b'];
  const expected = [...new Set(parts.flatMap(part => doc.querySelectorAll(part)))];
  const nodes = [doc, ...doc.querySelectorAll('*')], reads = nodes.map(() => 0);
  nodes.forEach((node, i) => {
    const children = node.children;
    Object.defineProperty(node, 'children', { get() { reads[i]++; return children; } });
  });
  const actual = doc.querySelectorAll(parts.join(', '));
  assert.deepEqual(reads, nodes.map(() => 1));
  assert.equal(actual.length, expected.length);
  expected.forEach((node, i) => assert.equal(actual[i], node));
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

test('Preview tag repeats preserve attribute order, decoding and nesting in the original fragment', () => {
  const tag = `<MiX-Box a=old title="A > &lt;&amp;&quot;&#39;&nbsp;&gt;" A='x " y' disabled a=new data-key=bare&amp;x>`;
  const html = `<!Doctype html><!--${tag}--><ScRiPt>${tag}</ScRiPt><!bad>${tag}a&amp;<BR>b</MiX-Box>` +
    `${tag.slice(0, -1)}/>tail${tag}unclosed`;
  const doc = htmlDocument(html);
  assert.equal(doc.innerHTML, html);
  assert.equal(doc.textContent, 'a&btailunclosed');
  const [first, closed, text, last] = doc.children;
  assert.equal(text, 'tail');
  assert.equal(first.children[1].tagName, 'br');
  assert.equal(first.children[1].parentElement, first);
  assert.deepEqual(closed.children, []);
  assert.deepEqual(last.children, ['unclosed']);
  for (const node of [first, closed, last]) {
    assert.equal(node.tagName, 'mix-box');
    assert.equal(node.parentElement, doc);
    assert.deepEqual(Object.entries(node.attributes), [
      ['a', 'new'], ['title', `A > <&"'\u00a0>`], ['A', 'x " y'], ['disabled', ''], ['data-key', 'bare&x'],
    ]);
  }
});

test('Preview tag siblings, documents, replacements and insertions own their live state', () => {
  const tag = '<input id=field class=row data-field-name="A &amp; B" value=initial hidden>';
  const a = htmlDocument(tag + tag), b = htmlDocument(tag);
  const [first, sibling] = a.children, other = b.firstElementChild;
  first.classList.add('edited');
  first.dataset.fieldName = 'local';
  first.setAttribute('value', 'changed');
  first.hidden = false;
  first.value = 'typed';
  first.checked = true;
  first.style.color = 'red';
  a.insertAdjacentHTML('afterbegin', tag);
  const inserted = a.firstElementChild;
  assert.equal(a.querySelector('#field'), inserted);
  assert.equal(inserted.parentElement, a);
  assert.equal(other.parentElement, b);
  b.innerHTML = tag;
  const replacement = b.firstElementChild;
  assert.equal(replacement.parentElement, b);
  const nodes = [first, sibling, other, inserted, replacement];
  for (const key of ['attributes', 'dataset', 'classList', 'children', 'style']) {
    assert.equal(new Set(nodes.map(node => node[key])).size, nodes.length, key);
  }
  for (const node of [sibling, other, inserted, replacement]) {
    assert.deepEqual(node.attributes, { id: 'field', class: 'row', 'data-field-name': 'A & B', value: 'initial', hidden: '' });
    assert.deepEqual(node.dataset, { fieldName: 'A & B' });
    assert.deepEqual([node.value, node.checked, node.style.color], [undefined, undefined, undefined]);
  }
  inserted.removeAttribute('id');
  assert.equal(a.querySelector('#field'), first);
  assert.equal(first.classList.contains('edited'), true);
  assert.equal(first.value, 'typed');
});

// Count actual tag-name matches in an isolated DOM, without registering the
// fixture's module hooks again or patching the test runner's String prototype.
function tagProbe(t) {
  const source = readFileSync(new URL('./fixtures/preview-dom.mjs', import.meta.url), 'utf8');
  const dom = source.slice(source.indexOf('const decode =')).replaceAll('export function ', 'function ');
  const { parse, cache, strings } = runInNewContext(`${dom}
    ({ parse: htmlDocument, cache: openingTags, strings: String.prototype })`, { Buffer });
  const matches = t.mock.method(strings, 'match');
  return { parse, cache, parses: () => matches.mock.callCount() };
}

test('Preview tag reuse skips parsing only for exact tokens and keeps frozen descriptions', t => {
  const { parse, cache, parses } = tagProbe(t);
  const tokens = ['<x k="A">', '<X k="A">', '<x k="a">', "<x k='A'>", '<x k=A>', '<x  k="A">', '<x k="A"/>'];
  for (const token of tokens) {
    parse(token).firstElementChild.setAttribute('k', 'edited');
    const next = parse(token).firstElementChild;
    assert.equal(next.getAttribute('k'), token === '<x k="a">' ? 'a' : 'A');
    const entry = cache.get(token);
    assert.ok(Object.isFrozen(entry) && Object.isFrozen(entry.attributes));
    assert.notEqual(entry.attributes, next.attributes);
  }
  assert.deepEqual([...cache.keys()], tokens);
  assert.equal(parses(), tokens.length);
});

test('Preview tag cache bypasses oversized tokens and clears on the next miss at capacity', t => {
  const { parse, cache, parses } = tagProbe(t);
  const value = 'x'.repeat(246) + '\ud800';
  const edge = `<i k="${value}"/>`, large = `<i k="${value}!"/>`;
  assert.equal(edge.length, 256);
  const doc = parse(' '.repeat(65536) + edge + edge + large + large);
  assert.deepEqual(Array.from(doc.children.slice(1), n => n.attributes.k), [value, value, value + '!', value + '!']);
  assert.deepEqual([...cache.keys()], [edge]);
  assert.equal(parses(), 3);
  for (let i = 1; i < 2048; i++) parse(`<i k=${i}>`);
  assert.equal(cache.size, 2048);
  parse(edge);
  assert.equal(parses(), 2050);
  parse('<i k=overflow>');
  assert.deepEqual([...cache.keys()], ['<i k=overflow>']);
  assert.equal(parse(edge).firstElementChild.attributes.k, value);
  parse(edge);
  assert.equal(parses(), 2052);
});
