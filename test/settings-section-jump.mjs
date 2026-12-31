import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fleetSettingsControls, SETTINGS_SECTION_IDS, SYSTEM_SECTION_IDS } from '../scripts/browser/settings-checks.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const html = readFileSync(new URL('../public/joe/index.html', import.meta.url), 'utf8');

// Run just the section wiring against the real skeleton. The last two
// headings share one scroll limit, even after the viewport grows.
async function setup(t, screen, ids) {
  const doc = htmlDocument(html), events = new Map();
  doc.body = { dataset: { screen } };
  doc.documentElement = { dataset: {}, scrollHeight: ids.length * 320 + 200 };
  let phone = true, frame;
  const globals = {
    document: doc, scrollY: 0, innerHeight: 844, matchMedia: () => ({ matches: phone }),
    addEventListener: (type, fn) => events.set(type, fn),
    requestAnimationFrame: fn => { frame = fn; return 1; },
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => { if (old) Object.defineProperty(globalThis, key, old); else delete globalThis[key]; });
    globalThis[key] = value;
  }
  const page = await builders('settings.js', ['buildSkeleton', 'initSectionNav'], screen, 'addTerms(M.FIELD_TERMS);');
  page.buildSkeleton();
  const nav = doc.querySelector(`#scr-${screen} .set-nav`), button = nav.querySelector('button');
  const list = doc.getElementById(button.getAttribute('aria-controls')), links = nav.querySelectorAll('a');
  const listeners = [];
  for (const node of [doc, ...doc.querySelectorAll('.set-nav')]) {
    node.addEventListener = (type, fn) => listeners.push({ node, type, fn });
  }
  function dispatch(type, target, options = {}) {
    const e = { target, ...options, preventDefault() { this.defaultPrevented = true; } };
    for (const listener of listeners) {
      if (listener.type === type && listener.node.contains(target)) listener.fn(e);
    }
    return Boolean(e.defaultPrevented);
  }
  for (const el of [button, ...links, ...doc.querySelectorAll('.set-sec h2')]) {
    el.focus = () => { doc.activeElement = el; dispatch('focusin', el); };
  }
  nav.clientHeight = 108;
  doc.querySelector('header.top').clientHeight = 58;
  ids.forEach((id, i) => {
    const el = doc.getElementById(id), top = 200 + i * 320;
    el.getBoundingClientRect = () => ({ top: top - scrollY });
    el.scrollIntoView = () => { globalThis.scrollY = Math.min(top - (phone ? 114 : 74), doc.documentElement.scrollHeight - innerHeight); };
  });
  page.initSectionNav();
  const resize = mobile => { phone = mobile; events.get('resize')(); frame(); };
  const current = link => {
    assert.deepEqual(links.filter(a => a.hasAttribute('aria-current')).map(a => a.dataset.sec), [link.dataset.sec]);
    assert.deepEqual(links.filter(a => a.classList.contains('on')).map(a => a.dataset.sec), [link.dataset.sec]);
    assert.equal(button.querySelector('strong').textContent, link.textContent);
  };
  const expanded = open => {
    assert.equal(button.getAttribute('aria-expanded'), String(open));
    assert.equal(list.hidden, phone && !open);
    assert.equal(button.hidden, !phone);
  };
  return { doc, nav, button, links, list, dispatch, expanded, current, resize, page };
}

for (const [screen, ids] of [['settings', SETTINGS_SECTION_IDS], ['system', SYSTEM_SECTION_IDS]]) {
  test(`${screen} discloses its one canonical list and leaves modified links to the browser`, async t => {
    const { doc, nav, button, links, list, dispatch, expanded, current, resize } = await setup(t, screen, ids);
    assert.equal(button.getAttribute('type'), 'button');
    assert.equal(nav.querySelectorAll('button').length, 1);
    assert.equal(doc.querySelectorAll(`#${list.id}`).length, 1);
    assert.ok(nav.contains(list) && links.every(link => list.contains(link)));
    assert.deepEqual(links.map(a => a.getAttribute('href')), ids.map(id => `#${screen}/${id}`));
    assert.deepEqual(fleetSettingsControls(nav), []);
    current(links[0]);
    expanded(false);
    dispatch('click', button.querySelector('strong'));
    expanded(true);
    links[1].focus();
    for (const modifier of ['altKey', 'ctrlKey', 'shiftKey', 'metaKey', 'button']) {
      assert.equal(dispatch('click', links[1].querySelector('span'), { [modifier]: 1 }), false);
      assert.equal(doc.activeElement, links[1]);
      assert.equal(scrollY, 0);
      expanded(true);
      current(links[0]);
    }
    assert.equal(dispatch('keydown', links[1], { key: 'Escape' }), true);
    assert.equal(doc.activeElement, button);
    expanded(false);
    dispatch('click', button);
    dispatch('click', doc.querySelector('.set-head'));
    expanded(false);
    dispatch('click', button);
    links[2].focus();
    resize(false);
    expanded(false);
    assert.equal(doc.activeElement, links[2]);
    resize(true);
    assert.equal(doc.activeElement, button);
    expanded(false);
    resize(false);
    assert.equal(doc.activeElement, links[0]);
  });

  test(`${screen} keeps the chosen bottom heading until the reader scrolls away`, async t => {
    const { doc, button, links, dispatch, expanded, current, resize, page } = await setup(t, screen, ids);
    for (const link of [links.at(-1), links.at(-2)]) {
      dispatch('click', button);
      expanded(true);
      assert.equal(dispatch('click', link), true);
      expanded(false);
      assert.equal(scrollY + innerHeight, doc.documentElement.scrollHeight);
      const heading = doc.getElementById(link.dataset.sec).querySelector('h2');
      assert.equal(doc.activeElement, heading);
      current(link);
      globalThis.innerHeight += 10;
      globalThis.scrollY -= 10;
      resize(true);
      assert.equal(doc.activeElement, heading);
      current(link);
    }
    const y = scrollY;
    globalThis.scrollY = 200 + 320 - 114;
    page.markSection();
    current(links[1]);
    globalThis.scrollY = y;
    page.markSection();
    current(links.at(-1));
  });
}
