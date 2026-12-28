// Shared P3/P5 CI scenarios. No browser is launched by importing this module.
import { readFileSync } from 'node:fs';
import { checkPointer, configure, navigate, runBoth, settle, waitFor, waitForBoard, copyText, VIEWPORTS, THEMES } from './shots.mjs';
import { readAfterPaint, WIDE_FONT } from './gate.mjs';
import { clickDeskDisclosures, readDeskRects } from './desk-disclosures.mjs';
import { ingress, at, advance } from './board.mjs';
import { readBoardRefresh } from './board-run.mjs';

const fixtures = JSON.parse(readFileSync(new URL('../../fixtures/phase-b.json', import.meta.url)));
// Prepare ingress once. Parse a private copy for every actual push, including
// the recovery after each mixed visit.
const exactTemplate = JSON.stringify(ingress(fixtures.exact));
const mixedTemplate = JSON.stringify(ingress(fixtures.mixed));
export const DETAIL_MONEY_SELECTOR = '.dnums .v .bn';

export function deskRankingSnapshot(data) {
  const next = advance(data, at(data.generatedAt, 10), data.seq + 1, { cents: [0, 0, 0] });
  const joe = next.desks.find(d => d.id === 'joe');
  joe.money.totalPnl.amount = '300'; joe.money.equity.amount = '5300';
  next.totals.totalPnl.amount = '475'; next.totals.equity.amount = '15475';
  return next;
}

// Replay the same ten-second ranking change on one board per layout. Move
// the fixture's simultaneous observations with its clock, leaving the start
// of the trading day alone. Each interaction still gets two real pushes.
export function deskRankingInitial(index) {
  if (!Number.isSafeInteger(index) || index < 0) throw new RangeError('Invalid ranking visit');
  const start = fixtures.exact.generatedAt;
  const now = at(start, index * 20);
  const data = JSON.parse(exactTemplate.replaceAll(JSON.stringify(start), JSON.stringify(now)));
  data.seq += index * 2;
  return data;
}

// Only state.json changes in these Desk fixtures.
export async function readPhaseBRefresh(page, ready, probe) {
  return readBoardRefresh(page, ready, probe, 'state');
}

const orderIs = ids => `Array.from(document.querySelector('.desk-grid')?.children ?? [], e => e.id).join() === ${JSON.stringify(ids)}`;
const initialOrder = orderIs('desk-j,desk-joel,desk-joe');
const changedOrder = orderIs('desk-joe,desk-j,desk-joel');
const released = `!document.querySelector('.desk-grid').contains(document.activeElement) && !document.getElementById('tip').classList.contains('on')`;
const RANKING = `(() => {
  const a = window.__rankAnchor, tip = document.getElementById('tip');
  const rect = e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; };
  return { connected: a.isConnected, focused: document.activeElement === a,
    tip: tip.classList.contains('on'), pinned: tip.classList.contains('pinned'),
    described: a.getAttribute('aria-describedby'), expanded: a.getAttribute('aria-expanded'),
    tipRect: rect(tip), anchorRect: rect(a), scroll: [scrollX, scrollY],
    cards: [...document.querySelector('.desk-grid').children].map(e => [e.id, ...rect(e)]),
    joe: document.querySelector('#desk-joe .dnums').textContent.replace(/\\s/g, '') };
})()`;

