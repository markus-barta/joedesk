import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { at, coupledUnavailable, fixture, ingress, singleMissingDesk, startBoard, valid } from '../scripts/browser/board.mjs';
import { closeBoardRun, reloadSignedOut, withFixtureClock, withPendingHistory } from '../scripts/browser/board-run.mjs';
import { heroWordingFixtures } from '../scripts/browser/hero-wording-fixtures.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const { createFeed } = await import('../public/joe/feed.js');
const { stateLine } = await import('../public/joe/account.js');
const { heroProblemCaption, refreshEstimate } = await import('../scripts/browser/desk-checks.mjs');
const p3 = readFileSync(new URL('../scripts/browser-p3.mjs', import.meta.url), 'utf8');

test('JOED-95 resets all simultaneous observations and leaves room for the entire phone outage before the next visit', () => {
  const code = p3.slice(p3.indexOf('function estimateVisit('), p3.indexOf('const rects = selectors'));
  const visit = runInNewContext(code + 'estimateVisit', { at });
  const initial = ingress(valid.data), sessionOpen = fixture('b-session-open-estimate').payload.pnlSources.day;
  const template = JSON.stringify({ initial, sessionOpen });
  let prior;
  for (let i = 0; i < 4; i++) {
    const step = visit(template, valid.data.receivedAt, i);
    if (prior) {
      assert.ok(step.now > at(prior.now, 160));
      assert.ok(step.initial.seq > prior.initial.seq + 5);
    }
    assert.equal(step.initial.generatedAt, step.now);
    assert.equal(step.initial.safety.gateway.checkedAt, step.now);
    assert.equal(step.estimate.pnlSources.day.observedAt, step.now);
    assert.equal(step.estimate.pnlSources.day.periodStart, sessionOpen.periodStart);
    assert.equal(step.estimate.pnlSources.day.method, 'session-open-estimate');
    assert.deepEqual(step.recovery, step.initial);
    assert.equal(step.recovery.pnlSources.day.method, initial.pnlSources.day.method);
    step.estimate.seq++;
    step.estimate.generatedAt = at(step.now, 1);
    assert.equal(step.initial.generatedAt, step.now);
    prior = step;
  }
});

test('P3 keeps the exact 404 age, value and reason across a second boundary, only in fixture documents', async t => {
  const f = fixture('d-routing-stub'), receipt = valid.data.receivedAt;
  let elapsed = 0, script, timer, missing;
  const page = {
    async s(method, params) {
      if (method === 'Page.addScriptToEvaluateOnNewDocument') {
        script = params.source;
        return { identifier: 'clock' };
      }
      assert.equal(method, 'Page.removeScriptToEvaluateOnNewDocument');
      assert.equal(params.identifier, 'clock');
      script = null;
    },
  };
  t.mock.method(performance, 'now', () => timer.now());
  t.mock.method(globalThis, 'fetch', async () => missing ? Response.json({ ok: false }, { status: 404 })
    : Response.json({ serverNow: receipt, feeds: { data: { value: valid.data } } }));
  const load = async () => {
    timer = { now: () => elapsed };
    if (script) runInNewContext(script, { performance: timer });
    const feed = createFeed(() => {});
    t.after(feed.stop);
    missing = false;
    await feed.refreshState();
    missing = true;
    return feed;
  };
  await withFixtureClock(page, async () => {
    const feed = await load();
    for (elapsed of [999, 1000, 1001, 2500]) {
      await feed.refreshState();
      const ctx = feed.select(), account = ctx.states.paperAccount;
      assert.equal(ctx.now, receipt);
      assert.notEqual(ctx.now, f.now);
      assert.deepEqual(account, { state: 'broken', reason: f.transportReason, ageSeconds: 0,
        retained: true, valueReceivedAt: receipt, value: valid.data.brokerAccount.equity });
      const expected = 'Last good value, 0\u00a0s ago · not found on the board server';
      assert.equal(stateLine(account).text, expected);
      const caption = heroProblemCaption(ctx, 'hero.day');
      assert.equal(caption.section, true);
      assert.equal(htmlDocument(caption.text).textContent, expected);
    }
  });
  const next = await load();
  elapsed += 1000;
  await next.refreshState();
  assert.equal(stateLine(next.select().states.paperAccount).text, 'Last good value, 1\u00a0s ago · not found on the board server');
});

