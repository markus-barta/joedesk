import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { fleetSettingsControls, openIsolatedPage } from '../scripts/browser/settings-checks.mjs';
import { designActions, designFleet } from '../scripts/browser/settings-fixtures.mjs';
import { controlCentre, settingsPng } from '../scripts/browser/settings-run.mjs';
import { THEMES, configure, load, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';
import './fixtures/preview-dom.mjs';

const M = await import('../public/joe/settings-model.js');
const mappings = Object.entries(M.SOURCES).map(([key, note]) => [M.FIELD[key].label, `fleet-config.json#${key}`, note]);
const label = `One home per setting (${mappings.length})`;
const sizes = [[360, 800], [390, 844], [430, 932], [1024, 768], [1440, 900]];
const summary = '#set-source summary';

async function key(page, code) {
  const params = { key: code === 'Space' ? ' ' : code, code, windowsVirtualKeyCode: { Tab: 9, Enter: 13, Space: 32 }[code] };
  await page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...params, text: code === 'Enter' ? '\r' : '' });
  await page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
}

async function tap(page, selector) {
  const point = await controlCentre(page, selector, false);
  await withCleanup(() => page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] }),
    () => page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }), 'Tap and release failed');
}

async function shot(page, name) {
  if (!process.env.JOED_QA_DIR) return;
  mkdirSync(process.env.JOED_QA_DIR, { recursive: true });
  writeFileSync(join(process.env.JOED_QA_DIR, `source-${name}.png`), await settingsPng(page));
}

// Check the actual focus target against both sticky edges. On phones the
// current link is in the closed picker, with its label repeated on the button.
function inspect(controls, reading) {
  const $ = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const rect = el => el.getBoundingClientRect();
  const nav = $('#systemNav'), jump = nav.querySelector('.set-jump'), mobile = innerWidth <= 700;
  const header = rect($('header.top')).bottom, bottom = rect($('.bottom-nav')).top || innerHeight;
  const top = mobile ? rect(nav).bottom : header;
  const focus = document.activeElement, style = getComputedStyle(focus);
  const target = reading ? $(reading) : focus, box = rect(target);
  const section = $('#set-source'), details = $('#set-source details'), toggle = details.querySelector('summary');
  const log = rect($('#set-log')), table = details.querySelector('table');
  const fits = el => rect(el).left >= 0 && rect(el).right <= innerWidth && el.scrollWidth <= el.clientWidth + 1 &&
    getComputedStyle(el).textOverflow !== 'ellipsis';
  const facts = all('#srcFacts dt');
  return {
    viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
    hash: location.hash, current: all('#systemNav [aria-current]').map(a => [a.dataset.sec, a.getAttribute('aria-current')]),
    marked: all('#systemNav a.on').map(a => a.dataset.sec),
    sticky: !mobile || (Math.abs(rect(nav).top - header) <= 1 && rect(jump).height >= 44 &&
      jump.getAttribute('aria-expanded') === 'false' && jump.querySelector('strong').innerText === nav.querySelector('a.on').textContent),
    focus: focus === toggle ? 'summary' : focus.id, ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2,
    clear: box.top >= top && box.bottom <= bottom && target.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
    target: rect(toggle).height >= 44 && rect(toggle).width >= 44 && toggle.tabIndex === 0,
    label: toggle.innerText.trim(), marker: getComputedStyle(toggle).listStyleType, open: details.open,
    height: Math.round(rect(section).height), distance: Math.round(log.top - rect($('#set-source h3')).top),
    table: Math.round(rect(table).height), explanation: section.innerText.includes('The last column is for reference only.'),
    facts: facts.length === 7 && facts.every(dt => [dt, dt.nextElementSibling].every(el =>
      rect(el).height > 0 && rect(el).bottom <= rect(toggle).top && fits(el))),
    state: $('#srcFacts dd').innerText.replace(/\s+/g, ' '), last: $('#srcFacts dd:last-child').innerText.replace(/\s+/g, ' '),
    fits: document.documentElement.scrollWidth <= innerWidth && [section, details, toggle].every(fits) && (!details.open ||
      all('#set-source details p, #set-source th, #set-source td').every(el =>
        rect(el).height > 0 && el.scrollHeight <= el.clientHeight + 1 && fits(el))),
    wraps: !mobile || !details.open || all('#set-source td code').every(el => rect(el).height > parseFloat(getComputedStyle(el).lineHeight)),
    safe: !controls($('#scr-system')).length && !$('#scr-system form, #scr-system [contenteditable]'),
    // Same innerText inventory as AC-27, including while closed.
    rows: all('#set-source tbody tr').map(r => [...r.cells].map(c => c.innerText.trim())),
  };
}

async function check(page, focus, { open = false, keyboard = false, lastGood = false, section = 'set-source', reading } = {}) {
  const s = await readAfterPaint(page, '', `(${inspect})(${fleetSettingsControls}, ${JSON.stringify(reading)})`);
  assert.equal(s.hash, '#system');
  assert.deepEqual(s.current, [[section, 'true']]);
  assert.deepEqual(s.marked, [section]);
  assert.ok(s.sticky, 'sticky Sections label follows the current link');
  assert.equal(s.focus, focus);
  assert.ok(s.clear, `${reading ?? focus} clear of sticky navigation`);
  if (keyboard) assert.ok(s.ring, `keyboard focus ring on ${focus}`);
  assert.ok(s.target, 'keyboard-accessible summary with a 44 px target');
  assert.ok(s.fits && s.facts, `all seven facts and the reference fit at ${s.viewport}`);
  assert.ok(s.safe, 'no fleet editing controls on System');
  assert.equal(s.state, lastGood ? 'Unavailable · showing last good' : 'Current · stays current until replaced');
  assert.equal(s.last, 'Sent · 9 Oct, 20:12 Vienna · version 12');
  assert.equal(s.label, label);
  assert.equal(s.open, open);
  assert.equal(s.marker, open ? 'disclosure-open' : 'disclosure-closed');
  assert.equal(s.explanation, open);
  assert.equal(s.table > 0, open);
  assert.ok(s.wraps, 'long keys wrap on phones');
  assert.deepEqual(s.rows, mappings);
  return s;
}

