// Synthetic loopback board, run separately with node --test.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { NOW, at } from '../scripts/browser/board.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { startResultsTest, withTradeSummaries } from '../scripts/browser/results.mjs';
import { discard, scratch } from '../scripts/browser/scratch.mjs';
import { configure, THEMES, waitFor } from '../scripts/browser/shots.mjs';

const phone = { width: 360, height: 844, mobile: true }, desktop = { width: 1440, height: 900, mobile: false };
const symbols = ['LONG.SYMBOL-0000', 'LONG.SYMBOL-0001', 'LONG.SYMBOL-0002'];
const closes = names => `15:40 · ${names.join(', ')} closed · result so far +€ 0,62`;
const reading = closes(symbols);
const day = '#periodSeg [data-period="day"]';

// Runs in Chrome. A fitting bubble alone cannot prove the text fits too.
function measure() {
  const chart = document.querySelector('#curve'), tip = chart.querySelector('.ctip');
  const svg = chart.querySelector(':scope > svg'), cross = svg.querySelector('.xh');
  const plot = svg.querySelector('clipPath rect'), warning = chart.querySelector('#resStatus .warn');
  const box = el => el.getBoundingClientRect().toJSON();
  const visible = el => el.checkVisibility({ opacity: true, visibilityProperty: true });
  const text = el => el.innerText.replace(/\s+/g, ' ').trim();
  const textRects = el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return [...range.getClientRects()].filter(r => r.width).map(r => r.toJSON());
  };
  const root = document.documentElement, style = getComputedStyle(tip);
  return {
    theme: getComputedStyle(root).colorScheme, width: innerWidth, height: innerHeight, scroll: root.scrollWidth, client: root.clientWidth,
    chart: box(chart), svg: box(svg), start: plot.x.baseVal.value, span: plot.width.baseVal.value, top: cross.y1.baseVal.value,
    cross: cross.getAttribute('visibility') === 'visible', x: cross.x1.baseVal.value,
    tip: box(tip), on: tip.classList.contains('on'), visible: visible(tip), text: text(tip), rects: textRects(tip),
    font: parseFloat(style.fontSize), pointer: style.pointerEvents,
    warning: warning && { ...box(warning), visible: visible(warning), text: text(warning), rects: textRects(warning.querySelector('span')) },
    route: location.hash, focused: document.activeElement.matches('#periodSeg [data-period="day"]'),
    open: document.querySelector('.more-stats').open,
    frozen: !!chart.closest('#app[inert][data-last-known]') && visible(document.querySelector('#signedOutBanner')),
  };
}

function inside(r, box) {
  return r.width > 0 && r.height > 0 && r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom;
}

function check(s, view, theme, expected = '', before) {
  const tag = `${view.width} ${theme} ${expected || 'hidden'}`;
  // Mobile Chrome can increase both innerWidth and scrollWidth together.
  assert.deepEqual([s.width, s.height, s.theme], [view.width, view.height, theme], tag);
  assert.ok(s.scroll <= view.width && s.scroll <= s.client, `${tag} document ${s.scroll}, client ${s.client}`);
  if (view.mobile) assert.equal(s.scroll, view.width, tag);
  assert.ok(inside(s.chart, { left: 0, top: 0, right: view.width, bottom: view.height }), tag);
  assert.deepEqual(s.svg, s.chart, tag);
  assert.ok(inside(s.tip, s.chart), `${tag} tip ${JSON.stringify(s.tip)}`);
  assert.deepEqual([s.on, s.visible, s.cross], Array(3).fill(!!expected), tag);
  if (before) {
    for (const key of ['scroll', 'client', 'chart', 'start', 'span', 'top', 'route', 'focused', 'open', 'warning', 'frozen']) {
      assert.deepEqual(s[key], before[key], `${tag} changed ${key}`);
    }
  }
  if (!expected) return;
  assert.equal(s.text, expected, tag);
  assert.equal(s.pointer, 'none', tag);
  assert.ok(s.font >= 12 && s.rects.length > 0 && s.rects.every(r => inside(r, s.tip)), `${tag} text bounds`);
  const lines = new Set(s.rects.map(r => r.top));
  assert.equal(lines.size > 1, view.mobile && expected.includes(symbols[0]), tag);
  if (s.warning) {
    assert.ok(s.warning.visible && inside(s.warning, s.chart), tag);
    assert.ok(s.warning.rects.length && s.warning.rects.every(r => inside(r, s.warning)), `${tag} warning text`);
    assert.ok(s.tip.top >= s.warning.bottom, `${tag} warning clearance`);
  }
}

