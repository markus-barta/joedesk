#!/usr/bin/env node
// Private-host capture, never a shipped asset. DOM text stays in the browser;
// only the allow-list projection below may reach summary.json or the terminal.
import fs from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { launch, openPage } from './browser/cdp.mjs';
import { VIEWPORTS, THEMES, configure, functionalWaits, load, go, settle, screenshot, waitFor } from './browser/shots.mjs';
import { setDeskDisclosures } from './browser/desk-disclosures.mjs';

const SCREENS = ['desk', 'positions', 'settings', 'results', 'history'];
const DEFAULT_SCREENS = SCREENS.slice(0, 4);
const STATES = ['fresh', 'stale', 'not reported', 'broken'];
const COUNTERS = ['pageErrors', 'consoleErrors', 'blockedRequests', 'interceptionErrors', 'checkErrors', 'writeBlocked'];
const ACTOR = /^[a-z][a-z0-9-]{2,39}$/;
const VERSION = /^(?:[1-9][0-9]{11}\.0\.0|[0-9]{2}\.[0-9]{2}\.[0-9]{2}(?:\.[0-9]{2}\.[0-9]{2})?)$/;

// The single selector inventory. Non-empty requires actual content nodes,
// beyond a section heading. History is checked with Desk, before its PNG.
export const SECTIONS = Object.freeze([
  { id: 'desk-hero', route: 'desk', screens: ['desk'], selector: '#heroL', content: '.display' },
  ...['j', 'joe', 'joel'].map(id => ({ id: `desk-${id}`, route: 'desk', screens: ['desk'], selector: `#desk-${id}`, content: '.dnums .v' })),
  { id: 'positions', route: 'desk', screens: ['desk', 'positions'], selector: '#positions', content: '.prow:not(.hd) .name' },
  { id: 'kept', route: 'desk', screens: ['desk', 'positions'], selector: '#kept', content: '.prow .name' },
  { id: 'history', route: 'history', screens: ['desk', 'history'], selector: '#histChart', content: 'svg path[stroke]', graphic: true },
  { id: 'history-bookkeeping', route: 'history', screens: ['desk', 'history'], selector: '#jAcct', content: 'dd' },
  { id: 'history-events', route: 'history', screens: ['desk', 'history'], selector: '#events', content: 'li' },
  { id: 'results', route: 'results', screens: ['results'], selector: '#rhero', content: '#rheroL .display' },
  { id: 'results-tiles', route: 'results', screens: ['results'], selector: '#tiles', content: '.tval', item: '.tile', explanation: '.tmean' },
  { id: 'results-calendar', route: 'results', screens: ['results'], selector: '#cal', content: '.cell:not(.out)' },
  { id: 'results-breakdown', route: 'results', screens: ['results'], selector: '#breakdown', content: '.track', graphic: true },
  { id: 'settings-mode', route: 'settings', screens: ['settings'], selector: '#set-mode', content: '#modeLede' },
  { id: 'settings-runtime', route: 'system', screens: ['settings'], selector: '#rtRows', content: '.rt-row' },
  ...['desks', 'quota', 'cadence', 'amy', 'mac', 'tools', 'secrets'].map(id => ({
    id: `settings-${id}`, route: ['mac', 'tools', 'secrets'].includes(id) ? 'system' : 'settings', screens: ['settings'], selector: `#grp-${id}`, content: '.field .f-l',
  })),
  { id: 'settings-source', route: 'system', screens: ['settings'], selector: '#srcFacts', content: 'dd' },
  { id: 'settings-log', route: 'system', screens: ['settings'], selector: '#log', content: 'li' },
  { id: 'settings-appearance', route: 'settings', screens: ['settings'], selector: '#set-appearance', content: '[data-themeopt]' },
  { id: 'settings-about', route: 'system', screens: ['settings'], selector: '#set-about', content: '[data-product-version]' },
]);
const sectionsFor = new Map(SCREENS.map(screen => [screen, SECTIONS.filter(s => s.screens.includes(screen))]));
const routesFor = new Map([...sectionsFor].map(([screen, sections]) => [screen, Map.groupBy(sections, s => s.route)]));

