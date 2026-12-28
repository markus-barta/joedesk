// P3 browser checks for the header, its nav and the hash routes: the nav and
// the Settings gear push history entries; Back and Forward walk them and
// return to the place left on the page, read before the screen changes and
// kept also when the browser left it; a typed address or a plain same-page
// link keeps its screen's query, and Results completes a bare #results with
// the view it shows (README: Results deep links); an unknown route is Desk
// and an anchor only scrolls. Up to 480 px the nav is a bottom bar (a solid surface docked to the
// bottom edge with a hairline, three 44 px targets, the page ending above it)
// at 320–390 px; above, the header keeps the nav in one row. A simulated
// bottom inset (the --safe-bottom property) lifts the bar and the tablet edit
// bar, with Details and the footer clear of them. Real hit regions
// (elementFromPoint) stay whole across every fitted step. Browser execution
// belongs to CI; Node tests cover the route and place rules (test/header-nav.mjs).
import { scenario, NOW, at } from './board.mjs';
import { THEMES, configure, load, settle, waitFor, withCleanup } from './shots.mjs';
import { readAfterPaint, WIDE_FONT } from './gate.mjs';

const J = JSON.stringify;
const STATE = `(() => ({ screen: document.body.dataset.screen, hash: location.hash, length: history.length, query: window.__joedesk.route().query, scroll: scrollY,
  current: [...document.querySelectorAll('.top-in [data-go], .bottom-nav [data-go]')].filter(b => b.getAttribute('aria-current') === 'page').map(b => b.dataset.go) }))()`;
// One screen at one width: the bottom bar, its buttons, the page's end and the header row.
export function headerLayout() {
  const bar = document.querySelector('.bottom-nav'), top = document.querySelector('.top-in');
  if (!bar) throw new Error('Missing header walk control: .bottom-nav');
  const styles = new Map(), visible = el => __audit.visible(el, styles);
  // The width check reads scrollWidth directly. Only the header needs a
  // geometry audit, and a hidden tablet bar needs no text or footer probe.
  const out = { inner: innerWidth, innerHeight, scroll: document.documentElement.scrollWidth, screen: document.body.dataset.screen, fit: top.dataset.fit,
    bar: { visible: visible(bar) }, headerNav: visible(document.querySelector('.top .nav')), gear: visible(document.getElementById('settingsBtn')),
    reserve: parseFloat(getComputedStyle(document.getElementById('main')).paddingBottom), layout: __audit.headerGeometry(),
    targets: __audit.hits([...document.querySelectorAll('.top-in button, .bottom-nav button')].filter(visible)) };
  if (innerWidth > 480) return out;
  const cs = getComputedStyle(bar), r = bar.getBoundingClientRect();
  // Resolve both color tokens in one style pass.
  const surface = document.createElement('i'), line = document.createElement('i');
  surface.style.color = 'var(--surface)';
  line.style.color = 'var(--line)';
  document.body.append(surface, line);
  let background, hairline;
  try {
    background = getComputedStyle(surface).color;
    hairline = getComputedStyle(line).color;
  } finally { surface.remove(); line.remove(); }
  const buttons = [...bar.querySelectorAll('button')].map(b => {
    const x = b.getBoundingClientRect(), label = [...b.childNodes].find(n => n.nodeType === 3 && n.nodeValue.trim()), t = document.createRange();
    t.selectNodeContents(label);
    const text = t.getBoundingClientRect(), icon = b.querySelector('svg').getBoundingClientRect();
    return { go: b.dataset.go, label: label.nodeValue.trim(), current: b.getAttribute('aria-current'), left: x.left, right: x.right, top: x.top, bottom: x.bottom,
      lines: new Set([...t.getClientRects()].filter(q => q.width > 0).map(q => Math.round(q.top))).size,
      textInside: text.left >= x.left - 0.5 && text.right <= x.right + 0.5 && text.top >= x.top - 0.5 && text.bottom <= x.bottom + 0.5,
      iconDx: (icon.left + icon.right) / 2 - (x.left + x.right) / 2 };
  });
  Object.assign(out.bar, { display: cs.display, position: cs.position, left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height,
    background: cs.backgroundColor, surface: background, alpha: __audit.parseColor(cs.backgroundColor)?.a, filter: cs.backdropFilter,
    border: [cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor].join(' '), hairline: '1px solid ' + hairline, buttons });
  try {
    scrollTo(0, document.documentElement.scrollHeight);
    out.footBottom = document.querySelector('footer.foot').getBoundingClientRect().bottom;
  } finally { scrollTo(0, 0); }
  return out;
}

