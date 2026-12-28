import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { acceptSnapshot } from '../contracts/accept.mjs';
import { at, ingress } from '../scripts/browser/board.mjs';
import { WIDE_FONT } from '../scripts/browser/gate.mjs';
import { deskRankingInitial, deskRankingSnapshot, mixedDesksOk, mixedHeaderOk, phaseBChecks, phaseBInspection,
  phaseBMoneyFailure, phaseBViews, readPhaseBRefresh, showPhaseB } from '../scripts/browser/phase-b.mjs';
import { functionalWaits } from '../scripts/browser/shots.mjs';

const fixtures = JSON.parse(readFileSync(new URL('../fixtures/phase-b.json', import.meta.url)));
const Node = { ELEMENT_NODE: 1, TEXT_NODE: 3 };

// Build the displayed values from the fixture records independently of the
// browser check. Only exact Today and Since start have a Results link.
function fixtureAmount(value) {
  if (value === null) return '—';
  assert.equal(value.currency, 'EUR');
  const n = Number(value.amount);
  return (n < 0 ? '−' : n > 0 ? '+' : '') + '€' + Math.abs(n).toFixed(2).replace('.', ',');
}

function moneyPage(mixed, width, mutate) {
  const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const node = (selector, parentElement, box) => ({
    selector, parentElement, box, style: {}, nodeType: Node.ELEMENT_NODE,
    matches(name) { return this.selector === name; },
    closest(name) {
      for (let e = this; e; e = e.parentElement) if (e.selector === name) return e;
      return null;
    },
    getBoundingClientRect() { return this.box; },
    checkVisibility({ opacityProperty, visibilityProperty }) {
      for (let e = this; e; e = e.parentElement) {
        if (e.style.display === 'none' || opacityProperty && e.style.opacity === '0' ||
            visibilityProperty && e.style.visibility === 'hidden') return false;
      }
      return true;
    },
  });
  const { desks } = mixed ? fixtures.mixed : fixtures.exact;
  const order = mixed ? ['joel', 'joe', 'j'] : ['j', 'joel', 'joe'];
  const figures = order.flatMap((id, rank) => {
    const { money } = desks.find(d => d.id === id);
    const card = node('.dcard');
    card.id = 'desk-' + id;
    const row = node('.dnums', card);
    row.children = [node('div', row), node('div', row), node('div', row)];
    return [money.dayPnl, money.openPnl, money.totalPnl].map((value, i) => {
      const x = 10 + i * width / 3, y = rank * 900 - 100.25;
      const line = node('.v', row.children[i], rect(x, y, 100, 26));
      const parent = value && i !== 1 ? node('.fig-link', line) : line;
      const figure = node('.bn', parent, rect(x, y, 100, 26));
      figure.textContent = fixtureAmount(value);
      const text = (str, left) => ({ nodeType: Node.TEXT_NODE, textContent: str,
        ink: rect(left, y - 0.25, 8 * str.length, 26.5) });
      figure.childNodes = [];
      if (value) {
        const [sign, digits] = figure.textContent.split('€');
        if (sign) figure.childNodes.push(node('svg', figure, rect(x, y + 10, 6, 6)), text(sign, x + 8));
        // Chrome counts the baseline-aligned unit box (4..30) in the
        // whole-figure range. Only its text (10..23) is painted there.
        const unit = node('.u', figure, rect(x + 16, y + 4, 6, 26));
        unit.textContent = '€';
        unit.ink = rect(x + 16, y + 10, 6, 13);
        figure.childNodes.push(unit, text(digits, x + 24));
      } else figure.childNodes.push(text('—', x + 2));
      return figure;
    });
  });
  mutate?.(figures.at(-1), figures);
  return {
    Node, innerWidth: width, __audit: { rects: () => [] },
    document: {
      documentElement: { scrollWidth: width },
      querySelector: () => null, getElementById: () => null,
      querySelectorAll: selector => selector === '.dnums .v .bn' ? figures : [],
      createRange() {
        let selected;
        return { selectNodeContents(el) { selected = el; },
          getBoundingClientRect() {
            if (!selected.textContent) return rect(0, 0, 0, 0);
            if (!selected.childNodes) return selected.ink;
            const boxes = selected.childNodes.map(n => n.box ?? n.ink);
            const left = Math.min(...boxes.map(r => r.left)), top = Math.min(...boxes.map(r => r.top));
            return rect(left, top, Math.max(...boxes.map(r => r.right)) - left, Math.max(...boxes.map(r => r.bottom)) - top);
          } };
      },
    },
  };
}

