import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR, NOW, at, ingress, startBoard, valid } from '../scripts/browser/board.mjs';
import { closeBoardRun, withDocumentScript } from '../scripts/browser/board-run.mjs';
import { openPage } from '../scripts/browser/cdp.mjs';
import { launchDeskBrowser } from '../scripts/browser/desk-disclosures.mjs';
import { configure, functionalWaits, load, settle, withCleanup } from '../scripts/browser/shots.mjs';

async function press(page, key) {
  const input = { key, code: key, windowsVirtualKeyCode: key === 'Enter' ? 13 : 27 };
  await withCleanup(() => page.s('Input.dispatchKeyEvent', { type: 'keyDown', ...input, text: key === 'Enter' ? '\r' : '' }),
    () => page.s('Input.dispatchKeyEvent', { type: 'keyUp', ...input }), 'Status key press and release failed');
  await settle(page);
}

// Read actual line boxes, including the two ages when the paragraph wraps.
function readDialog() {
  const button = document.getElementById('hdrHealth'), dialog = document.getElementById('healthPop');
  const headline = dialog.querySelector('.status-sentence'), problems = dialog.querySelector('.health-facts + p');
  const box = dialog.getBoundingClientRect();
  const fits = element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const lines = [...range.getClientRects()], rect = element.getBoundingClientRect();
    if (!lines.length || !lines.every(line => line.width > 0 && line.height > 0 &&
      line.left >= box.left && line.right <= box.right && line.top >= rect.top - 1 && line.bottom <= rect.bottom + 1)) return false;
    // Later problems can scroll. The headline and both ages must be in view.
    const receipt = element.textContent.match(/The board last received a snapshot [^.]+\./);
    if (receipt) range.setEnd(element.firstChild, receipt.index + receipt[0].length);
    const visible = range.getBoundingClientRect();
    return visible.top >= box.top && visible.bottom <= box.bottom;
  };
  return {
    width: innerWidth, reason: button.dataset.reason, label: button.getAttribute('aria-label'),
    open: button.getAttribute('aria-expanded') === 'true' && dialog.classList.contains('on') && dialog.contains(document.activeElement),
    headline: headline.innerText, problems: problems.innerText, text: dialog.innerText,
    fits: box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth &&
      document.documentElement.scrollWidth <= innerWidth && dialog.scrollWidth <= dialog.clientWidth &&
      fits(headline) && fits(problems),
  };
}

const plain = text => text.replace(/\s+/g, ' ').trim();
async function accessibleDialog(page) {
  const { nodes } = await page.s('Accessibility.getFullAXTree');
  const dialogs = nodes.filter(node => !node.ignored && node.role.value === 'dialog');
  assert.equal(dialogs.length, 1);
  assert.equal(dialogs[0].name.value, 'Board status details');
  const byId = new Map(nodes.map(node => [node.nodeId, node]));
  const words = node => !node.ignored && node.role.value === 'StaticText' ? [node.name.value]
    : (node.childIds ?? []).flatMap(id => words(byId.get(id)));
  return plain(words(dialogs[0]).join(' '));
}

async function checkDialog(page, width, reason, headline, unchanged, received, failed = false) {
  await page.evaluate('document.getElementById("hdrHealth").focus()');
  await press(page, 'Enter');
  const view = await page.evaluate(`(${readDialog})()`);
  assert.deepEqual([view.width, view.reason, view.open, plain(view.headline)], [width, reason, true, headline]);
  assert.equal(plain(view.label), `${reason === 'board_ok' ? 'Numbers are up to date' : headline}. Open status details.`);
  assert.ok(view.fits, `${width}px, ${reason}: status text fits`);
  const explanation = plain(view.problems);
  if (reason === 'board_ok') assert.equal(explanation, 'No current problems.');
  else {
    const failure = 'The board could not load new numbers (update failed); it shows the last good numbers.';
    const ages = `The numbers have not changed for ${unchanged}. The board last received a snapshot ${received} ago.`;
    assert.ok(explanation.includes(failed ? `${failure} ${ages}` : ages), explanation);
    assert.equal(explanation.includes(failure), failed);
  }
  for (const text of [plain(view.text), await accessibleDialog(page)]) {
    assert.ok(text.includes(headline) && text.includes(explanation), text);
    assert.doesNotMatch(text, /updates arrive|generatedAt|generatedAdvancedAt|receivedAt|NaN|undefined/);
    assert.equal(text.match(/The numbers have not changed/g)?.length ?? 0, reason === 'board_ok' ? 0 : 1);
    assert.equal(text.match(/The board last received a snapshot/g)?.length ?? 0, reason === 'board_ok' ? 0 : 1);
  }
  await press(page, 'Escape');
  assert.ok(await page.evaluate(`document.activeElement === document.getElementById('hdrHealth') &&
    document.activeElement.getAttribute('aria-expanded') === 'false' && !document.getElementById('healthPop').classList.contains('on')`));
}

