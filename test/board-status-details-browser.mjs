import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, advance, at, ingress, scenario, startBoard, valid } from '../scripts/browser/board.mjs';
import { closeBoardRun, withDocumentScript } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { configure, functionalWaits, load, settle, waitFor, withCleanup } from '../scripts/browser/shots.mjs';

async function press(page, key, shift = false) {
  const input = { key: key === 'Space' ? ' ' : key, code: key, modifiers: shift ? 8 : 0,
    windowsVirtualKeyCode: { Enter: 13, Space: 32, Tab: 9, Escape: 27 }[key] };
  await withCleanup(() => page.s('Input.dispatchKeyEvent', {
    type: 'keyDown', ...input, text: key === 'Enter' ? '\r' : key === 'Space' ? ' ' : '',
  }), () => page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...input }), 'Status key press and release failed');
  await settle(page);
}

async function center(page, selector) {
  const point = await page.evaluate(`(() => {
    const node = document.querySelector('${selector}'), box = node.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    return node.contains(document.elementFromPoint(x, y)) && { x, y };
  })()`);
  assert.ok(point, `${selector} is reachable`);
  return point;
}

async function activate(page, selector, mobile, whilePressed) {
  const point = await center(page, selector);
  if (mobile) {
    await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    const mouse = type => page.s('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    await withCleanup(async () => {
      await mouse('mousePressed');
      await whilePressed?.();
    }, () => mouse('mouseReleased'), 'Status mouse press and release failed');
  }
  await settle(page);
}

const header = '#hdrHealth', alert = '#statusAlertControl', close = '#healthClose';
const summary = '#healthPop summary', broker = '#healthPop [data-term="broker"]';
const book = '#healthPop [data-go="history"]';
const views = [[390, 844], [1440, 900], [360, 800], [430, 932], [1024, 768]];

async function focused(page, selector) {
  assert.ok(await page.evaluate(`document.activeElement.matches('${selector}')`), selector);
}

async function closed(page, opener) {
  assert.ok(await page.evaluate(`!document.querySelector('#healthPop.on, #healthPop[aria-modal], [aria-controls="healthPop"][aria-expanded="true"]')`));
  if (opener) await focused(page, opener);
}

// Force a render between native down and up, independent of host timing.
// The header keeps ticking even if the dialog defers its own update.
async function mouseRefresh(page, refresh) {
  await configure(page, { width: 1440, height: 900, mobile: false }, 'light');
  await settle(page);
  const age = async () => {
    await refresh(1, 'age');
    assert.equal(await page.evaluate(`document.querySelector('#hdrHealth').title`), 'Updated 1\u00a0s ago');
  };
  const snapshot = () => refresh(1, 'fresh');
  const data = `document.querySelector('[data-age="pop.data"]').closest('dd').innerText`;
  for (const [expand, dismiss] of [[age, snapshot], [snapshot, age]]) {
    await activate(page, header, false);
    const before = await page.evaluate(data);
    await activate(page, summary, false, expand);
    assert.ok(await page.evaluate(`document.querySelector('#healthPop details').open`), 'press across refresh opens notes');
    await waitFor(page, `${data} !== ${JSON.stringify(before)}`);
    await focused(page, summary);
    await activate(page, close, false, dismiss);
    await closed(page, header);
  }
  await refresh(1, 'fresh');
}