// A ranking refresh changes Joe only, so J's existing button identity is a
// strict check of reordering, independent of the content-rebuild handoff.
export async function deskRankingFocusChecks({ page, newBoard, check }) {
  for (const viewport of VIEWPORTS.filter(v => v.name !== '1024')) {
    const b = await newBoard();
    const modes = ['focused-term', 'pinned-tip', ...(viewport.mobile ? ['phone-row'] : [])];
    const visits = THEMES.flatMap(theme => modes.map(mode => ({ theme, mode })));
    for (const [index, { theme, mode }] of visits.entries()) {
      const tag = `${viewport.name} ${theme} ${mode} ranking refresh`;
      const data = deskRankingInitial(index);
      b.setNow(data.generatedAt);
      const setup = visits[index - 1]?.theme === theme ? checkPointer : configure;
      const [initial] = await runBoth(() => b.push(data), () => setup(page, viewport, theme));
      check('AC-33', `${tag}: initial snapshot accepted`, initial.status === 200, initial.body);
      // Disclosures render synchronously. Release any focus in the grid
      // before refreshing, then settle the scroll before taking focus.
      if (index === 0) await openDesk(page, b.url);
      const selector = mode === 'phone-row' ? '#desk-j .desk-row' : '#desk-j [data-term="today"]';
      const scroll = `document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`;
      const restored = await settle(page, `
        window.scrollTo(0, 0);
        await document.fonts.ready;
        (${clickDeskDisclosures})(${mode !== 'phone-row'});
        document.activeElement.blur(); document.body.click();
        ${index ? "await window.__joedesk.refresh('state');" : ''}
        if (!(${initialOrder})) return false;
        ${scroll}
      `);
      if (restored === false) {
        await waitFor(page, initialOrder);
        await settle(page, scroll);
      }
      const before = await readAfterPaint(page, `
        window.__rankAnchor = document.querySelector(${JSON.stringify(selector)});
        if (${JSON.stringify(mode)} === 'pinned-tip') {
          document.activeElement.blur(); __rankAnchor.click();
        } else __rankAnchor.focus({preventScroll:true});
      `, RANKING);
      check('AC-33', `${tag}: interaction is active before refresh`, before.connected && before.joe.includes('−€25,00') &&
        (mode === 'pinned-tip' ? !before.focused && before.tip && before.pinned : before.focused) &&
        (mode === 'phone-row' || before.tip && before.described === 'tip' && before.expanded === 'true'), before);
      const next = deskRankingSnapshot(data);
      b.setNow(next.generatedAt);
      const accepted = await b.push(next);
      check('AC-33', `${tag}: changed ranking accepted`, accepted.status === 200, accepted.body);
      const after = await readPhaseBRefresh(page,
        `document.querySelector('#desk-joe .dnums')?.textContent.replace(/\\s/g, '').includes('+€300,00')`, RANKING);
      check('AC-33', `${tag}: refreshed values keep the identical focused button and open tip anchor`, after.connected &&
        (mode === 'pinned-tip' ? !after.focused && after.pinned : after.focused) &&
        (mode === 'phone-row' || after.tip && after.described === 'tip' && after.expanded === 'true' &&
          JSON.stringify(after.tipRect) === JSON.stringify(before.tipRect)) && after.joe.includes('+€300,00'), { before, after });
      check('no-shift', `${tag}: deferred ranking causes zero card movement or scroll jump`,
        JSON.stringify(after.cards) === JSON.stringify(before.cards) &&
        JSON.stringify(after.anchorRect) === JSON.stringify(before.anchorRect) &&
        JSON.stringify(after.scroll) === JSON.stringify(before.scroll), { before, after });
      let done = await page.evaluate(`(async () => {
        delete window.__rankAnchor;
        document.activeElement.blur(); document.body.click();
        await window.__joedesk.refresh('state');
        return (${changedOrder}) ? (${released}) : null;
      })()`);
      if (done === null) {
        await waitFor(page, changedOrder);
        done = await page.evaluate(`(${changedOrder}) && (${released})`);
      }
      check('AC-33', `${tag}: latest ranking applies after focus and tip leave`, done);
    }
  }
}

// The mixed snapshot's header, Details and desk evidence, read the same way
// at every width. On phones the page joins "·" to the word before it with a
// no-break space (app.js), so visible text compares through copyText; names
// and titles are attributes and are compared as they are.
export const mixedHeaderOk = result => result?.headerTone === 'warn' && result.headerReason === 'open_unavailable_rth' &&
  typeof result.details === 'string' &&
  /Desk values are not exact(?! yet)/.test(result.details) &&
  copyText(result.details).includes('Exact for Joel; not exact for J · desk ledger not reconciled; not exact for Joe · start-of-day value missing') &&
  !/Today: not exact/.test(result.details);
export const mixedDesksOk = result => typeof result?.j === 'string' && typeof result.joe === 'string' && typeof result.joel === 'string' &&
  /desk ledger not reconciled/.test(result.j) &&
  result.joeDay?.name === 'Today: not exact · start-of-day value missing' && result.joeDay.title === result.joeDay.name &&
  !/start-of-day value missing/.test(result.joe) && result.joeStatus === null &&
  copyText(result.joeBars) === 'Last sessions' && result.joel.includes('+€5,00');

