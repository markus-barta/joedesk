// Product adapter only: the pinned shared bundle owns geometry and interaction.
import { boardSession } from './transport.js';
import { mediaQuery } from './theme.js';
import { renderVersion, disposeVersion, parts, utcLabel } from './vendor/calver/version.js';
import { attachVersionInteraction } from './vendor/calver/version-interaction.js';
import config from './vendor/calver/display.json' with { type: 'json' };

const text = { copy: 'Copy version', copied: 'Copied', failed: 'Copy is unavailable. The exact version is selected; copy it with your keyboard.' };
let mode = 'pretty';
const interactions = new WeakMap();
function cancelVersionInteractions(frozen = false) {
  for (const element of document.querySelectorAll('[data-product-version]')) {
    const controller = interactions.get(element);
    if (frozen) controller?.freeze(); else controller?.dispose();
    interactions.delete(element); disposeVersion(element);
  }
}
// Keep the immutable vendor bundle intact. Settlements from clipboard work
// abandoned by expiry never reach its fallback UI or confirmation timer.
function interaction(element, value, label) {
  let active = true;
  const view = { matchMedia: mediaQuery,
    setTimeout: (...args) => globalThis.setTimeout(...args), clearTimeout: timer => globalThis.clearTimeout(timer),
    navigator: { clipboard: { writeText: canonical => new Promise((resolve, reject) => {
      Promise.resolve().then(() => active ? navigator.clipboard.writeText(canonical) : undefined).then(
        result => { if (active) resolve(result); }, error => { if (active) reject(error); });
    }) } } };
  const controller = attachVersionInteraction(element, value, { view, label, text });
  return {
    dispose() { active = false; controller.dispose(); },
    freeze() {
      active = false;
      // Disposal cancels timers, listeners and clipboard continuations. Retain
      // the rendered coordinate/attributes, including the last reveal widths.
      const attributes = [...element.attributes].map(a => [a.name, a.value]);
      const styles = [...element.children].map(node => [node, node.getAttribute('style')]);
      const feedback = element.querySelector('[role="status"]');
      controller.dispose();
      for (const a of [...element.attributes]) element.removeAttribute(a.name);
      for (const [key, value] of attributes) if (key !== 'data-copy-state') element.setAttribute(key, value);
      for (const [node, style] of styles) {
        if (style === null) node.removeAttribute('style'); else node.setAttribute('style', style);
      }
      if (feedback) { feedback.hidden = true; feedback.textContent = ''; element.append(feedback); }
    },
  };
}
export function paintVersions() {
  if (boardSession.signedOut()) return;
  let brand;
  for (const element of document.querySelectorAll('[data-product-version]')) {
    interactions.get(element)?.dispose(); interactions.delete(element);
    const { productVersion, versionScheme } = element.dataset;
    const value = typeof productVersion === 'string' && productVersion.trim() ? productVersion : '';
    if (!value && !element.dataset.canonical) continue; // Keep the static HTML fallback.
    const scheme = typeof versionScheme === 'string' ? versionScheme : '';
    const parsed = parts(value, scheme);
    // Only a recognized calendar coordinate can have a decorative v.
    const canonical = parsed?.v ? value.slice(1) : value;
    if (parsed) brand ??= getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    renderVersion(element, canonical, scheme, { config, mode, brand, text, interactive: false });
    if (parsed) interactions.set(element, interaction(element, canonical, `${canonical} · ${utcLabel(parsed)}`));
  }
}
function onSystemAppearanceChange() {
  // Only System follows the OS. Another tab may have changed the saved choice.
  const theme = document.documentElement?.dataset?.theme;
  if (theme !== 'light' && theme !== 'dark') paintVersions();
}
export function initVersionDisplay() {
  const stop = boardSession.subscribe(() => { if (boardSession.signedOut()) cancelVersionInteractions(true); else paintVersions(); });
  const button = document.getElementById('versionMode');
  button?.addEventListener('click', () => {
    if (boardSession.signedOut()) return;
    // Dispose before changing display so no interaction listeners accumulate.
    cancelVersionInteractions();
    mode = mode === 'pretty' ? 'reduced' : 'pretty';
    button.textContent = mode === 'pretty' ? 'SemVer' : 'Pretty';
    button.setAttribute('aria-label', mode === 'pretty' ? 'Show full SemVer version' : 'Show Pretty version');
    paintVersions();
  });
  paintVersions();
  // Auto colors follow the product theme without another saved preference.
  if (globalThis.MutationObserver && document.documentElement) {
    new MutationObserver(paintVersions).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }
  mediaQuery('(prefers-color-scheme: dark)')?.addEventListener?.('change', onSystemAppearanceChange);
  return stop;
}
