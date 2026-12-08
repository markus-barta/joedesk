import { isDeepStrictEqual } from 'node:util';

function pathValue(source, dottedPath) {
  return dottedPath.split('.').reduce(
    (value, key) => (value !== null && typeof value === 'object' ? value[key] : undefined),
    source,
  );
}

export function changedAuditKeys(before, after, auditPaths) {
  if (!after || typeof after !== 'object' || Array.isArray(after)) return [];
  return [...new Set(auditPaths
    .filter(([pathName]) => !isDeepStrictEqual(pathValue(before, pathName), pathValue(after, pathName)))
    .map(([, auditName]) => auditName))];
}
