import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { htmlDocument } from './fixtures/preview-dom.mjs';
import { assertSignedOutPage, retainedDocument } from './fixtures/signed-out-cases.mjs';

const { createBoardFreeze } = await import('../public/joe/presentation.js');
const sections = ['acctHero', 'deskHero', 'desk-j', 'desk-joe', 'desk-joel', 'positions', 'kept',
  'rhero', 'tiles', 'breakdown', 'cal', 'daypanel', 'histChart', 'histCompare', 'jAcct', 'setMain',
  'systemMain', 'calSum'];

function preview(value) {
  const doc = htmlDocument('<body><aside id="signedOutBanner" hidden><strong>Waiting</strong>' +
    '<button data-sign-in-reload></button><span id="lastKnownLabel">Last known — signed out</span></aside>' +
    '<div id="app"><main id="main" aria-describedby="hint">' +
    '<h2 id="j-accounting" class="sec-h dot-live fade-in">A &amp; B</h2>' +
    '<input hidden value="initial"><option>€</option>' +
    sections.map(id => `<section id="${id}"></section>`).join('') + '</main></div></body>');
  doc.body = doc.querySelector('body');
  Object.assign(doc.querySelector('input'), { value, checked: false });
  doc.querySelector('option').selected = true;
  return doc;
}

test('preview retains ordered markup, raw strings and live properties across the board freeze', () => {
  const doc = preview('edited');
  const input = doc.querySelector('input'), option = doc.querySelector('option');
  // Describe the wire tuples independently of the preview parser and capture walk.
  const field = ['input', [['hidden', ''], ['value', 'initial']], 'edited', false, null, []];
  const choice = ['option', [], null, null, true, ['€']];
  const header = ['h2', [['id', 'j-accounting'], ['class', 'sec-h dot-live fade-in']], null, null, null, ['A &amp; B']];
  const main = ['main', [['id', 'main'], ['aria-describedby', 'hint']], null, null, null, [
    header, field, choice, ...sections.map(id => ['section', [['id', id]], null, null, null, []]),
  ]];
  const tree = ['body', [], null, null, null, [['div', [['id', 'app']], null, null, null, [main]]]];
  const warm = { headline: 'Waiting', reload: false, marked: false, label: 'Last known — signed out',
    inert: false, bannerInert: false, openDialogs: 0, motionClasses: 1, frozenSections: [], unmarkedHeaders: ['A & B'] };
  const frozen = { ...warm, headline: 'Signed out — data as of unknown (Vienna), not updating — reload to sign in',
    reload: true, marked: true, inert: true, motionClasses: 0, frozenSections: ['j-accounting', ...sections], unmarkedHeaders: [] };
  const check = (metadata, document = doc) => {
    const snapshot = retainedDocument(document);
    assert.deepEqual(snapshot, { dom: JSON.stringify(tree), ...metadata });
    return snapshot;
  };
  const before = check(warm);
  check(warm);
  const freeze = createBoardFreeze(doc, { signedOut: () => true, subscribe: () => () => {} });
  freeze.stop();
  for (let i = 0; i < 4; i++) assertSignedOutPage(check(frozen), before, 'preview');

  input.value = field[2] = 'hidden edit';
  const changed = check(frozen);
  const at = before.dom.indexOf('edited');
  assert.throws(() => assertSignedOutPage(changed, before, 'preview'),
    error => error.message.includes(`retained DOM differs at byte ${at};`) &&
      error.message.includes('edited') && error.message.includes('hidden edit'));
  input.checked = field[3] = true;
  check(frozen);
  option.selected = choice[4] = false;
  check(frozen);
  input.removeAttribute('hidden');
  input.setAttribute('hidden', '');
  field[1].reverse();
  check(frozen);
  doc.querySelector('h2').setAttribute('class', 'sec-h changed');
  header[1][1][1] = 'sec-h changed';
  check(frozen);

  Object.defineProperty(input, 'value', { configurable: true, get() { throw new Error('interrupted read'); } });
  assert.throws(() => retainedDocument(doc), /interrupted read/);
  assert.deepEqual(retainedDocument(doc, { markOnly: true }), { marked: true });
  Object.defineProperty(input, 'value', { value: 'recovered' });
  field[2] = 'recovered';
  check(frozen);

  const replacement = preview('replacement');
  field[1].reverse();
  field[2] = 'replacement';
  field[3] = false;
  choice[4] = true;
  header[1][1][1] = 'sec-h dot-live fade-in';
  check(warm, replacement);
});

