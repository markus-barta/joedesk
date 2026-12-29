import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ACTOR, NOW, ingress, valid } from '../scripts/browser/board.mjs';
import { createReadModel } from '../server/read-model.mjs';
import { readJson } from '../server/storage.mjs';
import { boardHttpFixture, boardStoreFactory } from './board-http-fixture.mjs';

const store = boardStoreFactory('joed-results-read-');
const seed = valid.results;
const envelope = { format: 'joedesk.results-store.v2', feed: { value: seed, generatedAdvancedAt: seed.receivedAt } };
const clean = JSON.stringify(envelope);
const duplicates = [
  ['different amounts', clean.replace('"netEur":{', '"netEur":{"amount":"12",')],
  ['escaped amount', clean.replace('"netEur":{', '"netEur":{"amo\\u0075nt":"12",')],
  ['identical amounts', clean.replace('"netEur":{', '"netEur":{"amount":"-1",')],
  ['different symbols', clean.replace('"symbol":', '"symbol":"OTHER","symbol":')],
  ['empty trades first', clean.replace('"trades":[', '"trades":[],"trades":[')],
  ['envelope format', clean.replace('"format":', '"format":"other","format":')],
  ['escaped feed', clean.replace('"feed":', '"f\\u0065ed":{"private":"discarded"},"feed":')],
  ['receipt', clean.replace('"generatedAdvancedAt":', '"generatedAdvancedAt":null,"generatedAdvancedAt":')],
  ['nested day', clean.replace('"desks":', '"desks":{},"desks":')],
];
const duplicateError = { name: 'SyntaxError', message: 'duplicate_json_member' };

test('only the exact Results filename rejects otherwise valid last-member-wins JSON', () => {
  const dir = store(), file = join(dir, 'results-state.json');
  for (const [label, raw] of duplicates) {
    assert.notEqual(raw, clean, label);
    assert.deepEqual(JSON.parse(raw), envelope, label);
    writeFileSync(file, raw);
    assert.throws(() => readJson(file, Buffer.byteLength(raw)), duplicateError, label);
    assert.deepEqual(readFileSync(file), Buffer.from(raw), label);
  }
  const conflict = duplicates[0][1], limit = Buffer.byteLength(conflict);
  writeFileSync(file, conflict);
  for (const path of [Buffer.from(file), pathToFileURL(file)]) {
    assert.throws(() => readJson(path, limit), duplicateError);
  }
  for (const name of ['other-results-state.json', 'results-state.json.bak', 'Results-state.json', 'history-state.json']) {
    const other = join(dir, name);
    writeFileSync(other, conflict);
    assert.deepEqual(readJson(other, limit), envelope, name);
  }
});

test('Results accepts sibling keys, escaped punctuation, Unicode, whitespace and arbitrary member order', () => {
  const file = join(store(), 'results-state.json');
  const raw = String.raw`
    { "日:本" : [ { "a" : "€ : , } ] \"amount\": 12" }, {"\u0061": "a\\\":b"} ],
      "trailing slash": "\\", "a" : { "0": true, "": null, "__proto__": { "a": 0 } },
      "é": 1, "e\u0301": 2, "quote\"\\:": [[], {}, "x:y"] }
  `;
  for (const text of [raw, JSON.stringify({ feed: envelope.feed, format: envelope.format }, null, 2)]) {
    writeFileSync(file, text);
    assert.deepEqual(readJson(file, Buffer.byteLength(text)), JSON.parse(text));
  }
  for (const text of ['{"":1,"":1}', '{"é":1,"\\u00e9":2}', '{"__proto__":{},"__proto__":{}}']) {
    writeFileSync(file, text);
    assert.throws(() => readJson(file, Buffer.byteLength(text)), duplicateError);
  }
});

test('Results checks members beyond the call stack without counting array indexes', () => {
  const file = join(store(), 'results-state.json');
  const wrap = leaf => '{"a":['.repeat(15000) + leaf + ']}'.repeat(15000);
  writeFileSync(file, wrap('{"a":1}'));
  assert.doesNotThrow(() => readJson(file, 200000));
  writeFileSync(file, wrap('{"a":1,"\\u0061":1}'));
  assert.throws(() => readJson(file, 200000), duplicateError);
});

test('Results keeps the byte limit, UTF-8, strict syntax, missing file and non-file errors', () => {
  const dir = store(), file = join(dir, 'results-state.json');
  assert.throws(() => readJson(file, 100), { code: 'ENOENT' });
  assert.throws(() => readJson(dir, 100), { code: 'EINVAL' });
  writeFileSync(file, '"€"');
  assert.equal(readJson(file, 5), '€');
  assert.throws(() => readJson(file, 4), { message: 'storage_size_limit' });
  writeFileSync(file, Buffer.from([0x22, 0xff, 0x22]));
  assert.throws(() => readJson(file, 100), { name: 'SyntaxError', message: 'invalid_utf8' });
  for (const raw of ['{"a":1,}', '{"a":', '{}{}']) {
    writeFileSync(file, raw);
    assert.throws(() => readJson(file, 100), SyntaxError);
  }
});

test('loopback Results isolates ambiguous bytes across reopens and recovers after a valid restore', async t => {
  const { dataDir, listen } = boardHttpFixture(t, 'joed-results-http-');
  const clock = () => NOW, file = join(dataDir, 'results-state.json');
  // Seed independent data and history locally before opening any listener.
  assert.equal(createReadModel({ dataDir, clock }).accept(ingress(valid.data)).ok, true);
  const history = JSON.parse(readFileSync(join(dataDir, 'history-state.json'))).value;
  assert.ok(history.points.length);

  async function checkOpen(label, bytes, reason = null) {
    const { origin } = await listen({ clock });
    const get = async (feed, status = 200) => {
      const response = await fetch(origin + '/joe/' + feed + '.json', { headers: { 'x-auth-request-user': ACTOR } });
      assert.equal(response.status, status, label + ' ' + feed);
      if (feed === 'results') assert.equal(response.headers.get('x-joe-feed-reason'), reason, label);
      return response.json();
    };
    const body = await get('results', reason ? 503 : 200);
    const state = await get('state');
    if (reason) {
      assert.deepEqual(body, { ok: false, schema: seed.schema, reason }, label);
      assert.deepEqual(state.feeds.results, { reason }, label);
      assert.equal(state.panels.results.retained, false, label);
    } else {
      assert.deepEqual(body, seed, label);
      assert.equal(state.panels.results.state, 'fresh', label);
    }
    assert.equal(state.panels.results.reason, reason, label);
    assert.deepEqual(await get('data'), valid.data, label);
    assert.deepEqual(await get('history'), history, label);
    if (bytes) assert.deepEqual(readFileSync(file), bytes, label);
    else assert.equal(existsSync(file), false);
  }

  await checkOpen('missing', null, 'feed_not_received');
  const good = Buffer.from(clean);
  writeFileSync(file, good);
  await checkOpen('clean', good);
  for (const [label, raw] of [
    ['inconsistent', clean.replace('"netEur":{"amount":"-1"', '"netEur":{"amount":"12"')],
    ['truncated', clean.slice(0, -1)],
    ['oversized', clean + ' '.repeat(9 * 1024 * 1024)],
    ...duplicates,
  ]) {
    const bytes = Buffer.from(raw);
    writeFileSync(file, bytes);
    await checkOpen(label, bytes, 'contract_invalid');
    if (label === 'different amounts') await checkOpen('reopen conflict', bytes, 'contract_invalid');
  }
  writeFileSync(file, good);
  await checkOpen('restored', good);
});