// Every font exercises real ingress. Only the sequence changes on a reused
// exact board. A mixed case always needs its own pre-recovery document.
export function phaseBFonts(mixed, previous = null) {
  return [null, WIDE_FONT].map(font => {
    const data = JSON.parse(mixed ? mixedTemplate : exactTemplate);
    const reuse = !mixed && previous !== null;
    if (reuse) data.seq = previous.seq + 1;
    previous = data;
    return { font, data, reuse };
  });
}

export function phaseBViews(mixed) {
  const views = [];
  for (const viewport of [...VIEWPORTS, { ...VIEWPORTS[2], name: '360', width: 360 }]) for (const theme of THEMES) {
    // Phone-specific text needs a fresh document at the layout boundary.
    const last = views.at(-1);
    const previous = last?.viewport.mobile === viewport.mobile ? last.data : null;
    for (const view of phaseBFonts(mixed, previous)) views.push({ viewport, theme, ...view });
  }
  return views;
}

// A new board has a unique origin. Wait for that URL explicitly so the
// previous document can't satisfy readiness while Chrome is navigating.
async function openDesk(page, url) {
  const target = url + '#desk';
  await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  await navigate(page, target);
  await waitForBoard(page, url, 'desk');
}

export async function showPhaseB(page, url, { reuse, font }) {
  if (!reuse) await openDesk(page, url);
  // The new snapshot arrives through state.json. Reset the font even on
  // reuse and always paint after the last real click.
  await settle(page, `
    window.scrollTo(0, 0);
    document.documentElement.style.setProperty('--font', ${JSON.stringify(font ?? '')});
    ${reuse ? "await window.__joedesk.refresh('state');" : ''}
    await document.fonts.ready;
    (${clickDeskDisclosures})(true);
  `);
}

// Independent expectations for fixtures/phase-b.json, in display order
// within each desk. The desks themselves change rank between snapshots.
const detailSlots = ['Today', 'Open', 'Since start'];
const exactAmounts = {
  'desk-j': ['+€50,00', '+€4,60', '+€150,00'],
  'desk-joe': ['−€5,00', '€0,00', '−€25,00'],
  'desk-joel': ['+€5,00', '€0,00', '+€25,00'],
};
const mixedAmounts = {
  ...exactAmounts,
  'desk-j': ['—', '—', '—'],
  'desk-joe': ['—', '€0,00', '−€25,00'],
};

// Serialized into the existing inspection. JOED-153 wraps exact Today/Since
// figures in Results links, so find the owning value line across either shape.
function readDetailMoney(selector) {
  const range = document.createRange();
  const contentBounds = node => {
    range.selectNodeContents(node);
    return range.getBoundingClientRect();
  };
  // Include ancestor opacity and inherited visibility, even offscreen.
  const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const hasArea = r => r && [r.left, r.right, r.top, r.bottom, r.width, r.height].every(Number.isFinite) &&
    r.width > 0 && r.height > 0 && r.right > r.left && r.bottom > r.top;
  return Array.from(document.querySelectorAll(selector), el => {
    const owner = el.closest('.v'), row = el.closest('.dnums');
    const amount = {
      desk: el.closest('.dcard')?.id, slot: Array.from(row?.children ?? []).indexOf(owner?.parentElement),
      text: el.textContent, visible: visible(el),
    };
    const contents = contentBounds(el), box = el.getBoundingClientRect(), line = owner?.getBoundingClientRect();
    for (const [part, rect] of Object.entries({ contents, box, line })) {
      if (!hasArea(rect)) return { ...amount, invalid: part };
    }
    // Keep the full range for width. It includes the half-size .u span's
    // inherited 26px line box, which baseline alignment can lower by 4px.
    // Measure its text alongside the sign, digits, dash and arrow.
    let left = contents.left - box.left, right = box.right - contents.right;
    let inset = Math.min(box.top - line.top, line.bottom - box.bottom, box.left - line.left, line.right - box.right);
    for (const child of el.childNodes) {
      const element = child.nodeType === Node.ELEMENT_NODE;
      if (element && !visible(child)) amount.visible = false;
      const ink = element && !child.matches('.u') ? child.getBoundingClientRect() : contentBounds(child);
      if (!hasArea(ink)) return { ...amount, invalid: 'ink' };
      left = Math.min(left, ink.left - box.left);
      right = Math.min(right, box.right - ink.right);
      inset = Math.min(inset, ink.top - box.top, box.bottom - ink.bottom);
    }
    return { ...amount, height: box.height, left, right, inset };
  });
}

