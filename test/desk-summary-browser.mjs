// Loopback board, real feed transitions and Chrome layout. Run with node --test.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACTOR, NOW, at, fixture, ingress, scenario, startBoard, valid } from '../scripts/browser/board.mjs';
import { closeBoardRun, withFixtureClock } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { deskScopeText, launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { readAfterPaint } from '../scripts/browser/gate.mjs';
import { designResults, withTradeSummaries } from '../scripts/browser/results.mjs';
import { THEMES, VIEWPORTS, configure, functionalWaits, load, screenshotBytes, settle, waitFor } from '../scripts/browser/shots.mjs';

test('expanded desk summaries wrap cleanly on phones and stay visible through feed changes', async t => {
  const browser = await launchDeskBrowser();
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  const { snapshot, history } = scenario();
  // Use the week for the trade generator. The snapshot seeds the live board.
  board = await startBoard();
  board.setNow(NOW);
  await board.push(snapshot);
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  const phone = { width: 360, height: 844, mobile: true };
  const desktop = { width: 1440, height: 900, mobile: false };
  await configure(page, phone, 'light');
  await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));

  async function checkLayout(view, theme, action = '') {
    const { viewport, fits, expanded, deskText, lines } = await readAfterPaint(page, action, `({
      viewport: [innerWidth, innerHeight, getComputedStyle(document.documentElement).colorScheme],
      fits: document.documentElement.scrollWidth <= innerWidth,
      expanded: [...document.querySelectorAll('.desk-row')].map(b => b.getAttribute('aria-expanded')),
      deskText: document.querySelector('#desks').innerText,
      lines: [...document.querySelectorAll('#desks .desk-summary')].map(el => {
        const css = getComputedStyle(el), box = el.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        return { id: el.closest('.dcard').id, text: el.innerText, quiet: !!el.closest('.drow'),
          wrapped: range.getBoundingClientRect().height > parseFloat(css.lineHeight),
          fits: box.height > 0 && box.left >= 0 && box.right <= innerWidth &&
            el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight &&
            css.textOverflow !== 'ellipsis' && css.whiteSpace === 'normal' };
      })
    })`);
    assert.deepEqual(viewport, [view.width, view.height, theme]);
    assert.deepEqual(expanded, ['true', 'true', 'true']);
    assert.doesNotMatch(deskText, /after fees/i);
    assert.deepEqual(lines.map(line => line.id).sort(), ['desk-j', 'desk-joe', 'desk-joel']);
    assert.ok(lines.every(line => line.fits && line.text), JSON.stringify(lines));
    assert.ok(fits);
    return lines;
  }
  const initial = await checkLayout(phone, 'light', `document.querySelectorAll('.desk-row').forEach(button => button.click())`);
  assert.ok(initial.every(line => line.text.includes('Trade history is unavailable')));
  const record = designResults(NOW, { history });
  delete record.receivedAt;
  record.trades = record.trades.filter(trade => trade.desk !== 'joel');
  await board.pushResults(withTradeSummaries(record));
  await page.evaluate('window.__joedesk.refresh("results")');
  await waitFor(page, `document.querySelector('#desk-joel .drow .desk-summary')`);
  for (const viewport of [phone, { ...phone, width: 390 }, { ...phone, width: 430, height: 932 }, desktop]) {
    const theme = viewport.width <= 390 ? 'light' : 'dark';
    await configure(page, viewport, theme);
    const lines = await checkLayout(viewport, theme);
    assert.deepEqual(lines.filter(line => line.quiet).map(line => line.id), ['desk-joel']);
    assert.match(lines.find(line => line.quiet).text, /No closed trades recorded.*KO/);
    const j = lines.find(line => line.id === 'desk-j');
    assert.match(j.text, /T closed.*\+€\s0,11.*BAC/);
    assert.match(await deskScopeText(page), /Results are after fees/);
    assert.equal(j.wrapped, viewport.mobile);
    if ([390, 430].includes(viewport.width)) {
      const lineCounts = await page.evaluate(`(() => {
        const text = document.querySelector('#desk-j .desk-summary').firstChild;
        const range = document.createRange();
        return ['(+€ 0,11)', 'BAC position.'].map(phrase => {
          const start = text.data.indexOf(phrase);
          if (start < 0) return 0;
          range.setStart(text, start);
          range.setEnd(text, start + phrase.length);
          return range.getClientRects().length;
        });
      })()`);
      assert.deepEqual(lineCounts, [1, 1], `${viewport.width}px keeps the signed amount and the position label together`);
    }
    assert.match(lines.find(line => line.id === 'desk-joe').text, /NIO closed.*No open positions/);
    if (process.env.JOED_QA_DIR) {
      await settle(page, `document.querySelector('#desk-j').scrollIntoView({ block: 'center', behavior: 'instant' })`);
      const { data } = await page.s('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
      mkdirSync(process.env.JOED_QA_DIR, { recursive: true });
      writeFileSync(join(process.env.JOED_QA_DIR, `summary-${viewport.width}.png`), screenshotBytes(data));
    }
  }

  board.setNow(at(NOW, 75));
  await page.evaluate('window.__joedesk.refresh("state")');
  await waitFor(page, `document.querySelector('#desk-j .desk-summary').innerText.includes('stale')`);
  for (const viewport of [desktop, phone]) {
    await configure(page, viewport, 'dark');
    const lines = await checkLayout(viewport, 'dark');
    assert.ok(lines.every(line => line.text.includes('stale') && !/€|BAC|NIO|KO/.test(line.text)));
  }
  // Only Results recovers. A full-length symbol must wrap without reviving an old position.
  const recovered = designResults(at(NOW, 75), { history, seq: record.seq + 1 });
  delete recovered.receivedAt;
  for (const trade of recovered.trades) if (trade.desk === 'j') trade.symbol = 'ABCDEFGHIJKLMNOP';
  await board.pushResults(recovered);
  await page.evaluate('window.__joedesk.refresh("results")');
  await waitFor(page, `document.querySelector('#desk-j .desk-summary').innerText.includes('ABCDEFGHIJKLMNOP')`);
  const line = (await checkLayout(phone, 'dark')).find(item => item.id === 'desk-j');
  assert.ok(line.wrapped, 'the full-length symbol wraps at 360px');
  assert.match(line.text, /ABCDEFGHIJKLMNOP closed.*Positions are stale/);
  assert.doesNotMatch(line.text, /BAC/);
  assert.deepEqual(page.errors, []);
});

