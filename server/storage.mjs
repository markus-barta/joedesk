import fs from 'node:fs';
import path from 'node:path';
import { isUtf8 } from 'node:buffer';

export function readJson(file, maxBytes) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const info = fs.fstatSync(fd);
    // Non-files are I/O failures. Recovery must never quarantine a directory.
    if (!info.isFile()) throw Object.assign(new Error('storage_not_regular'), { code: 'EINVAL' });
    if (info.size > maxBytes) throw new Error('storage_size_limit');
    const bytes = fs.readFileSync(fd);
    if (bytes.length !== info.size) throw Object.assign(new Error('storage_changed'), { code: 'EIO' });
    if (!isUtf8(bytes)) throw new SyntaxError('invalid_utf8');
    return JSON.parse(bytes.toString('utf8'));
  } finally { fs.closeSync(fd); }
}

// Callers validate and byte-bound the complete envelope before entering here.
export function atomicWrite(file, value, maxBytes, mode = 0o600) {
  const body = JSON.stringify(value);
  if (Buffer.byteLength(body) > maxBytes) throw new Error('storage_size_limit');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Check the open descriptor before changing mode or truncating. A leftover
  // hard link can point at the committed store even with O_NOFOLLOW.
  const tmp = `${file}.next`;
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK, mode);
  try {
    const info = fs.fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1) throw new Error('unsafe_temporary_file');
    fs.fchmodSync(fd, mode);
    if (info.size) fs.ftruncateSync(fd);
    fs.writeFileSync(fd, body);
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
  try {
    const dir = fs.openSync(path.dirname(file), 'r');
    try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
  } catch (error) { error.committed = true; throw error; }
}
