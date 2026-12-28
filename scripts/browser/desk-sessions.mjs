// JOED-153 in a real browser: Desk beside the design Results record, in the
// regular session and before the next open. Every card's last ten sessions
// (M4) are Results' per-desk Day figures; before the open the hero and the
// cards show the last session from the trade record (A2). Shared by P3;
// importing it launches nothing. Import it after the page-module resolve
// hooks (browser-p3.mjs registers them): it reads the page's own model.
import { scenario, NOW, at, ACTOR } from './board.mjs';
import { designResults, openResultsBoard, withTradeSummaries } from './results.mjs';
import { VIEWPORTS, THEMES, configure, settle, waitFor, withCleanup } from './shots.mjs';
import { readAfterPaint } from './gate.mjs';
import { clickDeskDisclosures, deskScopeText } from './desk-disclosures.mjs';
import { controlCentre } from './settings-run.mjs';
import { sessionDayName } from '../../time.mjs';
import { decimalUnits } from '../../contracts/decimal.mjs';
import * as M from '../../public/joe/results-model.js';
import * as hm from '../../public/joe/history-model.js';
import { eur } from '../../public/joe/format.js';
import { percentOf } from '../../public/joe/performance.js';
import { barLabel, resultsHref, percentHtml, sessionWarning } from '../../public/joe/desk.js';

const DESKS = ['j', 'joe', 'joel'];
// Thu 15 Oct 2026, 04:00 in New York: before the open, Desk shows Wednesday.
export const BEFORE_OPEN = '2026-10-15T08:00:00.000Z';
// The ten regular sessions on the bars at both times (the market is open on
// Columbus Day, 12 Oct). At NOW the last one is today's live bar.
export const SESSIONS = ['2026-10-01', '2026-10-02', '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-12', '2026-10-13', '2026-10-14'];

const words = text => String(text ?? '').replace(/\s+/g, ' ').trim();
// Amounts compare without their spaces: the figure markup puts none after €.
const bare = text => String(text ?? '').replace(/\s+/g, '');

// The design record with Joel's trades taken out (every day summary
// recomputed): a record that covers his whole period and shows no trade, so
// his card is one row (M5), whatever his positions panel does.
export function quietJoelResults(when, build = designResults) {
  const record = build(when);
  return withTradeSummaries({ ...record, days: structuredClone(record.days), trades: record.trades.filter(t => t.desk !== 'joel') });
}

// What Desk must show, from the record and the page's inputs through Results'
// own model (as P4's expected()): each desk's Day figure per session; live,
// today's bar from the desk's exact Today; before the open, the household's
// last session with Results' base for that day.
export function expectedSessions({ record, snapshot, points, nowMs, live }) {
  const ix = M.indexResults(record), today = M.viennaDate(nowMs), ts = ix.meta.trackingStart;
  const deskOf = id => snapshot.desks.find(d => d.id === id);
  const todayUnits = DESKS.map(id => { const e = deskOf(id)?.money.equity; return e ? decimalUnits(e.amount) : null; });
  const cols = hm.toColumns(points);
  const current = Object.fromEntries(DESKS.map((id, i) => [id, todayUnits[i] === null ? null : deskOf(id)]));
  const inputs = { today, todayUnits, nowMs, cols, cuts: M.basisCuts(cols, current, nowMs) };
  const periods = new Map(SESSIONS.map(k => [k, M.periodOf('day', k, today, ts)]));
  const lastUnits = {};
  const dayOf = (k, desks) => {
    const per = periods.get(k);
    return { per, R: M.rollup(ix, per, desks, M.moneyContext(ix, inputs, per, desks)) };
  };
  const bars = Object.fromEntries(DESKS.map(id => [id, SESSIONS.map((k, i) => {
    const href = resultsHref('day', k, id);
    if (live && i === SESSIONS.length - 1) {
      const units = decimalUnits(deskOf(id).money.dayPnl.amount);
      return { day: k, today: true, href, units, label: barLabel(units), name: `Today · ${sessionDayName(k)}: ${eur(units, true)}, so far · after fees` };
    }
    // A day without a trade or a change in the record is a dash, as on
    // Results, with the day's own coverage marker.
    const { R } = dayOf(k, [id]), warning = sessionWarning({ ix, today }, k, [id]);
    // Keep the actual rollup, even when the bar itself displays a dash.
    if (!live && i === SESSIONS.length - 1) lastUnits[id] = R.units.net;
    if (R.empty) return { day: k, today: false, href, units: null, label: null, name: `${sessionDayName(k)}: no trades recorded${warning ? ` · ${warning.text}` : ''}` };
    const units = R.units.net;
    return { day: k, today: false, href, units, label: units === null ? null : barLabel(units),
      name: `${sessionDayName(k)}: ${units === null ? '' : eur(units, true)}, after fees · from Results${warning ? ` · ${warning.text}` : ''}` };
  })]));
  let last = null;
  if (!live) {
    const k = SESSIONS.at(-1), { per, R } = dayOf(k, DESKS), base = M.periodBase(ix, inputs, per, DESKS);
    last = { day: k, units: R.units.net, base, percent: percentOf(R.units.net, base), desks: lastUnits };
  }
  return { bars, last };
}