test('desktop kept names stay centered and rows keep their height when broker-down notes appear', async t => {
  const browser = await launchDeskBrowser();
  const boards = [];
  t.after(() => closeBoardRun(browser, boards));
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  // Measure the actual boxes before the P3 layout check subtracts explanatory lines.
  const layout = () => readAfterPaint(page, '', `(() => {
    const kept = document.querySelector('#kept').getBoundingClientRect();
    const center = el => {
      const box = el.getBoundingClientRect();
      return box.top + box.height / 2;
    };
    const rows = [...document.querySelectorAll('#kept .prow')].map(row => {
      const box = row.getBoundingClientRect();
      const symbol = row.dataset.keep;
      const offset = symbol ? center(row.querySelector('.name b')) - center(row.querySelector('.sym')) : 0;
      return { symbol: symbol ?? 'header', top: box.top - kept.top, height: box.height, offset };
    });
    return { rows, width: innerWidth, theme: getComputedStyle(document.documentElement).colorScheme,
      height: kept.height, footer: document.querySelector('footer.foot').getBoundingClientRect().top - kept.top,
      fits: document.documentElement.scrollWidth <= innerWidth };
  })()`);
  for (const viewport of VIEWPORTS.filter(view => view.width > 900)) for (const theme of THEMES) {
    const board = await startBoard(), fresh = ingress(valid.data), down = fixture('a-gateway-up-but-dead');
    boards.push(board);
    // Cover a full company name as well as a bare symbol at tablet width.
    for (const data of [fresh, down.payload]) data.positions.rows.find(r => r.symbol === 'SXR8').company = 'iShares Core S&P 500 ETF';
    board.setNow(valid.data.receivedAt);
    await board.push(fresh);
    board.setNow(at(valid.data.receivedAt, 9));
    await configure(page, viewport, theme);
    await load(page, board.url, 'desk', { direct: true });
    await settle(page, `document.querySelector('[data-desk-disclosure="kept"]').click()`);
    const before = await layout();
    assert.deepEqual([before.width, before.theme], [viewport.width, theme]);
    assert.deepEqual(before.rows.map(row => row.symbol), ['header', 'SXR8', 'TSLA']);
    assert.ok(before.fits && before.rows.every(row => row.height > 0));
    assert.ok(before.rows.every(row => Math.abs(row.offset) <= 1), JSON.stringify(before.rows));
    board.setNow(down.receivedAt);
    await board.push(down.payload);
    board.setNow(down.now);
    await page.evaluate('window.__joedesk.refresh()');
    await waitFor(page, `document.querySelectorAll('#kept .position-day .position-value[aria-label="Today’s result: broker connection down"]').length === 2`);
    assert.ok(await page.evaluate(`[...document.querySelectorAll('#kept .position-day')].every(note => {
      const box = note.getBoundingClientRect(), cell = note.closest('.prow').getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.left >= cell.left && box.right <= cell.right;
    })`), 'both daily results remain visible');
    assert.deepEqual(await layout(), before, `${viewport.width} ${theme}`);
  }
  assert.deepEqual(page.errors, []);
});

