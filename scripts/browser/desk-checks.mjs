// P3's Desk checks, importable without a browser,
// so a unit test holds their expectations against the page's own render.
// JOED-153 gate finding 7: AC-9 read a hero figure that had moved to the
// whole-account slot, and threw before the later groups (the slot is the
// whole-account block's since JOED-156). Import this after
// the page-module resolve hooks: it formats with the page's own format.js.
import { TERMS } from '../../public/joe/terms.js';
import { digits } from '../../public/joe/format.js';
import { divRound, UNIT } from '../../contracts/decimal.mjs';
import { copyText } from './shots.mjs';
import { readAfterPaint } from './gate.mjs';
import { readDeskRects } from './desk-disclosures.mjs';
import { boardCaptionCell, sharesBoardCaption, sharedSectionReason, sharedSectionPhrase, householdPnlReason } from '../../public/joe/desk.js';
import { waitingOnPrices, absentPnl } from '../../public/joe/board-state.js';
import { statePhrase } from '../../public/joe/ui.js';
import { capital, cellReason } from '../../public/joe/health.js';

export const HERO_PANELS = { 'hero.day': 'today.dayPnl', 'hero.open': 'today.openPnl', 'hero.since': 'today.totalPnl', 'hero.equity': 'today.equity' };
const HERO_KEYS = Object.values(HERO_PANELS);
const PNL_FIELDS = { 'hero.day': 'dayPnl', 'hero.open': 'openPnl' };
// Expected copy and its owner in the fixture walk. Use the approved household
// classifier for desk attribution, retaining the exact comparison of words.
export function heroProblemCaption(ctx, key) {
  const { states, feeds } = ctx, cell = states[HERO_PANELS[key]], board = boardCaptionCell(ctx);
  const shared = sharedSectionReason(HERO_KEYS.map(panel => states[panel]));
  const onBoard = sharesBoardCaption(cell, board), inSection = cell.reason && cellReason(cell.reason) === shared;
  const sectionOnBoard = inSection && board?.reason && cellReason(board.reason) === shared;
  const field = PNL_FIELDS[key];
  const household = field && !onBoard ? householdPnlReason(states, feeds.data?.value, field, shared) ??
    (key === 'hero.open' && feeds.data?.value && absentPnl(states, feeds.data.value, field) ? 'Unavailable' : null) : null;
  const text = onBoard || sectionOnBoard ? capital(statePhrase(board, '').text)
    : inSection ? sharedSectionPhrase(cell) : household ?? (key === 'hero.open' && waitingOnPrices(cell) ? 'Waiting on prices' : capital(statePhrase(cell, '', 'last good value', shared).text));
  return { section: Boolean(onBoard || inSection), text };
}

// The journey's separate reasons stay local. Open's pending broker prices
// use JOED-157's waiting words; Today gives its reason once, in its caption.
export const brokenJourneyTotalsOk = snapshot => {
  const { cells, account, say } = snapshot ?? {};
  const day = cells?.['hero.day'], open = cells?.['hero.open'], since = cells?.['hero.since'];
  // Only these two captions have phone separators. Avoid copying the
  // entire journey snapshot, including the unrelated cards and positions.
  return day?.state === 'broken' && typeof day.cap === 'string' && copyText(day.cap) === 'Not exact · waiting on the start-of-day value' &&
    say === 'No desk has an exact result for today.' && open?.state === 'broken' && open.cap === 'Waiting on prices' &&
    since?.state === 'broken' && typeof since.cap === 'string' && copyText(since.cap) === 'Unavailable · desk total incomplete' &&
    cells['hero.equity']?.state === 'fresh' && account?.state === 'fresh' && account.line === null;
};

// A percentage as the page writes it: sign, two decimals, a no-break space, %.
export function percentText(result, base) {
  const n = divRound(result * 10000n, base);
  return `${n < 0n ? '−' : n > 0n ? '+' : ''}${digits(n * UNIT / 100n)} %`;
}