// Serialized with headerLayout. Drive the synchronous controls in order in
// one browser call. Each click still gets its own frame and post-paint task.
export async function walkHeaderScreens(screens, measure, viewport) {
  const seen = [];
  for (const screen of screens) {
    if (screen !== 'desk') {
      const selector = screen === 'history' ? '#resultsViews [data-view="curve"]'
        : screen === 'settings' ? '#settingsBtn' : '.bottom-nav [data-go="results"]';
      const button = document.querySelector(selector);
      if (!button) throw new Error('Missing header walk control: ' + selector);
      button.click();
      await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
    }
    const layout = measure();
    if (viewport && (layout.inner !== viewport.width || layout.innerHeight !== viewport.height)) {
      throw new Error(`Header walk expected ${viewport.width}×${viewport.height} on ${screen}, got ${layout.inner}×${layout.innerHeight}`);
    }
    const curve = screen === 'history', results = curve || screen === 'results';
    if (layout.screen !== (results ? 'results' : screen) || (results &&
        (document.getElementById('resultsSummary')?.hidden !== curve || document.getElementById('resultsCurve')?.hidden !== !curve))) {
      throw new Error('Header walk expected ' + screen + ' at ' + innerWidth + 'px, got ' + layout.screen + ' ' + location.hash);
    }
    seen.push(layout);
  }
  return seen;
}

const rowOk = l => l.paper === 'PAPER' && l.inRow && !l.overlaps.length && !l.wordmarkClipped && l.status.lines === 1;

// Share the frozen board within each read-only walk. Phone text is set at
// startup. Captures start fresh because live resizes can change edge pixels.
export function createHeaderView(page, url) {
  let mobile;
  return async (viewport, theme, { capture = false } = {}) => {
    const reuse = !capture && mobile === viewport.mobile;
    mobile = undefined;
    await configure(page, viewport, theme);
    if (!reuse) {
      await load(page, url, 'desk', { direct: true });
    } else {
      // Return via the visible nav so Results starts on Summary again. Clear
      // the wide font and re-anchor the displayed ages to the board clock.
      await settle(page, `
        document.documentElement.style.removeProperty('--font');
        if (document.body.dataset.screen !== 'desk') {
          [...document.querySelectorAll('.top-in [data-go="desk"], .bottom-nav [data-go="desk"]')].find(__audit.visible).click();
        }
        if (document.body.dataset.screen !== 'desk') throw new Error('Header walk did not return to Desk');
        scrollTo(0, 0);
        await window.__joedesk.refresh('state');
        await document.fonts.ready;
      `);
    }
    mobile = viewport.mobile;
  };
}

// Page.reload may acknowledge the command while the old Results page is
// still ready and already at exactly the scroll position under test.
export async function reloadHeaderRoute(page) {
  await waitFor(page, 'history.state?.joeScrollY === scrollY', 5000);
  const reloading = await page.evaluate(`window.__headerReloading = true; ${STATE}`);
  await page.s('Page.reload', {});
  const ready = `!window.__headerReloading && document.documentElement.dataset.ready === '1' && document.readyState === 'complete' &&
    document.body.dataset.screen === 'results' && location.hash === ${J(reloading.hash)}`;
  await waitFor(page, ready);
  await waitFor(page, `${ready} && Math.abs(scrollY - ${J(reloading.scroll)}) <= 1`, 5000);
  return { reloading, reloaded: await page.evaluate(STATE) };
}

