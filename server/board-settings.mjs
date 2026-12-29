import path from 'node:path';
import { isUtf8 } from 'node:buffer';
import { lstatSync } from 'node:fs';
import { types } from 'node:util';
import { readPrefix, atomicWrite } from './storage.mjs';
import { boardSettingsDiagnostics } from '../public/joe/board-settings-validation.js';

export const BOARD_SETTINGS_MAX_BYTES = 4096;

// In-process callers can supply getters or toJSON hooks that change the
// amount, date or even the clear operation between validation and storage.
function plainRecord(value) {
  if (types.isProxy(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return (proto === Object.prototype || proto === null) && Reflect.ownKeys(value).every(key => {
    const field = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === 'string' && field.enumerable && Object.hasOwn(field, 'value');
  });
}

function firstIssue(value) {
  if (value && typeof value === 'object') {
    if (!plainRecord(value)) return { path: '$', reason: 'Expected only accountStart.' };
    const start = Object.getOwnPropertyDescriptor(value, 'accountStart')?.value;
    if (start && typeof start === 'object' && (types.isProxy(start) || (!Array.isArray(start) && !plainRecord(start))))
      return { path: 'accountStart', reason: 'Use only amountEur and date for the account start.' };
  }
  return boardSettingsDiagnostics(value)[0];
}

export function validateBoardSettings(value) {
  return firstIssue(value)?.reason ?? null;
}

// Compare significant digits and a power of ten without expanding an exponent.
// For a validated positive amount the file size bounds the effective exponent.
function decimalKey(source) {
  const [mantissa, exponent = '0'] = source.split(/[eE]/);
  const [whole, fraction = ''] = mantissa.split('.');
  const digits = (whole + fraction).replace(/^0+/, '');
  let end = digits.length;
  while (digits[end - 1] === '0') end--;
  const power = Number(exponent) - fraction.length + (digits.length - end);
  return `${digits.slice(0, end)}e${power}`;
}

function storedAmountIsExact(json, amount) {
  // Only walk the already validated, shallow record with a reviver. Reuse
  // the same bytes so the token and the validated number share a revision.
  let source;
  JSON.parse(json, (key, value, context) => {
    if (key === 'amountEur') source = context.source;
    return value;
  });
  const canonical = String(amount);
  return source === canonical || decimalKey(source) === decimalKey(canonical);
}

export function createBoardSettingsStore({ dataDir, write = atomicWrite }) {
  const file = path.join(dataDir, 'board-settings.json');
  // O_NOFOLLOW protects readPrefix against symlinks. A hard link also makes
  // this private setting an alias of another file. Refuse both on save too.
  function checkTarget() {
    const target = lstatSync(file, { throwIfNoEntry: false });
    if (target && (!target.isFile() || target.nlink !== 1)) throw new Error('storage_not_regular');
  }
  return {
    read() {
      try {
        checkTarget();
        const bytes = readPrefix(file, BOARD_SETTINGS_MAX_BYTES + 1);
        if (bytes.length > BOARD_SETTINGS_MAX_BYTES) throw new Error('storage_size_limit');
        if (!isUtf8(bytes)) throw new SyntaxError('invalid_utf8');
        const json = bytes.toString('utf8');
        const value = JSON.parse(json);
        if (validateBoardSettings(value) ||
            (value.accountStart !== null && !storedAmountIsExact(json, value.accountStart.amountEur)))
          return { accountStart: null, reason: 'invalid' };
        return { ...value, reason: value.accountStart === null ? 'unset' : null };
      } catch (error) {
        return { accountStart: null, reason: error.code === 'ENOENT' ? 'missing' :
          error instanceof SyntaxError || error.message === 'storage_size_limit' ? 'invalid' : 'unreadable' };
      }
    },
    save(value) {
      const issue = firstIssue(value);
      if (issue) throw Object.assign(new TypeError(issue.reason), { path: issue.path });
      const accountStart = value.accountStart === null ? null : { ...value.accountStart };
      checkTarget();
      write(file, { accountStart }, BOARD_SETTINGS_MAX_BYTES, 0o600);
      return { accountStart, reason: accountStart === null ? 'unset' : null };
    },
  };
}
