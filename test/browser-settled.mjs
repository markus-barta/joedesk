import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { focusTermTips } from '../scripts/browser/term-focus.mjs';
import { afterStableLayout } from '../scripts/browser/settled-layout.mjs';
import { functionalWaits, settle, waitFor, waitForBoard } from '../scripts/browser/shots.mjs';

test('functional waits keep both frames and yield a task, with the original budget delay restored', async () => {
  const events = [];
  const page = { evaluate: source => runInNewContext(source, {
    requestAnimationFrame(fn) { events.push('frame'); fn(); },
    setTimeout(fn, ms) { events.push(ms); fn(); },
  }) };
  await settle(page);
  functionalWaits(page);
  await settle(page);
  functionalWaits(page, false);
  await settle(page);
  assert.deepEqual(events, ['frame', 'frame', 30, 'frame', 'frame', 0, 'frame', 'frame', 30]);
});

test('a forward wall clock step during navigation does not expire the monotonic readiness deadline', async t => {
  let ready = false, clock = 0;
  t.mock.method(Date, 'now', () => clock);
  const page = { evaluate() {
    if (ready) return true;
    ready = true;
    clock += 3600000;
    throw new Error('document replaced');
  } };
  functionalWaits(page);
  await waitFor(page, 'ready');
  await assert.rejects(waitFor({ evaluate: () => false }, 'never', 0), /timed out waiting for never/);
});

test('a malformed board expression is reported without a retry or diagnostic evaluation', async () => {
  const error = Error('evaluate: SyntaxError: invalid expression');
  let calls = 0;
  const page = { evaluate() { calls++; throw error; } };
  await assert.rejects(waitForBoard(page, 'http://fixture/joe/', 'desk'), cause => cause === error);
  assert.equal(calls, 1);
});

// Run the exact serialized page helper with scripted frames; no browser or
// real sleeps. By default focus leaves the previous tip visible until a frame.
function termPage({ count = 1, onFocus, onFrame, pageFocused = true, now } = {}) {
  let frame = 0, open = true;
  const focused = [], reads = [], triggerScans = new Set();
  const tip = { id: 'tip', visible: true, classList: { contains: () => open },
    heading: { textContent: 'Emergency stop', visible: true }, querySelector: selector => selector === 'b' ? tip.heading : null };
  const document = { activeElement: null, hasFocus: () => pageFocused, getElementById: id => id === tip.id ? tip : null,
    querySelectorAll: () => terms };
  const makeTerm = () => ({ dataset: { term: 'datafrom' }, isConnected: true, attrs: {},
    getAttribute(key) { return this.attrs[key] ?? null; },
    focus() { document.activeElement = this; focused.push(this); onFocus?.({ ready, tip }); },
    blur() { if (document.activeElement === this) document.activeElement = null; },
  });
  const terms = Array.from({ length: count }, makeTerm);
  const setHead = value => { tip.heading.textContent = value; };
  const ready = () => {
    setHead('Data from'); open = true;
    Object.assign(document.activeElement.attrs, { 'aria-expanded': 'true', 'aria-describedby': 'other-help tip' });
  };
  function visible(node, styles) {
    if (node !== tip && node !== tip.heading) {
      triggerScans.add(styles);
      return node.isConnected;
    }
    assert.ok(!triggerScans.has(styles), 'tip measurement must not reuse trigger styles across focus');
    reads.push({ node, styles, frame, active: document.activeElement });
    return node.visible;
  }
  const context = { document, __audit: { visible }, Date: { now: () => frame * 500 },
    requestAnimationFrame: done => { frame++; onFrame?.({ frame, document, terms, ready, makeTerm, setHead, tip }); done(); } };
  if (now) {
    document.timeline = { currentTime: 0 };
    context.performance = { now: () => 0 };
    context.Performance = { prototype: { now } };
  }
  return { terms, focused, reads, tip, document, get frame() { return frame; },
    run: () => runInNewContext(`(${focusTermTips.toString()})('', { datafrom: 'Data from' })`, context).then(structuredClone) };
}

