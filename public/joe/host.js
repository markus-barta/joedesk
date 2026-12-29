// The board only runs on its canonical hosts; anywhere else it shows the
// privacy stub and makes no data request.
export function isCanonicalJoeHost(hostname) {
  if (typeof hostname !== 'string' || hostname.length > 253) return false;
  const host = hostname.toLowerCase();
  if (['cs0.barta.cm', 'cs0', 'hsb1.lan', 'hsb1', 'localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) return true;
  const parts = host.split('.');
  if (parts.length === 4 && parts.every(p => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255)) {
    const [a, b] = parts.map(Number);
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  // Match a whole machine or tailnet label, including in a nested name.
  return host.endsWith('.ts.net') && parts.includes('hsb1') &&
    parts.every(p => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(p));
}

// The card is already in the document. The app still decides whether to show it.
function addBoardLinks() {
  const { document, location } = globalThis;
  if (!location?.hostname || isCanonicalJoeHost(location.hostname)) return;
  const card = document?.querySelector?.('#privateGate .private-card');
  const home = card?.querySelector('a.btn[href="http://hsb1.lan/joe/"]');
  const primaryUrl = 'https://cs0.barta.cm/joe/';
  if (!home || card.querySelector(`a[href="${primaryUrl}"]`)) return;

  const primary = document.createElement('a');
  primary.setAttribute('class', 'btn primary');
  primary.setAttribute('href', primaryUrl);
  primary.textContent = 'Open the primary board (HTTPS)';
  home.replaceChildren('Open on the home network', ...home.querySelectorAll('svg'));
  for (const link of [primary, home]) {
    link.setAttribute('rel', 'noreferrer');
    link.setAttribute('referrerpolicy', 'no-referrer');
  }
  card.insertBefore(primary, home);
}

addBoardLinks();
