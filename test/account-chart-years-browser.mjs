// Real keyboard and pointer input on the loopback paper board. The browser
// and UTC are both still in December for the Vienna New Year's close.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTOR, NOW, advance, at, scenario, startBoard } from '../scripts/browser/board.mjs';
import { closeBoardRun } from '../scripts/browser/board-run.mjs';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { THEMES, VIEWPORTS, configure, functionalWaits, load, screenshot, settle, waitFor } from '../scripts/browser/shots.mjs';
import { emptyAccountCloses, emptyAccountHistory } from '../server/account-history.mjs';
import { close, words } from './fixtures/account-fixtures.mjs';

function recorded() {
  const short = emptyAccountHistory(), daily = emptyAccountCloses();
  short.generatedAt = short.receivedAt = NOW;
  const october = year => close(year + '-10-13', year + '-10-13T12:00:00.000Z', '30000');
  daily.days = [october(2015), october(2020), october(2025),
    close('2026-01-01', '2025-12-31T23:30:00.000Z', '31500'), october(2026)];
  return { short, daily };
}

const keys = { Tab: 9, Home: 36, End: 35, ArrowLeft: 37, ArrowRight: 39, '+': 187, '0': 48 };
async function press(page, key, shift = false) {
  const code = key === '+' ? 'Equal' : key === '0' ? 'Digit0' : key;
  const input = { key, code, windowsVirtualKeyCode: keys[key], modifiers: shift ? 8 : 0 };
  await page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...input });
  await page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...input });
}

// Serialized into Chrome. Check the actual text bounds as well as the page:
// a chip can spill out of the change row without widening the viewport.
function chartState() {
  const $ = s => document.querySelector(s), chart = $('#acctChart'), chip = $('#acctChange .acct-rng'), tip = $('#acctTip.on');
  const fits = (el, parent) => {
    const box = el.getBoundingClientRect(), outer = parent.getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(el);
    return box.width > 0 && box.height > 0 && box.left >= outer.left - 1 && box.right <= outer.right + 1 &&
      box.top >= outer.top - 1 && box.bottom <= outer.bottom + 1 && el.scrollWidth <= el.clientWidth &&
      el.scrollHeight <= el.clientHeight && [...text.getClientRects()].every(r =>
        r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1);
  };
  return {
    focused: document.activeElement.id, tip: tip?.innerText, live: $('#acctLive').textContent,
    x: Number($('#acctChart .xh').getAttribute('x1')), label: chart.getAttribute('aria-label'),
    chip: chip.innerText, title: chip.title, amount: $('#acctChange .bn').textContent, pct: $('#acctChange .acct-pct')?.textContent,
    strip: $('#acctStrip').hasAttribute('data-off') ? null :
      [...$('#acctStrip').querySelectorAll('[role=slider]')].map(e => e.getAttribute('aria-valuetext')),
    height: $('#acctHero').offsetHeight,
    fits: document.documentElement.scrollWidth <= document.documentElement.clientWidth &&
      fits(chip, $('#acctChange')) && (!tip || fits(tip, chart)),
  };
}

function reading(state, expected) {
  assert.equal(state.focused, 'acctChart');
  assert.equal(state.tip, state.live);
  assert.equal(words(state.live), expected);
}

const first = 'Tue 13 Oct 2015 · last value of the day\n€ 30.000,00 at 14:00 Vienna time';
const second = 'Tue 13 Oct 2020 · last value of the day\n€ 30.000,00 at 14:00 Vienna time';

