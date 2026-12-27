import assert from 'node:assert/strict';
import { test } from 'node:test';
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
