// Serialized into the page. Two matching frame reads after fonts are ready
// include the scrollbar width as well as the boxes under assertion.
export async function afterStableLayout(selectors, read = layout => layout) {
  await document.fonts.ready;
  // P5 freezes the page's performance.now() for displayed ages. Use the
  // native monotonic clock so neither that override nor a wall clock step
  // can extend or expire the actual layout deadline.
  const nativeNow = Performance.prototype.now.bind(performance);
  let last = 0;
  const now = () => {
    const time = nativeNow();
    if (!Number.isFinite(time) || time < last) throw new Error('layout did not settle: invalid native clock');
    last = time;
    return time;
  };
  const limit = 2000, until = now() + limit;
  const auditBox = keys => keys.length === 5 && keys[0] === 'key' && keys[1] === 'top' &&
    keys[2] === 'left' && keys[3] === 'height' && keys[4] === 'width';
  // rects() returns ordered, flat records. Compare every field at full
  // precision and pay for JSON only when the deadline needs diagnostics.
  const sameBoxes = (a, b) => {
    if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const before = a[i], after = b[i];
      if (!before || !after || !Number.isFinite(before.left) || before.left !== after.left) return false;
      // The audit emits these five fields for every visible node. Avoid
      // dynamic property lookups in the common case, but still compare
      // any additional geometry supplied by a probe.
      const keys = Object.keys(before), nextKeys = Object.keys(after);
      if (keys.length !== nextKeys.length) return false;
      if (auditBox(keys) && auditBox(nextKeys)) {
        if (typeof before.key !== 'string' || !Number.isFinite(before.top) || !Number.isFinite(before.height) ||
            !Number.isFinite(before.width) || before.key !== after.key || before.top !== after.top ||
            before.height !== after.height || before.width !== after.width) return false;
        continue;
      }
      for (const key of keys) {
        const value = before[key];
        if (!Object.hasOwn(after, key) || value !== after[key] ||
            (key === 'key' ? typeof value !== 'string' : !Number.isFinite(value))) return false;
      }
    }
    return true;
  };
  let previous, previousFonts;
  const sample = () => {
    // A loading frame can never be one of the two stable samples. Avoid
    // forcing layout while the font is changing, even if its promise is reused.
    if (document.fonts.status === 'loading') {
      previousFonts = null;
      if (now() >= until) throw new Error(`layout did not settle: ${JSON.stringify({ previous: previous ?? null, fonts: 'loading' })}`);
      return;
    }
    const ready = document.fonts.ready;
    const boxes = __audit.rects(selectors), { clientWidth, scrollWidth } = document.documentElement;
    const current = { boxes, clientWidth, scrollWidth };
    // A measurement can trigger a new font load. Require both samples to
    // belong to the same ready promise, even if it changed between frames.
    const fonts = document.fonts.status === 'loading' || document.fonts.ready !== ready ? null : ready;
    const time = now();
    if (time <= until && fonts && fonts === previousFonts && Number.isFinite(clientWidth) && clientWidth > 0 &&
        Number.isFinite(scrollWidth) && scrollWidth > 0 &&
        previous.clientWidth === clientWidth && previous.scrollWidth === scrollWidth &&
        sameBoxes(previous.boxes, current.boxes)) return current;
    if (time >= until) throw new Error(`layout did not settle: ${JSON.stringify({ previous: previous ?? null, current })}`);
    previous = current;
    previousFonts = fonts;
  };

  // One deadline covers every frame. Whichever callback finishes the wait
  // disarms the other, including callbacks already queued for delivery.
  return new Promise((resolve, reject) => {
    let frame, timer, done = false;
    const stop = () => {
      if (done) return;
      done = true;
      try {
        if (frame !== undefined && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
        if (timer !== undefined && typeof clearTimeout === 'function') clearTimeout(timer);
      } catch { /* A late callback is inert. Preserve the probe's own result. */ }
    };
    const guard = run => () => {
      if (done) return;
      try { run(); }
      catch (error) {
        stop();
        reject(error);
      }
    };
    const onDeadline = guard(() => {
      timer = undefined;
      const remaining = until - now();
      if (remaining <= 0) throw new Error(`layout did not settle: missing animation frame at ${limit} ms`);
      timer = setTimeout(onDeadline, Math.ceil(remaining));
    });
    const onFrame = guard(() => {
      frame = undefined;
      const layout = sample();
      if (layout) {
        stop();
        resolve(read(layout));
      } else {
        frame = requestAnimationFrame(onFrame);
      }
    });
    const start = guard(() => {
      if (typeof setTimeout === 'function') timer = setTimeout(onDeadline, limit);
      frame = requestAnimationFrame(onFrame);
    });
    start();
  });
}
