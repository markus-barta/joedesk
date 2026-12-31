import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { fleetSettingsControls, openIsolatedPage, SETTINGS_SECTION_IDS, SYSTEM_SECTION_IDS } from '../scripts/browser/settings-checks.mjs';
import { designFleet } from '../scripts/browser/settings-fixtures.mjs';
import { controlCentre, settingsPng } from '../scripts/browser/settings-run.mjs';
import { THEMES, configure, go, load, setViewport, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

const phone = { width: 390, height: 844, mobile: true };
const desktop = { width: 1440, height: 900, mobile: false };
const trigger = '.screen.on .set-jump';
const link = id => `.screen.on .set-nav a[data-sec="${id}"]`;

async function key(page, key) {
  const params = { key, code: key, windowsVirtualKeyCode: { Tab: 9, Enter: 13, Escape: 27 }[key] };
  await page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...params, text: key === 'Enter' ? '\r' : '' });
  await page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
}

async function tap(page, selector) {
  const point = await controlCentre(page, selector, false);
  await withCleanup(() => page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] }),
    () => page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }), 'Section tap and release failed');
}

async function shot(page, name) {
  if (!process.env.JOED_QA_DIR) return;
  mkdirSync(process.env.JOED_QA_DIR, { recursive: true });
  writeFileSync(join(process.env.JOED_QA_DIR, `sections-${name}.png`), await settingsPng(page));
}

// Read the actual hit targets, including the scroll clip on a short rail.
function inspect() {
  const nav = document.querySelector('.screen.on .set-nav'), rail = nav.closest('.set-index');
  const button = nav.querySelector('button'), links = [...nav.querySelectorAll('a')], focus = document.activeElement;
  const mobile = innerWidth <= 700, rect = el => el.getBoundingClientRect();
  const header = rect(document.querySelector('header.top')).bottom, bar = rect(document.querySelector('.bottom-nav'));
  const bottom = bar.height ? bar.top : innerHeight;
  const visible = el => {
    const r = rect(el);
    return r.width > 0 && r.height > 0 && r.top >= header && r.bottom <= bottom && r.left >= 0 && r.right <= innerWidth &&
      el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  };
  const inRail = el => visible(el) && (mobile || (rect(el).top >= rect(rail).top && rect(el).bottom <= rect(rail).bottom));
  const marker = getComputedStyle(links.find(a => a.classList.contains('on')), '::before');
  return {
    y: scrollY, bottom: Math.abs(scrollY + innerHeight - document.documentElement.scrollHeight) <= 2,
    top: rect(nav).top, hash: location.hash, theme: getComputedStyle(document.documentElement).colorScheme,
    current: links.filter(a => a.hasAttribute('aria-current')).map(a => [a.dataset.sec, a.getAttribute('aria-current')]),
    marked: links.filter(a => a.classList.contains('on')).map(a => a.dataset.sec),
    cue: marker.content !== 'none' && parseFloat(marker.width) >= 5 && parseFloat(marker.height) >= 5,
    label: button.querySelector('strong').textContent, names: links.map(a => a.textContent),
    expanded: button.getAttribute('aria-expanded'), trigger: visible(button) && rect(button).height >= 44 && rect(button).width >= 44,
    hrefs: links.map(a => a.getAttribute('href')), shown: links.filter(a => rect(a).height).length,
    reachable: links.filter(inRail).map(a => a.dataset.sec), sizes: links.map(a => [rect(a).width, rect(a).height]),
    fits: document.documentElement.scrollWidth <= innerWidth && [nav, button, ...links].every(el => el.scrollWidth <= el.clientWidth + 1),
    focus: focus === button ? 'button' : focus.dataset.sec ?? focus.id,
    clear: nav.contains(focus) ? inRail(focus) : visible(focus) && (!mobile || rect(focus).top >= rect(nav).bottom),
    ring: getComputedStyle(focus).outlineStyle !== 'none',
  };
}

async function state(page, id, { open = false, focus, ring = false, all = false } = {}) {
  const s = await readAfterPaint(page, '', `(${inspect})()`);
  const settings = SETTINGS_SECTION_IDS.includes(id), ids = settings ? SETTINGS_SECTION_IDS : SYSTEM_SECTION_IDS;
  const screen = settings ? 'settings' : 'system';
  assert.equal(s.hash, '#' + screen);
  assert.deepEqual(s.current, [[id, 'true']]);
  assert.deepEqual(s.marked, [id]);
  assert.equal(s.label, s.names[ids.indexOf(id)]);
  assert.deepEqual(s.hrefs, ids.map(key => `#${screen}/${key}`));
  assert.equal(s.expanded, String(open));
  assert.equal(s.shown, s.trigger && !open ? 0 : ids.length);
  assert.ok(s.fits, 'no horizontal overflow');
  if (s.shown) {
    assert.ok(s.cue && s.sizes.every(([w, h]) => w >= 44 && h >= (s.trigger ? 44 : 40)), 'marker and target sizes');
    if (all) assert.deepEqual(s.reachable, ids);
  }
  if (focus) {
    assert.equal(s.focus, focus);
    assert.ok(s.clear, `${focus} clear of header, index and bottom bar`);
    if (ring) assert.ok(s.ring);
  }
  return s;
}

