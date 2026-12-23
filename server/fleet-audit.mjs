import { isDeepStrictEqual } from 'node:util';

function pathValue(source, dottedPath) {
  let value = source;
  for (const key of dottedPath.split('.')) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype' ||
        value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

export function changedAuditKeys(before, after, auditPaths) {
  if (!after || typeof after !== 'object' || Array.isArray(after)) return [];
  return [...new Set(auditPaths
    .filter(([pathName]) => !isDeepStrictEqual(pathValue(before, pathName), pathValue(after, pathName)))
    .map(([, auditName]) => auditName))];
}