test('AC-36 checks all nine fixture amounts across rankings, links, direct values and mixed recovery', async () => {
  for (const width of [360, 1440]) {
    const inspection = phaseBInspection(true);
    const exact = runInNewContext(phaseBInspection(false), moneyPage(false, width)).money;
    const context = moneyPage(true, width);
    const initial = runInNewContext(inspection, context).money;
    context.window = { __joedesk: { refresh() { context.document = moneyPage(false, width).document; } } };
    context.requestAnimationFrame = context.setTimeout = fn => fn();
    const page = { evaluate: source => runInNewContext(source, context) };
    const recovered = (await readPhaseBRefresh(page, 'true', inspection)).money;
    for (const [money, mixed, state] of [[exact, false, 'initial'], [initial, true, 'initial'], [recovered, true, 'recovered']]) {
      assert.equal(money.length, 9);
      assert.equal(phaseBMoneyFailure(money, mixed, state), null);
      for (const [i, amount] of money.entries()) {
        const wrong = money.with(i, { ...amount, text: '€7' });
        assert.match(phaseBMoneyFailure(wrong, mixed, state), /expected .*got "€7"/);
      }
    }
    assert.match(phaseBMoneyFailure(initial, true, 'recovered'), /expected −€5,00, got "—"/);
    assert.match(phaseBMoneyFailure(recovered, true, 'initial'), /desk-j Today: expected —, got "\+€50,00"/);
    const asciiMinus = exact.map(m => ({ ...m, text: m.text.replace('−', '-') }));
    const signedZero = exact.map(m => ({ ...m, text: m.text === '€0,00' ? '+€0,00' : m.text }));
    assert.match(phaseBMoneyFailure(asciiMinus, false, 'initial'), /desk-joe Today: expected −€5,00/);
    assert.match(phaseBMoneyFailure(signedZero, false, 'initial'), /desk-joel Open: expected €0,00/);
  }
});

test('AC-36 rejects missing, empty, hidden, translated and substituted ninth amounts including a withheld dash', () => {
  for (const width of [360, 1440]) for (const mixed of [false, true]) {
    const label = mixed ? 'desk-j Since start' : 'desk-joe Since start';
    const reject = (change, reason) => {
      const { money } = runInNewContext(phaseBInspection(mixed), moneyPage(mixed, width, change));
      assert.match(phaseBMoneyFailure(money, mixed, 'initial'), new RegExp(`^${label}: ${reason}`));
    };
    reject((last, all) => all.pop(), 'missing');
    reject(last => { last.textContent = ''; }, 'expected');
    reject(last => { last.style.opacity = '0'; }, 'hidden');
    reject(last => { last.parentElement.style.opacity = '0'; }, 'hidden');
    reject(last => { last.style.visibility = 'hidden'; }, 'hidden');
    reject(last => { last.closest('.v').parentElement.style.display = 'none'; }, 'hidden');
    reject(last => {
      for (const r of [last.box, ...last.childNodes.flatMap(n => [n.box, n.ink]).filter(Boolean)]) {
        r.top -= 40; r.bottom -= 40;
      }
    }, 'line inset -40');
    reject(last => { last.textContent = '€7'; }, 'expected .*got "€7"');
    reject((last, all) => { last.textContent = all[0].textContent; }, 'expected');
  }
});

test('AC-36 requires distinct owned slots even at count nine and fails closed on incomplete evidence', () => {
  const read = mutate => runInNewContext(phaseBInspection(false), moneyPage(false, 360, mutate)).money;
  const foreign = read(last => { last.closest('.dcard').id = 'desk-other'; });
  const duplicate = read((last, all) => { last.parentElement = all.at(-2).parentElement; });
  assert.equal(foreign.length, 9);
  assert.equal(duplicate.length, 9);
  assert.match(phaseBMoneyFailure(foreign, false, 'initial'), /desk-other Today/);
  assert.match(phaseBMoneyFailure(duplicate, false, 'initial'), /desk-joe Open: duplicate/);
  const orphan = read(last => { last.parentElement = null; });
  assert.match(phaseBMoneyFailure(orphan, false, 'initial'), /unexpected desk or slot/);
  const money = read();
  const bad = item => money.with(0, item);
  for (const evidence of [undefined, null, {}, [], bad(null), bad({}), [...money, money[0]],
    bad({ ...money[0], text: [money[0].text] }), bad({ ...money[0], visible: 1 }),
    ...Object.keys(money[0]).map(field => bad({ ...money[0], [field]: undefined }))]) {
    assert.ok(phaseBMoneyFailure(evidence, false, 'initial'));
  }
});