// Read the rendered boxes, including both halves of each definition. A long
// list can scroll, but the diagnosis must be legible before any interaction.
function inspect() {
  const pop = document.querySelector('#healthPop.on[role="dialog"][aria-modal="true"]');
  const box = pop.getBoundingClientRect(), button = pop.querySelector('#healthClose');
  const target = button.getBoundingClientRect(), heading = pop.querySelector('h3').getBoundingClientRect();
  const disclosure = pop.querySelector('summary').getBoundingClientRect();
  const bookkeeping = pop.querySelector('[data-go="history"]').getBoundingClientRect();
  const nav = document.querySelector('.bottom-nav').getBoundingClientRect();
  const elements = [...pop.querySelectorAll('h3, p, .health-facts .st, dt, dd, summary, #healthClose, [data-go]')]
    .filter(node => node.getClientRects().length);
  const rects = elements.map(node => node.getBoundingClientRect());
  const inView = node => {
    const r = node.getBoundingClientRect();
    return r.height > 0 && r.top >= box.top && r.bottom <= box.bottom;
  };
  const labels = elements.filter(el => el.matches('dt'));
  const words = el => el.innerText.replace(/\s+/g, ' ').trim();
  const ids = [...document.querySelectorAll('[id]')].map(el => el.id);
  return {
    height: box.height, scroll: pop.scrollTop, pageY: scrollY, expanded: pop.querySelector('details').open,
    width: innerWidth, theme: getComputedStyle(document.documentElement).colorScheme,
    unique: ids.length === new Set(ids).size,
    target: [target.width, target.height], beside: heading.right < target.left && target.top < heading.bottom,
    header: [heading.x, heading.y, target.x, target.y], disclosure: [disclosure.x, disclosure.y],
    stacked: bookkeeping.top >= disclosure.bottom && bookkeeping.left === disclosure.left,
    fits: box.top >= document.querySelector('.top').getBoundingClientRect().bottom && box.bottom <= (nav.top || innerHeight) &&
      box.left >= 0 && box.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth &&
      pop.scrollWidth <= pop.clientWidth && elements.every(el => el.scrollWidth <= el.clientWidth) &&
      rects.every((r, i) => r.left >= box.left && r.right <= box.right && rects.slice(i + 1).every(other =>
        r.bottom <= other.top || r.top >= other.bottom || r.left >= other.right || r.right <= other.left)),
    allInView: elements.every(inView),
    diagnosis: inView(pop.querySelector('.status-sentence')) && inView(pop.querySelector('.health-facts + p')) &&
      inView(pop.querySelector('[data-age="pop.data"]')),
    rows: Object.fromEntries(labels.map(el => [words(el), words(el.nextElementSibling)])),
    text: words(pop), reason: document.querySelector('#hdrHealth').dataset.reason,
  };
}

async function layout(page, width, theme) {
  const ui = await page.evaluate(`(${inspect})()`);
  assert.deepEqual([ui.width, ui.theme, ui.unique, ui.fits, ui.beside, ui.diagnosis],
    [width, theme, true, true, true, true], JSON.stringify(ui));
  assert.deepEqual(ui.target, [44, 44]);
  assert.ok(ui.stacked, 'bookkeeping starts its own line below the notes');
  return ui;
}

