import fs from 'node:fs';
import path from 'node:path';
import { validInstant } from '../contracts/schema-validator.mjs';
import { atomicWrite, readJson } from './storage.mjs';

// Compare the directory entry, including dangling links. A cached writer
// must not treat a replacement (or a restored backup) as its own old file.
export function fileRevision(file) {
  const info = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
  return info ? `${info.dev}/${info.ino}/${info.size}/${info.ctimeNs}` : null;
}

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
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const info = fs.fstatSync(fd);
      if (!info.isFile()) throw Object.assign(new Error('storage_not_regular'), { code: 'EINVAL' });
      const header = Buffer.alloc(Math.min(info.size, 4096));
      if (fs.readSync(fd, header, 0, header.length, 0) !== header.length)
        throw Object.assign(new Error('storage_changed'), { code: 'EIO' });
      const match = /^\s*\{\s*"format"\s*:\s*"([^"\\]*)"/.exec(header.toString('utf8'));
      return { format: match?.[1] };
    } finally { fs.closeSync(fd); }
  }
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
        retryRead = Boolean(error.code);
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
      const ioError = error.code && (error.code !== 'ENOENT' || revision);
      reason ??= ioError ? 'history_write_failed' : error.code === 'ENOENT' ? 'feed_not_received' : 'contract_invalid';
      retryRead ||= Boolean(ioError);
      damaged = !error.code;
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
      const next = update(value);
      if (next === value) return;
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
        write(markerFile, marker, 4096);
        if (revision !== fileRevision(file)) throw new Error('storage_changed');
        // Unlike rename, link fails atomically if the chosen name became
        // occupied while the journal was being flushed.
        fs.linkSync(file, path.join(dir, preservedAs));
        const fd = fs.openSync(dir, 'r');
        try {
          fs.fsyncSync(fd);
          fs.unlinkSync(file);
          discontinuity = marker;
          damaged = false;
          preservationTime = null;
          rememberFiles();
          fs.fsyncSync(fd);
        } finally { fs.closeSync(fd); }
      }
      const envelope = { format, value: next, ...(discontinuity ? { discontinuity } : {}) };
      try { write(file, envelope, cap); }
      catch (error) {
        if (error?.committed) { value = next; rememberFiles(); }
        throw error;
      }
      value = next; rememberFiles(); reason = null;
    } catch { reason = 'history_write_failed'; }
  }
  return { view, append };
}
