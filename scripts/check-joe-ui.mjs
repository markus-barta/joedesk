#!/usr/bin/env node
// Static checks on the shipped board UI (public/joe): the craft rules that can
// be read from source, the read-only transport with its one paper write, and
// the term dictionary. The browser gates (scripts/browser-p3/p4/p5.mjs) check
// the rendered pages; P5 also proves the write at the network layer.
import { isUtf8 } from "node:buffer";
import { constants, realpathSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The package check has already listed the board, verified the assets and
// read app.js and index.html. Standalone needs only this CLI and the board.
const root = fileURLToPath(new URL("../public/joe", import.meta.url));
const standalone = import.meta.main ?? (process.argv[1] && process.argv[1] !== '-' && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url));
const shared = standalone ? null : (await import('./check-static.mjs')).staticCheck('check-joe-ui');
function fail(message) {
  console.error('check-joe-ui: ' + message);
  process.exit(1);
}
async function boardEntries() {
  if (shared) return shared.list('public/joe', { withFileTypes: true });
  try {
    if (realpathSync.native(root) !== root) fail('public/joe: real directory required');
    return await readdir(root, { withFileTypes: true });
  } catch { fail('public/joe: cannot list board files'); }
}
const listing = await boardEntries();
const entries = listing.filter(({ name }) => /\.(js|css|html)$/.test(name) && name !== "joe-version.js")
  .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const names = entries.map(entry => entry.name);
async function readSources() {
  if (shared) return shared.read(names.map(name => 'public/joe/' + name));
  const flag = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  for (const entry of entries) if (!entry.isFile()) fail(`${entry.name}: regular file required`);
  const reads = await Promise.allSettled(names.map(name => readFile(join(root, name), { flag })));
  return reads.map(({ status, value }, i) => {
    if (status === 'rejected') fail(`${names[i]}: cannot read source`);
    if (!isUtf8(value)) fail(`${names[i]}: invalid UTF-8`);
    return value.toString('utf8');
  });
}
const texts = await readSources();
const sources = names.map((name, i) => [name, texts[i]]);
const files = Object.fromEntries(sources);
for (const name of ['app.css', 'index.html', 'terms.js', 'host.js'])
  if (!files[name]?.trim()) fail(`${name}: nonempty source required`);
const modules = sources.filter(([name]) => name.endsWith(".js"));
const failures = [];
const required = (ok, message) => { if (!ok) failures.push(message); };

const GLYPHS = /[▲▼►◄✓✔✕✖★☆⚠ⓘ◷⏸⛔→←↑↓↗↘•›‹»«÷]/;
const COPY_MARKER = /\b(TODO|FIXME|HOSTD-\d+|JOED-\d+|NIX-\d+|OPS-\d+)\b/;
for (const [name, text] of sources) {
  const glyph = text.match(GLYPHS)?.[0];
  required(!glyph, `${name}: text glyph used as an icon (${glyph})`);
}

const css = files["app.css"];
required(!/font-style:\s*italic/.test(css), "app.css: no italics");
required(!/border-(left|right|top|bottom)(-width)?:\s*([2-9]|\d{2,})px/.test(css), "app.css: no one-sided border of 2 px or more");
required(!/text-transform:\s*uppercase/.test(css), "app.css: no uppercase eyebrows");
required(/\.ctip[^{]*\{[^}]*background:\s*var\(--tip-bg\)/.test(css) && /\.tip \{[^}]*background:\s*var\(--tip-bg\)/.test(css) && /\.pop \{[^}]*background:\s*var\(--surface\)/.test(css), "app.css: tip, chart tip and details use opaque surfaces");
required(/scrollbar-gutter:\s*stable/.test(css), "app.css: scrollbar gutter is stable");
required(/prefers-reduced-motion:\s*no-preference/.test(css), "app.css: motion only without reduced motion");

// The icon is fixed-width; its sibling must fill the remaining note width
// independently of the disclosure's intrinsic size or presence. Paragraphs
// stretch across that column, with the separate positions note 8 px below.
const noteCopy = css.match(/\.dp-note-copy\s*\{([^}]+)\}/)?.[1] ?? '';
required(/flex:\s*1\s+1\s+0\s*;/.test(noteCopy) && /min-width:\s*0\s*;/.test(noteCopy), "app.css: note column width is independent of the disclosure");
required(/display:\s*flex\s*;/.test(noteCopy) && /flex-direction:\s*column\s*;/.test(noteCopy) && /gap:\s*8px\s*;/.test(noteCopy), "app.css: note paragraphs fill the column with an 8 px gap");
required(/\.dp-note-lead,\s*\.dp-reason,\s*\.dp-desk-note,\s*\.dp-reasons-extra\s*\{\s*display:\s*block\s*;/.test(css), "app.css: every reason block fills the text column");
const reasonsMore = css.match(/\.dp-reasons-more\s*\{([^}]+)\}/)?.[1] ?? '';
required(/display:\s*block\s*;/.test(reasonsMore) && /width:\s*100%\s*;/.test(reasonsMore) && /min-height:\s*44px\s*;/.test(reasonsMore) && /text-align:\s*left\s*;/.test(reasonsMore) && /padding:\s*0\s*;/.test(reasonsMore), "app.css: reason disclosure has its own full-width row aligned with the text");