test('a failed fixture unregisters the document clock before reporting its error', async () => {
  const events = [];
  const page = { async s(method) { events.push(method); return { identifier: 'clock' }; } };
  await assert.rejects(withFixtureClock(page, async () => {
    await Promise.resolve();
    events.push('fixture');
    throw Error('load failed');
  }), /load failed/);
  assert.deepEqual(events, ['Page.addScriptToEvaluateOnNewDocument', 'fixture', 'Page.removeScriptToEvaluateOnNewDocument']);
  const load = Error('navigation failed'), cleanup = Error('disconnected');
  page.s = async method => {
    if (method === 'Page.removeScriptToEvaluateOnNewDocument') throw cleanup;
    return { identifier: 'clock' };
  };
  await assert.rejects(withFixtureClock(page, () => { throw load; }), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [load, cleanup]);
    return true;
  });
});

test('slow History resumes the intercepted read, removes its deadline and restores routing on failure', async t => {
  const probe = Error('probe'), resume = Error('continue request'), release = Error('disable');
  const events = [];
  let hold, timer;
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    assert.equal(delay, 15000);
    timer = callback;
    return timer;
  });
  t.mock.method(globalThis, 'clearTimeout', id => {
    assert.equal(id, timer);
    timer = undefined;
  });
  for (const mode of ['early', 'late', 'navigation failure', 'timeout', 'all fail']) {
    const pending = withPendingHistory(([rule]) => {
      assert.equal(rule.path, 'history.json');
      hold = () => rule.hold(async () => {
        await Promise.resolve();
        events.push('resume');
        if (mode === 'all fail') throw resume;
      });
      return () => { events.push('release'); if (mode === 'all fail') throw release; };
    }, () => {
      events.push('navigate');
      if (mode === 'late') setImmediate(hold);
      else if (mode === 'timeout') setImmediate(() => timer());
      else hold();
      if (mode === 'navigation failure') throw probe;
    }, () => {
      events.push('observe');
      assert.equal(timer, undefined);
      if (mode === 'all fail') throw probe;
      return 'observed';
    });
    if (mode === 'timeout') await assert.rejects(pending, /History request was not intercepted/);
    else if (mode === 'navigation failure') await assert.rejects(pending, error => error === probe);
    else if (mode === 'all fail') await assert.rejects(pending, error => {
      assert.deepEqual(error.errors[0].errors, [probe, resume]);
      assert.equal(error.errors[1], release);
      return true;
    });
    else assert.equal(await pending, 'observed');
    assert.equal(timer, undefined);
    const middle = mode === 'timeout' ? [] : mode === 'navigation failure' ? ['resume'] : ['observe', 'resume'];
    assert.deepEqual(events.splice(0), ['navigate', ...middle, 'release']);
  }
});

test('a sign-in reload cannot finish on the previous reload or before the new board starts', async t => {
  const polls = [];
  let click, clicks = 0;
  const context = {
    window: { __joedesk: { refresh() {} } },
    document: {
      documentElement: { dataset: { ready: '1' } },
      querySelector(selector) {
        assert.equal(selector, '#signedOutBanner [data-sign-in-reload]');
        return { click() { clicks++; context.window = {}; } };
      },
      getElementById: () => ({ hidden: false }),
    },
    performance: { getEntriesByType: () => [{ type: 'reload' }] },
    setTimeout(fn, delay) { assert.equal(delay, 0); click = fn; },
  };
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  await reloadSignedOut({ evaluate(source) {
    const result = runInNewContext(source, context);
    if (source.startsWith('Boolean(')) {
      polls.push(result);
      if (polls.length === 1) click();
      else context.window.__joedesk = { refresh() {} };
    }
    return result;
  } });
  assert.deepEqual(polls, [false, false, true]);
  assert.equal(clicks, 1);
});

