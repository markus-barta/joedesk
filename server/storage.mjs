import fs from 'node:fs';
import path from 'node:path';
import { isUtf8 } from 'node:buffer';
import { fileURLToPath } from 'node:url';

const changed = () => Object.assign(new Error('storage_changed'), { code: 'EIO' });
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false, bigint: true });
const sameFile = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino;
const revision = info => info ? `${info.dev}/${info.ino}/${info.size}/${info.ctimeNs}` : null;

// Include dangling links and in-place changes when comparing directory entries.
export const fileRevision = file => revision(stat(file));

function checkLimit(maxBytes) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new RangeError('invalid_storage_limit');
}

function readBytes(file, maxBytes, prefix) {
  checkLimit(maxBytes);
  const before = fileRevision(file);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const info = fs.fstatSync(fd, { bigint: true });
    // Non-files are I/O failures. Recovery must never quarantine a directory.
    if (!info.isFile()) throw Object.assign(new Error('storage_not_regular'), { code: 'EINVAL' });
    if (!prefix && info.size > maxBytes) throw new Error('storage_size_limit');
    // Bound the allocation even if a writer grows the file after the stat.
    // A racing write is an I/O failure, never evidence for quarantine.
    const bytes = Buffer.allocUnsafe(Math.min(Number(info.size), maxBytes));
    for (let offset = 0; offset < bytes.length;) {
      const read = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!read) throw changed();
      offset += read;
    }
    // A rename can leave the open descriptor readable but obsolete.
    const end = fs.fstatSync(fd, { bigint: true });
    if (end.size !== info.size || end.ctimeNs !== info.ctimeNs || fileRevision(file) !== before) throw changed();
    return bytes;
  } finally { fs.closeSync(fd); }
}

export const readPrefix = (file, maxBytes) => readBytes(file, maxBytes, true);

function checkResultsMembers(text, value) {
  if (value === null || typeof value !== 'object') return;
  // After strict parsing, each unquoted colon represents one object member.
  // A repeated name (even escaped) loses at least one member in JSON.parse.
  let members = 0, quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (quoted && ch === '\\') i++;
    else if (!quoted && ch === ':') members++;
  }

  // Keep only containers on the stack. Array indexes have no member separator.
  const pending = [value];
  while (pending.length) {
    const node = pending.pop();
    const array = Array.isArray(node);
    const children = array ? node : Object.values(node);
    if (!array) members -= children.length;
    for (const child of children) {
      if (child !== null && typeof child === 'object') pending.push(child);
    }
  }
  if (members !== 0) throw new SyntaxError('duplicate_json_member');
}

export function readJson(file, maxBytes) {
  const bytes = readBytes(file, maxBytes, false);
  if (!isUtf8(bytes)) throw new SyntaxError('invalid_utf8');
  const text = bytes.toString('utf8');
  const value = JSON.parse(text);
  const filename = file instanceof URL ? fileURLToPath(file) : String(file);
  if (path.basename(filename) === 'results-state.json') checkResultsMembers(text, value);
  return value;
}

// Callers validate and byte-bound the complete envelope before entering here.
export function atomicWrite(file, value, maxBytes, mode = 0o600, expected = fileRevision(file)) {
  checkLimit(maxBytes);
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
    } catch (error) {
      // If the initial stat failed transiently, the open descriptor is
      // still the only safe way to identify our entry for cleanup.
      try { owned ??= fs.fstatSync(fd, { bigint: true }); } catch { /* No proven ownership. */ }
      throw error;
    } finally { fs.closeSync(fd); }
    if (fileRevision(file) !== expected) throw Object.assign(new Error('storage_changed'), { code: 'ESTALE' });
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
