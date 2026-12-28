import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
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

const exec = promisify(execFile);
function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'paper history #-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'data');
  fs.mkdirSync(dir);
  const file = name => join(dir, name);
  const contents = () => Object.fromEntries(fs.readdirSync(dir).map(name => [name, fs.readFileSync(file(name), 'utf8')]));
  async function run(rows, { extra = [], directory = dir, fault, fail, input = join(root, 'source.jsonl') } = {}) {
    fs.writeFileSync(input, typeof rows === 'string' ? rows : rows.map(r => JSON.stringify(r)).join('\n'));
    const preload = fault ? ['--import', 'data:text/javascript;base64,' + Buffer.from(`
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const dir = process.argv[process.argv.indexOf('--data-dir') + 1];
      ${fault}
      syncBuiltinESMExports();
    `).toString('base64')] : [];
    const result = await exec(process.execPath, [...preload, script, '--apply', '--data-dir', directory, '--input', input, ...extra],
      { encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL' }).catch(error => {
      if (!Number.isInteger(error.code)) throw error;
      return error;
    });
    assert.equal(result.code ?? 0, fail ? 1 : 0, result.stderr);
    if (fail) {
      assert.equal(result.stdout, '');
      assert.match(result.stderr, fail);
      return;
    }
    assert.equal(result.stderr, '');
    return JSON.parse(result.stdout);
  }
  return { root, dir, file, run, contents, value: name => JSON.parse(fs.readFileSync(file(name))).value };
}

