import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { htmlDocument } from './fixtures/preview-dom.mjs';

const source = readFileSync(new URL('../public/joe/host.js', import.meta.url), 'utf8');
const markup = readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8');
const primary = 'https://cs0.barta.cm/joe/';
const home = 'http://hsb1.lan/joe/';
const caller = new URL('http://joedesk.example.test/other/path?identity=reader&draft=sample#results');

// Each import runs the actual module initializer, including on an already enhanced card.
let instance = 0;
async function initialize(document, location) {
  if (document) globalThis.document = document;
  if (location) globalThis.location = location;
  try {
    return await import(`data:text/javascript,${encodeURIComponent(source)}#${++instance}`);
  } finally {
    delete globalThis.document;
    delete globalThis.location;
  }
}

test('standalone host import needs no DOM and keeps the exact host decision', async () => {
  const { isCanonicalJoeHost } = await initialize();
  for (const host of ['cs0.barta.cm', 'CS0', 'HSB1.LAN', 'hsb1', 'localhost', '127.0.0.1', '::1', '[::1]',
    '100.64.0.0', '100.127.255.255', 'desk.hsb1.tail.ts.net']) {
    assert.equal(isCanonicalJoeHost(host), true, host);
  }
  for (const host of [caller.hostname, 'cs0.barta.cm.example', 'hsb1.lan.', '100.63.255.255', '100.128.0.0',
    '100.64.0.01', 'other-hsb1.ts.net', 'hsb1..ts.net', null, ['cs0']]) {
    assert.equal(isCanonicalJoeHost(host), false);
  }
});

test('missing location and canonical pages leave the existing card alone', async () => {
  const doc = htmlDocument(markup);
  const gate = doc.getElementById('privateGate');
  const lan = gate.querySelector('a');
  const attributes = { ...lan.attributes };
  for (const hostname of [undefined, 'cs0.barta.cm', 'hsb1.lan', '127.0.0.1', '100.64.0.1', 'hsb1.ts.net']) {
    await initialize(doc, hostname && { hostname });
    assert.equal(gate.hidden, true);
    assert.deepEqual(gate.querySelectorAll('a'), [lan]);
    assert.deepEqual(lan.attributes, attributes);
    assert.equal(lan.textContent, 'Open the board on hsb1.lan');
  }
});

test('missing gate, card or LAN link leaves unrelated buttons alone', async () => {
  await initialize(undefined, caller);
  const link = `<a class="btn" href="${home}">Other</a>`;
  for (const html of [`<div class="private-card">${link}</div>`, `<section id="privateGate">${link}</section>`,
    `<section id="privateGate"><div class="private-card"></div></section>${link}`]) {
    const doc = htmlDocument(html);
    await initialize(doc, caller);
    assert.equal(doc.textContent, 'Other');
    assert.equal(doc.querySelectorAll('a').length, 1);
    assert.deepEqual(doc.querySelector('a').attributes, { class: 'btn', href: home });
  }
});

test('private card offers fixed, named links in natural focus order and keeps the LAN icon on re-entry', async () => {
  const doc = htmlDocument(markup);
  const gate = doc.getElementById('privateGate');
  const lan = gate.querySelector('a');
  const icon = lan.querySelector('svg');
  // Supply the two mutations missing from the selector fixture.
  doc.createElement = tag => htmlDocument(`<${tag}></${tag}>`).firstElementChild;
  lan.replaceChildren = (...children) => { lan.children = children; };

  await initialize(doc, caller);
  const links = gate.querySelectorAll('a');
  assert.deepEqual(links.map(a => [a.getAttribute('href'), a.textContent]), [
    [primary, 'Open the primary board (HTTPS)'],
    [home, 'Open on the home network'],
  ]);
  assert.equal(links[1], lan);
  assert.equal(links[0].classList.contains('primary'), true);
  for (const link of links) {
    assert.ok(link.classList.contains('btn'));
    assert.equal(link.getAttribute('rel'), 'noreferrer');
    assert.equal(link.getAttribute('referrerpolicy'), 'no-referrer');
    for (const attr of ['aria-label', 'aria-hidden', 'tabindex', 'autofocus', 'ping', 'onclick']) {
      assert.equal(link.hasAttribute(attr), false, attr);
    }
  }
  assert.equal(gate.hidden, true);
  assert.equal(doc.activeElement, null);
  doc.activeElement = lan;
  await initialize(doc, new URL('http://another.example.test/path?draft=second#settings'));
  const again = gate.querySelectorAll('a');
  assert.equal(again.length, 2);
  assert.equal(again[0], links[0]);
  assert.equal(again[1], lan);
  assert.equal(lan.querySelector('svg'), icon);
  assert.equal(icon.getAttribute('aria-hidden'), 'true');
  assert.equal(doc.activeElement, lan);
});