test('Account distinguishes Vienna years through inspection, window moves, refresh and sign-out', async t => {
  const { history, snapshot } = scenario(NOW, { historyFrom: at(NOW, -30), outage: [] });
  const board = await startBoard({ history, accountHistory: recorded() });
  let browser;
  t.after(() => closeBoardRun(browser, [board]));
  board.setNow(NOW);
  await board.push(snapshot);
  browser = await launch({ commandTimeout: 30000 });
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR }, timeZone: 'America/New_York' });
  functionalWaits(page);
  await page.s('Emulation.setFocusEmulationEnabled', { enabled: true });
  const read = async () => {
    const state = await readAfterPaint(page, '', `(${chartState})()`);
    assert.ok(state.fits, JSON.stringify(state));
    return state;
  };
  const key = async (name, shift) => { await press(page, name, shift); return read(); };
  const select = async range => {
    await settle(page, `document.querySelector('[data-acct-range="${range}"]').click();
      document.querySelector('[data-acct-range="All"]').focus();
      document.getElementById('acctChart').scrollIntoView({ block: 'center' })`);
    return key('Tab');
  };

  const views = [VIEWPORTS[0], VIEWPORTS[2], { ...VIEWPORTS[2], name: '360', width: 360 }];
  for (const view of views) for (const theme of THEMES) {
    await configure(page, view, theme);
    await load(page, board.url, 'desk', { direct: true });
    await settle(page, `document.querySelector('[data-desk-disclosure="whole"]').click()`);
    await waitFor(page, `document.querySelector('#acctHero').dataset.history === 'ok'`);
    const settings = await page.evaluate(`[innerWidth, getComputedStyle(document.documentElement).colorScheme,
      Intl.DateTimeFormat().resolvedOptions().timeZone, document.querySelector('#acctLive').getAttribute('aria-live')]`);
    assert.deepEqual(settings, [view.width, theme, 'America/New_York', 'polite']);

    const all = await select('All');
    assert.match(all.label, /everything recorded, in euros/);
    assert.deepEqual([all.chip, all.title, words(all.amount), words(all.pct)], ['All', 'Everything recorded', '+€1.482,75', '+4,94 %']);
    if (view.mobile) {
      assert.equal(all.strip, null);
      assert.ok(all.height <= 440);
    } else assert.deepEqual(all.strip.map(words), ['13 Oct 2015 – now Vienna time, of 4019 days loaded, following the newest',
      'From Tue 13 Oct 2015, 14:00 Vienna time', 'To Wed 14 Oct 2026, 19:42 Vienna time, the newest']);

    const home = await key('Home'), next = await key('ArrowRight');
    reading(home, first);
    reading(next, second);
    assert.ok(next.x > home.x);
    if (process.env.JOED_QA_DIR) await screenshot(page, view, join(process.env.JOED_QA_DIR, `years-${view.width}-${theme}.png`), { selector: '#acctHero' });
    reading(await key('ArrowRight'), 'Mon 13 Oct 2025 · last value of the day\n€ 30.000,00 at 14:00 Vienna time');
    reading(await key('ArrowRight'), 'Thu 1 Jan 2026 · last value of the day\n€ 31.500,00 at 00:30 Vienna time');

    // The left edge clamps to the first close. Halfway to the second
    // Tuesday is a gap: there is no intervening value to interpolate.
    const { left, top, height } = await page.evaluate(`document.querySelector('#acctChart').getBoundingClientRect().toJSON()`);
    const hover = async x => {
      await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: left + x, y: top + height / 2 });
      return read();
    };
    assert.equal((await hover(home.x - 1)).tip, home.tip);
    const gap = await hover((home.x + next.x) / 2);
    assert.match(words(gap.tip), /^\w{3} \d+ \w{3} 2018, \d\d:\d\d Vienna time\nNo value recorded here$/);
    assert.equal(gap.live, '');
    await page.s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });

    const zoom = await key('+', true);
    assert.equal(words(zoom.live), 'Showing 14 Jun 2019 – now Vienna time');
    assert.match(words(zoom.label), /zoomed: 14 Jun 2019 – 14 Oct 2026 Vienna time/);
    assert.deepEqual([words(zoom.chip), words(zoom.title)], ['since 13 Oct 2020', 'Change from 13 Oct 2020 to now']);
    const pan = await key('ArrowLeft', true);
    assert.equal(words(pan.live), 'Showing 19 Sep 2018 – 19 Jan 2026 Vienna time');
    assert.equal(words(pan.chip), view.mobile ? '13Oct2020–1Jan2026' : '13 Oct 2020 – 1 Jan 2026');
    assert.equal(words(pan.title), 'Change from 13 Oct 2020 to 1 Jan 2026');
    assert.deepEqual([words(pan.amount), words(pan.pct)], ['+€1.500,00', '+5,00 %']);
    const older = await key('Home', true);
    assert.equal(words(older.live), 'Showing 13 Oct 2015 – 13 Feb 2023 Vienna time');
    assert.equal(words(older.chip), view.mobile ? '13Oct2015–13Oct2020' : '13 Oct 2015 – 13 Oct 2020');
    assert.equal(words(older.title), 'Change from 13 Oct 2015 to 13 Oct 2020');
    assert.deepEqual([words(older.amount), words(older.pct)], ['€0,00', '0,00 %']);
    if (!view.mobile) {
      assert.deepEqual(older.strip.map(words), ['13 Oct 2015 – 13 Feb 2023 Vienna time, of 4019 days loaded',
        'From Tue 13 Oct 2015, 14:00 Vienna time', 'To Mon 13 Feb 2023, 00:48 Vienna time']);
      // Move the overview to the newest edge, then use both handles to
      // narrow it to the oldest three days without losing the year.
      assert.equal((await key('Tab')).focused, 'acctWin');
      assert.deepEqual((await key('End')).strip, zoom.strip);
      await key('Tab');
      assert.deepEqual((await key('Home')).strip, all.strip);
      await key('Tab');
      assert.deepEqual((await key('Home')).strip.map(words), ['13 Oct 2015 – 16 Oct 2015 Vienna time, of 4019 days loaded',
        'From Tue 13 Oct 2015, 14:00 Vienna time', 'To Fri 16 Oct 2015, 14:00 Vienna time']);
    }

    await select('1M');
    const month = await key('Home', true);
    assert.equal(words(month.live), 'Showing 13 Oct 2015 – 12 Nov 2015 Vienna time');
    assert.match(words(month.label), /zoomed: 13 Oct 2015 – 12 Nov 2015 Vienna time/);
    reading(await key('Home'), first);
    for (const state of [zoom, pan, older, month]) assert.equal(state.height, all.height);
    assert.equal(words((await key('0')).live), 'Showing 13 Oct 2015 – now Vienna time');
  }

  board.setNow(at(NOW, 10));
  const next = advance(snapshot, board.clock(), snapshot.seq + 1);
  next.brokerAccount.equity.amount = '31000';
  await board.push(next);
  await page.evaluate(`window.__joedesk.refresh('state')`);
  reading(await key('End'), 'Wed 14 Oct 2026 · so far today\n€ 31.000,00 at 19:42 Vienna time');
  await page.evaluate('window.__joedesk.refreshAccount()');
  reading(await key('End'), 'Wed 14 Oct 2026 · last value of the day\n€ 31.000,00 at 19:42 Vienna time');
  await key('+', true);
  await key('Home', true);
  const retained = await key('Home');
  reading(retained, first);
  await page.setHeaders({});
  await page.evaluate(`window.__joedesk.refresh('state')`);
  await waitFor(page, `document.querySelector('#app[data-last-known][inert] #acctHero[data-frozen]')`);
  const frozen = await key('ArrowRight');
  assert.equal(frozen.tip, undefined, 'sign-out dismisses the tooltip');
  assert.equal(await page.evaluate(`document.querySelector('#acctChart .xh').getAttribute('visibility')`), 'hidden');
  for (const prop of ['live', 'x', 'label', 'chip', 'title', 'amount', 'pct']) assert.equal(frozen[prop], retained[prop], prop);
  assert.deepEqual(page.errors, []);
});