test('all five derived Desk snapshots are independent and use the same receipt and observation times', () => {
  const original = structuredClone(valid.data);
  const cases = [singleMissingDesk, coupledUnavailable, ...Object.values(heroWordingFixtures(valid.data))];
  assert.equal(cases.length, 5);
  for (const make of cases) {
    const f = make(), next = make();
    assert.equal(f.payload.seq, original.seq + 1);
    assert.equal(f.expectedStatus, 200);
    assert.equal(f.receivedAt, at(original.receivedAt, 30));
    assert.equal(f.now, at(f.receivedAt, 9));
    assert.equal(f.payload.generatedAt, f.receivedAt);
    assert.equal(f.payload.safety.gateway.checkedAt, f.receivedAt);
    assert.equal('receivedAt' in f.payload, false);
    for (const source of Object.values(f.payload.pnlSources)) {
      assert.equal(source.observedAt, source.status === 'unavailable' ? null : f.receivedAt);
    }
    f.payload.desks[0].money.totalPnl = 'changed';
    assert.deepEqual(make(), next);
    assert.notEqual(next.payload.desks[0].money.totalPnl, 'changed');
  }
  assert.deepEqual(valid.data, original);
});

test('a frozen inbox rejects receipt drift before accepting the next sequence', async t => {
  const board = await startBoard();
  t.after(() => board.close());
  const now = valid.data.receivedAt;
  board.setNow(now);
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ receivedAt: at(now, 1) }));
  await assert.rejects(board.push(ingress(valid.data)), {
    message: `browser data inbox: expected frozen receipt ${now}, got ${at(now, 1)}`,
  });
  fetch.mock.restore();
  assert.equal((await board.push(ingress(valid.data))).body.receivedAt, now);
});

test('board failure, Chrome, stores and workers all report, even when join already rejected', async () => {
  const [check, chrome, store, worker] = ['check', 'Chrome', 'store', 'worker'].map(message => Error(message));
  const events = [];
  const browser = { close() { events.push('browser'); throw chrome; } };
  const boards = [{ close() { events.push('board'); throw store; } }];
  const workers = { async join() { events.push('join'); throw worker; } };
  await assert.rejects(closeBoardRun(browser, boards, { workers, runErrors: [check] }), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [check, chrome, store, worker]);
    return true;
  });
  assert.deepEqual(events, ['browser', 'board', 'join']);
  await assert.rejects(closeBoardRun(null, [], { workers, runErrors: [worker] }), error => error === worker);
});

test('one estimate refresh waits for both frames and reads all boxes, icons, marks and amounts together', async () => {
  const events = [];
  const box = (left, right) => ({ left, right, top: 0, bottom: 26, height: 26 });
  const mark = {
    textContent: 'Estimated', getBoundingClientRect: () => box(50, 90),
    getAttribute: name => ({ role: 'img', 'aria-label': 'Estimated from the session open' })[name] ?? null,
    closest: () => null, hasAttribute: () => false,
  };
  const icon = { nodeType: 1, getBoundingClientRect: () => box(44, 52) };
  mark.parentElement = { childNodes: [{ nodeType: 3, textContent: 'Today' }, icon, mark], getBoundingClientRect: () => box(0, 100) };
  const amount = { textContent: '+€10', getBoundingClientRect: () => box(0, 100) };
  const hidden = { ...mark, hidden: true };
  const heights = [44, 43, 44];
  const document = {
    querySelectorAll(selector) {
      if (selector === '.estimate-mark') return [mark, hidden];
      if (selector === '.desk-row') return heights.map(height => ({ getBoundingClientRect: () => ({ height }) }));
      assert.equal(selector, '.dnums .v > .bn, .dnums .v > .fig-link > .bn');
      return [amount];
    },
    querySelector(selector) {
      if (selector === '#desk-j .dnums > div') return { dataset: { state: 'broken' } };
      if (selector === '#desk-j .compact-state[aria-label^="Broken"]') return icon;
      if (selector === '#desk-j .compact-figure .bn') return amount;
      if (selector.endsWith(' > .compact-label') || selector.endsWith(' > .term[data-term="today"]')) return null;
      throw Error(selector);
    },
    createRange() {
      let rect;
      return {
        selectNode(node) { assert.equal(node.textContent, 'Today'); rect = box(0, 40); },
        selectNodeContents(node) { assert.equal(node, amount); rect = box(1, 101); },
        getBoundingClientRect: () => rect,
      };
    },
  };
  const page = { evaluate(source) {
    events.push('evaluate');
    return runInNewContext(source, {
      document, getComputedStyle: () => ({ fontSize: '10px', color: 'rgb(0, 0, 0)' }),
      window: { __joedesk: { async refresh() { await Promise.resolve(); events.push('refreshed'); } } },
      requestAnimationFrame(done) { events.push('frame'); done(); },
      setTimeout(done, delay) { events.push(delay); done(); },
      __audit: { visible: e => !e.hidden, parseColor: () => ({ a: 1 }), rects([selector]) {
        if (selector !== '#desk-j') return [];
        events.push('boxes');
        return [{ key: '#desk-j#0', top: 2, height: 26 }];
      } },
    });
  } };
  const read = async phase => {
    const result = await refreshEstimate(page, ['#desk-j'], phase);
    assert.deepEqual(events.splice(0), ['evaluate', 'refreshed', 'frame', 'frame', 0, 'boxes']);
    assert.deepEqual(structuredClone(result.boxes), [{ key: '#desk-j#0', top: 2, height: 26 }]);
    return result;
  };
  const kept = await read('kept');
  assert.equal(kept.icon, true);
  const rejected = { owner: null, text: 'Estimated', role: 'img', label: null, ariaLabel: 'Estimated from the session open',
    size: 10, title: null, contained: true, separate: false };
  assert.deepEqual(structuredClone(kept.marks), [
    { ...rejected, problems: ['outside a desk Today label', 'expected session open at 06:00'] },
    { ...rejected, problems: ['outside a desk Today label', 'invisible text', 'expected session open at 06:00'] },
  ]);
  assert.deepEqual(structuredClone(kept.money), [{ text: '+€10', left: 1, right: -1, height: 26 }]);
  amount.textContent = '—';
  assert.equal((await read('kept')).icon, false);
  assert.equal((await read('exact')).marks, 2, 'even hidden marks must disappear on recovery');
  assert.equal((await read('restored')).targets, false);
  heights[1] = 44;
  assert.equal((await read('restored')).targets, true);
  heights.pop();
  assert.equal((await read('restored')).targets, false);
});

