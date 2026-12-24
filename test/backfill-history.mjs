import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CONTRACTS } from '../contracts/index.mjs';
import { emptyContinuity, validContinuity } from '../public/joe/history-continuity.js';
import { HISTORY_POINTS, historyEnvelope, measureHistory } from '../server/history.mjs';

const script = fileURLToPath(new URL('../scripts/backfill-history.mjs', import.meta.url));
const at = minute => new Date(Date.UTC(2018, 0, 1, 0, minute)).toISOString();
const eur = amount => ({ amount, currency: 'EUR' });
const desk = (t, amount = '0') => ({ t, desks: { j: { money: { equity: eur(amount) } } }, totals: {} });
const row = (t, amount = '0') => ({ ...desk(t, amount), account: { observedAt: t, equity: eur(amount), cash: eur('0') } });
const history = 'history-state.json', sidecar = 'history-continuity.json';

function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'paper history #-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'data'), input = join(root, 'source.jsonl');
  fs.mkdirSync(dir);
  const file = name => join(dir, name);
  const contents = () => Object.fromEntries(fs.readdirSync(dir).map(name => [name, fs.readFileSync(file(name), 'utf8')]));
  function run(rows, { extra = [], directory = dir, fault, fail } = {}) {
    fs.writeFileSync(input, rows.map(r => JSON.stringify(r)).join('\n'));
    const preload = fault ? ['--import', 'data:text/javascript;base64,' + Buffer.from(`
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const dir = process.argv[process.argv.indexOf('--data-dir') + 1];
      ${fault}
      syncBuiltinESMExports();
    `).toString('base64')] : [];
    const result = spawnSync(process.execPath, [...preload, script, '--apply', '--data-dir', directory, '--input', input, ...extra],
      { encoding: 'utf8', timeout: 60000 });
    assert.ifError(result.error);
    assert.equal(result.status, fail ? 1 : 0, result.stderr);
    if (fail) {
      assert.equal(result.stdout, '');
      assert.match(result.stderr, fail);
      return;
    }
    assert.equal(result.stderr, '');
    return JSON.parse(result.stdout);
  }
  return { dir, file, run, contents, value: name => JSON.parse(fs.readFileSync(file(name))).value };
}

test('backfill keeps independent exact closes over Vienna midnight and the repeated autumn hour', t => {
  const { run, contents, value } = fixture(t);
  const first = row('2018-10-27T22:00:00.000Z', '1');
  first.account.observedAt = '2018-10-27T21:59:59.999Z';
  const early = row('2018-10-28T00:30:00.000Z', '2.00000001');
  const late = row('2018-10-28T01:30:00.000Z', '3');
  late.account.observedAt = '2018-10-28T00:29:00.000Z';
  late.desks.j.money = { equity: null, reasons: { equity: 'desk_unmapped' } };
  late.desks.joe = { money: { equity: eur('-0.00000001') } };
  const rows = [late, first, early, row(first.t, '999')];
  run(rows);
  const [day] = value('desk-closes-state.json').days;
  assert.equal(day.date, '2018-10-28');
  assert.equal(day.desks.j.observedAt, early.t);
  assert.deepEqual(day.desks.j.equityClose, early.desks.j.money.equity);
  assert.equal(day.desks.joe.observedAt, late.t);
  assert.deepEqual(value('account-closes-state.json').days.map(d => [d.day, d.equityAt, d.equity.amount]),
    [['2018-10-27', first.account.observedAt, '1'], ['2018-10-28', early.t, '2.00000001']]);
  const before = contents();
  assert.deepEqual(run(rows).files, []);
  for (const bad of [null, { ...early.account, cash: null }, { ...early.account, equity: eur('01') }])
    run([...rows, { ...early, account: bad }], { fail: /^backfill-history: contract_invalid\n$/ });
  assert.deepEqual(contents(), before);
});

test('ambiguous options, directory aliases and pending replacements cannot redirect an apply', t => {
  const { dir, file, run, contents } = fixture(t);
  const alias = dir + '-alias';
  fs.symlinkSync(dir, alias);
  for (const directory of [alias, alias + '/', alias + '/.'])
    run([row(at(0))], { directory, fail: /^backfill-history: data_directory_required\n$/ });
  for (const extra of [['--data-dir', dir], ['--input=private'], ['--apply']])
    run([row(at(0))], { extra, fail: /^backfill-history: node scripts\/backfill-history/ });
  assert.deepEqual(contents(), {});
  const pending = 'account-closes-state.json.next';
  fs.writeFileSync(file(pending), 'interrupted');
  run([row(at(0))], { fail: /^backfill-history: pending_store_write\n$/ });
  assert.deepEqual(contents(), { [pending]: 'interrupted' });
});