test('preview reads ordered own attributes afresh after edits and getter failures', () => {
  const doc = preview('draft'), reads = [];
  const failure = new Error('interrupted attribute');
  let interrupted = false;
  const bag = {
    __proto__: { inherited: 'ignore' },
    get MiXeD() { reads.push('first'); return 0; },
    hidden: '', 10: 'ten', 2: 'two',
    get 'data-frozen-motion'() {
      reads.push('omitted');
      if (interrupted) throw failure;
      return 'ignored';
    },
    get mixed() { reads.push('last'); return false; },
    [Symbol('ignored')]: 'symbol',
  };
  Object.defineProperty(bag, 'private', { get() { assert.fail('non-enumerable getter'); } });
  doc.body.attributes = bag;
  const check = expected => {
    assert.deepEqual(JSON.parse(retainedDocument(doc).dom)[1], expected);
    assert.deepEqual(reads.splice(0), ['first', 'omitted', 'last']);
  };
  const start = [['2', 'two'], ['10', 'ten'], ['MiXeD', 0]];
  check([...start, ['hidden', ''], ['mixed', false]]);
  bag.hidden = 'changed';
  check([...start, ['hidden', 'changed'], ['mixed', false]]);
  delete bag.hidden;
  check([...start, ['mixed', false]]);
  bag.hidden = 'reinserted';
  check([...start, ['mixed', false], ['hidden', 'reinserted']]);

  interrupted = true;
  assert.deepEqual(retainedDocument(doc, { markOnly: true }), { marked: false });
  assert.deepEqual(reads, []);
  assert.throws(() => retainedDocument(doc), error => error === failure);
  assert.deepEqual(reads.splice(0), ['first', 'omitted']);
  interrupted = false;
  bag.hidden = 'recovered';
  check([...start, ['mixed', false], ['hidden', 'recovered']]);
});

test('preview compacts fresh entry pairs in place across omissions and normalization', () => {
  const doc = htmlDocument('<body><aside id="signedOutBanner" hidden><strong>Waiting</strong>' +
    '<span id="lastKnownLabel">Label</span></aside><div inert id="app" data-last-known>' +
    '<main id="main" aria-describedby="lastKnownLabel" hidden>A &amp; B</main></div></body>');
  doc.body = doc.querySelector('body');
  let motionReads = 0;
  const bag = Object.freeze({
    __proto__: null, 'data-frozen': '', class: 'one two',
    get 'data-frozen-motion'() {
      return ++motionReads === 1 ? 'initial' : 'one dot-live live-dot draw-in fade-in two';
    },
    inert: '', 'data-last-known': 'keep', ['__proto__']: 'literal',
  });
  doc.body.attributes = bag;
  const attrs = [['class', 'one dot-live live-dot draw-in fade-in two'], ['inert', ''],
    ['data-last-known', 'keep'], ['__proto__', 'literal']];
  const main = ['main', [['id', 'main'], ['hidden', '']], null, null, null, ['A &amp; B']];
  const app = ['div', [['id', 'app']], null, null, null, [main]];
  const tree = ['body', attrs, null, null, null, [app]];

  // Observe the actual injected capture on either side of serialization, without patching globals.
  let entries, kept, serialized;
  const capture = runInNewContext(`(${retainedDocument})`, {
    Object: { entries(raw) {
      const pairs = Object.entries(raw);
      if (raw === bag) {
        entries = pairs;
        kept = [pairs[1], pairs[3], pairs[4], pairs[5]];
        pairs.map = () => assert.fail('avoid mapping preview entries to temporary objects');
      }
      return pairs;
    } },
    JSON: { stringify(value) { serialized = value[1]; return JSON.stringify(value); } },
  });
  assert.equal(capture(doc).dom, JSON.stringify(tree));
  assert.equal(motionReads, 2, 'enumerate the omitted attribute, then read it live for class normalization');
  assert.equal(serialized, entries, 'reuse the fresh outer array');
  kept.forEach((pair, i) => assert.equal(serialized[i], pair, `reuse pair ${i} after compaction`));
});