// Use the gate's actual two verdicts without starting its browser runner.
const checkMarks = p3.slice(p3.indexOf('const checkMarks ='), p3.indexOf("const fresh = await refresh(9, 'fresh')"));
const audit = readFileSync(new URL('../scripts/browser/audit.js', import.meta.url), 'utf8');
const { boardStates } = await import('../public/joe/board-state.js');
const { compactDesk, deskCard, toggleDeskDisclosure } = await builders('desk.js', ['deskCard'], 'joed-95');
const order = ['joel', 'j', 'joe'];
for (const id of order) toggleDeskDisclosure(id);

function estimateMarkup(phase) {
  const data = structuredClone(valid.data), start = data.receivedAt;
  const feeds = { data: { value: data } };
  const now = at(start, { fresh: 9, exact: 9, stale: 70, kept: 85, restored: 160 }[phase]);
  if (phase !== 'exact') data.pnlSources.day = fixture('b-session-open-estimate').payload.pnlSources.day;
  let prior;
  if (phase === 'kept') {
    prior = boardStates(feeds, at(start, 70));
    data.receivedAt = data.generatedAt = data.safety.gateway.checkedAt = at(start, 80);
    for (const bag of [data.totals, ...data.desks.map(d => d.money)]) {
      bag.dayPnl = null;
      (bag.reasons ??= {}).dayPnl = 'source_unavailable';
    }
    data.pnlSources.day = { ...data.pnlSources.day, status: 'unavailable', observedAt: null, reason: 'source_unavailable' };
  }
  if (phase === 'restored') data.receivedAt = data.generatedAt = data.safety.gateway.checkedAt = at(start, 90);
  const ctx = { feeds, now, states: boardStates(feeds, now, prior) };
  return order.map(id => `<article id="desk-${id}" class="dcard">
    <div class="compact-row">${compactDesk(ctx, id)}</div>
    <div class="desk-detail disclosure-body" id="detail-${id}">${deskCard(ctx, id)}</div></article>`).join('');
}

