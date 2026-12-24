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
      for (const key in before) {
        const value = before[key];
        if (value !== after[key] || value === undefined || (typeof value === 'number' && !Number.isFinite(value))) return false;
      }
      for (const key in after) if (!Object.hasOwn(before, key)) return false;
    }
    return true;
  };
  let previous, previousFonts;
  for (;;) {
    await new Promise(requestAnimationFrame);
    const boxes = __audit.rects(selectors), { clientWidth, scrollWidth } = document.documentElement;
    const current = { boxes, clientWidth, scrollWidth };
    // A measurement can trigger a new font load. Require both samples to
    // belong to the same ready promise, even if it changed between frames.
    const fonts = document.fonts.status === 'loading' ? null : document.fonts.ready;
    const time = now();
    if (time <= until && fonts && fonts === previousFonts && Number.isFinite(clientWidth) && Number.isFinite(scrollWidth) &&
        previous.clientWidth === clientWidth && previous.scrollWidth === scrollWidth &&
        sameBoxes(previous.boxes, current.boxes)) return read(current);
    if (time >= until) throw new Error(`layout did not settle: ${JSON.stringify({ previous: previous ?? null, current })}`);
    previous = current;
    previousFonts = fonts;
  }
}
