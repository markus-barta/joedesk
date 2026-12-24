import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../scripts/browser/audit.js', import.meta.url), 'utf8');
function audit(context) {
  const window = {};
  runInNewContext(source, { window, ...context });
  return window.__audit;
}

test('Desk rects retain DOM indices and measure each box once, refreshing visibility after a toggle', () => {
  let boxes = 0, parentReads = 0, opacity = 1;
  class Element {
    isConnected = true;
    constructor(parentElement, width) { Object.assign(this, { parentElement, width }); }
    getBoundingClientRect() { boxes++; return { width: this.width, height: 15, top: 5, left: 10 }; }
  }
  const parent = new Element(null, 0), children = [parent, new Element(parent, 10), new Element(parent, 20)];
  const page = audit({ Element, scrollY: 3, document: { querySelectorAll: () => children },
    getComputedStyle(el) { if (el === parent) parentReads++; return { opacity: el === parent ? opacity : 1 }; } });
  assert.deepEqual(structuredClone(page.rects(['.detail'])), [
    { key: '.detail#1', width: 10, height: 15, top: 8, left: 10 },
    { key: '.detail#2', width: 20, height: 15, top: 8, left: 10 },
  ]);
  assert.deepEqual([boxes, parentReads], [3, 1]);
  opacity = 0;
  assert.equal(page.rects(['.detail']).length, 0);
  assert.deepEqual([boxes, parentReads], [6, 2]);
  opacity = 1;
  const overlap = page.rects(['.detail', 'section span']);
  assert.deepEqual(Array.from(overlap, r => r.key), ['.detail#1', '.detail#2', 'section span#1', 'section span#2']);
  assert.deepEqual([boxes, parentReads], [9, 3], 'one measurement per element, including zero-sized ancestors');
  children[1].width = 10.001;
  assert.equal(page.rects(['.detail'])[0].width, 10.001, 'the next frame takes a fresh measurement');
  assert.deepEqual(children.filter(page.visible), children.slice(1), 'array callback arguments cannot replace the measured box');
});

test('contrast composites a shared translucent background once per scan for HTML and SVG text', () => {
  class Element {
    isConnected = true;
    constructor(parentElement, textContent, tagName = 'SPAN') {
      Object.assign(this, { parentElement, textContent, tagName, childNodes: [{ nodeType: 3, nodeValue: textContent }] });
    }
    getBoundingClientRect() { return { width: 40, height: 10 }; }
    closest(selector) { return selector === 'svg' && this.tagName === 'text' ? this.parentElement : null; }
  }
  const body = new Element(null, ''), panel = new Element(body, ''), svg = new Element(panel, '', 'svg');
  const labels = [new Element(panel, 'amount'), new Element(panel, 'day'), new Element(svg, 'axis', 'text')];
  let reads = 0, labelStyles = 0, background = 'rgba(0, 0, 0, 0.5)';
  const page = audit({ Element, document: { body, querySelectorAll: () => labels }, getComputedStyle(el) {
    if (labels.includes(el)) labelStyles++;
    return {
      opacity: 1, color: 'rgb(128, 128, 128)', fill: 'rgb(0, 0, 0)',
      get backgroundColor() {
        if (el === panel) { reads++; return background; }
        return el === body ? 'rgb(255,255,255)' : 'transparent';
      },
    };
  } });
  const failures = () => Array.from(page.contrast(), f => [f.text, f.ratio]);
  assert.deepEqual(failures(), [['amount', 1.01], ['day', 1.01]]);
  assert.equal(reads, 1);
  background = 'rgb(0,0,0)';
  assert.deepEqual(failures(), [['axis', 1]]);
  assert.equal(reads, 2);
  assert.equal(labelStyles, labels.length * 2, 'one style per label per scan, including visibility and background');
});