// The page's bars, labels, zero lines and (before the open) the dated hero
// and card figures, as rectangles and words.
const DESK = `(() => {
  const rect = e => { if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
  const shown = e => { if (!e || !e.getClientRects().length) return false; const s = getComputedStyle(e); return s.display !== 'none' && s.visibility === 'visible'; };
  const words = e => (e?.innerText ?? e?.textContent ?? '').replace(/\\s+/g, ' ').trim();
  const hero = document.querySelector('#heroL [data-cell="hero.day"]');
  const slot = document.getElementById('sessSlot');
  const desks = {};
  for (const id of ['j', 'joe', 'joel']) {
    const card = document.getElementById('desk-' + id), box = card?.querySelector('.bars:not(.bars-why)');
    const first = card?.querySelector('.desk-detail .dnums > div');
    desks[id] = {
      card: rect(card), why: words(card?.querySelector('.bars-why')),
      first: first ? { label: words(first.querySelector('.k')), value: words(first.querySelector('.v .bn')), href: first.querySelector('.v a.fig-link')?.getAttribute('href') ?? null } : null,
      axis: [...(card?.querySelectorAll('.bars-ax span') ?? [])].map(s => words(s)),
      box: rect(box), zero: rect(box?.querySelector('.bz')), need: box ? Number(box.dataset.need) : null,
      bars: box ? [...box.querySelectorAll('a.b')].map(a => {
        const i = a.querySelector('i'), inner = a.querySelector('.bl.in'), outer = a.querySelector('.bl.out');
        const label = shown(inner) ? inner : shown(outer) ? outer : null, s = getComputedStyle(i);
        return { href: a.getAttribute('href'), name: a.getAttribute('aria-label'), today: a.classList.contains('today'), tone: i.className,
          bar: rect(i), fill: s.backgroundColor, ring: s.boxShadow, keep: Boolean(outer?.classList.contains('keep')),
          text: (inner ?? outer)?.textContent ?? null, label: label ? { inside: label === inner, ...rect(label) } : null };
      }) : [],
    };
  }
  return {
    width: innerWidth, phase: document.getElementById('deskHero')?.dataset.phase ?? null,
    hero: hero ? { phase: hero.dataset.phase, label: words(hero.querySelector('.hero-k')), value: words(hero.querySelector('.display .bn')),
      href: hero.querySelector('.display a.fig-link')?.getAttribute('href') ?? null, pct: words(hero.querySelector('.pct-slot .performance-pct')) } : null,
    slot: slot ? { display: getComputedStyle(slot).display, height: slot.getBoundingClientRect().height } : null,
    chartHidden: document.getElementById('heroChart')?.hidden ?? null,
    desks,
  };
})()`;

// The tip of one bar under keyboard focus: focus its neighbour, then Tab or
// Shift+Tab onto it, so the bar matches :focus-visible as a keyboard user's would.
const prepareFocus = (id, index) => index === undefined ? 'document.activeElement?.blur()'
  : `document.querySelectorAll('#desk-${id} .bars a.b')[${index === 0 ? 1 : index - 1}].focus()`;

