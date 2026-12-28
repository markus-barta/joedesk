// Shared P3/P5 Desk mechanics. Exercise actual buttons before reading details.
// No production test hooks or storage are needed.
import { launch } from './cdp.mjs';
import { discard, scratch } from './scratch.mjs';
import { settle } from './shots.mjs';

// Chrome can leave temporary downloads outside its profile. Keep the path
// short for its Unix socket and change TMPDIR only for the synchronous spawn.
export async function launchDeskBrowser(start = launch) {
  const dir = scratch('joed-');
  const cleanup = () => discard(dir, 'Desk browser temporary files');
  function spawnBrowser() {
    const previous = process.env.TMPDIR;
    try {
      process.env.TMPDIR = dir;
      return start({ commandTimeout: 30000 });
    } finally {
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
    }
  }
  try {
    const browser = await spawnBrowser();
    let closing;
    async function closeAndDiscard() {
      // If Chrome cannot exit, preserve its still-active profile.
      await browser.close();
      await cleanup();
    }
    return { ...browser, close() {
      return closing ??= closeAndDiscard().catch(error => { closing = undefined; throw error; });
    } };
  } catch (error) {
    try { await cleanup(); }
    catch (failure) { throw new AggregateError([error, failure], 'Desk browser launch and cleanup failed'); }
    throw error;
  }
}

// Empty captions take no space. Compare the rest of the layout across
// state transitions after subtracting the lines of actual explanatory text.
// The two primary captions share one grid row, so count only the taller one.
// Can also run inside a larger page read, so Phase B's amounts and
// adjusted boxes describe exactly the same render.
export function readDeskRects(selectors) {
  const styles = new Map(), rects = list => __audit.rects(list, styles);
  const boxes = rects(selectors);
  const [caption] = rects(['#heroL .primary-caption', '#heroL .phone-primary-note']).sort((a, b) => b.height - a.height);
  const lines = rects(['#heroL .board-caption', '#accountDetail .account-state',
    '#scr-desk .position-notes', '#scr-desk .position-mobile', '#scr-desk .position-summary',
    '#positions .pstate', '#kept .pstate', '#kept .keep-cap']);
  if (caption) lines.push(caption);
  const [warning] = rects(['#acctHero:has(#wholeDetail[hidden]) #acctChange']);
  if (warning) lines.push({ top: warning.top - 2, height: warning.height + 2 });
  const offset = y => lines.reduce((sum, line) => line.top + line.height <= y ? sum + line.height : sum, 0);
  return boxes.filter(r => r.key !== '#heroL .board-caption#0').map(r => {
    const above = offset(r.top);
    return { ...r, top: r.top - above, height: r.height - offset(r.top + r.height) + above };
  });
}

export function deskRects(page, selectors) {
  return page.evaluate(`(${readDeskRects})(${JSON.stringify(selectors)})`);
}

const moneyKeys = ['j', 'joe', 'joel', 'account'];

// Match the audit's half-pixel minimum. Only horizontal placement is
// viewport-relative: a collapsed desk can be below the fold.
function onPhone(box, width) {
  const span = (start, end, size) => [start, end, size].every(Number.isFinite) &&
    size >= 0.5 && end > start && Math.abs(end - start - size) <= 0.5;
  return box?.painted === true && span(box.left, box.right, box.width) && span(box.top, box.bottom, box.height) &&
    box.left >= -0.5 && box.right <= width + 0.5 && box.right > 0 && box.left < width;
}

function inside(box, owner) {
  return box.left >= owner.left - 0.5 && box.right <= owner.right + 0.5 &&
    box.top >= owner.top - 0.5 && box.bottom <= owner.bottom + 0.5;
}