test('AC-36 distinguishes the unit span’s baseline offset from real overflow and keeps strict margins and height', () => {
  const reject = (change, reason) => {
    const page = moneyPage(false, 1440, last => {
      const [arrow, sign, unit, digits] = last.childNodes;
      change({ box: last.box, line: last.closest('.v').box, arrow: arrow.box, sign: sign.ink, unit, digits: digits.ink });
    });
    const { money } = runInNewContext(phaseBInspection(false), page);
    assert.match(phaseBMoneyFailure(money, false, 'initial'), reason);
  };
  reject(({ digits }) => { digits.width = 0; }, /invalid ink/);
  reject(({ digits }) => { digits.height = 0; }, /invalid ink/);
  reject(({ digits }) => { digits.top = NaN; }, /invalid contents/);
  reject(({ box }) => { box.right = Infinity; }, /invalid box/);
  reject(({ line }) => { line.bottom = -Infinity; }, /invalid line/);
  reject(({ box }) => { box.height = 25.99; }, /height 25.99px/);
  reject(({ box, digits }) => { digits.left = box.left - 0.01; }, /text margins/);
  reject(({ box, digits }) => { digits.right = box.right + 0.01; }, /text margins/);
  reject(({ box, unit }) => { unit.box.left = box.left - 0.01; }, /text margins/);
  reject(({ box, unit }) => { unit.ink.right = box.right + 0.01; }, /text margins/);
  reject(({ box, digits }) => { digits.bottom = box.bottom + 2; }, /line inset -2px/);
  reject(({ box, arrow }) => { arrow.top = box.top - 2; }, /line inset -2px/);
  reject(({ box, sign }) => { sign.top = box.top - 2; }, /line inset -2px/);
  reject(({ box, unit }) => { unit.ink.bottom = box.bottom + 4; }, /line inset -4px/);
  reject(({ unit }) => { unit.style.opacity = '0'; }, /hidden/);
});

test('Phase B refreshes once and measures after both frames even if readiness comes late', async () => {
  for (const late of [false, true]) {
    const events = [];
    let ready = !late;
    const context = {
      window: { __joedesk: { async refresh(kind) { await Promise.resolve(); events.push(kind); } } },
      ready() { events.push('ready'); const seen = ready; ready = true; return seen; },
      requestAnimationFrame(fn) { events.push('frame'); fn(); },
      setTimeout(fn, delay) { events.push(delay); fn(); },
      measure() { events.push('measure'); return 0; },
    };
    const page = { evaluate(source) { events.push('call'); return runInNewContext(source, context); } };
    assert.equal(await readPhaseBRefresh(page, 'ready()', 'measure()'), 0);
    assert.deepEqual(events, ['call', 'state', 'ready', ...(late ? ['call', 'ready', 'call'] : []), 'frame', 'frame', 0, 'measure']);
  }
});

test('mixed evidence cannot pass via text coercion or throw on a missing panel', () => {
  const name = 'Today: not exact · start-of-day value missing';
  const view = { j: 'desk ledger not reconciled', joe: 'Joe', joel: '+€5,00', joeDay: { name, title: name },
    joeStatus: null, joeBars: 'Last sessions', headerTone: 'warn', headerReason: 'open_unavailable_rth',
    details: 'Desk values are not exact. Exact for Joel; not exact for J · desk ledger not reconciled; not exact for Joe · start-of-day value missing' };
  assert.ok(mixedHeaderOk(view) && mixedDesksOk(view));
  assert.equal(mixedHeaderOk({ ...view, details: [view.details] }), false);
  assert.equal(mixedDesksOk({ ...view, j: [view.j] }), false);
  assert.equal(mixedHeaderOk(null), false);
  assert.equal(mixedDesksOk(null), false);
});

test('Phase B never repeats a completed probe that returns null', async () => {
  let calls = 0;
  const page = { evaluate(source) {
    calls++;
    return runInNewContext(source, {
      window: { __joedesk: { refresh() {} } },
      requestAnimationFrame: fn => fn(), setTimeout: fn => fn(),
    });
  } };
  assert.equal(await readPhaseBRefresh(page, 'true', 'null'), null);
  assert.equal(calls, 1);
});

test('Phase B waits for a pending inbox push after emulation fails and retains both errors', async () => {
  const push = Promise.withResolvers(), inbox = Error('inbox'), pointer = Error('pointer');
  let finished = false;
  const failed = assert.rejects(phaseBChecks({
    newBoard: () => ({ setNow() {}, push: () => push.promise }),
    page: { s() { throw pointer; } },
  }), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [inbox, pointer]);
    return true;
  }).then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, false);
  push.reject(inbox);
  await failed;
});

