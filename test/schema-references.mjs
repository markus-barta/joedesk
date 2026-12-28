import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSchema, resolveRef } from '../contracts/schema-validator.mjs';
import { SCHEMAS, SCHEMA_FILES, validateContract } from '../contracts/index.mjs';
import { NOW, at, scenario } from '../scripts/browser/board.mjs';
import { designResults } from '../scripts/browser/results.mjs';

test('schema reference parsing uses the current root and registry and returns a fresh wrapper', () => {
  const a = { field: { const: 1 } }, b = { field: { const: 2 } };
  for (const [root, external] of [[a, b], [b, a], [a, b]]) {
    const files = { fixture: external };
    for (const ref of ['', '#', '#anchor']) assert.equal(resolveRef(ref, root, files).schema, root);
    for (const ref of ['fixture', 'fixture#']) assert.equal(resolveRef(ref, root, files).schema, external);
    for (const [ref, document] of [['#/field', root], ['fixture#/field', external]]) {
      const first = resolveRef(ref, root, files);
      assert.equal(first.schema, document.field);
      assert.equal(first.root, document);
      first.schema = first.root = null;
      const next = resolveRef(ref, root, files);
      assert.notEqual(next, first);
      assert.equal(next.schema, document.field);
      assert.equal(next.root, document);
    }
  }
});

test('schema reference parsing follows added, mutated, replaced and removed targets under shallow freezes', () => {
  const files = {}, ref = Object.freeze({ $ref: 'fixture#/defs/value' });
  const check = (registry = files) => checkSchema(ref, 1, registry);
  const missing = part => assert.throws(check, { name: 'TypeError', message: `Unknown schema ${part}` });
  missing('file');
  const defs = {};
  files.fixture = Object.freeze({ defs });
  const frozen = Object.freeze({ ...files });
  missing('fragment');
  defs.value = { type: 'number' };
  assert.deepEqual(check(), []);
  assert.deepEqual(check(frozen), []);
  defs.value.type = 'string';
  assert.deepEqual(check(frozen), [{ path: '$', rule: 'type' }]);
  defs.value = { const: 2 };
  assert.deepEqual(check(frozen), [{ path: '$', rule: 'const' }]);
  delete defs.value;
  missing('fragment');
  files.fixture = { defs: { value: { const: 1 } } };
  assert.deepEqual(check(), []);
  delete files.fixture;
  missing('file');
});

test('schema reference parsing reads getters in order and preserves unusual fragments and escapes', () => {
  const reads = [];
  const leaf = { get '~1'() { reads.push('~1'); return {}; } };
  const doc = { get 'a/b'() { reads.push('a/b'); return { '~': leaf }; } };
  const files = { get fixture() { reads.push('fixture'); return doc; } };
  for (let i = 0; i < 2; i++) resolveRef('fixture#/a~1b/~0/~01', null, files);
  assert.deepEqual(reads, ['fixture', 'a/b', '~1', 'fixture', 'a/b', '~1']);

  const root = { '': { '': {} }, a: {}, '~2': {}, '%2F': {} };
  for (const [ref, target] of [['#/', root['']], ['#//', root['']['']], ['#prefix/a#ignored', root.a],
    ['#/a#b', root.a], ['#/~2', root['~2']], ['#/%2F', root['%2F']]]) {
    assert.equal(resolveRef(ref, root).schema, target);
  }
});

test('schema reference parsing leaves non-string split behavior intact', () => {
  for (const ref of [null, undefined, 7, {}]) assert.throws(() => resolveRef(ref, {}), TypeError);
  const root = { a: {}, b: {} };
  let key = 'a';
  const ref = { split: () => ['', `/${key}`] };
  assert.equal(resolveRef(ref, root).schema, root.a);
  key = 'b';
  assert.equal(resolveRef(ref, root).schema, root.b);
  assert.throws(() => resolveRef({ split: () => ['missing', null] }, root, {}),
    { name: 'TypeError', message: 'Unknown schema file' });
});

test('schema reference parsing handles long inputs and revisits keys after more than 128 distinct refs', () => {
  const prefix = 'x'.repeat(254);
  const keys = [prefix, prefix + 'a', prefix + 'b', prefix.repeat(10), ...Array.from({ length: 160 }, (_, i) => String(i))];
  const root = {};
  for (const key of keys) {
    root[key] = {};
    assert.equal(resolveRef(`#/${key}`, root).schema, root[key]);
  }
  for (const key of keys) {
    root[key] = { const: key };
    assert.equal(resolveRef(`#/${key}`, root).schema, root[key]);
  }
});

test('schema reference parsing checks every value, sibling and branch in order up to 32 errors', () => {
  const files = { fixture: { alias: { $ref: '#/integer' }, integer: { type: 'integer' } } };
  const schema = {
    $defs: { zero: { const: 0 }, nonnegative: { minimum: 0 } },
    items: {
      $ref: 'fixture#/alias',
      anyOf: [{ $ref: '#/$defs/zero' }, { const: 1 }],
      allOf: [{ $ref: '#/$defs/nonnegative' }, { enum: [0, 1] }],
      const: 0,
    },
  };
  const values = Array(8).fill(0);
  assert.deepEqual(checkSchema(schema, values, files), []);
  values.fill(-0.5);
  const expected = values.flatMap((_, i) => ['type', 'anyOf', 'minimum', 'enum', 'const']
    .map(rule => ({ path: `$[${i}]`, rule }))).slice(0, 32);
  const errors = checkSchema(schema, values, files);
  assert.deepEqual(errors, expected);
  errors.length = 0;
  assert.deepEqual(checkSchema(schema, values, files), expected);
  assert.deepEqual(checkSchema(schema, values.fill(0), files), []);
});

test('schema reference parsing preserves ordered History and Results diagnostics', () => {
  const history = scenario(NOW, { historyFrom: at(NOW, -60), outage: [] }).history;
  const results = designResults(NOW, { history });
  function invalid(kind, value, errors) {
    assert.deepEqual(checkSchema(SCHEMAS[kind], value, SCHEMA_FILES), errors);
    assert.deepEqual(validateContract(kind, value), { ok: false, status: 422, reason: 'contract_invalid', errors });
  }
  history.points[0].t = 'bad';
  history.points[0].desks.j.money.equity.amount = 'bad';
  history.points[0].totals.dayPnl.amount = 'bad';
  invalid('history', history, [
    { path: '$.points[0].t', rule: 'pattern' },
    { path: '$.points[0].t', rule: 'date-time' },
    { path: '$.points[0].desks.j.money.equity', rule: 'anyOf' },
    { path: '$.points[0].totals.dayPnl', rule: 'anyOf' },
  ]);
  for (const trade of results.trades) {
    trade.quantity = 'bad';
    trade.closedAt = 'bad';
    trade.netEur.amount = 'bad';
  }
  invalid('results', results, results.trades.flatMap((_, i) => [
    { path: `$.trades[${i}].quantity`, rule: 'pattern' },
    { path: `$.trades[${i}].closedAt`, rule: 'pattern' },
    { path: `$.trades[${i}].closedAt`, rule: 'date-time' },
    { path: `$.trades[${i}].netEur.amount`, rule: 'pattern' },
  ]));
});
