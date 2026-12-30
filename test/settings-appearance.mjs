import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import './version-appearance.mjs';

const baseOnly = new Set(['--font', '--mono', '--gutter', '--maxw', '--radius', '--trade-price-small']);
const darkMedia = /^@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)$/i;
const systemRoot = /^:root:not\(\s*\[\s*data-theme\s*=\s*(?:"light"|'light'|light)\s*\]\s*\)$/;
const explicitRoot = /^:root\[\s*data-theme\s*=\s*(?:"dark"|'dark'|dark)\s*\]$/;

function declarations(mode, body) {
  const values = new Map();
  for (const field of body.split(';')) {
    const match = /^\s*(--[\w-]+|color-scheme)\s*:(.*)$/s.exec(field);
    if (!match) continue;
    const [, name, raw] = match;
    assert.ok(!values.has(name), `${mode} duplicate ${name}`);
    // Keep spaces between shadow lengths, but ignore wrapping and spacing in functions.
    const value = raw.trim().replace(/\s+/g, ' ').replace(/ *, */g, ',')
      .replaceAll('( ', '(').replaceAll(' )', ')').replace(/#[\da-f]+/gi, hex => hex.toLowerCase());
    assert.ok(value, `${mode} empty ${name}`);
    values.set(name, value);
  }
  return values;
}

function paletteRules(css) {
  const palettes = new Map();
  const parents = [];
  // Only the three flat palette rules matter. Track braces so a nearby media rule
  // cannot qualify a sibling, and match the whole selector to exclude icon rules.
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, text, brace] of source.matchAll(/([^{}]*)([{}])/g)) {
    if (brace === '{') {
      parents.push(text.trim());
      continue;
    }
    const selector = parents.pop();
    let mode;
    if (selector === ':root' && /(?:^|;)\s*(?:--canvas|color-scheme)\s*:/.test(text)) mode = 'Light';
    else if (systemRoot.test(selector)) mode = 'System dark';
    else if (explicitRoot.test(selector)) mode = 'explicit Dark';
    else continue;

    const scoped = mode === 'System dark'
      ? parents.length === 1 && darkMedia.test(parents[0])
      : parents.length === 0;
    assert.ok(scoped, `${mode} palette in wrong scope`);
    assert.ok(!palettes.has(mode), `${mode} duplicate palette`);
    palettes.set(mode, declarations(mode, text));
  }
  return palettes;
}

function checkPalettes(css) {
  const palettes = paletteRules(css);
  function palette(mode, canvas, scheme) {
    const values = palettes.get(mode);
    assert.ok(values, `${mode} palette missing`);
    assert.equal(values.get('--canvas'), canvas, `${mode} --canvas`);
    assert.equal(values.get('color-scheme'), scheme, `${mode} color-scheme`);
    return values;
  }
  // P5 AC-31 checks these colors on the computed body background.
  const light = palette('Light', '#f6f5f1', 'light');
  const system = palette('System dark', '#121411', 'dark');
  const explicit = palette('explicit Dark', '#121411', 'dark');
  for (const name of baseOnly) assert.ok(light.has(name), `Light missing ${name}`);
  const theme = new Set([...light.keys()].filter(name => !baseOnly.has(name)));
  for (const [mode, dark] of [['System dark', system], ['explicit Dark', explicit]]) {
    for (const name of theme) assert.ok(dark.has(name), `${mode} missing ${name}`);
    for (const name of dark.keys()) assert.ok(theme.has(name), `${mode} unexpected ${name} against Light`);
  }
  for (const name of theme) {
    assert.equal(explicit.get(name), system.get(name), `explicit Dark and System dark disagree on ${name}`);
  }
}

test('Appearance palette matches P5 canvases, color schemes and both dark overrides', () => {
  checkPalettes(readFileSync(new URL('../public/joe/app.css', import.meta.url), 'utf8'));
});

// Keep fault checks independent of the order and formatting of the real stylesheet.
const dark = `--canvas: #121411; --focus: #9cc2dd; --loss: #f0998d; --g3: #2f532c;
  --shadow-card: 0 1px 2px rgba(0, 0, 0, .4); color-scheme: dark;`;
function sheet({ light = '#f6f5f1', system = dark, explicit = dark } = {}) {
  return `:root {
    --canvas: ${light}; --focus: #2b5f86; --loss: #a3382f; --g3: #b4d3a7; --shadow-card: none;
    --font: sans-serif; --mono: monospace; --gutter: 28px; --maxw: 1240px; --radius: 16px;
    --trade-price-small: 11px; color-scheme: light;
  }
  @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${system} } }
  :root[data-theme="dark"] { ${explicit} }`;
}

function reject(css, message) {
  assert.throws(() => checkPalettes(css), message);
}

test('Appearance palette tolerates reordering, comments, whitespace and unrelated roots', () => {
  checkPalettes(sheet());
  const reordered = dark.split(';').reverse().join(';\n').replaceAll(': ', ' :\n')
    .replaceAll(', ', ',').replace('#2f532c', '/* ramp */ #2F532C');
  const css = sheet({ explicit: reordered })
    .replace('(prefers-color-scheme: dark)', '( prefers-color-scheme :dark )')
    .replace('[data-theme="light"]', "[ data-theme = 'light' ]");
  checkPalettes(`/* :root { --canvas: red; } */ :root { --nav-h: 69px; }
    @media (max-width: 600px) { :root { --gutter: 16px; } }
    ${css}
    :root[data-theme="dark"] .theme-btn .sun { display: none; }`);
});

test('Appearance palette rejects a changed canvas in each mode', () => {
  const changed = dark.replace('#121411', '#131411');
  reject(sheet({ light: '#f7f5f1' }), /Light --canvas/);
  reject(sheet({ system: changed }), /System dark --canvas/);
  reject(sheet({ explicit: changed }), /explicit Dark --canvas/);
});

test('Appearance palette rejects missing, mismatched and duplicate tokens or a wrong scheme', () => {
  reject(sheet({ system: dark.replace('--focus: #9cc2dd;', '') }), /System dark missing --focus/);
  reject(sheet({ explicit: dark.replace('#2f532c', '#3b6b36') }), /explicit Dark and System dark disagree on --g3/);
  reject(sheet({ system: dark + '--loss: #f1998d;' }), /System dark duplicate --loss/);
  reject(sheet({ system: dark.replace('color-scheme: dark', 'color-scheme: light') }), /System dark color-scheme/);
});

test('Appearance palette checks both dark property sets against Light even when they agree', () => {
  const missing = dark.replace('--focus: #9cc2dd;', '');
  reject(sheet({ system: missing, explicit: missing }), /System dark missing --focus/);
  const extra = dark + '--gutter: 16px;';
  reject(sheet({ system: extra, explicit: extra }), /System dark unexpected --gutter/);
});

test('Appearance palette requires the System media query, Light opt-out and top-level Dark rule', () => {
  const css = sheet();
  reject(css.replace('prefers-color-scheme: dark', 'prefers-color-scheme: light'), /System dark palette in wrong scope/);
  reject(css.replace('data-theme="light"', 'data-theme="dark"'), /System dark palette missing/);
  const selector = ':root[data-theme="dark"]';
  reject(css.replace(selector, '.other'), /explicit Dark palette missing/);
  reject(css.replace(selector, `@media (prefers-color-scheme: dark) { ${selector}`) + '}', /explicit Dark palette in wrong scope/);
  reject(css + css, /Light duplicate palette/);
});