async function accessibility(page, open) {
  const { nodes } = await page.s('Accessibility.getFullAXTree');
  const named = role => nodes.find(n => !n.ignored && n.name?.value === label && n.role.value === role);
  assert.equal(named('DisclosureTriangle')?.properties.find(p => p.name === 'expanded')?.value.value, open);
  assert.equal(named('heading')?.properties.find(p => p.name === 'level')?.value.value, 3);
  assert.equal(Boolean(named('table')), open);
}

async function refresh(page) {
  assert.ok(await page.evaluate(`(async () => {
    const nodes = [...document.querySelectorAll('#set-source details, #set-source summary, #set-source table, #set-source tbody tr')];
    await window.__joedesk.refresh('fleet');
    return nodes.every(el => el.isConnected);
  })()`), 'a fleet read keeps the disclosure and all rows mounted');
}

test('System keeps its source facts visible and the setting reference read-only across refreshes', async t => {
  const { snapshot, history } = scenario(NOW, { historyFrom: at(NOW, -240) });
  const board = await startBoard({ history, fleetConfig: designFleet(), fleetActions: designActions() });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  await board.push(snapshot);
  board.setNow(at(NOW, 9));
  browser = await launch({ commandTimeout: 30000 });
  const page = await openIsolatedPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  await configure(page, { width: 360, height: 800, mobile: true }, 'light');
  await load(page, board.url, 'system/set-source');
  await waitFor(page, "document.querySelectorAll('#log li').length === 4 && document.querySelector('#srcFacts').innerText.includes('fc-000012')");
  assert.equal(await page.evaluate('document.activeElement.id'), 'h-src');
  const storage = () => page.evaluate('JSON.stringify([localStorage, sessionStorage])');
  const before = await storage();
  for (const [width, height] of sizes) for (const theme of THEMES) {
    const mobile = width <= 700, tag = `${width}-${theme}`;
    await configure(page, { width, height, mobile }, theme);
    await settle(page, "location.hash = '#system/set-source'");
    await check(page, 'h-src');
    await key(page, 'Tab'); // Existing version explanation.
    await key(page, 'Tab');
    const closed = await check(page, 'summary', { keyboard: true });
    assert.deepEqual(closed.viewport, [width, height, theme]);
    await accessibility(page, false);
    await shot(page, tag + '-closed');

    const requests = page.requests.length;
    await key(page, 'Enter');
    const open = await check(page, 'summary', { open: true, keyboard: true });
    assert.deepEqual(page.requests.slice(requests), []);
    assert.equal(await storage(), before);
    assert.ok(closed.distance < 100, 'Change log follows the collapsed summary');
    assert.ok(open.height - closed.height >= open.table && open.distance - closed.distance >= open.table);
    t.diagnostic(`${width}×${height} ${theme} · closed/open section ${closed.height}/${open.height} px · to Change log ${closed.distance}/${open.distance} px · table ${open.table} px`);
    await accessibility(page, true);
    await settle(page, `document.querySelector('${summary}').scrollIntoView({ block: 'start' })`);
    await check(page, 'summary', { open: true, reading: '#set-source tbody tr:first-child' });
    await shot(page, tag + '-open');
    await settle(page, "document.querySelector('#set-source tbody tr:last-child').scrollIntoView({ block: 'center' })");
    await check(page, 'summary', { open: true, reading: '#set-source tbody tr:last-child' });
    await shot(page, tag + '-last');
    await settle(page, `document.querySelector('${summary}').scrollIntoView({ block: '${mobile ? 'end' : 'center'}' })`);

    // Fail and recover only the synthetic fleet read, without reloading the document.
    await page.s('Network.setBlockedURLs', { urls: ['*/joe/fleet-config.json'] });
    await withCleanup(() => refresh(page), () => page.s('Network.setBlockedURLs', { urls: [] }), 'Fleet read and unblock failed');
    await check(page, 'summary', { open: true, keyboard: true, lastGood: true });
    await shot(page, tag + '-last-good');
    await refresh(page);
    await check(page, 'summary', { open: true, keyboard: true });
    await key(page, 'Space');
    await check(page, 'summary', { keyboard: true });

    if (mobile) {
      await tap(page, summary);
      await check(page, 'summary', { open: true });
      await tap(page, summary);
      await check(page, 'summary');
    }
    for (const [section, heading] of [['set-log', 'h-log'], ['set-about', 'h-about']]) {
      const link = `#systemNav a[href="#system/${section}"]`;
      if (mobile) {
        await tap(page, '#systemNav .set-jump');
        await tap(page, link);
      } else {
        await page.evaluate(`document.querySelector('${link}').focus()`);
        await key(page, 'Enter');
      }
      await check(page, heading, { section, keyboard: !mobile });
    }
  }
  assert.equal(await storage(), before);
  assert.deepEqual(page.requests.filter(r => !['GET', 'HEAD'].includes(r.method)), []);
  assert.equal(page.routing.errors, 0);
  assert.deepEqual(page.errors, []);
});
