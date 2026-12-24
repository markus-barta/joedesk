// Serialized into the page. Two matching frame reads after fonts are ready
// include the scrollbar width as well as the boxes under assertion.
export async function afterStableLayout(selectors, read = layout => layout) {
  await document.fonts.ready;
  // P5 freezes the page's performance.now() for displayed ages. Use the
  // native monotonic clock so neither that override nor a wall clock step
  // can extend or expire the actual layout deadline.
  const now = Performance.prototype.now.bind(performance);
  const until = now() + 2000;
  // rects() returns ordered, flat records. Compare every field at full
  // precision and pay for JSON only when the deadline needs diagnostics.
  const sameBoxes = (a, b) => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const before = a[i], after = b[i];
      for (const key in before) if (before[key] !== after[key]) return false;
      for (const key in after) if (!Object.hasOwn(before, key)) return false;
    }
    return true;
  };
  let previous;
  for (;;) {
    await new Promise(requestAnimationFrame);
    const current = { boxes: __audit.rects(selectors), clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth };
    if (previous && previous.clientWidth === current.clientWidth && previous.scrollWidth === current.scrollWidth &&
        sameBoxes(previous.boxes, current.boxes)) return read(current);
    if (now() >= until) throw new Error(`layout did not settle: ${JSON.stringify({ previous: previous ?? null, current })}`);
    previous = current;
  }
}