async function checkViews(page, t, stale) {
  for (const [width, height] of views) for (const theme of ['light', 'dark']) {
    const mobile = width < 500, opener = stale ? alert : header;
    await configure(page, { width, height, mobile }, theme);
    await settle(page);
    await activate(page, opener, mobile);
    await focused(page, '#healthPop');
    const first = await layout(page, width, theme);
    assert.deepEqual([first.expanded, first.scroll, first.pageY], [false, 0, 0]);
    if (stale) {
      assert.equal(first.reason, 'feed_disconnected');
      assert.match(first.text, /Board updates stopped/);
      assert.match(first.text, /The data is 3 min old/);
      assert.match(first.rows.Data, /3 min old/);
      assert.match(first.rows['Open positions'], /stale|unavailable|last good/);
      if (width === 390) {
        // Put the first term behind the heading. Tab must reveal its target.
        await settle(page, 'document.querySelector("#healthPop").scrollTop = 100');
        await press(page, 'Tab');
        await focused(page, broker);
        await center(page, broker);
        await press(page, 'Escape');
      }
      await settle(page, 'const pop = document.querySelector("#healthPop"); pop.scrollTop = pop.scrollHeight');
      const scrolled = await page.evaluate(`(${inspect})()`);
      if (width === 390) assert.ok(scrolled.scroll > 0, 'stopped updates require scrolling');
      assert.deepEqual(scrolled.header, first.header, 'heading and Close stay put while scrolling');
      await activate(page, summary, mobile);
      const expanded = await page.evaluate(`(${inspect})()`);
      assert.ok(expanded.expanded);
      assert.deepEqual(expanded.header, first.header);
      assert.deepEqual(expanded.disclosure, scrolled.disclosure);
    } else {
      assert.ok(first.allInView);
      // The uncollapsed October board used 708 and 508 CSS pixels respectively.
      if (width === 390) assert.ok(first.height < 708);
      if (width === 1440) assert.ok(first.height < 508);
      assert.equal(first.reason, 'board_ok');
      assert.deepEqual(first.rows, {
        Data: '14 Oct 2026, 19:42:22 · 0 s old · refreshes every 15 s',
        'Broker connection': 'Answering · checked 19:42:13',
        'Emergency stop': 'Off',
        'Checked in': 'J: 9 s ago · Joe: 9 s ago · Joel: 11 s ago',
      });
      assert.match(first.text, /No current problems\./);
      assert.match(first.text, /How figures are calculated J’s bookkeeping/);
      assert.doesNotMatch(first.text, /Counted from|Valued from|The desks’ paper book/);
      await activate(page, summary, mobile);
      const expanded = await layout(page, width, theme);
      assert.ok(expanded.expanded && expanded.height > first.height);
      assert.deepEqual(expanded.header, first.header);
      assert.deepEqual(expanded.disclosure, first.disclosure);
      assert.deepEqual(expanded.rows, { ...first.rows,
        'Today’s result': 'Counted from 06:00 (midnight in New York)',
        'Open positions': 'Valued from the desks’ own purchases at the last price',
        Source: 'The desks’ paper book · paper only',
      });
      t.diagnostic(`${width}×${height} ${theme} healthy height ${first.height}px, expanded ${expanded.height}px`);
    }
    await activate(page, close, mobile);
    await closed(page, opener);
  }
}

async function keyboard(page, refresh, width, height) {
  const mobile = width < 500;
  await configure(page, { width, height, mobile }, mobile ? 'light' : 'dark');
  await settle(page, 'scrollTo(0, 120); document.getElementById("hdrHealth").focus({preventScroll:true})');
  const y = await page.evaluate('scrollY');
  await press(page, 'Enter');
  await focused(page, '#healthPop');
  const tab = async (selector, shift) => {
    await press(page, 'Tab', shift);
    await focused(page, selector);
  };
  await tab(close, true);
  assert.ok(await page.evaluate(`document.activeElement.matches(':focus-visible') &&
    parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2`));
  await tab(broker);
  assert.ok(await page.evaluate('!!document.querySelector("#tip.on")'));
  await press(page, 'Escape');
  await focused(page, broker);
  assert.ok(await page.evaluate('!!document.querySelector("#healthPop.on") && !document.querySelector("#tip.on")'));
  await tab(close, true);
  await tab(book, true);
  await tab(summary, true);
  await press(page, 'Space');
  const open = 'document.querySelector("#healthPop details").open';
  assert.ok(await page.evaluate(open));
  const top = await page.evaluate('document.querySelector("#healthPop").scrollTop = 24; document.querySelector("#healthPop").scrollTop');
  if (width === 360) assert.ok(top > 0);
  const time = `document.querySelector('#healthPop [data-term="datafrom"]').textContent`;
  const before = await page.evaluate(time);
  await refresh(1, 'tick');
  await focused(page, summary);
  assert.ok(await page.evaluate(open));
  await refresh(5, 'fresh');
  assert.notEqual(await page.evaluate(time), before, 'a different Data timestamp forced a structural patch');
  await focused(page, summary);
  assert.ok(await page.evaluate(open));
  assert.deepEqual(await page.evaluate('[scrollY, document.querySelector("#healthPop").scrollTop]'), [y, top]);
  await press(page, 'Enter');
  assert.equal(await page.evaluate(open), false);
  await tab(book);
  await tab(close);
  await refresh(1, 'fresh');
  await focused(page, close);
  await press(page, 'Space');
  await closed(page, header);
  assert.equal(await page.evaluate('scrollY'), y);

  await press(page, 'Space');
  // Leave the desktop mouse over a child that will be replaced. A synthetic
  // hover on its replacement must not dismiss a keyboard user's explanation.
  if (!mobile) await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await center(page, '#healthPop h3') });
  await tab(broker);
  for (const term of ['halt', 'datafrom', 'heartbeat']) await tab(`#healthPop [data-term="${term}"]`);
  await refresh(1, 'fresh');
  await focused(page, '#healthPop [data-term="heartbeat"][aria-describedby="tip"]');
  await press(page, 'Escape');
  await focused(page, '#healthPop.on [data-term="heartbeat"][aria-expanded="false"]');
  await tab(summary);
  await press(page, 'Enter');
  assert.ok(await page.evaluate(open));
  await press(page, 'Escape');
  await closed(page, header);
  await press(page, 'Enter');
  assert.equal(await page.evaluate(open), false);
  await tab(close, true);
  await press(page, 'Enter');
  await closed(page, header);
  await settle(page, 'scrollTo(0, 0)');
}

