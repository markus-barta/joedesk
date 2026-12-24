// Deliberately bounded JSON Schema vocabulary used by this contract set.
// This is not a general JSON Schema implementation. No remote refs or coercion.
export function resolveRef(ref, root, files) {
  return lookup(ref, root, files);
}

function lookup(ref, root, files, source) {
  const [file, fragment = '', extra] = ref.split('#');
  if (extra !== undefined || (fragment && !fragment.startsWith('/')) || /~(?![01])/.test(fragment))
    throw new TypeError('Invalid schema fragment');
  const document = file ? Object.hasOwn(files, file) && files[file] : root;
  if (!document) throw new TypeError('Unknown schema file');
  let schema = document;
  let immutable = source && Object.isFrozen(source) && Object.isFrozen(files);
  for (const token of fragment.split('/').slice(1)) {
    const key = token.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!schema || !Object.hasOwn(schema, key)) throw new TypeError('Unknown schema fragment');
    immutable &&= Object.isFrozen(schema);
    schema = schema[key];
  }
  if (!schema) throw new TypeError('Unknown schema fragment');
  const target = { schema, root: document };
  if (immutable) targets.set(source, { base: root, files, target });
  return target;
}

// Both wire formats use the proleptic Gregorian calendar, including year
// zero. Date.parse accepts rollovers such as February 30 and 24:00.
const monthDays = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function calendarDay(value) {
  const month = Number(value.slice(5, 7)), day = Number(value.slice(8, 10));
  if (month !== 2 || day !== 29) return day > 0 && day <= monthDays[month];
  const year = Number(value.slice(0, 4));
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && calendarDay(value);

export function validInstant(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z$/.test(value) &&
    calendarDay(value);
}

// Worker columns must represent the same four-digit UTC instants as the
// wire document. A finite double alone can exceed Date's range.
const firstInstant = Date.parse('0000-01-01T00:00:00.000Z');
const lastInstant = Date.parse('9999-12-31T23:59:59.999Z');
export const validMillis = ms => Number.isSafeInteger(ms) && ms >= firstInstant && ms <= lastInstant;

// index.mjs deep-freezes the complete contract graph. Reuse its resolved
// references and patterns across rows, never a payload's validation result.
const targets = new WeakMap(), patterns = new WeakMap();
function reference(schema, root, files) {
  const cached = targets.get(schema);
  if (cached?.base === root && cached.files === files) return cached.target;
  return lookup(schema.$ref, root, files, schema);
}

function matchesType(type, value) {
  switch (type) {
    case 'object': return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'array': return Array.isArray(value);
    case 'integer': return Number.isSafeInteger(value);
    case 'number': return Number.isFinite(value);
    case 'null': return value === null;
    case 'boolean': case 'string': return typeof value === type;
    default: return false;
  }
}

export function checkSchema(schema, value, files, errors = [], at = '$', root = schema) {
  if (errors.length >= 32) return errors;
  const fail = rule => { if (errors.length < 32) errors.push({ path: at, rule }); };
  if (schema.$ref) {
    const target = reference(schema, root, files);
    checkSchema(target.schema, value, files, errors, at, target.root);
  }
  if (schema.anyOf && !schema.anyOf.some(s => checkSchema(s, value, files, [], at, root).length === 0)) fail('anyOf');
  if (schema.allOf) schema.allOf.forEach(s => checkSchema(s, value, files, errors, at, root));
  if (Object.hasOwn(schema, 'const') && value !== schema.const) fail('const');
  if (schema.enum && !schema.enum.includes(value)) fail('enum');
  if (schema.type && !matchesType(schema.type, value)) { fail('type'); return errors; }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) fail('minimum');
    if (schema.maximum !== undefined && value > schema.maximum) fail('maximum');
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined || schema.maxLength !== undefined) {
      // Only surrogate pairs make the code point count differ from length.
      const length = /[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(value) ? [...value].length : value.length;
      if (schema.minLength !== undefined && length < schema.minLength) fail('minLength');
      if (schema.maxLength !== undefined && length > schema.maxLength) fail('maxLength');
    }
    if (schema.pattern) {
      let pattern = patterns.get(schema);
      if (!pattern) {
        pattern = new RegExp(schema.pattern);
        if (Object.isFrozen(schema)) patterns.set(schema, pattern);
      }
      if (!pattern.test(value)) fail('pattern');
    }
    if (schema.format === 'date' && !validDate(value)) fail('date');
    if (schema.format === 'date-time' && !validInstant(value)) fail('date-time');
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) fail('minItems');
    if (schema.maxItems !== undefined && value.length > schema.maxItems) { fail('maxItems'); return errors; }
    if (schema.uniqueItems && new Set(value.map(v => JSON.stringify(v))).size !== value.length) fail('uniqueItems');
    if (schema.contains && !value.some(v => checkSchema(schema.contains, v, files, [], at, root).length === 0)) fail('contains');
    if (schema.items) for (let i = 0; i < value.length && errors.length < 32; i++) {
      if (!Object.hasOwn(value, i)) errors.push({ path: `${at}[${i}]`, rule: 'required' });
      else checkSchema(schema.items, value[i], files, errors, `${at}[${i}]`, root);
    }
  } else if (value !== null && typeof value === 'object' && (schema.properties || schema.required || schema.additionalProperties === false)) {
    for (const key of schema.required || []) {
      if (!Object.hasOwn(value, key) && errors.length < 32) errors.push({ path: `${at}.${key}`, rule: 'required' });
    }
    for (const key of Object.keys(value)) {
      if (Object.hasOwn(schema.properties || {}, key)) {
        checkSchema(schema.properties[key], value[key], files, errors, `${at}.${key}`, root);
      } else if (schema.additionalProperties === false) fail('additionalProperties');
    }
  }
  return errors;
}