// AC-9 on the design scenario: the kept holdings count only in the paper
// account. The kept section says so with the account's amount, the desks'
// money leaves them out, and the paper account (the whole-account block's
// value above the hero, JOED-156) includes them. `d` is deskChecks' reading
// of the page.
export const keptOnlyInAccount = d => d?.keptTerm === 'keptscope' &&
  /No desk may trade.*whole paper account only.*Every desk result and the Results screen exclude them.*own currency/.test(TERMS[d.keptTerm][1]) &&
  typeof d.keptCap === 'string' && /^Included in paper account \(€\s31\.482,75\)$/.test(d.keptCap) &&
  typeof d.keptState === 'string' && /^Worth €\s12\.248,00 and \$\s441,20 now\.$/.test(d.keptState) &&
  Array.isArray(d.kpis) && typeof d.kpis[1]?.value === 'string' && d.kpis[1].value.replace(/\s/g, '') === '€14.997,18' &&
  typeof d.account?.value === 'string' && d.account.value.replace(/\s/g, '') === '€31.482,75';

// Serialized into Chrome. Read the marks and linked or bare amounts in
// the same layout as the boxes used to check for movement.
function readEstimateStep(phase, boxes) {
  // The return to exact must remove even hidden marks.
  if (phase === 'exact') return { boxes, marks: document.querySelectorAll('.estimate-mark').length };
  if (phase === 'restored') {
    const rows = [...document.querySelectorAll('.desk-row')];
    return { boxes, targets: rows.length === 3 && rows.every(e => e.getBoundingClientRect().height >= 44) };
  }
  // Each rectangle is a snapshot, so one Range can measure all text nodes
  // and amounts without retaining a live Range for every label.
  const range = document.createRange();
  const visible = [...document.querySelectorAll('.estimate-mark')].filter(e => __audit.visible(e));
  const marks = visible.map(e => {
    const r = e.getBoundingClientRect(), label = e.parentElement, box = label.getBoundingClientRect();
    // Measure every other label child, including the state icon. Text
    // nodes need a Range; the absolutely positioned mark is excluded.
    const content = [...label.childNodes].filter(n => n !== e &&
      (n.nodeType === 3 ? n.textContent.trim() : n.nodeType === 1 && __audit.visible(n))).map(n => {
      if (n.nodeType === 1) return n.getBoundingClientRect();
      range.selectNode(n); return range.getBoundingClientRect();
    });
    return { text: e.textContent, label: e.getAttribute('aria-label'), role: e.getAttribute('role'), size: parseFloat(getComputedStyle(e).fontSize), title: e.getAttribute('title'),
      contained: [r, ...content].every(c => c.left >= box.left && c.right <= box.right && c.top >= box.top && c.bottom <= box.bottom),
      separate: content.length > 0 && content.every(c => r.right <= c.left || r.left >= c.right || r.bottom <= c.top || r.top >= c.bottom) };
  });
  const money = Array.from(document.querySelectorAll('.dnums .v > .bn, .dnums .v > .fig-link > .bn'), el => {
    range.selectNodeContents(el);
    const text = range.getBoundingClientRect(), box = el.getBoundingClientRect();
    return { text: el.textContent, left: text.left - box.left, right: box.right - text.right, height: box.height };
  });
  const step = { boxes, marks, money };
  if (phase === 'stale' || phase === 'kept') {
    const state = document.querySelector('#desk-j .dnums > div')?.dataset.state;
    if (phase === 'stale') step.icon = state === 'stale' && !!document.querySelector('#desk-j .compact-state[aria-label^="Stale"]');
    else {
      const amount = document.querySelector('#desk-j .compact-figure .bn')?.textContent?.trim();
      step.icon = state === 'broken' && !!document.querySelector('#desk-j .compact-state[aria-label^="Broken"]') && !!amount && amount !== '—';
    }
  }
  return step;
}

export function refreshEstimate(page, selectors, phase) {
  if (!['fresh', 'exact', 'stale', 'kept', 'restored'].includes(phase)) throw new TypeError(`Invalid Desk estimate phase: ${phase}`);
  const boxes = `(${readDeskRects})(${JSON.stringify(selectors)})`;
  return readAfterPaint(page, 'await window.__joedesk.refresh()', `(${readEstimateStep})(${JSON.stringify(phase)}, ${boxes})`);
}