// Fleet policy has one writer. Display settings use a separate bounded route;
// only Settings imports either save function. Neither path can set live mode.
const WRITER = 'fleet-write.js';
const DISPLAY_WRITER = 'board-settings-write.js';
for (const [name, text] of modules) {
  if (!['settings.js', 'board-settings.js', DISPLAY_WRITER].includes(name)) {
    // Match the capability module, regardless of imported binding, alias,
    // namespace, dynamic import or re-export syntax. The facade is checked below.
    required(!/board-settings-write\.js|\b(?:createBoardSettings|saveBoardSettings)\b/.test(text), `${name}: only Settings may import the board display writer`);
  }
  if (name === WRITER) continue;
  if (name !== DISPLAY_WRITER) required(!/method:\s*['"`](POST|PUT|PATCH|DELETE)/i.test(text) && !/\/inbox|fleet-config\/propagate/.test(text), `${name}: the board only reads`);
  if (name !== 'settings.js') required(!/from\s+['"]\.\/fleet-write\.js['"]|import\(\s*['"]\.\/fleet-write/.test(text), `${name}: only Settings may import the fleet settings' writer`);
}
{
  const facade = (files['board-settings.js'] ?? '').replace(/\/\/[^\n]*/g, '');
  const readExports = [...facade.matchAll(/export\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]\s*;/g)];
  const expected = {
    './board-settings-validation.js': ['validateBoardSettings'],
    './board-settings-write.js': ['accountStart', 'boardSettingsState', 'refreshBoardSettings', 'onBoardSettingsChange'],
  };
  required(readExports.length === 2 && new Set(readExports.map(([, , path]) => path)).size === 2 &&
    readExports.every(([, names, path]) => Object.hasOwn(expected, path) &&
      JSON.stringify(names.split(',').map(name => name.trim()).sort()) === JSON.stringify([...expected[path]].sort())) &&
    facade.replace(/export\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]\s*;/g, '').trim() === '',
    'board-settings.js: only Settings may access saves; the page facade exports only the named read APIs and validation');
  const display = files[DISPLAY_WRITER] ?? '';
  required(/readJSON\('\.\/board-settings\.json',/.test(display) && /request\('POST', value\)/.test(display), 'board-settings-write.js: display writes stay on the board settings route through the shared transport');
  required(/validateBoardSettings\(value\)/.test(display) && /credentials: 'same-origin'/.test(display), 'board-settings-write.js: validated same-origin display writes');
  required(!/\/inbox|fleet-config\/propagate/.test(display), 'board-settings-write.js: display settings never write feeds or fleet policy');
}
{
  const writer = files[WRITER] ?? '';
  required((writer.match(/readJSON\(/g) ?? []).length === 1 && !/\bfetch\(/.test(writer) && (writer.match(/method:\s*['"`]POST['"`]/g) ?? []).length === 1, `${WRITER}: exactly one request, a POST`);
  required(/const ROUTE = '\.\/fleet-config\/propagate';/.test(writer) && /readJSON\(ROUTE,/.test(writer), `${WRITER}: the request goes only to the propagate route`);
  required(/config\.mode !== 'paper'/.test(writer) && /config\.rev !== baseRev/.test(writer) && /throw new Error/.test(writer), `${WRITER}: a non-paper draft, or one not based on the version it names, is refused before any request`);
  required(!/\/inbox/.test(writer), `${WRITER}: never the inbox`);
  required(/boardSession\.accept\('\/joe\/fleet-config\.json', response\)/.test(writer), `${WRITER}: auth classification precedes submission UI and recovery requires the fleet read`);
}
for (const [name, text] of modules) {
  required(!/\bmode\s*[:=]\s*['"`](live|LIVE)['"`]/.test(text) && !/\.mode\s*=\s*(?!['"`]paper['"`])['"`]/.test(text), `${name}: no code path sets a live mode`);
  required(!/serviceWorker/.test(text), `${name}: no service worker`);
  for (const [, key] of text.matchAll(/localStorage\.(?:getItem|setItem|removeItem)\(([^)]+)\)/g)) {
    required(/THEME_KEY|OBSERVED_EVENTS_KEY|PREVIEW_KEY|joe-board-theme-v1/.test(key) || name === 'chart.js' && /^(CHART_AXES_KEY|CHART_HINT_KEY)\b/.test(key), `${name}: only theme, observed events, the fleet settings draft and the charts' vertical axis and first-visit hint use browser storage (${key})`);
  }
  // Only block comments can join two halves of a marker. Line comments
  // leave the line break, so most modules need no line or quote scan.
  const joined = text.includes('/*') ? text.replace(/\/\*[\s\S]*?\*\//g, '') : text;
  if (!COPY_MARKER.test(joined)) continue;
  const code = joined.replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
  if (!COPY_MARKER.test(code)) continue;
  for (const [, quote, body] of code.matchAll(/(['"`])((?:(?!\1)[^\\]|\\.)*)\1/g)) {
    const copy = name === "terms.js" ? body.replace(/\bOPS-266\b/g, '') : body;
    required(!COPY_MARKER.test(copy), `${name}: implementer string in copy (${quote}${body.slice(0, 40)})`);
  }
}
// None of these markers can span the newline between files.
const layoutMarkers = ["GridStack", "gridstack", "layout-v1", "phone-order"];
required(!sources.some(([, text]) => layoutMarkers.some(marker => text.includes(marker))), "no layout manager or layout storage");
required(!/\b(TODO|FIXME|HOSTD-\d+|JOED-\d+)\b/.test(files["index.html"].replace(/<!--[\s\S]*?-->/g, "")), "index.html: implementer string");

const model = files['settings-model.js'] ?? '';
required(/PREVIEW_KEY = 'joe-fleet-config-preview-v1'/.test(model), "settings-model.js: the draft keeps today's browser key");
required(/KEEP_FLOOR = Object\.freeze\(\['SXR8', 'TSLA'\]\)/.test(model) && /candidate\.mode = 'paper'/.test(model), "settings-model.js: the kept-holdings floor is SXR8 and TSLA, and a candidate is always paper");

// Both modules are self-contained. Evaluate the checked bytes so a second
// filesystem read cannot substitute a different dictionary or host gate.
const modulesToLoad = ['terms.js', 'host.js'];
const loaded = await Promise.allSettled(modulesToLoad.map(name =>
  import('data:text/javascript;base64,' + Buffer.from(files[name]).toString('base64'))));
for (const [i, result] of loaded.entries()) {
  if (result.status === 'rejected') fail(`${modulesToLoad[i]}: invalid UI module`);
}
const [{ value: { TERMS } }, { value: { isCanonicalJoeHost } }] = loaded;
if (!TERMS || typeof TERMS !== 'object' || Array.isArray(TERMS)) fail('terms.js: invalid term dictionary');
if (typeof isCanonicalJoeHost !== 'function') fail('host.js: invalid host gate');
const used = new Set();
for (const [, text] of [...modules, ["index.html", files["index.html"]]]) {
  for (const [, key] of text.matchAll(/(?:term|learnBtn|scopeInfo)\('([a-z0-9]+)'/g)) used.add(key);
  for (const [, key] of text.matchAll(/data-term="([a-z0-9]+)"/g)) used.add(key);
}
for (const key of used) {
  const term = Object.hasOwn(TERMS, key) && TERMS[key];
  required(Array.isArray(term) && typeof term[1] === 'string' && term[1].trim(), `term "${key}" has no explanation`);
}

try {
  required(isCanonicalJoeHost("cs0.barta.cm") === true && isCanonicalJoeHost("hsb1.lan") === true &&
    isCanonicalJoeHost("example.com") === false, "host gate: the production host is canonical");
} catch { fail('host.js: invalid host gate'); }

const desk = files["desk.js"] ?? "";
const kept = desk.indexOf("function keptHtml");
const marker = desk.indexOf("data-keep", kept);
const row = desk.lastIndexOf("<", marker);
const end = desk.indexOf("const chartKeys", kept);
required(kept >= 0 && row >= kept && marker > row && end > marker && desk.startsWith("data-keep=", marker) &&
  !/<button|<a |term\(|title=|href=|tabindex|role=/.test(desk.slice(row, end)), "kept rows stay inert");

function checkShellReferences(html) {
  const ids = new Set();
  const symbols = new Set();
  const references = [];
  const problems = [];
  const report = (at, reason) => problems.push({ at, reason });

  // Scan the shell's start tags, consuming quoted text whole in both passes.
  // Script and style can have IDs of their own, but their bodies are raw text.
  const tags = /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-z][\w:-]*)(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;
  const attributes = /\s([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;
  const ariaLists = new Set(['aria-labelledby', 'aria-describedby', 'aria-controls']);
  let svgDepth = 0;
  let tag;
  while ((tag = tags.exec(html))) {
    if (!tag[2]) continue; // comment
    const name = tag[2].toLowerCase();
    if (tag[1]) {
      if (name === 'svg' && svgDepth) svgDepth--;
      continue;
    }
    if (name === 'svg' && !tag[0].endsWith('/>')) svgDepth++;
    if (name === 'script' || name === 'style') {
      const end = name === 'script' ? /<\/script\s*>/gi : /<\/style\s*>/gi;
      end.lastIndex = tags.lastIndex;
      tags.lastIndex = end.exec(html) ? end.lastIndex : html.length;
    }

    const owner = { name };
    let attr;
    while ((attr = attributes.exec(tag[0]))) {
      const key = attr[1].toLowerCase();
      const value = attr[2] ?? attr[3] ?? attr[4] ?? '';
      const at = tag.index + attr.index + 1;
      if (key === 'id') {
        owner.id = value;
        if (!value.trim()) report(at, 'empty id');
        else if (ids.has(value)) report(at, 'duplicate id');
        else {
          ids.add(value);
          if (name === 'symbol' && svgDepth) symbols.add(value);
        }
      } else if (ariaLists.has(key)) {
        references.push({ at, owner, kind: key, targets: value.trim().split(/\s+/) });
      } else if (name === 'label' && key === 'for') {
        references.push({ at, kind: 'label for', targets: [value] });
      } else if (name === 'use' && key === 'href') {
        const href = value.trim();
        if (!href || href.startsWith('#')) references.push({ at, kind: 'use href', targets: [href.slice(1)] });
      }
    }
  }

  // Resolve only after all IDs and each referring element's own ID are known.
  for (const { at, owner, kind, targets } of references) {
    for (const [i, id] of targets.entries()) {
      // account.js renders this section's heading into the empty shell.
      if (kind === 'aria-labelledby' && owner.name === 'section' && owner.id === 'acctHero' && id === 'acctTitle') continue;
      if (!id.trim()) report(at, `empty ${kind}`);
      else if (!ids.has(id)) {
        const item = targets.length > 1 ? ` (item ${i + 1})` : '';
        report(at, `missing ${kind} target${item}`);
      } else if (kind === 'use href' && !symbols.has(id)) report(at, 'use href target is not an SVG symbol');
    }
  }

  // Only locate failures, in source order, without printing attribute values.
  if (!problems.length) return;
  let line = 1, start = 0, next = html.indexOf('\n');
  for (const { at, reason } of problems.sort((a, b) => a.at - b.at)) {
    while (next !== -1 && next < at) {
      line++;
      start = next + 1;
      next = html.indexOf('\n', start);
    }
    failures.push(`index.html:${line}:${at - start + 1}: ${reason}`);
  }
}
checkShellReferences(files['index.html']);

if (failures.length) { console.error(failures.map(f => `check-joe-ui: ${f}`).join("\n")); process.exit(1); }
console.log(JSON.stringify({ ok: true, files: names.length, terms: used.size }, null, 2));
