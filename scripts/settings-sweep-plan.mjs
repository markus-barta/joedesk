// Checkout-only P5 inventory. Keep these expectations independent of the
// worker scheduler, CLI guards, browser theme list and resize loop.
export const P5_GROUPS = Object.freeze(['design', 'phase-b', 'not-exact', 'cash', 'positions', 'executor',
  'review-focus', 'edit', 'stale', 'failure', 'long', 'draft', 'missing', 'gate', 'appearance', 'focus', 'sweep']);

function expectedGroups(only, cpus) {
  if (only.length) return [P5_GROUPS.filter(name => only.includes(name))];
  if (cpus < 4) return [P5_GROUPS];
  const workers = cpus < 6
    ? [['not-exact', 'cash', 'positions', 'review-focus', 'edit', 'stale', 'appearance', 'sweep']]
    : [['edit', 'stale', 'long', 'sweep'], ['not-exact', 'cash', 'positions', 'executor', 'review-focus', 'appearance']];
  return [P5_GROUPS.filter(name => !workers.some(batch => batch.includes(name))), ...workers];
}

// finish() merges in worker assignment order, independent of completion
// order. Timing rows alone would coalesce two entries into the same group.
export function verifySettingsGroups(only, cpus, browsers) {
  const plan = expectedGroups(only, cpus);
  for (const [i, expected] of plan.entries()) {
    const browser = `browser ${i + 1}`, entries = browsers[i];
    if (!Array.isArray(entries)) throw new Error(`${browser} missing group report`);
    const seen = new Set();
    for (const name of entries) {
      if (!P5_GROUPS.includes(name)) throw new Error(`${browser} unexpected group`);
      if (!expected.includes(name)) throw new Error(`${browser} unassigned group ${name}`);
      if (seen.has(name)) throw new Error(`${browser} duplicate group ${name}`);
      seen.add(name);
    }
    const missing = expected.filter(name => !seen.has(name));
    if (missing.length && only.length) throw new Error(`Unknown JOED_P5_ONLY groups: ${missing.join(', ')}`);
    if (missing.length) throw new Error(`${browser} missing group ${missing[0]}`);
  }
  if (browsers.length !== plan.length) throw new Error(`unexpected browser ${plan.length + 1}`);
}

const variants = ['light', 'dark'].flatMap(theme => ['normal', 'wide'].flatMap(font =>
  ['system', 'settings'].map(screen => ({ screen, view: `${theme}/${font}/${screen}`,
    tag: `sweep ${theme}${font === 'wide' ? ' wide font' : ''} ${screen}` }))));

// Distinguish both AC-28 assertions and the Settings-only bar probe.
// Match only the identifying part of each label and any stated grid.
const grid = '106 widths from 390 to 1440 px';
const assertions = [
  ['AC-28', 'no horizontal page scroll', grid],
  ['AC-28', 'nothing reaches past', grid],
  ['header', 'the header stays'],
  ['AC-30', 'every header control'],
  ['AC-36', 'no text overlaps', grid],
  ['no-shift', 'from 710 px'],
  ['touch', 'read right after each resize', grid],
];

export function verifySettingsSweep(sweep) {
  const { rounds, results, shots } = sweep ?? {};
  if (!Array.isArray(rounds)) throw new Error('missing sweep rounds');
  let round = 0;
  for (const { view } of variants) {
    for (let width = 390; width <= 1440; width += 10) {
      const expected = `${view}/${width}`;
      if (rounds[round] !== expected) throw new Error(`sweep round ${round + 1} expected ${expected}`);
      round++;
    }
  }
  if (rounds.length !== round) throw new Error(`unexpected sweep round ${round + 1}`);
  let check = 0;
  for (const { screen, tag, view } of variants) {
    for (const [ac, label, suffix] of assertions) {
      if (screen === 'system' && ac === 'no-shift') continue;
      const row = results?.[check];
      if (row?.ac !== ac || typeof row.name !== 'string' || !row.name.startsWith(`${tag}: ${label}`) ||
          (suffix && !row.name.endsWith(suffix))) {
        throw new Error(`sweep check ${check + 1} expected ${view} ${ac} ${label}`);
      }
      check++;
    }
  }
  if (results.length !== check) throw new Error(`unexpected sweep check ${check + 1}`);
  if (shots?.[0]?.file !== '820-light-settings-tablet-editbar.png') throw new Error('expected sweep tablet screenshot');
  if (shots.length !== 1) throw new Error('unexpected sweep screenshot 2');
}
