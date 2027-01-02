// Node-only DOM for the capture selector inventory. Parse the real HTML and
// rendered panels; unsupported selector syntax fails instead of matching all.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as nodeModule from 'node:module';

const baseline = process.env.JOED_PRESENTATION_BASELINE;
if (baseline && !['a941776', '204b83d', 'd83f7ff', '32bf68e'].includes(baseline)) throw new Error('Unsupported presentation baseline');
const sourceAt = url => baseline ? execFileSync('git', ['show', `${baseline}:public/joe/${new URL(url).pathname.split('/public/joe/')[1]}`], { encoding: 'utf8' }) : fs.readFileSync(url, 'utf8');

const mapped = (specifier, parentURL) => (parentURL?.includes('/public/joe/') && !parentURL.includes('/public/joe/contracts/') &&
  (specifier === './time.mjs' || specifier === './market-calendar.json' || specifier.startsWith('./contracts/'))
  ? new URL(`../../${specifier.slice(2)}`, parentURL).href : specifier);
if (nodeModule.registerHooks) {
  nodeModule.registerHooks({
    resolve: (specifier, context, next) => next(mapped(specifier, context.parentURL), context),
    load(url, context, next) {
      if (baseline && url.startsWith('file:') && /\/public\/joe\/[^/]+\.js(?:\?.*)?$/.test(url)) return { format: 'module', source: sourceAt(url), shortCircuit: true };
      return next(url, context);
    },
  });
} else {
  if (baseline) throw new Error('Baseline capture requires Node registerHooks');
  nodeModule.register(`data:text/javascript,${encodeURIComponent(`const mapped = ${mapped.toString()};
export async function resolve(specifier, context, next) { return next(mapped(specifier, context.parentURL), context); }`)}`, import.meta.url);
}

