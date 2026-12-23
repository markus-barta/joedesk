// A small Chrome DevTools Protocol client over --remote-debugging-pipe. No
// dependencies. Each runner owns a browser and its page.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { scratch, discard } from './scratch.mjs';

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

export async function launch({ hostRules = '', profileParent, commandTimeout = 0 } = {}) {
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
  let partial = '', id = 0;
  const pending = new Map(), listeners = new Set();
  let stopped;
  const takePending = id => {
    const command = pending.get(id);
    if (command) {
      pending.delete(id);
      if (command.timer) clearTimeout(command.timer);
    }
    return command;
  };
  const stop = reason => {
    if (stopped) return;
    stopped = reason;
    partial = '';
    for (const id of pending.keys()) takePending(id).reject(new Error(reason));
  };
  const disconnected = () => stop('Browser disconnected');
  proc.on('error', disconnected);
  proc.on('exit', disconnected);
  input.on('error', disconnected).on('close', disconnected);
  output.on('error', disconnected).on('end', disconnected).on('close', disconnected);
  // Decode split UTF-8 characters across reads. Search only the new chunk:
  // rescanning the entire retained body or PNG on every read is quadratic.
  output.setEncoding('utf8').on('data', chunk => {
    if (stopped) return;
    let start = 0, end;
    while ((end = chunk.indexOf('\0', start)) >= 0) {
      // A damaged frame must reject pending calls, not throw out of the
      // stream listener and bypass the runner's browser/profile cleanup.
      let message;
      try { message = JSON.parse(partial + chunk.slice(start, end)); }
      catch { return stop('Invalid browser pipe message'); }
      partial = '';
      start = end + 1;
      if (message?.id !== undefined) {
        if (!Number.isSafeInteger(message.id) || message.id <= 0) return stop('Invalid browser pipe message');
        const command = takePending(message.id);
        if (!command) continue; // late reply to a timed-out command
        if (message.error) command.reject(new Error(`${command.method}: ${message.error.message}`));
        else command.resolve(message.result);
      } else {
        if (typeof message?.method !== 'string') return stop('Invalid browser pipe message');
        for (const fn of listeners) fn(message);
      }
    }
    partial += chunk.slice(start);
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (stopped) { reject(new Error(stopped)); return; }
    const n = ++id;
    const timer = commandTimeout ? setTimeout(() => {
      pending.delete(n);
      reject(new Error('Browser command timed out'));
    }, commandTimeout) : null;
    pending.set(n, { resolve, reject, method, timer });
    try { input.write(JSON.stringify({ id: n, method, params, sessionId }) + '\0'); }
    catch (error) { takePending(n); reject(error); }
  });
  let closing;
  return {
    send, on: fn => listeners.add(fn), off: fn => listeners.delete(fn),
    close() {
      return closing ??= closeBrowserProcess(proc, () => send('Browser.close')).then(cleanup)
        .catch(error => { closing = undefined; throw error; });
    },
  };
}

export async function openPage(browser, { headers = {}, timeZone = process.env.TZ } = {}) {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  let sessionId;
  const s = (method, params) => browser.send(method, params, sessionId);
  const page = { headers };
  const errors = [], requests = [], workerTimeZones = [], leavePrompts = [];
  const autoAttach = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
  // Workers are their own targets: give them the same request headers and
  // the same request routing before they run.
  const children = new Set(), workers = new Set();
  const enableNetwork = async target => {
    await browser.send('Network.enable', {}, target);
    if (Object.keys(page.headers).length) await browser.send('Network.setExtraHTTPHeaders', { headers: page.headers }, target);
  };
  let fetchPatterns = null;
  let strictFetch = false;
  const routing = { errors: 0 };
  const attachChild = async ({ sessionId: child, targetInfo }) => {
    children.add(child);
    const worker = targetInfo.type === 'worker';
    if (worker) workers.add(child);
    let runtimeEnabled = false;
    try {
      await enableNetwork(child);
      // Dedicated workers have no Fetch domain. Their requests pause on the
      // owning page/frame's Fetch session, including requests of nested workers.
      // Sending Fetch.enable to the worker used to strand it before resume,
      // so the board never settled and every preview load timed out.
      if (fetchPatterns && !worker) await browser.send('Fetch.enable', { patterns: fetchPatterns }, child);
      if (strictFetch) {
        await browser.send('Runtime.enable', {}, child);
        runtimeEnabled = true;
        await browser.send('Target.setAutoAttach', autoAttach, child);
      }
    } catch {
      if (strictFetch) {
        routing.errors++;
        // Never run a target whose request interception could not be installed.
        await browser.send('Target.closeTarget', { targetId: targetInfo.targetId }).catch(() => {});
        return;
      }
    }
    await browser.send('Runtime.runIfWaitingForDebugger', {}, child).catch(() => {});
    if (timeZone && worker) {
      try {
        if (!runtimeEnabled) await browser.send('Runtime.enable', {}, child);
        const result = await browser.send('Runtime.evaluate', {
          expression: 'Intl.DateTimeFormat().resolvedOptions().timeZone', returnByValue: true,
        }, child);
        workerTimeZones.push(result.result.value);
      } catch { workerTimeZones.push(null); }
    }
  };
  // Only an attached child needs asynchronous handling. Most pipe events
  // are synchronous notifications about the page and its network traffic.
  const onMessage = m => {
    if (m.method === 'Target.detachedFromTarget') {
      if (m.params.sessionId === sessionId) browser.off(onMessage);
      if (m.sessionId === sessionId || children.has(m.sessionId)) {
        children.delete(m.params.sessionId); workers.delete(m.params.sessionId);
      }
    }
    if (m.method === 'Target.attachedToTarget' && (m.sessionId === sessionId || (strictFetch && children.has(m.sessionId)))) {
      return attachChild(m.params);
    }
    if (m.method === 'Network.requestWillBeSent' && m.sessionId) {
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
    ({ sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true }));
    browser.on(onMessage);
    // Pipeline independent commands on the blank page. Keep network setup
    // ahead of headers and finish all overrides before attaching workers.
    const setup = [s('Page.enable'), s('Runtime.enable'), enableNetwork(sessionId)];
    // macOS Chrome can use the OS zone despite TZ. Workers inherit this override.
    if (timeZone) setup.push(s('Emulation.setTimezoneOverride', { timezoneId: timeZone }));
    await Promise.all(setup);
    await s('Target.setAutoAttach', autoAttach);
  } catch (error) {
    browser.off(onMessage);
    await browser.send('Target.closeTarget', { targetId }).catch(() => {});
    throw error;
  }
  const evaluate = async (expression, { awaitPromise = true } = {}) => {
    const r = await s('Runtime.evaluate', { expression, returnByValue: true, awaitPromise, userGesture: true });
    if (r.exceptionDetails) throw new Error(`evaluate: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };
  const setHeaders = async next => { page.headers = next; await s('Network.setExtraHTTPHeaders', { headers: next }); };
  // Pause matching requests of the page and of every worker it starts.
  const setFetch = async (patterns, { strict = false } = {}) => {
    fetchPatterns = patterns;
    strictFetch = strict;
    for (const target of [sessionId, ...children]) {
      if (workers.has(target)) continue;
      try { await browser.send(patterns ? 'Fetch.enable' : 'Fetch.disable', patterns ? { patterns } : {}, target); }
      catch (error) {
        if (strict) { routing.errors++; throw error; }
        /* the worker has gone */
      }
    }
  };
  const owns = id => id === sessionId || children.has(id);
  return { s, evaluate, errors, requests, leavePrompts, workerTimeZones, targetId, setHeaders, setFetch, owns, routing };
}
