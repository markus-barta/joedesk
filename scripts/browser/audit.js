// Injected into the page: measurements for the craft rules and the AC scans.
// Returns plain data; the runner decides pass or fail.
(() => {
  // Only share styles within a single synchronous, read-only scan. Keep the
  // computed style for visible nodes so the scan needn't fetch it again.
  // A zero-size ancestor can have visible children. Test its style separately.
  function shown(el, styles) {
    if (!el || el === document.documentElement) return true;
    if (styles?.has(el)) return styles.get(el);
    const cs = getComputedStyle(el);
    const result = cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) !== 0 &&
      !el.hidden && shown(el.parentElement, styles) ? cs : null;
    styles?.set(el, result);
    return result;
  }
  const visibleBox = (el, styles, box) => {
    if (!(el instanceof Element) || !el.isConnected) return null;
    const r = box ?? el.getBoundingClientRect();
    if (r.width < 0.5 || r.height < 0.5) return null;
    return shown(el, styles) ? r : null;
  };
  // Array.filter and Array.find pass the index and array instead of a style cache and box.
  const visible = (el, styles, box) => Boolean(styles instanceof Map ? visibleBox(el, styles, box) : visibleBox(el));
  function parseColor(value) {
    const s = String(value).trim();
    let m = s.match(/^rgba?\(([^)]+)\)$/);
    if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; }
    m = s.match(/^color\(srgb\s+([^)]+)\)$/);
    if (m) { const [rgb, a] = m[1].split('/'); const p = rgb.trim().split(/\s+/).map(Number); return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: a === undefined ? 1 : Number(a) }; }
    if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    return null;
  }
  const over = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // Sibling labels and SVG text often share the same background stack.
  // Composite each ancestor once per contrast scan, in paint order.
  function background(el, cache, base, styles) {
    if (!el) return base;
    if (cache.has(el)) return cache.get(el);
    const color = parseColor((styles.get(el) ?? getComputedStyle(el)).backgroundColor);
    const below = color?.a >= 1 ? base : background(el.parentElement, cache, base, styles);
    const bg = color?.a > 0 ? over(color, below) : below;
    cache.set(el, bg);
    return bg;
  }
  function ownText(el) {
    let text = '';
    for (const child of el.childNodes) if (child.nodeType === 3) text += child.nodeValue;
    return text.trim();
  }
  // One visual line. An ellipsis fragment sits inside the text's band; a
  // wrapped second line does not overlap it.
  function lineBands(rects) {
    const bands = [];
    for (const rect of rects) {
      if (rect.width <= 0) continue;
      const band = bands.find(b => Math.min(b.bottom, rect.bottom) - Math.max(b.top, rect.top) > 0.5);
      if (band) { band.top = Math.min(band.top, rect.top); band.bottom = Math.max(band.bottom, rect.bottom); }
      else bands.push({ top: rect.top, bottom: rect.bottom });
    }
    return bands.length;
  }

  window.__audit = {
    visible, parseColor,
    // For one synchronous, read-only pass after the last scroll. Horizontal
    // needs every raw box, even when visibility rejects the element.
    screenScan() {
      const boxes = new Map(), styles = new Map();
      const rect = el => {
        if (!boxes.has(el)) boxes.set(el, el.getBoundingClientRect());
        return boxes.get(el);
      };
      return { ...this, elements: [...document.querySelectorAll('body *')], styles, rect,
        visible: el => visible(el, styles, rect(el)) };
    },
    deskCaption(cell) {
      const caption = matchMedia('(max-width: 480px)').matches && cell.dataset.cell === 'hero.since'
        ? cell.querySelector('.phone-primary-note > span') : cell.querySelector('.c');
      return caption?.innerText.trim() ?? '';
    },
    phoneSessionFits(el) {
      const { styles = new Map(), rect } = this;
      const label = visibleBox(el, styles, rect?.(el));
      if (!label) return false;
      const cs = styles.get(el), hero = el.closest('.hero-k'), row = rect?.(hero) ?? hero.getBoundingClientRect();
      return el.title === el.textContent && cs.textOverflow !== 'ellipsis' && cs.whiteSpace !== 'nowrap' &&
        el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight &&
        label.top >= row.top && label.bottom <= row.bottom && label.left >= row.left && label.right <= row.right;
    },
    headerLayout() {
      return { ...this.headerGeometry(), horizontal: this.horizontal() };
    },
    // The sweep has its own page-edge checks. Re-measure the header for
    // every status label without walking the entire document each time.
    headerGeometry() {
      const styles = new Map(), row = document.querySelector('.top-in'), r = row.getBoundingClientRect();
      const selectors = ['.brand', '#modeLabel', '#hdrHealth', '#settingsBtn', '#themeBtn', '.nav'];
      const items = [];
      for (const selector of selectors) {
        const e = row.querySelector(selector);
        if (!e && selector === '.nav') continue;
        const box = e.getBoundingClientRect();
        const shown = visible(e, styles, box);
        if (shown || selector !== '.nav') items.push({ selector, visible: shown, left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height });
      }
      const css = styles.get(row) ?? getComputedStyle(row);
      const left = r.left + parseFloat(css.paddingLeft) - 0.02, right = r.right - parseFloat(css.paddingRight) + 0.02;
      const overlaps = items.flatMap((a, i) => items.slice(i + 1).filter(b =>
        Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top)).map(b => [a.selector, b.selector]));
      const button = row.querySelector('#hdrHealth'), label = button.querySelector('.lbl');
      const word = [...label.querySelectorAll('b > span')].find(el => visible(el, styles)) ?? label.querySelector('b');
      const range = document.createRange(); range.selectNodeContents(word);
      const symbol = button.querySelector(':scope > svg'), icon = visibleBox(symbol, styles), target = items.find(item => item.selector === '#hdrHealth');
      const text = label.getBoundingClientRect(), labelStyle = styles.get(label) ?? getComputedStyle(label);
      const iconInside = !icon || (icon.left >= target.left && icon.right <= target.right && icon.top >= target.top && icon.bottom <= target.bottom);
      const iconOverlap = Boolean(icon) && Math.min(icon.right, text.right) > Math.max(icon.left, text.left) && Math.min(icon.bottom, text.bottom) > Math.max(icon.top, text.top);
      const mark = row.querySelector('.brand .word'), wordmark = visibleBox(mark, styles);
      return { items, overlaps, paper: row.querySelector('#modeLabel').textContent.trim(),
        inRow: items.every(b => b.visible && b.left >= left && b.right <= right && b.top >= r.top && b.bottom <= r.bottom),
        wordmarkClipped: Boolean(wordmark) && mark.firstElementChild.getBoundingClientRect().width > wordmark.width + 0.02,
        status: { height: text.height, lineHeight: parseFloat(labelStyle.lineHeight),
          // Chromium may return the clipped text and its ellipsis as two
          // rectangles. Rectangles that share a vertical band are one line.
          lines: lineBands(range.getClientRects()), nowrap: labelStyle.whiteSpace, word: word.textContent,
          iconInside, iconOverlap, tabular: (styles.get(button) ?? getComputedStyle(button)).fontVariantNumeric.includes('tabular-nums') },
        overflow: button.scrollWidth > button.clientWidth || label.scrollWidth > label.clientWidth };
    },
    contrast() {
      const { styles = new Map(), rect } = this, backgrounds = new Map();
      const base = parseColor((styles.get(document.body) ?? getComputedStyle(document.body)).backgroundColor) ?? { r: 255, g: 255, b: 255, a: 1 };
      const failures = [];
      for (const el of this.elements ?? document.querySelectorAll('body *')) {
        const svg = el.closest('svg'), svgText = el.tagName.toLowerCase() === 'text';
        if (svg && !svgText) continue;
        const text = svgText ? el.textContent.trim() : ownText(el);
        // Shared version separators are decorative (aria-hidden); the digits
        // and the canonical accessible name are covered by P6.
        if (!text || !visible(el, styles, rect?.(el)) || el.closest('.coordinate .separator')) continue;
        const cs = styles.get(el);
        const fg = parseColor(svgText ? cs.fill : cs.color);
        if (!fg) continue;
        const bg = background(svg ? svg.parentElement : el, backgrounds, base, styles);
        const value = ratio(over(fg, bg), bg);
        if (value < 4.5) failures.push({ text: text.slice(0, 40), ratio: Number(value.toFixed(2)), cls: el.className?.baseVal ?? el.className });
      }
      return failures;
    },
    clipping() {
      const { styles = new Map(), rect } = this;
      const failures = [];
      for (const el of this.elements ?? document.querySelectorAll('body *')) {
        // The two clamped state lines (data-clamp) are measured by clamps().
        if (el.closest('svg') || el.closest('[data-clamp]')) continue;
        // P6 Saved captions have an explicit one-line contract, checked by the
        // P6 browser suite (full title and the field control's description;
        // the Saved line itself never takes focus).
        if (el.matches('[data-saved]')) continue;
        const box = rect?.(el) ?? el.getBoundingClientRect();
        if (!visible(el, styles, box)) continue;
        // A standalone visibility predicate may not populate the style cache.
        const cs = styles.get(el) ?? getComputedStyle(el);
        // Household faults may name three independent desk reasons. The
        // capped caption retains its complete accessible text and hover title.
        if (el.matches('.primary-caption.day-caption')) {
          const lines = matchMedia('(max-width: 480px)').matches ? 3 : 2;
          const words = text => text.replace(/\u00a0/g, ' ');
          if (words(el.title) !== words(el.textContent) || el.getAttribute('aria-hidden') === 'true' ||
              cs.webkitLineClamp !== String(lines) || cs.overflowY !== 'hidden' ||
              Math.abs(box.height - lines * parseFloat(cs.lineHeight)) > 0.5)
            failures.push({ el: 'household caption', why: 'missing full title or fixed-line clamp' });
          continue;
        }
        // Desk status may yield to a one-line check-in. Require the complete
        // native title and the actual ellipsis contract before accepting it.
        if (el.matches('.dcard .state > span[title]')) {
          if (el.title !== el.textContent || cs.textOverflow !== 'ellipsis' || cs.whiteSpace !== 'nowrap' || cs.overflowX !== 'hidden') failures.push({ el: 'desk status', why: 'missing full title or ellipsis' });
          continue;
        }
        // Phone dates wrap in their own column. Compact row words and
        // wider-screen session labels retain the one-line treatment.
        if (el.matches('.cut-line')) {
          if (el.closest('#heroL .hero-k') && matchMedia('(max-width: 480px)').matches) {
            if (!this.phoneSessionFits(el)) failures.push({ el: 'phone session label', why: 'incomplete date or title', text: el.textContent });
            continue;
          }
          // The page joins units and, on a phone, separators in text (app.js
          // fixUnits), never in a title: the words shown must be the title's.
          if (el.title !== el.textContent || cs.textOverflow !== 'ellipsis' || cs.whiteSpace !== 'nowrap' || cs.overflowX !== 'hidden') failures.push({ el: 'cut line', why: 'missing full title or ellipsis', text: el.textContent.trim().slice(0, 40),
            sameTitle: el.title === el.textContent, css: [cs.textOverflow, cs.whiteSpace, cs.overflowX].join(' ') });
          continue;
        }
        // Phone summaries reserve one line, with every reason in the native
        // title and accessible button text. The existing card is one tap away.
        if (el.matches('.disclosure-warning .summary-text')) {
          const words = text => text.replace(/\u00a0/g, ' ');
          const full = el.parentElement.querySelector('.vh');
          if (!words(el.title).includes(words(el.textContent)) || words(full?.textContent ?? '') !== words(el.title) || cs.textOverflow !== 'ellipsis' || cs.whiteSpace !== 'nowrap' || cs.height !== '14px' || cs.overflowY !== 'hidden') failures.push({ el: 'phone summary', why: 'missing full reason or fixed-line ellipsis' });
          continue;
        }
        if (cs.textOverflow === 'ellipsis' && el.textContent.trim()) failures.push({ el: el.className || el.tagName, why: 'ellipsis' });
        const clips = /(hidden|clip|auto|scroll)/.test(cs.overflowX) && !el.classList.contains('vh') && el.id !== 'tip';
        if (clips && el.scrollWidth > el.clientWidth + 1 && el.textContent.trim()) failures.push({ el: `${el.tagName}.${el.className}`, why: `scroll ${el.scrollWidth} > ${el.clientWidth}`, text: el.textContent.trim().slice(0, 40) });
        // Visible overflow clips too: text wider than its own cell spills
        // under its neighbour. Only boxes with their own text are measured.
        else if (!clips && cs.display !== 'inline' && el.clientWidth > 0 && ownText(el) && !el.closest('.ctip, #tip, .vh')) {
          const range = document.createRange();
          range.selectNodeContents(el);
          const text = range.getBoundingClientRect();
          const inner = { left: box.left + (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.borderLeftWidth) || 0) - 1, right: box.right - (parseFloat(cs.paddingRight) || 0) - (parseFloat(cs.borderRightWidth) || 0) + 1 };
          if (text.width > 0 && (text.left < inner.left || text.right > inner.right)) failures.push({ el: `${el.tagName}.${el.className}`, why: `text ${Math.round(text.left)}–${Math.round(text.right)} outside ${Math.round(inner.left)}–${Math.round(inner.right)}`, text: el.textContent.trim().slice(0, 40) });
        }
      }
      return failures;
    },
    // A clamped line shows only whole lines (none is cut through), ends in an
    // ellipsis when it is longer, and its full text is given elsewhere: the
    // title for one line, the explanation tip (data-say) for two.
    clamps(elements = document.querySelectorAll('[data-clamp]')) {
      const { styles = new Map(), rect } = this, range = document.createRange(), out = [];
      for (const el of elements) {
        const box = visibleBox(el, styles, rect?.(el));
        if (!box) continue;
        const lines = Number(el.dataset.clamp), cs = styles.get(el), lh = parseFloat(cs.lineHeight);
        const shown = box.height / lh;
        range.selectNodeContents(el);
        const cut = [...range.getClientRects()].filter(r => r.width > 0 && r.top < box.bottom - 0.5 && r.bottom > box.bottom + 0.5).length;
        const words = text => text?.replace(/\u00a0/g, ' ');
        // On phones the desk breakdown may use as many whole lines as it needs.
        if (el.matches('#heroL .say > span:has(.desk-pnl)') && matchMedia('(max-width: 480px)').matches) {
          const fits = cs.whiteSpace !== 'nowrap' && cs.webkitLineClamp === 'none' &&
            el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight &&
            el.parentElement.scrollHeight <= el.parentElement.clientHeight;
          out.push({ ok: !cut && fits && words(el.parentElement.title) === words(el.textContent), text: el.textContent, shown, cut, truncated: !fits });
          continue;
        }
        const whole = Math.abs(shown - Math.round(shown)) < 0.02 && Math.round(shown) >= 1 && Math.round(shown) <= lines;
        const ellipsis = lines === 1 ? cs.textOverflow === 'ellipsis' && cs.whiteSpace === 'nowrap' && cs.overflowX === 'hidden'
          : cs.webkitLineClamp === String(lines) && cs.overflowY === 'hidden';
        const full = el.innerText.trim();
        const complete = el.querySelector('.status-full')?.textContent ?? full;
        const given = lines === 1 ? words(el.closest('[title]')?.title) === words(complete) : Boolean(el.closest('[data-say]'));
        // Header labels clip inside their own fixed grid track. The outer
        // clamp cannot report the hidden overflow of that visible child.
        const text = [...el.querySelectorAll('.status-full, .status-compact')].find(e => visible(e, styles, rect?.(e))) ?? el;
        const truncated = lines === 1 ? text.scrollWidth > text.clientWidth + 0.5 : el.scrollHeight > el.clientHeight + 0.5;
        out.push({ ok: !cut && whole && ellipsis && given, text: full.slice(0, 60), lines, shown: Number(shown.toFixed(3)), cut, ellipsis, given, truncated });
      }
      return out;
    },
    horizontal() {
      const client = document.documentElement.clientWidth, wide = [];
      for (const el of this.elements ?? document.querySelectorAll('body *')) {
        const { right } = this.rect?.(el) ?? el.getBoundingClientRect();
        if (right > client + 1 && wide.length < 8) wide.push(`${el.tagName}.${el.className?.baseVal ?? el.className}#${el.id} ${Math.round(right)}`);
      }
      const main = document.querySelector('main.page');
      return { scroll: document.documentElement.scrollWidth, inner: innerWidth, client, wide,
        gutter: parseFloat((this.styles?.get(main) ?? getComputedStyle(main)).paddingLeft) };
    },
    targets() {
      const { styles = new Map(), rect } = this, failures = [];
      for (const el of document.querySelectorAll('button, a[href], input, select, textarea, summary, [role="button"], [tabindex]:not([tabindex="-1"])')) {
        const r = visibleBox(el, styles, rect?.(el));
        if (!r) continue;
        let w = r.width, h = r.height;
        const after = getComputedStyle(el, '::after');
        if (after.content && after.content !== 'none' && after.position === 'absolute') {
          const inset = k => parseFloat(after[k]) || 0;
          w = r.width - inset('left') - inset('right'); h = r.height - inset('top') - inset('bottom');
        }
        if (w < 43.5 || h < 43.5) failures.push({ el: `${el.tagName}.${el.className}`, text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30), w: Math.round(w), h: Math.round(h) });
      }
      return failures;
    },
    text() {
      const { styles = new Map(), rect } = this;
      const parts = [];
      const walk = node => {
        for (const child of node.childNodes) {
          if (child.nodeType === 3) {
            const parent = child.parentElement;
            if (parent && visible(parent, styles, rect?.(parent))) parts.push({ text: child.nodeValue,
              term: Boolean(parent.closest('.term, .learn, code, .mono, #tip, [data-value]')),
              sourcePath: Boolean(parent.closest('#srcFacts dd .mono')?.textContent.startsWith('/')) });
          } else if (child.nodeType === 1 && !['SCRIPT', 'STYLE'].includes(child.tagName)) walk(child);
        }
      };
      walk(document.body);
      return parts;
    },
    gui27() {
      const { styles = new Map(), rect } = this;
      const out = { italics: [], borders: [], pills: [], uppercase: [], cards: [], boxes: [] };
      // By desk is one of Results' primary objects in the approved design (JOED-151);
      // the whole account is Desk's first (JOED-156).
      const primary = ['hero', 'dcard', 'rhero', 'tile', 'bdcard', 'calcard', 'hcard', 'mode-panel', 'acct-hero'];
      for (const el of this.elements ?? document.querySelectorAll('body *')) {
        if (el.closest('svg')) continue;
        const r = visibleBox(el, styles, rect?.(el));
        if (!r) continue;
        const cs = styles.get(el);
        if (cs.fontStyle === 'italic' && ownText(el)) out.italics.push(el.className);
        const widths = ['Top', 'Right', 'Bottom', 'Left'].map(k => parseFloat(cs[`border${k}Width`]));
        if (widths.some(w => w >= 2) && new Set(widths).size > 1) out.borders.push(el.className);
        if (cs.textTransform === 'uppercase' && el.id !== 'modeLabel') out.uppercase.push(el.className);
        const interactive = el.matches('button, a, input, select, [role="button"]') || el.closest('button, a');
        const radius = parseFloat(cs.borderTopLeftRadius);
        const filled = (parseColor(cs.backgroundColor)?.a ?? 0) > 0 || /inset/.test(cs.boxShadow);
        if (!interactive && el.textContent.trim() && r.height <= 30 && radius >= r.height / 2 - 1 && filled && el.id !== 'modeLabel' && !el.closest('#modeLabel')) out.pills.push({ cls: el.className, text: el.textContent.trim().slice(0, 30) });
        if (el.classList.contains('card')) out.cards.push(primary.find(c => el.classList.contains(c)) ?? `OTHER:${el.className}`);
        else if (r.width * r.height > 40000 && (widths.every(w => w >= 1) || /inset 0px 0px 0px 1px/.test(cs.boxShadow)) && !el.matches('main, body, html, header, nav, .page')) out.boxes.push(el.className || el.tagName);
      }
      return out;
    },
    terms() {
      const { styles = new Map(), rect } = this;
      return [...document.querySelectorAll('.term')].filter(el => visible(el, styles, rect?.(el))).map(el => {
        const cs = styles.get(el);
        return { text: el.textContent.trim(), style: cs.textDecorationStyle, thickness: cs.textDecorationThickness, offset: cs.textUnderlineOffset, alpha: parseColor(cs.textDecorationColor)?.a };
      });
    },
    charts() {
      return [...document.querySelectorAll('svg[data-ylo]')].filter(this.visible ?? visible).map(svg => ({ id: svg.parentElement.id || svg.getAttribute('class'), zero: svg.hasAttribute('data-zero'), lo: Number(svg.dataset.ylo), hi: Number(svg.dataset.yhi), base: svg.dataset.base === undefined ? null : Number(svg.dataset.base), estimate: svg.querySelectorAll('[data-estimate]').length }));
    },
    bars(selector) {
      return [...document.querySelectorAll(selector)].filter(el => el.isConnected && el.getBoundingClientRect().width > 0).map(el => ({ v: Number(el.dataset.v), cur: el.dataset.cur ?? 'EUR', w: el.getBoundingClientRect().width, track: el.parentElement.getBoundingClientRect().width }));
    },
    rects(selectors, styles = new Map()) {
      // Overlapping selectors still produce their own ordered keys. Share
      // the measurement only within this call, never across animation frames.
      const out = [], boxes = new Map();
      for (const sel of selectors) document.querySelectorAll(sel).forEach((el, i) => {
        if (!boxes.has(el)) boxes.set(el, visibleBox(el, styles));
        const r = boxes.get(el);
        if (!r) return;
        out.push({ key: `${sel}#${i}`, top: r.top + scrollY, left: r.left, height: r.height, width: r.width });
      });
      return out;
    },
    opaque(el) {
      const cs = getComputedStyle(el);
      return { bgAlpha: parseColor(cs.backgroundColor)?.a, opacity: Number(cs.opacity), visible: cs.visibility };
    },
    // A control's target: its box, or its absolute ::after where that reaches
    // further (the header draws 30 and 36 px controls with 44 px targets).
    target(el) {
      const r = el.getBoundingClientRect(), after = getComputedStyle(el, '::after');
      const reach = after.content && after.content !== 'none' && after.position === 'absolute';
      const inset = k => (reach ? Math.min(0, parseFloat(after[k]) || 0) : 0);
      const box = { left: r.left + inset('left'), right: r.right - inset('right'), top: r.top + inset('top'), bottom: r.bottom - inset('bottom') };
      return { ...box, width: box.right - box.left, height: box.bottom - box.top };
    },
    // Real hit regions (elementFromPoint, so a neighbour's ::after on top
    // counts against a control): along each control's centre lines, every
    // point of its target (box and absolute ::after) within 12 px of an edge,
    // and its centre, must hit the control itself, and the target must span
    // 44 px each way. Neighbours reach at most 7 px into a control, so the
    // edge bands see every overlap. Returns one line per failing control.
    hits(controls) {
      const faults = [], label = el => el.id || el.dataset.go || String(el.className).split(' ')[0] || el.tagName.toLowerCase();
      for (const el of controls) {
        const box = this.target(el), cx = (box.left + box.right) / 2, cy = (box.top + box.bottom) / 2, others = new Set();
        let misses = 0;
        const probe = (x, y) => {
          if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return;
          const hit = document.elementFromPoint(x, y)?.closest('button, a[href], input, select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])');
          if (hit !== el) { misses++; others.add(hit ? label(hit) : 'nothing'); }
        };
        const band = (a, b, fn) => { for (let v = Math.floor(a) + 0.5; v < b; v += 1) if (v - a <= 12 || b - v <= 12) fn(v); };
        band(box.left, box.right, x => probe(x, cy));
        band(box.top, box.bottom, y => probe(cx, y));
        probe(cx, cy);
        if (misses || box.width < 43.5 || box.height < 43.5) faults.push(`${label(el)} ${Math.round(box.width)}×${Math.round(box.height)}${misses ? `, ${misses} points hit ${[...others].join('/')}` : ''}`);
      }
      return faults;
    },
    // Visit potential overlaps in vertical order. Once the next top is
    // within 2 px of this bottom, no later box can overlap by more than 2 px.
    // Report every matching pair in the original DOM order, including repeats.
    textOverlaps(boxes) {
      const order = boxes.map((_, i) => i).sort((a, b) => boxes[a].q.top - boxes[b].q.top);
      const hits = [];
      for (let i = 0; i < order.length; i++) {
        const a = boxes[order[i]];
        for (let j = i + 1; j < order.length; j++) {
          const b = boxes[order[j]];
          if (a.q.bottom - b.q.top <= 2) break;
          if (a.layer !== b.layer || a.node === b.node) continue;
          if (Math.min(a.q.right, b.q.right) - Math.max(a.q.left, b.q.left) > 1 &&
              Math.min(a.q.bottom, b.q.bottom) - b.q.top > 2) {
            hits.push([Math.min(order[i], order[j]), Math.max(order[i], order[j])]);
          }
        }
      }
      return hits.sort(([i, j], [k, l]) => i - k || j - l).map(([i, j]) => `${boxes[i].text} × ${boxes[j].text}`);
    },
    // Compare every long state and heartbeat against the same unmodified
    // header. Batch writes across cards before each layout read, and restore
    // the original nodes (including any nested terms) even on failure.
    deskHeaders(cases) {
      if (!cases.length) return [];
      const failures = [];
      const heads = [...document.querySelectorAll('.dcard header')].map(header => {
        const status = header.querySelector('.state > span'), hb = header.querySelector('.hb');
        return { header, card: header.closest('.dcard'), stateBox: header.querySelector('.state'), status, hb,
          title: status.getAttribute('title'), stateNodes: [...status.childNodes], heartbeat: [...hb.childNodes],
          height: header.getBoundingClientRect().height };
      });
      try {
        for (const head of heads) {
          head.hb.innerHTML = '<span class=term>Checked in</span> <span class=age></span>';
          head.age = head.hb.querySelector('.age');
        }
        for (const [state, ago] of cases) {
          for (const { status, age } of heads) {
            status.textContent = state;
            status.title = state;
            age.textContent = ago;
          }
          for (const { header, card, stateBox, status, hb, height } of heads) {
            const s = stateBox.getBoundingClientRect(), b = hb.getBoundingClientRect(), faults = [];
            const edge = card.getBoundingClientRect().right - 17.5, current = header.getBoundingClientRect().height;
            const css = getComputedStyle(status), beat = getComputedStyle(hb);
            const lines = Math.round(b.height / parseFloat(beat.lineHeight));
            if (Math.min(s.right, b.right) - Math.max(s.left, b.left) > 0.5 && Math.min(s.bottom, b.bottom) - Math.max(s.top, b.top) > 0.5) faults.push('state × heartbeat');
            if (s.right > edge || b.right > edge) faults.push('leaves the card');
            if (lines !== 1) faults.push(`${lines} heartbeat lines`);
            if (status.title !== state || css.textOverflow !== 'ellipsis' || css.overflowX !== 'hidden' || css.whiteSpace !== 'nowrap') faults.push('status must retain its full title and ellipsis');
            if (beat.gridColumnStart === '2') {
              const t = document.createRange();
              t.selectNodeContents(hb);
              if (Math.abs(t.getBoundingClientRect().left - s.left) > 0.5) faults.push('heartbeat not under the state');
            }
            if (Math.abs(current - height) > 0.5) faults.push(`height ${height} → ${current}`);
            if (faults.length) failures.push({ card: card.id, texts: `${state} · ${ago}`, faults });
          }
        }
      } finally {
        for (const { status, hb, title, stateNodes, heartbeat } of heads) {
          status.replaceChildren(...stateNodes);
          if (title === null) status.removeAttribute('title');
          else status.title = title;
          hb.replaceChildren(...heartbeat);
        }
      }
      return failures;
    },
    // One width of the width sweep: the page's right edge, the header's row,
    // the one nav (in the header above barMax px, the bottom bar up to it)
    // with Settings as the header's gear, 44 px targets and aligned icons,
    // and (light given) every light label put through the header.
    sweep(barMax, light) {
      const box = el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
      const name = el => el.id || String(el.className?.baseVal ?? el.className).split(' ')[0] || el.tagName.toLowerCase();
      const inFixed = el => { for (let n = el; n; n = n.parentElement) if (getComputedStyle(n).position === 'fixed') return true; return false; };
      const edge = document.body.clientWidth + 0.5, past = [], styles = new Map();
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.right <= edge || el.closest('.vh, [data-clamp]')) continue;
        if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
        if (visible(el, styles, r) && !inFixed(el)) past.push(`${name(el)} ${Math.round(r.right)} > ${Math.round(edge)}`);
      }
      const top = document.querySelector('.top-in'), cs = getComputedStyle(top), t = box(top);
      const row = { left: t.left + parseFloat(cs.paddingLeft) - 0.5, right: t.right - parseFloat(cs.paddingRight) + 0.5, top: t.top - 0.5, bottom: t.bottom + 0.5 };
      const items = [...top.children].filter(el => visible(el, styles));
      const headerFaults = () => {
        const rs = items.map(el => ({ id: name(el), ...box(el) }));
        const layout = this.headerGeometry(), status = layout.status;
        const faults = rs.filter(r => r.left < row.left || r.right > row.right || r.top < row.top || r.bottom > row.bottom).map(r => `${r.id} leaves the row`);
        for (let i = 1; i < rs.length; i++) {
          if (rs[i].left < rs[i - 1].right - 0.5) faults.push(`${rs[i].id} overlaps ${rs[i - 1].id}`);
        }
        if (!layout.inRow || layout.overlaps.length || layout.paper !== 'PAPER') faults.push('header containment or overlap');
        if (layout.wordmarkClipped) faults.push('partial wordmark');
        if (status.lines !== 1 || status.nowrap !== 'nowrap' || Math.abs(status.height - status.lineHeight) >= 0.02) faults.push('status is not exactly one line box');
        if (!status.iconInside || status.iconOverlap || !status.tabular) faults.push('status icon or numerals');
        return faults;
      };
      const compact = innerWidth <= barMax;
      const nav = document.querySelector('.top .nav'), bar = document.querySelector('.bottom-nav');
      const shown = compact ? bar : nav, hidden = compact ? nav : bar;
      const buttons = [...shown.querySelectorAll('button')];
      const gear = document.getElementById('settingsBtn'), here = document.body.dataset.screen;
      // Both nav copies on a reading screen, the gear alone on Settings and System.
      const currentButton = here === 'system' ? 'settings' : here;
      const current = [...document.querySelectorAll('.top-in [data-go], .bottom-nav [data-go]')].filter(b => b.getAttribute('aria-current') === 'page');
      const navOk = visible(shown) && !visible(hidden) && buttons.map(b => b.dataset.go).join() === 'desk,results' &&
        buttons.every(b => { const r = box(b); return visible(b) && r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.top >= -0.5 && r.bottom <= innerHeight + 0.5; }) &&
        visible(gear) && top.contains(gear) && gear.dataset.go === 'settings' && gear.getAttribute('aria-label') === 'Settings' &&
        !document.querySelector('.top .nav [data-go="settings"], .bottom-nav [data-go="settings"]') &&
        current.length === (currentButton === 'settings' ? 1 : 2) && current.every(b => b.dataset.go === currentButton);
      const health = document.getElementById('hdrHealth'), theme = document.getElementById('themeBtn');
      // Every header control at every width, and the bottom bar where it shows:
      // each real hit region is whole, 44 px each way and shared with no neighbour.
      const targets = this.hits([...top.querySelectorAll('button'), ...(compact ? bar.querySelectorAll('button') : [])].filter(visible));
      const icons = [];
      const centred = (el, axes, what) => {
        // A nav button that the fitted header shows as its label alone centres the label.
        const icon = [...el.querySelectorAll(':scope > svg, :scope > span')].find(visible);
        if (!icon) { icons.push(`${what}: no icon`); return; }
        const a = box(el), i = box(icon);
        const dx = (i.left + i.right) / 2 - (a.left + a.right) / 2, dy = (i.top + i.bottom) / 2 - (a.top + a.bottom) / 2;
        if ((axes.includes('x') && Math.abs(dx) > 0.5) || (axes.includes('y') && Math.abs(dy) > 0.5)) icons.push(`${what} off by ${dx.toFixed(2)}, ${dy.toFixed(2)}`);
      };
      centred(theme, 'xy', 'theme');
      centred(gear, 'xy', 'gear');
      if (innerWidth <= 700) {
        // The phone light's icon shares its first line so the next line can
        // use the full button width. It aligns with that line, not the two-line block.
        const icon = health.querySelector(':scope > svg'), label = health.querySelector('b');
        const range = document.createRange(); range.selectNodeContents(label);
        const first = range.getClientRects()[0], i = box(icon), h = box(health);
        if (!first || Math.abs((i.top + i.bottom) / 2 - (first.top + first.bottom) / 2) > 2 || i.right > first.left + 0.5 || i.left < h.left || i.top < h.top || i.bottom > h.bottom) icons.push('light: icon leaves its first line or button');
      } else centred(health, 'y', 'light');
      centred(document.getElementById('modeLabel'), 'y', 'PAPER');
      buttons.forEach(b => centred(b, compact ? 'x' : 'y', `${compact ? 'bar' : 'nav'} ${b.dataset.go}`));
      // Text on text: any two visible text boxes of the same layer (the page,
      // or the header and bottom bar above it) that overlap.
      const texts = () => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: n => (n.nodeValue.trim() && !n.parentElement.closest('svg, .vh, #tip, .ctip, .pop') && visible(n.parentElement, styles) ? 1 : 2) });
        const boxes = [], range = document.createRange();
        for (let n; (n = walker.nextNode());) {
          range.selectNodeContents(n);
          // The page, or the fixed chrome above it (header, bottom bar, Settings' edit bar).
          const layer = Boolean(n.parentElement.closest('header.top, .bottom-nav, .editbar'));
          const clamp = n.parentElement.closest('[data-clamp], .disclosure-warning .summary-text, .dcard .state > span[title], .cut-line[title], .primary-caption.day-caption[title]')?.getBoundingClientRect();
          for (const raw of range.getClientRects()) {
            const q = clamp ? { left: Math.max(raw.left, clamp.left), right: Math.min(raw.right, clamp.right), top: Math.max(raw.top, clamp.top), bottom: Math.min(raw.bottom, clamp.bottom), width: Math.min(raw.right, clamp.right) - Math.max(raw.left, clamp.left), height: Math.min(raw.bottom, clamp.bottom) - Math.max(raw.top, clamp.top) } : raw;
            if (q.width > 0.5 && q.height > 0.5) boxes.push({ node: n, text: n.nodeValue.trim().slice(0, 30), layer, q });
          }
        }
        return this.textOverlaps(boxes);
      };
      const out = { scroll: document.documentElement.scrollWidth, inner: innerWidth, past, header: headerFaults(), nav: navOk, targets, icons, overlaps: texts(), labels: [], cards: [] };
      if (!light) return out;
      out.cards = this.deskHeaders(light.cards);
      const b = health.querySelector('b'), lbl = health.querySelector('.lbl');
      const spans = [...b.children], keep = spans.map(n => n.textContent), title = b.title;
      const main = document.getElementById('main'), header = document.querySelector('header.top');
      const still = () => [header, ...items, lbl, b, main].map(el => ({ id: name(el), ...box(el) }));
      const base = still();
      try {
        for (const label of light.labels) {
          spans.forEach(n => n.textContent = label); b.title = label;
          const faults = headerFaults();
          still().forEach((r, i) => { if (['left', 'top', 'width', 'height'].some(k => r[k] !== base[i][k])) faults.push(`${r.id} moved`); });
          // Check this exact label. A different clamp can have the same
          // 60-character prefix, and the rest of the page hasn't changed.
          const [clamp] = this.clamps([b]);
          if (!clamp?.ok) faults.push('status lacks a whole line, ellipsis or full title');
          if (faults.length) out.labels.push({ light: label, faults });
        }
      } finally {
        spans.forEach((n, i) => n.textContent = keep[i]); b.title = title;
      }
      return out;
    },
  };
})();
