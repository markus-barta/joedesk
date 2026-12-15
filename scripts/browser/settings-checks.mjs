// The old section ids stay valid on both pages.
export const SETTINGS_SECTION_IDS = Object.freeze([
  'set-mode', 'set-account', 'set-desks', 'set-quota', 'set-cadence', 'set-amy', 'set-appearance',
]);
export const SYSTEM_SECTION_IDS = Object.freeze([
  'set-runtime', 'set-tools', 'set-secrets', 'set-mac', 'set-how', 'set-source', 'set-log', 'set-about',
]);

export const PHONE_SETTINGS_NOTE = 'Account start and appearance can be changed here. Change fleet settings on a larger screen.';

// Serialized into the browser. A Fleet Config outage must leave no fleet
// editing controls, even hidden ones. Account start has independent storage
// and its own reviewed form, so those controls are outside this assertion.
export function fleetSettingsControls(root) {
  return [...root.querySelectorAll('input, select, textarea, [role="switch"], [data-bump], .tog, [data-wwdel], #wwAdd')]
    .filter(control => !control.closest('#set-account'));
}
