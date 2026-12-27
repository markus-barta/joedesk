import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { retainedDocument } from './fixtures/signed-out-cases.mjs';

test('injected Chrome capture preserves exact tuples, namespaces and fresh frozen reads', async t => {
  const browser = await launch({ commandTimeout: 30000 });
  t.after(() => browser.close());
  const page = await openPage(browser);
  const banner = '<aside id="signedOutBanner" hidden><strong>Waiting</strong><span id="lastKnownLabel">Label</span>' +
    '<button data-sign-in-reload></button></aside>';
  const markup = banner + '<div id="app"><main id="main"><h2 class="sec-head live-dot draw-in">Title</h2>' +
    '<div hidden><input value="initial"><input type="checkbox" checked></div>' +
    '<select><option>A</option><option>B</option></select><svg viewBox="0 0 1 1"><use/></svg>' +
    '<i title="&quot;"></i><!--tail--></main></div><dialog></dialog>' +
    '<form id="form"><input name="getAttributeNames"><input name="getAttributeNS"></form>';
  await page.evaluate(`
    const capture = ${retainedDocument.toString()};
    let doc = document;
    doc.body.innerHTML = ${JSON.stringify(markup)};
    const app = doc.getElementById('app'), main = doc.getElementById('main');
    const banner = doc.getElementById('signedOutBanner'), header = doc.querySelector('h2');
    const [input, checkbox] = doc.querySelectorAll('input'), select = doc.querySelector('select');
    const use = doc.querySelector('use'), italic = doc.querySelector('i');
    use.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', '#shape');
    use.setAttributeNS('urn:first', 'p:key', 'one');
    use.setAttributeNS('urn:second', 'p:key', 'two');
    italic.setAttributeNS(null, 'MiXeD', 'upper');
    italic.setAttributeNS(null, 'mixed', 'lower');
    italic.setAttributeNS('urn:third', 'mixed', 'other');
    input.value = 'live €';
    checkbox.checked = false;
    select.selectedIndex = 1;
  `);

  const field = ['INPUT', [['value', 'initial']], 'live €', false, null, []];
  const box = ['INPUT', [['type', 'checkbox'], ['checked', '']], 'on', false, null, []];
  const options = ['SELECT', [], 'B', null, null, [
    ['OPTION', [], 'A', null, false, [[3, 'A']]], ['OPTION', [], 'B', null, true, [[3, 'B']]],
  ]];
  const use = ['use', [['xlink:href', '#shape'], ['p:key', 'one'], ['p:key', 'two']], null, null, null, []];
  const italic = ['I', [['title', '"'], ['MiXeD', 'upper'], ['mixed', 'lower'], ['mixed', 'other']], null, null, null, []];
  const header = ['H2', [['class', 'sec-head live-dot draw-in']], null, null, null, [[3, 'Title']]];
  const comment = [8, 'tail'];
  const main = ['MAIN', [['id', 'main']], null, null, null, [
    header, ['DIV', [['hidden', '']], null, null, null, [field, box]], options,
    ['svg', [['viewBox', '0 0 1 1']], null, null, null, [use]], italic, comment,
  ]];
  const dialog = ['DIALOG', [], null, null, null, []];
  const form = ['FORM', [['id', 'form']], null, null, null, [
    ['INPUT', [['name', 'getAttributeNames']], '', false, null, []],
    ['INPUT', [['name', 'getAttributeNS']], '', false, null, []],
  ]];
  const tree = ['BODY', [], null, null, null, [['DIV', [['id', 'app']], null, null, null, [main]], dialog, form]];
  const metadata = { headline: 'Waiting', reload: false, marked: false, label: 'Label', inert: false,
    bannerInert: false, openDialogs: 0, motionClasses: 1, frozenSections: [], unmarkedHeaders: ['Title'] };
  const check = async (edit = '') => {
    const snapshot = await page.evaluate(`${edit}; capture(doc)`);
    assert.deepEqual(snapshot, { dom: JSON.stringify(tree), ...metadata });
    return snapshot.dom;
  };
  const original = await check();
  await check();
  Object.assign(metadata, { headline: 'Signed out', marked: true, reload: true, inert: true, motionClasses: 0,
    frozenSections: ['main'], unmarkedHeaders: [] });
  await check(`
    app.setAttribute('data-last-known', ''); app.inert = true;
    main.setAttribute('aria-describedby', 'lastKnownLabel'); main.setAttribute('data-frozen', '');
    header.setAttribute('data-frozen-motion', header.className); header.classList.remove('live-dot', 'draw-in');
    banner.hidden = false; banner.querySelector('strong').textContent = 'Signed out';
  `);
  for (let i = 0; i < 3; i++) assert.equal(await check(), original);

  field[2] = 'hidden edit';
  assert.notEqual(await check("input.value = 'hidden edit'"), original);
  box[3] = true;
  await check('checkbox.checked = true');
  options[2] = 'A';
  options[5][0][4] = true;
  options[5][1][4] = false;
  await check('select.selectedIndex = 0');
  use[1][2][1] = 'changed';
  await check("use.setAttributeNS('urn:second', 'p:key', 'changed')");
  italic[1].push(italic[1].shift());
  await check(`italic.removeAttribute('title'); italic.setAttribute('title', '"')`);
  comment[1] = 'new tail';
  await check("main.lastChild.nodeValue = 'new tail'");
  header[1][0][1] = 'sec-head edited';
  await check("header.className = 'sec-head edited'");
  dialog[1].push(['open', '']);
  Object.assign(metadata, { openDialogs: 1, bannerInert: true, label: 'New label', reload: false });
  await check(`doc.querySelector('dialog').open = true; banner.inert = true;
    banner.querySelector('span').textContent = 'New label'; banner.querySelector('button').remove()`);

  await assert.rejects(page.evaluate(`Object.defineProperty(input, 'value', {
    configurable: true, get() { throw new Error('interrupted read'); }
  }); capture(doc)`), /interrupted read/);
  assert.deepEqual(await page.evaluate('capture(doc, { markOnly: true })'), { marked: true });
  await check('delete input.value');
  const replacement = await page.evaluate(`
    doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML = ${JSON.stringify(banner + '<div id="app">new</div>')};
    capture(doc)
  `);
  assert.deepEqual(replacement, {
    dom: '["BODY",[],null,null,null,[["DIV",[["id","app"]],null,null,null,[[3,"new"]]]]]',
    headline: 'Waiting', reload: false, marked: false, label: 'Label', inert: false, bannerInert: false,
    openDialogs: 0, motionClasses: 0, frozenSections: [], unmarkedHeaders: [],
  });
  assert.deepEqual(page.errors, []);
});
