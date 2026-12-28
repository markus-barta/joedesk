// Serialized into the page. Focus each visible identity, including repeated
// terms, and require its open, expanded tip and matching heading to be visible.
export async function focusTermTips(scope, heads) {
  const out = [];
  const selector = `${scope} [data-term]`;
  // The fixture can freeze performance.now and the document timeline
  // can pause. Read the underlying monotonic clock when available.
  const now = globalThis.Performance?.prototype.now?.bind(globalThis.performance) ??
    (document.timeline?.currentTime != null ? () => document.timeline.currentTime : Date.now);
  const groups = new Map(), terms = [];
  // Share ancestor styles only inside a single synchronous visibility scan.
  // Focus, blur and frame callbacks can all change the live ordinals.
  const styles = new Map();
  let first;
  for (const node of document.querySelectorAll(selector)) {
    if (!__audit.visible(node, styles)) continue;
    first ??= node;
    const term = node.dataset.term;
    if (!groups.has(term)) groups.set(term, { term, count: 0, expectedHead: Object.hasOwn(heads, term) ? heads[term] : null });
    const group = groups.get(term);
    terms.push({ group, index: group.count++ });
  }
  function findTerm(group, index) {
    const { term } = group;
    // Reuse the escaped selector, never the live candidates or their styles.
    group.selector ??= globalThis.CSS?.escape ? `${scope} [data-term="${CSS.escape(term)}"]` : selector;
    const styles = new Map();
    for (const node of document.querySelectorAll(group.selector)) {
      if (node.dataset.term === term && __audit.visible(node, styles) && index-- === 0) return node;
    }
  }
  for (const [i, { group, index }] of terms.entries()) {
    const { term, expectedHead } = group;
    const until = now() + 2000;
    // Nothing has run between the initial scan and the very first focus.
    // After any focus, blur or frame, look up the live ordinal again.
    let focused, failure, t = i === 0 ? first : findTerm(group, index);
    try {
      for (;;) {
        if (t) {
          focused = t;
          if (document.activeElement !== t) t.focus({ preventScroll: true });
        }
        const tip = document.getElementById('tip');
        const describedBy = t?.getAttribute('aria-describedby') ?? '';
        const heading = tip?.querySelector('b');
        const head = heading?.textContent, expanded = t?.getAttribute('aria-expanded');
        const conditions = { pageFocused: document.hasFocus(), connected: Boolean(t?.isConnected), focused: Boolean(t && document.activeElement === t),
          sameTerm: t?.dataset.term === term, tipOpen: Boolean(tip?.classList.contains('on')), ownHead: Boolean(head && head === expectedHead),
          ownTip: Boolean(tip?.id && describedBy.split(/\s+/).includes(tip.id)), expanded: expanded === 'true' };
        // Measure only the ready pair, with fresh styles after focus or a frame.
        if (Object.values(conditions).every(Boolean)) {
          const styles = new Map();
          conditions.tipVisible = __audit.visible(tip, styles);
          if (conditions.tipVisible) conditions.headVisible = __audit.visible(heading, styles);
        }
        const time = now(), failed = [];
        for (const key in conditions) if (!conditions[key]) failed.push(key);
        if (time >= until || !failed.length) {
          if (!failed.length && time > until) failed.push('deadline');
          out.push({ term, index, head: head ?? null, expectedHead, describedBy, expanded: expanded ?? null, conditions, failed });
          break;
        }
        // Elapsed time never makes an unsettled tip pass.
        await new Promise(requestAnimationFrame);
        t = findTerm(group, index);
      }
    } catch (error) {
      failure = [error];
      throw error;
    } finally {
      try { focused?.blur(); }
      catch (error) {
        if (failure) throw new AggregateError([...failure, error], 'Term focus and blur failed');
        throw error;
      }
    }
  }
  return out;
}
