// JOED-186: fixed work, independent of JoeDesk modules, data and page styles.
// Seven timed 256 × 8 layouts and CPU loops target ~110–180 ms total
// on a quiet laptop, plus one untimed warm-up (~16–26 ms). Fixed work.
// Keep this function self-contained: CDP evaluates it in the page, once.
export function referenceProbeWorkload() {
  const durations = [], layouts = [], scripts = [];
  let previousEnd = 0;
  for (let rep = -1; rep < 7; rep++) {
    const start = rep >= 0 ? performance.now() : 0;
    const host = document.createElement('div');
    host.style.cssText = 'all:initial!important;position:fixed!important;left:-10000px!important;top:0!important;width:1024px!important;height:8192px!important;contain:strict!important;pointer-events:none!important;';
    try {
      const root = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = 'table{all:initial;display:table;table-layout:fixed;border-collapse:collapse;width:1024px;font:12px/16px monospace;color:#000;direction:ltr}tr{all:initial;display:table-row}td{all:initial;display:table-cell;box-sizing:border-box;width:128px;height:24px;padding:4px;border:1px solid #888;font:12px/16px monospace;white-space:nowrap}';
      root.append(style);
      const table = document.createElement('table');
      for (let row = 0; row < 256; row++) {
        const tr = document.createElement('tr');
        for (let col = 0; col < 8; col++) {
          const td = document.createElement('td');
          td.textContent = 'Reference 012345';
          tr.append(td);
        }
        table.append(tr);
      }
      root.append(table);
      document.documentElement.append(host);
      table.getBoundingClientRect(); // Force style and layout while connected.
    } finally { host.remove(); }
    const layoutEnd = rep >= 0 ? performance.now() : 0;
    let checksum = 0;
    const imul = Math.imul;
    // ~10 ms of JS per rep on a quiet laptop, comparable to DOM/layout.
    for (let i = 0; i < 10000000; i++) checksum = imul(checksum ^ i, 16777619) >>> 0;
    // Consume the CPU result without retaining state in the page.
    if (!Number.isFinite(checksum)) throw new Error('Invalid reference probe checksum');
    if (rep < 0) continue; // Discard warm-up work before taking any timestamps.
    const end = performance.now();
    // Check raw readings before subtraction can coerce them or medians hide a bad rep.
    // Reps may touch. Within each finite, nonnegative triplet, strict order keeps
    // all three durations positive and finite.
    if (!Number.isFinite(start) || !Number.isFinite(layoutEnd) || !Number.isFinite(end) ||
        start < previousEnd || layoutEnd <= start || end <= layoutEnd) {
      throw new Error('Invalid reference probe clock');
    }
    previousEnd = end;
    layouts.push(layoutEnd - start);
    scripts.push(end - layoutEnd);
    durations.push(end - start);
  }
  durations.sort((a, b) => a - b);
  layouts.sort((a, b) => a - b);
  scripts.sort((a, b) => a - b);
  return { layoutMedianMs: layouts[3], jsMedianMs: scripts[3], medianMs: durations[3], minMs: durations[0], maxMs: durations[6], reps: durations.length };
}

// Call before navigation installs the attempt's observer / timing windows.
// The new document also discards buffered tasks from this evaluate call.
export async function runReferenceProbe(page) {
  return page.evaluate(`(${referenceProbeWorkload.toString()})()`);
}

// Snapshot each measurement once. Calibration also accepts records with
// just the three medians, but a partial or damaged sample must not pass as one.
export function readProbeSample(value, { allowMediansOnly = false } = {}) {
  const { layoutMedianMs, jsMedianMs, medianMs, minMs, maxMs, reps } = value ?? {};
  const mediansOnly = allowMediansOnly && value && !['minMs', 'maxMs', 'reps'].some(key => Object.hasOwn(value, key));
  const sample = { layoutMedianMs, jsMedianMs, medianMs };
  if (!mediansOnly) Object.assign(sample, { minMs, maxMs, reps });
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !Object.keys(sample).every(key => Object.hasOwn(value, key) && Number.isFinite(sample[key]))) {
    throw new Error('Invalid reference probe: fields must be finite numbers');
  }
  if (layoutMedianMs <= 0 || layoutMedianMs > medianMs || jsMedianMs <= 0 || jsMedianMs > medianMs ||
      (!mediansOnly && (reps !== 7 || minMs <= 0 || minMs > medianMs || medianMs > maxMs))) {
    throw new Error('Invalid reference probe: inconsistent sample');
  }
  return sample;
}

// Discard the previous JoeDesk document (including pending layout) before
// probing. The attempt's existing load() still opens a fresh measured page.
// Evidence failures must never prevent that attempt or change its decisions.
export async function captureReferenceProbe(page, probe, waitFor, clock = () => new Date()) {
  try {
    const navigation = await page.s('Page.navigate', { url: 'about:blank' });
    if (navigation?.errorText) throw new Error(navigation.errorText);
    await waitFor(page, `location.href === 'about:blank' && document.readyState === 'complete'`);
    const probeCapturedAt = clock().toISOString();
    const sample = readProbeSample(await probe(page));
    return { probe: sample, probeMs: sample.medianMs, probeCapturedAt };
  } catch (error) {
    // CDP and injected probes can reject with arbitrary values, including
    // ones with no string conversion or a throwing message getter.
    let probeReason = 'probe failed';
    try { probeReason = String(error?.message ?? error).replace(/[|\r\n]/g, ' ').trim().slice(0, 60) || probeReason; }
    catch {}
    return { probe: null, probeMs: null, probeReason };
  }
}

export function probeCell(row) {
  const { layoutMedianMs, jsMedianMs } = row.probe ?? {};
  if (Number.isFinite(layoutMedianMs) && layoutMedianMs > 0 && Number.isFinite(jsMedianMs) && jsMedianMs > 0) {
    return `${layoutMedianMs.toFixed(1)} / ${jsMedianMs.toFixed(1)}`;
  }
  return `unavailable${row.probeReason ? ` (${row.probeReason})` : ''}`;
}