test('Results summary keeps simultaneous closes and their running result inside the chart', async t => {
  // Give this Chrome its own temporary directory for downloads beside its profile.
  const dir = scratch('joed-'), previous = process.env.TMPDIR;
  let setup;
  try {
    process.env.TMPDIR = dir;
    setup = startResultsTest(t, phone);
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
  }
  const { board, page, record, click, refresh, toggle } = await setup.finally(() => t.after(() => {
    // startResultsTest closes Chrome and the board first. Never remove an active profile.
    if (!readdirSync(dir).some(name => name.startsWith('joed-p3-browser-'))) return discard(dir, 'Results browser temporary files');
  }));
  const close = record.trades.at(-2);
  assert.equal(close.closedAt, '2026-10-14T13:40:00.000Z');
  const loadDay = async (names, seq) => {
    const trades = record.trades.toSpliced(-2, 1, ...names.map((symbol, i) => ({ ...close, id: `rt-tip-${i}`, symbol })));
    assert.equal((await board.pushResults(withTradeSummaries({ ...record, trades, seq }))).status, 200);
    await refresh("document.querySelector('#curve .xh')");
    await click(day);
    await waitFor(page, `document.querySelector('#headlineTiles [data-tile=trades] .tval').textContent.trim() === '${names.length + 1}'`);
  };
  await loadDay(symbols, record.seq);
  await toggle('.more-stats');

  const read = (action = '') => readAfterPaint(page, action, `(${measure})()`);
  const center = () => read(`document.querySelector('${day}').focus({ preventScroll: true });
    document.querySelector('#curve').scrollIntoView({ block: 'center' })`);
  const move = async (x, y) => {
    await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    return read();
  };
  const open = Date.parse('2026-10-14T13:30:00.000Z');
  for (const view of [phone, { ...phone, width: 390 }, desktop]) for (const theme of THEMES) {
    // The first inspection must work without any resize.
    if (view !== phone || theme !== 'light') await configure(page, view, theme);
    const base = await center();
    check(base, view, theme);
    assert.equal(base.route, '#results?period=day&date=2026-10-14&desk=all');
    assert.ok(base.focused && base.open && !base.frozen);
    const left = base.chart.left + base.start, y = base.chart.top + base.chart.height / 2;
    const atClose = trade => Math.round(left + base.span * (Date.parse(trade.closedAt) - open) / (Date.parse(NOW) - open));
    const x = atClose(close);
    if (view === phone) assert.deepEqual([base.chart.left, base.chart.right, x, y], [32, 328, 105, 422]);
    const inspect = async (px, label) => {
      const shown = await move(px, y);
      check(shown, view, theme, label, base);
      assert.ok(Math.abs(shown.chart.left + shown.x - px) < 1, 'crosshair follows the inspected point');
      return shown;
    };
    const long = await inspect(x, reading);
    t.diagnostic(`${view.width} ${theme} chart ${base.chart.left}–${base.chart.right}, tip ${long.tip.left}–${long.tip.right}, viewport ${long.width}, document ${long.scroll}, client ${long.client}`);
    await inspect(atClose(record.trades.at(-1)), '18:00 · T closed · result so far +€ 5,26');
    const edge = await inspect(left + base.span, '19:42, now · result so far +€ 10,50');
    assert.ok(edge.tip.right < left + base.span);
    await inspect(x, reading);
    check(await move(0, 0), view, theme, '', base);
    if (view.mobile) {
      const touch = (type, px) => page.s('Input.dispatchTouchEvent', { type, touchPoints: px ? [{ x: px, y }] : [] });
      await touch('touchStart', x - 3);
      await touch('touchMove', x);
      check(await read(), view, theme, reading, base);
      await touch('touchEnd');
      check(await read(), view, theme);
    }
  }

  await configure(page, phone, 'light');
  await center();
  check(await move(105, 422), phone, 'light', reading);
  await click('#periodSeg [data-period="week"]');
  const redraw = await read();
  check(redraw, phone, 'light');
  assert.match(redraw.route, /period=week/);
  // One more line would put the tip over the stale record warning.
  const longer = [...symbols, 'LONG.SYMBOL-0003', 'LONG.SYMBOL-0004'];
  await loadDay(longer, record.seq + 1);
  board.setNow(at(NOW, 75));
  await page.evaluate("window.__joedesk.refresh('state')");
  await waitFor(page, "document.querySelector('#resStatus .warn')");
  await move(0, 0);
  const stale = await center();
  check(stale, phone, 'light');
  assert.match(stale.warning.text, /Stale.*updates are late/);
  const shown = await move(105, 422);
  check(shown, phone, 'light', closes(longer), stale);
  t.diagnostic(`Stale warning ends at y=${shown.warning.bottom}, tip starts at y=${shown.tip.top}`);

  await page.s('Network.setExtraHTTPHeaders', { headers: {} });
  const frozen = await read("await window.__joedesk.refresh('state')");
  assert.ok(frozen.frozen);
  check(frozen, phone, 'light');
  assert.deepEqual(await move(314, 422), frozen, 'inspection remains frozen after sign-out');
  assert.deepEqual(page.errors, []);
});