export function phaseBMoneyFailure(money, mixed, state) {
  if (!Array.isArray(money)) return 'missing detail amounts';
  const rows = mixed && state === 'initial' ? mixedAmounts : exactAmounts;
  const missing = new Set(Object.keys(rows).flatMap(desk => detailSlots.map(slot => `${desk} ${slot}`)));
  for (const amount of money) {
    const { desk, slot } = amount ?? {};
    if (typeof desk !== 'string' || !Object.hasOwn(rows, desk) || !Number.isInteger(slot) || slot < 0 || slot >= detailSlots.length) {
      return `unexpected desk or slot: ${desk} ${detailSlots[slot] ?? slot}`;
    }
    const label = `${desk} ${detailSlots[slot]}`;
    if (!missing.delete(label)) return `${label}: duplicate amount`;
    const expected = rows[desk][slot];
    if (amount.text !== expected) return `${label}: expected ${expected}, got ${JSON.stringify(amount.text)}`;
    if (amount.visible !== true) return `${label}: hidden or missing visibility`;
    if (amount.invalid) return `${label}: invalid ${amount.invalid} bounds`;
    const { height, left, right, inset } = amount;
    if (height !== 26) return `${label}: height ${height}px`;
    if (!Number.isFinite(left) || left < 0 || !Number.isFinite(right) || right < 0) return `${label}: text margins ${left}, ${right}`;
    // Allow fractional font overhang without relaxing the horizontal text margins.
    if (!Number.isFinite(inset) || inset < -1) return `${label}: line inset ${inset}px`;
  }
  const [firstMissing] = missing;
  return firstMissing ? `${firstMissing}: missing amount` : null;
}

export function phaseBInspection(mixed) {
  const selectors = ['.dnums > div', '.dnums .v', DETAIL_MONEY_SELECTOR];
  return `(() => {
    const text = selector => document.querySelector(selector)?.innerText.replace(/\\s/g, '') ?? '';
    const money = (${readDetailMoney})(${JSON.stringify(DETAIL_MONEY_SELECTOR)});
    return {
      money, boxes: ${mixed ? `(${readDeskRects})(${JSON.stringify(selectors)})` : 'null'},
      day: text('[data-cell="hero.day"] .bn'), since: text('[data-cell="hero.since"] .bn'),
      percentages: [...document.querySelectorAll('#heroL .performance-pct')].map(e => e.textContent.replace(/\\s/g, '')),
      j: document.querySelector('#desk-j .desk-detail')?.innerText,
      joe: document.querySelector('#desk-joe .desk-detail')?.innerText,
      joeDay: (() => { const dash = document.querySelector('#desk-joe .desk-detail .dnums .bn'); return dash ? { name: dash.getAttribute('aria-label'), title: dash.title } : null; })(),
      joeStatus: document.querySelector('#desk-joe .card-status')?.innerText ?? null,
      joeBars: document.querySelector('#desk-joe .spark-h')?.innerText,
      joel: text('#desk-joel .dnums'),
      positions: text('#positions'),
      kept: text('#kept'),
      positionReason: document.querySelector('#positions .pstate')?.innerText,
      nulls: [...document.querySelectorAll('#positions .position-value')].map(e => ({ text: e.textContent, label: e.getAttribute('aria-label'), title: e.title })),
      keeps: [...document.querySelectorAll('[data-keep]')].map(e => ({ symbol: e.dataset.keep, actions: e.querySelectorAll('button, a, input, [tabindex]').length })),
      overflow: document.documentElement.scrollWidth > innerWidth,
      mode: document.getElementById('modeLabel')?.innerText,
      headerTone: document.getElementById('hdrHealth')?.dataset.tone,
      headerReason: document.getElementById('hdrHealth')?.dataset.reason,
      details: document.getElementById('healthPop')?.textContent,
    };
  })()`;
}