async function focusBar(page, id, index, next) {
  const shift = index === 0;
  await page.s('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0 });
  await page.s('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0 });
  // The keyboard tip is CSS :focus-visible. Reading computed style and the
  // boxes after keyUp resolves it synchronously, unlike a touch navigation.
  return page.evaluate(`(() => {
    const a = document.querySelectorAll('#desk-${id} .bars a.b')[${index}], tip = a.querySelector('.bt'), card = document.getElementById('desk-${id}');
    const outer = a.querySelector('.bl.out'), inner = a.querySelector('.bl.in');
    const shown = e => Boolean(e && e.getClientRects().length && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility === 'visible');
    const r = tip.getBoundingClientRect(), c = card.getBoundingClientRect();
    const reading = { focused: document.activeElement === a && a.matches(':focus-visible'), tip: shown(tip), text: tip.textContent.replace(/\\s+/g, ' ').trim(),
      label: shown(outer) || shown(inner), inside: r.left >= c.left - 0.5 && r.right <= c.right + 0.5 && r.left >= 0 && r.right <= document.documentElement.clientWidth };
    ${prepareFocus(id, next)};
    return reading;
  })()`);
}

// One touch tap at the centre of an element (CDP touch, as a finger would).
async function tapOn(page, selector, probe) {
  // As in P5, remeasure after scrolling only when outside the safe area.
  const r = await controlCentre(page, selector);
  await page.s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [r] });
  await page.s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  return probe ? readAfterPaint(page, '', probe) : settle(page);
}
const TAP_STATE = `(() => {
  const tip = document.querySelector('#desk-joe .bars-tap'), bar = document.querySelectorAll('#desk-joe .bars a.b')[4], card = document.getElementById('desk-joe');
  const shown = e => Boolean(e && !e.hidden && e.getClientRects().length && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility === 'visible');
  const r = tip.getBoundingClientRect(), c = card.getBoundingClientRect();
  return { shown: shown(tip), text: tip.innerText.replace(/\\s+/g, ' ').trim(), link: tip.querySelector('a.bars-go')?.getAttribute('href') ?? null,
    icon: tip.querySelector('a.bars-go use')?.getAttribute('href') ?? null, tapped: bar.classList.contains('tapped'),
    label: [...bar.querySelectorAll('.bl')].some(shown), inside: r.left >= c.left - 0.5 && r.right <= c.right + 0.5,
    navigated: window.__barNav ?? [], screen: document.body.dataset.screen, hash: location.hash };
})()`;
// The same Results address, whatever order the router writes its query in.
export const sameAddress = (got, href) => {
  if (typeof got !== 'string' || typeof href !== 'string' || got.split('?').length !== 2) return false;
  const [route, actual] = got.split('?'), [target, expected] = href.split('?');
  const query = new URLSearchParams(actual), want = new URLSearchParams(expected);
  return route === '#results' && route === target && query.size === 3 && want.size === 3 &&
    ['period', 'date', 'desk'].every(k => want.get(k) && query.get(k) === want.get(k));
};
// Exported for the offline run of these steps (test/desk-session.mjs); the
// gate's own check() comes in with the page, never from an outer scope.
export async function touchChecks(options) {
  const { page } = options;
  return withCleanup(async () => {
    await page.evaluate(`
      window.__barNav = [];
      window.__barHash = e => window.__barNav.push(new URL(e.newURL).hash);
      addEventListener('hashchange', window.__barHash)`);
    await checkBarTaps(options);
  }, () => page.evaluate(`
    if (window.__barHash) removeEventListener('hashchange', window.__barHash);
    delete window.__barHash;
    delete window.__barNav`), 'Desk touch checks and navigation cleanup failed');
}

