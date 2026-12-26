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
