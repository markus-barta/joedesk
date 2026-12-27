import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { createLiveGateView } from '../scripts/browser/gate.mjs';
import { waitFor } from '../scripts/browser/shots.mjs';

function profileRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'joed-cdp-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [key, value] of Object.entries({ CI: 'true', BROWSER_PATH: join(root, 'missing') })) {
    const saved = process.env[key];
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
    process.env[key] = value;
  }
  return root;
}

function fakeChrome(t) {
  const input = new PassThrough(), output = new PassThrough(), commands = [];
  const proc = Object.assign(new EventEmitter(), {
    stdio: [null, null, null, input, output], exitCode: null, signalCode: null,
    exit() { this.exitCode = 0; this.emit('exit', 0); },
  });
  input.on('data', chunk => {
    assert.equal(chunk.at(-1), 0);
    commands.push(JSON.parse(chunk.subarray(0, -1)));
  });
  t.mock.method(childProcess, 'spawn', (_, args, { stdio }) => {
    assert.ok(args.includes('--remote-debugging-pipe') && args.includes('--no-startup-window'));
    assert.ok(args.includes('--disable-component-extensions-with-background-pages'));
    assert.deepEqual(stdio.slice(3), ['pipe', 'pipe']);
    queueMicrotask(() => proc.emit('spawn'));
    return proc;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return { proc, input, output, commands };
}

const frame = message => JSON.stringify(message) + '\0';
const attached = (parent, id, type = 'worker') => ({ method: 'Target.attachedToTarget', sessionId: parent,
  params: { sessionId: id, targetInfo: { type, targetId: id + '-target' } } });
const detach = (parent, id) => ({ method: 'Target.detachedFromTarget', sessionId: parent, params: { sessionId: id } });
const turn = () => new Promise(resolve => setImmediate(resolve));

async function strictPipe(t) {
  const root = profileRoot(t), { proc, input, output, commands } = fakeChrome(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const browser = await launch({ profileParent: root, commandTimeout: 30000 });
  const setup = () => {
    const { method, id } = commands.at(-1);
    const result = method === 'Target.createTarget' ? { targetId: 'target' }
      : method === 'Target.attachToTarget' ? { sessionId: 'page' } : {};
    output.write(frame({ id, result }));
  };
  input.on('data', setup);
  const page = await openPage(browser, { headers: { actor: 'fixture' }, timeZone: 'UTC' });
  await page.setFetch([{ urlPattern: '*' }], { strict: true });
  input.off('data', setup);
  commands.length = 0;
  return { browser, page, commands, output, async close() {
    proc.exit();
    await browser.close();
    assert.deepEqual(readdirSync(root), []);
  } };
}

test('timeouts remain terminal and identify only known commands and monotonic elapsed time', async t => {
  const { browser, page, commands, output, close } = await strictPipe(t);
  let now = 40;
  t.mock.method(performance, 'now', () => now);
  const timeout = (call, method) => assert.rejects(call, error => {
    assert.equal(error.message, 'Browser command timed out');
    assert.deepEqual(error.cause, { method, elapsedMs: 30007 });
    assert.doesNotMatch(inspect(error), /PRIVATE/);
    return true;
  });
  const data = { url: 'https://PRIVATE.invalid/', headers: { actor: 'PRIVATE' }, requestId: 'PRIVATE' };
  const checks = [
    timeout(waitFor(page, 'PRIVATE()', 60000), 'Runtime.evaluate'),
    timeout(browser.send('Fetch.fulfillRequest', data, 'PRIVATE'), 'Fetch.fulfillRequest'),
    timeout(browser.send('Runtime.PRIVATE', data, 'PRIVATE'), 'unknown'),
  ];
  now += 30007;
  t.mock.timers.tick(30000);
  await Promise.all(checks);
  assert.equal(commands.length, 3, 'no replay or new readiness poll');
  const next = page.evaluate('true');
  output.write(commands.map(({ id }) => frame({ id, result: { result: { value: id === commands.at(-1).id } } })).join(''));
  assert.equal(await next, true);
  await close();
});

test('a failed LIVE gate setup invalidates the previously settled view', async () => {
  const loads = [];
  const show = createLiveGateView({ s: assert.fail }, async viewport => {
    loads.push(viewport.name);
    if (loads.length === 2) throw Error('navigation failed');
  });
  const wide = { name: '1440', mobile: false };
  await show(wide, 'light');
  await assert.rejects(show(wide, 'dark'), /navigation failed/);
  await show({ name: '1024', mobile: false }, 'light');
  assert.deepEqual(loads, ['1440', '1440', '1024']);
});

test('a collected evaluation retries with a new pipe id, but a detach in the error frame prevents replay', async t => {
  const root = profileRoot(t), { proc, input, output, commands } = fakeChrome(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const browser = await launch({ profileParent: root, commandTimeout: 1000 });
  input.on('data', () => {
    const { method, id } = commands.at(-1);
    if (method === 'Runtime.evaluate') return;
    const result = method === 'Target.createTarget' ? { targetId: 'target' }
      : method === 'Target.attachToTarget' ? { sessionId: 'page' } : {};
    output.write(frame({ id, result }));
  });
  const page = await openPage(browser);
  const error = { code: -32000, message: 'Promise was collected' };
  const reading = page.evaluate('document.title');
  const first = commands.at(-1);
  output.write(frame({ id: first.id, error }));
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(10);
  await new Promise(resolve => setImmediate(resolve));
  const retry = commands.at(-1);
  assert.equal(retry.id, first.id + 1);
  assert.equal(retry.sessionId, 'page');
  const title = (id, value) => frame({ id, result: { result: { value } } });
  output.write(title(first.id, 'late') + title(retry.id, 'current'));
  assert.equal(await reading, 'current');

  const lost = assert.rejects(page.evaluate('document.title'), /Runtime.evaluate: browser session detached/);
  output.write(frame({ id: commands.at(-1).id, error }) + frame(detach(undefined, 'page')));
  await lost;
  t.mock.timers.tick(1000);
  assert.equal(commands.filter(c => c.method === 'Runtime.evaluate').length, 3);
  proc.exit();
  await browser.close();
});

test('detach cancels only the lost subtree, even with no timeout and late replies in the same read', async t => {
  const root = profileRoot(t), { proc, output } = fakeChrome(t);
  const browser = await launch({ profileParent: root });
  output.write(frame(attached('page', 'child')) + frame(attached('child', 'nested')) + frame(attached('page', 'sibling')));
  const lost = ['child', 'nested'].map(id => assert.rejects(browser.send('Runtime.enable', {}, id), /Runtime.enable: browser session detached/));
  const live = ['page', 'sibling', undefined].map(id => browser.send('Network.enable', {}, id));
  output.write(frame(detach('page', 'child')) + [1, 2, 3, 4, 5].map(id => frame({ id, result: { id } })).join(''));
  await Promise.all(lost);
  assert.deepEqual(await Promise.all(live), [{ id: 3 }, { id: 4 }, { id: 5 }]);
  proc.exit();
  await browser.close();
});

test('a detached subtree cannot resume on late setup replies or interfere with a sibling worker', async t => {
  const { page, commands, output, close } = await strictPipe(t);
  const methods = session => commands.filter(c => c.sessionId === session).map(c => c.method);
  const reply = (session, method, result = {}) => {
    const { id } = commands.find(c => c.sessionId === session && c.method === method);
    return frame({ id, sessionId: session, result });
  };
  const first = ['Network.enable', 'Runtime.enable', 'Target.setAutoAttach'];
  const headers = 'Network.setExtraHTTPHeaders', resume = 'Runtime.runIfWaitingForDebugger';
  output.write(frame(attached('page', 'parent')) + frame(attached('parent', 'nested')) + frame(attached('page', 'sibling')));
  for (const child of ['parent', 'nested', 'sibling']) {
    assert.equal(page.owns(child), true);
    assert.deepEqual(methods(child), first, 'all independent commands precede the first reply');
  }
  const request = { url: 'http://fixture/', method: 'POST', postData: 'fixture' };
  const event = sessionId => frame({ method: 'Network.requestWillBeSent', sessionId, params: { request } });
  output.write(event('nested') + reply('parent', 'Network.enable') + first.map(m => reply('sibling', m)).join(''));
  await turn();
  assert.deepEqual(methods('parent'), [...first, headers]);
  assert.deepEqual(methods('sibling'), [...first, headers]);
  output.write(frame(detach('page', 'parent')) + event('parent') + event('nested') + event('page') + event('sibling') +
    reply('parent', headers) + first.slice(1).map(m => reply('parent', m)).join('') +
    first.map(m => reply('nested', m)).join('') + reply('sibling', headers));
  await turn();
  assert.deepEqual(page.requests, [{ ...request, worker: true }, request, { ...request, worker: true }]);
  assert.deepEqual(['parent', 'nested', 'sibling'].map(page.owns), [false, false, true]);
  assert.deepEqual(methods('parent'), [...first, headers]);
  assert.deepEqual(methods('nested'), first);
  assert.deepEqual(methods('sibling'), [...first, headers, resume]);
  const cleanup = commands.filter(c => c.method === 'Target.closeTarget');
  assert.deepEqual(cleanup.map(c => c.params.targetId).sort(), ['nested-target', 'parent-target']);
  output.write(cleanup.map(({ id }) => frame({ id, error: { message: 'already gone' } })).join('') + reply('sibling', resume));
  await turn();
  output.write(reply('sibling', 'Runtime.evaluate', { result: { value: 'UTC' } }));
  await turn();
  assert.deepEqual(page.workerTimeZones, ['UTC']);
  assert.equal(page.routing.errors, 2);
  assert.equal(commands.some(c => c.method.startsWith('Fetch.')), false);
  await close();
});

test('pipe handles split UTF-8, multiple frames, out-of-order replies and a late timeout reply', async t => {
  const root = profileRoot(t), { proc, output, commands } = fakeChrome(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const browser = await launch({ profileParent: root, commandTimeout: 20000 });
  const events = [];
  browser.on(m => events.push(m));
  let timedOut = false;
  const timeout = assert.rejects(browser.send('Page.enable', {}, 'page'), error => {
    timedOut = true;
    return error.message === 'Browser command timed out';
  });
  const failed = assert.rejects(browser.send('Network.enable'), /Network.enable: denied/);
  const large = browser.send('Runtime.evaluate', { expression: 'text' }, 'worker');
  assert.deepEqual(commands.map(c => [c.id, c.sessionId]), [[1, 'page'], [2, undefined], [3, 'worker']]);
  const text = 'x'.repeat(256 * 1024) + '€🌐';
  const reply = Buffer.from(frame({ id: 3, result: { text } }));
  const split = reply.indexOf('🌐') + 1;
  for (let i = 0; i < split; i += 4096) output.write(reply.subarray(i, Math.min(i + 4096, split)));
  const event = { method: 'Page.loadEventFired', sessionId: 'page' };
  const rest = Buffer.from(frame(event) + frame({ id: 2, error: { message: 'denied' } }));
  output.write(Buffer.concat([reply.subarray(split), rest.subarray(0, 7)]));
  output.write(rest.subarray(7));
  assert.deepEqual(await large, { text });
  await failed;
  t.mock.timers.tick(19999);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(timedOut, false);
  t.mock.timers.tick(1);
  await timeout;
  output.write(frame({ id: 1, result: {} }));
  assert.deepEqual(events, [event]);

  const closing = browser.close();
  assert.equal(browser.close(), closing);
  await Promise.resolve();
  assert.deepEqual(commands.slice(3).map(c => c.method), ['Browser.close']);
  output.write(frame({ id: 4, result: {} }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(readdirSync(root).length, 1, 'acknowledgement is not process exit');
  proc.exit();
  await closing;
  assert.deepEqual(readdirSync(root), []);
});

test('spawn failure and a broken pipe reject promptly and release only the owned profile', async t => {
  const root = profileRoot(t);
  for (const commandTimeout of [NaN, Infinity, -1, 0.1, '500', 2 ** 31]) {
    await assert.rejects(launch({ profileParent: root, commandTimeout }), /Invalid browser command timeout/);
  }
  await assert.rejects(launch({ profileParent: root }), { code: 'ENOENT' });
  assert.deepEqual(readdirSync(root), []);
  const { proc, input } = fakeChrome(t);
  const browser = await launch({ profileParent: root });
  await assert.rejects(browser.send('Runtime.evaluate', { value: 1n }), TypeError);
  const pending = ['Page.enable', 'Network.enable'].map(method => assert.rejects(browser.send(method), /disconnected/));
  input.emit('error', new Error('broken pipe'));
  await Promise.all(pending);
  await assert.rejects(browser.send('Runtime.enable'), /disconnected/);
  assert.equal(readdirSync(root).length, 1);
  proc.exit();
  await browser.close();
  assert.deepEqual(readdirSync(root), []);
});

for (const [fault, data] of [['input closed'], ['output closed'], ['malformed JSON', '{broken\0'],
  ['invalid attachment', frame({ method: 'Target.attachedToTarget', params: { sessionId: 'child' } })],
  ['missing detached session', frame({ method: 'Target.detachedFromTarget' })],
  ['missing reply body', frame({ id: 1 })], ['null result', frame({ id: 1, result: null })],
  ['invalid error', frame({ id: 1, error: {} })], ['ambiguous reply', frame({ id: 1, result: {}, error: { message: 'bad' } })],
  ['mixed reply and event', frame({ id: 1, result: {}, method: 'Page.loadEventFired' })],
  ['wrong session', frame({ id: 1, sessionId: 'other', result: {} })],
  ['unissued id', frame({ id: 3, result: {} })],
  ['broken network event', frame({ method: 'Network.requestWillBeSent', sessionId: 'page', params: {} })],
  ['broken console event', frame({ method: 'Runtime.consoleAPICalled', params: { type: 'error', args: [null] } })],
  ['missing envelope', frame(null)], ['invalid id', frame({ id: '1', result: {} })]]) {
  test(`CDP ${fault} rejects all pending commands without waiting for a timeout or losing cleanup`, async t => {
    const root = profileRoot(t), { proc, input, output } = fakeChrome(t);
    const browser = await launch({ profileParent: root });
    const events = [];
    browser.on(event => events.push(event));
    const reason = fault.endsWith('closed') ? /disconnected/ : /Invalid browser pipe message/;
    const pending = ['Page.enable', 'Network.enable'].map(method => assert.rejects(browser.send(method), reason));
    if (fault === 'input closed') input.destroy();
    else if (fault === 'output closed') output.destroy();
    else output.write(data + frame({ id: 1, result: {} }));
    await Promise.all(pending);
    assert.deepEqual(events, []);
    await assert.rejects(browser.send('Runtime.enable'), reason);
    assert.equal(readdirSync(root).length, 1);
    proc.exit();
    await browser.close();
    assert.deepEqual(readdirSync(root), []);
  });
}

for (const fault of ['invalid UTF-8', 'truncated frame', 'throwing listener', 'rejecting listener']) {
  test(`CDP ${fault} stops the pipe but still asks Chrome to exit before discarding its profile`, async t => {
    const root = profileRoot(t), { proc, input, output, commands } = fakeChrome(t);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const browser = await launch({ profileParent: root, commandTimeout: 20000 });
    const failure = Error('listener failure');
    const reason = fault.endsWith('listener') ? error => error.cause === failure : /Invalid browser pipe message/;
    const pending = assert.rejects(browser.send('Runtime.evaluate'), reason);
    if (fault === 'invalid UTF-8') {
      output.write(Buffer.concat([Buffer.from('{"id":1,"result":{"text":"'), Buffer.from([0xf0, 0x9f])]));
      output.write('"}}\0');
    } else if (fault === 'truncated frame') {
      output.end('{"id":1,"result":{}}'); // Missing NUL, even though the JSON is complete.
    } else {
      browser.on(() => {
        if (fault === 'throwing listener') throw failure;
        return Promise.reject(failure);
      });
      output.write(frame({ method: 'Page.loadEventFired' }));
    }
    await pending;
    await assert.rejects(browser.send('Page.enable'), reason);
    input.once('data', () => proc.exit());
    await browser.close();
    assert.deepEqual(commands.map(c => c.method), ['Runtime.evaluate', 'Browser.close']);
    assert.deepEqual(readdirSync(root), []);
    t.mock.timers.tick(20000);
  });
}

test('a stuck process keeps its profile until exit even when close is retried', async t => {
  const root = profileRoot(t), { proc } = fakeChrome(t);
  const signals = [];
  proc.kill = signal => signals.push(signal);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const browser = await launch({ profileParent: root });
  const failure = assert.rejects(browser.close(), /profile retained/);
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(3000);
    await new Promise(resolve => setImmediate(resolve));
  }
  await failure;
  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL']);
  assert.equal(readdirSync(root).length, 1);
  proc.exit();
  await browser.close();
  assert.deepEqual(readdirSync(root), []);
});

function fakeBrowser(handle) {
  const calls = [], listeners = new Set();
  return {
    calls, listeners, on: fn => listeners.add(fn), off: fn => listeners.delete(fn),
    emit: m => Promise.all([...listeners].map(fn => fn(m))),
    async send(method, params, sessionId) {
      calls.push({ method, params, sessionId });
      if (method === 'Target.createTarget') return { targetId: 'blank' };
      if (method === 'Target.attachToTarget') return handle(method) ?? { sessionId: 'page' };
      if (method === 'Runtime.evaluate') return { result: { value: 'UTC' } };
      return handle(method, sessionId);
    },
  };
}

test('page setup overlaps independent commands and awaits headers and worker protection before use', async () => {
  const enable = Promise.withResolvers(), zone = Promise.withResolvers(), resume = Promise.withResolvers();
  const network = Promise.withResolvers();
  const browser = fakeBrowser((method, session) => {
    if (method === 'Network.enable' && session === 'page') return enable.promise;
    if (method === 'Emulation.setTimezoneOverride') return zone.promise;
    if (method === 'Network.enable' && session === 'worker') return network.promise;
    if (method === 'Target.setAutoAttach' && session === 'worker') return resume.promise;
  });
  const methods = session => browser.calls.filter(c => c.sessionId === session).map(c => c.method);
  const headers = { 'x-auth-request-user': 'test' };
  const opening = openPage(browser, { timeZone: 'UTC', headers });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(browser.calls.slice(0, 2).map(c => [c.method, c.params]), [
    ['Target.createTarget', { url: 'about:blank' }], ['Target.attachToTarget', { targetId: 'blank', flatten: true }],
  ]);
  assert.deepEqual(methods('page'), ['Page.enable', 'Runtime.enable', 'Network.enable', 'Emulation.setTimezoneOverride']);
  await browser.emit({ method: 'Runtime.exceptionThrown', sessionId: 'page', params: { exceptionDetails: { text: 'early' } } });
  enable.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(methods('page').slice(4), ['Network.setExtraHTTPHeaders'], 'headers need only Network.enable, auto-attach waits for the zone');
  zone.resolve();
  const page = await opening;
  assert.deepEqual(page.errors, ['early']);
  assert.deepEqual(methods('page').slice(4), ['Network.setExtraHTTPHeaders', 'Target.setAutoAttach']);
  assert.deepEqual(browser.calls.at(-1).params, { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  await page.setFetch([{ urlPattern: '*' }], { strict: true });
  const attaching = browser.emit({ method: 'Target.attachedToTarget', sessionId: 'page',
    params: { sessionId: 'worker', targetInfo: { type: 'worker', targetId: 'child' } } });
  const first = ['Network.enable', 'Runtime.enable', 'Target.setAutoAttach'];
  assert.deepEqual(methods('worker'), first);
  network.resolve();
  await turn();
  const setup = [...first, 'Network.setExtraHTTPHeaders'];
  assert.deepEqual(methods('worker'), setup);
  assert.deepEqual(browser.calls.filter(c => c.method === 'Network.setExtraHTTPHeaders').map(c => c.params), [{ headers }, { headers }]);
  resume.resolve();
  await attaching;
  assert.deepEqual(methods('worker'), [...setup, 'Runtime.runIfWaitingForDebugger', 'Runtime.evaluate']);
  assert.deepEqual(page.workerTimeZones, ['UTC']);
  const request = { url: 'http://fixture/', method: 'POST', postData: 'fixture' };
  for (const sessionId of ['page', 'worker']) await browser.emit({ method: 'Network.requestWillBeSent', sessionId, params: { request } });
  assert.deepEqual(page.requests, [request, { ...request, worker: true }]);
  await browser.emit({ method: 'Target.detachedFromTarget', params: { sessionId: 'page' } });
  assert.equal(browser.listeners.size, 0);
});

test('parallel pages audit their own page and child requests exactly once', async () => {
  let next = 0;
  const browser = fakeBrowser(method => {
    if (method === 'Target.attachToTarget') return { sessionId: 'page' + ++next };
  });
  const [a, b] = await Promise.all([openPage(browser), openPage(browser)]);
  await browser.emit(attached('page1', 'first'));
  await browser.emit(attached('page2', 'second'));
  const request = id => ({ method: 'POST', url: 'http://fixture/' + id, postData: id });
  for (const sessionId of ['page2', 'first', 'page1', 'second']) {
    await browser.emit({ method: 'Network.requestWillBeSent', sessionId, params: { request: request(sessionId) } });
  }
  assert.deepEqual(a.requests, [{ ...request('first'), worker: true }, request('page1')]);
  assert.deepEqual(b.requests, [request('page2'), { ...request('second'), worker: true }]);
});

test('a failed setup releases its listener and target, preserving the original error', async () => {
  for (const failed of ['Target.attachToTarget', 'Network.enable', 'Target.setAutoAttach']) {
    const browser = fakeBrowser(method => {
      if (method === failed) throw new Error('setup failed');
      if (method === 'Target.closeTarget') throw new Error('already detached');
    });
    await assert.rejects(openPage(browser), /setup failed/);
    assert.equal(browser.listeners.size, 0);
    assert.deepEqual(browser.calls.at(-1), { method: 'Target.closeTarget', params: { targetId: 'blank' }, sessionId: undefined });
  }
});

test('a detach in the attach reply read stops setup before any page commands', async t => {
  const root = profileRoot(t), { proc, output, commands } = fakeChrome(t);
  const browser = await launch({ profileParent: root });
  const opening = assert.rejects(openPage(browser), /detached during page setup/);
  output.write(frame({ id: 1, result: { targetId: 'target' } }));
  await new Promise(resolve => setImmediate(resolve));
  output.write(frame({ id: 2, result: { sessionId: 'page' } }) + frame(detach(undefined, 'page')));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(commands.map(c => c.method), ['Target.createTarget', 'Target.attachToTarget', 'Target.closeTarget']);
  output.write(frame({ id: 3, result: {} }));
  await opening;
  proc.exit();
  await browser.close();
});

test('worker zone observation overlaps resume but waits for both replies before reading', async () => {
  const resume = Promise.withResolvers(), runtime = Promise.withResolvers();
  const browser = fakeBrowser((method, session) => {
    if (session !== 'child') return;
    if (method === 'Runtime.runIfWaitingForDebugger') return resume.promise;
    if (method === 'Runtime.enable') return runtime.promise;
  });
  const page = await openPage(browser, { timeZone: 'UTC' });
  const opening = browser.emit(attached('page', 'child'));
  await new Promise(resolve => setImmediate(resolve));
  const methods = () => browser.calls.filter(c => c.sessionId === 'child').map(c => c.method);
  assert.deepEqual(methods(), ['Network.enable', 'Runtime.runIfWaitingForDebugger', 'Runtime.enable']);
  runtime.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(methods().includes('Runtime.evaluate'), false);
  resume.resolve();
  await opening;
  assert.equal(methods().at(-1), 'Runtime.evaluate');
  assert.deepEqual(page.workerTimeZones, ['UTC']);
});

test('strict worker protection overlaps both commands, but a failed runtime can never resume the target', async () => {
  const runtime = Promise.withResolvers();
  const browser = fakeBrowser((method, session) => {
    if (method === 'Runtime.enable' && session === 'child') return runtime.promise;
  });
  const page = await openPage(browser);
  await page.setFetch([{ urlPattern: '*' }], { strict: true });
  const opening = browser.emit(attached('page', 'child'));
  await new Promise(resolve => setImmediate(resolve));
  const methods = () => browser.calls.filter(c => c.sessionId === 'child').map(c => c.method);
  assert.deepEqual(methods(), ['Network.enable', 'Runtime.enable', 'Target.setAutoAttach']);
  runtime.reject(Error('runtime failed'));
  await opening;
  assert.equal(page.routing.errors, 1);
  assert.equal(methods().includes('Runtime.runIfWaitingForDebugger'), false);
  assert.equal(browser.calls.at(-1).method, 'Target.closeTarget');
});

for (const [failure, delayed] of [
  ['Network.enable', 'Target.setAutoAttach'],
  ['Network.setExtraHTTPHeaders', 'Runtime.enable'],
  ['Runtime.enable', 'Network.setExtraHTTPHeaders'],
  ['Target.setAutoAttach', 'Network.enable'],
]) {
  test(`strict worker drains ${delayed} after ${failure} fails, even if closing fails too`, async () => {
    const hold = Promise.withResolvers(), cleanup = Promise.withResolvers();
    const browser = fakeBrowser((method, session) => {
      if (method === 'Target.closeTarget') return cleanup.promise;
      if (session !== 'child') return;
      if (method === failure) throw Error('setup failed');
      if (method === delayed) return hold.promise;
    });
    const page = await openPage(browser, { timeZone: 'UTC', headers: { actor: 'fixture' } });
    await page.setFetch([{ urlPattern: '*' }], { strict: true });
    let done = false;
    const opening = browser.emit(attached('page', 'child')).then(() => { done = true; });
    await turn();
    const methods = () => browser.calls.filter(c => c.sessionId === 'child').map(c => c.method);
    assert.ok(methods().includes(failure) && methods().includes(delayed));
    assert.ok(!browser.calls.some(c => c.method === 'Target.closeTarget'));
    assert.equal(done, false);
    // Changing the page's routes cannot downgrade an in-flight strict attachment.
    await page.setFetch(null);
    hold.resolve();
    await turn();
    assert.equal(done, false);
    assert.deepEqual(browser.calls.at(-1), { method: 'Target.closeTarget', params: { targetId: 'child-target' }, sessionId: undefined });
    cleanup.reject(Error('already gone'));
    await opening;
    assert.equal(page.routing.errors, 1);
    assert.deepEqual(page.workerTimeZones, []);
    assert.equal(methods().includes('Network.setExtraHTTPHeaders'), failure !== 'Network.enable');
    assert.equal(methods().includes('Runtime.runIfWaitingForDebugger'), false);
    assert.equal(methods().some(m => m.startsWith('Fetch.')), false);
  });
}

test('page and frame routes start together, skip dedicated workers and drain failures before reporting', async () => {
  const pageRoute = Promise.withResolvers(), frameRoute = Promise.withResolvers();
  const browser = fakeBrowser((method, session) => {
    if (method === 'Fetch.enable') return (session === 'page' ? pageRoute : frameRoute).promise;
  });
  const page = await openPage(browser);
  await browser.emit(attached('page', 'frame', 'iframe'));
  await browser.emit(attached('page', 'worker'));
  let finished = false;
  const routing = assert.rejects(page.setFetch([{ urlPattern: '*' }], { strict: true }), /page failed/).then(() => { finished = true; });
  assert.deepEqual(browser.calls.filter(c => c.method === 'Fetch.enable').map(c => c.sessionId), ['page', 'frame']);
  pageRoute.reject(Error('page failed'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, false);
  frameRoute.reject(Error('frame failed'));
  await routing;
  assert.equal(page.routing.errors, 2);
});

test('losing an ancestor during attachment stops later setup, clears ownership and records the routing failure', async () => {
  const network = Promise.withResolvers();
  const browser = fakeBrowser((method, session) => {
    if (method === 'Network.enable' && session === 'nested') return network.promise;
  });
  const page = await openPage(browser, { timeZone: 'UTC', headers: { actor: 'test' } });
  await page.setFetch([{ urlPattern: '*' }], { strict: true });
  await browser.emit(attached('page', 'frame', 'iframe'));
  const opening = browser.emit(attached('frame', 'nested'));
  const setup = ['Network.enable', 'Runtime.enable', 'Target.setAutoAttach'];
  assert.deepEqual(browser.calls.filter(c => c.sessionId === 'nested').map(c => c.method), setup);
  assert.equal(page.owns('nested'), true);
  await browser.emit(detach('page', 'frame'));
  assert.equal(page.owns('nested'), false);
  network.resolve();
  await opening;
  assert.deepEqual(browser.calls.filter(c => c.sessionId === 'nested').map(c => c.method), setup);
  assert.equal(page.routing.errors, 1);
  assert.equal(page.owns('page'), true);
  await browser.emit(detach(undefined, 'page'));
  assert.equal(page.owns('page'), false);
  const count = browser.calls.length;
  await assert.rejects(page.evaluate('1'), /session detached/);
  assert.equal(browser.calls.length, count);
  assert.equal(browser.listeners.size, 0);
});