async function checkBarTaps({ page, check, tag, want }) {
  const bar = '#desk-joe .bars a.b:nth-of-type(5)', w = want.bars.joe[4];
  const words5 = words(w.units === null ? sessionDayName(w.day) : `${sessionDayName(w.day)} · ${eur(w.units, true)}`);
  const first = await tapOn(page, bar, TAP_STATE);
  check('M4', `${tag} touch: a first tap on a bar shows its tip (date, exact amount, Open in Results) and its label, and stays on Desk`,
    first.shown && first.text.startsWith(words5) && first.text.endsWith('Open in Results') && first.link === w.href && first.icon === '#i-chev-r' &&
    first.tapped && first.label && first.inside && !first.navigated.length && first.screen === 'desk', { ...first, want: words5, href: w.href });
  const second = await tapOn(page, bar, TAP_STATE);
  // A plain hash link changes the address; JOED-152's router opens the
  // screen itself (a history entry, no hashchange). Either way: that day.
  const went = second.navigated[0] ?? (second.screen === 'results' ? second.hash : null);
  check('M4', `${tag} touch: a second tap on the same bar opens Results for that day`, sameAddress(went, w.href) && !second.shown, { ...second, went });
  if (second.screen !== 'desk') {
    await page.evaluate('history.back()');
    await waitFor(page, `document.body.dataset.screen === 'desk' && location.hash === '#desk'`);
    await settle(page);
  }
  await page.evaluate(`window.__barNav = []`);
  await tapOn(page, bar);
  await page.s('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.s('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  // Escape hides the tip synchronously on keydown. The follow-link timer
  // belongs to the second tap above, which still gets both frames.
  const escaped = await page.evaluate(TAP_STATE);
  await tapOn(page, bar);
  const elsewhere = await tapOn(page, '#desk-joe .desk-detail header h3', TAP_STATE);
  check('M4', `${tag} touch: Escape or a tap elsewhere closes the tip without opening Results`,
    !escaped.shown && !escaped.tapped && !elsewhere.shown && !elsewhere.tapped && !elsewhere.navigated.length &&
    escaped.screen === 'desk' && elsewhere.screen === 'desk', { escaped, elsewhere });
}

const alpha = color => { const m = color.match(/^rgba\(.*,\s*([\d.]+)\)$/) ?? color.match(/\/\s*([\d.]+)\)$/); return m ? Number(m[1]) : 1; };
const overlap = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));

// A frozen record can be resized and rethemed in place. Start a new document
// for phone-specific text, and after any visit to Results with its history entry.
export function sessionViews(live) {
  const views = [];
  for (const viewport of [...VIEWPORTS, { ...VIEWPORTS[2], name: '360', width: 360 }]) for (const theme of THEMES) {
    const previous = views.at(-1);
    const reload = !previous || previous.viewport.mobile !== viewport.mobile || previous.touch;
    views.push({ viewport, theme, reload, touch: live && viewport.mobile });
  }
  // The stale clock changes the account chart. Exercise it last on desktop
  // so the following phone starts fresh, without resizing a recovered chart.
  if (live) views.findLast(view => !view.viewport.mobile).staleAfter = { viewport: VIEWPORTS[0], theme: 'light', reload: false };
  return views;
}

const BARS_READY = `document.querySelectorAll('.dcard .bars a.b').length === 30 &&
  ['j', 'joe', 'joel'].every(id => document.querySelectorAll('#desk-' + id + ' .bars a.b').length === 10)`;
const STALE = `document.querySelector('#hdrHealth').dataset.reason === 'snapshot_stale'`;
const STALE_BARS = `[...document.querySelectorAll('.dcard')].map(c => {
  const bars = [...c.querySelectorAll('.bars a.b')], t = bars.at(-1);
  return { id: c.id.slice(5), n: bars.length, today: Boolean(t?.classList.contains('today')), dashed: Boolean(t?.querySelector('i.nx')), live: Boolean(t?.querySelector('i.live')),
    labels: t ? t.querySelectorAll('.bl').length : -1, name: t?.getAttribute('aria-label') ?? null, past: bars.slice(0, -1).map(a => a.getAttribute('aria-label')) };
})`;

// Check and open the real disclosure controls in the task that starts the
// two-frame wait, even when the resize or refresh left them all open.
export async function readSessionView(page, url, { viewport, theme, reload }, ready, probe) {
  await configure(page, viewport, theme);
  if (reload) await openResultsBoard(page, url, 'desk');
  const refresh = reload ? '' : `
    if (document.body.dataset.screen !== 'desk' || location.hash !== '#desk') throw Error('Expected Desk before reusing session view');
    window.scrollTo(0, 0); await window.__joedesk.refresh('state');`;
  return readReadyLayout(page, ready, probe, expression =>
    readAfterPaint(page, `${refresh} (${clickDeskDisclosures})(true)`, expression));
}

