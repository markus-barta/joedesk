import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { decimalUnits } from '../contracts/decimal.mjs';
import { valid } from '../scripts/browser/board.mjs';
import { collapsedMoneySummariesOk, launchDeskBrowser, setDeskDisclosures } from '../scripts/browser/desk-disclosures.mjs';
import { htmlDocument } from './fixtures/preview-dom.mjs';

const { compactDesk, deskOpen, compactExposure } = await import('../public/joe/desk.js');
const { boardStates } = await import('../public/joe/board-state.js');
const row = (desk, amount, currency = 'EUR') => ({
  desk, scope: 'stage0', symbol: 'ABC', quantity: '1', side: 'long', marketValue: { amount, currency },
});
const fresh = (...value) => ({ state: 'fresh', value });
const feeds = { data: { value: valid.data } };
const now = valid.data.receivedAt;
const states = boardStates(feeds, now);
const render = (positions, id = 'j', changes = {}) => htmlDocument(compactDesk({
  now, feeds, states: { ...states, positions }, ...changes,
}, id)).querySelector('[data-desk-open]');
const words = text => text.replace(/\s+/g, ' ');

test('the compact desk row counts its own positions and adds gross worth across longs and shorts', () => {
  const cell = fresh(row('j', '6000'), row('joe', '210.36', 'USD'),
    { ...row('j', '-4000'), side: 'short', quantity: '-2', symbol: 'DEF' },
    { ...row('j', '2400'), symbol: 'GHI', quantity: '0.00000001' },
    { ...row('j', '500'), quantity: '-0.00000000' }, row(null, '100'),
    { ...row('j', '900'), scope: 'legacy' }, { ...row(null, '700'), scope: 'keep' });
  const before = structuredClone(cell);
  for (const positions of [cell, fresh(...cell.value.toReversed())]) {
    assert.deepEqual(deskOpen(positions, 'j'), { count: 3, total: decimalUnits('12400'), currency: 'EUR' });
    const label = render(positions);
    assert.equal(words(label.textContent), '3 open · € 12,4k');
    assert.equal(words(label.getAttribute('title')), '3 open positions · Gross exposure € 12.400,00');
    assert.equal(label.getAttribute('aria-label'), label.getAttribute('title'));
    assert.equal(words(render(positions, 'joe').textContent), '1 open · $ 210,36');
    assert.equal(render(positions, 'joel'), null);
  }
  assert.deepEqual(cell, before);
});

test('round the exact total once, including compact unit boundaries and large values', () => {
  const pair = fresh(row('j', '12000.004'), row('j', '449.99599999'));
  assert.equal(words(render(pair).textContent), '2 open · € 12,4k');
  assert.equal(words(compactExposure(decimalUnits('12450'), 'EUR')), '€ 12,5k');
  assert.equal(words(compactExposure(decimalUnits('999949.99999999'), 'EUR')), '€ 999,9k');
  assert.equal(words(compactExposure(decimalUnits('999950'), 'EUR')), '€ 1M');
  const big = deskOpen(fresh(row('j', '9007199254740993.004'), row('j', '0.001')), 'j');
  assert.equal(big.total, decimalUnits('9007199254740993.005'));
  assert.equal(words(compactExposure(big.total, big.currency)), '€ 9e15');
});

test('missing, stale or mixed-currency worth cannot produce a partial total', () => {
  for (const change of [{ marketValue: null }, { marketValue: { amount: 'invalid', currency: 'EUR' } },
    { reasons: { marketValue: 'position_stale' } }, row('j', '30', 'USD')]) {
    const cell = fresh(row('j', '100'), { ...row('j', '30'), ...change }, row('joe', '2000'));
    const label = render(cell);
    assert.equal(words(label.textContent), '2 open');
    assert.equal(label.getAttribute('title'), '2 open positions · Gross exposure unavailable');
    assert.equal(words(render(cell, 'joe').textContent), '1 open · € 2k');
  }
});