export async function phaseBChecks({ page, newBoard, check, shot, auditScreen, mixed = false }) {
  const inspection = phaseBInspection(mixed);
  let b;
  for (const { viewport, theme, font, data, reuse } of phaseBViews(mixed)) {
    if (!reuse) b = await newBoard();
    b.setNow(data.generatedAt);
    // Both fonts use the same emulation, even on a fresh mixed document.
    // The first capture restores the viewport. Verify the pointer again.
    const setup = font ? checkPointer : configure;
    const [accepted] = await runBoth(() => b.push(data), () => setup(page, viewport, theme));
    const fontTag = font ? '-wide' : '';
    const tag = `${viewport.name} ${theme}${fontTag} Phase B ${mixed ? 'mixed' : 'exact'}`;
    check('phase-b', `${tag}: real ingress accepts rev 10`, accepted.status === 200, accepted.body);
    await showPhaseB(page, b.url, { reuse, font });
    const inspect = async (state, ready) => {
      const { money, boxes, ...result } = ready
        ? await readPhaseBRefresh(page, ready, inspection)
        : await page.evaluate(inspection);
      const failure = phaseBMoneyFailure(money, mixed, state);
      check('AC-36', `${tag} ${state}: every detail amount is correct, visible and fits its own fixed line`, failure === null, failure);
      return { result, boxes };
    };
    let { result, boxes: before } = await inspect('initial');
    if (mixed) {
      // Amy's A3: the not-exact Today no longer warns; J's not-exact open result keeps the regular-hours warning.
      check('phase-b', `${tag}: withheld values keep the open-result warning, never a red header, with the not-exact status facts`, mixedHeaderOk(result), result);
      check('phase-b', `${tag}: incomplete totals stay dashes with no percentage`, result.day === '—' && result.since === '—' && result.percentages.length === 0, result);
      // JOED-148: Joe's lone not-exact Today keeps its reason on its own dash; the card adds no line.
      check('phase-b', `${tag}: independent exact desk survives ledger and SOD failures`, mixedDesksOk(result), result);
      check('phase-b', `${tag}: stale conid has accessible nulls and one section reason; the fresh conid keeps its worth`,
        result.nulls.length > 0 && result.nulls.every(n => n.text === '—' && n.label === n.title && /position update is old/.test(n.label)) &&
        /position update is old/.test(result.positionReason) && result.positions.includes('$40,01') && !result.positions.includes('$30,02'), result);
      if (viewport.width !== 360) await auditScreen(page, viewport, theme, 'desk Phase B mixed');
      await shot(page, viewport, `${viewport.name}-${theme}${fontTag}-desk-phase-b-mixed`, 'Synthetic ledger, SOD and per-conid callback failures beside exact values');
      const recovered = JSON.parse(exactTemplate); recovered.seq++; recovered.generatedAt = at(data.generatedAt, 30);
      b.setNow(recovered.generatedAt);
      const recovery = await b.push(recovered);
      check('phase-b', `${tag}: exact recovery accepted`, recovery.status === 200, recovery.body);
      const { result: exact, boxes: after } = await inspect('recovered', `document.querySelectorAll('#heroL .performance-pct').length === 2`);
      result = exact;
      check('no-shift', `${tag}: recovery moves detail money only by the removed warnings`,
        after.length === 27 && JSON.stringify(before) === JSON.stringify(after), { before, after });
    }
    check('phase-b', `${tag}: exact totals render Today and Since start in euros and percent`,
      result.day === '+€50,00' && result.since === '+€150,00' && result.percentages.join() === '+0,33%,+1,00%', result);
    check('phase-b', `${tag}: exact native position values, PAPER and inert account-level KEEP survive`,
      result.positions.includes('$20,01') && result.positions.includes('$40,01') && result.positions.includes('+$5,01') && result.positions.includes('−$0,01') &&
      result.kept.includes('Worth€600,01and$200,01now') &&
      result.keeps.map(k => k.symbol).join() === 'SXR8,TSLA' && result.keeps.every(k => k.actions === 0) && /PAPER/i.test(result.mode), result);
    check('phase-b', `${tag}: no horizontal overflow`, !result.overflow, result);
    // The shared audit's phone geometry is explicitly the 390 px reference.
    // The 360 px case above asserts its actual overflow and field behavior.
    if (viewport.width !== 360) await auditScreen(page, viewport, theme, `desk Phase B ${mixed ? 'recovered' : 'exact'}`);
    await shot(page, viewport, `${viewport.name}-${theme}${fontTag}-desk-phase-b-${mixed ? 'recovered' : 'exact'}`, 'Synthetic exact desk money and native position values; KEEP is account-level');
  }
}
