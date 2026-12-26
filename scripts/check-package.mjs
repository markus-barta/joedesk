#!/usr/bin/env node
/**
 * Package layout + version sync checks (no runtime deps).
 */
import { staticCheck } from "./check-static.mjs";

const { fail, list, parseJSON, read, verify } = staticCheck("check-package");

const UI_MODULES = ["app.js", "host.js", "route.js", "ui.js", "terms.js", "format.js", "health.js", "presentation.js", "feed.js", "transport.js", "board-state.js", "events.js",
  "desk.js", "account.js", "account-model.js", "account-worker.js", "performance.js", "history.js", "history-model.js", "history-worker.js", "history-continuity.js", "chart.js", "results.js", "results-model.js", "theme.js",
  "settings.js", "settings-model.js", "board-settings.js", "board-settings-validation.js", "board-settings-write.js", "fleet-write.js", "version-display.js"];
const VENDOR_FILES = ['display.json', 'version.js', 'presentation.js', 'version-interaction.js', 'schemes.json', 'package.json', 'manifest.json'].map(n => `vendor/calver/${n}`);
const CONTRACT_MODULES = ["index.mjs", "read.mjs", "schema-validator.mjs", "semantics.mjs", "vienna-date.mjs", "decimal.mjs", "gateway.mjs", "panel-state.mjs",
  "manifest.json", "common.schema.json", "reason.schema.json", "data.schema.json", "history.schema.json", "results.schema.json",
  "fleet-config.schema.json", "healthz.schema.json"];

const REQUIRED = [
  "package.json",
  "server.mjs",
  "validate.mjs",
  "fleet-config.mjs",
  "Dockerfile",
  "time.mjs",
  "market-calendar.json",
  "release.json",
  "release/preparation.json",
  "default.nix",
  ...CONTRACT_MODULES.map(name => `contracts/${name}`),
];

const STATIC_ROUTES = [
  "index.html",
  "app.css",
  ...UI_MODULES,
  "data.schema.json",
  "fleet-config.schema.json",
  "fleet-config-actions.schema.json",
  "fleet-config.example.json",
  "joe-version.js",
  ...VENDOR_FILES,
];

// Check each asset once before evaluating any of the sources.
const contractEntries = await list("contracts", { withFileTypes: true });
const contractFiles = new Set(contractEntries.map(entry => entry.name));
const contractSources = [...contractFiles].filter(name => name.endsWith(".mjs")).sort();
await verify([...REQUIRED, ...STATIC_ROUTES.map(name => `public/joe/${name}`),
  ...contractSources.map(name => `contracts/${name}`)]);
for (const entry of contractEntries) {
  if (!entry.isFile()) fail(`regular contract file required: contracts/${entry.name}`);
}

async function publicTree() {
  const files = [], dirs = [""];
  for (const dir of dirs) {
    const entries = await list(dir ? `public/${dir}` : "public", { withFileTypes: true });
    for (const entry of entries) {
      const name = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) dirs.push(name);
      else if (!entry.isFile()) fail(`unexpected file type under public: ${name}`);
      files.push(name);
    }
  }
  return files.sort();
}

const [[packageText, versionSource, indexHtml, releaseText, prepText, docker, nix, server, app, ...sources],
  examples, publicFiles] = await Promise.all([
  read(["package.json", "public/joe/joe-version.js", "public/joe/index.html", "release.json",
    "release/preparation.json", "Dockerfile", "default.nix", "server.mjs", "public/joe/app.js",
    ...contractSources.map(name => `contracts/${name}`)]),
  list("docs/examples"),
  publicTree(),
]);

const pkg = parseJSON(packageText, "package.json");
if (pkg?.name !== "joedesk") fail("package name must be joedesk");

let joeVersion;
try { joeVersion = new Function("window", `${versionSource}; return window.JoeVersion;`)({}); }
catch { fail("public/joe/joe-version.js: invalid version module"); }
if (!joeVersion?.APP_VERSION) fail("JoeVersion.APP_VERSION missing");
if (pkg.version !== joeVersion.APP_VERSION) {
  fail(`package.json version ${pkg.version} != JoeVersion.APP_VERSION ${joeVersion.APP_VERSION}`);
}

