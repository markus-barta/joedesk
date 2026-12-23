// Serialized into the page. Two matching frame reads after fonts are ready
// include the scrollbar width as well as the boxes under assertion.
export async function afterStableLayout(selectors, read = layout => layout) {
  await document.fonts.ready;
  // P5 freezes the page's performance.now() for displayed ages. Use the
  // native monotonic clock so neither that override nor a wall clock step
  // can extend or expire the actual layout deadline.
  const now = Performance.prototype.now.bind(performance);
  const until = now() + 2000;
  let previous;
  for (;;) {
    await new Promise(requestAnimationFrame);
    const current = { boxes: __audit.rects(selectors), clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth };
    const snapshot = JSON.stringify(current);
    if (snapshot === previous) return read(current);
    if (now() >= until) throw new Error(`layout did not settle: {"previous":${previous ?? 'null'},"current":${snapshot}}`);
    previous = snapshot;
  }
}