test('term focus measures the live tip and heading on each focus without adding a frame', async () => {
  const page = termPage({ count: 2, onFocus: ({ ready }) => ready() });
  const seen = await page.run();
  assert.deepEqual(seen.map(t => t.failed), [[], []]);
  assert.equal(page.frame, 0);
  assert.deepEqual(page.focused, page.terms);
  assert.equal(page.reads.length, 4);
  for (const [i, term] of page.terms.entries()) {
    const [tip, head] = page.reads.slice(i * 2, i * 2 + 2);
    assert.equal(tip.node, page.tip);
    assert.equal(head.node, page.tip.heading);
    assert.equal(tip.active, term);
    assert.equal(head.active, term);
    assert.equal(tip.styles, head.styles);
  }
  assert.notEqual(page.reads[0].styles, page.reads[2].styles);
  assert.equal(page.document.activeElement, null);
});

test('term focus rejects an invisible tip or heading at the deadline and rechecks on the next focus', async () => {
  for (const reason of ['tipVisible', 'headVisible']) {
    const page = termPage({ count: 3, onFocus: ({ ready, tip }) => {
      ready();
      const hidden = page.focused.length === 2;
      tip.visible = !hidden || reason === 'headVisible';
      tip.heading.visible = !hidden;
    } });
    const seen = await page.run();
    assert.deepEqual(seen.map(t => t.failed), [[], [reason], []]);
    assert.equal(seen[1].conditions[reason], false);
    assert.equal(page.frame, 4);
    assert.deepEqual(page.focused, page.terms);
    assert.equal(page.document.activeElement, null);
  }
});

test('term focus waits for a transiently hidden tip and remeasures a replaced heading', async () => {
  const page = termPage({
    onFocus({ ready, tip }) { ready(); tip.visible = false; },
    onFrame({ frame, tip }) {
      if (frame === 1) { tip.visible = true; tip.heading.visible = false; }
      if (frame === 2) tip.heading = { textContent: 'Data from', visible: true };
    },
  });
  const [seen] = await page.run();
  assert.deepEqual(seen.failed, []);
  assert.equal(page.frame, 2);
  assert.equal(page.focused.length, 1);
  const tips = page.reads.filter(r => r.node === page.tip);
  assert.deepEqual(tips.map(r => r.frame), [0, 1, 2]);
  assert.equal(new Set(tips.map(r => r.styles)).size, 3);
  assert.equal(page.reads.at(-1).node, page.tip.heading);
});

test('term focus counts the last visibility read against the monotonic deadline with frozen page clocks', async () => {
  for (const elapsed of [2000, 2001]) {
    const page = termPage({
      onFocus: ({ ready }) => ready(),
      now: () => page.reads.at(-1)?.node === page.tip.heading ? elapsed : 0,
    });
    const [seen] = await page.run();
    assert.deepEqual(seen.failed, elapsed === 2000 ? [] : ['deadline']);
    assert.equal(page.frame, 0);
    assert.equal(page.document.activeElement, null);
  }
});

test('term focus waits past the previous tip, expansion and accessible tip ownership before reading', async () => {
  const page = termPage({ onFrame: ({ frame, document, ready, setHead }) => {
    if (frame === 1) ready();
    if (frame === 1) { setHead('Emergency stop'); delete document.activeElement.attrs['aria-expanded']; }
    if (frame === 2) { ready(); document.activeElement.attrs['aria-describedby'] = 'other-help'; }
    if (frame === 3) ready();
  } });
  const [seen] = await page.run();
  assert.deepEqual(seen.failed, []);
  assert.equal(seen.head, 'Data from');
  assert.equal(seen.expanded, 'true');
  assert.equal(seen.describedBy, 'other-help tip');
  assert.equal(page.frame, 3);
  assert.equal(page.focused.length, 1, 'observing state never replays focus on the same node');
});

