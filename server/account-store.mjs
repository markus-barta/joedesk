import fs from 'node:fs';
import path from 'node:path';
import { validInstant } from '../contracts/schema-validator.mjs';
import { atomicWrite, readJson } from './storage.mjs';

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
export function openAccountStore({ file, format, cap, empty, validate, clock, write = atomicWrite }) {
  const markerFile = `${file}.discontinuity.json`;
  const damagedName = at => `${path.basename(file)}.damaged-${at}`;
  function validMarker(marker) {
    if (!marker || Object.keys(marker).length !== 3 || !validInstant(marker.at) ||
        marker.reason !== 'contract_invalid' || typeof marker.preservedAs !== 'string') return false;
    const base = damagedName(marker.at);
    return marker.preservedAs.startsWith(base) && /^(?:-[1-9][0-9]*)?$/.test(marker.preservedAs.slice(base.length));
  }
  let value = empty(), reason = null, discontinuity = null, damaged = false, readOnly = false;
  let retryRead = false, preservationTime = null;
  function load() {
    value = empty(); reason = null; discontinuity = null; damaged = false; readOnly = false; retryRead = false;
    try {
      discontinuity = readJson(markerFile, 4096);
      if (!validMarker(discontinuity)) throw new Error('contract_invalid');
    } catch (error) {
      discontinuity = null;
      if (error.code !== 'ENOENT') {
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
        value = validate(stored.value);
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
      const ioError = error.code && error.code !== 'ENOENT';
      reason ??= ioError ? 'history_write_failed' : error.code === 'ENOENT' ? 'feed_not_received' : 'contract_invalid';
      retryRead ||= Boolean(ioError);
      damaged = !error.code;
    }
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
    if (retryRead) { load(); if (retryRead) return; }
    if (readOnly) return;
    try {
      const next = update(value);
      if (next === value) return;
      validate(next);
      if (damaged) {
        // Retry at the original loss instant, checking for new collisions
        // (including dangling links) before each journal write.
        const at = preservationTime ??= clock();
        if (!validInstant(at)) throw new Error('contract_invalid');
        const base = damagedName(at), dir = path.dirname(file);
        let preservedAs = base, suffix = 0;
        while (fs.lstatSync(path.join(dir, preservedAs), { throwIfNoEntry: false })) preservedAs = `${base}-${++suffix}`;
        const marker = { at, reason: 'contract_invalid', preservedAs };
        write(markerFile, marker, 4096);
        fs.renameSync(file, path.join(dir, preservedAs));
        discontinuity = marker;
        damaged = false;
        const fd = fs.openSync(dir, 'r');
        try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      }
      const envelope = { format, value: next, ...(discontinuity ? { discontinuity } : {}) };
      try { write(file, envelope, cap); }
      catch (error) { if (error.committed) value = next; throw error; }
      value = next; reason = null;
    } catch { reason = 'history_write_failed'; }
  }
  return { view, append };
}