test('Phase B ingress copies isolate changes between fonts, boards, and ranking visits', () => {
  for (const mixed of [false, true]) {
    const views = phaseBViews(mixed);
    views[0].data.desks.find(d => d.id === 'joel').money.equity.amount = 'changed';
    const { desks } = mixed ? fixtures.mixed : fixtures.exact;
    for (const { data } of views.slice(1)) assert.deepEqual(data.desks, desks);
    assert.deepEqual(phaseBViews(mixed)[0].data.desks, desks);
  }
  assert.deepEqual(deskRankingInitial(0), ingress(fixtures.exact));
  for (const index of [-1, 0.25, NaN, '0']) assert.throws(() => deskRankingInitial(index), /ranking visit/);
});

test('Phase B keeps both fonts and themes at every width, isolating mixed recoveries and the phone layout', () => {
  const expected = [1440, 1024, 390, 360].flatMap(width =>
    ['light', 'dark'].flatMap(theme => [null, WIDE_FONT].map(font => [width, theme, font])));
  for (const mixed of [false, true]) {
    const views = phaseBViews(mixed);
    assert.deepEqual(views.map(v => [v.viewport.width, v.theme, v.font]), expected);
    const fixture = mixed ? fixtures.mixed : fixtures.exact;
    let previous = null;
    for (const [index, { data, reuse }] of views.entries()) {
      assert.equal(reuse, !mixed && index !== 0 && index !== 8);
      if (!reuse) previous = null;
      previous = acceptSnapshot('data', data, previous, fixture.receivedAt);
      assert.equal(previous.status, 200);
      assert.deepEqual(previous.value, { ...fixture, seq: fixture.seq + (mixed ? 0 : index % 8) });
    }
  }
});

test('each ranking interaction restores Joe before a fresh ten-second change on the same board', () => {
  const original = ingress(fixtures.exact);
  assert.deepEqual(deskRankingInitial(0), original);
  let previous = null;
  // The phone runs three interactions per theme, the longest sequence.
  for (let i = 0; i < 6; i++) {
    const initial = deskRankingInitial(i), next = deskRankingSnapshot(initial);
    assert.equal(initial.desks.find(d => d.id === 'joe').money.totalPnl.amount, '-25');
    assert.equal(next.desks.find(d => d.id === 'joe').money.totalPnl.amount, '300');
    assert.equal(initial.pnlSources.day.periodStart, original.pnlSources.day.periodStart);
    assert.equal(initial.safety.gateway.checkedAt, initial.generatedAt);
    assert.ok(initial.positions.rows.every(row => row.updatedAt === initial.generatedAt));
    assert.equal(next.generatedAt, at(initial.generatedAt, 10));
    for (const data of [initial, next]) {
      previous = acceptSnapshot('data', data, previous, data.generatedAt);
      assert.equal(previous.status, 200, previous.reason);
    }
  }
});

test('Phase B waits for the intended document, resets the wide font and settles both fresh and reused views', async t => {
  const url = 'http://fixture/joe/', events = [];
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  let open = false;
  const button = { getAttribute: () => String(open), click() { open = true; events.push('open'); } };
  const context = {
    location: { href: 'http://previous/joe/#desk' },
    document: {
      readyState: 'complete', body: { dataset: { screen: 'desk' } },
      documentElement: { dataset: { ready: '1' }, style: { setProperty: (key, value) => events.push([key, value]) } },
      fonts: { get ready() { events.push('fonts'); return Promise.resolve(); } },
      querySelector: () => open ? null : button, querySelectorAll: () => [button],
    },
    window: { scrollTo: (x, y) => events.push([x, y]), __joedesk: { refresh: kind => events.push(kind) } },
    requestAnimationFrame(fn) { events.push('frame'); fn(); },
    setTimeout(fn) { fn(); },
  };
  const page = {
    async s(method, params) { if (method === 'Page.navigate') events.push(params.url); },
    async evaluate(source) {
      const value = await runInNewContext(source, context);
      if (value === false && context.location.href !== url + '#desk') {
        events.push('previous document rejected');
        context.location.href = url + '#desk';
      }
      return value;
    },
  };
  functionalWaits(page);
  await showPhaseB(page, url, { reuse: false, font: WIDE_FONT });
  assert.deepEqual(events.splice(0), [url + '#desk', 'previous document rejected', [0, 0],
    ['--font', WIDE_FONT], 'fonts', 'open', 'frame', 'frame']);
  await showPhaseB(page, url, { reuse: true, font: null });
  assert.deepEqual(events, [[0, 0], ['--font', ''], 'state', 'fonts', 'frame', 'frame']);
});