test('term focus retains duplicate identities and reacquires a term replaced before its tip settles', async () => {
  const page = termPage({ count: 2, onFrame: ({ frame, terms, ready, makeTerm }) => {
    if (frame === 1) { terms[0].isConnected = false; terms[0] = makeTerm(); }
    else ready();
  } });
  const seen = await page.run();
  assert.deepEqual(seen.map(t => t.index), [0, 1]);
  assert.ok(seen.every(t => !t.failed.length));
  assert.equal(page.focused.length, 3);
  assert.equal(page.focused[1], page.terms[0]);
  assert.equal(page.focused[2], page.terms[1]);
});

test('term focus reports an unsettled tip at the existing deadline instead of passing on elapsed time', async () => {
  for (const missing of ['ownHead', 'ownTip', 'expanded', 'pageFocused']) {
    const page = termPage({ pageFocused: missing !== 'pageFocused', onFrame: ({ document, ready, setHead }) => {
      ready();
      if (missing === 'ownHead') setHead('Emergency stop');
      if (missing === 'ownTip') document.activeElement.attrs['aria-describedby'] = 'tip-other';
      if (missing === 'expanded') delete document.activeElement.attrs['aria-expanded'];
    } });
    const [seen] = await page.run();
    assert.deepEqual(seen.failed, [missing]);
    assert.equal(page.frame, 4);
    assert.equal(page.focused.length, 1);
  }
});

test('a late tip cannot pass and a failed blur retains the original read error', async () => {
  let time = 0;
  const node = { dataset: { term: 'a' }, isConnected: true, focus() { document.activeElement = node; },
    getAttribute: name => name === 'aria-expanded' ? 'true' : 'tip', blur() { document.activeElement = null; } };
  const document = { hasFocus: () => true, querySelectorAll: () => [node],
    getElementById: () => time ? { id: 'tip', classList: { contains: () => true }, querySelector: () => ({ textContent: 'A' }) } : null };
  const run = () => runInNewContext(`(${focusTermTips})('', { a: 'A' })`, {
    document, __audit: { visible: () => true }, Date: { now: () => time },
    requestAnimationFrame(fn) { time += 2001; fn(); },
  });
  const [late] = await run();
  assert.deepEqual([...late.failed], ['deadline']);
  assert.equal(document.activeElement, null);
  const blur = Error('blur');
  document.getElementById = () => { throw null; };
  node.blur = () => { throw blur; };
  await assert.rejects(run(), error => {
    assert.deepEqual([...error.errors], [null, blur]);
    return true;
  });
});

function layoutPage(samples, fonts = Promise.resolve(), wallTime = frame => frame * 500) {
  let frame = 0, encodes = 0;
  const context = { document: { fonts: {
    get ready() { return samples[frame - 1]?.fonts ?? fonts; },
    get status() { return samples[frame - 1]?.fontStatus ?? 'loaded'; },
  }, get documentElement() { return samples[frame - 1]; } },
    Performance: { prototype: { now: () => samples[frame - 1]?.time ?? frame * 500 } }, performance: { now: () => 0 },
    JSON: { stringify(value) { encodes++; return JSON.stringify(value); } },
    __audit: { rects: selectors => {
      assert.deepEqual(Array.from(selectors), ['header.top']);
      const sample = samples[frame - 1];
      return sample.boxes ?? [{ key: 'header.top#0', left: sample.left ?? 0 }];
    } }, Date: { now: () => wallTime(frame) }, requestAnimationFrame: done => {
      assert.ok(frame < samples.length, 'unexpected extra layout read');
      frame++; done();
    } };
  return { get frame() { return frame; }, get encodes() { return encodes; },
    run: () => runInNewContext(`(${afterStableLayout.toString()})(['header.top'], layout => ({ ...layout, measuredAt: Date.now() }))`, context).then(structuredClone) };
}