// Serialized into the page; Node exercises the same probe without a browser.
export async function probeHeaderFits(viewportWidth) {
  const style = document.createElement('style'), seen = new Map();
  const width = document.getElementById('modeLabel').getBoundingClientRect().width;
  const health = document.getElementById('hdrHealth');
  // Only the two reading screens move to the bottom bar on phones.
  const required = viewportWidth <= 480 ? [] : ['[data-go="desk"]', '[data-go="results"]'];
  required.push('#hdrHealth', '#settingsBtn', '#themeBtn');
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  // Growing PAPER first consumes the light's auto margin and, on narrow
  // screens, its flexible width down to min-width. Stay on the 8 px grid
  // and stop short of overflow so we still audit the first width of each fit.
  const nextStep = () => {
    if (!health) return 8; // No free space to measure when the light is missing.
    const css = getComputedStyle(health);
    const px = value => value.endsWith('px') ? parseFloat(value) : 0;
    const flexible = Number(css.flexShrink) > 0 && css.minWidth.endsWith('px')
      ? Math.max(0, px(css.width) - px(css.minWidth)) : 0;
    const room = px(css.marginLeft) + flexible;
    return Math.max(8, Math.floor(room / 8) * 8);
  };
  document.head.append(style);
  try {
    // Write inside a frame, before ResizeObserver delivery. The app fits
    // on the next frame and we read on the one after it, then write again.
    await frame();
    for (let grow = 0; grow <= 1600; grow += nextStep()) {
      // fitHeader observes the content box. Padding alone grows the border
      // box without notifying it (the 1024 px CI case stayed at no steps).
      style.textContent = '#modeLabel { width: ' + (width + grow) + 'px; }';
      await frame(); await frame();
      const fit = document.querySelector('.top-in').dataset.fit;
      if (!seen.has(fit)) {
        const styles = new Map();
        const buttons = [...document.querySelectorAll('.top-in button')].filter(el => __audit.visible(el, styles));
        const faults = [...__audit.hits(buttons)];
        // Each required selector must have its own visible button at this fit.
        const matched = new Map();
        for (const selector of required) {
          const matches = buttons.filter(button => button.matches(selector));
          if (matches.length !== 1) {
            faults.push({ selector, reason: 'expected one visible button', count: matches.length });
          } else if (matched.has(matches[0])) {
            faults.push({ selector, reason: 'same button as ' + matched.get(matches[0]) });
          } else matched.set(matches[0], selector);
        }
        seen.set(fit, faults);
      }
      if (fit.split(' ').includes('squeeze')) break;
    }
    return [...seen].map(([fit, faults]) => ({ fit, faults }));
  } finally {
    style.remove(); await frame(); await frame();
  }
}

export async function checkHeaderFits(page, width, check) {
  const steps = await page.evaluate(`(${probeHeaderFits.toString()})(${width})`);
  check('header', `${width}: growing PAPER walks the header through its fitted steps (${steps.map(s => s.fit || 'none').join(' · ')}); at every step each control's real hit region is whole, 44 px each way and shared with no neighbour`,
    ['word', 'labels', 'tight', 'icons', 'squeeze'].every(step => steps.some(s => s.fit.split(' ').includes(step))) && steps.every(s => !s.faults.length), steps);
}

