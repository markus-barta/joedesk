import { isDeepStrictEqual, types } from 'node:util';
import { fleetJsonIssue } from './fleet-normalization.mjs';
import actionSchema from '../public/joe/fleet-config-actions.schema.json' with { type: 'json' };

const auditNames = new Set(actionSchema.$defs.action.properties.changedKeys.items.enum);
const record = value => value !== null && typeof value === 'object' && !types.isProxy(value) && !Array.isArray(value);
const array = value => !types.isProxy(value) && Array.isArray(value);
const own = (value, key) => Object.getOwnPropertyDescriptor(value, key)?.value;

function pathValue(source, dottedPath) {
  let value = source;
  for (const key of dottedPath.split('.')) {
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype' || !record(value)) return undefined;
    value = own(value, key);
  }
  return value;
}

export function changedAuditKeys(before, after, auditPaths) {
  if (!record(after) || !array(auditPaths)) return [];
  const changed = new Set();
  // Skip holes and accessor-backed mappings without invoking an iterator.
  for (const index of Object.keys(auditPaths)) {
    if (!/^(0|[1-9]\d*)$/.test(index) || Number(index) >= auditPaths.length) continue;
    const pair = own(auditPaths, index);
    if (!array(pair) || pair.length !== 2) continue;
    const path = own(pair, 0), name = own(pair, 1);
    if (typeof path !== 'string' || !auditNames.has(name) || changed.has(name)) continue;
    const previous = pathValue(before, path), next = pathValue(after, path);
    if (fleetJsonIssue(previous) || fleetJsonIssue(next)) continue;
    if (!isDeepStrictEqual(previous, next)) changed.add(name);
  }
  return [...changed];
}