// JOED-157: the household summary names its faulty desks. The complete
// reason is stated once across its independent figures, in the title and
// accessible text; a short first-figure warning need not repeat that reason.
export function collapsedMoneySummariesOk(snapshot, neutral) {
  const { controls, horizontal } = snapshot ?? {};
  if (!Array.isArray(controls) || !Number.isFinite(horizontal?.inner) ||
      !Number.isFinite(horizontal.scroll) || horizontal.scroll <= 0 || horizontal.scroll > horizontal.inner) return false;
  const missing = new Set(moneyKeys);
  const reason = neutral ? 'not exact' : 'not reported by the broker';
  for (const c of controls) {
    if (typeof c?.key !== 'string') return false;
    if (!moneyKeys.includes(c.key)) continue;
    if (!missing.delete(c.key)) return false;
    if (![c, c.labelBox, c.svgBox, c.useBox].every(box => onPhone(box, horizontal.inner)) ||
        !inside(c.labelBox, c) || !inside(c.svgBox, c) || !inside(c.useBox, c.svgBox)) return false;
    const warning = c.key === 'account' ? `Open result: ${neutral ? 'not exact' : 'unavailable for J, Joe and Joel'}`
      : `Today: ${neutral ? 'not exact' : 'unavailable · not reported by the broker'}`;
    if (c.hidden !== true || c.visible !== false || c.expanded !== 'false' || c.warning !== warning ||
        c.icon !== (neutral ? '#i-info' : '#i-stop') || typeof c.detail !== 'string' || !c.detail.startsWith(warning) ||
        !c.detail.includes(reason) || (!neutral && c.detail.indexOf(reason) !== c.detail.lastIndexOf(reason)) ||
        c.accessible !== c.detail) return false;
  }
  return missing.size === 0;
}

// Serialized into the page. A changed disclosure renders synchronously,
// then its caller waits for any resulting layout work.
export function clickDeskDisclosures(open) {
  if (typeof open !== 'boolean') throw new TypeError('Expected a boolean Desk disclosure state');
  const expected = String(open);
  // Validate the entire set before changing any part of the layout.
  const pending = [];
  for (const button of document.querySelectorAll('[data-desk-disclosure]')) {
    const expanded = button.getAttribute('aria-expanded');
    if (expanded === expected) continue;
    if (expanded !== 'true' && expanded !== 'false') {
      throw new Error(`Invalid Desk disclosure aria-expanded=${JSON.stringify(expanded)} for ${button.dataset?.deskDisclosure ?? button.id}`);
    }
    if (button.disabled || typeof button.click !== 'function') {
      throw new Error(`Cannot click Desk disclosure for ${button.dataset?.deskDisclosure ?? button.id}`);
    }
    pending.push(button);
  }
  for (const button of pending) button.click();
  return pending.length > 0;
}

export function setDeskDisclosures(page, open) {
  // Start the paint wait in the click task. An unchanged layout can return
  // immediately, and settle still owns the functional vs. capture delay.
  return settle(page, `if (!(${clickDeskDisclosures})(${JSON.stringify(open)})) return`);
}

export async function deskScopeText(page) {
  return page.evaluate(`(() => {
    const button = document.querySelector('#desksEyebrow .scope-info');
    button.click();
    try {
      const text = document.querySelector('#tip.on.pinned')?.textContent ?? '';
      return text.replace(/\\s+/g, ' ');
    } finally { button.click(); }
  })()`);
}

// Check the open account between the sticky header and phone navigation,
// then restore the caller's scroll position for first-screen captures.
export async function phoneAccountInView(page) {
  return page.evaluate(`(() => {
    const account = document.getElementById('acctHero'), top = scrollY, left = window.scrollX;
    try {
      account.scrollIntoView({ block: 'center', behavior: 'instant' });
      const box = account.getBoundingClientRect();
      return box.height > 0 && box.top >= document.querySelector('header.top').getBoundingClientRect().bottom &&
        box.bottom <= document.querySelector('.bottom-nav').getBoundingClientRect().top - 8;
    } finally { window.scrollTo({ top, left, behavior: 'instant' }); }
  })()`);
}