test('Board status details on the paper Desk with touch, keyboard and live refresh', async t => {
  const browser = await launchDeskBrowser(), boards = [];
  t.after(() => closeBoardRun(browser, boards));
  const board = await startBoard();
  boards.push(board);
  const { snapshot } = scenario(NOW, { historyFrom: at(NOW, -30), outage: [] });
  board.setNow(NOW);
  await board.push(snapshot);
  await board.pushResults(ingress(valid.results));

  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await configure(page, { width: 390, height: 844, mobile: true }, 'light');
  await withDocumentScript(page, 'window.elapsedMs = 0; performance.now = () => window.elapsedMs;',
    () => load(page, board.url, 'desk', { direct: true }));
  const storage = await page.evaluate('JSON.stringify(localStorage)');
  const reads = new Set(page.requests.map(r => r.url));
  let seconds = 0, seq = snapshot.seq;
  async function refresh(delta, kind) {
    seconds += delta;
    const when = at(NOW, seconds);
    board.setNow(when);
    if (kind === 'fresh' || kind === 'missing') {
      const next = advance(snapshot, when, ++seq);
      if (kind === 'missing') {
        next.pnlSources.day.status = 'unavailable';
        for (const bag of [next.totals, ...next.desks.map(d => d.money)]) {
          bag.dayPnl = null;
          bag.reasons = { dayPnl: 'baseline_pending' };
        }
      }
      await board.push(next);
    }
    await page.evaluate(`window.elapsedMs = ${seconds * 1000}`);
    if (kind === 'tick') await waitFor(page, `document.querySelector('[data-age="pop.data"]').innerText === '1\\u00a0s old'`);
    else await settle(page, 'await window.__joedesk.refresh("state")');
  }

  await checkViews(page, t, false);
  await keyboard(page, refresh, 360, 800);
  await keyboard(page, refresh, 390, 844);
  await keyboard(page, refresh, 1440, 900);
  await mouseRefresh(page, refresh);
  await refresh(180, 'stale');
  await checkViews(page, t, true);
  await press(page, 'Enter');
  await press(page, 'Escape');
  await closed(page, alert);
  await press(page, 'Enter');
  await press(page, 'Tab', true);
  await refresh(1, 'fresh');
  await focused(page, close);
  await press(page, 'Space');
  await closed(page, header);

  await refresh(1, 'missing');
  for (const [width, height] of [[390, 844], [1440, 900]]) {
    const mobile = width === 390;
    await configure(page, { width, height, mobile }, 'dark');
    await settle(page);
    await activate(page, header, mobile);
    const unavailable = await layout(page, width, 'dark');
    assert.equal(unavailable.reason, 'board_ok');
    assert.match(unavailable.rows['Today’s result'], /not exact .*waiting on the start-of-day value/i);
    assert.ok(!unavailable.expanded && unavailable.allInView);
    await activate(page, '.top-in .brand', mobile);
    await closed(page);
  }
  assert.equal(await page.evaluate('JSON.stringify(localStorage)'), storage);
  assert.deepEqual(page.errors, []);
  assert.ok(page.requests.some(r => r.url === board.url + 'state.json'));
  assert.deepEqual(page.requests.filter(r => r.method !== 'GET' || new URL(r.url).origin !== new URL(board.url).origin || !reads.has(r.url)), []);
});
