// Shared by the browser gates (P3 shell, Desk and History; P4 Results): the
// check log, screenshots, and the craft audit of one rendered screen (AC-1, 2,
// 5, 28–30, 32, 33, 36, 38, 40, 42–44, 47). One browser, used sequentially.
import { join } from 'node:path';
import { configure, screenshot, waitFor } from './shots.mjs';

export const TERM_PATTERN = /\b(P&L|IB|HALT|FIFO|FX|KEEP|Stage 0|NAV|Gateway|Snapshot|Expectancy|Profit factor|drawdown|Realised|Unrealised|Heartbeat|agenix|Janus|Quota|OPS-\d+|Propagate|Fleet Config|SOD|YTD|Wk \d+)\b/;
export const GLYPHS = /[▲▼►◄✓✔✕✖★☆⚠ⓘ◷⏸⛔→←↑↓↗↘•›‹»«÷]/;
export const SPLIT_UNIT = /\d (s|min|h|%|desks?|trades?|days?|sessions?)(?![\w])|[€$] [−+\-]?\d/;
export const IMPLEMENTER = /\b(TODO|FIXME|HOSTD-\d+|JOED-\d+|NIX-\d+|undefined|NaN|lorem|\[object)\b/i;
export const GERMAN = /\b(und|nicht|oder|Konto|Ergebnis|Gewinn|Verlust|heute|gestern)\b/;
export const ACTION = /\b(place|cancel|flatten|pause|restart|buy|sell|liquidate|close position|halt|switch to live)\b/i;
// The wide font that stands in for Linux's in the layout checks.
export const WIDE_FONT = 'Verdana, "DejaVu Sans", sans-serif';

// For synchronous changes on a settled page, let text mutations and one
// paint finish in the same CDP call. Keep settle() for work that schedules
// another frame, such as a viewport resize followed by header fitting.
function paintAfter(page, action) {
  return page.evaluate(`${action}; new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)))`);
}

export function clickAndPaint(page, selector) {
  return paintAfter(page, `document.querySelector(${JSON.stringify(selector)}).click()`);
}

// Functional Desk and Settings views only. Keep both frames and the
// post-paint task, then read the result without another trip over the pipe.
// The expression is a read. Only an action-free measurement can repeat.
export function readAfterPaint(page, action, expression) {
  return page.evaluate(`(async () => {
    ${action};
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0))));
    return (${expression});
  })()`, { retrySafe: action === '' });
}

// Serialized into Chrome. Keep both post-paint tasks, then collect all
// measurements from the same render before the next tick can change it.
async function readScreen(mobile, termPattern, glyphs, splitUnit, implementer, german, action) {
  const mode = document.getElementById('modeLabel'), box = mode.getBoundingClientRect();
  const probe = document.createElement('i');
  probe.style.color = 'var(--paper-bg)';
  document.body.append(probe);
  let want;
  try { want = getComputedStyle(probe).color; }
  finally { probe.remove(); }
  const label = { text: mode.textContent.trim(), icon: Boolean(mode.querySelector('use[href="#i-paper"]')),
    bg: getComputedStyle(mode).backgroundColor, want,
    inView: box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth };
  const scroll = y => {
    window.scrollTo(0, y);
    return new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  };
  let bottom;
  try {
    await scroll(document.documentElement.scrollHeight);
    const end = document.getElementById('modeLabel').getBoundingClientRect();
    bottom = end.top >= 0 && end.bottom <= innerHeight;
  } finally { await scroll(0); }
  // The scan belongs to this render only. No writes or awaits below.
  const scan = __audit.screenScan();
  // Return the first match for each check instead of serializing every
  // text node. Only the placeholder scan exempts the displayed source path.
  const parts = [], outsideTerms = [], outsidePaths = [];
  for (const { text, term, sourcePath } of scan.text()) {
    parts.push(text);
    if (!term) outsideTerms.push(text);
    if (!sourcePath) outsidePaths.push(text);
  }
  const all = parts.join(' ');
  const plain = outsideTerms.length === parts.length ? all : outsideTerms.join(' ');
  const copy = outsidePaths.length === parts.length ? all : outsidePaths.join(' ');
  const { visible } = scan;
  // Share one visibility measurement per control across both checks.
  const icons = [], acting = [];
  for (const control of document.querySelectorAll('button, a[href], input, select')) {
    if (!visible(control)) continue;
    const text = control.textContent, aria = control.getAttribute('aria-label');
    if (control.matches('button') && !text.trim() && !aria) icons.push(control.outerHTML.slice(0, 80));
    if (control.closest('.term, .learn, dialog') || control.matches('.term, .learn, #liveOpen')) continue;
    const caption = (text + ' ' + (aria ?? '')).trim();
    if (action.test(caption)) acting.push(caption);
  }
  // Keep the first failure and counts, without shipping the text and
  // computed style of every passing term and control over the pipe.
  const terms = scan.terms(), charts = scan.charts();
  return {
    label, bottom,
    live: { live: [...document.querySelectorAll('.mode-label.live')].filter(e => !e.closest('#set-mode .mode-opt.locked')).length,
      header: document.querySelector('header.top').innerText },
    h: scan.horizontal(), contrast: scan.contrast(),
    targets: mobile ? scan.targets() : null,
    termCount: mobile ? [...document.querySelectorAll('.term, .learn')].filter(visible).length : null,
    gui: scan.gui27(), clipping: scan.clipping(), clamps: scan.clamps(),
    statusLine: Number(document.getElementById('statusAlert').hasAttribute('data-visible')),
    phoneCaption: Number(matchMedia('(max-width: 480px)').matches && Boolean(document.querySelector('#heroL .since-primary .primary-caption')?.textContent)),
    accountLine: [...document.querySelectorAll('#acctHero [data-clamp]')].filter(visible).length,
    hits: { term: plain.match(termPattern)?.[0], glyph: all.match(glyphs)?.[0], split: parts.join('').match(splitUnit)?.[0],
      copy: copy.match(implementer)?.[0] ?? all.match(german)?.[0] },
    underlines: terms.length,
    badTerm: terms.find(t => t.style !== 'dotted' || t.thickness !== '1px' || t.offset !== '3px' || !(t.alpha >= 0.3 && t.alpha <= 0.6)),
    chartCount: charts.length,
    badChart: charts.find(c => !Number.isFinite(c.lo) || !Number.isFinite(c.hi) || c.hi < c.lo ||
      (c.zero ? !(c.lo <= 0 && c.hi >= 0) : c.base !== null && !((c.hi - c.lo) >= Math.abs(c.base) * 0.01 - 1e-6))),
    icons, acting,
  };
}

const screenReads = [false, true].map(mobile =>
  `(${readScreen})(${mobile}, ${TERM_PATTERN}, ${GLYPHS}, ${SPLIT_UNIT}, ${IMPLEMENTER}, ${GERMAN}, ${ACTION})`);

export function createGate(QA_DIR) {
  const results = [];
  const shots = [];
  function check(ac, name, ok, detail) {
    results.push({ ac, name, ok: Boolean(ok), detail });
    if (!ok) console.error(`FAIL ${ac} ${name}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 2400)}`}`);
  }
  const shot = async (page, viewport, name, what) => {
    const file = join(QA_DIR, `${name}.png`);
    await screenshot(page, viewport, file);
    shots.push({ file: `${name}.png`, what });
  };

  async function auditScreen(page, viewport, theme, screen) {
    const tag = `${viewport.name} ${theme} ${screen}`;
    const { label, bottom, live, h, contrast, targets, termCount, gui, clipping, clamps, statusLine, phoneCaption,
      accountLine, hits, underlines, badTerm, chartCount, badChart, icons, acting } = await page.evaluate(screenReads[viewport.mobile ? 1 : 0]);
    check('AC-1', `${tag}: PAPER label at the top`, label.text === 'PAPER' && label.icon && label.bg === label.want && label.inView, label);
    check('AC-1', `${tag}: PAPER label after scrolling to the end`, bottom);
    // The LIVE label renders only inside Settings › Mode's locked option, never in the header.
    check('AC-2', `${tag}: no LIVE treatment outside Mode's locked option`, live.live === 0 && !/LIVE/.test(live.header), live);
    check('AC-28', `${tag}: no horizontal scroll`, h.scroll <= h.inner && (!viewport.mobile || (h.inner === 390 && h.gutter === 16)), h);
    check('AC-29', `${tag}: text contrast ≥ 4.5:1`, !contrast.length, contrast.slice(0, 6));
    if (viewport.mobile) {
      check('AC-30', `${tag}: 44 px targets`, !targets.length, targets.slice(0, 6));
      check('AC-43', `${tag}: ${termCount} term and Learn hit areas are 44 px or more`, !targets.some(t => /term|learn/.test(t.el)), targets.filter(t => /term|learn/.test(t.el)));
    }
    check('AC-32', `${tag}: no italics, one-sided borders, pills or uppercase eyebrows`, !gui.italics.length && !gui.borders.length && !gui.pills.length && !gui.uppercase.length, { italics: gui.italics, borders: gui.borders, pills: gui.pills.slice(0, 4), upper: gui.uppercase });
    check('AC-44', `${tag}: cards only for primary objects, at most two other boxes`, gui.cards.every(c => !c.startsWith('OTHER')) && gui.boxes.length <= 2, { cards: [...new Set(gui.cards)], boxes: gui.boxes });
    check('AC-36', `${tag}: nothing clips or ellipsises (the two clamped state lines aside)`, !clipping.length, clipping.slice(0, 6));
    // Desk adds Today's sentence and the phone's Since start caption to the
    // shared status/problem lines. Check every visible clamp, including that
    // caption's three-line limit and its full explanation on tap when present.
    // JOED-156: the whole account's own state line, shown while its value is not current and exact.
    if (screen.startsWith('desk')) check('clamp', `${tag}: the status, problem line when present, Today's sentence, phone Since start caption and the whole account's state line when present show whole lines, end in an ellipsis and give their full text`, clamps.length === 2 + statusLine + phoneCaption + accountLine && accountLine <= 1 && clamps.every(c => c.ok), clamps);
    else check('clamp', `${tag}: only the shared status and problem line clamp outside Desk`, clamps.length === 1 + statusLine && clamps.every(c => c.ok), clamps);
    check('AC-38', `${tag}: trade terms only inside Term or Learn`, !hits.term, hits.term);
    check('AC-40', `${tag}: no text glyph used as an icon`, !hits.glyph, hits.glyph);
    check('AC-47', `${tag}: numbers never part from their units`, !hits.split, hits.split);
    check('AC-32', `${tag}: English only, no implementer strings`, !hits.copy, hits.copy);
    check('AC-47', `${tag}: term underlines are faint, dotted, 1 px, offset 3 px`, (underlines > 0 || screen === 'settings') && !badTerm, badTerm);
    check('AC-42', `${tag}: charts are to scale`, !badChart, badChart ?? chartCount);
    check('AC-33', `${tag}: every icon-only button has a label`, !icons.length, icons);
    // The locked "Switch to LIVE…" opener is exempt: it only opens the gate,
    // which the P5 gate proves sends nothing at any step (network layer).
    check('AC-5', `${tag}: no control acts on money, orders or the desks`, !acting.length, acting);
  }

  return { results, shots, check, shot, auditScreen };
}

// The P5 LIVE gate ends each case back on the same frozen Settings page.
// Start fresh for phone rendering and for each wide shot: changing theme
// in place at 1440 changes the antialiasing around the cards.
export function createLiveGateView(page, openSettings) {
  let previous;
  return async (viewport, theme) => {
    const reuse = previous && previous.mobile === viewport.mobile && viewport.name !== '1440';
    previous = undefined; // a failed setup leaves no known settled view
    if (!reuse) {
      await openSettings(viewport, theme);
    } else {
      await configure(page, viewport, theme);
      await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
      const ready = `document.querySelector('#grp-amy [data-row]') &&
        (note => note && note.dataset.state !== 'loading')(document.getElementById('editNote'))`;
      const loaded = await readAfterPaint(page, 'document.activeElement?.blur(); window.scrollTo(0, 0); await document.fonts.ready', `Boolean(${ready})`);
      if (!loaded) await waitFor(page, ready);
    }
    previous = viewport;
  };
}

// The native Tab action and the dialog's keydown trap both move focus
// synchronously. Read after each keyUp, before another Tab can move it back.
export async function tabThroughGate(page) {
  const tab = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 0 };
  const trapped = [];
  for (let i = 0; i < 8; i++) {
    await page.s('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...tab });
    await page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...tab });
    trapped.push(await page.evaluate(`Boolean(document.activeElement?.closest('#gateDlg'))`));
  }
  return trapped;
}

