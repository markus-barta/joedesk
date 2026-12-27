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

test('one screen scan agrees with independent reads before and after layout and style changes', () => {
  const boxes = new Map(), styles = new Map();
  let queries = 0, pseudo = 0, broken = false;
  const count = (map, el) => map.set(el, (map.get(el) ?? 0) + 1);
  class Element {
    nodeType = 1;
    isConnected = true;
    id = '';
    childNodes = [];
    classList = { contains: () => false };
    dataset = {};
    clientWidth = 20;
    constructor(parentElement, tagName, className, text = '') {
      Object.assign(this, { parentElement, tagName, className, textContent: text, innerText: text });
      parentElement?.childNodes.push(this);
      if (text) this.childNodes.push({ nodeType: 3, nodeValue: text, parentElement: this });
    }
    getBoundingClientRect() {
      count(boxes, this);
      return { width: this === main ? 0 : 20, height: 16, left: 0, top: 0, bottom: 16,
        right: broken && this === hidden ? 410 : 20 };
    }
    closest(selector) {
      if (selector === 'svg' && (this === axis || this === svg)) return svg;
      if (selector.startsWith('.term,') && this === term) return term;
      if (selector === '[data-clamp]' || selector === '[title]') return this === clamp ? clamp : null;
      return null;
    }
    matches() { return false; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    hasAttribute() { return false; }
    getAttribute() { return null; }
  }
  const body = new Element(null, 'BODY', ''), main = new Element(body, 'MAIN', 'page');
  const term = new Element(main, 'BUTTON', 'term', 'Rate'), hidden = new Element(main, 'DIV', 'invisible', 'Hidden');
  hidden.id = 'outside';
  const svg = new Element(main, 'svg', 'chart'), axis = new Element(svg, 'text', 'axis', 'Day');
  svg.dataset = { ylo: '0', yhi: '1' };
  const clamp = new Element(main, 'DIV', 'status', 'Ready');
  clamp.dataset.clamp = '1';
  clamp.title = clamp.innerText;
  const elements = [main, term, hidden, svg, axis, clamp];
  const document = {
    body, documentElement: { clientWidth: 390, scrollWidth: 390 }, querySelector: () => main,
    querySelectorAll(selector) {
      if (selector === 'body *') { queries++; return elements; }
      if (selector.startsWith('button') || selector === '.term') return [term];
      if (selector === 'svg[data-ylo]') return [svg];
      if (selector === '[data-clamp]') return [clamp];
      throw Error(selector);
    },
    createRange: () => ({ selectNodeContents() {}, getClientRects: () => [] }),
  };
  const page = audit({ document, Element, innerWidth: 390, getComputedStyle(el, part) {
    if (part) {
      assert.equal(el, term);
      assert.equal(part, '::after');
      pseudo++;
      return { content: broken ? 'none' : '""', position: 'absolute', left: '-12px', right: '-12px', top: '-14px', bottom: '-14px' };
    }
    count(styles, el);
    return { opacity: el === hidden ? 0 : 1, display: 'inline', paddingLeft: '16px', backgroundColor: 'rgb(255,255,255)',
      color: broken && el === term ? 'rgb(255,255,255)' : 'rgb(0,0,0)', fill: broken ? 'rgb(255,255,255)' : 'rgb(0,0,0)',
      lineHeight: '16px', whiteSpace: 'nowrap', overflowX: 'hidden', textOverflow: el === clamp || broken ? 'ellipsis' : 'clip',
      fontStyle: broken ? 'italic' : 'normal', textDecorationStyle: 'dotted', textDecorationThickness: '1px',
      textUnderlineOffset: '3px', textDecorationColor: 'rgba(0,0,0,0.4)' };
  } });
  const read = api => structuredClone({
    text: api.text(), terms: api.terms(), charts: api.charts(), h: api.horizontal(), contrast: api.contrast(),
    targets: api.targets(), gui: api.gui27(), clipping: api.clipping(), clamps: api.clamps(),
  });
  function compare() {
    const expected = read(page);
    boxes.clear(); styles.clear(); queries = pseudo = 0;
    const actual = read(page.screenScan());
    assert.deepEqual(actual, expected);
    assert.equal(queries, 1);
    assert.equal(pseudo, 1);
    for (const el of elements) assert.equal(boxes.get(el), 1, el.className);
    for (const el of [body, ...elements]) assert.equal(styles.get(el), 1, el.className);
    return actual;
  }
  const pass = compare();
  assert.deepEqual(pass.text.map(p => p.text), ['Rate', 'Day', 'Ready']);
  assert.equal(pass.terms.length, 1);
  assert.equal(pass.charts.length, 1);
  assert.deepEqual([pass.contrast, pass.targets, pass.gui.italics, pass.clipping, pass.h.wide], [[], [], [], [], []]);
  assert.ok(pass.clamps[0].ok);
  broken = true;
  clamp.title = 'Short';
  const fail = compare();
  assert.deepEqual(fail.contrast.map(f => f.text), ['Rate', 'Day']);
  assert.deepEqual(fail.targets, [{ el: 'BUTTON.term', text: 'Rate', w: 20, h: 16 }]);
  assert.deepEqual(fail.gui.italics, ['term', 'status']);
  assert.deepEqual(fail.clipping, [{ el: 'term', why: 'ellipsis' }]);
  assert.deepEqual(fail.h.wide, ['DIV.invisible#outside 410']);
  assert.equal(fail.clamps[0].ok, false);
});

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
