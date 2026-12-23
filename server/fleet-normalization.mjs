// Compatibility for stored v1 Fleet Config only. Submitted settings still use
// the unchanged contract; no other invalid field is repaired here.
import { randomUUID } from 'node:crypto';
import { validateContract } from '../contracts/index.mjs';
import { checkSchema, validInstant } from '../contracts/schema-validator.mjs';
import { nextFleetRevision, withNextFleetRevision } from '../fleet-config.mjs';
import actionSchema from '../public/joe/fleet-config-actions.schema.json' with { type: 'json' };

export const FLEET_ACTION_LOG_MAX = actionSchema.properties.entries.maxItems;

// The bounded validator expresses nullable revisions with anyOf.
const auditSchema = structuredClone(actionSchema);
for (const key of ['revBefore', 'revAfter']) {
  const field = auditSchema.$defs.action.properties[key];
  field.anyOf = field.type.map(type => ({ type }));
  delete field.type;
}

// The schema walks object keys in input order. Keep preflight and migration
// diagnostics stable and value-free even when equivalent JSON is reordered.
function diagnostics(errors) {
  const unique = new Map();
  for (const { path, rule } of errors) unique.set(`${path}\0${rule}`, { path, rule });
  return [...unique.keys()].sort().map(key => unique.get(key));
}

export function fleetInvalid(errors) {
  return Object.assign(new Error('migration_fleet_invalid'), { detail: diagnostics(errors) });
}

// Schema checks skip array holes and non-enumerable fields. Neither can
// safely satisfy a required field in the JSON we will persist.
function checkJsonFields(value, path, errors) {
  if (!value || typeof value !== 'object' || errors.length) return;
  if (typeof value.toJSON === 'function') {
    errors.push({ path, rule: 'json' });
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const field = Object.getOwnPropertyDescriptor(value, i);
      if (!field || !Object.hasOwn(field, 'value')) {
        errors.push({ path: `${path}[${i}]`, rule: field ? 'json' : 'required' });
        return;
      }
      checkJsonFields(field.value, `${path}[${i}]`, errors);
    }
  } else {
    for (const key of Object.getOwnPropertyNames(value)) {
      const field = Object.getOwnPropertyDescriptor(value, key);
      if (!field.enumerable || !Object.hasOwn(field, 'value')) {
        errors.push({ path, rule: 'json' });
        return;
      }
      checkJsonFields(field.value, `${path}.${key}`, errors);
    }
  }
}

export function inspectFleetConfig(config) {
  // Validate before copying. Spreading a partial record can promote an
  // inherited desks or keep field to an apparently valid own property.
  let checked;
  const errors = [];
  const invalid = () => ({ ok: false, value: config, added: [], errors: diagnostics(errors) });
  try {
    checked = validateContract('fleet-config', config);
    errors.push(...checked.errors.filter(e => e.path !== '$.desks.keep' || e.rule !== 'contains'));
    checkJsonFields(config, '$', errors);
  } catch { errors.push({ path: '$', rule: 'json' }); }
  if (errors.length) return invalid();
  if (checked.ok) return { ok: true, value: config, added: [], errors };

  const keep = config.desks.keep;
  const added = ['SXR8', 'TSLA'].filter(symbol => !keep.includes(symbol));
  const value = { ...config, desks: { ...config.desks, keep: [...keep, ...added] } };
  errors.push(...validateContract('fleet-config', value).errors);
  if (errors.length) return invalid();
  try { nextFleetRevision(config.rev); }
  catch { errors.push({ path: '$.rev', rule: 'revisionExhausted' }); return invalid(); }
  return { ok: true, value, added, errors };
}

export function normalizeFleetConfig(config, receivedAt) {
  const result = inspectFleetConfig(config);
  if (!result.ok) throw fleetInvalid(result.errors);
  if (!result.added.length) return result;
  if (!validInstant(receivedAt)) throw fleetInvalid([{ path: '$.updatedAt', rule: 'date-time' }]);
  const value = withNextFleetRevision(result.value, config.rev, new Date(receivedAt));
  const checked = validateContract('fleet-config', value);
  if (!checked.ok) throw fleetInvalid(checked.errors);
  return { ...result, value };
}

const actionsInvalid = errors => Object.assign(new Error('migration_fleet_actions_invalid'), { detail: diagnostics(errors) });
const ownRevision = value => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.getOwnPropertyDescriptor(value, 'rev')?.value : undefined;

export function validateFleetActions(log) {
  const errors = [];
  try {
    checkSchema(auditSchema, log, {}, errors);
    checkJsonFields(log, '$', errors);
  } catch { errors.push({ path: '$', rule: 'json' }); }
  if (!errors.length) {
    const ids = new Set();
    for (const [index, entry] of log.entries.entries()) {
      if (ids.has(entry.id)) errors.push({ path: `$.entries[${index}].id`, rule: 'duplicate' });
      ids.add(entry.id);
      const outcome = entry.reason === 'write_started' ? 'pending' : entry.reason === 'propagated' ? 'success' : 'failure';
      if (entry.outcome !== outcome) errors.push({ path: `$.entries[${index}].reason`, rule: 'outcomeMismatch' });
    }
  }
  if (errors.length) throw actionsInvalid(errors);
}

export function appendFleetNormalizationAudit(log, before, after, receivedAt, { pending = false } = {}) {
  validateFleetActions(log);
  // Ordinary failed actions allow null revisions. A normalization must
  // identify exactly one revision step and a canonical receipt.
  const revBefore = ownRevision(before), revAfter = ownRevision(after);
  let expected;
  try { expected = nextFleetRevision(revBefore); }
  catch { throw actionsInvalid([{ path: '$.revBefore', rule: 'revision' }]); }
  if (revAfter !== expected) throw actionsInvalid([{ path: '$.revAfter', rule: 'revision' }]);
  if (!validInstant(receivedAt)) throw actionsInvalid([{ path: '$.at', rule: 'date-time' }]);

  const last = log.entries.at(-1);
  const outcome = pending ? 'pending' : 'success';
  if (last?.actor === 'migration' && last.at === receivedAt && last.revBefore === revBefore &&
      last.revAfter === revAfter && last.outcome === outcome && last.changedKeys.length === 1 &&
      last.changedKeys[0] === 'desks.keep') return log;
  const next = { ...log, entries: [...log.entries, {
    id: `fa-${Date.parse(receivedAt)}-${randomUUID().slice(0, 8)}`,
    at: receivedAt,
    actor: 'migration',
    revBefore,
    revAfter,
    changedKeys: ['desks.keep'],
    outcome,
    reason: pending ? 'write_started' : 'propagated',
  }].slice(-FLEET_ACTION_LOG_MAX) };
  // Match the board's bounded ring, dropping only the oldest entries needed.
  // Offline migration's verified v1 backup preserves the original log bytes.
  validateFleetActions(next);
  return next;
}
