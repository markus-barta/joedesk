import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { workerPlan } from '../scripts/browser/group-workers.mjs';
import { fleetSettingsControls } from '../scripts/browser/settings-checks.mjs';
import { designFleet, designSnapshot, longFleet } from '../scripts/browser/settings-fixtures.mjs';
import { controlCentre, createSettingsFixtures, createSettingsSweep, settingsBatches, settingsPng } from '../scripts/browser/settings-run.mjs';
import { functionalWaits, MOUSE, TOUCH } from '../scripts/browser/shots.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

test('Settings balances the measured two- and three-browser workloads within five seconds', () => {
  // Rounded group seconds on four and eight CPUs before rebalancing.
  // Replay the costs without making a wall-clock assertion in CI.
  const seconds = {
    design: [30, 33], 'phase-b': [26, 29], 'not-exact': [14, 16], cash: [33, 38], positions: [9, 10],
    executor: [57, 59], 'review-focus': [2, 3], edit: [24, 25], stale: [21, 23], failure: [16, 18],
    long: [10, 11], draft: [8, 10], missing: [11, 16], gate: [9, 11], appearance: [5, 6], focus: [3, 3], sweep: [63, 83],
  };
  for (const [i, cpus] of [4, 8].entries()) {
    const workers = workerPlan(settingsBatches(cpus), cpus);
    const assigned = new Set(workers.flat());
    const parent = Object.keys(seconds).filter(name => !assigned.has(name));
    const loads = [parent, ...workers].map(batch => batch.reduce((sum, name) => sum + seconds[name][i], 0));
    assert.equal(loads.length, i + 2);
    assert.ok(Math.max(...loads) - Math.min(...loads) <= 5, `${cpus} CPUs: ${loads}`);
  }
});

test('Settings reads the week once across boards and preserves shared money only within each board', () => {
  let reads = 0, week;
  const fixtures = createSettingsFixtures(() => {
    const totals = { equity: { amount: '10' } };
    return {
      snapshot: { totals },
      get history() { reads++; return week = { points: [{ totals }] }; },
    };
  });
  fixtures.snapshot().totals.equity.amount = '20';
  assert.equal(reads, 0);
  const first = fixtures.board();
  assert.equal(first.history, week, 'the first board needs no deserialization');
  assert.equal(first.snapshot.totals, first.history.points[0].totals);
  assert.equal(first.snapshot.totals.equity.amount, '10');
  first.snapshot.totals.equity.amount = '30';
  first.history.points.pop();
  const next = fixtures.board();
  assert.notEqual(next.history, week);
  assert.equal(reads, 1);
  assert.equal(next.snapshot.totals, next.history.points[0].totals);
  assert.equal(next.snapshot.totals.equity.amount, '10');
  assert.equal(fixtures.snapshot().totals.equity.amount, '10');
});

test('Settings rejects malformed designs without poisoning retries or forcing snapshot-only reads', () => {
  const valid = { snapshot: { seq: 1 }, history: { points: [{ t: 'one' }] } };
  for (const snapshot of [null, [], 'invalid', undefined]) {
    const builds = [{ snapshot }, valid];
    const fixtures = createSettingsFixtures(() => builds.shift());
    assert.throws(() => fixtures.snapshot(), /Settings snapshot/);
    assert.deepEqual(fixtures.board(), valid);
  }
  for (const history of [null, {}, { points: [] }, { points: 'bad' }]) {
    const builds = [{ snapshot: valid.snapshot, history }, valid];
    const fixtures = createSettingsFixtures(() => builds.shift());
    assert.deepEqual(fixtures.snapshot(), valid.snapshot);
    assert.throws(() => fixtures.board(), /Settings board history/);
    assert.deepEqual(fixtures.board(), valid);
  }
});

test('Settings rebuilds after a lazy read or copy fails and isolates failed overrides', () => {
  const valid = { snapshot: { seq: 1 }, history: { points: [{ t: 'one' }] } };
  for (const broken of [
    { get snapshot() { throw Error('snapshot read'); } },
    { snapshot: { bad() {} } },
  ]) {
    const builds = [broken, valid];
    const fixtures = createSettingsFixtures(() => builds.shift());
    assert.throws(() => fixtures.snapshot(), /snapshot read|could not be cloned/);
    assert.deepEqual(fixtures.board(), valid);
  }
  const builds = [
    { snapshot: valid.snapshot, get history() { throw Error('history read'); } },
    { snapshot: null },
    valid,
  ];
  const fixtures = createSettingsFixtures(() => builds.shift());
  assert.deepEqual(fixtures.snapshot(), valid.snapshot);
  assert.throws(() => fixtures.board({ executor: false }), /Settings snapshot/);
  assert.throws(() => fixtures.board(), /history read/);
  assert.deepEqual(fixtures.board(), valid);
});

