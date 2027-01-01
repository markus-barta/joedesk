// A small Chrome DevTools Protocol client over --remote-debugging-pipe. No
// dependencies. Each runner owns a browser and its page.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { scratch, discard } from './scratch.mjs';
import { runBoth, withCleanup } from './shots.mjs';

export function findBrowser() {
  if (process.env.BROWSER_PATH) return process.env.BROWSER_PATH;
  for (const cache of [join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')]) {
    if (!existsSync(cache)) continue;
    const shells = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().reverse();
    for (const dir of shells) {
      for (const sub of ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell-mac-x64', 'chrome-headless-shell-linux64', 'chrome-linux']) {
        for (const bin of ['chrome-headless-shell', 'headless_shell']) {
          const candidate = join(cache, dir, sub, bin);
          if (existsSync(candidate)) return candidate;
        }
      }
    }
  }
  for (const candidate of ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('No Chrome found; set BROWSER_PATH');
}

export async function closeBrowserProcess(proc, requestClose, timeout = 3000) {
  const hasExited = () => proc.exitCode !== null || proc.signalCode !== null;
  if (hasExited()) return;
  let onExit;
  const exited = new Promise(resolve => { onExit = () => resolve(true); proc.once('exit', onExit); });
  const waitForExit = async () => {
    let timer;
    try {
      return await Promise.race([exited, new Promise(resolve => { timer = setTimeout(() => resolve(false), timeout); })]);
    } finally { clearTimeout(timer); }
  };
  try {
    // A CDP acknowledgement (or a disconnected pipe) is not process exit.
    // Keep the exit listener installed before asking Chrome to close.
    Promise.resolve().then(requestClose).catch(() => { /* pipe may close with Chrome */ });
    if (await waitForExit()) return;
    if (!hasExited()) proc.kill('SIGTERM');
    if (await waitForExit()) return;
    if (!hasExited()) proc.kill('SIGKILL');
    if (!await waitForExit()) throw new Error('Browser did not exit; profile retained');
  } finally { proc.off('exit', onExit); }
}

// An ancestor can detach without a separate notification for each nested
// worker. Attachments arrive parent first, so one pass covers the subtree.
function detach(parents, sessionId) {
  const gone = new Set([sessionId]);
  parents.delete(sessionId);
  for (const [child, parent] of parents) {
    if (gone.has(parent)) { gone.add(child); parents.delete(child); }
  }
  return gone;
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonemptyString = value => typeof value === 'string' && value.length > 0;

// send() accepts arbitrary input. Only fixed protocol names may appear in
// timeout diagnostics, even if a caller supplies a plausible-looking method.
const knownMethods = new Set([
  'Accessibility.getFullAXTree', 'Accessibility.getPartialAXTree', 'Browser.close', 'Browser.getVersion', 'Browser.setDownloadBehavior',
  'CSS.enable', 'CSS.getPlatformFontsForNode', 'DOM.enable', 'DOM.getDocument', 'DOM.querySelector',
  'Emulation.setDeviceMetricsOverride', 'Emulation.setEmulatedMedia', 'Emulation.setFocusEmulationEnabled',
  'Emulation.setLocaleOverride', 'Emulation.setTimezoneOverride', 'Emulation.setTouchEmulationEnabled',
  'Fetch.continueRequest', 'Fetch.disable', 'Fetch.enable', 'Fetch.failRequest', 'Fetch.fulfillRequest', 'Fetch.getResponseBody',
  'Input.dispatchKeyEvent', 'Input.dispatchMouseEvent', 'Input.dispatchTouchEvent', 'Input.insertText', 'Input.synthesizePinchGesture',
  'Network.enable', 'Network.setExtraHTTPHeaders', 'Page.addScriptToEvaluateOnNewDocument', 'Page.captureScreenshot',
  'Page.enable', 'Page.handleJavaScriptDialog', 'Page.navigate', 'Page.reload', 'Page.removeScriptToEvaluateOnNewDocument', 'Page.resetNavigationHistory',
  'Runtime.awaitPromise', 'Runtime.enable', 'Runtime.evaluate', 'Runtime.releaseObjectGroup', 'Runtime.runIfWaitingForDebugger',
  'Target.attachToTarget', 'Target.closeTarget', 'Target.createBrowserContext', 'Target.createTarget', 'Target.disposeBrowserContext', 'Target.setAutoAttach',
]);

function validReply({ method, sessionId, result, error }, command) {
  if (method !== undefined || (sessionId !== undefined && sessionId !== command.sessionId)) return false;
  return error === undefined ? isObject(result) : result === undefined && nonemptyString(error?.message);
}

// Reject broken audit events before any listener observes them. Other CDP
// notifications can legitimately omit params altogether.
function validEvent({ method, params, result, error }) {
  if (!nonemptyString(method) || result !== undefined || error !== undefined || (params !== undefined && !isObject(params))) return false;
  switch (method) {
    case 'Target.attachedToTarget':
      return nonemptyString(params?.sessionId) && nonemptyString(params.targetInfo?.targetId) && nonemptyString(params.targetInfo.type);
    case 'Target.detachedFromTarget': return nonemptyString(params?.sessionId);
    case 'Network.requestWillBeSent':
    case 'Fetch.requestPaused':
      return nonemptyString(params?.request?.url) && nonemptyString(params.request.method) && (method !== 'Fetch.requestPaused' || nonemptyString(params.requestId));
    case 'Runtime.consoleAPICalled': return nonemptyString(params?.type) && Array.isArray(params.args) && params.args.every(isObject);
    case 'Runtime.exceptionThrown': return isObject(params?.exceptionDetails);
    case 'Page.javascriptDialogOpening': return nonemptyString(params?.type);
    default: return true;
  }
}

export async function launch({ hostRules = '', profileParent, commandTimeout = 0 } = {}) {
  if (!Number.isInteger(commandTimeout) || commandTimeout < 0 || commandTimeout > 0x7fffffff) {
    throw new RangeError('Invalid browser command timeout');
  }
  const executable = findBrowser();
  const profile = scratch('joed-p3-browser-', profileParent);
  const cleanup = () => discard(profile, 'browser profile', { strict: Boolean(profileParent) });
  const args = ['--headless=new', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    // openPage creates the only tab we need. Skip Chrome's new-tab page
    // and built-in extension background pages, including their workers.
    '--no-startup-window', '--disable-component-extensions-with-background-pages',
    '--disable-background-networking', '--disable-extensions', '--disable-sync', '--mute-audio', '--hide-scrollbars',
    '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--js-flags=--max-old-space-size=256',
    '--font-render-hinting=none', `--user-data-dir=${profile}`,
    // The pointer is the test's, not the host's. Chrome asks the OS for a
    // mouse: a Mac always has one, a Linux runner has none, so there
    // (hover: hover) never matched (the Linux CI run of c942831). Every
    // document starts with a fine, hovering pointer; touch emulation
    // (configure) makes it coarse and hover-less for the phone cases.
    // Emulation.setEmulatedMedia ignores hover and pointer.
    '--blink-settings=primaryPointerType=4,availablePointerTypes=4,primaryHoverType=2,availableHoverTypes=2'];
  if (hostRules) args.push(`--host-resolver-rules=${hostRules}`);
  let proc;
  try {
    proc = spawn(executable, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    // The pipe can queue commands as soon as the process has spawned.
    await once(proc, 'spawn');
  } catch (error) {
    await cleanup();
    throw error;
  }
  const input = proc.stdio[3], output = proc.stdio[4];
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let partial = null, id = 0;
  const pending = new Map(), listeners = new Set(), parents = new Map();
  let stopped;
  const takePending = (id, command = pending.get(id)) => {
    if (command) {
      pending.delete(id);
      if (command.timer) clearTimeout(command.timer);
    }
    return command;
  };
  const stop = (reason, cause) => {
    if (stopped) return;
    stopped = new Error(reason, { cause });
    partial = null;
    listeners.clear();
    parents.clear();
    for (const id of pending.keys()) takePending(id).reject(stopped);
  };
  const invalid = () => stop('Invalid browser pipe message');
  const disconnected = () => partial === null ? stop('Browser disconnected') : invalid();
  const listenerFailed = cause => stop('Browser event handler failed', cause);
  proc.on('error', disconnected);
  proc.on('exit', disconnected);
  input.on('error', disconnected).on('close', disconnected);
  output.on('error', disconnected).on('end', disconnected).on('close', disconnected);
  // Scan only new bytes. Stream split UTF-8 characters, but flush the
  // decoder at each NUL so invalid bytes cannot turn into replacement text.
  output.on('data', chunk => {
    if (stopped) return;
    let start = 0, end;
    while ((end = chunk.indexOf(0, start)) >= 0) {
      // A damaged frame must reject pending calls, not throw out of the
      // stream listener and bypass the runner's browser/profile cleanup.
      let message;
      try { message = JSON.parse((partial ?? '') + decoder.decode(chunk.subarray(start, end))); }
      catch { return invalid(); }
      partial = null;
      start = end + 1;
      if (!isObject(message) || (message.sessionId !== undefined && !nonemptyString(message.sessionId))) return invalid();
      if (message.id !== undefined) {
        if (!Number.isSafeInteger(message.id) || message.id <= 0 || message.id > id) return invalid();
        const command = pending.get(message.id);
        if (!command) continue; // late reply after timeout or detach
        // Validate before taking the command so stop() rejects it too.
        if (!validReply(message, command)) return invalid();
        takePending(message.id, command);
        if (message.error) command.reject(new Error(`${command.method}: ${message.error.message}`));
        else if (command.method === 'Target.createTarget' && !nonemptyString(message.result.targetId)) command.reject(new Error('Missing browser target'));
        else if (command.method === 'Target.attachToTarget' && !nonemptyString(message.result.sessionId)) command.reject(new Error('Missing browser session'));
        else command.resolve(message.result);
      } else {
        if (!validEvent(message)) return invalid();
        if (message.method === 'Target.attachedToTarget' || message.method === 'Target.detachedFromTarget') {
          const session = message.params.sessionId;
          if (message.method === 'Target.attachedToTarget') {
            parents.set(session, message.sessionId);
          } else {
            // Most gates have no command timeout. Chrome need not reply to
            // a command on a destroyed session, even while the pipe stays up.
            const gone = detach(parents, session);
            for (const [id, command] of pending) {
              if (gone.has(command.sessionId)) takePending(id).reject(new Error(`${command.method}: browser session detached`));
            }
          }
        }
        try {
          for (const fn of listeners) {
            const handling = fn(message);
            if (handling instanceof Promise) handling.catch(listenerFailed);
          }
        } catch (error) { return listenerFailed(error); }
      }
    }
    if (start < chunk.length) {
      try { partial = (partial ?? '') + decoder.decode(chunk.subarray(start), { stream: true }); }
      catch { invalid(); }
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (stopped) { reject(stopped); return; }
    const n = ++id;
    const started = commandTimeout && performance.now();
    const timer = commandTimeout ? setTimeout(() => {
      pending.delete(n);
      // waitFor treats this exact message as terminal. Keep details in the cause.
      reject(new Error('Browser command timed out', {
        cause: { method: knownMethods.has(method) ? method : 'unknown', elapsedMs: Math.round(performance.now() - started) },
      }));
    }, commandTimeout) : null;
    pending.set(n, { resolve, reject, method, timer, sessionId });
    try { input.write(JSON.stringify({ id: n, method, params, sessionId }) + '\0'); }
    catch (error) { takePending(n); reject(error); }
  });
  // A damaged read pipe may still have a working write end. Give Chrome
  // the chance to exit immediately without registering an unanswerable call.
  const requestClose = () => {
    if (!stopped) return send('Browser.close');
    if (input.writable) input.write(JSON.stringify({ id: ++id, method: 'Browser.close', params: {} }) + '\0');
  };
  let closing;
  return {
    send, on: fn => listeners.add(fn), off: fn => listeners.delete(fn),
    close() {
      return closing ??= closeBrowserProcess(proc, requestClose).then(cleanup)
        .catch(error => { closing = undefined; throw error; });
    },
  };
}

const transientEvaluations = new Set([
  'Runtime.evaluate: Promise was collected',
  'Runtime.evaluate: Inspected target navigated or closed',
  'Runtime.evaluate: Execution context was destroyed',
  'Runtime.evaluate: Execution context was destroyed.',
  'Runtime.evaluate: Cannot find context with specified id',
  'Runtime.evaluate: Cannot find default execution context',
]);

// These hooks return a promise and can start requests and schedule renders.
// Losing the result must never cause a second refresh, even on navigation.
const refreshCall = /^window\.__joedesk\.refresh(?:Account)?\((?:(['"])[a-z]+\1)?\)$/;

function evaluationResult(reply, cause) {
  // Page exceptions (including rejected promises) are never retried.
  const details = reply.exceptionDetails;
  if (details) throw new Error(`evaluate: ${details.exception?.description ?? details.text}`, { cause });
  return reply.result;
}

// Chrome can reject the DOM read on a retry across navigation. Match the
// entire waitFor wrapper and only the three signed-out generation predicates.
const generationWait = new RegExp(
  String.raw`^Boolean\(globalThis\.document\?\.readyState !== 'loading' && \(window\.__pageGeneration > (0|[1-9]\d{0,15})` +
  String.raw` && document\.documentElement\.dataset\.ready === '1'` +
  String.raw`(?: && !?document\.getElementById\('app'\)\.hasAttribute\('data-last-known'\))?\)\)$`);

// reloadSignedOut in board-run.mjs schedules the click separately. Match
// only its full waitFor read, including the parser and old-document checks.
const p3ReloadWait = `Boolean(globalThis.document?.readyState !== 'loading' && (` +
  `!window.__p3Reloading && performance.getEntriesByType('navigation')[0]?.type === 'reload' &&
    document.documentElement.dataset.ready === '1' && typeof window.__joedesk?.refresh === 'function' &&
    !document.getElementById('signedOutBanner').hidden))`;

// Chrome's side-effect check rejects even registering a frame callback.
// Only exempt complete action-free waits.
// A settle() with an action may have clicked a control before losing its reply.
function isPageWait(expression) {
  const generation = generationWait.exec(expression);
  if (generation) return Number.isSafeInteger(Number(generation[1]));
  if (expression === p3ReloadWait) return true;
  if (expression === 'document.fonts.ready.then(() => true)') return true;
  if (/^new Promise\(done => setTimeout\(done, \d+\)\)$/.test(expression)) return true;
  if (expression === `(async () => {
    ;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  })()`) return true;
  const resize = /^\(async \(\) => \{ if \(globalThis\.innerHeight !== \d+ \|\| innerWidth !== \d+ \|\| devicePixelRatio !== 1\) return false; /.exec(expression);
  for (const ms of [0, 30]) {
    const paint = `new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, ${ms}))))`;
    if (expression === paint || expression === `(async () => { await document.fonts.ready; await ${paint}; })()`) return true;
    if (resize && (expression === `${resize[0]}; await ${paint}; })()` ||
        expression === `${resize[0]}await document.fonts.ready; await ${paint}; })()`)) return true;
  }
  return false;
}

export async function openPage(browser, { headers = {}, timeZone = process.env.TZ } = {}) {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  let sessionId, detached = false;
  const page = { headers };
  const errors = [], requests = [], workerTimeZones = [], leavePrompts = [];
  const autoAttach = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
  // Workers are their own targets: give them the same request headers and
  // the same request routing before they run.
  const children = new Map(), workers = new Set();
  const owns = id => !detached && (id === sessionId || children.has(id));
  const send = (method, params, target = sessionId) => owns(target) ? browser.send(method, params, target)
    : Promise.reject(new Error(`${method}: browser session detached`));
  const s = (method, params) => send(method, params);
  const enableNetwork = async target => {
    await send('Network.enable', {}, target);
    if (Object.keys(page.headers).length) await send('Network.setExtraHTTPHeaders', { headers: page.headers }, target);
  };
  let fetchPatterns = null;
  let strictFetch = false;
  const routing = { errors: 0 };
  const monitorChild = child => runBoth(
    () => send('Runtime.enable', {}, child),
    () => send('Target.setAutoAttach', autoAttach, child));
  const attachChild = async ({ sessionId: child, targetInfo }, parent) => {
    children.set(child, parent);
    const worker = targetInfo.type === 'worker';
    if (worker) workers.add(child);
    let strict = strictFetch;
    try {
      if (strict && worker) {
        // Dedicated workers pause fetches on their owning page/frame. Start
        // monitoring alongside their own Network audit and headers, draining
        // both branches before either resuming or closing the paused worker.
        await runBoth(() => enableNetwork(child), () => monitorChild(child));
      } else {
        await enableNetwork(child);
        // Frames need their own Fetch protection before attaching descendants.
        if (fetchPatterns && !worker) await send('Fetch.enable', { patterns: fetchPatterns }, child);
        strict ||= strictFetch;
        if (strict) await monitorChild(child);
      }
    } catch {
      if (strict || strictFetch) {
        routing.errors++;
        // Never run a target whose request interception could not be installed.
        await browser.send('Target.closeTarget', { targetId: targetInfo.targetId }).catch(() => {});
        return;
      }
    }
    const resumed = send('Runtime.runIfWaitingForDebugger', {}, child).catch(() => {});
    if (timeZone && worker) {
      try {
        if (strict) await resumed;
        else await Promise.all([resumed, send('Runtime.enable', {}, child)]);
        const result = await send('Runtime.evaluate', {
          expression: 'Intl.DateTimeFormat().resolvedOptions().timeZone', returnByValue: true,
        }, child);
        workerTimeZones.push(result.result.value);
      } catch { workerTimeZones.push(null); }
    } else await resumed;
  };
  // The attach reply and a detach event can share a pipe read. Record
  // early detaches until the awaited reply tells us which session is ours.
  const earlyDetaches = new Set();
  // Only an attached child needs asynchronous handling. Most pipe events
  // are synchronous notifications about the page and its network traffic.
  const onMessage = m => {
    if (!sessionId) {
      if (m.method === 'Target.detachedFromTarget') earlyDetaches.add(m.params.sessionId);
      return;
    }
    if (m.method === 'Target.detachedFromTarget') {
      if (m.params.sessionId === sessionId) {
        detached = true;
        browser.off(onMessage);
        children.clear();
        workers.clear();
      } else if (children.has(m.params.sessionId)) {
        for (const child of detach(children, m.params.sessionId)) workers.delete(child);
      }
      return;
    }
    if (m.method === 'Target.attachedToTarget' && (m.sessionId === sessionId || (strictFetch && children.has(m.sessionId)))) {
      return attachChild(m.params, m.sessionId);
    }
    // Isolated pages share a browser and its notification stream. Record
    // each request once on the page that enabled its session.
    if (m.method === 'Network.requestWillBeSent' && owns(m.sessionId)) {
      const { url, method, postData } = m.params.request;
      requests.push(m.sessionId === sessionId ? { url, method, postData } : { url, method, postData, worker: true });
      return;
    }
    if (m.sessionId !== sessionId) return;
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' '));
    // An unsaved Settings draft blocks navigation until we answer.
    if (m.method === 'Page.javascriptDialogOpening' && m.params.type === 'beforeunload') {
      leavePrompts.push(m.params.url);
      s('Page.handleJavaScriptDialog', { accept: true }).catch(() => { /* the page has gone */ });
    }
  };
  try {
    browser.on(onMessage);
    ({ sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true }));
    if (earlyDetaches.has(sessionId)) throw new Error('Browser session detached during page setup');
    // Pipeline independent commands on the blank page. Keep network setup
    // ahead of headers and finish all overrides before attaching workers.
    const setup = [s('Page.enable'), s('Runtime.enable'), enableNetwork(sessionId)];
    // macOS Chrome can use the OS zone despite TZ. Workers inherit this override.
    if (timeZone) setup.push(s('Emulation.setTimezoneOverride', { timezoneId: timeZone }));
    await Promise.all(setup);
    await s('Target.setAutoAttach', autoAttach);
    if (detached) throw new Error('Browser session detached during page setup');
  } catch (error) {
    browser.off(onMessage);
    detached = true;
    await browser.send('Target.closeTarget', { targetId }).catch(() => {});
    throw error;
  }
  const readEvaluation = async (method, params, retrySafe) => {
    let cause;
    for (let attempt = 1; ; attempt++) {
      let r;
      try {
        r = await s(method, params);
      } catch (error) {
        const transient = method === 'Runtime.awaitPromise'
          ? error?.message === 'Runtime.awaitPromise: Promise was collected'
          : params.awaitPromise === true && transientEvaluations.has(error?.message);
        if (!transient) throw error;
        if (detached) throw new Error(`${method}: browser session detached`, { cause: error });
        if (attempt === 3) throw new Error(`${error.message} after ${attempt} attempts`, { cause: error });
        // A lost promise says nothing about which actions already ran.
        // Ask V8 to reject a replay that could mutate the page. send()
        // rechecks session ownership after the short navigation backoff.
        cause = error;
        if (attempt === 1 && method === 'Runtime.evaluate' && retrySafe !== true && !isPageWait(params.expression)) {
          params = { ...params, throwOnSideEffect: true };
        }
        await new Promise(resolve => setTimeout(resolve, 10 * attempt));
        continue;
      }
      return evaluationResult(r, cause).value;
    }
  };
  let refreshId = 0;
  const evaluate = async (expression, { awaitPromise = true, retrySafe = false } = {}) => {
    if (awaitPromise === true && refreshCall.test(expression)) {
      // P3's History failure journey lost the promise of refresh() itself.
      // Retain a remote handle until Chrome delivers the result. Only the
      // await can repeat, always on that handle in the original session.
      const objectGroup = `joed-refresh-${++refreshId}`;
      return withCleanup(async () => {
        const result = evaluationResult(await s('Runtime.evaluate', {
          expression, objectGroup, returnByValue: false, awaitPromise: false, userGesture: true,
        }));
        if (result?.subtype !== 'promise' || !nonemptyString(result.objectId)) throw new Error('Missing browser refresh promise');
        return readEvaluation('Runtime.awaitPromise', { promiseObjectId: result.objectId, returnByValue: true });
      }, () => {
        // Chrome drops the session's remote objects on detach.
        if (!detached) return s('Runtime.releaseObjectGroup', { objectGroup });
      }, 'Browser refresh and handle cleanup failed');
    }
    return readEvaluation('Runtime.evaluate', { expression, returnByValue: true, awaitPromise, userGesture: true }, retrySafe);
  };
  const setHeaders = async next => { page.headers = next; await s('Network.setExtraHTTPHeaders', { headers: next }); };
  // Pause matching requests of the page and of every worker it starts.
  const setFetch = async (patterns, { strict = false } = {}) => {
    fetchPatterns = patterns;
    strictFetch = strict;
    const targets = [sessionId, ...children.keys()].filter(target => !workers.has(target));
    const outcomes = await Promise.allSettled(targets.map(target =>
      send(patterns ? 'Fetch.enable' : 'Fetch.disable', patterns ? { patterns } : {}, target)));
    if (strict) {
      const failures = outcomes.filter(r => r.status === 'rejected');
      routing.errors += failures.length;
      if (failures.length) throw failures[0].reason;
    }
  };
  return { s, evaluate, errors, requests, leavePrompts, workerTimeZones, targetId, setHeaders, setFetch, owns, routing };
}