export const proportional = (bars, label) => {
  const groups = new Map();
  for (const { v, w, cur } of bars) {
    if (v === 0) continue;
    const ratio = w / Math.abs(v), range = groups.get(cur);
    if (!Number.isFinite(v) || !Number.isFinite(w) || !Number.isFinite(ratio) || ratio <= 0) return { label, cur, v, w };
    if (!range) groups.set(cur, { min: ratio, max: ratio });
    else {
      range.min = Math.min(range.min, ratio);
      range.max = Math.max(range.max, ratio);
    }
  }
  for (const [cur, { min, max }] of groups) {
    const spread = (max - min) / max;
    if (spread > 0.03) return { label, cur, spread };
  }
  return null;
};
export const shifted = (a, b, keys = ['top', 'left', 'height', 'width']) => {
  const byKey = new Map();
  for (const r of b) byKey.set(r.key, r);
  const moved = [];
  for (const r of a) {
    const o = byKey.get(r.key);
    if (!o) { moved.push({ key: r.key, gone: true }); continue; }
    for (const k of keys) {
      if (!Number.isFinite(r[k]) || !Number.isFinite(o[k]) || Math.abs(r[k] - o[k]) > 0.5) {
        moved.push({ key: r.key, k, from: r[k], to: o[k] });
      }
    }
  }
  if (a.length !== b.length) moved.push({ count: [a.length, b.length] });
  return moved;
};