const markup = indexHtml.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
const appVersionSpanRe = /<span\b[^>]*\sid\s*=\s*(["'])(appVersion)\1[^>]*>([^<]*)<\/span>/gi;
const appVersionMatches = [...markup.matchAll(appVersionSpanRe)];
if (appVersionMatches.length === 0 || appVersionMatches[0][2] !== 'appVersion') {
  fail("index.html missing static #appVersion fallback span");
}
if (appVersionMatches.length > 1) {
  fail(`index.html has ${appVersionMatches.length} #appVersion spans, expected exactly 1`);
}
const htmlFallbackVersion = appVersionMatches[0][3].trim();
if (htmlFallbackVersion !== joeVersion.APP_VERSION || htmlFallbackVersion !== pkg.version) {
  fail(
    `index.html #appVersion fallback "${htmlFallbackVersion}" must match package.json (${pkg.version}) and JoeVersion.APP_VERSION (${joeVersion.APP_VERSION})`,
  );
}

const release = parseJSON(releaseText, "release.json");
const prep = parseJSON(prepText, "release/preparation.json");
if (!["image", "nixpkgs_revision", "nixpkgs_nar_hash"].every(key => typeof prep?.runtime?.[key] === "string" && prep.runtime[key].trim())) {
  fail("release/preparation.json must include runtime pins for Docker and Nix");
}
const dockerLines = docker.replace(/\\\r?\n/g, " ").split(/\r?\n/).map(line => line.trim());
const lastStage = dockerLines.findLastIndex(line => /^FROM\s/i.test(line));
if (dockerLines[lastStage] !== `FROM ${prep.runtime.image}` ||
    !dockerLines.slice(lastStage + 1).some(line =>
      /^RUN node scripts\/check-release\.mjs(?:$|\s+&&\s+)/.test(line) && !/[|;&]/.test(line.replaceAll('&&', ''))))
  fail('Docker must verify the offline closure with the pinned runtime');
if (!nix.includes(prep.runtime.nixpkgs_revision) || !nix.includes(prep.runtime.nixpkgs_nar_hash) || !nix.includes('node scripts/check-release.mjs') || nix.includes('<nixpkgs>')) fail('Nix must pin its default input and verify the offline closure');
if (release?.version !== joeVersion.APP_VERSION || release.version_scheme !== 'inspr-calver-3' || joeVersion.VERSION_SCHEME !== release.version_scheme) {
  fail("release metadata must match the CalVer3 candidate and UI version");
}
if (!/^[1-9]\d{11}\.0\.0$/.test(joeVersion.APP_VERSION)) {
  fail("JoeVersion.APP_VERSION must use canonical CalVer3");
}
if (!Number.isSafeInteger(release.release_sequence) || release.release_sequence < 1 || release.release_sequence !== joeVersion.RELEASE_SEQUENCE) {
  fail("release metadata must have a positive integer release_sequence matching JoeVersion.RELEASE_SEQUENCE");
}
if (!Array.isArray(joeVersion.VERSION_HISTORY) || joeVersion.VERSION_HISTORY[0]?.version !== joeVersion.APP_VERSION) {
  fail("latest VERSION_HISTORY entry must match JoeVersion.APP_VERSION");
}
// Versioned asset URLs: one release closure, every module mapped to this version.
// Producers vendor contracts/ alone. Include ingress-only modules in this
// boundary check too, even though the browser import map does not use them.
for (const [i, name] of contractSources.entries()) {
  const source = sources[i];
  for (const match of source.matchAll(/\b(?:from\s*|import\s*(?:\(\s*)?)(['"])([^'"]+)\1/g)) {
    const specifier = match[2];
    if (!specifier.startsWith('./') || specifier.split('/').includes('..')) {
      fail(`contracts/${name} must import only ./ paths: ${specifier}`);
    }
    if (!contractFiles.has(specifier.slice(2))) fail(`contracts/${name}: missing local import ${specifier}`);
  }
}
const moduleList = server.match(/const UI_MODULES = (\[[^\]]+\]);/)?.[1];
if (!moduleList) fail("server.mjs must declare UI_MODULES as a JSON array");
const serverModules = parseJSON(moduleList, "server.mjs UI_MODULES");
if (JSON.stringify([...serverModules].sort()) !== JSON.stringify([...UI_MODULES].sort())) fail("server UI_MODULES must list exactly the UI modules");
const shipped = publicFiles.filter(name => /^joe\/[^/]+\.(m?js|css|html)$/.test(name)).map(name => name.slice(4));
const unlisted = shipped.filter(name => !STATIC_ROUTES.includes(name));
if (unlisted.length) fail(`public/joe files without a route or check: ${unlisted.join(", ")}`);
const maps = [...markup.matchAll(/<script\b[^>]*\stype\s*=\s*(["'])importmap\1[^>]*>/gi)];
if (maps.length !== 1) fail("index.html needs exactly one import map");
const importMap = parseJSON(markup.match(/<script type="importmap">([\s\S]*?)<\/script>/)?.[1] ?? "null", "index.html import map");
if (!importMap?.imports) fail("index.html needs an import map");
const versioned = [...UI_MODULES, ...VENDOR_FILES, "time.mjs", "market-calendar.json", ...CONTRACT_MODULES.map(name => `contracts/${name}`)];
for (const name of versioned) {
  if (importMap.imports[`/joe/${name}`] !== `/joe/${name}?v=${pkg.version}`) fail(`import map must pin /joe/${name} to version ${pkg.version}`);
}
if (Object.keys(importMap.imports).length !== versioned.length) fail("import map lists an unknown module");
for (const asset of ["app.css", "app.js"]) {
  if (!markup.includes(`./${asset}?v=${pkg.version}`)) fail(`index.html must load ./${asset}?v=${pkg.version}`);
}
if (/serviceWorker/.test(shipped.join(" ")) || /navigator\.serviceWorker/.test(app)) {
  fail("no service worker may ship");
}
// No sample data ships: docs/examples stays out of public/.
const leaked = publicFiles.filter(name => examples.some(example => name.endsWith(example)) || /sample/i.test(name));
if (leaked.length) fail(`sample data under public/: ${leaked.join(", ")}`);

console.log(JSON.stringify({
  ok: true,
  name: pkg.name,
  version: pkg.version,
  joeVersion: joeVersion.APP_VERSION,
  staticAssets: STATIC_ROUTES.length,
  versionedModules: versioned.length,
}, null, 2));