test('layout waits for fonts and matching frame boxes, clientWidth and scrollWidth before measuring', async () => {
  let loaded;
  const fonts = new Promise(resolve => { loaded = resolve; });
  const initial = { clientWidth: 1440, scrollWidth: 1440 };
  const scrollbar = { clientWidth: 1425, scrollWidth: 1425 };
  const fitted = { ...scrollbar, left: 8 };
  const page = layoutPage([initial, scrollbar, fitted, fitted], fonts);
  const pending = page.run();
  await Promise.resolve();
  assert.equal(page.frame, 0, 'no geometry read before fonts are ready');
  loaded();
  const seen = await pending;
  assert.equal(page.frame, 4);
  assert.equal(page.encodes, 0, 'successful samples need no serialization');
  assert.equal(seen.clientWidth, 1425);
  assert.equal(seen.scrollWidth, 1425);
  assert.equal(seen.boxes[0].left, 8);
  assert.equal(seen.measuredAt, 2000, 'the measurement runs in the matching read, before another frame');
});

test('layout compares box count, order, identity and fractional geometry without rounding', async () => {
  const a = { key: 'one', top: 0, left: 0, height: 15, width: 120 };
  const b = { ...a, key: 'two' };
  for (const boxes of [[a], [b, a], [a, { ...b, key: 'three' }], [a, { ...b, width: 120.001 }], [a, { ...b, right: 120 }]]) {
    const sample = boxes => ({ boxes, clientWidth: 120, scrollWidth: 120 });
    const page = layoutPage([sample([a, b]), sample(boxes), sample(structuredClone(boxes))]);
    assert.deepEqual((await page.run()).boxes, boxes);
    assert.equal(page.frame, 3);
    assert.equal(page.encodes, 0);
  }
});

test('a late font load invalidates matching geometry, including one completed between frames', async () => {
  const first = { clientWidth: 390, scrollWidth: 390 };
  const loaded = { ...first, fonts: Promise.resolve() };
  const interrupted = layoutPage([first, { ...loaded, fontStatus: 'loading' }, loaded, loaded]);
  assert.equal((await interrupted.run()).measuredAt, 2000);
  const changed = layoutPage([first, loaded, loaded]);
  assert.equal((await changed.run()).measuredAt, 1500);
  assert.equal(changed.encodes, 0);
});

test('a font swap during measurement invalidates the entire frame even when its boxes match', async () => {
  let frame = 0, fonts = Promise.resolve();
  const box = { key: 'header#0', top: 0, left: 0, height: 40, width: 390 };
  await runInNewContext(`(${afterStableLayout})(['header'])`, {
    document: { fonts: { get ready() { return fonts; }, status: 'loaded' }, documentElement: { clientWidth: 390, scrollWidth: 390 } },
    Performance: { prototype: { now: () => frame * 500 } }, performance: {},
    requestAnimationFrame(fn) { frame++; fn(); },
    __audit: { rects() { if (frame === 1) fonts = Promise.resolve(); return [{ ...box }]; } },
  });
  assert.equal(frame, 3);
});

test('invalid geometry or a matching frame after the deadline cannot qualify as stable', async () => {
  const good = { clientWidth: 390, scrollWidth: 390, boxes: [{ key: 'one', left: 10 }] };
  const extra = { ...good, boxes: [{ ...good.boxes[0], right: undefined }] };
  assert.equal((await layoutPage([extra, good, good]).run()).measuredAt, 1500);
  for (const bad of [{ ...good, scrollWidth: Infinity }, { ...good, boxes: [{ key: 'one', left: Infinity }] }]) {
    assert.equal((await layoutPage([bad, bad, good, good]).run()).measuredAt, 2000);
  }
  await assert.rejects(layoutPage([good, { ...good, time: 2001 }]).run(), /layout did not settle/);
});

