import { lstatSync, renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { readJson } from './storage.mjs';
import { CONTINUITY_CAP, emptyContinuity, validContinuity } from '../public/joe/history-continuity.js';

// The unbound form represents an empty store. Claims need a History sequence.
export const validStoredContinuity = value => validContinuity(value) &&
  (value.historySeq !== null || !value.intervals.length);

// Only known-invalid bytes may be moved aside for a recovery write.
export function openHistoryContinuity(file, retry = true) {
  const unavailable = () => retry ? openHistoryContinuity(file, false) : { value: emptyContinuity(), writable: false };
  let before;
  try {
    before = lstatSync(file, { bigint: true });
    if (!before.isFile()) return unavailable();
    const value = readJson(file, CONTINUITY_CAP);
    if (validStoredContinuity(value)) return { value, writable: true };
  } catch (error) {
    if (!before && error.code === 'ENOENT') return { value: emptyContinuity(), writable: true };
    // Unknown read failures, including exceptions without an OS error code,
    // say nothing about the validity of the evidence.
    if (!before || error.code || (!(error instanceof SyntaxError) && error.message !== 'storage_size_limit')) return unavailable();
  }
  try {
    // A replacement since the failed read has never been validated.
    const current = lstatSync(file, { bigint: true });
    if (current.dev !== before.dev || current.ino !== before.ino || current.ctimeNs !== before.ctimeNs) return unavailable();
    renameSync(file, `${file}.damaged-${randomUUID()}`);
    return { value: emptyContinuity(), writable: true };
  } catch {
    return { value: emptyContinuity(), writable: false };
  }
}