test('standalone and full clipping scans enforce the same caption height tolerance and visibility', () => {
  let height = 32.5;
  class Element {
    isConnected = true;
    title = 'Unavailable for J';
    textContent = this.title;
    closest() { return null; }
    matches(selector) { return selector === '.primary-caption.day-caption'; }
    getAttribute() { return null; }
    getBoundingClientRect() { return { width: 120, height }; }
  }
  const caption = new Element();
  const context = {
    document: { querySelectorAll: () => [caption] }, matchMedia: () => ({ matches: false }),
    getComputedStyle: () => ({ opacity: 1, webkitLineClamp: '2', overflowY: 'hidden', lineHeight: '16px' }),
  };
  const page = audit({ Element, ...context });
  const standalone = runInNewContext(`({ ${page.clipping} })`, { ...context, visible: el => !el.hidden });
  const failures = () => [page.clipping().length, standalone.clipping().length];
  assert.deepEqual(failures(), [0, 0]);
  height = 32.51;
  assert.deepEqual(failures(), [1, 1]);
  caption.hidden = true;
  assert.deepEqual(failures(), [0, 0]);
});

test('clipping measures each visible label once per scan and catches a transient fractional overhang', () => {
  let boxes = 0, styles = 0, right = 21;
  class Element {
    isConnected = true;
    tagName = 'DIV';
    className = 'amount';
    clientWidth = 20;
    textContent = 'EUR';
    childNodes = [{ nodeType: 3, nodeValue: 'E' }, { nodeType: 3, nodeValue: 'UR' }];
    closest() { return null; }
    matches() { return false; }
    getBoundingClientRect() { boxes++; return { width: 20, height: 10, left: 0, right: 20 }; }
  }
  const label = new Element();
  const page = audit({ Element, document: {
    querySelectorAll: () => [label],
    createRange: () => ({
      selectNodeContents(node) { assert.equal(node, label); },
      getBoundingClientRect: () => ({ left: 0, width: right, right }),
    }),
  }, getComputedStyle() { styles++; return { display: 'block', opacity: 1, overflowX: 'visible' }; } });
  assert.equal(page.clipping().length, 0);
  right += 0.01;
  assert.deepEqual(Array.from(page.clipping(), failure => failure.text), ['EUR']);
  right = 20;
  assert.equal(page.clipping().length, 0);
  assert.deepEqual([boxes, styles], [3, 3]);
});

test('the card sweep catches a transient fault and restores titles and original nodes on success and failure', () => {
  const state = {}, term = {}, age = {};
  let builds = 0, fail = false, reads = 0;
  const status = {
    childNodes: [state], title: null,
    set textContent(text) { this.childNodes = [text]; },
    getAttribute() { return this.title; }, removeAttribute() { this.title = null; },
    replaceChildren(...nodes) { this.childNodes = nodes; },
  };
  const hb = {
    childNodes: [term],
    set innerHTML(_) { builds++; this.childNodes = [age]; },
    querySelector: () => age, replaceChildren(...nodes) { this.childNodes = nodes; },
    getBoundingClientRect() {
      if (fail && age.textContent === 'long') throw Error('failed measurement');
      return { top: 0, bottom: 10, left: 50, right: 80, height: 10 };
    },
  };
  const stateBox = { getBoundingClientRect: () => ({ top: 0, bottom: 10, left: 0, right: 45 }) };
  const header = {
    closest: () => ({ id: 'desk-j', getBoundingClientRect: () => ({ right: 100 }) }),
    querySelector: selector => ({ '.state': stateBox, '.state > span': status, '.hb': hb })[selector],
    getBoundingClientRect() { reads++; return { height: status.title === 'middle' ? 21 : 20 }; },
  };
  const page = audit({ document: { querySelectorAll: () => [header] }, getComputedStyle: () =>
    ({ lineHeight: '10px', textOverflow: 'ellipsis', overflowX: 'hidden', whiteSpace: 'nowrap' }) });
  const run = () => page.deskHeaders([['first', 'short'], ['middle', 'long'], ['last', 'short']]);
  const restored = () => {
    assert.equal(status.childNodes[0], state);
    assert.equal(status.title, null);
    assert.equal(hb.childNodes[0], term);
  };
  assert.deepEqual(structuredClone(run()), [{ card: 'desk-j', texts: 'middle · long', faults: ['height 20 → 21'] }]);
  assert.deepEqual([builds, reads], [1, 4]);
  restored();
  fail = true;
  assert.throws(run, /failed measurement/);
  restored();
});
