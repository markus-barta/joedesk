// Theme: light, dark or system, saved in this browser only. With nothing
// stored the page follows the system; the header button remembers its choice.
export const THEME_KEY = 'joe-board-theme-v1';
const explicit = mode => mode === 'light' || mode === 'dark';
let unsaved = null;

export function storedTheme() {
  // Storage may still return the old preference after refusing a write.
  if (unsaved) return unsaved;
  let mode;
  try { mode = localStorage.getItem(THEME_KEY); } catch { mode = document.documentElement.dataset.theme; }
  return explicit(mode) ? mode : 'system';
}
export function mediaQuery(query) {
  try { return globalThis.matchMedia?.(query); } catch { return null; }
}
export function resolvedTheme() {
  const mode = document.documentElement.dataset.theme;
  if (explicit(mode)) return mode;
  return mediaQuery('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light';
}

export function setTheme(mode) {
  if (!explicit(mode) && mode !== 'system') return;
  const root = document.documentElement;
  if (mode === 'system') delete root.dataset.theme; else root.dataset.theme = mode;
  try { localStorage.setItem(THEME_KEY, mode); unsaved = null; } catch { unsaved = mode; }
  syncThemeButton();
}
export function syncThemeButton() {
  document.getElementById('themeBtn')?.setAttribute('aria-label', `Switch to ${resolvedTheme() === 'dark' ? 'light' : 'dark'} theme`);
}
export const toggleTheme = () => setTheme(resolvedTheme() === 'dark' ? 'light' : 'dark');