test('no readout for a flat desk, uncertain sizes, an untrusted panel or a missing paper clock', () => {
  const a = row('j', '100'), current = fresh(a);
  for (const cell of [fresh(), fresh({ ...a, quantity: '0' }), fresh(a, { ...a, quantity: null }),
    fresh({ ...a, reasons: { quantity: 'position_stale' } }), { ...current, value: null },
    { ...current, state: 'stale' }, { ...current, retained: true }, { ...current, reason: 'auth_required' }]) {
    assert.equal(render(cell), null);
  }
  assert.equal(render(current, 'j', { now: null }), null);
  assert.equal(render(current, 'j', { feeds: { data: { value: { ...valid.data, mode: undefined } } } }), null);
  assert.equal(words(render(states.positions).textContent), '1 open · $ 40,00');
  const empty = { ...states.positions, value: [] };
  assert.equal(render(empty), null, 'the raw snapshot cannot refill an empty panel');
});

test('a malformed disclosure cannot leave earlier desks partially expanded', async () => {
  const clicked = [];
  const document = { querySelectorAll: () => ['false', 'true', null].map((state, index) => ({
    dataset: { deskDisclosure: ['j', 'joe', 'joel'][index] },
    getAttribute: () => state, click: () => clicked.push(index),
  })) };
  const page = { evaluate: source => runInNewContext(source, { document }) };
  await assert.rejects(setDeskDisclosures(page, true), /aria-expanded=null for joel/);
  assert.deepEqual(clicked, []);
});

test('Desk browser isolates temporary downloads until exit and cleans up failed launches', async t => {
  const { CI, TMPDIR } = process.env;
  t.after(() => {
    if (CI === undefined) delete process.env.CI;
    else process.env.CI = CI;
  });
  process.env.CI = 'true';
  for (const outcome of ['spawn failed', 'launch rejected', 'started']) {
    let dir;
    const pending = launchDeskBrowser(({ commandTimeout }) => {
      dir = process.env.TMPDIR;
      assert.notEqual(dir, TMPDIR);
      assert.ok(existsSync(dir));
      assert.ok(commandTimeout > 0);
      if (outcome === 'spawn failed') throw Error(outcome);
      if (outcome === 'launch rejected') return Promise.reject(Error(outcome));
      return { async close() {
        await Promise.resolve();
        assert.ok(existsSync(dir), 'the running browser still owns its files');
      } };
    });
    assert.equal(process.env.TMPDIR, TMPDIR, 'the parent environment is restored before yielding');
    if (outcome === 'started') await (await pending).close();
    else await assert.rejects(pending, { message: outcome });
    assert.equal(existsSync(dir), false);
  }
});

test('collapsed money checks fail closed on missing controls, visibility or viewport data', () => {
  const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, painted: true });
  const controls = ['j', 'joe', 'joel', 'account'].map(key => {
    const warning = key === 'account' ? 'Open result: not exact' : 'Today: not exact';
    return { key, warning, detail: warning, accessible: warning, icon: '#i-info', hidden: true, visible: false, expanded: 'false',
      ...box(14, 900, 362, 66), labelBox: box(40, 944, 326, 14), svgBox: box(24, 945, 12, 12), useBox: box(25.5, 946.5, 9, 9) };
  });
  const horizontal = { inner: 390, scroll: 390 };
  assert.equal(collapsedMoneySummariesOk({ controls, horizontal }, true), true);
  for (const bad of [null, {}, { controls }, { controls, horizontal: { inner: Infinity, scroll: 390 } },
    { controls, horizontal: { inner: '390', scroll: '390' } }]) {
    assert.equal(collapsedMoneySummariesOk(bad, true), false);
  }
  for (const change of [{ detail: null }, { visible: undefined }, { hidden: 'false' }, { key: 'joe' },
    { painted: undefined }, { width: NaN }, { bottom: 900 }, { left: -2 }, { expanded: 'true' }]) {
    assert.equal(collapsedMoneySummariesOk({ controls: controls.with(0, { ...controls[0], ...change }), horizontal }, true), false);
  }
  for (const name of ['labelBox', 'svgBox', 'useBox']) {
    const part = controls[0][name];
    for (const invalid of [undefined, null, {}, { ...part, painted: 'true' }, { ...part, painted: false },
      { ...part, left: null }, { ...part, top: -Infinity }, { ...part, right: NaN }, { ...part, bottom: undefined },
      { ...part, width: '12' }, { ...part, height: 0 }, { ...part, right: part.left - 1 }, { ...part, width: part.width + 2 }]) {
      const bad = controls.with(0, { ...controls[0], [name]: invalid });
      assert.equal(collapsedMoneySummariesOk({ controls: bad, horizontal }, true), false, name);
    }
  }
});
