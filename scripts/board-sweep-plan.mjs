// Checkout-only planning. Importing this module never starts a browser.
export function parseBoardSweepArgs(args) {
  if (!args.length) return 'full';
  if (args.length === 1 && ['--full', '--subset'].includes(args[0])) return args[0].slice(2);
  throw new Error('Board gate: use --full or --subset');
}

export function createBoardSweepPlan({ mode = 'full', css, javascript, compact }) {
  if (!['full', 'subset'].includes(mode)) throw new Error(`Unknown Board sweep mode: ${mode}`);
  if (typeof css !== 'string' || !Array.isArray(javascript)) {
    throw new TypeError('Expected Board CSS and an array of JavaScript sources');
  }
  if (!Number.isFinite(compact) || compact < 360 || compact > 1440) {
    throw new Error('COMPACT must match a CSS viewport breakpoint within the sweep');
  }
  // Only viewport queries belong here: card @container and history.js clientWidth thresholds
  // describe element boxes, not viewports. The full light grid still tests their geometry.
  const breakpoints = new Set([compact]), seen = new Set();
  let compactFound = false;
  function collect(query, fromCSS) {
    if (seen.has(query)) return;
    seen.add(query);
    const rest = query.replace(/\(\s*(min|max)-width\s*:\s*(\d+(?:\.\d+)?)px\s*\)/gi, (_, kind, value) => {
      const width = Number(value);
      if (!Number.isFinite(width)) throw new Error(`Unsupported viewport width query: ${query}`);
      if (fromCSS && kind.toLowerCase() === 'max' && width === compact) compactFound = true;
      breakpoints.add(width);
      return '';
    });
    // A new unit/range syntax must be handled deliberately, never silently
    // omitted from the subset. Other media features do not affect this list.
    if (/\bwidth\b/i.test(rest)) {
      throw new Error(`Unsupported viewport width query: ${query}`);
    }
  }
  // CSS first: only a real CSS max-width can establish COMPACT. Parse each
  // repeated media condition once, even when shared by styles and scripts.
  for (const [, query] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/@media\b([^{}]+)/gi)) {
    collect(query.trim(), true);
  }
  // Require a complete literal at the exact position
  // of each call, so a dynamic argument cannot disappear from the plan.
  const literal = /\s*(['"`])([^'"`]+)\1\s*\)/y;
  // theme.js forwards its argument unchanged. Consume that declaration
  // and inspect calls to the wrapper just like direct viewport queries.
  const forwarder = /\bfunction\s+mediaQuery\s*\(\s*(\w+)\s*\)\s*\{\s*try\s*\{\s*return\s+globalThis\.matchMedia\?\.\(\s*\1\s*\)/g;
  for (const text of javascript) {
    if (typeof text !== 'string') throw new TypeError('Expected a JavaScript source string');
    if (!text.includes('matchMedia') && !text.includes('mediaQuery')) continue;
    const source = text.includes('mediaQuery') ? text.replace(forwarder, '') : text;
    for (const call of source.matchAll(/\b(?:matchMedia|mediaQuery)\s*(?:\?\.\s*)?\(/g)) {
      literal.lastIndex = call.index + call[0].length;
      const match = literal.exec(source);
      if (!match || match[2].includes('\\') || (match[1] === '`' && match[2].includes('${'))) {
        throw new Error('Unsupported dynamic matchMedia query; declare its sweep boundary');
      }
      collect(match[2].trim(), false);
    }
  }
  if (!compactFound) {
    throw new Error('COMPACT must match a CSS viewport breakpoint');
  }
  const plan = planFromBreakpoints(mode, [...breakpoints].sort((a, b) => a - b));
  // Every view shares one of the three width inventories.
  for (const view of plan.variants) Object.freeze(view);
  for (const list of [plan.variants, plan.breakpoints, plan.gridWidths, plan.boundaryWidths, plan.fullWidths]) {
    Object.freeze(list);
  }
  return Object.freeze(plan);
}

function planFromBreakpoints(mode, breakpoints) {
  const gridWidths = Array.from({ length: (1440 - 360) / 10 + 1 }, (_, i) => 360 + i * 10);
  // CDP accepts only integer viewport widths. Bracket fractional CSS pixels
  // on both sides, including the two neighbouring measurements.
  const boundaries = new Set([360, 1024, 1440]);
  for (const w of breakpoints) for (const offset of [-10, 0, 10]) {
    boundaries.add(Math.floor(w) + offset);
    boundaries.add(Math.ceil(w) + offset);
  }
  const boundaryWidths = [...boundaries]
    .filter(w => w >= 360 && w <= 1440).sort((a, b) => a - b);
  const fullWidths = [...new Set([...gridWidths, ...boundaryWidths])].sort((a, b) => a - b);
  const variants = ['light', 'dark'].flatMap(theme => [false, true].flatMap(wide =>
    ['desk', 'results', 'history', 'settings'].map(screen => ({ theme, wide, screen,
      widths: mode === 'full' ? fullWidths : theme === 'dark' ? boundaryWidths : gridWidths }))));
  return { mode, gridWidths, fullWidths, boundaryWidths, breakpoints, variants,
    // One fixture check, then eight checks per screen plus two for Desk.
    checks: 1 + variants.reduce((n, v) => n + 8 + (v.screen === 'desk' ? 2 : 0), 0),
    screenshots: 6, rounds: variants.reduce((n, v) => n + v.widths.length, 0) };
}

function validBreakpoints(widths) {
  if (!Array.isArray(widths)) return false;
  let previous = -Infinity;
  for (const width of widths) {
    if (!Number.isFinite(width) || width < 0 || width <= previous) return false;
    previous = width;
  }
  // COMPACT is in range, though other source queries may lie outside it.
  return widths.some(w => w >= 360 && w <= 1440);
}

function sameWidths(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length && expected.every((w, i) => actual[i] === w);
}

function planErrors(plan, expected) {
  const { mode, variants } = plan;
  const errors = [];
  for (const field of ['gridWidths', 'boundaryWidths', 'fullWidths']) {
    if (!sameWidths(plan[field], expected[field])) errors.push(`sweep ${mode}: plan ${field} differs from policy`);
  }
  for (const field of ['rounds', 'checks', 'screenshots']) {
    if (plan[field] !== expected[field]) {
      errors.push(`sweep ${mode}: expected ${expected[field]} ${field}; planned ${plan[field]}`);
    }
  }
  if (!Array.isArray(variants) || variants.length !== expected.variants.length) {
    errors.push(`sweep ${mode}: expected ${expected.variants.length} planned variants`);
  } else {
    for (const [i, { theme, wide, screen, widths }] of expected.variants.entries()) {
      const view = variants[i];
      if (view?.theme !== theme || view.wide !== wide || view.screen !== screen || !sameWidths(view.widths, widths)) {
        errors.push(`sweep ${mode}: plan variant ${i + 1} must match ${theme}/${wide}/${screen} and its ordered widths`);
        break;
      }
    }
  }
  return errors;
}

// Reconcile both plans to actual execution, including every width per view.
// A lost/extra check, screenshot or resize fails the gate without adding checks.
export function boardSweepErrors(plan, observed) {
  const { mode, breakpoints } = plan ?? {};
  if (!['full', 'subset'].includes(mode)) return [`Unknown Board sweep mode: ${mode}`];
  if (!validBreakpoints(breakpoints)) return [`sweep ${mode}: invalid source breakpoints`];
  // Rebuild from source breakpoints alone. P3 reads the plan's width arrays
  // to collect observations, so neither can vouch for the other.
  const expected = planFromBreakpoints(mode, breakpoints);
  const errors = planErrors(plan, expected);
  const { checks, screenshots, rounds } = observed ?? {};
  for (const [name, actual, wanted] of [['checks', checks, expected.checks], ['screenshots', screenshots, expected.screenshots]]) {
    if (actual !== wanted) errors.push(`sweep ${mode}: expected ${wanted} ${name}; observed ${actual}`);
  }
  if (!Array.isArray(rounds)) {
    errors.push(`sweep ${mode}: missing or invalid resize rounds`);
    return errors;
  }
  // Compare in execution order without building a second full round list.
  let index = 0, mismatch;
  for (const { theme, wide, screen, widths } of expected.variants) {
    const prefix = `${theme}/${wide}/${screen}/`;
    for (const width of widths) {
      const wanted = prefix + width;
      if (wanted !== rounds[index]) {
        mismatch = `expected ${wanted}, observed ${rounds[index] ?? 'missing'}`;
        break;
      }
      index++;
    }
    if (mismatch) break;
  }
  if (mismatch || index !== rounds.length) {
    const detail = mismatch ?? `unexpected ${rounds[index]}`;
    errors.push(`sweep ${mode}: width/theme/font/screen execution differs from the ${expected.rounds}-round plan (observed ${rounds.length}); round ${index + 1}: ${detail}`);
  }
  return errors;
}

export function boardSweepTable(plan, ran) {
  return `## Width sweep plan

Plan: **${plan.mode}**; ${ran ? 'executed' : 'not selected (JOED_P3_ONLY)'}. Both fonts and all four screens.
Light: ${plan.mode === 'full' ? `${plan.fullWidths.length} widths: the ${plan.gridWidths.length}-width 360–1440 px grid in 10 px steps ∪ the boundary widths below` : `${plan.gridWidths.length} widths, 360–1440 px in 10 px steps`}.
Dark: ${plan.mode === 'full' ? 'the same grid ∪ boundary widths' : `${plan.boundaryWidths.length} boundary widths only`}.
Boundary widths (${plan.boundaryWidths.length}): ${plan.boundaryWidths.join(', ')} px.
Boundaries: app.css viewport @media queries and public/joe/*.js matchMedia queries, each ±10 px, plus COMPACT and 360/1024/1440.
Card @container queries and history.js clientWidth thresholds describe element widths; the full light grid covers their geometry.
Expected sweep: ${plan.checks} checks, ${plan.screenshots} screenshots, ${plan.rounds} resize/measure rounds.
Check names retain the full-grid inventory description in both plans; this table records the widths actually selected.
`;
}