export class CaptureError extends Error {
  constructor(message, exitCode = 1) { super(message); this.exitCode = exitCode; }
}
const usageError = message => { throw new CaptureError(message, 2); };
function actorName(value) {
  if (value == null) return null;
  if (typeof value !== 'string' || value !== value.trim() || !ACTOR.test(value)) usageError('--actor must match /^[a-z][a-z0-9-]{2,39}$/');
  return value;
}
function tunnelActor(baseUrl, value) {
  const actor = actorName(value);
  if (actor && !['127.0.0.1', '[::1]', 'localhost'].includes(new URL(baseUrl).hostname)) usageError('--actor requires a loopback --base-url (127.0.0.1, ::1 or localhost)');
  return actor;
}
function list(value, allowed, label) {
  const values = value.split(',');
  if (!values.length || values.some(v => !allowed.includes(v)) || new Set(values).size !== values.length) usageError(`invalid ${label}`);
  return values;
}
export function parseArgs(args) {
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    if (!['--base-url', '--out', '--widths', '--themes', '--screens', '--actor'].includes(key)) usageError('unknown argument; use --base-url, --out, --widths, --themes, --screens, --actor');
    if (Object.hasOwn(values, key)) usageError('duplicate argument');
    if (typeof args[i + 1] !== 'string' || !args[i + 1].trim() || args[i + 1].startsWith('--')) usageError('argument needs a value');
    values[key] = args[i + 1];
  }
  if (!values['--base-url'] || !values['--out']) usageError('--base-url and --out are required');
  let base;
  try { base = new URL(values['--base-url']); } catch { usageError('invalid --base-url'); }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.pathname !== '/joe/' ||
      base.search || base.hash || !/^https?:\/\/[^/@?#\\\s]+\/joe\/$/.test(values['--base-url'])) usageError('--base-url must be an HTTP(S) /joe/ URL without credentials, query or fragment');
  const widths = (values['--widths'] ?? '1440,390').split(',');
  if (widths.some(w => !/^[1-9][0-9]{2,3}$/.test(w) || Number(w) < 320 || Number(w) > 3840) || new Set(widths).size !== widths.length) usageError('--widths must be unique integers from 320 to 3840');
  if (values['--out'].includes('\0')) usageError('invalid --out');
  return {
    baseUrl: base.href, out: resolve(values['--out']), widths: widths.map(Number), actor: tunnelActor(base.href, values['--actor']),
    themes: list(values['--themes'] ?? THEMES.join(','), THEMES, '--themes'),
    screens: list(values['--screens'] ?? DEFAULT_SCREENS.join(','), SCREENS, '--screens'),
  };
}
export function viewportFor(width) {
  return VIEWPORTS.find(v => v.width === width) ?? { name: String(width), width, height: width <= 700 ? 844 : 1000, mobile: width <= 700 };
}
const namesFor = options => options.screens.flatMap(screen => options.widths.flatMap(width => options.themes.map(theme => `${screen}-${width}-${theme}.png`))).concat('summary.json');

// On the fixed synthetic board walk Desk, its crop and Results together.
// Keep Settings separate: its freshness table needs the initial fleet
// receipt and its header can change the next phone capture's edge pixels.
// Private previews keep a fresh document for every image.
export function* previewCases({ screens, widths, themes }, frozen) {
  if (frozen) {
    const reading = screens.filter(screen => screen !== 'settings');
    for (const width of widths) for (const theme of themes) {
      for (const screen of reading) yield { screen, width, theme, reuse: screen !== reading[0] };
      if (screens.includes('settings')) yield { screen: 'settings', width, theme, reuse: false };
    }
  } else {
    for (const screen of screens) for (const width of widths) for (const theme of themes) {
      yield { screen, width, theme, reuse: false };
    }
  }
}