async function readReadyLayout(page, ready, probe, read) {
  // Read the ready layout in the same round trip. If it arrives late,
  // retain the normal timeout and wait for its own pair of frames.
  const view = await read(`(${ready}) ? (${probe}) : null`);
  if (view !== null) return view;
  try { await waitFor(page, ready); }
  catch (error) {
    let state;
    try {
      state = await page.evaluate(`({
        screen: document.body.dataset.screen, reason: document.getElementById('hdrHealth')?.dataset.reason,
        cards: [...document.querySelectorAll('.dcard')].map(c => [c.id, c.dataset.layout, c.querySelectorAll('.bars a.b').length])
      })`);
    } catch { state = null; }
    throw new Error(`Desk sessions: ${error.message}. Last layout: ${JSON.stringify(state)}`, { cause: error });
  }
  return readAfterPaint(page, '', probe);
}

async function withStaleClock(board, when, read) {
  board.setNow(at(when, 75));
  try { return await read(); }
  finally { board.setNow(at(when, 9)); }
}

const HALF_CENT = decimalUnits('0.005');
const sessionTone = units => units === null ? 'nx' : units >= HALF_CENT ? 'gain' : units <= -HALF_CENT ? 'loss' : 'flat';
// Top and height each round to tenths, then to browser subpixels. The
// bottom edge can accumulate both errors.
const near = (a, b, tolerance = 0.08) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance;

// M4 in box-relative pixels. Scale the unrounded Day and Today amounts,
// including zero, before applying the minimum heights and centred markers.
export function sessionScale(id, desk, sessions) {
  const plot = 50, inset = 13, boxHeight = plot + 2 * inset;
  const amounts = sessions.map(w => Number(w.units ?? 0n));
  const high = Math.max(0, ...amounts), span = high - Math.min(0, ...amounts);
  const pxPerUnit = span ? plot / span : 0;
  const zero = span ? inset + high * pxPerUnit : boxHeight / 2;

  const origin = desk?.box?.t;
  const offset = y => Number.isFinite(origin) && Number.isFinite(y) ? y - origin : null;
  const rect = r => ({ t: offset(r?.t), b: offset(r?.b), h: Number.isFinite(r?.h) ? r.h : null });
  const box = rect(desk?.box), line = rect(desk?.zero);
  const bars = Array.isArray(desk?.bars) ? desk.bars : [];
  const peaks = { gain: 0, loss: 0 }, measured = { gain: 0, loss: 0 };
  const failures = [];
  for (const [i, { day, units, today }] of sessions.entries()) {
    const tone = sessionTone(units);
    const h = tone === 'nx' ? 18 : tone === 'flat' ? (today ? 3 : 2) : Math.max(3, Math.abs(amounts[i]) * pxPerUnit);
    const t = zero - (tone === 'gain' ? h : tone === 'loss' ? 0 : h / 2);
    const x = bars[i], bar = rect(x?.bar);
    const colour = typeof x?.tone === 'string' ? x.tone : '';
    let attached = true;
    if (tone === 'gain' || tone === 'loss') {
      peaks[tone] = Math.max(peaks[tone], h);
      measured[tone] = Math.max(measured[tone], bar.h ?? 0);
      attached = near(tone === 'gain' ? bar.b : bar.t, line.t, 0.6);
    }
    if (!colour.split(' ').includes(tone) || !attached || !near(bar.h, h) || !near(bar.t, t) || !near(bar.b, t + h, 0.15)) {
      failures.push({ i, day, units: String(units), today, expected: { tone, t, b: t + h, h }, observed: { tone: colour, ...bar } });
    }
  }
  // The tallest gain and loss still total 50 px unless a floor or a flat
  // marker changes an extreme (including a desk with no signed bars).
  const expected = { count: sessions.length, boxHeight, zero, tall: peaks.gain + peaks.loss };
  const observed = { count: bars.length, box, line, tall: measured.gain + measured.loss };
  const ok = bars.length === sessions.length && near(box.h, boxHeight) && near(box.b, boxHeight) &&
    near(line.t, zero) && Number.isFinite(line.h) && near(line.b, line.t + line.h) &&
    near(observed.tall, expected.tall, 1) && !failures.length;
  return { id, ok, expected, observed, failures };
}

