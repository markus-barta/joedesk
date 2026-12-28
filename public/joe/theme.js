// Theme: light, dark or system, saved in this browser only. With nothing
// stored the page follows the system; the header button remembers its choice.
export const THEME_KEY = 'joe-board-theme-v1';
const explicit = mode => mode === 'light' || mode === 'dark';
let choseSystem = false;

export function storedTheme() {
  // Another tab can change storage without changing this page. System
  // removes the root attribute, so distinguish it from no choice yet.
  const applied = globalThis.document?.documentElement?.dataset?.theme;
  if (explicit(applied)) return applied;
  if (choseSystem) return 'system';
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return explicit(saved) ? saved : 'system';
  } catch { return 'system'; }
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
  choseSystem = mode === 'system';
  if (choseSystem) delete root.dataset.theme; else root.dataset.theme = mode;
  try { localStorage.setItem(THEME_KEY, mode); } catch { /* Keep the choice on this page. */ }
  syncThemeButton();
}
export function syncThemeButton() {
  document.getElementById('themeBtn')?.setAttribute('aria-label', `Switch to ${resolvedTheme() === 'dark' ? 'light' : 'dark'} theme`);
}
export const toggleTheme = () => setTheme(resolvedTheme() === 'dark' ? 'light' : 'dark');
