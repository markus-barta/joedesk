// Serialized into the page. Focus each visible identity, including repeated
// terms, and read only once its own accessible tip is open and expanded.
export async function focusTermTips(scope, heads) {
  const out = [];
  const selector = `${scope} [data-term]`;
  // Use the animation clock across frames, even on a board that has
  // frozen performance.now() for its displayed ages.
  const now = document.timeline?.currentTime != null ? () => document.timeline.currentTime : Date.now;
  const counts = new Map();
  // Share ancestor styles only inside a single synchronous visibility scan.
  // Focus, blur and frame callbacks can all change the live ordinals.
  const styles = new Map();
  const visible = [...document.querySelectorAll(selector)].filter(node => __audit.visible(node, styles));
  const terms = visible.map(t => {
    const term = t.dataset.term, index = counts.get(term) ?? 0;
    counts.set(term, index + 1);
    return { term, index };
  });
  function findTerm(term, index, candidates) {
    const styles = new Map();
    for (const node of document.querySelectorAll(candidates)) {
      if (node.dataset.term === term && __audit.visible(node, styles) && index-- === 0) return node;
    }
  }
  for (const [i, { term, index }] of terms.entries()) {
    const until = now() + 2000;
    // Nothing has run between the initial scan and the very first focus.
    // After any focus, blur or frame, look up the live ordinal again.
    const candidates = globalThis.CSS?.escape ? `${scope} [data-term="${CSS.escape(term)}"]` : selector;
    let t = i === 0 ? visible[0] : findTerm(term, index, candidates);
    try {
      for (;;) {
        if (t && document.activeElement !== t) t.focus({ preventScroll: true });
        const tip = document.getElementById('tip');
        const describedBy = t?.getAttribute('aria-describedby') ?? '';
        const head = tip?.querySelector('b')?.textContent, expanded = t?.getAttribute('aria-expanded');
        const conditions = { pageFocused: document.hasFocus(), connected: Boolean(t?.isConnected), focused: Boolean(t && document.activeElement === t),
          tipOpen: Boolean(tip?.classList.contains('on')), ownHead: Boolean(head && Object.hasOwn(heads, term) && head === heads[term]),
          ownTip: Boolean(tip && describedBy.split(/\s+/).includes(tip.id)), expanded: expanded === 'true' };
        const failed = Object.keys(conditions).filter(k => !conditions[k]);
        if (!failed.length || now() >= until) {
          out.push({ term, index, head: head ?? null, expectedHead: heads[term], describedBy, expanded: expanded ?? null, conditions, failed });
          break;
        }
        // Elapsed time never makes an unsettled tip pass.
        await new Promise(requestAnimationFrame);
        t = findTerm(term, index, candidates);
      }
    } finally { t?.blur(); }
  }
  return out;
}
