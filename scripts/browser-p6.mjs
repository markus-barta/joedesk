#!/usr/bin/env node
// Local headless regression and Tick shots; no product review or approval.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import assert from 'node:assert/strict';
import { launch, openPage } from './browser/cdp.mjs';
import { startBoard, ACTOR, NOW, at } from './browser/board.mjs';
import { designSnapshot, longFleet } from './browser/settings-fixtures.mjs';
import { go, settle, screenshot, screenshotBytes } from './browser/shots.mjs';
import { readAfterPaint } from './browser/gate.mjs';
import { createP6View, prepareP6Page, refreshP6Status, runP6Viewports, waitForTouchConfirmation } from './browser/p6-viewports.mjs';

const output = process.env.JOED_QA_DIR ?? join(homedir(), '.local/share/joedesk-qa/p6a');
mkdirSync(output, { recursive: true });
const active = JSON.parse(readFileSync(new URL('../release.json', import.meta.url)));
const preparation = JSON.parse(readFileSync(new URL('../release/preparation.json', import.meta.url)));
const coordinate = active.version.split('.')[0];
const expectedUTC = `20${coordinate.slice(0, 2)}-${coordinate.slice(2, 4)}-${coordinate.slice(4, 6)} ${coordinate.slice(6, 8)}:${coordinate.slice(8, 10)}:${coordinate.slice(10, 12)} UTC`;

async function runBatch(views, offset) {
  const browser = await launch({ commandTimeout: 30000 });
  let board;
  try {
    // Seed the store while the new Chrome process starts.
    const { snapshot, history } = designSnapshot(NOW);
    board = await startBoard({ fleetConfig: longFleet(), history, fleetActions: [] });
    const page = await openPage(browser, { headers: { 'x-auth-request-user': ACTOR } });
    await prepareP6Page(page);
    return await checkViews(page, board, views, offset, snapshot);
  } finally {
    try { await browser.close(); } finally { await board?.close(); }
  }
}

