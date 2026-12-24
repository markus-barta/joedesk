// Capture production header markup without stopping the live board. Disabling
// scripts can consume a pending rAF without invoking it (JOED-47).
function mountHeaderCrop(view) {
  const live = document.querySelector('header.top');
  if (!live) throw new Error('Header crop missing header.top');
  const box = live.getBoundingClientRect();
  if (!Number.isFinite(box.width) || box.width <= 0 || !Number.isFinite(box.left)) {
    throw new Error('Header crop has empty or invalid header.top geometry');
  }
  const copy = live.cloneNode(true);
  const button = copy.querySelector('#hdrHealth');
  if (!button) throw new Error('Header crop missing #hdrHealth');
  button.innerHTML = view.html;
  if (view.statusTone) button.dataset.tone = view.statusTone;
  button.setAttribute('aria-label', view.label);
  if (view.title) button.setAttribute('title', view.title);
  else button.removeAttribute('title');
  // Keep production classes/styles and SVG references; IDs must still resolve
  // to live nodes when a render runs during capture. Header CSS uses classes.
  copy.removeAttribute('id');
  for (const node of copy.querySelectorAll('[id]')) node.removeAttribute('id');
  copy.setAttribute('data-joedesk-header-crop', '');
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  // Out of flow, below the content: no overlay, duplicate glass background or
  // change to the live header's geometry. The crop already captures offscreen.
  Object.assign(copy.style, { position: 'absolute', left: `${box.left + scrollX}px`,
    top: `${Math.ceil(document.documentElement.scrollHeight) + 16}px`, width: `${box.width}px`, pointerEvents: 'none' });
  live.parentElement.append(copy);
}

// A page has a single crop selector. A second capture must never read or
// remove the first one's clone while its PNG is still being written.
const cropping = new WeakSet();
export async function captureHeaderCrop(page, view, capture) {
  if (cropping.has(page)) throw new Error('Header crop already in progress on this page');
  cropping.add(page);
  const selector = '[data-joedesk-header-crop]';
  const failures = [];
  try {
    await page.evaluate(`(${mountHeaderCrop.toString()})(${JSON.stringify(view)})`);
    await capture(selector);
  } catch (error) {
    failures.push(error);
  }
  try {
    await page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.remove()`);
  } catch (error) {
    failures.push(error);
  } finally { cropping.delete(page); }
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, 'Header crop and cleanup failed');
}