async function accessibility(page, screen, s) {
  const { nodes } = await page.s('Accessibility.getFullAXTree');
  const byRole = role => nodes.filter(n => !n.ignored && n.role.value === role);
  assert.ok(byRole('navigation').some(n => n.name.value === `${screen} sections`));
  const [toggle] = byRole('button').filter(n => n.name.value === `Sections ${s.label}`);
  assert.equal(String(toggle?.properties.find(p => p.name === 'expanded')?.value.value), s.expanded);
  const links = byRole('link').filter(n => s.names.includes(n.name.value));
  assert.deepEqual(links.map(n => n.name.value), s.shown ? s.names : []);
}

async function boundaries(page, mobile) {
  const result = await page.evaluate(`(() => {
    const controls = (${fleetSettingsControls});
    const settings = controls(document.getElementById('scr-settings'));
    return [document.querySelector('#setMain > :first-child').id, document.querySelector('.mode-opt.locked .st').innerText.trim(),
      document.getElementById('accountStartForm').hidden, document.getElementById('editbar').hidden,
      controls(document.getElementById('scr-system')).length, settings.length > 0, settings.some(el => el.getClientRects().length > 0),
      document.querySelectorAll('.set-nav input, .set-nav select, .set-nav textarea').length];
  })()`);
  assert.deepEqual(result, ['set-mode', 'Locked', true, true, 0, true, !mobile, 0]);
}