async function checkViews(page, board, views, offset, snapshot) {
  const shots = [], checks = [];
  const capture = async file => {
    const { data } = await page.s('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
    writeFileSync(join(output, file), screenshotBytes(data));
    shots.push(file);
  };
  const test = (name, condition) => { assert.ok(condition, name); checks.push(name); };
  board.setNow(NOW);
  assert.equal((await board.push(snapshot)).status, 200);
  // Each earlier view advanced the clock once and pushed a halt and recovery.
  // Seed each board with that same last recovery before loading the page.
  let statusSeconds = 9 + offset;
  board.setNow(at(NOW, statusSeconds));
  if (offset) {
    snapshot.seq += 2 * offset;
    assert.equal((await board.push(snapshot)).status, 200);
  }
  const show = createP6View(page, board.url);
  const navigate = screen => go(page, screen, { batchClick: true });
  for (const { viewport, theme } of views) {
    const tag = `${viewport.name}-${theme}`;
    await show(viewport, theme);
    // The shared status opens the same Details from every screen. No navigation
    // or content shift, every removed status term still explains itself.
    const rectangles = `['.top-in', '#hdrHealth', '#statusAlert', 'main.page', 'footer.foot'].map(s => { const r=document.querySelector(s).getBoundingClientRect(); return [s,r.left,r.top+scrollY,r.width,r.height]; })`;
    for (const screen of ['desk','results','history','settings','system']) {
      await navigate(screen);
      const { before, ...state } = await page.evaluate(`({before:${rectangles}, screen:document.body.dataset.screen, sentence:document.getElementById('hdrHealth').title, expanded:document.getElementById('hdrHealth').getAttribute('aria-expanded'), old:!!document.querySelector('#health,.hstrip,#footData')})`);
      test(`${tag} ${screen}: one freshness status, no old strip or footer age`, /^Updated \d+\ss ago$/.test(state.sentence) && state.expanded==='false' && !state.old);
      const expectedScreen = screen === 'history' ? 'results' : screen;
      const expectedView = screen === 'history' ? 'resultsCurve' : 'resultsSummary';
      const details = await readAfterPaint(page,
        `document.getElementById('hdrHealth').focus(); document.getElementById('hdrHealth').click()`,
        `({ screen: document.body.dataset.screen, view: document.body.dataset.screen !== 'results' || !document.getElementById('${expectedView}').hidden,
          open: document.getElementById('healthPop').classList.contains('on'), expanded: document.getElementById('hdrHealth').getAttribute('aria-expanded'),
          after: ${rectangles} })`);
      test(`${tag} ${screen}: Details opens without navigation or movement`, details.screen === expectedScreen && details.view &&
        details.open && details.expanded === 'true' && JSON.stringify(before) === JSON.stringify(details.after));
      // Focus handlers update the tip synchronously. Read each before moving on.
      const tips = await page.evaluate(`['broker','halt','datafrom','heartbeat'].map(term => {
        const e = document.querySelector('#healthPop [data-term="' + term + '"]'), tip = document.getElementById('tip');
        e.focus();
        return { term, text: tip.textContent, on: tip.classList.contains('on'), described: e.getAttribute('aria-describedby') };
      })`);
      for (const tip of tips) {
        const { term } = tip;
        test(`${tag} ${screen}: ${term} still explains itself on focus in Details`, tip.on && tip.described==='tip' && tip.text.length>20);
      }
      // The first Escape dismisses a term tip; the next dismisses Details.
      await page.s('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      await page.s('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      await page.s('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      await page.s('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      test(`${tag} ${screen}: Escape returns focus to the status button`, await readAfterPaint(page, '', `!document.getElementById('healthPop').classList.contains('on') && document.activeElement.id==='hdrHealth' && document.getElementById('hdrHealth').getAttribute('aria-expanded')==='false'`));
    }
    await navigate('settings');
    const baseline = await page.evaluate(rectangles);
    await page.evaluate(`window.__statusAnnouncements=[]; window.__statusObserver=new MutationObserver(m=>window.__statusAnnouncements.push(...m.map(()=>document.getElementById('statusAnnouncement').textContent))); window.__statusObserver.observe(document.getElementById('statusAnnouncement'),{childList:true,subtree:true,characterData:true});`);
    board.setNow(at(NOW,++statusSeconds)); await refreshP6Status(page);
    test(`${tag}: age tick causes no status announcement or layout shift`, await page.evaluate('window.__statusAnnouncements.length===0') && JSON.stringify(baseline)===JSON.stringify(await page.evaluate(rectangles)));
    const halted=structuredClone(snapshot); halted.seq++; halted.safety.halt=true; halted.safety.haltReason='halt_on';
    test(`${tag}: halt snapshot accepted`,(await board.push(halted)).status===200);
    await refreshP6Status(page);
    test(`${tag}: halt announced once`,await page.evaluate(`window.__statusAnnouncements.length===1 && document.getElementById('statusAnnouncement').textContent.includes('Emergency stop is ON')`));
    for(const screen of ['desk','results','history','settings','system']) {
      await navigate(screen);
      const red=await page.evaluate(`(() => {const e=document.getElementById('statusAlertText'),cs=getComputedStyle(e);return {sentence:document.getElementById('hdrHealth').title,text:e.textContent,title:e.title,visible:cs.visibility,lines:e.getBoundingClientRect().height/parseFloat(cs.lineHeight),expanded:document.getElementById('hdrHealth').getAttribute('aria-expanded')};})()`);
      test(`${tag} ${screen}: emergency stop and action visible without opening Details, on one reserved line`,red.sentence==='Emergency stop is ON' && red.text.replaceAll('\u00a0',' ')==='Emergency stop is ON · The operator must check' && red.title.replaceAll('\u00a0',' ')===red.text.replaceAll('\u00a0',' ') && red.visible==='visible' && red.lines===1 && red.expanded==='false');
    }
    test(`${tag}: halt repeats on no navigation announcement`,await page.evaluate('window.__statusAnnouncements.length===1'));
    await navigate('settings'); test(`${tag}: tone change moves nothing`,JSON.stringify(baseline)===JSON.stringify(await page.evaluate(rectangles)));
    snapshot.seq=halted.seq+1; test(`${tag}: recovery accepted`,(await board.push(snapshot)).status===200); await refreshP6Status(page);
    test(`${tag}: recovery announced once`,await page.evaluate(`window.__statusAnnouncements.length===2 && document.getElementById('statusAnnouncement').textContent==='Numbers are up to date.'`));
    await page.evaluate('window.__statusObserver.disconnect()');

    await navigate('system');
    await settle(page, `document.getElementById('set-about').scrollIntoView({block:'center'})`);
    const version = await page.evaluate(`(() => { const e=document.getElementById('appVersion'); return {canonical:e.dataset.canonical,title:e.title,label:e.getAttribute('aria-label'),segments:[...e.children].filter(n=>['yy','mm','dd','hh','mi','ss'].includes(n.className)).length,tail:!!e.querySelector('.tail,.v'),seconds:e.querySelector('.ss').getBoundingClientRect().width,transition:e.querySelector('.ss').style.transition,all:[...document.querySelectorAll('[data-product-version]')].map(n=>n.dataset.canonical)}; })()`);
    test(`${tag}: six-segment shared Pretty with hidden seconds and no decorative v/tail`, version.canonical === active.version && version.segments === 6 && !version.tail && version.seconds === 0 && version.all.length === 88 && version.all.filter(v=>v===active.version).length === 2 && version.all.includes(preparation.previous_release.version) && version.all.includes(preparation.last_deployed_release.version) && version.all.includes('270102092053.0.0') && version.all.includes('270102064726.0.0') && version.all.includes('270101180929.0.0') && version.all.includes('270101134117.0.0') && version.all.includes('270101075441.0.0') && version.all.includes('261231224818.0.0') && version.all.includes('261231185646.0.0') && version.all.includes('261231164327.0.0') && version.all.includes('261231134439.0.0') && version.all.includes('261231095647.0.0') && version.all.includes('261231013149.0.0') && version.all.includes('261230191424.0.0') && version.all.includes('261230141016.0.0') && version.all.includes('261230084158.0.0') && version.all.includes('261229204934.0.0') && version.all.includes('261229100556.0.0') && version.all.includes('261229022543.0.0') && version.all.includes('261228085508.0.0') && version.all.includes('261226111241.0.0') && version.all.includes('261225091454.0.0') && version.all.includes('261225074838.0.0') && version.all.includes('261225052729.0.0') && version.all.includes('261225011941.0.0') && version.all.includes('261224111726.0.0') && version.all.includes('261224070413.0.0') && version.all.includes('261224002700.0.0') && version.all.includes('261223205457.0.0') && version.all.includes('261223102446.0.0') && version.all.includes('261222092530.0.0') && version.all.includes('261221211913.0.0') && version.all.includes('261221022505.0.0') && version.all.includes('261220144810.0.0') && version.all.includes('261220084908.0.0') && version.all.includes('261219152704.0.0') && version.all.includes('261219092917.0.0') && version.all.includes('261219032050.0.0') && version.all.includes('261218211634.0.0') && version.all.includes('261218154345.0.0') && version.all.includes('261218113405.0.0') && version.all.includes('261218074104.0.0') && version.all.includes('261218031828.0.0') && version.all.includes('261217222823.0.0') && version.all.includes('261217172825.0.0') && version.all.includes('261217135658.0.0') && version.all.includes('261217102040.0.0') && version.all.includes('261217032824.0.0') && version.all.includes('261216172247.0.0') && version.all.includes('261216102805.0.0') && version.all.includes('261216032215.0.0') && version.all.includes('261215163345.0.0') && version.all.includes('261215112047.0.0') && version.all.includes('261214071025.0.0') && version.all.includes('261213220421.0.0') && version.all.includes('261213152118.0.0') && version.all.includes('261213080134.0.0') && version.all.includes('261212190328.0.0') && version.all.includes('261212040337.0.0') && version.all.includes('261211103635.0.0') && version.all.includes('261210192410.0.0') && version.all.includes('261209215452.0.0') && version.all.includes('261209142652.0.0') && version.all.includes('261209003050.0.0') && version.all.includes('261208140953.0.0') && version.all.includes('261119221928.0.0') && version.all.includes('261111154448.0.0') && version.all.includes('261030085000.0.0') && version.all.includes('261029192345.0.0') && version.all.includes('261029075623.0.0') && version.all.includes('261028202622.0.0') && version.all.includes('261028081016.0.0') && version.all.includes('261027124551.0.0') && version.all.includes('261026232616.0.0') && version.all.includes('261026070713.0.0') && version.all.includes('261025221940.0.0') && version.all.includes('261025144826.0.0') && version.all.includes('261023155418.0.0') && version.all.includes('261023100632.0.0') && version.all.includes('261021113113.0.0') && version.all.includes('261021083537.0.0') && version.all.includes('261021015923.0.0'));
    test(`${tag}: exact canonical coordinate and human UTC in tooltip and accessible name`, version.title.includes(active.version) && version.title.includes(expectedUTC) && version.label.includes(active.version) && version.label.includes(expectedUTC));
    const history = await page.evaluate(`[...document.querySelectorAll('#set-about .ver .t')].map(e => e.dataset.canonical ?? e.textContent)`);
    test(`${tag}: About shows sequence 112, deployed sequences 111, 110, 109, 108, 107, 106, 105, 104, 103, 102, 101, 100, 99, 98, 97, 96, 95, 94, 93, 92, 91, 90, 89, 88, 87, 86, 85, 84, 83, 82, 81, 80, 79, 78, 77, 76, 75, 74, 73, 72, 71, 70, 69, 68, 67, 66, 65, 64, 63, 62, 61, 60, 59, 58, 57, 56, 55, 54, 53, 52, 51, 50, 49, 48 and 47, deployed and adopted sequences 46, 45, 44 and 43, superseded published sequence 42, deployed and adopted sequences 41, 40 and 39, published sequence 38, deployed sequences 37 through 26, and legacy history, without aborted publications`, history[0] === active.version && history[1] === preparation.previous_release.version && history[2] === '270102092053.0.0' && history[3] === '270102064726.0.0' && history[4] === '270101180929.0.0' && history[5] === '270101134117.0.0' && history[6] === '270101075441.0.0' && history[7] === '261231224818.0.0' && history[8] === '261231185646.0.0' && history[9] === '261231164327.0.0' && history[10] === '261231134439.0.0' && history[11] === '261231095647.0.0' && history[12] === '261231013149.0.0' && history[13] === '261230191424.0.0' && history[14] === '261230141016.0.0' && history[15] === '261230084158.0.0' && history[16] === '261229204934.0.0' && history[17] === '261229100556.0.0' && history[18] === '261229022543.0.0' && history[19] === '261228085508.0.0' && history[20] === '261226111241.0.0' && history[21] === '261225091454.0.0' && history[22] === '261225074838.0.0' && history[23] === '261225052729.0.0' && history[24] === '261225011941.0.0' && history[25] === '261224111726.0.0' && history[26] === '261224070413.0.0' && history[27] === '261224002700.0.0' && history[28] === '261223205457.0.0' && history[29] === '261223102446.0.0' && history[30] === '261222092530.0.0' && history[31] === '261221211913.0.0' && history[32] === '261221022505.0.0' && history[33] === '261220144810.0.0' && history[34] === '261220084908.0.0' && history[35] === '261219152704.0.0' && history[36] === '261219092917.0.0' && history[37] === '261219032050.0.0' && history[38] === '261218211634.0.0' && history[39] === '261218154345.0.0' && history[40] === '261218113405.0.0' && history[41] === '261218074104.0.0' && history[42] === '261218031828.0.0' && history[43] === '261217222823.0.0' && history[44] === '261217172825.0.0' && history[45] === '261217135658.0.0' && history[46] === '261217102040.0.0' && history[47] === '261217032824.0.0' && history[48] === '261216172247.0.0' && history[49] === '261216102805.0.0' && history[50] === '261216032215.0.0' && history[51] === '261215163345.0.0' && history[52] === '261215112047.0.0' && history[53] === '261214071025.0.0' && history[54] === '261213220421.0.0' && history[55] === '261213152118.0.0' && history[56] === '261213080134.0.0' && history[57] === '261212190328.0.0' && history[58] === '261212040337.0.0' && history[59] === '261211103635.0.0' && history[60] === '261210192410.0.0' && history[61] === '261209215452.0.0' && history[62] === '261209142652.0.0' && history[63] === '261209003050.0.0' && history[64] === '261208140953.0.0' && history[65] === '261119221928.0.0' && history[66] === '261111154448.0.0' && history[67] === '261109023132.0.0' && history[68] === '261104111323.0.0' && history[69] === '261101023838.0.0' && history[70] === '261031052151.0.0' && history[71] === '261030154842.0.0' && history[72] === '261030085000.0.0' && history[73] === '261029192345.0.0' && history[74] === '261029075623.0.0' && history[75] === '261028202622.0.0' && history[76] === '261028081016.0.0' && history[77] === '261027124551.0.0' && history[78] === '261026232616.0.0' && history[79] === '261026070713.0.0' && history[80] === '261025221940.0.0' && history[81] === '261025144826.0.0' && history[82] === '261023155418.0.0' && history[83] === '261023100632.0.0' && history[84] === '261021113113.0.0' && history[85] === '261021083537.0.0' && history[86] === '261021015923.0.0' && history[87] === preparation.anchor.last_legacy_version && !['261019102825.0.0', preparation.anchor.first_calendar_version].some(v => history.includes(v)));
    await screenshot(page, viewport, join(output, `${tag}-version.png`)); shots.push(`${tag}-version.png`);
    await settle(page, `document.getElementById('appVersion').scrollIntoView({block:'center'})`);
    if (viewport.mobile) {
      const p=await page.evaluate(`(()=>{const r=document.getElementById('appVersion').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
      await page.s('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p]}); await page.s('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    } else {
      await page.evaluate(`document.getElementById('appVersion').focus(); document.getElementById('appVersion').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));`);
    }
    await settle(page);
    const reveal=await page.evaluate(`(()=>{const e=document.getElementById('appVersion'),s=e.querySelector('.ss');return{copy:__copies.at(-1),state:e.dataset.copyState,width:s.getBoundingClientRect().width,opacity:Number(s.style.opacity),transition:s.style.transition,tail:!!e.querySelector('.tail,.v')};})()`);
    test(`${tag}: ${viewport.mobile?'touch':'keyboard'} reveals and copies exact canonical .0.0 with English feedback`,reveal.copy===active.version && reveal.state==='copied' && reveal.width>0 && reveal.opacity>=.7 && !reveal.tail);
    test(`${tag}: reduced motion has no reveal transition`,reveal.transition==='none');
    await capture(`${tag}-version-revealed.png`);
    await waitForTouchConfirmation(page, viewport);
    if (viewport.mobile) {
      test(`${tag}: touch returns to rest after confirmation`, await page.evaluate(`document.getElementById('appVersion').dataset.versionView==='pretty'`));
    } else {
      await page.s('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:theme},{name:'prefers-reduced-motion',value:'no-preference'}]});
      await page.evaluate(`document.getElementById('appVersion').blur()`);
      await page.s('Input.dispatchMouseEvent',{type:'mouseMoved',x:0,y:0});
      const point=await page.evaluate(`(()=>{const r=document.getElementById('appVersion').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
      await page.s('Input.dispatchMouseEvent',{type:'mouseMoved',...point});await settle(page);
      test(`${tag}: hover uses the shared one-second ease transition`,await page.evaluate(`document.getElementById('appVersion').querySelector('.ss').style.transition.includes('1000ms')`));
      await page.s('Input.dispatchMouseEvent',{type:'mouseMoved',x:0,y:0});
      await page.s('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:theme},{name:'prefers-reduced-motion',value:'reduce'}]});await settle(page);
    }
    await settle(page, `document.getElementById('versionMode').click()`);
    test(`${tag}: SemVer displays the complete canonical coordinate`,await page.evaluate(`document.getElementById('appVersion').textContent===${JSON.stringify(active.version)}`));
    await capture(`${tag}-version-semver.png`);
    await settle(page, `document.getElementById('appVersion').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
    test(`${tag}: reduced display reuses shared canonical copy`,await page.evaluate(`__copies.at(-1)===${JSON.stringify(active.version)}`));
    await settle(page, `document.getElementById('versionMode').click()`);
    await navigate('settings');
    if (!viewport.mobile) {
      for (const [key, value] of [['desks.keep', 'DEMO'], ['amy.routines.close', 'Close recap']]) {
        await page.evaluate(`(() => { const e = document.querySelector('[data-field="${key}"]'); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
      }
      await settle(page);
      const saved = await page.evaluate(`[...document.querySelectorAll('[data-saved].on')].map(e => { const control=document.getElementById('f-' + e.dataset.saved.replace(/[^A-Za-z0-9]/g, '-')), description=document.getElementById(control.getAttribute('aria-describedby')); return {text:e.textContent, title:e.title, description:description?.textContent, hidden:description?.hidden, width:description?.getBoundingClientRect().width, lines:e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight), ellipsis:getComputedStyle(e).textOverflow, clipped:e.scrollWidth>e.clientWidth+1, tab:e.hasAttribute('tabindex')}; })`);
      test(`${tag}: compact kept count`, saved.some(s => s.text === 'Saved: 64 kept symbols'));
      test(`${tag}: strings stay on one line with accessible complete text and no extra tab stop`, saved.length === 2 && saved.every(s => s.lines === 1 && s.ellipsis === 'ellipsis' && s.title === s.text && s.description === s.text && !s.hidden && s.width === 1 && !s.tab));
      const clip = await page.evaluate(`(() => { const e = document.querySelector('[data-saved="amy.routines.close"]'), control=e.closest('.f-in').querySelector('input'); control.focus(); e.focus(); return { controlFocused:document.activeElement===control, clipped:e.scrollWidth>e.clientWidth+1 }; })()`);
      test(`${tag}: clipped Saved text leaves keyboard focus on its field control`, clip.controlFocused && clip.clipped);
      const { root: doc } = await page.s('DOM.getDocument');
      const { nodeId } = await page.s('DOM.querySelector', { nodeId: doc.nodeId, selector: '[data-field="amy.routines.close"]' });
      const { nodes } = await page.s('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
      test(`${tag}: accessibility tree exposes the complete Saved description on the input`, nodes.some(n => n.description?.value === saved.find(s => s.clipped)?.text));
      for (const section of ['desks','amy']) {
        await settle(page, `document.getElementById('set-${section}').scrollIntoView({block:'center'})`);
        await capture(`${tag}-saved-${section}.png`);
      }
      // Compound fields describe their group once; stepper buttons do not
      // repeat the description belonging to the primary input.
      await page.evaluate(`(() => { const e=document.querySelector('[data-field="desks.maxBusyDesks"]'); e.value=String(Number(e.value)+1); e.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('[data-wday="0"]').click(); })()`);
      await settle(page);
      const owners = await page.evaluate(`['desks.maxBusyDesks','cadence.wakeWindows'].map(key => { const e=document.getElementById('f-'+key.replace(/[^A-Za-z0-9]/g,'-')), row=e.closest('[data-row]'), id=e.getAttribute('aria-describedby'); return {key,role:e.getAttribute('role'),label:e.getAttribute('aria-label'),described:[...row.querySelectorAll('[aria-describedby]')].map(n=>n===e),description:document.getElementById(id)?.textContent,caption:row.querySelector('[data-saved]').textContent,hidden:row.querySelector('[data-saved]').getAttribute('aria-hidden')}; })`);
      test(`${tag}: Saved text describes only the primary input or named wake-window group`, owners.every(o=>o.described.length===1 && o.described[0] && o.description===o.caption && o.hidden==='true') && owners[1].role==='group' && !!owners[1].label);
      const { nodeId: groupId } = await page.s('DOM.querySelector', { nodeId: doc.nodeId, selector: '#f-cadence-wakeWindows' });
      const { nodes: groups } = await page.s('Accessibility.getPartialAXTree', { nodeId: groupId, fetchRelatives: false });
      test(`${tag}: accessibility tree gives the wake-window group the complete Saved description`, groups.some(n=>n.role?.value==='group' && n.description?.value===owners[1].description));
      // Discard removes every Saved description. Other descriptions stay, such
      // as the account start form's help and error text (JOED-155).
      await settle(page, `document.getElementById('discardBtn').click()`);
      test(`${tag}: discarding clears Saved descriptions from primary controls and groups`, await page.evaluate(`![...document.querySelectorAll('#setMain [aria-describedby]')].some(e=>e.getAttribute('aria-describedby').split(/\\s+/).some(id=>id.endsWith('-saved'))) && [...document.querySelectorAll('#setMain .vh[id$="-saved"]')].every(e=>e.hidden)`));
    } else {
      const stray = await page.evaluate(`(() => { const walker = document.createTreeWalker(document.getElementById('app'), NodeFilter.SHOW_TEXT), bad=[]; for(let n=walker.nextNode();n;n=walker.nextNode()) if(/ ·/.test(n.nodeValue) && n.parentElement.getClientRects().length && getComputedStyle(n.parentElement).visibility!=='hidden') bad.push(n.nodeValue); return bad; })()`);
      test(`${tag}: phone spaces before middle dots do not break`, !stray.length);
      test(`${tag}: separator across inline markup also has a nonbreaking space`, await page.evaluate(`document.querySelector('.key-each').previousSibling.nodeValue.endsWith('\\u00a0')`));
      await settle(page, `document.getElementById('set-cadence').scrollIntoView({block:'center'})`);
      await capture(`${tag}-phone-separators.png`);
    }
    test(`${tag}: no horizontal overflow`, await page.evaluate('document.documentElement.scrollWidth <= innerWidth'));
    test(`${tag}: no service worker`, !(await page.evaluate(`navigator.serviceWorker?.controller != null`)));
  }
  return { checks, shots, errors: page.errors };
}

// Keep the viewport planner's existing browser limit. Each additional browser
// gets its own event loop so validating/storing its week of history can't block
// another browser's CDP traffic, status pushes or confirmation timer.
function dispatchBatch(views, offset) {
  if (!offset) return runBatch(views, offset);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { views, offset } });
    let report, failure, received = false;
    worker.on('message', data => {
      if (received) failure ??= new Error(`P6 batch at ${offset} sent duplicate reports`);
      received = true;
      report = data;
    });
    worker.once('messageerror', error => { failure ??= error; });
    worker.once('error', error => { failure ??= error; });
    worker.once('exit', code => {
      if (failure) reject(failure);
      else if (code || !report) reject(new Error(`P6 batch at ${offset} exited ${code} without a complete report`));
      else resolve(report);
    });
  });
}

if (parentPort) {
  parentPort.postMessage(await runBatch(workerData.views, workerData.offset));
} else {
  const { checks, shots, browsers } = await runP6Viewports(dispatchBatch);
  writeFileSync(join(output, 'results.json'), JSON.stringify({ checks, shots, presentation: 'integrated', candidate: active.version }, null, 2) + '\n');
  writeFileSync(join(output, 'index.md'), `# JOED-26 P6a local screenshots\n\nSynthetic fixtures; ${browsers === 1 ? 'one headless browser' : `${browsers} headless browsers`}, no production connection. ${checks.length} regression checks passed.\n\nCandidate ${active.version}, sequence ${active.release_sequence}. Shared global presentation pinned to INSPR-486's reviewed 01b3080948c21899cbbacbfa3447da6799af1b56 bundle. Pretty draws six segments; canonical copy/UTC accessibility, SemVer, reduced motion and keyboard/touch are tested. Tick/coordinator review, producer/OPS compatibility and Markus's cutover remain outstanding.\n\n${shots.map(s => `- [${s}](./${s})`).join('\n')}\n`);
  console.log(JSON.stringify({ checks: checks.length, screenshots: shots.length, presentation: 'integrated' }));
}
