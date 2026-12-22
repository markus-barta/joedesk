import { renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { readJson } from './storage.mjs';
import { CONTINUITY_CAP, emptyContinuity, validContinuity } from '../public/joe/history-continuity.js';

// Only known-invalid bytes may be moved aside for a recovery write.
export function openHistoryContinuity(file, retry = true) {
  try {
    const value = readJson(file, CONTINUITY_CAP);
    if (!validContinuity(value)) throw new Error('continuity_invalid');
    return { value, writable: true };
  } catch (error) {
    if (error.code === 'ENOENT') return { value: emptyContinuity(), writable: true };
    // An I/O error says nothing about the evidence. Retry once, then
    // prevent replacement until a successful reopen.
    if (error.code) return retry ? openHistoryContinuity(file, false) : { value: emptyContinuity(), writable: false };
    try {
      renameSync(file, `${file}.damaged-${randomUUID()}`);
      return { value: emptyContinuity(), writable: true };
    } catch {
      // Do not overwrite bytes we could not preserve.
      return { value: emptyContinuity(), writable: false };
    }
  }
}