export async function deskSessionChecks({ page, newBoard, check, shot, auditScreen }) {
  await page.s('Emulation.setFocusEmulationEnabled', { enabled: true });
  // Use one board per session time. The quiet Joel case only changes Results.
  for (const when of [NOW, BEFORE_OPEN]) {
    const live = when === NOW, phase = live ? 'live' : 'before the open';
    const { snapshot, history } = scenario(when);
    const b = await newBoard({ history });
    b.setNow(when);
    const pushed = await b.push(snapshot);
    check('M4', `sessions ${phase}: the design snapshot is accepted`, pushed.status === 200, pushed.body);
    const record = designResults(when, { history });
    delete record.receivedAt;
    const accepted = await b.pushResults(record);
    check('M4', `sessions ${phase}: the design Results record is accepted`, accepted.status === 200, accepted.body);
    b.setNow(at(when, 9));
    const served = await readSessionFeed(b, 'history');
    if (!Array.isArray(served?.points) || !served.points.length) throw new Error(`Desk sessions ${phase}: missing history points`);
    const want = expectedSessions({ record: { ...record, receivedAt: accepted.body.receivedAt ?? when }, snapshot, points: served.points, nowMs: Date.parse(at(when, 9)), live });
    for (const view of sessionViews(live)) {
      const { viewport, theme, touch } = view;
      const tag = `${viewport.name} ${theme} sessions ${phase}`;
      const r = await readSessionView(page, b.url, view, BARS_READY, DESK);
      if (r.width !== viewport.width) throw new Error(`${tag}: expected width ${viewport.width}, measured ${r.width}`);
      // Check details are logged as JSON: no BigInt in them.
      const facts = DESKS.map(id => ({ id, bars: r.desks[id].bars.map(x => ({ href: x.href, name: x.name, text: x.text, today: x.today, label: x.label })),
        want: want.bars[id].map(w => ({ ...w, units: String(w.units) })) }));
      check('M4', `${tag}: every card draws its last ten sessions, each opening Results for that day and desk`,
        DESKS.every(id => r.desks[id].bars.length === 10 && r.desks[id].bars.every((x, i) => x.href === want.bars[id][i].href && x.today === want.bars[id][i].today)), facts);
      check('M4', `${tag}: each bar is Results’ Day figure for its desk, today’s the desk’s live Today`,
        DESKS.every(id => r.desks[id].bars.every((x, i) => x.name === want.bars[id][i].name && x.text === want.bars[id][i].label)), facts);
      const scale = DESKS.map(id => sessionScale(id, r.desks[id], want.bars[id]));
      check('M4', `${tag}: every card is on its own scale, sign-coloured, from its zero line`, scale.every(s => s.ok), scale);
      if (live) {
        const todays = DESKS.map(id => { const x = r.desks[id].bars.at(-1); return { id, tone: x.tone, h: x.bar?.h, alpha: alpha(x.fill), ring: x.ring, label: x.label, keep: x.keep }; });
        check('M4', `${tag}: today’s bar is filled at 60 % with an outline, at least 3 px, and keeps its label outside`,
          todays.every(t => /\blive\b/.test(t.tone) && t.h >= 2.95 && Math.abs(t.alpha - 0.6) <= 0.02 && /inset/.test(t.ring) && t.keep && t.label && !t.label.inside), todays);
      } else {
        check('M4', `${tag}: before the open no bar is today’s and the axis ends on the last session`,
          DESKS.every(id => r.desks[id].bars.every(x => !x.today) && r.desks[id].axis.at(-1) === words(sessionDayName(SESSIONS.at(-1)))), DESKS.map(id => ({ id, axis: r.desks[id].axis })));
      }
      // Labels: inside the bar when shown there, else at its x across zero;
      // none collide; the extremes and today's are always shown.
      const labels = DESKS.map(id => {
        const d = r.desks[id], ws = want.bars[id], seen = d.bars.filter(x => x.label);
        const placed = d.bars.every((x, i) => {
          if (!x.label) return true;
          if (!x.bar || !d.zero) return false;
          const L = x.label, mid = (x.bar.l + x.bar.r) / 2;
          if (L.inside) return L.l >= x.bar.l - 0.5 && L.r <= x.bar.r + 0.5 && L.t >= x.bar.t - 0.5 && L.b <= x.bar.b + 0.5;
          return Math.abs((L.l + L.r) / 2 - mid) <= 1 && (sessionTone(ws[i].units) === 'gain' ? L.t >= d.zero.b - 0.5 : L.b <= d.zero.t + 0.5);
        });
        const clashes = [];
        for (let i = 0; i < seen.length; i++) for (let j = i + 1; j < seen.length; j++) if (overlap(seen[i].label, seen[j].label) > 0.5) clashes.push([seen[i].text, seen[j].text]);
        // A bar without a figure (a dashed outline) has no value to label.
        const boxWidth = d.box?.w, all = d.bars.every((x, i) => x.label || ws[i].units === null);
        return { id, placed, clashes, kept: d.bars.every(x => !x.keep || x.label), all, need: d.need, boxWidth,
          ok: placed && !clashes.length && d.bars.every(x => !x.keep || x.label) && Number.isFinite(boxWidth) && (boxWidth <= d.need - 0.02 || all) };
      });
      check('M4', `${tag}: every bar carries its value inside or across zero, labels never collide, and the extremes and today keep theirs`, labels.every(l => l.ok), labels);
      // The craft audit with the bars drawn (the 390 px audit is the phone reference).
      if (viewport.width !== 360) await auditScreen(page, viewport, theme, `desk sessions ${phase}`);
      await shot(page, viewport, `${viewport.name}-${theme}-desk-sessions-${live ? 'live' : 'before-open'}`, `Desk with the design Results record, ${phase}`);
      // Keyboard focus shows the date and the exact amount, on the card.
      // Prepare the next neighbour (or blur) only after recording the
      // current tip. Each bar still gets a real keyDown and keyUp.
      const tips = [], indices = [0, 4, 9];
      await page.evaluate(prepareFocus('joe', indices[0]));
      for (const [i, index] of indices.entries()) {
        const t = await focusBar(page, 'joe', index, indices[i + 1]), w = want.bars.joe[index];
        const when = w.today ? `Today · ${sessionDayName(w.day)}` : sessionDayName(w.day);
        tips.push({ index, ...t, want: words(w.units === null ? when : `${when} · ${eur(w.units, true)}`) });
      }
      check('M4', `${tag}: keyboard focus on a bar shows its label and a tip with the date and the exact amount, inside the card`,
        tips.every(t => t.focused && t.tip && (t.label || want.bars.joe[t.index].units === null) && t.inside && t.text.startsWith(t.want)), tips);
      // Touch (gate finding 5): a first tap shows the tip with the way to
      // Results and stays on Desk; a second tap on the bar opens Results; Escape
      // or a tap elsewhere closes the tip.
      if (touch) await touchChecks({ page, check, tag, want });
      if (view.staleAfter) {
        const stale = await withStaleClock(b, when, () =>
          readSessionView(page, b.url, view.staleAfter, `${STALE} && ${BARS_READY}`, STALE_BARS));
        check('M4', 'sessions stale: today’s bar turns into a dashed outline without a number; the past sessions keep Results’ figures',
          stale.length === 3 && stale.every(x => x.n === 10 && x.today && x.dashed && !x.live && x.labels === 0 && x.name?.startsWith(`Today · ${sessionDayName(SESSIONS.at(-1))}: `) && !x.name.includes('€') &&
            // The record is old by then too: every bar from it says so (fix round 3).
            x.past.length === 9 && x.past.every((n, i) => n.startsWith(`${want.bars[x.id][i].name} · Results as of `) && n.endsWith(' · updates are late'))), stale);
      }
      if (!live) {
        const hero = r.hero, last = want.last;
        check('A2', `${tag}: before the open the hero shows the last session from Results with its base`,
          r.phase === 'last' && hero?.phase === 'last' && hero.label === words(`Last session · ${sessionDayName(last.day)}`) && bare(hero.value) === bare(eur(last.units, true)) &&
          hero.href === resultsHref('day', last.day, 'all') && (await deskScopeText(page)).includes(words(`Results day base of ${eur(last.base)}`)) && hero.pct === words(percentHtml(last.percent).replace(/<[^>]+>/g, '')),
          { hero, want: { units: String(last.units), base: String(last.base), percent: String(last.percent) } });
        check('A2', `${tag}: before the open each card’s first figure is its last session from Results`,
          DESKS.every(id => { const f = r.desks[id].first; return f && f.label.startsWith(words(sessionDayName(last.day))) && bare(f.value) === bare(eur(last.desks[id], true)) && f.href === resultsHref('day', last.day, id); }),
          DESKS.map(id => ({ id, first: r.desks[id].first, want: String(last.desks[id]) })));
        check('M3', `${tag}: before the open the session line keeps no space and draws nothing`, r.slot?.display === 'none' && r.chartHidden === true, r.slot);
      }
    }
    if (live) await quietJoelChecks({ page, b, check, snapshot, liveRecord: record });
  }
}