async function exercise(page, board, viewport) {
  const snapshot = ingress(valid.data);
  board.setNow(NOW);
  await board.push(snapshot);
  await board.pushResults(ingress(valid.results));
  functionalWaits(page);
  await configure(page, viewport, 'light');
  await withDocumentScript(page, 'window.elapsedMs = 0; performance.now = () => window.elapsedMs;',
    () => load(page, board.url, 'desk', { direct: true }));
  const check = (...args) => checkDialog(page, viewport.width, ...args);
  const refresh = async (seconds, push = false) => {
    board.setNow(at(NOW, seconds));
    if (push) {
      snapshot.seq++;
      await board.push(snapshot);
    }
    await page.evaluate(`window.elapsedMs = ${seconds * 1000}`);
    await page.evaluate('window.__joedesk.refresh("state")');
  };
  // Fail real state reads while the feed clock keeps aging the last receipt.
  const offline = value => page.s('Network.emulateNetworkConditions', {
    offline: value, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
  });
  await check('board_ok', 'Updated 0 s ago');
  await refresh(50, true);
  await refresh(60);
  await check('snapshot_stale', 'Updates are late', '1 min', '10 s');
  await refresh(170, true);
  await refresh(180);
  await check('producer_stuck', 'Board updates are stuck', '3 min', '10 s');
  await offline(true);
  await refresh(185);
  await check('producer_stuck', 'Board updates are stuck', '3 min', '15 s', true);
  await refresh(230);
  await check('producer_stuck', 'Board updates are stuck', '3 min', '1 min', true);
  await refresh(350);
  await check('feed_disconnected', 'Board updates stopped', '5 min', '3 min', true);
  await refresh(770);
  await check('feed_disconnected', 'Board updates stopped', '12 min', '10 min', true);
  await offline(false);
  snapshot.generatedAt = snapshot.safety.gateway.checkedAt = snapshot.brokerAccount.observedAt = at(NOW, 775);
  await refresh(775, true);
  await check('board_ok', 'Updated 0 s ago');

  assert.deepEqual(page.errors, []);
  const favicon = new URL('/favicon.ico', board.url).href;
  const reads = new Set(['', 'state.json', 'history.json', 'history-continuity.json', 'results.json',
    'board-settings.json', 'fleet-config.json', 'account-history.json', 'app.css', 'market-calendar.json',
    'vendor/calver/display.json', 'contracts/manifest.json']);
  assert.ok(page.requests.some(r => r.url === board.url + 'state.json'));
  assert.deepEqual(page.requests.filter(({ method, url }) => {
    if (method !== 'GET') return true;
    if (url === favicon) return false;
    if (!url.startsWith(board.url)) return true;
    const path = new URL(url).pathname.replace(/^\/joe\/(?:v\/[\d.]+\/)?/, '');
    return !reads.has(path) && !/^(?:contracts\/|vendor\/calver\/)?[\w-]+\.m?js$/.test(path) &&
      !/^contracts\/[\w-]+\.schema\.json$/.test(path);
  }), []);
}

test('board receipt diagnostics in the status dialog through a stalled producer, outage and recovery', async t => {
  const browser = await launchDeskBrowser(), boards = [];
  t.after(() => closeBoardRun(browser, boards));
  for (const viewport of [{ width: 390, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }]) {
    const board = await startBoard();
    boards.push(board);
    const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
    await withCleanup(() => exercise(page, board, viewport), async () => {
      const { success } = await browser.send('Target.closeTarget', { targetId: page.targetId });
      assert.equal(success, true, 'closed the status page before moving on');
    }, 'Status dialog check and page cleanup failed');
  }
});
