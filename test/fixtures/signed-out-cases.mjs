// Shared black-box inputs and assertions for the preview DOM and real browser.
import './preview-dom.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { CELL_REASON } = await import('../../public/joe/health.js');
export const reasons = Object.keys(CELL_REASON);
export const authShapes = ['302 to SSO', '303 to SSO', 'opaqueredirect', '401', '403', 'HTML content type', 'HTML body', 'HTML fragment', 'followed cross-origin redirect'];
// redirect:manual prevents the defensive followed-cross-origin shape natively.
export const nativeAuthShapes = authShapes.filter(shape => shape !== 'followed cross-origin redirect');
export const widths = [390, 1440];
export const screens = ['desk', 'history', 'results', 'settings', 'system'];
export const blame = 'Broker connection down — tell Amy to check the feed; stale; not exact';
export const valid = JSON.parse(readFileSync(new URL('../../fixtures/valid.json', import.meta.url)));
export function pageFixture() {
  const f = structuredClone(valid);
  f.data.brokerAccount.cash = { amount: '1234.56', currency: 'EUR' };
  for (const desk of f.data.desks) {
    desk.action = blame;
    desk.learning = { status: 'blocked', headline: blame, detail: blame, iteration: 7 };
    desk.issues = [];
  }
  return f;
}
export const dirtyPreview = config => JSON.stringify({ baseRev: config.rev, values: { 'desks.stage0.capEur': '1001' } });
export function authResponse(shape) {
  if (shape === 'opaqueredirect') return { type: 'opaqueredirect', status: 0 };
  if (shape === 'followed cross-origin redirect') return { status: 200, redirected: true, url: 'https://sso.example.invalid/sign_in', headers: new Headers(), json: async () => ({}) };
  if (shape === 'HTML content type') return new Response('<h1>Sign in</h1>', { headers: { 'Content-Type': 'text/html' } });
  if (shape === 'HTML fragment') return new Response('<form>Sign in</form>');
  if (shape === '303 to SSO') return new Response(null, { status: 303, headers: { Location: 'https://sso.example.invalid/sign_in' } });
  if (shape === '302 to SSO') return new Response(null, { status: 302, headers: { Location: 'https://sso.example.invalid/sign_in' } });
  if (shape === 'HTML body') return new Response('<!doctype html><html><body>Sign in</body></html>');
  return new Response('{}', { status: Number(shape) });
}

