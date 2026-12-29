import { assertValueFree } from '../preview-capture.mjs';

// Keep diagnostics independent of the captured data, including on malformed input.
export function assertPreviewNegative(summary, expected) {
  try { assertValueFree(summary); }
  catch { throw new Error('Invalid negative preview summary'); }

  const { screens, widths, themes, checks, counts } = summary;
  const [check] = checks;
  if (screens.length !== 1 || screens[0] !== 'positions' || widths.length !== 1 || widths[0] !== 390 ||
      themes.length !== 1 || themes[0] !== 'light' || checks.length !== 1 ||
      check.screen !== screens[0] || check.width !== widths[0] || check.theme !== themes[0]) {
    throw new Error('Negative preview must match the requested view');
  }
  if (summary.actor !== (expected === 'write' ? 'joedesk-qa' : null)) throw new Error('Wrong negative preview actor');
  if (summary.permissionsValid !== true || counts.checkErrors !== 0 || check.checkErrors !== 0) {
    throw new Error('Negative preview must finish capture with valid permissions');
  }

  const [positions, kept] = check.sections;
  if (check.sections.length !== 2 || positions.id !== 'positions' || kept.id !== 'kept' || !positions.ok || !positions.nonEmpty) {
    throw new Error('Negative preview requires both section checks and populated positions');
  }
  if (expected === 'empty') {
    if (counts.failingSections !== 1 || kept.present || kept.nonEmpty || kept.invalidStates !== 0 || kept.states.length !== 0) {
      throw new Error('Expected only the kept section to be absent');
    }
    return;
  }
  if (counts.failingSections !== 0 || !kept.ok || !kept.nonEmpty) throw new Error('Unexpected negative preview section failure');

  // Events can arrive outside the check interval. Use the final capture totals.
  switch (expected) {
    case 'blocked':
      if (counts.blockedRequests < 1) throw new Error('Expected a blocked preview request');
      break;
    case 'errors':
      if (counts.pageErrors < 1 || counts.consoleErrors < 1) throw new Error('Expected both page and console errors');
      break;
    case 'write':
      if (counts.writeBlocked < 1) throw new Error('Expected a blocked preview write');
      break;
    default: throw new Error('Unknown negative preview case');
  }
}
