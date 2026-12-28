import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { focusTermTips } from '../scripts/browser/term-focus.mjs';

test('term focus narrows live queries and shares visibility styles only within a single scan', async () => {
  const selectors = [], scans = [], focused = [];
  const term = 'a"b';
  const node = id => ({
    dataset: { term }, isConnected: true,
    focus() { focused.push(id); document.activeElement = this; },
    blur() {
      document.activeElement = null;
      if (id === 'first') nodes[1] = node('new');
    },
    getAttribute: name => name === 'aria-expanded' ? 'true' : 'hint tip',
  });
  const nodes = [node('first'), node('old')];
  const heading = { textContent: 'Heading' };
  const tip = { id: 'tip', classList: { contains: () => true }, querySelector: () => heading };
  const document = {
    hasFocus: () => true,
    querySelectorAll(selector) { selectors.push(selector); return nodes.slice(); },
    getElementById: () => tip,
  };
  const results = await runInNewContext(`(${focusTermTips})('#panel', heads)`, {
    document, heads: { [term]: 'Heading' },
    CSS: { escape(value) { assert.equal(value, term); return 'a\\"b'; } },
    __audit: { visible(el, styles) {
      if (el !== tip && el !== heading) scans.push(styles);
      return true;
    } },
  });
  assert.deepEqual(selectors, ['#panel [data-term]', '#panel [data-term="a\\"b"]']);
  assert.deepEqual(focused, ['first', 'new']);
  assert.deepEqual(Array.from(results, r => r.index), [0, 1]);
  assert.ok(results.every(r => !r.failed.length));
  assert.equal(scans.length, 4);
  assert.equal(scans[0], scans[1]);
  assert.notEqual(scans[1], scans[2]);
  assert.equal(scans[2], scans[3]);
});

test('a failed tip read still blurs the focused term', async () => {
  const node = {
    dataset: { term: 'a' },
    focus() { document.activeElement = this; },
    blur() { document.activeElement = null; },
  };
  const document = {
    querySelectorAll: () => [node],
    getElementById() { throw new Error('tip read failed'); },
  };
  await assert.rejects(runInNewContext(`(${focusTermTips})('', {})`, {
    document, __audit: { visible: () => true },
  }), /tip read failed/);
  assert.equal(document.activeElement, null);
});