export function privateOutput(out, names) {
  const check = dir => {
    let stat;
    try { stat = fs.lstatSync(dir); } catch { usageError('--out must already exist'); }
    if (!stat.isDirectory() || stat.isSymbolicLink()) usageError('--out must be a physical directory');
    if (typeof process.getuid !== 'function' || stat.uid !== process.getuid()) usageError('--out must be owned by the current user');
    if (stat.mode & 0o077) usageError('--out must have no group or other permission bits (0700 or stricter)');
    return stat;
  };
  const original = check(out);
  const dir = fs.realpathSync.native(out);
  const verify = () => {
    const stat = check(dir);
    if (stat.dev !== original.dev || stat.ino !== original.ino) usageError('--out directory changed during capture');
  };
  verify();
  const allowed = new Set(names);
  for (const name of allowed) {
    if (!/^(?:summary\.json|(?:desk|positions|settings|results|history)-[0-9]{3,4}-(?:light|dark)\.png)$/.test(name)) usageError('invalid output filename');
    let existing;
    try { existing = fs.lstatSync(join(dir, name), { throwIfNoEntry: false }); }
    catch { throw new CaptureError('cannot check output files'); }
    if (existing) usageError('output files must not already exist; use a fresh private directory');
  }
  return {
    dir, verify,
    write(name, bytes) {
      verify();
      if (!allowed.has(name)) throw new CaptureError('unexpected output filename');
      let fd;
      try {
        fd = fs.openSync(join(dir, name), fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
        fs.fchmodSync(fd, 0o600);
        fs.writeFileSync(fd, bytes);
      } catch { throw new CaptureError('private output write failed'); }
      finally { if (fd !== undefined) fs.closeSync(fd); }
    },
  };
}

// Runs in the page. Text/HTML/attributes containing board values never cross
// CDP. Unknown data-state strings become a count, never an exported string.
export function inspectSections(table, notReceived, document) {
  const known = ['fresh', 'stale', 'not reported', 'broken'];
  const hasText = node => Boolean(node?.textContent.replace(/[\s—−-]/g, ''));
  return table.map(section => {
    const root = document.querySelector(section.selector);
    const nodes = root ? [...root.querySelectorAll(section.content)] : [];
    const present = Boolean(root);
    const explained = node => {
      const scope = section.item ? node.closest(section.item) : root;
      return Boolean(scope && section.explanation && [...scope.querySelectorAll(section.explanation)].some(hasText));
    };
    const nonEmpty = nodes.length > 0 && (section.graphic || nodes.some(hasText) || nodes.every(explained));
    const seen = new Set();
    let invalidStates = 0;
    if (root) for (const node of [root, ...root.querySelectorAll('[data-state]')]) {
      const state = node.getAttribute('data-state');
      if (state === null) continue;
      if (known.includes(state)) seen.add(state);
      else invalidStates++;
    }
    return {
      id: section.id, present, nonEmpty,
      states: known.filter(s => seen.has(s)), invalidStates,
      allowedEmpty: present && nodes.length > 0 && !nonEmpty && section.route === 'results' && notReceived === true,
    };
  });
}

const count = n => Number.isSafeInteger(n) && n >= 0 ? n : 1;
function projectSections(screen, sections) {
  const byId = Map.groupBy(Array.isArray(sections) ? sections : [], section => section?.id);
  return sectionsFor.get(screen).map(def => {
    const matches = byId.get(def.id);
    // Missing or ambiguous evidence cannot pass, even for empty Results.
    const section = matches?.length === 1 ? matches[0] : null;
    const present = section?.present === true, nonEmpty = section?.nonEmpty === true;
    const raw = section?.states, valid = Array.isArray(raw);
    const states = valid ? STATES.filter(state => raw.includes(state)) : [];
    let invalidStates = count(section?.invalidStates ?? 0);
    if (!valid) invalidStates++;
    else for (const state of raw) if (!STATES.includes(state)) invalidStates++;
    const allowedEmpty = present && section.nonEmpty === false && def.route === 'results' && section.allowedEmpty === true;
    return { id: def.id, present, nonEmpty, states, invalidStates: count(invalidStates), allowedEmpty,
      ok: present && (nonEmpty || allowedEmpty) && invalidStates === 0 };
  });
}

function projectHealth(health) {
  const { version, schemaVersion } = health ?? {};
  return {
    version: typeof version === 'string' && VERSION.test(version) ? version : null,
    schemaVersion: schemaVersion === 'joedesk.contracts.v2' ? schemaVersion : null,
  };
}

function checkedMatrix({ screens, widths, themes }) {
  const check = (input, valid, label) => {
    // Copy before validation so holes are checked and custom properties
    // on the source array cannot become part of the serialized output.
    const values = Array.isArray(input) ? Array.from(input) : [];
    if (!values.length || new Set(values).size !== values.length || !values.every(valid)) usageError(`invalid summary ${label}`);
    return values;
  };
  return {
    screens: check(screens, s => SCREENS.includes(s), 'screens'),
    widths: check(widths, w => Number.isInteger(w) && w >= 320 && w <= 3840, 'width'),
    themes: check(themes, t => THEMES.includes(t), 'themes'),
  };
}

// Explicit construction at every level. Never spread a DOM/health/error
// object, stringify it directly, or use its keys as output keys.
function projectSummary(options, health, checks, totals = {}) {
  const actor = actorName(options.actor);
  const { screens, themes, widths } = checkedMatrix(options);
  // Frozen runs arrive in viewport order. Index by width once and emit in
  // the requested screen order, including failed or absent combinations.
  const byWidth = Map.groupBy(Array.isArray(checks) ? checks : [], c => c?.width);
  const safeChecks = screens.flatMap(screen => widths.flatMap(width => themes.map(theme => {
    const matches = byWidth.get(width)?.filter(c => c.screen === screen && c.theme === theme);
    const raw = matches?.length === 1 ? matches[0] : null;
    const sections = projectSections(screen, raw?.sections);
    return { screen, width, theme, sections, ...Object.fromEntries(COUNTERS.map(k => [k, count(raw?.[k] ?? (k === 'checkErrors' && !raw ? 1 : 0))])) };
  })));
  const { version, schemaVersion } = projectHealth(health);
  const counts = Object.fromEntries(COUNTERS.map(k => [k, Math.max(count(totals[k] ?? 0), safeChecks.reduce((n, c) => n + c[k], 0))]));
  if (!version || !schemaVersion) counts.checkErrors = Math.max(1, counts.checkErrors);
  counts.failingSections = safeChecks.reduce((n, c) => n + c.sections.filter(s => !s.ok).length, 0);
  return { screens, widths, themes, actor, health: { version, schemaVersion }, permissionsValid: totals.permissionsValid === true, checks: safeChecks, counts };
}
export function serializeSummary(options, health, checks, totals) {
  return JSON.stringify(projectSummary(options, health, checks, totals), null, 2) + '\n';
}
export function assertValueFree(summary) {
  // A strict round trip also rejects extra keys, unknown state/section names,
  // error messages and strings where only a boolean/count is permitted.
  const projected = JSON.parse(serializeSummary(summary, summary.health, summary.checks, { ...summary.counts, permissionsValid: summary.permissionsValid }));
  if (!isDeepStrictEqual(summary, projected)) throw new CaptureError('summary is not the value-free allow-list projection');
}
export const passed = summary => summary?.permissionsValid === true && summary.counts?.failingSections === 0 &&
  COUNTERS.every(key => summary.counts[key] === 0) && Object.values(summary.counts).every(n => n === 0);

function logCheckError(log, step, error) {
  const classes = ['Error', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'EvalError', 'URIError', 'CaptureError'];
  const name = error instanceof CaptureError ? 'CaptureError' : classes.find(c => c === error?.name) ?? 'Error';
  // Step ids and exception classes are fixed code vocabulary. Only synthetic
  // CI may print the exception message; none of it enters summary.json.
  log(`preview-capture: step=${step} exception=${name}${process.env.CI === 'true' ? ` message=${JSON.stringify(error?.message ?? 'check failed')}` : ''}`);
}

export async function restrictOrigin(browser, page, baseUrl, counts, actor = null) {
  actor = tunnelActor(baseUrl, actor);
  const origin = new URL(baseUrl).origin;
  const pending = new Set();
  const listener = m => {
    if (m.method !== 'Fetch.requestPaused' || !page.owns(m.sessionId)) return;
    let allowed = false;
    try { allowed = new URL(m.params.request.url).origin === origin; } catch { /* blocked */ }
    if (!allowed) counts.blockedRequests++;
    const write = actor !== null && !['GET', 'HEAD'].includes(m.params.request.method);
    if (write) counts.writeBlocked++;
    const blocked = !allowed || write;
    const task = (async () => {
      try {
        await browser.send(blocked ? 'Fetch.failRequest' : 'Fetch.continueRequest', {
          requestId: m.params.requestId, ...(blocked ? { errorReason: 'BlockedByClient' } : {}),
        }, m.sessionId);
      } catch { counts.interceptionErrors++; }
    })();
    pending.add(task);
    task.finally(() => pending.delete(task));
  };
  browser.on(listener);
  const dispose = () => browser.off(listener);
  // A continuation can pause another request while the first batch drains.
  const drain = async () => { while (pending.size) await Promise.all(pending); };
  try { await page.setFetch([{ urlPattern: '*', requestStage: 'Request' }], { strict: true }); }
  catch (error) { dispose(); await drain(); throw error; }
  return { drain, dispose };
}

async function readHealth(page, baseUrl) {
  return page.evaluate(`(async () => {
    const access = await fetch(${JSON.stringify(new URL('state.json', baseUrl).href)}, { redirect: 'error', cache: 'no-store' });
    if (!access.ok) throw new Error('protected board read unavailable');
    await access.body?.cancel();
    const response = await fetch(${JSON.stringify(new URL('healthz', baseUrl).href)}, { redirect: 'error', cache: 'no-store' });
    if (!response.ok) throw new Error('health unavailable');
    const h = await response.json();
    let resultsNotReceived = false;
    if (h.feeds?.results?.state === 'not reported' && h.feeds?.results?.reason === 'feed_not_received') {
      const results = await fetch(${JSON.stringify(new URL('results.json', baseUrl).href)}, { redirect: 'error', cache: 'no-store' });
      if (results.status === 503) resultsNotReceived = (await results.json()).reason === 'feed_not_received';
      else await results.body?.cancel();
    }
    return { version: h.version, schemaVersion: h.schemaVersion,
      resultsNotReceived };
  })()`);
}

export async function capture(options, { launchBrowser = launch, log = console.log } = {}) {
  // Validation and filename preflight precede even the browser profile write.
  const actor = tunnelActor(options.baseUrl, options.actor);
  const matrix = checkedMatrix(options);
  const output = privateOutput(options.out, namesFor(matrix));
  const oldMask = process.umask(0o077);
  const counts = Object.fromEntries(COUNTERS.map(k => [k, 0]));
  const checks = [];
  let browser, page, restriction, onError, health;
  let step = 'launch';
  try {
    browser = await launchBrowser({ profileParent: output.dir, commandTimeout: 20000 });
    step = 'downloads';
    await browser.send('Browser.setDownloadBehavior', { behavior: 'deny' });
    step = 'open-page';
    // openPage installs these headers on the page and on dedicated/nested
    // workers before resuming them. Fetch stays on their owning page/frame.
    page = await openPage(browser, actor ? { headers: { 'x-auth-request-user': actor } } : undefined);
    // Synthetic CI can use the functional gates' readiness polling, two-frame
    // settles and fast lossless PNG encoder. Keep private captures unchanged.
    if (process.env.CI === 'true') functionalWaits(page);
    onError = m => {
      if (!page.owns(m.sessionId)) return;
      if (m.method === 'Runtime.exceptionThrown') counts.pageErrors++;
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') counts.consoleErrors++;
    };
    browser.on(onError);
    step = 'restrict-origin';
    restriction = await restrictOrigin(browser, page, options.baseUrl, counts, actor);
    const frozen = process.env.CI === 'true' && process.env.JOED_PREVIEW_FROZEN_BOARD === '1';
    let loaded = false;
    for (const { screen, width, theme, reuse } of previewCases(matrix, frozen)) {
      const before = { ...counts };
      const check = { screen, width, theme, sections: [] };
      try {
        step = 'output-permissions';
        output.verify();
        const viewport = viewportFor(width);
        step = 'configure';
        // Even a frozen page can lose its touch pointer after a clipped PNG.
        await configure(page, viewport, theme);
        if (!reuse || !loaded) {
          step = 'load';
          await load(page, options.baseUrl, screen === 'positions' ? 'desk' : screen, { direct: frozen });
          loaded = true;
        } else {
          // As on a fresh load, clear hover and anchor displayed ages to
          // this fixture's clock before navigating and reading sections.
          step = 'refresh';
          await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
          await page.evaluate("window.__joedesk.refresh('state')");
          await waitFor(page, "document.documentElement.dataset.ready === '1' && document.readyState === 'complete'");
          await page.evaluate('document.fonts.ready.then(() => true)');
        }
        step = 'health';
        health = await readHealth(page, options.baseUrl);
        let lastRoute;
        for (const [route, selection] of routesFor.get(screen)) {
          step = `${route}-navigate`;
          await go(page, route);
          lastRoute = route;
          step = `${route}-sections`;
          const sections = await page.evaluate(`(${inspectSections.toString()})(${JSON.stringify(selection)}, ${health.resultsNotReceived === true}, document)`);
          check.sections.push(...sections);
        }
        step = 'capture-navigate';
        const target = screen === 'positions' ? 'desk' : screen;
        // The last inspected route is already painted on the frozen board.
        // Always navigate back from System and History for the parent PNG.
        if (!frozen || lastRoute !== target) await go(page, target);
        else {
          const correct = await page.evaluate(`(() => {
            const { screen, query } = window.__joedesk.route();
            const route = screen === 'results' && new URLSearchParams(query).get('view') === 'curve' ? 'history' : screen;
            return route === ${JSON.stringify(target)};
          })()`);
          if (!correct) throw new CaptureError('unexpected capture route');
        }
        if (screen === 'positions') await setDeskDisclosures(page, true);
        // On the frozen board go() and any disclosure changes already waited
        // for paint. The section and route reads don't change the layout.
        if (!frozen) {
          step = 'settle';
          await settle(page);
        }
        step = 'screenshot';
        const bytes = await screenshot(page, viewport, undefined, screen === 'positions' ? { selector: '#positions' } : {});
        if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new CaptureError('invalid PNG');
        step = 'write-png';
        output.write(`${screen}-${width}-${theme}.png`, bytes);
      } catch (error) {
        loaded = false;
        if (error instanceof CaptureError && error.exitCode === 2) throw error;
        counts.checkErrors++;
        logCheckError(log, step, error);
      }
      step = 'drain-requests';
      await restriction.drain();
      for (const k of COUNTERS) check[k] = counts[k] - before[k];
      // Log the same allow-list projection without serializing a throwaway
      // summary for each screenshot. Only the last health is in summary.json,
      // so retain failures from earlier responses on their own checks.
      const { version, schemaVersion } = projectHealth(health);
      if (!check.checkErrors && (!version || !schemaVersion)) {
        counts.checkErrors++;
        check.checkErrors++;
        logCheckError(log, 'health', new CaptureError('invalid health metadata'));
      }
      checks.push(check);
      for (const section of projectSections(screen, check.sections)) log(`${screen} ${width} ${theme} ${section.id}: ${section.ok ? 'ok' : 'failed'}`);
      log(`${screen} ${width} ${theme}: pageErrors=${check.pageErrors} consoleErrors=${check.consoleErrors} blockedRequests=${check.blockedRequests} checkErrors=${check.checkErrors}`);
    }
  } catch (error) {
    if (error instanceof CaptureError && error.exitCode === 2) throw error;
    counts.checkErrors++;
    logCheckError(log, step, error);
  } finally {
    try {
      try { await browser?.close(); } catch { counts.checkErrors++; }
      if (restriction) { await restriction.drain(); restriction.dispose(); }
      if (onError) browser.off(onError);
      counts.interceptionErrors += page?.routing.errors ?? 0;
    } finally { process.umask(oldMask); }
  }
  output.verify();
  const summary = projectSummary({ ...matrix, actor }, health, checks, { ...counts, permissionsValid: true });
  output.write('summary.json', JSON.stringify(summary, null, 2) + '\n');
  log(`preview-capture: ${passed(summary) ? 'ok' : 'failed'}`);
  return passed(summary) ? 0 : 1;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = await capture(parseArgs(process.argv.slice(2))); }
  catch (error) {
    // Never print CDP exceptions, page values, request URLs or filesystem errors.
    console.error(`preview-capture: ${error instanceof CaptureError ? error.message : 'capture failed'}`);
    process.exitCode = error instanceof CaptureError ? error.exitCode : 1;
  }
}
