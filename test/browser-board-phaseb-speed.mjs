import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { accountScenario, at, NOW, scenario } from '../scripts/browser/board.mjs';
import { deskRects } from '../scripts/browser/desk-disclosures.mjs';
import { phaseBChecks, showPhaseB } from '../scripts/browser/phase-b.mjs';
import { functionalWaits, MOUSE, screenshot, TOUCH } from '../scripts/browser/shots.mjs';
import './fixtures/preview-dom.mjs';

const { historyChangeText } = await import('../scripts/browser/history-compare.mjs');

test('the first and subsequent fixture copies preserve internal references and isolate edits', () => {
  const first = scenario();
  const original = first.snapshot.desks[0].accounting.method;
  for (const board of [first, scenario()]) {
    const j = board.snapshot.desks[0];
    assert.equal(j.accounting, board.history.points[0].desks.j.accounting);
    assert.equal(j.money, board.history.points.at(-1).desks.j.money);
    assert.equal(j.accounting.method, original);
    j.accounting.method = 'changed';
  }
  assert.equal(scenario().snapshot.desks[0].accounting.method, original);

  const account = accountScenario(), expected = structuredClone(account);
  account.short.points[0].account.cash.amount = '0';
  account.daily.days.pop();
  assert.deepEqual(accountScenario(NOW), expected);
  assert.equal(accountScenario(NOW, { closeDays: 3 }).daily.days.length, 2);
  assert.equal(accountScenario(at(NOW, 90)).short.generatedAt, at(NOW, 30));
  assert.deepEqual(accountScenario(), expected);
});

test('one reused Phase B evaluation waits for the state and fonts before clicking and painting', async () => {
  const events = [], state = Promise.withResolvers(), fonts = Promise.withResolvers();
  let calls = 0;
  const context = {
    window: { scrollTo: () => events.push('top'), __joedesk: { refresh(kind) { events.push(kind); return state.promise; } } },
    document: {
      documentElement: { style: { setProperty: (key, value) => events.push([key, value]) } },
      fonts: { get ready() { events.push('fonts'); return fonts.promise; } },
      querySelectorAll(selector) {
        assert.equal(selector, '[data-desk-disclosure]');
        return [true, false, false].map((open, i) => ({ getAttribute: () => String(open), click: () => events.push(i) }));
      },
    },
    requestAnimationFrame(fn) { events.push('frame'); fn(); },
    setTimeout(fn, ms) { events.push(['task', ms]); fn(); },
  };
  const page = { evaluate(source) { calls++; return runInNewContext(source, context); } };
  functionalWaits(page);
  const showing = showPhaseB(page, 'unused', { reuse: true, font: null });
  assert.deepEqual(events.splice(0), ['top', ['--font', ''], 'state']);
  state.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events.splice(0), ['fonts']);
  fonts.resolve();
  await showing;
  assert.deepEqual(events, [1, 2, 'frame', 'frame', ['task', 0]]);
  assert.equal(calls, 1);
});

test('Desk geometry subtracts the taller caption once and retains a real change in a detail row', async () => {
  const box = (key, top, height) => ({ key, top, height });
  const page = { evaluate: source => runInNewContext(source, { __audit: {
    rects([selector]) {
      if (selector === '#heroL .primary-caption') return [box('caption', 0, 10), box('note', 0, 14)];
      if (selector === '#heroL .board-caption') return [box('line', 14, 12)];
      if (selector.startsWith('#acctHero')) return [box('warning', 28, 8)];
      assert.equal(selector, '.dnums');
      return [box('#heroL .board-caption#0', 14, 12), box('all', 0, 63), box('amount', 36, 27)];
    },
  } }) };
  assert.deepEqual(structuredClone(await deskRects(page, ['.dnums'])), [box('all', 0, 27), box('amount', 0, 27)]);
});

test('Phase B measures every detail in the screen read and verifies the pointer again on the wide font', async () => {
  const calls = [], failures = [];
  let pointers = 0;
  const amount = { textContent: '—', getBoundingClientRect: () => ({ left: 0, right: 40, height: 26 }) };
  const document = {
    querySelector: () => null, getElementById: () => null, documentElement: { scrollWidth: 1440 },
    querySelectorAll: selector => selector === '.dnums .v .bn' ? Array(9).fill(amount) : [],
    createRange: () => ({ selectNodeContents: el => assert.equal(el, amount), getBoundingClientRect: () => ({ left: 0, right: 41 }) }),
  };
  const page = {
    s(method) { calls.push(method); },
    evaluate(source) {
      if (source.includes('matchMedia')) return ++pointers === 1 ? MOUSE : TOUCH;
      if (source.startsWith('Boolean(')) return true;
      if (source.includes('requestAnimationFrame')) return;
      calls.push('inspect');
      return runInNewContext(source, { document, innerWidth: 1440 });
    },
  };
  const newBoard = () => ({ url: 'http://fixture/', setNow() {}, push() { calls.push('push'); return { status: 200 }; } });
  const check = (ac, name, ok, detail) => { if (!ok && ac === 'AC-36') failures.push(detail); };
  await assert.rejects(phaseBChecks({ page, check, newBoard, auditScreen() {}, shot() { calls.push('shot'); } }), /pointer/);
  assert.deepEqual(calls, ['push', 'Emulation.setDeviceMetricsOverride', 'Emulation.setEmulatedMedia',
    'Input.dispatchMouseEvent', 'Page.navigate', 'inspect', 'shot', 'push']);
  assert.equal(pointers, 2);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].length, 9);
  assert.ok(failures[0].every(m => m.right === -1));
});