test('Settings and System section jumps by touch, keyboard and wheel on a synthetic paper board', async t => {
  const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -240) });
  const board = await startBoard({ history, fleetConfig: designFleet(), fleetActions: [] });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  await board.push(snapshot);
  board.setNow(at(NOW, 9));
  browser = await launch({ commandTimeout: 30000 });
  const page = await openIsolatedPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  const size = async (view, theme = 'light') => { await configure(page, view, theme); await settle(page); };
  const focusLink = id => page.evaluate(`document.querySelector('${link(id)}').focus()`);
  const wheel = (x, y, deltaY) => page.s('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
  const storage = () => page.evaluate('JSON.stringify([localStorage, sessionStorage])');
  await configure(page, phone, 'light');
  await load(page, board.url, 'settings');
  await waitFor(page, 'document.querySelector("#setMain input[data-field]")');
  const before = await storage();

  for (const [screen, ids, target, heading, lastHeading, tracked] of [
    ['Settings', SETTINGS_SECTION_IDS, 'set-account', 'h-account', 'h-app', 'set-desks'],
    ['System', SYSTEM_SECTION_IDS, 'set-log', 'h-log', 'h-about', 'set-tools'],
  ]) {
    if (screen === 'System') await go(page, 'system');
    const first = ids[0], last = ids.at(-1), penultimate = ids.at(-2);
    await size({ ...phone, height: 520 });
    await settle(page, 'window.scrollTo(0, 0)');
    await tap(page, trigger);
    await state(page, first, { open: true, all: true });
    await tap(page, trigger);
    await state(page, first, { focus: 'button' });

    for (const view of [phone, { width: 430, height: 932, mobile: true }]) for (const theme of THEMES) {
      await size(view, theme);
      await settle(page, 'window.scrollTo(0, 0)');
      const start = await state(page, first);
      assert.ok(start.trigger);
      assert.equal(start.theme, theme);
      if (screen === 'Settings') await boundaries(page, true);
      await accessibility(page, screen, start);
      await shot(page, `${screen}-${view.width}-${theme}-closed`);
      await tap(page, trigger);
      const open = await state(page, first, { open: true, all: true });
      assert.equal(open.y, start.y);
      await accessibility(page, screen, open);
      await shot(page, `${screen}-${view.width}-${theme}-open`);
      await key(page, 'Tab');
      await state(page, first, { open: true, focus: first, ring: true });
      await key(page, 'Escape');
      await state(page, first, { focus: 'button', ring: true });
      await key(page, 'Enter');
      await state(page, first, { open: true });
      await tap(page, '.screen.on h1');
      await state(page, first);
      for (const [from, to, focus] of [[first, target, heading], [target, last, lastHeading]]) {
        await tap(page, trigger);
        await state(page, from, { open: true, all: true });
        await tap(page, link(to));
        await state(page, to, { focus });
        await shot(page, `${screen}-${view.width}-${theme}-${to}`);
      }
    }

    // Keep the same pointer during the breakpoint changes. Reconfiguring
    // Chrome's mouse would also resize the document to 1x1 in between.
    await tap(page, trigger);
    await state(page, last, { open: true, all: true });
    const resize = async view => { await setViewport(page, { ...view, mobile: false }); await settle(page); };
    await resize(desktop);
    await state(page, last, { focus: last, all: true });
    await resize(phone);
    await state(page, last, { focus: 'button' });
    await key(page, 'Enter');
    await key(page, 'Tab');
    await resize(desktop);
    await state(page, last, { focus: first });
    await size(phone);
    await state(page, last, { focus: 'button' });

    for (const view of [desktop, { width: 1024, height: 768, mobile: false }]) for (const theme of THEMES) {
      await size(view, theme);
      await settle(page, 'document.activeElement.blur(); window.scrollTo(0, 0)');
      const start = await state(page, first, { all: true });
      assert.equal(start.theme, theme);
      assert.equal(start.trigger, false);
      if (screen === 'Settings') await boundaries(page, false);
      const delta = await page.evaluate(`Math.round(document.getElementById('${tracked}').getBoundingClientRect().top - 90)`);
      await wheel(48, 400, delta);
      await waitFor(page, `Math.abs(scrollY - ${delta}) <= 2`);
      const moved = await state(page, tracked, { all: true });
      assert.equal(moved.top, 78);
      assert.deepEqual(moved.sizes, start.sizes);
      await shot(page, `${screen}-${view.width}-${theme}-wheel`);
      await focusLink(ids[ids.indexOf(target) - 1]);
      await key(page, 'Tab');
      await state(page, tracked, { focus: target, ring: true });
      await key(page, 'Enter');
      await state(page, target, { focus: heading, ring: true });
    }

    // Two explicit choices at one bottom position, including another resize.
    for (const id of [last, penultimate]) {
      await size({ ...desktop, height: 1600 });
      await focusLink(id);
      await key(page, 'Enter');
      const focus = await page.evaluate(`document.getElementById('${id}').getAttribute('aria-labelledby')`);
      assert.ok((await state(page, id, { focus, ring: true })).bottom);
      await size({ ...desktop, height: 1620 });
      assert.ok((await state(page, id, { focus })).bottom);
    }

    // The rail itself scrolls at y=600, without travelling to the footer.
    const short = { ...desktop, height: screen === 'System' ? 320 : 280 };
    await size(short, 'dark');
    await settle(page, 'window.scrollTo(0, 600)');
    const rail = '.screen.on .set-index';
    await settle(page, `document.querySelector('${rail}').scrollTop = 0`);
    const point = await controlCentre(page, rail, false);
    await wheel(point.x, point.y, 500);
    await waitFor(page, `document.querySelector('${rail}').scrollTop > 0`);
    const scrolled = await readAfterPaint(page, '', `(${inspect})()`);
    assert.equal(scrolled.y, 600);
    assert.ok(scrolled.reachable.includes(last));
    await focusLink(first);
    for (const id of ids.slice(1)) {
      await key(page, 'Tab');
      const s = await state(page, scrolled.marked[0], { focus: id, ring: true });
      assert.equal(s.y, 600);
    }
    await shot(page, `${screen}-short`);
    await key(page, 'Enter');
    await state(page, last, { focus: lastHeading, ring: true });

    await size(phone);
    await settle(page, 'window.scrollTo(0, 0); document.querySelector(".screen.on .set-jump").focus()');
    await state(page, first, { focus: 'button' });
    await page.evaluate(`location.hash = '#settings/${last}'`);
    await waitFor(page, `location.hash === '#${screen.toLowerCase()}' && document.activeElement.id === '${lastHeading}'`);
    await state(page, last, { focus: lastHeading });
    if (screen === 'Settings') await boundaries(page, true);
    else assert.equal(await page.evaluate(`(${fleetSettingsControls})(document.querySelector('#scr-system')).length`), 0);
  }
  assert.equal(await storage(), before);
  assert.deepEqual(page.requests.filter(r => !['GET', 'HEAD'].includes(r.method)), []);
  assert.equal(page.routing.errors, 0);
  assert.deepEqual(page.errors, []);
});