test('layout ignores wall clock jumps and still times out with the displayed age clock frozen', async () => {
  const box = { clientWidth: 1024, scrollWidth: 1024 };
  const page = layoutPage([box, box], undefined, frame => frame * 3600000);
  assert.equal((await page.run()).clientWidth, 1024);
  assert.equal(page.frame, 2);
  const moving = layoutPage([0, 1, 2, 3].map(left => ({ ...box, left })), undefined, frame => -frame * 3600000);
  await assert.rejects(moving.run(), /layout did not settle/);
  assert.equal(moving.frame, 4);
});

test('layout preserves real overflow inside the scrollbar and never settles on a changing scroll width', async () => {
  const fits = { clientWidth: 1009, scrollWidth: 1009 };
  const overflow = { clientWidth: 1009, scrollWidth: 1024 };
  const page = layoutPage([fits, overflow, overflow]);
  const seen = await page.run();
  assert.equal(page.frame, 3);
  assert.ok(seen.scrollWidth > seen.clientWidth, 'a stable overflow must still fail the caller assertion');
});

test('layout fails with both last reads when geometry never settles', async () => {
  const page = layoutPage([0, 1, 2, 3].map(left => ({ left, clientWidth: 1425, scrollWidth: 1425 })));
  await assert.rejects(page.run(), /layout did not settle: .*"previous".*"left":2.*"current".*"left":3/);
  assert.equal(page.frame, 4);
  assert.equal(page.encodes, 1, 'one diagnostic encodes both final samples');
});

test('executor header payload settles the live page then measures both synthetic labels before another tick', async () => {
  const source = readFileSync(new URL('../scripts/browser-p5.mjs', import.meta.url), 'utf8');
  const template = source.match(/const measured = await ev\(`([\s\S]*?)`\);/)[1];
  const view = { html: 'candidate', title: 'Data delayed', label: 'Data delayed. Open status details.' };
  // Interpolate and execute the actual P5 payload, including its stable-layout
  // helper. A live render on every frame must never overwrite either sample.
  const payload = runInNewContext('`' + template + '`', { afterStableLayout, J: JSON.stringify,
    geometrySelectors: ['header.top'], reference: { html: 'reference' }, view, headerLayout: () => ({}) });
  let frame = 0;
  const reads = [], attrs = {};
  const box = { top: 0, bottom: 58, left: 16, right: 100, width: 84, height: 58 };
  const button = { innerHTML: 'Updated 11 s ago', title: 'Updated 11 s ago', getBoundingClientRect: () => box,
    setAttribute: (key, value) => { attrs[key] = value; }, getAttribute: key => attrs[key],
    querySelector: selector => selector === 'b' ? { get innerText() { return button.innerHTML; } } : { getAttribute: () => '#i-half' } };
  const row = { getBoundingClientRect: () => box, querySelector: () => button };
  const measured = await runInNewContext(payload, {
    Performance: { prototype: { now: () => frame * 500 } }, performance: { now: () => 0 },
    document: { fonts: { ready: Promise.resolve() }, documentElement: { clientWidth: 1009, scrollWidth: 1009 },
      getElementById: () => button, querySelector: () => row },
    requestAnimationFrame: done => {
      frame++; button.innerHTML = 'Updated 11 s ago'; button.title = 'Updated 11 s ago'; attrs['aria-label'] = 'Updated 11 s ago'; done();
    }, Date: { now: () => frame * 500 }, getComputedStyle: () => ({ paddingLeft: '16px', paddingRight: '16px' }),
    __audit: { rects: () => { reads.push({ frame, html: button.innerHTML }); return [box]; },
      clamps: () => [{ text: button.innerHTML, ok: true }], horizontal: () => ({ scroll: 1009, client: 1009 }), clipping: () => [] },
  });
  assert.equal(frame, 2);
  assert.deepEqual(reads.slice(-2), [{ frame: 2, html: 'reference' }, { frame: 2, html: 'candidate' }]);
  assert.equal(measured.clamps[0].text, view.html);
  assert.equal(measured.title, view.title);
  assert.equal(measured.name, view.label);
});