test('Desk help leads with fees, separates paragraphs and keeps holding details visible once', async t => {
  const browser = await launchDeskBrowser();
  let board;
  t.after(() => closeBoardRun(browser, board ? [board] : []));
  const { snapshot, history } = scenario();
  for (const row of snapshot.positions.rows) {
    row.dayPnl = null;
    row.reasons = { dayPnl: 'not_exact_yet' };
    row.openPnl ??= { amount: '1.2', currency: row.mark.currency };
  }
  board = await startBoard();
  board.setNow(NOW);
  await board.push(snapshot);
  const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
  functionalWaits(page);
  await configure(page, { width: 390, height: 844, mobile: true }, 'light');
  await withFixtureClock(page, () => load(page, board.url, 'desk', { direct: true }));

  const button = 'document.querySelector("#desksEyebrow .scope-info")';
  await settle(page, `${button}.focus(); ${button}.click()`);
  assert.doesNotMatch(await page.evaluate('document.querySelector("#tip.on.pinned").innerText'), /flat trades/);
  const record = designResults(NOW, { history });
  delete record.receivedAt;
  await board.pushResults(record);
  await page.evaluate('window.__joedesk.refresh("results")');
  assert.equal(await page.evaluate(`${button} === document.activeElement`), true);
  assert.match(await page.evaluate('document.querySelector("#tip.on.pinned").innerText'), /flat trades \(no gain or loss\)/);
  await settle(page, `${button}.click(); document.querySelector('[data-desk-disclosure="kept"]').click()`);

  for (const width of [360, 390, 430, 900, 901, 1024, 1440]) {
    await configure(page, { width, height: width === 390 ? 844 : 932, mobile: width < 700 }, width === 430 ? 'dark' : 'light');
    const { intro, text, gaps, fits, notes, kept, fields, mobileLines, market } = await readAfterPaint(page, 'window.scrollTo(0, 0)', `(() => {
      const readTip = key => {
        const info = document.querySelector('.scope-info[data-term="' + key + '"]');
        info.click();
        const tip = document.querySelector('#tip.on.pinned'), rect = tip.getBoundingClientRect();
        const paragraphs = [...tip.querySelectorAll('p')];
        const result = {
          intro: paragraphs[0].innerText, text: tip.innerText, space: parseFloat(getComputedStyle(paragraphs[0]).marginBottom),
          gaps: paragraphs.slice(1).map((p, i) => p.getBoundingClientRect().top - paragraphs[i].getBoundingClientRect().bottom),
          fits: rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight && tip.scrollWidth <= tip.clientWidth
        };
        info.click();
        return result;
      };
      const fields = [...document.querySelectorAll('#positions .position-mobile > span:not(.vh)')].filter(el => el.offsetWidth).map(el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const box = el.parentElement.getBoundingClientRect(), text = range.getBoundingClientRect();
        return text.left >= box.left && text.right <= box.right && range.getClientRects().length === 1;
      });
      const mobileLines = [...document.querySelectorAll('#positions .position-mobile')].filter(el => el.offsetWidth)
        .map(el => Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight)));
      const toggle = document.querySelector('[data-desk-disclosure="chart"]');
      const title = document.querySelector('#chartTitle');
      const market = { lines: Math.round(title.offsetHeight / parseFloat(getComputedStyle(title).lineHeight)) };
      toggle.click();
      market.open = document.querySelector('.hero-r').innerText;
      toggle.click();
      market.closed = title.innerText;
      return { ...readTip('deskscope'), notes: ['positionscope', 'keptscope'].map(readTip), fields, mobileLines, market,
        kept: [...document.querySelectorAll('[data-keep]')].map(row => row.innerText.replace(/\\s+/g, ' ')) };
    })()`);
    assert.match(intro, /^Results are after fees\./);
    assert.equal(text.match(/after fees/gi).length, 1);
    assert.match(text, /J, Joe and Joel.*Kept holdings/);
    assert.match(text, /midnight in New York.*estimate/);
    assert.match(text, /open positions.*until they close/);
    assert.ok(gaps.length >= 2 && gaps.every(gap => gap >= 6), JSON.stringify({ width, gaps }));
    assert.ok(fits, String(width));
    assert.equal(market.lines, 1, `market hours at ${width}px`);
    assert.match(market.closed, /Open.*closes 22:00/);
    assert.equal(market.open.match(/closes 22:00/g)?.length, 1);
    assert.match(market.open, /Regular session/);
    assert.deepEqual(mobileLines, width < 700 ? [2, 2] : [], 'side and last price on one line, worth on the next');
    assert.deepEqual(fields, width < 700 ? [true, true, true, true] : [], 'price and worth each fit on one phone line');
    assert.match(notes[0].text, /Gross value.*Net exposure.*35.*No euro conversion is available/);
    assert.doesNotMatch(notes[1].text, /Gross value|conversion/);
    for (const note of notes) {
      assert.match(note.intro, /Today’s result is not exact/);
      assert.ok(note.space >= 6);
    }
    assert.equal(kept.length, 2);
    assert.equal(kept[0].match(/Long 20/g)?.length, 1);
    assert.equal(kept[0].match(/€ 612,40/g)?.length, 1);
    assert.match(kept[1], /TSLA.*Long 1.*\$ 441,20.*Kept/);
  }
  assert.deepEqual(page.errors, []);
});
