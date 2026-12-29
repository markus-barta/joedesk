import { isUtf8 } from 'node:buffer';
import { renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileRevision, readPrefix } from './storage.mjs';
import { CONTINUITY_CAP, emptyContinuity, validContinuity } from '../public/joe/history-continuity.js';

// The unbound form represents an empty store. Claims need a History sequence.
export const validStoredContinuity = value => validContinuity(value) &&
  (value.historySeq !== null || !value.intervals.length);

// After shape validation the root is the only object and has three distinct
// names. Any extra member delimiter means JSON.parse discarded a duplicate.
function hasThreeMembers(text) {
  let quoted = false, members = 0;
  for (let i = 0; i < text.length; i++) {
    if (quoted && text[i] === '\\') i++;
    else if (text[i] === '"') quoted = !quoted;
    else if (!quoted && text[i] === ':') members++;
  }
  return members === 3;
}

// Only known-invalid bytes may be moved aside for a recovery write.
export function loadHistoryContinuity(file, retry = true) {
  const unavailable = () => retry ? loadHistoryContinuity(file, false) : { value: emptyContinuity(), writable: false };
  const absent = () => ({ value: emptyContinuity(), writable: true, revision: null });
  let before;
  try {
    before = fileRevision(file);
    if (before === null) return absent();
    const bytes = readPrefix(file, CONTINUITY_CAP + 1);
    if (bytes.length > CONTINUITY_CAP) throw new Error('storage_size_limit');
    if (!isUtf8(bytes)) throw new SyntaxError('invalid_utf8');
    const text = bytes.toString('utf8');
    const value = JSON.parse(text);
    if (validStoredContinuity(value) && hasThreeMembers(text)) {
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
