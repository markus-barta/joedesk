import path from 'node:path';
import { readJson, atomicWrite } from './storage.mjs';
import { boardSettingsDiagnostics } from '../public/joe/board-settings-validation.js';

export const BOARD_SETTINGS_MAX_BYTES = 4096;

// In-process callers can supply getters or toJSON hooks that change the
// amount, date or even the clear operation between validation and storage.
function plainRecord(value) {
  const proto = Object.getPrototypeOf(value);
  return (proto === Object.prototype || proto === null) && Reflect.ownKeys(value).every(key => {
    const field = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === 'string' && field.enumerable && Object.hasOwn(field, 'value');
  });
}

function firstIssue(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (!plainRecord(value)) return { path: '$', reason: 'Expected only accountStart.' };
    const start = value.accountStart;
    if (start && typeof start === 'object' && !Array.isArray(start) && !plainRecord(start))
      return { path: 'accountStart', reason: 'Use only amountEur and date for the account start.' };
  }
  return boardSettingsDiagnostics(value)[0];
}

export function validateBoardSettings(value) {
  return firstIssue(value)?.reason ?? null;
}

export function createBoardSettingsStore({ dataDir, write = atomicWrite }) {
  const file = path.join(dataDir, 'board-settings.json');
  return {
    read() {
      try {
        const value = readJson(file, BOARD_SETTINGS_MAX_BYTES);
        if (validateBoardSettings(value)) return { accountStart: null, reason: 'invalid' };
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
      write(file, { accountStart }, BOARD_SETTINGS_MAX_BYTES, 0o600);
      return { accountStart, reason: accountStart === null ? 'unset' : null };
    },
  };
}