export async function phoneDeskSnapshot(page) {
  return page.evaluate(`(() => {
    // Reuse the boxes horizontal() already reads in this synchronous scan.
    const scan = __audit.screenScan(), visible = el => !!el && scan.visible(el);
    const moneyKeys = ${JSON.stringify(moneyKeys)};
    const pageY = y => Number.isFinite(y) ? y + scrollY : null;
    const bounds = r => ({ top: pageY(r.top), bottom: pageY(r.bottom), height: r.height, left: r.left, right: r.right });
    const rect = e => bounds(scan.rect(e));
    const paintedBox = el => {
      if (!el) return null;
      const box = scan.rect(el);
      return { ...bounds(box), width: box.width, painted: visible(el) && !el.closest('.vh') };
    };
    const onlyChild = (parent, selector) => {
      const nodes = parent?.querySelectorAll(selector);
      return nodes?.length === 1 && nodes[0].parentElement === parent && nodes[0].isConnected ? nodes[0] : null;
    };
    const warning = (label, reason, use) => ({
      warning: label?.innerText ?? '', detail: label?.title ?? '', accessible: reason?.textContent ?? '',
      icon: use?.getAttribute('href') ?? null,
    });
    const readControl = e => {
      const key = e.dataset.deskDisclosure, expanded = e.getAttribute('aria-expanded');
      const body = document.getElementById(e.getAttribute('aria-controls'));
      const state = { key, expanded, hidden: body?.hidden, visible: visible(body) };
      const branch = expanded === 'false' && moneyKeys.includes(key) &&
        onlyChild(onlyChild(e, '.disclosure-warning'), '.collapsed-summary');
      if (!branch) {
        return { ...rect(e), ...state, ...warning(e.querySelector('.summary-text'),
          e.querySelector('.disclosure-warning .vh'), e.querySelector('.disclosure-warning use')) };
      }
      // The collapsed branch uses display:contents. Measure its own ellipsized
      // label and painted SVG, keeping the full accessible reason separate.
      const label = onlyChild(branch, '.summary-text'), svg = onlyChild(branch, 'svg'), use = onlyChild(svg, 'use');
      return { ...paintedBox(e), ...state, ...warning(label, onlyChild(branch, '.vh'), use),
        labelBox: paintedBox(label), svgBox: paintedBox(svg), useBox: paintedBox(use) };
    };
    const controls = [...document.querySelectorAll('[data-desk-disclosure]')];
    const rows = [...document.querySelectorAll('.desk-row')];
    return {
      phone: matchMedia('(max-width: 480px)').matches,
      width: innerWidth, height: innerHeight, pageHeight: document.documentElement.scrollHeight,
      horizontal: scan.horizontal(), header: rect(document.querySelector('header.top')),
      bottomBar: rect(document.querySelector('.bottom-nav')),
      primary: [...document.querySelectorAll('#heroL .primary')].map(e => ({ ...rect(e), euros: e.querySelector('.display').innerText, pct: e.querySelector('.pct-slot').innerText })),
      sentence: rect(document.querySelector('#heroL .say')),
      desks: rect(document.querySelector('#desks')),
      market: rect(document.querySelector('.hero-r')),
      positions: rect(document.querySelector('.positions-section')),
      kept: rect(document.querySelector('.kept-section')),
      account: (() => { const e = document.getElementById('acctHero'); if (!e) return null;
        const cash = [...e.querySelectorAll('[data-cash]')].find(visible);
        return { ...rect(e), includes: e.querySelector('#acctIncludes').innerText, value: e.querySelector('#acctValue').innerText,
          line: e.querySelector('#acctChange [data-clamp]')?.innerText ?? null,
          ranges: rect(e.querySelector('#acctRanges')), chart: rect(e.querySelector('#acctChart')),
          cash: cash ? { ...rect(cash), text: cash.innerText.replace(/\\s+/g, ' ').trim(), name: cash.getAttribute('aria-label'), state: cash.dataset.state } : null }; })(),
      rows: rows.map(e => ({ ...rect(e), key: e.dataset.deskDisclosure, text: e.innerText, icon: Boolean(e.querySelector('.dmark svg')), state: e.querySelector('.compact-word').innerText,
        card: rect(e.closest('.dcard')),
        contentBottom: (() => { const w = e.querySelector('.disclosure-warning'); return rect(visible(w) ? w : e.querySelector('.compact-figure')).bottom; })(),
        values: [...e.querySelectorAll('.compact-figure')].map(v => v.querySelector('.bn').innerText),
        detailValues: [...document.querySelectorAll('#detail-' + e.dataset.deskDisclosure + ' .dnums .v .bn')].filter((v, i) => i !== 1).map(v => v.textContent) })),
      controls: controls.map(readControl),
    };
  })()`);
}