// Overlap isolated CLIs. Mutations of the same fixture stay sequential.
describe('History backfill CLI', { concurrency: 4 }, () => {
  test('at both hard limits a new bridge cannot evict the oldest proven gap from retained history', async t => {
    const { file, run, contents } = fixture(t);
    // Reuse the identical payload while generating all 50,000 timestamps.
    // Serialization gives the CLI independent rows just as in a real store.
    const { desks, totals } = desk(at(0));
    const points = Array.from({ length: HISTORY_POINTS }, (_, i) => ({
      t: at(i <= 10001 ? 40 * i : 400040 + i - 10001), desks, totals,
    }));
    const receipt = points.at(-1).t;
    const value = { schema: CONTRACTS.contracts.history, seq: 42, generatedAt: receipt, receivedAt: receipt, points };
    measureHistory(value);
    fs.writeFileSync(file(history), JSON.stringify(historyEnvelope(value)));
    const intervals = points.slice(1, 10001).map((p, i) => [points[i].t, p.t]);
    const proof = { ...emptyContinuity(value.seq), intervals };
    assert.ok(validContinuity(proof));
    fs.writeFileSync(file(sidecar), JSON.stringify(proof));
    const before = contents();
    await run([desk(at(400020))], { fail: /^backfill-history: continuity_size_limit\n$/ });
    assert.deepEqual(contents(), before);
  });

  test('backfill keeps independent exact closes over Vienna midnight and the repeated autumn hour', async t => {
    const { run, contents, value } = fixture(t);
    const first = row('2018-10-27T22:00:00.000Z', '1');
    first.account.observedAt = '2018-10-27T21:59:59.999Z';
    const early = row('2018-10-28T00:30:00.000Z', '2.00000001');
    const late = row('2018-10-28T01:30:00.000Z', '3');
    late.account.observedAt = '2018-10-28T00:29:00.000Z';
    late.desks.j.money = { equity: null, reasons: { equity: 'desk_unmapped' } };
    late.desks.joe = { money: { equity: eur('-0.00000001') } };
    const rows = [late, first, early, row(first.t, '999')];
    await run(rows);
    const [day] = value('desk-closes-state.json').days;
    assert.equal(day.date, '2018-10-28');
    assert.equal(day.desks.j.observedAt, early.t);
    assert.deepEqual(day.desks.j.equityClose, early.desks.j.money.equity);
    assert.equal(day.desks.joe.observedAt, late.t);
    assert.deepEqual(value('account-closes-state.json').days.map(d => [d.day, d.equityAt, d.equity.amount]),
      [['2018-10-27', first.account.observedAt, '1'], ['2018-10-28', early.t, '2.00000001']]);
    const before = contents();
    assert.deepEqual((await run(rows)).files, []);
    for (const bad of [null, { ...early.account, cash: null }, { ...early.account, equity: eur('01') }])
      await run([...rows, { ...early, account: bad }], { fail: /^backfill-history: contract_invalid\n$/ });
    assert.deepEqual(contents(), before);
  });

  test('multi-week gaps, partial bridges and missing desks survive out-of-order repairs and byte-identical replay', async t => {
    const { run, contents, value } = fixture(t);
    const later = 21 * 1440, fill = { extra: ['--fill-null-gaps'] };
    const first = row(at(0), '1'), last = row(at(later + 60), '4');
    await run([last, first, row(at(later), '3'), row(at(60), '2')]);
    const original = value(history);
    const missing = { money: { equity: null, reasons: { equity: 'desk_unmapped' } } };
    const repair = desk(first.t, '999');
    repair.desks.joe = { money: { equity: eur('-0.00000001') } };
    const partial = { t: at(later + 20), desks: { joe: repair.desks.joe, joel: missing } };
    const rows = [partial, row(at(40)), repair, row(at(20)), repair];
    const result = await run(rows, fill);
    assert.deepEqual(result.summary.history, {
      added: 3, updated: 1, unchanged: 0, compacted: 0, gapsBridged: 1, gapsRemaining: 2,
      desksCovered: { j: 3, joe: 2, joel: 0 },
    });
    assert.deepEqual(result.summary.accountHistory, {
      added: 2, updated: 0, unchanged: 0, compacted: 0, gapsBridged: 1, gapsRemaining: 2,
    });
    const saved = value(history);
    assert.equal(saved.seq, original.seq + 1);
    assert.equal(saved.receivedAt, original.receivedAt);
    assert.deepEqual(saved.points.map(p => p.t), [0, 20, 40, 60, later, later + 20, later + 60].map(at));
    assert.deepEqual(saved.points[0].desks, { j: first.desks.j, joe: repair.desks.joe });
    assert.deepEqual(saved.points[5].desks, partial.desks);
    const days = value('desk-closes-state.json').days;
    assert.deepEqual(days.map(d => d.date), ['2018-01-01', '2018-01-22']);
    assert.deepEqual(days.map(d => d.desks.joe.observedAt), [first.t, partial.t]);
    assert.deepEqual(days.map(d => d.desks.j.equityClose.amount), ['2', '4']);
    assert.ok(days.every(d => !Object.hasOwn(d.desks, 'joel')));
    const before = contents(), replay = await run(rows, fill);
    assert.deepEqual(replay.files, []);
    for (const series of ['history', 'accountHistory']) {
      assert.equal(replay.summary[series].gapsBridged, 0);
      assert.equal(replay.summary[series].gapsRemaining, 2);
    }
    assert.deepEqual(contents(), before);
  });

  test('a non-fill bridge keeps prior desk values and gaps despite a conflicting duplicate', async t => {
    const { run, contents, value } = fixture(t);
    const first = desk(at(0)), middle = desk(at(20)), last = desk(at(40), '4.00000001');
    last.desks.j.money.dayPnl = null;
    last.desks.j.money.reasons = { dayPnl: 'source_unavailable' };
    await run([first, last]);
    const before = contents(), old = value(history);
    const conflict = desk(last.t, '999');
    conflict.desks.j.money.dayPnl = eur('-1.23000000');
    const rows = [conflict, middle];
    const result = await run(rows);
    assert.deepEqual(result.history, { added: 1, skipped: 1, gapFilled: 0 });
    assert.equal(result.summary.history.gapsBridged, 1);
    assert.deepEqual(result.files, [history]);
    const expected = { ...old, seq: old.seq + 1, points: [first, middle, last] };
    measureHistory(expected);
    const merged = { ...before, [history]: JSON.stringify(historyEnvelope(expected)) };
    assert.deepEqual(contents(), merged);
    const replay = await run(rows);
    assert.deepEqual(replay.files, []);
    assert.equal(replay.summary.history.unchanged, 2);
    assert.deepEqual(contents(), merged);

    const repair = await run([conflict], { extra: ['--fill-null-gaps'] });
    assert.deepEqual(repair.history, { added: 0, skipped: 0, gapFilled: 1 });
    assert.deepEqual(repair.files, [history]);
    assert.deepEqual(value(history).points.at(-1).desks.j.money, {
      equity: eur('4.00000001'), dayPnl: eur('-1.23000000'),
    });
  });

  test('damaged prior or submitted desk evidence fails before publishing an addition', async t => {
    const { file, run, contents } = fixture(t);
    const first = desk(at(0), '10'), bad = desk(first.t, '01'), addition = row(at(20));
    await run([first]);
    const before = contents();
    await run([addition, bad], { fail: /^backfill-history: contract_invalid\n$/ });
    assert.deepEqual(contents(), before);
    // Keep the measured byte count correct so the stored row itself must fail.
    const damaged = JSON.parse(before[history]);
    damaged.value.points[0] = bad;
    fs.writeFileSync(file(history), JSON.stringify(damaged));
    await run([addition], { fail: /^backfill-history: history_write_failed\n$/ });
    assert.deepEqual(contents(), { ...before, [history]: JSON.stringify(damaged) });
  });

  test('a reason without its null field cannot supply gap evidence, even on a duplicate', async t => {
    const { run, contents } = fixture(t);
    const valid = row(at(0)), orphan = { reasons: { equity: 'desk_unmapped' } };
    for (const bad of [{ t: valid.t, desks: { j: { money: orphan } } }, { ...valid, totals: orphan }]) {
      await run([valid, bad], { fail: /^backfill-history: contract_invalid\n$/ });
      assert.deepEqual(contents(), {});
    }
  });

  test('empty imports and non-JSON whitespace never report a successful apply', async t => {
    const { run, root, contents } = fixture(t);
    const fail = /^backfill-history: empty_input\n$/;
    for (const body of ['', ' \r\n\t\n']) await run(body, { fail });
    for (const body of ['[]', '{"points":[]}']) await run(body, { input: join(root, 'source.json'), fail });
    await run(JSON.stringify(row(at(0))) + '\n\u00a0\n', { fail: /^backfill-history: invalid_json\n$/ });
    assert.deepEqual(contents(), {});
  });

  test('backfill and offline migration refuse an input through a linked parent before reading private bytes', async t => {
    const { root, dir, contents, run } = fixture(t);
    const alias = join(root, 'alias'), destination = join(root, 'destination');
    fs.symlinkSync(root, alias);
    for (const name of ['private.json', 'private.jsonl']) {
      await run([row(at(0))], { input: join(alias, name), fail: /^backfill-history: invalid_input\n$/ });
    }
    const prepare = fileURLToPath(new URL('../scripts/prepare-data.mjs', import.meta.url));
    await assert.rejects(exec(process.execPath, [prepare, 'migrate-v2', '--offline', dir, destination,
      join(alias, 'private.json'), at(1)], { timeout: 10000, killSignal: 'SIGKILL' }),
    { code: 1, stdout: '', stderr: 'Data preparation failed: snapshot_file_invalid\n' });
    assert.deepEqual(contents(), {});
    assert.equal(fs.existsSync(destination), false);
  });

  test('a single replay rebuilds only its Vienna day from retained desks on both sides', async t => {
    const { run, file, value, contents } = fixture(t);
    const early = desk(at(15), '1'), middle = desk(at(25), '2');
    early.desks.joe = { money: { equity: eur('0') } };
    const late = desk(at(35), '3');
    const ledger = 'desk-closes-state.json';
    await run([desk(at(-1440)), early, middle, late, desk(at(1440))]);
    const expected = value(ledger).days[1];
    fs.unlinkSync(file(ledger));
    const report = await run([middle]);
    assert.deepEqual(report.files, [ledger]);
    assert.deepEqual(value(ledger).days, [expected]);
    assert.equal(expected.desks.j.observedAt, late.t);
    assert.equal(expected.desks.joe.observedAt, early.t);
    const before = contents();
    assert.deepEqual((await run([middle])).files, []);
    assert.deepEqual(contents(), before);
  });

  test('ambiguous options, directory aliases and pending replacements cannot redirect an apply', async t => {
    const { dir, file, run, contents } = fixture(t);
    const alias = dir + '-alias';
    fs.symlinkSync(dir, alias);
    for (const directory of [alias, alias + '/', alias + '/.'])
      await run([row(at(0))], { directory, fail: /^backfill-history: data_directory_required\n$/ });
    for (const extra of [['--data-dir', dir], ['--input=private'], ['--apply']])
      await run([row(at(0))], { extra, fail: /^backfill-history: node scripts\/backfill-history/ });
    assert.deepEqual(contents(), {});
    const pending = 'account-closes-state.json.next';
    fs.writeFileSync(file(pending), 'interrupted');
    await run([row(at(0))], { fail: /^backfill-history: pending_store_write\n$/ });
    assert.deepEqual(contents(), { [pending]: 'interrupted' });
  });

  test('a late staging failure leaves the matching continuity proof and every store intact for a retry', async t => {
    const { file, run, contents, value } = fixture(t);
    await run([row(at(0)), row(at(60))]);
    const intervals = [[at(0), at(60)]];
    fs.writeFileSync(file(sidecar), JSON.stringify({ ...emptyContinuity(value(history).seq), intervals }));
    const before = contents(), append = [row(at(1440))];
    await run(append, { fail: /^backfill-history: ENOSPC\n$/, fault: `
      const write = fs.writeFileSync;
      fs.writeFileSync = (fd, body, ...args) => {
        if (body.includes('joedesk.account-closes-store.v1')) {
          write(fd, 'partial');
          throw Object.assign(new Error('private payload'), { code: 'ENOSPC' });
        }
        return write(fd, body, ...args);
      };` });
    assert.deepEqual(contents(), before);
    assert.equal((await run(append)).files.length, 5);
    assert.deepEqual(JSON.parse(contents()[sidecar]), { ...emptyContinuity(value(history).seq), intervals });
    assert.deepEqual((await run(append)).files, []);
  });

  test('a runtime account store or journal appearing during staging aborts the whole import', async t => {
    const { file, run, contents } = fixture(t);
    for (const name of ['account-history-state.json', 'account-history-state.json.discontinuity.json']) {
      await run([row(at(0))], { fail: /^backfill-history: store_changed\n$/, fault: `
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

  test('a short staged write or a failed directory sync leaves no partial batch behind', async t => {
    const { run, contents, file } = fixture(t);
    const rows = [row(at(0))];
    await run(rows, { fail: /^backfill-history: store_changed\n$/, fault: `
      const write = fs.writeFileSync;
      fs.writeFileSync = fd => write(fd, 'short');` });
    assert.deepEqual(contents(), {});
    await run(rows, { fail: /^backfill-history: EIO\n$/, fault: `
      const sync = fs.fsyncSync;
      fs.fsyncSync = fd => {
        if (fs.fstatSync(fd).isDirectory()) throw Object.assign(new Error('private'), { code: 'EIO' });
        return sync(fd);
      };` });
    assert.deepEqual(contents(), {});
    const { files } = await run(rows);
    assert.equal(files.length, 4);
    for (const name of files) assert.equal(fs.statSync(file(name)).mode & 0o777, 0o600);
  });

  test('replacing an initially empty directory during input cannot redirect the import', async t => {
    const { dir, run, contents } = fixture(t);
    await run([row(at(0))], { fail: /^backfill-history: store_changed\n$/, fault: `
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

  test('a swapped staged file is neither published nor removed during cleanup', async t => {
    const { dir, file, run } = fixture(t);
    await run([row(at(0))], { fail: /^backfill-history: store_changed\n$/, fault: `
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
});
