import { isDeepStrictEqual } from 'node:util';
import actionSchema from '../public/joe/fleet-config-actions.schema.json' with { type: 'json' };

const auditNames = new Set(actionSchema.$defs.action.properties.changedKeys.items.enum);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function pathValue(source, dottedPath) {
  let value = source;
  for (const key of dottedPath.split('.')) {
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype' || !record(value)) return undefined;
    value = Object.getOwnPropertyDescriptor(value, key)?.value;
  }
  return value;
}

export function changedAuditKeys(before, after, auditPaths) {
  if (!record(after) || !Array.isArray(auditPaths)) return [];
  const changed = new Set();
  for (const pair of auditPaths) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const [path, name] = pair;
    if (typeof path !== 'string' || !auditNames.has(name) || changed.has(name)) continue;
    if (!isDeepStrictEqual(pathValue(before, path), pathValue(after, path))) changed.add(name);
  }
  return [...changed];
}