// Supply the preview DOM's missing selector and layout operations. Open,
// Since and unrelated labels have just as much room for a mark as Today.
function measureEstimate(document) {
  const query = document.querySelectorAll.bind(document);
  document.querySelectorAll = selector => {
    if (selector.startsWith('#acctHero:has(')) return [];
    if (selector.includes(', ')) return selector.split(', ').flatMap(document.querySelectorAll);
    const prefix = selector.match(/^(.*)\[aria-label\^="([^"]+)"\]$/);
    if (prefix) return query(prefix[1]).filter(e => e.getAttribute('aria-label')?.startsWith(prefix[2]));
    const [root, ...children] = selector.split(' > ');
    return children.reduce((nodes, part) => nodes.flatMap(n => n.children.filter(c => c.matches?.(part))), query(root));
  };
  const box = (left, right, height = 26) => ({ left, right, top: 0, bottom: height, width: right - left, height });
  for (const e of document.querySelectorAll('*')) {
    e.nodeType = 1;
    e.isConnected = true;
    e.childNodes = e.children.map(c => typeof c === 'string' ? { nodeType: 3, textContent: c } : c);
    e.getBoundingClientRect = () => {
      if (e.matches('.estimate-mark')) return box(50, 90);
      if (e.matches('.term')) return box(0, 30);
      if (e.matches('.compact-state') || e.matches('.cell-state')) return box(32, 46);
      return box(0, 100, e.matches('.desk-row') ? 44 : 26);
    };
  }
  document.createRange = () => {
    let rect;
    return { selectNode() { rect = box(0, 30); }, selectNodeContents() { rect = box(1, 99); }, getBoundingClientRect: () => rect };
  };
}

// Each mutation starts from a new copy of the same rendered phase.
const markup = new Map();
async function estimateReading(phase, mutate = () => {}) {
  if (!markup.has(phase)) markup.set(phase, estimateMarkup(phase));
  const document = htmlDocument(markup.get(phase));
  const context = {
    document, Element: document.constructor, scrollY: 0,
    getComputedStyle: e => ({ color: 'rgb(20, 30, 40)', fontSize: '10px', opacity: '1', ...e.style }),
    window: { __joedesk: { refresh() {} } }, requestAnimationFrame: done => done(),
    setTimeout(done) {
      mutate(document);
      measureEstimate(document);
      done();
    },
  };
  runInNewContext(audit, context);
  context.__audit = context.window.__audit;
  const page = { evaluate: source => runInNewContext(source, context) };
  const step = structuredClone(await refreshEstimate(page, ['.dcard', '.compact-label', '.dnums .k', '.dnums .v'], phase));
  if (phase === 'exact' || phase === 'restored') return step;
  const checks = {};
  runInNewContext(checkMarks + 'checkMarks(phase, step)', { tag: 'VM', phase, step, check(key, message, ok) { checks[key] = ok; } });
  assert.equal(checks['AC-36'], true);
  if (phase !== 'fresh') assert.equal(step.icon, true);
  return { ...step, ok: checks.fixtures };
}

test('JOED-95 reads six distinct Today owners in shuffled desks through exact recovery and an outage', async () => {
  const fresh = await estimateReading('fresh');
  const exact = await estimateReading('exact');
  assert.equal(exact.marks, 0);
  assert.deepEqual(exact.boxes, fresh.boxes);
  const residual = await estimateReading('exact', d =>
    d.querySelector('#desk-j .dnums .k').insertAdjacentHTML('afterbegin', '<span class="estimate-mark" hidden>Estimated</span>'));
  assert.equal(residual.marks, 1);
  const stale = await estimateReading('stale'), kept = await estimateReading('kept');
  const restored = await estimateReading('restored');
  assert.equal(restored.targets, true);
  assert.deepEqual(restored.boxes, stale.boxes);
  assert.deepEqual(kept.boxes, stale.boxes);
  for (const step of [fresh, stale, kept]) {
    assert.equal(step.ok, true);
    assert.deepEqual(step.marks.map(m => m.owner), order.flatMap(id => [`${id}.compact`, `${id}.detail`]));
    assert.ok(step.marks.every(m => m.label === 'Estimated from the session open at 06:00'));
    assert.equal(step.money.length, 9);
  }
});