test('a late staging failure leaves the matching continuity proof and every store intact for a retry', t => {
  const { file, run, contents, value } = fixture(t);
  run([row(at(0)), row(at(60))]);
  const intervals = [[at(0), at(60)]];
  fs.writeFileSync(file(sidecar), JSON.stringify({ ...emptyContinuity(value(history).seq), intervals }));
  const before = contents(), append = [row(at(1440))];
  run(append, { fail: /^backfill-history: ENOSPC\n$/, fault: `
    const write = fs.writeFileSync;
    fs.writeFileSync = (fd, body, ...args) => {
      if (body.includes('joedesk.account-closes-store.v1')) {
        write(fd, 'partial');
        throw Object.assign(new Error('private payload'), { code: 'ENOSPC' });
      }
      return write(fd, body, ...args);
    };` });
  assert.deepEqual(contents(), before);
  assert.equal(run(append).files.length, 5);
  assert.deepEqual(JSON.parse(contents()[sidecar]), { ...emptyContinuity(value(history).seq), intervals });
  assert.deepEqual(run(append).files, []);
});

test('a runtime account store or journal appearing during staging aborts the whole import', t => {
  const { file, run, contents } = fixture(t);
  for (const name of ['account-history-state.json', 'account-history-state.json.discontinuity.json']) {
    run([row(at(0))], { fail: /^backfill-history: store_changed\n$/, fault: `
      const sync = fs.fsyncSync;
      fs.fsyncSync = fd => {
        fs.writeFileSync(dir + '/${name}', 'other writer');
        fs.fsyncSync = sync;
        return sync(fd);
      };` });
    assert.deepEqual(contents(), { [name]: 'other writer' });
    fs.unlinkSync(file(name));
  }
});

test('at both hard limits a new bridge cannot evict the oldest proven gap from retained history', t => {
  const { file, run, contents } = fixture(t);
  const points = Array.from({ length: HISTORY_POINTS }, (_, i) => desk(at(i <= 10001 ? 40 * i : 400040 + i - 10001)));
  const receipt = points.at(-1).t;
  const value = { schema: CONTRACTS.contracts.history, seq: 42, generatedAt: receipt, receivedAt: receipt, points };
  measureHistory(value);
  fs.writeFileSync(file(history), JSON.stringify(historyEnvelope(value)));
  const intervals = points.slice(1, 10001).map((p, i) => [points[i].t, p.t]);
  const proof = { ...emptyContinuity(value.seq), intervals };
  assert.ok(validContinuity(proof));
  fs.writeFileSync(file(sidecar), JSON.stringify(proof));
  const before = contents();
  run([desk(at(400020))], { fail: /^backfill-history: continuity_size_limit\n$/ });
  assert.deepEqual(contents(), before);
});

test('replacing an initially empty directory during input cannot redirect the import', t => {
  const { dir, run, contents } = fixture(t);
  run([row(at(0))], { fail: /^backfill-history: store_changed\n$/, fault: `
    const open = fs.openSync, input = process.argv[process.argv.indexOf('--input') + 1];
    fs.openSync = (path, ...args) => {
      if (path === input) {
        fs.renameSync(dir, dir + '-old');
        fs.mkdirSync(dir);
      }
      return open(path, ...args);
    };` });
  assert.deepEqual(contents(), {});
  assert.deepEqual(fs.readdirSync(dir + '-old'), []);
});

test('a swapped staged file is neither published nor removed during cleanup', t => {
  const { dir, file, run } = fixture(t);
  run([row(at(0))], { fail: /^backfill-history: store_changed\n$/, fault: `
    const write = fs.writeFileSync;
    fs.writeFileSync = (fd, body, ...args) => {
      if (body.includes('joedesk.account-history.v1')) {
        const stage = fs.readdirSync(dir).find(name => name.startsWith('.backfill-'));
        const staged = dir + '/' + stage + '/history-state.json';
        fs.unlinkSync(staged);
        fs.symlinkSync('other-file', staged);
      }
      return write(fd, body, ...args);
    };` });
  const entries = fs.readdirSync(dir);
  assert.equal(entries.length, 1);
  assert.match(entries[0], /^\.backfill-/);
  assert.deepEqual(fs.readdirSync(file(entries[0])), [history]);
  assert.equal(fs.readlinkSync(join(dir, entries[0], history)), 'other-file');
});