async function readSessionFeed(board, kind) {
  const response = await fetch(`${board.url}${kind}.json`, { headers: { 'x-auth-request-user': ACTOR } });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Desk sessions: ${kind}.json returned HTTP ${response.status}`);
  }
  return response.json();
}

// M5 (gate findings 4 and 6): a record that proves Joel has not traded makes
// his card one row. Only the record decides, so when the positions panel goes
// stale the row says so and neither the layout nor the grid's columns move.
async function quietJoelChecks({ page, b, check, snapshot, liveRecord }) {
  b.setNow(NOW);
  const record = quietJoelResults(NOW, () => liveRecord);
  record.seq++;
  const accepted = await b.pushResults(record);
  const served = await readSessionFeed(b, 'data');
  check('M5', 'sessions quiet Joel: the board still serves the live design snapshot',
    served?.seq === snapshot.seq && served.receivedAt === NOW && served.generatedAt === snapshot.generatedAt);
  check('M5', 'sessions quiet Joel: the record without Joel’s trades is accepted', accepted.status === 200, accepted.body);
  const row = `({ layout: [...document.querySelectorAll('.dcard')].map(c => c.id.slice(5) + ':' + c.dataset.layout).sort().join(),
    rows: document.querySelector('.desk-grid').dataset.rows, columns: getComputedStyle(document.querySelector('.desk-grid')).gridTemplateColumns.split(' ').length,
    joel: document.querySelector('#desk-joel .drow .who')?.innerText.replace(/\\s+/g, ' ').trim() ?? null, reason: document.getElementById('hdrHealth').dataset.reason })`;
  for (const viewport of [VIEWPORTS[0], VIEWPORTS[2]]) {
    const tag = `${viewport.name} light quiet Joel`;
    b.setNow(at(NOW, 9));
    const fresh = await readSessionView(page, b.url, { viewport, theme: 'light', reload: true },
      `document.getElementById('desk-joel')?.dataset.layout === 'row'`, row);
    check('M5', `${tag}: one row from the record (no trades since 10 Sep), its positions inside`,
      fresh.layout === 'j:card,joe:card,joel:row' && fresh.rows === '1' && /· no trades since 10 Sep · 1 position$/.test(fresh.joel ?? ''), fresh);
    // Only the clock advances. State supplies serverNow for the unchanged
    // snapshot, history and Results.
    const stale = await withStaleClock(b, NOW, () =>
      readReadyLayout(page, STALE, row, expression =>
        page.evaluate(`(async () => { await window.__joedesk.refresh('state'); return ${expression}; })()`)));
    check('M5', `${tag}: positions going stale change the row’s words, never the layout or the grid’s columns`,
      stale.layout === fresh.layout && stale.rows === fresh.rows && stale.columns === fresh.columns && /· positions not current$/.test(stale.joel ?? ''), { fresh, stale });
  }
}