// Expose existing markup builders in a test-only module instance. Production
// sources and exports stay untouched; their imports retain the real modules.
export async function builders(file, names, instance = '', setup = '') {
  const url = new URL(`../../public/joe/${file}`, import.meta.url);
  const source = sourceAt(url).replace(/from (['"])(\.[^'"]+)\1/g,
    (_match, _quote, specifier) => `from ${JSON.stringify(new URL(mapped(specifier, url.href), url).href)}`);
  return import(`data:text/javascript,${encodeURIComponent(`${source}\n${setup}\nexport { ${names.join(', ')} };\n//# sourceURL=${url.href}?preview-builders${instance}`)}`);
}

const decode = text => text.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g,
  value => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': '\u00a0' })[value]);
const voids = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
function classList(element) {
  const read = () => new Set((element.getAttribute('class') ?? '').match(/[^\t\n\f\r ]+/g) ?? []);
  const write = tokens => {
    if (tokens.size || element.getAttribute('class') !== null) element.setAttribute('class', [...tokens].join(' '));
  };
  const validate = value => {
    const token = String(value);
    if (!token) throw new DOMException('Empty class token', 'SyntaxError');
    if (/[\t\n\f\r ]/.test(token)) throw new DOMException('Whitespace in class token', 'InvalidCharacterError');
    return token;
  };
  return {
    add(...values) { const tokens = values.map(validate), current = read(); tokens.forEach(t => current.add(t)); write(current); },
    remove(...values) { const tokens = values.map(validate), current = read(); tokens.forEach(t => current.delete(t)); write(current); },
    contains(value) { return read().has(validate(value)); },
    toggle(value, force) {
      const token = validate(value), current = read(), present = current.has(token);
      const next = force === undefined ? !present : Boolean(force);
      if (next !== present) { if (next) current.add(token); else current.delete(token); write(current); }
      return next;
    },
  };
}

// Stop at the first live match. A previous hit can be detached or preceded
// by another element with the same ID after any edit.
export function findId(root, id) {
  for (const child of root.children) {
    if (!(child instanceof Element)) continue;
    if (child.id === id) return child;
    const match = findId(child, id);
    if (match) return match;
  }
  return null;
}

function mixedQuery(root, parts) {
  const groups = [];
  for (const part of parts) {
    const chain = part.split(/\s+/);
    // Leave all other syntax to separate queries, including their lazy errors.
    if (!chain.every(s => /^(?:[\w-]+|(?:\.[\w-]+)+|\[[\w-]+\])$/.test(s))) return null;
    const target = chain.pop();
    const classes = target.startsWith('.') ? target.slice(1).split('.') : null;
    const attr = target.startsWith('[') ? target.slice(1, -1) : null;
    groups.push({ target, classes, attr, ancestors: chain.reverse(), found: [] });
  }
  for (const node of root.querySelectorAll('*')) {
    let names;
    for (const { target, classes, attr, ancestors, found } of groups) {
      if (classes) {
        names ??= (node.getAttribute('class') ?? '').split(/\s+/);
        if (!classes.every(name => names.includes(name))) continue;
      } else if (attr ? node.getAttribute(attr) === null : node.tagName !== target) continue;
      let match = node;
      for (const ancestor of ancestors) {
        match = match.parentElement?.closest(ancestor);
        if (!match) break;
      }
      if (match) found.push(node);
    }
  }
  // Evaluate even overlapping selectors, then keep the first occurrence in list order.
  return [...new Set(groups.flatMap(group => group.found))];
}

const selectorCache = new Map();
function compileSelector(selector) {
  if (selector === '*') return () => true;
  const not = [...selector.matchAll(/:not\(([^)]+)\)/g)].map(m => m[1]);
  let rest = selector.replace(/:not\([^)]+\)/g, '');
  const tag = rest.match(/^[\w-]+/)?.[0];
  if (tag) rest = rest.slice(tag.length);
  const parts = [...rest.matchAll(/([.#])([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g)];
  assertSelector(parts.map(m => m[0]).join('') === rest, selector);
  return node => (!tag || tag === node.tagName) && not.every(s => !node.matches(s)) && parts.every(([, prefix, name, attr, value]) =>
    prefix === '#' ? node.id === name : prefix === '.' ? (node.getAttribute('class') ?? '').split(/\s+/).includes(name)
      : value === undefined ? node.getAttribute(attr) !== null : node.getAttribute(attr) === value);
}

const openingTags = new Map();
function parseOpeningTag(token) {
  const cacheable = token.length <= 256;
  if (cacheable) {
    const cached = openingTags.get(token);
    if (cached) return cached;
    // Copy before matching so neither the key nor its fields can pin a whole
    // HTML fragment. UTF-16 preserves every code unit, including lone surrogates.
    token = Buffer.from(token, 'utf16le').toString('utf16le');
  }
  const tag = token.match(/^<([\w-]+)/)?.[1];
  if (!tag) return;
  const selfClosing = token.endsWith('/>');
  const attributes = {};
  for (const [, key, double, single, bare] of token.slice(tag.length + 1, selfClosing ? -2 : -1)
    .matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) attributes[key] = decode(double ?? single ?? bare ?? '');
  const parsed = { tagName: tag.toLowerCase(), attributes, selfClosing };
  if (cacheable) {
    if (openingTags.size >= 2048) openingTags.clear();
    Object.freeze(attributes);
    openingTags.set(token, Object.freeze(parsed));
  }
  return parsed;
}

class Element {
  constructor(tagName = 'document', attributes = {}, parentElement = null) {
    this.tagName = tagName;
    this.attributes = attributes;
    this.dataset = {};
    for (const key in attributes) {
      if (!key.startsWith('data-') || !Object.hasOwn(attributes, key)) continue;
      const name = key.slice(5).replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
      // Define an ordinary own property even for data-__proto__.
      Object.defineProperty(this.dataset, name, { value: attributes[key], writable: true, enumerable: true, configurable: true });
    }
    this.parentElement = parentElement;
    this.children = [];
    this.style = {};
    this.clientWidth = 0;
    this.clientHeight = 0;
  }
  // The first read or a test stub installs the same writable own property.
  get classList() { return this.classList = classList(this); }
  set classList(value) {
    Object.defineProperty(this, 'classList', { value, writable: true, enumerable: true, configurable: true });
  }
  get id() { return this.getAttribute('id'); }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(value) { this.toggleAttribute('hidden', value); }
  get title() { return this.getAttribute('title') ?? ''; }
  set title(value) { this.setAttribute('title', value); }
  get firstElementChild() { return this.children.find(n => n instanceof Element) ?? null; }
  set firstElementChild(value) { Object.defineProperty(this, 'firstElementChild', { value, configurable: true, writable: true }); }
  contains(node) { return Boolean(node && (node === this || this.children.some(n => n instanceof Element && n.contains(node)))); }
  getBoundingClientRect() { return { x: 0, y: 0, top: 0, left: 0, right: this.clientWidth, bottom: this.clientHeight, width: this.clientWidth, height: this.clientHeight }; }
  get textContent() { return this.children.map(n => typeof n === 'string' ? decode(n) : n.textContent).join(''); }
  set textContent(text) { this.children = [text]; }
  get innerHTML() { return this.html ?? ''; }
  set innerHTML(html) {
    this.html = html;
    this.children = [];
    let parent = this;
    for (const [token] of html.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<!doctype[^>]*>/gi, '')
      .matchAll(/<(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+/g)) {
      if (!token.startsWith('<')) { parent.children.push(token); continue; }
      if (token.startsWith('</')) { parent = parent.parentElement ?? this; continue; }
      const parsed = parseOpeningTag(token);
      if (!parsed) continue;
      const node = new Element(parsed.tagName, { ...parsed.attributes }, parent);
      parent.children.push(node);
      if (!voids.has(node.tagName) && !parsed.selfClosing) parent = node;
    }
  }
  getAttribute(key) { return this.attributes[key] ?? null; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  hasAttribute(key) { return this.getAttribute(key) !== null; }
  removeAttribute(key) { delete this.attributes[key]; }
  toggleAttribute(key, force = !this.hasAttribute(key)) { if (force) this.setAttribute(key, ''); else this.removeAttribute(key); return Boolean(force); }
  getElementById(id) { return this.querySelector(`#${id}`); }
  matches(selector) {
    if (!selectorCache.has(selector)) selectorCache.set(selector, compileSelector(selector));
    return selectorCache.get(selector)(this);
  }
  closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null; }
  querySelectorAll(selector) {
    if (selector.includes(',')) {
      const parts = selector.split(',').map(s => s.trim());
      if (parts.every(s => /^(?:\.[\w-]+)+$/.test(s))) {
        // Read classes once per descendant, keeping results in selector-list
        // order just like separate queries, including compound classes.
        const groups = parts.map(s => s.slice(1).split('.'));
        // Every match needs a group's first token. The validated names are
        // literal outside character classes. Bound the pattern for long lists.
        const firstClass = selector.length <= 1024
          ? new RegExp(`(?:^|\\s)(?:${groups.map(group => group[0]).join('|')})(?:\\s|$)`) : null;
        const found = groups.map(() => []);
        for (const node of this.querySelectorAll('*')) {
          const value = node.getAttribute('class');
          if (typeof value === 'string' && firstClass && !firstClass.test(value)) continue;
          const names = value?.split(/\s+/);
          if (!names) continue;
          for (let i = 0; i < groups.length; i++) {
            if (groups[i].every(name => names.includes(name))) found[i].push(node);
          }
        }
        return [...new Set(found.flat())];
      }
      return mixedQuery(this, parts) ?? [...new Set(parts.flatMap(s => this.querySelectorAll(s)))];
    }
    if (selector === ':scope > svg') return this.children.filter(n => n instanceof Element && n.tagName === 'svg');
    if (selector.includes(' > ')) {
      const [parent, child] = selector.split(' > ');
      return this.querySelectorAll(parent).flatMap(n => n.children.filter(c => c instanceof Element && c.matches(child)));
    }
    const parts = selector.trim().split(/\s+/);
    const simple = parts.length === 1;
    const simpleMatch = simple && /^#[\w-]+$/.test(selector) ? node => node.id === selector.slice(1)
      : simple && /^\.[\w-]+$/.test(selector) ? node => (node.getAttribute('class') ?? '').split(/\s+/).includes(selector.slice(1)) : null;
    const matches = node => {
      if (simpleMatch) return simpleMatch(node);
      if (!node.matches(parts.at(-1))) return false;
      let ancestor = node.parentElement;
      for (let i = parts.length - 2; i >= 0; i--) {
        while (ancestor && !ancestor.matches(parts[i])) ancestor = ancestor.parentElement;
        if (!ancestor) return false;
        ancestor = ancestor.parentElement;
      }
      return true;
    };
    const found = [];
    const walk = node => { for (const child of node.children) if (child instanceof Element) { if (selector === '*' || matches(child)) found.push(child); walk(child); } };
    walk(this);
    return found;
  }
  querySelector(selector) {
    if (/^#[\w-]+$/.test(selector)) return findId(this, selector.slice(1));
    return this.querySelectorAll(selector)[0] ?? null;
  }
  insertAdjacentHTML(position, html) {
    assertSelector(position === 'afterbegin', position);
    const fragment = new Element(); fragment.innerHTML = html;
    for (const child of fragment.children) if (child instanceof Element) child.parentElement = this;
    this.children.unshift(...fragment.children);
  }
  remove() { this.parentElement.children = this.parentElement.children.filter(n => n !== this); }
  insertBefore(node, before) {
    node.remove();
    node.parentElement = this;
    const index = before ? this.children.indexOf(before) : this.children.length;
    this.children.splice(index, 0, node);
  }
}
function assertSelector(ok, selector) { if (!ok) throw new Error(`Unsupported test DOM selector: ${selector}`); }
export function htmlDocument(html) { const document = new Element(); document.innerHTML = html; document.activeElement = null; return document; }
