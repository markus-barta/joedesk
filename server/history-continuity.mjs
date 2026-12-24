import { renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileRevision, readJson } from './storage.mjs';
import { CONTINUITY_CAP, emptyContinuity, validContinuity } from '../public/joe/history-continuity.js';

// The unbound form represents an empty store. Claims need a History sequence.
export const validStoredContinuity = value => validContinuity(value) &&
  (value.historySeq !== null || !value.intervals.length);

// Only known-invalid bytes may be moved aside for a recovery write.
export function loadHistoryContinuity(file, retry = true) {
  const unavailable = () => retry ? loadHistoryContinuity(file, false) : { value: emptyContinuity(), writable: false };
  const absent = () => ({ value: emptyContinuity(), writable: true, revision: null });
  let before;
  try {
    before = fileRevision(file);
    if (before === null) return absent();
    const value = readJson(file, CONTINUITY_CAP);
    if (validStoredContinuity(value)) {
      if (before !== fileRevision(file)) return unavailable();
      return { value, writable: true, revision: before };
    }
  } catch (error) {
    // Unknown read failures, including exceptions without an OS error code,
    // say nothing about the validity of the evidence.
    if (!before || error.code || (!(error instanceof SyntaxError) && error.message !== 'storage_size_limit')) return unavailable();
  }
  try {
    // A replacement since the failed read has never been validated.
    if (before !== fileRevision(file)) return unavailable();
    renameSync(file, `${file}.damaged-${randomUUID()}`);
    return absent();
  } catch {
    return { value: emptyContinuity(), writable: false };
  }
}

export function openHistoryContinuity(file, retry = true) {
  const { value, writable } = loadHistoryContinuity(file, retry);
  return { value, writable };
}
