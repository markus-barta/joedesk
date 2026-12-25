#!/usr/bin/env node
// Print a candidate only. A coordinator commits calibration after LEAD review.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { PROBE_WIDTHS, PROBE_KINDS, probeTimestampMs, validateCalibration, validateCalibrationSource } from './browser/ratio-guard.mjs';
import { readProbeSample } from './browser/reference-probe.mjs';

export function readProbeEvidence(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('No quiet run evidence');
  try {
    const value = JSON.parse(text);
    if (Array.isArray(value) && !value.length) throw new Error('No quiet run evidence');
    return Array.isArray(value) ? value : [value];
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const records = [];
  const fences = /^[ \t]*```json[ \t]*\r?$/gm, closing = /^[ \t]*```[ \t]*\r?$/gm;
  while (fences.exec(text)) {
    closing.lastIndex = fences.lastIndex;
    const end = closing.exec(text);
    if (!end) throw new Error('Unterminated quiet-probe evidence block');
    let value;
    try { value = JSON.parse(text.slice(fences.lastIndex, end.index)); }
    catch { throw new Error('Invalid JSON in quiet-probe evidence block'); }
    fences.lastIndex = closing.lastIndex;
    // Ignore unrelated JSON blocks. Once a bundle contains evidence, keep
    // every member so a malformed or busy run cannot silently disappear.
    const bundle = Array.isArray(value) ? value : [value];
    if (bundle.some(r => r && (Object.hasOwn(r, 'source') || Object.hasOwn(r, 'traces')))) {
      for (const record of bundle) records.push(record);
    }
  }
  if (!records.length) throw new Error('No lossless quiet-probe JSON evidence found; use JOED-187 index.md or JSON evidence');
  return records;
}
// A run can be split across many phase files. Bound open files and report
// the first bad input in argument order, regardless of read completion order.
export async function readProbeFiles(files, read = readFile) {
  if (!Array.isArray(files) || !files.length) throw new Error('No quiet run evidence');
  const records = [];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (let i = 0; i < files.length; i += 4) {
    const batch = await Promise.allSettled(files.slice(i, i + 4).map(async file => read(file)));
    for (const [j, result] of batch.entries()) {
      try {
        if (result.status === 'rejected') throw new Error(`read failed (${result.reason?.code ?? 'unknown'})`);
        let text;
        try { text = decoder.decode(result.value); }
        catch { throw new Error('Invalid UTF-8'); }
        for (const input of readProbeEvidence(text)) records.push(input);
      } catch (error) {
        throw new Error(`Evidence file ${i + j + 1}: ${error.message}`, { cause: error });
      }
    }
  }
  return records;
}

// Only sort the private numeric samples. The same ordering supplies the
// spread without two more passes or spreading every sample as an argument.
const sampleStats = samples => {
  samples.sort((a, b) => a - b);
  const i = Math.floor(samples.length / 2);
  let median = samples[i];
  if (samples.length % 2 === 0) {
    const sum = samples[i - 1] + samples[i];
    median = Number.isFinite(sum) ? sum / 2 : samples[i - 1] / 2 + samples[i] / 2;
  }
  return { median, min: samples[0], max: samples.at(-1) };
};
const fields = ['layoutMedianMs', 'jsMedianMs', 'medianMs'];
function grid(cell) {
  const rows = {};
  for (const width of PROBE_WIDTHS) rows[width] = Object.fromEntries(PROBE_KINDS.map(kind => [kind, cell()]));
  return rows;
}

export function analyzeProbeCalibration(records) {
  if (!Array.isArray(records) || !records.length) throw new Error('No quiet run evidence');
  const host = records[0]?.source?.host, chrome = records[0]?.source?.chrome;
  const runs = new Map();
  const grouped = grid(() => Object.fromEntries(fields.map(key => [key, []])));
  const cold = Object.fromEntries(PROBE_WIDTHS.map(width => [width, []]));
  for (const record of records) {
    if (!record?.source || !Array.isArray(record.traces) || !record.traces.length) throw new Error('Missing run source or traces');
    validateCalibrationSource(record.source);
    if (record.source.host !== host || record.source.chrome !== chrome) throw new Error('Evidence mixes hosts or Chromes');
    const id = `${record.source.runId}/${record.source.attempt}`;
    if (!runs.has(id)) runs.set(id, { source: { ...record.source, capturedAt: null }, latest: -Infinity, cells: new Map() });
    if (runs.size > 5) throw new Error('Use 1–5 quiet CI runs');
    const run = runs.get(id);
    for (const row of record.traces) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`Invalid probe trace in ${id}`);
      const load1 = Object.hasOwn(row, 'load1') ? row.load1 : row.machineLoad?.loadavg?.[0];
      if (!Number.isFinite(load1) || load1 < 0 || load1 >= 5) throw new Error('Refusing calibration: load1 must be known and < 5 for every attempt');
      if (!PROBE_WIDTHS.includes(row.viewport) || !PROBE_KINDS.includes(row.kind)) throw new Error('Unknown probe width/kind');
      const isCold = row.kind === 'board-live' && row.phase !== 'live';
      // Provenance comes from the actual probe, never the browser launch.
      const capturedAt = row.probeCapturedAt;
      const probeCapturedAtMs = probeTimestampMs(capturedAt);
      const cell = `${row.viewport}/${isCold ? 'cold' : row.kind}`;
      if (!run.cells.has(cell)) run.cells.set(cell, new Set());
      const instants = run.cells.get(cell);
      if (instants.has(probeCapturedAtMs)) throw new Error('Refusing calibration: duplicate probe evidence');
      instants.add(probeCapturedAtMs);
      if (probeCapturedAtMs > run.latest || (probeCapturedAtMs === run.latest && capturedAt.length > run.source.capturedAt.length)) {
        run.latest = probeCapturedAtMs;
        run.source.capturedAt = capturedAt;
      }
      // The Board cold read is evidence too, but the requested baseline kind
      // is board-live. Never mix its cold probe into that live baseline.
      let sample;
      try { sample = readProbeSample(row.probe, { allowMediansOnly: true }); }
      catch (cause) { throw new Error('Refusing calibration: probe unavailable or invalid', { cause }); }
      if (isCold) {
        cold[row.viewport].push(sample.medianMs);
      } else {
        for (const key of fields) grouped[row.viewport][row.kind][key].push(sample[key]);
      }
    }
  }
  for (const run of runs.values()) for (const width of PROBE_WIDTHS) for (const kind of PROBE_KINDS) {
    if (!run.cells.has(`${width}/${kind}`)) throw new Error(`Missing quiet probe: ${width}/${kind} in ${run.source.runId}/${run.source.attempt}; include both Board and Results evidence`);
  }
  const quiet = grid(() => ({})), spread = grid(() => ({}));
  for (const width of PROBE_WIDTHS) for (const kind of PROBE_KINDS) for (const key of fields) {
    const { median, min, max } = sampleStats(grouped[width][kind][key]);
    quiet[width][kind][key] = median;
    spread[width][kind][key] = { min, max };
  }
  const coldLiveRatio = Object.fromEntries(PROBE_WIDTHS.map(width => [width, cold[width].length ? sampleStats(cold[width]).median / quiet[width]['board-live'].medianMs : null]));
  // Run IDs are decimal strings up to 20 digits. Do not lose precision on
  // tied probe timestamps or make the chosen source depend on file order.
  const sources = [...runs.values()].sort((a, b) => {
    const x = a.source.runId, y = b.source.runId;
    return a.latest - b.latest || x.length - y.length || (x < y ? -1 : x > y ? 1 : a.source.attempt - b.source.attempt);
  }).map(r => r.source);
  const source = sources.at(-1);
  return { record: validateCalibration({ status: 'calibrated', quiet, source, cap: 3, ...(sources.length > 1 ? { sources } : {}) }), spread, coldLiveRatio };
}
export function calibrateProbe(records) {
  return analyzeProbeCalibration(records).record;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length < 3) throw new Error('Usage: node scripts/probe-calibrate.mjs <index.md or JSON evidence files from 1–5 quiet CI runs>');
    const records = await readProbeFiles(process.argv.slice(2));
    const { record, spread, coldLiveRatio } = analyzeProbeCalibration(records);
    for (const width of PROBE_WIDTHS) {
      for (const kind of PROBE_KINDS) console.error(`${width}/${kind} spread (ms): ${fields.map(key => `${key} ${spread[width][kind][key].min.toFixed(1)}–${spread[width][kind][key].max.toFixed(1)}`).join(', ')}`);
      console.error(`${width} cold/live ratio: ${coldLiveRatio[width]?.toFixed(2) ?? 'unavailable (no cold probes)'}`);
    }
    console.log(JSON.stringify(record, null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
