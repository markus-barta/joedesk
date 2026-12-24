// Serialized into the page. Focus each visible identity, including repeated
// terms, and read only once its own accessible tip is open and expanded.
export async function focusTermTips(scope, heads) {
  const out = [];
  const selector = `${scope} [data-term]`;
  // Use the animation clock across frames, even on a board that has
  // frozen performance.now() for its displayed ages.
  const now = document.timeline?.currentTime != null ? () => document.timeline.currentTime : Date.now;
  const counts = new Map();
  const visible = [...document.querySelectorAll(selector)].filter(__audit.visible);
  const terms = visible.map(t => {
    const term = t.dataset.term, index = counts.get(term) ?? 0;
    counts.set(term, index + 1);
    return { term, index };
  });
  // Keep the original visible ordinals, but resolve them against the live
  // section. Only matching terms need the layout and ancestor style reads.
  function findTerm(term, index) {
    for (const node of document.querySelectorAll(selector)) {
      if (node.dataset.term === term && __audit.visible(node) && index-- === 0) return node;
    }
  }
  for (const [i, { term, index }] of terms.entries()) {
    const until = now() + 2000;
    // Nothing has run between the initial scan and the very first focus.
    // After any focus, blur or frame, look up the live ordinal again.
    let seen, t = i === 0 ? visible[0] : findTerm(term, index);
    do {
      if (t && document.activeElement !== t) t.focus({ preventScroll: true });
      const tip = document.getElementById('tip');
      const describedBy = t?.getAttribute('aria-describedby') ?? '';
      const head = tip?.querySelector('b')?.textContent, expanded = t?.getAttribute('aria-expanded');
      const conditions = { pageFocused: document.hasFocus(), connected: Boolean(t?.isConnected), focused: Boolean(t && document.activeElement === t),
        tipOpen: Boolean(tip?.classList.contains('on')), ownHead: Boolean(head && Object.hasOwn(heads, term) && head === heads[term]),
        ownTip: Boolean(tip && describedBy.split(/\s+/).includes(tip.id)), expanded: expanded === 'true' };
      seen = { term, index, head: head ?? null, expectedHead: heads[term],
        describedBy, expanded: expanded ?? null, conditions, failed: Object.keys(conditions).filter(k => !conditions[k]) };
      if (!seen.failed.length || now() >= until) break;
      // Observe the focus handler and any rebuild on the next painted frame;
      // elapsed time never makes an unsettled tip pass.
      await new Promise(requestAnimationFrame);
      t = findTerm(term, index);
    } while (true);
    out.push(seen);
    t?.blur();
  }
  return out;
}
