import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launch, openPage } from '../scripts/browser/cdp.mjs';
import { captureHeaderCrop } from '../scripts/browser/header-crop.mjs';
import { pngColours } from '../scripts/browser/pixels.mjs';
import { settingsPng } from '../scripts/browser/settings-run.mjs';
import { setViewport } from '../scripts/browser/shots.mjs';

const states = [
  { label: 'Board OK', statusTone: 'ok', colour: 'rgb(0, 128, 0)' },
  { label: 'Needs fix', statusTone: 'bad', colour: 'rgb(220, 0, 0)' },
  { label: 'Data delayed', statusTone: 'warn', colour: 'rgb(255, 180, 0)' },
];
const [ok, fix, delayed] = states;
const marker = '[data-joedesk-header-crop]';

async function phone(browser, width) {
  const page = await openPage(browser);
  await setViewport(page, { width, height: 844, mobile: true });
  const content = `<style>
      body { margin: 0; min-height: 900px }
      button { display: block; width: 100%; height: 48px; border: 0; color: white }
      ${states.map(s => `button[data-tone="${s.statusTone}"] { background: ${s.colour} }`).join('\n')}
    </style><header class="top" id="live"><button id="hdrHealth">Live</button></header>`;
  assert.equal(await page.evaluate(`
    document.head.innerHTML = '<meta name="viewport" content="width=device-width, initial-scale=1">';
    document.body.innerHTML = ${JSON.stringify(content)};
    window.originalHeader = document.getElementById('live');
    window.originalButton = document.getElementById('hdrHealth');
    innerWidth
  `), width);
  const markers = () => page.evaluate(`Array.from(document.querySelectorAll('${marker}'), n => n.textContent)`);
  const cleanup = new Error('injected failure before removing Board OK');
  let failNext = false;
  const cropPage = {
    async evaluate(source) {
      if (failNext) {
        failNext = false;
        throw cleanup;
      }
      return page.evaluate(source);
    },
  };
  const shots = [];
  function capture(state, failRemoval = false) {
    return captureHeaderCrop(cropPage, { ...state, html: state.label }, async selector => {
      assert.equal(selector, marker);
      const png = pngColours(await settingsPng(page, selector));
      assert.deepEqual([png.width, png.height], [width, 48]);
      const painted = states.find(s => png.colours.get(s.colour) > png.width * png.height * 0.75);
      assert.ok(painted, `No dominant status colour at ${width}px for ${state.label}`);
      shots.push([state.label, painted.label, await markers()]);
      failNext = failRemoval;
    });
  }

  for (const state of states) {
    await capture(state);
    assert.deepEqual(shots.pop(), [state.label, state.label, [state.label]]);
    assert.deepEqual(await markers(), []);
  }
  await assert.rejects(capture(ok, true), error => error === cleanup);
  assert.deepEqual(await markers(), [ok.label]);
  // Separate offscreen copies so a newer header cannot overpaint an older one.
  await page.evaluate("document.body.style.minHeight = '1800px'");
  try { await capture(fix); }
  catch (error) {
    assert.match(error.message, /Header crop.*existing/i);
    shots.push([fix.label, 'rejected']);
  }
  const afterFix = await markers();
  await page.evaluate("document.body.style.minHeight = '2400px'");
  await capture(delayed);
  const afterDelayed = await markers();
  assert.equal(await page.evaluate(`originalHeader === document.getElementById('live') &&
    originalButton === document.getElementById('hdrHealth') && originalButton.textContent === 'Live' &&
    !originalHeader.inert && location.href === 'about:blank'`), true);
  assert.deepEqual(page.requests, []);
  assert.deepEqual(page.errors, []);
  return { width, shots, afterFix, afterDelayed };
}

test('phone header crops never deliver Board OK for Needs fix after a failed cleanup', async t => {
  const browser = await launch({
    hostRules: 'MAP * ~NOTFOUND', commandTimeout: 30000, profileParent: process.env.JOED_QA_DIR,
  });
  t.after(() => browser.close());
  const widths = [360, 390], results = [];
  for (const width of widths) results.push(await phone(browser, width));
  assert.deepEqual(results, widths.map(width => ({
    width,
    shots: [
      [ok.label, ok.label, [ok.label]],
      [fix.label, 'rejected'],
      [delayed.label, delayed.label, [delayed.label]],
    ],
    afterFix: [], afterDelayed: [],
  })));
});
