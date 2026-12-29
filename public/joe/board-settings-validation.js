// Board display values only. Shared validation with the server; no policy or
// broker settings live here. Dates are calendar dates, independent of timezone.
// Validate the same plain fields that will be sent. A getter or a hidden
// toJSON hook could otherwise turn a reviewed amount into a clear operation.
function object(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return (proto === Object.prototype || proto === null) && Reflect.ownKeys(value).every(key => {
    const field = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === 'string' && field.enumerable && Object.hasOwn(field, 'value');
  });
}
const calendarDate = /^(?!0000)\d{4}-\d{2}-\d{2}$/;

// Use only known paths, even for unexpected keys. Never echo arbitrary text or
// objects. The server returns just the first reason, without the value context.
export function boardSettingsDiagnostics(value) {
  if (!object(value)) return [{ path: '$', reason: 'Expected only accountStart.' }];
  if (!Object.hasOwn(value, 'accountStart')) return [{ path: 'accountStart', reason: 'Provide an account start or set it to null to clear it.' }];
  if (Object.keys(value).length !== 1) return [{ path: '$', reason: 'Expected only accountStart.' }];
  const start = value.accountStart;
  if (start === null) return [];
  if (!object(start)) return [{ path: 'accountStart', reason: 'Account start needs an amount in EUR and a date.' }];

  const diagnostics = [];
  if (Object.keys(start).some(key => key !== 'amountEur' && key !== 'date'))
    diagnostics.push({ path: 'accountStart', reason: 'Use only amountEur and date for the account start.' });

  const amount = start.amountEur;
  const amountPath = 'accountStart.amountEur';
  if (!Object.hasOwn(start, 'amountEur') || !Number.isFinite(amount))
    diagnostics.push({ path: amountPath, reason: 'Enter a positive EUR amount as a number.' });
  else if (amount <= 0) {
    const reason = amount === 0
      ? 'Zero does not clear the starting balance. Enter a positive EUR amount or check “Leave account start unset”, then choose “Review changes”.'
      : 'Enter a positive EUR amount greater than zero.';
    diagnostics.push({ path: amountPath, reason, value: amount });
  } else if (!Number.isSafeInteger(Math.round(amount * 100)))
    diagnostics.push({ path: amountPath, reason: 'This amount is too large to keep the cents exact. Enter a smaller positive EUR amount.', value: amount });
  else if (!/^\d+(?:\.\d{1,2})?$/.test(String(amount)))
    diagnostics.push({ path: amountPath, reason: 'Enter a positive EUR amount with at most two decimal places.', value: amount });

  const date = start.date;
  const dateError = { path: 'accountStart.date', reason: 'Enter a real calendar date as YYYY-MM-DD.' };
  if (!Object.hasOwn(start, 'date') || typeof date !== 'string') diagnostics.push(dateError);
  else if (!calendarDate.test(date)) {
    const parts = /^(\d{4,})-\d{2}-\d{2}$/.exec(date);
    if (date === '') dateError.reason = 'Enter a complete calendar date.';
    else if (parts) {
      // Extra leading zeroes can make an in-range year a format error.
      const year = Number(parts[1]);
      if (year < 1 || year > 9999) dateError.reason = 'Enter a calendar date with a year from 0001 to 9999.';
    }
    diagnostics.push(dateError);
  } else {
    const instant = new Date(`${date}T00:00:00.000Z`);
    if (!Number.isFinite(instant.getTime()) || instant.toISOString().slice(0, 10) !== date)
      diagnostics.push({ ...dateError, value: date });
  }
  return diagnostics;
}

export function validateBoardSettings(value) {
  return boardSettingsDiagnostics(value)[0]?.reason ?? null;
}
