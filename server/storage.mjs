import fs from 'node:fs';
import path from 'node:path';
import { isUtf8 } from 'node:buffer';

const changed = () => Object.assign(new Error('storage_changed'), { code: 'EIO' });

export function readJson(file, maxBytes) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const info = fs.fstatSync(fd, { bigint: true });
    // Non-files are I/O failures. Recovery must never quarantine a directory.
    if (!info.isFile()) throw Object.assign(new Error('storage_not_regular'), { code: 'EINVAL' });
    if (info.size > maxBytes) throw new Error('storage_size_limit');
    // Bound the allocation even if a writer grows the file after the stat.
    // A racing write is an I/O failure, never evidence for quarantine.
    const bytes = Buffer.allocUnsafe(Number(info.size));
    for (let offset = 0; offset < bytes.length;) {
      const read = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!read) throw changed();
      offset += read;
    }
    const end = fs.fstatSync(fd, { bigint: true });
    if (end.size !== info.size || end.ctimeNs !== info.ctimeNs) throw changed();
    if (!isUtf8(bytes)) throw new SyntaxError('invalid_utf8');
    return JSON.parse(bytes.toString('utf8'));
  } finally { fs.closeSync(fd); }
}

const stat = file => fs.lstatSync(file, { throwIfNoEntry: false, bigint: true });
const sameFile = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino;

// Callers validate and byte-bound the complete envelope before entering here.
export function atomicWrite(file, value, maxBytes, mode = 0o600) {
  const body = JSON.stringify(value);
  const bytes = Buffer.byteLength(body);
  if (bytes > maxBytes) throw new Error('storage_size_limit');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Single writer. Retire a regular interrupted write but never truncate
  // through an old descriptor, a link, or a replaced staging path.
  const tmp = `${file}.next`;
  const stale = stat(tmp);
  if (stale) {
    if (!stale.isFile() || stale.nlink !== 1n) throw new Error('unsafe_temporary_file');
    fs.unlinkSync(tmp);
  }
  const fd = fs.openSync(tmp, 'wx', mode);
  let owned;
  try {
    try {
      owned = fs.fstatSync(fd, { bigint: true });
      fs.fchmodSync(fd, mode);
      fs.writeFileSync(fd, body);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    const ready = stat(tmp);
    if (!sameFile(owned, ready) || ready.nlink !== 1n || ready.size !== BigInt(bytes)) throw changed();
    fs.renameSync(tmp, file);
  } catch (error) {
    // A failed backfill must be retryable. Only remove our own staging file.
    try { if (sameFile(owned, stat(tmp))) fs.unlinkSync(tmp); }
    catch { /* Preserve the original failure. */ }
    throw error;
  }
  try {
    const dir = fs.openSync(path.dirname(file), 'r');
    try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
  } catch (error) { error.committed = true; throw error; }
}