export async function headerNavChecks({ page, newBoard, check, shot }) {
  // Keep the entire week and outage at the normal overnight cadence. Each
  // isolated layout load still exercises both Results panes and the worker.
  const { snapshot, history } = scenario(NOW, { stepMinutes: 15 });
  const b = await newBoard({ history });
  b.setNow(NOW);
  check('routes', 'design snapshot accepted', (await b.push(snapshot)).status === 200);
  b.setNow(at(NOW, 9));
  const stateAfter = action => readAfterPaint(page, action, STATE);
  const layouts = (screens, viewport) => page.evaluate(`(${walkHeaderScreens})(${J(screens)}, ${headerLayout}, ${J(viewport)})`);
  // Results names the view it shows in its address: this week, the board's
  // today and all desks on a fresh page (JOED-151 through route.js writeRoute).
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(new Date(at(NOW, 9)));
  const home = `#results?period=week&date=${today}&desk=all`;
  const click = (selector, read) => {
    const action = `document.querySelector(${J(selector)}).click()`;
    return read ? readAfterPaint(page, action, read) : settle(page, action);
  };
  const step = async (code, expression) => {
    await page.evaluate(code);
    await waitFor(page, expression, 5000);
    return stateAfter('');
  };

  // 1 · One straight walk through the screens at 1024 px, then Back and Forward.
  await configure(page, { name: '1024', width: 1024, height: 768, mobile: false }, 'light');
  await load(page, b.url, 'desk', { direct: true });
  // P3 reuses one target: earlier cases can fill Chromium's 50-entry history.
  // Start this walk at one entry so exact counts still detect extra pushes,
  // including a screen completing its own address by replacement.
  await page.s('Page.resetNavigationHistory');
  const start = await page.evaluate(STATE);
  check('routes', 'the first load shows #desk in one history entry, with Desk current in both navs', start.screen === 'desk' && start.hash === '#desk' && start.length === 1 && J(start.current) === J(['desk', 'desk']), start);
  const results = await click('.top-in [data-go="results"]', STATE);
  check('routes', 'the nav pushes Results: one new entry, whose address Results completes with its view; Results current in both navs', results.screen === 'results' && results.hash === home &&
    results.query === home.slice('#results?'.length) && results.length === start.length + 1 && J(results.current) === J(['results', 'results']), { start, results, home });
  const settings = await click('#settingsBtn', STATE);
  check('routes', 'the gear opens Settings as #settings, one more entry, the gear alone current', settings.screen === 'settings' && settings.hash === '#settings' &&
    settings.length === start.length + 2 && J(settings.current) === J(['settings']), settings);
  const repeated = await click('#settingsBtn', STATE);
  check('routes', 'the shown screen adds no entry', repeated.length === start.length + 2, repeated);
  const linked = await readAfterPaint(page, `
    const a = document.createElement('a');
    a.setAttribute('href', '#history?range=week&mode=money');
    a.textContent = 'History this week';
    document.body.append(a);
    try { a.click(); } finally { a.remove(); }
  `, STATE);
  // History names its whole view in its address (JOED-154): the link's range and
  // measure, and the desks it keeps (all), corrected in place.
  const historyLink = 'view=curve&range=week&desk=all&mode=money';
  check('routes', 'a legacy History link opens Results Curve with its filters in one step', linked.screen === 'results' && linked.hash === `#results?${historyLink}` &&
    linked.query === historyLink && linked.length === start.length + 3 && J(linked.current) === J(['results', 'results']), linked);
  const deep = await step(`location.hash = '#results?period=day&date=2026-10-28&desk=j'`, `window.__joedesk.route().query === 'period=day&date=2026-10-28&desk=j'`);
  check('routes', 'a typed #results?… shows Results and keeps its query in the address', deep.screen === 'results' && deep.hash === '#results?period=day&date=2026-10-28&desk=j' && deep.length === start.length + 4, deep);
  const walk = [];
  walk.push(await step('history.back()', `window.__joedesk.route().query === ${J(historyLink)}`));
  walk.push(await step('history.back()', `document.body.dataset.screen === 'settings'`));
  walk.push(await step('history.back()', `document.body.dataset.screen === 'results' && window.__joedesk.route().query === ${J(home.slice('#results?'.length))}`));
  walk.push(await step('history.back()', `document.body.dataset.screen === 'desk'`));
  walk.push(await step('history.forward()', `document.body.dataset.screen === 'results'`));
  check('routes', 'Back walks Curve (with its query), Settings, Results and Desk; Forward returns to Results; the current marks follow',
    J(walk.map(w => [w.screen, w.hash, w.current.join()])) === J([['results', `#results?${historyLink}`, 'results,results'], ['settings', '#settings', 'settings'],
      ['results', home, 'results,results'], ['desk', '#desk', 'desk,desk'], ['results', home, 'results,results']]), walk);

  // 2 · Back returns to the place left on the page; a new screen opens at its top.
  // Forward just returned to the original Results entry. Walk back to its
  // Desk so the scroll test can use the same settled board and worker.
  await step('history.back()', `document.body.dataset.screen === 'desk' && location.hash === '#desk'`);
  const left = await stateAfter('scrollTo(0, Math.min(600, document.documentElement.scrollHeight - innerHeight))');
  const opened = await click('.top-in [data-go="results"]', STATE);
  const returned = await step('history.back()', `document.body.dataset.screen === 'desk'`);
  check('routes', 'Back to Desk restores the scroll position it was left at; Results opened at its top', left.scroll > 100 && opened.scroll === 0 && Math.abs(returned.scroll - left.scroll) <= 1, { left, opened, returned });
  // The place is read before the screen changes: a Desk taller than any other
  // screen, left 5000 px down, comes back there, not clamped to Results' height.
  // Back has already returned to the settled Desk. The next click replaces
  // the forward branch with a new Results entry.
  const { deepLeft, deepBack } = await withCleanup(async () => {
    const deepLeft = await stateAfter(`const s = document.createElement('div'); s.id = 'placeProbe'; s.style.height = '6000px'; document.getElementById('scr-desk').append(s); scrollTo(0, 5000)`);
    await click('.top-in [data-go="results"]');
    const deepBack = await step('history.back()', `document.body.dataset.screen === 'desk'`);
    return { deepLeft, deepBack };
  }, () => settle(page, `document.getElementById('placeProbe')?.remove(); scrollTo(0, 0)`),
  'Header scroll check and probe cleanup failed');
  check('routes', 'the place is read before the screen changes: Desk left 5000 px down comes back there, not clamped to the shorter Results', deepLeft.scroll === 5000 && Math.abs(deepBack.scroll - 5000) <= 1, { deepLeft, deepBack });
  // Leaving by the browser keeps the place too: Desk, Results, scroll Results, Back, Forward.
  // This push replaces the forward branch. The actual reload below still
  // has to restore the saved Results place from a cold document.
  await click('.top-in [data-go="results"]');
  const onResults = await stateAfter('scrollTo(0, Math.min(700, document.documentElement.scrollHeight - innerHeight))');
  const backToDesk = await step('history.back()', `document.body.dataset.screen === 'desk'`);
  const forwardAgain = await step('history.forward()', `document.body.dataset.screen === 'results'`);
  check('routes', 'Desk, Results, scroll Results, Back, Forward: Results comes back where Back left it, and Desk at its top', onResults.scroll > 100 && backToDesk.scroll === 0 && Math.abs(forwardAgain.scroll - onResults.scroll) <= 1, { onResults, backToDesk, forwardAgain });
  // A reload returns to the place once the page has grown to it (its data comes in after the load).
  const { reloading, reloaded } = await reloadHeaderRoute(page);
  check('routes', 'a reload of Results returns to the place it was left at, once the page has grown to it', reloading.scroll > 100 && reloaded.screen === 'results' &&
    reloaded.hash === home && Math.abs(reloaded.scroll - reloading.scroll) <= 1, { reloading, reloaded, home });

  // 3 · An unknown route is Desk; an anchor scrolls and leaves the address.
  const unknown = await step(`location.hash = '#nowhere?period=day'`, `location.hash === '#desk'`);
  check('routes', 'an unknown route shows Desk and the address is corrected to #desk', unknown.screen === 'desk' && unknown.query === '', unknown);
  // The anchor only scrolls; the address then names History's own view (its defaults after the reload above).
  const historyView = 'view=curve&range=week&desk=all&mode=change';
  const anchored = await step(`location.hash = '#history/j-accounting'`, `document.body.dataset.screen === 'results' && location.hash === ${J(`#results?${historyView}`)}`);
  const inView = await page.evaluate(`(() => { const r = document.getElementById('j-accounting').getBoundingClientRect(); return document.getElementById('howCounted').open && r.height > 0 && r.top >= -1 && r.top < innerHeight; })()`);
  check('routes', '#history/j-accounting opens J’s bookkeeping in Results Curve and scrolls it into view', anchored.query === historyView && inView, anchored);

  // 4 · Phones, 320–390 px: the bottom bar and the header, on every screen.
  // The reading nav and gear render the screen synchronously. Take each
  // layout after its paint. Keep the route and resize waits separate.
  const phoneDesk = createHeaderView(page, b.url);
  for (const width of [320, 360, 390]) for (const theme of THEMES) {
    const viewport = { name: String(width), width, height: 844, mobile: true }, tag = `${width} ${theme}`;
    const captureDesk = width === 320 && theme === 'light', captureSettings = width === 390 && theme === 'dark';
    await phoneDesk(viewport, theme, { capture: captureDesk || captureSettings });
    const screens = ['desk', 'results', 'history', 'settings'];
    const seen = await layouts(captureDesk ? screens.slice(0, 1) : screens, viewport);
    if (captureDesk) {
      await shot(page, viewport, '320-light-desk-bottom-bar', 'Desk at 320 px: the header keeps brand, PAPER, the light, the gear and the theme button; Desk · Results in the solid bottom bar');
      seen.push(...await layouts(screens.slice(1), viewport));
    }
    if (captureSettings) await shot(page, viewport, '390-dark-settings-bottom-bar', 'Settings at 390 px: the gear marked current in the header; the bottom bar keeps the two reading screens, none current');
    check('bar', `${tag}: the bottom bar is a solid surface docked to the bottom edge with a 1 px hairline; the header has the gear and no nav`, seen.every(s => s.bar.visible &&
      s.bar.display === 'flex' && s.bar.position === 'fixed' && Math.abs(s.bar.bottom - s.innerHeight) <= 0.5 && Math.abs(s.bar.left) <= 0.5 && Math.abs(s.bar.right - s.inner) <= 0.5 &&
      s.bar.alpha === 1 && s.bar.background === s.bar.surface && s.bar.filter === 'none' && s.bar.border === s.bar.hairline && !s.headerNav && s.gear), seen.map(s => ({ screen: s.screen, bar: { ...s.bar, buttons: undefined } })));
    check('bar', `${tag}: Desk · Results, side by side inside the bar, each a 44 px target with its label on one line and its icon centred; the shown screen current, none on Settings`,
      seen.every(s => J(s.bar.buttons.map(x => [x.go, x.label])) === J([['desk', 'Desk'], ['results', 'Results']]) &&
        s.bar.buttons.every((x, i, all) => x.right - x.left >= 43.5 && x.bottom - x.top >= 43.5 && x.left >= s.bar.left - 0.5 && x.right <= s.bar.right + 0.5 &&
          x.top >= s.bar.top - 0.5 && x.bottom <= s.bar.bottom + 0.5 && (!i || x.left >= all[i - 1].right - 0.5) && x.lines === 1 && x.textInside && Math.abs(x.iconDx) <= 0.5) &&
        J(s.bar.buttons.filter(x => x.current === 'page').map(x => x.go)) === J(s.screen === 'settings' ? [] : [s.screen])), seen.map(s => ({ screen: s.screen, buttons: s.bar.buttons })));
    check('bar', `${tag}: the page ends above the bar on every screen: its reserve is the bar's height and the footer ends at or above the bar`, seen.every(s =>
      Math.abs(s.reserve - s.bar.height) <= 0.5 && s.footBottom <= s.bar.top + 0.5), seen.map(s => ({ screen: s.screen, reserve: s.reserve, bar: s.bar.height, foot: s.footBottom, top: s.bar.top })));
    // The page's own width at 320 px belongs to each screen; the header and the bar are checked here.
    check('header', `${tag}: the header keeps brand, PAPER, the light, the gear and the theme button in one row without overlap; every control a 44 px target`,
      seen.every(s => rowOk(s.layout) && !s.targets.length), seen.map(s => ({ screen: s.screen, fit: s.fit, layout: s.layout, targets: s.targets })));
  }

  // 4a · A simulated 34 px home-indicator inset at 390 px: the bar pads by
  // it, the page reserve follows, and Details still ends 8 px above the bar.
  await phoneDesk({ name: '390', width: 390, height: 844, mobile: true }, 'light');
  const inset = await withCleanup(() => readAfterPaint(page, `
    document.documentElement.style.setProperty('--safe-bottom', '34px');
    document.getElementById('hdrHealth').click();
  `, `(() => {
    const nav = document.querySelector('.bottom-nav'), bar = nav.getBoundingClientRect(), pop = document.getElementById('healthPop'), r = pop.getBoundingClientRect();
    return { open: pop.classList.contains('on'), barTop: bar.top, barHeight: bar.height, padding: parseFloat(getComputedStyle(nav).paddingBottom),
      reserve: parseFloat(getComputedStyle(document.getElementById('main')).paddingBottom), popTop: r.top, popBottom: r.bottom,
      tallest: r.top + parseFloat(getComputedStyle(pop).maxHeight), inner: innerHeight };
  })()`), () => settle(page, `
    document.documentElement.style.removeProperty('--safe-bottom');
    if (document.getElementById('healthPop').classList.contains('on')) document.getElementById('hdrHealth').click();
  `), 'Header inset check and cleanup failed');
  check('bar', '390 light, a simulated 34 px bottom inset: the bar pads by it (40 px, 103 px tall, still docked), the page reserve follows, and Details ends at least 8 px above the bar at its tallest',
    inset.open && inset.padding === 40 && Math.abs(inset.barHeight - 103) <= 0.5 && Math.abs(inset.barTop + inset.barHeight - inset.inner) <= 0.5 &&
    Math.abs(inset.reserve - inset.barHeight) <= 0.5 && inset.tallest <= inset.barTop - 8 + 0.5 && inset.popBottom <= inset.barTop - 8 + 0.5, inset);

  // 4b · At 820 px on Settings a simulated 21 px inset lifts the floating edit
  // bar by it, and the footer's reserve grows with it.
  await configure(page, { name: '820', width: 820, height: 900, mobile: false }, 'light');
  await load(page, b.url, 'settings', { direct: true });
  check('bar', 'Settings has no edit bar before a change', await page.evaluate(`!__audit.visible(document.getElementById('editbar'))`));
  const lifted = await withCleanup(() => readAfterPaint(page, `
    document.querySelector('[data-switch="quota.behavior.amber"]').click();
    document.documentElement.style.setProperty('--safe-bottom', '21px');
  `, `(() => {
    scrollTo(0, document.documentElement.scrollHeight);
    const bar = document.getElementById('editbar').getBoundingClientRect(), foot = document.querySelector('footer.foot').getBoundingClientRect();
    return { visible: __audit.visible(document.getElementById('editbar')), barTop: bar.top, barBottom: bar.bottom, footBottom: foot.bottom, inner: innerHeight };
  })()`), () => settle(page, `
    scrollTo(0, 0);
    document.documentElement.style.removeProperty('--safe-bottom');
    document.getElementById('discardBtn').click();
  `), 'Settings inset check and cleanup failed');
  check('bar', '820 light Settings, a simulated 21 px bottom inset: the floating edit bar rises by it (8 + 21 px) and, at the end of the page, the footer still ends 12 px above it',
    lifted.visible && Math.abs(lifted.inner - lifted.barBottom - 29) <= 0.5 && lifted.footBottom <= lifted.barTop - 12 + 0.5, lifted);

  // 5 · Tablets and narrow windows, 481–820 px: the nav stays in the header.
  const headerDesk = createHeaderView(page, b.url);
  for (const [width, theme, font] of [[481, 'light', null], [481, 'light', WIDE_FONT], [600, 'dark', null], [820, 'light', null], [820, 'dark', WIDE_FONT]]) {
    const viewport = { name: String(width), width, height: 900, mobile: width <= 700 }, tag = `${width} ${theme}${font ? ' wide font' : ''}`;
    const capture = width === 481 && Boolean(font);
    await headerDesk(viewport, theme, { capture });
    if (font) await settle(page, `document.documentElement.style.setProperty('--font', ${J(font)})`);
    const seen = await layouts(['desk', 'settings'], viewport);
    check('header', `${tag}: no bottom bar; the header row holds brand, PAPER, Desk · Results, the light, the gear and the theme button without overlap, every control a 44 px target, and the page keeps no bar reserve`,
      seen.every(s => !s.bar.visible && s.headerNav && s.gear && rowOk(s.layout) && s.layout.items.some(i => i.selector === '.nav' && i.visible) && !s.targets.length && s.reserve === 0 && s.scroll <= s.inner),
      seen.map(s => ({ screen: s.screen, fit: s.fit, layout: s.layout, targets: s.targets, reserve: s.reserve })));
    if (capture) await shot(page, viewport, '481-light-settings-header-wide', 'Settings at 481 px in the wide font: the narrowest header with the nav in it, after its fitted steps; the gear marked current');
  }

  // 6 · Real hit regions across the fitting thresholds: PAPER grows until the
  // header has taken every step; at each step each control's target, as
  // elementFromPoint finds it, is whole, 44 px each way and shared with no
  // neighbour (36 px desktop buttons, 44 px tablet and phone buttons).
  for (const [width, mobile] of [[1024, false], [820, false], [390, true]]) {
    await headerDesk({ name: String(width), width, height: 900, mobile }, 'light');
    await checkHeaderFits(page, width, check);
  }
}