test('JOED-95 rejects misplaced, missing, duplicate and unrelated marks even with fitting boxes', async () => {
  const clean = await estimateReading('fresh');
  const reject = async (reason, mutate, count = 6) => {
    const step = await estimateReading('fresh', mutate);
    assert.equal(step.marks.length, count, reason);
    assert.equal(step.ok, false, reason);
    assert.deepEqual(step.boxes, clean.boxes, reason);
    assert.deepEqual(step.money, clean.money, reason);
  };
  for (const id of order) {
    for (const term of ['open', 'since']) await reject(`${id} detail on ${term}`, d => {
      const card = d.querySelector(`#desk-${id}`);
      card.querySelector(`.dnums [data-term="${term}"]`).parentElement.insertBefore(card.querySelector('.dnums .estimate-mark'), null);
    });
    await reject(`${id} compact on Since`, d => {
      const card = d.querySelector(`#desk-${id}`);
      card.querySelector('[data-compact-value="totalPnl"] .compact-label').insertBefore(card.querySelector('.compact-label .estimate-mark'), null);
    });
  }
  const detail = d => d.querySelector('#desk-j .dnums .estimate-mark');
  await reject('missing', d => detail(d).remove(), 5);
  await reject('two on one desk', d => d.querySelector('#desk-joe .dnums .k').insertBefore(detail(d), null));
  await reject('unrelated', d => d.querySelector('#desk-j h3').insertBefore(detail(d), null));
  await reject('nested inside the Today label', d => {
    const label = d.querySelector('#desk-j .compact-label');
    label.insertAdjacentHTML('afterbegin', '<span class="other">Other</span>');
    label.querySelector('.other').insertBefore(label.querySelector('.estimate-mark'), null);
  });
  await reject('wrong desk', d => d.querySelector('#desk-j').setAttribute('id', 'desk-joe'));
  await reject('wrong disclosure', d => d.querySelector('#desk-j .desk-row').setAttribute('data-desk-disclosure', 'joe'));
  await reject('wrong compact value', d => d.querySelector('#desk-j .compact-figure').setAttribute('data-compact-value', 'totalPnl'));
  await reject('wrong detail body', d => d.querySelector('#detail-j').setAttribute('id', 'detail-joe'));
  await reject('wrong term', d => d.querySelector('#desk-j [data-term="today"]').setAttribute('data-term', 'open'));
  await reject('wrong term text', d => { d.querySelector('#desk-j [data-term="today"]').textContent = 'Open'; });
  await reject('wrong compact text', d => { d.querySelector('#desk-j .compact-label').children[0] = 'Since'; });
  await reject('extra hidden mark', d =>
    d.querySelector('#desk-j h3').insertAdjacentHTML('afterbegin', '<span class="estimate-mark" hidden>Estimated</span>'), 7);
  assert.equal((await estimateReading('fresh')).ok, true);
});

test('JOED-95 requires visible text and the full accessible Vienna time on every mark', async () => {
  const damage = {
    hidden: e => { e.hidden = true; },
    transparent: e => { e.style.color = 'rgba(0, 0, 0, 0)'; },
    unmeasured: e => { e.style.color = ''; },
    inaccessible: e => e.setAttribute('aria-hidden', 'true'),
    ancestor: e => e.parentElement.setAttribute('aria-hidden', 'true'),
    inert: e => e.parentElement.setAttribute('inert', ''),
    overridden: e => e.setAttribute('aria-labelledby', 'desk-j'),
    missing: e => e.removeAttribute('aria-label'),
    incomplete: e => e.setAttribute('aria-label', 'Estimated from the session open'),
    wrong: e => e.setAttribute('aria-label', 'Estimated from the session open at 12:34'),
    suffix: e => e.setAttribute('aria-label', 'Estimated from the session open at 06:00 UTC'),
    text: e => { e.textContent = 'Estimate'; },
    role: e => e.removeAttribute('role'),
    size: e => { e.style.fontSize = '9px'; },
    title: e => e.setAttribute('title', 'Estimated'),
  };
  for (const [reason, change] of Object.entries(damage)) {
    for (const slot of ['.compact-label', '.dnums']) {
      const step = await estimateReading('kept', d => change(d.querySelector(`#desk-joe ${slot} .estimate-mark`)));
      assert.equal(step.marks.length, 6);
      assert.equal(step.ok, false, `${slot} ${reason}`);
    }
  }
  assert.equal((await estimateReading('kept')).ok, true);
});
