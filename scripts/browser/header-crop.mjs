import { withCleanup } from './shots.mjs';

// Capture production header markup without stopping the live board. Disabling
// scripts can consume a pending rAF without invoking it (JOED-47).
function mountHeaderCrop(view, selector) {
  const live = document.querySelector('header.top');
  if (!live) throw new Error('Header crop missing header.top');
  const box = live.getBoundingClientRect();
  if (!Number.isFinite(box.width) || box.width <= 0 || !Number.isFinite(box.left)) {
    throw new Error('Header crop has empty or invalid header.top geometry');
  }
  // The page guard ends even if cleanup failed. Never append behind a
  // previous crop: the screenshot would read the first match.
  if (document.querySelector(selector)) throw new Error(`Header crop blocked by existing ${selector}`);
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

function removeHeaderCrop(selector) {
  const copy = document.querySelector(selector);
  // A misplaced marker on the live header must never authorize its removal.
  if (copy?.matches && (!copy.inert || !copy.matches('header.top[aria-hidden="true"]:not([id])'))) {
    throw new Error(`Header crop refuses to remove a non-crop ${selector}`);
  }
  copy?.remove();
}

// A page has a single crop selector. A second capture must never read or
// remove the first one's clone while its PNG is still being written.
const cropping = new WeakSet();
export async function captureHeaderCrop(page, view, capture) {
  if (cropping.has(page)) throw new Error('Header crop already in progress on this page');
  cropping.add(page);
  const selector = '[data-joedesk-header-crop]';
  const target = JSON.stringify(selector);
  try {
    await withCleanup(async () => {
      await page.evaluate(`(${mountHeaderCrop})(${JSON.stringify(view)}, ${target})`);
      await capture(selector);
    }, () => page.evaluate(`(${removeHeaderCrop})(${target})`),
    'Header crop and cleanup failed');
  } finally { cropping.delete(page); }
}