test('Settings rejects unmasked hints without echoing them and refuses ambiguous executor overrides', () => {
  const hint = 'DU1234567';
  assert.throws(() => designSnapshot(undefined, { hint }), error => {
    assert.match(error.message, /masked Settings account hint/);
    assert.ok(!error.message.includes(hint));
    return true;
  });
  assert.throws(() => designSnapshot(undefined, { executor: 'false' }), /boolean Settings executor/);
});

test('Settings keeps the cached design isolated across real boards, snapshots and long-form edits', () => {
  const fleet = designFleet();
  fleet.cadence.wakeWindows[0].days.pop();
  fleet.quota.codex.reservePct = 99;
  const long = longFleet();
  assert.equal(long.cadence.wakeWindows[0].days.length, 5);
  assert.equal(long.quota.codex.reservePct, 15);
  assert.notEqual(long.cadence.deskWatch, designFleet().cadence.deskWatch);

  const fixtures = createSettingsFixtures();
  const original = fixtures.snapshot();
  const first = fixtures.board();
  assert.equal(first.snapshot.totals, first.history.points.at(-1).totals);
  first.snapshot.totals.equity.amount = '0.00';
  first.history.points.pop();
  const next = fixtures.board();
  assert.deepEqual(next.snapshot, original);
  assert.equal(next.snapshot.totals, next.history.points.at(-1).totals);
  assert.equal(next.history.points.length, first.history.points.length + 1);
  next.snapshot.desks.pop();
  assert.deepEqual(fixtures.snapshot(), original);
  assert.equal(fixtures.board({ hint: null, executor: false }).snapshot.brokerAccount.accountHint, undefined);
});

test('Settings validates sweep widths before resizing and restores emulation after a failed pointer change', async () => {
  const widths = [], themes = [];
  let pointer = TOUCH;
  const page = {
    s(method, params) {
      if (method === 'Emulation.setDeviceMetricsOverride') widths.push(params.width);
      if (method === 'Emulation.setEmulatedMedia') themes.push(params.features[0].value);
    },
    evaluate(source) { if (source.includes('matchMedia')) return pointer; },
  };
  const resize = await createSettingsSweep(page, 'dark');
  for (const width of [0, -1, 1.5, '390', Infinity, NaN]) await assert.rejects(resize(width), /sweep width/);
  assert.equal(await resize(390), TOUCH);
  await assert.rejects(resize(820), /pointer/);
  assert.equal(await resize(400), TOUCH);
  pointer = MOUSE;
  assert.equal(await resize(810), MOUSE);
  assert.deepEqual(widths, [390, 820, 400, 810]);
  assert.deepEqual(themes, ['dark', 'dark', 'dark', 'dark']);
});

