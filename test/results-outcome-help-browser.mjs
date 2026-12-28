// Loopback Chrome with one synthetic paper board, tab and disposable profile.
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { TERMS } from '../public/joe/terms.js';
import { ingress, read } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { press } from '../scripts/browser/history-controls.mjs';
import { loadResultsView, startResultsTest } from '../scripts/browser/results.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { controlCentre } from '../scripts/browser/settings-run.mjs';
import { settle, withCleanup } from '../scripts/browser/shots.mjs';

const phone = { width: 360, height: 844, mobile: true }, desktop = { width: 1440, height: 900, mobile: false };
const explanations = {
  trades: /at least half a euro cent.*zero are flat/,
  won: /needs at least one win or loss.*excludes flat trades/,
  avgtrade: /after fees divided by the number of finished trades, including flat trades/,
};

async function openReport(t) {
  // Chrome can leave temporary downloads next to the profile. The harness
  // registers its browser and board teardown before this directory cleanup.
  const dir = scratch('joed-outcome-'), previous = process.env.TMPDIR;
  try {
    process.env.TMPDIR = dir;
    return await startResultsTest(t, phone);
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    t.after(() => {
      assert.ok(!readdirSync(dir).some(file => file.startsWith('joed-p3-')), 'retain any unclosed browser or board');
      return discard(dir, 'Results help temporary files', { strict: true });
    });
  }
}

function storeState(dir) {
  return ['', ...readdirSync(dir, { recursive: true }).sort()].map(file => {
    const { ino, mtimeNs } = statSync(join(dir, file), { bigint: true });
    return [file, ino, mtimeNs];
  });
}

const reads = new Set(['', 'app.css', 'board-settings.json', 'fleet-config.json', 'state.json', 'history.json',
  'history-continuity.json', 'results.json', 'market-calendar.json', 'vendor/calver/display.json', 'contracts/manifest.json']);
function expectedRead({ method, url }, origin) {
  const target = new URL(url);
  if (method !== 'GET' || target.origin !== origin) return false;
  if (target.pathname === '/favicon.ico') return true;
  if (!target.pathname.startsWith('/joe/')) return false;
  const file = target.pathname.slice(5).replace(/^v\/[\d.]+\//, '');
  return reads.has(file) || /^(?:contracts\/|vendor\/calver\/)?[\w-]+\.m?js$/.test(file) || /^contracts\/[\w-]+\.schema\.json$/.test(file);
}

// Serialized into the page. The sign, currency and digits are separate
// flex items, so innerText puts line breaks between them.
function readReport() {
  const root = document.documentElement;
  const tiles = [...document.querySelectorAll('#headlineTiles .tile')].slice(0, 3);
  return {
    size: [innerWidth, innerHeight], zone: Intl.DateTimeFormat().resolvedOptions().timeZone, route: location.hash,
    day: document.querySelector('#perLabel .cur').innerText, closed: document.querySelector('#rheroL .split dd').innerText,
    fits: root.scrollWidth <= root.clientWidth && tiles.every(tile =>
      [...tile.querySelectorAll('h3, .tval, .tmean')].every(el => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
        el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)),
    tiles: tiles.map(tile => [tile.querySelector('h3').innerText, tile.querySelector('.tval').innerText.replaceAll('\n', ''),
      tile.querySelector('.tmean').innerText]),
  };
}

// Read the rendered lines as well as the box. A tip can fit on the page
// while some of its text is clipped.
function tipState(key) {
  const button = document.querySelector(`#headlineTiles [data-term="${key}"]`), tip = document.querySelector('#tip');
  const state = { focused: document.hasFocus() && document.activeElement === button, expanded: button.getAttribute('aria-expanded'),
    describedBy: button.getAttribute('aria-describedby') };
  if (!tip.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return state;
  const box = tip.getBoundingClientRect(), range = document.createRange();
  range.selectNodeContents(tip);
  const lines = [...range.getClientRects()];
  return { ...state, text: tip.innerText, role: tip.role, pinned: tip.classList.contains('pinned'),
    fits: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
      document.documentElement.scrollWidth <= document.documentElement.clientWidth && lines.length > 0 && lines.every(r =>
        r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1) };
}

async function checkTip(page, key, pinned) {
  const [label, help, alias] = TERMS[key];
  const state = () => readAfterPaint(page, '', `(${tipState})(${JSON.stringify(key)})`);
  const visible = await state();
  assert.deepEqual(visible, { focused: true, expanded: 'true', describedBy: 'tip',
    text: `${label}\n${help}\nTerm: ${alias}`, role: 'tooltip', pinned, fits: true }, key);
  assert.match(visible.text, explanations[key]);
  await press(page, 'Escape');
  assert.deepEqual(await state(), { focused: true, expanded: 'false', describedBy: null }, `Escape on ${key}`);
}

test('Results help explains the win rate and average for the same eight finished trades', async t => {
  const { board, page, click, refresh } = await openReport(t);
  const { status } = await board.pushResults(ingress(read('fixtures/results/scratches.json')));
  assert.equal(status, 200);
  const before = storeState(board.dataDir);
  const report = () => page.evaluate(`(${readReport})()`);
  await refresh('document.querySelector("#headlineTiles .tval .num")');
  for (const view of [phone, desktop]) {
    if (!view.mobile) await loadResultsView(page, board.url, view, 'light');
    await click('#periodSeg [data-period="day"]');
    await click('#prevPer');
    const original = await report(), dot = view.mobile ? ' · ' : ' · ';
    assert.deepEqual(original, {
      size: [view.width, view.height], fits: true, zone: 'America/New_York', route: '#results?period=day&date=2026-10-13&desk=all',
      day: `Yesterday${dot}Tue 13 Oct`, closed: '+€ 2,00',
      tiles: [['Trades', '8', `3 won${dot}2 lost${dot}3 flat`], ['Trades won', '60%', `3 of 5${dot}small sample`],
        ['Avg per trade', '+€0,25', 'Average gain']],
    });

    // Shift+Tab reaches the first help button, then Tab visits the next two.
    await settle(page, `document.querySelector('#headlineTiles').scrollIntoView({ block: 'center' });
      document.querySelector('#headlineTiles [data-term="won"]').focus()`);
    for (const key of Object.keys(explanations)) {
      await press(page, 'Tab', key === 'trades' ? 8 : 0);
      await checkTip(page, key, false);
      const selector = `#headlineTiles [data-term="${key}"]`;
      if (view.mobile) {
        const point = await controlCentre(page, selector);
        await withCleanup(() => page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] }),
          () => page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }), 'Results tap and release failed');
      } else await click(selector);
      await checkTip(page, key, true);
    }
    assert.deepEqual(await report(), original, 'help leaves the selection and figures unchanged');
  }
  assert.deepEqual(page.errors, []);
  assert.ok(page.requests.some(r => r.url === board.url + 'results.json'));
  const { origin } = new URL(board.url);
  assert.deepEqual(page.requests.filter(r => !expectedRead(r, origin)), []);
  assert.deepEqual(storeState(board.dataDir), before, 'no board writes after the fixture push');
});