// Historical non-auth snapshot schema. Keep its shape unchanged so the old
// hashes remain independently comparable; authentication uses retainedDocument
// below and never uses these selected-value collections as an oracle.
export function renderedSnapshot(document, visible) {
  const elements = [...document.querySelectorAll('*')].filter(visible);
  const norm = text => String(text ?? '').replace(/\s+/g, ' ').trim();
  const copy = norm([document.body.innerText, ...elements.flatMap(n => [n.getAttribute('aria-label'), n.getAttribute('title')])].filter(Boolean).join(' '));
  const regions = ['acctHero', 'heroL', 'desk-j', 'desk-joe', 'desk-joel', 'positions', 'kept', 'histCompare', 'jAcct', 'rheroL', 'tiles', 'breakdown', 'cal', 'daypanel', 'rtRows', 'setMain', 'accountStartSummary'];
  if (document.body.dataset.screen === 'system') regions.push('systemMain');
  const values = {};
  // Money, quantities, counts and symbol labels in every currently rendered
  // value container. Captions/ages and dates deliberately aren't value nodes.
  const valueText = n => {
    const text = norm(n.matches('.account-cash') ? n.querySelector('.cash-amount')?.innerText ?? n.innerText.split('·')[0] : n.innerText);
    return n.matches('.account-cash') && !/\d/.test(text) ? '' : text;
  };
  const selector = '.bn, .cash-amount, .account-cash, .acct-cash b, .acct-item b, .num, .tval, .cell .v, .wk .v, .pct, .basis, .position-summary, .position-mobile, [data-value], .f-saved.on, .prow .name b';
  for (const id of regions) {
    const root = document.getElementById(id);
    if (!root || !visible(root)) continue;
    values[id] = id === 'accountStartSummary' && /[0-9]/.test(root.innerText) ? [norm(root.innerText)] : [...new Set([...root.querySelectorAll(selector)].filter(visible).map(valueText).filter(t => t && t !== '—'))];
  }
  return { copy, values, regions: Object.fromEntries(regions.map(id => { const n = document.getElementById(id); return [id, n && visible(n) ? norm(n.innerText) : '']; })),
    headline: document.getElementById('statusAlertText').textContent,
    reload: visible(document.getElementById('signInReload')),
    ages: elements.filter(n => n.hasAttribute('data-age')).map(n => norm(n.innerText)) };
}
// Serialize the entire retained body, including hidden markup and every live
// form value. Only explicit freeze attributes and suppressed motion classes normalize.
// This has no wording or value allow-list and runs unchanged in the browser.
export function retainedDocument(document, { markOnly = false, encode } = {}) {
  const app = document.getElementById('app');
  const marked = app.hasAttribute('data-last-known') &&
    document.getElementById('main').getAttribute('aria-describedby')?.split(/\s+/).includes('lastKnownLabel');
  if (markOnly) return { marked };

  let ownedArrays = true;
  const serialize = node => {
    if (typeof node === 'string') return node;
    if (node.nodeType === 3 || node.nodeType === 8) return [node.nodeType, node.nodeValue];
    if (node.id === 'signedOutBanner') return null;
    // Chrome gives us a fresh ordered array. Reuse its consumed slots for
    // the pairs and avoid creating a NamedNodeMap and Attrs on each page.
    // Named controls can shadow a form's attribute methods. Keep the
    // original positional reads there and the plain-object preview path.
    const tag = node.tagName;
    const names = tag === 'FORM' ? null : node.getAttributeNames?.();
    // A preview encoder cannot assume ownership of an array supplied by a node.
    if (names != null) ownedArrays = false;
    let attrs = names, pairs;
    if (!attrs) {
      const raw = node.attributes;
      if (raw?.[Symbol.iterator]) attrs = raw;
      else {
        // Each preview capture can compact its own fresh entries in place.
        pairs = Object.entries(raw ?? {});
        attrs = pairs;
      }
    }
    const attributes = names ?? pairs ?? [];
    const motion = !names || names.includes('data-frozen-motion');
    let written = 0;
    for (let i = 0, count = attrs.length; i < count; i++) {
      // Different namespaces can share a qualified name. Switch to
      // positional reads at the first collision, before overwriting it.
      if (attrs === names && names.indexOf(names[i], i + 1) !== -1) attrs = node.attributes;
      const attr = attrs[i];
      const name = attrs === names ? attr : pairs ? attr[0] : attr.name;
      if (name === 'data-frozen' || name === 'data-frozen-motion' ||
          ((name === 'data-last-known' || name === 'inert') && node.id === 'app')) continue;
      // A null-namespace lookup preserves case even on HTML elements.
      let value = attrs === names ? node.getAttributeNS(null, name) ?? node.attributes[i].value
        : pairs ? attr[1] : attr.value;
      if (name === 'class' && motion) {
        const original = node.getAttribute('data-frozen-motion');
        if (original !== null && value === original.split(/\s+/).filter(c => !['dot-live', 'live-dot', 'draw-in', 'fade-in'].includes(c)).join(' ')) value = original;
      }
      if (name === 'aria-describedby' && node.id === 'main') {
        value = value.split(/\s+/).filter(v => v !== 'lastKnownLabel').join(' ');
        if (!value) continue;
      }
      if (pairs) {
        attr[1] = value;
        pairs[written++] = attr;
      } else attributes[written++] = [name, value];
    }
    if (written !== attributes.length) attributes.length = written;
    // Follow sibling links, including text and comments, without asking
    // Chrome to create a live NodeList for every element of each new page.
    const children = [];
    const first = node.firstChild;
    if (first !== undefined) {
      for (let n = first; n; n = n.nextSibling) {
        const child = serialize(n);
        if (child !== null) children.push(child);
      }
    } else {
      for (const n of node.childNodes ?? node.children ?? []) {
        const child = serialize(n);
        if (child !== null) children.push(child);
      }
    }
    return [tag, attributes, node.value, node.checked, node.selected, children];
  };
  const banner = document.getElementById('signedOutBanner');
  const tree = serialize(document.body);
  return { dom: encode ? encode(tree, ownedArrays) : JSON.stringify(tree),
    headline: banner.querySelector('strong').textContent,
    reload: !banner.hidden && Boolean(banner.querySelector('[data-sign-in-reload]')),
    marked,
    label: document.getElementById('lastKnownLabel').textContent,
    inert: app.hasAttribute('inert'), bannerInert: Boolean(banner.closest('[inert]')), openDialogs: document.querySelectorAll('dialog[open]').length,
    motionClasses: document.querySelectorAll('#app .dot-live, #app .live-dot, #app .draw-in, #app .fade-in').length,
    frozenSections: [...document.querySelectorAll('[data-frozen]')].map(n => n.id).filter(Boolean),
    unmarkedHeaders: [...document.querySelectorAll('#app .sec-h, #app .sec-head, #app .scr-h, #app .desk-disclosure')].filter(n => !n.closest('[data-frozen]')).map(n => n.textContent) };
}
export function assertSignedOutPage(after, before, tag) {
  assert.match(after.headline, /^Signed out — data as of (?:\d{2}:\d{2}:\d{2}|unknown) \(Vienna\), not updating — reload to sign in$/, tag);
  assert.equal(after.motionClasses, 0, `${tag}: freshness and entrance animation classes removed`);
  assert.equal(after.inert, true, `${tag}: retained region is inert`);
  assert.equal(after.bannerInert, false, `${tag}: banner is outside inert region`);
  assert.equal(after.openDialogs, 0, `${tag}: no modal blocks Reload`);
  assert.deepEqual(after.frozenSections.toSorted(), ['acctHero', 'deskHero', 'desk-j', 'desk-joe', 'desk-joel', 'positions', 'kept', 'rhero', 'tiles', 'breakdown', 'cal', 'daypanel', 'histChart', 'histCompare', 'jAcct', 'setMain', 'systemMain', 'calSum', 'j-accounting'].toSorted(), `${tag}: every value section is marked stale`);
  assert.deepEqual(after.unmarkedHeaders, [], `${tag}: every section header is marked, including collapsed disclosures`);
  assert.equal(after.reload, true, `${tag}: Reload visible`);
  assert.equal(after.marked, true, `${tag}: main describes the entire board as last known`);
  assert.equal(after.label, 'Last known — signed out', tag);
  if (after.dom !== before.dom) {
    let at = 0; while (at < before.dom.length && before.dom[at] === after.dom[at]) at++;
    assert.fail(`${tag}: retained DOM differs at byte ${at}; before ${JSON.stringify(before.dom.slice(Math.max(0, at - 100), at + 180))}; after ${JSON.stringify(after.dom.slice(Math.max(0, at - 100), at + 180))}`);
  }
}