test('Settings rejects a missing or empty crop before requesting a screenshot', async () => {
  for (const selector of ['', ' ', false, 1, []]) await assert.rejects(settingsPng({}, selector), /screenshot selector/);
  for (const box of [null, { width: 0, height: 44 }, { width: 390, height: 0 }]) {
    const page = {
      evaluate: source => runInNewContext(source, {
        document: { querySelector: () => box && { getBoundingClientRect: () => box } },
      }),
      s() { assert.fail('requested an invalid crop'); },
    };
    await assert.rejects(settingsPng(page, '#probe'), /missing or empty: #probe/);
  }
});

test('Settings refuses empty PNGs and unusable control centres', async () => {
  for (const data of ['', undefined, '!!!']) await assert.rejects(settingsPng({ s: () => ({ data }) }), /Empty screenshot/);
  for (const fields of [{ left: NaN }, { width: 0 }, { height: Infinity }]) {
    const box = { top: 200, bottom: 240, height: 40, left: 10, width: 60, ...fields };
    const page = { evaluate: source => runInNewContext(source, {
      innerHeight: 768, document: { querySelector: () => ({ getBoundingClientRect: () => box }) },
    }) };
    await assert.rejects(controlCentre(page, '#submit'), /Invalid control bounds: #submit/);
  }
});

test('Settings drains a pending resize after a failed second pointer read and reconfigures on retry', async () => {
  const paint = Promise.withResolvers();
  let reads = 0, themes = 0, finished = false;
  const page = {
    s(method) { if (method === 'Emulation.setEmulatedMedia') themes++; },
    async evaluate(source) {
      if (source.includes('matchMedia')) {
        if (++reads === 4) throw new Error('pointer disconnected');
        return MOUSE;
      }
      if (source.includes('window.__settleSweep(820, 900)')) return paint.promise;
    },
  };
  const resize = await createSettingsSweep(page, 'light');
  await resize(810);
  const failure = assert.rejects(resize(820), /pointer disconnected/).then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 4);
  assert.equal(finished, false);
  paint.resolve();
  await failure;
  assert.equal(await resize(830), MOUSE);
  assert.equal(themes, 2);
});

test('Settings reports the selector for invalid crop geometry or a control lost while scrolling', async () => {
  let removed = false;
  const page = {
    evaluate: source => runInNewContext(source, {
      innerHeight: 900, scrollX: 0, scrollY: 0,
      document: { querySelector: () => removed ? null : {
        getBoundingClientRect: () => ({ top: 1000, bottom: 1040, left: NaN, width: 100, height: 40 }),
        scrollIntoView() { removed = true; },
      } },
      requestAnimationFrame(fn) { fn(); },
      setTimeout(fn) { fn(); },
    }),
    s() { assert.fail('requested an invalid crop'); },
  };
  await assert.rejects(settingsPng(page, '#section'), /bounds: #section/);
  await assert.rejects(controlCentre(page, '#submit'), /Missing control: #submit/);
});

test('Settings skips scrolling only for fully visible, hittable fixed controls outside the scrolling dialog body', async () => {
  const icon = {};
  async function measure({ top = 710, hit = icon, position = 'fixed', body = false, panel = true } = {}) {
    const events = [];
    const button = {
      parentElement: { closest: selector => panel && selector === '#editbar, dialog[open]' ? {} : null },
      closest: selector => body && selector === '.dlg-b' ? {} : null,
      contains: node => node === icon,
      getBoundingClientRect() {
        events.push('read');
        return { top, bottom: top + 40, height: 40, left: 10, right: 70, width: 60 };
      },
      scrollIntoView({ block }) { events.push(block); },
    };
    const page = { evaluate: source => runInNewContext(source, {
      innerWidth: 1024, innerHeight: 768,
      document: {
        querySelector: () => button,
        elementFromPoint: (x, y) => { assert.deepEqual([x, y], [40, top + 20]); return hit; },
      },
      getComputedStyle: () => ({ position }),
      requestAnimationFrame(fn) { events.push('frame'); fn(); },
      setTimeout(fn, ms) { events.push(ms); top = 360; fn(); },
    }) };
    functionalWaits(page);
    return { ...await controlCentre(page, '#reviewBtn'), events };
  }
  assert.deepEqual(await measure(), { x: 40, y: 730, events: ['read'] });
  for (const options of [{ hit: {} }, { panel: false }, { position: 'static' }, { body: true }, { top: 740 }]) {
    assert.deepEqual(await measure(options), {
      x: 40, y: 380, events: ['read', 'center', 'frame', 'frame', 0, 'read'],
    });
  }
});

const scanFleet = runInNewContext(`(${fleetSettingsControls.toString()})`);
function expectControls(root, expected, message) {
  // The preview DOM groups selector lists by selector. Browsers return each
  // matching element once, in tree order, even when several selectors match.
  const found = scanFleet({
    querySelectorAll(selector) {
      if (!selector.includes(',')) return root.querySelectorAll(selector);
      const parts = selector.split(',').map(part => part.trim());
      return root.querySelectorAll('*').filter(node => parts.some(part => node.matches(part)));
    },
  });
  assert.ok(Array.isArray(found));
  assert.equal(found.length, expected.length, message);
  expected.forEach((node, i) => assert.ok(found[i] === node, `Wrong control at ${i}: ${message ?? node.id}`));
}

test('P5 scans cold Settings with Account start closed or open and catches each stray control', async t => {
  const doc = htmlDocument('<nav id="setNav"></nav><main id="setMain"></main><nav id="systemNav"></nav><main id="systemMain"></main>');
  doc.documentElement = { dataset: {} };
  const previous = globalThis.document;
  try {
    globalThis.document = doc;
    const page = await builders('settings.js', ['buildSkeleton', 'renderFields'], 'p5-cold', 'addTerms(M.FIELD_TERMS);');
    page.buildSkeleton();
    page.renderFields(true);
  } finally { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; }

  const main = doc.querySelector('#setMain'), form = main.querySelector('#accountStartForm');
  const inputs = main.querySelectorAll('input'), date = form.querySelector('#accountStartDate');
  assert.deepEqual(inputs.map(node => node.id), ['accountStartAmount', 'accountStartDate', 'accountStartClear', 'accountStartConfirmed']);
  assert.ok(main.querySelectorAll('[data-value]').some(node => node.textContent === 'Not available'));
  for (const input of inputs) Object.defineProperty(input, 'value', { get() { assert.fail('Read an Account value'); } });
  assert.ok(form.hidden);
  expectControls(main, []);
  form.hidden = false;
  form.querySelector('#accountStartReviewBox').hidden = false;
  expectControls(main, []);
  form.querySelector('#accountStartClear').checked = true;
  for (const field of [inputs[0], date]) field.setAttribute('disabled', '');
  expectControls(main, []);
  form.hidden = true;
  expectControls(doc.querySelector('#systemMain'), []);

  for (const [target, html] of [
    ['#set-account', '<input hidden disabled>'],
    ['#accountStartForm', '<select hidden disabled></select>'],
    ['#accountStartForm', '<input id="accountStartDate" type="date">'],
    ['#set-account', '<button data-bump="1" hidden></button>'],
    ['#set-cadence', '<button data-switch="quota.behavior.amber"></button>'],
    ['#set-cadence', '<button data-wday="0"></button>'],
    ['#set-cadence', '<button data-wdesk="0"></button>'],
  ]) await t.test(`${target} ${html}`, () => {
    const parent = main.querySelector(target);
    parent.insertAdjacentHTML('afterbegin', html);
    const extra = parent.firstElementChild;
    // Neither date can be trusted when the same form contains two.
    try { expectControls(main, extra.id === date.id ? [extra, date] : [extra]); }
    finally { extra.remove(); }
    expectControls(main, []);
  });
});

const fleetMarkers = [
  ['role', 'switch'], ['class', 'tog'], ['data-bump', '1'], ['data-wwdel', '0'],
  ['data-field', 'desks.maxBusyDesks'], ['data-ww', '0'], ['data-switch', 'quota.behavior.amber'],
  ['data-wday', '0'], ['data-wdesk', '0'],
];

test('P5 identifies hidden and disabled fleet controls once each in document order', () => {
  const doc = htmlDocument(`<main id="setMain"><section id="set-account"><form id="accountStartForm">
    <button id="wwAdd" hidden disabled></button><textarea hidden disabled></textarea>
    ${fleetMarkers.map(([name, value]) => `<button ${name}="${value}" hidden disabled></button>`).join('')}
    <select hidden disabled></select><input hidden disabled>
    <input data-field data-ww><button role="switch" class="tog" data-switch data-wday data-wdesk></button>
  </form></section></main>`);
  const form = doc.querySelector('form');
  expectControls(doc, form.querySelectorAll('*'));
});

test('P5 only exempts correctly typed Account inputs owned by the real form and free of fleet markers', () => {
  const amount = '<input id="accountStartAmount" type="text">';
  const form = `<form id="accountStartForm">${amount}</form>`;
  const section = `<section id="set-account">${form}</section>`;
  const doc = htmlDocument(`<main id="setMain">${section}</main>`), input = doc.querySelector('input');
  expectControls(doc, []);
  for (const [name, value] of [...fleetMarkers, ['form', 'another'], ['type', 'number']]) {
    input.setAttribute(name, value);
    expectControls(doc, [input], name);
    input.removeAttribute(name);
    expectControls(doc, []);
  }
  // Browsers also expose the resolved owner, which can differ from the
  // ancestor form. The preview DOM normally only has the form attribute.
  input.form = doc.querySelector('form');
  expectControls(doc, []);
  input.form = null;
  expectControls(doc, [input]);
  for (const html of [
    form, `<section id="set-account">${amount}</section>`,
    section.replace(form, `<form id="accountStartForm"></form>${amount}`),
    section.replace(amount, `<section id="set-cadence">${amount}</section>`),
    section.replace('accountStartForm', 'another'), section.replaceAll('form', 'div'),
    section.replace('set-account', 'set-cadence'), section.replaceAll('section', 'div'),
    section.replace(amount, '<select id="accountStartAmount"></select>'),
    section.replace(amount, '<input id="accountStartDate"><input id="accountStartClear" type="date"><input id="accountStartConfirmed">'),
    section + section, section.replace(form, form + form), section.replace(amount, amount + amount),
  ]) {
    const root = htmlDocument(`<main id="setMain">${html}</main>`);
    expectControls(root, root.querySelectorAll('input, select'), html);
  }
});

test('P5 scans System roots independently with no Account exception or matches on read-only actions', () => {
  const doc = htmlDocument(`<main id="setMain"><input></main><div id="scr-system">
    <nav><a data-sec="set-log">Log</a></nav><main id="systemMain">
      <button data-log-outcome="all"></button><button data-themeopt="light"></button><button data-term="mode"></button>
      <div data-row><code data-key></code><span data-value></span><span data-saved></span></div>
    </main></div>`);
  const screen = doc.querySelector('#scr-system'), main = doc.querySelector('#systemMain');
  for (const root of [screen, main]) expectControls(root, []);
  main.insertAdjacentHTML('afterbegin', `<section id="set-account">
    <span data-ww="0"></span><form id="accountStartForm"><input id="accountStartAmount"></form>
    <span data-field="desks.maxBusyDesks"></span></section>`);
  const unexpected = [main.querySelector('[data-ww]'), main.querySelector('input'), main.querySelector('[data-field]')];
  for (const root of [screen, main]) expectControls(root, unexpected);
  main.firstElementChild.remove();
  for (const root of [screen, main]) expectControls(root, []);
});
