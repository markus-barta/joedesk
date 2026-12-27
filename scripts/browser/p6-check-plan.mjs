// Expected worker output in runner order. The parent owns the final browser
// error check, so it never appears in a view's plan.
const screens = ['desk', 'results', 'history', 'settings', 'system'];
const terms = ['broker', 'halt', 'datafrom', 'heartbeat'];
const details = [
  'one freshness status, no old strip or footer age',
  'Details opens without navigation or movement',
  ...terms.map(term => `${term} still explains itself on focus in Details`),
  'Escape returns focus to the status button',
];
const saved = [
  'compact kept count',
  'strings stay on one line with accessible complete text and no extra tab stop',
  'clipped Saved text leaves keyboard focus on its field control',
  'accessibility tree exposes the complete Saved description on the input',
  'Saved text describes only the primary input or named wake-window group',
  'accessibility tree gives the wake-window group the complete Saved description',
  'discarding clears Saved descriptions from primary controls and groups',
];
const separators = [
  'phone spaces before middle dots do not break',
  'separator across inline markup also has a nonbreaking space',
];

// Only the sequence numbers and list lengths vary. Match the entire assertion
// label while leaving the actual history and its verification to the browser.
const sequence = String.raw`[1-9]\d*`;
const list = `${sequence}(?:, ${sequence})* and ${sequence}`;
const about = `About shows sequence ${sequence}, deployed sequences ${list}, ` +
  `deployed and adopted sequences ${list}, superseded published sequence ${sequence}, ` +
  `deployed and adopted sequences ${list}, published sequence ${sequence}, ` +
  `deployed sequences ${sequence} through ${sequence}, and legacy history, without aborted publications`;

export function p6CheckPlan({ viewport, theme }) {
  const tag = `${viewport.name}-${theme}`;
  const { mobile } = viewport;
  const checks = [
    ...screens.flatMap(screen => details.map(text => `${tag} ${screen}: ${text}`)),
    `${tag}: age tick causes no status announcement or layout shift`,
    `${tag}: halt snapshot accepted`,
    `${tag}: halt announced once`,
    ...screens.map(screen => `${tag} ${screen}: emergency stop and action visible without opening Details, on one reserved line`),
    `${tag}: halt repeats on no navigation announcement`,
    `${tag}: tone change moves nothing`,
    `${tag}: recovery accepted`,
    `${tag}: recovery announced once`,
    `${tag}: six-segment shared Pretty with hidden seconds and no decorative v/tail`,
    `${tag}: exact canonical coordinate and human UTC in tooltip and accessible name`,
    new RegExp(`^${tag}: ${about}$`),
    `${tag}: ${mobile ? 'touch' : 'keyboard'} reveals and copies exact canonical .0.0 with English feedback`,
    `${tag}: reduced motion has no reveal transition`,
    mobile ? `${tag}: touch returns to rest after confirmation` : `${tag}: hover uses the shared one-second ease transition`,
    `${tag}: SemVer displays the complete canonical coordinate`,
    `${tag}: reduced display reuses shared canonical copy`,
    ...(mobile ? separators : saved).map(text => `${tag}: ${text}`),
    `${tag}: no horizontal overflow`,
    `${tag}: no service worker`,
  ];
  const specific = mobile ? ['phone-separators'] : ['saved-desks', 'saved-amy'];
  const shots = ['version', 'version-revealed', 'version-semver', ...specific].map(suffix => `${tag}-${suffix}.png`);
  return { tag, checks, shots };
}
