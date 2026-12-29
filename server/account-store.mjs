import fs from 'node:fs';
import path from 'node:path';
import { validInstant } from '../contracts/schema-validator.mjs';
import { atomicWrite, fileRevision, readJson, readPrefix } from './storage.mjs';

export { fileRevision };

// Model-owned JSON is shared with readers. Freeze each subtree only once,
// so another read never copies years of observations or mutates a later write.
const immutable = new WeakSet();
export function immutableJson(value) {
  if (value && typeof value === 'object' && !immutable.has(value)) {
    for (const child of Object.values(value)) immutableJson(child);
    Object.freeze(value);
    immutable.add(value);
  }
  return value;
}
export const isImmutableJson = value => immutable.has(value);

function readEnvelope(file, cap) {
  try { return readJson(file, cap); }
  catch (error) {
    if (!(error instanceof SyntaxError) && error.message !== 'storage_size_limit') throw error;
    // A future writer may have left a truncated, differently encoded or
    // oversized body. Only inspect the leading format field in that case.
    const header = readPrefix(file, 4096).toString('utf8');
    const match = /^\s*\{\s*("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*")/.exec(header);
    try {
      if (match && JSON.parse(match[1]) === 'format') return { format: JSON.parse(match[2]) };
    } catch { /* Invalid string escape in the damaged header. */ }
    return {};
  }
}

// Bound the work before calling recursive immutableJson on unvalidated rows.
// A point, its account, two amounts and reasons fit in five small records.
// Outside these bounds, let the validator see the original mutable input.
function prepareShortPoints(points) {
  if (!Array.isArray(points) || points.length > 50000) return;
  const records = [];
  for (const point of points) {
    records[0] = point;
    let count = 1;
    for (let i = 0; i < count; i++) {
      const record = records[i];
      if (!record || typeof record !== 'object' || Array.isArray(record)) return;
      let fields = 0;
      for (const key in record) {
        if (++fields > 4) return;
        const child = record[key];
        if (child === null || typeof child !== 'object') continue;
        if (count === 5) return;
        records[count++] = child;
      }
    }
  }
  immutableJson(points);
}

// A separate journal closes the rename/new-file crash window. It contains only
// a loss marker, never account values, and remains after successful recovery.
export function openAccountStore({ file, format, cap, empty, validate, clock, write = atomicWrite, alternate }) {
  const markerFile = `${file}.discontinuity.json`;
  const damagedName = at => `${path.basename(file)}.damaged-${at}`;
  function validMarker(marker) {
    if (!marker || Object.keys(marker).length !== 3 || !validInstant(marker.at) ||
        marker.reason !== 'contract_invalid' || typeof marker.preservedAs !== 'string') return false;
    const base = damagedName(marker.at);
    return marker.preservedAs.startsWith(base) && /^(?:-[1-9][0-9]*)?$/.test(marker.preservedAs.slice(base.length));
  }
  let value = empty(), reason = null, discontinuity = null, damaged = false, readOnly = false;
  let retryRead = false, preservationTime = null, revision, markerRevision;
  function rememberFiles() {
    revision = fileRevision(file);
    markerRevision = fileRevision(markerFile);
  }
  const changed = () => revision !== fileRevision(file) || markerRevision !== fileRevision(markerFile);
  const ambiguous = () => alternate && (fileRevision(alternate) || fileRevision(`${alternate}.discontinuity.json`));
  function load() {
    value = immutableJson(empty()); reason = null; discontinuity = null; damaged = false; readOnly = false; retryRead = false;
    try { rememberFiles(); }
    catch { reason = 'history_write_failed'; retryRead = true; return; }
    try {
      discontinuity = readJson(markerFile, 4096);
      if (!validMarker(discontinuity)) throw new Error('contract_invalid');
    } catch (error) {
      discontinuity = null;
      if (error.code !== 'ENOENT' || markerRevision) {
        retryRead = !(error instanceof SyntaxError) && !['storage_size_limit', 'contract_invalid'].includes(error.message);
        reason = retryRead ? 'history_write_failed' : 'contract_invalid'; readOnly = true;
      }
    }
    try {
      const stored = readEnvelope(file, cap);
      // Recognized future formats are never quarantined or replaced by v1.
      const prefix = format.slice(0, format.lastIndexOf('v') + 1);
      if (typeof stored?.format === 'string' && stored.format.startsWith(prefix) &&
          /^[2-9][0-9]*$|^1[0-9]+$/.test(stored.format.slice(prefix.length))) {
        reason = 'store_version_unsupported'; readOnly = true;
      } else {
        if (stored?.format !== format) throw new Error('contract_invalid');
        // Let the first validation cache sizes for these store-owned rows.
        if (format === 'joedesk.account-history.v1' && stored.value?.schema === value.schema) {
          prepareShortPoints(stored.value.points);
        }
        value = immutableJson(validate(stored.value));
        // Do not silently discard unknown metadata or choose between two
        // conflicting loss records. The validated observations remain usable.
        const embedded = stored.discontinuity;
        if (Object.keys(stored).some(key => !['format', 'value', 'discontinuity'].includes(key)) ||
            (embedded !== undefined && (!validMarker(embedded) ||
              (discontinuity && discontinuity.preservedAs !== embedded.preservedAs)))) {
          reason ??= 'contract_invalid'; readOnly = true;
        } else discontinuity ??= embedded ?? null;
      }
    } catch (error) {
      // Only a known bad envelope justifies quarantine. A device or
      // injected reader can fail without supplying an OS error code.
      damaged = error.message === 'contract_invalid';
      const missing = error.code === 'ENOENT' && !revision;
      retryRead ||= !damaged && !missing;
      reason ??= damaged ? 'contract_invalid' : missing ? 'feed_not_received' : 'history_write_failed';
    }
    try {
      if (ambiguous()) { reason = 'contract_invalid'; readOnly = true; }
      if (changed()) { reason = 'history_write_failed'; retryRead = true; }
    } catch { reason = 'history_write_failed'; retryRead = true; }
    immutableJson(discontinuity);
  }
  load();
  const view = () => {
    const currentReason = reason === 'feed_not_received' && discontinuity ? discontinuity.reason : reason;
    return { ...value, reason: currentReason ?? discontinuity?.reason ?? null,
      ...(discontinuity ? { discontinuity } : {}) };
  };
  function append(update) {
    // An unreadable file is not evidence of corruption. Reload before using
    // empty memory so a temporary I/O failure cannot replace healthy history.
    try {
      // Disappearance after a successful open differs from first use. Keep
      // serving the last good rows while a moved file is being restored.
      if (revision && !fileRevision(file)) { reason = 'history_write_failed'; return; }
      if (retryRead || changed()) {
        load();
        if (retryRead) return;
      }
      if (readOnly) return;
      if (ambiguous()) { reason = 'contract_invalid'; return; }
      const previous = value, next = update(previous);
      if (previous !== value) throw new Error('storage_changed');
      if (next === previous) return;
      validate(next);
      immutableJson(next);
      if (changed() || ambiguous()) throw new Error('storage_changed');
      if (damaged) {
        // Retry at the original loss instant, checking for new collisions
        // (including dangling links) before each journal write.
        const at = preservationTime ??= clock();
        if (!validInstant(at)) throw new Error('contract_invalid');
        const base = damagedName(at), dir = path.dirname(file);
        let preservedAs = base, suffix = 0;
        while (fs.lstatSync(path.join(dir, preservedAs), { throwIfNoEntry: false })) preservedAs = `${base}-${++suffix}`;
        const marker = immutableJson({ at, reason: 'contract_invalid', preservedAs });
        write(markerFile, marker, 4096, 0o600, markerRevision);
        markerRevision = fileRevision(markerFile);
        if (changed() || ambiguous()) throw new Error('storage_changed');
        // Unlike rename, link fails atomically if the chosen name became
        // occupied while the journal was being flushed.
        const preserved = path.join(dir, preservedAs);
        fs.linkSync(file, preserved);
        // Linking changes ctime. Both names must still refer to that
        // post-link revision when the directory flush completes.
        const linked = fileRevision(preserved);
        const fd = fs.openSync(dir, 'r');
        try {
          fs.fsyncSync(fd);
          if (!linked || linked !== fileRevision(file) || linked !== fileRevision(preserved) ||
              markerRevision !== fileRevision(markerFile) || ambiguous()) throw new Error('storage_changed');
          fs.unlinkSync(file);
          discontinuity = marker;
          damaged = false;
          preservationTime = null;
          revision = null;
          fs.fsyncSync(fd);
        } finally { fs.closeSync(fd); }
      }
      const envelope = { format, value: next, ...(discontinuity ? { discontinuity } : {}) };
      if (changed() || ambiguous()) throw new Error('storage_changed');
      try { write(file, envelope, cap, 0o600, revision); }
      catch (error) {
        if (error?.committed) { value = next; rememberFiles(); }
        throw error;
      }
      value = next; rememberFiles(); reason = null;
    } catch { reason = 'history_write_failed'; }
  }
  return { view, append };
}