test('History keeps both occurrences of a repeated hour and subtracts exact units in desk order', () => {
  const result = { ok: true, startAt: '2026-10-25T00:30:00.000Z', endAt: '2026-10-25T01:30:00.000Z',
    desks: [{ id: 'joel', startUnits: 100011500000n, endUnits: 100011000000n }, { id: 'j', startUnits: 0n, endUnits: 500000n }] };
  assert.equal(historyChangeText(result), 'Change from Sun 25\u00a0Oct, 02:30 CEST to Sun 25\u00a0Oct, 02:30 CET: Joel −€\u00a00,01 · J +€\u00a00,01');
  result.desks[1].endUnits--;
  assert.match(historyChangeText({ ...result, after: 'gap' }), /1\u00a0h with continuous data, from .* · J €\u00a00,00$/);
  assert.equal(historyChangeText({ ok: false }), null);
});

const viewport = { width: 390, height: 844, mobile: true };

function capturePage(scrollHeight, { delayed = false, fail = false, functional = true } = {}) {
  const events = [];
  const context = {
    document: { documentElement: { scrollHeight } },
    innerHeight: viewport.height, innerWidth: viewport.width, devicePixelRatio: 1,
    requestAnimationFrame(fn) { events.push(['frame', context.innerHeight]); fn(); },
    setTimeout(fn, ms) { events.push(['task', ms]); fn(); },
  };
  const page = {
    evaluate: source => runInNewContext(source, context),
    async s(method, params) {
      if (method === 'Emulation.setDeviceMetricsOverride') {
        assert.deepEqual(params, { ...viewport, height: params.height, deviceScaleFactor: 1 });
        if (delayed) await new Promise(resolve => setImmediate(resolve));
        context.innerHeight = params.height;
        await new Promise(resolve => setImmediate(resolve));
        events.push(['ack', params.height]);
        return;
      }
      assert.equal(method, 'Page.captureScreenshot');
      assert.deepEqual(params, { format: 'png', captureBeyondViewport: false, ...(functional ? { optimizeForSpeed: true } : {}) });
      events.push(['capture', context.innerHeight]);
      if (fail) throw Error('capture failed');
      return { data: 'AQID' };
    },
  };
  if (functional) functionalWaits(page);
  return { page, events };
}

const paint = (height, delay = 0) => [['frame', height], ['frame', height], ['task', delay]];

test('full-page capture and restore overlap their two frames with CDP only at the requested size', async () => {
  for (const delayed of [false, true]) {
    const { page, events } = capturePage(1600.5, { delayed });
    const resize = h => delayed ? [['ack', h], ...paint(h)] : [...paint(h), ['ack', h]];
    assert.deepEqual(await screenshot(page, viewport), Buffer.from([1, 2, 3]));
    assert.deepEqual(events, [...resize(1601), ['capture', 1601], ...resize(844)]);
  }
});

test('only successful short functional shots can omit a redundant restore', async () => {
  const short = capturePage(844);
  await screenshot(short.page, viewport);
  assert.deepEqual(short.events, [...paint(844), ['ack', 844], ['capture', 844]]);
  const preview = capturePage(844, { functional: false });
  await screenshot(preview.page, viewport);
  const original = [['ack', 844], ...paint(844, 30)];
  assert.deepEqual(preview.events, [...original, ['capture', 844], ...original]);
  for (const height of [844, 1700]) {
    const { page, events } = capturePage(height, { fail: true });
    await assert.rejects(screenshot(page, viewport), /capture failed/);
    assert.deepEqual(events, [...paint(height), ['ack', height], ['capture', height], ...paint(844), ['ack', 844]]);
  }
});

test('section capture measures after scrolling and both frames, and still rejects empty sections', async () => {
  const events = [];
  let height = 50;
  const section = {
    scrollIntoView({ block }) { events.push(block); },
    getBoundingClientRect() { events.push('measure'); return { left: 10, top: 20, width: 300, height }; },
  };
  const page = {
    evaluate: source => runInNewContext(source, {
      document: { querySelector: selector => selector === '#panel' ? section : null }, scrollX: 3, scrollY: 400,
      requestAnimationFrame(fn) { events.push('frame'); fn(); },
      setTimeout(fn, ms) { events.push(ms); fn(); },
    }),
    s(method, params) {
      assert.equal(method, 'Page.captureScreenshot');
      events.push(structuredClone(params));
      return { data: 'AQID' };
    },
  };
  functionalWaits(page);
  const capture = () => screenshot(page, viewport, undefined, { selector: '#panel' });
  await capture();
  const measure = ['start', 'frame', 'frame', 0, 'measure'];
  assert.deepEqual(events.splice(0), [...measure, { format: 'png', optimizeForSpeed: true, captureBeyondViewport: true,
    clip: { x: 13, y: 420, width: 300, height: 50, scale: 1 } }]);
  height = 0;
  await assert.rejects(capture(), /missing or empty/);
  assert.deepEqual(events, measure);
});
